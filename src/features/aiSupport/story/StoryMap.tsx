// The story's map (a lazy chunk: @xyflow/react + @dagrejs/dagre load only when the Story
// panel shows it). The KNOWLEDGE GRAPHS are the ground: their nodes and their relations
// (faint, each drawn with its own line and head, its name on it). The deck's ROUTE is
// drawn over them — a thick line through the nodes its beats visit, in the beats' order,
// numbered on each node — and its side paths and branches as dashed lines. What the route
// never visits is faded; the deck's own words (not in a graph) are dashed boxes, an #id no
// graph has is red. Which of the graphs' nodes are drawn is the panel's scope (around the
// route, down to a level, all — mapScope.ts); a node whose neighbours are not all drawn
// shows "+N" and opens them. Where a node stands is the graph's (its file) or the deck's
// (its own words, a read-only graph's node); a node never placed is laid out by dagre.
import React, { createContext, forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls, MiniMap, Handle, Position, MarkerType,
  BaseEdge, EdgeLabelRenderer, useNodesState, useEdgesState, useReactFlow, useInternalNode,
  type Node, type Edge, type NodeProps, type EdgeProps, type FinalConnectionState, type InternalNode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import { RichText } from '../../review/RichText';
import { appThemeVariant } from '../../../styles/appThemes';
import type { KgHead, KgLine, KnowledgeChecksOfGraph, MapNode, StoryFinding, StorySel, StoryView } from './storyTypes';
import { kindColor } from './storyTypes';
import { hiddenCounts, maxLevel, shownKeys, type MapScope } from './mapScope';
import { t, tFor, useLang } from '../../../i18n';
import { useFlowAriaLabels } from '../flowAria';

export interface StoryMapHandle {
  /** These nodes (map keys) in sight. */
  show(keys: string[]): void;
  fit(): void;
}

export interface StoryMapProps {
  deck: string;
  view: StoryView;
  sel: StorySel;
  /** The beat of the slide in the preview. */
  currentBeat: string | null;
  /** A finding in focus: its nodes stay lit, the others dim. */
  focus: string[] | null;
  /** Which of the graphs' nodes are drawn (mapScope.ts). */
  scope: MapScope;
  /** The nodes opened ("+N"): every node they are linked to is drawn too. */
  opened: readonly string[];
  onToggleOpen(key: string): void;
  /** The graphs' relations (the route is always drawn). */
  showLinks: boolean;
  wide: boolean;
  /** A graph can be written: a double-click / a link drawn makes a node. */
  canAdd: boolean;
  /** The graphs that can be written here (a git link's cannot). */
  writableKgs: readonly string[];
  /** `how.shift`: a node clicked with Shift (the route mode adds it to the selected beat). */
  onSelect(sel: StorySel, how?: { shift?: boolean }): void;
  onGoto(slide: number): void;
  /** Drawing the route: a click on a node puts it on the route (the cursor says so). */
  routeMode?: boolean;
  /** One graph alone (a .kg.json opened in the editor): there is no route, so no node is faded
   *  as off it and the relations are drawn at full strength. */
  graphOnly?: boolean;
  /** The graphs' newest knowledge checks: a node named by an open finding is marked. */
  knowledgeChecks?: KnowledgeChecksOfGraph[];
  /** A new node of a graph here — linked from `from` (a key) when drawn out of one. */
  onAddNode(pos: { x: number; y: number }, from?: string): void;
  /** A link drawn from one node to another (keys). */
  onLink(source: string, target: string): void;
  onMoved(pos: Record<string, { x: number; y: number }>): void;
}

const NODE_W = 190;
/** Below this zoom a node's words cannot be read: the map is not shrunk further to fit. */
const READABLE_ZOOM = 0.6;
/** A node's height before it is measured (dagre needs one). */
function estHeight(n: MapNode): number {
  const units = (s: string) => [...(s || ' ')].reduce((a, ch) => a + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
  const lines = Math.min(3, Math.max(1, Math.ceil(units(n.label) / 13)));
  const sum = n.summary ? Math.min(2, Math.ceil(units(n.summary) / 16)) : 0;
  return 24 + lines * 17 + sum * 15 + (n.local || n.missing ? 14 : 0) + 8;
}

/** dagre on the route, then the thick relations, the side paths and the other
 *  relations: the top-left of every shown node. */
function autoLayout(view: StoryView, keys: Set<string>): Record<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 26, ranksep: 48, marginx: 12, marginy: 12 });
  g.setDefaultEdgeLabel(() => ({}));
  const h = new Map(view.map.nodes.map((n) => [n.key, estHeight(n)]));
  for (const n of view.map.nodes) if (keys.has(n.key)) g.setNode(n.key, { width: NODE_W, height: h.get(n.key) });
  const seen = new Set<string>();
  const add = (s: string, tg: string, weight: number) => {
    if (s === tg || !keys.has(s) || !keys.has(tg) || seen.has(`${s}\u0001${tg}`) || seen.has(`${tg}\u0001${s}`)) return;
    seen.add(`${s}\u0001${tg}`);
    g.setEdge(s, tg, { weight, minlen: 1 });
  };
  for (const e of view.map.edges) if (e.type === 'route') add(e.source, e.target, 4);
  for (const e of view.map.edges) if (e.type === 'kg' && e.line === 'thick') add(e.source, e.target, 2);
  for (const e of view.map.edges) if (e.type === 'side') add(e.source, e.target, 1);
  for (const e of view.map.edges) if (e.type === 'kg' && e.line !== 'thick') add(e.source, e.target, 1);
  const out: Record<string, { x: number; y: number }> = {};
  if (!g.nodeCount()) return out;
  dagre.layout(g);
  for (const id of g.nodes()) {
    const p = g.node(id) as unknown as { x: number; y: number; width: number; height: number };
    out[id] = { x: p.x - p.width / 2, y: p.y - p.height / 2 };
  }
  return out;
}

