import { useEffect, useRef, useState } from "react";
import {
  Webhook,
  Play,
  SquareFunction,
  Braces,
  Split,
  Clock3,
  ShieldCheck,
  Database,
  Globe,
  Mail,
  Send,
  Sparkles,
  Puzzle,
  X,
  Check,
  Clipboard,
  TriangleAlert,
} from "lucide-react";

export const fa = localStorage.getItem("mf-lang") === "fa";
export const T = (en, ir) => (fa ? ir : en);
export const pretty = (v) => JSON.stringify(v, null, 2);
export const stamp = (n) =>
  n
    ? new Date(n).toLocaleString(fa ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "medium" })
    : "—";
export const running = (r) => ["queued", "running"].includes(r?.state);
export const url = (fid) => location.origin + "/hooks/" + fid;
export const blank = () => ({
  name: T("Untitled workflow", "فرایند جدید"),
  sample: {},
  nodes: [
    {
      id: "start",
      kind: "trigger",
      label: T("Start", "شروع"),
      x: 0,
      y: 100,
      params: { mode: "manual", seconds: 3600 },
    },
  ],
  edges: [],
});
export function edgeKey(e) {
  return [e.source, e.port || "out", e.target].join(":");
}
export function recordId() {
  return "n" + window.crypto.randomUUID().slice(0, 8);
}
export const ops = {
  eq: "=",
  ne: "≠",
  gt: ">",
  ge: "≥",
  lt: "<",
  le: "≤",
  contains: T("contains", "شامل"),
  exists: T("exists", "موجود"),
};
export const K = {
  trigger: [T("Trigger", "شروع"), Webhook, "orange", { mode: "manual", seconds: 3600 }],
  set: [T("Set fields", "تعیین فیلدها"), Braces, "blue", { fields: { message: "{{ input.name }}" } }],
  condition: [
    T("Condition", "شرط"),
    Split,
    "violet",
    { left: "{{ input.amount }}", operator: "ge", right: "100" },
  ],
  assert: [
    T("Validate", "اعتبارسنجی"),
    ShieldCheck,
    "green",
    { left: "{{ input.name }}", operator: "exists", right: "", message: "Required value missing" },
  ],
  delay: [T("Delay", "مکث"), Clock3, "amber", { seconds: 2 }],
  record: [T("Save record", "ثبت داده"), Database, "teal", { table: "inbox", fields: {} }],
  http: [T("HTTP request", "درخواست HTTP"), Globe, "blue", { method: "GET", body: {}, connection: "" }],
  email: [
    T("Send email", "ایمیل"),
    Mail,
    "red",
    { subject: "Mamad Flow", text: "{{ input.message }}", connection: "" },
  ],
  telegram: [T("Telegram", "تلگرام"), Send, "sky", { text: "{{ input.message }}", connection: "" }],
  ai: [
    T("Local AI", "هوش مصنوعی محلی"),
    Sparkles,
    "violet",
    { prompt: "{{ input.message }}", model: "qwen2.5:0.5b", connection: "", result: "answer" },
  ],
  plugin: [
    T("Plugin", "افزونه"),
    Puzzle,
    "pink",
    { key: "", value: "{{ input.value }}", result: "result" },
  ],
};
export const remote = ["http", "telegram", "email", "ai"];
export const triggerName = {
  webhook: T("Webhook", "وب‌هوک"),
  manual: T("Manual trigger", "شروع دستی"),
  interval: T("Schedule", "زمان‌بندی"),
};
export function typeLabel(n) {
  return n.kind === "trigger" && Object.hasOwn(triggerName, n.params.mode)
    ? triggerName[n.params.mode]
    : K[n.kind][0];
}
export function Tile({ kind, mode }) {
  const Icon =
    kind === "trigger"
      ? mode === "interval"
        ? Clock3
        : mode === "manual"
          ? Play
          : Webhook
      : K[kind]?.[1] || SquareFunction;
  return (
    <span className={"tile " + K[kind]?.[2]}>
      <Icon size={19} strokeWidth={2} />
    </span>
  );
}
export function details(n) {
  const { kind, params: p } = n;
  const short = (x) => x?.replace(/^\{\{\s*(?:input|data)\.(.+?)\s*\}\}$/, "$1");
  if (kind === "trigger")
    return p.mode === "webhook"
      ? "POST  /hooks/…"
      : p.mode === "interval"
        ? T("Every ", "هر ") + p.seconds + "s"
        : T("On demand", "اجرای دستی");
  if (kind === "condition" || kind === "assert")
    return [
      short(p.left),
      ops[p.operator],
      p.operator === "exists"
        ? ""
        : /^\d+$/.test(p.right)
          ? p.right.length <= 60
            ? BigInt(p.right).toLocaleString("en-US")
            : p.right
          : p.right,
    ].join(" ");
  if (kind === "set") return Object.keys(p.fields || {}).length + T(" output fields", " فیلد خروجی");
  return (
    {
      record: p.table,
      delay: p.seconds + "s",
      http: p.method,
      plugin: p.key,
      ai: p.model,
      email: p.subject,
      telegram: p.text,
    }[kind] || "—"
  );
}
export const statuses = {
  success: T("Succeeded", "موفق"),
  skipped: T("Skipped", "رد شده"),
  queued: T("Queued", "در صف"),
  running: T("Running", "در حال اجرا"),
  failed: T("Failed", "خطا"),
  cancelled: T("Stopped", "متوقف"),
  reused: T("Reused", "بازیابی"),
  retrying: T("Retrying", "تلاش مجدد"),
};
export function Status({ value }) {
  return (
    <span className={"status " + value}>
      <i />
      {statuses[value] || value}
    </span>
  );
}
export function Button({ icon: Icon, label, children, className = "", ...rest }) {
  return (
    <button type="button" className={className} title={label} aria-label={label} {...rest}>
      {Icon && <Icon size={17} />}
      {children}
    </button>
  );
}
export function Modal({ title, onClose, children, wide = false }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label={title}
    >
      <div className="modalhead">
        <h2>{title}</h2>
        <Button className="icon" icon={X} label={T("Close", "بستن")} onClick={onClose} />
      </div>
      <div className="modalbody">{children}</div>
    </dialog>
  );
}
export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <b>{label}</b>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function JsonField({ label, text, onChange, rows = 6 }) {
  return (
    <Field label={label}>
      <textarea
        className="json"
        dir="ltr"
        spellCheck="false"
        rows={rows}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}
export function parse(text) {
  let value;
  try {
    value = JSON.parse(text, (_key, n) => {
      if (
        typeof n === "number" &&
        (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n)))
      ) {
        throw new RangeError();
      }
      return n;
    });
  } catch (error) {
    if (error instanceof RangeError)
      throw Error(
        T(
          "Use quotes around very large numbers to keep all digits.",
          "اعداد خیلی بزرگ رو داخل گیومهٔ انگلیسی بنویس تا رقم‌ها تغییر نکنن.",
        ),
      );
    throw Error(T("Check the JSON syntax.", "ساختار JSON رو بررسی کن."));
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error(T("Expected a JSON object.", "یک شیء JSON وارد کن."));
  return value;
}
export function Copy({ text }) {
  const [ok, set] = useState(false);
  return (
    <Button
      className="icon"
      icon={ok ? Check : Clipboard}
      label={T("Copy", "کپی")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set(true);
          setTimeout(() => set(false), 1500);
        } catch {
          window.prompt(T("Copy text", "کپی متن"), text);
        }
      }}
    />
  );
}
export function ErrorBox({ text }) {
  return text ? (
    <div className="errorbox">
      <TriangleAlert size={16} />
      <span>{text}</span>
    </div>
  ) : null;
}
export async function api(path, method = "GET", body) {
  const res = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Flow-Session": document.querySelector('[name="flow-session"]').content,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  let data;
  try {
    data = await res.json();
  } catch {
    throw Error("Invalid server response.");
  }
  if (!res.ok) {
    const error = Error(data.detail || T("Request failed.", "درخواست انجام نشد."));
    error.status = res.status;
    throw error;
  }
  return data;
}
