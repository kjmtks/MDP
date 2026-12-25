'use strict';
// A deck's PLAN for the AI checks (2026-12-17) — written IN the deck, like @time (the
// author chose directives over a side file): which audience personas a slide is for
// and the satisfaction it should EXCEED for each, who presents it and the comfort to
// exceed, and which slide paradigms it follows.
//
//   <!-- @audience 香川太郎: 80, 山田花子: 30 -->   `none` = no audience check here
//   <!-- @presenter-persona 兒島: 80 -->           one presenter
//   <!-- @paradigm craft-math, activity -->         several; `none` = none here
//
// On the META page = the deck's default; on a slide = that slide's own, REPLACING the
// default there (not added to it). A name without a number takes the persona's own
// `target` (app/personas.cjs; else 80). A low number is deliberate: that persona may
// be in the room, but the slide does not aim at them — the check asks whether a slide
// EXCEEDS what it aims at, never that it matches it.
// Pure: the bridge, the app's IPC / endpoint (app/aiService.cjs) and the tests use it.

const { splitBlocks } = require('./deckBlocks.cjs');
const review = require('./review.cjs');

const PERSONA_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const GUIDE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const DEFAULT_TARGET = 80;
const DIRECTIVES = {
  audience: /<!--[ \t]*@audience(?=[\s>]|-->)([\s\S]*?)-->/g,
  presenter: /<!--[ \t]*@presenter-persona(?=[\s>]|-->)([\s\S]*?)-->/g,
  paradigms: /<!--[ \t]*@paradigms?(?=[\s>]|-->)([\s\S]*?)-->/g,
};
const SEP_RE = /[,，、;]/;

// Fenced code is not a directive: masked (same length) before the scan.
function maskFences(block) {
  const lines = block.split('\n');
  let inCode = false;
  return lines.map((line) => {
    const fence = line.trim().startsWith('```');
    const masked = inCode || fence ? ' '.repeat(line.length) : line;
    if (fence) inCode = !inCode;
    return masked;
  }).join('\n');
}

function parseValue(raw) {
  const s = String(raw).trim().replace(/[％%]$/, '').trim();
  if (!/^\d{1,3}(\.\d+)?$/.test(s)) return { error: `"${raw}" is not a number 0–100` };
  const n = Math.round(Number(s));
  return n >= 0 && n <= 100 ? { value: n } : { error: `${n} is not within 0–100` };
}

// "name: 80, name2" → [{name, value|null}] + problems
function parseNamed(args, kind, problems) {
  const out = [];
  for (const part of String(args).split(SEP_RE).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(.+?)(?:\s*[:：=]\s*(.+))?$/.exec(part);
    const name = m[1].trim();
    if (!PERSONA_NAME_RE.test(name)) { problems.push(`@${kind}: "${name}" is not a persona name`); continue; }
    let value = null;
    if (m[2] != null) {
      const v = parseValue(m[2]);
      if (v.error) problems.push(`@${kind} ${name}: ${v.error}`);
      else value = v.value;
    }
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) { problems.push(`@${kind}: ${name} is named twice`); continue; }
    out.push({ name, value });
  }
  return out;
}

/** The plan directives of ONE block (a slide or the meta page). Each field: undefined
 *  = not set here, 'none', or the list. `spans` = where each directive is in the block
 *  (the first counts; a second is a problem). */
