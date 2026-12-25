'use strict';
// Slide skills — the author's own GUIDES for making slides in a folder, kept in its
// `.mdp` so an AI authoring through MCP follows them (the slide spec lists them,
// get_skill reads one; see app/mcp-bridge.cjs). Same layout as Agent Skills, so a
// skill also works as-is in Claude Code / claude.ai:
//
//   <cdir>/skills/<name>/SKILL.md   ---
//                                   name: lecture-slides
//                                   description: When to read it (what it covers).
//                                   always: true        # optional: whole text in the spec
//                                   ---
//                                   Markdown guide … optionally a "## Checklist" section
//   <cdir>/skills/<name>/<files>    optional references (example decks, word lists …)
//
// Skills cascade like the other `.mdp` assets: the chain is root→nearest and a
// NEARER `.mdp` wins on a name clash (so a subfolder can replace a parent's skill).
// Shared by app/main.cjs, server.cjs and app/mcp-bridge.cjs.

const MAX_SKILL = 256 * 1024;       // SKILL.md
const MAX_FILE = 256 * 1024;        // a reference file handed to the AI
const MAX_FILES = 60;
const SKILL_FILE = 'SKILL.md';
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const TEXT_EXT = /\.(md|markdown|txt|json|csv|tsv|css|xml|ya?ml|html?|js|ts|py|tex|bib)$/i;

const clean = (s, max = 2000) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

// --- frontmatter ---------------------------------------------------------------
// ONE definition of where a Markdown file's frontmatter is, for the reader
// (parseFrontmatter: skills, glossaries, personas) AND for every writer that changes a
// field (setFrontmatterLine below: the bridge's skill setters, glossary.cjs setField;
// the bridge's appendToSection; features/skills/skillTemplates.ts mirrors it): a BOM,
// CRLF and empty lines above the opening `---` (an editor's stray newline) are allowed,
// the dashes may carry trailing blanks, and `...` may close the block. A writer
// stricter than the reader once missed the frontmatter and PREPENDED a second one
// (2026-10-27: a `description` patch on a SKILL.md whose first line was empty — the
// reader reads only the first block, so the skill lost its `name` and `always`).
const FRONTMATTER_RE = /^---[ \t]*\n([\s\S]*?)\n(---|\.\.\.)[ \t]*(\n|$)/;
// What our frontmatters hold: a block of YAML-like lines with one of these keys is a
// frontmatter, not a thematic break followed by text.
const FRONTMATTER_KEYS = /^(name|description|always|tags|lang|primary|title|summary|color|icon|target|kind)$/;

/** The text as the frontmatter is looked for in (BOM dropped, LF, no empty lines above
 *  the opening `---`) and its parts: `inner` (null = no frontmatter), `close` (--- or
 *  ...), `head` (the whole block with its line end) and `body`. */
function splitFrontmatter(text) {
  const src = stripBom(String(text ?? '')).replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+(?=---)/, '');
  const m = FRONTMATTER_RE.exec(src);
  return m
    ? { src, inner: m[1], close: m[2], head: m[0], body: src.slice(m[0].length) }
    : { src, inner: null, close: '---', head: '', body: src };
}

/** The keys of a SECOND frontmatter block right under the first (only empty lines
 *  between) — what a writer that missed the first one leaves behind. The reader
 *  ignores it, so its fields are lost. null when there is none. */
function strayFrontmatter(body) {
  const m = FRONTMATTER_RE.exec(String(body ?? '').replace(/^(?:[ \t]*\n)+(?=---)/, ''));
  if (!m) return null;
  const lines = m[1].split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
  if (!lines.length || !lines.every((l) => /^[A-Za-z_][\w-]*\s*:/.test(l) || /^\s/.test(l) || /^-\s/.test(l))) return null;
  const keys = lines.map((l) => (/^([A-Za-z_][\w-]*)\s*:/.exec(l) || [])[1]).filter(Boolean);
  return keys.some((k) => FRONTMATTER_KEYS.test(k)) ? keys : null;
}
const strayProblem = (keys) => `a second frontmatter block under the first (${keys.join(', ')}) is ignored, so those fields are lost — merge the two into one`;

