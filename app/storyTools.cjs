// The MCP tools of a deck's story (app/story.cjs) and of knowledge graphs
// (app/knowledge.cjs), through the same service as the app (app/storyService.cjs):
//   get_story — the deck's story: the graphs it routes through, the sheet (goals, what
//               is assumed known), the beats (their slides, the knowledge each visits,
//               the audience's question, what lands, the link), side paths, branches,
//               the slides in no beat, the analysis
//   patch_story — edit it by operations (written into the deck: the editor's unsaved
//               text when the deck is open, else the file)
//   analyze_story — only the analysis — the same findings the person sees
//   get_knowledge / patch_knowledge — a knowledge graph (.kg.json, anywhere)
//   absorb_deck_files — move a folder's per-deck side files (review, rehearsals, AI
//               records, and on request retired flow files) into their decks
//   confirm_knowledge_changes — what get_story lists as changed in a graph read through a
//               git link since the deck last saw it, taken as seen (app/kgSeen.cjs)
//   the three checks of the author's flow — each of ① the graph, ② the story, ③ the slides
//   is made, then checked:
//   start_knowledge_check / record_knowledge_check / get_knowledge_checks — is the graph right
//               and whole? (app/knowledgeChecks.cjs; the runs IN the graph file)
//   start_story_check / record_story_check / get_story_checks — does the route hold for its
//               audience? (app/storyChecks.cjs; the deck's records, `checks.story`)
//   start_slide_check / record_slide_check / get_slide_checks — do the slides carry the
//               story? (app/slideChecks.cjs; the deck's records, `checks.slides`)
// get_story also says where the deck stands on the author's four steps (app/storyFlow.cjs:
// knowledge graph → route → slides → trial and error) and what to do next.
// The bridge passes its helpers in (file access through .mdplink, the renderer relay,
// the editor's text of an open deck), so this file has no state of its own.

const story = require('./story.cjs');
const kgLib = require('./knowledge.cjs');
const review = require('./review.cjs');
const records = require('./deckRecords.cjs');
const kgSeen = require('./kgSeen.cjs');
const { createStoryService, targetKey } = require('./storyService.cjs');
const { createAiService } = require('./aiService.cjs');
const jobsLib = require('./aiJobs.cjs');

const METHODS = new Set([
  'get_story', 'patch_story', 'analyze_story', 'get_knowledge', 'patch_knowledge', 'absorb_deck_files', 'confirm_knowledge_changes',
  'start_knowledge_check', 'record_knowledge_check', 'get_knowledge_checks',
  'start_story_check', 'record_story_check', 'get_story_checks',
  'start_slide_check', 'record_slide_check', 'get_slide_checks',
]);

// The author's four steps (2026-12-20), as get_story says them.
const FLOW_NOTE = 'The way a deck is made (the author\'s four steps), each of the first three made and then CHECKED by an AI: ① build up the KNOWLEDGE GRAPH (get_knowledge / patch_knowledge) and check it (start_knowledge_check: is it right and whole?) → ② draw this deck\'s ROUTE on it: the story sheet and the beats, side paths for what to keep in mind off the route (patch_story; a beat without slides gets an empty slide), and check the story itself, without the slides (start_story_check: does each beat hold for the audience?) → ③ make the SLIDES beat by beat (patch_story setBeatSlides), and check that they carry the story (start_slide_check) → ④ TRIAL AND ERROR with the personas (start_persona_check) and the strategies (start_strategy). `flow` says where this deck stands and what comes next.';

const FORMAT_NOTE = 'A deck\'s STORY is written IN the deck (MDP 1.6; the old `<deck>.flow.md` is retired — get_story says when a deck still has one, and patch_story {ops: [{op: "importFlow"}]} moves it in). On the meta page (slide 0): `<!-- @knowledge path.kg.json[, other.kg.json] -->` = the KNOWLEDGE GRAPHS the deck routes through (relative to the deck\'s folder; `/x` = from the workspace root), and `<!-- @story: … -->` = the story sheet (free Markdown — the scene, the conclusion said first, the deeper point… — with `- ゴール: #id, …` the goals and `- 前提: #id（前回の授業で扱った）, …` what the audience already knows: kept in mind, needs no slide). On a slide: `<!-- @beat: title {id}` + field lines + `-->` = a BEAT of the ROUTE (the one path the talk takes through the knowledge, never branching), from that slide to the slide before the next beat or branch. Its fields: `- 知識: #id, #id（note）, words of this deck` (what it visits, in order — `#id` = a graph node, plain words = something of this deck only), `- 問い:` (the audience\'s question at that point), `- 仕掛け:`, `- 腹落ち:` (what they come to hold), `- つなぎ:` (the question it leaves for the next beat), `- 時間:`, `- 種類:` (free words), and `- 枝: #a → #b（label）` = a dashed SIDE PATH off the route, one per line, its label free words (what it is for — 質疑で聞かれたら, 余談…). `<!-- @branch: title {id}` with `- から: <beat id>`, `- 用途: …`, `- 知識: …` marks slides OFF the route (backup, appendix). English labels work too (knowledge, question, device, insight, link, time, kind, branch; goal, assumes; from, purpose). Write a `-->` inside a value as `--&gt;`. Beats have no numbers to keep: they are counted in order.';