function parseBlockPlan(block) {
  const text = String(block || '');
  const masked = maskFences(text);
  const out = { problems: [], spans: {} };
  for (const [key, re] of Object.entries(DIRECTIVES)) {
    re.lastIndex = 0;
    const found = [];
    let m;
    while ((m = re.exec(masked))) found.push({ start: m.index, end: m.index + m[0].length, args: text.slice(m.index, m.index + m[0].length).replace(/^<!--[ \t]*@[\w-]+/, '').replace(/-->$/, '').trim() });
    if (!found.length) continue;
    const dname = key === 'presenter' ? 'presenter-persona' : key === 'paradigms' ? 'paradigm' : 'audience';
    if (found.length > 1) out.problems.push(`@${dname} is written ${found.length} times on one page — the first counts`);
    const f = found[0];
    out.spans[key] = [f.start, f.end];
    const args = f.args;
    if (/^none$/i.test(args)) { out[key] = 'none'; continue; }
    if (!args) { out.problems.push(`@${dname} names nothing (write "none" for none)`); continue; }
    if (key === 'paradigms') {
      const names = [];
      for (const n of args.split(SEP_RE).map((x) => x.trim()).filter(Boolean)) {
        if (!GUIDE_NAME_RE.test(n)) out.problems.push(`@paradigm: "${n}" is not a paradigm name (letters, digits, - _ .)`);
        else if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
      }
      out[key] = names;
    } else {
      const list = parseNamed(args, dname, out.problems);
      if (key === 'presenter') {
        if (list.length > 1) out.problems.push(`@presenter-persona names ${list.length} presenters — one slide has one; the first counts`);
        out[key] = list.length ? list[0] : undefined;
      } else {
        out[key] = list;
      }
    }
  }
  return out;
}

const fmtAudience = (list) => (list === 'none' ? 'none' : list.map((a) => (a.value == null ? a.name : `${a.name}: ${a.value}`)).join(', '));
const fmtPresenter = (p) => (p === 'none' ? 'none' : p.value == null ? p.name : `${p.name}: ${p.value}`);
const fmtParadigms = (list) => (list === 'none' ? 'none' : list.join(', '));
const LINE = {
  audience: (v) => `<!-- @audience ${fmtAudience(v)} -->`,
  presenter: (v) => `<!-- @presenter-persona ${fmtPresenter(v)} -->`,
  paradigms: (v) => `<!-- @paradigm ${fmtParadigms(v)} -->`,
};

function normalizeChange(key, v) {
  if (v === undefined) return undefined;
  if (v === null || v === 'inherit' || v === '') return null;
  if (v === 'none') return 'none';
  if (key === 'paradigms') {
    const list = (Array.isArray(v) ? v : String(v).split(SEP_RE)).map((x) => String(x).trim()).filter(Boolean);
    for (const n of list) if (!GUIDE_NAME_RE.test(n)) throw new Error(`"${n}" is not a paradigm name.`);
    return list.length ? [...new Set(list)] : null;
  }
  if (key === 'presenter') {
    const p = typeof v === 'string' ? parseNamed(v, 'presenter-persona', [])[0] : v;
    if (!p || !PERSONA_NAME_RE.test(String(p.name || ''))) throw new Error('"presenter" must be {name, value?}, a name, "none" or null.');
    const value = p.value == null || p.value === '' ? null : parseValue(p.value);
    if (value && value.error) throw new Error(`presenter ${p.name}: ${value.error}.`);
    return { name: String(p.name), value: value ? value.value : null };
  }
  // audience: [{name, value}] | {name: value} | "a: 80, b"
  let list;
  if (Array.isArray(v)) list = v;
  else if (typeof v === 'object') list = Object.entries(v).map(([name, value]) => ({ name, value }));
  else { const probs = []; list = parseNamed(v, 'audience', probs); if (probs.length) throw new Error(probs.join('; ')); }
  const out = [];
  for (const a of list) {
    const name = String(a && a.name != null ? a.name : '').trim();
    if (!PERSONA_NAME_RE.test(name)) throw new Error(`"${name}" is not a persona name.`);
    const value = a.value == null || a.value === '' ? null : parseValue(a.value);
    if (value && value.error) throw new Error(`audience ${name}: ${value.error}.`);
    if (!out.some((o) => o.name.toLowerCase() === name.toLowerCase())) out.push({ name, value: value ? value.value : null });
  }
  return out.length ? out : null;
}

// A directive taken out of a block: the directive and, when it stood alone on its line,
// that line (the last line: its line break before goes too).
function dropSpan(text, span) {
  const lineStart = text.lastIndexOf('\n', span[0] - 1) + 1;
  const lineEndIdx = text.indexOf('\n', span[1]);
  const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
  const alone = !text.slice(lineStart, span[0]).trim() && !text.slice(span[1], lineEnd).trim();
  if (!alone) return text.slice(0, span[0]) + text.slice(span[1]);
  if (lineEnd < text.length) return text.slice(0, lineStart) + text.slice(lineEnd + 1);
  return text.slice(0, Math.max(0, lineStart - 1)) + text.slice(lineEnd);
}
// A new directive after the block's last line (like @time); the `---` joiner adds the line end.
function appendLine(text, line) {
  const trail = /\n*$/.exec(text)[0];
  const bodyEnd = text.length - trail.length;
  return `${text.slice(0, bodyEnd)}${bodyEnd ? '\n' : ''}${line}${trail}`;
}

