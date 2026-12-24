'use strict';
/**
 * Knowledge graph files (`<name>.kg.json`): read, write in the canonical layout, check, edit, diff.
 *
 * A port of the portal's kjportal/kgraph.py (roles/kjportal/files/kjportal/kgraph.py); the format
 * is the portal's docs/spec-knowledge-graph.md §2. The two must agree byte for byte — the same
 * text gives the same canonical text, problems, operation reports and diffs — or a graph saved by
 * one side is rewritten by the other. The portal's tests/fixtures/kg/ is the contract both are
 * tested against: change both sides together. Python names are given in comments (`_normalize`).
 *
 * Inside, a JSON object is a Map: Python dicts keep the written key order, while a plain object
 * moves integer-like keys ("12") to the front and treats "__proto__" specially. Python's None is
 * null. Results with fixed keys (problems, reports, nodesOf rows, diff) are plain objects;
 * anything keyed by a node id or by user text (the tree, node_lines, hiddenCounts) is a Map.
 * Inputs may be plain objects (ops from JSON.parse); `fromPlain` / `toPlain` convert.
 * Strings are compared and counted by code point, as Python does.
 *
 * Not ported (the portal's presentation only): outline, outline_text, neighbors, search, to_mermaid.
 */
const crypto = require('crypto');

const VERSION = 2;
const TYPE = 'mdp-knowledge';
const EXT = '.kg.json';
const LINES = Object.freeze(['solid', 'dashed', 'dotted', 'thick']);
const HEADS = Object.freeze(['end', 'both', 'none']);
const ORIGINS = Object.freeze(['既存', '独自']);
const DEFAULT_LINE = 'solid';
const DEFAULT_HEAD = 'end';
const DEFAULT_VIEW_JA = '既定';
const DEFAULT_VIEW = 'default';

const GRAPH_JGF = Object.freeze(['id', 'label', 'directed', 'type', 'metadata', 'nodes', 'edges', 'hyperedges']);
const NODE_JGF = Object.freeze(['label', 'metadata']);
const EDGE_JGF = Object.freeze(['id', 'source', 'target', 'relation', 'directed', 'label', 'metadata']);
// `urls` after the text: an older portal or MDP keeps it there as a field it does not know, so every
// version writes the same text.
const NODE_META = Object.freeze(['kind', 'level', 'group', 'summary', 'origin', 'tags', 'style', 'sources', 'aliases', 'content', 'urls']);
const NODE_TEXT = Object.freeze(['kind', 'summary', 'origin']);
// A node's look (`style`, §2.3; 2026-12-24 the author: 「ノード毎に見た目を変えられるようにしたい」). A colour is
// written by NAME: the screen picks its light and dark pair (#rrggbb would be unreadable on a dark screen).
const STYLE_KEYS = Object.freeze(['color', 'shape', 'border']);
const COLORS = Object.freeze(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray']);
const SHAPES = Object.freeze(['box', 'round', 'ellipse', 'hexagon']);
const DEFAULT_SHAPE = 'box';
const DEFAULT_BORDER = 'solid';
const NODE_LISTS = Object.freeze(['tags', 'sources', 'aliases', 'content', 'urls']);
const EDGE_META = Object.freeze(['line', 'head', 'origin', 'tags', 'note']);
const GRAPH_META_HEAD = Object.freeze(['version', 'lang', 'description', 'imports', 'styles']);
const VIEW_SETTINGS = Object.freeze(['level', 'open', 'filter']);

// Words an operation accepts (Japanese too) → the value written to the file. Same tables as Python.
const LINE_WORDS = new Map([['solid', 'solid'], ['実線', 'solid'], ['dashed', 'dashed'], ['破線', 'dashed'],
  ['dotted', 'dotted'], ['点線', 'dotted'], ['thick', 'thick'], ['太線', 'thick']]);
const HEAD_WORDS = new Map([['end', 'end'], ['先だけ', 'end'], ['both', 'both'], ['両端', 'both'],
  ['none', 'none'], ['無し', 'none'], ['なし', 'none']]);
const ORIGIN_WORDS = new Map([['既存', '既存'], ['existing', '既存'], ['known', '既存'],
  ['独自', '独自'], ['original', '独自'], ['own', '独自'], ['novel', '独自']]);
const COLOR_WORDS = new Map([['red', 'red'], ['赤', 'red'], ['orange', 'orange'], ['橙', 'orange'], ['オレンジ', 'orange'],
  ['yellow', 'yellow'], ['黄', 'yellow'], ['黄色', 'yellow'], ['green', 'green'], ['緑', 'green'],
  ['teal', 'teal'], ['青緑', 'teal'], ['blue', 'blue'], ['青', 'blue'], ['purple', 'purple'],
  ['紫', 'purple'], ['pink', 'pink'], ['桃', 'pink'], ['ピンク', 'pink'], ['gray', 'gray'],
  ['grey', 'gray'], ['灰', 'gray'], ['灰色', 'gray'], ['グレー', 'gray']]);
const SHAPE_WORDS = new Map([['box', 'box'], ['四角', 'box'], ['round', 'round'], ['丸', 'round'], ['ellipse', 'ellipse'],
  ['楕円', 'ellipse'], ['hexagon', 'hexagon'], ['六角', 'hexagon'], ['六角形', 'hexagon']]);

const LAYOUT_REASON = 'キーの順，字下げ，1 行の書き方，既定の値と空の欄';
const MISSING = Symbol('missing'); // Python `_MISSING`
const LEVEL_RANK = new Map([['error', 0], ['warn', 1], ['info', 2]]);

/** Cannot be written / an operation does not apply (nothing changed). `code` names the reason. */
class KgError extends Error {
  constructor(msg, code = 'error') {
    super(msg);
    this.name = 'KgError';
    this.code = code;
  }
}

/** Not readable as JSON; `line` and `col` count from 1 (the column in code points, as Python). */
class JsonSyntaxError extends KgError {
  constructor(msg, line, col) {
    super(`${msg}（${line} 行目，${col} 列目）`, 'json');
    this.name = 'JsonSyntaxError';
    this.msg = msg;
    this.line = line;
    this.col = col;
  }
}

// --- small type helpers (Python isinstance / truthiness) ---------------------------------------

const isDict = (v) => v instanceof Map;
const isList = (v) => Array.isArray(v);
const isStr = (v) => typeof v === 'string';
function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v) || v instanceof Map) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
/** `_is_int`: an integer number (never a boolean). */
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
/** `_is_num`: a finite number (never a boolean). */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** dict.get(k) → None when absent. */
const pget = (m, k) => (m.has(k) ? m.get(k) : null);
/** dict.get(k, _MISSING) */
const mget = (m, k) => (m.has(k) ? m.get(k) : MISSING);

/** Python truthiness of a JSON value ([] and {} are false). */
function pyTruthy(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (typeof v === 'number') return !Number.isNaN(v) || true;
  if (isList(v)) return v.length > 0;
  if (isDict(v)) return v.size > 0;
  if (isPlainObject(v)) return Object.keys(v).length > 0;
  return true;
}

/** A value read from a Map or a plain object (inputs from callers may be either). */
function oget(o, k, dflt = null) {
  if (isDict(o)) return o.has(k) ? o.get(k) : dflt;
  if (o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k)) return o[k];
  return dflt;
}

/** dict.fromkeys(list) — first occurrence, in order. */
const uniq = (list) => [...new Set(list)];

/** Plain objects (JSON.parse) → Maps, deeply; Maps and arrays are copied. undefined members are dropped. */
function fromPlain(v) {
  if (v instanceof Map) {
    const m = new Map();
    for (const [k, x] of v) if (x !== undefined) m.set(k, fromPlain(x));
    return m;
  }
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : fromPlain(x)));
  if (isPlainObject(v)) {
    const m = new Map();
    for (const k of Object.keys(v)) if (v[k] !== undefined) m.set(k, fromPlain(v[k]));
    return m;
  }
  return v === undefined ? null : v;
}

/** Maps → plain objects, deeply (integer-like keys then come first: for display, not for writing). */
function toPlain(v) {
  if (v instanceof Map) {
    const o = {};
    for (const [k, x] of v) Object.defineProperty(o, k, { value: toPlain(x), enumerable: true, writable: true, configurable: true });
    return o;
  }
  if (Array.isArray(v)) return v.map(toPlain);
  if (isPlainObject(v)) {
    const o = {};
    for (const k of Object.keys(v)) Object.defineProperty(o, k, { value: toPlain(v[k]), enumerable: true, writable: true, configurable: true });
    return o;
  }
  return v;
}

const asTree = (root) => (root instanceof Map || root === null || root === undefined ? (root === undefined ? null : root) : fromPlain(root));

function deepCopy(v) {
  if (v instanceof Map) {
    const m = new Map();
    for (const [k, x] of v) m.set(k, deepCopy(x));
    return m;
  }
  if (Array.isArray(v)) return v.map(deepCopy);
  return v;
}

// --- strings by code point (Python str) ---------------------------------------------------------

/** len(s) in code points. */
function cpLen(s) {
  let n = 0;
  // eslint-disable-next-line no-unused-vars
  for (const _ of s) n += 1;
  return n;
}

/** `needle in hay` for Python strings: a match may not start or end inside a surrogate pair. */
function pyIn(needle, hay) {
  if (needle === '') return true;
  const hi = (c) => c >= 0xd800 && c <= 0xdbff;
  const lo = (c) => c >= 0xdc00 && c <= 0xdfff;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    const badStart = at > 0 && hi(hay.charCodeAt(at - 1)) && lo(hay.charCodeAt(at));
    const badEnd = end < hay.length && hi(hay.charCodeAt(end - 1)) && lo(hay.charCodeAt(end));
    if (!badStart && !badEnd) return true;
  }
  return false;
}

/** Python's order of strings (by code point; JS compares UTF-16 code units). */
function cmpCodePoints(a, b) {
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next();
    const y = ib.next();
    if (x.done || y.done) return x.done === y.done ? 0 : x.done ? -1 : 1;
    const cx = x.value.codePointAt(0);
    const cy = y.value.codePointAt(0);
    if (cx !== cy) return cx < cy ? -1 : 1;
  }
}

const NOT_PRINTABLE = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;

/** repr() of a Python str (only `{c!r}` in a syntax error needs it). */
function pyRepr(s) {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  const hex = (c, n) => c.toString(16).padStart(n, '0');
  let out = quote;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === quote || ch === '\\') out += '\\' + ch;
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (c < 0x20 || c === 0x7f) out += '\\x' + hex(c, 2);
    else if (c < 0x7f) out += ch;
    else if (!NOT_PRINTABLE.test(ch)) out += ch;
    else if (c <= 0xff) out += '\\x' + hex(c, 2);
    else if (c <= 0xffff) out += '\\u' + hex(c, 4);
    else out += '\\U' + hex(c, 8);
  }
  return out + quote;
}

/** str() of a Python int held as a double (1e21 → "1000000000000000000000"). */
const pyIntStr = (v) => (Number.isSafeInteger(v) ? String(v) : BigInt(v).toString());

/** repr() of a Python float. */
function pyFloatRepr(v) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  const sign = v < 0 || Object.is(v, -0) ? '-' : '';
  if (v === 0) return sign + '0.0';
  const [mant, e] = Math.abs(v).toExponential().split('e');
  const digits = mant.replace('.', '');
  const decpt = Number(e) + 1;
  if (decpt <= -4 || decpt > 16) {
    const exp = decpt - 1;
    const d = digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits;
    return sign + d + 'e' + (exp < 0 ? '-' : '+') + String(Math.abs(exp)).padStart(2, '0');
  }
  if (decpt <= 0) return sign + '0.' + '0'.repeat(-decpt) + digits;
  if (decpt >= digits.length) return sign + digits + '0'.repeat(decpt - digits.length) + '.0';
  return sign + digits.slice(0, decpt) + '.' + digits.slice(decpt);
}

/** An f-string `{v}` of a raw operation argument (a string, a number or None). */
function pyStr(v) {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') return Number.isInteger(v) ? pyIntStr(v) : pyFloatRepr(v);
  if (isStr(v)) return v;
  return compact(v);
}

// --- reading JSON (`_Reader`, `parse_json`) -------------------------------------------------------
// As strict as JSON.parse (no NaN, trailing comma or comment), but finds duplicate keys with their
// lines, and the lines of every element (for node_lines / edge_lines).

