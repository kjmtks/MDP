// Where the story's map draws its nodes, its frames and its lines (pure: StoryMap.tsx draws
// what this computes; ≡ the portal's map, roles/kjportal shell.py KG_JS).
//
// (2026-12-24, the author: 「ノードのグループ化のような機能も欲しいかもね．見栄えがよくなるし」,
// 「現状，位置がかぶったりして見づらい．エッジも直線しかないので，見栄えも視認性も悪い」.)
//  - FRAMES: a node's `group` names the node whose frame it is drawn in. A shown node is drawn
//    as a frame around the shown nodes that name it (or name a hidden frame inside it); a frame
//    with none of its nodes shown is a node like any other.
//  - A stored position is the node's CENTRE (the portal's reading of a view's positions). A node
//    without one is laid out by dagre, frame by frame (each frame's nodes on their own, the frame
//    sized from them, then the level above with the frames as boxes), and moved as far as a
//    placed neighbour was moved.
//  - Nothing overlaps on the screen: overlapping boxes are pushed apart (a frame with all that is
//    in it), the frames from the innermost out — the file's positions are not changed.
//  - Every line is a quadratic curve whose bow is chosen to pass by the boxes it would cross.
import dagre from '@dagrejs/dagre';

export interface Box { x: number; y: number; w: number; h: number }
export interface LayoutNode {
  key: string;
  /** Its size on the screen (measured, else estimated). */
  w: number;
  h: number;
  /** Where it was put (its centre), or null. */
  c: { x: number; y: number } | null;
}
export interface LayoutEdge { source: string; target: string; weight: number }

/** A frame's room around what it holds, and its header (its name, its marks). */
export const FRAME_PAD = 12;
export const FRAME_HEAD = 30;
export const FRAME_MIN_W = 200;
/** The least room between two boxes on the screen. */
export const GAP = 10;

export interface MapLayout {
  /** The top-left box of every shown node (a frame's is the frame). */
  boxes: Map<string, Box>;
  /** A shown node → the frame it is drawn in. */
  parent: Map<string, string>;
  /** The frames, the outer ones first. */
  frames: string[];
  /** How deep a node is in frames (0: in none). */
  depth: Map<string, number>;
}

/** Each shown node → the nearest shown frame (following `group`; a hidden frame passes on to the
 *  one it is in) — ≡ app/kgFormat.cjs frameParents. */
export function frameParents(groupOf: ReadonlyMap<string, string>, shown: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const k of shown) {
    const seen = new Set([k]);
    let x = groupOf.get(k);
    while (x != null && !shown.has(x) && !seen.has(x)) {
      seen.add(x);
      x = groupOf.get(x);
    }
    if (x != null && shown.has(x) && !seen.has(x)) out.set(k, x);
  }
  return out;
}

const childrenOf = (keys: readonly string[], parent: ReadonlyMap<string, string>) => {
  const kids = new Map<string | null, string[]>();
  for (const k of keys) {
    const p = parent.get(k) ?? null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p)!.push(k);
  }
  return kids;
};

/** dagre, frame by frame: the top-left of every shown node and frame. */
function nested(nodes: readonly LayoutNode[], parent: ReadonlyMap<string, string>, kids: Map<string | null, string[]>, edges: readonly LayoutEdge[]): Map<string, Box> {
  const size = new Map<string, { w: number; h: number }>(nodes.map((n) => [n.key, { w: n.w, h: n.h }]));
  const rel = new Map<string, { x: number; y: number }>();
  // the child of `container` that holds `k` (k itself, or a frame k is in), else null
  const holder = (k: string, container: string | null): string | null => {
    let x: string | null = k;
    const seen = new Set<string>();
    while (x != null && !seen.has(x)) {
      seen.add(x);
      const p: string | null = parent.get(x) ?? null;
      if (p === container) return x;
      x = p;
    }
    return null;
  };
  const lay = (container: string | null) => {
    const ch = kids.get(container) || [];
    for (const c of ch) if (kids.has(c)) lay(c);
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: 'TB', nodesep: 26, ranksep: 48, marginx: 0, marginy: 0 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const c of ch) g.setNode(c, { width: size.get(c)!.w, height: size.get(c)!.h });
    const seen = new Set<string>();
    for (const e of edges) {
      const a = holder(e.source, container);
      const b = holder(e.target, container);
      if (!a || !b || a === b) continue;
      const k = a < b ? `${a}\u0001${b}` : `${b}\u0001${a}`;
      if (seen.has(k)) continue;
      seen.add(k);
      g.setEdge(a, b, { weight: e.weight, minlen: 1 });
    }
    let w = 0;
    let h = 0;
    if (ch.length) {
      dagre.layout(g);
      for (const c of ch) {
        const p = g.node(c) as unknown as { x: number; y: number; width: number; height: number };
        rel.set(c, { x: p.x - p.width / 2, y: p.y - p.height / 2 });
        w = Math.max(w, p.x + p.width / 2);
        h = Math.max(h, p.y + p.height / 2);
      }
    }
    if (container != null) size.set(container, { w: Math.max(FRAME_MIN_W, w + 2 * FRAME_PAD), h: h + 2 * FRAME_PAD + FRAME_HEAD });
  };
  lay(null);
  const out = new Map<string, Box>();
  const place = (container: string | null, ox: number, oy: number) => {
    for (const c of kids.get(container) || []) {
      const r = rel.get(c) || { x: 0, y: 0 };
      const s = size.get(c)!;
      const b = { x: ox + r.x, y: oy + r.y, w: s.w, h: s.h };
      out.set(c, b);
      if (kids.has(c)) place(c, b.x + FRAME_PAD, b.y + FRAME_PAD + FRAME_HEAD);
    }
  };
  place(null, 12, 12);
  return out;
}

