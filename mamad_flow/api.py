"""Local workspace routes with a separate, authenticated inbound webhook."""

import json
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from filelock import FileLock
from pydantic import Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from .actions import Actions, Connection, registry
from .engine import Engine
from .graph import Flow, Problem, StepError, Strict, bounded, dump
from .store import Store, digest, templates, uid

STATIC = Path(__file__).with_name("static")


class Edit(Strict):
    rev: int
    flow: Flow


class Switch(Strict):
    active: bool
    rev: int


class Launch(Strict):
    payload: dict[str, Any] = Field(default_factory=dict)
    live: bool = False
    rev: int


class PluginSwitch(Strict):
    enabled: bool


def create_app(folder, actions=None, plugins=(), background=True):
    directory = Path(folder).resolve()
    directory.mkdir(exist_ok=True, mode=0o700, parents=True)
    guard = FileLock(str(directory / ".worker.lock"), timeout=0)
    token = secrets.token_urlsafe(32)
    catalog = templates()
    store: Store
    engine: Engine

    @asynccontextmanager
    async def lifespan(app):
        nonlocal store, engine
        with guard:
            store = Store(directory / "flow.sqlite3")
            engine = Engine(store, actions or Actions(registry(plugins)))
            app.state.engine = engine
            if background:
                engine.start()
            try:
                yield
            finally:
                await engine.stop()
                store.db.close()

    app = FastAPI(
        title="Mamad Flow",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]"], www_redirect=False
    )

    @app.exception_handler(Problem)
    async def problem(request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=exc.status)

    @app.exception_handler(StepError)
    async def invalid_data(request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=422)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        first = exc.errors()[0]
        field = ".".join(str(v) for v in first["loc"] if v != "body")
        message = first["msg"] if first["type"] == "value_error" else "Invalid field"
        return JSONResponse(
            {"detail": f"{field} · {message}" if field else message}, status_code=422
        )

    async def local(request: Request):
        if request.headers.get("sec-fetch-site", "same-origin") not in {
            "none",
            "same-origin",
        } or not secrets.compare_digest(
            request.headers.get("x-flow-session", "").encode(), token.encode()
        ):
            raise Problem("Session expired. Reload the page.", 403)

    router = APIRouter(prefix="/api", dependencies=[Depends(local)])

    @app.get("/")
    async def index():
        body = (STATIC / "index.html").read_text(encoding="utf-8").replace("__SESSION__", token)
        return HTMLResponse(
            body,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
                "Referrer-Policy": "no-referrer",
            },
        )

    @app.get("/health")
    async def health():
        if any(t.done() for t in engine.tasks):
            return JSONResponse({"status": "worker stopped"}, 503)
        return {"status": "ok"}

    @router.get("/workspace")
    async def workspace():
        installed = store.installed()
        return {
            "version": __version__,
            "templates": catalog,
            "flows": store.all("""SELECT id,name,rev,updated,active,due,
            (SELECT state FROM runs WHERE flow=flows.id ORDER BY created DESC,rowid DESC LIMIT 1) last_state
            FROM flows ORDER BY updated DESC,rowid DESC"""),
            "connections": store.all("SELECT id,name,kind FROM connections ORDER BY name"),
            "plugins": [
                {"key": k, "name": v.title, "description": v.description, "enabled": k in installed}
                for k, v in engine.actions.plugins.items()
            ],
        }

    @router.post("/connections", status_code=201)
    async def connect(body: Connection):
        key = uid()
        store.write(
            "INSERT INTO connections VALUES(?,?,?,?)", key, body.kind, body.name, dump(body.values)
        )
        return {"id": key}

    def protect(field, value):
        rows = store.all(
            "SELECT body AS graph FROM flows WHERE active=1 UNION ALL SELECT graph FROM runs WHERE state IN ('queued','running')"
        )
        for row in rows:
            if any(n["params"].get(field) == value for n in json.loads(row["graph"])["nodes"]):
                raise Problem("Deactivate linked workflows and wait for pending runs first.", 409)

    @router.delete("/connections/{key}")
    async def remove_connection(key: str):
        protect("connection", key)
        store.write("DELETE FROM connections WHERE id=?", key)
        return {"ok": True}

    @router.put("/plugins/{key}")
    async def plugin(key: str, body: PluginSwitch):
        if key not in engine.actions.plugins:
            raise Problem("Unknown plugin.", 404)
        if body.enabled:
            store.write("INSERT OR IGNORE INTO plugins VALUES(?)", key)
        else:
            protect("key", key)
            store.write("DELETE FROM plugins WHERE key=?", key)
        return {"ok": True}

    @router.post("/flows", status_code=201)
    async def create(body: Flow):
        return store.flow(store.create(body))

    @router.get("/flows/{fid}")
    async def get(fid: str):
        return store.flow(fid)

    @router.put("/flows/{fid}")
    async def save(fid: str, body: Edit):
        return store.save(fid, body.rev, body.flow)

    @router.delete("/flows/{fid}")
    async def delete(fid: str, rev: int):
        row = store.flow(fid)
        if (
            row["active"]
            or row["rev"] != rev
            or store.one("SELECT 1 FROM runs WHERE flow=? AND state IN ('queued','running')", fid)
        ):
            raise Problem("Deactivate, finish pending runs and refresh first.", 409)
        store.write("DELETE FROM flows WHERE id=?", fid)
        return {"ok": True}

    @router.get("/flows/{fid}/versions")
    async def versions(fid: str):
        return store.all(
            "SELECT rev,created FROM versions WHERE flow=? ORDER BY rev DESC LIMIT 100", fid
        )

    @router.get("/flows/{fid}/versions/{rev}")
    async def version(fid: str, rev: int):
        row = store.one("SELECT body FROM versions WHERE flow=? AND rev=?", fid, rev)
        if not row:
            raise Problem("Version not found.", 404)
        return json.loads(row["body"])

    @router.post("/validate")
    async def validate(body: Flow):
        return {"issues": engine.issues(body)}

    @router.put("/flows/{fid}/active")
    async def activate(fid: str, body: Switch):
        flow = Flow.model_validate(store.flow(fid)["flow"])
        if body.active:
            engine.check(flow, True, True)
        return store.toggle(fid, body.rev, body.active)

    @router.post("/flows/{fid}/key")
    async def hook_key(fid: str):
        return {"key": store.webhook_key(fid)}

    @router.post("/flows/{fid}/run", status_code=202)
    async def launch(fid: str, body: Launch):
        row = store.flow(fid)
        if body.rev != row["rev"]:
            raise Problem("Reload this workflow before running.", 409)
        engine.check(Flow.model_validate(row["flow"]), body.live)
        return {"id": store.enqueue(row, body.payload, "manual", body.live)}

    @app.post("/hooks/{fid}", status_code=202)
    async def hook(fid: str, request: Request):
        auth = request.headers.get("authorization", "")
        bearer = auth[7:] if auth.startswith("Bearer ") else ""
        store.authenticate(fid, bearer)
        data = bytearray()
        async for part in request.stream():
            data.extend(part)
            if len(data) > 131072:
                raise Problem("Webhook payload too large.", 413)
        try:
            payload = json.loads(data)
            if not isinstance(payload, dict):
                raise ValueError
            bounded(payload)
        except (ValueError, RecursionError) as e:
            raise Problem("Expected a JSON object.") from e
        key = request.headers.get("idempotency-key")
        if key and len(key) > 256:
            raise Problem("Idempotency key is too long.")
        # A concurrent edit or key rotation may have happened during the upload.
        row = store.authenticate(fid, bearer)
        return {
            "id": store.enqueue(
                row, payload, "webhook", True, "hook:" + digest(key) if key else None
            )
        }

    @router.get("/flows/{fid}/runs")
    async def runs(fid: str):
        return store.all(
            """SELECT id,origin,name,rev,state,live,created,started,ended,error FROM runs
         WHERE flow=? ORDER BY created DESC,rowid DESC LIMIT 100""",
            fid,
        )

    @router.get("/flows/{fid}/records")
    async def records(fid: str):
        rows = store.all(
            """SELECT r.*,runs.live FROM records r JOIN runs ON runs.id=r.run
           WHERE runs.flow=? ORDER BY r.created DESC,r.rowid DESC LIMIT 250""",
            fid,
        )
        for row in rows:
            row["body"] = json.loads(row["body"])
        return rows

    @router.get("/runs/{rid}")
    async def run(rid: str):
        return store.run(rid)

    @router.post("/runs/{rid}/cancel")
    async def cancel(rid: str):
        engine.cancel(rid)
        return {"ok": True}

    @router.post("/runs/{rid}/resume", status_code=202)
    async def resume(rid: str):
        return {"id": engine.resume(rid)}

    app.include_router(router)
    app.mount("/static", StaticFiles(directory=STATIC))
    return app