// A small YAML subset is enough for our frontmatter: `key: value` scalars (quoted — a
// ` #` inside is text — or bare, true/false), `key: >` / `key: |` blocks and `- item`
// lists. `stray`: the keys of a second block under it (strayFrontmatter).
function parseFrontmatter(text) {
  const { src, inner, body } = splitFrontmatter(text);
  if (inner == null) return { data: {}, body: src, hasFrontmatter: false };
  const data = {};
  const lines = inner.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    let value = kv[2].trim();
    const block = /^([>|])[-+]?$/.exec(value);
    if (block || value === '') {
      const rest = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || !lines[i + 1].trim())) rest.push(lines[++i]);
      const items = rest.filter((l) => l.trim()).map((l) => l.trim());
      if (!block && items.length && items.every((l) => l.startsWith('- '))) {
        data[key] = items.map((l) => unquote(l.slice(2).trim()));
      } else if (block) {
        data[key] = block[1] === '|' ? rest.map((l) => l.replace(/^\s{1,4}/, '')).join('\n').trim() : items.join(' ');
      } else {
        data[key] = '';
      }
      continue;
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
      continue;
    }
    const quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)')\s*(?:#.*)?$/.exec(value);
    if (quoted) {
      data[key] = quoted[1] !== undefined ? unescapeDouble(quoted[1]) : quoted[2].replace(/''/g, "'");
      continue;
    }
    value = value.replace(/\s+#.*$/, '');
    data[key] = /^(true|yes|on)$/i.test(value) ? true : /^(false|no|off)$/i.test(value) ? false : unquote(value);
  }
  const stray = strayFrontmatter(body);
  return { data, body, hasFrontmatter: true, ...(stray ? { stray } : {}) };
}

// A double-quoted scalar's escapes (\" \\ \n \t \uXXXX …) in ONE pass: `\\n` is a
// backslash and an n, not a line break.
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
const unescapeDouble = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (m, c) => (c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : ESCAPES[c] ?? c));

function unquote(s) {
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) {
    const inner = s.slice(1, -1);
    return s[0] === '"' ? unescapeDouble(inner) : inner.replace(/''/g, "'");
  }
  return s;
}

// A YAML scalar for a frontmatter line: plain when that is unambiguous, else quoted —
// either way parseFrontmatter reads back the text (whitespace runs made one space).
function yamlScalar(value) {
  const s = String(value).replace(/\s+/g, ' ').trim();
  return s && !/^[-?:,[\]{}#&*!|>'"%@`\s]/.test(s) && !/:\s|\s#|:$/.test(s) && !/^(true|false|yes|no|on|off|null|~|[\d.+-]+)$/i.test(s)
    ? s : JSON.stringify(s);
}

/** Set one field of a Markdown file's frontmatter to `line` ("key: value"), or drop it
 *  (`line` null), every other line kept — the frontmatter found as parseFrontmatter
 *  finds it; a file without one gets one (when there is a line to write). The result
 *  is then READ BACK as parseFrontmatter reads it: `key` must give `expect` (when
 *  given; nothing when dropped), every other field what it gave before, and no second
 *  block may follow — else this throws, and the caller writes nothing. A file that
 *  already has a second block is refused as well (which of the two is meant is the
 *  author's call). → the text with LF line ends, without a BOM or empty lines above
 *  the frontmatter (the caller puts its BOM / CRLF back). */
function setFrontmatterLine(text, key, line, expect) {
  const fm = splitFrontmatter(text);
  const before = parseFrontmatter(fm.src);
  if (before.stray) throw new Error(`Could not change "${key}": ${strayProblem(before.stray)}. Nothing was written.`);
  let out;
  if (fm.inner == null) {
    out = line == null ? fm.src : `---\n${line}\n---\n\n${fm.src}`;
  } else {
    const lines = fm.inner.split('\n');
    const own = new RegExp(`^${key}\\s*:`);
    const kept = [];
    let placed = line == null;
    for (let i = 0; i < lines.length; i++) {
      if (!own.test(lines[i])) { kept.push(lines[i]); continue; }
      // the field's own lines: a block scalar's or a list's (indented, empty ones between)
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+\S/.test(lines[j])) i = j;
        else if (lines[j].trim()) break;
      }
      if (!placed) { kept.push(line); placed = true; }     // in its place; a second copy dropped
    }
    // name leads, as in Agent Skills; a persona file's kind leads too (what the file is)
    if (!placed) { if (key === 'name' || key === 'kind') kept.unshift(line); else kept.push(line); }
    out = kept.some((l) => l.trim())
      ? `---\n${kept.join('\n')}\n${fm.close}${fm.head.endsWith('\n') ? '\n' : ''}${fm.body}`
      : fm.body.replace(/^\n(?=\n)/, '');                   // nothing left: no empty block
  }
  const after = parseFrontmatter(out);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const lost = Object.keys(before.data).filter((k) => k !== key && !same(after.data[k], before.data[k]));
  const why = after.stray ? strayProblem(after.stray)
    : line != null && !after.hasFrontmatter ? 'the result would have no frontmatter'
    : lost.length ? `${lost.join(', ')} would no longer read as before`
    : line == null ? (after.data[key] !== undefined ? `"${key}" would still be there` : '')
    : expect !== undefined && !same(after.data[key], expect) ? `it would read ${JSON.stringify(after.data[key])}, not ${JSON.stringify(expect)}` : '';
  if (why) throw new Error(`Could not change "${key}" in the frontmatter safely: ${why}. Nothing was written.`);
  return out;
}

