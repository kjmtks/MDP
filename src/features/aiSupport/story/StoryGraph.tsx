// The story graph drawn (a lazy chunk: @xyflow/react + @dagrejs/dagre are loaded only
// when the Story section shows its graph). The MAIN line is the spine, laid out top to
// bottom by dagre from the main arrows alone; RELATIONS are dashed arcs on the nodes'
// right that never move a node. Where the person moved a node is kept (`positions`,
// the deck's .ai.json); a node they never moved follows the one before it.
import React, { createContext, forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls, MiniMap, Handle, Position, MarkerType,
  BaseEdge, EdgeLabelRenderer, getBezierPath, useNodesState, useEdgesState, useReactFlow,
  type Node, type Edge, type NodeProps, type EdgeProps, type FinalConnectionState, type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import { RichText } from '../../review/RichText';
import { appThemeVariant } from '../../../styles/appThemes';
import type { StoryFinding, StoryNode, StoryPositions, StoryView } from './storyTypes';
import { KIND_NONE_COLOR, kindInfo, questionOf } from './storyTypes';
import { t, tFor, useLang } from '../../../i18n';
import { useFlowAriaLabels } from '../flowAria';

export type StorySel = { kind: 'node'; id: string } | { kind: 'edge'; from: string; to: string; type: 'main' | 'related' } | null;

export interface StoryGraphHandle {
  /** Center the view on these nodes (all of them in sight). */
  show(ids: string[]): void;
  fit(): void;
}

export interface StoryGraphProps {
  deck: string;
  view: StoryView;
  positions: StoryPositions;
  sel: StorySel;
  /** The node of the slide the preview shows. */
  current: string | null;
  /** The preview's slide (1-based, the tools' `slide`) — its page chip is marked. */
  currentSlide: number | null;
  showRelations: boolean;
  /** A finding in focus: its nodes stay lit, the others dim. */
  focus: string[] | null;
  wide: boolean;
  onSelect(sel: StorySel): void;
  onGoto(slide: number): void;
  /** A new node at a place of the canvas — linked from `from` when drawn out of a dot. */
  onAddAt(pos: { x: number; y: number }, from?: { id: string; type: 'main' | 'related' }): void;
  onConnect(from: string, to: string, type: 'main' | 'related'): void;
  onMoved(pos: Record<string, { x: number; y: number }>): void;
}

const NODE_W = 224;
/** Below this zoom a node's words cannot be read: the graph is not shrunk further to fit. */
const READABLE_ZOOM = 0.66;
/** A node's height before it is measured (dagre needs one): the title's lines at about
 *  16 full-width characters a line, the question's line. */
function estHeight(n: StoryNode): number {
  const units = [...(n.title || ' ')].reduce((s, ch) => s + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
  const lines = Math.min(4, Math.max(1, Math.ceil(units / 16)));
  return 30 + lines * 18 + (questionOf(n) ? 17 : 0) + 6;
}

/** dagre on the main arrows: the top-left of every node. A node on no main arrow hangs
 *  under a node it has a relation with; one linked to nothing goes to a column at the
 *  right. */
function autoLayout(view: StoryView): Record<string, { x: number; y: number }> {
  const ids = new Set(view.nodes.map((n) => n.id));
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 38, ranksep: 44, marginx: 12, marginy: 12 });
  g.setDefaultEdgeLabel(() => ({}));
  const h = new Map(view.nodes.map((n) => [n.id, estHeight(n)]));
  const onMain = new Set<string>();
  for (const e of view.edges) if (e.type === 'main' && ids.has(e.from) && ids.has(e.to) && e.from !== e.to) { onMain.add(e.from); onMain.add(e.to); }
  const loose: string[] = [];
  for (const n of view.nodes) {
    if (onMain.has(n.id)) { g.setNode(n.id, { width: NODE_W, height: h.get(n.id) }); continue; }
    const rel = view.edges.find((e) => e.type === 'related' && (e.from === n.id || e.to === n.id) && onMain.has(e.from === n.id ? e.to : e.from));
    if (rel) g.setNode(n.id, { width: NODE_W, height: h.get(n.id) });
    else loose.push(n.id);
  }
  for (const e of view.edges) if (e.type === 'main' && onMain.has(e.from) && onMain.has(e.to) && e.from !== e.to) g.setEdge(e.from, e.to, { weight: 2 });
  for (const n of view.nodes) {
    if (onMain.has(n.id) || loose.includes(n.id)) continue;
    const rel = view.edges.find((e) => e.type === 'related' && (e.from === n.id || e.to === n.id) && onMain.has(e.from === n.id ? e.to : e.from))!;
    g.setEdge(rel.from === n.id ? rel.to : rel.from, n.id, { weight: 0, minlen: 1 });
  }
  const out: Record<string, { x: number; y: number }> = {};
  let maxX = 0;
  if (g.nodeCount()) {
    dagre.layout(g);
    for (const id of g.nodes()) {
      const p = g.node(id) as unknown as { x: number; y: number; width: number; height: number };
      out[id] = { x: p.x - p.width / 2, y: p.y - p.height / 2 };
      maxX = Math.max(maxX, p.x + p.width / 2);
    }
  }
  let y = 12;
  for (const id of loose) {
    out[id] = { x: (g.nodeCount() ? maxX + 60 : 12), y };
    y += (h.get(id) || 80) + 30;
  }
  return out;
}

