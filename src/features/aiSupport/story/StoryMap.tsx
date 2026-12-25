// The story's map (a lazy chunk: @xyflow/react + @dagrejs/dagre load only when the Story
// panel shows it). The KNOWLEDGE GRAPHS are the ground: their nodes and their relations
// (faint, each drawn with its own line and head, its name on it). The deck's ROUTE is
// drawn over them — a thick line through the nodes its steps visit, in the steps' order,
// each node numbered by the steps that visit it — and its side paths and branches as dashed
// lines. What the route never visits is faded; the deck's own words (not in a graph) are
// dotted boxes, an #id no graph has is red. Which of the graphs' nodes are drawn is the panel's scope (around the
// route, down to a level, all — mapScope.ts); a node whose neighbours are not all drawn
// shows "+N" and opens them. A node's look is its graph's (`style`: colour, shape, border);
// a node that others name as their frame (`group`) is drawn as a FRAME around them. Where a
// node stands is the graph's (its file) or the deck's (its own words, a read-only graph's
// node) — a position is the node's CENTRE, as the portal reads it; a node never placed is
// laid out by dagre, frame by frame; nothing overlaps on the screen and every line bows
// round the boxes it would cross (mapLayout.ts).
// The deck's TAGS (what it does with a node: ゴール, 含める, おさらい, 既知, a kind of its own) are
// drawn on the nodes: a ring outside the border in one colour — double for a goal, solid for
// include, dashed for review; a known node gets no ring and is drawn quieter —, every tag as a
// chip under the name, and a legend (each kind's look, meaning and count; hover lights its
// nodes, a click shows only them). With the tag tool on, a click on a node gives it the tool's
// tag or takes it away, Shift+drag tags every node in the box.
import React, { createContext, forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, Controls, MiniMap, Handle, Position, MarkerType,
  BaseEdge, EdgeLabelRenderer, useNodesState, useEdgesState, useReactFlow, useInternalNode,
  type Node, type Edge, type NodeProps, type EdgeProps, type FinalConnectionState, type InternalNode, type NodeChangeset,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { RichText } from '../../review/RichText';
import { appThemeVariant } from '../../../styles/appThemes';
import type { DeckTag, KgHead, KgLine, KnowledgeChecksOfGraph, MapNode, StoryFinding, StorySel, StoryView, TagKind } from './storyTypes';
import { kindColor, TAG_KINDS } from './storyTypes';
import { TAG_KIND_MEANINGS, TAG_MARK, tagLabel, tagText } from './storyText';
import { hiddenCounts, maxLevel, shownKeys, type MapScope } from './mapScope';
import { borderPoint, controlPoint, FRAME_HEAD, layoutMap, routeEdges, type LayoutEdge, type LayoutNode, type RouteEdge } from './mapLayout';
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
  /** The step of the slide in the preview (its key). */
  currentStep: string | null;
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
  /** `how.shift`: a node clicked with Shift (the route mode puts it on the selected step's slide). */
  onSelect(sel: StorySel, how?: { shift?: boolean }): void;
  onGoto(slide: number): void;
  /** Drawing the route: a click on a node puts it on the route (the cursor says so). */
  routeMode?: boolean;
  /** One graph alone (a .kg.json opened in the editor): there is no route, so no node is faded
   *  as off it and the relations are drawn at full strength. */
  graphOnly?: boolean;
  /** The graphs' newest knowledge checks: a node named by an open finding is marked. */
  knowledgeChecks?: KnowledgeChecksOfGraph[];
  /** A new node of a graph here (its centre) — linked from `from` (a key) when drawn out of one. */
  onAddNode(pos: { x: number; y: number }, from?: string): void;
  /** A link drawn from one node to another (keys). */
  onLink(source: string, target: string): void;
  /** Nodes moved: their new centres. */
  onMoved(pos: Record<string, { x: number; y: number }>): void;
  /** The tag tool is on — the kind it gives (its key: goal, include, review, known or the deck's
   *  own kind's name): a click on a node toggles it (the parent's onSelect does it), Shift+drag
   *  gives it to every node in the box (`onTagMany`). */
  tagTool?: string | null;
  onTagMany?(keys: string[]): void;
  /** A node right-clicked: the menu of its tags (the parent shows it). */
  onNodeMenu?(key: string, at: { x: number; y: number }): void;
}

