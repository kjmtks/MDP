'use strict';
// Personas (2026-12-17) — WHO a deck is for and WHO presents it, one Markdown file
// each in a folder's `.mdp`:
//
//   <cdir>/audience-persona/<name>.md    a listener   (香川太郎 — 情報コース 2 年前期・まじめ)
//   <cdir>/presenter-persona/<name>.md   the speaker  (兒島 — 学部の授業担当・やさしめ，おもしろめ)
//
//   ---
//   name: 香川太郎                  shown name (default: the file name — the persona's id)
//   summary: 香川大学創造工学部情報コース 2 年前期・まじめ     one line
//   color: "#3b82f6"               the default avatar's colour (a silhouette)
//   icon: 香川太郎.icon.png         an image in the same folder (set_persona_icon / the panel)
//   target: 80                     the satisfaction (audience) / comfort (presenter) a deck
//                                  should EXCEED for this persona by default (0–100; 80)
//   primary: true                  in a deck's default audience / the default presenter
//   ---
//   # 香川太郎
//   ## 誰か … (the template's sections; free Markdown)
//   ## 満足度の尺度   (optional: the persona's own scale, one `- 80: …` line per anchor —
//                     app/personaScales.cjs; a presenter: 話しやすさの尺度 / 習熟度の尺度)
//
// They cascade like glossaries and skills: root→nearest, a nearer `.mdp`'s file of the
// same NAME replaces a parent's (the author, 2026-12-17: 上位の.mdpを取り込みつつ同名は
// オーバーライドする). A deck chooses its personas per slide with directives
// (app/deckPlan.cjs). Without any, its default audience is the primary personas of the
// NEAREST `.mdp` that has audience personas of its own (all of them when none is
// primary) — the rule of the old `audience/` folder, so a course's students and a talk's
// listeners never mix unless a deck asks for both; its default presenter likewise.
// The old `<cdir>/audience/<name>.md` files are read as audience personas too (`legacy`;
// a file of the same name in `audience-persona/` of the same `.mdp` wins).
//
// PERSONA FILES (2026-12-25) — a persona may be ONE FILE anywhere in the workspace,
// `<name>.persona.md`, its kind in its own frontmatter, so personas can be kept in a git
// repository (read through a git link `.mdpgitrepos` — a KJPortal project's persona library,
// say) and shared by the decks of several folders (the author, 2026-12-25: 「persona.mdの
// ようなファイルにして、どこにでも置けるようにして。そうすると、gitリポジトリでペルソナを
// 管理できる。」):
//
//   香川太郎.persona.md    ---
//                          kind: audience       (or presenter; 聴衆 / 聞き手 / 受講者,
//                                                発表者 / 話し手 / 講師 too)
//                          name / summary / color / icon / target / primary as above
//                          ---
//
// Where a deck's personas come from (listPool):
//   1. its folders' `.mdp`s, root → nearest: `<cdir>/personas/` (every *.persona.md in it and
//      below, through a link too) and the older folders above — within one `.mdp` personas/
//      wins, then the kind's folder, then audience/; a nearer `.mdp`'s persona replaces a
//      parent's of the same name;
//   2. the deck's own `<!-- @personas ../聴衆/, /共有/兒島.persona.md -->` on its meta page
//      (files and folders; app/deckPlan.cjs parseSources), which replace a folder's persona
//      of the same name — of two the deck names under one name, the first counts.
// A persona inside a git link is read only: the panel and the tools say where it is changed
// (on its page, or in a clone of the repository).
// Shared by app/aiService.cjs (the app's IPC / web endpoint) and the MCP tools.

const { parseFrontmatter, strayProblem, setFrontmatterLine, yamlScalar, splitFrontmatter } = require('./skills.cjs');
const scalesLib = require('./personaScales.cjs');
const { parseSources } = require('./deckPlan.cjs');

const KINDS = {
  audience: { dir: 'audience-persona', legacyDir: 'audience', label: 'audience persona' },
  presenter: { dir: 'presenter-persona', legacyDir: null, label: 'presenter persona' },
};
const MAX_FILE = 64 * 1024;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ICON_EXT_RE = /\.(png|jpe?g|gif|webp|svg)$/i;
const MAX_ICON = 2 * 1024 * 1024;
const DEFAULT_TARGET = 80;
// The default avatars' colours (a persona without `color` gets one by its name).
const PALETTE = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f', '#9333ea', '#0f766e'];