/** One block with its plan directives changed. `change` = {audience?, presenter?,
 *  paradigms?}: undefined = leave it, null = remove the directive (inherit), 'none',
 *  or the new value. A directive already there is replaced IN PLACE; a new one goes
 *  after the block's last line (like @time). */
function setBlockPlan(block, change) {
  let text = String(block == null ? '' : block);
  for (const key of ['audience', 'presenter', 'paradigms']) {
    const v = normalizeChange(key, change ? change[key] : undefined);
    if (v === undefined) continue;
    const cur = parseBlockPlan(text);
    const span = cur.spans[key];
    if (v === null) {
      if (span) text = dropSpan(text, span);
      continue;
    }
    const line = LINE[key](v);
    if (span) text = text.slice(0, span[0]) + line + text.slice(span[1]);
    else text = appendLine(text, line);
  }
  return text;
}

// ---- the deck's persona SOURCES (2026-12-25) -----------------------------------------
// `<!-- @personas ../聴衆/, /共有/兒島.persona.md -->` on the META page: the persona files
// (`<name>.persona.md`, app/personas.cjs) and the folders of them the deck uses — paths
// from the deck's folder, `/x` = the workspace root; a folder brings every persona file
// in it and its subfolders (a link inside it too: a KJNAS link, a git link). Several
// @personas on the meta page add up; one on a slide is ignored (a problem). @audience /
// @presenter-persona then pick among them by name, as before.
// (the author, 2026-12-25: 「persona.mdのようなファイルにして、どこにでも置けるようにして。
// そうすると、gitリポジトリでペルソナを管理できる。」)
const SOURCES_RE = /<!--[ \t]*@personas(?=[\s:]|-->)([\s\S]*?)-->/g;
const SOURCE_SEP_RE = /[,，、;\n]/;
const sourceList = (args) => String(args == null ? '' : args).replace(/^\s*:/, '').split(SOURCE_SEP_RE)
  .map((x) => x.trim().replace(/^[-*・]\s+/, '').trim())
  .filter(Boolean);
const sourceSpans = (block) => {
  const masked = maskFences(block);
  const out = [];
  SOURCES_RE.lastIndex = 0;
  let m;
  while ((m = SOURCES_RE.exec(masked))) out.push({ start: m.index, end: m.index + m[0].length, args: block.slice(m.index, m.index + m[0].length).replace(/^<!--[ \t]*@personas/, '').replace(/-->$/, '') });
  return out;
};

/** The deck's persona sources as written → {entries: [text], written, problems: [{slide,
 *  message}]}. The paths are not resolved here (app/personas.cjs resolveSource). */
function parseSources(deckText) {
  const blocks = splitBlocks(String(deckText == null ? '' : deckText).replace(/\r\n/g, '\n'));
  const out = { entries: [], written: false, problems: [] };
  blocks.forEach((block, i) => {
    for (const s of sourceSpans(block)) {
      if (i > 0) { out.problems.push({ slide: i, message: '@personas belongs on the meta page (it names the persona files of the whole deck) — ignored here' }); continue; }
      out.written = true;
      const list = sourceList(s.args);
      if (!list.length) out.problems.push({ slide: 0, message: '@personas names nothing' });
      for (const e of list) {
        if (out.entries.includes(e)) out.problems.push({ slide: 0, message: `@personas: ${e} is named twice` });
        else out.entries.push(e);
      }
    }
  });
  return out;
}

/** The deck's text with its persona sources set to `entries` (a list, or a text of them;
 *  null / [] = none): the meta page's first @personas is rewritten, the others go, a new
 *  one goes after the meta page's last line. → {text, changed, edit} like setPlan. */
