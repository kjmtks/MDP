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
// The bridge passes its helpers in (file access through .mdplink, the renderer relay,
// the editor's text of an open deck), so this file has no state of its own.

const story = require('./story.cjs');
const kgLib = require('./knowledge.cjs');
const review = require('./review.cjs');
const records = require('./deckRecords.cjs');
const { createStoryService, targetKey } = require('./storyService.cjs');

const METHODS = new Set(['get_story', 'patch_story', 'analyze_story', 'get_knowledge', 'patch_knowledge', 'absorb_deck_files']);

const FORMAT_NOTE = 'A deck\'s STORY is written IN the deck (MDP 1.6; the old `<deck>.flow.md` is retired — get_story says when a deck still has one, and patch_story {ops: [{op: "importFlow"}]} moves it in). On the meta page (slide 0): `<!-- @knowledge path.kg.json[, other.kg.json] -->` = the KNOWLEDGE GRAPHS the deck routes through (relative to the deck\'s folder; `/x` = from the workspace root), and `<!-- @story: … -->` = the story sheet (free Markdown — the scene, the conclusion said first, the deeper point… — with `- ゴール: #id, …` the goals and `- 前提: #id（前回の授業で扱った）, …` what the audience already knows: kept in mind, needs no slide). On a slide: `<!-- @beat: title {id}` + field lines + `-->` = a BEAT of the ROUTE (the one path the talk takes through the knowledge, never branching), from that slide to the slide before the next beat or branch. Its fields: `- 知識: #id, #id（note）, words of this deck` (what it visits, in order — `#id` = a graph node, plain words = something of this deck only), `- 問い:` (the audience\'s question at that point), `- 仕掛け:`, `- 腹落ち:` (what they come to hold), `- つなぎ:` (the question it leaves for the next beat), `- 時間:`, `- 種類:` (free words), and `- 枝: #a → #b（label）` = a dashed SIDE PATH off the route, one per line, its label free words (what it is for — 質疑で聞かれたら, 余談…). `<!-- @branch: title {id}` with `- から: <beat id>`, `- 用途: …`, `- 知識: …` marks slides OFF the route (backup, appendix). English labels work too (knowledge, question, device, insight, link, time, kind, branch; goal, assumes; from, purpose). Write a `-->` inside a value as `--&gt;`. Beats have no numbers to keep: they are counted in order.';

const KG_NOTE = 'A KNOWLEDGE GRAPH is a `.kg.json` file anywhere in the workspace (JSON Graph Format: {"graph": {"label", "directed": true, "metadata": {"version": 1, "lang"}, "nodes": {"<id>": {"label", "metadata": {"kind", "summary", "content", "sources", "x", "y"}}}, "edges": [{"source", "target", "relation"}]}}) — what a field knows, shared by every deck that routes through it (the more it holds, the faster decks are made from it). Ids: letters, digits, `_ . -`. `relation` is free words; one that starts with 前提 / prerequisite / requires / needs / depends on means the source must be understood before the target (the story\'s analysis checks the route against those). `kind` is free words. `content` = Markdown + TeX \\( \\): the material slides are made from; `sources` = where it comes from. Edit it with patch_knowledge (never write_file: the layout and unknown fields are kept).';

const OPS_NOTE = 'ops (in order, all or nothing): {op:"addBeat", title, id?, kind?, knowledge?:[entries], fields?:{label: value}, sidePaths?:[{path:[entries], label?}], slide?:N | after?:beatId|null} (slide = on that slide; else on a NEW slide after that beat\'s slides — after:null = before the first beat; neither = a new slide at the end) · {op:"setBeat", id, title?, kind?, knowledge?, fields?:{label: value, or null to remove}, sidePaths?, newId?} · {op:"removeBeat", id} (a slide it leaves blank goes too) · {op:"setBeatSlide", id, slide} · {op:"moveBeat", id, after: beatId|null} (its slides move with it) · {op:"visit", beat, entry, index?} · {op:"unvisit", beat, key} (key = "#id" or "local:words") · {op:"addSidePath", beat, path:[entries], label?} · {op:"removeSidePath", beat, index} · {op:"addBranch", title, id?, from?, purpose?, knowledge?, slide? | after?} · {op:"setBranch", id, title?, from?, purpose?, knowledge?, fields?} · {op:"removeBranch", id} · {op:"setSheet", text} · {op:"setSheetField", field:"goal"|"assumed", entries} · {op:"setKnowledgeFiles", paths} · {op:"renameRef", from, to} (a graph id renamed: every #from in the deck) · {op:"promote", name, to} (the deck\'s own words → #to, once the graph has it) · {op:"importFlow", replace?} (the retired flow file → beats; a step without slides gets a new slide) · {op:"clearStory"}. An entry = "#id", "#id（note）" or plain words; fields take the labels above or their roles (question, insight, link, device, time). Titles and fields: one line, Markdown + TeX \\( \\).';

