'use strict';
// The file side of the AI panels (2026-12-17): personas (app/personas.cjs), slide
// paradigms (skills.cjs listGuides — `<cdir>/paradigm/<name>/PARADIGM.md`), the
// deck's plan directives (app/deckPlan.cjs), the persona checks' runs (app/personaChecks.cjs,
// in `<deck minus .md>.ai.json` → checks), the tag checks (app/tagChecks.cjs, → checks.tags:
// are the tags right for the audience?), the story checks (app/storyChecks.cjs, → checks.story:
// does the route hold?), the plan checks (app/planChecks.cjs, → checks.plan: does the slide plan
// fit?) and the slide checks (app/slideChecks.cjs, → checks.slides: do the slides carry it?) —
// the knowledge checks live in the graphs (app/storyService.cjs) —,
// the generation strategies (app/strategy.cjs:
// `<cdir>/strategy/<name>.json` + the built-ins; their runs in the .ai.json → strategy)
// and the AI jobs (app/aiJobs.cjs). ONE implementation for every caller —
// the desktop's IPC `aiCompute` (app/main.cjs), the web's POST /api/ai (server.cjs)
// and the MCP tools (app/aiTools.cjs) — each passing its own file access:
//
//   io = {
//     resolve(rel, mode?) → a VFS target ('w' = for a write: the web checks the right)
//     vfs                 app/mdplink.cjs (vfsList, vfsReadText, vfsReadBuffer,
//                         vfsWrite, vfsRemove, vfsExists)
//     changed?(paths)     after a write (the web pokes its clients; the bridge relays)
//     backup?(paths, deleted) → backup paths (the bridge's .mdp/mcp-backups)
//   }
// The renderer never parses a persona, a paradigm or a plan directive itself.

const personas = require('./personas.cjs');
const audienceLib = require('./audience.cjs');
const personaScales = require('./personaScales.cjs');
const plan = require('./deckPlan.cjs');
const skills = require('./skills.cjs');
const jobsLib = require('./aiJobs.cjs');
const jobKinds = require('./aiJobKinds.cjs');
const checks = require('./personaChecks.cjs');
const storyChecks = require('./storyChecks.cjs');
const slideChecks = require('./slideChecks.cjs');
const tagChecks = require('./tagChecks.cjs');
const planChecks = require('./planChecks.cjs');
const knowledgeChecks = require('./knowledgeChecks.cjs');
const strategy = require('./strategy.cjs');
const story = require('./story.cjs');
const knowledge = require('./knowledge.cjs');
const review = require('./review.cjs');
const { splitBlocks } = require('./deckBlocks.cjs');
const { withLock, targetKey, aiPathFor } = require('./storyService.cjs');
const linkOffer = require('./linkOffer.cjs');

const { PARADIGM_DIR, PARADIGM_FILE } = skills;
// the checks kept in the deck's records that a strategy's check step needs (`TYPES[type].check`)
const DECK_CHECKS = {
  tags: { lib: tagChecks, what: 'tag check', tool: 'tag' },
  story: { lib: storyChecks, what: 'story check', tool: 'story' },
  plan: { lib: planChecks, what: 'plan check', tool: 'plan' },
  slides: { lib: slideChecks, what: 'slide check', tool: 'slide' },
};
const BOM = '\uFEFF';
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
const flat = (rel) => String(rel).replace(/[\\/]/g, '__');

function paradigmTemplate(name, description, always) {
  return `---\nname: ${name}\ndescription: ${skills.yamlScalar(description || 'どんなスライドに使うか（いつ読むか）を一行で．')}\n${always ? 'always: true\n' : ''}---\n\n# ${name}\n\n<!-- このパラダイムで作るスライドの決まり．どのスライドに使うかはデッキの @paradigm で選ぶ（always: true なら全部）． -->\n\n## 決まり\n\n- \n\n## Checklist\n\n- \n`;
}

