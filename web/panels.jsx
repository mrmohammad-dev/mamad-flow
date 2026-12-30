import { useState, useEffect } from "react";
import {
  ArrowRight,
  Plus,
  ChevronRight,
  Clock3,
  Download,
  Play,
  Square,
  History,
  RotateCcw,
  Copy as Duplicate,
  Trash2,
  Upload,
} from "lucide-react";
import {
  Tile,
  Button,
  JsonField,
  ErrorBox,
  Status,
  Modal,
  T,
  api,
  running,
  parse,
  pretty,
  stamp,
} from "./common";

export function Library({ space, reload, onClose, create, tab }) {
  const [active, set] = useState(tab);
  const [err, error] = useState("");
  async function toggle(p) {
    try {
      await api("plugins/" + p.key, "PUT", { enabled: !p.enabled });
      await reload();
      error("");
    } catch (e) {
      error(e.message);
    }
  }
  return (
    <Modal title={T("Library", "کتابخانه")} onClose={onClose} wide>
      <div className="seg">
        <button className={active === "templates" ? "on" : ""} onClick={() => set("templates")}>
          {T("Templates", "قالب‌ها")}
        </button>
        <button className={active === "plugins" ? "on" : ""} onClick={() => set("plugins")}>
          {T("Plugins", "افزونه‌ها")}
        </button>
      </div>
      <ErrorBox text={err} />
      {active === "templates" ? (
        <>
          <p>
            {T(
              "Start with a working example. Every copy starts inactive.",
              "از نمونه‌ها شروع کن. نسخهٔ جدید در حالت غیرفعال ساخته می‌شود.",
            )}
          </p>
          <div className="grid2 library">
            {space.templates.map((item) => (
              <button key={item.name} className="box" onClick={() => create(item.flow)}>
                <div className="trail">
                  {item.flow.nodes.slice(0, 4).map((n) => (
                    <Tile key={n.id} kind={n.kind} mode={n.params.mode} />
                  ))}
                </div>
                <b>
                  {item.name}
                  <ArrowRight size={16} />
                </b>
                <small>{item.description}</small>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p>
            {T(
              "Enable local tools to add them to the step palette. These run on your machine.",
              "ابزارهای فعال در فهرست مراحل قابل استفاده‌اند و روی سیستم خودت اجرا می‌شوند.",
            )}
          </p>
          {space.plugins.map((p) => (
            <div className="listrow" key={p.key}>
              <Tile kind="plugin" />
              <div>
                <b>{p.name}</b>
                <small>{p.description}</small>
              </div>
              <div className="grow" />
              <Button className="secondary" onClick={() => toggle(p)}>
                {p.enabled ? T("Disable", "غیرفعال") : T("Enable", "فعال")}
              </Button>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}

export function HistoryView({ fid, page, watch, run, setRun, launch, notify }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const records = page === "records";
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const items = await api("flows/" + fid + "/" + (records ? "records" : "runs"));
        if (alive) setRows(items);
      } catch (e) {
        if (alive) setError(e.message);
      }
    }
    load();
    const timer = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [page, fid]);
  function download() {
    const blob = new Blob([pretty(rows)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "records.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <div className="history">
      <div className="page-title">
        <h2>{records ? T("Records", "داده‌ها") : T("Run history", "تاریخچهٔ اجرا")}</h2>
        <div className="grow" />
        {records && (
          <Button icon={Download} className="secondary" disabled={!rows.length} onClick={download}>
            JSON
          </Button>
        )}
      </div>
      <ErrorBox text={error} />
      {!rows.length ? (
        <div className="empty">
          <Clock3 size={27} />
          <h3>
            {records ? T("No records yet", "داده‌ای ثبت نشده") : T("No runs yet", "هنوز اجرایی ثبت نشده")}
          </h3>
          <p>
            {records
              ? T(
                  "Add a Save record step to collect results.",
                  "برای ذخیرهٔ داده، ثبت داده را به فرایند اضافه کن.",
                )
              : T("Use Test run to follow the steps.", "برای دیدن مراحل، اجرای آزمایشی را بزن.")}
          </p>
        </div>
      ) : (
        <div className="box">
          {rows.map((item) =>
            records ? (
              <details key={item.id}>
                <summary>
                  <b>{item.collection}</b> · {item.live ? T("Live", "واقعی") : T("Test", "تست")} ·{" "}
                  {stamp(item.created)}
                </summary>
                <pre>{pretty(item.body)}</pre>
              </details>
            ) : (
              <button className="listrow entire" key={item.id} onClick={() => watch(item.id)}>
                <Status value={item.state} />
                <div>
                  <b>{item.name}</b>
                  <small>
                    {item.origin} · v{item.rev} · {item.live ? T("Live", "واقعی") : T("Test", "تست")}
                  </small>
                </div>
                <div className="grow" />
                <small>{stamp(item.created)}</small>
                <ChevronRight size={16} />
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
export function RunPanel({ run, close, watch, notify }) {
  const [err, error] = useState("");
  async function control(mode) {
    if (
      mode === "resume" &&
      run.live &&
      !confirm(
        T(
          "Continue a live run? An interrupted delivery may be repeated.",
          "اجرا ادامه یابد؟ یک ارسال قطع‌شده ممکن است تکرار شود.",
        ),
      )
    )
      return;
    try {
      const res = await api("runs/" + run.id + "/" + mode, "POST");
      watch(res.id || run.id);
    } catch (e) {
      error(e.message);
    }
  }
  return (
    <Modal title={T("Run details", "جزئیات اجرا")} onClose={close}>
      <div className="row">
        <Status value={run.state} />
        <b>{run.live ? T("Live", "اجرای واقعی") : T("Test", "آزمایشی")}</b>
        <div className="grow" />
        <small>
          v{run.rev} · {stamp(run.created)}
        </small>
      </div>
      <h3>{run.name}</h3>
      {!run.live && (
        <p>
          {T(
            "Connectors were simulated. Local data was written to test records.",
            "اتصال‌ها شبیه‌سازی شدن. دادهٔ محلی در بخش تست ثبت می‌شه.",
          )}
        </p>
      )}
      <ErrorBox text={err || run.error} />
      <details>
        <summary>{T("Input", "ورودی")}</summary>
        <pre>{pretty(run.payload)}</pre>
      </details>
      {run.steps.map((s) => (
        <details key={s.node}>
          <summary>
            <span className="summary-row">
              <Tile kind={s.kind} />
              <b>{s.label}</b>
              <Status value={s.state} />
            </span>
          </summary>
          <small>
            {T("Attempts", "تلاش‌ها")} · {s.attempts} {s.ended ? " · " + (s.ended - s.started) + " ms" : ""}
          </small>
          {s.error && <ErrorBox text={s.error} />}
          {s.output !== null && <pre>{pretty(s.output)}</pre>}
        </details>
      ))}
      <div className="actions">
        {running(run) && (
          <Button icon={Square} className="secondary" onClick={() => control("cancel")}>
            {T("Stop", "توقف")}
          </Button>
        )}
        {["failed", "cancelled"].includes(run.state) && (
          <Button icon={RotateCcw} className="secondary" onClick={() => control("resume")}>
            {T("Resume from here", "ادامه از خطا")}
          </Button>
        )}
        <Button className="primary" onClick={close}>
          {T("Close", "بستن")}
        </Button>
      </div>
    </Modal>
  );
}

export function Workflows({ space, onClose, choose, create, remove, clone, newFlow }) {
  const [err, error] = useState("");
  async function imported(e) {
    try {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > 550000) throw Error(T("File too large", "فایل بزرگ است"));
      const obj = parse(await f.text());
      if (!Array.isArray(obj.nodes))
        throw Error(T("Choose a workflow JSON file.", "فایل فرایند را انتخاب کن."));
      for (const n of obj.nodes) if (n.params?.connection) n.params.connection = "";
      await create(obj);
    } catch (e) {
      error(e.message);
    }
  }
  return (
    <Modal title={T("Workflows", "فرایندها")} onClose={onClose} wide>
      <div className="row">
        <Button className="primary" icon={Plus} onClick={newFlow}>
          {T("New workflow", "فرایند جدید")}
        </Button>
        <label className="secondary upload">
          <Upload size={15} />
          {T("Import JSON", "ورود JSON")}
          <input type="file" accept=".json,application/json" hidden onChange={imported} />
        </label>
      </div>
      <ErrorBox text={err} />
      {space.flows.map((f) => (
        <div className="listrow" key={f.id}>
          <button className="flow-item" onClick={() => choose(f.id)}>
            <b dir="auto">{f.name}</b>
            <small>
              {f.active ? T("Active", "فعال") : T("Inactive", "غیرفعال")} · v{f.rev} · {stamp(f.updated)}
            </small>
          </button>
          {f.last_state && <Status value={f.last_state} />}
          <Button
            label={T("Duplicate", "کپی")}
            className="icon"
            icon={Duplicate}
            onClick={() => clone(f.id)}
          />
          <Button
            className="icon danger"
            icon={Trash2}
            label={T("Delete", "حذف")}
            onClick={() => remove(f)}
          />
        </div>
      ))}
    </Modal>
  );
}

export function Versions({ record, onClose, restore }) {
  const [rows, set] = useState([]);
  const [err, error] = useState("");
  useEffect(() => {
    api("flows/" + record.id + "/versions")
      .then(set)
      .catch((e) => error(e.message));
  }, [record.id]);
  return (
    <Modal title={T("Version history", "نسخه‌های قبلی")} onClose={onClose}>
      <ErrorBox text={err} />
      <p>
        {T(
          "Restore a previous graph as a draft. Save to create another version.",
          "نسخهٔ قبلی به شکل پیش‌نویس باز می‌شود. برای ساخت نسخهٔ تازه، ذخیره کن.",
        )}
      </p>
      {rows.map((v) => (
        <div key={v.rev} className="listrow">
          <History size={16} />
          <b>v{v.rev}</b>
          <small>{stamp(v.created)}</small>
          <div className="grow" />
          <Button className="secondary" onClick={() => restore(v.rev)}>
            {T("Restore", "بازیابی")}
          </Button>
        </div>
      ))}
    </Modal>
  );
}
export function Inputs({ sample, onClose, onSave, onTest }) {
  const [raw, set] = useState(pretty(sample));
  const [err, error] = useState("");
  function submit(test) {
    try {
      const value = parse(raw);
      test ? onTest(value) : onSave(value);
    } catch (e) {
      error(e.message);
    }
  }
  return (
    <Modal title={T("Test input", "ورودی آزمایشی")} onClose={onClose}>
      <p>
        {T(
          "Test runs use this JSON. Scheduled runs use the last saved sample. Webhooks use the incoming request body.",
          "در تست این JSON استفاده می‌شود. اجرای زمان‌بندی‌شده از ورودی ذخیره‌شده و وب‌هوک از بدنهٔ درخواست استفاده می‌کند.",
        )}
      </p>
      <JsonField label="JSON" text={raw} onChange={set} rows={10} />
      <ErrorBox text={err} />
      <div className="actions">
        <Button className="secondary" onClick={() => submit(false)}>
          {T("Use as sample", "ثبت در پیش‌نویس")}
        </Button>
        <Button className="primary" icon={Play} onClick={() => submit(true)}>
          {T("Test once", "آزمایش یک‌باره")}
        </Button>
      </div>
    </Modal>
  );
}
