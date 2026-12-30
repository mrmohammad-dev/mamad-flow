import { useState } from "react";
import {
  Plus,
  Trash2,
  ArrowLeft,
  KeyRound,
  Check,
  LockKeyhole,
  ArrowRight,
  AlertCircle,
} from "lucide-react";
import {
  Field,
  JsonField,
  ErrorBox,
  Button,
  Modal,
  Copy,
  Tile,
  T,
  api,
  remote,
  ops,
  K,
  triggerName,
  pretty,
  parse,
  url,
} from "./common";

const t = (a, b) => T(a, b);
export function EditNode({ item, space, onClose, onSave, onRemove, onConnections }) {
  const [node, setNode] = useState({ ...item });
  const [err, setErr] = useState("");
  const kind = node.kind,
    p = node.params;
  const [raw, setRaw] = useState(item.draftBody ?? pretty(p.fields || p.body || {}));
  const change = (key, v) => setNode({ ...node, params: { ...p, [key]: v } });
  function text(key, title, multi = false, hint = "") {
    const Control = multi ? "textarea" : "input";
    return (
      <Field label={title} hint={hint}>
        <Control dir="auto" value={p[key] ?? ""} onChange={(e) => change(key, e.target.value)} rows={4} />
      </Field>
    );
  }
  function choices(key, title, options, placeholder = false) {
    return (
      <Field label={title}>
        <select
          dir={key === "operator" ? "ltr" : undefined}
          value={p[key] || ""}
          onChange={(e) => change(key, e.target.value)}
        >
          {placeholder && <option value="">{t("Select…", "انتخاب…")}</option>}
          {Object.entries(options).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  function submit(e) {
    e.preventDefault();
    try {
      const params = { ...p };
      if (["set", "record"].includes(kind)) params.fields = parse(raw);
      if (kind === "http") params.body = parse(raw);
      if (!node.label.trim()) throw Error(t("Give this step a name.", "اسم مرحله را وارد کن."));
      if (kind === "delay" || (kind === "trigger" && p.mode === "interval")) {
        if (
          !Number.isInteger(p.seconds) ||
          p.seconds < (kind === "delay" ? 1 : 10) ||
          p.seconds > (kind === "delay" ? 60 : 2592000)
        )
          throw Error(t("Check the interval.", "بازه را بررسی کن."));
      }
      const saved = { ...node, label: node.label.trim(), params };
      delete saved.draftBody;
      onSave(saved);
    } catch (ex) {
      setErr(ex.message);
    }
  }
  return (
    <Modal title={t("Step settings", "تنظیم مرحله")} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="node-header">
          <Tile kind={kind} mode={p.mode} />
          <b>{K[kind][0]}</b>
          <code dir="ltr">{node.id}</code>
        </div>
        <Field label={t("Step name", "نام مرحله")}>
          <input
            maxLength={80}
            required
            dir="auto"
            value={node.label}
            onChange={(e) => setNode({ ...node, label: e.target.value })}
          />
        </Field>
        {kind === "trigger" && (
          <>
            {choices("mode", t("Start when", "روش شروع"), triggerName)}
            {p.mode === "webhook" && (
              <p>
                {t(
                  "Open Activation on the toolbar to generate a secret and accept webhook requests.",
                  "برای ساخت کلید و دریافت درخواست، از نوار بالا گزینهٔ فعال‌سازی را باز کن.",
                )}
              </p>
            )}
            {p.mode === "interval" && (
              <p>
                {t(
                  "The scheduler uses your saved test input. The app must be running.",
                  "زمان‌بندی از ورودی ذخیره‌شده استفاده می‌کند. سرور باید روشن بماند.",
                )}
              </p>
            )}
          </>
        )}
        {(kind === "delay" || (kind === "trigger" && p.mode === "interval")) && (
          <Field
            label={
              kind === "delay"
                ? t("Wait in seconds (1–60)", "مکث بر حسب ثانیه (۱ تا ۶۰)")
                : t("Repeat every (seconds, minimum 10)", "تکرار بر حسب ثانیه، حداقل ۱۰")
            }
          >
            <input
              type="number"
              value={p.seconds || ""}
              onChange={(e) => change("seconds", Number(e.target.value))}
            />
          </Field>
        )}
        {kind === "record" &&
          text(
            "table",
            t("Collection", "نام مجموعه"),
            false,
            t("See saved items in Records.", "موارد ذخیره‌شده را در بخش داده‌ها ببین."),
          )}
        {["set", "record"].includes(kind) && (
          <JsonField
            label={
              kind === "set"
                ? t("Fields to add · JSON", "فیلدهای جدید · JSON")
                : t("Record fields · {} saves all data", "فیلدها · برای همهٔ داده‌ها {}")
            }
            text={raw}
            onChange={setRaw}
          />
        )}
        {["assert", "condition"].includes(kind) && (
          <>
            {text("left", t("Value or reference", "مقدار یا ارجاع"))}
            <div className="pair">
              {choices("operator", t("Compare", "مقایسه"), ops)}
              {p.operator !== "exists" && text("right", t("Against", "مقدار دوم"))}
            </div>
            {kind === "assert" && text("message", t("Failure message", "پیام خطا"))}
          </>
        )}
        {remote.includes(kind) && (
          <>
            {choices(
              "connection",
              t("Connection", "اتصال"),
              Object.fromEntries(
                space.connections.filter((c) => c.kind === kind).map((c) => [c.id, c.name]),
              ),
              true,
            )}
            <button
              type="button"
              className="link"
              onClick={() => onConnections(kind, { ...node, draftBody: raw })}
            >
              {t("Manage connections", "مدیریت اتصال‌ها")} <ArrowRight size={14} />
            </button>
            {kind === "http" && (
              <>
                {choices("method", t("Method", "روش"), { GET: "GET", POST: "POST", PUT: "PUT" })}
                {p.method !== "GET" && (
                  <JsonField
                    label={t("Request body · JSON", "بدنهٔ درخواست · JSON")}
                    text={raw}
                    onChange={setRaw}
                  />
                )}
              </>
            )}
            {kind === "ai" && (
              <>
                {text("model", t("Model ID", "نام مدل"))}
                {text("prompt", t("Prompt", "پیام مدل"), true)}
              </>
            )}
            {kind === "email" && text("subject", t("Subject", "عنوان"))}
            {["telegram", "email"].includes(kind) && text("text", t("Message", "متن پیام"), true)}
            <Field
              label={t("Transient error retries", "تلاش مجدد هنگام خطای موقت")}
              hint={t(
                "Delivery can repeat if a remote service times out.",
                "در صورت قطع پاسخ، احتمال ارسال دوباره وجود دارد.",
              )}
            >
              <select
                value={node.retries || 0}
                onChange={(e) => setNode({ ...node, retries: Number(e.target.value) })}
              >
                {[0, 1, 2, 3].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </Field>
          </>
        )}
        {kind === "plugin" && (
          <>
            {choices(
              "key",
              t("Installed tool", "ابزار فعال"),
              Object.fromEntries(space.plugins.filter((x) => x.enabled).map((x) => [x.key, x.name])),
              true,
            )}
            {text("value", t("Input", "ورودی"))}
          </>
        )}
        {["plugin", "ai"].includes(kind) && text("result", t("Output field", "فیلد خروجی"))}
        {!["trigger", "delay"].includes(kind) && (
          <details className="ref">
            <summary>{t("How to use variables", "راهنمای متغیرها")}</summary>
            <p>
              {t(
                "Use input for the original payload, data for inherited values and steps for a specific step ID.",
                "از input برای ورودی، data برای داده‌های مسیر و steps برای خروجی یک مرحله استفاده کن.",
              )}
            </p>
            <pre>{"{{ input.amount }}\n{{ data.total }}\n{{ steps.format.reference }}"}</pre>
          </details>
        )}
        <ErrorBox text={err} />
        <div className="actions">
          {kind !== "trigger" && (
            <Button
              className="danger"
              icon={Trash2}
              label={t("Remove step", "حذف مرحله")}
              onClick={() => onRemove(node.id)}
            />
          )}
          <div className="grow" />
          <Button className="secondary" onClick={onClose}>
            {t("Cancel", "لغو")}
          </Button>
          <button className="primary">{t("Done", "تأیید")}</button>
        </div>
      </form>
    </Modal>
  );
}
const fields = {
  telegram: [
    ["token", "Bot token", "توکن ربات"],
    ["chat_id", "Chat ID", "شناسهٔ گفتگو"],
  ],
  email: [
    ["host", "SMTP host", "سرور SMTP"],
    ["port", "Port (465 or 587)", "پورت ۴۶۵ یا ۵۸۷"],
    ["user", "User", "نام کاربر"],
    ["password", "App password", "رمز برنامه"],
    ["sender", "From", "فرستنده"],
    ["to", "Recipient", "گیرنده"],
  ],
  http: [
    ["url", "Fixed HTTPS endpoint", "نشانی ثابت HTTPS"],
    ["token", "Bearer token (optional)", "توکن اختیاری"],
  ],
  ai: [
    ["url", "Local API origin without /v1", "آدرس محلی بدون ‎/v1"],
    ["token", "API key (optional)", "کلید اختیاری"],
  ],
};
export function Connections({ space, reload, onClose, initial }) {
  const [kind, pick] = useState(initial || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (key) => {
    pick(key);
    setError("");
  };
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    const data = Object.fromEntries(new FormData(e.target));
    const { name, ...values } = data;
    try {
      await api("connections", "POST", { kind, name, values });
      await reload();
      toggle("");
    } catch (ex) {
      setError(ex.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id) {
    if (!confirm(t("Remove this connection?", "این اتصال حذف شود؟"))) return;
    try {
      await api("connections/" + id, "DELETE");
      await reload();
      setError("");
    } catch (ex) {
      setError(ex.message);
    }
  }
  return (
    <Modal title={t("Connections", "اتصال‌ها")} onClose={onClose}>
      <ErrorBox text={error} />
      {!kind ? (
        <>
          <p>
            {t(
              "Set up destinations once. Test runs preview messages and make no connector requests.",
              "مقصدها را یک بار تنظیم کن. در تست، پیام پیش‌نمایش می‌شود و درخواستی فرستاده نمی‌شود.",
            )}
          </p>
          <div className="grid2">
            {remote.map((k) => (
              <button className="box add-type" key={k} onClick={() => toggle(k)}>
                <Tile kind={k} />
                {K[k][0]}
                <Plus size={16} />
              </button>
            ))}
          </div>
          <h3>{t("Saved connections", "اتصال‌های ذخیره‌شده")}</h3>
          {space.connections.map((c) => (
            <div className="listrow" key={c.id}>
              <Tile kind={c.kind} />
              <b>{c.name}</b>
              <div className="grow" />
              <Button
                label={t("Remove", "حذف")}
                className="icon danger"
                icon={Trash2}
                onClick={() => remove(c.id)}
              />
            </div>
          ))}
          {!space.connections.length && <p>{t("No destinations configured.", "هنوز مقصدی ثبت نشده.")}</p>}
        </>
      ) : (
        <form onSubmit={save} autoComplete="off">
          <Button icon={ArrowLeft} onClick={() => toggle("")}>
            {K[kind][0]}
          </Button>
          <Field label={t("Connection name", "نام اتصال")}>
            <input name="name" required maxLength={64} />
          </Field>
          {fields[kind].map(([k, en, ir]) => (
            <Field key={k} label={t(en, ir)}>
              <input
                name={k}
                type={["password", "token"].includes(k) ? "password" : "text"}
                required={!en.includes("optional")}
                defaultValue={
                  k === "port" ? "587" : kind === "ai" && k === "url" ? "http://127.0.0.1:11434" : ""
                }
                dir="ltr"
                autoComplete="off"
              />
            </Field>
          ))}
          <div className="callout">
            <LockKeyhole size={17} />
            {t(
              "Stored in the local SQLite database without application-level encryption. Excluded from workflow exports.",
              "اطلاعات در پایگاه محلی بدون رمزنگاری داخلی ذخیره می‌شود و در خروجی فرایند قرار نمی‌گیرد.",
            )}
          </div>
          <div className="actions">
            <button disabled={busy} className="primary">
              {t("Save connection", "ثبت اتصال")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
export function Activation({ record, saveRecord, onTrigger, onClose }) {
  const step = record.flow.nodes.find((n) => n.kind === "trigger");
  const [key, setKey] = useState("");
  const [err, error] = useState("");
  const [busy, working] = useState(false);
  const automatic = step.params.mode !== "manual";
  async function act(rotate = false) {
    if (
      rotate &&
      record.has_hook &&
      !confirm(
        t(
          "Replace the current key? The old key will stop working.",
          "کلید قبلی از کار می‌افتد. ادامه می‌دهی؟",
        ),
      )
    )
      return;
    working(true);
    try {
      const path = "flows/" + record.id;
      if (rotate) {
        const data = await api(path + "/key", "POST");
        setKey(data.key);
        saveRecord({ ...record, has_hook: true });
        error("");
      } else {
        const data = await api(path + "/active", "PUT", { rev: record.rev, active: !record.active });
        saveRecord(data);
        onClose();
      }
    } catch (e) {
      error(e.message);
    } finally {
      working(false);
    }
  }
  return (
    <Modal title={t("Activation", "فعال‌سازی")} onClose={onClose}>
      <div className="node-header">
        <Tile kind="trigger" mode={step.params.mode} />
        <b>{triggerName[step.params.mode]}</b>
        <Button className="link" onClick={onTrigger}>
          {t("Change trigger", "تغییر روش شروع")}
        </Button>
      </div>
      {!automatic && (
        <p>
          {t(
            "Select a schedule or webhook to start runs automatically.",
            "برای اجرای خودکار، زمان‌بندی یا وب‌هوک انتخاب کن.",
          )}
        </p>
      )}
      {step.params.mode === "webhook" && (
        <>
          <h3>{t("POST endpoint", "نشانی POST")}</h3>
          <div className="copybox">
            <code>{url(record.id)}</code>
            <Copy text={url(record.id)} />
          </div>
          <p>
            {t(
              "Send a JSON object with Authorization: Bearer YOUR_KEY. An optional Idempotency-Key prevents duplicates.",
              "یک شیء JSON همراه سربرگ Authorization: Bearer YOUR_KEY بفرست. برای جلوگیری از تکرار از Idempotency-Key استفاده کن.",
            )}
          </p>
          <Button icon={KeyRound} className="secondary" disabled={busy} onClick={() => act(true)}>
            {record.has_hook ? t("Replace key", "تغییر کلید") : t("Generate key", "ساخت کلید")}
          </Button>
          {key && (
            <>
              <p>{t("Copy now. This key is shown once.", "کلید فقط این بار نمایش داده می‌شود.")}</p>
              <div className="copybox">
                <code>{key}</code>
                <Copy text={key} />
              </div>
            </>
          )}
        </>
      )}
      {step.params.mode === "interval" && (
        <p>
          {t("While the server is running, repeat every ", "تا وقتی سرور روشن است، تکرار هر ")}
          {step.params.seconds}s
        </p>
      )}
      {automatic && (
        <div className="callout">
          <AlertCircle size={16} />
          {t(
            "Automatic runs use live connections. Saving edits pauses automation until you activate again.",
            "اجرای خودکار از اتصال‌های واقعی استفاده می‌کند. پس از ذخیرهٔ تغییرات، دوباره فعالش کن.",
          )}
        </div>
      )}
      <ErrorBox text={err} />
      {automatic && (
        <div className="actions">
          <Button disabled={busy} className="primary" onClick={() => act()}>
            {record.active ? t("Deactivate", "غیرفعال‌سازی") : t("Activate live runs", "فعال‌سازی واقعی")}
          </Button>
        </div>
      )}
    </Modal>
  );
}
