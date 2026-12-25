// MCP for the shared web server: one endpoint, one workspace per signed-in person.
//
// The desktop app exposes MDP to an AI through a local bridge and a stdio proxy
// (app/mcp-bridge.cjs + app/mcp-server.cjs). A shared deployment cannot work that
// way — there is no single "open folder" and no editor window — so this mounts the
// SAME tool implementations at `POST /mcp` and gives each call a workspace built
// from the requester's identity:
//
//   * file tools resolve every path through the deployment's spaces engine
//     (app/webspaces.cjs), so an AI sees exactly what its user sees — their own
//     decks, the homes they may read, the groups they belong to — and writes only
//     where they may write;
//   * visual tools (previews, measurement, the module/effect registries) go to a
//     headless browser opened AS that user (app/mcp-render.cjs);
//   * tools that drive a person's own editor window are simply not offered here.
//
// Identity comes from the same header the rest of the server trusts (set by the
// authenticating proxy, or by a trusted service calling the container directly) —
// there is no second authentication scheme to keep in step.

const path = require('path');
const bridge = require('./mcp-bridge.cjs');
const render = require('./mcp-render.cjs');
const { TOOLS, DESKTOP_ONLY, NEEDS_RENDERER, toContent } = require('./mcp-tools.cjs');

const SERVER_INFO = { name: 'mdp-web', version: '1.0.0' };
const DEFAULT_PROTOCOL = '2024-11-05';

const INSTRUCTIONS = [
  'MDP — Markdown presentation decks (*.slide.md), shared server.',
  'Paths are workspace-relative, exactly as they appear in MDP: your own folder at the',
  'root, other people\'s and your groups\' under the "@" folders. Start with bootstrap',
  '(spec + decks + templates + images); read the folder\'s slide skills that fit the task',
  'with get_skill (the author\'s guides — follow them, and review against their checklists;',
  'record a rule the user gives you with patch_skill), then get_module_spec for the modules you pick.',
  'The folder\'s glossaries (in the spec) give the narrator\'s readings of its terms — no ruby for',
  'those; add a recurring term the TTS misreads with patch_glossary.',
  'There is no editor window here: always pass an explicit `path` / `deck`.',
  'A deck can have a REVIEW beside it — findings anchored to its slides (get_review; add_review for a',
  'reviewer, resolve_review for the author; the person\'s own comments come first) —, snapshots to compare',
  'a revision with (snapshot_deck, get_changes). A deck\'s STORY is written IN the deck: the route the talk takes through',
  'KNOWLEDGE GRAPHS (.kg.json files anywhere in the workspace, shared by the decks of a field: get_knowledge / patch_knowledge) —',
  '`@story` on the meta page (the author\'s sheet: the scene, the audience\'s questions, what should land), the TAGS on the meta page',
  '(`@tag ゴール: #id`, 含める, おさらい, 既知 and kinds of the deck\'s own: what this deck does with each node; what is known to its',
  'audience depends on the lectures before — get_story → `earlier`), the ROUTE: a `@step` on a slide per knowledge node the talk',
  'visits, one node each, numbered in the deck\'s order (dashed side paths off a step), and the PLAN (`@plan` on the meta page = the',
  'budget; after a step = how carefully its node is explained, how many slides, minutes, what is added — 演習, 補足 …) — get_story /',
  'patch_story / analyze_story; the person sees the same map in the Story panel and the plan in the Slide Plan panel. Write it before',
  'the slides and edit it by operations (a deck still in the old `@beat` form: patch_story convertBeats). A deck is MADE in stages,',
  'each made and then CHECKED by an AI: the knowledge graph (start_knowledge_check → record_knowledge_check: is it right and whole?)',
  '→ the tags (start_tag_check → record_tag_check: right for this audience, given what it was taught before?) → the route (the steps',
  'and side paths; a step may wait for its slides; start_story_check → record_story_check: does each step hold for the audience,',
  'without the slides?) → the slide plan (patch_story setPlan; start_plan_check → record_plan_check: does it fit the audience and the',
  'time?) → the slides, step by step (patch_story setStepSlides; start_slide_check → record_slide_check: do they carry the story and',
  'the plan?) → trial and error with the persona checks and the strategies. A deck without a route (`@plan 道筋なし`) goes from the',
  'tags to the slides, and its slide check reads it per tagged node. get_story → `flow` says where a deck stands.',
  'read_deck {story: false} gives the slides without the story\'s marks (to read them as the audience first). A deck\'s old <deck>.flow.md is moved in with patch_story importFlow',
  '(get_flow / write_flow still read and write the story in that form). A deck also keeps its review, rehearsals and AI records',
  'in a hidden block at its end (`<!-- @mdp-records … -->`) that MDP alone writes — never edit it.',
  'PERSONAS (list_personas / get_persona): AUDIENCE personas are who a deck is for, PRESENTER personas who gives it — each a persona file `<name>.persona.md` (anywhere; `kind: audience | presenter`; a git link\'s are read only) that the deck names on its meta page with `@personas` (files or folders of them), or one of its folders\' `.mdp/personas/`; a deck says per slide which ones it is for and the satisfaction / comfort to EXCEED (get_slide_plan / set_slide_plan — `@audience`, `@presenter-persona` directives) — write each slide for its audience and so that its presenter can give it comfortably. SLIDE PARADIGMS (list_paradigms / get_paradigm) are the author\'s ways of making a kind of slide; `@paradigm` names the ones a deck or slide follows (a slide skill may be named there too; always-applied ones are in the spec) — read them before writing those slides. get_audience gives the folder\'s audience in effect, as a reviewer reads a deck. PERSONA CHECKS (start_persona_check → record_persona_check per persona → get_persona_checks) predict how each audience persona takes each slide and how the presenter gives it, against the plan\'s targets (a slide should EXCEED them); the person usually starts one in MDP as an AI job (get_ai_jobs). GENERATION STRATEGIES (list_strategies / get_strategy; write_strategy to propose one) are the person\'s designed ways of making a deck — steps and branches on the checks\' numbers; a run goes ONE step at a time: start_strategy → do the step → finish_strategy_step → … (MDP decides the branches; get_strategy_run resumes one).',
  'Asked to REVIEW a deck with AI: call review_readiness first — it says what is in place and what is left; in Claude Code the /mdp-review-loop skill runs the reviewer and reviser subagents.',
  'AI JOBS: the person queues work for an AI in MDP (a story to build, an icon to draw, a persona check …). Told "do MDP\'s pending jobs" / 「MDP の保留中の作業を実行して」: get_ai_jobs, then for each queued job start_ai_job {id} (its procedure comes back), do it, and end with finish_ai_job — the person follows your update_ai_job notes in MDP\'s AI Jobs panel. Work you start on your own may be recorded the same way (start_ai_job {kind, path}).',
].join(' ');

