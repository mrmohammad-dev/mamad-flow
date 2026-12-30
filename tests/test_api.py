import re
import time
from tempfile import TemporaryDirectory
from unittest import TestCase

from fastapi.testclient import TestClient
from filelock import Timeout

from mamad_flow.api import create_app

BASE = "http://127.0.0.1:8787"


def login(client):
    home = client.get("/")
    client.headers["X-Flow-Session"] = re.search(
        r'name="flow-session" content="([^"]+)', home.text
    )[1]


class ApiTests(TestCase):
    def setUp(self):
        self.folder = self.enterContext(TemporaryDirectory())
        self.c = self.enterContext(
            TestClient(create_app(self.folder, background=False), base_url=BASE)
        )
        login(self.c)
        self.workspace = self.c.get("/api/workspace").json()
        self.fid = self.workspace["flows"][0]["id"]
        self.path = "/api/flows/" + self.fid
        self.flow = self.c.get(self.path).json()["flow"]
        self.hook = "/hooks/" + self.fid

    def activate(self):
        key = self.c.post(self.path + "/key").json()["key"]
        res = self.c.put(self.path + "/active", json={"active": True, "rev": 1})
        self.assertTrue(res.json()["active"])
        return {"Authorization": "Bearer " + key}

    def test_local_session_and_static_build(self):
        self.assertEqual(self.c.get("/health").json(), {"status": "ok"})
        self.assertEqual(
            self.c.get("/api/workspace", headers={"X-Flow-Session": "wrong"}).status_code, 403
        )
        self.assertEqual(
            self.c.get("/api/workspace", headers={"sec-fetch-site": "cross-site"}).status_code, 403
        )
        self.assertEqual(self.c.get("/", headers={"host": "untrusted.example"}).status_code, 400)
        for file in (
            "app.js",
            "app.css",
            "theme.css",
            "mark.svg",
            "inter.woff2",
            "Vazirmatn.woff2",
        ):
            self.assertEqual(self.c.get("/static/" + file).status_code, 200)

    def test_second_worker_rejected(self):
        with self.assertRaises(Timeout), TestClient(create_app(self.folder), base_url=BASE):
            self.fail("Two workers acquired the same workspace")

    def test_hook_key_rotation(self):
        self.assertEqual(
            self.c.put(self.path + "/active", json={"active": True, "rev": 1}).status_code, 400
        )
        old = self.activate()
        self.assertEqual(self.c.post(self.hook, json={}).status_code, 401)
        new = self.c.post(self.path + "/key").json()["key"]
        self.assertNotIn(new, self.c.get(self.path).text)
        self.assertEqual(self.c.post(self.hook, json={}, headers=old).status_code, 401)
        self.assertEqual(
            self.c.post(self.hook, json={}, headers={"Authorization": "Bearer " + new}).status_code,
            202,
        )

    def test_idempotency(self):
        headers = self.activate() | {"Idempotency-Key": "order-1"}
        first = self.c.post(self.hook, json={"id": 1, "value": "الف"}, headers=headers)
        repeat = self.c.post(self.hook, json={"value": "الف", "id": 1}, headers=headers)
        other = self.c.post(self.hook, json={"value": "الف", "id": True}, headers=headers)
        self.assertEqual(first.status_code, 202)
        self.assertEqual(first.json(), repeat.json())
        self.assertEqual(other.status_code, 409)
        self.assertEqual(len(self.c.get(self.path + "/runs").json()), 1)

    def test_hook_limits(self):
        headers = self.activate()
        for data, code in [
            (b"[]", 400),
            (b"{", 400),
            (b" " * 131073, 413),
            (b'{"x":Infinity}', 422),
        ]:
            self.assertEqual(
                self.c.post(self.hook, content=data, headers=headers).status_code, code
            )
        self.assertEqual(self.c.get(self.path + "/runs").json(), [])

    def test_version_conflict_and_automation_pause(self):
        auth = self.activate()
        body = {"rev": 1, "flow": self.flow | {"name": "Edited"}}
        updated = self.c.put(self.path, json=body).json()
        self.assertEqual(updated["rev"], 2)
        self.assertFalse(updated["active"])
        self.assertEqual(self.c.post(self.hook, json={}, headers=auth).status_code, 401)
        self.assertEqual(self.c.put(self.path, json=body).status_code, 409)
        self.assertEqual(self.c.post(self.path + "/run", json={"rev": 1}).status_code, 409)
        self.assertEqual(self.c.get(self.path + "/versions/1").json(), self.flow)
        self.assertEqual([x["rev"] for x in self.c.get(self.path + "/versions").json()], [2, 1])

    def test_queued_cancel_resume_and_delete(self):
        rid = self.c.post(self.path + "/run", json={"rev": 1}).json()["id"]
        url = "/api/runs/" + rid
        self.assertEqual(self.c.delete(self.path + "?rev=1").status_code, 409)
        self.assertEqual(self.c.post(url + "/resume").status_code, 409)
        self.assertEqual(self.c.post(url + "/cancel").status_code, 200)
        self.assertEqual(self.c.get(url).json()["state"], "cancelled")
        new = self.c.post(url + "/resume").json()["id"]
        self.assertNotEqual(new, rid)
        self.c.post("/api/runs/" + new + "/cancel")
        self.assertEqual(self.c.delete(self.path + "?rev=1").status_code, 200)
        self.assertEqual(self.c.get(url).status_code, 404)

    def test_connection_redaction_and_protection(self):
        graph = self.workspace["templates"][3]["flow"]
        path = "/api/flows/" + self.c.post("/api/flows", json=graph).json()["id"]
        self.assertEqual(self.c.post(path + "/run", json={"rev": 1, "live": True}).status_code, 422)
        dest = {
            "kind": "http",
            "name": "API",
            "values": {"url": "https://example.test", "token": "test-secret"},
        }
        key = self.c.post("/api/connections", json=dest).json()["id"]
        self.assertNotIn("test-secret", self.c.get("/api/workspace").text)
        dest["values"]["url"] = "invalid"
        bad = self.c.post("/api/connections", json=dest)
        self.assertEqual(bad.status_code, 422)
        self.assertNotIn("test-secret", bad.text)
        graph["nodes"][1]["params"]["connection"] = key
        self.c.put(path, json={"rev": 1, "flow": graph}).raise_for_status()
        self.c.put(path + "/active", json={"active": True, "rev": 2}).raise_for_status()
        self.assertEqual(self.c.delete("/api/connections/" + key).status_code, 409)
        self.c.put(path + "/active", json={"active": False, "rev": 2}).raise_for_status()
        self.assertEqual(self.c.delete("/api/connections/" + key).status_code, 200)

    def test_plugin_enablement(self):
        graph = self.workspace["templates"][4]["flow"]
        path = "/api/plugins/iran_mobile"
        self.assertTrue(self.c.post("/api/validate", json=graph).json()["issues"])
        self.assertEqual(self.c.put(path, json={"enabled": True}).status_code, 200)
        self.assertFalse(self.c.post("/api/validate", json=graph).json()["issues"])
        self.assertEqual(
            self.c.put("/api/plugins/unknown", json={"enabled": True}).status_code, 404
        )

    def test_worker_end_to_end(self):
        with TemporaryDirectory() as folder, TestClient(create_app(folder), base_url=BASE) as c:
            login(c)
            fid = c.get("/api/workspace").json()["flows"][0]["id"]
            path = "/api/flows/" + fid
            rid = c.post(path + "/run", json={"rev": 1, "payload": self.flow["sample"]}).json()[
                "id"
            ]
            until = time.monotonic() + 4
            while time.monotonic() < until:
                run = c.get("/api/runs/" + rid).json()
                if run["state"] == "success":
                    break
                time.sleep(0.025)
            self.assertEqual(run["state"], "success")
            records = c.get(path + "/records").json()
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0]["body"]["queue"], "priority")
            self.assertFalse(records[0]["live"])