/** Where each node is drawn: where it was put (its graph's file, the deck's records),
 *  else dagre's place moved as far as a placed neighbour was moved — and never on top of
 *  a placed node (the nearest free place, a step down before a step aside). */
function placeNodes(view: StoryView, keys: Set<string>, auto: Record<string, { x: number; y: number }>) {
  const out: Record<string, { x: number; y: number }> = {};
  const nodes = view.map.nodes.filter((n) => keys.has(n.key));
  for (const n of nodes) if (n.x != null && n.y != null) out[n.key] = { x: n.x, y: n.y };
  const preds = new Map<string, string[]>(nodes.map((n) => [n.key, []]));
  const rank = { route: 0, side: 1, kg: 2 } as const;
  for (const e of [...view.map.edges].sort((a, b) => rank[a.type] - rank[b.type])) {
    if (e.source === e.target) continue;
    if (preds.has(e.target)) preds.get(e.target)!.push(e.source);
    if (e.type !== 'route' && preds.has(e.source)) preds.get(e.source)!.push(e.target);
  }
  for (let pass = 0; pass < nodes.length + 1; pass++) {
    let moved = false;
    for (const n of nodes) {
      if (out[n.key] || !auto[n.key]) continue;
      const p = (preds.get(n.key) || []).find((k) => out[k] && auto[k]);
      if (!p) continue;
      out[n.key] = { x: auto[n.key].x + out[p].x - auto[p].x, y: auto[n.key].y + out[p].y - auto[p].y };
      moved = true;
    }
    if (!moved) break;
  }
  const placed = nodes.filter((n) => n.x != null && n.y != null);
  for (const n of nodes) if (!out[n.key]) out[n.key] = auto[n.key] || { x: 0, y: 0 };
  if (placed.length && placed.length < nodes.length) {
    const hOf = new Map(nodes.map((n) => [n.key, estHeight(n)]));
    const M = 16;
    const rects = placed.map((n) => ({ x: out[n.key].x, y: out[n.key].y, w: NODE_W, h: hOf.get(n.key)! }));
    const hit = (x: number, y: number, h: number) => rects.some((r) => x < r.x + r.w + M && x + NODE_W + M > r.x && y < r.y + r.h + M && y + h + M > r.y);
    const autos = nodes.filter((n) => n.x == null || n.y == null).sort((a, b) => out[a.key].y - out[b.key].y || out[a.key].x - out[b.key].x);
    for (const n of autos) {
      const p = out[n.key];
      const h = hOf.get(n.key)!;
      if (hit(p.x, p.y, h)) {
        let best: { x: number; y: number } | null = null;
        let bestD = Infinity;
        for (let dy = 0; dy <= 640 && dy * dy < bestD; dy += 16) {
          for (let dx = -480; dx <= 480; dx += 16) {
            const d = 1.5 * dx * dx + dy * dy;
            if (d < bestD && !hit(p.x + dx, p.y + dy, h)) { best = { x: p.x + dx, y: p.y + dy }; bestD = d; }
          }
        }
        if (best) out[n.key] = best;
      }
      rects.push({ x: out[n.key].x, y: out[n.key].y, w: NODE_W, h });
    }
  }
  return out;
}

