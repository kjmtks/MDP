'use strict';
// The MCP tools of personas, slide paradigms and the deck's plan (2026-12-17):
//   list_personas / get_persona / write_persona / patch_persona / delete_persona /
//   set_persona_icon / migrate_audience — audience and presenter personas
//   (app/personas.cjs; `.mdp/audience-persona/`, `.mdp/presenter-persona/`)
//   get_slide_plan / set_slide_plan — which personas and paradigms each slide is for
//   (directives in the deck, app/deckPlan.cjs)
//   list_paradigms / get_paradigm / write_paradigm / patch_paradigm / delete_paradigm —
//   slide paradigms (`.mdp/paradigm/<name>/PARADIGM.md`)
//   start_persona_check / record_persona_check / get_persona_checks — how the audience
//   personas would take each slide and how the presenter would give it, against the
//   plan's targets (app/personaChecks.cjs; the runs in `<deck minus .md>.ai.json`)
// Everything goes through app/aiService.cjs, the same service as the app's panels. The
// bridge passes its helpers in, so this file has no state of its own.

const { createAiService } = require('./aiService.cjs');
const personas = require('./personas.cjs');
const plan = require('./deckPlan.cjs');
const skills = require('./skills.cjs');
const { splitBlocks } = require('./deckBlocks.cjs');
const checks = require('./personaChecks.cjs');
const { aiPathFor } = require('./storyService.cjs');
const jobsLib = require('./aiJobs.cjs');

const METHODS = new Set([
  'list_personas', 'get_persona', 'write_persona', 'patch_persona', 'delete_persona', 'set_persona_icon', 'migrate_audience',
  'get_slide_plan', 'set_slide_plan',
  'list_paradigms', 'get_paradigm', 'write_paradigm', 'patch_paradigm', 'delete_paradigm',
  'start_persona_check', 'record_persona_check', 'get_persona_checks',
]);

// A persona's own scale (app/personaScales.cjs) — what its numbers and its target mean.
const SCALE_NOTE = 'A persona file may define the scales a persona check judges it on — sections "## 満足度の尺度" (audience, each slide; "## Satisfaction scale"), "## 全体の満足度の尺度" (audience, the talk as a whole — judged at the end from the picture the talk left in their head and the clarity and consideration of its slides, never the mean of the slides; "## Overall satisfaction scale"), "## 話しやすさの尺度" / "## 習熟度の尺度" (presenter: comfort / mastery; "## Comfort scale", "## Mastery scale"), one line per anchor: "- 80: わかって納得した．聞く価値があった" (at least two, values 0–100). Without one, MDP\'s default applies (`scales` shows the ones in effect). patch_persona {scale: {satisfaction: [{value, words}, …], overall: […]}} writes them (null = back to the default). Its `target` is on the slides\' scale.';
const PLAN_NOTE = 'The plan is written IN the deck as directives: `<!-- @audience 香川太郎: 80, 山田花子: 30 -->` (the audience personas a slide is for and the satisfaction 0–100 it should EXCEED for each; `none` = no audience check there), `<!-- @presenter-persona 兒島: 80 -->` (one presenter and the comfort to exceed), `<!-- @paradigm a, b -->` (the slide paradigms it follows). On the meta page they are the deck\'s default; on a slide they REPLACE the default for that slide. A name without a number takes the persona\'s own `target` (else 80). A low number is deliberate — that persona may be in the room but the slide does not aim at them.';

