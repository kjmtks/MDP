'use strict';
// TAG CHECKS — are the deck's tags right for its audience? (2026-12-25; the author:
// 「チェックではなく、タグ」, then 「タグ付け→ストーリー（経路）の設計→スライド計画」 and
// 「ペルソナにとって既知かは，そのスライド以前の授業内容にも依存することに注意」). The check of the
// tagging stage of the flow 知識グラフ → タグ付け → 道筋 → スライド計画 → スライド (app/storyFlow.cjs).
//
// The TAGS (app/story.cjs, `<!-- @tag KIND: #id, … -->` on the meta page) say what the deck does
// with each node: ゴール (where the talk arrives), 含める (taught here), おさらい (known already,
// reviewed briefly), 既知 (assumed known, not explained), and kinds of the deck's own. An AI reads
// them against the audience personas, the knowledge graphs (what the goals need, by the
// relations' words) and the decks before this one (`earlier`: what the lectures before taught —
// what is known to this audience depends on them), and records per tagged node whether its tag
// is right (right | doubtful | wrong), why, and the kind it should have; the nodes the goals need
// that no tag names (`missing`, each with the kind it should get); an overall line. MDP counts.
//
// Pure: a run lives in the deck's records (`ai` → `checks.tags`, newest first); the service
// (app/aiService.cjs, area `tagChecks`) reads and writes them, the MCP tools are
// start_tag_check / record_tag_check / get_tag_checks (app/storyTools.cjs).

const story = require('./story.cjs');
const { deckHash, lineWidth, LINE_MAX } = require('./personaChecks.cjs');

const KEEP = 8;                                    // runs kept per deck, newest first
const VERDICTS = ['right', 'doubtful', 'wrong'];
const VERDICT_ALIAS = {
  ok: 'right', yes: 'right', good: 'right', fine: 'right', correct: 'right', sound: 'right', met: 'right', fits: 'right', holds: 'right',
  unsure: 'doubtful', maybe: 'doubtful', partly: 'doubtful', weak: 'doubtful', questionable: 'doubtful', doubt: 'doubtful', unclear: 'doubtful', check: 'doubtful',
  no: 'wrong', incorrect: 'wrong', bad: 'wrong', broken: 'wrong', unmet: 'wrong', false: 'wrong', mistaken: 'wrong',
};
/** What a tag is judged on. */
const ASPECTS = ['audience', 'earlier', 'goal', 'scope', 'kind'];
const ISSUES_MAX = 8;
const MISSING_MAX = 30;

const norm = (t) => String(t == null ? '' : t).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const rand = () => Math.random().toString(36).slice(2, 6);
const r3 = (x) => Math.round(x * 1000) / 1000;
const oneLine = (v) => String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').trim();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const strList = (v, max) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map(oneLine).filter(Boolean).slice(0, max);

// ---- what a check depends on: the tags ---------------------------------------------------------
/** The tagged nodes, each once, in the kinds' order (the built-ins first): {key, n, entry, tags}. */
function taggedNodes(model) {
  const byNode = story.tagsByNode(model);
  const out = [];
  for (const k of model.tags.kinds) {
    for (const e of k.entries) {
      const key = story.entryKey(e);
      if (out.some((x) => x.key === key)) continue;
      out.push({ key, n: out.length + 1, entry: e.raw, tags: (byNode.get(key) || []).map((t) => t.name + (t.note ? `（${t.note}）` : '')) });
    }
  }
  return out;
}
const goalKeys = (model) => model.goals.map(story.entryKey).join(',');
/** A node's judgement depends on its own tags and on the goals (what they need). */
const nodeHash = (model, t) => deckHash(JSON.stringify([t.key, t.tags, goalKeys(model)]));
/** Every tag as written, the sheet's goal and assumed lines with them, the graphs named. */
function tagsHash(model) {
  const marks = (model.tagDirs || []).map((d) => model.text.slice(d.start, d.end));
  return deckHash(JSON.stringify([model.knowledge ? model.knowledge.paths : [], marks, model.goals.map((e) => e.raw), model.assumed.map((e) => e.raw)]));
}

