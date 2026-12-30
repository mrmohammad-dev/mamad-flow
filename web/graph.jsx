import { useState, useEffect, useMemo, useRef } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Handle,
  Position,
  BaseEdge,
  getBezierPath,
  EdgeLabelRenderer,
  MiniMap,
  useReactFlow,
  useViewport,
  useNodesState,
  MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Minus,
  Plus,
  Undo2,
  Redo2,
  Scan,
  ChevronLeft,
  Check,
  AlertCircle,
  Search,
  GripVertical,
  SquareDashedMousePointer,
  PanelLeft,
  Map,
  PauseCircle,
} from "lucide-react";
import { K, Tile, typeLabel, details, Button, edgeKey, recordId, T, statuses } from "./common";

const kinds = [
  ["set", "condition", "assert", "delay"],
  ["record", "http", "email", "telegram", "ai"],
];
const ports = (node) => (node.kind === "condition" ? ["yes", "no"] : ["out"]);

export function Palette({ plugins, onAdd, onClose, library, compact = false }) {
  const [q, setQ] = useState("");
  const sets = [...kinds, plugins.filter((p) => p.enabled).map((p) => p.key)];
  return (
    <div className={"palette " + (compact ? "compact" : "")}>
      {!compact && (
        <div className="palette-title">
          <h2>{T("Steps", "مرحله‌ها")}</h2>
          <Button
            className="icon"
            label={T("Hide steps", "بستن پنل")}
            icon={ChevronLeft}
            onClick={onClose}
          />
        </div>
      )}
      <div className="search">
        <Search size={16} />
        <input
          aria-label="Search steps"
          value={q}
          placeholder={T("Search steps…", "جست‌وجوی مرحله…")}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="pal-list">
        {sets.map((list, i) => {
          const items = list
            .map((key) => {
              const kind = i === 2 ? "plugin" : key;
              const name = i === 2 ? plugins.find((p) => p.key === key).name : K[kind][0];
              if (![name, kind].join(" ").toLowerCase().includes(q.toLowerCase())) return null;
              const item = { kind, key: i === 2 ? key : null, name };
              return (
                <button
                  className="choice"
                  key={key}
                  draggable={!compact}
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-mamad", JSON.stringify(item));
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => onAdd(item)}
                >
                  <Tile kind={kind} />
                  <span>{name}</span>
                  {compact ? <Plus size={15} /> : <GripVertical size={15} />}
                </button>
              );
            })
            .filter(Boolean);
          if (!items.length && i !== 2) return null;
          return (
            <section key={i}>
              <div className="eyebrow">
                {[T("Flow control", "منطق فرایند"), T("Actions", "عملیات"), T("Plugins", "افزونه‌ها")][i]}
              </div>
              {items}
              {i === 2 && !compact && (
                <button className="add-plugin" onClick={library}>
                  <Plus size={16} />
                  {T("Browse plugins", "مرور افزونه‌ها")}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {!compact && (
        <div className="hint">
          <SquareDashedMousePointer size={16} />
          {T("Drag a step onto the canvas", "مرحله را روی بوم بکش")}
        </div>
      )}
    </div>
  );
}
function Step({ data }) {
  const { node, open, status, issue, onNext, connected, vertical } = data;
  const state = status?.state;
  const warning = issue || state === "failed";
  return (
    <section className={"step " + (state || "") + (issue ? " invalid" : "")} data-node={node.id} dir="ltr">
      {node.kind !== "trigger" && (
        <Handle type="target" position={vertical ? Position.Top : Position.Left} id="in" />
      )}
      <button
        className="node-body"
        title={issue || T("Configure step", "تنظیم مرحله")}
        onClick={() => open(node)}
      >
        <span className="tile-wrap">
          <Tile kind={node.kind} mode={node.params.mode} />
        </span>
        <span className="node-text">
          <span className="type">{typeLabel(node)}</span>
          <b dir="auto">{node.label}</b>
        </span>
        <span className="caption" dir="auto">
          {details(node)}
        </span>
      </button>
      {warning ? (
        <AlertCircle className="node-state warn" size={18} />
      ) : (
        state && (
          <span className="node-state" title={statuses[state]}>
            {state === "success" || state === "reused" ? (
              <Check size={14} />
            ) : state === "skipped" ? (
              <Minus size={13} />
            ) : (
              <PauseCircle size={13} />
            )}
          </span>
        )
      )}
      {ports(node).map((port) => {
        const pct = port === "out" ? "50%" : port === "yes" ? "31%" : "69%";
        return (
          <div key={port}>
            <Handle
              type="source"
              position={vertical ? Position.Bottom : Position.Right}
              id={port}
              className={port}
              style={vertical ? { left: pct } : { top: pct }}
            />
            {!connected.has(port) && (
              <button
                className={"nodrag node-plus " + port}
                title={T("Add next step", "افزودن مرحله")}
                style={
                  vertical
                    ? { left: pct, bottom: -36, right: "auto", transform: "translateX(-50%)" }
                    : { top: pct }
                }
                onClick={() => onNext({ source: node.id, port })}
              >
                <Plus size={13} />
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
function Wire({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, id, data }) {
  const [path, x, y] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    curvature: 0.35,
  });
  const branch = data.edge.port !== "out";
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ stroke: data.color, strokeWidth: 1.9 }}
      />
      <EdgeLabelRenderer>
        <button
          className={"wire nodrag nopan " + data.edge.port}
          style={{ transform: "translate(-50%, -50%) translate(" + x + "px," + y + "px)" }}
          title={T("Insert or disconnect", "افزودن یا قطع اتصال")}
          onClick={() => data.menu(data.edge)}
        >
          {branch ? data.edge.port === "yes" ? T("Yes", "بله") : T("No", "خیر") : <Plus size={12} />}
        </button>
      </EdgeLabelRenderer>
    </>
  );
}
const nodeTypes = { step: Step },
  edgeTypes = { wire: Wire };
function Zoom({ undo, redo, canUndo, canRedo, mini, setMini }) {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="canvas-controls" dir="ltr">
      <div className="float">
        <Button
          icon={Minus}
          className="icon"
          onClick={() => zoomOut({ duration: 170 })}
          label={T("Zoom out", "کوچک‌نمایی")}
        />
        <button
          className="zoom"
          title={T("Fit workflow", "نمایش کامل")}
          onClick={() => fitView({ padding: 0.15, duration: 280 })}
        >
          {Math.round(zoom * 100)}%
        </button>
        <Button
          icon={Plus}
          className="icon"
          onClick={() => zoomIn({ duration: 170 })}
          label={T("Zoom in", "بزرگ‌نمایی")}
        />
        <div className="vr" />
        <Button
          icon={Scan}
          className="icon"
          onClick={() => fitView({ padding: 0.15, duration: 280 })}
          label={T("Fit view", "نمایش کامل")}
        />
        <Button
          icon={Map}
          className={"icon mini-toggle " + (mini ? "active" : "")}
          onClick={() => setMini(!mini)}
          label={T("Mini map", "نقشهٔ کوچک")}
        />
      </div>
      <div className="float">
        <Button
          icon={Undo2}
          className="icon"
          disabled={!canUndo}
          onClick={undo}
          label={T("Undo", "برگشت")}
        />
        <Button
          icon={Redo2}
          className="icon"
          disabled={!canRedo}
          onClick={redo}
          label={T("Redo", "انجام دوباره")}
        />
      </div>
    </div>
  );
}
function Surface({
  flow,
  commit,
  run,
  problems,
  edit,
  edgeMenu,
  setPicker,
  visible,
  toggle,
  notice,
  addRef,
  ...rest
}) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const [vertical, setVertical] = useState(innerWidth <= 640);
  // On narrow screens project the same saved graph onto a top-to-bottom canvas.
  const project = ({ x, y }) => (vertical ? { x: y, y: x * 0.74 } : { x, y });
  const unproject = ({ x, y }) => (vertical ? { x: y / 0.74, y: x } : { x, y });
  const ref = useRef();
  const [mini, setMini] = useState(true);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const items = useMemo(
    () =>
      flow.nodes.map((node) => ({
        id: node.id,
        type: "step",
        position: project(node),
        data: {
          node,
          vertical,
          open: edit,
          onNext: setPicker,
          issue: problems.find((p) => p.node === node.id)?.message,
          status: run?.steps?.find((s) => s.node === node.id),
          connected: new Set(flow.edges.filter((e) => e.source === node.id).map((e) => e.port)),
        },
      })),
    [flow, run, problems, edit, setPicker, vertical],
  );
  useEffect(() => {
    setNodes(items);
  }, [items]);
  const edges = flow.edges.map((e) => {
    const live = run?.steps?.find((s) => s.node === e.source);
    const color =
      live?.state === "skipped" || (live?.port && live.port !== e.port)
        ? "#dce0e7"
        : live?.port
          ? "#2bb782"
          : e.port === "yes"
            ? "#49b89a"
            : e.port === "no"
              ? "#ea9c54"
              : "#9993c3";
    return {
      id: edgeKey(e),
      source: e.source,
      target: e.target,
      sourceHandle: e.port,
      targetHandle: "in",
      type: "wire",
      animated: live?.state === "running",
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
      data: { edge: e, menu: edgeMenu, color },
    };
  });
  function connect({ source, target, sourceHandle }) {
    if (source === target || !sourceHandle) return;
    const e = { source, target, port: sourceHandle };
    if (flow.edges.some((v) => edgeKey(v) === edgeKey(e))) return;
    let visit = [target];
    const seen = new Set();
    while (visit.length) {
      const id = visit.pop();
      if (id === source)
        return notice(T("A workflow cannot loop back on itself.", "ایجاد حلقه مجاز نیست."));
      if (seen.has(id)) continue;
      seen.add(id);
      visit.push(...flow.edges.filter((v) => v.source === id).map((v) => v.target));
    }
    commit({ ...flow, edges: [...flow.edges, e] });
  }
  function add(item, where = null, link = null) {
    if (flow.nodes.length >= 60) return notice(T("Maximum of 60 steps.", "حداکثر ۶۰ مرحله."));
    const source = link ? flow.nodes.find((n) => n.id === link.source) : null;
    if (!where) {
      const rect = ref.current.getBoundingClientRect();
      const center = screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
      where = source
        ? { x: source.x + 295, y: source.y + (link.port === "out" ? 0 : link.port === "yes" ? -130 : 130) }
        : unproject({ x: center.x - 108, y: center.y - 52 });
    }
    if (!source) {
      while (
        flow.nodes.some(
          (n) => Math.abs(n.x - where.x) < 230 && Math.abs(n.y - where.y) < (vertical ? 230 : 120),
        )
      )
        where.y += vertical ? 245 : 135;
    }
    const step = {
      id: recordId(),
      label: item.name,
      kind: item.kind,
      params: { ...K[item.kind][3], ...(item.key ? { key: item.key } : {}) },
      retries: 0,
      x: Math.round(where.x),
      y: Math.round(where.y),
    };
    let ns = flow.nodes.slice(),
      es = flow.edges.slice();
    if (source) {
      if (link.target) {
        const before = ns.find((n) => n.id === link.target);
        ns = ns.map((n) => (n.x >= before.x && n.id !== source.id ? { ...n, x: n.x + 300 } : n));
        step.x = before.x;
        step.y = before.y;
        es = es.filter((e) => edgeKey(e) !== edgeKey(link));
        es.push({ source: step.id, port: step.kind === "condition" ? "yes" : "out", target: link.target });
      } else {
        while (
          ns.some((n) => Math.abs(n.x - step.x) < 230 && Math.abs(n.y - step.y) < (vertical ? 230 : 120))
        )
          step.y += vertical ? 245 : 135;
      }
      es.push({ source: source.id, port: link.port, target: step.id });
    }
    commit({ ...flow, nodes: [...ns, step], edges: es });
    if (!where || link || !ref.current.matches(":hover"))
      setTimeout(() => fitView({ padding: 0.16, duration: 260 }), 110);
  }
  addRef.current = add;
  useEffect(() => {
    let timer;
    const observer = new ResizeObserver(() => {
      setVertical(innerWidth <= 640);
      clearTimeout(timer);
      timer = setTimeout(() => fitView({ padding: innerWidth <= 640 ? 0.24 : 0.14, duration: 180 }), 100);
    });
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, []);
  return (
    <div
      ref={ref}
      className="surface"
      dir="ltr"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        e.preventDefault();
        try {
          const item = JSON.parse(e.dataTransfer.getData("application/x-mamad"));
          if (![...kinds.flat(), "plugin"].includes(item.kind) || typeof item.name !== "string") return;
          const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
          add(item, unproject({ x: pos.x - 106, y: pos.y - 52 }));
        } catch {}
      }}
    >
      <ReactFlow
        key={vertical ? "top" : "left"}
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeDragStop={(_, n) => {
          const pos = unproject(n.position);
          commit({
            ...flow,
            nodes: flow.nodes.map((s) =>
              s.id === n.id ? { ...s, x: Math.round(pos.x), y: Math.round(pos.y) } : s,
            ),
          });
        }}
        onConnect={connect}
        onEdgeClick={(_, e) => edgeMenu(e.data.edge)}
        nodeDragThreshold={5}
        deleteKeyCode={null}
        nodesConnectable
        nodesDraggable
        elementsSelectable={false}
        fitView
        fitViewOptions={{ padding: 0.14 }}
        minZoom={0.19}
        maxZoom={1.6}
        attributionPosition="bottom-right"
      >
        <Background variant={BackgroundVariant.Dots} gap={21} size={1.3} color="#cdd1e0" />
        {mini && (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeColor={(n) =>
              n.data.node.kind === "condition"
                ? "#907af1"
                : n.data.node.kind === "record"
                  ? "#7ed5bf"
                  : "#aab8e5"
            }
            maskColor="#f4f4fb9c"
            nodeBorderRadius={10}
          />
        )}
      </ReactFlow>
      {!visible && (
        <Button
          className="float restore"
          icon={PanelLeft}
          label={T("Show steps", "فهرست مراحل")}
          onClick={toggle}
        >
          {T("Add step", "افزودن مرحله")}
        </Button>
      )}
      <Zoom {...rest} mini={mini} setMini={setMini} />
    </div>
  );
}
export function Board(props) {
  return (
    <ReactFlowProvider>
      <Surface {...props} />
    </ReactFlowProvider>
  );
}