const NODE_W = 190;
/** Below this zoom a node's words cannot be read: the map is not shrunk further to fit. */
const READABLE_ZOOM = 0.6;
/** A node's height before it is measured (dagre needs one). */
function estHeight(n: MapNode): number {
  const units = (s: string) => [...(s || ' ')].reduce((a, ch) => a + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
  const lines = Math.min(3, Math.max(1, Math.ceil(units(n.label) / 13)));
  const sum = n.summary ? Math.min(2, Math.ceil(units(n.summary) / 16)) : 0;
  const shaped = n.style?.shape === 'ellipse' || n.style?.shape === 'hexagon' ? 14 : 0;
  return 24 + lines * 17 + sum * 15 + (n.local || n.missing ? 14 : 0) + 8 + shaped;
}

/** A new node's centre for its top left (a node of one line: about 60 px high). */
const centreOfNew = (p: { x: number; y: number }) => ({ x: Math.round(p.x + NODE_W / 2), y: Math.round(p.y + 30) });

/** What a node's or an edge's click does (one context: no callbacks in their data). */
const Actions = createContext<{ pick(sel: StorySel): void; toggleOpen(key: string): void }>({ pick: () => {}, toggleOpen: () => {} });

type NodeData = {
  node: MapNode;
  color: string;
  state: 'route' | 'side' | 'tagged' | 'off' | 'plain';
  current: boolean;
  selStep: boolean;
  dim: boolean;
  level: 'error' | 'warn' | null;
  connectable: boolean;
  /** The numbers of the selected / current step (their badges stand out). */
  curN: number | null;
  selN: number | null;
  /** The open findings of its graph's newest knowledge check that name it. */
  kc: { open: number; major: number } | null;
  /** The graphs have levels: its level is shown. */
  showLevel: boolean;
  /** How many of the nodes it is linked to are not drawn ("+N"), and whether it is opened. */
  hidden: number;
  opened: boolean;
  /** An end of the relation selected on the map (both ends are marked). */
  end: boolean;
  /** The ring its tags give it (the first of goal, include, review), and a known node drawn quieter. */
  ring: Exclude<TagKind, 'known'> | null;
  known: boolean;
  /** Lit by the legend (its kind is pointed at). */
  hl: boolean;
  /** The deck has a route: a node tagged goal / include / review that no step visits (the tag's
   *  name), and a node tagged known that a step visits (review, then?). */
  offRoute: string | null;
  knownVisited: boolean;
};
type FlowNode = Node<NodeData, 'kn' | 'frame'>;

/** The classes and the colour of a node's look (its graph's `style`; no colour = its kind's). */
function lookOf(n: MapNode, color: string) {
  const s = n.style || {};
  return {
    cls: [s.shape && s.shape !== 'box' ? `shape-${s.shape}` : '', s.border && s.border !== 'solid' ? `border-${s.border}` : '', s.color ? 'tinted' : ''].filter(Boolean),
    style: (s.color ? undefined : { '--kind': color }) as React.CSSProperties | undefined,
    kgcolor: s.color || undefined,
  };
}

const Visits: React.FC<{ n: MapNode; data: NodeData }> = ({ n, data }) => {
  const sides = n.sideOf.filter((x) => !n.visits.includes(x as number));
  if (!n.visits.length && !sides.length) return null;
  return (
    <div className="mdp-map-visits">
      {n.visits.map((v) => <span key={`v${v}`} className={`mdp-map-visit${v === data.selN ? ' sel' : ''}${v === data.curN ? ' cur' : ''}`} title={t('Step {n} visits it', { n: v })}>{v}</span>)}
      {sides.map((v) => (
        <span key={`s${v}`} className="mdp-map-visit side" title={typeof v === 'number' ? t('On a side path of step {n}', { n: v }) : t('In a branch')}>{typeof v === 'number' ? v : '⑂'}</span>
      ))}
    </div>
  );
};

/** A node's head: its level, kind, origin and marks. */
const Head: React.FC<{ n: MapNode; data: NodeData; title?: React.ReactNode }> = ({ n, data, title }) => (
  <>
    {data.showLevel && !n.local && !n.missing && <span className={`mdp-map-level l${Math.min(n.level || 1, 4)}`} title={(n.level || 1) === 1 ? t('Level 1 (the trunk)') : t('Level {n} (finer detail)', { n: n.level || 1 })}>{n.level || 1}</span>}
    {n.kind && !title && <span className="mdp-map-kind">{n.kind}</span>}
    {title}
    {n.origin && <span className="mdp-map-origin" title={t('Origin: {origin}', { origin: n.origin })}>{n.origin}</span>}
    {!title && <span style={{ flex: 1 }} />}
    {n.goal && <span className="mdp-map-mark goal" title={t('A goal of the story')}>◎</span>}
    {n.assumed && !(n.deckTags || []).some((x) => x.builtin === 'known') && <span className="mdp-map-mark known" title={t('Assumed known (the story sheet)')}>✓</span>}
    {data.offRoute && <span className="mdp-map-mark offroute" data-mark="off-route" title={t('Tagged {tag}, but on no step of the route', { tag: data.offRoute })}>⊘</span>}
    {data.knownVisited && <span className="mdp-map-mark knownvisited" data-mark="known-visited" title={t('Tagged known, yet the route visits it — review, then?')}>?</span>}
    {data.kc && (
      <span className={`mdp-map-mark kc${data.kc.major ? ' major' : ''}`} data-kc={data.kc.open}
        title={data.kc.major ? t('The knowledge check: {open} open findings, {major} major', { open: data.kc.open, major: data.kc.major }) : t('The knowledge check: {open} open findings', { open: data.kc.open })}>!{data.kc.open}</span>
    )}
    {data.level && <span className={`mdp-story-flag ${data.level}`} title={t('See the analysis')}>{data.level === 'error' ? '✗' : '⚠'}</span>}
  </>
);

const More: React.FC<{ n: MapNode; data: NodeData; inHead?: boolean }> = ({ n, data, inHead }) => {
  const act = useContext(Actions);
  if (!(data.hidden > 0 || data.opened)) return null;
  return (
    <button type="button" className={`mdp-map-more nodrag${inHead ? ' inhead' : ''}${data.opened && !data.hidden ? ' open' : ''}`} data-more={data.hidden}
      onClick={(e) => { e.stopPropagation(); act.toggleOpen(n.key); }}
      onDoubleClick={(e) => e.stopPropagation()}
      title={data.hidden ? (data.hidden === 1 ? t('1 node linked to it is not shown — show it') : t('{n} nodes linked to it are not shown — show them', { n: data.hidden })) : t('Hide again what was shown from here')}
      aria-label={data.hidden ? t('Show {n} more', { n: data.hidden }) : t('Hide again')}>
      {data.hidden ? `+${data.hidden}` : '−'}
    </button>
  );
};

/** The classes its tags give a node or a frame: its ring, a known one quieter, a legend's light. */
const tagCls = (data: NodeData) => [data.ring ? `tag-${data.ring}` : '', data.known ? 'tag-known' : '', data.hl ? 'hl' : ''];

/** A node's tags as chips under its name: each kind in its own look, its note on hover. */
const TagChips: React.FC<{ tags?: DeckTag[] }> = ({ tags }) => {
  if (!tags || !tags.length) return null;
  return (
    <div className="mdp-map-tags">
      {tags.map((tg, i) => (
        <span key={`${tg.kind}-${i}`} className={`mdp-map-tag ${tg.builtin ? `k-${tg.builtin}` : 'k-own'}`} data-tag={tg.kind}
          title={[tagText(tg), tg.builtin ? t(TAG_KIND_MEANINGS[tg.builtin]) : ''].filter(Boolean).join(' — ')}>
          {tg.builtin === 'known' ? `${TAG_MARK.known} ` : ''}{tagLabel(tg)}{tg.note ? <span className="note">（{tg.note}）</span> : null}
        </span>
      ))}
    </div>
  );
};

const MapNodeView: React.FC<NodeProps<FlowNode>> = ({ data, selected }) => {
  useLang();
  const n = data.node;
  const look = lookOf(n, data.color);
  const cls = ['mdp-map-node', data.state, n.local ? 'local' : '', n.missing ? 'missing' : '', selected ? 'sel' : '', data.end ? 'end' : '', data.current ? 'cur' : '', data.selStep ? 'selstep' : '', data.dim ? 'dim' : '', ...tagCls(data), ...look.cls].filter(Boolean).join(' ');
  const where = n.local ? t('only in this deck') : n.missing ? t('in no knowledge graph') : '';
  return (
    <div className={cls} style={look.style} data-kgcolor={look.kgcolor} data-key={n.key}>
      {n.style?.shape === 'hexagon' && (
        <svg className="mdp-map-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points="7,1 93,1 99.5,50 93,99 7,99 0.5,50" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <Handle type="target" position={Position.Top} id="in" className="mdp-map-hid" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="out" className="mdp-map-hid" isConnectable={false} />
      {data.connectable && <Handle type="source" position={Position.Right} id="link" className="mdp-map-link" title={t('Drag to another node: a link in the knowledge graph · to an empty place: a new node')} />}
      <Visits n={n} data={data} />
      <div className="mdp-map-node-head"><Head n={n} data={data} /></div>
      <div className="mdp-map-node-title">{n.label ? <RichText text={n.label} /> : <i style={{ opacity: 0.6 }}>{n.ref || '—'}</i>}</div>
      {n.summary && <div className="mdp-map-node-sum"><RichText text={n.summary} /></div>}
      <TagChips tags={n.deckTags} />
      {where && <div className={`mdp-map-note${n.missing ? ' bad' : ''}`}>{where}</div>}
      <More n={n} data={data} />
    </div>
  );
};

/** A node drawn as the frame of the nodes in it: its header carries its name and marks (a
 *  click picks it, a drag moves the frame with what is in it); its body lets the map through. */
const MapFrameView: React.FC<NodeProps<FlowNode>> = ({ data, selected }) => {
  useLang();
  const n = data.node;
  const look = lookOf(n, data.color);
  const cls = ['mdp-map-frame', data.state, selected ? 'sel' : '', data.end ? 'end' : '', data.current ? 'cur' : '', data.selStep ? 'selstep' : '', data.dim ? 'dim' : '', ...tagCls(data), ...look.cls.filter((c) => !c.startsWith('shape-'))].filter(Boolean).join(' ');
  return (
    <div className={cls} style={look.style} data-kgcolor={look.kgcolor} data-key={n.key} data-frame="1">
      <Handle type="target" position={Position.Top} id="in" className="mdp-map-hid" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="out" className="mdp-map-hid" isConnectable={false} />
      <Visits n={n} data={data} />
      {/* a frame is a heading: its name only — its kind tints the header and is said in the tooltip */}
      <div className="mdp-map-frame-head" style={{ height: FRAME_HEAD }} title={[n.kind, n.summary, ...(n.deckTags || []).map(tagText)].filter(Boolean).join(' · ') || undefined}>
        <Head n={n} data={data} title={<span className="mdp-map-frame-title">{n.label ? <RichText text={n.label} /> : <i style={{ opacity: 0.6 }}>{n.ref || '—'}</i>}</span>} />
        <More n={n} data={data} inHead />
        {data.connectable && <Handle type="source" position={Position.Right} id="link" className="mdp-map-link" title={t('Drag to another node: a link in the knowledge graph · to an empty place: a new node')} />}
      </div>
    </div>
  );
};

type EdgeData = {
  type: 'kg' | 'route' | 'side';
  label?: string;
  /** A relation's look (its graph says): only `kg` lines have one. */
  line?: KgLine;
  head?: KgHead;
  /** Its bow (a share of its length, mapLayout's routeEdges), whether its ends are the other way
   *  round from the pair's own order, and an end drawn from its frame's header. */
  bow: number;
  flip: boolean;
  headAt?: 'source' | 'target';
  sel: boolean;
  lit: boolean;
  dim: boolean;
  /** A relation of a graph shown alone (no route to stand out from): drawn at full strength. */
  plain?: boolean;
  pick: StorySel;
};
type FlowEdge = Edge<EdgeData, 'map'>;

const boxOfNode = (n: InternalNode, headOnly: boolean) => {
  const w = n.measured?.width ?? n.width ?? NODE_W;
  const h = headOnly ? FRAME_HEAD : n.measured?.height ?? n.height ?? 60;
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, w, h };
};

/** A relation's line: dash and width by its `line` (a look only — the author). */
const KG_DASH: Record<KgLine, string | undefined> = { solid: undefined, dashed: '6 4', dotted: '0.5 3.5', thick: undefined };
const KG_WIDTH: Record<KgLine, number> = { solid: 1.3, dashed: 1.3, dotted: 1.8, thick: 2.8 };

/** Every line of the map: a curve between the nodes' edges, bowed as routeEdges chose. */
const MapEdge: React.FC<EdgeProps<FlowEdge>> = ({ id, source, target, data, markerEnd, markerStart }) => {
  const act = useContext(Actions);
  const s = useInternalNode(source);
  const tn = useInternalNode(target);
  if (!s || !tn || !data) return null;
  const a0 = boxOfNode(s, data.headAt === 'source');
  const b0 = boxOfNode(tn, data.headAt === 'target');
  const ctrl = controlPoint(a0, b0, { bow: data.bow, flip: data.flip });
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
      {/* a relation is picked by its line: a wide band around it takes the pointer */}
      <BaseEdge id={id} path={path} markerEnd={markerEnd} markerStart={markerStart} interactionWidth={data.type === 'kg' ? 18 : 12} style={style} />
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

/** The legend of the deck's tags: each kind's look (the ring, the chip), its meaning and how
 *  many nodes have it. Pointing at a kind lights its nodes; a click shows only them (again:
 *  all). */
const TagLegend: React.FC<{ view: StoryView; only: string | null; onHover(kind: string | null): void; onOnly(kind: string | null): void }> = ({ view, only, onHover, onOnly }) => {
  useLang();
  const kinds = view.tags?.kinds || [];
  const byKey = new Map(kinds.map((k) => [k.key, k]));
  // the built-in kinds always (none yet = faded), then the deck's own
  const rows = [
    ...TAG_KINDS.map((b) => byKey.get(b) || { key: b, builtin: b, name: '', written: '', meaning: '', count: 0, entries: [] }),
    ...kinds.filter((k) => !k.builtin),
  ];
  return (
    <div className="mdp-map-legend nodrag nopan" data-part="tag-legend" onMouseLeave={() => onHover(null)}>
      <div className="head">{t('Tags of this deck')}{only && <button type="button" className="mdp-ai-link" onClick={() => onOnly(null)} data-act="legend-all">{t('Show all')}</button>}</div>
      {rows.map((k) => {
        const meaning = k.builtin ? t(TAG_KIND_MEANINGS[k.builtin]) : k.meaning;
        return (
          <button key={k.key} type="button" className={`row${only === k.key ? ' on' : ''}${k.count ? '' : ' none'}`} data-kind={k.key} disabled={!k.count}
            onMouseEnter={() => onHover(k.count ? k.key : null)} onFocus={() => onHover(k.count ? k.key : null)} onBlur={() => onHover(null)}
            onClick={() => onOnly(only === k.key ? null : k.key)}
            title={`${tagLabel(k)}${meaning ? ` — ${meaning}` : ''}${k.count ? ` · ${only === k.key ? t('click: show all again') : t('click: show only these')}` : ''}`}>
            <span className={`sw ${k.builtin ? `k-${k.builtin}` : 'k-own'}`} aria-hidden>{k.builtin === 'known' ? TAG_MARK.known : k.builtin === 'goal' ? TAG_MARK.goal : ''}</span>
            <span className="nm">{tagLabel(k)}</span>
            <span className="ct">{k.count}</span>
          </button>
        );
      })}
    </div>
  );
};

const nodeTypes = { kn: MapNodeView, frame: MapFrameView };
const edgeTypes = { map: MapEdge };

const worst = (fs: StoryFinding[]): 'error' | 'warn' | null =>
  fs.some((f) => f.level === 'error') ? 'error' : fs.some((f) => f.level === 'warn') ? 'warn' : null;

const Inner = forwardRef<StoryMapHandle, StoryMapProps>(function Inner(props, ref) {
  const { view, sel, currentStep, focus, scope, opened, showLinks, wide, canAdd, writableKgs, graphOnly } = props;
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const lang = useLang();
  const ariaLabels = useFlowAriaLabels();
  const cb = useRef(props);
  useEffect(() => { cb.current = props; });

  // the legend: a kind pointed at lights its nodes; a kind clicked shows only them
  const [hlKind, setHlKind] = useState<string | null>(null);
  const [onlyRaw, setOnly] = useState<string | null>(null);
  const kinds = view.tags?.kinds || [];
  const only = onlyRaw && kinds.some((k) => k.key === onlyRaw && k.count > 0) ? onlyRaw : null;
  const allKeys = useMemo(() => shownKeys(view, scope, opened), [view, scope, opened]);
  const keys = useMemo(() => {
    if (!only) return allKeys;
    return new Set(view.map.nodes.filter((n) => (n.deckTags || []).some((x) => x.kind === only)).map((n) => n.key));
  }, [allKeys, only, view]);
  const hidden = useMemo(() => (scope === 'all' ? new Map<string, number>() : hiddenCounts(view, keys)), [view, scope, keys]);
  const openSet = useMemo(() => new Set(opened), [opened]);
  const showLevel = useMemo(() => maxLevel(view) > 1, [view]);
  const writable = useMemo(() => new Set(writableKgs), [writableKgs]);

  // the nodes' sizes as drawn (a frame's is its frame's: not one of these)
  const [measured, setMeasured] = useState<ReadonlyMap<string, { w: number; h: number }>>(() => new Map());
  const frameKeys = useRef<ReadonlySet<string>>(new Set());
  const groupOf = useMemo(() => new Map(view.map.nodes.filter((n) => n.group).map((n) => [n.key, n.group!])), [view]);
  const layoutNodes = useMemo<LayoutNode[]>(() => view.map.nodes.filter((n) => keys.has(n.key)).map((n) => {
    const m = measured.get(n.key);
    return { key: n.key, w: NODE_W, h: m ? m.h : estHeight(n), c: n.x != null && n.y != null ? { x: n.x, y: n.y } : null };
  }), [view, keys, measured]);
  // dagre's ranks: the route first, then the thick relations, the side paths and the other relations
  const layoutEdges = useMemo<LayoutEdge[]>(() => {
    const w = (e: StoryView['map']['edges'][number]) => (e.type === 'route' ? 4 : e.type === 'kg' && e.line === 'thick' ? 2 : 1);
    const rank = (e: StoryView['map']['edges'][number]) => (e.type === 'route' ? 0 : e.type === 'kg' && e.line === 'thick' ? 1 : e.type === 'side' ? 2 : 3);
    return [...view.map.edges].sort((a, b) => rank(a) - rank(b)).filter((e) => e.source !== e.target && keys.has(e.source) && keys.has(e.target)).map((e) => ({ source: e.source, target: e.target, weight: w(e) }));
  }, [view, keys]);
  const layout = useMemo(() => layoutMap(layoutNodes, groupOf, layoutEdges), [layoutNodes, groupOf, layoutEdges]);
  const frameSet = useMemo(() => new Set(layout.frames), [layout]);
  useEffect(() => { frameKeys.current = frameSet; }, [frameSet]);
  /** `a` holds `b` (b is drawn in a's frame, or in a frame inside it). */
  const holds = useCallback((a: string, b: string) => {
    for (let p = layout.parent.get(b); p; p = layout.parent.get(p)) if (p === a) return true;
    return false;
  }, [layout]);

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
  const stepN = useMemo(() => new Map(view.steps.map((s) => [s.key, s.n])), [view]);
  const curN = currentStep ? stepN.get(currentStep) ?? null : null;
  const selN = sel?.kind === 'step' ? stepN.get(sel.key) ?? null : null;
  const selBranch = sel?.kind === 'branch' ? sel.id : null;

  const builtNodes = useMemo<FlowNode[]>(() => {
    const byKey = new Map(view.map.nodes.map((n) => [n.key, n]));
    // the selected relation's two ends
    const ends = sel?.kind === 'link' ? new Set([`#${sel.source}`, `#${sel.target}`]) : null;
    const routed = view.steps.length > 0 && !view.noRoute;
    const ringOf = (n: MapNode): NodeData['ring'] => {
      const bs = new Set((n.deckTags || []).map((x) => x.builtin));
      return bs.has('goal') ? 'goal' : bs.has('include') ? 'include' : bs.has('review') ? 'review' : null;
    };
    const offRouteOf = (n: MapNode) => {
      if (!routed || graphOnly || n.visits.length || n.sideOf.length) return null;
      const tg = (n.deckTags || []).find((x) => x.builtin === 'goal' || x.builtin === 'include' || x.builtin === 'review');
      return tg ? tagLabel(tg) : null;
    };
    const dataOf = (n: MapNode): NodeData => ({
      node: n,
      color: kindColor(n.kind),
      state: graphOnly ? 'plain' : n.visits.length ? 'route' : n.sideOf.length ? 'side' : (n.deckTags || []).length ? 'tagged' : 'off',
      current: curN != null && n.visits.includes(curN),
      selStep: (selN != null && (n.visits.includes(selN) || n.sideOf.includes(selN))) || (!!selBranch && n.sideOf.includes(`branch:${selBranch}`)),
      dim: (!!focus && !focus.includes(n.key)) || (!!hlKind && !(n.deckTags || []).some((x) => x.kind === hlKind)),
      level: worst(byNode.get(n.key) || []),
      connectable: canAdd && !!n.ref && !!n.kg && !n.missing && writable.has(n.kg),
      curN,
      selN,
      kc: (!n.local && !n.missing && kcOf.get(n.key)) || null,
      showLevel,
      hidden: hidden.get(n.key) || 0,
      opened: openSet.has(n.key),
      end: !!ends && ends.has(n.key),
      ring: ringOf(n),
      known: (n.deckTags || []).some((x) => x.builtin === 'known') && !ringOf(n),
      hl: !!hlKind && (n.deckTags || []).some((x) => x.kind === hlKind),
      offRoute: offRouteOf(n),
      knownVisited: routed && !graphOnly && n.visits.length > 0 && (n.deckTags || []).some((x) => x.builtin === 'known'),
    });
    // a node in a frame is placed in it (React Flow: relative to its parent, which comes first)
    const at = (k: string) => {
      const b = layout.boxes.get(k)!;
      const p = layout.parent.get(k);
      const pb = p ? layout.boxes.get(p) : null;
      return { x: b.x - (pb ? pb.x : 0), y: b.y - (pb ? pb.y : 0) };
    };
    const isSel = (k: string) => sel?.kind === 'node' && sel.key === k;
    const frames: FlowNode[] = layout.frames.filter((k) => byKey.has(k)).map((k) => {
      const b = layout.boxes.get(k)!;
      const p = layout.parent.get(k);
      return {
        // React Flow puts `pointer-events: all` on a node's wrapper INLINE (no stylesheet beats it) and
        // spreads the node's own style after it: the frame's body lets the map through, its header not
        id: k, type: 'frame', position: at(k), width: b.w, height: b.h, style: { width: b.w, height: b.h, pointerEvents: 'none' },
        zIndex: -100 + (layout.depth.get(k) || 0), className: 'mdp-frame-node', selected: isSel(k),
        ...(p ? { parentId: p } : {}), data: dataOf(byKey.get(k)!),
      };
    });
    const cards: FlowNode[] = view.map.nodes.filter((n) => keys.has(n.key) && !frameSet.has(n.key)).map((n) => {
      const p = layout.parent.get(n.key);
      return { id: n.key, type: 'kn', position: at(n.key), width: NODE_W, selected: isSel(n.key), ...(p ? { parentId: p } : {}), data: dataOf(n) };
    });
    return [...frames, ...cards];
  }, [view, keys, layout, frameSet, sel, curN, selN, selBranch, focus, byNode, canAdd, kcOf, showLevel, hidden, openSet, writable, graphOnly, hlKind]);

  const builtEdges = useMemo<FlowEdge[]>(() => {
    const labelOf = new Map(view.map.nodes.map((n) => [n.key, n.label || n.key]));
    const stepKey = new Map(view.steps.map((s) => [s.n, s.key]));
    const out: FlowEdge[] = [];
    const toRoute: RouteEdge[] = [];
    // a line between a frame and a node in it: a relation is shown by the frame itself; the
    // route and the side paths start at the frame's header
    const headAtOf = (s: string, tg: string): 'source' | 'target' | undefined => (holds(s, tg) ? 'source' : holds(tg, s) ? 'target' : undefined);
    view.map.edges.forEach((e, i) => {
      if (e.source === e.target || !keys.has(e.source) || !keys.has(e.target)) return;
      const dim = !!focus && !(focus.includes(e.source) && focus.includes(e.target));
      const headAt = headAtOf(e.source, e.target);
      if (e.type === 'kg') {
        if (!showLinks || headAt) return;
        const src = e.source.replace(/^#/, '');
        const tgt = e.target.replace(/^#/, '');
        const isSel = sel?.kind === 'link' && sel.kg === e.kg && sel.source === src && sel.target === tgt && sel.relation === e.relation;
        const head = e.head || 'end';
        const marker = { type: MarkerType.ArrowClosed, width: e.line === 'thick' ? 9 : 11, height: e.line === 'thick' ? 9 : 11, color: isSel ? 'var(--app-accent)' : 'var(--story-kg)' };
        const id = `kg\u0001${i}`;
        toRoute.push({ id, source: e.source, target: e.target, kind: 'kg' });
        out.push({
          // the selected relation is drawn over the others and over the route (its label stays above it: story.css)
          id, source: e.source, target: e.target, sourceHandle: 'out', targetHandle: 'in', type: 'map', zIndex: isSel ? 3 : 0, selected: isSel, className: isSel ? 'kg sel' : 'kg',
          ariaLabel: e.relation
            ? tFor(lang, 'Link ({relation}): {from} → {to}', { relation: e.relation, from: labelOf.get(e.source), to: labelOf.get(e.target) })
            : tFor(lang, 'Link: {from} → {to}', { from: labelOf.get(e.source), to: labelOf.get(e.target) }),
          ...(head !== 'none' ? { markerEnd: marker } : {}),
          ...(head === 'both' ? { markerStart: marker } : {}),
          data: { type: 'kg', label: e.relation || undefined, line: e.line || 'solid', head, bow: 0, flip: false, sel: isSel, lit: false, dim, plain: !!graphOnly, pick: { kind: 'link', kg: e.kg, source: src, target: tgt, relation: e.relation } },
        });
      } else if (e.type === 'route') {
        const sk = stepKey.get(e.step) || null;
        const lit = selN != null && (e.step === selN || e.from === selN);
        const id = `route\u0001${i}`;
        toRoute.push({ id, source: e.source, target: e.target, kind: 'route', headAt });
        out.push({
          id, source: e.source, target: e.target, sourceHandle: 'out', targetHandle: 'in', type: 'map', zIndex: 2,
          ariaLabel: tFor(lang, 'Route, step {from} → {n}: {fromName} → {to}', { from: e.from, n: e.step, fromName: labelOf.get(e.source), to: labelOf.get(e.target) }),
          markerEnd: { type: MarkerType.ArrowClosed, width: 13, height: 13, color: 'var(--story-route)' },
          data: { type: 'route', bow: 0, flip: false, headAt, sel: false, lit, dim: dim || (selN != null && !lit), pick: sk ? { kind: 'step', key: sk } : null },
        });
      } else {
        const pick: StorySel = e.branch ? { kind: 'branch', id: e.branch } : e.step != null && stepKey.get(e.step) ? { kind: 'step', key: stepKey.get(e.step)! } : null;
        const lit = (selN != null && e.step === selN) || (!!selBranch && e.branch === selBranch);
        const id = `side\u0001${i}`;
        toRoute.push({ id, source: e.source, target: e.target, kind: 'side', headAt });
        out.push({
          id, source: e.source, target: e.target, sourceHandle: 'out', targetHandle: 'in', type: 'map', zIndex: 1,
          ariaLabel: tFor(lang, 'Side path: {from} → {to}', { from: labelOf.get(e.source), to: labelOf.get(e.target) }),
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: 'var(--story-route)' },
          data: { type: 'side', label: e.label, bow: 0, flip: false, headAt, sel: false, lit, dim, pick },
        });
      }
    });
    // the route's lines are bowed first (the ones the deck's story is about), then the rest
    const order = { route: 0, side: 1, kg: 2 } as const;
    const routes = routeEdges(layout, [...toRoute].sort((a, b) => order[a.kind as keyof typeof order] - order[b.kind as keyof typeof order]));
    for (const e of out) {
      const r = routes.get(e.id);
      if (r && e.data) e.data = { ...e.data, bow: r.bow, flip: r.flip };
    }
    // the selected relation is drawn after the other relations (over them; its label stays above it)
    const at = out.findIndex((e) => e.data?.type === 'kg' && e.data.sel);
    if (at >= 0) out.push(...out.splice(at, 1));
    return out;
  }, [view, keys, layout, holds, showLinks, sel, selN, selBranch, focus, lang, graphOnly]);

  // React Flow keeps what it measured on its own node objects: carry it over, or it
  // forgets where the nodes' edges are and draws no line until it measures again
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(builtNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(builtEdges);
  useEffect(() => {
    setNodes((cur) => {
      const was = new Map(cur.map((n) => [n.id, n]));
      return builtNodes.map((n) => { const o = was.get(n.id); return o?.measured && o.type === n.type ? { ...n, measured: o.measured } : n; });
    });
  }, [builtNodes, setNodes]);
  useEffect(() => { setEdges(builtEdges); }, [builtEdges, setEdges]);
  // a node's measured size goes into the layout (its frame and its neighbours make room for it)
  const onNodesChangeMeasured = useCallback((changes: NodeChangeset<FlowNode>) => {
    // what is measured is read before React Flow applies the changes
    const dims = changes.getByType('dimensions').filter((c) => !!c.dimensions && !frameKeys.current.has(c.id));
    onNodesChange(changes);
    if (!dims.length) return;
    setMeasured((cur) => {
      let next: Map<string, { w: number; h: number }> | null = null;
      for (const c of dims) {
        const w = Math.round(c.dimensions!.width);
        const h = Math.round(c.dimensions!.height);
        const was = (next || cur).get(c.id);
        if (was && Math.abs(was.w - w) < 2 && Math.abs(was.h - h) < 2) continue;
        if (!next) next = new Map(cur);
        next.set(c.id, { w, h });
      }
      return next || cur;
    });
  }, [onNodesChange]);

  const pick = useCallback((s: StorySel) => cb.current.onSelect(s), []);
  const toggleOpen = useCallback((k: string) => cb.current.onToggleOpen(k), []);
  const actions = useMemo(() => ({ pick, toggleOpen }), [pick, toggleOpen]);

  /** Every drawn node's box on the map (a node in a frame is placed relative to it). */
  const absBoxes = useCallback(() => rf.getNodes().map((n) => {
    const p = rf.getInternalNode(n.id)?.internals.positionAbsolute ?? n.position;
    return { id: n.id, frame: n.type === 'frame', x: p.x, y: p.y, w: n.measured?.width ?? n.width ?? NODE_W, h: n.measured?.height ?? n.height ?? 60 };
  }), [rf]);

  // the first view of a deck: everything when it can still be read, else the current
  // step's node (or the route's start) at a size that can — again whenever the canvas
  // changes its size, until the person pans or zooms
  const wrapRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<string | null>(null);
  useEffect(() => {
    const cur = props.currentStep ? view.steps.find((s) => s.key === props.currentStep) : null;
    const first = (cur || view.steps[0])?.entry.key ?? view.map.nodes[0]?.key ?? null;
    startRef.current = first;
  }, [props.currentStep, view]);
  const fitReadable = useCallback((duration: number) => {
    const el = wrapRef.current;
    const bs = absBoxes();
    if (!el || !bs.length || el.clientWidth < 60 || el.clientHeight < 60) return;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const b of bs) {
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    const z = Math.min(el.clientWidth / ((x1 - x0) * 1.2), el.clientHeight / ((y1 - y0) * 1.2));
    if (z >= READABLE_ZOOM) { void rf.fitView({ padding: 0.1, maxZoom: 1, duration }); return; }
    const k = startRef.current;
    const n = k ? bs.find((b) => b.id === k) : null;
    if (!n) { void rf.fitView({ padding: 0.1, maxZoom: 1, minZoom: READABLE_ZOOM, duration }); return; }
    const cx = n.x + n.w / 2;
    const cy = n.y + (n.frame ? FRAME_HEAD : n.h) / 2 + el.clientHeight * 0.18 / READABLE_ZOOM;
    void rf.setCenter(cx, cy, { zoom: READABLE_ZOOM, duration });
  }, [rf, absBoxes]);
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
    const rects = absBoxes().filter((b) => !b.frame);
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
  }, [absBoxes]);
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
    cb.current.onAddNode(centreOfNew(freeSpot({ x: p.x - NODE_W / 2, y: p.y - 10 })), st.fromNode.id);
  }, [rf, freeSpot]);

  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    if (!el.closest('.react-flow__pane') || el.closest('.react-flow__node') || !cb.current.canAdd) return;
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    cb.current.onAddNode(centreOfNew(freeSpot({ x: p.x - NODE_W / 2, y: p.y - 20 })));
  }, [rf, freeSpot]);

  /** Where the dragged nodes now are (their centres) — a frame's: every node in it. */
  const onNodeDragStop = useCallback((dragged: FlowNode[]) => {
    const ns = new Map(rf.getNodes().map((n) => [n.id, n]));
    for (const d of dragged) { const n = ns.get(d.id); if (n) ns.set(d.id, { ...n, position: d.position }); }
    const memo = new Map<string, { x: number; y: number }>();
    const abs = (id: string): { x: number; y: number } => {
      const hit = memo.get(id);
      if (hit) return hit;
      const n = ns.get(id);
      if (!n) return { x: 0, y: 0 };
      const p = n.parentId ? abs(n.parentId) : { x: 0, y: 0 };
      const r = { x: p.x + n.position.x, y: p.y + n.position.y };
      memo.set(id, r);
      return r;
    };
    const kids = new Map<string, string[]>();
    for (const n of ns.values()) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) || []), n.id]);
    const pos: Record<string, { x: number; y: number }> = {};
    const put = (id: string) => {
      const n = ns.get(id);
      if (!n) return;
      if (n.type === 'frame') { for (const c of kids.get(id) || []) put(c); return; }
      const a = abs(id);
      const w = n.measured?.width ?? NODE_W;
      const h = n.measured?.height ?? 60;
      pos[id] = { x: Math.round(a.x + w / 2), y: Math.round(a.y + h / 2) };
    };
    for (const d of dragged) put(d.id);
    if (Object.keys(pos).length) cb.current.onMoved(pos);
  }, [rf]);

  const colorMode = appThemeVariant(document.documentElement.getAttribute('data-app-theme') || 'dark');
  return (
    <Actions.Provider value={actions}>
      <div ref={wrapRef} style={{ width: '100%', height: '100%', position: 'relative' }}>
        {!graphOnly && (kinds.length > 0 || !!props.tagTool) && <TagLegend view={view} only={only} onHover={setHlKind} onOnly={(k) => { setOnly(k); setHlKind(null); }} />}
        <ReactFlow<FlowNode, FlowEdge>
          className={`mdp-story-flow mdp-map${connecting ? ' connecting' : ''}${props.routeMode ? ' route-mode' : ''}${props.tagTool ? ' tag-mode' : ''}`}
          nodes={nodes}
          edges={edges}
          ariaLabelConfig={ariaLabels}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChangeMeasured}
          onEdgesChange={onEdgesChange}
          onNodeClick={(ev, n) => cb.current.onSelect({ kind: 'node', key: n.id }, { shift: ev.shiftKey })}
          onNodeDoubleClick={(_, n) => {
            const s = view.steps.find((x) => n.data.node.visits.includes(x.n));
            if (s) cb.current.onGoto(s.slide);
          }}
          onEdgeClick={(_, e) => { if (e.data?.pick) cb.current.onSelect(e.data.pick); }}
          onNodeContextMenu={(ev, n) => {
            if (!cb.current.onNodeMenu || graphOnly) return;
            ev.preventDefault();
            cb.current.onNodeMenu(n.id, { x: ev.clientX, y: ev.clientY });
          }}
          onSelectionEnd={() => {
            // the tag tool's box (Shift+drag): every node in it gets the tool's tag
            if (!cb.current.tagTool || !cb.current.onTagMany) return;
            const picked = rf.getNodes().filter((n) => n.selected && n.type === 'kn').map((n) => n.id);
            if (picked.length) cb.current.onTagMany(picked);
          }}
          onPaneClick={() => cb.current.onSelect(null)}
          onNodeDragStop={(_, _n, dragged) => onNodeDragStop(dragged)}
          onMoveStart={(e) => { if (e) userMoved.current = true; }}
          onConnectStart={() => setConnecting(true)}
          onConnectEnd={onConnectEnd}
          onDoubleClick={onDoubleClick}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={props.tagTool ? 'Shift' : null}
          multiSelectionKeyCode={null}
          connectionRadius={24}
          // the lines' order is ours (zIndex above): React Flow 13 lifts a selected edge to 1000 by default,
          // over its own label — which could then no longer be clicked
          elevateEdgesOnSelect={false}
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
              nodeColor={(n) => ((n as FlowNode).type === 'frame' ? 'transparent' : (n as FlowNode).data?.state === 'route' ? 'var(--story-route)' : (n as FlowNode).data?.color || '#9aa3ad')}
              nodeStrokeColor={(n) => ((n as FlowNode).type === 'frame' ? ((n as FlowNode).data?.color || '#9aa3ad') : 'transparent')}
              nodeStrokeWidth={3} />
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