/** The node a reference names among `nodes` (each {n, key}): its number, its key or its node. */
function nodeOf(nodes, ref) {
  if (ref == null || ref === '') return null;
  const s = String(typeof ref === 'object' ? (ref.key || ref.node || ref.ref || '') : ref).trim();
  if (/^\d+$/.test(s)) return nodes.find((x) => x.n === Number(s)) || null;
  const exact = nodes.find((x) => x.key === s);
  if (exact) return exact;
  if (s.startsWith('local:')) return null;
  const key = story.entryKey(story.parseEntry(s));
  return nodes.find((x) => x.key === key) || null;
}
/** Which nodes `want` names: numbers, keys, "2-5, 7" (default: all). */
function pickNodes(nodes, want) {
  if (want == null || want === '' || (Array.isArray(want) && !want.length)) return nodes;
  const items = Array.isArray(want) ? want : String(want).split(/[,、，]+|\s+(?=\d)/).map((x) => x.trim()).filter(Boolean);
  const picked = new Set();
  for (const it of items) {
    const s = String(it).trim();
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(s);
    if (range) { for (let k = Number(range[1]); k <= Number(range[2]); k++) { const b = nodes.find((x) => x.n === k); if (b) picked.add(b); } continue; }
    const b = nodeOf(nodes, s);
    if (!b) throw new Error(`No tagged node "${s}" in this deck (${nodes.map((x) => `${x.n} ${x.key}`).join(', ') || 'none'}).`);
    picked.add(b);
  }
  return nodes.filter((b) => picked.has(b));
}

// ---- a new run ------------------------------------------------------------------------------------
/**
 * A run of the tag check, before anything is recorded. Every tagged node is in it; `nodes` =
 * which to read now (default all) — the others keep what the newest tag check (`previous`)
 * recorded when their tags and the goals have not changed since (`carried`), else they are
 * `skipped`. `onlyChanged`: of those to read, an unchanged node keeps its record too. What the
 * goals need that no tag names (`missing`) is looked for whenever the whole deck is read.
 */
function newRun({ deck, text, nodes, by, job, lang, onlyChanged, previous, now = new Date() }) {
  const model = story.parseDeckStory(norm(text));
  const all = taggedNodes(model);
  if (!all.length) {
    throw new Error('This deck has no tags yet: say on its meta page what it does with each node — <!-- @tag ゴール: #id -->, <!-- @tag 含める: #a, #b -->, <!-- @tag おさらい: … -->, <!-- @tag 既知: … --> (patch_story {op: "tag", kind, node}; a deck with a route: {op: "routeToTags"}), then check them.');
  }
  const subset = !(nodes == null || nodes === '' || (Array.isArray(nodes) && !nodes.length));
  const chosen = new Set(pickNodes(all, nodes));
  const L = lang === 'en' || lang === 'ja' ? lang : model.lang;
  const targets = all.map((t) => ({ ...t, h: nodeHash(model, t), ...(chosen.has(t) ? {} : { notAsked: true }) }));
  const run = {
    id: `tgc-${stamp(now)}-${rand()}`, kind: 'tags', at: now.toISOString(), deck, by: by || 'ai',
    ...(job ? { job: String(job) } : {}), lang: L === 'en' ? 'en' : 'ja',
    deckHash: deckHash(text), tagsHash: tagsHash(model),
    status: 'running', ...(onlyChanged ? { onlyChanged: true } : {}), ...(subset ? { subset: true } : {}),
    nodes: targets, records: {}, missing: [], missingAsked: !subset, overall: null,
  };
  const prev = previous && previous.kind === 'tags' && Array.isArray(previous.nodes) ? previous : null;
  for (const t of targets) {
    const asked = !t.notAsked;
    delete t.notAsked;
    if (asked && !onlyChanged) continue;
    const old = prev && prev.nodes.find((x) => x.key === t.key);
    const rec = old && prev.records && prev.records[old.key];
    if (old && rec && old.h === t.h) { run.records[t.key] = { ...rec, carried: true }; t.carried = true; }
    else if (!asked) t.skipped = true;
  }
  // what is missing is judged against all the tags: carried only when no tag changed
  if (prev && prev.tagsHash === run.tagsHash && (onlyChanged || subset)) {
    run.missing = (prev.missing || []).map((m) => ({ ...m, carried: true }));
    run.missingAsked = false;
  }
  if (complete(run)) { run.status = 'done'; if (prev && prev.overall && prev.tagsHash === run.tagsHash) run.overall = { ...prev.overall, carried: true }; }
  return run;
}
const complete = (run) => run.nodes.every((t) => t.skipped || run.records[t.key]);

