// The MCP tools of a deck's story (app/story.cjs) and of knowledge graphs
// (app/knowledge.cjs), through the same service as the app (app/storyService.cjs):
//   get_story — the deck's story: the graphs it routes through, the sheet (goals, what
//               is assumed known, the author's notes), the steps (numbered, one node each,
//               their slides), side paths, branches, the slides on no step, the analysis
//   patch_story — edit it by operations (written into the deck: the editor's unsaved
//               text when the deck is open, else the file)
//   analyze_story — only the analysis — the same findings the person sees
//   get_knowledge / patch_knowledge — a knowledge graph (.kg.json, anywhere)
//   absorb_deck_files — move a folder's per-deck side files (review, rehearsals, AI
//               records, and on request retired flow files) into their decks
//   confirm_knowledge_changes — what get_story lists as changed in a graph read through a
//               git link since the deck last saw it, taken as seen (app/kgSeen.cjs)
//   the checks of the author's flow — each of the graph, the tags, the route, the plan and
//   the slides is made, then checked:
//   start_knowledge_check / record_knowledge_check / get_knowledge_checks — is the graph right
//               and whole? (app/knowledgeChecks.cjs; the runs IN the graph file)
//   start_tag_check / record_tag_check / get_tag_checks — are the tags right for the audience
//               (and the lectures before)? (app/tagChecks.cjs; the deck's records, `checks.tags`)
//   start_story_check / record_story_check / get_story_checks — does the route hold for its
//               audience? (app/storyChecks.cjs; the deck's records, `checks.story`)
//   start_plan_check / record_plan_check / get_plan_checks — does the slide plan fit the
//               audience and the time? (app/planChecks.cjs; the deck's records, `checks.plan`)
//   start_slide_check / record_slide_check / get_slide_checks — do the slides carry the
//               story? (app/slideChecks.cjs; the deck's records, `checks.slides`)
// get_story also says where the deck stands on the author's flow (app/storyFlow.cjs:
// knowledge graph → tags → route → plan → slides → trial and error) and what to do next.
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
  'start_tag_check', 'record_tag_check', 'get_tag_checks',
  'start_plan_check', 'record_plan_check', 'get_plan_checks',
]);

// The author's flow (2026-12-20; the tags and the plan 2026-12-25), as get_story says it.
const FLOW_NOTE = 'The way a deck is made (the author\'s flow), each stage made and then CHECKED by an AI: the KNOWLEDGE GRAPH (get_knowledge / patch_knowledge; start_knowledge_check: is it right and whole?) → the TAGS: what this deck does with each node — ゴール (where it arrives), 含める (taught here), おさらい (known, recalled briefly), 既知 (assumed known) — (patch_story tag; start_tag_check: is each tag right for this audience, given what the lectures before covered — `earlier`?) → the ROUTE: the story sheet and the STEPS — one node each, in the order the talk visits them —, side paths for what to keep in mind off the route (patch_story addStep; start_story_check: does each step hold for the audience, without the slides?) → the SLIDE PLAN: per step how carefully, how many slides, minutes, what is added (patch_story setPlan; start_plan_check: does it fit the audience and the budget?) → the SLIDES step by step, as planned (patch_story setStepSlides; start_slide_check: do they carry the story?) → TRIAL AND ERROR with the personas (start_persona_check) and the strategies (start_strategy). A deck may go without a route (setDeckPlan {route: false}: tags only — its slides are checked against the tags). `flow` says where this deck stands and what comes next.';