// persona files and the folders they are found in
const PERSONA_FILE_RE = /\.persona\.md$/i;
const PERSONAS_DIR = 'personas';
// the older folders of a `.mdp`, in the order they are read (a later one wins within the `.mdp`)
const OLD_FOLDERS = [
  { sub: 'audience', kind: 'audience', legacy: true },
  { sub: 'audience-persona', kind: 'audience' },
  { sub: 'presenter-persona', kind: 'presenter' },
];
const GITLINK_RE = /\.mdpgitrepos$/i;
const MDPLINK_RE = /\.mdplink$/i;
const WALK_DEPTH = 3;        // folders below a persona folder that are looked into (a link is one)
const WALK_ENTRIES = 400;    // entries looked at in one persona folder and below
const KIND_WORDS = {
  audience: ['audience', 'listener', 'listeners', '聴衆', '聞き手', '受講者'],
  presenter: ['presenter', 'speaker', '発表者', '話し手', '講師'],
};

const clean = (s, max = 2000) => String(s == null ? '' : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max);
const truthy = (v) => v === true || /^(true|yes|1)$/i.test(String(v == null ? '' : v).trim());
/** The kind a word names ('audience' | 'presenter'), or null — a persona file's `kind:`. */
function kindWord(v) {
  const w = String(v == null ? '' : v).trim().toLowerCase().replace(/[-_ ]?personas?$/, '').replace(/ペルソナ$/, '');
  for (const [k, words] of Object.entries(KIND_WORDS)) if (words.includes(w)) return k;
  return null;
}
const kindOf = (k) => {
  const key = kindWord(k) || String(k || '').toLowerCase().replace(/[-_ ]?persona$/, '');
  if (!KINDS[key]) throw new Error('"kind" must be "audience" or "presenter".');
  return key;
};
const checkName = (name) => {
  const n = String(name == null ? '' : name).trim().replace(/\.persona\.md$/i, '').replace(/\.md$/i, '');
  if (!NAME_RE.test(n)) throw new Error(`"${n}" is not a persona name — letters and digits (any script), then also _ . - ; at most 64 characters, no spaces.`);
  return n;
};
function colorFor(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
const targetOf = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/%$/, ''));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
};

/** One persona file → the fields MDP uses. `name` is the FILE name (the id directives
 *  and tools use); `title` the shown name. `kind` = the folder's kind (an older folder),
 *  or null for a persona file (`*.persona.md`), which says its kind itself — none, or a word
 *  that is no kind, is read as an audience persona with a problem. `opts.file` = it is a
 *  persona file: its icon may be in a folder below it. */