// ---- recording ------------------------------------------------------------------------------------
function verdictOf(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (VERDICTS.includes(s)) return s;
  return VERDICT_ALIAS[s] || null;
}
/** A kind as the deck can write it: a built-in key, or a word of the deck's own. */
function kindOfInput(v) {
  const s = oneLine(v);
  if (!s) return '';
  return story.tagKindOf(s) || s;
}
const entriesOf = (input) => { const v = input.nodes != null ? input.nodes : input.tags; return Array.isArray(v) ? v : v ? [v] : []; };
const refOf = (e) => (e.node != null ? e.node : e.key != null ? e.key : e.n != null ? e.n : e.id);

/**
 * One batch: `nodes` = [{node (number, key or #id), verdict, line, issues, kind (the kind it
 * should have, when not this one), suggestion}], `missing` = [{node, kind, why}], `overall`
 * {line, summary}, `done`. A node recorded again replaces its record; a missing node named
 * again replaces its entry.
 */
function record(run, input, now = new Date()) {
  const errors = [];
  const warnings = [];
  let recorded = 0;
  for (const e of entriesOf(input)) {
    if (!isObj(e)) { errors.push('an entry is not an object'); continue; }
    const ref = refOf(e);
    const t = nodeOf(run.nodes, ref);
    if (!t) { errors.push(`node "${ref}" is not one this check reads (${run.nodes.map((x) => `${x.n} ${x.key}`).join(', ')})`); continue; }
    const verdict = verdictOf(e.verdict);
    if (!verdict) { errors.push(`node ${t.key}: verdict is right, doubtful or wrong — not "${e.verdict}"`); continue; }
    const line = oneLine(e.line);
    if (!line) { errors.push(`node ${t.key}: give a line (one short sentence, the gist)`); continue; }
    if (lineWidth(line) > LINE_MAX * 1.5) warnings.push(`node ${t.key}: the line is long (${Math.round(lineWidth(line))} wide; about ${LINE_MAX} is meant) — kept`);
    const issues = strList(e.issues, ISSUES_MAX);
    if (verdict !== 'right' && !issues.length) warnings.push(`node ${t.key}: ${verdict} without "issues" — say what does not hold`);
    const kind = kindOfInput(e.kind);
    const suggestion = String(e.suggestion == null ? '' : e.suggestion).trim();
    run.records[t.key] = { verdict, line, ...(issues.length ? { issues } : {}), ...(kind ? { kind } : {}), ...(suggestion ? { suggestion } : {}) };
    delete t.carried;
    delete t.skipped;
    recorded++;
  }
  if (input.missing != null) {
    const list = Array.isArray(input.missing) ? input.missing : [input.missing];
    for (const m of list) {
      const o = typeof m === 'string' ? { node: m } : m;
      if (!isObj(o)) { errors.push('missing: an entry is not an object'); continue; }
      const en = story.parseEntry(oneLine(o.node != null ? o.node : o.ref != null ? o.ref : o.id));
      if (!en.ref && !en.name) { errors.push('missing: an entry names no node'); continue; }
      const key = story.entryKey(en);
      if (run.nodes.some((x) => x.key === key)) warnings.push(`missing: ${key} is tagged already — judge its tag instead`);
      const kind = kindOfInput(o.kind);
      if (!kind) warnings.push(`missing: ${key} without "kind" (ゴール, 含める, おさらい, 既知 or the deck's own)`);
      const why = oneLine(o.why != null ? o.why : o.line);
      const entry = { key, entry: en.ref ? `#${en.ref}` : en.name, ...(kind ? { kind } : {}), ...(why ? { why } : {}) };
      const i = run.missing.findIndex((x) => x.key === key);
      if (i >= 0) run.missing[i] = entry; else if (run.missing.length < MISSING_MAX) run.missing.push(entry);
      else { warnings.push(`missing: more than ${MISSING_MAX} — the rest not kept`); break; }
      recorded++;
    }
    run.missingAsked = false;
  }
  if (input.overall != null) {
    const o = typeof input.overall === 'string' ? { line: input.overall } : input.overall;
    const line = oneLine(o && o.line);
    if (line) run.overall = { line, ...(o.summary ? { summary: String(o.summary).trim().slice(0, 1600) } : {}) };
    else warnings.push('overall without a line — not kept');
  }
  const left = run.nodes.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.key);
  if (input.done) {
    if (left.length) warnings.push(`done, but ${left.length} node(s) were not recorded (${left.slice(0, 8).join(', ')})`);
    if (!run.overall) warnings.push('done without "overall"');
    run.status = 'done';
  } else if (!left.length && run.overall) run.status = 'done';
  run.updatedAt = now.toISOString();
  return { recorded, ...(errors.length ? { errors } : {}), ...(warnings.length ? { warnings } : {}), left, runStatus: run.status };
}