const NUM_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const CHUNK_RE = /[^"\\\x00-\x1f]*/y;
const HEX4_RE = /^[0-9a-fA-F]{4}$/;
const UNESC = new Map([['"', '"'], ['\\', '\\'], ['/', '/'], ['b', '\b'], ['f', '\f'], ['n', '\n'], ['r', '\r'], ['t', '\t']]);
const WORDS = [['true', true], ['false', false], ['null', null]];
const MAX_DEPTH = 200;

function bisectLeft(a, x) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

class Reader {
  constructor(text) {
    this.s = text;
    this.n = text.length;
    this.nl = [];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) this.nl.push(i);
    this.dups = []; // [line, key, the container (Python keeps its id())]
    this.spans = new Map(); // container → Map key → [first, last line] | Array of [first, last line]
  }

  line(pos) {
    return bisectLeft(this.nl, pos) + 1;
  }

  fail(msg, pos) {
    const k = bisectLeft(this.nl, pos);
    const start = k ? this.nl[k - 1] + 1 : 0;
    throw new JsonSyntaxError(msg, k + 1, cpLen(this.s.slice(start, pos)) + 1);
  }

  ws(i) {
    const s = this.s;
    while (i < this.n) {
      const c = s.charCodeAt(i);
      if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) break;
      i += 1;
    }
    return i;
  }

  value(i, depth) {
    if (depth > MAX_DEPTH) this.fail('入れ子が深すぎる', i);
    if (i >= this.n) this.fail('値が無いままファイルが終わる', i);
    const c = this.s[i];
    if (c === '{') return this.obj(i, depth);
    if (c === '[') return this.arr(i, depth);
    if (c === '"') return this.string(i);
    for (const [word, v] of WORDS) if (this.s.startsWith(word, i)) return [v, i + word.length];
    NUM_RE.lastIndex = i;
    const m = NUM_RE.exec(this.s);
    if (m) {
      const t = m[0];
      if (t.includes('.') || t.includes('e') || t.includes('E') || t.length > 20) {
        const v = Number(t); // float(t)
        if (!Number.isFinite(v)) this.fail('数が大きすぎる（倍精度の数に収まらない）', i);
        return [v, i + t.length];
      }
      const v = Number(t); // int(t): Python keeps it exact, a double here (written the same by `_num`)
      return [v === 0 ? 0 : v, i + t.length];
    }
    this.fail(`読めない字 ${pyRepr(String.fromCodePoint(this.s.codePointAt(i)))}`, i);
  }

  string(i) {
    const s = this.s;
    let j = i + 1;
    let out = '';
    for (;;) {
      CHUNK_RE.lastIndex = j;
      const chunk = CHUNK_RE.exec(s)[0];
      out += chunk;
      j += chunk.length;
      if (j >= this.n) this.fail('文字列が閉じていない', i);
      const c = s[j];
      if (c === '"') return [out, j + 1];
      if (c !== '\\') this.fail('文字列の中に制御文字（改行など）がある', j);
      const e = j + 1 < this.n ? s[j + 1] : '';
      if (e && UNESC.has(e)) {
        out += UNESC.get(e);
        j += 2;
        continue;
      }
      if (e !== 'u' || !HEX4_RE.test(s.slice(j + 2, j + 6))) this.fail('読めないエスケープ', j);
      let cp = parseInt(s.slice(j + 2, j + 6), 16);
      j += 6;
      if (cp >= 0xd800 && cp <= 0xdbff && s.startsWith('\\u', j) && HEX4_RE.test(s.slice(j + 2, j + 6))) {
        const lo = parseInt(s.slice(j + 2, j + 6), 16);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
          j += 6;
        }
      }
      out += String.fromCodePoint(cp);
    }
  }

  obj(i, depth) {
    const d = new Map();
    const sp = new Map();
    this.spans.set(d, sp);
    let j = this.ws(i + 1);
    if (j < this.n && this.s[j] === '}') return [d, j + 1];
    for (;;) {
      if (j >= this.n || this.s[j] !== '"') this.fail('キー（"…"）が要る', j);
      const k0 = j;
      let k;
      [k, j] = this.string(j);
      j = this.ws(j);
      if (j >= this.n || this.s[j] !== ':') this.fail('「:」が要る', j);
      let v;
      [v, j] = this.value(this.ws(j + 1), depth + 1);
      if (d.has(k)) this.dups.push([this.line(k0), k, d]);
      d.set(k, v);
      sp.set(k, [this.line(k0), this.line(j - 1)]);
      j = this.ws(j);
      if (j < this.n && this.s[j] === ',') {
        j = this.ws(j + 1);
        continue;
      }
      if (j < this.n && this.s[j] === '}') return [d, j + 1];
      this.fail('「,」か「}」が要る', j);
    }
  }

  arr(i, depth) {
    const a = [];
    const sp = [];
    this.spans.set(a, sp);
    let j = this.ws(i + 1);
    if (j < this.n && this.s[j] === ']') return [a, j + 1];
    for (;;) {
      const v0 = j;
      let v;
      [v, j] = this.value(j, depth + 1);
      a.push(v);
      sp.push([this.line(v0), this.line(j - 1)]);
      j = this.ws(j);
      if (j < this.n && this.s[j] === ',') {
        j = this.ws(j + 1);
        continue;
      }
      if (j < this.n && this.s[j] === ']') return [a, j + 1];
      this.fail('「,」か「]」が要る', j);
    }
  }
}

/** `parse_json`: as strict as JSON.parse → [value, duplicate keys, line spans]. Objects are Maps. */
function parseJson(text) {
  const r = new Reader(text);
  let i = r.ws(0);
  if (i >= r.n) r.fail('中身が無い', i);
  let v;
  [v, i] = r.value(i, 0);
  i = r.ws(i);
  if (i < r.n) r.fail('値の後ろに余分な字がある', i);
  return [v, r.dups, r.spans];
}

// --- writing (the same text as JavaScript's JSON.stringify) -----------------------------------

/** `_num`: Number#toString (Python emulates it); -0 is 0, a value that is not finite null. */
function num(v) {
  if (!Number.isFinite(v)) return 'null';
  if (v === 0) return '0';
  return String(v);
}

/** `_str`: escapes `"`, backslash, control characters and lone surrogates only. */
const jstr = (s) => JSON.stringify(s);

/** `compact`: one-line JSON (`{"a": 1, "b": [2, 3]}`). */
function compact(v) {
  if (isStr(v)) return jstr(v);
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (v === null) return 'null';
  if (typeof v === 'number') return num(v);
  if (isDict(v)) {
    if (!v.size) return '{}';
    const parts = [];
    for (const [k, x] of v) parts.push(`${jstr(k)}: ${compact(x)}`);
    return '{' + parts.join(', ') + '}';
  }
  if (isList(v)) return v.length ? '[' + v.map(compact).join(', ') + ']' : '[]';
  if (isPlainObject(v)) {
    const ks = Object.keys(v);
    return ks.length ? '{' + ks.map((k) => `${jstr(k)}: ${compact(v[k])}`).join(', ') + '}' : '{}';
  }
  throw new KgError(`JSON に書けない値（${v === undefined ? 'undefined' : typeof v}）`, 'bad-value');
}

/** `_pretty1`: one level open (an element a line, each on one line). */
function pretty1(v, ind) {
  const pad = ' '.repeat(ind + 2);
  if (isDict(v) && v.size) {
    const parts = [];
    for (const [k, x] of v) parts.push(`${pad}${jstr(k)}: ${compact(x)}`);
    return '{\n' + parts.join(',\n') + '\n' + ' '.repeat(ind) + '}';
  }
  if (isList(v) && v.length) return '[\n' + v.map((x) => pad + compact(x)).join(',\n') + '\n' + ' '.repeat(ind) + ']';
  return compact(v);
}

function block(parts, ind, o = '{', c = '}') {
  return parts.length ? o + '\n' + parts.join(',\n') + '\n' + ' '.repeat(ind) + c : o + c;
}

/** `dump`: the canonical tree (load's root) → the canonical text (ends with a newline). */
function dump(root) {
  root = asTree(root);
  const parts = [];
  for (const [k, v] of root) {
    const body = k === 'graph' && isDict(v) ? dumpGraph(v, 2) : pretty1(v, 2);
    parts.push(`  ${jstr(k)}: ${body}`);
  }
  return block(parts, 0) + '\n';
}

function dumpGraph(g, ind) {
  const pad = ' '.repeat(ind + 2);
  const parts = [];
  for (const [k, v] of g) {
    let body;
    if (k === 'nodes' && isDict(v)) {
      const ps = [];
      for (const [nid, n] of v) ps.push(`${pad}  ${jstr(nid)}: ${dumpNode(n, ind + 4)}`);
      body = block(ps, ind + 2);
    } else if (k === 'edges' && isList(v)) {
      body = block(v.map((e) => `${pad}  ${compact(e)}`), ind + 2, '[', ']');
    } else if (k === 'metadata' && isDict(v)) {
      body = dumpGmeta(v, ind + 2);
    } else {
      body = pretty1(v, ind + 2);
    }
    parts.push(`${pad}${jstr(k)}: ${body}`);
  }
  return block(parts, ind);
}

function dumpNode(n, ind) {
  if (!isDict(n)) return compact(n);
  const pad = ' '.repeat(ind + 2);
  const parts = [];
  for (const [k, v] of n) {
    let body;
    if (k === 'metadata' && isDict(v)) {
      const ps = [];
      for (const [mk, mv] of v) ps.push(`${pad}  ${jstr(mk)}: ${mk === 'style' ? compact(mv) : pretty1(mv, ind + 4)}`);
      body = block(ps, ind + 2);
    } else {
      body = pretty1(v, ind + 2);
    }
    parts.push(`${pad}${jstr(k)}: ${body}`);
  }
  return block(parts, ind);
}

function dumpGmeta(m, ind) {
  const pad = ' '.repeat(ind + 2);
  const parts = [];
  for (const [k, v] of m) {
    let body;
    if (k === 'views' && isDict(v)) {
      const ps = [];
      for (const [name, view] of v) ps.push(`${pad}  ${jstr(name)}: ${dumpView(view, ind + 4)}`);
      body = block(ps, ind + 2);
    } else {
      body = pretty1(v, ind + 2);
    }
    parts.push(`${pad}${jstr(k)}: ${body}`);
  }
  return block(parts, ind);
}

function dumpView(view, ind) {
  if (!isDict(view)) return compact(view);
  const pad = ' '.repeat(ind + 2);
  const parts = [];
  for (const [k, v] of view) {
    const body = k === 'settings' ? compact(v) : pretty1(v, ind + 2);
    parts.push(`${pad}${jstr(k)}: ${body}`);
  }
  return block(parts, ind);
}

// --- small tools ---------------------------------------------------------------------------------

const DIGITS_RE = /^[0-9]+$/;
const NL_RE = /\r\n|\r|\n/;
const NL_G = /\r\n|\r|\n/g;
// Japanese characters (symbols, kana, kanji, full-width forms): no space between two of them when lines are joined
const WIDE_RE = /^[　-〿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
// The characters of String#trim, spelt out (Python's \s is not JavaScript's)
const SPACE_CLASS = '[ \\t\\n\\r\\f\\v\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
const SPACES_G = new RegExp(SPACE_CLASS + '+', 'g');
const TRIM_G = new RegExp('^' + SPACE_CLASS + '+|' + SPACE_CLASS + '+$', 'g');
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]/u;

/** `_round`: half up. */
const round = (v) => Math.floor(v + 0.5);

/** `_empty`: None, "", [] or {}. */
function empty(v) {
  return v === null || v === '' || (isList(v) && v.length === 0) || (isDict(v) && v.size === 0);
}

/** `_lines` */
const lines = (s) => s.split(NL_RE);

/** `_trim`: the same characters as String#trim. */
const trim = (s) => s.replace(TRIM_G, '');

/** `_one_line`: lines joined; none between two Japanese characters, else one space. */
function oneLine(s) {
  if (!NL_RE.test(s)) return trim(s);
  let out = '';
  for (const y of s.split(NL_RE)) {
    const x = trim(y);
    if (!x) continue;
    if (out && !(WIDE_RE.test(out[out.length - 1]) && WIDE_RE.test(x[0]))) out += ' ';
    out += x;
  }
  return out;
}

// A node's URLs (`urls`, §2.3; 2026-12-24 the author: 「ナレッジグラフのノードに，（Wikiなどの）URLを割り当てる
// ことができるようにしたい」). One element = one page: a target (an http(s):// URL, wiki:path,
// repo:namespace/name/path) or a named one, [name](target).
const URL_FORMS = 'https:// で始まる URL，wiki:道，repo:名前空間/名前/道，または [名前](その先)';
const URL_BAD = new RegExp(SPACE_CLASS + '|[\\x00-\\x1f\\x7f"<>]');
const ASCII_RE = /^[\x00-\x7f]*$/;
const stripSlashes = (s) => s.replace(/^\/+|\/+$/g, '');

/** `url_parts`: one URL element → [name, target]; no [name](target) form → name ''. Both trimmed. */
function urlParts(item) {
  const s = trim(item);
  if (s.startsWith('[') && s.endsWith(')')) {
    const k = s.indexOf('](');
    if (k > 0) return [trim(s.slice(1, k)), trim(s.slice(k + 2, -1))];
  }
  return ['', s];
}

/**
 * `url_kind`: what a URL target is — 'http' (http: and https:), 'wiki', 'repo'; '' when it is none.
 * http(s) = a name after the //, no space, control character, " < or >; wiki: = a path that is not
 * empty; repo: = a namespace and a name.
 */
function urlKind(target) {
  const k = target.indexOf(':');
  let head = target.slice(0, Math.max(k, 0));
  if (k <= 0 || !ASCII_RE.test(head)) return '';
  head = head.toLowerCase();
  const rest = target.slice(k + 1);
  if (head === 'http' || head === 'https') {
    const ok = rest.startsWith('//') && !['', '/'].includes(rest.slice(2, 3)) && !URL_BAD.test(target);
    return ok ? 'http' : '';
  }
  if (head === 'wiki') return stripSlashes(trim(rest)) ? 'wiki' : '';
  if (head === 'repo') {
    const parts = stripSlashes(trim(rest)).split('/');
    return parts.length >= 2 && parts[0] && parts[1] ? 'repo' : '';
  }
  return '';
}

/** `_p`: a problem. `where` = [[key, value], …] in Python's keyword order; null values left out. */
function P(level, code, msg, where = []) {
  const d = { level, code, msg };
  for (const [k, v] of where) if (v !== null && v !== undefined) d[k] = v;
  return d;
}

/** `id_problem`: why a node id cannot be used (null if it can): empty / numeric / chars. */
function idProblem(nid) {
  if (!isStr(nid) || !nid) return 'empty';
  if (DIGITS_RE.test(nid)) return 'numeric';
  for (const ch of nid) {
    if (!'_.-'.includes(ch) && !LETTER_OR_DIGIT.test(ch)) return 'chars';
  }
  return null;
}

/** `rel_key`: a relation name with width, spaces and case evened out. */
function relKey(name) {
  return name.normalize('NFKC').replace(SPACES_G, '').toLowerCase();
}

/** `slug`: an id proposed from a label (letters, digits, _ and . kept, others -, up to 32). */
function slug(label) {
  const s = (label || '').normalize('NFKC').toLowerCase();
  const out = [];
  let dash = false;
  for (const ch of s) {
    if ('_.'.includes(ch) || LETTER_OR_DIGIT.test(ch)) {
      out.push(ch);
      dash = false;
    } else if (!dash) {
      out.push('-');
      dash = true;
    }
  }
  const strip = (t) => t.replace(/^-+|-+$/g, '');
  const t = strip(out.join(''));
  return strip(Array.from(t).slice(0, 32).join(''));
}

/** `_shown`: a value for a message (80 characters at most). */
function shown(v) {
  let s;
  try {
    s = compact(v);
  } catch (e) {
    if (!(e instanceof KgError)) throw e;
    s = String(v);
  }
  const what = isList(v) ? '並び' : isDict(v) || isPlainObject(v) ? 'object' : '';
  const cps = Array.from(s);
  if (cps.length > 80) s = cps.slice(0, 77).join('') + '…';
  return trim(`${what} ${s}`);
}

// --- the canonical tree (`_normalize`) -------------------------------------------------------

/**
 * `_normalize`: raw JSON → [root, problems, unwritable, notes, node_lines, edge_lines].
 * root is the canonical tree (keys in order, defaults and empty fields dropped); the MDP 1.6
 * form is brought to the current one (notes say how). unwritable = why writing would lose
 * something (then nothing is written).
 */