function parsePersona(text, fileName, kind, opts = {}) {
  const { data, body, hasFrontmatter, stray } = parseFrontmatter(String(text || ''));
  const heading = (/^#\s+(.+)$/m.exec(body) || [])[1] || '';
  const sections = [];
  const re = /^##\s+(.+)$/gm;
  let m;
  const marks = [];
  while ((m = re.exec(body))) marks.push({ heading: m[1].trim(), start: m.index, after: m.index + m[0].length });
  marks.forEach((s, i) => sections.push({ heading: s.heading, text: body.slice(s.after, i + 1 < marks.length ? marks[i + 1].start : body.length).trim() }));
  const color = COLOR_RE.test(String(data.color || '').trim()) ? String(data.color).trim().toLowerCase() : null;
  const icon = clean(data.icon, 200);
  const problems = [];
  if (stray) problems.push(strayProblem(stray));
  const rawKind = clean(data.kind, 40);
  const said = rawKind ? kindWord(rawKind) : null;
  let k;
  if (kind) {
    k = kindOf(kind);
    if (said && said !== k) problems.push(`kind: ${rawKind} — but it is in ${KINDS[k].dir}/, so it is read as ${k === 'presenter' ? 'a presenter' : 'an audience'} persona`);
  } else {
    k = said || 'audience';
    if (rawKind && !said) problems.push(`kind "${rawKind}" is neither audience nor presenter — read as an audience persona`);
    else if (!rawKind) problems.push('no `kind:` (audience or presenter) — read as an audience persona');
  }
  if (data.color != null && data.color !== '' && !color) problems.push(`color "${clean(data.color, 40)}" is not #rrggbb`);
  if (data.target != null && data.target !== '' && targetOf(data.target) == null) problems.push(`target "${clean(data.target, 40)}" is not 0–100`);
  const iconOk = !icon || (ICON_EXT_RE.test(icon) && (opts.file ? !/\\|^\/|(^|\/)\.\.?(\/|$)|^[a-z][a-z0-9+.-]*:/i.test(icon) : !/[\\/]/.test(icon)));
  if (!iconOk) problems.push(opts.file ? `icon "${icon}" must be an image file (png, jpg, gif, webp, svg) beside the persona file or in a folder below it` : `icon "${icon}" must be an image file (png, jpg, gif, webp, svg) in the persona's own folder`);
  // the persona's own scale(s) — a section 「## 満足度の尺度」 … (app/personaScales.cjs)
  const sc = scalesLib.parseScales(sections, k);
  problems.push(...sc.problems);
  const incomplete = incompleteSections(sections, k);
  return {
    kind: k,
    name: fileName,
    title: clean(data.name, 80) || clean(heading, 80) || fileName,
    summary: clean(data.summary, 300) || clean(data.description, 300),
    color: color || colorFor(fileName),
    ...(color ? {} : { colorAuto: true }),
    icon: icon && iconOk ? icon : null,
    target: targetOf(data.target),
    primary: truthy(data.primary),
    body: body.trim(),
    sections,
    ...(Object.keys(sc.scales).length ? { scales: sc.scales } : {}),
    ...(incomplete.length ? { incomplete } : {}),
    ...(hasFrontmatter ? {} : { noFrontmatter: true }),
    ...(problems.length ? { problem: problems.join('; ') } : {}),
  };
}

const dirOf = (path) => String(path).split('/').slice(0, -1).join('/');
const byFileName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
// the deck's own first (what its @personas names), then primary, then by name
const byPrimaryName = (a, b) => ((a.from === 'deck' ? 0 : 1) - (b.from === 'deck' ? 0 : 1)) || (b.primary - a.primary) || a.name.localeCompare(b.name);

/** Every `*.persona.md` in `dir` and below — into a git link (`.mdpgitrepos`) anywhere and a
 *  `.mdplink` in a local folder too —, at most WALK_DEPTH folders down and WALK_ENTRIES
 *  entries; dot-files, dot-folders and node_modules skipped. → {files: [workspace paths,
 *  sorted], truncated?}. Throws when `dir` itself cannot be listed. */
async function personaFilesIn(dir, resolveTarget, vfs) {
  const files = [];
  let left = WALK_ENTRIES;
  let truncated = false;
  const walk = async (d, level) => {
    const target = resolveTarget(d);
    const entries = await vfs.vfsList(target);
    const subs = [];
    for (const e of [...entries].sort(byFileName)) {
      if (left-- <= 0) { truncated = true; break; }
      if (e.name.startsWith('.')) continue;
      const path = d ? `${d}/${e.name}` : e.name;
      if (!e.isDir && PERSONA_FILE_RE.test(e.name)) { files.push(path); continue; }
      if (level >= WALK_DEPTH) continue;
      const link = !e.isDir && ((GITLINK_RE.test(e.name) && target.kind !== 'git') || (MDPLINK_RE.test(e.name) && target.kind === 'local'));
      if ((e.isDir && e.name !== 'node_modules') || link) subs.push(path);
    }
    await Promise.all(subs.map((s) => walk(s, level + 1).catch(() => { /* a folder that cannot be read: nothing from it */ })));
  };
  await walk(dir, 0);
  return { files: files.sort(), ...(truncated ? { truncated: true } : {}) };
}

/** Read one persona file → the parsed fields + path, iconPath, layout ('file' = a
 *  `*.persona.md`, 'folder' = in an older kind's folder, 'legacy' = in audience/), readOnly
 *  (why it cannot be changed here: inside a git link) and web (its page there), `extra`
 *  added (from, configDir, legacy, source). `kind` = the folder's kind (null: the file's own).
 *  → {skip} for a file name that is no persona name. */
async function readPersonaFile(path, resolveTarget, vfs, kind, extra = {}) {
  const fileName = path.split('/').pop();
  const isFile = PERSONA_FILE_RE.test(fileName);
  const name = fileName.replace(isFile ? PERSONA_FILE_RE : /\.md$/i, '');
  if (!NAME_RE.test(name)) return { skip: `${path}: "${name}" is not a persona name (letters and digits, then also _ . -; no spaces)` };
  const target = resolveTarget(path);
  const text = String(await vfs.vfsReadText(target));
  const p = parsePersona(text.slice(0, MAX_FILE), name, isFile ? null : kind, { file: isFile });
  const readOnly = typeof vfs.readOnlyReasonOf === 'function' ? await vfs.readOnlyReasonOf(target).catch(() => null) : null;
  const web = readOnly && typeof vfs.webUrlOf === 'function' ? await vfs.webUrlOf(target).catch(() => null) : null;
  return {
    ...p,
    path,
    ...(p.icon ? { iconPath: dirOf(path) ? `${dirOf(path)}/${p.icon}` : p.icon } : {}),
    layout: isFile ? 'file' : extra.legacy ? 'legacy' : 'folder',
    ...(readOnly ? { readOnly } : {}),
    ...(web ? { web } : {}),
    ...(text.length > MAX_FILE ? { truncated: true } : {}),
    ...extra,
  };
}
// Read several, keeping their order (a file that cannot be read is left out).
const readAll = (paths, resolveTarget, vfs, kind, extra) => Promise.all(paths.map((path) => readPersonaFile(path, resolveTarget, vfs, kind, extra).catch(() => null)));

/** Where a deck's @personas entry points (workspace-relative; '' = the root), as a deck
 *  writes paths (app/story.cjs resolveKgPath reads @knowledge so): from the deck's folder,
 *  `/x` = from the workspace root. → {path} | {error}. */
function resolveSource(deckPath, entry) {
  const e = String(entry == null ? '' : entry).trim().replace(/\\/g, '/');
  if (!e) return { error: 'an empty entry' };
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(e) || e.startsWith('//')) return { error: 'not a path in the workspace (a URL or a drive) — write it from the deck\'s folder, or /… from the workspace root' };
  const parts = e.startsWith('/') ? [] : String(deckPath || '').replace(/\\/g, '/').split('/').slice(0, -1);
  for (const seg of e.replace(/^\/+/, '').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return { error: 'it goes above the workspace' }; parts.pop(); continue; }
    parts.push(seg);
  }
  return { path: parts.join('/') };
}
/** The entry a deck writes for a workspace path (a persona file, or a folder of them): from
 *  the deck's folder, or /… when that would climb more than two folders. */