// ---- numbers ---------------------------------------------------------------------------------------
function metrics(run) {
  const per = run.nodes.map((t) => {
    const r = run.records[t.key];
    return { key: t.key, n: t.n, entry: t.entry, tags: t.tags, verdict: r ? r.verdict : null, ...(r && r.kind ? { kind: r.kind } : {}), ...(r && r.carried ? { carried: true } : {}), ...(t.skipped && !r ? { skipped: true } : {}) };
  });
  const recorded = per.filter((p) => p.verdict).length;
  const count = (v) => per.filter((p) => p.verdict === v).length;
  const right = count('right');
  const missing = (run.missing || []).length;
  return {
    nodes: per.length, recorded, right, doubtful: count('doubtful'), wrong: count('wrong'), short: count('doubtful') + count('wrong'),
    // what is to fix: a wrong tag, a node the goals need that no tag names (a doubtful one is to make sure of)
    missing, toFix: count('wrong') + missing, skipped: per.filter((p) => p.skipped).length,
    ...(per.length && recorded ? { rightShare: r3(right / per.length) } : {}),
    perNode: per,
  };
}

/** The run against the deck's tags as they are now: where each node is (`located`: now = its key
 *  when it is still tagged; changed = its tags or the goals changed since), `unchecked` = tagged
 *  nodes now that no record covers, `stale` (a tag changed). */
function view(run, text) {
  const model = story.parseDeckStory(norm(text));
  const now = taggedNodes(model);
  const located = run.nodes.map((t) => {
    const x = now.find((y) => y.key === t.key);
    if (!x) return { key: t.key, now: null, changed: true };
    return { key: t.key, now: x.key, tags: x.tags, changed: nodeHash(model, x) !== t.h };
  });
  const covered = new Set(located.filter((l) => l.now && run.records[l.key]).map((l) => l.now));
  const unchecked = now.filter((x) => !covered.has(x.key)).map((x) => x.key);
  const left = run.nodes.filter((t) => !t.skipped && !run.records[t.key]).map((t) => t.key);
  // a missing node that has a tag now is taken care of
  const tagged = new Set(now.map((x) => x.key));
  return {
    ...run,
    metrics: metrics(run),
    located,
    stale: tagsHash(model) !== run.tagsHash,
    changedNodes: located.filter((l) => l.changed).map((l) => l.key),
    unchecked,
    missingNow: (run.missing || []).filter((m) => !tagged.has(m.key)).map((m) => m.key),
    ...(left.length ? { left } : {}),
  };
}

function summary(run) {
  const m = metrics(run);
  return {
    id: run.id, kind: 'tags', at: run.at, ...(run.updatedAt ? { updatedAt: run.updatedAt } : {}), by: run.by, ...(run.job ? { job: run.job } : {}),
    status: run.status, ...(run.onlyChanged ? { onlyChanged: true } : {}),
    metrics: { nodes: m.nodes, recorded: m.recorded, right: m.right, doubtful: m.doubtful, wrong: m.wrong, short: m.short, missing: m.missing, toFix: m.toFix, ...(m.skipped ? { skipped: m.skipped } : {}), ...(m.rightShare != null ? { rightShare: m.rightShare } : {}) },
    ...(run.overall ? { overall: run.overall.line } : {}),
  };
}

