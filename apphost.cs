#:sdk Aspire.AppHost.Sdk@13.6.5
#:package Aspire.Hosting.Python@13.6.5
#:package Aspire.Hosting.JavaScript@13.6.5

// Local development for Let's Clean Brum: `aspire run` from the repo root.
//
// Default: DynamoDB Local, Mailpit (a catch-all inbox for the emails the app sends) and WireMock
// (a stand-in for Google Places) in Docker, + the FastAPI backend + the Vite frontend.
// Mock mode (no Docker needed): `LCB_USE_MOCKS=true aspire run`, or the "mocks" profile in
// apphost.run.json. The backend then uses its in-memory repository with sample clean-ups, and
// writes emails to its log instead of sending them, and suggests a few fixed Birmingham places
// for the meeting point box.
//
// Place suggestions: Docker mode points the backend at WireMock (stubs in wiremock/mappings), which
// imitates Google's Places API, so no Google key or cost is needed locally. The real key is only
// set in AWS (see "Place search" in infra/README.md).
//
// Report photos: mock mode keeps them in memory (gone on restart); Docker mode writes them to
// .local/photos (git-ignored) and the API serves them back at /photos/... (the Vite proxy
// reaches that as /api/photos/...). The Reports table is created in DynamoDB Local like the rest.
//
// Both modes use AUTH_MODE=dev: fake sign-in tokens, never real Cognito. The backend refuses
// that setting when it's pointed at real AWS.

var builder = DistributedApplication.CreateBuilder(args);

var useMocks = IsTrue(builder.Configuration["UseMocks"]) || IsTrue(builder.Configuration["LCB_USE_MOCKS"]);
Console.WriteLine(useMocks
    ? "Mock mode: in-memory backend with sample data, no Docker."
    : "DynamoDB Local, Mailpit and WireMock in Docker. No Docker? Run with LCB_USE_MOCKS=true.");

// A photo's address is this plus its key, e.g. /api/photos/<report>/<photo>.jpg in the browser.
const string photoBaseUrl = "/api/";

var api = builder.AddUvicornApp("api", "./backend", "app.main:app")
    .WithUv()
    .WithHttpHealthCheck("/health")
    .WithUrlForEndpoint("http", url =>
    {
        url.Url = "/docs";
        url.DisplayText = "API docs (Swagger)";
    });

if (useMocks)
{
    api.WithEnvironment("REPOSITORY_BACKEND", "memory")
        .WithEnvironment("PHOTO_STORAGE", "memory")
        .WithEnvironment("PHOTO_BASE_URL", photoBaseUrl)
        .WithEnvironment("SEED_SAMPLE_DATA", "true")
        .WithEnvironment("AUTH_MODE", "dev")
        .WithEnvironment("PLACE_SEARCH", "mock")
        .WithEnvironment("NOTIFIER", "log");
}
else
{
    var dynamo = builder.AddContainer("dynamodb", "amazon/dynamodb-local", "3.3.2")
        .WithHttpEndpoint(targetPort: 8000, name: "http")
        .WithArgs("-jar", "DynamoDBLocal.jar", "-sharedDb", "-inMemory");

    // Mailpit accepts any email on SMTP (1025) and shows it in a web inbox (8025).
    var mailpit = builder.AddContainer("mailpit", "axllent/mailpit", "v1.34.1")
        .WithEndpoint(targetPort: 1025, name: "smtp", scheme: "tcp")
        .WithHttpEndpoint(targetPort: 8025, name: "http")
        .WithUrlForEndpoint("http", url => url.DisplayText = "Mailpit (emails)");

    // Imitates Google's Places API: the stubs in wiremock/mappings answer the autocomplete request.
    var places = builder.AddContainer("google-places-wiremock", "wiremock/wiremock", "3.13.1")
        .WithHttpEndpoint(targetPort: 8080, name: "http")
        .WithBindMount(Path.Combine(builder.AppHostDirectory, "wiremock"), "/home/wiremock", isReadOnly: true)
        .WithUrlForEndpoint("http", url => url.DisplayText = "WireMock (fake Google Places)");

    api.WithEnvironment("REPOSITORY_BACKEND", "dynamodb")
        .WithEnvironment("DYNAMODB_ENDPOINT", dynamo.GetEndpoint("http"))
        .WithEnvironment("AUTO_CREATE_TABLE", "true")
        .WithEnvironment("PHOTO_STORAGE", "local")
        .WithEnvironment("PHOTOS_DIR", Path.Combine(builder.AppHostDirectory, ".local", "photos"))
        .WithEnvironment("PHOTO_BASE_URL", photoBaseUrl)
        .WithEnvironment("AUTH_MODE", "dev")
        .WithEnvironment("NOTIFIER", "smtp")
        .WithEnvironment("SMTP_HOST", mailpit.GetEndpoint("smtp").Property(EndpointProperty.Host))
        .WithEnvironment("SMTP_PORT", mailpit.GetEndpoint("smtp").Property(EndpointProperty.Port))
        .WithEnvironment("PLACE_SEARCH", "google")
        .WithEnvironment("GOOGLE_PLACES_BASE_URL", places.GetEndpoint("http"))
        // Not a real key: WireMock doesn't check it, but the backend wants one to be set.
        .WithEnvironment("GOOGLE_PLACES_API_KEY", "wiremock-dev-key")
        .WaitFor(dynamo)
        .WaitFor(mailpit)
        .WaitFor(places);
}

// The Vite dev server proxies /api to the backend (see frontend/vite.config), using the
// API_HTTP variable that WithReference(api) injects.
builder.AddViteApp("frontend", "./frontend")
    // `npm ci` installs exactly what package-lock.json says and never rewrites it.
    .WithNpm(installCommand: "ci")
    .WithReference(api)
    .WaitFor(api)
    .WithEnvironment("VITE_API_BASE_URL", "/api")
    .WithExternalHttpEndpoints();

builder.Build().Run();

static bool IsTrue(string? value) =>
    value?.Trim().ToLowerInvariant() is "true" or "1" or "yes" or "on";
