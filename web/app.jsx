import { useEffect, useRef, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import {
  Workflow,
  Blocks,
  Plug,
  Play,
  ChevronDown,
  ChevronRight,
  Download,
  Ellipsis,
  Check,
  Plus,
  History,
  FileJson,
  Database,
  Clock3,
  Save,
  PenLine,
  Unplug,
  LayoutGrid,
  CircleHelp,
  ArrowUpRight,
  LoaderCircle,
} from "lucide-react";
import { api, T, fa, Button, Status, Modal, edgeKey, blank, pretty, running } from "./common";
import { Palette, Board } from "./graph";
import { persianCatalog } from "./catalog";
import { Connections, EditNode, Activation } from "./forms";
import { Library, Workflows, Versions, RunPanel, Inputs, HistoryView } from "./panels";

document.documentElement.lang = fa ? "fa" : "en";
function App() {
  const [space, setSpace] = useState(null),
    [record, setRecord] = useState(null),
    [flow, setFlow] = useState(null);
  const [modal, show] = useState(null),
    [page, setPage] = useState("editor"),
    [palette, setPalette] = useState(() => innerWidth > 980);
  const [past, setPast] = useState([]),
    [future, setFuture] = useState([]);
  const [problems, setProblems] = useState([]),
    [toast, setToast] = useState(""),
    [run, showRun] = useState(null),
    [busy, setBusy] = useState(false);
  const [startup, fatal] = useState("");
  const timer = useRef(),
    addRef = useRef(),
    runTimer = useRef(),
    generation = useRef(0),
    dirtyRef = useRef(false);
  const dirty = flow && JSON.stringify(flow) !== JSON.stringify(record?.flow);
  const latest = useRef();
  latest.current = { fid: record?.id, flow };
  dirtyRef.current = dirty;
  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(""), 4700);
  }, []);
  const close = useCallback(() => {
    show(null);
    setToast("");
  }, []);
  const edit = useCallback((node) => show({ kind: "edit", node }), []);
  const next = useCallback((link) => show({ kind: "picker", link }), []);
  const edgeMenu = useCallback((edge) => show({ kind: "edge", edge }), []);
  const refresh = async () => {
    const data = await api("workspace");
    const info = fa ? persianCatalog(data) : data;
    setSpace(info);
    return info;
  };
  const warn = () =>
    !dirtyRef.current || confirm(T("Discard unsaved changes?", "تغییرات ذخیره‌نشده کنار گذاشته شوند؟"));
  function clearRun() {
    generation.current++;
    clearTimeout(runTimer.current);
    showRun(null);
  }
  async function execute(fn) {
    try {
      return await fn();
    } catch (err) {
      notify(err.message);
      return null;
    }
  }
  function reset(row) {
    setRecord(row);
    setFlow(row.flow);
    setPast([]);
    setFuture([]);
    setProblems([]);
    setPage("editor");
    clearRun();
    close();
    localStorage.setItem("mf-last", row.id);
  }
  function commit(value) {
    if (!value.name.trim() || value.nodes.some((n) => Math.max(Math.abs(n.x), Math.abs(n.y)) > 5000)) {
      notify(T("Move steps closer to the center.", "مرحله‌ها رو به مرکز نزدیک‌تر کن."));
      return;
    }
    if (pretty(value) === pretty(flow)) return;
    setPast([...past.slice(-39), flow]);
    setFuture([]);
    setFlow(value);
    clearRun();
    setProblems([]);
  }
  function undo() {
    if (!past.length) return;
    setPast(past.slice(0, -1));
    setFuture([flow, ...future]);
    setFlow(past.at(-1));
    setProblems([]);
    clearRun();
  }
  function redo() {
    if (!future.length) return;
    setPast([...past, flow]);
    setFlow(future[0]);
    setFuture(future.slice(1));
    setProblems([]);
    clearRun();
  }
  async function start() {
    try {
      const info = await refresh();
      const row = info.flows.find((f) => f.id === localStorage.getItem("mf-last")) || info.flows[0];
      reset(row ? await api("flows/" + row.id) : await api("flows", "POST", blank()));
    } catch (e) {
      fatal(e.message);
    }
  }
  useEffect(() => {
    start();
    const narrow = window.matchMedia("(max-width: 980px)");
    const adapt = (event) => setPalette(!event.matches);
    narrow.addEventListener("change", adapt);
    const onUnload = (e) => {
      if (dirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      narrow.removeEventListener("change", adapt);
    };
  }, []);
  useEffect(() => {
    const key = (e) => {
      if (modal || e.target.matches("input,textarea,select") || !flow) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        execute(() => save());
      }
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      if (mod && e.key === "Enter") {
        e.preventDefault();
        execute(() => launch(false));
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  useEffect(() => {
    document.title = flow ? flow.name + " · Mamad Flow" : "Mamad Flow";
  }, [flow?.name]);
  async function create(def) {
    if (!warn()) return;
    const data = await api("flows", "POST", def);
    reset(data);
    await refresh();
  }
  async function choose(id) {
    if (!warn()) return;
    reset(await api("flows/" + id));
  }
  async function clone(id) {
    const { flow: f } = await api("flows/" + id);
    await create({ ...f, name: f.name.slice(0, 77) + T(" (copy)", " (کپی)") });
  }
  async function remove(row) {
    if (
      !confirm(
        T(
          "Delete this workflow and its records, runs and versions?",
          "این فرایند با داده‌ها، اجراها و نسخه‌هایش حذف شود؟",
        ),
      )
    )
      return;
    await api("flows/" + row.id + "?rev=" + row.rev, "DELETE");
    const info = await refresh();
    if (row.id === record.id) {
      if (info.flows.length) reset(await api("flows/" + info.flows[0].id));
      else {
        reset(await api("flows", "POST", blank()));
        await refresh();
      }
    }
  }
  async function save(silent = false) {
    if (!dirty) return record;
    if (
      record.active &&
      !confirm(
        T("Saving pauses live triggers. Continue?", "ذخیره، اجرای خودکار را متوقف می‌کند. ادامه می‌دهی؟"),
      )
    )
      return null;
    const row = await api("flows/" + record.id, "PUT", { rev: record.rev, flow });
    if (latest.current.fid !== record.id) return null;
    setRecord(row);
    if (latest.current.flow !== flow) {
      await refresh();
      notify(
        T(
          "Earlier edits saved. Save again to include your latest changes.",
          "ویرایش قبلی ذخیره شد. برای ثبت آخرین تغییرات دوباره ذخیره کن.",
        ),
      );
      return null;
    }
    setFlow(row.flow);
    setProblems([]);
    await refresh();
    if (!silent) notify(T("Version saved", "نسخه ذخیره شد") + " · v" + row.rev);
    return row;
  }
  async function watch(id, open = true) {
    const ticket = ++generation.current;
    let failures = 0;
    clearTimeout(runTimer.current);
    async function poll() {
      try {
        const next = await api("runs/" + id);
        if (ticket !== generation.current) return;
        failures = 0;
        showRun(next);
        if (open) {
          show({ kind: "run", id });
          open = false;
        }
        if (running(next)) runTimer.current = setTimeout(poll, 420);
        else await execute(refresh);
      } catch (e) {
        if (ticket !== generation.current) return;
        failures++;
        if (failures <= 3 && (!e.status || e.status >= 500 || e.status === 429)) {
          runTimer.current = setTimeout(poll, 1000 * 2 ** (failures - 1));
          return;
        }
        clearRun();
        show((current) => (current?.kind === "run" ? null : current));
        notify(e.message);
      }
    }
    await poll();
  }
  async function launch(live = false, payload = flow.sample) {
    if (busy || running(run)) return;
    if (
      live &&
      !confirm(
        T(
          "Run live? Connected actions may send real messages and requests.",
          "اجرای واقعی ممکن است پیام یا درخواست بفرستد. ادامه می‌دهی؟",
        ),
      )
    )
      return;
    setBusy(true);
    try {
      close();
      const validation = await api("validate", "POST", flow);
      setProblems(validation.issues);
      if (validation.issues.length) {
        show({ kind: "issues" });
        return;
      }
      if (latest.current.fid !== record.id || latest.current.flow !== flow) return;
      const row = await save(true);
      if (!row) return;
      const result = await api("flows/" + row.id + "/run", "POST", { rev: row.rev, payload, live });
      if (latest.current.fid !== row.id) return;
      setPage("editor");
      await watch(result.id, false);
    } finally {
      setBusy(false);
    }
  }
  async function activation() {
    const row = await save(true);
    if (row) show({ kind: "activation" });
  }
  function exportFlow() {
    const def = structuredClone(flow);
    for (const node of def.nodes) if (node.params.connection) node.params.connection = "";
    const url = URL.createObjectURL(new Blob([pretty(def)], { type: "application/json" }));
    const link = document.createElement("a");
    link.download = flow.name.replace(/[^\p{Letter}\p{Number} -]/gu, "").trim() + ".json";
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function add(item, where = null, link = null) {
    addRef.current?.(item, where, link);
    close();
    if (innerWidth < 981) setPalette(false);
  }
  function switchLanguage() {
    if (!warn()) return;
    dirtyRef.current = false;
    localStorage.setItem("mf-lang", fa ? "en" : "fa");
    location.reload();
  }
  function workWindow() {
    execute(refresh);
    show({ kind: "flows" });
  }
  if (!flow || !space) return <div className="loading">{startup || "Mamad Flow"}</div>;
  const type = modal?.kind;
  const action =
    (fn) =>
    (...args) =>
      execute(() => fn(...args));
  const activationRecord = (row) => {
    setRecord(row);
    execute(refresh);
  };
  let dialog;
  if (type === "flows")
    dialog = (
      <Workflows
        space={space}
        onClose={close}
        choose={action(choose)}
        create={action(create)}
        clone={action(clone)}
        remove={action(remove)}
        newFlow={() => execute(() => create(blank()))}
      />
    );
  if (type === "library")
    dialog = (
      <Library tab={modal.tab} space={space} reload={refresh} onClose={close} create={action(create)} />
    );
  if (type === "versions")
    dialog = (
      <Versions
        record={record}
        onClose={close}
        restore={action(async (v) => {
          const f = await api("flows/" + record.id + "/versions/" + v);
          commit(f);
          close();
          setPage("editor");
        })}
      />
    );
  if (type === "connections")
    dialog = (
      <Connections
        initial={modal.initial}
        space={space}
        reload={refresh}
        onClose={() => (modal.returnNode ? edit(modal.returnNode) : close())}
      />
    );
  if (type === "activation")
    dialog = (
      <Activation
        record={record}
        saveRecord={activationRecord}
        onTrigger={() => edit(flow.nodes.find((n) => n.kind === "trigger"))}
        onClose={close}
      />
    );
  if (type === "input")
    dialog = (
      <Inputs
        sample={flow.sample}
        onClose={close}
        onSave={(sample) => {
          commit({ ...flow, sample });
          close();
        }}
        onTest={(payload) => execute(() => launch(false, payload))}
      />
    );
  if (type === "run" && run)
    dialog = <RunPanel key={run.id} run={run} close={close} watch={watch} notify={notify} />;
  if (type === "edit")
    dialog = (
      <EditNode
        space={space}
        item={modal.node}
        onClose={close}
        onConnections={(initial, node) => show({ kind: "connections", initial, returnNode: node })}
        onSave={(node) => {
          commit({ ...flow, nodes: flow.nodes.map((n) => (n.id === node.id ? node : n)) });
          close();
        }}
        onRemove={(id) => {
          commit({
            ...flow,
            nodes: flow.nodes.filter((n) => n.id !== id),
            edges: flow.edges.filter((e) => e.source !== id && e.target !== id),
          });
          close();
        }}
      />
    );
  if (type === "picker")
    dialog = (
      <Modal title={T("Add a step", "افزودن مرحله")} onClose={close}>
        <Palette compact plugins={space.plugins} onAdd={(item) => add(item, null, modal.link)} />
      </Modal>
    );
  if (type === "edge")
    dialog = (
      <Modal title={T("Connection", "مسیر اتصال")} onClose={close}>
        <button className="listrow entire" onClick={() => next(modal.edge)}>
          <Plus size={18} />
          {T("Insert a step here", "افزودن مرحله در مسیر")}
        </button>
        <button
          className="listrow entire danger"
          onClick={() => {
            commit({ ...flow, edges: flow.edges.filter((e) => edgeKey(e) !== edgeKey(modal.edge)) });
            close();
          }}
        >
          <Unplug size={18} />
          {T("Disconnect", "قطع اتصال")}
        </button>
      </Modal>
    );
  if (type === "issues")
    dialog = (
      <Modal title={T("Check your workflow", "بررسی فرایند")} onClose={close}>
        {problems.map((p, i) => (
          <button
            key={i}
            className="listrow entire"
            onClick={() => edit(flow.nodes.find((n) => n.id === p.node))}
          >
            <b>{p.node}</b>
            <span>{p.message}</span>
            <ChevronRight size={16} />
          </button>
        ))}
      </Modal>
    );
  if (type === "name")
    dialog = (
      <Modal title={T("Rename workflow", "تغییر نام فرایند")} onClose={close}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const name = e.target.elements.title.value.trim();
            if (name) {
              commit({ ...flow, name });
              close();
            }
          }}
        >
          <input name="title" defaultValue={flow.name} maxLength={90} required autoFocus dir="auto" />
          <div className="actions">
            <button className="primary">{T("Rename", "تغییر نام")}</button>
          </div>
        </form>
      </Modal>
    );
  if (type === "more")
    dialog = (
      <Modal title={flow.name} onClose={close}>
        {[
          [PenLine, T("Rename", "تغییر نام"), () => show({ kind: "name" })],
          [FileJson, T("Test input", "ورودی آزمایشی"), () => show({ kind: "input" })],
          [History, T("Version history", "نسخه‌های قبلی"), () => show({ kind: "versions" })],
          [
            Download,
            T("Export JSON", "خروجی JSON"),
            () => {
              exportFlow();
              close();
            },
          ],
          [Plus, T("New workflow", "فرایند جدید"), () => create(blank())],
          [Play, T("Run live", "اجرای واقعی"), () => launch(true)],
        ].map(([I, name, fn]) => (
          <Button key={name} icon={I} className="listrow entire" onClick={action(fn)}>
            {name}
          </Button>
        ))}
        <p>
          {T(
            "Exports include the saved fields and sample input. Review these for private data before sharing.",
            "خروجی شامل فیلدها و نمونه داده است. قبل از اشتراک‌گذاری بررسی کن.",
          )}
        </p>
      </Modal>
    );
  if (type === "run-options")
    dialog = (
      <Modal title={T("Run options", "گزینه‌های اجرا")} onClose={close}>
        <button className="listrow entire" onClick={() => show({ kind: "input" })}>
          <FileJson size={18} />
          {T("Edit test input", "ویرایش ورودی تست")}
        </button>
        <button className="listrow entire" onClick={() => execute(() => launch(true))}>
          <Play size={18} />
          {T("Run live", "اجرای واقعی")}
        </button>
        <p>
          {T(
            "Test runs save local records but simulate all connectors. Live runs contact configured services.",
            "تست داده‌های محلی را ذخیره می‌کند ولی اتصال‌ها شبیه‌سازی می‌شوند. اجرای واقعی به سرویس‌ها وصل می‌شود.",
          )}
        </p>
      </Modal>
    );
  if (type === "help")
    dialog = (
      <Modal title={T("Quick guide", "راهنمای سریع")} onClose={close}>
        <h3>{T("Build a workflow", "ساخت فرایند")}</h3>
        <p>
          {T(
            "Drag steps onto the canvas. Drag from an output dot on the right to an input dot on the left. Click a step to edit it or click a line to insert a step.",
            "مرحله‌ها رو روی بوم بکش. نقطهٔ سمت راست را به ورودی سمت چپ مرحلهٔ بعد وصل کن. برای ویرایش روی مرحله بزن و برای افزودن مرحله روی خط بزن.",
          )}
        </p>
        <p>
          {T(
            "Test run saves edits as a new version. Click the run status to inspect each step. Schedules use the saved sample input.",
            "اجرای آزمایشی ویرایش‌ها را ذخیره می‌کند. روی نتیجهٔ اجرا بزن تا خروجی هر مرحله را ببینی. زمان‌بندی از ورودی ذخیره‌شده استفاده می‌کند.",
          )}
        </p>
        <pre>
          {"Ctrl / ⌘ + S      " +
            T("Save", "ذخیره") +
            "\nCtrl / ⌘ + Z      " +
            T("Undo", "برگشت") +
            "\nCtrl / ⌘ + Enter  " +
            T("Test run", "اجرای تست")}
        </pre>
        <a href="https://github.com/mrmohammad-dev/mamad-flow" target="_blank" rel="noopener noreferrer">
          GitHub <ArrowUpRight size={14} />
        </a>
      </Modal>
    );
  const toggle = () => setPalette((p) => !p);
  const tabs = [
    ["editor", Workflow, T("Editor", "ویرایشگر")],
    ["runs", History, T("Runs", "اجراها")],
    ["records", Database, T("Records", "داده‌ها")],
  ];
  return (
    <>
      <header>
        <button className="brand" onClick={workWindow}>
          <img width="34" height="34" src="/static/mark.svg" alt="" />
          <b>Mamad Flow</b>
        </button>
        <div className="vr" />
        <button className="crumb" onClick={workWindow}>
          {T("Workflows", "فرایندها")}
        </button>
        <ChevronRight className="crumb" size={15} />
        <button className="name" onClick={() => show({ kind: "name" })}>
          <b dir="auto">{flow.name}</b>
          <PenLine size={14} />
        </button>
        <Button
          icon={Ellipsis}
          className="icon"
          label={T("Workflow options", "گزینه‌های فرایند")}
          onClick={() => show({ kind: "more" })}
        />
        <div className="grow" />
        <button
          className={"toggle " + (record.active ? "checked" : "")}
          onClick={action(activation)}
          aria-label={T("Activation", "فعال‌سازی")}
        >
          <span>{record.active ? T("Active", "فعال") : T("Inactive", "غیرفعال")}</span>
          <i />
        </button>
        <div className="vr" />
        <Button
          icon={dirty ? Save : Check}
          label={T("Save", "ذخیره")}
          className={"save " + (dirty ? "dirty" : "")}
          disabled={!dirty || busy}
          onClick={() => execute(() => save())}
        >
          <span>{dirty ? T("Save", "ذخیره") : T("Saved", "ذخیره شد")}</span>
        </Button>
        <div className="run-buttons">
          <Button
            icon={busy || running(run) ? LoaderCircle : Play}
            className="primary"
            label={T("Test run", "اجرای تست")}
            disabled={busy || running(run)}
            onClick={() => execute(() => launch())}
          >
            <span>{T("Test run", "اجرای تست")}</span>
          </Button>
          <Button
            icon={ChevronDown}
            className="primary"
            label={T("Run options", "گزینه‌های اجرا")}
            onClick={() => show({ kind: "run-options" })}
          />
        </div>
      </header>
      <div id="shell">
        <nav>
          <Button
            icon={LayoutGrid}
            label={T("Workflows", "فرایندها")}
            className="nav-active"
            onClick={workWindow}
          />
          <Button
            icon={Blocks}
            label={T("Templates", "قالب‌ها")}
            onClick={() => show({ kind: "library", tab: "templates" })}
          />
          <Button
            icon={Plug}
            label={T("Connections", "اتصال‌ها")}
            onClick={() => show({ kind: "connections" })}
          />
          <Button
            icon={History}
            label={T("Version history", "نسخه‌ها")}
            onClick={() => show({ kind: "versions" })}
          />
          <div className="grow" />
          <Button label={T("فارسی", "English")} onClick={switchLanguage}>
            {fa ? "EN" : "فا"}
          </Button>
          <Button icon={CircleHelp} label={T("Help", "راهنما")} onClick={() => show({ kind: "help" })} />
        </nav>
        {palette && page === "editor" && (
          <>
            <div className="veil" onClick={toggle} />
            <Palette
              plugins={space.plugins}
              library={() => show({ kind: "library", tab: "plugins" })}
              onClose={toggle}
              onAdd={(item) => add(item)}
            />
          </>
        )}
        <main>
          <div className="toolbar">
            <div className="tabs">
              {tabs.map(([id, I, title]) => (
                <Button key={id} icon={I} className={page === id ? "sel" : ""} onClick={() => setPage(id)}>
                  {title}
                </Button>
              ))}
            </div>
            <div className="grow" />
            <Button
              className="input-button"
              icon={FileJson}
              label={T("Test input", "ورودی آزمایشی")}
              onClick={() => show({ kind: "input" })}
            >
              <span>{T("Test input", "ورودی آزمایشی")}</span>
            </Button>
          </div>
          {page === "editor" ? (
            <Board
              key={record.id}
              flow={flow}
              commit={commit}
              run={run?.rev === record.rev ? run : null}
              problems={problems}
              edit={edit}
              edgeMenu={edgeMenu}
              setPicker={next}
              visible={palette}
              toggle={toggle}
              notice={notify}
              addRef={addRef}
              undo={undo}
              redo={redo}
              canUndo={past.length > 0}
              canRedo={future.length > 0}
            />
          ) : (
            <HistoryView key={page + record.id} fid={record.id} page={page} watch={(id) => watch(id)} />
          )}
          <div className="foot">
            {run ? (
              <button className="run-summary" onClick={() => show({ kind: "run", id: run.id })}>
                <Status value={run.state} />
                <b>{T("View run", "دیدن اجرا")}</b>
                <ChevronRight size={14} />
              </button>
            ) : (
              <span className="ready">
                <i />
                {T("Local workspace", "محیط محلی")}
              </span>
            )}
            <div className="grow" />
            <span>
              {flow.nodes.length} {T("steps", "مرحله")}
            </span>
            <i className="bullet" />
            <span>
              {flow.edges.length} {T("connections", "مسیر")}
            </span>
            <div className="vr" />
            <button onClick={() => show({ kind: "versions" })}>
              v{record.rev}
              <Clock3 size={13} />
            </button>
          </div>
        </main>
      </div>
      {dialog}
      {toast &&
        createPortal(
          <div className="toast" role="status">
            {toast}
          </div>,
          document.querySelector("dialog[open]") || document.body,
        )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