// ---- the records -------------------------------------------------------------------------------------
function runsOf(ai) {
  const c = ai && ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  return Array.isArray(c.tags) ? c.tags.filter((r) => isObj(r) && r.kind === 'tags' && Array.isArray(r.nodes)) : [];
}
function findRun(ai, id) { return runsOf(ai).find((r) => r.id === id) || null; }
function putRun(ai, run) {
  const c = ai.checks && typeof ai.checks === 'object' ? ai.checks : {};
  ai.checks = { ...c, tags: [run, ...runsOf(ai).filter((r) => r.id !== run.id)].slice(0, KEEP) };
  return ai;
}
function removeRun(ai, id) {
  const before = runsOf(ai);
  const next = before.filter((r) => r.id !== id);
  ai.checks = { ...(ai.checks && typeof ai.checks === 'object' ? ai.checks : {}), tags: next };
  return next.length < before.length;
}

// ---- what the AI is told -------------------------------------------------------------------------------
const PROCEDURE = [
  'You check this deck\'s TAGS — what it does with each knowledge node, on its meta page: ゴール (where the talk arrives), 含める (taught here), おさらい (known already, reviewed briefly), 既知 (assumed known, not explained) and kinds of the deck\'s own (their meaning in brackets). Not the slides, not the route.',
  '1. get_story {path} — the tags (`tags`), the goals, `earlier` (what the decks before this one in its folder — the lectures before — did with each node: a step, a goal, taught, reviewed, assumed; a node\'s `earlier` on the map) and MDP\'s analysis (a node tagged twice over, tags that exclude one another, a node assumed known that no deck before covers, a node taught here that a deck before taught already). Take the analysis into account.',
  '2. get_knowledge {path: <each graph>} — what the nodes are (summary, content, level) and how they relate (the relations\' names: what a goal needs is for you to read in them).',
  '3. Who listens: get_slide_plan {path} names the audience personas; get_persona says who each is — what they already know, where they stumble. What is KNOWN to them depends on what they bring AND on the lectures before this one (`earlier`): a node a deck before taught (or reviewed) is known to an audience that took that lecture, unless the persona says otherwise; one no deck before covered is known only from elsewhere (the persona\'s background, an earlier course). Read the folder\'s guides that fit (bootstrap lists the slide skills and paradigms).',
  '4. For each tagged node of `nodes` that is neither `carried` (the last check\'s record kept) nor `skipped` (not asked for): is its tag right for this audience? aspects: audience (is a 既知 node really known to them, is a 含める node new to them), earlier (does what the decks before covered agree — 既知 or おさらい after a lecture that taught it, 含める again only on purpose), goal (do the goals need it — a 含める node the goals do not need is a detour), scope (is what is 含める too much for one talk), kind (would another kind fit better — then say which in `kind`).',
  '5. Look for what is MISSING: nodes the goals need (by the relations) that no tag names, and that this audience does not know — each with the kind it should get (含める, おさらい, 既知) and why. A node the goals need and the audience knows may be tagged 既知 so that it is kept in mind.',
  '6. Record with record_tag_check {path, run, nodes: [{node, verdict, line, issues, kind, suggestion}], missing: [{node, kind, why}]} every few nodes: verdict right | doubtful (it may hold — say what to make sure of) | wrong; line = ONE short sentence, the gist (about 40 full-width characters); issues = each starting with its aspect (audience, earlier, goal, scope, kind) and a few words after a colon ("earlier: 第3回 taught it — おさらい"); kind = the kind it should have, when not this one; suggestion = what to change (Markdown; formulas as \\(…\\)).',
  '7. End with overall {line: one sentence on the tags as a whole, summary: what to change first} and done: true.',
  'Do not change the deck or its tags — the person (or the next step of a strategy) decides. Write in the language of the deck.',
];
function instructionsOf(run) {
  return {
    procedure: PROCEDURE.join('\n'),
    nodes: run.nodes.map((t) => ({ n: t.n, node: t.key, tags: t.tags, ...(t.carried ? { carried: true } : {}), ...(t.skipped ? { skipped: 'not asked this time' } : {}), ...(run.records[t.key] && !t.carried ? { recorded: true } : {}) })),
    missing: run.missingAsked ? 'look for it too (`missing`)' : (run.missing || []).length ? 'carried from the last check (no tag changed)' : 'not looked for this time',
  };
}

module.exports = {
  KEEP, VERDICTS, ASPECTS, newRun, record, metrics, view, summary, runsOf, findRun, putRun, removeRun,
  instructionsOf, taggedNodes, nodeOf, pickNodes, tagsHash,
};