/** Where each node is drawn: the person's place, else dagre's place moved as far as the
 *  node before it was moved (a node added after a moved one appears under it). */
function placeNodes(view: StoryView, auto: Record<string, { x: number; y: number }>, positions: StoryPositions) {
  const out: Record<string, { x: number; y: number }> = {};
  for (const n of view.nodes) if (positions[n.id]) out[n.id] = positions[n.id];
  const preds = new Map<string, string[]>(view.nodes.map((n) => [n.id, []]));
  for (const e of view.edges) {
    if (!preds.has(e.to) || e.from === e.to) continue;
    if (e.type === 'main') preds.get(e.to)!.unshift(e.from); else preds.get(e.to)!.push(e.from);
  }
  for (let pass = 0; pass < view.nodes.length + 1; pass++) {
    let moved = false;
    for (const n of view.nodes) {
      if (out[n.id]) continue;
      const p = (preds.get(n.id) || []).find((id) => out[id] && auto[id]);
      if (!p) continue;
      out[n.id] = { x: auto[n.id].x + out[p].x - auto[p].x, y: auto[n.id].y + out[p].y - auto[p].y };
      moved = true;
    }
    if (!moved) break;
  }
  for (const n of view.nodes) if (!out[n.id]) out[n.id] = auto[n.id] || { x: 0, y: 0 };
  // a node the layout places must not cover one put by hand (a branch drawn beside a
  // node that the layout then moves under it): the nearest free place, never above —
  // top to bottom, so the nodes under a pushed one are pushed with it
  const stored = view.nodes.filter((n) => positions[n.id]);
  if (stored.length && stored.length < view.nodes.length) {
    const hOf = new Map(view.nodes.map((n) => [n.id, estHeight(n)]));
    const M = 18;
    const rects = stored.map((n) => ({ x: out[n.id].x, y: out[n.id].y, w: NODE_W, h: hOf.get(n.id)! }));
    const hit = (x: number, y: number, h: number) => rects.some((r) => x < r.x + r.w + M && x + NODE_W + M > r.x && y < r.y + r.h + M && y + h + M > r.y);
    const autos = view.nodes.filter((n) => !positions[n.id]).sort((a, b) => out[a.id].y - out[b.id].y || out[a.id].x - out[b.id].x);
    for (const n of autos) {
      const p = out[n.id];
      const h = hOf.get(n.id)!;
      if (hit(p.x, p.y, h)) {
        // a step aside costs more than a step down (the column stays a column)
        let best: { x: number; y: number } | null = null;
        let bestD = Infinity;
        for (let dy = 0; dy <= 640 && dy * dy < bestD; dy += 16) {
          for (let dx = -480; dx <= 480; dx += 16) {
            const d = 1.5 * dx * dx + dy * dy;
            if (d < bestD && !hit(p.x + dx, p.y + dy, h)) { best = { x: p.x + dx, y: p.y + dy }; bestD = d; }
          }
        }
        if (best) out[n.id] = best;
      }
      rects.push({ x: out[n.id].x, y: out[n.id].y, w: NODE_W, h });
    }
  }
  return out;
}

