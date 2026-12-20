// A strategy drawn as a flowchart (a lazy chunk with @xyflow/react + @dagrejs/dagre, like
// the story graph). Steps top to bottom in the order the run goes (dagre, from the arrows
// that go forward); an arrow back to an earlier step — a loop — runs up the right side,
// labelled with its limit. In a run's monitor the step the run is at is lit, the arrows it
// took are drawn in the accent and the steps it never entered are faded.
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls, Handle, Position, MarkerType,
  BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useNodesState, useEdgesState, useReactFlow,
  type Node, type Edge, type NodeProps, type EdgeProps, type FinalConnectionState, type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import { appThemeVariant } from '../../../styles/appThemes';
import type { RunStatus, StrategyDef, StrategyEdge, StrategyMeta, StrategyStep } from './strategyTypes';
import { TYPE_COLORS, USES_TYPES, fmtMetric, usesOf } from './strategyTypes';
import { N_, t, tFor, useLang } from '../../../i18n';
import { useFlowAriaLabels } from '../flowAria';

export type ArrowHandle = 'next' | 'then' | 'else';

export interface StrategyGraphHandle {
  fit(): void;
  show(id: string): void;
}

export interface StrategyGraphProps {
  /** which strategy / run is drawn: the view is fitted again when it changes */
  viewKey: string;
  def: StrategyDef;
  edges: StrategyEdge[];
  meta: StrategyMeta | null;
  sel: string | null;
  /** the worst problem of each step */
  flags: Record<string, 'error' | 'warn'>;
  editable: boolean;
  run?: { current: string | null; visits: Record<string, number>; taken: Map<string, number>; status: RunStatus } | null;
  onSelect(id: string | null): void;
  onConnect?(from: string, to: string, handle: ArrowHandle): void;
  /** a new step asked for at a point of the screen (a menu of the types there); `from` =
   *  the arrow it was dragged out of */
  onNewAt?(at: { x: number; y: number }, from?: { id: string; handle: ArrowHandle }): void;
}

const NODE_W = 210;
/** Below this the steps' 11 px words cannot be read (≈ 9 px at this zoom): the view shows
 *  part of the chart at this size instead. */
const READABLE_ZOOM = 0.8;
/** Room left around the chart when it is fitted (px). */
const FIT_PAD = 18;

const firstLine = (s?: string) => (s || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function estHeight(s: StrategyStep): number {
  let h = 34;
  if (s.label) h += 18;
  if (s.type === 'branch') h += 20 + (s.maxLoops != null ? 16 : 0);
  if (s.type === 'ask' && s.question) h += 18;
  if (s.note) h += 17;
  if (s.type === 'knowledge' || s.type === 'story' || s.type === 'generate') h += 16;
  if ((s.type === 'audienceCheck' || s.type === 'presenterCheck') && (s.personas?.length || s.onlyChanged)) h += 16;
  if ((s.type === 'storyCheck' || s.type === 'slideCheck') && s.onlyChanged) h += 16;
  return s.type === 'done' ? 30 : h;
}

/** The arrows that go back (to a step the run has already passed): found by a walk from
 *  the first step; they are left out of the layout and drawn up the right side. */
function backArrows(def: StrategyDef, edges: StrategyEdge[]): Set<string> {
  const out = new Map<string, string[]>();
  for (const e of edges) { if (!out.has(e.from)) out.set(e.from, []); out.get(e.from)!.push(e.to); }
  const state = new Map<string, 1 | 2>();
  const back = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const to of out.get(id) || []) {
      const s = state.get(to);
      if (s === 1) back.add(`${id}\u0001${to}`);
      else if (!s) visit(to);
    }
    state.set(id, 2);
  };
  for (const s of def.steps) if (!state.has(s.id)) visit(s.id);
  return back;
}

function layout(def: StrategyDef, edges: StrategyEdge[], back: Set<string>): Record<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 46, ranksep: 46, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(def.steps.map((s) => s.id));
  for (const s of def.steps) g.setNode(s.id, { width: NODE_W, height: estHeight(s) });
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to || back.has(`${e.from}\u0001${e.to}`)) continue;
    g.setEdge(e.from, e.to, { weight: e.kind === 'next' || e.kind === 'then' ? 3 : 1, minlen: 1 });
  }
  dagre.layout(g);
  const out: Record<string, { x: number; y: number }> = {};
  for (const id of g.nodes()) {
    const p = g.node(id) as unknown as { x: number; y: number; width: number; height: number };
    out[id] = { x: p.x - p.width / 2, y: p.y - p.height / 2 };
  }
  return out;
}