/** What a node's or an edge's click does (one context: no callbacks in their data). */
const Actions = createContext<{ pick(sel: StorySel): void; toggleOpen(key: string): void }>({ pick: () => {}, toggleOpen: () => {} });

type NodeData = {
  node: MapNode;
  color: string;
  state: 'route' | 'side' | 'off' | 'plain';
  current: boolean;
  selBeat: boolean;
  dim: boolean;
  level: 'error' | 'warn' | null;
  connectable: boolean;
  /** The beat numbers of the selected / current beat (their badges stand out). */
  curN: number | null;
  selN: number | null;
  /** The open findings of its graph's newest knowledge check that name it. */
  kc: { open: number; major: number } | null;
  /** The graphs have levels: its level is shown. */
  showLevel: boolean;
  /** How many of the nodes it is linked to are not drawn ("+N"), and whether it is opened. */
  hidden: number;
  opened: boolean;
};
type FlowNode = Node<NodeData, 'kn'>;

const MapNodeView: React.FC<NodeProps<FlowNode>> = ({ data, selected }) => {
  useLang();
  const act = useContext(Actions);
  const n = data.node;
  const cls = ['mdp-map-node', data.state, n.local ? 'local' : '', n.missing ? 'missing' : '', selected ? 'sel' : '', data.current ? 'cur' : '', data.selBeat ? 'selbeat' : '', data.dim ? 'dim' : ''].filter(Boolean).join(' ');
  const sides = n.sideOf.filter((x) => !n.visits.includes(x as number));
  const where = n.local ? t('only in this deck') : n.missing ? t('in no knowledge graph') : '';
  return (
    <div className={cls} style={{ '--kind': data.color } as React.CSSProperties} data-key={n.key}>
      <Handle type="target" position={Position.Top} id="in" className="mdp-map-hid" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="out" className="mdp-map-hid" isConnectable={false} />
      {data.connectable && <Handle type="source" position={Position.Right} id="link" className="mdp-map-link" title={t('Drag to another node: a link in the knowledge graph · to an empty place: a new node')} />}
      {(n.visits.length > 0 || sides.length > 0) && (
        <div className="mdp-map-visits">
          {n.visits.map((v) => <span key={`v${v}`} className={`mdp-map-visit${v === data.selN ? ' sel' : ''}${v === data.curN ? ' cur' : ''}`} title={t('Beat {n} visits it', { n: v })}>{v}</span>)}
          {sides.map((v) => (
            <span key={`s${v}`} className="mdp-map-visit side" title={typeof v === 'number' ? t('On a side path of beat {n}', { n: v }) : t('In a branch')}>{typeof v === 'number' ? v : '⑂'}</span>
          ))}
        </div>
      )}
      <div className="mdp-map-node-head">
        {data.showLevel && !n.local && !n.missing && <span className={`mdp-map-level l${Math.min(n.level || 1, 4)}`} title={(n.level || 1) === 1 ? t('Level 1 (the trunk)') : t('Level {n} (finer detail)', { n: n.level || 1 })}>{n.level || 1}</span>}
        {n.kind && <span className="mdp-map-kind">{n.kind}</span>}
        {n.origin && <span className="mdp-map-origin" title={t('Origin: {origin}', { origin: n.origin })}>{n.origin}</span>}
        <span style={{ flex: 1 }} />
        {n.goal && <span className="mdp-map-mark goal" title={t('A goal of the story')}>◎</span>}
        {n.assumed && <span className="mdp-map-mark known" title={t('Assumed known (the story sheet)')}>✓</span>}
        {data.kc && (
          <span className={`mdp-map-mark kc${data.kc.major ? ' major' : ''}`} data-kc={data.kc.open}
            title={data.kc.major ? t('The knowledge check: {open} open findings, {major} major', { open: data.kc.open, major: data.kc.major }) : t('The knowledge check: {open} open findings', { open: data.kc.open })}>!{data.kc.open}</span>
        )}
        {data.level && <span className={`mdp-story-flag ${data.level}`} title={t('See the analysis')}>{data.level === 'error' ? '✗' : '⚠'}</span>}
      </div>
      <div className="mdp-map-node-title">{n.label ? <RichText text={n.label} /> : <i style={{ opacity: 0.6 }}>{n.ref || '—'}</i>}</div>
      {n.summary && <div className="mdp-map-node-sum"><RichText text={n.summary} /></div>}
      {where && <div className={`mdp-map-note${n.missing ? ' bad' : ''}`}>{where}</div>}
      {(data.hidden > 0 || data.opened) && (
        <button type="button" className={`mdp-map-more nodrag${data.opened && !data.hidden ? ' open' : ''}`} data-more={data.hidden}
          onClick={(e) => { e.stopPropagation(); act.toggleOpen(n.key); }}
          onDoubleClick={(e) => e.stopPropagation()}
          title={data.hidden ? (data.hidden === 1 ? t('1 node linked to it is not shown — show it') : t('{n} nodes linked to it are not shown — show them', { n: data.hidden })) : t('Hide again what was shown from here')}
          aria-label={data.hidden ? t('Show {n} more', { n: data.hidden }) : t('Hide again')}>
          {data.hidden ? `+${data.hidden}` : '−'}
        </button>
      )}
    </div>
  );
};

