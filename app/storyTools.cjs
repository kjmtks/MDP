// The MCP tools of the story graph (app/story.cjs, app/storyService.cjs):
//   get_story — the deck's flow file as a graph: nodes (claims, questions, examples…
//               with their slides), the main line (solid arrows, `次:`), relations
//               (dashed, `関連:`), each slide's node, and the analysis
//   patch_story — edit it by operations (add / remove / change a node, an arrow, move)
//   analyze_story — only the analysis (the main line, uncovered slides, order, flat
//               stretches, open questions…) — the same findings the person sees
// The bridge passes its helpers in (file access through .mdplink, the renderer relay,
// the editor's text of an open deck), so this file has no state of its own.

const review = require('./review.cjs');
const { createStoryService, targetKey } = require('./storyService.cjs');

const METHODS = new Set(['get_story', 'patch_story', 'analyze_story']);

const FORMAT_NOTE = 'The story graph is the flow file beside the deck (`<deck>.flow.md`, the same file as get_flow / write_flow). Each `###` step is a NODE: `### 3. title {id}` — `{id}` names it for arrows (unpinned steps are s1, s2… by place; patch_story pins them). Its lines: `- 種類:` the kind (問い question / 主張 claim / 説明 explanation / 例 example / 定義 definition / 結論 conclusion / 補足 aside), `- スライド: #slide-id …` (the slides it covers, by their @id), `- 次: id` the MAIN line (a solid arrow; several = a branch; `-` = it ends there), `- 関連: id（label）, …` RELATIONS (dashed arrows with a label: 前提, 伏線, 回収, 対比…), and the step\'s fields (学生の問い, 仕掛け, 腹落ち, つなぎ, 時間 — the names MDP\'s presenter and review read). A file with no `次:` line reads as one main line in written order (every flow written before 2026-12-17). A step\'s number is its NAME — the text refers to steps by it (問いの台帳, "場面 11b") — so steps are never renumbered; one put in later gets the author\'s scheme (after 11 → 11b).';

const OPS_NOTE = 'ops (applied in order, all or nothing): {op:"addNode", title, kind?, slides?:[ids], fields?:{label:value}, after?:nodeId, next?:[ids], related?:[{to,label}], from?:[{id, type?, label?}], id?} (after = where it goes; on an explicit main line it is spliced in after that node; from = arrows into it from those nodes — a main one makes it a branch) · {op:"removeNode", id, bridge?} (bridge, default true: its predecessors go on to its successors) · {op:"setNode", id, title?, kind?, slides?, fields?:{label: value | "" to remove}} · {op:"addEdge"|"removeEdge", from, to, type:"main"|"related", label?} · {op:"setEdge", from, to, type, label?, newType?} (a label, or main ↔ related) · {op:"moveNode", id, after: nodeId|null, relink?} (null = first; on an explicit main line it moves there too) · {op:"setTitle", title}. Titles and fields: Markdown with TeX \\( \\) — one line each.';