// A heading that opens the skill's self-check. (Not `\b`: after Japanese text there
// is no word boundary in a JS regex.)
const isChecklistHeading = (text) =>
  /^(checklist|self-?check|review checklist|チェックリスト|確認項目|セルフチェック)(?![A-Za-z0-9_])/i.test(String(text).trim());

// The skill's self-check: the list items under a "Checklist" (チェックリスト /
// Self-check / 確認項目) heading, up to the next heading of the same or a higher
// level. check_deck / verify:true hand them back so the AI reviews its own deck.
function extractChecklist(body) {
  const lines = String(body).split('\n');
  const out = [];
  let level = 0;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      if (level && h[1].length <= level) break;
      if (!level && isChecklistHeading(h[2])) level = h[1].length;
      continue;
    }
    if (!level) continue;
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (item) out.push(clean(item[1], 400));
  }
  return out.slice(0, 40);
}

/** Parse a SKILL.md text into the fields MDP uses. `name` is the folder name —
 *  the identity get_skill takes; a different frontmatter name is kept as `title`. */
function parseSkill(text, folderName) {
  const { data, body, hasFrontmatter, stray } = parseFrontmatter(text);
  const fmName = clean(data.name, 64);
  return {
    name: folderName,
    ...(fmName && fmName !== folderName ? { title: fmName } : {}),
    description: clean(data.description, 1024),
    always: data.always === true,
    ...(Array.isArray(data.tags) ? { tags: data.tags.map((t) => clean(t, 40)).filter(Boolean).slice(0, 12) } : {}),
    body: body.trim(),
    checklist: extractChecklist(body),
    ...(!hasFrontmatter ? { problem: 'no frontmatter — start SKILL.md with ---, name:, description:, ---' }
      : stray ? { problem: strayProblem(stray), stray } : {}),
  };
}

// --- listing ------------------------------------------------------------------
async function listFilesUnder(vfs, resolveTarget, dir, prefix = '', depth = 0, out = [], mainFile = SKILL_FILE) {
  let entries = [];
  try { entries = await vfs.vfsList(resolveTarget(prefix ? `${dir}/${prefix}` : dir)); } catch { return out; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= MAX_FILES || e.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDir) { if (depth < 2) await listFilesUnder(vfs, resolveTarget, dir, rel, depth + 1, out, mainFile); }
    else if (rel !== mainFile) out.push(rel);
  }
  return out;
}