/** A frame's box around what it holds. */
function frameBox(inner: Box[]): Box {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const b of inner) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  const x = x0 - FRAME_PAD;
  const y = y0 - FRAME_PAD - FRAME_HEAD;
  return { x, y, w: Math.max(FRAME_MIN_W, x1 + FRAME_PAD - x), h: y1 + FRAME_PAD - y };
}

/**
 * The map's layout. `edges` in the order they weigh (the route first): they decide dagre's ranks
 * and whom an unplaced node follows.
 */
export function layoutMap(nodes: readonly LayoutNode[], groupOf: ReadonlyMap<string, string>, edges: readonly LayoutEdge[]): MapLayout {
  const keys = nodes.map((n) => n.key);
  const shown = new Set(keys);
  const parent = frameParents(groupOf, shown);
  const kids = childrenOf(keys, parent);
  const isFrame = (k: string) => kids.has(k);
  const depth = new Map<string, number>();
  const depthOf = (k: string): number => {
    if (depth.has(k)) return depth.get(k)!;
    const p = parent.get(k);
    const d = p ? depthOf(p) + 1 : 0;
    depth.set(k, d);
    return d;
  };
  for (const k of keys) depthOf(k);
  const frames = keys.filter(isFrame).sort((a, b) => depth.get(a)! - depth.get(b)!);
  const auto = nested(nodes, parent, kids, edges);

  // the nodes put somewhere (their centre), and the ones that follow a placed neighbour
  const boxes = new Map<string, Box>();
  const pinned = new Set<string>();
  for (const n of nodes) {
    if (isFrame(n.key) || !n.c) continue;
    boxes.set(n.key, { x: n.c.x - n.w / 2, y: n.c.y - n.h / 2, w: n.w, h: n.h });
    pinned.add(n.key);
  }
  const leaves = nodes.filter((n) => !isFrame(n.key));
  if (pinned.size && pinned.size < leaves.length) {
    const near = new Map<string, string[]>(leaves.map((n) => [n.key, []]));
    for (const e of edges) {
      if (e.source === e.target) continue;
      if (near.has(e.target)) near.get(e.target)!.push(e.source);
      if (near.has(e.source)) near.get(e.source)!.push(e.target);
    }
    // the nodes of one frame keep together: a placed node of its frame next
    for (const n of leaves) {
      const p = parent.get(n.key);
      if (p) for (const s of kids.get(p)!) if (s !== n.key && !isFrame(s)) near.get(n.key)!.push(s);
    }
    for (let pass = 0; pass <= leaves.length; pass++) {
      let moved = false;
      for (const n of leaves) {
        if (boxes.has(n.key)) continue;
        const a = auto.get(n.key);
        const p = (near.get(n.key) || []).find((k) => boxes.has(k) && auto.has(k));
        if (!a || !p) continue;
        const ap = auto.get(p)!;
        const bp = boxes.get(p)!;
        boxes.set(n.key, { x: a.x + bp.x - ap.x, y: a.y + bp.y - ap.y, w: n.w, h: n.h });
        moved = true;
      }
      if (!moved) break;
    }
  }
  for (const n of leaves) if (!boxes.has(n.key)) boxes.set(n.key, auto.get(n.key) || { x: 0, y: 0, w: n.w, h: n.h });

  // a frame and everything in it move together
  const shiftTree = (k: string, dx: number, dy: number) => {
    const b = boxes.get(k);
    if (b) boxes.set(k, { ...b, x: b.x + dx, y: b.y + dy });
    for (const c of kids.get(k) || []) shiftTree(c, dx, dy);
  };
  const holdsPinned = (k: string): boolean => pinned.has(k) || (kids.get(k) || []).some(holdsPinned);
  const fit = (f: string) => boxes.set(f, frameBox((kids.get(f) || []).map((c) => boxes.get(c)!)));
  // the frames' boxes, the innermost first; then what overlaps is pushed apart, level by level
  for (const f of [...frames].reverse()) fit(f);
  for (const f of [...frames].reverse()) {
    separate(kids.get(f) || [], boxes, holdsPinned, shiftTree);
    fit(f);
    // the frames it is in follow its new size
    for (let p = parent.get(f); p; p = parent.get(p)) fit(p);
  }
  separate(kids.get(null) || [], boxes, holdsPinned, shiftTree);
  return { boxes, parent, frames, depth };
}

