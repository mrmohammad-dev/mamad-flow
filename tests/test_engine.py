import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import Mock, patch

import httpx

from mamad_flow.actions import Actions, send_mail
from mamad_flow.engine import Engine
from mamad_flow.graph import Flow, Problem, StepError, dump
from mamad_flow.store import Store, now, templates


def http_flow(retries=0):
    flow = templates()[3]["flow"]
    trigger, http, record = flow["nodes"]
    trigger["params"] = {"mode": "manual"}
    http["params"] = {"connection": "api", "method": "POST", "body": {"id": "{{input.id}}"}}
    http["retries"] = retries
    # The record is durable before a possible delivery error.
    record["params"] = {"table": "jobs", "fields": {}}
    flow["edges"] = [{"source": "start", "target": "log"}, {"source": "log", "target": "get"}]
    flow["sample"] = {"id": "job-27"}
    return flow


class RunTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.store = Store(":memory:")
        self.addCleanup(self.store.db.close)
        self.messages = []
        self.responses = []
        self.mail = Mock()

        def destination(req):
            self.messages.append(req)
            if not self.responses:
                raise AssertionError("Unexpected external request")
            return self.responses.pop(0)

        self.actions = Actions(transport=httpx.MockTransport(destination), mail=self.mail)
        self.addAsyncCleanup(self.actions.close)
        self.engine = Engine(self.store, self.actions)
        self.connect("api", "http", url="https://example.test/jobs", token="private-token")

    def connect(self, key, kind, **values):
        self.store.write("INSERT INTO connections VALUES(?,?,?,?)", key, kind, key, dump(values))

    def submit(self, graph, live=False):
        flow = Flow.model_validate(graph)
        self.engine.check(flow, live)
        saved = self.store.flow(self.store.create(flow))
        return self.store.enqueue(saved, flow.sample, "manual", live)

    async def process(self, rid, state="success"):
        self.assertTrue(await self.engine.work_once())
        run = self.store.run(rid)
        self.assertEqual(run["state"], state, run["error"])
        return run

    async def test_branch_boundary(self):
        for amount, branch in [(1999999, "standard"), (2000000, "priority")]:
            graph = templates()[0]["flow"]
            graph["sample"]["amount"] = amount
            run = await self.process(self.submit(graph))
            records = self.store.all("SELECT * FROM records WHERE run=?", run["id"])
            self.assertEqual([r["node"] for r in records], [branch])
            self.assertEqual(json.loads(records[0]["body"])["total"], amount)
            self.assertEqual(sum(s["state"] == "skipped" for s in run["steps"]), 1)

    async def test_join_executes_once_from_taken_path(self):
        graph = templates()[0]["flow"]
        graph["nodes"].append(
            dict(
                id="end",
                kind="set",
                x=1090,
                y=100,
                label="Join",
                params={
                    "fields": {"route": "{{ data.queue }}", "price": "{{ steps.format.total }}"}
                },
            )
        )
        graph["edges"].extend({"source": s, "target": "end"} for s in ("priority", "standard"))
        run = await self.process(self.submit(graph))
        self.assertEqual(run["steps"][-1]["output"], {"route": "priority", "price": 2750000})

    async def test_templates_preview_without_network(self):
        self.store.write("INSERT INTO plugins VALUES(?)", "iran_mobile")
        for doc in templates():
            with self.subTest(example=doc["name"]):
                run = await self.process(self.submit(doc["flow"]))
                for step in run["steps"]:
                    if step["kind"] in {"ai", "http", "telegram", "email"}:
                        self.assertTrue(step["output"]["preview"])
        self.assertEqual(self.messages, [])
        self.mail.assert_not_called()

    async def test_validation_stops_before_record(self):
        graph = templates()[-1]["flow"]
        graph["sample"]["total"] = 0
        run = await self.process(self.submit(graph), "failed")
        self.assertIn("positive", run["error"])
        self.assertFalse(self.store.all("SELECT id FROM records"))

    async def test_resume_reuses_outputs_and_frozen_revision(self):
        self.responses.extend([httpx.Response(503), httpx.Response(201, json={"saved": True})])
        first = await self.process(self.submit(http_flow(), True), "failed")
        self.assertIn("503", first["error"])
        self.store.save(first["flow"], 1, Flow.model_validate(templates()[0]["flow"]))
        rid = self.engine.resume(first["id"])
        with self.assertRaises(Problem):
            self.engine.resume(first["id"])
        done = await self.process(rid)
        self.assertEqual(done["rev"], 1)
        self.assertEqual([s["state"] for s in done["steps"]], ["reused", "reused", "success"])
        self.assertEqual(len(self.store.all("SELECT * FROM records")), 1)
        self.assertEqual(
            self.messages[0].headers["idempotency-key"], self.messages[1].headers["idempotency-key"]
        )
        self.assertEqual(json.loads(self.messages[1].content), {"id": "job-27"})
        self.assertNotIn("private-token", dump(done))

    async def test_transient_retry_and_isolation(self):
        self.responses.extend(
            [
                httpx.Response(429, headers={"set-cookie": "test=123"}),
                httpx.Response(200, json={"body": "private-token"}),
            ]
        )
        run = await self.process(self.submit(http_flow(1), True))
        self.assertEqual(run["steps"][-1]["attempts"], 2)
        self.assertIsNone(run["steps"][-1]["error"])
        self.assertNotIn("cookie", self.messages[1].headers)
        self.assertNotIn("private-token", dump(run))

    async def test_permanent_failure_does_not_retry_or_follow_redirect(self):
        self.responses.append(httpx.Response(302, headers={"Location": "https://elsewhere.test/"}))
        run = await self.process(self.submit(http_flow(3), True), "failed")
        self.assertEqual(run["steps"][-1]["attempts"], 1)
        self.assertEqual(len(self.messages), 1)

    async def test_large_response(self):
        self.responses.append(httpx.Response(200, content=b"x" * 100001))
        with self.assertRaisesRegex(StepError, "100 KB"):
            await self.actions.request("GET", "https://example.test")

    async def test_live_ai_to_mail(self):
        self.connect("llm", "ai", url="http://127.0.0.1:11434")
        self.connect("mail", "email", sender="sender@example.test", to="to@example.test")
        graph = templates()[2]["flow"]
        graph["nodes"][1]["params"]["connection"] = "llm"
        graph["nodes"][2]["params"]["connection"] = "mail"
        self.responses.append(
            httpx.Response(200, json={"choices": [{"message": {"content": "خلاصه"}}]})
        )
        await self.process(self.submit(graph, True))
        self.assertEqual(str(self.messages[0].url), "http://127.0.0.1:11434/v1/chat/completions")
        self.mail.assert_called_once()
        self.assertEqual(self.mail.call_args.args[-1], "خلاصه")

    async def test_telegram(self):
        graph = templates()[1]["flow"]
        self.connect("bot", "telegram", token="123:placeholder", chat_id="-1")
        graph["nodes"][2]["params"]["connection"] = "bot"
        self.responses.append(httpx.Response(200, json={"ok": True}))
        run = await self.process(self.submit(graph, True))
        self.assertEqual(
            json.loads(self.messages[0].content), {"chat_id": "-1", "text": "Amir · Late delivery"}
        )
        self.assertNotIn("placeholder", dump(run))

    async def test_cancel_active_and_pending(self):
        graph = http_flow()
        graph["nodes"][1].update(kind="delay", params={"seconds": 30})
        first = self.submit(graph)
        last = self.submit(graph)
        self.engine.cancel(last)
        worker = asyncio.create_task(self.engine.work_once())
        await asyncio.sleep(0.04)
        self.engine.cancel(first)
        await asyncio.wait_for(worker, 1)
        for rid in (first, last):
            self.assertEqual(self.store.run(rid)["state"], "cancelled")
        self.assertFalse(await self.engine.work_once())

    async def test_schedule_missed_ticks_coalesce(self):
        graph = templates()[3]["flow"]
        graph["nodes"][1]["params"]["connection"] = "api"
        fid = self.store.create(Flow.model_validate(graph))
        self.store.toggle(fid, 1, True)
        self.store.write("UPDATE flows SET due=? WHERE id=?", now() - 7201000, fid)
        self.store.schedule()
        self.store.schedule()
        self.assertGreater(self.store.flow(fid)["due"], now())
        self.assertEqual(
            self.store.all("SELECT origin,live FROM runs"), [{"origin": "schedule", "live": 1}]
        )


