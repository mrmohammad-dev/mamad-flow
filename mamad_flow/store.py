"""Single-process SQLite queue and event journal. Every run owns a frozen graph."""

import hashlib
import json
import secrets
import sqlite3
import time
from pathlib import Path

from .graph import Flow, Problem, bounded, dump


def uid():
    return secrets.token_hex(12)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def now():
    return int(time.time() * 1000)


def templates():
    items = []
    for path in sorted(Path(__file__).with_name("templates").glob("*.json")):
        row = json.loads(path.read_text(encoding="utf-8"))
        row["flow"] = Flow.model_validate(row["flow"]).model_dump()
        items.append(row)
    return items


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        if str(path) != ":memory:":
            Path(path).chmod(0o600)
        self.db.executescript("""
            PRAGMA foreign_keys=ON;
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS flows(
                id TEXT PRIMARY KEY, name TEXT, rev INTEGER, body TEXT, updated INTEGER,
                active INTEGER DEFAULT 0, due INTEGER, hook TEXT);
            CREATE TABLE IF NOT EXISTS versions(
                flow TEXT REFERENCES flows(id) ON DELETE CASCADE,
                rev INTEGER,body TEXT,created INTEGER, PRIMARY KEY(flow,rev));
            CREATE TABLE IF NOT EXISTS connections(
                id TEXT PRIMARY KEY,kind TEXT,name TEXT,config TEXT);
            CREATE TABLE IF NOT EXISTS plugins(key TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS runs(
                id TEXT PRIMARY KEY, flow TEXT REFERENCES flows(id) ON DELETE CASCADE,
                rev INTEGER,name TEXT,graph TEXT,payload TEXT,live INTEGER,origin TEXT,
                parent TEXT,state TEXT,created INTEGER,started INTEGER,ended INTEGER,
                error TEXT,dedupe TEXT, lineage TEXT, UNIQUE(flow,dedupe));
            CREATE INDEX IF NOT EXISTS queue ON runs(state,created);
            CREATE INDEX IF NOT EXISTS history ON runs(flow,created);
            CREATE TABLE IF NOT EXISTS steps(
                run TEXT REFERENCES runs(id) ON DELETE CASCADE,
                node TEXT,label TEXT,kind TEXT,state TEXT,started INTEGER,ended INTEGER,
                attempts INTEGER,output TEXT,port TEXT,error TEXT, PRIMARY KEY(run,node));
            CREATE TABLE IF NOT EXISTS records(
                id TEXT PRIMARY KEY,run TEXT REFERENCES runs(id) ON DELETE CASCADE,
                node TEXT,collection TEXT,body TEXT,created INTEGER, UNIQUE(run,node));
        """)
        with self.db:
            self.db.execute(
                "UPDATE runs SET state='failed',ended=?,error='Interrupted by server restart' WHERE state='running'",
                (now(),),
            )
            self.db.execute(
                "UPDATE steps SET state='failed',ended=?,error='Interrupted' WHERE state IN ('running','retrying')",
                (now(),),
            )
        if not self.one("SELECT 1 FROM flows"):
            self.create(Flow.model_validate(templates()[0]["flow"]))

    def all(self, q, *values):
        return [dict(row) for row in self.db.execute(q, values)]

    def one(self, q, *values):
        row = self.db.execute(q, values).fetchone()
        return dict(row) if row else None

    def write(self, q, *values):
        with self.db:
            return self.db.execute(q, values).rowcount

    def create(self, flow):
        fid = uid()
        body = flow.model_dump_json()
        with self.db:
            self.db.execute(
                "INSERT INTO flows(id,name,rev,body,updated) VALUES(?,?,1,?,?)",
                (fid, flow.name, body, now()),
            )
            self.db.execute("INSERT INTO versions VALUES(?,1,?,?)", (fid, body, now()))
        return fid

    def flow(self, fid):
        row = self.one("SELECT * FROM flows WHERE id=?", fid)
        if not row:
            raise Problem("Workflow not found.", 404)
        row["flow"] = json.loads(row.pop("body"))
        row["active"] = bool(row["active"])
        row["has_hook"] = bool(row.pop("hook"))
        return row

    def save(self, fid, rev, flow):
        body = flow.model_dump_json()
        with self.db:
            changed = self.db.execute(
                """UPDATE flows SET name=?,rev=rev+1,body=?,updated=?,active=0,due=NULL
                          WHERE id=? AND rev=?""",
                (flow.name, body, now(), fid, rev),
            ).rowcount
            if not changed:
                raise Problem("This workflow changed in another tab. Reload before saving.", 409)
            self.db.execute("INSERT INTO versions VALUES(?,?,?,?)", (fid, rev + 1, body, now()))
        return self.flow(fid)

    def toggle(self, fid, rev, active):
        row = self.flow(fid)
        if row["rev"] != rev:
            raise Problem("This version is out of date.", 409)
        p = Flow.model_validate(row["flow"]).trigger.params
        due = None
        if active and p["mode"] == "webhook" and not row["has_hook"]:
            raise Problem("Create a webhook key first.")
        if active and p["mode"] == "interval":
            due = now() + p["seconds"] * 1000
        self.write("UPDATE flows SET active=?,due=? WHERE id=?", active, due, fid)
        return self.flow(fid)

    def webhook_key(self, fid):
        self.flow(fid)
        secret = secrets.token_urlsafe(32)
        self.write("UPDATE flows SET hook=? WHERE id=?", digest(secret), fid)
        return secret

    def authenticate(self, fid, token):
        row = self.one("SELECT hook FROM flows WHERE id=? AND active=1", fid)
        if not row or not row["hook"] or not secrets.compare_digest(row["hook"], digest(token)):
            raise Problem("Invalid or inactive webhook.", 401)
        flow = self.flow(fid)
        if Flow.model_validate(flow["flow"]).trigger.params["mode"] != "webhook":
            raise Problem("Invalid or inactive webhook.", 401)
        return flow

    def connections(self):
        return {r["id"]: r["kind"] for r in self.all("SELECT id,kind FROM connections")}

    def connection(self, key):
        row = self.one("SELECT * FROM connections WHERE id=?", key)
        if row:
            row["values"] = json.loads(row.pop("config"))
        return row

    def installed(self):
        return {r["key"] for r in self.all("SELECT key FROM plugins")}

    def enqueue(self, flow, payload, origin, live=False, dedupe=None, parent=None, due=None):
        bounded(payload)
        fid = flow["id"]
        rid = uid()
        if dedupe:
            prev = self.one("SELECT id,payload FROM runs WHERE flow=? AND dedupe=?", fid, dedupe)
            if prev:
                # Compare canonical object order without treating True as 1.
                if json.dumps(json.loads(prev["payload"]), sort_keys=True) != json.dumps(
                    payload, sort_keys=True
                ):
                    raise Problem("Idempotency key already used with a different payload.", 409)
                return prev["id"]
        if self.one("SELECT count(*) n FROM runs WHERE state='queued'")["n"] >= 100:
            raise Problem("Queue full. Try again later.", 429)
        with self.db:
            self.db.execute(
                """INSERT INTO runs
                (id,flow,rev,name,graph,payload,live,origin,parent,state,created,dedupe,lineage)
                VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?,?)""",
                (
                    rid,
                    fid,
                    flow["rev"],
                    flow["name"],
                    dump(flow["flow"]),
                    dump(payload),
                    live,
                    origin,
                    parent["id"] if parent else None,
                    now(),
                    dedupe,
                    parent["lineage"] if parent else rid,
                ),
            )
            if due is not None:
                self.db.execute("UPDATE flows SET due=? WHERE id=?", (due, fid))
            if parent:
                self.db.execute(
                    """INSERT INTO steps
                    SELECT ?,node,label,kind,'reused',?,?,0,output,port,NULL FROM steps
                    WHERE run=? AND state IN ('success','reused')""",
                    (rid, now(), now(), parent["id"]),
                )
        return rid

    def schedule(self):
        current = now()
        for row in self.all("SELECT id,due FROM flows WHERE active=1 AND due<=?", current):
            flow = self.flow(row["id"])
            interval = Flow.model_validate(flow["flow"]).trigger.params["seconds"] * 1000
            next_due = row["due"] + ((current - row["due"]) // interval + 1) * interval
            try:
                self.enqueue(
                    flow,
                    flow["flow"]["sample"],
                    "schedule",
                    True,
                    "tick:" + str(row["due"]),
                    due=next_due,
                )
            except Problem:
                break

    def claim(self):
        with self.db:
            row = self.one("SELECT * FROM runs WHERE state='queued' ORDER BY created,rowid LIMIT 1")
            if row:
                self.db.execute(
                    "UPDATE runs SET state='running',started=? WHERE id=?", (now(), row["id"])
                )
        return row

    def run(self, rid):
        row = self.one("SELECT * FROM runs WHERE id=?", rid)
        if not row:
            raise Problem("Run not found.", 404)
        row["payload"] = json.loads(row["payload"])
        row["graph"] = json.loads(row["graph"])
        row["steps"] = self.all("SELECT * FROM steps WHERE run=? ORDER BY rowid", rid)
        for step in row["steps"]:
            if step["output"] is not None:
                step["output"] = json.loads(step["output"])
        return row

    def start_step(self, rid, node, state):
        self.write(
            """INSERT INTO steps(run,node,label,kind,state,started,attempts) VALUES(?,?,?,?,?,?,0)""",
            rid,
            node.id,
            node.label,
            node.kind,
            state,
            now(),
        )

    def finish_step(self, rid, node, output, port):
        data = dump(output)
        with self.db:
            if node.kind == "record":
                self.db.execute(
                    "INSERT INTO records VALUES (?,?,?,?,?,?)",
                    (uid(), rid, node.id, node.params["table"], data, now()),
                )
            self.db.execute(
                "UPDATE steps SET state='success',ended=?,output=?,port=?,error=NULL WHERE run=? AND node=?",
                (now(), data, port, rid, node.id),
            )

    def finish(self, rid, state, error=None):
        with self.db:
            self.db.execute(
                "UPDATE runs SET state=?,ended=?,error=? WHERE id=?", (state, now(), error, rid)
            )
            self.db.execute(
                "UPDATE steps SET state=?,ended=?,error=? WHERE run=? AND state IN ('running','retrying')",
                (state, now(), error, rid),
            )