const KG_NOTE = 'A KNOWLEDGE GRAPH is one `.kg.json` file — anywhere in the workspace (a clone of a git repository too: an ordinary folder here, committed and pushed with the person\'s git tool), or in a git repository read through a git link (`<name>.mdpgitrepos`: read only, always its branch\'s newest commit) — what a field knows, shared by every deck that routes through it (the more it holds, the faster decks are made from it). Its format is KJPortal\'s (JSON Graph Format, written in one canonical layout that diffs well — MDP and the portal write the same bytes): {"graph": {"label", "type": "mdp-knowledge", "directed": true, "metadata": {"version": 2, "lang", "description", …, "views": {name: {"settings": {"level", "open"}, "positions": {id: [x, y]}}}}, "nodes": {"<id>": {"label", "metadata": {"kind", "level", "group", "summary", "origin", "tags", "style", "sources", "aliases", "content": [lines], "urls": [pages]}}}, "edges": [{"source", "target", "relation", "metadata": {"line", "head", "origin", "tags", "note"}}]}}. Ids: letters, digits, `_ . -` (never digits only). `kind` and `relation` are free words — name a relation as the graph already does (`relations` lists its names with their usual arrow); what a relation means is what its words say: MDP reads no meaning into any (前提 too — the story check, an AI, reads them). `level`: 1 = the main roads, larger = more detail (the map shows the levels chosen and opens a node to its details). `line` (solid, dashed, dotted, thick) and `head` (end, both, none) are the arrow\'s look only. `origin`: 既存 (known in the field: give its sources) or 独自 (the lab\'s own). `aliases`: ids a node had before — a deck naming one still finds it and is told to rename it. `content` = Markdown + TeX \\( \\): the material slides are made from; `sources` = where it comes from; `urls` = its pages (a Wiki page, a document, a file of a repository), one an element: an https:// URL, `wiki:<page>` or `repo:<namespace>/<name>/<path>` (pages of the service the graph is kept on — KJPortal\'s), or `[name](any of them)` — another form is refused. `group` = the node whose frame it is drawn in; `style` = its look ({color, shape, border}, only what differs from the default). Edit it with patch_knowledge (never write_file: the layout, the relations and views of a renamed id and unknown fields are kept).';

const OPS_NOTE = 'ops (in order, all or nothing): {op:"addBeat", title, id?, kind?, knowledge?:[entries], fields?:{label: value}, sidePaths?:[{path:[entries], label?} or "#a → #b（label）"], slide?:N | after?:beatId|null} (slide = on that slide; else on a NEW slide after that beat\'s slides — after:null = before the first beat; neither = a new slide at the end) · {op:"setBeat", id, title?, kind?, knowledge?, fields?:{label: value, or null to remove}, sidePaths?, newId?} · {op:"removeBeat", id} (a slide it leaves blank goes too) · {op:"setBeatSlide", id, slide} · {op:"setBeatSlides", beat, slides:[markdown, …]} (the beat\'s slides written anew, one Markdown text per slide without `---` and without story marks; the beat\'s mark stays on the first — how slides are made beat by beat) · {op:"moveBeat", id, after: beatId|null} (its slides move with it) · {op:"visit", beat, entry, index?} · {op:"unvisit", beat, key} (key = "#id" or "local:words") · {op:"addSidePath", beat, path:[entries], label?} · {op:"removeSidePath", beat, index} · {op:"addBranch", title, id?, from?, purpose?, knowledge?, slide? | after?} · {op:"setBranch", id, title?, from?, purpose?, knowledge?, fields?} · {op:"removeBranch", id} · {op:"setSheet", text} · {op:"setSheetField", field:"goal"|"assumed", entries} · {op:"setKnowledgeFiles", paths} · {op:"renameRef", from, to} (a graph id renamed: every #from in the deck) · {op:"promote", name, to} (the deck\'s own words → #to, once the graph has it) · {op:"importFlow", replace?} (the retired flow file → beats; a step without slides gets a new slide) · {op:"clearStory"}. An entry = "#id", "#id（note）" or plain words; fields take the labels above or their roles (question, insight, link, device, time). A side path = {path:[entries], label?} or its text "#a → #b（label）"; every other value is text (an object there is refused). Titles and fields: one line, Markdown + TeX \\( \\).';

const KG_OPS_NOTE = 'ops (in order, all or nothing — KJPortal\'s kg_edit operations): {op:"addNode", label, id?, kind?, level?, summary?, content? (text or lines), sources? (text, one per line, or a list), urls? (the same; each an https:// URL, wiki:page, repo:namespace/name/path or [name](any of them) — another form refuses the op), origin?, tags?, group?, style?, links?: [{from | to, relation, line?, head?}], x?, y?} (id from the label when not given; links = relations to existing nodes) · {op:"setNode", id, label?, kind?, level?, summary?, content?, sources?, urls?, origin?, tags?, group?, style?, aliases?} ("" or null clears a field) · {op:"renameId", id, newId} (its relations and views follow; the old id is kept in aliases — decks still find it, and get_story tells them to rename: patch_story renameRef) · {op:"removeNode", id} (its relations go) · {op:"addLink", source, target, relation, line?, head?, origin?, tags?, note?} · {op:"setLink", source, target, relation? (which one, when there are several), newRelation?, newSource?, newTarget?, line?, head?, origin?, tags?, note?} · {op:"removeLink", source, target, relation?} (no relation = every one) · {op:"moveNodes", positions: {id: [x, y] | null}} (in the view the map uses) · {op:"setView", name?, settings?: {level, open}, positions?} · {op:"setGraph", label?, description?, lang?}. addEdge / setEdge / removeEdge = the *Link ones. Every value is text (or a list of texts where said; an object is refused). A relation without a name, or one whose name looks like a variant of one the graph has, comes back as a warning.';