function createStoryTools(h) {
  const { mdplink, vres, rly, currentDeckText, requireDeckPath, activeDeckPath, backupFiles } = h;

  const serviceFor = (baseDir) => createStoryService({
    read: (rel) => mdplink.vfsReadText(vres(baseDir, rel)),
    write: (rel, text) => mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(text, 'utf-8')),
    key: (rel) => targetKey(vres(baseDir, rel)),
    // the editor's text when the deck is open (its unsaved edits count)
    deckText: async (deckPath) => {
      const cur = await currentDeckText(baseDir, deckPath);
      return cur && !cur.missing ? cur.text : null;
    },
  });
  const deckPathOf = async (p, baseDir) => (p.path ? requireDeckPath(p.path) : activeDeckPath(baseDir));
  // the open deck's Story view (and Review's Flow tab) read it again; the tree shows the file
  const changed = (baseDir, deckPath, flowPath) => {
    rly(baseDir, 'reviewChanged', { path: deckPath, paths: [flowPath] }, 5000)
      .catch(() => rly(baseDir, 'refreshTree', { paths: [flowPath] }, 5000).catch(() => {}));
  };

  // What an AI needs of the view: the nodes with their slides and fields, the arrows,
  // the slides no node names, the analysis. `compact` drops the fields (analyze_story).
  function forAi(r, compact) {
    const v = r.view;
    const out = {
      path: r.deck, flow: r.flowPath, exists: r.exists, explicitMain: v.explicitMain,
      nodes: v.nodes.map((n) => ({
        id: n.id, ...(n.num ? { num: n.num } : {}), title: n.title, ...(n.kind ? { kind: n.kind } : {}),
        slides: n.slides.map((s) => (s.slide == null ? `#${s.id} (no such slide)` : `#${s.id} = slide ${s.slide}${s.page ? ` (p.${s.page})` : ''}`)),
        ...(compact ? {} : { fields: n.fields }),
      })),
      edges: v.edges.map((e) => ({ from: e.from, to: e.to, type: e.type, ...(e.label ? { label: e.label } : {}), ...(e.implicit ? { implicit: true } : {}) })),
      slidesInNoNode: v.slides.filter((s) => !s.hidden && !s.cover && !s.named).map((s) => ({ slide: s.slide, ...(s.page ? { page: s.page } : {}), ...(s.id ? { id: s.id } : {}), heading: s.heading })),
      analysis: v.analysis,
    };
    return out;
  }

  async function handle(method, p, baseDir) {
    const svc = serviceFor(baseDir);
    switch (method) {
      case 'get_story': {
        const deckPath = await deckPathOf(p, baseDir);
        const r = await svc.view(deckPath, { positions: false });
        if (!r.exists) {
          return {
            path: deckPath, flow: r.flowPath, exists: false,
            note: `No story graph yet (no flow file). Build one with patch_story — e.g. ops [{op:"addNode", title:"…", kind:"question", slides:["intro"]}, {op:"addNode", title:"…", kind:"claim", after:"<the first id>"}, …] — the file is made from the folder-neutral template; the folder's skills say what a good story is. ${FORMAT_NOTE}`,
            slides: r.view.slides.map((s) => ({ slide: s.slide, ...(s.page ? { page: s.page } : {}), ...(s.id ? { id: s.id } : {}), heading: s.heading, ...(s.hidden ? { hidden: true } : {}), ...(s.cover ? { cover: true } : {}) })),
          };
        }
        return { ...forAi(r, false), note: `${FORMAT_NOTE} Edit with patch_story (${OPS_NOTE.split(' · ')[0].slice(0, 40)}…); the analysis is the same list the person sees in the Story panel.` };
      }

      case 'analyze_story': {
        const deckPath = await deckPathOf(p, baseDir);
        const r = await svc.view(deckPath, { positions: false });
        if (!r.exists) return { path: deckPath, flow: r.flowPath, exists: false, note: 'No story graph yet — get_story says how to make one.' };
        const a = forAi(r, true);
        return {
          path: deckPath, flow: r.flowPath, summary: r.view.analysis.summary, findings: r.view.analysis.findings, slidesInNoNode: a.slidesInNoNode,
          mainLine: r.view.analysis.summary.mainLine.map((id) => { const n = r.view.nodes.find((x) => x.id === id); return n ? `${n.num || n.n}. ${n.title} {${id}}` : id; }),
          note: 'Findings: error = the graph is broken (an arrow to no node, a loop on the main line, a slide id no slide has); warn = a reader will feel it (two starts, a slide in no node, the main line going back in the deck, three nodes in a row with no question or example, a question never answered, a foreshadowing never reached); info = worth a look (branches, merges, long nodes, asides, nodes without slides or without the audience\'s question). No score: judge with the folder\'s skills.',
        };
      }

      case 'patch_story': {
        const deckPath = requireDeckPath(p.path);
        const ops = Array.isArray(p.ops) ? p.ops : (p.ops && typeof p.ops === 'object' ? [p.ops] : null);
        if (!ops || !ops.length) throw new Error(`Give "ops": a list of edit operations. ${OPS_NOTE}`);
        const r = await svc.edit(deckPath, ops, {
          title: p.title,
          // the previous version kept in .mdp/mcp-backups (an AI's edit can be undone by hand)
          beforeWrite: async (flowPath) => { await backupFiles(baseDir, [flowPath]).catch(() => []); },
        });
        if (r.changed) changed(baseDir, deckPath, r.flowPath);
        const a = forAi(r, true);
        return {
          path: deckPath, flow: r.flowPath, changed: r.changed, ...(r.created.length ? { created: r.created } : {}),
          nodes: a.nodes, edges: a.edges, summary: r.view.analysis.summary,
          findings: r.view.analysis.findings.filter((f) => f.level !== 'info'),
          ...(r.changed && r.before ? { backup: `.mdp/mcp-backups/${r.flowPath.replace(/[\\/]/g, '__')}.bak` } : {}),
        };
      }
      default:
        throw new Error(`storyTools: ${method}?`);
    }
  }

  return { handles: (m) => METHODS.has(m), handle, OPS_NOTE, FORMAT_NOTE };
}

module.exports = { createStoryTools, METHODS };