// A GUIDE is a folder `<cdir>/<sub>/<name>/` with a main Markdown file and optional
// reference files: a slide skill (`skills/<name>/SKILL.md`) or a slide paradigm
// (`paradigm/<name>/PARADIGM.md`, app/paradigms.cjs) — the same format and cascade.
//
// A GIT LINK in that folder (`<cdir>/<sub>/<x>.mdpgitrepos`, app/gitLink.cjs) adds the guide
// folders at the top of what it shows — a repository of skills such as a KJPortal project's
// skill library, `<name>/SKILL.md` at its root (2026-12-25, the author: the lab's skills taken
// into MDP as a git repository). Such a guide is READ ONLY: `link` = the link's path,
// `readOnly` = why, `web` = its page on the host when known; it is changed where the
// repository is kept. In one `.mdp` its own folders win over its links' on a name clash (a
// link earlier in name order over a later one); a nearer `.mdp` wins over a parent as before.
// A link inside a git link is not followed. `links` (an array) gets one entry per link read:
// {link, configDir, guides} or {link, configDir, error}.
// A repository of SKILLS may be linked into `paradigm/` too (2026-12-25, the author's own
// guides moved into a KJPortal project's skill library, which holds `<name>/SKILL.md`): a
// linked folder without PARADIGM.md is read from its SKILL.md — the same format.
const GITLINK_RE = /\.mdpgitrepos$/i;
const byEntryName = (a, b) => a.name.localeCompare(b.name);

async function readGuide(vfs, resolveTarget, { cdir, dir, name, file, withFiles, link }) {
  let text;
  try { text = String(await vfs.vfsReadText(resolveTarget(`${dir}/${file}`))); }
  catch { return null; }                      // a folder without its main file is not a guide
  const guide = {
    ...parseSkill(text.slice(0, MAX_SKILL), name),
    path: `${dir}/${file}`,
    dir,
    configDir: cdir,
    ...(text.length > MAX_SKILL ? { truncated: true } : {}),
  };
  if (link) {
    const t = resolveTarget(dir);
    const [why, web] = await Promise.all([
      typeof vfs.readOnlyReasonOf === 'function' ? Promise.resolve(vfs.readOnlyReasonOf(t)).catch(() => null) : null,
      typeof vfs.webUrlOf === 'function' ? Promise.resolve(vfs.webUrlOf(t)).catch(() => null) : null,
    ]);
    guide.link = link;
    guide.readOnly = why || 'read through a git link';
    if (web) guide.web = web;
  }
  if (withFiles) guide.files = await listFilesUnder(vfs, resolveTarget, dir, '', 0, [], file);
  return guide;
}

