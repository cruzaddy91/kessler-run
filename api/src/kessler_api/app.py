"""The FastAPI application. Every route lives under /v1; CloudFront forwards /v1/* here (ADR 0004).

Run locally with the in-memory repository:

    uv run uvicorn --factory kessler_api.app:create_app --port 8787
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Body, FastAPI, Path, Query, Response

from . import __version__, errors, logs
from .config import Settings
from .middleware import RequestContext
from .models import (
    RUN_ID_PATTERN,
    ErrorOut,
    EventBatch,
    GhostOut,
    LeaderboardOut,
    RunOut,
    RunSubmit,
    SessionCreate,
    SessionOut,
    StatsOut,
)
from .repository import Repository, build_repository
from .service import Service

DESCRIPTION = """\
Verified leaderboard and ghost races for Kessler Run.

The server never trusts a client score. `POST /v1/sessions` hands out a server-chosen seed. At game
over the client submits only its run-length encoded input log and its claims, and the server replays
the run in a Python port of the simulation. The score is stored only when the replay reproduces it.

Every error has the same body, `{"error": {"code", "message", "requestId"}}`.
"""


def _errors(*codes: int) -> dict[int | str, dict[str, object]]:
    return {c: {"model": ErrorOut} for c in codes}


def create_app(
    settings: Settings | None = None, repo: Repository | None = None, service: Service | None = None
) -> FastAPI:
    settings = settings or Settings.from_env()
    logs.configure()
    svc = service or Service(repo or build_repository(settings), settings)

    app = FastAPI(
        title="Kessler Run API",
        version=__version__,
        description=DESCRIPTION,
        openapi_url="/v1/openapi.json",
        # The interactive docs pages load scripts from a CDN, which the site's Content Security
        # Policy blocks. The OpenAPI document itself is served and committed as api/openapi.json.
        docs_url=None,
        redoc_url=None,
    )
    errors.install(app)
    v1 = APIRouter(prefix="/v1")

    @v1.post(
        "/sessions",
        status_code=201,
        response_model=SessionOut,
        response_model_by_alias=True,
        summary="Start a session with a server-chosen seed",
        responses=_errors(404, 413, 422),
    )
    def create_session(response: Response, body: Annotated[SessionCreate | None, Body()] = None) -> SessionOut:
        response.headers["Cache-Control"] = "no-store"
        return svc.create_session(body.race_run_id if body else None)

    @v1.post(
        "/runs",
        status_code=201,
        response_model=RunOut,
        response_model_by_alias=True,
        summary="Submit a finished run for verification",
        description=(
            "Replays the run from the session's seed. Returns 201 for a new run and 200 when the same "
            "session and inputs were already accepted (idempotent retry)."
        ),
        responses={200: {"model": RunOut, "description": "Already accepted; the stored result"}}
        | _errors(404, 409, 410, 413, 422),
    )
    def submit_run(body: RunSubmit, response: Response) -> RunOut:
        out, created = svc.submit_run(body)
        response.status_code = 201 if created else 200
        response.headers["Cache-Control"] = "no-store"
        return out

    @v1.get(
        "/leaderboard",
        response_model=LeaderboardOut,
        response_model_by_alias=True,
        summary="Top verified scores",
        responses=_errors(422),
    )
    def leaderboard(response: Response, limit: Annotated[int, Query(ge=1, le=50)] = 10) -> LeaderboardOut:
        response.headers["Cache-Control"] = "no-store"
        return svc.leaderboard(limit)

    @v1.get(
        "/runs/{run_id}/ghost",
        response_model=GhostOut,
        response_model_by_alias=True,
        summary="Seed and inputs of a stored run, to replay it as a ghost",
        responses=_errors(404, 422),
    )
    def ghost(response: Response, run_id: Annotated[str, Path(pattern=RUN_ID_PATTERN)]) -> GhostOut:
        # A stored run never changes, so browsers may keep it.
        response.headers["Cache-Control"] = "public, max-age=86400, immutable"
        return svc.ghost(run_id)

    @v1.get(
        "/stats",
        response_model=StatsOut,
        response_model_by_alias=True,
        summary="Gameplay statistics over every verified run",
        responses=_errors(422),
    )
    def stats(response: Response) -> StatsOut:
        # Browsers reuse it for 30 s. CloudFront does not cache /v1/*, so the counters never go stale for long.
        response.headers["Cache-Control"] = "public, max-age=30"
        return svc.stats()

    @v1.post(
        "/events",
        status_code=204,
        summary="Record client events (schema version 1)",
        description="Fire and forget. Names and values are allowlisted; the body is logged, never stored.",
        responses=_errors(413, 422),
    )
    def events(body: EventBatch) -> Response:
        svc.record_events(body)
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    app.include_router(v1)
    # Outermost, so the size limit and the request id apply to every route, including 404s.
    app.add_middleware(RequestContext, max_body_bytes=settings.max_body_bytes)
    return app