type EdgeData = {
  type: 'kg' | 'route' | 'side';
  label?: string;
  /** A relation's look (its graph says): only `kg` lines have one. */
  line?: KgLine;
  head?: KgHead;
  /** Bend (px) away from the straight line, and whether its ends are the other way
   *  round from the pair's own order (so that the bends of a pair never cross). */
  offset: number;
  flip: boolean;
  sel: boolean;
  lit: boolean;
  dim: boolean;
  /** A relation of a graph shown alone (no route to stand out from): drawn at full strength. */
  plain?: boolean;
  pick: StorySel;
};
type FlowEdge = Edge<EdgeData, 'map'>;

const centerOf = (n: InternalNode) => {
  const w = n.measured?.width ?? NODE_W;
  const h = n.measured?.height ?? 60;
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, w, h };
};
/** Where the line from a node's centre towards `to` leaves its box (`gap` px outside). */
function borderPoint(c: { x: number; y: number; w: number; h: number }, to: { x: number; y: number }, gap: number) {
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (!dx && !dy) return { x: c.x, y: c.y };
  const sx = dx ? (c.w / 2 + gap) / Math.abs(dx) : Infinity;
  const sy = dy ? (c.h / 2 + gap) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** Every line of the map: straight between the nodes' edges, bent when two lines of a
 *  kind join the same two nodes. */
/** A relation's line: dash and width by its `line` (a look only — the author). */
const KG_DASH: Record<KgLine, string | undefined> = { solid: undefined, dashed: '6 4', dotted: '0.5 3.5', thick: undefined };
const KG_WIDTH: Record<KgLine, number> = { solid: 1.3, dashed: 1.3, dotted: 1.8, thick: 2.8 };

const MapEdge: React.FC<EdgeProps<FlowEdge>> = ({ id, source, target, data, markerEnd, markerStart }) => {
  const act = useContext(Actions);
  const s = useInternalNode(source);
  const tn = useInternalNode(target);
  if (!s || !tn || !data) return null;
  const a0 = centerOf(s);
  const b0 = centerOf(tn);
  const off = data.offset;
  let ctrl: { x: number; y: number } | null = null;
  if (off) {
    const p = data.flip ? b0 : a0;
    const q = data.flip ? a0 : b0;
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const nx = -(q.y - p.y) / len;
    const ny = (q.x - p.x) / len;
    ctrl = { x: (a0.x + b0.x) / 2 + nx * off * 2, y: (a0.y + b0.y) / 2 + ny * off * 2 };
  }
  const gap = data.type === 'route' ? 3 : 2;
  const a = borderPoint(a0, ctrl || b0, gap);
  const b = borderPoint(b0, ctrl || a0, gap + 1);
  const path = ctrl ? `M ${a.x},${a.y} Q ${ctrl.x},${ctrl.y} ${b.x},${b.y}` : `M ${a.x},${a.y} L ${b.x},${b.y}`;
  const lx = ctrl ? 0.25 * a.x + 0.5 * ctrl.x + 0.25 * b.x : (a.x + b.x) / 2;
  const ly = ctrl ? 0.25 * a.y + 0.5 * ctrl.y + 0.25 * b.y : (a.y + b.y) / 2;
  const style: React.CSSProperties = data.type === 'route'
    ? { stroke: 'var(--story-route)', strokeWidth: data.sel || data.lit ? 5 : 3.5, opacity: data.dim ? 0.3 : 0.95, strokeLinecap: 'round' }
    : data.type === 'side'
      ? { stroke: 'var(--story-route)', strokeWidth: data.lit ? 2.6 : 2, strokeDasharray: '7 5', opacity: data.dim ? 0.25 : 0.85 }
      : (() => {
        const line = data.line || 'solid';
        return {
          stroke: data.sel ? 'var(--app-accent)' : 'var(--story-kg)', strokeWidth: KG_WIDTH[line] + (data.sel ? 1 : 0),
          strokeDasharray: KG_DASH[line], strokeLinecap: line === 'dotted' ? 'round' as const : undefined, opacity: data.dim ? 0.15 : data.sel ? 0.95 : data.plain ? 0.9 : 0.6,
        };
      })();
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} markerStart={markerStart} interactionWidth={12} style={style} />
      {data.label && (
        <EdgeLabelRenderer>
          <div className={`mdp-map-edge-label ${data.type} nodrag nopan${data.sel ? ' sel' : ''}${data.plain ? ' plain' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, opacity: data.dim ? 0.3 : 1 }}
            onClick={(e) => { e.stopPropagation(); act.pick(data.pick); }}>{data.label}</div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

const nodeTypes = { kn: MapNodeView };
const edgeTypes = { map: MapEdge };

const worst = (fs: StoryFinding[]): 'error' | 'warn' | null =>
  fs.some((f) => f.level === 'error') ? 'error' : fs.some((f) => f.level === 'warn') ? 'warn' : null;

const Inner = forwardRef<StoryMapHandle, StoryMapProps>(function Inner(props, ref) {
  const { view, sel, currentBeat, focus, scope, opened, showLinks, wide, canAdd, writableKgs, graphOnly } = props;
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const lang = useLang();
  const ariaLabels = useFlowAriaLabels();
  const cb = useRef(props);
  useEffect(() => { cb.current = props; });

  const keys = useMemo(() => shownKeys(view, scope, opened), [view, scope, opened]);
  const hidden = useMemo(() => (scope === 'all' ? new Map<string, number>() : hiddenCounts(view, keys)), [view, scope, keys]);
  const openSet = useMemo(() => new Set(opened), [opened]);
  const showLevel = useMemo(() => maxLevel(view) > 1, [view]);
  const writable = useMemo(() => new Set(writableKgs), [writableKgs]);
  const auto = useMemo(() => autoLayout(view, keys), [view, keys]);
  const place = useMemo(() => placeNodes(view, keys, auto), [view, keys, auto]);
  const byNode = useMemo(() => {
    const m = new Map<string, StoryFinding[]>();
    for (const f of view.analysis.findings) for (const k of f.nodes) { const l = m.get(k) || []; l.push(f); m.set(k, l); }
    return m;
  }, [view]);
  const kgChecks = props.knowledgeChecks;
  // the open findings of the newest knowledge checks, per node key (a finding on a link counts for both ends)
  const kcOf = useMemo(() => {
    const m = new Map<string, { open: number; major: number }>();
    for (const k of kgChecks || []) {
      if (!k.check) continue;
      for (const fd of k.check.findings) {
        if (fd.status !== 'open') continue;
        for (const id of new Set([...(fd.nodes || []), ...(fd.edge ? [fd.edge.source, fd.edge.target] : [])])) {
          const cur = m.get(`#${id}`) || { open: 0, major: 0 };
          m.set(`#${id}`, { open: cur.open + 1, major: cur.major + (fd.severity === 'major' ? 1 : 0) });
        }
      }
    }
    return m;
  }, [kgChecks]);
  const beatN = useMemo(() => new Map(view.beats.map((b) => [b.id, b.n])), [view]);
  const curN = currentBeat ? beatN.get(currentBeat) ?? null : null;
  const selN = sel?.kind === 'beat' ? beatN.get(sel.id) ?? null : null;
  const selBranch = sel?.kind === 'branch' ? sel.id : null;

  const builtNodes = useMemo<FlowNode[]>(() => view.map.nodes.filter((n) => keys.has(n.key)).map((n) => ({
    id: n.key,
    type: 'kn',
    position: place[n.key],
    width: NODE_W,
    selected: sel?.kind === 'node' && sel.key === n.key,
    data: {
      node: n,
      color: kindColor(n.kind),
      state: graphOnly ? 'plain' : n.visits.length ? 'route' : n.sideOf.length ? 'side' : 'off',
      current: curN != null && n.visits.includes(curN),
      selBeat: (selN != null && (n.visits.includes(selN) || n.sideOf.includes(selN))) || (!!selBranch && n.sideOf.includes(`branch:${selBranch}`)),
      dim: !!focus && !focus.includes(n.key),
      level: worst(byNode.get(n.key) || []),
      connectable: canAdd && !!n.ref && !!n.kg && !n.missing && writable.has(n.kg),
      curN,
      selN,
      kc: (!n.local && !n.missing && kcOf.get(n.key)) || null,
      showLevel,
      hidden: hidden.get(n.key) || 0,
      opened: openSet.has(n.key),
    },
  })), [view, keys, place, sel, curN, selN, selBranch, focus, byNode, canAdd, kcOf, showLevel, hidden, openSet, writable, graphOnly]);

  const builtEdges = useMemo<FlowEdge[]>(() => {
    const labelOf = new Map(view.map.nodes.map((n) => [n.key, n.label || n.key]));
    const beatId = new Map(view.beats.map((b) => [b.n, b.id]));
    const out: FlowEdge[] = [];
    // the bends: lines of one kind between the same two nodes fan out
    const pairs = new Map<string, number>();
    const offsetOf = (type: string, s: string, tg: string) => {
      const [p, q] = s < tg ? [s, tg] : [tg, s];
      const k = `${type}\u0001${p}\u0001${q}`;
      const i = pairs.get(k) ?? 0;
      pairs.set(k, i + 1);
      const off = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 20;
      return { offset: off, flip: s !== p };
    };
    view.map.edges.forEach((e, i) => {
      if (e.source === e.target || !keys.has(e.source) || !keys.has(e.target)) return;
      const dim = !!focus && !(focus.includes(e.source) && focus.includes(e.target));
      if (e.type === 'kg') {
        if (!showLinks) return;
        const src = e.source.replace(/^#/, '');
        const tgt = e.target.replace(/^#/, '');
        const isSel = sel?.kind === 'link' && sel.kg === e.kg && sel.source === src && sel.target === tgt && sel.relation === e.relation;
        const head = e.head || 'end';
        const marker = { type: MarkerType.ArrowClosed, width: e.line === 'thick' ? 9 : 11, height: e.line === 'thick' ? 9 : 11, color: isSel ? 'var(--app-accent)' : 'var(--story-kg)' };
        out.push({
          id: `kg\u0001${i}`, source: e.source, target: e.target, sourceHandle: 'out', targetHandle: 'in', type: 'map', zIndex: 0, selected: isSel,
          ariaLabel: e.relation
            ? tFor(lang, 'Link ({relation}): {from} → {to}', { relation: e.relation, from: labelOf.get(e.source), to: labelOf.get(e.target) })
            : tFor(lang, 'Link: {from} → {to}', { from: labelOf.get(e.source), to: labelOf.get(e.target) }),
          ...(head !== 'none' ? { markerEnd: marker } : {}),
          ...(head === 'both' ? { markerStart: marker } : {}),
          data: { type: 'kg', label: e.relation || undefined, line: e.line || 'solid', head, ...offsetOf('kg', e.source, e.target), sel: isSel, lit: false, dim, plain: !!graphOnly, pick: { kind: 'link', kg: e.kg, source: src, target: tgt, relation: e.relation } },
        });
      } else if (e.type === 'route') {
        const id = beatId.get(e.beat) || null;
        const lit = selN != null && (e.beat === selN || e.from === selN);
        out.push({
          id: `route\u0001${i}`, source: e.source, target: e.target, sourceHandle: 'out', targetHandle: 'in', type: 'map', zIndex: 2,
          ariaLabel: tFor(lang, 'Route, beat {n}: {from} → {to}', { n: e.beat, from: labelOf.get(e.source), to: labelOf.get(e.target) }),
          markerEnd: { type: MarkerType.ArrowClosed, width: 13, height: 13, color: 'var(--story-route)' },
          data: { type: 'route', ...offsetOf('route', e.source, e.target), sel: false, lit, dim: dim || (selN != null && !lit), pick: id ? { kind: 'beat', id } : null },
        });
      } else {
        const pick: StorySel = e.branch ? { kind: 'branch', id: e.branch } : e.beat != null && beatId.get(e.beat) ? { kind: 'beat', id: beatId.get(e.beat)! } : null;
        const lit = (selN != null && e.beat === selN) || (!!selBranch && e.branch === selBranch);
        out.push({
          id: `side\u0001${i}`, source: e.source, target: e.target, sourceHandle: 'out', targetHandle: 'in', type: 'map', zIndex: 1,
          ariaLabel: tFor(lang, 'Side path: {from} → {to}', { from: labelOf.get(e.source), to: labelOf.get(e.target) }),
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: 'var(--story-route)' },
          data: { type: 'side', label: e.label, ...offsetOf('side', e.source, e.target), sel: false, lit, dim, pick },
        });
      }
    });
    return out;
  }, [view, keys, showLinks, sel, selN, selBranch, focus, lang, graphOnly]);

  // React Flow keeps what it measured on its own node objects: carry it over, or it
  // forgets where the nodes' edges are and draws no line until it measures again
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(builtNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(builtEdges);
  useEffect(() => {
    setNodes((cur) => {
      const was = new Map(cur.map((n) => [n.id, n]));
      return builtNodes.map((n) => { const o = was.get(n.id); return o?.measured ? { ...n, measured: o.measured } : n; });
    });
  }, [builtNodes, setNodes]);
  useEffect(() => { setEdges(builtEdges); }, [builtEdges, setEdges]);

  const pick = useCallback((s: StorySel) => cb.current.onSelect(s), []);
  const toggleOpen = useCallback((k: string) => cb.current.onToggleOpen(k), []);
  const actions = useMemo(() => ({ pick, toggleOpen }), [pick, toggleOpen]);

  // the first view of a deck: everything when it can still be read, else the current
  // beat's nodes (or the route's start) at a size that can — again whenever the canvas
  // changes its size, until the person pans or zooms
  const wrapRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<string | null>(null);
  useEffect(() => {
    const cur = props.currentBeat ? view.beats.find((b) => b.id === props.currentBeat) : null;
    const first = (cur || view.beats[0])?.knowledge[0]?.key ?? view.map.nodes[0]?.key ?? null;
    startRef.current = first;
  }, [props.currentBeat, view]);
  const fitReadable = useCallback((duration: number) => {
    const el = wrapRef.current;
    const ns = rf.getNodes();
    if (!el || !ns.length || el.clientWidth < 60 || el.clientHeight < 60) return;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const n of ns) {
      x0 = Math.min(x0, n.position.x); y0 = Math.min(y0, n.position.y);
      x1 = Math.max(x1, n.position.x + (n.measured?.width ?? NODE_W)); y1 = Math.max(y1, n.position.y + (n.measured?.height ?? 60));
    }
    const z = Math.min(el.clientWidth / ((x1 - x0) * 1.2), el.clientHeight / ((y1 - y0) * 1.2));
    if (z >= READABLE_ZOOM) { void rf.fitView({ padding: 0.1, maxZoom: 1, duration }); return; }
    const k = startRef.current;
    const n = k ? rf.getNode(k) : null;
    if (!n) { void rf.fitView({ padding: 0.1, maxZoom: 1, minZoom: READABLE_ZOOM, duration }); return; }
    const cx = n.position.x + (n.measured?.width ?? NODE_W) / 2;
    const cy = n.position.y + (n.measured?.height ?? 60) / 2 + el.clientHeight * 0.18 / READABLE_ZOOM;
    void rf.setCenter(cx, cy, { zoom: READABLE_ZOOM, duration });
  }, [rf]);
  const fittedFor = useRef('');
  const userMoved = useRef(false);
  const nodeCount = builtNodes.length;
  useEffect(() => {
    if (fittedFor.current === props.deck || !nodeCount) return;
    fittedFor.current = props.deck;
    userMoved.current = false;
    requestAnimationFrame(() => fitReadable(0));
  }, [props.deck, nodeCount, fitReadable]);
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
    show(ks: string[]) {
      const ns = ks.map((k) => rf.getNode(k)).filter(Boolean) as FlowNode[];
      if (ns.length) void rf.fitView({ nodes: ns.map((n) => ({ id: n.id })), padding: 0.35, maxZoom: 1.1, duration: 300 });
    },
    fit() { userMoved.current = false; fitReadable(300); },
  }), [rf, fitReadable]);

  /** Where a new node goes near `want` (its top left) without covering another node:
   *  the nearest free place, below before above. */
  const freeSpot = useCallback((want: { x: number; y: number }) => {
    const W = NODE_W;
    const H = 60;
    const M = 16;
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

  // a link drawn out of a node's dot: let go over a node = a link to it, over the canvas
  // = a new node there, linked
  const [connecting, setConnecting] = useState(false);
  const onConnectEnd = useCallback((ev: MouseEvent | TouchEvent, st: FinalConnectionState) => {
    setConnecting(false);
    if (!st.fromNode) return;
    const pt = 'changedTouches' in ev ? ev.changedTouches[0] : ev;
    const under = document.elementFromPoint(pt.clientX, pt.clientY);
    const nodeEl = under?.closest('.react-flow__node') as HTMLElement | null;
    const target = nodeEl?.getAttribute('data-id');
    if (target) { if (target !== st.fromNode.id) cb.current.onLink(st.fromNode.id, target); return; }
    if (!under?.closest('.react-flow__pane')) return;
    const p = rf.screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
    cb.current.onAddNode(freeSpot({ x: p.x - NODE_W / 2, y: p.y - 10 }), st.fromNode.id);
  }, [rf, freeSpot]);

  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    if (!el.closest('.react-flow__pane') || el.closest('.react-flow__node') || !cb.current.canAdd) return;
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    cb.current.onAddNode(freeSpot({ x: p.x - NODE_W / 2, y: p.y - 20 }));
  }, [rf, freeSpot]);

  const colorMode = appThemeVariant(document.documentElement.getAttribute('data-app-theme') || 'dark');
  return (
    <Actions.Provider value={actions}>
      <div ref={wrapRef} style={{ width: '100%', height: '100%' }}>
        <ReactFlow<FlowNode, FlowEdge>
          className={`mdp-story-flow mdp-map${connecting ? ' connecting' : ''}${props.routeMode ? ' route-mode' : ''}`}
          nodes={nodes}
          edges={edges}
          ariaLabelConfig={ariaLabels}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={(ev, n) => cb.current.onSelect({ kind: 'node', key: n.id }, { shift: ev.shiftKey })}
          onNodeDoubleClick={(_, n) => {
            const b = view.beats.find((x) => n.data.node.visits.includes(x.n));
            if (b) cb.current.onGoto(b.slide);
          }}
          onEdgeClick={(_, e) => { if (e.data?.pick) cb.current.onSelect(e.data.pick); }}
          onPaneClick={() => cb.current.onSelect(null)}
          onNodeDragStop={(_, _n, dragged) => {
            const pos: Record<string, { x: number; y: number }> = {};
            for (const d of dragged) pos[d.id] = { x: d.position.x, y: d.position.y };
            cb.current.onMoved(pos);
          }}
          onMoveStart={(e) => { if (e) userMoved.current = true; }}
          onConnectStart={() => setConnecting(true)}
          onConnectEnd={onConnectEnd}
          onDoubleClick={onDoubleClick}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          connectionRadius={24}
          nodesFocusable
          edgesFocusable={false}
          disableKeyboardA11y
          minZoom={0.15}
          maxZoom={2}
          forceColorMode={colorMode}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
          <Controls showInteractive={false} position="top-right" />
          {wide && nodeCount > 12 && (
            <MiniMap pannable zoomable position="bottom-right"
              nodeColor={(n) => ((n as FlowNode).data?.state === 'route' ? 'var(--story-route)' : (n as FlowNode).data?.color || '#9aa3ad')} />
          )}
        </ReactFlow>
      </div>
    </Actions.Provider>
  );
});

/** The map (its own React Flow store). */
const StoryMap = forwardRef<StoryMapHandle, StoryMapProps>(function StoryMap(props, ref) {
  return (
    <ReactFlowProvider>
      <Inner {...props} ref={ref} />
    </ReactFlowProvider>
  );
});
export default StoryMap;