const FORMAT_NOTE = 'A deck\'s STORY is written IN the deck (the old `<deck>.flow.md` is retired — get_story says when a deck still has one, and patch_story {ops: [{op: "importFlow"}]} moves it in). On the meta page (slide 0): `<!-- @knowledge path.kg.json[, other.kg.json] -->` = the KNOWLEDGE GRAPHS the deck routes through (relative to the deck\'s folder; `/x` = from the workspace root), and `<!-- @story: … -->` = the story sheet (free Markdown — the scene, the audience\'s questions along the way, what should land, the conclusion said first, the deeper point…). The TAGS, also on the meta page, say what this deck does with each node: `<!-- @tag ゴール: #id -->` (where the talk arrives), `<!-- @tag 含める: #a, #b -->` (taught here), `<!-- @tag おさらい: #id -->` (known already, recalled briefly), `<!-- @tag 既知: #id（前回の授業） -->` (assumed known: kept in mind, needs no slide; 前提 is the same), and kinds of the deck\'s own with their meaning in brackets (`<!-- @tag 発展（時間があれば触れる）: #x -->`); English: goal, include, review, known. A node may carry several tags (ゴール and 含める go together); a note in brackets after a node says how (`#var（前回の授業）`). The sheet\'s `- ゴール:` / `- 前提:` lines of before are read as tags, and the first tag operation moves them into @tag lines. What is known to the audience depends on the lectures before: get_story → `earlier` says what the decks before this one in its folder did with each node. The PLAN: `<!-- @plan 60 分 -->` on the meta page = the deck\'s budget (`道筋なし` / `no route` there = this deck has no route: its slides follow the tags alone); on a step\'s slide, right after its @step, `<!-- @plan 丁寧，3 枚，8 分` with `- 演習: 標準誤差を手で計算する（2 分）` lines and `-->` = the step\'s plan: how carefully its node is explained (軽く / ふつう / 丁寧; light / normal / careful), how many slides it takes in all (0 = it shares a slide), its minutes, what is added (演習, 補足, 小テスト, 予想 … — free words, minutes in brackets). A step without a plan takes the depth its tags suggest (ゴール → 丁寧, 含める → ふつう, おさらい / 既知 → 軽く). On a slide: `<!-- @step: #id -->` = a STEP of the ROUTE (the one path the talk takes through the knowledge, never branching): ONE node — `#id` (a graph node), `#id（note）`, or plain words (a point of this deck only, drawn in a dotted box) —, from that slide to the slide before the next step or branch. Steps are numbered in the deck\'s order (several on one slide: in the order written; nothing to keep up); a node visited twice has two numbers (the key of its second step is "#id~2"). A step carries no fields: the audience\'s question, the insight, the time … go into the story sheet and the script. Its only lines: `- 枝: #a → #b（label）` = a dashed SIDE PATH off the route from its node, one per line, its label free words (what it is for — 質疑で聞かれたら, 余談…). `<!-- @branch: title {id}` with `- から: #id` (the step it goes off from: its node, or its number), `- 用途: …`, `- 知識: …` marks slides OFF the route (backup, appendix). English labels work too (branch; goal, assumes; from, purpose, knowledge). Write a `-->` inside a value as `--&gt;`. The form of MDP ≤ 1.6 (`<!-- @beat: title` with `- 知識:` naming several nodes and the fields 問い / 仕掛け / 腹落ち / つなぎ / 時間) is still read, as steps; convert it with patch_story {op: "convertBeats"} (each beat → one @step per node where it was, its fields into the story sheet).';

const KG_NOTE = 'A KNOWLEDGE GRAPH is one `.kg.json` file — anywhere in the workspace (a clone of a git repository too: an ordinary folder here, committed and pushed with the person\'s git tool), or in a git repository read through a git link (`<name>.mdpgitrepos`: read only, always its branch\'s newest commit) — what a field knows, shared by every deck that routes through it (the more it holds, the faster decks are made from it). Its format is KJPortal\'s (JSON Graph Format, written in one canonical layout that diffs well — MDP and the portal write the same bytes): {"graph": {"label", "type": "mdp-knowledge", "directed": true, "metadata": {"version": 2, "lang", "description", …, "views": {name: {"settings": {"level", "open"}, "positions": {id: [x, y]}}}}, "nodes": {"<id>": {"label", "metadata": {"kind", "level", "group", "summary", "origin", "tags", "style", "sources", "aliases", "content": [lines], "urls": [pages]}}}, "edges": [{"source", "target", "relation", "metadata": {"line", "head", "origin", "tags", "note"}}]}}. Ids: letters, digits, `_ . -` (never digits only). `kind` and `relation` are free words — name a relation as the graph already does (`relations` lists its names with their usual arrow); what a relation means is what its words say: MDP reads no meaning into any (前提 too — the story check, an AI, reads them). `level`: 1 = the main roads, larger = more detail (the map shows the levels chosen and opens a node to its details). `line` (solid, dashed, dotted, thick) and `head` (end, both, none) are the arrow\'s look only. `origin`: 既存 (known in the field: give its sources) or 独自 (the lab\'s own). `aliases`: ids a node had before — a deck naming one still finds it and is told to rename it. `content` = Markdown + TeX \\( \\): the material slides are made from; `sources` = where it comes from; `urls` = its pages (a Wiki page, a document, a file of a repository), one an element: an https:// URL, `wiki:<page>` or `repo:<namespace>/<name>/<path>` (pages of the service the graph is kept on — KJPortal\'s), or `[name](any of them)` — another form is refused. `group` = the node whose frame it is drawn in; `style` = its look ({color, shape, border}, only what differs from the default). Edit it with patch_knowledge (never write_file: the layout, the relations and views of a renamed id and unknown fields are kept).';