function normalize(raw, spans = null, dups = []) {
  spans = spans || new Map();
  const probs = [];
  const unw = [];
  const notes = [];
  const nodeLines = new Map();
  const edgeLines = [];
  const bad = (code, msg, where = []) => {
    probs.push(P('error', code, msg, where));
    unw.push(msg);
  };

  let rootExtra = new Map();
  let g;
  if (isDict(raw) && isDict(pget(raw, 'graph'))) {
    g = raw.get('graph');
    for (const [k, v] of raw) if (k !== 'graph') rootExtra.set(k, v);
  } else if (isDict(raw) && isList(pget(raw, 'graphs')) && raw.get('graphs').length && isDict(raw.get('graphs')[0])) {
    g = raw.get('graphs')[0];
    for (const [k, v] of raw) if (k !== 'graphs') rootExtra.set(k, v);
    if (raw.get('graphs').length > 1) {
      bad('several-graphs', `知識グラフが ${raw.get('graphs').length} つある（1 つのファイルに 1 つ．初めの 1 つだけを読んだ）`);
    } else {
      notes.push('graphs の並びを graph にした');
    }
  } else if (isDict(raw) && (raw.has('nodes') || raw.has('edges'))) {
    g = raw;
    notes.push('グラフを graph の中に入れた');
  } else {
    bad('no-graph', 'グラフが無い（{"graph": {"nodes": {…}, "edges": […]}} の形）');
    return [null, probs, unw, notes, nodeLines, edgeLines];
  }

  const nodesRaw = mget(g, 'nodes');
  for (const [line, key, cid] of dups) {
    if (nodesRaw !== MISSING && cid === nodesRaw) {
      bad('dup-id', `同じ id のノードが 2 つある（${key}．後ろの物だけが読める）`, [['line', line], ['node', key]]);
    } else {
      bad('dup-key', `同じ欄が 2 回書かれている（${key}．後ろの物だけが読める）`, [['line', line]]);
    }
  }

  const gm0 = mget(g, 'metadata');
  if (gm0 !== MISSING && !isDict(gm0)) bad('not-object', 'グラフの metadata が object（{…}）でない');
  const gm = isDict(gm0) ? new Map(gm0) : new Map();
  const graphSkip = new Set(['label', 'type', 'directed', 'nodes', 'edges', 'metadata']);
  for (const k of ['description', 'lang']) { // the form before MDP 1.6
    if (g.has(k) && !gm.has(k) && isStr(g.get(k))) {
      gm.set(k, g.get(k));
      graphSkip.add(k);
      notes.push(`グラフの ${k} を metadata に移した`);
    }
  }
  let label = mget(g, 'label');
  if (label === MISSING) {
    for (const k of ['label', 'title']) {
      if (isStr(pget(gm, k))) {
        label = gm.get(k);
        gm.delete(k);
        notes.push(`metadata の ${k} をグラフの label にした`);
        break;
      }
    }
  }
  const ver = mget(gm, 'version');
  const newer = isInt(ver) && ver > VERSION;
  if (newer) bad('newer-version', `新しい版の形式（version ${num(ver)}）．このポータルでは書き換えない`);
  else if (!(isInt(ver) && ver === VERSION)) notes.push(`version を ${VERSION} にした`);
  const lang = isStr(pget(gm, 'lang')) ? gm.get('lang') : '';

  // nodes
  const legacyPos = new Map();
  const items = [];
  const nsp = nodesRaw !== MISSING && spans.has(nodesRaw) ? spans.get(nodesRaw) : new Map();
  let nodesOut = new Map();
  if (nodesRaw === MISSING || nodesRaw === null) {
    // nothing
  } else if (isDict(nodesRaw)) {
    for (const [k, v] of nodesRaw) items.push([k, v, isDict(nsp) && nsp.has(k) ? nsp.get(k) : null]);
  } else if (isList(nodesRaw)) {
    notes.push('ノードの並び（[…]）を id をキーにした object にした');
    const got = new Set();
    for (let i = 0; i < nodesRaw.length; i++) {
      const v = nodesRaw[i];
      const ln = isList(nsp) && i < nsp.length ? nsp[i] : null;
      const where = ln ? [['line', ln[0]]] : [];
      if (!isDict(v)) {
        bad('not-object', `ノードの並びの ${i + 1} 番目が object でない`, where);
        continue;
      }
      let nid = pget(v, 'id');
      if (isNum(nid)) nid = num(nid);
      if (!isStr(nid) || !nid) {
        bad('bad-id', `ノードの並びの ${i + 1} 番目に id が無い`, where);
        continue;
      }
      if (got.has(nid)) {
        bad('dup-id', `同じ id のノードが 2 つある（${nid}）`, [['node', nid], ...where]);
        continue;
      }
      got.add(nid);
      const n = new Map();
      for (const [k, x] of v) if (k !== 'id') n.set(k, x);
      items.push([nid, n, ln]);
    }
  } else {
    bad('not-object', 'nodes が object（{…}）でない');
    nodesOut = nodesRaw;
  }
  if (isDict(nodesOut)) {
    for (const [nid, n, ln] of items) {
      if (ln) nodeLines.set(nid, [ln[0], ln[1]]);
      nodesOut.set(nid, normNode(nid, n, legacyPos, probs, unw, notes, ln ? ln[0] : null));
    }
  }

  // edges
  const edgesRaw = mget(g, 'edges');
  let edgesOut = [];
  if (edgesRaw === MISSING || edgesRaw === null) {
    // nothing
  } else if (isList(edgesRaw)) {
    const esp = spans.has(edgesRaw) ? spans.get(edgesRaw) : [];
    for (let i = 0; i < edgesRaw.length; i++) {
      const ln = i < esp.length ? esp[i][0] : null;
      edgeLines.push(ln);
      edgesOut.push(normEdge(i, edgesRaw[i], probs, unw, notes, ln));
    }
  } else {
    bad('not-object', 'edges が並び（[…]）でない');
    edgesOut = edgesRaw;
  }

  // the graph's metadata
  const om = new Map([['version', newer ? ver : VERSION]]);
  for (const k of ['lang', 'description', 'imports', 'styles']) {
    const v = mget(gm, k);
    if (v !== MISSING && !empty(v)) om.set(k, v);
  }
  for (const [k, v] of gm) if (!GRAPH_META_HEAD.includes(k) && k !== 'views') om.set(k, v);
  const views = normViews(mget(gm, 'views'), legacyPos, lang, probs, unw, notes);
  if (!empty(views)) om.set('views', views);

  const out = new Map();
  if (label !== MISSING && !empty(label)) out.set('label', label);
  const t = mget(g, 'type');
  out.set('type', t === MISSING || empty(t) ? TYPE : t);
  const d = mget(g, 'directed');
  out.set('directed', d === MISSING || d === null ? true : d);
  out.set('nodes', nodesOut);
  out.set('edges', edgesOut);
  for (const [k, v] of g) if (!graphSkip.has(k)) out.set(k, v);
  out.set('metadata', om);
  const root = new Map(rootExtra);
  root.set('graph', out);
  return [root, probs, unw, notes, nodeLines, edgeLines];
}

/** `_norm_node` */
function normNode(nid, n, legacyPos, probs, unw, notes, line) {
  if (!isDict(n)) {
    const msg = `ノード ${nid} が object（{…}）でない`;
    probs.push(P('error', 'not-object', msg, [['node', nid], ['line', line]]));
    unw.push(msg);
    return n;
  }
  const m0 = mget(n, 'metadata');
  if (m0 !== MISSING && !isDict(m0)) {
    const msg = `ノード ${nid} の metadata が object（{…}）でない`;
    probs.push(P('error', 'not-object', msg, [['node', nid], ['line', line]]));
    unw.push(msg);
    return new Map(n);
  }
  const m = isDict(m0) ? new Map(m0) : new Map();
  const skip = new Set(['label', 'metadata']);
  let label = mget(n, 'label');
  if (label === MISSING && isStr(pget(m, 'label'))) {
    label = m.get('label');
    m.delete('label');
    notes.push('ノードの metadata の label を外に出した');
  }
  if (!m.has('kind')) {
    if (isStr(pget(m, 'type'))) {
      const v = m.get('type');
      m.delete('type');
      m.set('kind', v);
      notes.push('ノードの metadata の type を kind にした');
    } else if (isStr(pget(n, 'type'))) {
      m.set('kind', n.get('type'));
      skip.add('type');
      notes.push('ノードの type を metadata の kind にした');
    }
  }
  if (!m.has('content') && isStr(pget(m, 'description'))) {
    const v = m.get('description');
    m.delete('description');
    m.set('content', v);
    notes.push('ノードの description を content にした');
  }
  for (const k of ['content', 'sources']) {
    const v = pget(m, k);
    if (isStr(v)) {
      const ls = lines(v);
      while (ls.length && !trim(ls[ls.length - 1])) ls.pop();
      m.set(k, k === 'sources' ? ls.filter((x) => trim(x)) : ls);
      notes.push(`ノードの ${k} を行の並びにした（MDP 1.6 の形）`);
    } else if (isList(v) && v.some((x) => isStr(x) && NL_RE.test(x))) {
      m.set(k, v.flatMap((x) => (isStr(x) ? lines(x) : [x])));
      notes.push(`ノードの ${k} の改行を含む要素を行に分けた`);
    }
  }
  for (const k of ['tags', 'aliases']) {
    if (isStr(pget(m, k))) {
      const v = m.get(k);
      m.set(k, v ? [v] : []);
      notes.push(`ノードの ${k} を並びにした`);
    }
  }
  const x = mget(m, 'x');
  const y = mget(m, 'y');
  const pos = mget(m, 'position');
  if (isNum(x) && isNum(y)) {
    legacyPos.set(nid, [round(x), round(y)]);
    m.delete('x');
    m.delete('y');
    notes.push('ノードの位置（x，y）を見方に移した（MDP 1.6 の形）');
  } else if (isDict(pos) && isNum(pget(pos, 'x')) && isNum(pget(pos, 'y'))) {
    legacyPos.set(nid, [round(pos.get('x')), round(pos.get('y'))]);
    m.delete('position');
    notes.push('ノードの位置（position）を見方に移した');
  }

  const om = new Map();
  for (const k of NODE_META) {
    if (!m.has(k)) continue;
    const v = m.get(k);
    if (k === 'level') {
      if (isInt(v) && v >= 1) {
        if (v !== 1) om.set(k, v);
      } else if (v !== null) {
        om.set(k, v);
      }
    } else if (k === 'style' && isDict(v)) {
      const s = normStyle(v);
      if (s.size) om.set(k, s);
    } else if (!empty(v)) {
      om.set(k, v);
    }
  }
  for (const [k, v] of m) if (!NODE_META.includes(k)) om.set(k, v);
  const out = new Map();
  if (label !== MISSING && !empty(label)) out.set('label', label);
  for (const [k, v] of n) if (!skip.has(k)) out.set(k, v);
  if (om.size) out.set('metadata', om);
  return out;
}

/**
 * `_norm_style`: a node's look in the canonical form — color, shape, border, then other fields.
 * The defaults (shape box, border solid) and empty fields are not written (an unreadable value is
 * kept, and the check reports it).
 */
function normStyle(v) {
  const out = new Map();
  for (const k of STYLE_KEYS) {
    if (!v.has(k) || empty(v.get(k))) continue;
    const x = v.get(k);
    if ((k === 'shape' && x === DEFAULT_SHAPE) || (k === 'border' && x === DEFAULT_BORDER)) continue;
    out.set(k, x);
  }
  for (const [k, x] of v) if (!STYLE_KEYS.includes(k) && !empty(x)) out.set(k, x);
  return out;
}

/** `_norm_edge` */
function normEdge(i, e, probs, unw, notes, line) {
  if (!isDict(e)) {
    const msg = `関係の ${i + 1} 本目が object（{…}）でない`;
    probs.push(P('error', 'not-object', msg, [['edge', i], ['line', line]]));
    unw.push(msg);
    return e;
  }
  const m0 = mget(e, 'metadata');
  if (m0 !== MISSING && !isDict(m0)) {
    const msg = `関係の ${i + 1} 本目の metadata が object（{…}）でない`;
    probs.push(P('error', 'not-object', msg, [['edge', i], ['line', line]]));
    unw.push(msg);
    return new Map(e);
  }
  const m = isDict(m0) ? new Map(m0) : new Map();
  const skip = new Set(['source', 'target', 'relation', 'metadata']);
  let rel = mget(e, 'relation');
  if (rel === MISSING) {
    if (m.has('relation')) {
      rel = m.get('relation');
      m.delete('relation');
      notes.push('関係の metadata の relation を外に出した');
    } else if (isStr(pget(e, 'label'))) {
      rel = e.get('label');
      skip.add('label');
      notes.push('関係の label を relation にした');
    }
  }
  const d = mget(e, 'directed');
  if (d === false) {
    if (!m.has('head')) m.set('head', 'none');
    skip.add('directed');
    notes.push('関係の directed: false を矢じり none にした');
  } else if (d === true) {
    skip.add('directed');
    notes.push('関係の directed: true を落とした（既定）');
  }
  if (isStr(pget(m, 'tags'))) {
    const v = m.get('tags');
    m.set('tags', v ? [v] : []);
    notes.push('関係の tags を並びにした');
  }
  const out = new Map();
  for (const k of ['source', 'target']) if (e.has(k)) out.set(k, e.get(k));
  if (rel !== MISSING && !empty(rel)) out.set('relation', rel);
  for (const [k, v] of e) if (!skip.has(k)) out.set(k, v);
  const om = new Map();
  for (const k of EDGE_META) {
    if (!m.has(k) || empty(m.get(k))) continue;
    if ((k === 'line' && m.get(k) === DEFAULT_LINE) || (k === 'head' && m.get(k) === DEFAULT_HEAD)) continue;
    om.set(k, m.get(k));
  }
  for (const [k, v] of m) if (!EDGE_META.includes(k)) om.set(k, v);
  if (om.size) out.set('metadata', om);
  return out;
}

/** `_norm_views` */
function normViews(v0, legacyPos, lang, probs, unw, notes) {
  let views;
  if (v0 === MISSING || v0 === null) {
    views = new Map();
  } else if (isDict(v0)) {
    views = new Map();
    for (const [name, view] of v0) views.set(name, normView(view));
  } else {
    if (legacyPos.size) {
      const msg = 'metadata の views が object でない（ノードの位置を移せない）';
      probs.push(P('error', 'not-object', msg));
      unw.push(msg);
    }
    return v0;
  }
  if (legacyPos.size) {
    const name = !lang || lang.toLowerCase().startsWith('ja') ? DEFAULT_VIEW_JA : DEFAULT_VIEW;
    let view = pget(views, name);
    if (view === null) {
      view = new Map();
      views.set(name, view);
    }
    if (!isDict(view) || !isDict(view.has('positions') ? view.get('positions') : new Map())) {
      const msg = `見方 ${name} が読めない（ノードの位置を移せない）`;
      probs.push(P('error', 'not-object', msg));
      unw.push(msg);
      return views;
    }
    let pos = view.has('positions') ? view.get('positions') : null;
    view.delete('positions');
    if (!pyTruthy(pos)) pos = new Map();
    for (const [nid, xy] of legacyPos) if (!pos.has(nid)) pos.set(nid, xy);
    view.set('positions', pos);
  }
  return views;
}