/** Push overlapping boxes apart (the smaller overlap's way), a placed one moving as little as it can. */
function separate(items: readonly string[], boxes: Map<string, Box>, pinnedOf: (k: string) => boolean, shiftTree: (k: string, dx: number, dy: number) => void) {
  if (items.length < 2) return;
  const pin = new Map(items.map((k) => [k, pinnedOf(k)]));
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = boxes.get(items[i])!;
        const b = boxes.get(items[j])!;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + GAP;
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + GAP;
        if (ox <= 0.5 || oy <= 0.5) continue;
        const pa = pin.get(items[i]);
        const pb = pin.get(items[j]);
        const sa = pa === pb ? 0.5 : pa ? 0 : 1;
        if (ox <= oy) {
          const dir = a.x + a.w / 2 <= b.x + b.w / 2 ? 1 : -1;
          shiftTree(items[i], -dir * ox * sa, 0);
          shiftTree(items[j], dir * ox * (1 - sa), 0);
        } else {
          const dir = a.y + a.h / 2 <= b.y + b.h / 2 ? 1 : -1;
          shiftTree(items[i], 0, -dir * oy * sa);
          shiftTree(items[j], 0, dir * oy * (1 - sa));
        }
        moved = true;
      }
    }
    if (!moved) return;
  }
  // a crowd the pushes did not settle: one at a time (the placed ones first, then from the top),
  // each that still overlaps one before it goes to the nearest free place beside the others
  const apart = (a: Box, b: Box) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + GAP <= 0.5 || Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + GAP <= 0.5;
  const order = [...items].sort((a, b) => Number(pin.get(b)) - Number(pin.get(a)) || boxes.get(a)!.y - boxes.get(b)!.y || boxes.get(a)!.x - boxes.get(b)!.x);
  const fixed: Box[] = [];
  for (const k of order) {
    const b = boxes.get(k)!;
    if (fixed.every((f) => apart(b, f))) { fixed.push(b); continue; }
    const xs = [b.x, ...fixed.flatMap((f) => [f.x - b.w - GAP, f.x + f.w + GAP])];
    const ys = [b.y, ...fixed.flatMap((f) => [f.y - b.h - GAP, f.y + f.h + GAP])];
    const cands: { x: number; y: number; d: number }[] = [];
    for (const x of xs) for (const y of ys) cands.push({ x, y, d: (x - b.x) ** 2 + (y - b.y) ** 2 });
    cands.sort((p, q) => p.d - q.d);
    const spot = cands.find((c) => fixed.every((f) => apart({ ...b, x: c.x, y: c.y }, f)));
    if (spot) shiftTree(k, spot.x - b.x, spot.y - b.y);
    fixed.push(boxes.get(k)!);
  }
}

// ---- lines ------------------------------------------------------------------------------------

export interface RouteEdge {
  id: string;
  source: string;
  target: string;
  /** Lines of one kind between the same two nodes fan out (the route lies on the relation it follows). */
  kind: string;
  /** An end drawn from its frame's header (a line from a frame to a node inside it). */
  headAt?: 'source' | 'target';
}
export interface Route {
  /** The bow, as a share of the length, to the left of the line from the pair's first key to its second. */
  bow: number;
  /** The line runs from the pair's second key to its first. */
  flip: boolean;
}