const KG_OPS_NOTE = 'ops (in order, all or nothing): {op:"addNode", label, id?, kind?, summary?, content?, sources?, x?, y?} (id from the label when not given) · {op:"setNode", id, label?, kind?, summary?, content?, sources?, newId?} (newId renames it and its edges — decks that name #old need patch_story renameRef) · {op:"removeNode", id} (its edges go) · {op:"addEdge", source, target, relation?} · {op:"setEdge", source, target, relation?, newRelation?, newSource?, newTarget?} · {op:"removeEdge", source, target, relation?} · {op:"moveNodes", positions:{id:{x,y}|null}} · {op:"setGraph", label?, description?, lang?}.';

function createStoryTools(h) {
  const { mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, requireDeckPath, activeDeckPath, backupFiles } = h;

  const serviceFor = (baseDir) => createStoryService({
    read: (rel) => mdplink.vfsReadText(vres(baseDir, rel)),
    write: (rel, text) => mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(text, 'utf-8')),
    remove: (rel) => mdplink.vfsRemove(vres(baseDir, rel, 'w')),
    key: (rel) => targetKey(vres(baseDir, rel)),
    // the editor's text when the deck is open (its unsaved edits count)
    deckText: async (deckPath) => {
      const cur = await currentDeckText(baseDir, deckPath);
      return cur && !cur.missing ? cur.text : null;
    },
  });
  const deckPathOf = async (p, baseDir) => (p.path ? requireDeckPath(p.path) : activeDeckPath(baseDir));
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
      analysis: v.analysis,
    };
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
        return out;
      }

      case 'analyze_story': {
        const deckPath = await deckPathOf(p, baseDir);
        const r = await svc.view(deckPath, { legacy: false });
        const a = forAi(r, true);
        return {
          path: deckPath, summary: r.view.analysis.summary, findings: r.view.analysis.findings, slidesInNoBeat: a.slidesInNoBeat,
          route: r.view.beats.map((b) => `${b.n}. ${b.title}${b.explicitId ? ` {${b.id}}` : ''} — ${b.knowledge.map((e) => (e.ref ? `#${e.ref}` : e.name)).join(', ') || '(visits nothing)'}`),
          note: 'Findings: error = broken (an id no graph has, a graph that cannot be read, a prerequisite loop); warn = the audience will feel it (knowledge used before what it needs, a goal never reached, something used again long after it was last shown, beats in a row with no question, a slide in no beat); info = worth a look. No score: judge with the folder\'s skills.',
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
          path: deckPath, changed: r.changed, ...(r.created.length ? { created: r.created } : {}), ...(r.report ? { imported: r.report } : {}),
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
          return {
            path: v.path, label: v.label, ...(v.description ? { description: v.description } : {}), ...(v.lang ? { lang: v.lang } : {}),
            nodes: v.nodes.map((n) => ({ id: n.id, label: n.label, ...(n.kind ? { kind: n.kind } : {}), ...(n.summary ? { summary: n.summary } : {}), ...(n.content ? { content: full ? n.content : (n.content.length > 160 ? `${n.content.slice(0, 160)}… (content: true for all)` : n.content) } : {}), ...(n.sources ? { sources: n.sources } : {}) })),
            edges: v.edges.map((e) => `${e.source} → ${e.target}${e.relation ? `（${e.relation}）` : ''}${e.prereq ? ' [prerequisite]' : ''}`),
            ...(v.problems && v.problems.length ? { problems: v.problems } : {}),
            analysis: v.analysis,
            note: `${KG_NOTE} Edit with patch_knowledge.`,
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
          ...(r.renamed.length ? { renamed: r.renamed, renameNote: 'Decks that name the old ids: patch_story {op:"renameRef", from, to} in each (get_story shows "(in no graph)" for a missing id).' } : {}),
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
      default:
        throw new Error(`storyTools: ${method}?`);
    }
  }

  return { handles: (m) => METHODS.has(m), handle, OPS_NOTE, FORMAT_NOTE, KG_NOTE, KG_OPS_NOTE };
}

module.exports = { createStoryTools, METHODS, FORMAT_NOTE, KG_NOTE, OPS_NOTE, KG_OPS_NOTE };