function setSources(deckText, entries) {
  const src = String(deckText == null ? '' : deckText);
  const crlf = /\r\n/.test(src);
  const lf = src.replace(/\r\n/g, '\n');
  const blocks = splitBlocks(lf);
  const list = entries == null ? [] : (Array.isArray(entries) ? entries.map((x) => String(x == null ? '' : x).trim()) : sourceList(entries)).filter(Boolean);
  for (const e of list) if (/-->|[\n,，、;]/.test(e)) throw new Error(`"${e}" cannot be a persona source — a path (from the deck's folder, or /… from the workspace root) without commas.`);
  const uniq = [...new Set(list)];
  let meta = blocks[0] || '';
  const spans = sourceSpans(meta);
  const line = uniq.length ? `<!-- @personas ${uniq.join(', ')} -->` : null;
  for (const s of spans.slice(1).reverse()) meta = dropSpan(meta, [s.start, s.end]);
  if (spans.length) meta = line ? meta.slice(0, spans[0].start) + line + meta.slice(spans[0].end) : dropSpan(meta, [spans[0].start, spans[0].end]);
  else if (line) meta = appendLine(meta, line);
  if (meta === (blocks[0] || '')) return { text: src, changed: false, edit: null };
  blocks[0] = meta;
  let out = blocks.join('\n---\n');
  if (crlf) out = out.replace(/\n/g, '\r\n');
  return { text: out, changed: true, edit: diffEdit(src, out) };
}

/** The deck's text with one page's plan changed (slide 0 = the meta page = the deck's
 *  default). → {text, changed, edit: {from, to, insert}} — `edit` is the one stretch
 *  that changed (for an editor transaction). The text's line ends are kept. */
function setPlan(deckText, slide, change) {
  const src = String(deckText == null ? '' : deckText);
  const crlf = /\r\n/.test(src);
  const lf = src.replace(/\r\n/g, '\n');
  const blocks = splitBlocks(lf);
  const n = Number(slide);
  if (!Number.isInteger(n) || n < 0 || n >= blocks.length) throw new Error(`"slide" must be 0 (the deck's default, on the meta page) … ${blocks.length - 1}.`);
  const next = setBlockPlan(blocks[n], change);
  if (next === blocks[n]) return { text: src, changed: false, edit: null };
  blocks[n] = next;
  let out = blocks.join('\n---\n');
  if (crlf) out = out.replace(/\n/g, '\r\n');
  return { text: out, changed: true, edit: diffEdit(src, out) };
}