/** `_norm_settings`: level, open, filter, the other fields; an empty open or filter is not written. */
function normSettings(s) {
  if (!isDict(s)) return s;
  const out = new Map();
  for (const k of VIEW_SETTINGS) if (s.has(k) && !empty(s.get(k))) out.set(k, s.get(k));
  for (const [k, v] of s) if (!VIEW_SETTINGS.includes(k)) out.set(k, v);
  return out;
}

/** `_norm_view` */
function normView(view) {
  if (!isDict(view)) return view;
  const out = new Map();
  const s = normSettings(mget(view, 'settings'));
  if (s !== MISSING && !empty(s)) out.set('settings', s);
  for (const [k, v] of view) if (k !== 'settings' && k !== 'positions') out.set(k, v);
  const p = mget(view, 'positions');
  if (isDict(p)) {
    const pp = new Map();
    for (const [nid, xy] of p) {
      if (isList(xy) && xy.length === 2 && isNum(xy[0]) && isNum(xy[1])) pp.set(nid, [round(xy[0]), round(xy[1])]);
      else if (isDict(xy) && isNum(pget(xy, 'x')) && isNum(pget(xy, 'y'))) pp.set(nid, [round(xy.get('x')), round(xy.get('y'))]);
      else pp.set(nid, xy);
    }
    if (pp.size) out.set('positions', pp);
  } else if (p !== MISSING && p !== null) {
    out.set('positions', p);
  }
  return out;
}

// --- reading a file ------------------------------------------------------------------------------

/** The offset of the first byte that is not well-formed UTF-8 (Python's UnicodeDecodeError.start), or -1. */
function utf8Error(b) {
  const n = b.length;
  let i = 0;
  while (i < n) {
    const c = b[i];
    if (c < 0x80) {
      i += 1;
      continue;
    }
    let need;
    let lo = 0x80;
    let hi = 0xbf;
    if (c >= 0xc2 && c <= 0xdf) need = 1;
    else if (c === 0xe0) { need = 2; lo = 0xa0; }
    else if ((c >= 0xe1 && c <= 0xec) || c === 0xee || c === 0xef) need = 2;
    else if (c === 0xed) { need = 2; hi = 0x9f; }
    else if (c === 0xf0) { need = 3; lo = 0x90; }
    else if (c >= 0xf1 && c <= 0xf3) need = 3;
    else if (c === 0xf4) { need = 3; hi = 0x8f; }
    else return i;
    for (let k = 1; k <= need; k++) {
      if (i + k >= n) return i;
      const x = b[i + k];
      if (k === 1 ? x < lo || x > hi : x < 0x80 || x > 0xbf) return i;
    }
    i += need + 1;
  }
  return -1;
}

function badDoc(p) {
  return { root: null, problems: [p], unwritable: [p.msg], notes: [], canonical: false, layout: [], node_lines: new Map(), edge_lines: [] };
}

/**
 * `load`: the file's text (a string, or bytes: Buffer / Uint8Array / ArrayBuffer) → doc =
 * {root, problems, unwritable, notes, canonical, layout, node_lines, edge_lines}. root null =
 * not readable as a knowledge graph (problems say why); a non-empty unwritable = writing would
 * lose something, so nothing is written (apply refuses too).
 */
function load(text) {
  if (text instanceof ArrayBuffer) text = new Uint8Array(text);
  if (text instanceof Uint8Array) {
    const at = utf8Error(text);
    if (at >= 0) return badDoc(P('error', 'json', `UTF-8 として読めない（${at + 1} バイト目）`));
    text = Buffer.from(text.buffer, text.byteOffset, text.byteLength).toString('utf8'); // keeps a BOM
  }
  const bom = text.startsWith('﻿');
  const t = bom ? text.slice(1) : text;
  let raw;
  let dups;
  let spans;
  try {
    [raw, dups, spans] = parseJson(t);
  } catch (e) {
    if (e instanceof JsonSyntaxError) return badDoc(P('error', 'json', `JSON として読めない: ${e.msg}`, [['line', e.line], ['col', e.col]]));
    throw e;
  }
  const [root, probs, unw, notes0, nodeLines, edgeLines] = normalize(raw, spans, dups);
  const notes = uniq(notes0);
  let canonical = false;
  const reasons = [];
  if (root !== null) {
    const out = dump(root);
    canonical = !bom && t === out;
    if (!canonical) {
      if (bom) reasons.push('先頭に BOM がある');
      if (t.includes('\r')) reasons.push('改行が CRLF');
      if (!notes.length && t.replace(NL_G, '\n') !== out) reasons.push(LAYOUT_REASON);
    }
  }
  return {
    root, problems: probs, unwritable: unw, notes, canonical, layout: reasons, node_lines: nodeLines, edge_lines: edgeLines,
  };
}

/** `unreadable`: the doc of a file whose content could not be read (msg says why). */
function unreadable(msg) {
  return badDoc(P('error', 'json', msg));
}

/** `canonical_text`: the text in the canonical layout (KgError "unwritable" when it cannot be written). */
function canonicalText(text) {
  const doc = load(text);
  if (doc.root === null || doc.unwritable.length) {
    throw new KgError(doc.unwritable.join('；') || '知識グラフとして読めない', 'unwritable');
  }
  return dump(doc.root);
}

/** `new_graph`: the text of an empty knowledge graph. */
function newGraph(label = '', description = '', lang = 'ja') {
  const raw = new Map([['graph', new Map([
    ['label', label], ['nodes', new Map()], ['edges', []],
    ['metadata', new Map([['lang', lang], ['description', description]])],
  ])]]);
  return dump(normalize(raw)[0]);
}

function graphOf(root) {
  return isDict(root) && isDict(pget(root, 'graph')) ? root.get('graph') : new Map();
}

function metaOf(o) {
  const m = isDict(o) ? pget(o, 'metadata') : null;
  return isDict(m) ? m : new Map();
}

/** `_s` */
const s_ = (v) => (isStr(v) ? v : '');

/** `_strs` */
function strs(v) {
  if (!isList(v)) return [];
  return v.map((x) => (isStr(x) ? x : compact(x)));
}

/** `nodes_of`: the nodes in written order (values readable; an unreadable level is 1). */
function nodesOf(root) {
  root = asTree(root);
  const nodes = pget(graphOf(root), 'nodes');
  const out = [];
  if (!isDict(nodes)) return out;
  for (const [nid, n] of nodes) {
    const m = metaOf(n);
    const lv = m.has('level') ? m.get('level') : 1;
    const label = isDict(n) ? pget(n, 'label') : null;
    out.push({
      id: nid,
      label: isStr(label) && label ? label : nid,
      kind: s_(pget(m, 'kind')),
      level: isInt(lv) && lv >= 1 ? lv : 1,
      group: s_(pget(m, 'group')),
      summary: s_(pget(m, 'summary')),
      origin: s_(pget(m, 'origin')),
      tags: strs(pget(m, 'tags')),
      style: styleOf(pget(m, 'style')),
      sources: strs(pget(m, 'sources')),
      aliases: strs(pget(m, 'aliases')),
      content: strs(pget(m, 'content')),
      urls: strs(pget(m, 'urls')),
    });
  }
  return out;
}

/** `style_of`: a node's look in readable form (an unreadable value gives the default; no colour = ""). */
function styleOf(v) {
  const m = isDict(v) ? v : isPlainObject(v) ? fromPlain(v) : new Map();
  const c = pget(m, 'color');
  const s = pget(m, 'shape');
  const b = pget(m, 'border');
  return {
    color: COLORS.includes(c) ? c : '',
    shape: SHAPES.includes(s) ? s : DEFAULT_SHAPE,
    border: LINES.includes(b) ? b : DEFAULT_BORDER,
  };
}

/**
 * `groups_of`: the frames (`group`) — node → its frame's node, a Map in the nodes' order. Left out:
 * a node without one, one naming itself or a node not in the graph, and the nodes ON a cycle (the
 * check reports it). A node that only leads INTO a cycle (a → b → c → b) keeps its frame: only b and
 * c go, as the check's group-cycle has it.
 */
function groupsOf(root) {
  root = asTree(root);
  const n0 = pget(graphOf(root), 'nodes');
  const nodes = isDict(n0) ? n0 : new Map();
  const raw = new Map();
  for (const [nid, n] of nodes) {
    const gv = pget(metaOf(n), 'group');
    if (isStr(gv) && gv !== nid && nodes.has(gv)) raw.set(nid, gv);
  }
  const out = new Map();
  for (const [nid, gv] of raw) {
    const seen = new Set([nid]);
    let x = gv;
    while (raw.has(x) && !seen.has(x)) {
      seen.add(x);
      x = raw.get(x);
    }
    if (x !== nid) out.set(nid, gv);
  }
  return out;
}

/** `frame_parents`: each shown node → the nearest shown frame (following group; a hidden frame passes on to the one above it). A Map. */
function frameParents(root, shownIds) {
  const gof = groupsOf(root);
  const vis = new Set(shownIds);
  const out = new Map();
  for (const nid of vis) {
    let x = gof.has(nid) ? gof.get(nid) : null;
    while (x !== null && !vis.has(x)) x = gof.has(x) ? gof.get(x) : null;
    if (x !== null) out.set(nid, x);
  }
  return out;
}

/** `edges_of`: the relations in written order (i = the place in the file; line and head readable). */
function edgesOf(root) {
  root = asTree(root);
  const edges = pget(graphOf(root), 'edges');
  const out = [];
  if (!isList(edges)) return out;
  edges.forEach((e, i) => {
    if (!isDict(e)) return;
    const m = metaOf(e);
    const line = pget(m, 'line');
    const head = pget(m, 'head');
    out.push({
      i,
      source: s_(pget(e, 'source')),
      target: s_(pget(e, 'target')),
      relation: s_(pget(e, 'relation')),
      line: LINES.includes(line) ? line : DEFAULT_LINE,
      head: HEADS.includes(head) ? head : DEFAULT_HEAD,
      origin: s_(pget(m, 'origin')),
      tags: strs(pget(m, 'tags')),
      note: s_(pget(m, 'note')),
    });
  });
  return out;
}

/** `_links`: [nodes, by id, adjacency id → [[other, edge, "out"|"in"]], relations with both ends]. */
function links(root) {
  const ns = nodesOf(root);
  const by = new Map(ns.map((n) => [n.id, n]));
  const adj = new Map(ns.map((n) => [n.id, []]));
  const good = [];
  for (const e of edgesOf(root)) {
    const s = e.source;
    const t = e.target;
    if (by.has(s) && by.has(t)) {
      good.push(e);
      adj.get(s).push([t, e, 'out']);
      if (t !== s) adj.get(t).push([s, e, 'in']);
    }
  }
  return [ns, by, adj, good];
}

/** `node_hash`: the sha256 of a node's block ('' when there is none). */
function nodeHash(root, nid) {
  root = asTree(root);
  const nodes = pget(graphOf(root), 'nodes');
  if (!isDict(nodes) || !nodes.has(nid)) return '';
  return crypto.createHash('sha256').update(compact([nid, nodes.get(nid)]), 'utf8').digest('hex');
}

/** `resolve`: an id or a former id (aliases) → the id now (null if none). */
function resolve(root, ref) {
  root = asTree(root);
  const nodes = pget(graphOf(root), 'nodes');
  if (!isDict(nodes)) return null;
  if (nodes.has(ref)) return ref;
  for (const n of nodesOf(root)) if (n.aliases.includes(ref)) return n.id;
  return null;
}

// --- checks (§2.7) -------------------------------------------------------------------------------

