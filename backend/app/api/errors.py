"""Maps domain errors to HTTP responses."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.domain import (
    AuthUnavailable,
    EventNotFound,
    EventNotUpcoming,
    InvalidEvent,
    NotAllowed,
    PhotoInUse,
    PhotoNotFound,
    PhotoTooLarge,
    PlaceSearchUnavailable,
    ReportConflict,
    ReportNotFound,
    SignupNotFound,
    TooManyRequests,
)


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(EventNotFound)
    async def not_found(_: Request, exc: EventNotFound) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": "Event not found"})

    @app.exception_handler(SignupNotFound)
    async def signup_not_found(_: Request, exc: SignupNotFound) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": "Sign-up not found"})

    @app.exception_handler(ReportNotFound)
    async def report_not_found(_: Request, exc: ReportNotFound) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": "Report not found"})

    @app.exception_handler(ReportConflict)
    async def report_conflict(_: Request, exc: ReportConflict) -> JSONResponse:
        return JSONResponse(
            status_code=409, content={"detail": "The report was just changed: try again"}
        )

    @app.exception_handler(PhotoInUse)
    async def photo_in_use(_: Request, exc: PhotoInUse) -> JSONResponse:
        return JSONResponse(
            status_code=409,
            content={"detail": "A picture has already been used: upload it again"},
        )

    @app.exception_handler(PhotoNotFound)
    async def photo_not_found(_: Request, exc: PhotoNotFound) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": "Photo not found"})

    @app.exception_handler(PhotoTooLarge)
    async def photo_too_large(_: Request, exc: PhotoTooLarge) -> JSONResponse:
        return JSONResponse(status_code=413, content={"detail": str(exc)})

    @app.exception_handler(PlaceSearchUnavailable)
    async def place_search_unavailable(_: Request, exc: PlaceSearchUnavailable) -> JSONResponse:
        return JSONResponse(
            status_code=503, content={"detail": "Place search isn't available right now"}
        )

    @app.exception_handler(TooManyRequests)
    async def too_many(_: Request, exc: TooManyRequests) -> JSONResponse:
        return JSONResponse(status_code=429, content={"detail": str(exc)})

    @app.exception_handler(EventNotUpcoming)
    async def not_upcoming(_: Request, exc: EventNotUpcoming) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": str(exc)})

    @app.exception_handler(AuthUnavailable)
    async def auth_unavailable(_: Request, exc: AuthUnavailable) -> JSONResponse:
        return JSONResponse(
            status_code=503, content={"detail": "Sign-in is temporarily unavailable"}
        )

    @app.exception_handler(NotAllowed)
    async def forbidden(_: Request, exc: NotAllowed) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": str(exc)})

    @app.exception_handler(InvalidEvent)
    async def invalid(_: Request, exc: InvalidEvent) -> JSONResponse:
        # Same shape as FastAPI's own 422s, so clients only handle one format.
        detail = [
            {"loc": ["body", e.field], "msg": e.message, "type": "value_error"} for e in exc.errors
        ]
        return JSONResponse(status_code=422, content={"detail": detail})
