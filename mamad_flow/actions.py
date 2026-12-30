"""Fixed-destination connectors and an opt-in registry of local text tools."""

import asyncio
import json
import re
import smtplib
import ssl
from collections.abc import Callable
from dataclasses import dataclass
from email.message import EmailMessage
from importlib.metadata import entry_points
from typing import Literal
from urllib.parse import urlparse

import httpx
from pydantic import Field, model_validator

from .graph import REMOTE, Problem, StepError, Strict, bounded, compare, render


class Connection(Strict):
    name: str = Field(min_length=1, max_length=64)
    kind: Literal["http", "telegram", "email", "ai"]
    values: dict[str, str]

    @model_validator(mode="after")
    def check(self):
        v = self.values
        fields = {
            "http": ({"url"}, {"token"}),
            "telegram": ({"token", "chat_id"}, set()),
            "ai": ({"url"}, {"token"}),
            "email": ({"host", "port", "user", "password", "sender", "to"}, set()),
        }
        required, optional = fields[self.kind]
        if (
            v.keys() - (required | optional)
            or not all(v.get(k) for k in required)
            or any(len(x) > 4096 or "\n" in x or "\r" in x for x in v.values())
        ):
            raise ValueError("Incomplete or invalid connection fields")
        if self.kind in ("http", "ai"):
            u = urlparse(v["url"])
            if not u.hostname or u.username or u.password or u.fragment or u.port == 0:
                raise ValueError("Invalid address")
            if self.kind == "http" and u.scheme != "https":
                raise ValueError("Use a fixed HTTPS endpoint")
            if self.kind == "ai" and (
                u.hostname not in {"127.0.0.1", "localhost", "::1"}
                or u.scheme != "http"
                or u.path.rstrip("/")
                or u.query
            ):
                raise ValueError("AI requires a loopback origin without /v1")
        if self.kind == "telegram" and not re.fullmatch(r"[0-9]+:[\w-]{8,}", v["token"]):
            raise ValueError("Invalid bot token")
        if self.kind == "email":
            if v["port"] not in {"465", "587"}:
                raise ValueError("Use SMTP port 465 or 587")
            if any(not re.fullmatch(r"[^@\s,<>]+@[^@\s,<>]+", v[k]) for k in ("sender", "to")):
                raise ValueError("Enter one sender and recipient address")
        return self


@dataclass(frozen=True)
class Plugin:
    title: str
    description: str
    function: Callable[[str], str]