function relativeSource(deckPath, path, isFolder) {
  const from = String(deckPath || '').replace(/\\/g, '/').split('/').slice(0, -1);
  const to = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
  const max = isFolder ? to.length : to.length - 1;
  let i = 0;
  while (i < from.length && i < max && from[i] === to[i]) i++;
  const up = from.length - i;
  if (up > 2) return `/${to.join('/')}${isFolder ? '/' : ''}`;
  const rel = [...new Array(up).fill('..'), ...to.slice(i)].join('/');
  return isFolder ? `${rel || '.'}/` : rel;
}

/**
 * The personas a deck can use: its folders' `.mdp`s (`chain`, root → nearest) and the
 * files and folders its `@personas` names (`deck` = {path, text}: the deck's workspace path —
 * its entries are read from its folder — and its text). → {audience, presenter (primary
 * first), sources: [{entry, path, type: 'file'|'folder', personas: [{name, kind}], shadowed?: [{name, kind, path, first}] (a name an earlier entry brought already: not used),
 * readOnly?, problem?, truncated?}], written (the deck writes @personas), problems:
 * [{slide?, message}]}. Each persona: the parsed fields + path, iconPath, from ('deck' or
 * its `.mdp`), configDir (a `.mdp`'s), source (the deck's entry), layout, legacy, readOnly,
 * web, overrides (the `from` of the persona of the same name it replaced), oldCopy (an older
 * folder's file of the same name in its `.mdp`, changed after this copy was made).
 */
