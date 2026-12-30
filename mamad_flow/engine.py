"""A single durable FIFO worker, plus an independent interval scheduler."""

import asyncio
import json
import logging
from typing import Any

from .graph import Flow, Problem, StepError, bounded
from .store import now

logger = logging.getLogger(__name__)


class Engine:
    def __init__(self, store, actions):
        self.store = store
        self.actions = actions
        self.active_id = None
        self.active_task = None
        self.tasks = []

    def issues(self, flow, live=False, automated=False):
        plugins = self.store.installed() & self.actions.plugins.keys()
        return flow.issues(self.store.connections(), plugins, live, automated)

    def check(self, flow, live=False, automated=False):
        issues = self.issues(flow, live, automated)
        if issues:
            issue = issues[0]
            raise Problem(f"{issue['node']} · {issue['message']}", 422)

    def resume(self, rid):
        old = self.store.run(rid)
        if old["state"] not in {"failed", "cancelled"}:
            raise Problem("Only failed or cancelled runs can be resumed.", 409)
        if self.store.one("SELECT 1 FROM runs WHERE parent=?", rid):
            raise Problem("Already resumed. Use the latest attempt.", 409)
        self.check(Flow.model_validate(old["graph"]), bool(old["live"]))
        snapshot = {"id": old["flow"], "name": old["name"], "rev": old["rev"], "flow": old["graph"]}
        return self.store.enqueue(snapshot, old["payload"], "resume", old["live"], parent=old)

    def cancel(self, rid):
        if self.store.write(
            "UPDATE runs SET state='cancelled',ended=? WHERE id=? AND state='queued'", now(), rid
        ):
            return
        if self.active_id != rid or not self.active_task or self.active_task.done():
            raise Problem("This run has already stopped.", 409)
        self.active_task.cancel()

    async def execute(self, row):
        rid = row["id"]
        flow = Flow.model_validate_json(row["graph"])
        values = json.loads(row["payload"])
        carried: dict[str, dict[str, Any]] = {}
        outputs: dict[str, dict[str, Any]] = {}
        ports: dict[str, str] = {}
        reused = {s["node"]: s for s in self.store.run(rid)["steps"] if s["state"] == "reused"}
        for node in flow.order():
            incoming = [
                e for e in flow.edges if e.target == node.id and ports.get(e.source) == e.port
            ]
            if not incoming and node.kind != "trigger":
                self.store.start_step(rid, node, "skipped")
                continue
            data = values.copy()
            for edge in incoming:
                data.update(carried[edge.source])
            if node.id in reused:
                output, port = reused[node.id]["output"], reused[node.id]["port"]
            else:
                self.store.start_step(rid, node, "running")
                ctx = {"input": values, "data": data.copy(), "steps": outputs}
                output, port = await self.attempt(row, node, ctx)
                bounded(output)
                bounded({**data, **output})
                self.store.finish_step(rid, node, output, port)
            carried[node.id] = {**data, **output}
            outputs[node.id] = output
            ports[node.id] = port
            await asyncio.sleep(0)
        self.store.finish(rid, "success")

    async def attempt(self, row, node, ctx):
        key = row["lineage"] + "-" + node.id
        if node.kind == "plugin" and node.params.get("key") not in self.store.installed():
            raise StepError("Plugin is disabled.")
        connection = self.store.connection(node.params.get("connection", ""))
        for attempt in range(node.retries + 1):
            self.store.write(
                "UPDATE steps SET state='running',attempts=? WHERE run=? AND node=?",
                attempt + 1,
                row["id"],
                node.id,
            )
            try:
                return await self.actions.execute(node, ctx, connection, bool(row["live"]), key)
            except StepError as exc:
                if not exc.retryable or attempt >= node.retries:
                    raise
                self.store.write(
                    "UPDATE steps SET state='retrying',error=? WHERE run=? AND node=?",
                    str(exc),
                    row["id"],
                    node.id,
                )
                await asyncio.sleep(2**attempt)
        raise StepError("Action did not return a result.")

    async def work_once(self):
        row = self.store.claim()
        if not row:
            return False
        rid = row["id"]
        self.active_id = rid
        self.active_task = asyncio.create_task(self.execute(row))
        try:
            await self.active_task
        except asyncio.CancelledError:
            self.store.finish(rid, "cancelled", "Execution stopped.")
            worker = asyncio.current_task()
            if worker is not None and worker.cancelling():
                raise
        except StepError as exc:
            self.store.finish(rid, "failed", str(exc)[:2000])
        except Exception as exc:
            logger.error("Run %s failed (%s)", rid, type(exc).__name__)
            self.store.finish(rid, "failed", "Unexpected action failure.")
        finally:
            self.active_task = None
            self.active_id = None
        return True

    async def worker(self):
        while True:
            if not await self.work_once():
                await asyncio.sleep(0.15)

    async def scheduler(self):
        while True:
            self.store.schedule()
            await asyncio.sleep(1)

    def start(self):
        self.tasks = [asyncio.create_task(self.worker()), asyncio.create_task(self.scheduler())]

    async def stop(self):
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        await self.actions.close()