function createAiService(io) {
  const { vfs } = io;
  const R = (rel) => io.resolve(rel);
  const W = (rel) => io.resolve(rel, 'w');
  const changed = (paths) => { try { io.changed && io.changed(paths); } catch { /* best effort */ } };
  const readText = async (rel) => String(await vfs.vfsReadText(R(rel)));
  const exists = (rel) => vfs.vfsExists(R(rel)).catch(() => false);
  const writeText = async (rel, text) => vfs.vfsWrite(W(rel), Buffer.from(text, 'utf-8'));

  // Keep a copy before an overwrite / delete: the bridge's own backups when given,
  // else `.mdp/mcp-backups/deleted/<time>/…` (deletes only — an overwrite from the
  // person's own editor is not backed up, like the glossary editor's).
  async function backup(paths, deleted) {
    if (io.backup) return io.backup(paths, deleted);
    if (!deleted) return [];
    const at = stamp();
    const out = [];
    for (const rel of paths) {
      try {
        const buf = await vfs.vfsReadBuffer(R(rel));
        const bak = `.mdp/mcp-backups/deleted/${at}/${flat(rel)}`;
        await vfs.vfsWrite(W(bak), buf);
        out.push(bak);
      } catch { /* not there */ }
    }
    return out;
  }

  // ---- personas ------------------------------------------------------------------
  // `deck` = the deck whose @personas count ({path, text}, or its path — the text is then
  // read): its sources are listed beside the folders' personas (app/personas.cjs listPool).
  async function deckArg(deck) {
    if (!deck) return null;
    const d = typeof deck === 'string' ? { path: deck } : deck;
    if (!d.path && typeof d.text !== 'string') return null;
    const text = typeof d.text === 'string' ? d.text : (d.path ? await readText(d.path).catch(() => null) : null);
    return typeof text === 'string' ? { path: String(d.path || ''), text: text.replace(/^\uFEFF/, '') } : null;
  }
  async function listAll(dirs, deck) {
    const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
    const d = await deckArg(deck);
    const pool = await personas.listPool({ chain, deck: d }, R, vfs);
    const { audience, presenter } = pool;
    const both = [...audience, ...presenter];
    return {
      chain, audience, presenter,
      defaults: { audience: personas.defaultPersonas('audience', audience, chain), presenter: personas.defaultPersonas('presenter', presenter, chain) },
      legacy: audience.filter((p) => p.legacy).map((p) => ({ name: p.name, path: p.path, configDir: p.configDir })),
      // what migrate would copy: personas in effect that are in an older folder of a .mdp
      oldFolders: both.filter((p) => p.layout !== 'file' && p.configDir).map((p) => ({ name: p.name, kind: p.kind, path: p.path, configDir: p.configDir })),
      ...(d ? { deck: d.path, sources: pool.sources, sourcesWritten: pool.written } : {}),
      ...(pool.problems.length ? { problems: pool.problems } : {}),
    };
  }
  // A persona file's path parts: `<dir>/<name>.persona.md` (anywhere; its kind is in the
  // file) or an older folder's `<cdir>/<audience-persona|presenter-persona|audience>/<name>.md`.
  function personaPathParts(path) {
    const p = String(path || '').replace(/\\/g, '/');
    if (/^\/|^[A-Za-z]:|(^|\/)\.\.(\/|$)/.test(p)) throw new Error('A persona file is workspace-relative, without "..".');
    const f = /^(?:(.*)\/)?([^/]+)\.persona\.md$/iu.exec(p);
    if (f) {
      const dir = f[1] || '';
      const inMdp = /^(.*?\.mdp)\/personas(\/|$)/.exec(`${dir}/`);
      return { file: true, dir, name: personas.checkName(f[2]), kind: null, ...(inMdp ? { cdir: inMdp[1] } : {}) };
    }
    const m = /^(.*?\.mdp)\/(audience-persona|presenter-persona|audience)\/([^/]+)\.md$/u.exec(p);
    if (!m) throw new Error('Not a persona file: <name>.persona.md (anywhere in the workspace), or <folder>/.mdp/audience-persona/<name>.md / presenter-persona/<name>.md.');
    const kind = m[2] === 'presenter-persona' ? 'presenter' : 'audience';
    return { file: false, cdir: m[1], sub: m[2], dir: `${m[1]}/${m[2]}`, name: personas.checkName(m[3]), kind, legacy: m[2] === 'audience' };
  }
  // Why a persona file cannot be changed here (it is inside a git link), else null.
  async function readOnlyOf(path) {
    let t;
    try { t = R(path); } catch { return null; }
    const why = typeof vfs.readOnlyReasonOf === 'function' ? await vfs.readOnlyReasonOf(t).catch(() => null) : null;
    if (!why) return null;
    const web = typeof vfs.webUrlOf === 'function' ? await vfs.webUrlOf(t).catch(() => null) : null;
    return { why, ...(web ? { web } : {}) };
  }
  async function assertWritable(path) {
    const ro = await readOnlyOf(path);
    if (!ro) return;
    throw Object.assign(new Error(`${path} is ${ro.why}: MDP reads it but never changes it. Change it ${ro.web ? `on its page (${ro.web}) or ` : ''}in a clone of the repository, and push it with your git tool — the link then shows the new commit. Or copy the persona into this workspace (a .mdp's personas/ folder) and change the copy.`), { status: 403, code: 'READ_ONLY', ...(ro.web ? { web: ro.web } : {}) });
  }
  const LEGACY_NOTE = 'This persona is in the old audience/ folder — copy it to .mdp/personas/ first (migrate).';
  async function personaAt(path) {
    const parts = personaPathParts(path);
    const text = await readText(path);
    const p = personas.parsePersona(text.replace(/^\uFEFF/, ''), parts.name, parts.kind, { file: parts.file });
    const kind = p.kind;
    // the scales a check judges this persona on — its own, else MDP's default (with the
    // section that would make the default its own, for the editor's "write it in")
    const lang = personaScales.hasJapanese(text) ? 'ja' : 'en';
    const scaleInfo = personaScales.effectiveScales(kind, p.scales, lang)
      .map((s) => ({ ...s, ...(s.own ? {} : { section: personaScales.sectionText(kind, s.measure, s.anchors, lang) }) }));
    const ro = await readOnlyOf(path);
    return {
      ...p, scaleInfo, path, ...(parts.cdir ? { configDir: parts.cdir } : {}),
      layout: parts.file ? 'file' : parts.legacy ? 'legacy' : 'folder',
      ...(p.icon ? { iconPath: parts.dir ? `${parts.dir}/${p.icon}` : p.icon } : {}),
      ...(parts.legacy ? { legacy: true } : {}),
      ...(ro ? { readOnly: ro.why, ...(ro.web ? { web: ro.web } : {}) } : {}),
      text,
    };
  }
  // Write a persona text keeping the file's BOM / line ends.
  async function writePersonaText(path, text) {
    let old = null;
    try { old = await readText(path); } catch { old = null; }
    const crlf = old != null && /\r\n/.test(old);
    const bom = old != null && old.startsWith(BOM);
    const lf = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    await writeText(path, (bom ? BOM : '') + (crlf ? lf.replace(/\n/g, '\r\n') : lf));
    return old;
  }

  const personaOps = {
    async list(req) { return listAll(req.dirs, req.deck ? { path: req.deck, text: req.text } : null); },
    // The persona libraries a deck may name with @personas that its folders do not bring
    // (2026-12-25): the persona files inside the git links at the workspace root, directly in
    // each `.mdp` of the chain and in each such `.mdp`'s folder (app/linkOffer.cjs) — a link in
    // a `.mdp`'s personas/ is the folder's own already. Per link its folders (`rel` = inside the
    // link, '' = its root), each with its personas — what a folder entry brings, read as the
    // deck would read them (app/personas.cjs personaFilesIn). The file tree lists a link's
    // contents only once it is opened, so the Personas panel's picker asks here.
    async offer(req) {
      const chain = Array.isArray(req.dirs) && req.dirs.length ? req.dirs : ['.mdp'];
      const list = (rel) => vfs.vfsList(R(rel));
      const links = await linkOffer.gitLinksIn(linkOffer.linkPlaces(chain), list);
      const libraries = [];
      for (const l of links) {
        let found;
        try { found = await personas.personaFilesIn(l.path, R, vfs); }
        catch (e) { libraries.push({ link: l.path, name: l.name, place: l.place, error: String((e && e.message) || e).slice(0, 300) }); continue; }
        if (!found.files.length) continue;     // a repository without persona files (a knowledge graph's)
        const read = await Promise.all(found.files.map((f) => personas.readPersonaFile(f, R, vfs, null, {}).catch(() => null)));
        const folders = new Map();
        for (const x of read) {
          if (!x || x.skip) continue;
          const dir = linkOffer.dirOf(x.path);
          const rel = linkOffer.relIn(l.path, dir);
          if (!folders.has(rel)) folders.set(rel, { path: dir, rel, personas: [] });
          folders.get(rel).personas.push({
            name: x.name, kind: x.kind, title: x.title, summary: x.summary, color: x.color, primary: !!x.primary, path: x.path,
            ...(x.iconPath ? { iconPath: x.iconPath } : {}), ...(x.target != null ? { target: x.target } : {}), ...(x.problem ? { problem: x.problem } : {}),
          });
        }
        const t = R(l.path);
        const web = typeof vfs.webUrlOf === 'function' ? await Promise.resolve(vfs.webUrlOf(t)).catch(() => null) : null;
        const why = typeof vfs.readOnlyReasonOf === 'function' ? await Promise.resolve(vfs.readOnlyReasonOf(t)).catch(() => null) : null;
        libraries.push({
          link: l.path, name: l.name, place: l.place, ...(web ? { web } : {}), readOnly: why || 'read through a git link',
          folders: [...folders.values()].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)),
          ...(found.truncated ? { truncated: true } : {}),
        });
      }
      return { libraries };
    },
    // The audience in effect for a deck (app/audience.cjs: its @personas' audience, else the
    // nearest .mdp's) — what the slide spec and a reviewer read.
    async audience(req) {
      const chain = Array.isArray(req.dirs) && req.dirs.length ? req.dirs : ['.mdp'];
      return audienceLib.listAudience(chain, R, vfs, await deckArg(req.deck ? { path: req.deck, text: req.text } : null));
    },
    async get(req) {
      if (req.path) return personaAt(req.path);
      const all = await listAll(req.dirs, req.deck ? { path: req.deck, text: req.text } : null);
      const kind = personas.kindOf(req.kind);
      const p = personas.findPersona(all[kind], req.name);
      if (!p) throw new Error(`No ${kind} persona "${req.name}" for this folder. Available: ${all[kind].map((x) => x.name).join(', ') || '(none)'}.`);
      return personaAt(p.path);
    },
    // A new persona FILE: `<place>/<name>.persona.md` (`place` = any folder of the workspace;
    // `cdir` = a .mdp, whose personas/ folder gets it). It says its kind.
    async create(req) {
      const kind = personas.kindOf(req.kind);
      const name = personas.checkName(req.name);
      let place;
      if (req.place != null) {
        place = String(req.place).replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
        if (/^[A-Za-z]:|^\/|(^|\/)\.\.(\/|$)|^[a-z][a-z0-9+.-]*:/i.test(place)) throw new Error('"place" must be a workspace folder, without "..".');
      } else {
        const cdir = String(req.cdir || '').replace(/\/+$/, '');
        if (!/(^|\/)\.mdp$/.test(cdir)) throw new Error('"cdir" must be a .mdp folder (or give "place": a folder).');
        place = `${cdir}/${personas.PERSONAS_DIR}`;
      }
      const path = place ? `${place}/${name}.persona.md` : `${name}.persona.md`;
      await assertWritable(path);
      if (await exists(path)) throw new Error(`${path} already exists.`);
      let text = req.text ? String(req.text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') : personas.personaTemplate(kind, { name, title: req.title, summary: req.summary, color: req.color, target: req.target, primary: req.primary });
      const said = personas.kindWord(skills.parseFrontmatter(text).data.kind);
      if (said && said !== kind) throw new Error(`The text says kind: ${said} — not ${kind}.`);
      if (!said) text = personas.setPersonaFields(text, { kind });
      personas.checkPersonaText(text, name, null);
      await writeText(path, text);
      changed([path]);
      return personaAt(path);
    },
    async save(req) {
      const parts = personaPathParts(req.path);
      if (parts.legacy) throw new Error(LEGACY_NOTE);
      await assertWritable(req.path);
      const text = String(req.text == null ? '' : req.text);
      if (!text.trim()) throw new Error('The persona text is empty.');
      personas.checkPersonaText(text, parts.name, parts.kind);
      if (req.expect != null) {
        let cur = null;
        try { cur = await readText(req.path); } catch { cur = null; }
        if (cur != null && cur.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') !== String(req.expect).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')) {
          const e = new Error('The persona file changed on disk since it was opened — reload it first.');
          e.status = 409;
          throw e;
        }
      }
      const backups = io.backup ? await backup([req.path], false) : [];
      await writePersonaText(req.path, text);
      changed([req.path]);
      return { ...(await personaAt(req.path)), ...(backups[0] ? { backup: backups[0] } : {}) };
    },
    // The panel's editor: the fields (frontmatter) and the body (the Markdown under it)
    // saved together — only when the file still reads as when it was opened (`expect`).
    async saveParts(req) {
      const parts = personaPathParts(req.path);
      if (parts.legacy) throw new Error(LEGACY_NOTE);
      await assertWritable(req.path);
      const cur = await readText(req.path);
      const norm = (s) => String(s).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      if (req.expect != null && norm(cur) !== norm(req.expect)) {
        const e = new Error('The persona file changed on disk since it was opened — reload it first.');
        e.status = 409;
        throw e;
      }
      let text = personas.setPersonaFields(norm(cur), req.fields || {});
      if (typeof req.body === 'string') {
        const f = skills.splitFrontmatter(text);
        text = `${f.inner == null ? '' : `${f.head}${f.head.endsWith('\n') ? '' : '\n'}\n`}${req.body.replace(/\r\n?/g, '\n').trim()}\n`;
      }
      personas.checkPersonaText(text, parts.name, parts.kind);
      if (text === norm(cur)) return personaAt(req.path);
      await writePersonaText(req.path, text);
      changed([req.path]);
      return personaAt(req.path);
    },
    async fields(req) {
      const parts = personaPathParts(req.path);
      if (parts.legacy) throw new Error(LEGACY_NOTE);
      await assertWritable(req.path);
      const text = (await readText(req.path)).replace(/^\uFEFF/, '');
      const next = personas.setPersonaFields(text, req.fields || {});
      if (next === text.replace(/\r\n?/g, '\n')) return personaAt(req.path);
      const backups = io.backup ? await backup([req.path], false) : [];
      await writePersonaText(req.path, next);
      changed([req.path]);
      return { ...(await personaAt(req.path)), ...(backups[0] ? { backup: backups[0] } : {}) };
    },
    async remove(req) {
      await assertWritable(req.path);
      const p = await personaAt(req.path);
      const files = [req.path, ...(p.iconPath && /\.icon\.[a-z]+$/i.test(p.iconPath) ? [p.iconPath] : [])];
      const backups = await backup(files, true);
      if (backups.length < 1) throw new Error(`Could not keep a copy of ${req.path} in .mdp/mcp-backups — nothing was deleted.`);
      for (const f of files) await vfs.vfsRemove(W(f)).catch(() => {});
      changed(files);
      return { deleted: files, backups };
    },
    // An icon: an image (base64 + its bytes checked) or an SVG (sanitized), written as
    // `<name>.icon.<ext>` beside the persona; `clear` drops it (back to the silhouette).
    async icon(req) {
      const parts = personaPathParts(req.path);
      if (parts.legacy) throw new Error(LEGACY_NOTE);
      await assertWritable(req.path);
      const p = await personaAt(req.path);
      const folder = parts.dir;
      const old = p.iconPath && /\.icon\.[a-z]+$/i.test(p.iconPath) ? p.iconPath : null;
      if (req.clear) {
        if (old) { await backup([old], true); await vfs.vfsRemove(W(old)).catch(() => {}); }
        const r = await personaOps.fields({ path: req.path, fields: { icon: null, ...(req.color ? { color: req.color } : {}) } });
        changed([req.path, ...(old ? [old] : [])]);
        return r;
      }
      let buf;
      let ext;
      if (req.svg != null) {
        buf = Buffer.from(personas.sanitizeSvg(req.svg), 'utf-8');
        ext = 'svg';
      } else if (req.base64 != null) {
        buf = Buffer.from(String(req.base64).replace(/^data:[^,]*,/, ''), 'base64');
        if (!buf.length) throw new Error('The image is empty.');
        if (buf.length > personas.MAX_ICON) throw new Error('The image is larger than 2 MB — use a smaller one.');
        const looks = String(buf.slice(0, 600).toString('utf-8')).trim();
        if (/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(looks)) { buf = Buffer.from(personas.sanitizeSvg(buf.toString('utf-8')), 'utf-8'); ext = 'svg'; }
        else {
          ext = personas.imageKind(buf);
          if (!ext) throw new Error('Not an image MDP can show as an icon (PNG, JPEG, GIF, WebP or SVG).');
        }
      } else if (req.from) {
        const from = String(req.from);
        if (/^[a-z]+:|^\/|\.\./i.test(from)) throw new Error('"from" must be a workspace-relative path.');
        buf = await vfs.vfsReadBuffer(R(from));
        if (buf.length > personas.MAX_ICON) throw new Error('The image is larger than 2 MB — use a smaller one.');
        ext = /\.svg$/i.test(from) ? 'svg' : personas.imageKind(buf);
        if (ext === 'svg') buf = Buffer.from(personas.sanitizeSvg(buf.toString('utf-8')), 'utf-8');
        if (!ext) throw new Error('Not an image MDP can show as an icon (PNG, JPEG, GIF, WebP or SVG).');
      } else if (req.color) {
        return personaOps.fields({ path: req.path, fields: { color: req.color } });
      } else {
        throw new Error('Give the icon: svg, base64 (an image), from (a workspace image), color, or clear.');
      }
      const file = `${parts.name}.icon.${ext}`;
      const target = folder ? `${folder}/${file}` : file;
      if (old && old !== target) { await backup([old], true); await vfs.vfsRemove(W(old)).catch(() => {}); }
      else if (old) await backup([old], false);
      await vfs.vfsWrite(W(target), buf);
      const r = await personaOps.fields({ path: req.path, fields: { icon: file, ...(req.color ? { color: req.color } : {}) } });
      changed([target, req.path]);
      return { ...r, iconWritten: target };
    },
    // Copy a .mdp's personas from its older folders — audience/, audience-persona/,
    // presenter-persona/ — into persona files `<cdir>/personas/<name>.persona.md`, each
    // saying its kind (one from audience/ also gets a summary and a colour), with its icon.
    // The old files are kept (an older MDP still reads them); the copies win here.
    async migrate(req) {
      const cdir = String(req.cdir || '').replace(/\/+$/, '');
      if (!/(^|\/)\.mdp$/.test(cdir)) throw new Error('"cdir" must be a .mdp folder.');
      const plans = new Map();
      const skipped = [];
      for (const f of personas.OLD_FOLDERS) {
        let files = [];
        try { files = (await vfs.vfsList(R(`${cdir}/${f.sub}`))).filter((e) => !e.isDir && /\.md$/i.test(e.name) && !e.name.startsWith('.') && !personas.PERSONA_FILE_RE.test(e.name)); } catch { files = []; }
        for (const e of files.sort((a, b) => (a.name < b.name ? -1 : 1))) {
          const name = e.name.replace(/\.md$/i, '');
          if (!personas.NAME_RE.test(name)) { skipped.push({ name, from: `${cdir}/${f.sub}/${e.name}`, why: 'not a persona name' }); continue; }
          const key = `${f.kind}\u0000${name.toLowerCase()}`;
          const prev = plans.get(key);
          // within one .mdp the later folder wins (audience-persona/ over audience/), as when read
          if (prev) skipped.push({ name, from: prev.from, why: `${f.sub}/ has it too — copied from there` });
          plans.set(key, { name, kind: f.kind, legacy: !!f.legacy, sub: f.sub, from: `${cdir}/${f.sub}/${e.name}` });
        }
      }
      const copied = [];
      const written = [];
      for (const pl of plans.values()) {
        const to = `${cdir}/${personas.PERSONAS_DIR}/${pl.name}.persona.md`;
        if (await exists(to)) { skipped.push({ name: pl.name, from: pl.from, why: `already in ${personas.PERSONAS_DIR}/` }); continue; }
        const text = await readText(pl.from);
        const bom = text.startsWith(BOM);
        const crlf = /\r\n/.test(text);
        const p = personas.parsePersona(text.replace(/^\uFEFF/, ''), pl.name, pl.kind);
        let next = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const fm = { kind: pl.kind };
        if (pl.legacy && !skills.parseFrontmatter(next).data.summary && p.summary) fm.summary = p.summary;
        if (pl.legacy && p.colorAuto) fm.color = p.color;
        next = personas.setPersonaFields(next, fm);
        // its icon, beside it as before
        let icon = null;
        if (p.icon) {
          const iconFrom = `${cdir}/${pl.sub}/${p.icon}`;
          const iconTo = `${cdir}/${personas.PERSONAS_DIR}/${p.icon}`;
          try {
            if (!(await exists(iconTo))) { await vfs.vfsWrite(W(iconTo), await vfs.vfsReadBuffer(R(iconFrom))); written.push(iconTo); }
            icon = iconTo;
          } catch { /* the icon is not there: the persona keeps its colour */ }
        }
        await writeText(to, (bom ? BOM : '') + (crlf ? next.replace(/\n/g, '\r\n') : next));
        written.push(to);
        copied.push({ name: pl.name, kind: pl.kind, from: pl.from, to, ...(icon ? { icon } : {}) });
      }
      if (written.length) changed(written);
      return {
        cdir, copied, skipped,
        note: copied.length
          ? `Copied into ${cdir}/${personas.PERSONAS_DIR}/ as persona files (<name>.persona.md, each saying its kind); the copies are what this MDP reads now. The old files are kept — an older MDP still reads them; delete them once every MDP in use is this version (a change made to an old file meanwhile is reported on the persona).`
          : 'Nothing to copy.',
      };
    },
  };

  // ---- slide paradigms ------------------------------------------------------------
  const listParadigms = (dirs, withFiles) => skills.listGuides(Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'], R, vfs, { withFiles: !!withFiles, sub: PARADIGM_DIR, file: PARADIGM_FILE });
  // The guides a deck may name in @paradigm (2026-12-25, the author: どのスキルを使うかを UI で
  // 選んでデッキに書き込む): its folders' slide paradigms (`kind: 'paradigm'`) and their slide
  // skills that are not `always` (`kind: 'skill'` — an always one applies anyway; one hidden by
  // a paradigm of the same name is left out, skills.cjs listSkills). A deck that names a skill
  // follows it as it follows a paradigm.
  async function listNamable(dirs) {
    const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
    const [pars, sks] = await Promise.all([listParadigms(chain), skills.listSkills(chain, R, vfs).catch(() => [])]);
    const have = new Set(pars.map((p) => p.name.toLowerCase()));
    return [
      ...pars.map((p) => ({ ...p, kind: 'paradigm' })),
      ...sks.filter((x) => !x.always && !have.has(x.name.toLowerCase())).map((x) => ({ ...x, kind: 'skill' })),
    ];
  }
  function paradigmDirOf(path) {
    const m = /^(.*?\.mdp)\/paradigm\/([A-Za-z0-9][A-Za-z0-9_.-]{0,63})(?:\/PARADIGM\.md)?$/.exec(String(path || ''));
    if (m) return { cdir: m[1], name: m[2], dir: `${m[1]}/paradigm/${m[2]}` };
    // one read through a git link in the paradigm folder (skills.cjs listGuides): read only;
    // a repository of skills linked there has SKILL.md as its folders' main file
    const g = /^(.*?\.mdp)\/paradigm\/([^/]+\.mdpgitrepos)\/([A-Za-z0-9][A-Za-z0-9_.-]{0,63})(?:\/(?:PARADIGM|SKILL)\.md)?$/i.exec(String(path || ''));
    if (g) return { cdir: g[1], name: g[3], dir: `${g[1]}/paradigm/${g[2]}/${g[3]}`, link: `${g[1]}/paradigm/${g[2]}` };
    throw new Error('Not a paradigm: <folder>/.mdp/paradigm/<name>[/PARADIGM.md].');
  }
  const linkedOf = (p) => (p.link ? { link: p.link, readOnly: p.readOnly || 'read through a git link', ...(p.web ? { web: p.web } : {}) } : {});
  const paradigmOps = {
    async list(req) {
      const dirs = Array.isArray(req.dirs) && req.dirs.length ? req.dirs : ['.mdp'];
      const [list, moved] = await Promise.all([
        listParadigms(dirs, req.withFiles),
        // the old skill copies that changed after the move (an older MDP wrote them)
        req.moved ? skills.movedSkillsChanged(dirs, R, vfs).catch(() => []) : Promise.resolve([]),
      ]);
      const movedOf = (p) => moved.find((m) => m.paradigm === p.path);
      return { paradigms: list.map((p) => ({ name: p.name, ...(p.title ? { title: p.title } : {}), description: p.description, always: p.always, path: p.path, dir: p.dir, configDir: p.configDir, ...linkedOf(p), ...(p.files ? { files: p.files } : {}), ...(p.problem ? { problem: p.problem } : {}), checklist: p.checklist.length, ...(movedOf(p) ? { oldSkillChanged: { skill: movedOf(p).skill, changed: movedOf(p).changed, note: skills.movedSkillNote(movedOf(p)) } } : {}), ...(req.withBody === 'all' || (req.withBody && p.always) ? { body: p.body } : {}) })) };
    },
    async get(req) {
      let p;
      if (req.path) {
        const d = paradigmDirOf(req.path);
        let main = PARADIGM_FILE;
        let text;
        try { text = await readText(`${d.dir}/${PARADIGM_FILE}`); }
        catch (e) {
          if (!d.link) throw e;
          main = skills.SKILL_FILE;            // a repository of skills linked into paradigm/
          text = await readText(`${d.dir}/${main}`);
        }
        p = { ...skills.parseSkill(text, d.name), path: `${d.dir}/${main}`, dir: d.dir, configDir: d.cdir };
        if (d.link) {
          const t = R(d.dir);
          const why = typeof vfs.readOnlyReasonOf === 'function' ? await Promise.resolve(vfs.readOnlyReasonOf(t)).catch(() => null) : null;
          const web = typeof vfs.webUrlOf === 'function' ? await Promise.resolve(vfs.webUrlOf(t)).catch(() => null) : null;
          Object.assign(p, { link: d.link, readOnly: why || 'read through a git link', ...(web ? { web } : {}) });
        }
      } else {
        p = skills.findSkill(await listParadigms(req.dirs), req.name);
        if (!p) throw new Error(`No slide paradigm "${req.name}" for this folder.`);
      }
      const files = await skills.listSkillFiles(p, R, vfs);
      const text = await readText(p.path);
      return { ...p, files, text };
    },
    async create(req) {
      const name = String(req.name || '').trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name)) throw new Error('"name" must be letters, digits, - _ . (the folder name, as a skill\'s).');
      const cdir = String(req.cdir || '').replace(/\/+$/, '');
      if (!/(^|\/)\.mdp$/.test(cdir)) throw new Error('"cdir" must be a .mdp folder.');
      const path = `${cdir}/${PARADIGM_DIR}/${name}/${PARADIGM_FILE}`;
      if (await exists(path)) throw new Error(`${path} already exists.`);
      const text = req.text ? String(req.text) : paradigmTemplate(name, req.description, req.always);
      const parsed = skills.parseSkill(text, name);
      if (parsed.problem) throw new Error(`Not written: ${parsed.problem}.`);
      await writeText(path, text);
      changed([path]);
      return paradigmOps.get({ path });
    },
    async save(req) {
      const d = paradigmDirOf(req.path);
      if (d.link) throw new Error(skills.linkedGuideRefusal({ name: d.name, link: d.link }, 'paradigm'));
      const path = `${d.dir}/${PARADIGM_FILE}`;
      const text = String(req.text == null ? '' : req.text);
      const parsed = skills.parseSkill(text, d.name);
      if (parsed.problem) throw new Error(`Not written: ${parsed.problem}.`);
      const backups = io.backup ? await backup([path], false) : [];
      let old = null;
      try { old = await readText(path); } catch { old = null; }
      const lf = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      await writeText(path, (old && old.startsWith(BOM) ? BOM : '') + (old && /\r\n/.test(old) ? lf.replace(/\n/g, '\r\n') : lf));
      changed([path]);
      return { ...(await paradigmOps.get({ path })), ...(backups[0] ? { backup: backups[0] } : {}) };
    },
    async remove(req) {
      const d = paradigmDirOf(req.path);
      if (d.link) throw new Error(skills.linkedGuideRefusal({ name: d.name, link: d.link }, 'paradigm'));
      const p = await paradigmOps.get({ path: d.dir });
      const files = [PARADIGM_FILE, ...p.files].map((f) => `${d.dir}/${f}`);
      const backups = await backup(files, true);
      if (backups.length < files.length) throw new Error(`Could not keep a copy of every file of the paradigm in .mdp/mcp-backups (${backups.length} of ${files.length}) — nothing was deleted.`);
      await vfs.vfsRemove(W(d.dir));
      changed([d.dir]);
      return { deleted: d.dir, files: files.length, backups };
    },
  };

  // ---- the deck's plan ------------------------------------------------------------
  // `deck` = {path, text}: its @personas count (app/personas.cjs listPool)
  async function planContext(dirs, deck) {
    const [all, pars] = await Promise.all([listAll(dirs, deck), listNamable(dirs)]);
    return { all, ctx: { audience: all.audience, presenter: all.presenter, defaults: all.defaults, paradigms: pars.map((p) => ({ name: p.name, always: p.always, kind: p.kind })) }, paradigms: pars };
  }
  const planOps = {
    // The plan of a deck: its text (the editor's when given), with the personas it can use
    // (its folders' and its @personas') and the paradigms, to check names and fill targets.
    async view(req) {
      const text = (typeof req.text === 'string' ? req.text : await readText(req.deck)).replace(/^\uFEFF/, '');
      const { all, ctx, paradigms } = await planContext(req.dirs, { path: String(req.deck || ''), text });
      const view = plan.deckPlan(text, ctx);
      const slim = (p) => ({
        name: p.name, title: p.title, summary: p.summary, color: p.color, ...(p.iconPath ? { iconPath: p.iconPath } : {}), target: p.target, primary: p.primary,
        from: p.from, ...(p.configDir ? { configDir: p.configDir } : {}), ...(p.source ? { source: p.source } : {}), path: p.path,
        ...(p.legacy ? { legacy: true } : {}), ...(p.readOnly ? { readOnly: p.readOnly } : {}),
      });
      return {
        ...view,
        personas: {
          audience: all.audience.map(slim), presenter: all.presenter.map(slim), defaults: all.defaults,
          sources: all.sources || [], sourcesWritten: !!all.sourcesWritten,
          ...(all.problems ? { problems: all.problems } : {}),
        },
        paradigms: paradigms.map((p) => ({ name: p.name, description: p.description, always: p.always, configDir: p.configDir, path: p.path, kind: p.kind, ...(p.link ? { link: p.link } : {}) })),
      };
    },
    // Pure: the deck's text with one page's plan changed → {text, changed, edit}.
    async set(req) {
      if (typeof req.text !== 'string') throw new Error('"text" (the deck\'s text) is required.');
      return plan.setPlan(req.text, req.slide, req.change || {});
    },
    // Pure: the deck's text with its @personas set → {text, changed, edit}. `sources` = the
    // entries as written, or `add` / `remove` = workspace paths of persona files or folders
    // (`folder: true` for a folder), written from the deck's folder.
    async sources(req) {
      if (typeof req.text !== 'string') throw new Error('"text" (the deck\'s text) is required.');
      let list;
      if (Array.isArray(req.sources)) list = req.sources;
      else {
        list = plan.parseSources(req.text).entries;
        const deck = String(req.deck || '');
        const norm = (x) => String(x == null ? '' : x).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        const pathOfEntry = (y) => { const r = personas.resolveSource(deck, y); return r.path != null ? r.path : null; };
        // remove: an entry as written, or a workspace path (a string or {path})
        for (const x of [].concat(req.remove || [])) {
          const wp = norm(typeof x === 'string' ? x : x && x.path);
          list = list.filter((y) => y !== x && pathOfEntry(y) !== wp);
        }
        // add: a workspace path of a persona file or a folder of them ({path, folder} or a
        // string — a folder unless it ends in .md), written from the deck's folder
        for (const x of [].concat(req.add || [])) {
          const wp = norm(typeof x === 'string' ? x : x && x.path);
          const isFolder = typeof x === 'string' ? !/\.md$/i.test(wp) : !!(x && x.folder);
          if (!isFolder && !personas.PERSONA_FILE_RE.test(wp)) throw new Error(`${wp}: a persona file is named <name>.persona.md (or give a folder of them).`);
          if (list.some((y) => pathOfEntry(y) === wp)) continue;
          list = [...list, personas.relativeSource(deck, wp, isFolder)];
        }
      }
      return plan.setSources(req.text, list);
    },
  };

  // ---- persona checks (app/personaChecks.cjs): the runs in <deck minus .md>.ai.json →
  // `checks` (beside the story's positions — one lock per file for both writers).
  const deckOk = (deck) => {
    const d = String(deck || '').replace(/\\/g, '/');
    if (!/\.slide\.md$/i.test(d)) throw new Error('"deck" must be a deck (.slide.md).');
    if (/^\/|^[A-Za-z]:|(^|\/)\.\.(\/|$)/.test(d)) throw new Error('"deck" must be workspace-relative, without "..".');
    return d;
  };
  // A file that is there but cannot be read (a dropped SSH link) is never written over;
  // one that is not JSON is reported, and refused for a write.
  async function readAiJson(aiPath, forWrite) {
    if (!(await exists(aiPath))) return {};
    const raw = await readText(aiPath);
    let j = null;
    try { j = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { /* below */ }
    if (!j || typeof j !== 'object' || Array.isArray(j)) {
      if (forWrite) throw new Error(`${aiPath} is not a JSON object — not overwritten.`);
      return { problem: `${aiPath} is not a JSON object` };
    }
    return j;
  }
  const lockKey = (rel) => { try { return targetKey(R(rel)); } catch { return rel; } };
  async function mutateAi(deck, fn) {
    const aiPath = aiPathFor(deck);
    return withLock(lockKey(aiPath), async () => {
      const ai = await readAiJson(aiPath, true);
      const out = await fn(ai);
      await writeText(aiPath, `${JSON.stringify({ version: 1, deck, ...ai }, null, 2)}\n`);
      changed([aiPath]);
      return out;
    });
  }
  const deckTextOf = async (req, deck) => (typeof req.text === 'string' ? req.text : readText(deck).catch(() => ''));
  const runOf = (ai, id, deck) => {
    const run = checks.findRun(ai, String(id || ''));
    if (!run) throw Object.assign(new Error(`No persona check "${id}" for ${deck} (get_persona_checks lists them).`), { status: 404 });
    return run;
  };
  const checkOps = {
    // the runs of a deck (newest first) and the newest of each kind in full
    async list(req) {
      const deck = deckOk(req.deck);
      const [ai, text] = await Promise.all([readAiJson(aiPathFor(deck), false), deckTextOf(req, deck)]);
      const c = checks.checksOf(ai);
      return {
        deck, aiPath: aiPathFor(deck),
        runs: { audience: c.audience.map(checks.summary), presenter: c.presenter.map(checks.summary) },
        latest: {
          audience: c.audience[0] ? checks.view(c.audience[0], text) : null,
          presenter: c.presenter[0] ? checks.view(c.presenter[0], text) : null,
        },
        ...(ai.problem ? { problem: ai.problem } : {}),
      };
    },
    async get(req) {
      const deck = deckOk(req.deck);
      const [ai, text] = await Promise.all([readAiJson(aiPathFor(deck), false), deckTextOf(req, deck)]);
      return checks.view(runOf(ai, req.run, deck), text);
    },
    // the thumbnails' marks: the newest audience check's slides that fall short, where
    // they are now, and who for (with the personas' colours)
    // … and the preview's pins: the remarks of the newest audience and presenter checks,
    // where their slides are now, with each persona's face (colour, icon)
    async marks(req) {
      const deck = deckOk(req.deck);
      const [ai, text] = await Promise.all([readAiJson(aiPathFor(deck), false), deckTextOf(req, deck)]);
      const { audience: [run], presenter: [prun] } = checks.checksOf(ai);
      if (!run && !prun) return { deck, run: null, marks: [], remarks: [] };
      const faces = { audience: {}, presenter: {} };
      if (Array.isArray(req.dirs) && req.dirs.length) {
        const all = await listAll(req.dirs, { path: deck, text }).catch(() => null);
        for (const kind of ['audience', 'presenter']) {
          for (const p of (all && all[kind]) || []) {
            faces[kind][p.name.toLowerCase()] = { color: p.color, ...(p.title && p.title !== p.name ? { title: p.title } : {}), ...(p.iconPath ? { iconPath: p.iconPath } : {}) };
          }
        }
      }
      const face = (kind, name) => faces[kind][String(name).toLowerCase()] || {};
      let marks = [];
      let v = null;
      if (run) {
        v = checks.view(run, text);
        const nowOf = new Map(v.located.map((l) => [l.slide, l]));
        marks = v.metrics.perSlide.filter((s) => s.short.length && nowOf.get(s.slide) && nowOf.get(s.slide).now).map((s) => ({
          slide: nowOf.get(s.slide).now,
          ...(nowOf.get(s.slide).changed ? { changed: true } : {}),
          short: s.short.map((x) => ({ ...x, ...(face('audience', x.name).color ? { color: face('audience', x.name).color } : {}) })),
        }));
      }
      const remarks = [run, prun].filter(Boolean).flatMap((r) => checks.remarksNow(r, text)
        .map((x) => ({ ...x, ...face(r.kind, x.persona) })));
      return {
        deck, run: run ? run.id : null, ...(run ? { at: run.at, status: run.status, stale: v.stale } : {}),
        ...(prun ? { presenterRun: prun.id } : {}),
        marks, remarks,
      };
    },
    // a new run (the AI's start_persona_check): what each persona reads, the procedure
    async start(req) {
      const deck = deckOk(req.deck);
      const kind = req.kind === 'presenter' ? 'presenter' : 'audience';
      const text = await deckTextOf(req, deck);
      const { all, ctx } = await planContext(req.dirs, { path: deck, text: String(text) });
      const planView = plan.deckPlan(String(text).replace(/^\uFEFF/, ''), ctx);
      const known = kind === 'audience' ? all.audience : all.presenter;
      // each persona's own scale (its file's 「## 満足度の尺度」 …) — kept in the run
      const scales = Object.fromEntries(known.filter((p) => p.scales).map((p) => [p.name, p.scales]));
      return mutateAi(deck, (ai) => {
        const previous = checks.checksOf(ai)[kind][0] || null;
        const run = checks.newRun({
          kind, deck, text, planView, personas: req.personas, slides: req.slides, by: req.by, job: req.job,
          lang: req.lang, onlyChanged: !!req.onlyChanged, previous, scales, controls: req.controls,
        });
        checks.putRun(ai, run);
        const personaList = Object.keys(run.personas).map((n) => {
          const p = known.find((x) => x.name.toLowerCase() === n.toLowerCase());
          return {
            ...checks.forPersona(run, n),
            ...(p ? { file: p.path, summary: p.summary } : { problem: `no ${kind} persona "${n}" in this folder — read the deck as the name suggests, or fix the plan` }),
            ...(p && p.incomplete ? { incomplete: p.incomplete } : {}),
          };
        });
        const unfilled = personaList.filter((x) => x.incomplete);
        return {
          run: checks.summary(run), personas: personaList, ...checks.instructionsOf(run),
          ...(planView.problems.length ? { planProblems: planView.problems } : {}),
          ...(unfilled.length ? { incompleteNote: `${unfilled.map((x) => x.persona).join(', ')}: their file has sections still to fill (${unfilled.map((x) => x.incomplete.map((s) => s.section).join(', ')).join('; ')}) — a reader then knows them mostly by what they cannot do. Tell the person; the check runs all the same.` } : {}),
        };
      });
    },
    // one persona's results (the AI's record_persona_check)
    async record(req) {
      const deck = deckOk(req.deck);
      const text = await deckTextOf(req, deck);
      return mutateAi(deck, (ai) => {
        const run = runOf(ai, req.run, deck);
        const r = checks.record(run, { persona: req.persona, slides: req.slides, overall: req.overall, done: !!req.done }, text);
        return { run: run.id, ...r, metrics: checks.summary(run).metrics };
      });
    },
    // the presenter's briefing: an item understood (or not any more)
    async understood(req) {
      const deck = deckOk(req.deck);
      return mutateAi(deck, (ai) => {
        const run = runOf(ai, req.run, deck);
        const key = String(req.key || '');
        if (!checks.briefingKeys(run).includes(key)) throw Object.assign(new Error('No such item in this check\'s briefing.'), { status: 404 });
        run.understood = run.understood || {};
        if (req.value === false) delete run.understood[key]; else run.understood[key] = true;
        return { run: run.id, understood: run.understood, briefing: checks.metrics(run).briefing };
      });
    },
    async remove(req) {
      const deck = deckOk(req.deck);
      return mutateAi(deck, (ai) => {
        const c = checks.checksOf(ai);
        const id = String(req.run || '');
        const before = c.audience.length + c.presenter.length;
        ai.checks = { ...(ai.checks && typeof ai.checks === 'object' ? ai.checks : {}), audience: c.audience.filter((r) => r.id !== id), presenter: c.presenter.filter((r) => r.id !== id) };
        return { removed: ai.checks.audience.length + ai.checks.presenter.length < before };
      });
    },
  };

  // ---- the tag check (app/tagChecks.cjs: are the tags right for the audience?), the story check
  // (app/storyChecks.cjs: does the route hold for its audience?), the plan check
  // (app/planChecks.cjs: does the slide plan fit?) and the slide check (app/slideChecks.cjs: do
  // the slides carry the story?) — all in the deck's records (checks.tags / .story / .plan /
  // .slides), the same operations
  const deckCheckOps = (lib, what, listTool, recordTool) => {
    const runOfLib = (ai, id, deck) => {
      const run = lib.findRun(ai, String(id || ''));
      if (!run) throw Object.assign(new Error(`No ${what} "${id}" for ${deck} (${listTool} lists them).`), { status: 404 });
      return run;
    };
    return {
      // the runs (newest first) and the newest in full
      async list(req) {
        const deck = deckOk(req.deck);
        const [ai, text] = await Promise.all([readAiJson(aiPathFor(deck), false), deckTextOf(req, deck)]);
        const runs = lib.runsOf(ai);
        return {
          deck, aiPath: aiPathFor(deck),
          runs: runs.map(lib.summary),
          latest: runs[0] ? lib.view(runs[0], text) : null,
          ...(ai.problem ? { problem: ai.problem } : {}),
        };
      },
      async get(req) {
        const deck = deckOk(req.deck);
        const [ai, text] = await Promise.all([readAiJson(aiPathFor(deck), false), deckTextOf(req, deck)]);
        return lib.view(runOfLib(ai, req.run, deck), text);
      },
      // a new run (the AI's start_…): the steps to read and the procedure
      async start(req) {
        const deck = deckOk(req.deck);
        const text = await deckTextOf(req, deck);
        return mutateAi(deck, (ai) => {
          const previous = lib.runsOf(ai)[0] || null;
          const run = lib.newRun({ deck, text, steps: req.steps != null ? req.steps : req.beats, nodes: req.nodes, by: req.by, job: req.job, lang: req.lang, onlyChanged: !!req.onlyChanged, previous });
          lib.putRun(ai, run);
          return { run: lib.summary(run), ...lib.instructionsOf(run) };
        });
      },
      async record(req) {
        const deck = deckOk(req.deck);
        return mutateAi(deck, (ai) => {
          const run = runOfLib(ai, req.run, deck);
          const r = lib.record(run, { steps: req.steps != null ? req.steps : req.beats, nodes: req.nodes, sheet: req.sheet, missing: req.missing, budget: req.budget, overall: req.overall, done: !!req.done });
          return { run: run.id, ...r, metrics: lib.summary(run).metrics, ...(r.errors ? { recordWith: recordTool } : {}) };
        });
      },
      async remove(req) {
        const deck = deckOk(req.deck);
        return mutateAi(deck, (ai) => ({ removed: lib.removeRun(ai, String(req.run || '')) }));
      },
    };
  };
  const storyCheckOps = deckCheckOps(storyChecks, 'story check', 'get_story_checks', 'record_story_check');
  const slideCheckOps = deckCheckOps(slideChecks, 'slide check', 'get_slide_checks', 'record_slide_check');
  const tagCheckOps = deckCheckOps(tagChecks, 'tag check', 'get_tag_checks', 'record_tag_check');
  const planCheckOps = deckCheckOps(planChecks, 'plan check', 'get_plan_checks', 'record_plan_check');

  // ---- generation strategies (app/strategy.cjs) -------------------------------------
  // The files: `<cdir>/strategy/<name>.json` over the chain (a nearer .mdp's file of the
  // same name replaces a parent's, and a built-in).
  async function listStrategies(dirs) {
    const chain = Array.isArray(dirs) && dirs.length ? dirs : ['.mdp'];
    const byName = new Map();
    for (const b of strategy.builtins()) byName.set(b.name.toLowerCase(), { ...b, path: null, configDir: null });
    for (const cdir of chain) {
      let files = [];
      try { files = (await vfs.vfsList(R(`${cdir}/${strategy.STRATEGY_DIR}`))).filter((e) => !e.isDir && /\.json$/i.test(e.name) && !e.name.startsWith('.')); } catch { continue; }
      for (const fe of files.sort((a, b) => a.name.localeCompare(b.name))) {
        const name = fe.name.replace(/\.json$/i, '');
        if (!strategy.NAME_RE.test(name)) continue;
        const path = `${cdir}/${strategy.STRATEGY_DIR}/${fe.name}`;
        let text;
        try { text = String(await vfs.vfsReadText(R(path))); } catch { continue; }
        const { def, problems } = strategy.normalizeDef(text.slice(0, 400000), name);
        const key = name.toLowerCase();
        const prev = byName.get(key);
        byName.set(key, { name, def, problems, path, configDir: cdir, ...(prev ? { overrides: prev.builtin ? 'built-in' : prev.configDir } : {}) });
      }
    }
    const all = [...byName.values()];
    return [...all.filter((x) => !x.builtin).sort((a, b) => a.name.localeCompare(b.name)), ...all.filter((x) => x.builtin)];
  }
  const strategyBrief = (x) => ({
    name: x.name, title: (x.def && x.def.title) || x.name, ...(x.def && x.def.description ? { description: x.def.description } : {}),
    ...(x.def && x.def.by ? { by: x.def.by } : {}), ...(x.builtin ? { builtin: true } : { path: x.path, configDir: x.configDir }),
    ...(x.overrides ? { overrides: x.overrides } : {}),
    steps: x.def ? x.def.steps.length : 0,
    errors: x.problems.filter((p) => p.level === 'error').length, warnings: x.problems.filter((p) => p.level === 'warn').length,
  });
  const findStrategy = async (dirs, name) => {
    const list = await listStrategies(dirs);
    const x = list.find((s) => s.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!x) throw Object.assign(new Error(`No strategy "${name}" for this folder. Available: ${list.map((s) => s.name).join(', ')}.`), { status: 404 });
    return x;
  };
  function strategyPathParts(path) {
    const m = /^(.*?\.mdp)\/strategy\/([^/]+)\.json$/u.exec(String(path || ''));
    if (!m) throw new Error('Not a strategy file: <folder>/.mdp/strategy/<name>.json.');
    return { cdir: m[1], name: strategy.checkName(m[2]) };
  }
  const strategyFull = (x, text) => ({
    ...strategyBrief(x), def: x.def, problems: x.problems, edges: x.def ? strategy.edgesOf(x.def) : [],
    ...(text != null ? { text } : {}),
  });
  // the numbers a branch reads besides the checks: the story's analysis, the review's counts;
  // and the graphs the deck names (`kg`: their knowledge checks — a step reads them)
  async function liveOf(deck, text) {
    const live = {};
    const blocks = splitBlocks(String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
    try {
      // the deck's story (@story / @step) with the graphs it routes through
      const model = story.parseDeckStory(String(text || ''));
      const kgs = [];
      for (const w of (model.knowledge ? model.knowledge.paths : [])) {
        const p = story.resolveKgPath(deck, w);
        let m = null;
        try { m = p ? knowledge.parseKnowledge(await readText(p)) : null; } catch { m = null; }
        kgs.push(m && m.ok ? { written: w, path: p, ok: true, model: m } : { written: w, path: p, ok: false, error: 'unreadable' });
      }
      live.kg = kgs.filter((k) => k.ok).map((k) => ({ path: k.path, written: k.written, model: k.model }));
      if (model.sheet || model.marks.length || model.branches.length || model.tagDirs.length) {
        const a = story.analyzeStory(model, kgs, review.slideFacts(model.blocks.map((b) => b.text)));
        live.story = { errors: a.summary.errors, warnings: a.summary.warnings };
      }
    } catch { /* no story: no numbers */ }
    try {
      const raw = await readText(review.reviewPathFor(deck)).catch(() => null);
      const file = raw == null ? null : review.parseReview(raw, deck);
      const c = file ? review.countItems(file) : { open: 0, major: 0 };
      const toFix = file ? file.items.filter((x) => x.status === 'open' && x.kind !== 'question' && x.decision !== 'later' && (x.by === 'human' || x.severity === 'major' || x.severity === 'minor')).length : 0;
      live.review = { open: c.open, major: c.major, toFix };
      if (file) live.reviewItems = review.listItems(file, review.slideFacts(blocks)).map((x) => ({ slide: x.slide, severity: x.severity, aspect: x.aspect, text: x.text }));
    } catch { /* unreadable */ }
    return live;
  }
  const slimMetrics = (m) => ({
    cells: m.cells || 0, planned: m.planned,
    ...(m.cells ? { met: m.met, metShare: m.metShare, weightedMet: m.weightedMet, meanShortfall: m.meanShortfall, mean: m.mean } : {}),
    ...(m.mastery !== undefined ? { mastery: m.mastery, lowMastery: m.lowMastery, briefing: m.briefing } : {}),
    ...(m.prepMinutes != null ? { prepMinutes: m.prepMinutes } : {}),
  });
  // the results a story / generate step reflects (its `use`)
  function feedbackFor(run, step, ai, text, live) {
    const uses = strategy.usesOf(step);
    if (!uses.length) return '';
    const parts = {};
    for (const kind of ['audience', 'presenter']) {
      const key = kind === 'audience' ? 'audienceCheck' : 'presenterCheck';
      if (!uses.includes(key)) continue;
      const h = strategy.lastCheckOf(run, kind);
      let full = h ? checks.findRun(ai, h.check.id) : null;
      // asked for by name and none in this run: the deck's newest
      if (!h && Array.isArray(step.use) && step.use.includes(key)) full = checks.checksOf(ai)[kind][0] || null;
      if (full) parts[kind] = checks.view(full, text);
      else if (h) parts[kind] = { id: h.check.id, metrics: h.check.metrics, personas: {}, targets: [], located: [] };
    }
    // the story check / the slide check: the one this run made, else (named in `use`) the newest
    for (const [key, kind, lib] of [['tagCheck', 'tags', tagChecks], ['storyCheck', 'story', storyChecks], ['planCheck', 'plan', planChecks], ['slideCheck', 'slides', slideChecks]]) {
      if (!uses.includes(key)) continue;
      const h = strategy.lastCheckOf(run, kind);
      let full = h ? lib.findRun(ai, h.check.id) : null;
      if (!h && Array.isArray(step.use) && step.use.includes(key)) full = lib.runsOf(ai)[0] || null;
      if (full) parts[key] = lib.view(full, text);
    }
    // the knowledge check: each graph's newest (they live in the graphs, read into `live`)
    if (uses.includes('knowledgeCheck') && live && live.kg) {
      const list = live.kg.map((g) => { const r = knowledgeChecks.runsOf(g.model)[0]; return r ? { path: g.path, view: knowledgeChecks.view(r, g.model) } : null; }).filter(Boolean);
      if (list.length) parts.knowledgeCheck = list;
    }
    if (uses.includes('review') && live && live.reviewItems) parts.review = live.reviewItems;
    if (uses.includes('ask')) {
      parts.answers = (run.history || []).filter((h) => h.kind === 'step' && h.type === 'ask' && h.answer)
        .map((h) => ({ question: (strategy.stepById(run.def, h.step) || {}).question || h.step, answer: h.answer }));
    }
    return strategy.feedbackOf(parts);
  }
  // what start / finish / get_strategy_run give the AI: the run, the step now and how to do it
  function stepPayload(run, decisions, ai, text, live) {
    const step = strategy.stepById(run.def, run.current);
    const out = { run: strategy.runSummary(run), ...(decisions && decisions.length ? { decisions } : {}) };
    if (run.status === 'running' && step) {
      const feedback = feedbackFor(run, step, ai, text, live);
      out.step = { id: step.id, type: step.type, label: step.label || strategy.TYPES[step.type].label, round: run.round, ...(step.note ? { note: step.note } : {}), ...(step.question ? { question: step.question } : {}) };
      out.instructions = strategy.stepInstructions(run, step, { deck: run.deck, job: run.job, feedback });
    } else {
      out.ended = run.status;
      out.lines = strategy.runLines(run);
      if (run.status === 'done') out.instructions = strategy.stepInstructions(run, step || { id: 'done', type: 'done' }, { deck: run.deck });
      if (run.error) out.error = run.error;
    }
    return out;
  }
  // a run whose job has ended (failed, cancelled, the app closed) while the run still
  // says running — the panel offers to stop it
  function jobStateOf(run) {
    if (!run.job || run.status !== 'running' || !io.jobs) return {};
    try {
      const j = jobsLib.sharedStore().get(io.jobs.key(), run.job);
      return j && ['done', 'failed', 'cancelled'].includes(j.status) ? { orphaned: true, jobStatus: j.status } : { jobStatus: j ? j.status : 'gone' };
    } catch { return { orphaned: true, jobStatus: 'gone' }; }
  }
  const strategyRunOf = (ai, id, deck) => {
    const run = strategy.findRun(ai, String(id || ''));
    if (!run) throw Object.assign(new Error(`No strategy run "${id}" for ${deck} (get_strategy_run lists them).`), { status: 404 });
    return run;
  };
  const strategyOps = {
    // the vocabulary the editor and an AI need (types, metrics, comparisons)
    async meta() {
      return {
        types: Object.fromEntries(Object.entries(strategy.TYPES).map(([k, v]) => [k, { label: v.label, help: v.help, ...(v.check ? { check: v.check } : {}) }])),
        metrics: Object.fromEntries(Object.entries(strategy.METRICS).map(([k, v]) => [k, { label: v.label, unit: v.unit }])),
        ops: Object.keys(strategy.OPS), useKinds: strategy.USE_KINDS, defaultUse: strategy.DEFAULT_USE, defaultUses: strategy.DEFAULT_USES, maxLoops: strategy.MAX_LOOPS,
      };
    },
    async list(req) {
      const list = await listStrategies(req.dirs);
      return { strategies: list.map(strategyBrief) };
    },
    async get(req) {
      if (req.path) {
        const parts = strategyPathParts(req.path);
        const text = await readText(req.path);
        const { def, problems } = strategy.normalizeDef(text, parts.name);
        return strategyFull({ name: parts.name, def, problems, path: req.path, configDir: parts.cdir }, text);
      }
      const x = await findStrategy(req.dirs, req.name);
      return strategyFull(x, x.path ? await readText(x.path).catch(() => null) : null);
    },
    // pure: a definition made regular and checked (the editor's live view)
    async check(req) {
      const { def, problems } = strategy.normalizeDef(req.def != null ? req.def : req.text, String(req.name || 'strategy'));
      return { def, problems, edges: def ? strategy.edgesOf(def) : [] };
    },
    async save(req) {
      const parts = strategyPathParts(req.path);
      const { def, problems } = strategy.normalizeDef(req.def != null ? req.def : String(req.text || ''), parts.name);
      if (!def) throw new Error(`Not written: ${problems.map((p) => p.text).join(' ')}`);
      if (req.by === null || req.by === '') delete def.by; else if (typeof req.by === 'string') def.by = req.by;
      let old = null;
      try { old = await readText(req.path); } catch { old = null; }
      if (req.expect != null && old != null && old.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') !== String(req.expect).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')) {
        throw Object.assign(new Error('The strategy file changed on disk since it was opened — reload it first.'), { status: 409 });
      }
      if (req.create && old != null) throw Object.assign(new Error(`${req.path} already exists.`), { status: 409 });
      const backups = old != null && io.backup ? await backup([req.path], false) : [];
      const lf = strategy.serialize(def);
      await writeText(req.path, (old && old.startsWith(BOM) ? BOM : '') + (old && /\r\n/.test(old) ? lf.replace(/\n/g, '\r\n') : lf));
      changed([req.path]);
      return { ...(await strategyOps.get({ path: req.path })), ...(backups[0] ? { backup: backups[0] } : {}), created: old == null };
    },
    // a copy of a strategy (a built-in, a parent's) into a .mdp, to change it there
    async copy(req) {
      const cdir = String(req.cdir || '').replace(/\/+$/, '');
      if (!/(^|\/)\.mdp$/.test(cdir)) throw new Error('"cdir" must be a .mdp folder.');
      const src = await findStrategy(req.dirs, req.from || req.name);
      if (!src.def) throw new Error(`"${src.name}" cannot be read as a strategy.`);
      const name = strategy.checkName(req.name || src.name);
      const def = JSON.parse(JSON.stringify(src.def));
      if (req.title) def.title = String(req.title);
      else if (name !== src.name) def.title = name;
      delete def.by;
      return strategyOps.save({ path: `${cdir}/${strategy.STRATEGY_DIR}/${name}.json`, def, create: true });
    },
    async remove(req) {
      strategyPathParts(req.path);
      const backups = await backup([req.path], true);
      if (!backups.length) throw new Error(`Could not keep a copy of ${req.path} in .mdp/mcp-backups — nothing was deleted.`);
      await vfs.vfsRemove(W(req.path));
      changed([req.path]);
      return { deleted: req.path, backup: backups[0] };
    },
    // ---- runs (in the deck's .ai.json → strategy.runs, newest first)
    async runs(req) {
      const deck = deckOk(req.deck);
      const ai = await readAiJson(aiPathFor(deck), false);
      const runs = strategy.runsOf(ai);
      const focus = req.run ? runs.find((r) => r.id === req.run) : runs[0];
      return {
        deck, aiPath: aiPathFor(deck),
        runs: runs.map((r) => ({ ...strategy.runSummary(r), ...jobStateOf(r) })),
        current: focus ? { ...strategy.runView(focus), ...jobStateOf(focus) } : null,
        ...(ai.problem ? { problem: ai.problem } : {}),
      };
    },
    // one run with the step it is at and how to do it (an AI that continues it)
    async run(req) {
      const deck = deckOk(req.deck);
      const ai = await readAiJson(aiPathFor(deck), false);
      const runs = strategy.runsOf(ai);
      const run = req.run ? strategyRunOf(ai, req.run, deck) : runs.find((r) => r.status === 'running') || runs[0];
      if (!run) return { deck, run: null, note: 'No strategy has run on this deck yet (start_strategy).' };
      const text = await deckTextOf(req, deck);
      const live = run.status === 'running' ? await liveOf(deck, text) : null;
      return { deck, view: { ...strategy.runView(run), ...jobStateOf(run) }, ...stepPayload(run, null, ai, text, live) };
    },
    async start(req) {
      const deck = deckOk(req.deck);
      const text = await deckTextOf(req, deck);
      const x = await findStrategy(req.dirs, req.name);
      if (!x.def) throw new Error(`"${x.name}" cannot be read as a strategy: ${x.problems.map((p) => p.text).join(' ')}`);
      const live = await liveOf(deck, text);
      return mutateAi(deck, (ai) => {
        const running = strategy.runsOf(ai).find((r) => r.status === 'running');
        if (running) {
          if (!req.replace) {
            throw Object.assign(new Error(`A run of "${running.title}" is in progress on this deck (${running.id}, step "${running.current}") — continue it (get_strategy_run gives its step) or stop it first (stop_strategy), or start with replace: true.`), { status: 409 });
          }
          strategy.stop(running, 'replaced by a new run', req.by);
        }
        const run = strategy.newRun(x.def, {
          name: x.name, from: x.builtin ? 'built-in' : x.path, deck, by: req.by, job: req.job, lang: req.lang, brief: req.brief,
        });
        const r = strategy.start(run, live);
        strategy.putRun(ai, run);
        return stepPayload(run, r.decisions, ai, text, live);
      });
    },
    // the AI finished the step the run is at
    async finish(req) {
      const deck = deckOk(req.deck);
      const text = await deckTextOf(req, deck);
      const live = await liveOf(deck, text);
      return mutateAi(deck, (ai) => {
        const run = strategyRunOf(ai, req.run, deck);
        const step = strategy.stepById(run.def, run.current);
        const t = step && strategy.TYPES[step.type];
        let check = null;
        const since = Date.parse(run.stepStartedAt || run.startedAt) - 120000;
        if (run.status === 'running' && t && t.check === 'knowledge') {
          // one run per graph the deck names, kept in the graphs (read into `live` just before)
          const graphs = (live.kg || []).filter((g) => g.model);
          let picked = [];
          if (req.check) {
            for (const id of String(req.check).split(/[,\s]+/).filter(Boolean)) {
              const g = graphs.find((x) => knowledgeChecks.findRun(x.model, id));
              if (!g) throw Object.assign(new Error(`No knowledge check "${id}" in the graphs this deck names.`), { status: 404 });
              picked.push({ g, r: knowledgeChecks.findRun(g.model, id) });
            }
          } else {
            picked = graphs.map((g) => ({ g, r: knowledgeChecks.runsOf(g.model).find((r) => Date.parse(r.at) >= since) || null })).filter((x) => x.r);
          }
          if (!graphs.length && !req.force) throw new Error(`Step "${step.id}" checks the knowledge graphs, but the deck names none that can be read — attach one (patch_story setKnowledgeFiles), or pass force: true to go on without it.`);
          if (!picked.length && graphs.length && !req.force) throw new Error(`Step "${step.id}" is the knowledge check: none was started since the step began — start_knowledge_check {path: "${deck}"${run.job ? `, job: "${run.job}"` : ''}} (one run per graph), record each graph's findings (record_knowledge_check … done: true), then finish the step with check: <the run ids, comma-separated>.`);
          const open = picked.filter((x) => x.r.status !== 'done');
          if (open.length && !req.force) throw new Error(`The knowledge check ${open.map((x) => x.r.id).join(', ')} is not finished (record_knowledge_check … done: true). Pass force: true to go on with what is recorded.`);
          const m = { graphs: picked.length, findings: 0, open: 0, major: 0, minor: 0, nit: 0 };
          for (const x of picked) { const mm = knowledgeChecks.metrics(x.r); for (const k of ['findings', 'open', 'major', 'minor', 'nit']) m[k] += mm[k]; }
          check = { id: picked.map((x) => x.r.id).join(',') || 'none', kind: 'knowledge', status: open.length ? 'running' : 'done', metrics: m };
        } else if (run.status === 'running' && t && DECK_CHECKS[t.check]) {
          const { lib, what, tool } = DECK_CHECKS[t.check];
          let c = null;
          if (req.check) {
            c = lib.findRun(ai, String(req.check));
            if (!c) throw Object.assign(new Error(`No ${what} "${req.check}" on this deck.`), { status: 404 });
          } else {
            c = lib.runsOf(ai).find((r) => Date.parse(r.at) >= since) || null;
            if (!c) throw new Error(`Step "${step.id}" is the ${what}: none was started since the step began — start_${tool}_check {path: "${deck}"${run.job ? `, job: "${run.job}"` : ''}}, record every ${tool === 'tag' ? 'tagged node' : 'step of the route'} (record_${tool}_check … done: true), then finish the strategy's step with check: <its run id>.`);
          }
          if (c.status !== 'done' && !req.force) {
            const left = (c.steps || c.nodes || []).filter((b) => !b.skipped && !c.records[b.key]).map((b) => b.n);
            throw new Error(`The ${what} ${c.id} is not finished${left.length ? `: ${c.nodes ? 'node' : 'step'}(s) ${story.numsText(left)} still to record` : ''} (record_${tool}_check … done: true). Pass force: true to go on with what is recorded.`);
          }
          check = { id: c.id, kind: t.check, status: c.status, metrics: lib.summary(c).metrics };
        } else if (run.status === 'running' && t && t.check) {
          const list = checks.checksOf(ai)[t.check];
          let c = null;
          if (req.check) {
            c = checks.findRun(ai, String(req.check));
            if (!c) throw Object.assign(new Error(`No persona check "${req.check}" on this deck.`), { status: 404 });
            if (c.kind !== t.check) throw new Error(`"${req.check}" is a ${c.kind} check; this step needs a ${t.check} check.`);
          } else {
            // the newest of that kind started since the step began
            c = list.find((r) => Date.parse(r.at) >= since) || null;
            if (!c) throw new Error(`Step "${step.id}" is ${t.label.toLowerCase()}: no ${t.check} check was started since the step began — start_persona_check {path: "${deck}", kind: "${t.check}"${run.job ? `, job: "${run.job}"` : ''}}, record every persona, then finish the step with check: <its run id>.`);
          }
          if (c.status !== 'done' && !req.force) {
            const pending = Object.entries(c.personas).filter(([, p]) => p.status !== 'done').map(([n]) => n);
            throw new Error(`The check ${c.id} is not finished: ${pending.join(', ')} still to record (record_persona_check … done: true). Pass force: true to go on with what is recorded.`);
          }
          check = { id: c.id, kind: c.kind, status: c.status, metrics: slimMetrics(checks.metrics(c)) };
        }
        const r = strategy.finish(run, { step: req.step, summary: req.summary, answer: req.answer, check, by: req.by }, live);
        strategy.putRun(ai, run);
        return stepPayload(run, r.decisions, ai, text, live);
      });
    },
    async stop(req) {
      const deck = deckOk(req.deck);
      return mutateAi(deck, (ai) => {
        const run = strategyRunOf(ai, req.run, deck);
        const stopped = strategy.stop(run, req.reason, req.by);
        strategy.putRun(ai, run);
        return { run: strategy.runSummary(run), stopped };
      });
    },
    async removeRun(req) {
      const deck = deckOk(req.deck);
      return mutateAi(deck, (ai) => {
        const runs = strategy.runsOf(ai);
        const id = String(req.run || '');
        const next = runs.filter((r) => r.id !== id);
        ai.strategy = { ...(ai.strategy || {}), runs: next };
        return { removed: next.length < runs.length };
      });
    },
  };

  // ---- AI jobs (app/aiJobs.cjs): the panel's side — the MCP side is app/jobTools.cjs.
  // `io.jobs` = {key: () => the workspace's key, runner: app/aiRunner.cjs's (desktop) or
  // null}. Without it (a caller that does not offer jobs) every op says so.
  const jobsIo = () => {
    if (!io.jobs) throw new Error('AI jobs are not available here.');
    return { store: jobsLib.sharedStore(), key: io.jobs.key(), runner: io.jobs.runner || null };
  };
  const jobOps = {
    async list(req) {
      const { store, key, runner } = jobsIo();
      const jobs = store.list(key, { deck: req.deck || undefined });
      return {
        jobs: jobs.slice(0, Number(req.limit) || 60).map((j) => jobsLib.brief(j, 4)),
        runner: { available: !!runner, busy: runner ? runner.busy() : null },
        // whether an AI client can reach this MDP over MCP to pick a job up
        reachable: io.jobs.reachable !== false,
      };
    },
    async get(req) { const { store, key } = jobsIo(); return store.get(key, String(req.id)); },
    async create(req) {
      const { store, key } = jobsIo();
      const kind = jobKinds.kindOf(String(req.kind));
      if (kind.needsDeck && !req.deck) throw new Error(`A "${req.kind}" job needs a deck.`);
      if (req.kind === 'custom' && !String((req.params && req.params.prompt) || '').trim()) throw new Error('Write what the AI should do.');
      return store.create(key, {
        kind: req.kind, deck: req.deck || null, params: req.params || {}, startedBy: 'user',
        title: req.title || `${kind.label}${req.deck ? `: ${String(req.deck).split('/').pop()}` : ''}`,
        lang: req.lang === 'en' ? 'en' : 'ja',
        options: req.options || null,
      });
    },
    // run a queued job with claude -p (desktop); `settings` = Settings → AI support's
    async run(req) {
      const { key, runner } = jobsIo();
      if (!runner) throw new Error('claude -p runs AI jobs only in the desktop app.');
      return runner.start(key, String(req.id), req.settings || {});
    },
    async inspect(req) {
      const { runner } = jobsIo();
      if (!runner) return { available: false, error: 'claude -p runs AI jobs only in the desktop app.' };
      return runner.inspect(req.settings || {});
    },
    // the MCP servers this Claude Code knows (names and states only)
    async servers(req) {
      const { runner } = jobsIo();
      if (!runner) return { servers: [], error: 'claude -p runs AI jobs only in the desktop app.' };
      return runner.servers(req.settings || {}, io.jobs.workDir ? io.jobs.workDir() : null);
    },
    // the person writes to a running job's AI / continues an ended one / lets it end
    async send(req) {
      const { key, runner } = jobsIo();
      if (!runner) throw new Error('Only a job claude -p runs can be written to.');
      return runner.send(key, String(req.id), req.text);
    },
    async continue(req) {
      const { key, runner } = jobsIo();
      if (!runner) throw new Error('Only a job claude -p ran can be continued.');
      return runner.continueJob(key, String(req.id), req.text, req.settings || {});
    },
    async end(req) {
      const { key, runner } = jobsIo();
      return { ended: runner ? runner.end(key, String(req.id)) : false };
    },
    // its kept session in Claude Code itself (a console window; `remote` = Remote Control)
    async terminal(req) {
      const { key, runner } = jobsIo();
      if (!runner) throw new Error('Only the desktop app opens Claude Code.');
      return runner.terminal(key, String(req.id), { remote: !!req.remote, settings: req.settings || {}, open: req.open !== false });
    },
    // the transcript (entries from `from`) and its pictures
    async transcript(req) {
      const { store, key } = jobsIo();
      return store.transcriptRead(key, String(req.id), Number(req.from) || 0, Number(req.max) || 400);
    },
    async image(req) {
      const { store, key } = jobsIo();
      const img = store.imageRead(key, String(req.id), Number(req.n));
      if (!img) throw new Error('No such picture.');
      return { dataUrl: `data:${img.mime};base64,${img.base64}` };
    },
    async cancel(req) { const { store, key } = jobsIo(); return store.cancel(key, String(req.id), 'user'); },
    async remove(req) { const { store, key } = jobsIo(); return { removed: store.remove(key, String(req.id)) }; },
    async clear() { const { store, key } = jobsIo(); return { removed: store.clearEnded(key) }; },
    // what to tell an AI client to do the queued work (no claude -p here)
    async request(req) {
      const { store, key } = jobsIo();
      const j = req.id ? store.get(key, String(req.id)) : null;
      const ja = (j ? j.lang : req.lang) !== 'en';
      if (j) {
        return { text: ja
          ? `MDP の AI の作業 ${j.id}（${j.title}）を実行してください。MDP の MCP の start_ai_job {"id": "${j.id}"} で手順を受け取り，そのとおりに進めて，finish_ai_job で終えてください。`
          : `Run the MDP AI job ${j.id} (${j.title}): get its procedure with the MDP tool start_ai_job {"id": "${j.id}"}, follow it, and end with finish_ai_job.` };
      }
      return { text: ja
        ? 'MDP の保留中の AI の作業を実行してください。MDP の MCP の get_ai_jobs で一覧を見て，古いものから start_ai_job で手順を受け取り，そのとおりに進めて finish_ai_job で終えてください。'
        : 'Run MDP\'s pending AI jobs: list them with the MDP tool get_ai_jobs, then, oldest first, get each one\'s procedure with start_ai_job, follow it, and end it with finish_ai_job.' };
    },
  };

  const AREAS = { personas: personaOps, paradigms: paradigmOps, plan: planOps, checks: checkOps, storyChecks: storyCheckOps, slideChecks: slideCheckOps, tagChecks: tagCheckOps, planChecks: planCheckOps, strategy: strategyOps, jobs: jobOps };
  async function compute(req) {
    const r = req || {};
    const area = AREAS[r.area];
    if (!area) throw new Error(`Unknown area "${r.area}".`);
    const op = area[r.op];
    if (!op) throw new Error(`Unknown ${r.area} operation "${r.op}".`);
    return op(r);
  }

  return { compute, listAll, listParadigms, listNamable, listStrategies, personaOps, paradigmOps, planOps, checkOps, storyCheckOps, slideCheckOps, strategyOps, personaPathParts, strategyPathParts };
}

module.exports = { createAiService, paradigmTemplate };