function mount(app, deps) {
  const { spaces, webspaces, walk, lockHolder, pokeClients, assetDir, gitTarget } = deps;

  // ---- the workspace a call runs against ------------------------------------
  const workspaceFor = (req, user) => ({
    key: user,
    // Read or write ONE path, through the deployment's own permission model. A path
    // outside what this user may reach reports "not found" — the same answer the
    // file tree gives them, revealing nothing about what exists elsewhere.
    resolve(rel, mode) {
      // inside a read-only git link (`<name>.mdpgitrepos/…`): read as this person, never written
      const g = gitTarget ? gitTarget(req, rel) : null;
      if (g) {
        if (mode === 'w') throw new Error(`"${rel}" is inside a read-only link to a git repository: change it on the repository's host, or in a clone of it, and push it.`);
        return g;
      }
      const loc = webspaces.locate(spaces, req, rel);
      if (!loc || !webspaces.canRead(spaces, req, loc) || !loc.abs) {
        throw new Error(`"${rel}" is not in your workspace (see list_decks).`);
      }
      if (mode === 'w') {
        if (!webspaces.canWrite(spaces, req, loc)) throw new Error(`"${rel}" is read-only for you.`);
        // Someone editing that file in MDP right now would lose their work to a
        // background write — the same advisory lock the editor itself respects.
        const holder = lockHolder(loc.abs);
        if (holder && holder !== user) throw new Error(`"${rel}" is open for editing by ${holder} right now. Try again once they are done.`);
      }
      return { kind: 'local', abs: loc.abs };
    },
    tree: () => webspaces.tree(spaces, req, walk),
    relay: (method, params, timeoutMs) => relay(user, method, params, timeoutMs),
    assetPath: (rel) => path.join(assetDir, rel),
    readingCpm: () => 320,
  });

  // ---- what "live" means without a live editor -------------------------------
  // The bridge asks the editor window for these. Here: the ones about a person's
  // own editor state are answered locally (there is no such state on a server, and
  // the tool falls back to the file), the rest go to the headless renderer.
  const LOCAL = {
    // No unsaved buffer to consult -> the file on disk IS the deck.
    getDeckText: () => ({ open: false }),
    setOpenDeckText: () => ({ applied: false }),
    // A write from an AI should show up in the browsers that have this workspace open.
    refreshTree: () => { pokeClients(); return { ok: true }; },
    contentChanged: () => { pokeClients(); return { ok: true }; },
    glossaryChanged: () => { pokeClients(); return { ok: true }; },
    // a review / flow written beside a deck: the browsers list their tree again
    reviewChanged: () => { pokeClients(); return { ok: true }; },
    // personas, paradigms, a deck's plan written by an AI (app/aiTools.cjs)
    aiChanged: () => { pokeClients(); return { ok: true }; },
    // The desktop asks the user to review an AI-authored asset before saving it.
    // There is nobody at this screen; the write is already limited to the folders
    // this user may write, and write_asset says so in its result.
    confirmAssetWrite: (params) => ({
      approved: true,
      note: params && params.hasScript
        ? 'No one reviewed this file before it was saved (there is no dialog on a shared server) — tell the user what its <script> does.'
        : 'No one reviewed this file before it was saved (there is no dialog on a shared server).',
    }),
    activeDeck: () => { throw new Error('There is no editor window on this server — pass "path" (or "deck") explicitly; list_decks shows what is there.'); },
    openDeck: () => { throw new Error('There is no editor window on this server — tools take a "path" instead of opening a deck.'); },
    saveDeck: () => { throw new Error('Writes go straight to the file here; there is no unsaved editor buffer to save.'); },
    reloadDeck: () => { throw new Error('Writes go straight to the file here; there is nothing to reload.'); },
    gotoSlide: () => { throw new Error('There is no editor window on this server.'); },
    insertAtCursor: () => { throw new Error('There is no cursor on this server — edit with patch_deck / replace_slide / append_slide.'); },
  };
  const relay = async (user, method, params, timeoutMs) => {
    if (LOCAL[method]) return LOCAL[method](params);
    return render.call(user, method, params, timeoutMs);
  };

  // ---- MCP (JSON-RPC 2.0 over HTTP POST) -------------------------------------
  const toolsFor = () => TOOLS.filter((t) => !DESKTOP_ONLY.has(t.name) && (render.enabled() || !NEEDS_RENDERER.has(t.name)));

  app.post('/mcp', async (req, res) => {
    const user = webspaces.userOf(spaces, req);
    if (!user) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unidentified user' } });
    const msg = req.body || {};
    const { id, method, params } = msg;
    const ok = (result) => res.json({ jsonrpc: '2.0', id, result });

    // Notifications carry no id and take no response.
    if (typeof method === 'string' && method.startsWith('notifications/')) return res.status(202).end();
    if (method === 'initialize') {
      return ok({
        protocolVersion: (params && params.protocolVersion) || DEFAULT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({ tools: toolsFor() });
    if (method === 'resources/list') return ok({ resources: [] });
    if (method === 'resources/templates/list') return ok({ resourceTemplates: [] });
    if (method === 'prompts/list') return ok({ prompts: [] });
    if (method === 'tools/call') {
      const name = params && params.name;
      if (!toolsFor().some((t) => t.name === name)) {
        return ok({ content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true });
      }
      try {
        const result = await bridge.callToolFor(workspaceFor(req, user), name, (params && params.arguments) || {});
        return ok({ content: toContent(result) });
      } catch (e) {
        // A failed tool is an ANSWER, not a transport error: the AI should read it
        // and try something else.
        return ok({ content: [{ type: 'text', text: String((e && e.message) || e) }], isError: true });
      }
    }
    if (id === undefined) return res.status(202).end();
    return res.json({ jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } });
  });

  // MCP hosts may probe for a server-sent-events channel; this endpoint is
  // stateless request/response, so say so plainly instead of hanging.
  app.get('/mcp', (req, res) => res.status(405).json({ error: 'POST JSON-RPC to this endpoint (no SSE channel).' }));
}

module.exports = { mount };