function createStoryTools(h) {
  const { mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, requireDeckPath, activeDeckPath, backupFiles } = h;

  const serviceFor = (baseDir) => createStoryService({
    read: (rel) => mdplink.vfsReadText(vres(baseDir, rel)),
    write: (rel, text) => mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(text, 'utf-8')),
    remove: (rel) => mdplink.vfsRemove(vres(baseDir, rel, 'w')),
    key: (rel) => targetKey(vres(baseDir, rel)),
    // a graph in a git link is read only; the knowledge checks of a graph kept in git (a link's,
    // a clone's) are kept outside its repository
    readOnly: async (rel) => mdplink.readOnlyReasonOf(vres(baseDir, rel)),
    inGit: async (rel) => mdplink.gitRepoOfTarget(vres(baseDir, rel)),
    webUrl: async (rel) => mdplink.webUrlOf(vres(baseDir, rel)),
    checksPlace: (rel) => mdplink.kgChecksPlace(rel, (r) => vres(baseDir, r)),
    gitCommit: async (rel) => mdplink.gitCommitOf(vres(baseDir, rel)),
    // the editor's text when the deck is open (its unsaved edits count)
    deckText: async (deckPath) => {
      const cur = await currentDeckText(baseDir, deckPath);
      return cur && !cur.missing ? cur.text : null;
    },
  });
  const deckPathOf = async (p, baseDir) => (p.path ? requireDeckPath(p.path) : activeDeckPath(baseDir));
  // the story checks' records go through the AI service (the same as the app's)
  const aiFor = (baseDir) => createAiService({
    resolve: (rel, mode) => vres(baseDir, rel, mode),
    vfs: mdplink,
    changed: (paths) => changed(baseDir, paths),
    backup: (paths) => backupFiles(baseDir, paths),
  });
  // the open deck's Story view and the tree hear of it
  const changed = (baseDir, paths) => {
    rly(baseDir, 'aiChanged', { paths }, 5000).catch(() => {});
    rly(baseDir, 'refreshTree', { paths }, 5000).catch(() => {});
  };

  const entryOut = (e) => (e.ref ? `#${e.ref}${e.note ? `（${e.note}）` : ''}${e.known ? ` = ${e.label}` : ' (in no graph)'}` : `${e.name}${e.note ? `（${e.note}）` : ''} (this deck only)`);
  const slidesOut = (x, v) => x.slides.map((s) => { const f = v.slides[s - 1]; return `slide ${s}${f && f.page ? ` (p.${f.page})` : f && f.cover ? ' (cover)' : f && f.hidden ? ' (hidden)' : ''}`; });

  // What an AI needs of the view. `compact` drops the fields (analyze_story, patch_story).
  function forAi(r, compact) {
    const v = r.view;
    return {
      path: r.deck,
      knowledge: r.knowledge.map((k) => (k.ok ? { file: k.written, path: k.path, label: k.label, nodes: k.nodes, edges: k.edges, ...(k.problems && k.problems.length ? { problems: k.problems } : {}) } : { file: k.written, path: k.path, error: k.error })),
      ...(v.sheet ? { sheet: { ...(compact ? {} : { text: v.sheet.text }), goals: v.sheet.goals.map(entryOut), assumed: v.sheet.assumed.map(entryOut) } } : {}),
      beats: v.beats.map((b) => ({
        n: b.n, id: b.id, title: b.title, ...(b.kind ? { kind: b.kind } : {}),
        slides: slidesOut(b, v),
        knowledge: b.knowledge.map(entryOut),
        ...(compact ? {} : { fields: Object.fromEntries(b.fields.map((f) => [f.label, f.value])) }),
        ...(b.sidePaths.length ? { sidePaths: b.sidePaths.map((p) => `${p.path.map((e) => (e.ref ? `#${e.ref}` : e.name)).join(' → ')}${p.label ? `（${p.label}）` : ''}`) } : {}),
        ...(b.skeleton ? { skeleton: 'its slides have nothing but the beat yet' } : {}),
      })),
      ...(v.branches.length ? { branches: v.branches.map((x) => ({ id: x.id, title: x.title, slides: slidesOut(x, v), ...(x.from ? { from: x.from } : {}), ...(x.purpose ? { purpose: x.purpose } : {}), knowledge: x.knowledge.map(entryOut) })) } : {}),
      slidesInNoBeat: v.slides.filter((s) => !s.hidden && !s.cover && !s.beat && !s.branch).map((s) => ({ slide: s.slide, ...(s.page ? { page: s.page } : {}), heading: s.heading })),
      ...(compact ? {} : relationsOut(v)),
      analysis: v.analysis,
    };
  }

  // The graphs' relations among the nodes the story touches (the route, side paths, branches,
  // the sheet's goals and what it assumes), with their names and directions: MDP reads no
  // meaning into them (the author, 2026-12-23) — the story check, an AI, does.
  function relationsOut(v) {
    const touched = new Map(v.map.nodes.filter((n) => n.ref && !n.missing && (n.visits.length || n.sideOf.length || n.assumed || n.goal)).map((n) => [n.key, n]));
    const out = [];
    for (const e of v.map.edges) {
      if (e.type !== 'kg' || !touched.has(e.source) || !touched.has(e.target)) continue;
      const a = touched.get(e.source);
      const b = touched.get(e.target);
      const head = e.head === 'both' ? ' ↔ ' : e.head === 'none' ? ' — ' : ' → ';
      out.push(`#${a.ref}（${a.label}）${head}#${b.ref}（${b.label}）: ${e.relation || '(no name)'}`);
    }
    return out.length ? { relations: out } : {};
  }

  // What changed in the graphs read through a git link since the deck last saw them.
  function knowledgeChangesOut(list) {
    return {
      graphs: list.map((g) => ({
        path: g.path, label: g.label, seen: g.seen.short || g.seen.commit.slice(0, 7), now: g.now.short || g.now.commit.slice(0, 7),
        ...(g.web ? { web: g.web } : {}),
        changes: g.changes.map(kgSeen.changeLine),
      })),
      note: 'These knowledge graphs are read through a git link (read only here; changed in their repository) and have a newer commit than this deck last saw. Listed: the nodes this story names that changed since — removed, a new id, renamed, a new summary or text, another level, relations added or taken away. Look at each beat that visits one (get_knowledge for the node now; its slides) and mend the deck where the change matters (patch_story renameRef for a new id). The person sees the same list at the head of the Story panel and takes it as seen with 「確認した」; once you have dealt with them, confirm_knowledge_changes {path} does the same.',
    };
  }

  // The newest check of each kind, in a few numbers (get_story, check_deck).
  function checksOut(r) {
    const kc = (r.knowledgeChecks || []).map((k) => {
      const v = k.check;
      // a graph read through a git link: checked here too, its findings fixed in a clone of its repository
      const kept = { ...(k.readOnly ? { readOnly: 'read through a git link: its findings are fixed in a clone of its repository and pushed (it does not hold step ① up)' } : {}), ...(k.checksAt ? { checksAt: k.checksAt } : {}) };
      if (!v && k.noChecks) return { graph: k.path, check: `MDP keeps no knowledge check for it: ${k.noChecks}` };
      if (!v) return { graph: k.path, check: 'none yet (start_knowledge_check)', ...kept };
      const m = v.metrics;
      return { graph: k.path, id: v.id, at: v.at, status: v.status, findings: m.findings, open: m.open, major: m.major, ...(v.stale ? { stale: 'the graph changed since' } : {}), ...kept };
    });
    const st = r.storyCheck;
    const sc = r.slideCheck;
    // the beats a check found short, by id (as the deck is now)
    const shortOf = (v, good) => v.beats.filter((b) => v.records[b.id] && v.records[b.id].verdict !== good).map((b) => b.id);
    return {
      ...(kc.length ? { knowledge: kc } : {}),
      story: st ? {
        id: st.id, at: st.at, status: st.status, holds: `${st.metrics.sound} of ${st.metrics.beats} beats`, weak: st.metrics.weak, broken: st.metrics.broken,
        ...(st.metrics.soundShare != null ? { soundShare: st.metrics.soundShare } : {}), shortBeats: shortOf(st, 'sound'),
        ...(st.metrics.sheet ? { sheet: st.metrics.sheet } : {}),
        ...(st.changedBeats.length || st.unchecked.length || st.sheetChanged ? { notCovered: { changedBeats: st.changedBeats, unchecked: st.unchecked, ...(st.sheetChanged ? { sheetChanged: true } : {}) } } : {}),
      } : 'none yet (start_story_check)',
      slides: sc ? {
        id: sc.id, at: sc.at, status: sc.status, carried: `${sc.metrics.met} of ${sc.metrics.beats} beats`, partly: sc.metrics.partly, unmet: sc.metrics.unmet,
        ...(sc.metrics.metShare != null ? { metShare: sc.metrics.metShare } : {}), shortBeats: shortOf(sc, 'met'),
        ...(sc.changedBeats.length || sc.unchecked.length ? { notCovered: { changedBeats: sc.changedBeats, unchecked: sc.unchecked } } : {}),
      } : 'none yet (start_slide_check)',
      note: 'get_knowledge_checks / get_story_checks / get_slide_checks have every finding and verdict.',
    };
  }
  // who ran a check: the job's runner when it is one of this workspace's jobs
  const byOf = (baseDir, jobId) => {
    if (!jobId) return 'ai-client';
    try { if (jobsLib.sharedStore().get(wsKeyOf(baseDir), jobId).runner === 'claude-p') return 'claude-p'; } catch { /* not a job of this workspace */ }
    return 'ai-client';
  };
  // the graphs a check names: one .kg.json, or those of a deck (default: the active deck)
  async function graphsFor(baseDir, p, svc) {
    const target = String(p.path || p.graph || '').replace(/\\/g, '/');
    if (target && kgLib.KG_RE.test(target)) return { deck: p.deck ? requireDeckPath(p.deck) : null, graphs: [{ path: target }], goals: [] };
    const deckPath = target ? requireDeckPath(target) : await activeDeckPath(baseDir);
    const r = await svc.view(deckPath, { legacy: false });
    const goals = r.view.sheet ? r.view.sheet.goals.filter((e) => e.ref).map((e) => ({ ref: e.ref, kg: e.kg })) : [];
    return { deck: deckPath, graphs: r.knowledge.map((k) => ({ path: k.path, written: k.written, ok: k.ok, error: k.error })), goals };
  }

  // the deck's story computed and written back: the editor's unsaved text when the deck
  // is open (save_deck writes it), else the file (its BOM / line endings, a backup)
  async function writeStory(baseDir, deckPath, ops) {
    return withDeckLock(`${wsKeyOf(baseDir)}\u0000${deckPath}`, async () => {
      const cur = await currentDeckText(baseDir, deckPath);
      if (cur.missing) throw new Error(`No deck "${deckPath}".`);
      assertUtf8Writable(cur, deckPath);
      const r = await serviceFor(baseDir).apply(deckPath, ops, { deckText: cur.text });
      if (!r.changed) return { r, res: null, cur };
      const res = await writeDeckBack(baseDir, deckPath, r.text, cur.open, cur);
      changed(baseDir, [deckPath]);
      return { r, res, cur };
    });
  }

  async function handle(method, p, baseDir) {
    const svc = serviceFor(baseDir);
    switch (method) {
      case 'get_story': {
        const deckPath = await deckPathOf(p, baseDir);
        const r = await svc.view(deckPath);
        const v = r.view;
        const empty = !v.sheet && !v.beats.length && !v.branches.length;
        const out = forAi(r, false);
        if (r.legacyFlow) {
          out.legacyFlow = {
            path: r.legacyFlow.path, steps: r.legacyFlow.steps,
            note: `This deck's story is still in its old flow file (MDP 1.6 keeps the story IN the deck). Move it in with patch_story {"path": ${JSON.stringify(deckPath)}, "ops": [{"op": "importFlow"}]}: every step becomes a @beat on its first slide (a step without slides gets a new, empty slide), steps off the main line become @branch, the text around the steps becomes the @story sheet; the flow file is then moved into .mdp/mcp-backups.`,
          };
        }
        if (empty && !r.legacyFlow) out.note = `No story yet. ${FORMAT_NOTE} Build it with patch_story — first {op:"setKnowledgeFiles"} (a graph the folder already has: list_files {glob: "**/*.kg.json"}; or make one with patch_knowledge {create: true}), the sheet with its goals, then {op:"addBeat"} per beat. The folder's skills and paradigms say what a good story is.`;
        else out.note = `${FORMAT_NOTE} Edit with patch_story; the graphs with patch_knowledge (get_knowledge reads one). The analysis is the list the person sees in the Story panel.`;
        out.flow = { ...r.flow, note: FLOW_NOTE };
        out.checks = checksOut(r);
        if (r.kgChanges && r.kgChanges.length) out.knowledgeChanges = knowledgeChangesOut(r.kgChanges);
        return out;
      }

      case 'confirm_knowledge_changes': {
        const deckPath = await deckPathOf(p, baseDir);
        const res = await svc.kgSeenConfirm(deckPath, p.graph || null);
        changed(baseDir, [deckPath]);
        return { ...res, note: 'Recorded: get_story and the Story panel list only what changes after these commits.' };
      }

      case 'analyze_story': {
        const deckPath = await deckPathOf(p, baseDir);
        const r = await svc.view(deckPath, { legacy: false });
        const a = forAi(r, true);
        return {
          path: deckPath, summary: r.view.analysis.summary, findings: r.view.analysis.findings, slidesInNoBeat: a.slidesInNoBeat,
          route: r.view.beats.map((b) => `${b.n}. ${b.title}${b.explicitId ? ` {${b.id}}` : ''} — ${b.knowledge.map((e) => (e.ref ? `#${e.ref}` : e.name)).join(', ') || '(visits nothing)'}`),
          note: 'Findings: error = broken (an id no graph has, a graph that cannot be read, an error in a graph\'s file); warn = the audience will feel it (a goal never reached, beats in a row with no question, a slide in no beat, an id renamed in its graph); info = worth a look. What a node needs before it is not checked here — a relation means what its words say: the story check (start_story_check) reads the relations get_story lists. No score: judge with the folder\'s skills.',
        };
      }

      case 'patch_story': {
        const deckPath = requireDeckPath(p.path);
        if (p.retireFlow === true && !p.ops) {
          const done = await svc.retireFlow(deckPath);
          if (done.retired) changed(baseDir, [deckPath, done.flow]);
          return done;
        }
        const ops = Array.isArray(p.ops) ? p.ops : (p.ops && typeof p.ops === 'object' ? [p.ops] : null);
        if (!ops || !ops.length) throw new Error(`Give "ops": a list of edit operations. ${OPS_NOTE}`);
        const { r, res, cur } = await writeStory(baseDir, deckPath, ops);
        const a = forAi({ ...r, deck: deckPath }, true);
        const out = {
          path: deckPath, changed: r.changed, ...(r.created.length ? { created: r.created } : {}), ...(r.report ? { imported: r.report } : {}), ...(r.written ? { written: r.written } : {}),
          ...(res || {}),
          beats: a.beats, summary: r.view.analysis.summary,
          findings: r.view.analysis.findings.filter((f) => f.level !== 'info'),
        };
        // a flow moved in: the file goes to the backups once the deck on disk holds the story
        if (r.changed && ops.some((o) => o && o.op === 'importFlow')) {
          if (cur.open) out.flowFile = `kept until the deck is saved: call save_deck, then patch_story {"path": ${JSON.stringify(deckPath)}, "retireFlow": true} (it moves ${review.flowPathFor(deckPath)} into .mdp/mcp-backups).`;
          else {
            const done = await svc.retireFlow(deckPath).catch((e) => ({ retired: false, error: e.message }));
            out.flowFile = done.retired ? `moved to ${done.movedTo}` : `kept (${done.error || done.note})`;
            if (done.retired) changed(baseDir, [done.flow]);
          }
        }
        return out;
      }

      case 'get_knowledge': {
        if (p.path) {
          const r = await svc.kgView(p.path);
          if (!r.exists) return { path: r.path, exists: false, note: `No such graph. Make it with patch_knowledge {"path": ${JSON.stringify(r.path)}, "create": true, "label": "…", "ops": [{"op": "addNode", …}]}. ${KG_NOTE}` };
          const v = r.view;
          const full = p.content === true;
          const arrow = (e) => (e.line !== 'solid' || e.head !== 'end' ? ` [${e.line}${e.head !== 'end' ? `, head ${e.head}` : ''}]` : '');
          const more = (e) => {
            const xs = [e.origin ? `origin ${e.origin}` : '', e.tags && e.tags.length ? `tags ${e.tags.join(', ')}` : ''].filter(Boolean);
            return xs.length ? ` {${xs.join('; ')}}` : '';
          };
          return {
            path: v.path, label: v.label, ...(v.description ? { description: v.description } : {}), ...(v.lang ? { lang: v.lang } : {}),
            ...(v.readOnly ? { readOnly: v.readOnly } : {}), ...(v.inGit ? { inGit: v.inGit } : {}), ...(v.web ? { web: v.web } : {}),
            levels: v.levels,
            nodes: v.nodes.map((n) => ({
              id: n.id, label: n.label, ...(n.kind ? { kind: n.kind } : {}), ...(n.level > 1 ? { level: n.level } : {}), ...(n.summary ? { summary: n.summary } : {}),
              ...(n.content ? { content: full ? n.content : (n.content.length > 160 ? `${n.content.slice(0, 160)}… (content: true for all)` : n.content) } : {}),
              ...(n.sources ? { sources: n.sources } : {}), ...(n.urls ? { urls: n.urls } : {}), ...(n.origin ? { origin: n.origin } : {}), ...(n.tags ? { tags: n.tags } : {}),
              ...(n.group ? { group: n.group } : {}), ...(n.style ? { style: n.style } : {}), ...(n.aliases ? { aliases: n.aliases } : {}),
            })),
            edges: v.edges.map((e) => `${e.source} → ${e.target}${e.relation ? `（${e.relation}）` : '（no name）'}${arrow(e)}${more(e)}${e.note ? ` — ${e.note}` : ''}`),
            relations: v.relations.map((x) => `${x.name} ×${x.count}${x.line !== 'solid' || x.head !== 'end' ? ` [${x.line}, head ${x.head}]` : ''}`),
            ...(v.views.length ? { views: v.views, view: v.view } : {}),
            ...(v.problems && v.problems.length ? { problems: v.problems } : {}),
            ...(v.layout ? { layout: `Not in the canonical layout (${v.layout.join(', ')}) — MDP's next edit rewrites it so.` } : {}),
            analysis: v.analysis,
            note: `${KG_NOTE} ${v.readOnly
              ? `This graph is read only here (${v.readOnly}): it is changed in a clone of its repository (an ordinary folder of the workspace, edited with patch_knowledge there) and pushed with the person's git tool — or on its host${v.web ? ` (${v.web})` : ''}; the link then shows the new commit.`
              : `Edit with patch_knowledge.${v.inGit ? ` It is kept in git (${v.inGit}): the person commits and pushes the change with their git tool.` : ''}`}`,
          };
        }
        const deckPath = await deckPathOf({ path: p.deck }, baseDir);
        const r = await svc.view(deckPath, { legacy: false });
        return {
          deck: deckPath,
          knowledge: r.knowledge,
          note: r.knowledge.length ? 'Read one with get_knowledge {path}.' : `The deck names no graph (\`<!-- @knowledge … -->\` on its meta page; patch_story {op:"setKnowledgeFiles"}). Graphs in the workspace: list_files {"glob": "**/*.kg.json"}. ${KG_NOTE}`,
        };
      }

      case 'patch_knowledge': {
        const ops = Array.isArray(p.ops) ? p.ops : (p.ops && typeof p.ops === 'object' ? [p.ops] : []);
        if (!ops.length && !p.create) throw new Error(`Give "ops". ${KG_OPS_NOTE}`);
        const r = await svc.kgApply(p.path, ops, {
          create: !!p.create, label: p.label, lang: p.lang, expect: p.expect,
          // the previous version kept in .mdp/mcp-backups (an AI's edit can be undone by hand)
          beforeWrite: async (path) => { await backupFiles(baseDir, [path]).catch(() => []); },
        });
        if (r.conflict) return { path: r.path, conflict: true, note: 'The file changed since "expect" — read it again (get_knowledge) and retry.' };
        if (r.changed) changed(baseDir, [r.path]);
        return {
          path: r.path, changed: r.changed, ...(r.created ? { createdFile: true } : {}),
          ...(r.ids.length ? { created: r.ids } : {}),
          ...(r.renamed.length ? { renamed: r.renamed, renameNote: 'The old ids are kept as aliases: decks that name them still find the nodes, and get_story asks to rename them (patch_story {op:"renameRef", from, to}).' } : {}),
          ...(r.warnings ? { warnings: r.warnings } : {}), ...(r.notes ? { notes: r.notes } : {}), ...(r.rewritten ? { rewritten: r.rewritten } : {}),
          nodes: r.view.nodes.length, edges: r.view.edges.length,
          findings: r.view.analysis.filter((f) => f.level !== 'info'),
          ...(r.changed && !r.created ? { backup: `.mdp/mcp-backups/${r.path.replace(/[\\/]/g, '__')}.bak` } : {}),
        };
      }

      case 'absorb_deck_files': {
        // the folder's side files (or one deck's), found by walking it; links are not entered
        const root = String(p.path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        if (root.includes('..')) throw new Error('"path" must not contain "..".');
        const dry = p.dryRun === true;
        const found = [];
        const flows = [];
        const decks = new Set();
        let listed = 0;
        const walk = async (rel, depth) => {
          if (depth > 14 || listed > 20000) return;
          let list;
          try { list = await mdplink.vfsList(vres(baseDir, rel)); } catch { return; }
          for (const e of list) {
            listed++;
            const sub = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDir) {
              if (/^(\.git|node_modules|\.mdp)$/.test(e.name) || /\.mdplink$/i.test(e.name)) continue;
              await walk(sub, depth + 1);
            } else if (records.sideOfPath(sub)) found.push(sub);
            else if (/\.flow\.md$/i.test(sub)) flows.push(sub);
            else if (/\.slide\.md$/i.test(sub)) decks.add(sub);
          }
        };
        if (/\.slide\.md$/i.test(root)) {
          const base = root.replace(/\.md$/i, '');
          for (const k of records.KINDS) found.push(`${base}.${k}.json`);
          flows.push(review.flowPathFor(root));
          decks.add(root);
        } else await walk(root, 0);
        const absorbed = [];
        const orphans = [];
        const failed = [];
        for (const rel of found) {
          // a side file really on disk (the deck's own records are virtual files too)
          const onDisk = await mdplink.vfsReadBufferRaw(vres(baseDir, rel)).then(() => true, () => false);
          if (!onDisk) continue;
          const side = records.sideOfPath(rel);
          if (!decks.has(side.deck)) {
            const deckThere = await mdplink.vfsReadBufferRaw(vres(baseDir, side.deck)).then(() => true, () => false);
            if (!deckThere) { orphans.push(rel); continue; }
          }
          if (dry) { absorbed.push(rel); continue; }
          try {
            const ok = await mdplink.vfsAbsorbSide(vres(baseDir, rel, 'w'));
            (ok ? absorbed : failed).push(ok ? rel : `${rel}: not valid JSON, or the deck's records block cannot be read — kept`);
          } catch (e) { failed.push(`${rel}: ${String(e.message || e).slice(0, 120)}`); }
        }
        const flowOut = [];
        for (const fp of flows) {
          const deckRel = fp.replace(/\.flow\.md$/i, '.slide.md');
          if (!decks.has(deckRel)) continue;
          let flowText = null;
          try { flowText = String(await mdplink.vfsReadText(vres(baseDir, fp))); } catch { continue; }
          if (!p.flows) { flowOut.push({ flow: fp, deck: deckRel, action: 'kept (pass flows: true to move it into the deck)' }); continue; }
          if (dry) { flowOut.push({ flow: fp, deck: deckRel, action: 'would be moved into the deck' }); continue; }
          try {
            const view = await svc.view(deckRel, { legacy: false });
            if (view.view.sheet || view.view.beats.length || view.view.branches.length) { flowOut.push({ flow: fp, deck: deckRel, action: 'kept: the deck already has a story' }); continue; }
            const { r, cur } = await writeStory(baseDir, deckRel, [{ op: 'importFlow', flowText }]);
            if (cur.open) flowOut.push({ flow: fp, deck: deckRel, action: 'moved into the open deck (unsaved): save_deck, then patch_story {retireFlow: true}', ...(r.report ? { imported: r.report } : {}) });
            else {
              const done = await svc.retireFlow(deckRel).catch((e) => ({ retired: false, error: e.message }));
              flowOut.push({ flow: fp, deck: deckRel, action: done.retired ? `moved into the deck; the file kept at ${done.movedTo}` : `moved into the deck; the file kept (${done.error || done.note})`, ...(r.report ? { imported: r.report } : {}) });
            }
          } catch (e) { flowOut.push({ flow: fp, deck: deckRel, action: `failed: ${String(e.message || e).slice(0, 160)}` }); }
        }
        if (!dry && (absorbed.length || flowOut.length)) changed(baseDir, [...absorbed, ...flowOut.map((f) => f.flow)]);
        return {
          path: root || '(workspace)', dryRun: dry,
          [dry ? 'wouldAbsorb' : 'absorbed']: absorbed,
          ...(failed.length ? { failed } : {}),
          ...(orphans.length ? { withoutDeck: orphans } : {}),
          ...(flowOut.length ? { flows: flowOut } : {}),
          note: 'A deck keeps its review, rehearsals and AI records in a hidden block at its end (`<!-- @mdp-records … -->`; MDP reads and writes it, the slides never show it). An MDP older than 1.6 shows that block as text at the end of the deck and still writes the old side files — MDP 1.6 takes those in again when it reads the deck.',
        };
      }
      // ---- ① is the graph right and whole? (app/knowledgeChecks.cjs; the runs in the graph) -----
      case 'start_knowledge_check': {
        const { deck, graphs, goals } = await graphsFor(baseDir, p, svc);
        if (!graphs.length) throw new Error(`The deck ${deck} names no knowledge graph (<!-- @knowledge … --> on its meta page; patch_story setKnowledgeFiles). Graphs in the workspace: list_files {"glob": "**/*.kg.json"}; or give one graph as path.`);
        const by = byOf(baseDir, p.job);
        const runs = [];
        let procedure = null;
        for (const g of graphs) {
          if (g.ok === false) { runs.push({ graph: g.path, error: `cannot be read (${g.error || 'unreadable'}) — fix it first` }); continue; }
          try {
            const r = await svc.kgCheckStart(g.path, { by, job: p.job ? String(p.job) : null, lang: p.lang, deck, goals: goals.filter((x) => !x.kg || x.kg === g.path).map((x) => x.ref) });
            procedure = r.procedure;
            runs.push({
              graph: g.path, run: r.run, label: r.graph.label, nodes: r.graph.nodes, edges: r.graph.edges, ...(r.goals ? { goals: r.goals } : {}),
              ...(r.checksAt ? { checksAt: r.checksAt } : {}), ...(r.readOnly ? { readOnly: r.readOnly } : {}),
            });
            changed(baseDir, [g.path, ...(r.checksAt ? [r.checksAt] : [])]);
          } catch (e) {
            runs.push({ graph: g.path, error: String(e.message || e) });
          }
        }
        const started = runs.filter((x) => x.run);
        const apart = started.filter((x) => x.checksAt);
        const readOnly = started.filter((x) => x.readOnly);
        return {
          ...(deck ? { deck } : {}), runs, ...(procedure ? { procedure } : {}),
          note: (started.length
            ? `Check each graph in turn: get_knowledge {path: <graph>, content: true}, then record_knowledge_check {path: <graph>, run: <its id>, findings: [...]} as you go and end it with overall and done: true. Runs: ${started.map((x) => `${x.graph} → ${x.run.id}`).join('; ')}.`
            : 'No graph could be checked by MDP (see runs).')
            + (apart.length ? ` Kept in git, so MDP keeps the checks outside the repository (checksAt) — a check is not knowledge and never goes into its history: ${apart.map((x) => x.graph).join(', ')}.` : '')
            + (readOnly.length ? ` Read through a git link (read only here): ${readOnly.map((x) => x.graph).join(', ')} — record each finding with its operations as usual (they say what to change), but they cannot be applied here: the person makes the change in a clone of the repository and pushes it.` : ''),
        };
      }
      case 'record_knowledge_check': {
        const path = String(p.path || p.graph || '').replace(/\\/g, '/');
        if (!kgLib.KG_RE.test(path)) throw new Error('Give the graph\'s path (.kg.json) — the check lives in the graph — and its `run`.');
        if (!p.run) throw new Error('Give the check\'s `run` id (start_knowledge_check returned it).');
        const applying = p.apply != null && !(Array.isArray(p.apply) && !p.apply.length);
        let backedUp = null;
        const r = await svc.kgCheckRecord(path, p.run, { findings: p.findings, decisions: p.decisions, overall: p.overall, done: !!p.done, apply: p.apply }, {
          by: 'ai',
          // a graph changed by applied operations: the previous version kept in .mdp/mcp-backups
          beforeWrite: applying ? async (x) => { backedUp = (await backupFiles(baseDir, [x]).catch(() => []))[0] || null; } : null,
        });
        changed(baseDir, [path, ...(r.checksAt ? [r.checksAt] : [])]);
        return {
          ...r,
          ...(r.errors ? { note: 'Some entries were not recorded (errors): fix them and record those again.' } : r.runStatus !== 'done' ? { note: 'Go on, and end with overall and done: true.' } : {}),
          ...(backedUp ? { backup: backedUp } : {}),
        };
      }
      case 'get_knowledge_checks': {
        const target = String(p.path || '').replace(/\\/g, '/');
        if (target && kgLib.KG_RE.test(target)) {
          const v = await svc.kgChecks(target, p.run);
          return {
            ...v,
            note: 'Findings: kind (content, missing, relation, granularity, duplicate, source, notation), severity, status (open / applied / dismissed — the person decides in the Story panel), changed = a node it names changed since. record_knowledge_check {path, run, apply: [n]} applies a finding\'s operations; {decisions: [{finding, status, note}]} records a decision. A new check: start_knowledge_check.',
          };
        }
        const { deck, graphs } = await graphsFor(baseDir, { path: target }, svc);
        const out = [];
        for (const g of graphs) {
          if (g.ok === false) { out.push({ graph: g.path, error: g.error || 'unreadable' }); continue; }
          try {
            const v = await svc.kgChecks(g.path);
            const c = v.check;
            out.push({
              graph: g.path, label: v.label, runs: v.runs,
              latest: c ? {
                id: c.id, at: c.at, status: c.status, metrics: c.metrics, ...(c.stale ? { stale: true } : {}),
                open: c.findings.filter((x) => x.status === 'open').map((x) => ({ finding: x.i, kind: x.kind, severity: x.severity, line: x.line, ...(x.nodes ? { nodes: x.nodes.map((id) => `#${id}`) } : {}), ...(x.suggestion ? { suggestion: x.suggestion } : {}), ...(x.ops ? { ops: true } : {}), ...(x.changed ? { changed: true } : {}) })),
                ...(c.overall ? { overall: c.overall.line } : {}),
              } : null,
            });
          } catch (e) { out.push({ graph: g.path, error: String(e.message || e) }); }
        }
        return { deck, graphs: out, note: 'get_knowledge_checks {path: <graph>, run} has every finding in full (detail, ops).' };
      }

      // ---- ② does the route hold? (app/storyChecks.cjs) and ③ do the slides carry it?
      // (app/slideChecks.cjs) — both in the deck's records ------------------------------------------
      case 'start_story_check':
      case 'start_slide_check': {
        const story2 = method === 'start_story_check';
        const deckPath = await deckPathOf(p, baseDir);
        const cur = await currentDeckText(baseDir, deckPath);
        if (cur.missing) throw new Error(`No deck at ${deckPath}.`);
        const r = await aiFor(baseDir).compute({
          area: story2 ? 'storyChecks' : 'slideChecks', op: 'start', deck: deckPath, text: cur.text, beats: p.beats, onlyChanged: !!p.onlyChanged,
          job: p.job ? String(p.job) : null, by: byOf(baseDir, p.job), lang: p.lang || undefined,
        });
        const toRead = r.beats.filter((b) => !b.skeleton && !b.carried && !b.skipped).length;
        return {
          path: deckPath, ...r,
          note: story2
            ? `Walk the route in order (${toRead} beat${toRead === 1 ? '' : 's'} to judge${r.sheet && /judge/.test(r.sheet) ? ', and the sheet' : ''}), record with record_story_check {path, run: "${r.run.id}", beats: [...], sheet} every few beats, end with overall (line, retelling) and done: true. get_story_checks {path, run} gives the numbers.`
            : `Read the beats in order (${toRead} to read), record with record_slide_check {path, run: "${r.run.id}", beats: [...]} every few beats, end with overall and done: true. get_slide_checks {path, run} gives the numbers.`,
        };
      }
      case 'record_story_check':
      case 'record_slide_check': {
        const story2 = method === 'record_story_check';
        const deckPath = await deckPathOf(p, baseDir);
        if (!p.run) throw new Error(`Give the check's \`run\` id (${story2 ? 'start_story_check' : 'start_slide_check'} returned it).`);
        const r = await aiFor(baseDir).compute({ area: story2 ? 'storyChecks' : 'slideChecks', op: 'record', deck: deckPath, run: p.run, beats: p.beats, sheet: p.sheet, overall: p.overall, done: !!p.done });
        return {
          path: deckPath, ...r,
          ...(r.errors ? { note: 'Some entries were not recorded (errors): fix them and record those again.' } : (r.missing && r.missing.length) || r.sheetLeft ? (r.runStatus !== 'done' ? { note: `Still to record: ${[...(r.missing || []).map((x) => `beat ${x}`), ...(r.sheetLeft ? ['the sheet'] : [])].join(', ')}; end with overall and done: true.` } : {}) : {}),
        };
      }
      case 'get_story_checks':
      case 'get_slide_checks': {
        const story2 = method === 'get_story_checks';
        const area = story2 ? 'storyChecks' : 'slideChecks';
        const deckPath = await deckPathOf(p, baseDir);
        const cur = await currentDeckText(baseDir, deckPath);
        const text = cur.missing ? '' : cur.text;
        const svc2 = aiFor(baseDir);
        if (p.run) {
          const v = await svc2.compute({ area, op: 'get', deck: deckPath, text, run: p.run });
          return { path: deckPath, ...v, ...(v.stale ? { staleNote: story2 ? 'The story changed after this check: the beats in changedBeats were judged in an older form.' : 'The deck changed after this check: the beats in changedBeats were read in an older form.' } : {}) };
        }
        const l = await svc2.compute({ area, op: 'list', deck: deckPath, text });
        const v = l.latest;
        const good = story2 ? 'sound' : 'met';
        return {
          path: deckPath, runs: l.runs,
          latest: v ? {
            id: v.id, at: v.at, status: v.status, metrics: { ...v.metrics, perBeat: undefined },
            ...(story2 && v.sheet ? { sheet: v.sheet } : {}),
            short: v.beats.filter((b) => v.records[b.id] && v.records[b.id].verdict !== good).map((b) => {
              const rec = v.records[b.id];
              const loc = v.located.find((x) => x.id === b.id) || {};
              return {
                beat: b.id, n: loc.n || b.n, title: b.title,
                ...(loc.now ? (story2 ? {} : { slides: loc.from === loc.to ? [loc.from] : [loc.from, loc.to] }) : { gone: true }),
                verdict: rec.verdict, line: rec.line,
                ...(rec.issues ? { issues: rec.issues } : {}), ...(rec.missing ? { missing: rec.missing } : {}), ...(rec.drift ? { drift: rec.drift } : {}),
                ...(rec.suggestion ? { suggestion: rec.suggestion } : {}),
              };
            }),
            ...(v.overall ? { overall: v.overall.line, ...(v.overall.retelling ? { retelling: v.overall.retelling } : {}) } : {}),
            ...(v.stale ? { stale: true } : {}),
            ...(v.changedBeats.length ? { changedBeats: v.changedBeats } : {}),
            ...(v.unchecked.length ? { unchecked: v.unchecked } : {}),
          } : null,
          ...(l.problem ? { problem: l.problem } : {}),
          note: story2
            ? 'A story check walks the route as its audience, without the slides: per beat sound (it holds) / weak (the audience will stumble) / broken (the chain breaks), with its issues and a suggestion; the sheet too (goals reached, what is assumed). A new check: start_story_check (onlyChanged: true judges only the beats changed since).'
            : 'A slide check reads each beat\'s slides against what the beat says (the knowledge it visits, the question, the device, the insight, the link): met = carried, partly, unmet (a beat without slides is unmet). A new check: start_slide_check (onlyChanged: true reads only the beats changed since).',
        };
      }
      default:
        throw new Error(`storyTools: ${method}?`);
    }
  }

  // For check_deck: the newest check of each kind in a few numbers (null when the deck has
  // no story and no check).
  async function storyCheckReview(baseDir, deckPath, text) {
    const r = await serviceFor(baseDir).view(deckPath, { deckText: text, legacy: false });
    if (!r.storyCheck && !r.slideCheck && !(r.knowledgeChecks || []).some((k) => k.check)) return null;
    const c = checksOut(r);
    delete c.note;
    return c;
  }

  return { handles: (m) => METHODS.has(m), handle, storyCheckReview, OPS_NOTE, FORMAT_NOTE, KG_NOTE, KG_OPS_NOTE, FLOW_NOTE };
}

module.exports = { createStoryTools, METHODS, FORMAT_NOTE, KG_NOTE, OPS_NOTE, KG_OPS_NOTE, FLOW_NOTE };
