#:sdk Aspire.AppHost.Sdk@13.6.5
#:package Aspire.Hosting.Python@13.6.5
#:package Aspire.Hosting.JavaScript@13.6.5

// Local development for Let's Clean Brum: `aspire run` from the repo root.
//
// Default: DynamoDB Local in Docker + the FastAPI backend + the Vite frontend.
// Mock mode (no Docker needed): `LCB_USE_MOCKS=true aspire run`, or the "mocks" profile in
// apphost.run.json. The backend then uses its in-memory repository with sample clean-ups.

var builder = DistributedApplication.CreateBuilder(args);

var useMocks = IsTrue(builder.Configuration["UseMocks"]) || IsTrue(builder.Configuration["LCB_USE_MOCKS"]);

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
        .WithEnvironment("SEED_SAMPLE_DATA", "true");
}
else
{
    var dynamo = builder.AddContainer("dynamodb", "amazon/dynamodb-local")
        .WithHttpEndpoint(targetPort: 8000, name: "http")
        .WithArgs("-jar", "DynamoDBLocal.jar", "-sharedDb", "-inMemory");

    api.WithEnvironment("REPOSITORY_BACKEND", "dynamodb")
        .WithEnvironment("DYNAMODB_ENDPOINT", dynamo.GetEndpoint("http"))
        .WithEnvironment("AUTO_CREATE_TABLE", "true")
        .WaitFor(dynamo);
}

// The Vite dev server proxies /api to the backend (see frontend/vite.config), using the
// API_HTTP variable that WithReference(api) injects.
builder.AddViteApp("frontend", "./frontend")
    .WithReference(api)
    .WaitFor(api)
    .WithEnvironment("VITE_API_BASE_URL", "/api")
    .WithExternalHttpEndpoints();

builder.Build().Run();

static bool IsTrue(string? value) => bool.TryParse(value, out var result) && result;
