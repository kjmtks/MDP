#!/usr/bin/env node
// The UI dictionaries against the code (src/i18n).
//
//   node scripts/i18n-check.cjs                 summary: keys in the code, missing / unused per language,
//                                               placeholder and tag mismatches, one key translated two ways
//   node scripts/i18n-check.cjs --missing [--lang ja] [--json] [files…]
//                                               the keys of these files (default: all) without a translation,
//                                               each with where it is used
//   node scripts/i18n-check.cjs --keys [files…]   every key of these files, with where it is used
//
// A key is the first string argument of t / translate / tRich / N_, the second of tFor (whose
// first is the language), or the second of tc (whose first is the context: the dictionary key is
// `context\u0004text`; like tc at run time, a missing `context\u0004text` falls back to `text`). Words that
// come as DATA shipped with the app are keys too: public/default-snippets.json (the built-in snippets'
// category, label, description — shown through tc('snippet', …)).
// Dictionaries: src/i18n/locales/<lang>/*.json (flat maps, merged; one file per area of the app).
'use strict';
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const LOCALES = path.join(SRC, 'i18n', 'locales');

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const files = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--lang'].includes(argv[i - 1])));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

const FNS = new Set(['t', 'translate', 'tRich', 'N_']);
function keysOf(file) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const lit = (n) => n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;
  (function visit(n) {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const name = n.expression.text;
      let key = null;
      if (FNS.has(name)) key = lit(n.arguments[0]);
      else if (name === 'tFor') key = lit(n.arguments[1]);
      else if (name === 'tc') { const c = lit(n.arguments[0]), k = lit(n.arguments[1]); if (c != null && k != null) key = `${c}\u0004${k}`; }
      if (key != null) out.push({ key, at: `${rel}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}` });
    }
    ts.forEachChild(n, visit);
  })(sf);
  return out;
}

// the built-in snippets (shown through t() in the Snippets panel)
const DATA = [path.join(ROOT, 'public', 'default-snippets.json')];
function dataKeys(file) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const out = [];
  const add = (k) => { if (typeof k === 'string' && k.trim()) out.push({ key: `snippet\u0004${k}`, at: rel }); };
  for (const c of JSON.parse(fs.readFileSync(file, 'utf8'))) {
    add(c.category);
    for (const it of c.items || []) { add(it.label); add(it.description); }
  }
  return out;
}

function loadDict(lang) {
  const dir = path.join(LOCALES, lang);
  const dict = {};
  const from = {};
  const conflicts = [];
  if (!fs.existsSync(dir)) return { dict, from, conflicts };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const part = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const [k, v] of Object.entries(part)) {
      if (k in dict && dict[k] !== v) conflicts.push({ key: k, a: `${from[k]}: ${dict[k]}`, b: `${f}: ${v}` });
      dict[k] = v; from[k] = f;
    }
  }
  return { dict, from, conflicts };
}

const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const tags = (s) => [...String(s).matchAll(/<\/?(\d+)\s*\/?>/g)].map((m) => m[0].replace(/\s/g, '')).sort().join(',');

const scanned = (files.length ? files.map((f) => path.resolve(f)) : [...walk(SRC), ...DATA])
  .flatMap((f) => (f.endsWith('.json') ? dataKeys(f) : keysOf(f)));
const used = new Map();
for (const { key, at } of scanned) { if (!used.has(key)) used.set(key, []); used.get(key).push(at); }

// a context key is met by the plain text when the dictionary has no entry of its own (tc's fallback)
const CTX = '\u0004';
const has = (dict, k) => k in dict || (k.includes(CTX) && k.slice(k.indexOf(CTX) + 1) in dict);
const usedPlain = new Set([...used.keys()].filter((k) => k.includes(CTX)).map((k) => k.slice(k.indexOf(CTX) + 1)));

const langs = fs.existsSync(LOCALES) ? fs.readdirSync(LOCALES).filter((d) => fs.statSync(path.join(LOCALES, d)).isDirectory()) : [];
const lang = opt('--lang', 'ja');

if (flag('--keys') || flag('--missing')) {
  const { dict } = loadDict(lang);
  const list = [...used.entries()].filter(([k]) => flag('--keys') || !has(dict, k)).map(([key, at]) => ({ key, at }));
  if (flag('--json')) console.log(JSON.stringify(list, null, 1));
  else for (const { key, at } of list) console.log(`${JSON.stringify(key)}\t${at.slice(0, 3).join(' ')}${at.length > 3 ? ` +${at.length - 3}` : ''}`);
  process.exit(0);
}

let bad = 0;
console.log(`keys in the code: ${used.size}`);
for (const l of langs) {
  const { dict, from, conflicts } = loadDict(l);
  const missing = [...used.keys()].filter((k) => !has(dict, k));
  const unused = Object.keys(dict).filter((k) => !used.has(k) && !usedPlain.has(k));
  const ph = Object.entries(dict).filter(([k, v]) => used.has(k) && placeholders(k) !== placeholders(v));
  const tg = Object.entries(dict).filter(([k, v]) => used.has(k) && tags(k) !== tags(v));
  const empty = Object.entries(dict).filter(([, v]) => !String(v).trim());
  console.log(`\n[${l}] ${Object.keys(dict).length} entries · missing ${missing.length} · unused ${unused.length} · placeholders differ ${ph.length} · tags differ ${tg.length} · empty ${empty.length} · translated two ways ${conflicts.length}`);
  for (const k of missing.slice(0, 30)) console.log(`  missing  ${JSON.stringify(k)}  ${used.get(k)[0]}`);
  if (missing.length > 30) console.log(`  … ${missing.length - 30} more (--missing lists them)`);
  for (const k of unused.slice(0, 20)) console.log(`  unused   ${JSON.stringify(k)}  (${from[k]})`);
  for (const [k, v] of ph) console.log(`  placeholders ${JSON.stringify(k)} → ${JSON.stringify(v)}`);
  for (const [k, v] of tg) console.log(`  tags ${JSON.stringify(k)} → ${JSON.stringify(v)}`);
  for (const [k] of empty) console.log(`  empty ${JSON.stringify(k)}`);
  for (const c of conflicts) console.log(`  two ways ${JSON.stringify(c.key)}: ${c.a} | ${c.b}`);
  bad += ph.length + tg.length + empty.length;
}
process.exit(bad ? 1 : 0);