async function listPool({ chain = [], deck = null } = {}, resolveTarget, vfs) {
  const pool = { audience: new Map(), presenter: new Map() };
  const problems = [];
  const put = (p) => {
    const key = p.name.toLowerCase();
    const prev = pool[p.kind].get(key);
    pool[p.kind].delete(key);
    pool[p.kind].set(key, prev ? { ...p, overrides: prev.from } : p);
  };
  // 1. the folders' .mdp, root → nearest
  for (const cdir of chain) {
    const own = { audience: new Map(), presenter: new Map() };
    const older = { audience: new Map(), presenter: new Map() };
    for (const f of OLD_FOLDERS) {
      let entries;
      try { entries = await vfs.vfsList(resolveTarget(`${cdir}/${f.sub}`)); } catch { continue; }
      const paths = entries.filter((e) => !e.isDir && /\.md$/i.test(e.name) && !e.name.startsWith('.')).sort(byFileName).map((e) => `${cdir}/${f.sub}/${e.name}`);
      for (const p of await readAll(paths, resolveTarget, vfs, f.kind, { from: cdir, configDir: cdir, ...(f.legacy ? { legacy: true } : {}) })) {
        if (!p || p.skip) continue;
        own[p.kind].set(p.name.toLowerCase(), p);
        if (p.layout !== 'file') older[p.kind].set(p.name.toLowerCase(), p);
      }
    }
    let found = { files: [] };
    try { found = await personaFilesIn(`${cdir}/${PERSONAS_DIR}`, resolveTarget, vfs); } catch { /* no personas/ folder */ }
    if (found.truncated) problems.push({ message: `${cdir}/${PERSONAS_DIR}: more than ${WALK_ENTRIES} entries — the rest were not looked at` });
    const here = { audience: new Map(), presenter: new Map() };
    for (const p of await readAll(found.files, resolveTarget, vfs, null, { from: cdir, configDir: cdir })) {
      if (!p) continue;
      if (p.skip) { problems.push({ message: p.skip }); continue; }
      const key = p.name.toLowerCase();
      if (here[p.kind].has(key)) { problems.push({ message: `${p.path}: ${cdir}/${PERSONAS_DIR} has ${p.kind === 'presenter' ? 'a presenter' : 'an audience'} persona "${p.name}" already (${here[p.kind].get(key)}) — the first counts` }); continue; }
      here[p.kind].set(key, p.path);
      const was = older[p.kind].get(key);
      own[p.kind].set(key, was ? { ...p, olderCopy: was.path } : p);
    }
    for (const kind of ['audience', 'presenter']) for (const p of own[kind].values()) put(p);
  }
  // 2. the deck's own @personas
  const sources = [];
  let written = false;
  if (deck && typeof deck.text === 'string') {
    const parsed = parseSources(deck.text);
    written = parsed.written;
    problems.push(...parsed.problems);
    const picked = { audience: new Map(), presenter: new Map() };
    for (const entry of parsed.entries) {
      const at = resolveSource(deck.path, entry);
      const src = { entry };
      sources.push(src);
      if (at.error) { src.problem = at.error; problems.push({ slide: 0, message: `@personas ${entry}: ${at.error}` }); continue; }
      src.path = at.path;
      let files;
      if (/\.md$/i.test(at.path)) {
        src.type = 'file';
        if (!PERSONA_FILE_RE.test(at.path)) { src.problem = 'a persona file is named <name>.persona.md'; problems.push({ slide: 0, message: `@personas ${entry}: ${src.problem}` }); continue; }
        files = [at.path];
      } else {
        src.type = 'folder';
        try {
          const f = await personaFilesIn(at.path, resolveTarget, vfs);
          files = f.files;
          if (f.truncated) src.truncated = true;
        } catch (e) {
          src.problem = `no such folder here (${String(e && e.message ? e.message : e).slice(0, 160)})`;
          problems.push({ slide: 0, message: `@personas ${entry}: ${src.problem}` });
          continue;
        }
      }
      try { const t = resolveTarget(at.path); const why = typeof vfs.readOnlyReasonOf === 'function' ? await vfs.readOnlyReasonOf(t).catch(() => null) : null; if (why) src.readOnly = why; } catch { /* below */ }
      src.personas = [];
      const read = await readAll(files, resolveTarget, vfs, null, { from: 'deck', source: entry });
      read.forEach((p, i) => {
        if (!p) { if (src.type === 'file') src.problem = 'not found (or it cannot be read)'; else problems.push({ slide: 0, message: `@personas ${entry}: ${files[i]} cannot be read` }); return; }
        if (p.skip) { problems.push({ slide: 0, message: `@personas ${entry}: ${p.skip}` }); return; }
        const key = p.name.toLowerCase();
        const first = picked[p.kind].get(key);
        if (first) {
          problems.push({ slide: 0, message: `@personas: ${p.path} is a second ${p.kind === 'presenter' ? 'presenter' : 'audience'} persona "${p.name}" (the first is ${first.path}, from ${first.source}) — the first counts` });
          (src.shadowed || (src.shadowed = [])).push({ name: p.name, kind: p.kind, path: p.path, first: first.path });
          return;
        }
        picked[p.kind].set(key, p);
        src.personas.push({ name: p.name, kind: p.kind });
      });
      if (src.problem) problems.push({ slide: 0, message: `@personas ${entry}: ${src.problem}` });
      else if (!src.personas.length) { src.problem = src.type === 'folder' ? 'no persona file (*.persona.md) in it' : 'no persona in it'; problems.push({ slide: 0, message: `@personas ${entry}: ${src.problem}` }); }
    }
    for (const kind of ['audience', 'presenter']) for (const p of picked[kind].values()) put(p);
  }
  // 3. an older folder's copy changed after the persona file was made from it (an older MDP
  //    wrote it — this one reads the persona file): say so
  const all = [...pool.audience.values(), ...pool.presenter.values()];
  if (typeof vfs.vfsStat === 'function') {
    await Promise.all(all.filter((p) => p.olderCopy).map(async (p) => {
      try {
        const [a, b] = await Promise.all([vfs.vfsStat(resolveTarget(p.olderCopy)), vfs.vfsStat(resolveTarget(p.path))]);
        if (a && b && a.mtime && b.mtime && a.mtime > b.mtime + 60 * 1000) p.oldCopy = { path: p.olderCopy, changed: new Date(a.mtime).toISOString(), note: `${p.olderCopy} (the older folder) changed after ${p.path} was made from it — an older MDP wrote it; this MDP reads ${p.path}. Bring the change over, then delete the old file.` };
      } catch { /* one of them gone */ }
    }));
  }
  return {
    audience: [...pool.audience.values()].sort(byPrimaryName),
    presenter: [...pool.presenter.values()].sort(byPrimaryName),
    sources, written, problems,
  };
}