const BOWS = [0, 0.12, -0.12, 0.25, -0.25, 0.4, -0.4, 0.6, -0.6, 0.85, -0.85];
const SAMPLES = 24;

const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
/** A frame's header, as a box. */
export const headBox = (b: Box): Box => ({ x: b.x, y: b.y, w: b.w, h: FRAME_HEAD });

/** Where the line from a box's centre towards `to` leaves the box (`gap` px outside). */
export function borderPoint(c: { x: number; y: number; w: number; h: number }, to: { x: number; y: number }, gap: number) {
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (!dx && !dy) return { x: c.x, y: c.y };
  const sx = dx ? (c.w / 2 + gap) / Math.abs(dx) : Infinity;
  const sy = dy ? (c.h / 2 + gap) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** The control point of a line between two centres with a bow (≡ StoryMap's MapEdge). */
export function controlPoint(a0: { x: number; y: number }, b0: { x: number; y: number }, r: Route): { x: number; y: number } | null {
  if (!r.bow) return null;
  const p = r.flip ? b0 : a0;
  const q = r.flip ? a0 : b0;
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const nx = -(q.y - p.y) / len;
  const ny = (q.x - p.x) / len;
  return { x: (a0.x + b0.x) / 2 + nx * r.bow * len, y: (a0.y + b0.y) / 2 + ny * r.bow * len };
}

/**
 * A bow for every line: the one whose curve crosses the fewest boxes (the nodes, the frames'
 * headers), then the shortest; two lines of a kind between the same two nodes never take the
 * same bow.
 */
export function routeEdges(layout: MapLayout, edges: readonly RouteEdge[]): Map<string, Route> {
  const { boxes } = layout;
  const frameSet = new Set(layout.frames);
  const obstacles: { key: string; b: Box }[] = [];
  for (const [k, b] of boxes) {
    if (frameSet.has(k)) obstacles.push({ key: k, b: headBox(b) });
    else obstacles.push({ key: k, b });
  }
  const pad = 4;
  const taken = new Map<string, number[]>();
  const out = new Map<string, Route>();
  for (const e of edges) {
    const A0 = boxes.get(e.source);
    const B0 = boxes.get(e.target);
    if (!A0 || !B0 || e.source === e.target) continue;
    const A = e.headAt === 'source' ? headBox(A0) : A0;
    const B = e.headAt === 'target' ? headBox(B0) : B0;
    const flip = e.source > e.target;
    const pairKey = `${e.kind}\u0001${flip ? e.target : e.source}\u0001${flip ? e.source : e.target}`;
    const used = taken.get(pairKey) || [];
    const ca = { ...centre(A), w: A.w, h: A.h };
    const cb = { ...centre(B), w: B.w, h: B.h };
    const len0 = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
    let best: Route = { bow: 0, flip };
    let bestCost = Infinity;
    for (const bow of BOWS) {
      const r = { bow, flip };
      const ctrl = controlPoint(ca, cb, r);
      const a = borderPoint(ca, ctrl || cb, 2);
      const b = borderPoint(cb, ctrl || ca, 3);
      const c = ctrl || { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const minX = Math.min(a.x, b.x, c.x); const maxX = Math.max(a.x, b.x, c.x);
      const minY = Math.min(a.y, b.y, c.y); const maxY = Math.max(a.y, b.y, c.y);
      const near = obstacles.filter((o) => o.key !== e.source && o.key !== e.target
        && o.b.x - pad <= maxX && o.b.x + o.b.w + pad >= minX && o.b.y - pad <= maxY && o.b.y + o.b.h + pad >= minY);
      let hits = 0;
      let len = 0;
      let px = a.x;
      let py = a.y;
      for (let i = 1; i <= SAMPLES; i++) {
        const t = i / (SAMPLES + 1);
        const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x;
        const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y;
        len += Math.hypot(x - px, y - py);
        px = x; py = y;
        for (const o of near) {
          if (x >= o.b.x - pad && x <= o.b.x + o.b.w + pad && y >= o.b.y - pad && y <= o.b.y + o.b.h + pad) { hits++; break; }
        }
      }
      len += Math.hypot(b.x - px, b.y - py);
      const parallel = used.some((u) => Math.abs(u - bow) < 0.1) ? 30 : 0;
      const cost = hits * 100 + len / len0 + 0.15 * Math.abs(bow) + parallel;
      if (cost < bestCost - 1e-9) { bestCost = cost; best = r; }
    }
    used.push(best.bow);
    taken.set(pairKey, used);
    out.set(e.id, best);
  }
  return out;
}