def phone(raw):
    digits = re.sub(
        r"[\s()-]", "", raw.translate(str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789"))
    )
    match = re.fullmatch(r"(?:\+98|0098|98|0)?(9[0-9]{9})", digits)
    if not match:
        raise ValueError
    return "+98" + match[1]


def registry(allowed=()):
    plugins = {
        "iran_mobile": Plugin("Iranian mobile", "Convert local and Persian digits to +98.", phone),
        "toman": Plugin(
            "Toman formatter", "Format an integer amount in tomans.", lambda x: f"{int(x):,} تومان"
        ),
        "clean": Plugin(
            "Clean text", "Trim and collapse repeated whitespace.", lambda x: " ".join(x.split())
        ),
    }
    for key in allowed:
        found = entry_points(group="mamad_flow.plugins", name=key)
        if len(found) != 1 or key in plugins or not re.fullmatch(r"[a-zA-Z0-9_-]+", key):
            raise Problem("Unknown or duplicate installed plugin.")
        plugin = next(iter(found)).load()
        if not isinstance(plugin, Plugin):
            raise Problem("Plugin entry point must expose a Plugin.")
        plugins[key] = plugin
    return plugins


def send_mail(v, subject, content):
    if "\n" in subject or "\r" in subject:
        raise StepError("Email subject cannot contain a newline.")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = v["sender"], v["to"], subject
    msg.set_content(content)
    context = ssl.create_default_context()
    client: smtplib.SMTP
    if v["port"] == "465":
        client = smtplib.SMTP_SSL(v["host"], 465, timeout=12, context=context)
    else:
        client = smtplib.SMTP(v["host"], 587, timeout=12)
    with client:
        if v["port"] == "587":
            client.starttls(context=context)
        client.login(v["user"], v["password"])
        client.send_message(msg)


class Actions:
    def __init__(self, plugins=None, transport=None, mail=send_mail):
        self.plugins = plugins if plugins is not None else registry()
        self.http = httpx.AsyncClient(
            timeout=httpx.Timeout(45, connect=6),
            trust_env=False,
            follow_redirects=False,
            transport=transport,
        )
        self.mail = mail

    async def close(self):
        await self.http.aclose()

    async def request(self, method, url, payload=None, token="", key=""):
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        if key and method != "GET":
            headers["Idempotency-Key"] = key
        try:
            # A single worker owns this client. Never forward cookies from a previous step.
            self.http.cookies.clear()
            async with (
                asyncio.timeout(90),
                self.http.stream(method, url, json=payload, headers=headers) as res,
            ):
                if not 200 <= res.status_code < 300:
                    code = res.status_code
                    raise StepError(
                        f"Destination returned HTTP {code}.", code == 429 or code >= 500
                    )
                raw = bytearray()
                async for chunk in res.aiter_bytes(chunk_size=8192):
                    raw.extend(chunk)
                    if len(raw) > 100000:
                        raise StepError("Response exceeded 100 KB.")
                content = raw.decode(errors="replace")
                if token:
                    content = content.replace(token, "[redacted]")
                try:
                    body = json.loads(content)
                except ValueError:
                    body = content
                return {"status": res.status_code, "response": body}
        except (httpx.HTTPError, httpx.InvalidURL, UnicodeError, TimeoutError) as e:
            raise StepError(
                "Network request failed. Check destination and credentials.", True
            ) from e

    async def execute(self, node, ctx, connection, live, key):
        """Return the node's output and the chosen output handle."""
        kind, p = node.kind, node.params

        def value(field):
            return str(render(p.get(field, ""), ctx))

        if kind == "trigger":
            return ctx["input"], "out"
        if kind == "set":
            return render(p["fields"], ctx), "out"
        if kind == "record":
            return render(p["fields"], ctx) if p.get("fields") else ctx["data"], "out"
        if kind == "condition":
            matched = compare(p, ctx)
            return {"matched": matched}, "yes" if matched else "no"
        if kind == "assert":
            if not compare(p, ctx):
                raise StepError(value("message") or "Validation failed.")
            return {"validated": True}, "out"
        if kind == "delay":
            await asyncio.sleep(p["seconds"])
            return {"waited": p["seconds"]}, "out"
        if kind == "plugin":
            try:
                plugin = self.plugins[p["key"]]
                result = await asyncio.to_thread(plugin.function, value("value"))
                if not isinstance(result, str):
                    raise TypeError
                return {p.get("result") or "result": result}, "out"
            except Exception as e:
                raise StepError("Plugin failed. Check its input and installation.") from e
        if kind not in REMOTE:
            raise StepError("Unknown action.")
        if kind == "http":
            body = render(p.get("body", {}), ctx) if p["method"] != "GET" else None
            draft = {"method": p["method"], "body": body}
        elif kind == "ai":
            draft = {"model": p["model"], "prompt": value("prompt")}
        else:
            draft = {"text": value("text")}
            if kind == "email":
                draft["subject"] = value("subject")
        if not live:
            output = {"preview": True, "request": draft}
            if kind == "ai":
                output[p.get("result") or "answer"] = "[AI preview]"
            if kind == "http":
                output.update(status=None, response={})
            return output, "out"
        if not connection or connection["kind"] != kind:
            raise StepError("This connection is missing or incompatible.")
        v = connection["values"]
        if kind == "http":
            return await self.request(p["method"], v["url"], body, v.get("token", ""), key), "out"
        if kind == "ai":
            if p["model"].lower().endswith(("-cloud", ":cloud")):
                raise StepError("Choose a local model.")
            response = await self.request(
                "POST",
                v["url"].rstrip("/") + "/v1/chat/completions",
                {
                    "model": p["model"],
                    "messages": [{"role": "user", "content": draft["prompt"]}],
                    "max_tokens": 500,
                    "stream": False,
                },
                v.get("token", ""),
            )
            try:
                text = response["response"]["choices"][0]["message"]["content"]
                if not isinstance(text, str):
                    raise TypeError
            except (TypeError, KeyError, IndexError) as e:
                raise StepError("Unexpected AI response.") from e
            return {p.get("result") or "answer": text}, "out"
        if kind == "telegram":
            result = await self.request(
                "POST",
                "https://api.telegram.org/bot" + v["token"] + "/sendMessage",
                {"chat_id": v["chat_id"], "text": draft["text"]},
            )
            if not isinstance(result["response"], dict) or not result["response"].get("ok"):
                raise StepError("Telegram did not accept the message.")
        else:
            try:
                await asyncio.to_thread(self.mail, v, draft["subject"], draft["text"])
            except (OSError, smtplib.SMTPException, ValueError) as e:
                raise StepError("Email delivery failed. Check SMTP settings.") from e
        return bounded({"delivered": True}), "out"