type NodeData = {
  step: StrategyStep;
  /** the type's name as the service sends it (English; shown through t()), '' = unknown */
  typeLabel: string;
  first: boolean;
  flag: 'error' | 'warn' | null;
  cond: string | null;
  /** what a story / generate step reflects (UseKind ids) and whether that is the default */
  uses: { kinds: string[]; isDefault: boolean } | null;
  cur: boolean;
  visits: number;
  dim: boolean;
  editable: boolean;
};
type FlowNode = Node<NodeData, 'step'>;

const USE_LABEL: Record<string, string> = { knowledgeCheck: N_('knowledge check'), storyCheck: N_('story check'), slideCheck: N_('slide check'), audienceCheck: N_('audience'), presenterCheck: N_('presenter'), review: N_('review'), ask: N_('answers') };

const StepNode: React.FC<NodeProps<FlowNode>> = ({ data, selected }) => {
  useLang();
  const s = data.step;
  const branch = s.type === 'branch';
  const done = s.type === 'done';
  const color = TYPE_COLORS[s.type] || TYPE_COLORS.done;
  const uses = data.uses ? (data.uses.kinds.map((u) => (USE_LABEL[u] ? t(USE_LABEL[u]) : u)).join(' · ') || t('nothing')) : null;
  return (
    <div
      className={`mdp-strat-node${branch ? ' branch' : ''}${done ? ' done' : ''}${selected ? ' sel' : ''}${data.cur ? ' cur' : ''}${data.dim ? ' dim' : ''}`}
      style={{ '--strat-type': color } as React.CSSProperties}
      data-step={s.id}
    >
      <Handle type="target" position={Position.Top} id="t" className="mdp-strat-h tgt" isConnectable={data.editable} />
      <Handle type="target" position={Position.Right} id="rt" className="mdp-strat-h anchor" isConnectable={false} style={{ top: 16 }} />
      {data.first && <span className="mdp-strat-start">{t('start')}</span>}
      {data.cur && <span className="mdp-strat-now">{t('now')}</span>}
      <div className="mdp-strat-node-head">
        <span className="mdp-strat-type">{data.typeLabel ? t(data.typeLabel) : s.type}</span>
        <span className="mdp-strat-id">{s.id}</span>
        <span style={{ flex: 1 }} />
        {data.visits > 1 && <span className="mdp-strat-visits" title={t('Entered {visits} times in this run', { visits: data.visits })}>×{data.visits}</span>}
        {data.flag && <span className={`mdp-strat-flag ${data.flag}`} title={t('See the problems')}>{data.flag === 'error' ? '✗' : '⚠'}</span>}
      </div>
      {s.label && <div className="mdp-strat-label">{short(s.label, 60)}</div>}
      {branch && <div className="mdp-strat-cond">{data.cond || <i>{t('no condition')}</i>}</div>}
      {branch && s.maxLoops != null && <div className="mdp-strat-loops">{s.onLimit ? t('back at most {n}× · then {step}', { n: s.maxLoops, step: s.onLimit }) : t('back at most {n}×', { n: s.maxLoops })}</div>}
      {s.type === 'ask' && s.question && <div className="mdp-strat-note">？{short(firstLine(s.question), 70)}</div>}
      {s.note && <div className="mdp-strat-note">{short(firstLine(s.note), 70)}</div>}
      {uses && <div className="mdp-strat-uses">{data.uses?.isDefault ? t('reflects {uses} (default)', { uses }) : t('reflects {uses}', { uses })}</div>}
      {(s.type === 'audienceCheck' || s.type === 'presenterCheck') && (s.personas?.length || s.onlyChanged) ? (
        <div className="mdp-strat-uses">{s.personas?.length ? s.personas.join(', ') : t('planned personas')}{s.onlyChanged ? ` · ${t('changed slides')}` : ''}</div>
      ) : null}
      {(s.type === 'storyCheck' || s.type === 'slideCheck') && s.onlyChanged ? <div className="mdp-strat-uses">{t('changed beats')}</div> : null}
      {!done && !branch && <Handle type="source" position={Position.Bottom} id="next" className="mdp-strat-h src" isConnectable={data.editable} title={t('Drag: where this step goes on to')} />}
      {branch && <Handle type="source" position={Position.Bottom} id="then" className="mdp-strat-h src yes" isConnectable={data.editable} style={{ left: '30%' }} title={t('Drag: where it goes when the condition holds')} />}
      {branch && <Handle type="source" position={Position.Bottom} id="else" className="mdp-strat-h src no" isConnectable={data.editable} style={{ left: '70%' }} title={t('Drag: where it goes otherwise')} />}
      {/* where an arrow back up leaves (not to be dragged) */}
      <Handle type="source" position={Position.Right} id="r" className="mdp-strat-h anchor" isConnectable={false} style={{ top: 'auto', bottom: 12 }} />
    </div>
  );
};