async function listGuides(chain, resolveTarget, vfs, { withFiles = false, sub = 'skills', file = SKILL_FILE, links = null } = {}) {
  const byName = new Map();
  for (const cdir of chain) {
    const base = `${cdir}/${sub}`;
    let entries;
    let baseTarget;
    try { baseTarget = resolveTarget(base); entries = await vfs.vfsList(baseTarget); }
    catch { continue; }                       // no such folder in this `.mdp`
    const here = new Map();
    const gitLinks = baseTarget && baseTarget.kind === 'git' ? [] : entries.filter((e) => !e.isDir && GITLINK_RE.test(e.name)).sort(byEntryName);
    for (const l of gitLinks) {
      const linkPath = `${base}/${l.name}`;
      let inside;
      try { inside = (await vfs.vfsList(resolveTarget(linkPath))).filter((e) => e.isDir && NAME_RE.test(e.name)).sort(byEntryName); }
      catch (err) {
        if (links) links.push({ link: linkPath, configDir: cdir, error: String((err && err.message) || err).slice(0, 300) });
        continue;
      }
      const mains = file === PARADIGM_FILE ? [PARADIGM_FILE, SKILL_FILE] : [file];
      const readLinked = async (d) => {
        for (const main of mains) {
          const g = await readGuide(vfs, resolveTarget, { cdir, dir: `${linkPath}/${d.name}`, name: d.name, file: main, withFiles, link: linkPath });
          if (g) return g;
        }
        return null;
      };
      const got = await Promise.all(inside.map(readLinked));
      let n = 0;
      for (const g of got) {
        if (!g || here.has(g.name.toLowerCase())) continue;
        here.set(g.name.toLowerCase(), g);
        n++;
      }
      if (links) links.push({ link: linkPath, configDir: cdir, guides: n });
    }
    const dirs = entries.filter((e) => e.isDir && NAME_RE.test(e.name)).sort(byEntryName);
    const own = await Promise.all(dirs.map((d) => readGuide(vfs, resolveTarget, { cdir, dir: `${base}/${d.name}`, name: d.name, file, withFiles, link: null })));
    for (const g of own) if (g) here.set(g.name.toLowerCase(), g);     // the .mdp's own over its links'
    for (const [k, g] of here) byName.set(k, g);                         // a nearer .mdp over a parent
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Why a guide cannot be changed here — it is read through a git link —, else null. `what` =
 *  'skill' or 'paradigm'; the words say where it is changed and how to make one's own copy. */
function linkedGuideRefusal(g, what = 'skill') {
  if (!g || !g.link) return null;
  const tool = what === 'paradigm' ? 'write_paradigm' : 'write_skill';
  return `The ${what} "${g.name}" is read through the git link ${g.link} (${g.readOnly || 'read only'}): MDP never changes it. Change it where the repository is kept${g.web ? ` (its page: ${g.web})` : ''} — e.g. the KJPortal skill library, or a clone of the repository pushed with your git tool. To change it for these decks only, ${tool} with "dir" (the folder whose .mdp holds the link, or a nearer one) writes your own copy, which replaces the linked one of the same name.`;
}

/** Every skill available to a deck whose `.mdp` chain is `chain` (root→nearest),
 *  NEAREST winning on a name clash. `resolveTarget` maps a workspace-relative path
 *  to a VFS target (mdplink.resolve / the server's `vres`). `withFiles` also lists
 *  each skill's reference files.
 *  A skill whose name a SLIDE PARADIGM of the chain also has is left out (2026-12-17:
 *  the author's skills were moved into paradigms under the same names, and the old
 *  copies stay for older MDPs — read twice, every rule would count double);
 *  `withShadowed` keeps them, marked `shadowedBy` (the paradigm's path). */
async function listSkills(chain, resolveTarget, vfs, { withFiles = false, withShadowed = false, links = null } = {}) {
  const skills = await listGuides(chain, resolveTarget, vfs, { withFiles, sub: 'skills', file: SKILL_FILE, links });
  if (!skills.length) return skills;
  const paradigms = await listGuides(chain, resolveTarget, vfs, { sub: PARADIGM_DIR, file: PARADIGM_FILE });
  if (!paradigms.length) return skills;
  const byName = new Map(paradigms.map((p) => [p.name.toLowerCase(), p]));
  const out = [];
  for (const s of skills) {
    const p = byName.get(s.name.toLowerCase());
    if (!p) out.push(s);
    else if (withShadowed) out.push({ ...s, shadowedBy: p.path });
  }
  return out;
}
const PARADIGM_DIR = 'paradigm';
const PARADIGM_FILE = 'PARADIGM.md';

/** A guide folder's files with their size and time (an SSH listing carries them; a local
 *  file is stat'ed), the main file included. */
async function guideFileTimes(vfs, resolveTarget, dir, prefix = '', depth = 0, out = []) {
  let entries = [];
  try { entries = await vfs.vfsList(resolveTarget(prefix ? `${dir}/${prefix}` : dir)); } catch { return out; }
  for (const e of entries) {
    if (out.length >= MAX_FILES || e.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDir) { if (depth < 2) await guideFileTimes(vfs, resolveTarget, dir, rel, depth + 1, out); continue; }
    let { size, mtime } = e;
    if (!Number.isFinite(mtime) && vfs.vfsStat) { try { ({ size, mtime } = await vfs.vfsStat(resolveTarget(`${dir}/${rel}`))); } catch { /* unknown */ } }
    out.push({ rel, size, mtime });
  }
  return out;
}

/**
 * A skill moved into a slide paradigm of the same name keeps its old copy (2026-12-17: an
 * older MDP — before the update, or on another computer — still reads and WRITES it, and no
 * newer MDP reads it any more). Which files of the old copy the paradigm does not have:
 * changed after the move (later than the paradigm's oldest file by more than a minute — the
 * files were copied together) or not in the paradigm at all. SKILL.md ↔ PARADIGM.md.
 */
async function movedSkillChanges(vfs, resolveTarget, skillDir, paradigmDir) {
  const [old, now] = await Promise.all([guideFileTimes(vfs, resolveTarget, skillDir), guideFileTimes(vfs, resolveTarget, paradigmDir)]);
  if (!old.length || !now.length) return [];
  const times = now.map((f) => f.mtime).filter(Number.isFinite);
  const movedAt = times.length ? Math.min(...times) : Infinity;
  const have = new Set(now.map((f) => (f.rel === PARADIGM_FILE ? SKILL_FILE : f.rel)));
  return old.filter((f) => !have.has(f.rel) || (Number.isFinite(f.mtime) && f.mtime > movedAt + 60000)).map((f) => f.rel)
    .sort((x, y) => (x === SKILL_FILE ? -1 : y === SKILL_FILE ? 1 : x < y ? -1 : x > y ? 1 : 0));
}

/** The old skill copies a chain's paradigms replace, each with what changed after the move
 *  (only those with a change). [{name, paradigm, skill, changed: [files]}] */
async function movedSkillsChanged(chain, resolveTarget, vfs) {
  const [pars, olds] = await Promise.all([
    listGuides(chain, resolveTarget, vfs, { sub: PARADIGM_DIR, file: PARADIGM_FILE }),
    listGuides(chain, resolveTarget, vfs),
  ]);
  const out = [];
  for (const sk of olds) {
    if (sk.link) continue;                     // read through a git link: no old copy of anything
    const par = findSkill(pars, sk.name);
    if (!par || par.link) continue;
    const changed = await movedSkillChanges(vfs, resolveTarget, sk.dir, par.dir);
    if (changed.length) out.push({ name: sk.name, paradigm: par.path, skill: sk.dir, changed });
  }
  return out;
}
/** What to say about it (one line). */
const movedSkillNote = (m) => `The old skill copy ${m.skill} (still read by older MDPs) has ${m.changed.join(', ')} changed after it became the slide paradigm ${m.paradigm} — those changes are NOT in effect. Take over what the paradigm lacks (patch_paradigm / write_paradigm), then remove the old copy (delete_skill) once no older MDP uses it.`;

/** A skill's reference files (paths relative to its folder; SKILL.md excluded). */
function listSkillFiles(skill, resolveTarget, vfs) {
  return listFilesUnder(vfs, resolveTarget, skill.dir, '', 0, [], /\/PARADIGM\.md$/.test(skill.path || '') ? PARADIGM_FILE : SKILL_FILE);
}

/** Find a skill by folder name (or its frontmatter name), case-insensitively. */
function findSkill(skills, name) {
  const key = String(name || '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  return skills.find((s) => s.name.toLowerCase() === key) || skills.find((s) => (s.title || '').toLowerCase() === key) || null;
}

/** Validate a reference-file path relative to a skill folder: no "..", no hidden
 *  names, at most two folders deep. Returns the normalized path. */
function checkSkillFilePath(file) {
  const rel = String(file || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const segs = rel.split('/');
  if (!rel || segs.some((s) => !s || s === '.' || s === '..' || s.startsWith('.'))) {
    throw new Error('"file" must be a path inside the skill folder (no "..", no hidden names).');
  }
  if (segs.length > 3) throw new Error('"file" may be at most two folders deep inside the skill.');
  return rel;
}
const isSkillTextFile = (rel) => TEXT_EXT.test(rel) || /\.slide\.md$/i.test(rel);

/** Read one reference file of a skill (a path relative to its folder). Text only —
 *  an image is handed back as a path for read_image. */
async function readSkillFile(skill, file, resolveTarget, vfs) {
  const rel = checkSkillFilePath(file);
  const path = `${skill.dir}/${rel}`;
  if (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(rel)) return { path, image: true, hint: 'Look at it with read_image (path).' };
  if (!isSkillTextFile(rel)) throw new Error(`"${rel}" is not a text file get_skill can return.`);
  const text = String(await vfs.vfsReadText(resolveTarget(path)));
  return { path, content: text.slice(0, MAX_FILE), ...(text.length > MAX_FILE ? { truncated: true } : {}) };
}

module.exports = {
  listSkills, listGuides, listSkillFiles, findSkill, readSkillFile, checkSkillFilePath, isSkillTextFile, PARADIGM_DIR, PARADIGM_FILE,
  linkedGuideRefusal,
  movedSkillChanges, movedSkillsChanged, movedSkillNote,
  parseSkill, parseFrontmatter, extractChecklist, isChecklistHeading, SKILL_FILE, NAME_RE,
  splitFrontmatter, strayFrontmatter, strayProblem, setFrontmatterLine, yamlScalar,
};