function createAiTools(h) {
  const { mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, backupFiles, activeDeckPath, requireDeckPath, mdpChainDirs, applyExactEdits, appendToSection, markSkillsRead, skillWasRead = () => false } = h;

  const notify = (baseDir, paths) => {
    rly(baseDir, 'aiChanged', { paths }, 5000).catch(() => rly(baseDir, 'refreshTree', { paths }, 5000).catch(() => {}));
  };
  const serviceFor = (baseDir) => createAiService({
    resolve: (rel, mode) => vres(baseDir, rel, mode),
    vfs: mdplink,
    changed: (paths) => notify(baseDir, paths),
    backup: (paths) => backupFiles(baseDir, paths),
  });
  const deckOf = async (p, baseDir) => (p.deck ? requireDeckPath(p.deck) : p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir).catch(() => ''));
  const chainOf = async (baseDir, deckPath) => mdpChainDirs(baseDir, deckPath || '');
  // `dir` = a folder whose .mdp gets the file ("" = the workspace root)
  const cdirOf = (dir) => {
    const d = String(dir).trim().replace(/^[./\\]+$/, '').replace(/\/+$/, '');
    return d ? `${requireDeckPath(`${d}/x`).replace(/\/?x$/, '')}/.mdp` : '.mdp';
  };
  const slim = (p) => ({
    name: p.name, ...(p.title !== p.name ? { title: p.title } : {}), summary: p.summary,
    color: p.color, ...(p.iconPath ? { icon: p.iconPath } : {}), ...(p.target != null ? { target: p.target } : {}),
    ...(p.primary ? { primary: true } : {}), from: p.configDir, path: p.path,
    ...(p.overrides ? { overrides: p.overrides } : {}), ...(p.legacy ? { legacy: 'in the old audience/ folder — migrate_audience copies it to audience-persona/' } : {}),
    ...(p.scales ? { ownScale: Object.keys(p.scales) } : {}),
    ...(p.incomplete ? { incomplete: p.incomplete.map((s) => s.section) } : {}),
    ...(p.problem ? { problem: p.problem } : {}),
  });
  async function personaIn(baseDir, p) {
    // `file` = the persona's own file (what a panel or a job knows): the chain of its
    // folder, its kind and its name come from the path
    if (p.file) {
      const svc = serviceFor(baseDir);
      const file = String(p.file).replace(/\\/g, '/');
      const parts = svc.personaPathParts(file);
      const folder = parts.cdir.replace(/\/?\.mdp$/, '');
      const chain = await chainOf(baseDir, folder ? `${folder}/_.slide.md` : '_.slide.md');
      const all = await svc.listAll(chain);
      const found = all[parts.kind].find((x) => x.path === file) || null;
      return { deckPath: '', chain, svc, all, kind: parts.kind, name: parts.name, found };
    }
    const deckPath = await deckOf(p, baseDir);
    const chain = await chainOf(baseDir, deckPath);
    const svc = serviceFor(baseDir);
    const all = await svc.listAll(chain);
    const kind = personas.kindOf(p.kind || 'audience');
    const name = personas.checkName(p.name);
    const found = personas.findPersona(all[kind], name);
    return { deckPath, chain, svc, all, kind, name, found };
  }
  // Where a new persona goes: `dir`, else where personas of its kind already live
  // (the nearest .mdp of the chain that has any), else the deck's nearest .mdp.
  function homeFor(t, p) {
    if (typeof p.dir === 'string') return cdirOf(p.dir);
    if (t.found && !t.found.legacy) return t.found.configDir;
    for (let i = t.chain.length - 1; i >= 0; i--) if (t.all[t.kind].some((x) => x.configDir === t.chain[i])) return t.chain[i];
    return t.chain[t.chain.length - 1] || '.mdp';
  }
  const FIELD_KEYS = ['title', 'summary', 'color', 'target', 'primary'];
  const fieldsOf = (p) => {
    const f = {};
    for (const k of FIELD_KEYS) if (p[k] !== undefined) f[k === 'title' ? 'name' : k] = p[k];
    return f;
  };

  // ---- paradigms ------------------------------------------------------------------
  async function paradigmIn(baseDir, p) {
    const deckPath = await deckOf(p, baseDir);
    const chain = await chainOf(baseDir, deckPath);
    const svc = serviceFor(baseDir);
    const name = String(p.name || '').trim();
    if (!skills.NAME_RE.test(name)) throw new Error('"name" must be the paradigm\'s folder name: letters, digits, - _ .');
    const list = await svc.listParadigms(chain, true);
    let cdir;
    const found = skills.findSkill(list, name);
    if (typeof p.dir === 'string') cdir = cdirOf(p.dir);
    else cdir = found ? found.configDir : chain[chain.length - 1] || '.mdp';
    let current = found && found.configDir === cdir ? found : null;
    if (!current && typeof p.dir === 'string' && !chain.includes(cdir)) current = skills.findSkill(await svc.listParadigms([cdir], true), name) || null;
    const folder = current ? current.name : name;
    return { deckPath, chain, svc, name: folder, cdir, dir: `${cdir}/${skills.PARADIGM_DIR}/${folder}`, current, other: found && !current ? found : null };
  }

  async function handle(method, p, baseDir) {
    switch (method) {
      case 'list_personas': {
        const deckPath = await deckOf(p, baseDir);
        const chain = await chainOf(baseDir, deckPath);
        const all = await serviceFor(baseDir).listAll(chain);
        const want = p.kind ? [personas.kindOf(p.kind)] : ['audience', 'presenter'];
        return {
          deck: deckPath || null, scope: chain,
          ...(want.includes('audience') ? { audience: all.audience.map(slim) } : {}),
          ...(want.includes('presenter') ? { presenter: all.presenter.map(slim) } : {}),
          defaults: all.defaults,
          ...(all.legacy.length ? { legacy: all.legacy } : {}),
          note: 'AUDIENCE personas are who a deck is for; PRESENTER personas who gives it. They cascade root→nearest .mdp, a nearer file of the same name replacing a parent\'s. `defaults` = what a deck without @audience / @presenter-persona directives gets (the primary personas of the nearest .mdp that has any). get_persona(name, kind) reads one in full; get_slide_plan shows which ones each slide of a deck is for. ' + PLAN_NOTE,
        };
      }
      case 'get_persona': {
        const t = await personaIn(baseDir, p);
        if (!t.found) throw new Error(`No ${t.kind} persona "${t.name}" for this deck's folder. Available: ${t.all[t.kind].map((x) => x.name).join(', ') || '(none)'} — write_persona creates one.`);
        const full = await t.svc.compute({ area: 'personas', op: 'get', path: t.found.path });
        return {
          ...slim(full), kind: t.kind, content: full.text.replace(/^﻿/, ''),
          sections: full.sections.map((s) => s.heading),
          // the scale(s) a persona check judges them on: their own, else MDP's default
          scales: Object.fromEntries((full.scaleInfo || []).map((s) => [s.measure, { from: s.own ? 'this persona' : 'MDP\'s default', anchors: s.anchors }])),
          ...(full.incomplete ? { incomplete: full.incomplete, incompleteNote: 'Sections still to fill — a check reads this persona mostly by what they cannot do until they are written (ask the person, or write what the decks and their remarks show, marked （想定）).' } : {}),
          scaleNote: SCALE_NOTE,
          note: t.kind === 'presenter'
            ? 'Write the slides and the script so that THIS person can give them comfortably and in their own voice; what they do not know well must be explained to them before the talk (a presenter check / briefing).'
            : 'Write for this person: start from what they know, define what they do not, keep to what they can hold in mind.',
        };
      }
      case 'write_persona': {
        const t = await personaIn(baseDir, p);
        const cdir = homeFor(t, p);
        const sub = personas.KINDS[t.kind].dir;
        const path = `${cdir}/${sub}/${t.name}.md`;
        return withDeckLock(`${wsKeyOf(baseDir)}\u0000persona:${path}`, async () => {
          const exists = await mdplink.vfsExists(vres(baseDir, path)).catch(() => false);
          const fields = fieldsOf(p);
          let text;
          if (typeof p.content === 'string' && p.content.trim()) text = p.content;
          else if (exists) text = String(await mdplink.vfsReadText(vres(baseDir, path)));
          else text = personas.personaTemplate(t.kind, { name: t.name, title: p.title, summary: p.summary, color: p.color, target: p.target, primary: p.primary });
          if (Object.keys(fields).length) text = personas.setPersonaFields(text, fields);
          const parsed = personas.checkPersonaText(text, t.name, t.kind);
          const r = exists
            ? await t.svc.compute({ area: 'personas', op: 'save', path, text })
            : await t.svc.compute({ area: 'personas', op: 'create', kind: t.kind, name: t.name, cdir, text });
          return {
            saved: path, action: exists ? 'replaced' : 'created', ...(r.backup ? { backup: r.backup } : {}),
            persona: slim(r),
            ...(parsed.summary ? {} : { warning: 'No `summary` (one line: who this is, e.g. 香川大学創造工学部情報コース 2 年前期・まじめ) — the panels and get_slide_plan show personas by it.' }),
            ...(t.found && t.found.configDir !== cdir ? { alsoIn: `A persona "${t.found.name}" is also in ${t.found.configDir}; for each deck the nearer .mdp's file wins.` } : {}),
            note: 'Assign it to slides with set_slide_plan (or the deck\'s default on slide 0).',
          };
        });
      }
      case 'patch_persona': {
        const t = await personaIn(baseDir, p);
        if (!t.found) throw new Error(`No ${t.kind} persona "${t.name}" — write_persona creates one.`);
        if (t.found.legacy) throw new Error(`"${t.name}" is in the old audience/ folder — migrate_audience copies it to audience-persona/ first.`);
        const path = t.found.path;
        return withDeckLock(`${wsKeyOf(baseDir)}\u0000persona:${path}`, async () => {
          const raw = String(await mdplink.vfsReadText(vres(baseDir, path))).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
          let text = raw;
          let replaced = 0;
          const edits = (Array.isArray(p.edits) ? p.edits : []).map((ed) => ({ ...ed, old_str: String(ed.old_str ?? ed.old ?? '').replace(/\r\n?/g, '\n'), new_str: String(ed.new_str ?? ed.new ?? '').replace(/\r\n?/g, '\n') }));
          if (edits.length) ({ text, replaced } = applyExactEdits(text, edits, path));
          const appends = Array.isArray(p.append) ? p.append : (p.append ? [p.append] : []);
          for (const a of appends) {
            if (!a || !String(a.section ?? '').trim() || !String(a.text ?? '').trim()) throw new Error('append needs "section" (a heading) and "text".');
            text = appendToSection(text, a.section, a.text);
          }
          const fields = fieldsOf(p);
          if (Object.keys(fields).length) text = personas.setPersonaFields(text, fields);
          // the persona's own scale(s): {satisfaction | comfort | mastery: [{value, words}] | null}
          const scaleSet = [];
          if (p.scale != null) {
            if (typeof p.scale !== 'object' || Array.isArray(p.scale)) throw new Error('scale: give {satisfaction: [{value, words}, …]} (an audience persona) or {comfort: […], mastery: […]} (a presenter); null for a measure = back to MDP\'s default.');
            for (const [measure, anchors] of Object.entries(p.scale)) {
              text = personas.setPersonaScale(text, t.kind, measure, anchors);
              scaleSet.push(measure);
            }
          }
          if (!edits.length && !appends.length && !Object.keys(fields).length && !scaleSet.length) throw new Error('Nothing to change — pass `edits`, `append`, `scale` or a field (title, summary, color, target, primary).');
          if (text === raw) return { saved: null, note: 'No change — the persona already says that.' };
          const r = await t.svc.compute({ area: 'personas', op: 'save', path, text });
          return {
            saved: path, ...(edits.length ? { replaced } : {}), ...(appends.length ? { appended: appends.length } : {}), ...(r.backup ? { backup: r.backup } : {}),
            ...(scaleSet.length ? { scales: Object.fromEntries((r.scaleInfo || []).filter((s) => scaleSet.includes(s.measure)).map((s) => [s.measure, { from: s.own ? 'this persona' : 'MDP\'s default', anchors: s.anchors }])) } : {}),
            persona: slim(r),
          };
        });
      }
      case 'delete_persona': {
        const t = await personaIn(baseDir, p);
        if (!t.found) throw new Error(`No ${t.kind} persona "${t.name}".`);
        const r = await t.svc.compute({ area: 'personas', op: 'remove', path: t.found.path });
        const after = await t.svc.listAll(t.chain);
        const fallback = personas.findPersona(after[t.kind], t.name);
        return { ...r, ...(fallback ? { nowInEffect: `${fallback.configDir}'s "${fallback.name}" applies again to these decks` } : {}), note: 'Slides that still name it in @audience / @presenter-persona are reported by get_slide_plan.' };
      }
      case 'set_persona_icon': {
        const t = await personaIn(baseDir, p);
        if (!t.found) throw new Error(`No ${t.kind} persona "${t.name}".`);
        if (t.found.legacy) throw new Error(`"${t.name}" is in the old audience/ folder — migrate_audience copies it to audience-persona/ first.`);
        const r = await t.svc.compute({ area: 'personas', op: 'icon', path: t.found.path, svg: p.svg, base64: p.base64, from: p.from, color: p.color, clear: !!p.clear });
        return {
          persona: slim(r), ...(r.iconWritten ? { icon: r.iconWritten } : {}),
          note: p.clear ? 'Back to the default silhouette in its colour.' : 'The panels show it at once (a round avatar: keep the subject in the middle, a plain background).',
        };
      }
      case 'migrate_audience': {
        const deckPath = await deckOf(p, baseDir);
        const chain = typeof p.dir === 'string' ? [cdirOf(p.dir)] : await chainOf(baseDir, deckPath);
        const svc = serviceFor(baseDir);
        const results = [];
        for (const cdir of chain) {
          const r = await svc.compute({ area: 'personas', op: 'migrate', cdir });
          if (r.copied.length || r.skipped.length) results.push(r);
        }
        return { results, note: results.length ? results[0].note : 'No old audience/ personas in this chain.' };
      }

      case 'get_slide_plan': {
        const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
        const chain = await chainOf(baseDir, deckPath);
        const cur = await currentDeckText(baseDir, deckPath);
        if (cur.missing) throw new Error(`No deck at ${deckPath}.`);
        const r = await serviceFor(baseDir).compute({ area: 'plan', op: 'view', text: cur.text, dirs: chain });
        return {
          path: deckPath,
          deck: { ...r.deck.effective, written: { audience: r.deck.audience, presenter: r.deck.presenter, paradigms: r.deck.paradigms } },
          slides: r.slides.map((s) => ({
            slide: s.slide, ...(s.page ? { page: s.page } : {}), ...(s.id ? { id: s.id } : {}), heading: s.heading,
            ...(s.hidden ? { hidden: true } : {}), ...(s.cover ? { cover: true } : {}),
            audience: s.audience, ...(s.audienceFrom !== 'deck' ? { audienceFrom: s.audienceFrom } : {}),
            presenter: s.presenter, ...(s.presenterFrom !== 'deck' ? { presenterFrom: s.presenterFrom } : {}),
            paradigms: s.paradigms,
            ...(Object.keys(s.own).length ? { own: s.own } : {}),
          })),
          ...(r.always.length ? { alwaysParadigms: r.always } : {}),
          personas: { audience: r.personas.audience.map((x) => ({ name: x.name, summary: x.summary, ...(x.target != null ? { target: x.target } : {}), ...(x.primary ? { primary: true } : {}) })), presenter: r.personas.presenter.map((x) => ({ name: x.name, summary: x.summary, ...(x.target != null ? { target: x.target } : {}) })), defaults: r.personas.defaults },
          paradigms: r.paradigms.map((x) => ({ name: x.name, description: x.description, ...(x.always ? { always: true } : {}) })),
          ...(r.problems.length ? { problems: r.problems } : {}),
          note: `${PLAN_NOTE} Change it with set_slide_plan.`,
        };
      }
      case 'set_slide_plan': {
        const deckPath = requireDeckPath(p.path);
        const edits = Array.isArray(p.edits) && p.edits.length ? p.edits : [{ slide: p.slide ?? 0, audience: p.audience, presenter: p.presenter, paradigms: p.paradigms }];
        return withDeckLock(`${wsKeyOf(baseDir)}\u0000${deckPath}`, async () => {
          const cur = await currentDeckText(baseDir, deckPath);
          assertUtf8Writable(cur, deckPath);
          let text = cur.text;
          const n = splitBlocks(text).length;
          for (const [i, ed] of edits.entries()) {
            const slide = Number(ed.slide ?? 0);
            if (!Number.isInteger(slide) || slide < 0 || slide >= n) throw new Error(`edits[${i}].slide must be 0 (the deck's default) … ${n - 1}.`);
            if (ed.audience === undefined && ed.presenter === undefined && ed.paradigms === undefined) throw new Error(`edits[${i}] changes nothing — give audience, presenter or paradigms (null = inherit the default, "none" = none).`);
            text = plan.setPlan(text, slide, { audience: ed.audience, presenter: ed.presenter, paradigms: ed.paradigms }).text;
          }
          if (text === cur.text) return { path: deckPath, changed: false, note: 'The deck already says that.' };
          const res = await writeDeckBack(baseDir, deckPath, text, cur.open, cur);
          const chain = await chainOf(baseDir, deckPath);
          const view = await serviceFor(baseDir).compute({ area: 'plan', op: 'view', text, dirs: chain });
          rly(baseDir, 'aiChanged', { paths: [deckPath] }, 5000).catch(() => {});
          return { path: deckPath, changed: true, edits: edits.length, ...res, ...(view.problems.length ? { problems: view.problems } : {}) };
        });
      }

      case 'list_paradigms': {
        const deckPath = await deckOf(p, baseDir);
        const chain = await chainOf(baseDir, deckPath);
        const [list, moved] = await Promise.all([
          serviceFor(baseDir).listParadigms(chain, true),
          skills.movedSkillsChanged(chain, (rel) => vres(baseDir, rel), mdplink).catch(() => []),
        ]);
        const movedOf = (x) => moved.find((m) => m.paradigm === x.path);
        return {
          scope: chain,
          paradigms: list.map((x) => ({ name: x.name, ...(x.title ? { title: x.title } : {}), description: x.description, ...(x.always ? { always: true } : {}), path: x.path, ...(x.files.length ? { files: x.files } : {}), ...(x.problem ? { problem: x.problem } : {}), ...(movedOf(x) ? { warning: skills.movedSkillNote(movedOf(x)) } : {}) })),
          note: list.length
            ? 'SLIDE PARADIGMS are the author\'s ways of making a kind of slide (a derivation, an exercise, a case, a conference talk …). `always` ones apply to every slide of these decks (their text is in the slide spec); the others apply where the deck names them (`<!-- @paradigm a, b -->` on the meta page for the whole deck, on a slide for that slide — set_slide_plan). Read one with get_paradigm before writing the slides it applies to.'
            : 'This folder has no slide paradigms (.mdp/paradigm/<name>/PARADIGM.md). Its slide skills (get_skill) are the guides.',
        };
      }
      case 'get_paradigm': {
        const t = await paradigmIn(baseDir, p);
        const s = t.current || t.other;
        if (!s) throw new Error(`No slide paradigm "${p.name}" for this deck's folder.`);
        if (p.file) return skills.readSkillFile(s, p.file, (rel) => vres(baseDir, rel), mdplink);
        markSkillsRead(baseDir, [s]);
        const files = await skills.listSkillFiles(s, (rel) => vres(baseDir, rel), mdplink);
        const moved = (await skills.movedSkillsChanged(t.chain, (rel) => vres(baseDir, rel), mdplink).catch(() => [])).find((m) => m.paradigm === s.path);
        return {
          name: s.name, ...(s.title ? { title: s.title } : {}), description: s.description, ...(s.always ? { always: true } : {}),
          path: s.path, from: s.configDir, ...(s.problem ? { problem: s.problem } : {}), ...(moved ? { warning: skills.movedSkillNote(moved) } : {}),
          content: s.body, ...(s.checklist.length ? { checklist: s.checklist } : {}), ...(files.length ? { files } : {}),
          note: `The author's way of making these slides — follow it on every slide it applies to (where it disagrees with the generic spec, it wins; the file format does not change).${files.length ? ' Reference files: get_paradigm(name, file).' : ''}`,
        };
      }
      case 'write_paradigm': {
        const t = await paradigmIn(baseDir, p);
        const content = String(p.content ?? '').replace(/\r\n?/g, '\n');
        if (!content.trim()) throw new Error('"content" is required.');
        return withDeckLock(`${wsKeyOf(baseDir)}\u0000paradigm:${t.dir}`, async () => {
          if (p.file && String(p.file) !== skills.PARADIGM_FILE) {
            const rel = skills.checkSkillFilePath(p.file);
            if (!skills.isSkillTextFile(rel)) throw new Error('A reference file must be text (.md, .slide.md, .txt, .csv, .json …).');
            if (!t.current) throw new Error(`Paradigm "${t.name}" does not exist in ${t.cdir} — write its PARADIGM.md first.`);
            const path = `${t.dir}/${rel}`;
            const exists = await mdplink.vfsExists(vres(baseDir, path)).catch(() => false);
            const backups = exists ? await backupFiles(baseDir, [path]) : [];
            await mdplink.vfsWrite(vres(baseDir, path, 'w'), Buffer.from(content, 'utf-8'));
            notify(baseDir, [path]);
            return { saved: path, action: exists ? 'replaced' : 'created', ...(backups[0] ? { backup: backups[0] } : {}) };
          }
          let text = content;
          const fm = skills.splitFrontmatter(text);
          if (fm.inner == null) {
            if (!p.description) throw new Error('Give "description" (one line: which slides it is for and when to read it) — or pass a whole PARADIGM.md with frontmatter as "content".');
            text = `---\nname: ${t.name}\ndescription: ${skills.yamlScalar(p.description)}\n${p.always ? 'always: true\n' : ''}---\n\n${text.trim()}\n`;
          } else {
            if (p.description != null) text = skills.setFrontmatterLine(text, 'description', `description: ${skills.yamlScalar(String(p.description))}`, String(p.description).replace(/\s+/g, ' ').trim());
            if (typeof p.always === 'boolean') text = skills.setFrontmatterLine(text, 'always', p.always ? 'always: true' : null, p.always ? true : undefined);
          }
          if (skills.parseFrontmatter(text).data.name !== t.name) text = skills.setFrontmatterLine(text, 'name', `name: ${t.name}`, t.name);
          const r = t.current
            ? await t.svc.compute({ area: 'paradigms', op: 'save', path: t.current.path, text })
            : await t.svc.compute({ area: 'paradigms', op: 'create', name: t.name, cdir: t.cdir, text });
          return {
            saved: r.path, action: t.current ? 'replaced' : 'created', ...(r.backup ? { backup: r.backup } : {}),
            ...(r.checklist && r.checklist.length ? {} : { hint: 'Add a "## Checklist" section of yes/no items — check_deck hands it back for the slides it applies to.' }),
            ...(t.other ? { alsoIn: `A paradigm "${t.other.name}" also exists in ${t.other.configDir}; for each deck the nearer .mdp's copy wins.` } : {}),
            note: 'Decks beneath this folder can now name it in @paradigm (always: true = every slide).',
          };
        });
      }
      case 'patch_paradigm': {
        const t = await paradigmIn(baseDir, p);
        if (!t.current) throw new Error(`No paradigm "${p.name}" in ${t.cdir}${t.other ? ` (there is one in ${t.other.configDir} — omit "dir" to edit that one)` : ''}. Create it with write_paradigm.`);
        const file = p.file && String(p.file) !== skills.PARADIGM_FILE ? skills.checkSkillFilePath(p.file) : skills.PARADIGM_FILE;
        const isMain = file === skills.PARADIGM_FILE;
        const path = `${t.dir}/${file}`;
        return withDeckLock(`${wsKeyOf(baseDir)}\u0000paradigm:${t.dir}`, async () => {
          const raw = String(await mdplink.vfsReadText(vres(baseDir, path)).catch(() => { throw new Error(`"${file}" does not exist in paradigm "${t.name}".`); }));
          const bom = raw.startsWith('﻿');
          const crlf = /\r\n/.test(raw);
          const base = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
          let text = base;
          let replaced = 0;
          const edits = (Array.isArray(p.edits) ? p.edits : []).map((ed) => ({ ...ed, old_str: String(ed.old_str ?? ed.old ?? '').replace(/\r\n?/g, '\n'), new_str: String(ed.new_str ?? ed.new ?? '').replace(/\r\n?/g, '\n') }));
          if (edits.length) ({ text, replaced } = applyExactEdits(text, edits, path));
          const appends = Array.isArray(p.append) ? p.append : (p.append ? [p.append] : []);
          for (const a of appends) text = appendToSection(text, a.section, a.text);
          if (isMain) {
            if (p.description != null) text = skills.setFrontmatterLine(text, 'description', `description: ${skills.yamlScalar(String(p.description))}`, String(p.description).replace(/\s+/g, ' ').trim());
            if (typeof p.always === 'boolean') text = skills.setFrontmatterLine(text, 'always', p.always ? 'always: true' : null, p.always ? true : undefined);
            const parsed = skills.parseSkill(text, t.name);
            if (parsed.problem) throw new Error(`Not written: ${parsed.problem}.`);
          } else if (p.description != null || typeof p.always === 'boolean') throw new Error('"description" / "always" belong to PARADIGM.md — omit "file".');
          if (!edits.length && !appends.length && p.description == null && typeof p.always !== 'boolean') throw new Error('Nothing to change — pass `edits`, `append`, `description` or `always`.');
          if (text === base) return { saved: null, note: 'No change — the paradigm already says that.' };
          const backups = await backupFiles(baseDir, [path]);
          const out = (bom ? '﻿' : '') + (crlf ? text.replace(/\n/g, '\r\n') : text);
          await mdplink.vfsWrite(vres(baseDir, path, 'w'), Buffer.from(out, 'utf-8'));
          notify(baseDir, [path]);
          return { saved: path, ...(edits.length ? { replaced } : {}), ...(appends.length ? { appended: appends.length } : {}), ...(backups[0] ? { backup: backups[0] } : {}) };
        });
      }
      case 'delete_paradigm': {
        const t = await paradigmIn(baseDir, p);
        if (!t.current) throw new Error(`No paradigm "${p.name}" in ${t.cdir}.`);
        if (p.file && String(p.file) !== skills.PARADIGM_FILE) {
          const rel = skills.checkSkillFilePath(p.file);
          const path = `${t.dir}/${rel}`;
          if (!(await mdplink.vfsExists(vres(baseDir, path)).catch(() => false))) throw new Error(`"${rel}" does not exist in paradigm "${t.name}".`);
          const backups = await backupFiles(baseDir, [path]);
          if (!backups.length) throw new Error(`Could not keep a copy of ${path} in .mdp/mcp-backups — nothing was deleted.`);
          await mdplink.vfsRemove(vres(baseDir, path, 'w'));
          notify(baseDir, [path]);
          return { deleted: path, backup: backups[0] };
        }
        const r = await t.svc.compute({ area: 'paradigms', op: 'remove', path: t.dir });
        return { ...r, note: 'Decks that name it in @paradigm are reported by get_slide_plan; a skill of the same name (if any) applies again.' };
      }
      // ---- persona checks (app/personaChecks.cjs) --------------------------------------
      case 'start_persona_check': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        if (p.kind != null && p.kind !== 'audience' && p.kind !== 'presenter') throw new Error('kind must be "audience" or "presenter".');
        const kind = p.kind === 'presenter' ? 'presenter' : 'audience';
        const cur = await currentDeckText(baseDir, deckPath);
        if (cur.missing) throw new Error(`No deck at ${deckPath}.`);
        const chain = await chainOf(baseDir, deckPath);
        const jobId = p.job ? String(p.job) : null;
        let by = 'ai-client';
        if (jobId) {
          try { if (jobsLib.sharedStore().get(wsKeyOf(baseDir), jobId).runner === 'claude-p') by = 'claude-p'; } catch { /* not a job of this workspace */ }
        }
        const r = await serviceFor(baseDir).compute({
          area: 'checks', op: 'start', deck: deckPath, text: cur.text, dirs: chain, kind,
          personas: p.personas, slides: p.slides, onlyChanged: !!p.onlyChanged, controls: p.controls, job: jobId, by,
          lang: p.lang || (/[぀-ヿ㐀-鿿]/.test(cur.text.slice(0, 4000)) ? 'ja' : 'en'),
        });
        const one = kind === 'audience' ? 'mdp-audience-persona' : 'mdp-presenter-coach';
        return {
          path: deckPath, ...r,
          note: `Each persona reads on its own: give each one to the subagent ${one} if you have it (${kind === 'audience' ? 'all of them at once' : 'one per presenter'}), with only the deck path, the run id (${r.run.id}) and the persona's name — it gets its slides and the procedure from get_persona_checks {path, run, persona}. Without that subagent, read as each persona yourself, one after another, following \`procedure\`. Record with record_persona_check as you go; get_persona_checks {path, run} gives the numbers at the end.`,
        };
      }
      case 'record_persona_check': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        if (!p.run) throw new Error('Give the check\'s `run` id (start_persona_check returned it).');
        if (!p.persona) throw new Error('Give the `persona` whose results these are.');
        const cur = await currentDeckText(baseDir, deckPath);
        if (cur.missing) throw new Error(`No deck at ${deckPath}.`);
        const r = await serviceFor(baseDir).compute({
          area: 'checks', op: 'record', deck: deckPath, text: cur.text, run: p.run, persona: p.persona,
          slides: p.slides, overall: p.overall, done: !!p.done,
        });
        return {
          path: deckPath, ...r,
          ...(r.errors ? { note: 'Some entries were not recorded (errors): fix them and record those slides again.' } : r.missing && r.missing.length && r.personaStatus !== 'done' ? { note: `Still to record for ${r.persona}: slide(s) ${r.missing.join(', ')}; end with overall and done: true.` } : {}),
        };
      }
      case 'get_persona_checks': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        const cur = await currentDeckText(baseDir, deckPath);
        const text = cur.missing ? '' : cur.text;
        const svc = serviceFor(baseDir);
        if (p.run) {
          const v = await svc.compute({ area: 'checks', op: 'get', deck: deckPath, text, run: p.run });
          const changedNote = v.stale ? { stale: true, changedSlides: v.changedSlides, staleNote: 'The deck changed after this check: the slides in changedSlides were read in an older form.' } : {};
          if (p.persona) {
            // one persona's part: what a (re)started subagent needs
            const name = Object.keys(v.personas).find((n) => n.toLowerCase() === String(p.persona).toLowerCase());
            if (!name) throw new Error(`This check reads ${Object.keys(v.personas).map((n) => `"${n}"`).join(', ')} — not "${p.persona}".`);
            const all = await svc.listAll(await chainOf(baseDir, deckPath));
            const pp = (v.kind === 'audience' ? all.audience : all.presenter).find((x) => x.name.toLowerCase() === name.toLowerCase());
            // the reader's own records only: what an earlier check said (carried slides) and
            // what the deck aims at (targets) stay out of its sight
            return {
              path: deckPath, run: v.id, kind: v.kind, runStatus: v.status,
              ...checks.forPersona(v, name), ...(pp ? { file: pp.path, summary: pp.summary } : {}),
              recorded: v.personas[name].slides.filter((s) => !s.carried), overall: v.personas[name].overall,
              ...checks.instructionsOf(v, name), ...changedNote,
            };
          }
          return { path: deckPath, ...v, ...changedNote };
        }
        const l = await svc.compute({ area: 'checks', op: 'list', deck: deckPath, text });
        const kinds = p.kind === 'audience' || p.kind === 'presenter' ? [p.kind] : ['audience', 'presenter'];
        const short = (v) => (v ? {
          id: v.id, at: v.at, status: v.status, by: v.by,
          metrics: { ...v.metrics, perSlide: v.metrics.perSlide.filter((s) => s.short.length) },
          overall: Object.fromEntries(Object.entries(v.personas).filter(([, x]) => x.overall).map(([n, x]) => [n, x.overall])),
          ...(v.stale ? { stale: true, changedSlides: v.changedSlides } : {}),
        } : null);
        return {
          path: deckPath,
          runs: Object.fromEntries(kinds.map((k) => [k, l.runs[k]])),
          latest: Object.fromEntries(kinds.map((k) => [k, short(l.latest[k])])),
          ...(l.problem ? { problem: l.problem } : {}),
          note: 'A check predicts, per slide, how each audience persona takes it (predicted 0–100) or how the presenter gives it (comfort, mastery) — against the target the deck\'s plan sets (met = predicted ≥ target; weightedMet counts each slide × persona by its target). get_persona_checks {path, run} has every record; {run, persona} one persona\'s part. A new check: start_persona_check.',
        };
      }
      default:
        throw new Error(`Unknown method ${method}`);
    }
  }

  // For check_deck: the newest persona checks in a few numbers (null when there is none).
  async function checksReview(baseDir, deckPath, text) {
    const l = await serviceFor(baseDir).compute({ area: 'checks', op: 'list', deck: deckPath, text });
    // slide numbers as the deck is NOW (a run keeps the numbers it was made with)
    const nowOf = (v, n) => { const l = (v.located || []).find((x) => x.slide === n); return l ? l.now : n; };
    const one = (v) => (v ? {
      id: v.id, at: v.at, status: v.status,
      ...(v.metrics.cells ? { met: `${v.metrics.met} of ${v.metrics.cells}`, metShare: v.metrics.metShare, weightedMet: v.metrics.weightedMet, meanShortfall: v.metrics.meanShortfall } : {}),
      shortSlides: v.metrics.perSlide.filter((s) => s.short.length).map((s) => nowOf(v, s.slide)).filter((n) => n != null),
      ...(v.kind === 'presenter' ? { mastery: v.metrics.mastery, briefing: v.metrics.briefing } : {}),
      // unchanged slides read again: a difference between two checks below this is noise
      ...(v.metrics.drift && v.metrics.drift.cells ? { drift: { mean: v.metrics.drift.mean, max: v.metrics.drift.max, slides: v.metrics.drift.slides.map((n) => nowOf(v, n)).filter((n) => n != null) } } : {}),
      ...remarksOf(v),
      ...(v.stale ? { stale: true } : {}),
    } : null);
    // the remarks the personas made AT places of slides (pinned on the preview): how many, on which slides now
    function remarksOf(v) {
      let count = 0;
      const slides = new Set();
      for (const p of Object.values(v.personas || {})) {
        for (const s of p.slides || []) {
          if (!s.remarks || !s.remarks.length) continue;
          const n = s.unplanned ? s.slide : nowOf(v, s.slide);
          if (n == null) continue;
          count += s.remarks.length;
          slides.add(n);
        }
      }
      return count ? { remarks: { count, slides: [...slides].sort((x, y) => x - y) } } : {};
    }
    const audience = one(l.latest.audience);
    const presenter = one(l.latest.presenter);
    if (!audience && !presenter) return null;
    return {
      ...(audience ? { audience } : {}), ...(presenter ? { presenter } : {}),
      note: 'checks = the newest persona checks (get_persona_checks): met = the share of slide × persona that exceed the plan\'s target; stale = the deck changed after the check; remarks = what a persona said at a place of a slide (each record\'s `remarks` in get_persona_checks — the person sees them pinned on the slide).',
    };
  }

  // For check_deck: the plan's problems (unknown names, numbers out of range) and the
  // checklists of the paradigms in effect (always, or named by the deck / a slide).
  async function planReview(baseDir, deckPath, text) {
    const chain = await chainOf(baseDir, deckPath);
    const svc = serviceFor(baseDir);
    const [v, pars] = await Promise.all([svc.compute({ area: 'plan', op: 'view', text, dirs: chain }), svc.listParadigms(chain)]);
    const lc = (s) => String(s).toLowerCase();
    const slidesOf = (name) => v.slides.filter((s) => s.paradigms.some((n) => lc(n) === lc(name))).map((s) => s.slide);
    // a paradigm the AI read this session counts too (a skill moved into a paradigm was
    // picked by its description before; the deck may not name it yet)
    const inPlay = pars.filter((p) => p.always || slidesOf(p.name).length || skillWasRead(baseDir, p));
    const checklist = inPlay.filter((p) => p.checklist.length).map((p) => ({ paradigm: p.name, slides: p.always ? 'all' : slidesOf(p.name).length ? slidesOf(p.name) : 'read, not named by the deck', items: p.checklist }));
    const unread = pars.filter((p) => !inPlay.includes(p)).map((p) => p.name);
    const written = v.deck.audience != null || v.deck.presenter != null || v.deck.paradigms != null || v.slides.some((s) => Object.keys(s.own).length);
    if (!checklist.length && !v.problems.length && !written && !unread.length) return null;
    return {
      ...(v.problems.length ? { problems: v.problems } : {}),
      audience: v.deck.effective.audience, presenter: v.deck.effective.presenter,
      ...(checklist.length ? { checklist } : {}),
      ...(unread.length ? { unreadParadigms: unread, unreadNote: 'Slide paradigms of this folder that this deck does not name and you have not read — get_paradigm(name) and check whether they apply; one that does is named on the meta page (set_slide_plan).' } : {}),
      note: 'plan = the deck\'s @audience / @presenter-persona / @paradigm directives (get_slide_plan has every slide); review each slide against the checklists of the paradigms it follows.',
    };
  }

  return { handles: (m) => METHODS.has(m), handle, serviceFor, planReview, checksReview };
}

module.exports = { createAiTools, METHODS };