function diffEdit(a, b) {
  let s = 0;
  const max = Math.min(a.length, b.length);
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  let e = 0;
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

/**
 * The plan of a whole deck: the deck's default (meta page), each slide's own, and what
 * is in effect on each slide. `ctx` (optional) = {audience: personas[], presenter:
 * personas[], defaults: {audience: [names], presenter: [names]}, paradigms: [{name,
 * always}]} (app/personas.cjs listPersonas / defaultPersonas, app/paradigms.cjs) —
 * with it, names are checked and a value left out takes the persona's target.
 */
function deckPlan(deckText, ctx = {}) {
  const blocks = splitBlocks(String(deckText == null ? '' : deckText).replace(/\r\n/g, '\n'));
  const facts = review.slideFacts(blocks);
  const meta = parseBlockPlan(blocks[0] || '');
  const problems = meta.problems.map((message) => ({ slide: 0, message }));
  const aud = ctx.audience || null;
  const pres = ctx.presenter || null;
  const pars = ctx.paradigms || null;
  const findIn = (list, name) => (list ? list.find((p) => p.name.toLowerCase() === String(name).toLowerCase()) || null : null);
  const targetFor = (list, name, value) => {
    if (value != null) return value;
    const p = findIn(list, name);
    return p && p.target != null ? p.target : DEFAULT_TARGET;
  };
  const checkNames = (slide, own) => {
    if (aud && Array.isArray(own.audience)) for (const a of own.audience) if (!findIn(aud, a.name)) problems.push({ slide, message: `@audience: no audience persona "${a.name}" for this deck (its folders' .mdp, its @personas)` });
    if (pres && own.presenter && own.presenter !== 'none' && !findIn(pres, own.presenter.name)) problems.push({ slide, message: `@presenter-persona: no presenter persona "${own.presenter.name}" for this deck (its folders' .mdp, its @personas)` });
    if (pars && Array.isArray(own.paradigms)) for (const n of own.paradigms) if (!findIn(pars, n)) problems.push({ slide, message: `@paradigm: no slide paradigm or skill "${n}" for this deck's folders` });
  };
  checkNames(0, meta);
  const defaults = ctx.defaults || {};
  const deckDefault = {
    audience: meta.audience !== undefined ? meta.audience : (defaults.audience || []).map((name) => ({ name, value: null })),
    presenter: meta.presenter !== undefined ? meta.presenter : (defaults.presenter && defaults.presenter[0] ? { name: defaults.presenter[0], value: null } : null),
    paradigms: meta.paradigms !== undefined ? meta.paradigms : [],
    from: {
      audience: meta.audience !== undefined ? 'deck' : 'default',
      presenter: meta.presenter !== undefined ? 'deck' : 'default',
      paradigms: meta.paradigms !== undefined ? 'deck' : 'default',
    },
  };
  const always = pars ? pars.filter((p) => p.always).map((p) => p.name) : [];
  const slides = facts.map((f) => {
    const own = parseBlockPlan(f.text);
    for (const message of own.problems) problems.push({ slide: f.slide, message });
    checkNames(f.slide, own);
    const pick = (key) => (own[key] !== undefined ? { v: own[key], from: 'slide' } : { v: deckDefault[key], from: deckDefault.from[key] });
    const a = pick('audience');
    const p = pick('presenter');
    const g = pick('paradigms');
    return {
      slide: f.slide, ...(f.page ? { page: f.page } : {}), ...(f.id ? { id: f.id } : {}), heading: f.heading,
      ...(f.hidden ? { hidden: true } : {}), ...(f.cover ? { cover: true } : {}),
      own: { ...(own.audience !== undefined ? { audience: own.audience } : {}), ...(own.presenter !== undefined ? { presenter: own.presenter } : {}), ...(own.paradigms !== undefined ? { paradigms: own.paradigms } : {}) },
      audience: a.v === 'none' ? [] : (a.v || []).map((x) => ({ name: x.name, target: targetFor(aud, x.name, x.value), ...(x.value == null ? { targetFrom: 'persona' } : {}) })),
      audienceFrom: a.v === 'none' ? 'none' : a.from,
      presenter: p.v && p.v !== 'none' ? { name: p.v.name, target: targetFor(pres, p.v.name, p.v.value), ...(p.v.value == null ? { targetFrom: 'persona' } : {}) } : null,
      presenterFrom: p.v === 'none' ? 'none' : p.from,
      paradigms: [...new Set([...(g.v && g.v !== 'none' ? g.v : []), ...always])],
      paradigmsFrom: g.v === 'none' ? 'none' : g.from,
    };
  });
  return {
    deck: {
      audience: meta.audience === undefined ? null : meta.audience,
      presenter: meta.presenter === undefined ? null : meta.presenter,
      paradigms: meta.paradigms === undefined ? null : meta.paradigms,
      effective: {
        audience: deckDefault.audience === 'none' ? [] : deckDefault.audience.map((x) => ({ name: x.name, target: targetFor(aud, x.name, x.value), ...(x.value == null ? { targetFrom: 'persona' } : {}) })),
        presenter: deckDefault.presenter && deckDefault.presenter !== 'none' ? { name: deckDefault.presenter.name, target: targetFor(pres, deckDefault.presenter.name, deckDefault.presenter.value), ...(deckDefault.presenter.value == null ? { targetFrom: 'persona' } : {}) } : null,
        // as on every page: the meta page's own and the `always` ones
        paradigms: [...new Set([...(deckDefault.paradigms === 'none' ? [] : deckDefault.paradigms), ...always])],
        from: deckDefault.from,
      },
    },
    always,
    slides,
    problems,
  };
}

module.exports = { parseBlockPlan, setBlockPlan, setPlan, deckPlan, diffEdit, parseSources, setSources, DEFAULT_TARGET, PERSONA_NAME_RE, GUIDE_NAME_RE };