/** The personas of one kind for a chain (root→nearest) — listPool without a deck. */
async function listPersonas(kind, chain, resolveTarget, vfs) {
  return (await listPool({ chain }, resolveTarget, vfs))[kindOf(kind)];
}

/** A deck's default personas of a kind (names): when the deck's @personas brings personas
 *  of this kind, the primary ones among them; else those of the NEAREST `.mdp` of the chain
 *  that has personas of this kind of its own — all of them when none is primary (audience);
 *  the primary one, else the only one (presenter). */
function defaultPersonas(kind, personas, chain) {
  const k = kindOf(kind);
  const pick = (own) => {
    const primary = own.filter((p) => p.primary);
    if (k === 'presenter') return primary.length ? [primary[0].name] : own.length === 1 ? [own[0].name] : [];
    return (primary.length ? primary : own).map((p) => p.name);
  };
  const fromDeck = personas.filter((p) => p.from === 'deck');
  if (fromDeck.length) return pick(fromDeck);
  for (let i = chain.length - 1; i >= 0; i--) {
    const own = personas.filter((p) => p.configDir === chain[i] && p.from !== 'deck');
    if (own.length) return pick(own);
  }
  return [];
}

const findPersona = (personas, name) => {
  const key = String(name || '').trim().replace(/\.md$/i, '').toLowerCase();
  return personas.find((p) => p.name.toLowerCase() === key) || personas.find((p) => p.title.toLowerCase() === key) || null;
};

const AUDIENCE_SECTIONS = [
  ['誰か', '学年・所属・どの授業／場面で聞くか．一文で言える姿．'],
  ['すでに知っていること', '前提として使える知識（この科目より前に習ったこと，使える道具）．'],
  ['知らないこと・つまずくこと', 'まだ知らない語や考え方，よくつまずく所と，そのときの反応．'],
  ['意外なこと・想像しにくいこと', '一度聞いただけでは受け取れないこと（直感に反する結果，見たことのない量）．'],
  ['頭に置ける量・覚えていられること', '一枚で受け取れる新しいことの数，前の枚・前回の内容をどれだけ覚えているか（目安）．'],
  ['関心・動機', '何に興味を持ち，何のために聞くか．'],
  ['これまでの反応', '実際の授業・発表で見た反応（日付つき）．'],
  ['届くもの', '何があると「わかった」「おもしろい」と感じるか．'],
];
const PRESENTER_SECTIONS = [
  ['誰か', '立場と，どの場面で話すか（授業担当者として，学会の発表者として…）．'],
  ['話し方と持ち味', '口調，間の取り方，ユーモア（やさしめ，おもしろめ…）．台本の手本になる一節があれば．'],
  ['よく知っていること', '自信をもって説明でき，質問にも答えられる分野．'],
  ['よく知らないこと', '準備が要る所．未知の技術・新しい結果など，発表の前に理解しておくべきもの．'],
  ['大事にしていること', '発表で譲れないこと（学術的に正確，聴衆の目線，結論を先に…）．'],
  ['苦手なこと・避けたいこと', '言いにくい言い回し，やりたくない演出．'],
  ['準備に使える時間', '一回の発表の準備にかけられる時間の目安．'],
];

