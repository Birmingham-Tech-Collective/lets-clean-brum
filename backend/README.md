# Let's Clean Brum API

FastAPI backend, laid out in clean-architecture layers. Dependencies only point inwards:

```
app/
  domain/          Event entity, EventStatus, domain errors. No framework imports.
  application/     Ports (EventRepository, Clock, IdGenerator) and use cases.
  infrastructure/  Adapters: DynamoDB repository, in-memory repository (the mock), clock, ids.
  api/             FastAPI routers, pydantic schemas, dependency wiring, error mapping.
  config.py        Settings read from environment variables.
  main.py          create_app() factory and the module-level `app`.
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `REPOSITORY_BACKEND` | `dynamodb` | `dynamodb` or `memory` (no database needed) |
| `EVENTS_TABLE_NAME` | `Events` | DynamoDB table name |
| `DYNAMODB_ENDPOINT` | unset | e.g. `http://localhost:8001` for DynamoDB Local; unset means real AWS |
| `AWS_REGION` | `eu-west-2` | AWS region |
| `AUTO_CREATE_TABLE` | `false` | Create the table on start-up if it's missing (local only) |
| `SEED_SAMPLE_DATA` | `false` | Load sample clean-ups into the in-memory repository |
| `CORS_ALLOW_ORIGINS` | `http://localhost:5173` | Comma-separated list of allowed origins |

## Running and testing

```bash
uv sync
REPOSITORY_BACKEND=memory SEED_SAMPLE_DATA=true uv run uvicorn app.main:app --reload
uv run pytest
uv run ruff check .
```

Times: `date_time` is stored as Birmingham wall-clock time (`YYYY-MM-DDTHH:MM`, no offset), which is
what the form's date and time inputs produce and what people mean when they say "10am Saturday".
A time with an offset is converted to Europe/London before it's stored.
