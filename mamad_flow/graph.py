"""Data-only graph format. Expressions can read paths but never execute code."""

import json
import re
from collections import deque
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ID = Annotated[str, Field(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,62}$")]
Kind = Literal[
    "trigger",
    "set",
    "condition",
    "record",
    "http",
    "telegram",
    "email",
    "ai",
    "delay",
    "assert",
    "plugin",
]
REMOTE = {"telegram", "email", "http", "ai"}
PARAMS = {
    "trigger": {"mode", "seconds"},
    "set": {"fields"},
    "condition": {"left", "operator", "right"},
    "assert": {"left", "operator", "right", "message"},
    "record": {"table", "fields"},
    "http": {"connection", "method", "body"},
    "ai": {"connection", "prompt", "model", "result"},
    "telegram": {"connection", "text"},
    "email": {"connection", "subject", "text"},
    "delay": {"seconds"},
    "plugin": {"key", "value", "result"},
}
OPS = {"eq", "ne", "gt", "ge", "lt", "le", "contains", "exists"}
EXPR = re.compile(r"\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}")
MAX_DATA = 128 * 1024


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class StepError(Exception):
    def __init__(self, message, retryable=False):
        super().__init__(message)
        self.retryable = retryable


class MissingField(StepError):
    """Only absent paths count as missing during an existence check."""


def dump(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def bounded(data, limit=MAX_DATA):
    try:
        if len(dump(data).encode()) > limit:
            raise StepError("Data exceeds the size limit.")
    except (RecursionError, ValueError, TypeError) as exc:
        raise StepError("Expected finite, JSON-compatible data.") from exc
    return data


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


class Node(Strict):
    id: ID
    kind: Kind
    label: str = Field(min_length=1, max_length=80)
    x: float = Field(ge=-5000, le=5000)
    y: float = Field(ge=-5000, le=5000)
    params: dict[str, Any] = Field(default_factory=dict)
    retries: int = Field(default=0, ge=0, le=3)

    @model_validator(mode="after")
    def fields(self):
        if self.params.keys() - PARAMS[self.kind]:
            raise ValueError(f"Unknown settings on {self.id}")
        if self.kind == "trigger" and self.params.get("mode") not in (
            "manual",
            "webhook",
            "interval",
        ):
            raise ValueError("Choose a valid trigger type")
        for key, value in self.params.items():
            if key in {"fields", "body"}:
                if not isinstance(value, dict):
                    raise ValueError(f"{key} must be a JSON object")
            elif key == "seconds":
                if type(value) is not int or not 1 <= value <= 2592000:
                    raise ValueError("Invalid seconds")
            elif not isinstance(value, str):
                raise ValueError(f"{key} must be a string")
        return self


class Edge(Strict):
    source: ID
    target: ID
    port: Literal["out", "yes", "no"] = "out"


class Flow(Strict):
    name: str = Field(min_length=1, max_length=90)
    nodes: list[Node] = Field(min_length=1, max_length=60)
    edges: list[Edge] = Field(max_length=150)
    sample: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def structure(self):
        try:
            bounded(self.model_dump(), 384 * 1024)
            bounded(self.sample)
            self.order()
        except (Problem, StepError) as exc:
            raise ValueError(str(exc)) from exc
        return self

    @property
    def trigger(self):
        return next(n for n in self.nodes if n.kind == "trigger")

    def order(self):
        nodes = {n.id: n for n in self.nodes}
        if len(nodes) != len(self.nodes):
            raise Problem("Each step needs a unique ID.")
        if sum(n.kind == "trigger" for n in self.nodes) != 1:
            raise Problem("A flow requires exactly one trigger.")
        degree = dict.fromkeys(nodes, 0)
        outgoing: dict[str, list[str]] = {k: [] for k in nodes}
        seen = set()
        for edge in self.edges:
            u, v = edge.source, edge.target
            if u not in nodes or v not in nodes or u == v or nodes[v].kind == "trigger":
                raise Problem("Invalid connection.")
            if (nodes[u].kind == "condition") != (edge.port in {"yes", "no"}):
                raise Problem("Invalid output port.")
            if (u, v, edge.port) in seen:
                raise Problem("Duplicate connection.")
            seen.add((u, v, edge.port))
            outgoing[u].append(v)
            degree[v] += 1
        queue = deque(n for n, count in degree.items() if not count)
        ordered = []
        while queue:
            u = queue.popleft()
            ordered.append(nodes[u])
            for v in outgoing[u]:
                degree[v] -= 1
                if degree[v] == 0:
                    queue.append(v)
        if len(ordered) != len(nodes):
            raise Problem("Cycles are not allowed.")
        return ordered

    def issues(self, connections, plugins, live=False, automated=False):
        errors = []
        connected = {edge.target for edge in self.edges}
        for node in self.nodes:
            p = node.params
            kind = node.kind

            def error(msg, n=node):
                errors.append({"node": n.id, "message": msg})

            if kind != "trigger" and node.id not in connected:
                error("Connect this step to the flow.")
            if kind == "trigger":
                if p.get("mode") not in {"manual", "webhook", "interval"}:
                    error("Choose a trigger type.")
                if p.get("mode") == "interval" and p.get("seconds", 0) < 10:
                    error("Minimum schedule interval is 10 seconds.")
                if automated and p.get("mode") == "manual":
                    error("Choose Webhook or Schedule before activation.")
            if kind in {"condition", "assert"}:
                if p.get("operator") not in OPS or not p.get("left"):
                    error("Set a field and comparison operator.")
                if kind == "condition" and not any(e.source == node.id for e in self.edges):
                    error("Connect at least one branch.")
            if kind == "delay" and not 1 <= p.get("seconds", 0) <= 60:
                error("Delay must be 1–60 seconds.")
            if kind == "set" and not p.get("fields"):
                error("Provide at least one output field.")
            if kind == "record" and not p.get("table", "").strip():
                error("Choose a collection name.")
            if kind == "plugin" and p.get("key") not in plugins:
                error("Enable the required plugin in the library.")
            if kind in REMOTE:
                if live and connections.get(p.get("connection")) != kind:
                    error("Choose a matching connection for live delivery.")
                required = {
                    "ai": ["prompt", "model"],
                    "email": ["subject", "text"],
                    "telegram": ["text"],
                    "http": ["method"],
                }[kind]
                if not all(p.get(k, "").strip() for k in required):
                    error("Complete the action settings.")
                if kind == "http" and p.get("method") not in {"GET", "POST", "PUT"}:
                    error("Unsupported HTTP method.")
        return errors


def lookup(ctx, path):
    current = ctx
    for part in path.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        elif (
            isinstance(current, list)
            and part.isdigit()
            and len(part) < 7
            and int(part) < len(current)
        ):
            current = current[int(part)]
        else:
            raise MissingField(f"Missing field: {path[:240]}")
    return current


def render(value, ctx):
    """Single-pass interpolation. A full reference keeps the original JSON type."""
    budget = [MAX_DATA]

    def spend(val):
        budget[0] -= len(dump(val).encode())
        if budget[0] < 0:
            raise StepError("Expanded input exceeds 128 KiB.")
        return val

    def walk(v):
        if isinstance(v, dict):
            return {k: walk(x) for k, x in v.items()}
        if isinstance(v, list):
            return [walk(x) for x in v]
        if not isinstance(v, str):
            return spend(v)
        match = EXPR.fullmatch(v)
        if match:
            return spend(lookup(ctx, match[1]))

        def replace(m):
            item = spend(lookup(ctx, m[1]))
            return item if isinstance(item, str) else dump(item)

        return EXPR.sub(replace, v)

    return bounded(walk(value))


def number(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise StepError("Comparison needs two numeric values.")
    try:
        result = Decimal(str(value).replace("٫", "."))
    except InvalidOperation as exc:
        raise StepError("Comparison needs two numeric values.") from exc
    if not result.is_finite():
        raise StepError("Comparison needs two numeric values.")
    return result


def compare(p: dict[str, Any], ctx: dict[str, Any]) -> bool:
    op = p["operator"]
    try:
        left = render(p["left"], ctx)
    except MissingField:
        if op == "exists":
            return False
        raise
    if op == "exists":
        return left is not None and left != ""
    right = render(p.get("right", ""), ctx)
    if op == "contains":
        return str(right) in str(left)
    if op in {"eq", "ne"}:
        same = (
            left == right
            if isinstance(right, (dict, list))
            else str(left).casefold() == str(right).casefold()
        )
        return same if op == "eq" else not same
    a, b = number(left), number(right)
    return {"lt": a < b, "gt": a > b, "le": a <= b, "ge": a >= b}[op]