class PersistenceTests(TestCase):
    def test_interruption_recovery(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "flow.sqlite3"
            store = Store(path)
            flow = store.flow(store.one("SELECT id FROM flows")["id"])
            a, b = [store.enqueue(flow, {}, "manual") for _ in range(2)]
            self.assertEqual(store.claim()["id"], a)
            store.start_step(a, Flow.model_validate(flow["flow"]).trigger, "running")
            store.db.close()
            store = Store(path)
            try:
                self.assertEqual(store.run(a)["state"], "failed")
                self.assertEqual(store.run(a)["steps"][0]["state"], "failed")
                self.assertEqual(store.claim()["id"], b)
            finally:
                store.db.close()

    @patch("mamad_flow.actions.smtplib.SMTP")
    def test_smtp_tls_and_header_check(self, smtp):
        values = dict(
            sender="me@example.test",
            to="someone@example.test",
            host="smtp.example.test",
            port="587",
            user="me",
            password="test",
        )
        with self.assertRaises(StepError):
            send_mail(values, "Hello\nInvalid", "Hi")
        smtp.assert_not_called()
        send_mail(values, "Hello", "سلام")
        client = smtp.return_value
        self.assertEqual(
            [call[0] for call in client.method_calls], ["starttls", "login", "send_message"]
        )