// A template section left to fill (2026-12-23): a check reads such a persona mostly by
// what it cannot do — the audience persona ふつうの2年生 had 関心・動機「（作者が書き足す）」
// and これまでの反応「（まだ記録がない．日付と回を添えて書き足す）」. Empty = only the
// template's hint (a comment) or nothing; placeholder = a whole line in brackets that says
// it is still to be written.
const TODO_RE = /書き足|追記|未記入|記入する|まだ|TODO|TBD|to be (?:written|added|filled)|not yet|fill (?:it )?in/i;
const PLACEHOLDER_LINE_RE = /^(?:[-*+・]\s*)?[（(][^（）()]*[）)]$/;
function incompleteSections(sections, kind) {
  const names = new Set((kind === 'presenter' ? PRESENTER_SECTIONS : AUDIENCE_SECTIONS).map(([h]) => h));
  const out = [];
  for (const s of sections || []) {
    if (!names.has(s.heading)) continue;
    // a bare bullet ("- ") holds nothing either
    const lines = String(s.text || '').replace(/<!--[\s\S]*?-->/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !/^[-*+・]$/.test(l));
    if (!lines.length) { out.push({ section: s.heading, why: 'empty' }); continue; }
    const ph = lines.find((l) => PLACEHOLDER_LINE_RE.test(l) && TODO_RE.test(l));
    if (ph) out.push({ section: s.heading, why: 'placeholder', text: ph.replace(/^[-*+・]\s*/, '').slice(0, 120) });
  }
  return out;
}

/** A persona text with its own scale of `measure` (satisfaction; comfort, mastery) set to
 *  `anchors` ([{value, words}]) or removed (null → MDP's default again). */
function setPersonaScale(text, kind, measure, anchors) {
  const k = kindOf(kind);
  const ms = scalesLib.measuresOf(k);
  if (!ms.some((m) => m.id === measure)) throw new Error(`scale: ${k === 'presenter' ? 'a presenter' : 'an audience'} persona has the scale${ms.length > 1 ? 's' : ''} ${ms.map((m) => m.id).join(' and ')} — not "${measure}".`);
  const list = anchors == null ? null : scalesLib.anchorsArg(anchors, measure);
  return scalesLib.setScaleSection(String(text == null ? '' : text).replace(/^\uFEFF/, ''), k, measure, list);
}

/** A new persona file (frontmatter + the kind's sections, each with a hint). It says its
 *  kind (a persona file must; one in an older kind's folder reads it as a check). */
function personaTemplate(kind, { name, title, summary, color, target, primary } = {}) {
  const k = kindOf(kind);
  const n = checkName(name);
  const sections = k === 'presenter' ? PRESENTER_SECTIONS : AUDIENCE_SECTIONS;
  const fm = [
    '---',
    `kind: ${k}`,
    ...(title && title !== n ? [`name: ${yamlScalar(String(title))}`] : []),
    `summary: ${yamlScalar(clean(summary, 300) || (k === 'presenter' ? '（立場・場面と話し方を一行で）' : '（誰か・場面・特徴を一行で）'))}`,
    `color: "${COLOR_RE.test(String(color || '')) ? String(color).toLowerCase() : colorFor(n)}"`,
    ...(targetOf(target) != null ? [`target: ${targetOf(target)}`] : []),
    ...(primary ? ['primary: true'] : []),
    '---',
  ];
  const body = [`# ${title || n}`, '', ...sections.flatMap(([h, hint]) => [`## ${h}`, '', `<!-- ${hint} -->`, ''])];
  return `${fm.join('\n')}\n\n${body.join('\n').trim()}\n`;
}

/** Set (or remove, with null / '') frontmatter fields of a persona text; a text without
 *  a frontmatter gets one. The result is read back (setFrontmatterLine) — nothing is
 *  returned that the reader would read otherwise. */