/** `check`: errors, then warnings, then notices. */
function check(doc) {
  const probs = [...(doc.problems || [])];
  const root = doc.root === undefined ? null : asTree(doc.root);
  if (root === null) return probs;
  const g = graphOf(root);
  const nodes = isDict(pget(g, 'nodes')) ? g.get('nodes') : new Map();
  const edges = isList(pget(g, 'edges')) ? g.get('edges') : [];
  const gm = metaOf(g);
  const nl = pyTruthy(doc.node_lines) ? doc.node_lines : new Map();
  const el = pyTruthy(doc.edge_lines) ? doc.edge_lines : [];
  const add = (level, code, msg, where = []) => probs.push(P(level, code, msg, where));
  const nline = (nid) => {
    const v = oget(nl, nid);
    return pyTruthy(v) ? v[0] : null;
  };
  const eline = (i) => (i < el.length ? el[i] : null);

  const imports = isDict(pget(gm, 'imports')) ? gm.get('imports') : new Map();
  if (g.has('label') && !isStr(g.get('label'))) add('error', 'bad-value', 'グラフの label が字でない');
  if (pget(g, 'directed') === false) {
    add('warn', 'graph-undirected', 'グラフの directed が false（知識グラフは有向グラフ．向きの無い関係は，矢じりを 両端 か 無し にして書く）');
  } else if (typeof pget(g, 'directed') !== 'boolean') {
    add('error', 'bad-value', 'グラフの directed が true でも false でもない');
  }
  for (const k of ['lang', 'description']) {
    if (gm.has(k) && !isStr(gm.get(k))) add('error', 'bad-value', `グラフの ${k} が字でない`);
  }
  if (gm.has('imports') && !(isDict(gm.get('imports')) && [...gm.get('imports').values()].every(isStr))) {
    add('error', 'bad-value', 'metadata の imports が {短い名前: 知識グラフの道} の形でない');
  }
  let out = [...g.keys()].filter((k) => !GRAPH_JGF.includes(k));
  if (out.length) add('warn', 'outside-metadata', `グラフに metadata の外の欄がある（${out.join('，')}．足す欄は metadata の中に書く）`);

  const aliasOwner = new Map();
  for (const [nid, n] of nodes) {
    const line = nline(nid);
    const where = [['node', nid], ['line', line]];
    const why = idProblem(nid);
    if (why === 'numeric') add('error', 'bad-id', `ノードの id ${nid} が数字だけ（数字だけの id は使えない）`, where);
    else if (why === 'chars') add('error', 'bad-id', `ノードの id ${nid} に使えない字がある（字，数字，_ . - だけ）`, where);
    else if (why === 'empty') add('error', 'bad-id', 'id が空のノードがある', where);
    if (!isDict(n)) continue;
    const m = metaOf(n);
    if (n.has('label') && !isStr(n.get('label'))) add('error', 'bad-value', `ノード ${nid} の label が字でない`, where);
    out = [...n.keys()].filter((k) => !NODE_JGF.includes(k));
    if (out.length) add('warn', 'outside-metadata', `ノード ${nid} に metadata の外の欄がある（${out.join('，')}．足す欄は metadata の中に書く）`, where);
    const lv = m.has('level') ? m.get('level') : 1;
    if (!(isInt(lv) && lv >= 1)) add('error', 'bad-value', `ノード ${nid} の level が 1 以上の整数でない（${shown(lv)}）`, where);
    for (const k of NODE_TEXT) {
      if (m.has(k) && !isStr(m.get(k))) add('error', 'bad-value', `ノード ${nid} の ${k} が字でない（${shown(m.get(k))}）`, where);
    }
    for (const k of NODE_LISTS) {
      if (m.has(k) && !(isList(m.get(k)) && m.get(k).every(isStr))) add('error', 'bad-value', `ノード ${nid} の ${k} が字の並びでない`, where);
    }
    if (m.has('style')) {
      const sv = m.get('style');
      if (!isDict(sv)) {
        add('error', 'bad-value', `ノード ${nid} の style が object（{…}）でない`, where);
      } else {
        for (const [k, allowed] of [['color', COLORS], ['shape', SHAPES], ['border', LINES]]) {
          if (sv.has(k) && !allowed.includes(sv.get(k))) {
            add('error', 'bad-value', `ノード ${nid} の style の ${k} が決まった値でない（${shown(sv.get(k))}．${allowed.join('，')} のどれか）`, where);
          }
        }
      }
    }
    for (const a of strs(pget(m, 'aliases'))) {
      if (nodes.has(a) && a !== nid) {
        add('warn', 'alias-clash', `ノード ${nid} の前の id ${a} が，ほかのノードの id と重なる`, where);
      } else if ((aliasOwner.has(a) ? aliasOwner.get(a) : nid) !== nid) {
        add('warn', 'alias-clash', `前の id ${a} が，ノード ${aliasOwner.get(a)} と ${nid} の両方にある`, where);
      }
      if (!aliasOwner.has(a)) aliasOwner.set(a, nid);
    }
    if (!s_(pget(m, 'summary'))) add('warn', 'no-summary', `ノード ${nid} に summary（1 行の要約）が無い`, where);
    const origin = s_(pget(m, 'origin'));
    if (origin && !ORIGINS.includes(origin)) add('warn', 'origin-value', `ノード ${nid} の由来（origin）が 既存 か 独自 でない（${origin}）`, where);
    if (origin === '既存' && !strs(pget(m, 'sources')).length) add('warn', 'origin-no-source', `ノード ${nid} の由来が既存なのに出典（sources）が無い`, where);
    const us = pget(m, 'urls');
    if (isList(us)) {
      for (const x of us) {
        if (isStr(x) && !urlKind(urlParts(x)[1])) add('warn', 'bad-url', `ノード ${nid} の urls の「${x}」が URL の形でない（${URL_FORMS}）`, where);
      }
    }
  }

  // frames (`group`, §2.3): the id of a node of this graph; naming itself or going round is an error.
  const groupOf = new Map();
  for (const [nid, n] of nodes) {
    const m = metaOf(n);
    if (!m.has('group')) continue;
    const gv = m.get('group');
    const where = [['node', nid], ['line', nline(nid)]];
    if (!isStr(gv)) {
      add('error', 'bad-value', `ノード ${nid} の group が字でない（${shown(gv)}）`, where);
    } else if (gv === nid) {
      add('error', 'group-self', `ノード ${nid} の group が自分自身（group には枠になるほかのノードの id を書く）`, where);
    } else if (!nodes.has(gv)) {
      const hint = aliasOwner.has(gv) ? `（ノード ${aliasOwner.get(gv)} の前の id）` : '';
      add('error', 'group-unknown', `ノード ${nid} の group の ${gv} というノードが無い${hint}`, where);
    } else {
      groupOf.set(nid, gv);
    }
  }
  const toldLoop = new Set();
  for (const nid of nodes.keys()) {
    if (!groupOf.has(nid) || toldLoop.has(nid)) continue;
    const path = [nid];
    const seenG = new Set([nid]);
    let x = groupOf.get(nid);
    while (groupOf.has(x) && !seenG.has(x)) {
      seenG.add(x);
      path.push(x);
      x = groupOf.get(x);
    }
    if (x === nid) {
      for (const p of path) toldLoop.add(p);
      add('error', 'group-cycle', `枠（group）がめぐっている（${[...path, nid].join(' → ')}）`, [['node', nid], ['line', nline(nid)]]);
    }
  }
  for (const nid of toldLoop) groupOf.delete(nid);

  const good = []; // [i, source, target, relation]
  const seen = new Map(); // JSON [s, t, rel] → i
  const tkey = (...a) => JSON.stringify(a);
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (!isDict(e)) continue;
    const line = eline(i);
    const where = [['edge', i], ['line', line]];
    const s = mget(e, 'source');
    const t = mget(e, 'target');
    const name = `${s_(s) || '?'} → ${s_(t) || '?'}`;
    let ok = true;
    for (const [end, v] of [['source', s], ['target', t]]) {
      if (v === MISSING || v === null || v === '') {
        add('error', 'edge-no-end', `関係の ${i + 1} 本目に ${end} が無い`, where);
        ok = false;
      } else if (!isStr(v)) {
        add('error', 'bad-value', `関係の ${i + 1} 本目の ${end} が字でない`, where);
        ok = false;
      } else if (!nodes.has(v)) {
        const at = v.indexOf(':');
        if (at >= 0 && imports.has(v.slice(0, at))) { // a node of another knowledge graph (read at stage 4)
          ok = false;
          continue;
        }
        const hint = aliasOwner.has(v) ? `（ノード ${aliasOwner.get(v)} の前の id）` : '';
        add('error', 'unknown-node', `関係 ${name} の ${v} というノードが無い${hint}`, where);
        ok = false;
      }
    }
    let rel = e.has('relation') ? e.get('relation') : '';
    if (!isStr(rel)) {
      add('error', 'bad-value', `関係 ${name} の relation が字でない`, where);
      rel = '';
    }
    const m = metaOf(e);
    if (m.has('line') && !LINES.includes(m.get('line'))) {
      add('error', 'bad-value', `関係 ${name} の line が決まった値でない（${shown(m.get('line'))}．solid，dashed，dotted，thick のどれか）`, where);
    }
    if (m.has('head') && !HEADS.includes(m.get('head'))) {
      add('error', 'bad-value', `関係 ${name} の head が決まった値でない（${shown(m.get('head'))}．end，both，none のどれか）`, where);
    }
    for (const k of ['origin', 'note']) {
      if (m.has(k) && !isStr(m.get(k))) add('error', 'bad-value', `関係 ${name} の ${k} が字でない`, where);
    }
    if (m.has('tags') && !(isList(m.get('tags')) && m.get('tags').every(isStr))) add('error', 'bad-value', `関係 ${name} の tags が字の並びでない`, where);
    const origin = s_(pget(m, 'origin'));
    if (origin && !ORIGINS.includes(origin)) add('warn', 'origin-value', `関係 ${name} の由来（origin）が 既存 か 独自 でない（${origin}）`, where);
    out = [...e.keys()].filter((k) => !EDGE_JGF.includes(k));
    if (out.length) add('warn', 'outside-metadata', `関係 ${name} に metadata の外の欄がある（${out.join('，')}．足す欄は metadata の中に書く）`, where);
    if (!ok) continue;
    good.push([i, s, t, rel]);
    if (!rel) add('warn', 'no-relation', `関係 ${name} に名前（relation）が無い`, where);
    if (s === t) add('warn', 'self-loop', `ノード ${s} からそれ自身への関係がある`, where);
    if (seen.has(tkey(s, t, rel))) add('warn', 'dup-edge', `同じ関係が 2 本ある（${name}${rel ? '，' + rel : ''}）`, where);
    else seen.set(tkey(s, t, rel), i);
  }

  for (const p of relationProblems(good.filter((x) => x[3]).map((x) => x[3]))) probs.push(p);

  const told = new Set();
  for (const [i, s, t, rel] of good) {
    const back = tkey(t, s, rel);
    if (s !== t && seen.has(back) && !told.has(back) && seen.get(back) < i) {
      told.add(tkey(s, t, rel));
      add('info', 'both-directions', `同じ名前の関係が両向きにある（${t} ⇄ ${s}${rel ? '，' + rel : ''}）．向きの無い関係なら，1 本にして矢じりを 両端 か 無し に`,
        [['edge', i], ['line', eline(i)]]);
    }
  }

  const adj = new Map([...nodes.keys()].map((nid) => [nid, new Set()]));
  for (const [, s, t] of good) {
    adj.get(s).add(t);
    adj.get(t).add(s);
  }
  for (const [x, gv] of groupOf) { // a node in a frame is linked to the frame's node (§2.3)
    adj.get(x).add(gv);
    adj.get(gv).add(x);
  }
  const level = new Map(nodesOf(root).map((n) => [n.id, n.level]));
  const comp = new Map();
  const top = [];
  for (const nid of nodes.keys()) {
    if (comp.has(nid)) continue;
    const c = top.length;
    const stack = [nid];
    comp.set(nid, c);
    let has = false;
    while (stack.length) {
      const x = stack.pop();
      has = has || (level.has(x) ? level.get(x) : 1) === 1;
      for (const y of adj.get(x)) {
        if (!comp.has(y)) {
          comp.set(y, c);
          stack.push(y);
        }
      }
    }
    top.push(has);
  }
  for (const nid of nodes.keys()) {
    if (!adj.get(nid).size) {
      add('warn', 'isolated', `ノード ${nid} はどのノードとも関係が無い`, [['node', nid], ['line', nline(nid)]]);
    } else if (!top[comp.get(nid)]) {
      add('warn', 'unreachable-top', `ノード ${nid} は，一番上の階層のノードから関係をたどっても届かない（階層 ${pyIntStr(level.get(nid))} を選ばないと図に出ない）`,
        [['node', nid], ['line', nline(nid)]]);
    }
  }
  for (const [a, b, ev] of upperUnlinked([...nodes.keys()], level, good, groupOf)) {
    const listed = ev.slice(0, 3).map(([s, t]) => `${s} → ${t}`).join('，') + (ev.length > 3 ? ` ほか ${ev.length - 3}` : '');
    add('warn', 'upper-unlinked', `階層 ${pyIntStr(level.get(a))} のノード ${a} と ${b} の間に関係が無い（下の階層では関係が ${ev.length} 本ある：${listed}）．上の階層どうしにも関係を結ぶ`,
      [['node', a], ['line', nline(a)]]);
  }

  const views = pget(gm, 'views');
  if (gm.has('views') && !isDict(views)) add('error', 'bad-value', 'metadata の views が object でない');
  for (const [name, view] of isDict(views) ? views : []) {
    if (!isDict(view)) {
      add('error', 'bad-value', `見方 ${name} が object でない`);
      continue;
    }
    let st = view.has('settings') ? view.get('settings') : new Map();
    if (!isDict(st)) {
      add('error', 'bad-value', `見方 ${name} の settings が object でない`);
      st = new Map();
    }
    if (st.has('level') && !(isInt(st.get('level')) && st.get('level') >= 1)) {
      add('error', 'bad-value', `見方 ${name} の level が 1 以上の整数でない（${shown(st.get('level'))}）`);
    }
    if (st.has('open') && !(isList(st.get('open')) && st.get('open').every(isStr))) add('error', 'bad-value', `見方 ${name} の open が字の並びでない`);
    const opened = isList(pget(st, 'open')) ? st.get('open') : [];
    let lost = opened.filter((k) => isStr(k) && !nodes.has(k));
    if (lost.length) {
      const more = lost.length > 5 ? ` ほか ${lost.length - 5}` : '';
      add('warn', 'unknown-view-node', `見方 ${name} で，無いノードが開いてある（${lost.slice(0, 5).join('，')}${more}）`);
    }
    const pos = view.has('positions') ? view.get('positions') : new Map();
    if (!isDict(pos)) {
      add('error', 'bad-value', `見方 ${name} の positions が object でない`);
      continue;
    }
    const badPos = [...pos].filter(([, xy]) => !(isList(xy) && xy.length === 2 && xy.every(isNum))).map(([k]) => k);
    if (badPos.length) add('error', 'bad-value', `見方 ${name} の位置が [x, y] の形でない（${badPos.slice(0, 5).join('，')}）`);
    lost = [...pos.keys()].filter((k) => !nodes.has(k));
    if (lost.length) {
      const more = lost.length > 5 ? ` ほか ${lost.length - 5}` : '';
      add('warn', 'unknown-view-node', `見方 ${name} に，無いノードの位置がある（${lost.slice(0, 5).join('，')}${more}）`);
    }
  }

  if (!pyTruthy(doc.canonical) && !pyTruthy(doc.unwritable)) {
    const notes = uniq(doc.notes || []);
    const layout = doc.layout || [];
    if (notes.length) {
      add('warn', 'layout', '決まった形と違う所がある（' + notes.concat(layout).join('，') + '）．並べ直すだけのコミットで，今の形と決まった並べ方になる');
    } else {
      add('warn', 'layout', '決まった並べ方から外れている（' + layout.join('，') + '）．並べ直すだけのコミットを勧める');
    }
  }
  const rank = (p) => (LEVEL_RANK.has(p.level) ? LEVEL_RANK.get(p.level) : 3);
  return probs.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
}

/**
 * `_upper_unlinked`: pairs of upper nodes with no relation between them although the lower levels have
 * one (§2.5; the author 2026-12-24: 「上位階層で関係が見えないのが問題である．下位階層では関係がある．上位は
 * 上位で関係を結んでおくべき」). A node's uppers = the shallower nodes reached by climbing the levels through
 * relations or frames (group). For each relation s → t, the uppers of one level (s and t themselves
 * included; the pair (s, t) itself not) with neither a relation nor a frame between them get s → t as
 * evidence. In the file's relation order (a pair in the nodes' order): [[a, b, [[s, t], …]], …].
 */
function upperUnlinked(order, level, good, groupOf) {
  const idx = new Map(order.map((nid, k) => [nid, k]));
  const near = new Map(order.map((nid) => [nid, new Set()]));
  const ordered = (x, y) => (idx.get(x) < idx.get(y) ? [x, y] : [y, x]);
  const pairKey = (x, y) => JSON.stringify(ordered(x, y));
  const direct = new Set();
  for (const [, s, t] of good) {
    if (s !== t) {
      near.get(s).add(t);
      near.get(t).add(s);
      direct.add(pairKey(s, t));
    }
  }
  for (const [x, gv] of groupOf) {
    near.get(x).add(gv);
    near.get(gv).add(x);
    direct.add(pairKey(x, gv));
  }
  const byLevel = (a, b) => level.get(a) - level.get(b) || idx.get(a) - idx.get(b);
  const up = new Map();
  for (const x of [...order].sort(byLevel)) {
    const got = new Set();
    for (const y of near.get(x)) {
      if (level.get(y) < level.get(x)) {
        got.add(y);
        for (const z of up.get(y)) got.add(z);
      }
    }
    up.set(x, got);
  }
  const found = new Map(); // pair key → [a, b, evidence]
  for (const [, s, t] of good) {
    if (s === t) continue;
    const ups = [...new Set([s, ...up.get(s)])].sort(byLevel);
    const upt = [...new Set([t, ...up.get(t)])].sort(byLevel);
    for (const a of ups) {
      for (const b of upt) {
        if (a === b || level.get(a) !== level.get(b) || (a === s && b === t)) continue;
        const key = pairKey(a, b);
        if (direct.has(key)) continue;
        if (!found.has(key)) found.set(key, [...ordered(a, b), []]);
        const ev = found.get(key)[2];
        if (!ev.some(([x, y]) => x === s && y === t)) ev.push([s, t]);
      }
    }
  }
  return [...found.values()];
}