const pageLabel = (s: { slide: number | null; page: number | null }, view: StoryView) => {
  if (s.slide == null) return null;
  const f = view.slides[s.slide - 1];
  if (f?.cover) return t('cover');
  if (f?.hidden) return `s${s.slide}`;
  return s.page != null ? `p.${s.page}` : `s${s.slide}`;
};

/** What a node's page chip and an edge's label do (one context: no callbacks in the
 *  nodes' and edges' data). */
const Actions = createContext<{ goto(slide: number): void; pickEdge(from: string, to: string, type: 'main' | 'related'): void }>({ goto: () => {}, pickEdge: () => {} });

type NodeData = {
  node: StoryNode;
  color: string;
  view: StoryView;
  level: 'error' | 'warn' | null;
  current: boolean;
  currentSlide: number | null;
  dim: boolean;
  offPath: boolean;
};
type FlowNode = Node<NodeData, 'story'>;

const StoryNodeView: React.FC<NodeProps<FlowNode>> = ({ data, selected }) => {
  useLang();
  const { node: n, view } = data;
  const act = useContext(Actions);
  const q = questionOf(n);
  const chips = n.slides.slice(0, 4);
  return (
    <div
      className={`mdp-story-node${selected ? ' sel' : ''}${data.current ? ' cur' : ''}${data.dim ? ' dim' : ''}${data.offPath ? ' offpath' : ''}`}
      style={{ '--kind': data.color } as React.CSSProperties}
      data-node={n.id}
    >
      <Handle type="target" position={Position.Top} id="t" className="mdp-story-h mdp-story-h-tgt" />
      <Handle type="target" position={Position.Left} id="lt" className="mdp-story-h mdp-story-h-tgt" />
      <Handle type="target" position={Position.Right} id="rt" className="mdp-story-h mdp-story-h-tgt" style={{ top: '70%' }} />
      <div className="mdp-story-node-head">
        {n.kindLabel && <span className="mdp-story-kind">{n.kindLabel}</span>}
        {n.num && <span className="mdp-story-num">{n.num}</span>}
        <span style={{ flex: 1 }} />
        {chips.map((s) => {
          const label = pageLabel(s, view);
          if (!label) return <span key={s.id} className="mdp-story-page bad" title={t('No slide has the id #{id}', { id: s.id })}>#{s.id}</span>;
          return (
            <button
              key={s.id} type="button" className={`mdp-story-page nodrag nopan${s.slide === data.currentSlide ? ' cur' : ''}`}
              data-peek-slide={s.slide} data-peek-caption={`${label} — ${s.heading || t('(no heading)')}`} aria-label={`${label} — ${s.heading || t('(no heading)')}`}
              onClick={(e) => { e.stopPropagation(); if (s.slide) act.goto(s.slide); }}
              onDoubleClick={(e) => e.stopPropagation()}
            >{label}</button>
          );
        })}
        {n.slides.length > chips.length && <span className="mdp-story-num">+{n.slides.length - chips.length}</span>}
        {data.level && <span className={`mdp-story-flag ${data.level}`} title={t('See the analysis')}>{data.level === 'error' ? '✗' : '⚠'}</span>}
      </div>
      <div className="mdp-story-node-title">{n.title ? <RichText text={n.title} /> : <i style={{ opacity: 0.6 }}>{t('(untitled)')}</i>}</div>
      {q && <div className="mdp-story-node-q"><b>?</b><RichText text={q} /></div>}
      <Handle type="source" position={Position.Bottom} id="b" className="mdp-story-h mdp-story-h-main" title={t('Drag: the main line goes on from here')} />
      <Handle type="source" position={Position.Right} id="r" className="mdp-story-h mdp-story-h-rel" style={{ top: '30%' }} title={t('Drag: a relation (dashed) from here')} />
    </div>
  );
};