function setPersonaFields(text, fields) {
  let out = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (const [key, value] of Object.entries(fields || {})) {
    if (!/^(kind|name|summary|color|icon|target|primary|description)$/.test(key)) throw new Error(`"${key}" is not a persona field.`);
    if (value === undefined) continue;
    if (value === null || value === '' || (key === 'primary' && !truthy(value))) {
      if (parseFrontmatter(out).data[key] !== undefined) out = setFrontmatterLine(out, key, null);
      continue;
    }
    if (key === 'color' && !COLOR_RE.test(String(value))) throw new Error('"color" must be #rrggbb.');
    if (key === 'target' && targetOf(value) == null) throw new Error('"target" must be 0–100.');
    if (key === 'icon' && (!ICON_EXT_RE.test(String(value)) || /\\|^\/|(^|\/)\.\.?(\/|$)/.test(String(value)))) throw new Error('"icon" must be an image file beside the persona (or in a folder below a persona file).');
    if (key === 'kind' && !kindWord(value)) throw new Error('"kind" must be audience or presenter.');
    let line;
    let expect;
    if (key === 'primary') { line = 'primary: true'; expect = true; }
    else if (key === 'kind') { expect = kindWord(value); line = `kind: ${expect}`; }
    else if (key === 'target') { expect = String(targetOf(value)); line = `target: ${expect}`; }
    else if (key === 'color') { expect = String(value).toLowerCase(); line = `color: "${expect}"`; }
    else { expect = String(value).replace(/\s+/g, ' ').trim(); line = `${key}: ${yamlScalar(expect)}`; }
    out = setFrontmatterLine(out, key, line, expect);
  }
  return out;
}

/** Check a persona text before it is written: one frontmatter, readable fields; a persona
 *  FILE (`kind` null: `*.persona.md`) must say its kind. */
function checkPersonaText(text, name, kind) {
  const p = parsePersona(text, name, kind, { file: !kind });
  if (p.problem && /second frontmatter/.test(p.problem)) throw new Error(`Not written: ${p.problem}.`);
  if (!kind && !kindWord(parseFrontmatter(String(text || '')).data.kind)) throw new Error('Not written: a persona file (<name>.persona.md) says its kind in its frontmatter — `kind: audience` (who the deck is for) or `kind: presenter` (who gives it).');
  return p;
}

// ---- icons -------------------------------------------------------------------------
// An icon is an image file beside the persona (`<name>.icon.<ext>`), named in `icon:`.
// An SVG drawn by an AI is checked first: no script, no event handler, no external
// reference, no foreignObject — and the app shows icons only through <img> (an SVG in
// an <img> runs nothing and loads nothing), never inlined.
function sanitizeSvg(svg) {
  let s = String(svg == null ? '' : svg).replace(/^﻿/, '').trim();
  if (!/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)) throw new Error('"svg" must be an SVG document starting with <svg.');
  if (s.length > 200 * 1024) throw new Error('The SVG is larger than 200 KB — draw it simpler.');
  const refuse = [
    [/<script\b/i, 'a <script>'],
    [/<foreignObject\b/i, 'a <foreignObject>'],
    [/\son[a-z]+\s*=/i, 'an event handler (on…=)'],
    [/<!ENTITY|<!DOCTYPE/i, 'a DOCTYPE / entity'],
    [/(?:href|src)\s*=\s*["']\s*(?!#|data:image\/)/i, 'an external reference (href / src that is not #id or data:image)'],
    [/url\(\s*['"]?\s*(?!#)/i, 'an external url()'],
    [/@import/i, 'an @import'],
    [/javascript:/i, 'javascript:'],
  ];
  for (const [re, what] of refuse) if (re.test(s)) throw new Error(`The SVG has ${what} — refused (an icon is a plain drawing).`);
  s = s.replace(/<\?xml[^>]*\?>\s*/i, '');
  if (!/\sxmlns\s*=/.test(s.slice(0, s.indexOf('>')))) s = s.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `${s}\n`;
}
const IMAGE_MAGIC = [
  ['png', (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['gif', (b) => b.length > 6 && b.slice(0, 3).toString('latin1') === 'GIF'],
  ['webp', (b) => b.length > 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP'],
];
/** The extension an image's bytes say it is (png / jpg / gif / webp), or null. */
const imageKind = (buf) => (IMAGE_MAGIC.find(([, ok]) => ok(buf)) || [null])[0];

module.exports = {
  KINDS, NAME_RE, COLOR_RE, ICON_EXT_RE, MAX_ICON, DEFAULT_TARGET, PALETTE,
  PERSONA_FILE_RE, PERSONAS_DIR, OLD_FOLDERS, KIND_WORDS,
  kindOf, kindWord, checkName, colorFor, targetOf,
  parsePersona, listPool, listPersonas, personaFilesIn, readPersonaFile, resolveSource, relativeSource,
  defaultPersonas, findPersona, personaTemplate,
  setPersonaFields, checkPersonaText, sanitizeSvg, imageKind,
  AUDIENCE_SECTIONS, PRESENTER_SECTIONS, incompleteSections, setPersonaScale,
};