/** `relation_problems`: variants of a relation name (width, spaces, case only; one inside the other). */
function relationProblems(names) {
  const order = uniq(names);
  const out = [];
  const groups = new Map();
  for (const r of order) {
    const k = relKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  for (const rs of groups.values()) {
    if (rs.length > 1) {
      out.push(P('warn', 'relation-variant', '関係の名前が揺れている（' + rs.join('，') + '．字の幅，空白，大文字と小文字だけが違う）', [['names', rs]]));
    }
  }
  const keys = [...groups.keys()];
  for (const a of keys) {
    for (const b of keys) {
      if (a !== b && cpLen(a) >= 2 && pyIn(a, b)) {
        const x = groups.get(a)[0];
        const y = groups.get(b)[0];
        out.push(P('warn', 'relation-contains', `関係の名前の一方が他方を含む（${x}，${y}．同じ意味なら，どちらかにそろえる）`, [['names', [x, y]]]));
      }
    }
  }
  return out;
}

/** `relation_stats`: the relation names used (most first; first seen first on a tie) and the arrow most used with each. */
function relationStats(root) {
  root = asTree(root);
  const stats = new Map();
  let unnamed = 0;
  for (const e of edgesOf(root)) {
    const r = e.relation;
    if (!r) {
      unnamed += 1;
      continue;
    }
    if (!stats.has(r)) stats.set(r, { name: r, count: 0, arrows: new Map() });
    const st = stats.get(r);
    st.count += 1;
    const a = `${e.line} ${e.head}`; // both are fixed words without a space
    st.arrows.set(a, (st.arrows.has(a) ? st.arrows.get(a) : 0) + 1);
  }
  const names = [];
  for (const st of [...stats.values()].sort((x, y) => y.count - x.count)) { // sort is stable
    let best = null;
    let most = -1;
    for (const [a, c] of st.arrows) if (c > most) [best, most] = [a, c]; // the first of the most
    const [line, head] = best.split(' ');
    names.push({ name: st.name, count: st.count, line, head });
  }
  return { names, unnamed };
}

/** `suggest_relations`: relation names to offer: this graph's (most used first), then other graphs'. */
function suggestRelations(root, prefix = '', others = null, limit = 12) {
  root = asTree(root);
  const key = relKey(prefix || '');
  const out = [];
  const got = new Set();
  for (const [src, items] of [['this', relationStats(root).names], ['other', pyTruthy(others) ? others : []]]) {
    for (const st of items) {
      const name0 = oget(st, 'name');
      const name = pyTruthy(name0) ? name0 : '';
      if (!name || got.has(name) || (key && !pyIn(key, relKey(name)))) continue;
      got.add(name);
      out.push({
        name, count: oget(st, 'count', 0), line: oget(st, 'line', DEFAULT_LINE), head: oget(st, 'head', DEFAULT_HEAD), from: src,
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

// --- operations (kg_edit) ------------------------------------------------------------------------

/** `_text`: an operation's value (a string or a number); objects and lists are refused. */
function text(v, what) {
  if (v === null || v === undefined) return '';
  if (isStr(v)) return v;
  if (isNum(v)) return num(v);
  throw new KgError(`${what} は字で書く（${shown(v)} が来た）`, 'bad-value');
}

function levelArg(v) {
  if (v === null || v === '') return null;
  if (isStr(v) && DIGITS_RE.test(trim(v))) v = Number(trim(v));
  if (isInt(v) && v >= 1) return v;
  throw new KgError(`level は 1 以上の整数（${shown(v)} が来た）`, 'bad-value');
}

function listArg(v, what) {
  if (v === null) return [];
  if (isStr(v)) return trim(v) ? [oneLine(v)] : [];
  if (isList(v)) return v.map((y) => oneLine(text(y, `${what} の要素`))).filter((x) => x);
  throw new KgError(`${what} は字の並び（${shown(v)} が来た）`, 'bad-value');
}

function sourcesArg(v) {
  if (isStr(v)) return lines(v).filter((x) => trim(x)).map(trim);
  return listArg(v, 'sources');
}

/** `_urls_arg`: the URLs (a text: one a line; a list: one an element); one of a wrong form is refused (§2.3). */
function urlsArg(v) {
  const got = isStr(v) ? lines(v).filter((x) => trim(x)).map(trim) : listArg(v, 'urls');
  for (const x of got) {
    if (!urlKind(urlParts(x)[1])) throw new KgError(`urls の「${x}」が URL の形でない（${URL_FORMS}）`, 'bad-value');
  }
  return got;
}

function contentArg(v) {
  if (v === null) return [];
  let ls;
  if (isStr(v)) ls = lines(v);
  else if (isList(v)) ls = v.flatMap((x) => lines(text(x, 'content の要素')));
  else throw new KgError(`content は字か字の並び（${shown(v)} が来た）`, 'bad-value');
  while (ls.length && !trim(ls[ls.length - 1])) ls.pop();
  while (ls.length && !trim(ls[0])) ls.shift();
  return ls;
}

function word(v, table, what, allowed) {
  const t = oneLine(text(v, what));
  if (!t) return null;
  if (!table.has(t)) throw new KgError(`${what} は ${allowed} のどれか（${t} が来た）`, 'bad-value');
  return table.get(t);
}

/**
 * `_style_arg`: the look's fields {color, shape, border} (Japanese words too) → {field: value}. An
 * empty value (null or "") puts that field back to its default (null); an empty style takes the look
 * away (null is returned).
 */
function styleArg(v) {
  if (v === null || v === undefined || v === '') return null;
  if (!isDict(v)) throw new KgError(`style は {color, shape, border} の形（${shown(v)} が来た）`, 'bad-value');
  const out = new Map();
  for (const [k, x] of v) {
    if (k === 'color') out.set(k, word(x, COLOR_WORDS, 'style の color', COLORS.join('，')));
    else if (k === 'shape') out.set(k, word(x, SHAPE_WORDS, 'style の shape', SHAPES.join('，')));
    else if (k === 'border') out.set(k, word(x, LINE_WORDS, 'style の border', LINES.join('，')));
    else throw new KgError(`style の欄は color，shape，border（${k} が来た）`, 'bad-value');
  }
  return out;
}

/** `_merge_style`: an operation's style laid over the node's look (only the fields written change); nothing left → the field goes (null). */
function mergeStyle(node, given) {
  if (given === null) return null;
  const cur = pget(metaOf(node), 'style');
  const out = isDict(cur) ? new Map(cur) : new Map();
  for (const [k, x] of given) {
    if (x === null) out.delete(k);
    else out.set(k, x);
  }
  const s = normStyle(out);
  return s.size ? s : null;
}

/** `_group_ref`: the frame's node (an id now of this graph; itself and a frame that would go round are refused). */
function groupRef(w, nid, gv) {
  if (gv === null) return null;
  const gid = w.need(gv, 'group');
  if (gid === nid) throw new KgError(`ノード ${nid} を自分の枠（group）にはできない`, 'bad-value');
  const seen = new Set([nid]);
  let x = gid;
  for (;;) {
    if (seen.has(x)) throw new KgError(`ノード ${nid} の枠を ${gid} にすると，枠（group）がめぐる`, 'bad-value');
    seen.add(x);
    const nxt = pget(metaOf(w.nodes.has(x) ? w.nodes.get(x) : null), 'group');
    if (!isStr(nxt) || !w.nodes.has(nxt)) return gid;
    x = nxt;
  }
}

function jsonArg(v, what) {
  if (isStr(v) || typeof v === 'boolean' || v === null || isNum(v)) return v;
  if (isList(v)) return v.map((x) => jsonArg(x, what));
  if (isDict(v)) {
    const m = new Map();
    for (const [k, x] of v) m.set(isStr(k) ? k : text(k, what), jsonArg(x, what));
    return m;
  }
  throw new KgError(`${what} に JSON に書けない値がある`, 'bad-value');
}

/** `_node_fields`: an operation's fields → the values for metadata (only those given; null removes the field). */
function nodeFields(op) {
  const got = new Map();
  for (const k of ['kind', 'summary']) if (op.has(k)) got.set(k, oneLine(text(op.get(k), k)) || null);
  if (op.has('origin')) got.set('origin', word(op.get('origin'), ORIGIN_WORDS, 'origin', '既存，独自'));
  if (op.has('level')) got.set('level', levelArg(op.get('level')));
  if (op.has('group')) got.set('group', oneLine(text(op.get('group'), 'group')) || null);
  for (const k of ['tags', 'aliases']) {
    if (op.has(k)) {
      const l = listArg(op.get(k), k);
      got.set(k, l.length ? l : null);
    }
  }
  if (op.has('style')) got.set('style', styleArg(op.get('style')));
  if (op.has('sources')) {
    const l = sourcesArg(op.get('sources'));
    got.set('sources', l.length ? l : null);
  }
  if (op.has('urls')) {
    const l = urlsArg(op.get('urls'));
    got.set('urls', l.length ? l : null);
  }
  if (op.has('content')) {
    const l = contentArg(op.get('content'));
    got.set('content', l.length ? l : null);
  }
  if (op.has('meta')) {
    const extra = op.get('meta');
    if (!isDict(extra)) throw new KgError('meta は {欄: 値} の形', 'bad-value');
    for (const [k, v] of extra) {
      if (NODE_META.includes(k) || k === 'label') throw new KgError(`${k} は meta でなく ${k} の欄で書く`, 'bad-value');
      got.set(k, jsonArg(v, `meta の ${k}`));
    }
  }
  return got;
}

/** `_edge_fields` */
function edgeFields(op) {
  const got = new Map();
  if (op.has('line')) got.set('line', word(op.get('line'), LINE_WORDS, 'line', 'solid，dashed，dotted，thick'));
  if (op.has('head')) got.set('head', word(op.get('head'), HEAD_WORDS, 'head', 'end，both，none'));
  if (op.has('origin')) got.set('origin', word(op.get('origin'), ORIGIN_WORDS, 'origin', '既存，独自'));
  if (op.has('tags')) {
    const l = listArg(op.get('tags'), 'tags');
    got.set('tags', l.length ? l : null);
  }
  if (op.has('note')) got.set('note', oneLine(text(op.get('note'), 'note')) || null);
  if (op.has('meta')) {
    const extra = op.get('meta');
    if (!isDict(extra)) throw new KgError('meta は {欄: 値} の形', 'bad-value');
    for (const [k, v] of extra) {
      if (EDGE_META.includes(k) || k === 'relation') throw new KgError(`${k} は meta でなく ${k} の欄で書く`, 'bad-value');
      got.set(k, jsonArg(v, `meta の ${k}`));
    }
  }
  return got;
}

/** {k: v for k, v in fields.items() if v is not None} */
function dropNone(fields) {
  const m = new Map();
  for (const [k, v] of fields) if (v !== null) m.set(k, v);
  return m;
}

/** `_set_fields` */
function setFields(obj, fields) {
  let m = pget(obj, 'metadata');
  if (!isDict(m)) m = new Map();
  for (const [k, v] of fields) {
    if (v === null) m.delete(k);
    else m.set(k, v);
  }
  if (m.size) obj.set('metadata', m);
  else obj.delete('metadata');
}

/** `_Work`: the tree being changed (a copy of root) and the report. */
class Work {
  constructor(root) {
    this.root = deepCopy(root);
    this.g = this.root.get('graph');
    if (!isDict(pget(this.g, 'nodes')) || !isList(pget(this.g, 'edges'))) {
      throw new KgError('nodes か edges が読めない知識グラフには書けない', 'unwritable');
    }
    this.report = { created: [], renamed: [], removed: [], warnings: [], notes: [] };
  }

  get nodes() {
    return this.g.get('nodes');
  }

  get edges() {
    return this.g.get('edges');
  }

  ownerOfAlias(a) {
    for (const [nid, n] of this.nodes) if (strs(pget(metaOf(n), 'aliases')).includes(a)) return nid;
    return null;
  }

  need(ref, what = 'ノード') {
    const nid = text(ref, what);
    if (this.nodes.has(nid)) return nid;
    const owner = this.ownerOfAlias(nid);
    if (owner) throw new KgError(`${nid} はノード ${owner} の前の id（今の id で書く）`, 'unknown-node');
    throw new KgError(`${nid} というノードが無い`, 'unknown-node');
  }

  imports() {
    const m = pget(this.g, 'metadata');
    const v = isDict(m) ? pget(m, 'imports') : null;
    return isDict(v) ? v : new Map();
  }

  /** An end of a relation: a node of this graph, or of another knowledge graph (an imports short name + ':' + id, §2.4).
   * Not strict (when looking for a relation already there): the id after the short name is taken as it is. */
  end(ref, what = 'ノード', strict = true) {
    const nid = text(ref, what);
    if (!this.nodes.has(nid)) {
      const at = nid.indexOf(':');
      if (at >= 0) {
        const pre = nid.slice(0, at);
        const rest = nid.slice(at + 1);
        if (this.imports().has(pre) && rest && (!strict || idProblem(rest) === null)) return nid;
      }
    }
    return this.need(nid, what);
  }

  /** At least one end of a relation is a node of this knowledge graph (§2.4). */
  localEnd(s, t) {
    if (!this.nodes.has(s) && !this.nodes.has(t)) {
      throw new KgError(`関係 ${s} → ${t} の両端がほかの知識グラフのノード（少なくとも一方はこの知識グラフのノード）`, 'bad-value');
    }
  }

  level(nid) {
    const m = metaOf(this.nodes.has(nid) ? this.nodes.get(nid) : null);
    const lv = m.has('level') ? m.get('level') : 1;
    return isInt(lv) && lv >= 1 ? lv : 1;
  }

  names() {
    return edgesOf(this.root).map((e) => e.relation).filter((r) => r);
  }

  warnRelation(rel, where) {
    if (!rel) {
      this.report.warnings.push(`${where}: 関係に名前（relation）が無い（書いたが勧めない）`);
      return;
    }
    const kr = relKey(rel);
    for (const other of uniq(this.names())) {
      if (other === rel) continue;
      const ko = relKey(other);
      if (ko === kr) {
        this.report.warnings.push(`${where}: 関係の名前 ${rel} は，すでにある ${other} の揺れらしい（そろえるなら ${other}）`);
      } else if (cpLen(ko) >= 2 && cpLen(kr) >= 2 && (pyIn(ko, kr) || pyIn(kr, ko))) {
        this.report.warnings.push(`${where}: 関係の名前 ${rel} と，すでにある ${other} の一方が他方を含む（同じ意味なら，どちらかにそろえる）`);
      }
    }
  }

  freshId(want, label) {
    const taken = new Set(this.nodes.keys());
    for (const n of this.nodes.values()) for (const a of strs(pget(metaOf(n), 'aliases'))) taken.add(a);
    if (want) {
      const why = idProblem(want);
      if (why === 'numeric') throw new KgError(`id ${want} が数字だけ（数字だけの id は使えない）`, 'bad-id');
      if (why) throw new KgError(`id ${want} に使えない字がある（字，数字，_ . - だけ）`, 'bad-id');
      if (this.nodes.has(want)) throw new KgError(`id ${want} はもう使われている`, 'id-taken');
      if (taken.has(want)) throw new KgError(`id ${want} はノード ${pyStr(this.ownerOfAlias(want))} の前の id（aliases）`, 'id-taken');
      return want;
    }
    let base = slug(label) || 'k';
    if (DIGITS_RE.test(base)) base = 'n-' + base;
    if (!taken.has(base)) return base;
    let k = 2;
    while (taken.has(`${base}-${k}`)) k += 1;
    return `${base}-${k}`;
  }

  /**
   * `insert_index`: after the anchor, and after the anchor's details that follow it (the nodes
   * reached from it through relations while going down the levels, §2.2).
   */
  insertIndex(anchor) {
    const keys = [...this.nodes.keys()];
    const ai = keys.indexOf(anchor);
    const adj = new Map(keys.map((k) => [k, []]));
    for (const e of this.edges) {
      if (isDict(e)) {
        const s = pget(e, 'source');
        const t = pget(e, 'target');
        if (isStr(s) && isStr(t) && adj.has(s) && adj.has(t)) {
          adj.get(s).push(t);
          adj.get(t).push(s);
        }
      }
    }
    for (const [k, n] of this.nodes) { // a node in a frame is a detail too (§2.3)
      const gv = pget(metaOf(n), 'group');
      if (isStr(gv) && adj.has(gv) && gv !== k) {
        adj.get(k).push(gv);
        adj.get(gv).push(k);
      }
    }
    const detail = new Set();
    const stack = [anchor];
    while (stack.length) {
      const x = stack.pop();
      for (const y of adj.get(x)) {
        if (y !== anchor && !detail.has(y) && this.level(y) > this.level(x)) {
          detail.add(y);
          stack.push(y);
        }
      }
    }
    let j = ai + 1;
    while (j < keys.length && detail.has(keys[j])) j += 1;
    return j;
  }

  insertNode(nid, node, at) {
    const items = [...this.nodes];
    items.splice(at, 0, [nid, node]);
    this.g.set('nodes', new Map(items));
  }

  insertEdge(e) {
    let last = -1;
    this.edges.forEach((x, i) => {
      if (isDict(x) && pget(x, 'source') === e.get('source')) last = i;
    });
    const at = last >= 0 ? last + 1 : this.edges.length;
    this.edges.splice(at, 0, e);
    return at;
  }

  findEdges(op) {
    const s = this.end(pget(op, 'source'), 'source', false);
    const t = this.end(pget(op, 'target'), 'target', false);
    let hit = [];
    this.edges.forEach((e, i) => {
      if (isDict(e) && pget(e, 'source') === s && pget(e, 'target') === t) hit.push(i);
    });
    if (op.has('relation')) {
      const rel = oneLine(text(op.get('relation'), 'relation'));
      hit = hit.filter((i) => s_(pget(this.edges[i], 'relation')) === rel);
    }
    if (!hit.length) {
      const what = op.has('relation') ? `（${oneLine(text(op.get('relation'), 'relation'))}）` : '';
      throw new KgError(`関係 ${s} → ${t}${what} が無い`, 'unknown-link');
    }
    return hit;
  }

  views() {
    const m = pget(this.g, 'metadata');
    const v = isDict(m) ? pget(m, 'views') : null;
    return isDict(v) ? v : new Map();
  }
}

function opAddNode(w, op) {
  const label = oneLine(text(pget(op, 'label'), 'label'));
  const want = oneLine(text(pget(op, 'id'), 'id'));
  if (!label && !want) throw new KgError('label か id が要る', 'missing-arg');
  const nid = w.freshId(want, label);
  const fields = nodeFields(op);
  if (pget(fields, 'group') !== null) fields.set('group', groupRef(w, nid, fields.get('group')));
  if (fields.has('style')) fields.set('style', mergeStyle(null, fields.get('style')));
  const node = new Map();
  if (label) node.set('label', label);
  setFields(node, dropNone(fields));
  let lks = pget(op, 'links');
  if (lks === null) lks = isDict(pget(op, 'link')) ? [op.get('link')] : [];
  if (!isList(lks) || !lks.every(isDict)) throw new KgError('link は {from か to, relation, …}，links はその並び', 'bad-value');
  const made = [];
  for (const L of lks) {
    if (L.has('from') === L.has('to')) {
      throw new KgError('link には from（相手 → 新しいノード）か to（新しいノード → 相手）のどちらか 1 つを書く', 'bad-value');
    }
    const other = w.end(L.has('from') ? L.get('from') : pget(L, 'to'), 'link の相手');
    const rel = oneLine(text(pget(L, 'relation'), 'relation'));
    const e = L.has('from') ? new Map([['source', other], ['target', nid]]) : new Map([['source', nid], ['target', other]]);
    if (rel) e.set('relation', rel);
    setFields(e, dropNone(edgeFields(L)));
    made.push([other, e, rel]);
  }
  const local = made.map(([o]) => o).filter((o) => w.nodes.has(o)); // never after a node of another knowledge graph
  const anchor = local.length ? local[0] : pget(fields, 'group'); // no relation: after the frame it goes into
  const at = anchor ? w.insertIndex(anchor) : w.nodes.size;
  w.insertNode(nid, node, at);
  for (const [, e, rel] of made) {
    w.warnRelation(rel, `${e.get('source')} → ${e.get('target')}`);
    w.insertEdge(e);
  }
  w.report.created.push(nid);
}

function opSetNode(w, op) {
  const nid = w.need(pget(op, 'id'));
  const node = w.nodes.get(nid);
  if (op.has('label')) {
    const label = oneLine(text(op.get('label'), 'label'));
    if (label) node.set('label', label);
    else node.delete('label');
  }
  const fields = nodeFields(op);
  if (fields.has('aliases')) {
    for (const a of fields.get('aliases') || []) {
      if (w.nodes.has(a) && a !== nid) throw new KgError(`前の id ${a} はほかのノードの id`, 'id-taken');
    }
  }
  if (pget(fields, 'group') !== null) fields.set('group', groupRef(w, nid, fields.get('group')));
  if (fields.has('style')) fields.set('style', mergeStyle(node, fields.get('style')));
  setFields(node, fields);
}

function opRemoveNode(w, op) {
  const nid = w.need(pget(op, 'id'));
  w.nodes.delete(nid);
  w.g.set('edges', w.edges.filter((e) => !(isDict(e) && (pget(e, 'source') === nid || pget(e, 'target') === nid))));
  for (const [k, n] of w.nodes) { // a frame's node removed: the nodes in it leave the frame
    if (isDict(n) && pget(metaOf(n), 'group') === nid) {
      setFields(n, new Map([['group', null]]));
      w.report.notes.push(`ノード ${k} を枠 ${nid} から出した`);
    }
  }
  for (const view of w.views().values()) {
    if (isDict(view)) {
      if (isDict(pget(view, 'positions'))) view.get('positions').delete(nid);
      const st = pget(view, 'settings');
      if (isDict(st) && isList(pget(st, 'open'))) st.set('open', st.get('open').filter((x) => x !== nid));
    }
  }
  w.report.removed.push(nid);
}

function opRename(w, op) {
  const old = w.need(pget(op, 'id'));
  const nw = oneLine(text(pget(op, 'newId'), 'newId'));
  if (!nw) throw new KgError('newId が要る', 'missing-arg');
  if (nw === old) return;
  const node = w.nodes.get(old);
  let own = strs(pget(metaOf(node), 'aliases'));
  if (own.includes(nw)) own = own.filter((a) => a !== nw); // back to a former id
  else w.freshId(nw, '');
  if (!own.includes(old)) own.push(old);
  setFields(node, new Map([['aliases', own.length ? own : null]]));
  w.g.set('nodes', new Map([...w.nodes].map(([k, v]) => [k === old ? nw : k, v])));
  for (const e of w.edges) {
    if (isDict(e)) for (const end of ['source', 'target']) if (pget(e, end) === old) e.set(end, nw);
  }
  for (const n of w.nodes.values()) { // frames (group) to the id now too
    const m = isDict(n) ? pget(n, 'metadata') : null;
    if (isDict(m) && m.get('group') === old) m.set('group', nw);
  }
  for (const view of w.views().values()) {
    if (isDict(view)) {
      const pos = pget(view, 'positions');
      if (isDict(pos) && pos.has(old)) view.set('positions', new Map([...pos].map(([k, v]) => [k === old ? nw : k, v])));
      const st = pget(view, 'settings');
      if (isDict(st) && isList(pget(st, 'open'))) st.set('open', st.get('open').map((x) => (x === old ? nw : x)));
    }
  }
  w.report.renamed.push({ from: old, to: nw });
}

function opAddLink(w, op) {
  const s = w.end(pget(op, 'source'), 'source');
  const t = w.end(pget(op, 'target'), 'target');
  w.localEnd(s, t);
  const rel = oneLine(text(pget(op, 'relation'), 'relation'));
  for (const e of w.edges) {
    if (isDict(e) && pget(e, 'source') === s && pget(e, 'target') === t && s_(pget(e, 'relation')) === rel) {
      w.report.notes.push(`関係 ${s} → ${t}（${rel || '名前なし'}）はもうある`);
      return;
    }
  }
  const e = new Map([['source', s], ['target', t]]);
  if (rel) e.set('relation', rel);
  setFields(e, dropNone(edgeFields(op)));
  w.warnRelation(rel, `${s} → ${t}`);
  w.insertEdge(e);
}

function ambiguousNames(w, hit) {
  return hit.map((i) => s_(pget(w.edges[i], 'relation')) || '名前なし').join('，');
}

function opSetLink(w, op) {
  const hit = w.findEdges(op);
  if (hit.length > 1) {
    throw new KgError(`関係 ${pyStr(pget(op, 'source'))} → ${pyStr(pget(op, 'target'))} が ${hit.length} 本ある（${ambiguousNames(w, hit)}）．relation で選ぶ`, 'ambiguous');
  }
  const e = w.edges[hit[0]];
  if (op.has('newRelation')) {
    const rel = oneLine(text(op.get('newRelation'), 'newRelation'));
    if (rel) e.set('relation', rel);
    else e.delete('relation');
    w.warnRelation(rel, `${pyStr(pget(e, 'source'))} → ${pyStr(pget(e, 'target'))}`);
  }
  for (const [k, end] of [['newSource', 'source'], ['newTarget', 'target']]) if (op.has(k)) e.set(end, w.end(op.get(k), k));
  if (op.has('newSource') || op.has('newTarget')) w.localEnd(e.get('source'), e.get('target'));
  setFields(e, edgeFields(op));
}

function opRemoveLink(w, op) {
  const hit = w.findEdges(op);
  if (hit.length > 1 && !pyTruthy(pget(op, 'all'))) {
    throw new KgError(`関係 ${pyStr(pget(op, 'source'))} → ${pyStr(pget(op, 'target'))} が ${hit.length} 本ある（${ambiguousNames(w, hit)}）．relation で選ぶか，all: true`, 'ambiguous');
  }
  for (const i of [...hit].sort((a, b) => b - a)) w.edges.splice(i, 1);
}

/** dict.setdefault(k, new) */
function setdefault(m, k, make) {
  if (!m.has(k)) m.set(k, make());
  return m.get(k);
}

function opSetView(w, op) {
  const m = setdefault(w.g, 'metadata', () => new Map());
  let views = pget(m, 'views');
  if (!isDict(views)) {
    views = new Map();
    m.set('views', views);
  }
  const lang = s_(pget(m, 'lang'));
  const name = oneLine(text(pget(op, 'name'), 'name')) || (!lang || lang.toLowerCase().startsWith('ja') ? DEFAULT_VIEW_JA : DEFAULT_VIEW);
  if (pyTruthy(pget(op, 'remove'))) {
    views.delete(name);
    return;
  }
  let view = pget(views, name);
  if (!isDict(view)) {
    view = new Map();
    views.set(name, view);
  }
  if (op.has('settings')) {
    const st = op.get('settings');
    if (st === null) view.delete('settings');
    else if (isDict(st)) view.set('settings', jsonArg(st, 'settings'));
    else throw new KgError('settings は {level, open, …} の形', 'bad-value');
  }
  const pos = pget(op, 'positions');
  if (pos !== null) {
    if (!isDict(pos)) throw new KgError('positions は {ノードの id: [x, y]} の形', 'bad-value');
    let cur = view.has('positions') ? view.get('positions') : null;
    view.delete('positions');
    cur = isDict(cur) ? cur : new Map();
    for (const [k, xy0] of pos) {
      let xy = xy0;
      if (xy === null) {
        cur.delete(k);
        continue;
      }
      const nid = w.need(k);
      if (isDict(xy)) xy = [pget(xy, 'x'), pget(xy, 'y')];
      if (!(isList(xy) && xy.length === 2 && xy.every(isNum))) throw new KgError(`${nid} の位置は [x, y] の数（${shown(xy)} が来た）`, 'bad-value');
      cur.set(nid, [round(xy[0]), round(xy[1])]);
    }
    view.set('positions', cur);
  }
}

function opSetGraph(w, op) {
  const m = setdefault(w.g, 'metadata', () => new Map());
  if (op.has('label')) {
    const label = oneLine(text(op.get('label'), 'label'));
    if (label) w.g.set('label', label);
    else w.g.delete('label');
  }
  for (const k of ['description', 'lang']) {
    if (op.has(k)) {
      const v = oneLine(text(op.get(k), k));
      if (v) m.set(k, v);
      else m.delete(k);
    }
  }
}

const OPS = new Map([['addNode', opAddNode], ['setNode', opSetNode], ['removeNode', opRemoveNode],
  ['renameId', opRename], ['addLink', opAddLink], ['setLink', opSetLink],
  ['removeLink', opRemoveLink], ['setView', opSetView], ['setGraph', opSetGraph]]);

/**
 * `apply`: the operations in turn → [the new doc, the report]. If one does not apply, KgError and
 * nothing changes. expect = {node id: its sha256} (as read): a node changed since is not overwritten.
 */
function apply(doc, ops, expect = null) {
  if (doc.root === null || doc.root === undefined || pyTruthy(doc.unwritable)) {
    throw new KgError('この知識グラフには書けない（' + (pyTruthy(doc.unwritable) ? doc.unwritable : ['読めない']).join('；') + '）', 'unwritable');
  }
  const root = asTree(doc.root);
  ops = fromPlain(ops);
  if (isDict(ops)) ops = [ops];
  if (!isList(ops) || !ops.length) throw new KgError('ops は操作の並び', 'bad-value');
  const ex = pyTruthy(expect) ? fromPlain(expect) : new Map();
  if (!isDict(ex)) throw new TypeError('expect は {ノードの id: sha256} の形');
  for (const [nid, sha] of ex) {
    if (nodeHash(root, nid) !== sha) throw new KgError(`ノード ${nid} は読んだ後に変わっている（もう一度読んでから直す）`, 'stale');
  }
  const w = new Work(root);
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    const name = isDict(op) ? pget(op, 'op') : null;
    const fn = isStr(name) && OPS.has(name) ? OPS.get(name) : null;
    if (fn === null) throw new KgError(`操作 ${k + 1}: 知らない操作 ${shown(name)}（使えるのは ${[...OPS.keys()].join('，')}）`, 'unknown-op');
    try {
      fn(w, op);
    } catch (e) {
      if (e instanceof KgError) throw new KgError(`操作 ${k + 1}（${name}）: ${e.message}`, e.code);
      throw e;
    }
  }
  const text2 = dump(normalize(w.root)[0]);
  const doc2 = load(text2);
  w.report.changed = text2 !== dump(root);
  return [doc2, w.report];
}

// --- reading tools ---------------------------------------------------------------------------

/** `visible`: the nodes drawn — levels up to `level`, and the nodes linked to an opened node (§2.5). */
function visible(root, level = null, opened = null) {
  root = asTree(root);
  const [ns, by, adj] = links(root);
  const near = nearOf(root, adj);
  let k = level;
  if (k === null || k === undefined) {
    k = 1;
    if (ns.length) {
      k = ns[0].level;
      for (const n of ns) if (n.level > k) k = n.level;
    }
  }
  const shownIds = new Set(ns.filter((n) => n.level <= k).map((n) => n.id));
  const open = (pyTruthy(opened) ? opened : []).filter((o) => by.has(o));
  let changed = true;
  while (changed) {
    changed = false;
    for (const o of open) {
      if (!shownIds.has(o)) continue;
      for (const y of near.get(o)) {
        if (!shownIds.has(y)) {
          shownIds.add(y);
          changed = true;
        }
      }
    }
  }
  return ns.filter((n) => shownIds.has(n.id)).map((n) => n.id);
}

/** `_near`: what opening a node brings out — the other ends of its relations, and the nodes a frame (group) links it to (the nodes in it, the frame it is in). */
function nearOf(root, adj) {
  const near = new Map([...adj].map(([x, l]) => [x, l.map(([y]) => y)]));
  for (const [x, gv] of groupsOf(root)) {
    near.get(x).push(gv);
    near.get(gv).push(x);
  }
  return near;
}

/** `hidden_counts`: per shown node, how many of its linked nodes are hidden (the "+3"). A Map. */
function hiddenCounts(root, shownIds) {
  root = asTree(root);
  const adj = links(root)[2];
  const near = nearOf(root, adj);
  const vis = new Set(shownIds);
  const out = new Map();
  for (const x of shownIds) {
    const c = new Set((near.get(x) || []).filter((y) => !vis.has(y))).size;
    if (c) out.set(x, c);
  }
  return out;
}

/** `import_graph`: a .kg.json made elsewhere (MDP 1.6 …) → [the canonical text, what was changed] (§4.2). */
function importGraph(textIn) {
  const doc = load(textIn);
  if (doc.root === null || doc.unwritable.length) throw new KgError('取り込めない（' + doc.unwritable.join('；') + '）', 'unwritable');
  const root = deepCopy(doc.root);
  const g = root.get('graph');
  const notes = uniq(doc.notes);
  if (pget(g, 'directed') === false) {
    for (const e of g.get('edges')) {
      if (isDict(e)) {
        const m = isDict(pget(e, 'metadata')) ? e.get('metadata') : new Map();
        if (!m.has('head')) {
          m.set('head', 'none');
          e.set('metadata', m);
        }
      }
    }
    g.set('directed', true);
    notes.push('向きの無いグラフ（directed: false）の関係を，矢じり 無し にした');
  }
  return [dump(normalize(root)[0]), notes];
}

/** `_keysort`: a copy with every object's keys sorted (to compare values whatever the order). */
function keysort(v) {
  if (isDict(v)) {
    const m = new Map();
    for (const k of [...v.keys()].sort(cmpCodePoints)) m.set(k, keysort(v.get(k)));
    return m;
  }
  if (isList(v)) return v.map(keysort);
  return v;
}

/** `_same` */
const same = (x, y) => compact(keysort(x)) === compact(keysort(y));

/** `_without_alias`: metadata without nid in aliases (the field dropped when it empties). */
function withoutAlias(meta, nid) {
  const m = new Map(meta);
  if (isList(pget(m, 'aliases'))) {
    const rest = m.get('aliases').filter((x) => x !== nid);
    if (rest.length) m.set('aliases', rest);
    else m.delete('aliases');
  }
  return m;
}

/**
 * `_changed_fields`: the fields whose value differs between two versions of a node (label,
 * metadata's fields, other keys). For a renamed node, the former id added to aliases and the
 * new id taken out of them do not count.
 */
function changedFields(na, nb, oldId = null, newId = null, rename = null) {
  const da = isDict(na) ? na : new Map();
  const db = isDict(nb) ? nb : new Map();
  const out = [];
  if (!same(pget(da, 'label'), pget(db, 'label'))) out.push('label');
  let fa = metaOf(da);
  let fb = metaOf(db);
  if (oldId !== null && newId !== null) {
    fa = withoutAlias(fa, newId);
    fb = withoutAlias(fb, oldId);
  }
  if (rename && rename.size && isStr(pget(fa, 'group')) && rename.has(fa.get('group'))) {
    fa = new Map(fa); // only the frame's id changed: not a change of this node
    fa.set('group', rename.get(fa.get('group')));
  }
  for (const x of uniq([...fa.keys(), ...fb.keys()])) if (!same(pget(fa, x), pget(fb, x))) out.push(x);
  for (const x of uniq([...da.keys(), ...db.keys()])) {
    if (x !== 'label' && x !== 'metadata' && !same(pget(da, x), pget(db, x))) out.push(x);
  }
  return out;
}

/**
 * `_view_core`: a view as compared — former ids read as the ids now, positions and opened nodes
 * only for the nodes in both versions (added / removed nodes are node changes, not view changes).
 */
function viewCore(v, rename, keep) {
  if (!isDict(v)) return v;
  const out = new Map(v);
  const ren = (k) => (rename.has(k) ? rename.get(k) : k);
  const pos = pget(out, 'positions');
  if (isDict(pos)) {
    const np = new Map();
    for (const [k, p] of pos) if (keep.has(ren(k))) np.set(ren(k), p);
    out.set('positions', np);
    if (!np.size) out.delete('positions');
  }
  let st = pget(out, 'settings');
  if (isDict(st) && isList(pget(st, 'open'))) {
    st = new Map(st);
    const op = st.get('open').filter((x) => !isStr(x) || keep.has(ren(x))).map(ren);
    st.set('open', op);
    if (!op.length) st.delete('open');
    out.set('settings', st);
  }
  return out;
}

/**
 * `diff`: what differs between two versions (history, a pull request's "knowledge graph changes",
 * kg_edit's report). A node whose id changed (the new version has the former id in aliases and the
 * former id is gone) is in renamed, not in added / removed. Relations and views are compared after
 * reading former ids as the ids now. One relation gone and one added between the same ends is a
 * relabel [source, target, old name, new name] (and also changed if its line or head changed).
 * graph = the graph's own fields (label, metadata's fields but views).
 */
function diff(oldRoot, newRoot) {
  oldRoot = asTree(oldRoot);
  newRoot = asTree(newRoot);
  const nodesMap = (root) => {
    const n = pget(graphOf(root), 'nodes');
    return isDict(n) ? n : new Map();
  };
  const a = nodesMap(oldRoot);
  const b = nodesMap(newRoot);
  const nb = new Map(nodesOf(newRoot).map((n) => [n.id, n]));
  const lvA = new Map(nodesOf(oldRoot).map((n) => [n.id, n.level]));
  const rename = new Map();
  for (const k of b.keys()) {
    if (a.has(k)) continue;
    for (const al of nb.get(k).aliases) {
      if (a.has(al) && !b.has(al) && !rename.has(al)) {
        rename.set(al, k);
        break;
      }
    }
  }
  const back = new Map([...rename].map(([k, v]) => [v, k]));
  const added = [...b.keys()].filter((k) => !a.has(k) && !back.has(k));
  const removed = [...a.keys()].filter((k) => !b.has(k) && !rename.has(k));
  const changed = [];
  const renamed = [];
  const levels = [];
  for (const k of b.keys()) {
    const old = a.has(k) ? k : back.has(k) ? back.get(k) : null;
    if (old === null) continue;
    const keys = old !== k ? changedFields(a.get(old), b.get(k), old, k, rename) : changedFields(a.get(old), b.get(k), null, null, rename);
    if (old !== k) renamed.push({ from: old, to: k, fields: keys });
    else if (keys.length) changed.push({ id: k, fields: keys });
    const from = lvA.has(old) ? lvA.get(old) : null;
    if (from !== nb.get(k).level) levels.push({ id: k, from, to: nb.get(k).level });
  }

  const tkey = (k) => JSON.stringify(k);
  const keyed = (root, ren) => { // {ekey(e): e} — the last edge of a key, at the first one's place
    const m = new Map();
    for (const e of edgesOf(root)) {
      const r = (x) => (ren.has(x) ? ren.get(x) : x);
      const k = [r(e.source), r(e.target), e.relation];
      const ks = tkey(k);
      if (m.has(ks)) m.get(ks).e = e;
      else m.set(ks, { k, e });
    }
    return m;
  };
  const ea = keyed(oldRoot, rename);
  const eb = keyed(newRoot, new Map());
  const strip = (e) => JSON.stringify([e.line, e.head, e.origin, e.tags, e.note]);
  const eAdded = [...eb.keys()].filter((k) => !ea.has(k));
  const eRemoved = [...ea.keys()].filter((k) => !eb.has(k));
  const eChanged = [...eb.keys()].filter((k) => ea.has(k) && strip(ea.get(k).e) !== strip(eb.get(k).e));
  const groupEnds = (keys, m) => {
    const out = new Map();
    for (const k of keys) {
      const ends = tkey(m.get(k).k.slice(0, 2));
      if (!out.has(ends)) out.set(ends, []);
      out.get(ends).push(k);
    }
    return out;
  };
  const gone = groupEnds(eRemoved, ea);
  const came = groupEnds(eAdded, eb);
  const relabeled = [];
  const used = new Set();
  for (const [ends, ks] of came) {
    if (ks.length === 1 && (gone.get(ends) || []).length === 1) {
      const old = gone.get(ends)[0];
      const nw = ks[0];
      const [s, t, r1] = eb.get(nw).k;
      relabeled.push([s, t, ea.get(old).k[2], r1]);
      used.add(old);
      used.add(nw);
      if (strip(ea.get(old).e) !== strip(eb.get(nw).e)) eChanged.push(nw);
    }
  }

  const ga = graphOf(oldRoot);
  const gb = graphOf(newRoot);
  const ma = metaOf(ga);
  const mb = metaOf(gb);
  const graph = same(pget(ga, 'label'), pget(gb, 'label')) ? [] : ['label'];
  for (const x of uniq([...ma.keys(), ...mb.keys()])) if (x !== 'views' && !same(pget(ma, x), pget(mb, x))) graph.push(x);
  for (const x of uniq([...ga.keys(), ...gb.keys()])) {
    if (!['label', 'metadata', 'nodes', 'edges'].includes(x) && !same(pget(ga, x), pget(gb, x))) graph.push(x);
  }
  const va = isDict(pget(ma, 'views')) ? ma.get('views') : new Map();
  const vb = isDict(pget(mb, 'views')) ? mb.get('views') : new Map();
  const keep = new Set([...b.keys()].filter((k) => a.has(k) || back.has(k)));
  return {
    graph,
    views: {
      added: [...vb.keys()].filter((k) => !va.has(k)),
      removed: [...va.keys()].filter((k) => !vb.has(k)),
      changed: [...vb.keys()].filter((k) => va.has(k) && !same(viewCore(va.get(k), rename, keep), viewCore(vb.get(k), new Map(), keep))),
    },
    nodes: {
      added, removed, renamed, changed, levels,
    },
    edges: {
      added: eAdded.filter((k) => !used.has(k)).map((k) => [...eb.get(k).k]),
      removed: eRemoved.filter((k) => !used.has(k)).map((k) => [...ea.get(k).k]),
      relabeled,
      changed: eChanged.map((k) => [...eb.get(k).k]),
    },
  };
}

/** `diff_empty`: the diff says nothing differs. */
function diffEmpty(d) {
  const any = (o) => Object.values(o).some(pyTruthy);
  return !(pyTruthy(d.graph) || any(d.views) || any(d.nodes) || any(d.edges));
}

module.exports = {
  VERSION, TYPE, EXT, LINES, HEADS, ORIGINS, DEFAULT_LINE, DEFAULT_HEAD, DEFAULT_VIEW_JA, DEFAULT_VIEW,
  GRAPH_JGF, NODE_JGF, EDGE_JGF, NODE_META, NODE_TEXT, NODE_LISTS, EDGE_META, GRAPH_META_HEAD, VIEW_SETTINGS,
  STYLE_KEYS, COLORS, SHAPES, DEFAULT_SHAPE, DEFAULT_BORDER, URL_FORMS,
  LINE_WORDS, HEAD_WORDS, ORIGIN_WORDS, COLOR_WORDS, SHAPE_WORDS, LAYOUT_REASON, OPS: Object.freeze([...OPS.keys()]),
  KgError, JsonSyntaxError,
  parseJson, compact, dump, load, unreadable, canonicalText, newGraph, importGraph,
  check, relationProblems, relationStats, suggestRelations,
  nodesOf, edgesOf, styleOf, groupsOf, frameParents, nodeHash, resolve, apply, visible, hiddenCounts, diff, diffEmpty,
  slug, idProblem, relKey, oneLine, trim, urlParts, urlKind,
  fromPlain, toPlain,
};