/** `loops` = the branch's maxLoops (the label of an arrow back / to its limit, worded in FlowArrow) */
type EdgeData = { kind: StrategyEdge['kind']; loops: number | null; back: boolean; lane: number; taken: number; faded: boolean; implicit: boolean; sel: boolean };
type FlowEdge = Edge<EdgeData>;

const FlowArrow: React.FC<EdgeProps<FlowEdge>> = ({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }) => {
  useLang();
  let path: string;
  let lx: number;
  let ly: number;
  if (data?.back) {
    // up the right side: out to a lane, up, back in
    const x = Math.max(sourceX, targetX) + 26 + 16 * (data.lane || 0);
    const r = 8;
    const up = targetY < sourceY;
    const dy = up ? -r : r;
    path = `M ${sourceX},${sourceY} H ${x - r} Q ${x},${sourceY} ${x},${sourceY + dy} V ${targetY - dy} Q ${x},${targetY} ${x - r},${targetY} H ${targetX}`;
    lx = x;
    ly = (sourceY + targetY) / 2;
  } else {
    [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 10, offset: 18 });
  }
  const taken = (data?.taken || 0) > 0;
  const stroke = taken ? 'var(--app-accent)' : data?.sel ? 'var(--app-accent)' : 'var(--strat-edge)';
  const dash = data?.kind === 'limit' ? '6 4' : data?.implicit ? '2 3' : undefined;
  const kindLabel = data?.kind === 'then' ? t('yes')
    : data?.kind === 'else' ? (data.loops != null && data.back ? t('no · ≤ {n}×', { n: data.loops }) : t('no'))
      : data?.kind === 'limit' ? t('after {n}×', { n: data.loops ?? '?' }) : '';
  const label = [kindLabel, (data?.taken || 0) > 1 ? `×${data?.taken}` : ''].filter(Boolean).join(' · ');
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={12}
        style={{ stroke, strokeWidth: taken ? 2.4 : 1.6, strokeDasharray: dash, opacity: data?.faded ? 0.3 : 1 }} />
      {label && (
        <EdgeLabelRenderer>
          <div className={`mdp-strat-edge-label k-${data?.kind}${taken ? ' taken' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, opacity: data?.faded ? 0.45 : 1 }}>{label}</div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const nodeTypes = { step: StepNode };
const edgeTypes = { flow: FlowArrow };

const Inner = forwardRef<StrategyGraphHandle, StrategyGraphProps>(function Inner(props, ref) {
  const { def, edges, meta, sel, flags, editable, run, viewKey } = props;
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const lang = useLang();
  const ariaLabels = useFlowAriaLabels();
  const cb = useRef(props);
  useEffect(() => { cb.current = props; });

  const back = useMemo(() => backArrows(def, edges), [def, edges]);
  const place = useMemo(() => layout(def, edges, back), [def, edges, back]);
  const firstId = def.steps[0]?.id;

  const builtNodes = useMemo<FlowNode[]>(() => def.steps.map((s) => {
    const m = s.type === 'branch' && s.if ? meta?.metrics[s.if.metric] : null;
    const cond = s.type === 'branch' && s.if ? `${s.if.metric} ${s.if.op} ${fmtMetric(m?.unit, s.if.value)}` : null;
    const use = USES_TYPES.includes(s.type)
      ? { kinds: [...usesOf(meta, s)], isDefault: !Array.isArray(s.use) }
      : null;
    return {
      id: s.id,
      type: 'step',
      position: place[s.id] || { x: 0, y: 0 },
      width: NODE_W,
      selected: sel === s.id,
      draggable: false,
      data: {
        step: s,
        typeLabel: meta?.types[s.type]?.label || '',
        first: s.id === firstId,
        flag: flags[s.id] || null,
        cond,
        uses: use,
        cur: !!run && run.status === 'running' && run.current === s.id,
        visits: run?.visits?.[s.id] || 0,
        dim: !!run && !(run.visits?.[s.id]) && run.current !== s.id,
        editable,
      },
    };
  }), [def, place, sel, flags, run, meta, firstId, editable]);

  const builtEdges = useMemo<FlowEdge[]>(() => {
    const ids = new Set(def.steps.map((s) => s.id));
    const lanes = new Map<string, number>();
    let lane = 0;
    const out: FlowEdge[] = [];
    for (const e of edges) {
      if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
      const key = `${e.from}\u0001${e.to}`;
      const isBack = back.has(key);
      if (isBack && !lanes.has(key)) lanes.set(key, lane++);
      const src = def.steps.find((s) => s.id === e.from);
      const taken = run?.taken.get(key) || 0;
      const color = taken ? 'var(--app-accent)' : 'var(--strat-edge)';
      out.push({
        id: `${e.kind}\u0001${key}`,
        source: e.from,
        target: e.to,
        sourceHandle: isBack ? 'r' : e.kind === 'then' ? 'then' : e.kind === 'else' || e.kind === 'limit' ? 'else' : 'next',
        targetHandle: isBack ? 'rt' : 't',
        type: 'flow',
        ariaLabel: e.kind === 'then' ? tFor(lang, 'Arrow from {from} to {to} (yes)', { from: e.from, to: e.to })
          : e.kind === 'else' ? tFor(lang, 'Arrow from {from} to {to} (no)', { from: e.from, to: e.to })
            : e.kind === 'limit' ? tFor(lang, 'Arrow from {from} to {to} (at the limit)', { from: e.from, to: e.to })
              : tFor(lang, 'Arrow from {from} to {to}', { from: e.from, to: e.to }),
        zIndex: 0, // under the steps: a press on a step never takes the arrow passing over it
        markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15, color },
        data: { kind: e.kind, loops: src?.maxLoops ?? null, back: isBack, lane: lanes.get(key) || 0, taken, faded: !!run && !taken, implicit: !!e.implicit, sel: sel === e.from },
      });
    }
    // the way a run went over the others
    return out.sort((x, y) => (x.data!.taken ? 1 : 0) - (y.data!.taken ? 1 : 0));
  }, [def, edges, back, run, sel, lang]);

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(builtNodes);
  const [flowEdges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(builtEdges);
  // the size React Flow measured is kept: a node object without it loses its handles'
  // places, and every arrow to it vanishes until it is measured again (a flicker on each edit)
  useEffect(() => {
    setNodes((cur) => {
      const was = new Map(cur.map((n) => [n.id, n.measured]));
      return builtNodes.map((n) => { const m = was.get(n.id); return m ? { ...n, measured: m } : n; });
    });
  }, [builtNodes, setNodes]);
  useEffect(() => { setEdges(builtEdges); }, [builtEdges, setEdges]);

  // fitted when another strategy / run is shown, and on a resize until the person moves the view
  const wrapRef = useRef<HTMLDivElement>(null);
  const userMoved = useRef(false);
  const fitted = useRef('');
  // the step to keep in sight when the whole chart cannot be read at once: the one the
  // run is at, else the selected one, else the first
  const focusRef = useRef<string | null>(null);
  useEffect(() => { focusRef.current = (run?.status === 'running' && run.current) || sel || def.steps[0]?.id || null; }, [run, sel, def]);
  const fit = useCallback((duration: number) => {
    const el = wrapRef.current;
    const ns = rf.getNodes();
    if (!el || !ns.length || el.clientWidth < 60 || el.clientHeight < 60) return;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const n of ns) {
      x0 = Math.min(x0, n.position.x); y0 = Math.min(y0, n.position.y);
      x1 = Math.max(x1, n.position.x + (n.measured?.width ?? NODE_W)); y1 = Math.max(y1, n.position.y + (n.measured?.height ?? 60));
    }
    x1 += 60; // the loops' lanes on the right
    // computed here, not by fitView: its padding came out smaller than asked, below readable
    const W = el.clientWidth - 2 * FIT_PAD;
    const H = el.clientHeight - 2 * FIT_PAD;
    const zw = W / (x1 - x0);
    const z = Math.min(1, zw, H / (y1 - y0));
    if (z >= READABLE_ZOOM) { void rf.setCenter((x0 + x1) / 2, (y0 + y1) / 2, { zoom: z, duration }); return; }
    // too tall to read whole: as wide as it reads, the step in view a little above the middle
    const zoom = Math.max(READABLE_ZOOM, Math.min(1, zw));
    const n = (focusRef.current && rf.getNode(focusRef.current)) || ns[0];
    const nh = n.measured?.height ?? 60;
    const cx = (x1 - x0) * zoom <= W ? (x0 + x1) / 2 : n.position.x + (n.measured?.width ?? NODE_W) / 2;
    const top = n.position.y + nh / 2 - (el.clientHeight * 0.32) / zoom;
    const cy = Math.max(top, y0 - FIT_PAD / zoom) + el.clientHeight / 2 / zoom;
    void rf.setCenter(cx, cy, { zoom, duration });
  }, [rf]);
  useEffect(() => {
    if (fitted.current === viewKey || !def.steps.length) return;
    fitted.current = viewKey;
    userMoved.current = false;
    requestAnimationFrame(() => fit(0));
  }, [viewKey, def.steps.length, fit]);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    let last = '';
    const ro = new ResizeObserver(() => {
      const k = `${el.clientWidth}x${el.clientHeight}`;
      if (k === last) return;
      last = k;
      if (!userMoved.current) fit(0);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  /** A step brought into sight (at the zoom it is, or a readable one) when it is not. */
  const showStep = useCallback((id: string, duration: number) => {
    const el = wrapRef.current;
    const n = rf.getNode(id);
    if (!el || !n) return;
    const { x, y, zoom } = rf.getViewport();
    const w = (n.measured?.width ?? NODE_W) * zoom;
    const h = (n.measured?.height ?? 60) * zoom;
    const sx = n.position.x * zoom + x;
    const sy = n.position.y * zoom + y;
    if (sx >= 0 && sy >= 0 && sx + w <= el.clientWidth && sy + h <= el.clientHeight) return;
    void rf.setCenter(n.position.x + w / zoom / 2, n.position.y + h / zoom / 2, { zoom: Math.max(zoom, READABLE_ZOOM), duration });
  }, [rf]);
  // the selected step (a new one, one picked in the list or a problem) is kept in sight — also
  // when the chart is laid out again under it: a new step is placed once more when MDP's check
  // of the draft comes back with its arrows, and could land out of sight
  const layoutSig = useMemo(() => builtNodes.map((n) => `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)}`).join('|'), [builtNodes]);
  useEffect(() => {
    if (!sel) return undefined;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => showStep(sel, 250)); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, [sel, layoutSig, showStep]);

  useImperativeHandle(ref, () => ({
    fit() { userMoved.current = false; fit(300); },
    show(id: string) { showStep(id, 300); },
  }), [fit, showStep]);

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    const h = (c.sourceHandle === 'then' || c.sourceHandle === 'else' ? c.sourceHandle : 'next') as ArrowHandle;
    cb.current.onConnect?.(c.source, c.target, h);
  }, []);
  const onConnectEnd = useCallback((ev: MouseEvent | TouchEvent, st: FinalConnectionState) => {
    if (st.isValid || !st.fromNode) return;
    const pt = 'changedTouches' in ev ? ev.changedTouches[0] : ev;
    const under = document.elementFromPoint(pt.clientX, pt.clientY);
    const h = (st.fromHandle?.id === 'then' || st.fromHandle?.id === 'else' ? st.fromHandle.id : 'next') as ArrowHandle;
    const nodeEl = under?.closest('.react-flow__node') as HTMLElement | null;
    const target = nodeEl?.getAttribute('data-id');
    if (target) { if (target !== st.fromNode.id) cb.current.onConnect?.(st.fromNode.id, target, h); return; }
    if (!under?.closest('.react-flow__pane')) return;
    cb.current.onNewAt?.({ x: pt.clientX, y: pt.clientY }, { id: st.fromNode.id, handle: h });
  }, []);
  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (!cb.current.editable || !t.closest('.react-flow__pane') || t.closest('.react-flow__node')) return;
    cb.current.onNewAt?.({ x: e.clientX, y: e.clientY });
  }, []);

  const colorMode = appThemeVariant(document.documentElement.getAttribute('data-app-theme') || 'dark');
  return (
    <div ref={wrapRef} style={{ width: '100%', height: '100%' }}>
      <ReactFlow<FlowNode, FlowEdge>
        className="mdp-strat-flow"
        nodes={nodes}
        edges={flowEdges}
        ariaLabelConfig={ariaLabels}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, n) => cb.current.onSelect(n.id)}
        onEdgeClick={(_, e) => cb.current.onSelect(e.source)}
        onPaneClick={() => cb.current.onSelect(null)}
        onMoveStart={(e) => { if (e) userMoved.current = true; }}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onDoubleClick={onDoubleClick}
        nodesDraggable={false}
        nodesConnectable={editable}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        connectionRadius={28}
        nodesFocusable
        edgesFocusable={false}
        disableKeyboardA11y
        minZoom={0.25}
        maxZoom={2}
        forceColorMode={colorMode}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        <Controls showInteractive={false} position="top-right" />
      </ReactFlow>
    </div>
  );
});

const StrategyGraph = forwardRef<StrategyGraphHandle, StrategyGraphProps>(function StrategyGraph(props, ref) {
  return (
    <ReactFlowProvider>
      <Inner {...props} ref={ref} />
    </ReactFlowProvider>
  );
});
export default StrategyGraph;