const OPS_NOTE = 'ops (in order, all or nothing): {op:"addStep", entry, sidePaths?:[{path:[entries], label?} or "#a → #b（label）"], after?: step|null, sameSlide?, slide?: N} (after = on a NEW slide after that step\'s slides — after:null = before the first step; sameSlide:true = on that step\'s slide, right after it; slide = on that slide, after the marks there; none of them = a new slide at the end) · {op:"setStep", step, entry?, sidePaths?} · {op:"removeStep", step} (a slide it leaves blank goes too) · {op:"moveStep", step, after: step|null} (alone on its first slide: its slides move with it; sharing a slide: only its mark moves) · {op:"setStepSlide", step, slide} · {op:"setStepSlides", step, slides:[markdown, …]} (the step\'s slides written anew, one Markdown text per slide without `---` and without story marks; the mark stays on the first — how slides are made step by step) · {op:"addSidePath", step, path:[entries], label?} · {op:"removeSidePath", step, index} · {op:"addBranch", title, id?, from?: step, purpose?, knowledge?, slide? | after?: step} · {op:"setBranch", id, title?, from?, purpose?, knowledge?, fields?} · {op:"removeBranch", id} · {op:"setSheet", text} · {op:"setSheetField", field:"goal"|"assumed", entries} (= the tags ゴール / 既知) · {op:"tag", kind, node | entries, note?, replace?, meaning?} (kind = ゴール, 含める, おさらい, 既知 — goal, include, review, known — or a word of the deck\'s own; replace: true = out of the built-in kinds this one excludes: 含める / おさらい / 既知 exclude one another, ゴール goes with 含める only; a node moved so keeps its note unless one is given) · {op:"untag", node, kind?} (no kind = every tag of the node) · {op:"setTags", kind, entries} (the kind\'s nodes written anew) · {op:"defineTag", kind, meaning?, rename?} (a kind of the deck\'s own) · {op:"removeTagKind", kind} · {op:"routeToTags"} (every graph node the route visits that no tag names → 含める; the deck\'s own words left out) · {op:"setPlan", step, depth?, slides?, minutes?, note?, extras?: ["演習: …（2 分）" | {label, text, minutes}]} (a step\'s plan, written right after its @step; null clears a field, extras: [] takes them away) · {op:"setDeckPlan", minutes?, slides?, note?, route?} (the meta page\'s plan; route: false = 道筋なし) · {op:"realizePlan", steps?} (empty slides added after each step\'s slides up to what its plan says — never one taken away) · {op:"setKnowledgeFiles", paths} · {op:"renameRef", from, to} (a graph id renamed: every #from in the deck) · {op:"promote", name, to} (the deck\'s own words → #to, once the graph has it) · {op:"convertBeats"} (the old @beat form → steps; the beats\' fields into the sheet) · {op:"importFlow", replace?} (the retired flow file → steps; a step without slides gets a new slide; the tags and plans stay) · {op:"clearStory"} (the tags and plans go too). A step is named by its number (as the deck is now), its key ("#id", "#id~2" = the second visit, "local:words") or its node ("#id" = its first visit). An entry = "#id", "#id（note）" or plain words — or {ref | name, note?}. A side path = {path:[entries], label?} or its text "#a → #b（label）"; every other value is text (an object there is refused). One line each; Markdown + TeX \\( \\).';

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
    // the decks before a deck in its folder (what the lectures before it covered)
    list: async (rel) => mdplink.vfsList(vres(baseDir, rel)),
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

  // a step's plan as one line: "丁寧, 3 slides, 8 min; 演習: … (2 min)"
  const planText = (p) => (p ? [
    [p.depth, p.slides != null ? `${p.slides} slide${p.slides === 1 ? '' : 's'}` : '', p.minutes != null ? `${p.minutes} min` : '', p.note || ''].filter(Boolean).join(', '),
    ...(p.extras || []).map((x) => `${x.label ? `${x.label}: ` : ''}${x.text}${x.minutes ? ` (${x.minutes} min)` : ''}`),
  ].filter(Boolean).join('; ') : '');
  // the tags: one line per kind
  const tagsOut = (v) => (v.tags && v.tags.kinds.length ? v.tags.kinds.map((k) => ({
    kind: k.name, ...(k.builtin ? { builtin: k.builtin } : {}), ...(k.meaning ? { meaning: k.meaning } : {}),
    nodes: k.entries.map(entryOut),
  })) : null);
  // what the decks before this one did with the nodes this story touches
  function earlierOut(v) {
    if (!v.earlier) return null;
    const decks = v.earlier.decks || [];
    const nodes = v.map.nodes.filter((n) => n.earlier && n.earlier.length && (n.visits.length || (n.deckTags && n.deckTags.length) || n.sideOf.length))
      .map((n) => `${n.key}${n.label ? ` = ${n.label}` : ''}: ${n.earlier.map((h) => `${(decks[h.deck] || {}).title || (decks[h.deck] || {}).path || h.deck} (${h.how.join(', ')})`).join('; ')}`);
    return {
      decks: decks.map((d, i) => `${i + 1}. ${d.title || d.path} — ${d.path}`),
      ...(nodes.length ? { nodes } : {}),
      ...(v.earlier.note ? { note: v.earlier.note } : {}),
      about: 'The decks of this folder that come before this one (the lectures before) and name one of its graphs, and what each did with the nodes this story touches: step (on its route), side (kept in mind), branch (an appendix), goal / include (taught) / review (recalled) / known (assumed known). What is known to this audience depends on them.',
    };
  }

  // What an AI needs of the view. `compact` drops the fields (analyze_story, patch_story).
  function forAi(r, compact) {
    const v = r.view;
    const tags = tagsOut(v);
    const earlier = compact ? null : earlierOut(v);
    const plan = v.plan || {};
    return {
      path: r.deck,
      knowledge: r.knowledge.map((k) => (k.ok ? { file: k.written, path: k.path, label: k.label, nodes: k.nodes, edges: k.edges, ...(k.problems && k.problems.length ? { problems: k.problems } : {}) } : { file: k.written, path: k.path, error: k.error })),
      ...(tags ? { tags } : {}),
      ...((v.goals || []).length ? { goals: v.goals.map(entryOut) } : {}),
      ...((v.assumed || []).length ? { assumed: v.assumed.map(entryOut) } : {}),
      ...(v.sheet && !compact ? { sheet: { text: v.sheet.text } } : {}),
      ...(v.noRoute ? { noRoute: 'The deck\'s plan says it has no route (道筋なし): its slides follow the tags; there is no step to plan.' } : {}),
      ...(plan.budget != null || plan.steps ? { plan: { ...(plan.budget != null ? { budget: `${plan.budget} min` } : {}), ...(plan.deck && plan.deck.note ? { note: plan.deck.note } : {}), planned: `${plan.steps || 0} of ${v.steps.length} steps`, slides: plan.slides || 0, minutes: plan.minutes || 0, ...(plan.over ? { over: true } : {}) } } : {}),
      ...(earlier ? { earlier } : {}),
      steps: v.steps.map((s) => ({
        n: s.n, key: s.key, node: entryOut(s.entry),
        slides: slidesOut(s, v),
        ...(s.deckTags && s.deckTags.length ? { tags: s.deckTags.map((t) => t.name + (t.note ? `（${t.note}）` : '')) } : {}),
        ...(s.plan ? { plan: planText(s.plan) } : s.suggestedDepth ? { plan: `none (its tags suggest ${s.suggestedDepth})` } : {}),
        ...(s.sidePaths.length ? { sidePaths: s.sidePaths.map((p) => `${p.path.map((e) => (e.ref ? `#${e.ref}` : e.name)).join(' → ')}${p.label ? `（${p.label}）` : ''}`) } : {}),
        ...(s.skeleton ? { skeleton: 'its slides have nothing but the step yet' } : {}),
        ...(!compact && s.extra && s.extra.length ? { unread: s.extra.map((f) => `${f.label}: ${f.value}`) } : {}),
        ...(s.beat ? { oldBeat: `${s.beat.n}. ${s.beat.title}` } : {}),
      })),
      ...(v.oldBeats ? { oldForm: `${v.oldBeats} @beat mark(s) — the story's old form, read here as steps. Convert it: patch_story {ops: [{op: "convertBeats"}]} (each beat → one @step per node where it was; its fields — question, insight … — go into the story sheet). The step operations wait for it.` } : {}),
      ...(v.branches.length ? { branches: v.branches.map((x) => ({ id: x.id, title: x.title, slides: slidesOut(x, v), ...(x.from ? { from: x.from } : {}), ...(x.fromStep ? { fromStep: x.fromStep } : {}), ...(x.purpose ? { purpose: x.purpose } : {}), knowledge: x.knowledge.map(entryOut) })) } : {}),
      slidesOnNoStep: v.slides.filter((s) => !s.hidden && !s.cover && !s.step && !s.branch).map((s) => ({ slide: s.slide, ...(s.page ? { page: s.page } : {}), heading: s.heading })),
      ...(compact ? {} : relationsOut(v)),
      analysis: v.analysis,
    };
  }

  // The graphs' relations among the nodes the story touches (the route, side paths, branches,
  // the sheet's goals and what it assumes), with their names and directions: MDP reads no
  // meaning into them (the author, 2026-12-23) — the story check, an AI, does.
  function relationsOut(v) {
    const touched = new Map(v.map.nodes.filter((n) => n.ref && !n.missing && (n.visits.length || n.sideOf.length || n.assumed || n.goal || (n.deckTags && n.deckTags.length))).map((n) => [n.key, n]));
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
      note: 'These knowledge graphs are read through a git link (read only here; changed in their repository) and have a newer commit than this deck last saw. Listed: the nodes this story names that changed since — removed, a new id, renamed, a new summary or text, another level, relations added or taken away. Look at each step that visits one (get_knowledge for the node now; its slides) and mend the deck where the change matters (patch_story renameRef for a new id). The person sees the same list at the head of the Story panel and takes it as seen with 「確認した」; once you have dealt with them, confirm_knowledge_changes {path} does the same.',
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
    const tg = r.tagCheck;
    const pl = r.planCheck;
    // the steps a check found short: their number as the deck is now and their key
    const shortOf = (v, good) => v.steps.filter((t) => v.records[t.key] && v.records[t.key].verdict !== good).map((t) => {
      const l = (v.located || []).find((x) => x.key === t.key);
      return l && l.now ? `${l.n} ${t.key}` : `${t.key} (no longer on the route)`;
    });
    return {
      ...(kc.length ? { knowledge: kc } : {}),
      tags: tg ? {
        id: tg.id, at: tg.at, status: tg.status, right: `${tg.metrics.right} of ${tg.metrics.nodes} tags`, doubtful: tg.metrics.doubtful, wrong: tg.metrics.wrong,
        ...(tg.metrics.rightShare != null ? { rightShare: tg.metrics.rightShare } : {}),
        shortNodes: tg.nodes.filter((t) => tg.records[t.key] && tg.records[t.key].verdict !== 'right').map((t) => `${t.key}${tg.records[t.key].kind ? ` → ${tg.records[t.key].kind}` : ''}`),
        ...((tg.missingNow || []).length ? { missing: tg.missingNow } : {}),
        ...(tg.changedNodes.length || tg.unchecked.length ? { notCovered: { changedNodes: tg.changedNodes, unchecked: tg.unchecked } } : {}),
      } : 'none yet (start_tag_check)',
      plan: pl ? {
        id: pl.id, at: pl.at, status: pl.status, fits: `${pl.metrics.fits} of ${pl.metrics.steps} steps`, more: pl.metrics.more, less: pl.metrics.less, rethink: pl.metrics.rethink,
        ...(pl.metrics.fitShare != null ? { fitShare: pl.metrics.fitShare } : {}), ...(pl.metrics.budget ? { budget: pl.metrics.budget } : {}), shortSteps: shortOf(pl, 'fits'),
        ...(pl.changedSteps.length || pl.unchecked.length ? { notCovered: { changedSteps: pl.changedSteps, unchecked: pl.unchecked } } : {}),
      } : 'none yet (start_plan_check)',
      story: st ? {
        id: st.id, at: st.at, status: st.status, holds: `${st.metrics.sound} of ${st.metrics.steps} steps`, weak: st.metrics.weak, broken: st.metrics.broken,
        ...(st.metrics.soundShare != null ? { soundShare: st.metrics.soundShare } : {}), shortSteps: shortOf(st, 'sound'),
        ...(st.metrics.sheet ? { sheet: st.metrics.sheet } : {}),
        ...(st.changedSteps.length || st.unchecked.length || st.sheetChanged ? { notCovered: { changedSteps: st.changedSteps, unchecked: st.unchecked, ...(st.sheetChanged ? { sheetChanged: true } : {}) } } : {}),
      } : 'none yet (start_story_check)',
      slides: sc ? {
        id: sc.id, at: sc.at, status: sc.status, ...(sc.units === 'nodes' ? { units: 'tagged nodes (a deck without a route)' } : {}), carried: `${sc.metrics.met} of ${sc.metrics.steps} ${sc.units === 'nodes' ? 'nodes' : 'steps'}`, partly: sc.metrics.partly, unmet: sc.metrics.unmet,
        ...(sc.metrics.metShare != null ? { metShare: sc.metrics.metShare } : {}), shortSteps: shortOf(sc, 'met'),
        ...(sc.changedSteps.length || sc.unchecked.length ? { notCovered: { changedSteps: sc.changedSteps, unchecked: sc.unchecked } } : {}),
      } : 'none yet (start_slide_check)',
      note: 'get_knowledge_checks / get_tag_checks / get_story_checks / get_plan_checks / get_slide_checks have every finding and verdict.',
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
    const goals = (r.view.goals || []).filter((e) => e.ref).map((e) => ({ ref: e.ref, kg: e.kg }));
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
        const empty = !v.sheet && !v.steps.length && !v.branches.length;
        const out = forAi(r, false);
        if (r.legacyFlow) {
          out.legacyFlow = {
            path: r.legacyFlow.path, steps: r.legacyFlow.steps,
            note: `This deck's story is still in its old flow file (MDP keeps the story IN the deck). Move it in with patch_story {"path": ${JSON.stringify(deckPath)}, "ops": [{"op": "importFlow"}]}: each step of the flow becomes @step marks on its first slide — one per node its 知識 names, else its title's words — and its other fields go into the story sheet (a step without slides gets a new, empty slide); steps off the main line become @branch, the text around the steps becomes the @story sheet; the flow file is then moved into .mdp/mcp-backups.`,
          };
        }
        if (empty && !r.legacyFlow && !(v.tags && v.tags.kinds.length)) out.note = `No story yet. ${FORMAT_NOTE} Build it with patch_story — first {op:"setKnowledgeFiles"} (a graph the folder already has: list_files {glob: "**/*.kg.json"}; or make one with patch_knowledge {create: true}), then the tags ({op:"tag"}: the goals, what is taught, recalled, assumed known), then {op:"addStep"} per node, in the order the talk visits them, and the plan ({op:"setPlan"}). The folder's skills and paradigms say what a good story is.`;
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
          path: deckPath, summary: r.view.analysis.summary, findings: r.view.analysis.findings, slidesOnNoStep: a.slidesOnNoStep,
          route: r.view.steps.map((s) => `${s.n}. ${s.entry.ref ? `#${s.entry.ref}` : s.entry.name}${s.entry.ref && s.entry.known ? ` = ${s.entry.label}` : ''}`),
          ...(a.oldForm ? { oldForm: a.oldForm } : {}),
          note: 'Findings: error = broken (an id no graph has, a graph that cannot be read, an error in a graph\'s file); warn = the audience will feel it (a goal never reached, a node tagged 含める / おさらい that no step visits, tags that exclude one another, slides before the first step, an id renamed in its graph, the old @beat form, a mark naming several nodes, a plan that belongs to no step, more minutes planned than the budget); info = worth a look (a node twice in a row, a step over many slides, a step without slides, lines on a step that nothing reads, a 既知 node a step visits, a 既知 node no deck before covered, a node taught here that a deck before taught, a step with other slides than planned). What a node needs before it is not checked here — a relation means what its words say: the story check (start_story_check) reads the relations get_story lists. No score: judge with the folder\'s skills.',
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
          path: deckPath, changed: r.changed, ...(r.created.length ? { created: r.created } : {}),
          // what routeToTags / realizePlan did; what a flow or the old beats moved in brought
          ...(r.report ? (r.report.routeToTags || r.report.realized ? { report: r.report } : { imported: r.report }) : {}), ...(r.written ? { written: r.written } : {}),
          ...(res || {}),
          ...(a.tags ? { tags: a.tags } : {}), ...(a.plan ? { plan: a.plan } : {}),
          steps: a.steps, ...(a.oldForm ? { oldForm: a.oldForm } : {}), summary: r.view.analysis.summary,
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
            if (view.view.sheet || view.view.steps.length || view.view.branches.length) { flowOut.push({ flow: fp, deck: deckRel, action: 'kept: the deck already has a story' }); continue; }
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
          area: story2 ? 'storyChecks' : 'slideChecks', op: 'start', deck: deckPath, text: cur.text, steps: p.steps != null ? p.steps : p.beats, nodes: p.nodes, onlyChanged: !!p.onlyChanged,
          job: p.job ? String(p.job) : null, by: byOf(baseDir, p.job), lang: p.lang || undefined,
        });
        // a deck without a route: the slide check reads it per tagged node (`nodes`)
        const perNode = !story2 && !r.steps && Array.isArray(r.nodes);
        const toRead = (perNode ? r.nodes : r.steps || []).filter((b) => !b.skeleton && !b.carried && !b.skipped).length;
        return {
          path: deckPath, ...r, ...(perNode ? { units: 'nodes' } : {}),
          note: story2
            ? `Walk the route in order (${toRead} step${toRead === 1 ? '' : 's'} to judge${r.sheet && /^judge/.test(r.sheet) ? ', and the sheet' : ''}), record with record_story_check {path, run: "${r.run.id}", steps: [...], sheet} every few steps, end with overall (line, retelling) and done: true. get_story_checks {path, run} gives the numbers.`
            : perNode
              ? `The deck has no route: read it per TAGGED NODE (${toRead} to read) — does the whole deck treat each node as it is tagged? Record with record_slide_check {path, run: "${r.run.id}", nodes: [{node, verdict, line, slides: [the slides where it is treated], …}]} every few nodes, end with overall and done: true. get_slide_checks {path, run} gives the numbers.`
              : `Read the steps in order (${toRead} to read), record with record_slide_check {path, run: "${r.run.id}", steps: [...]} every few steps, end with overall and done: true. get_slide_checks {path, run} gives the numbers.`,
        };
      }
      case 'record_story_check':
      case 'record_slide_check': {
        const story2 = method === 'record_story_check';
        const deckPath = await deckPathOf(p, baseDir);
        if (!p.run) throw new Error(`Give the check's \`run\` id (${story2 ? 'start_story_check' : 'start_slide_check'} returned it).`);
        const r = await aiFor(baseDir).compute({ area: story2 ? 'storyChecks' : 'slideChecks', op: 'record', deck: deckPath, run: p.run, steps: p.steps != null ? p.steps : p.beats, nodes: p.nodes, sheet: p.sheet, overall: p.overall, done: !!p.done });
        return {
          path: deckPath, ...r,
          ...(r.errors ? { note: 'Some entries were not recorded (errors): fix them and record those again.' } : (r.missing && r.missing.length) || r.sheetLeft ? (r.runStatus !== 'done' ? { note: `Still to record: ${[...(r.missing || []).map((x) => `step ${x}`), ...(r.sheetLeft ? ['the sheet'] : [])].join(', ')}; end with overall and done: true.` } : {}) : {}),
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
          return { path: deckPath, ...v, ...(v.stale ? { staleNote: story2 ? 'The story changed after this check: the steps in changedSteps were judged in an older form.' : 'The deck changed after this check: the steps in changedSteps were read in an older form.' } : {}) };
        }
        const l = await svc2.compute({ area, op: 'list', deck: deckPath, text });
        const v = l.latest;
        const good = story2 ? 'sound' : 'met';
        return {
          path: deckPath, runs: l.runs,
          latest: v ? {
            id: v.id, at: v.at, status: v.status, metrics: { ...v.metrics, perStep: undefined },
            ...(story2 && v.sheet ? { sheet: v.sheet } : {}),
            short: v.steps.filter((t) => v.records[t.key] && v.records[t.key].verdict !== good).map((t) => {
              const rec = v.records[t.key];
              const loc = v.located.find((x) => x.key === t.key) || {};
              return {
                step: loc.n || t.n, key: t.key, node: t.entry,
                ...(loc.now ? (story2 ? {} : { slides: loc.from === loc.to ? [loc.from] : [loc.from, loc.to] }) : { gone: true }),
                verdict: rec.verdict, line: rec.line,
                ...(rec.issues ? { issues: rec.issues } : {}), ...(rec.missing ? { missing: rec.missing } : {}), ...(rec.drift ? { drift: rec.drift } : {}),
                ...(rec.suggestion ? { suggestion: rec.suggestion } : {}),
              };
            }),
            ...(v.overall ? { overall: v.overall.line, ...(v.overall.retelling ? { retelling: v.overall.retelling } : {}) } : {}),
            ...(v.stale ? { stale: true } : {}),
            ...(v.changedSteps.length ? { changedSteps: v.changedSteps } : {}),
            ...(v.unchecked.length ? { unchecked: v.unchecked } : {}),
          } : null,
          ...(l.problem ? { problem: l.problem } : {}),
          note: story2
            ? 'A story check walks the route as its audience, without the slides: per step sound (it holds) / weak (the audience will stumble) / broken (the chain breaks), with its issues and a suggestion; the sheet too (goals reached, what is assumed, the questions that lead on). A new check: start_story_check (onlyChanged: true judges only the steps changed since).'
            : 'A slide check reads each step\'s slides against its node, the step before it and what the sheet says about that point: met = carried, partly, unmet (a step without slides is unmet). A new check: start_slide_check (onlyChanged: true reads only the steps changed since).',
        };
      }
      // ---- are the tags right? (app/tagChecks.cjs) and does the plan fit? (app/planChecks.cjs)
      case 'start_tag_check':
      case 'start_plan_check': {
        const tags = method === 'start_tag_check';
        const deckPath = await deckPathOf(p, baseDir);
        const cur = await currentDeckText(baseDir, deckPath);
        if (cur.missing) throw new Error(`No deck at ${deckPath}.`);
        const r = await aiFor(baseDir).compute({
          area: tags ? 'tagChecks' : 'planChecks', op: 'start', deck: deckPath, text: cur.text, steps: p.steps, nodes: p.nodes, onlyChanged: !!p.onlyChanged,
          job: p.job ? String(p.job) : null, by: byOf(baseDir, p.job), lang: p.lang || undefined,
        });
        const units = tags ? r.nodes : r.steps;
        const toRead = units.filter((b) => !b.carried && !b.skipped).length;
        return {
          path: deckPath, ...r,
          note: tags
            ? `Judge the tags (${toRead} node${toRead === 1 ? '' : 's'} to judge${/^look/.test(r.missing || '') ? ', and what is missing' : ''}), record with record_tag_check {path, run: "${r.run.id}", nodes: [...], missing: [...]} every few nodes, end with overall and done: true. get_tag_checks {path, run} gives the numbers.`
            : `Judge the plan (${toRead} step${toRead === 1 ? '' : 's'} to judge${/^judge/.test(r.budget || '') ? ', and the budget' : ''}), record with record_plan_check {path, run: "${r.run.id}", steps: [...], budget} every few steps, end with overall and done: true. get_plan_checks {path, run} gives the numbers.`,
        };
      }
      case 'record_tag_check':
      case 'record_plan_check': {
        const tags = method === 'record_tag_check';
        const deckPath = await deckPathOf(p, baseDir);
        if (!p.run) throw new Error(`Give the check's \`run\` id (${tags ? 'start_tag_check' : 'start_plan_check'} returned it).`);
        const r = await aiFor(baseDir).compute({ area: tags ? 'tagChecks' : 'planChecks', op: 'record', deck: deckPath, run: p.run, steps: p.steps, nodes: p.nodes, missing: p.missing, budget: p.budget, overall: p.overall, done: !!p.done });
        const left = tags ? (r.left || []) : (r.missing || []).map((x) => `step ${x}`);
        return {
          path: deckPath, ...r,
          ...(r.errors ? { note: 'Some entries were not recorded (errors): fix them and record those again.' } : (left.length || r.budgetLeft) && r.runStatus !== 'done' ? { note: `Still to record: ${[...left, ...(r.budgetLeft ? ['the budget'] : [])].join(', ')}; end with overall and done: true.` } : {}),
        };
      }
      case 'get_tag_checks':
      case 'get_plan_checks': {
        const tags = method === 'get_tag_checks';
        const area = tags ? 'tagChecks' : 'planChecks';
        const deckPath = await deckPathOf(p, baseDir);
        const cur = await currentDeckText(baseDir, deckPath);
        const text = cur.missing ? '' : cur.text;
        const svc2 = aiFor(baseDir);
        if (p.run) {
          const v = await svc2.compute({ area, op: 'get', deck: deckPath, text, run: p.run });
          return { path: deckPath, ...v, ...(v.stale ? { staleNote: tags ? 'The tags changed after this check: the nodes in changedNodes were judged with other tags.' : 'The plan changed after this check: the steps in changedSteps were judged with another plan.' } : {}) };
        }
        const l = await svc2.compute({ area, op: 'list', deck: deckPath, text });
        const v = l.latest;
        let latest = null;
        if (v && tags) {
          latest = {
            id: v.id, at: v.at, status: v.status, metrics: { ...v.metrics, perNode: undefined },
            short: v.nodes.filter((t) => v.records[t.key] && v.records[t.key].verdict !== 'right').map((t) => {
              const rec = v.records[t.key];
              const loc = v.located.find((x) => x.key === t.key) || {};
              return { node: t.key, tags: t.tags, ...(loc.now ? {} : { untagged: true }), verdict: rec.verdict, line: rec.line, ...(rec.kind ? { kind: rec.kind } : {}), ...(rec.issues ? { issues: rec.issues } : {}), ...(rec.suggestion ? { suggestion: rec.suggestion } : {}) };
            }),
            ...((v.missing || []).length ? { missing: v.missing.map((m) => ({ node: m.entry, ...(m.kind ? { kind: m.kind } : {}), ...(m.why ? { why: m.why } : {}), ...(v.missingNow && !v.missingNow.includes(m.key) ? { taggedSince: true } : {}) })) } : {}),
            ...(v.overall ? { overall: v.overall.line, ...(v.overall.summary ? { summary: v.overall.summary } : {}) } : {}),
            ...(v.stale ? { stale: true } : {}), ...(v.changedNodes.length ? { changedNodes: v.changedNodes } : {}), ...(v.unchecked.length ? { unchecked: v.unchecked } : {}),
          };
        } else if (v) {
          latest = {
            id: v.id, at: v.at, status: v.status, metrics: { ...v.metrics, perStep: undefined },
            ...(v.budget ? { budget: v.budget } : {}),
            short: v.steps.filter((t) => v.records[t.key] && v.records[t.key].verdict !== 'fits').map((t) => {
              const rec = v.records[t.key];
              const loc = v.located.find((x) => x.key === t.key) || {};
              return { step: loc.n || t.n, key: t.key, node: t.entry, ...(loc.now ? {} : { gone: true }), ...(t.plan ? { plan: planText(t.plan) } : {}), verdict: rec.verdict, line: rec.line, ...(rec.issues ? { issues: rec.issues } : {}), ...(rec.proposal ? { proposal: rec.proposal } : {}), ...(rec.suggestion ? { suggestion: rec.suggestion } : {}) };
            }),
            ...(v.overall ? { overall: v.overall.line, ...(v.overall.minutes ? { minutes: v.overall.minutes } : {}) } : {}),
            ...(v.stale ? { stale: true } : {}), ...(v.changedSteps.length ? { changedSteps: v.changedSteps } : {}), ...(v.unchecked.length ? { unchecked: v.unchecked } : {}),
          };
        }
        return {
          path: deckPath, runs: l.runs, latest,
          ...(l.problem ? { problem: l.problem } : {}),
          note: tags
            ? 'A tag check reads the tags against the audience, the graphs and the decks before this one: per tagged node right / doubtful / wrong (with the kind it should have), and the nodes the goals need that no tag names (missing). A new check: start_tag_check (onlyChanged: true judges only the nodes whose tags changed since).'
            : 'A plan check judges each step\'s plan (care, slides, minutes, extras) against the audience, the paradigms and the budget: fits / more / less / rethink, with a proposal — a plan patch_story setPlan writes as it is. A new check: start_plan_check (onlyChanged: true judges only the steps whose plan changed since).',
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
    if (!r.storyCheck && !r.slideCheck && !r.tagCheck && !r.planCheck && !(r.knowledgeChecks || []).some((k) => k.check)) return null;
    const c = checksOut(r);
    delete c.note;
    return c;
  }

  return { handles: (m) => METHODS.has(m), handle, storyCheckReview, OPS_NOTE, FORMAT_NOTE, KG_NOTE, KG_OPS_NOTE, FLOW_NOTE };
}

module.exports = { createStoryTools, METHODS, FORMAT_NOTE, KG_NOTE, OPS_NOTE, KG_OPS_NOTE, FLOW_NOTE };