type EdgeData = { type: 'main' | 'related'; label?: string; sel: boolean; dim: boolean };
type FlowEdge = Edge<EdgeData>;

/** A relation: an arc out of the source's right side into the target (its right side
 *  when it is above / below, its left when it stands to the right). */
const RelationEdge: React.FC<EdgeProps<FlowEdge>> = ({ id, source, target, sourceX, sourceY, targetX, targetY, targetPosition, data, markerEnd }) => {
  const act = useContext(Actions);
  let path: string;
  let lx: number;
  let ly: number;
  if (targetPosition === Position.Left) {
    [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition: Position.Right, targetX, targetY, targetPosition: Position.Left });
  } else {
    const b = Math.min(170, 42 + 0.16 * Math.abs(targetY - sourceY));
    const right = Math.max(sourceX, targetX) + b;
    path = `M ${sourceX},${sourceY} C ${right},${sourceY} ${right},${targetY} ${targetX},${targetY}`;
    lx = 0.125 * sourceX + 0.75 * right + 0.125 * targetX;
    ly = (sourceY + targetY) / 2;
  }
  const color = data?.sel ? 'var(--app-accent)' : 'var(--story-rel)';
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={14}
        style={{ stroke: color, strokeWidth: data?.sel ? 2.2 : 1.5, strokeDasharray: '6 4', opacity: data?.dim ? 0.25 : 0.9 }} />
      {data?.label && (
        <EdgeLabelRenderer>
          <div className={`mdp-story-edge-label rel nodrag nopan${data.sel ? ' sel' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, opacity: data.dim ? 0.3 : 1 }}
            onClick={(e) => { e.stopPropagation(); act.pickEdge(source, target, 'related'); }}>{data.label}</div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const MainEdge: React.FC<EdgeProps<FlowEdge>> = ({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }) => {
  const act = useContext(Actions);
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const color = data?.sel ? 'var(--app-accent)' : 'var(--story-main)';
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={14}
        style={{ stroke: color, strokeWidth: data?.sel ? 3 : 2, opacity: data?.dim ? 0.25 : 1 }} />
      {data?.label && (
        <EdgeLabelRenderer>
          <div className={`mdp-story-edge-label main nodrag nopan${data.sel ? ' sel' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, opacity: data.dim ? 0.3 : 1 }}
            onClick={(e) => { e.stopPropagation(); act.pickEdge(source, target, 'main'); }}>{data.label}</div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const nodeTypes = { story: StoryNodeView };
const edgeTypes = { main: MainEdge, related: RelationEdge };

const edgeId = (from: string, to: string, type: string) => `${type}\u0001${from}\u0001${to}`;

const worst = (fs: StoryFinding[]): 'error' | 'warn' | null =>
  fs.some((f) => f.level === 'error') ? 'error' : fs.some((f) => f.level === 'warn') ? 'warn' : null;

const Inner = forwardRef<StoryGraphHandle, StoryGraphProps>(function Inner(props, ref) {
  const { view, positions, sel, current, currentSlide, showRelations, focus, wide } = props;
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const lang = useLang();
  const ariaLabels = useFlowAriaLabels();
  const cb = useRef(props);
  useEffect(() => { cb.current = props; });

  const auto = useMemo(() => autoLayout(view), [view]);
  const place = useMemo(() => placeNodes(view, auto, positions), [view, auto, positions]);
  const byNode = useMemo(() => {
    const m = new Map<string, StoryFinding[]>();
    for (const f of view.analysis.findings) for (const id of f.nodes) { if (!m.has(id)) m.set(id, []); m.get(id)!.push(f); }
    return m;
  }, [view]);
  const mainLine = useMemo(() => new Set(view.analysis.summary.mainLine), [view]);

  const goto = useCallback((slide: number) => cb.current.onGoto(slide), []);
  const pickEdge = useCallback((from: string, to: string, type: 'main' | 'related') => cb.current.onSelect({ kind: 'edge', from, to, type }), []);
  const builtNodes = useMemo<FlowNode[]>(() => view.nodes.map((n) => ({
    id: n.id,
    type: 'story',
    position: place[n.id],
    width: NODE_W,
    selected: sel?.kind === 'node' && sel.id === n.id,
    data: {
      node: n,
      view,
      color: kindInfo(n.kind)?.color || KIND_NONE_COLOR,
      level: worst(byNode.get(n.id) || []),
      current: current === n.id,
      currentSlide,
      dim: !!focus && !focus.includes(n.id),
      offPath: mainLine.size > 0 && !mainLine.has(n.id),
    },
  })), [view, place, sel, current, currentSlide, focus, byNode, mainLine]);
  const actions = useMemo(() => ({ goto, pickEdge }), [goto, pickEdge]);

  const builtEdges = useMemo<FlowEdge[]>(() => {
    const ids = new Set(view.nodes.map((n) => n.id));
    const heightOf = new Map(view.nodes.map((n) => [n.id, estHeight(n)]));
    const titleOf = new Map(view.nodes.map((n) => [n.id, n.title || n.id]));
    const out: FlowEdge[] = [];
    for (const e of view.edges) {
      if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
      if (e.type === 'related' && !showRelations) continue;
      const isSel = sel?.kind === 'edge' && sel.from === e.from && sel.to === e.to && sel.type === e.type;
      const dim = !!focus && !(focus.includes(e.from) && focus.includes(e.to));
      if (e.type === 'main') {
        // a node below: into its top; one beside or above (a branch put to the side, a
        // step back): into its near side — a curve from a bottom into a top above it loops
        const a = place[e.from];
        const b = place[e.to];
        let into = 't';
        if (a && b && b.y < a.y + (heightOf.get(e.from) ?? 60) + 12) into = b.x + NODE_W / 2 >= a.x + NODE_W / 2 ? 'lt' : 'rt';
        out.push({
          id: edgeId(e.from, e.to, 'main'), source: e.from, target: e.to, sourceHandle: 'b', targetHandle: into, type: 'main',
          selected: isSel, zIndex: 1,
          ariaLabel: tFor(lang, 'Main line: {from} → {to}', { from: titleOf.get(e.from), to: titleOf.get(e.to) }),
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: isSel ? 'var(--app-accent)' : 'var(--story-main)' },
          data: { type: 'main', label: e.label, sel: isSel, dim },
        });
      } else {
        const a = place[e.from];
        const b = place[e.to];
        const toRight = a && b && b.x > a.x + NODE_W * 0.7;
        out.push({
          id: edgeId(e.from, e.to, 'related'), source: e.from, target: e.to, sourceHandle: 'r', targetHandle: toRight ? 'lt' : 'rt', type: 'related',
          selected: isSel, zIndex: 0,
          ariaLabel: e.label
            ? tFor(lang, 'Relation ({label}): {from} → {to}', { label: e.label, from: titleOf.get(e.from), to: titleOf.get(e.to) })
            : tFor(lang, 'Relation: {from} → {to}', { from: titleOf.get(e.from), to: titleOf.get(e.to) }),
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: isSel ? 'var(--app-accent)' : 'var(--story-rel)' },
          data: { type: 'related', label: e.label, sel: isSel, dim },
        });
      }
    }
    return out;
  }, [view, showRelations, sel, focus, place, lang]);

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(builtNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(builtEdges);
  useEffect(() => { setNodes(builtNodes); }, [builtNodes, setNodes]);
  useEffect(() => { setEdges(builtEdges); }, [builtEdges, setEdges]);

  // a deck shown for the first time: everything in sight when it can still be read, else
  // its current node (or its first) at a size that can — and again whenever the canvas
  // changes its size (the panel maximized, the dock resized) until the person pans or
  // zooms it themselves
  const wrapRef = useRef<HTMLDivElement>(null);
  const curRef = useRef<string | null>(null);
  const firstRef = useRef<string | null>(null);
  useEffect(() => {
    curRef.current = current;
    firstRef.current = view.analysis.summary.mainLine[0] ?? view.nodes[0]?.id ?? null;
  }, [current, view]);
  const fitReadable = useCallback((duration: number) => {
    const el = wrapRef.current;
    const ns = rf.getNodes();
    if (!el || !ns.length || el.clientWidth < 60 || el.clientHeight < 60) return;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const n of ns) {
      x0 = Math.min(x0, n.position.x); y0 = Math.min(y0, n.position.y);
      x1 = Math.max(x1, n.position.x + (n.measured?.width ?? NODE_W)); y1 = Math.max(y1, n.position.y + (n.measured?.height ?? 60));
    }
    const z = Math.min(el.clientWidth / ((x1 - x0) * 1.24), el.clientHeight / ((y1 - y0) * 1.24));
    if (z >= READABLE_ZOOM) { void rf.fitView({ padding: 0.12, maxZoom: 1, duration }); return; }
    const id = curRef.current ?? firstRef.current;
    const n = id ? rf.getNode(id) : null;
    if (!n) { void rf.fitView({ padding: 0.12, maxZoom: 1, minZoom: READABLE_ZOOM, duration }); return; }
    // the node a little above the middle: what follows it is in sight
    const cx = n.position.x + (n.measured?.width ?? NODE_W) / 2;
    const cy = n.position.y + (n.measured?.height ?? 60) / 2 + el.clientHeight * 0.18 / READABLE_ZOOM;
    void rf.setCenter(cx, cy, { zoom: READABLE_ZOOM, duration });
  }, [rf]);
  const fittedFor = useRef('');
  const userMoved = useRef(false);
  useEffect(() => {
    if (fittedFor.current === props.deck || !view.nodes.length) return;
    fittedFor.current = props.deck;
    userMoved.current = false;
    requestAnimationFrame(() => fitReadable(0));
  }, [props.deck, view.nodes.length, fitReadable]);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    let last = '';
    const ro = new ResizeObserver(() => {
      const k = `${el.clientWidth}x${el.clientHeight}`;
      if (k === last) return;
      last = k;
      if (!userMoved.current) fitReadable(0);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitReadable]);

  useImperativeHandle(ref, () => ({
    show(ids: string[]) {
      const ns = ids.map((id) => rf.getNode(id)).filter(Boolean) as FlowNode[];
      if (ns.length) void rf.fitView({ nodes: ns.map((n) => ({ id: n.id })), padding: 0.35, maxZoom: 1.1, duration: 300 });
    },
    fit() { userMoved.current = false; fitReadable(300); },
  }), [rf, fitReadable]);

  // drawing an arrow: from the bottom dot = the main line, from the side dot = a relation;
  // let go over a node (anywhere on it) = an arrow to it, over the canvas = a new node there
  const [connecting, setConnecting] = useState(false);
  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return;
    cb.current.onConnect(c.source, c.target, c.sourceHandle === 'r' ? 'related' : 'main');
  }, []);
  /** Where a new node of the default size goes near `want` (its top left) without
   *  covering another node: the nearest free place, below before above. */
  const freeSpot = useCallback((want: { x: number; y: number }) => {
    const W = NODE_W;
    const H = 64;
    const M = 18;
    const rects = rf.getNodes().map((n) => ({ x: n.position.x, y: n.position.y, w: n.measured?.width ?? NODE_W, h: n.measured?.height ?? 60 }));
    const hits = (x: number, y: number) => rects.some((r) => x < r.x + r.w + M && x + W + M > r.x && y < r.y + r.h + M && y + H + M > r.y);
    if (!hits(want.x, want.y)) return want;
    let best = want;
    let bestD = Infinity;
    for (let dy = -300; dy <= 480; dy += 16) {
      if (dy > 0 && dy * dy >= bestD) break;
      for (let dx = -480; dx <= 480; dx += 16) {
        const d = dx * dx + (dy < 0 ? 4 : 1) * dy * dy;
        if (d >= bestD || hits(want.x + dx, want.y + dy)) continue;
        best = { x: want.x + dx, y: want.y + dy };
        bestD = d;
      }
    }
    return best;
  }, [rf]);

  const onConnectEnd = useCallback((ev: MouseEvent | TouchEvent, st: FinalConnectionState) => {
    setConnecting(false);
    if (st.isValid || !st.fromNode) return;
    const type = st.fromHandle?.id === 'r' ? 'related' : 'main';
    const pt = 'changedTouches' in ev ? ev.changedTouches[0] : ev;
    const under = document.elementFromPoint(pt.clientX, pt.clientY);
    const nodeEl = under?.closest('.react-flow__node') as HTMLElement | null;
    const target = nodeEl?.getAttribute('data-id');
    if (target) { if (target !== st.fromNode.id) cb.current.onConnect(st.fromNode.id, target, type); return; }
    if (!under?.closest('.react-flow__pane')) return;
    const p = rf.screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
    cb.current.onAddAt(freeSpot({ x: p.x - NODE_W / 2, y: p.y - 10 }), { id: st.fromNode.id, type });
  }, [rf, freeSpot]);

  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (!t.closest('.react-flow__pane') || t.closest('.react-flow__node')) return;
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    cb.current.onAddAt(freeSpot({ x: p.x - NODE_W / 2, y: p.y - 20 }));
  }, [rf, freeSpot]);

  const colorMode = appThemeVariant(document.documentElement.getAttribute('data-app-theme') || 'dark');
  return (
    <Actions.Provider value={actions}>
    <div ref={wrapRef} style={{ width: '100%', height: '100%' }}>
    <ReactFlow<FlowNode, FlowEdge>
      className={`mdp-story-flow${connecting ? ' connecting' : ''}`}
      nodes={nodes}
      edges={edges}
      ariaLabelConfig={ariaLabels}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onNodeClick={(_, n) => cb.current.onSelect({ kind: 'node', id: n.id })}
      onNodeDoubleClick={(_, n) => { const s = n.data.node.slides.find((x) => x.slide); if (s?.slide) cb.current.onGoto(s.slide); }}
      onEdgeClick={(_, e) => pickEdge(e.source, e.target, e.data?.type === 'related' ? 'related' : 'main')}
      onPaneClick={() => cb.current.onSelect(null)}
      onNodeDragStop={(_, _n, dragged) => {
        const pos: Record<string, { x: number; y: number }> = {};
        for (const d of dragged) pos[d.id] = { x: d.position.x, y: d.position.y };
        cb.current.onMoved(pos);
      }}
      onMoveStart={(e) => { if (e) userMoved.current = true; }}
      onConnectStart={() => setConnecting(true)}
      onConnect={onConnect}
      onConnectEnd={onConnectEnd}
      onDoubleClick={onDoubleClick}
      zoomOnDoubleClick={false}
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      connectionRadius={28}
      nodesFocusable
      edgesFocusable={false}
      disableKeyboardA11y
      minZoom={0.2}
      maxZoom={2}
      forceColorMode={colorMode}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
      <Controls showInteractive={false} position="top-right" />
      {wide && view.nodes.length > 8 && <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => (n as FlowNode).data?.color || KIND_NONE_COLOR} />}
    </ReactFlow>
    </div>
    </Actions.Provider>
  );
});

/** The graph (its own React Flow store). */
const StoryGraph = forwardRef<StoryGraphHandle, StoryGraphProps>(function StoryGraph(props, ref) {
  return (
    <ReactFlowProvider>
      <Inner {...props} ref={ref} />
    </ReactFlowProvider>
  );
});
export default StoryGraph;
