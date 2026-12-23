'use strict';
// What each kind of AI job asks of the AI — the PROCEDURE only (which MDP tools, in
// which order, what to record). What makes a deck, a story or a check good is the
// folder's: its slide skills and paradigms, its personas — the procedure tells the AI to
// read them, so a change of policy never needs a new MDP (the author, 2026-11-13).
// start_ai_job returns `instructions(job)`; the claude -p runner uses `subagents` (the
// Agent tool and MDP's agent definitions) and `minutes` (the confirmation's estimate).

const fs = require('fs');
const path = require('path');

const LANG_NOTE = {
  ja: 'Write everything meant for the person (update_ai_job notes, the finish_ai_job summary) in Japanese.',
  en: 'Write everything meant for the person (update_ai_job notes, the finish_ai_job summary) in English.',
};

function preface(job) {
  return [
    `This is MDP AI job ${job.id} (${job.kind})${job.deck ? ` for the deck ${job.deck}` : ''}: ${job.title}.`,
    'Use MDP\'s tools only. Say what you are doing with update_ai_job (a short note at each step; progress {done, total} when you know the count) — the person follows it in MDP\'s Jobs panel.',
    'End with finish_ai_job: a summary for the person (2–8 lines: what you did, what you found, what is left for them). If you cannot do it, call finish_ai_job with status "failed" and the reason.',
    'Decide what you can yourself and say in the summary what you decided and why. Only when you cannot go on without a decision that is the person\'s, ask it in one short message and wait for their answer (in MDP\'s own runner: end your turn without finish_ai_job — MDP shows your question and sends the answer back).',
    'What is GOOD is not in this procedure: read the folder\'s slide skills and paradigms that fit (bootstrap lists them; get_skill / get_paradigm) and follow them where they say more.',
    LANG_NOTE[job.lang === 'en' ? 'en' : 'ja'],
  ].join('\n');
}

const KINDS = {
  storyBuild: {
    label: 'Build the story graph',
    needsDeck: true,
    minutes: [3, 10],
    steps: (job) => [
      `1. get_story {path: "${job.deck}"} to see the story as it is (its notation comes with it; a deck whose story is still in an old flow file: move it in first with patch_story importFlow), and read the deck with read_deck (a few slides at a time).`,
      '2. The knowledge: the graphs the deck names (get_knowledge); none → find the folder\'s (list_files {glob: "**/*.kg.json"}) or make one where the decks that share it can reach it (patch_knowledge {create: true}): the concepts, definitions, examples and results the deck rests on, with relations named in free words (前提 where one must be understood before the other, 含む, 例 … — name them as the graph already does). Then patch_story setKnowledgeFiles.',
      '3. Write the story with patch_story: the sheet (setSheet; setSheetField goal / assumed — what the audience already knows needs no slide), then a beat per stretch of slides (addBeat {slide, knowledge, fields: 問い / 腹落ち / つなぎ}), side paths where something off the route should stay in mind, branches for backup slides. Keep the author\'s text where there is one.',
      '4. analyze_story and fix what it reports that you can; list the rest in the summary.',
    ],
  },
  storyReorganize: {
    label: 'Reorganize the slides to the story',
    needsDeck: true,
    minutes: [5, 20],
    steps: (job) => [
      `1. snapshot_deck {path: "${job.deck}"} first (the person compares with it in the Review panel → Changes).`,
      `2. get_story {path: "${job.deck}"} and analyze_story; read the deck with read_deck.`,
      '3. Reorder, merge and add slides so that they follow the route — knowledge before what needs it, the goals reached, a question opening each beat (patch_story moveBeat moves a beat with its slides; patch_deck, replace_slide, edit_slides … for the slides themselves).',
      '4. save_deck, then analyze_story and check_deck; report what is left.',
    ],
  },
  storySuggest: {
    label: 'Suggest a better story',
    needsDeck: true,
    minutes: [2, 6],
    steps: (job) => [
      `1. get_story {path: "${job.deck}"}, analyze_story, get_knowledge for its graphs, and read the deck with read_deck.`,
      '2. Do NOT write anything. Propose, as changes to the route (a beat added, moved, merged or split; knowledge visited earlier or later; a side path; a goal), how to make the story easier to follow for its audience (get_slide_plan names who each page is for; get_persona tells who they are).',
      '3. Put the proposal in the finish_ai_job summary — one line per change, the reason after it.',
    ],
  },
  // The author's four steps (2026-12-20): ① the knowledge graph → ② the route → ③ the
  // slides, beat by beat → ④ trial and error (the persona checks and the strategies have
  // their own kinds). Each of the first three is made, then CHECKED by an AI
  // (knowledgeCheck, storyCheck, slideCheck); `params.fix` makes a build step answer its
  // check's findings.
  knowledgeBuild: {
    label: 'Build up the knowledge graph',
    needsDeck: true,
    minutes: [3, 15],
    steps: (job) => {
      const p = job.params || {};
      if (p.fix) {
        return [
          `1. get_knowledge_checks {path: "${job.deck}"} — the newest knowledge check of each graph the deck names, with its open findings; get_knowledge_checks {path: <the graph>, run} has each finding in full (detail, suggestion, ops).`,
          '2. For each open finding: when its operations fit, apply them (record_knowledge_check {path: <the graph>, run, apply: [n]} — one write, the finding marked applied); otherwise make the change with patch_knowledge and mark it applied (record_knowledge_check {path, run, decisions: [{finding: n, status: "applied", note}]}). A finding you judge wrong: dismiss it with the reason as its note (status "dismissed"). Major ones first.',
          `3. Then check the graph again: start_knowledge_check {path: "${job.deck}", job: "${job.id}"} and follow its procedure (record_knowledge_check … done: true).`,
          '4. A graph kept in KJPortal (get_story marks it read only, its knowledge check with `kjportal`: repo, path, ref) has its check THERE: with KJPortal\'s MCP tools, kg_checks {repo, path, ref} gives its findings; make the changes in your KJPortal workspace (workspace_open {repo}, kg_edit, workspace_commit), record each decision with kg_check_record {repo, path, run, decisions: [{finding, status, note}]} and check it again with kg_check_start. Without those tools, list in the summary what its findings ask for.',
          '5. The summary: the findings applied, dismissed (why) and left, and what the new check found.',
        ];
      }
      return [
        `1. get_story {path: "${job.deck}"} — the graphs the deck names (@knowledge) and its beats; get_knowledge {path: <each graph>} — their nodes and links. None named: look for the folder's (list_files {glob: "**/*.kg.json"}).`,
        `2. What the graph should hold: what this deck (and the decks of its subject) rests on — read the deck (read_deck, a few slides at a time)${p.sources ? `, and the sources the person named: ${String(p.sources)}` : ' and the material beside it the folder points to (read_file, list_files)'}.`,
        '3. Build it up with patch_knowledge: a node per concept, definition, theorem, example or result — its kind, a one-line summary, its content (Markdown; formulas in TeX \\(…\\)), its sources — its level (1 = a main road, larger = more detail) — and the relations, named in free words (前提 where one must be understood before the other; name them as the graph already does — get_knowledge lists its `relations`). Reuse the nodes there are (by id); do not add twins. No graph yet: create one (patch_knowledge {path: "<folder>/<subject>.kg.json", create: true, label}) where the decks of the subject can share it — the folder\'s paradigms may say where —, then patch_story setKnowledgeFiles.',
        '4. get_knowledge again: fix the problems its check reports (`analysis`: a relation to no node, an isolated node that should be linked, a node without a summary, relation names that vary). Do not write slides or beats here.',
        '5. A graph read through a git link is read only here (get_knowledge says so). One kept in KJPortal (get_knowledge\'s `kjportal`: repo, path, ref) is changed there: with KJPortal\'s MCP tools, workspace_open {repo}, kg_edit (the same operations as patch_knowledge), workspace_commit — the person takes it into the branch. Without them, list in the summary what should change.',
        '6. The summary: the graph(s), the nodes and links added or changed, what the deck uses that the graph still lacks.',
      ];
    },
  },
  knowledgeCheck: {
    label: 'Check the knowledge graph',
    needsDeck: true,
    minutes: [3, 15],
    steps: (job) => {
      const p = job.params || {};
      const target = p.graph ? String(p.graph) : job.deck;
      return [
        `1. start_knowledge_check {path: "${target}", job: "${job.id}"} — ${p.graph ? 'a run for this graph' : 'a run for each graph the deck names'}, with the procedure; the deck's goals and story are the context.`,
        '2. Follow the procedure for each graph: read it whole (get_knowledge {path, content: true}), record the findings with record_knowledge_check as you go — with ops where graph operations make the fix — and end each run with overall and done: true (update_ai_job: progress {done, total} = the graphs). Do not change the graphs.',
        '3. A graph kept in KJPortal gets no run from MDP: start_knowledge_check gives its `kjportal` (repo, path, ref) instead. It is checked THERE: with KJPortal\'s MCP tools, kg_check_start with those arguments and its procedure (kg_check_record … done: true) — the person sees the findings on its checks page in KJPortal. Without those tools, say in the summary that it was not checked.',
        '4. The summary for the person: per graph the findings by severity, the major ones in a line each (at most five lines), and which can be applied with one click.',
      ];
    },
  },
  storyRoute: {
    label: 'Draw the route on the knowledge graph',
    needsDeck: true,
    minutes: [3, 12],
    steps: (job) => {
      const p = job.params || {};
      if (p.fix) {
        return [
          `1. get_story_checks {path: "${job.deck}"} — the newest story check: the sheet's verdict and the beats that do not hold (issues, suggestion); get_story {path: "${job.deck}"} — the story as it is now; get_knowledge for the nodes the beats visit.`,
          '2. Mend the STORY where the check found it weak or broken (patch_story: setBeat — its knowledge, fields 問い / 仕掛け / 腹落ち / つなぎ —, addBeat / moveBeat / removeBeat for a missing step or a wrong order, setSheet / setSheetField for the sheet). Knowledge a beat needs that no graph has: add it to the graph (patch_knowledge). Keep what holds; do not write slide content here.',
          `3. analyze_story and fix its errors; then check the story again: start_story_check {path: "${job.deck}", onlyChanged: true, job: "${job.id}"} and follow its procedure (record_story_check … done: true).`,
          '4. The summary: what you changed in the story and why, and what the new check says.',
        ];
      }
      return [
        `1. get_story {path: "${job.deck}"} (the notation comes with it) and get_knowledge for the graphs it names; read the deck (read_deck) when it has slides.${p.brief ? ` The person's request: ${String(p.brief)}` : ''}`,
        '2. Draw the route with patch_story: the story sheet (setSheet; setSheetField goal = where the audience must get, assumed = what they already know — kept in mind, no slide needed), then the beats in order (addBeat: title, the knowledge it visits — #id of a graph node —, fields 問い / 仕掛け / 腹落ち / つなぎ / 時間). A beat on slides that exist: addBeat {slide}; a beat with no slides yet: addBeat without slide (it gets an empty slide at the end; after: a beat id puts it after that beat). Side paths (addSidePath) for what to keep in mind off the route, with a label in words; branches (addBranch) for backup slides.',
        '3. Do not write slide content here — only the story\'s marks. Knowledge the route needs that no graph has: add it to the graph (patch_knowledge) rather than as the deck\'s own words, unless it belongs to this deck only.',
        '4. analyze_story and fix its errors (knowledge used before what it needs, a goal never reached, beats in a row with no question). The summary: the route in one line per beat, what you decided and what is left.',
      ];
    },
  },
  storyCheck: {
    label: 'Check the story',
    needsDeck: true,
    minutes: [3, 10],
    steps: (job) => {
      const p = job.params || {};
      return [
        `1. start_story_check {path: "${job.deck}", job: "${job.id}"${Array.isArray(p.beats) && p.beats.length ? `, beats: ${JSON.stringify(p.beats)}` : ''}${p.onlyChanged ? ', onlyChanged: true' : ''}} — it returns the run's id, the beats to judge and the procedure.`,
        '2. Follow the procedure: walk the story as its audience, beat by beat, without the slides; record with record_story_check every few beats (update_ai_job: progress {done, total} = the beats) and the sheet; end with overall (line, retelling) and done: true. Do not change the deck.',
        '3. The summary for the person: how many beats hold, the beats that are weak or broken with their issue (at most five lines), the sheet\'s verdict, and the story as the audience would retell it.',
      ];
    },
  },
  storyGenerate: {
    label: 'Make the slides beat by beat',
    needsDeck: true,
    minutes: [5, 30],
    steps: (job) => {
      const p = job.params || {};
      const which = Array.isArray(p.beats) && p.beats.length ? `the beats ${p.beats.join(', ')}` : 'every beat whose slides are still empty (get_story marks them skeleton)';
      return [
        `1. snapshot_deck {path: "${job.deck}"} first (the person compares with it in the Review panel → Changes).`,
        `2. get_story {path: "${job.deck}"}, get_knowledge for the nodes the beats visit (their content is the material), get_slide_spec for the notation, and get_slide_plan (whom each page is for).${p.fix ? ` These beats were found short by the newest slide check: get_slide_checks {path: "${job.deck}"} gives each one\'s missing / drift / suggestion — change their slides so that they carry what is missing, keep what already works (replace_slide / patch_deck for a small change, setBeatSlides for a beat written anew).` : ''}`,
        `3. Make the slides of ${which}, in order: for each, write its slides with patch_story {ops: [{op: "setBeatSlides", beat, slides: [markdown, …]}]} — one text per slide, no \`---\`, no story marks (the beat's mark stays on its first slide). The slides carry what the beat says: the knowledge it visits, the question first, the device, the insight where it lands, and the link to the next beat. Scripts (@script) when the deck has them.`,
        '4. check_deck and fix what it reports; save_deck.',
        '5. Then check that the slides carry the story: start_slide_check {path, onlyChanged: true, job} and record each beat (record_slide_check … done: true). The summary: the beats made, the slide check\'s verdicts, what is left.',
      ];
    },
  },
  slideCheck: {
    label: 'Check the slides against the story',
    needsDeck: true,
    minutes: [3, 12],
    steps: (job) => {
      const p = job.params || {};
      return [
        `1. start_slide_check {path: "${job.deck}", job: "${job.id}"${Array.isArray(p.beats) && p.beats.length ? `, beats: ${JSON.stringify(p.beats)}` : ''}${p.onlyChanged ? ', onlyChanged: true' : ''}} — it returns the run's id, the beats to read and the procedure.`,
        '2. Follow the procedure: read each beat\'s slides against what the beat says and record with record_slide_check every few beats (update_ai_job: progress {done, total} = the beats); end with overall and done: true. Do not change the deck.',
        '3. The summary for the person: how many beats the slides carry, the beats that fall short with what is missing (at most five lines), and whether the slides or the story should change where they disagree (drift).',
      ];
    },
  },
  personaIcon: {
    label: 'Draw a persona\'s icon',
    needsDeck: false,
    minutes: [1, 2],
    steps: (job) => {
      const p = job.params || {};
      // the persona's own file when the panel gave it, else its name in the deck's folder
      const who = p.file ? `file: "${p.file}"` : `name: "${p.name}", kind: "${p.kind || 'audience'}"${job.deck ? `, deck: "${job.deck}"` : ''}`;
      return [
        `1. get_persona {${who}} — who they are.`,
        `2. Draw their bust (head and shoulders) in simple flat shapes, mostly in ${p.color || 'the persona\'s colour'}, as a square SVG: viewBox="0 0 64 64", a plain background, no text, no script, no external references. Keep the face friendly and the figure in the middle (it is shown in a circle).`,
        `3. set_persona_icon {${who}, svg}.`,
      ];
    },
  },
  // persona checks (app/personaChecks.cjs): each persona reads the deck on its own — a
  // subagent per persona (the kit's agents; claude -p gets them from `agents`)
  audienceCheck: {
    label: 'Audience check',
    needsDeck: true,
    minutes: [4, 15],
    subagents: true,
    agents: (job, server) => kitAgent('mdp-audience-persona', server),
    steps: (job) => [
      `1. start_persona_check {${checkArgs(job, 'audience')}} — it returns the run's id, each persona with its file and the slides it reads (never their targets: a reader told what a slide aims at leans toward it), the reading procedure and the scale.`,
      '2. Each persona reads the deck on its own: give every persona to the subagent mdp-audience-persona — all of them at once when you can — with only the deck path, the run id and the persona\'s name; it reads its part of the check and records its own results. Without that subagent, read as each persona yourself, one after another, following the procedure, and record with record_persona_check as you go.',
      '3. update_ai_job as each persona finishes (progress {done, total} = the personas).',
      '4. get_persona_checks {path, run} for the numbers. The summary for the person: the share of slide × persona that exceed their target (weighted by the targets), the slides that fall short and for whom (at most five lines), and each persona\'s overall line as they said it. When the run read control slides again (\`drift\`), say how far they moved: a difference between two checks smaller than that is chance. Do not change the deck.',
    ],
  },
  presenterCheck: {
    label: 'Presenter check',
    needsDeck: true,
    minutes: [3, 12],
    subagents: true,
    agents: (job, server) => kitAgent('mdp-presenter-coach', server),
    steps: (job) => [
      `1. start_persona_check {${checkArgs(job, 'presenter')}} — it returns the run's id, the presenter persona(s) with the file and the slides they read (not the comfort each one aims at), the procedure and the scales.`,
      '2. Give each presenter persona to the subagent mdp-presenter-coach with only the deck path, the run id and the persona\'s name; it records its own results. Without that subagent, do it yourself following the procedure, recording with record_persona_check as you go.',
      '3. get_persona_checks {path, run} for the numbers. The summary for the person: how many slides they can give comfortably (against the target), the slides to prepare first, the preparation time, and the three things to understand first. Do not change the deck — the presenter decides.',
    ],
  },
  // a generation strategy (app/strategy.cjs): MDP gives the steps one at a time
  strategyRun: {
    label: 'Run a strategy',
    needsDeck: true,
    minutes: [15, 90],
    subagents: true,
    agents: (job, server) => ({
      ...kitAgent('mdp-audience-persona', server), ...kitAgent('mdp-presenter-coach', server),
      ...kitAgent('mdp-lecture-reviewer', server), ...kitAgent('mdp-lecture-reviser', server),
    }),
    steps: (job) => {
      const p = job.params || {};
      // the person chose in the Strategy panel: continue the run in progress, or stop it
      // and start anew (`replace`); otherwise a new run
      const first = p.continueRun
        ? `1. get_strategy_run {path: "${job.deck}", run: "${String(p.continueRun)}"} — the person asked to CONTINUE this run: it gives the step the run is at with its instructions (start nothing new).`
        : `1. start_strategy {path: "${job.deck}", strategy: ${JSON.stringify(String(p.strategy || '標準'))}, job: "${job.id}"${p.brief ? `, brief: ${JSON.stringify(String(p.brief))}` : ''}${p.replace ? ', replace: true' : ''}} — MDP starts the run and gives you its first step with the instructions. (When it says a run is in progress — this job is being continued —, get_strategy_run {path: "${job.deck}"} gives the step it is at.)`;
      return [
        first,
        '2. Do that step exactly as its instructions say (subagents where they name them), then finish_strategy_step as they say — MDP records it, decides the branches from the numbers and gives you the next step. update_ai_job at every step: "round 2 · audience check", progress {done, total} when you know it.',
        '3. Repeat until finish_strategy_step answers that the run has ended. Then finish_ai_job: the rounds and how the numbers went (its lines), what was made or changed, what is left for the person.',
      ];
    },
  },
  custom: {
    label: 'A request',
    needsDeck: false,
    minutes: [1, 15],
    steps: (job) => [String((job.params && job.params.prompt) || '(no request text)')],
  },
};

// start_persona_check's arguments from the job (the Checks panel's choices)
function checkArgs(job, kind) {
  const p = job.params || {};
  return [
    `path: "${job.deck}"`, `kind: "${kind}"`, `job: "${job.id}"`,
    ...(Array.isArray(p.personas) && p.personas.length ? [`personas: ${JSON.stringify(p.personas)}`] : []),
    ...(p.slides ? [`slides: ${JSON.stringify(p.slides)}`] : []),
    ...(p.onlyChanged ? ['onlyChanged: true'] : []),
    ...(p.onlyChanged && Number.isInteger(p.controls) ? [`controls: ${p.controls}`] : []),
  ].join(', ');
}

/** A kit agent (app/claude-review/agents/<name>.md — the file Claude Code users install)
 *  as claude -p's `--agents` entry: ONE text for both. Its tools are listed for both
 *  server names (MDP, mdp); here they become the run's (`mcp__<server>__…`). */
function kitAgent(name, server) {
  let raw;
  try { raw = fs.readFileSync(path.join(__dirname, 'claude-review', 'agents', `${name}.md`), 'utf8'); } catch { return null; }
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return null;
  const field = (k) => ((new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(m[1]) || [])[1] || '').trim();
  const tools = [...new Set(field('tools').split(',').map((t) => t.trim()).filter(Boolean)
    .map((t) => { const x = /^mcp__[^_]+(?:_[^_]+)*?__(.+)$/.exec(t); return x ? `mcp__${server}__${x[1]}` : t; }))];
  return { [name]: { description: field('description'), prompt: m[2].trim(), tools } };
}

const kindOf = (k) => {
  const kind = KINDS[k];
  if (!kind) throw Object.assign(new Error(`Unknown AI job kind "${k}". Known: ${Object.keys(KINDS).join(', ')}.`), { status: 400 });
  return kind;
};

/** The whole procedure start_ai_job returns. */
function instructions(job) {
  const kind = kindOf(job.kind);
  return `${preface(job)}\n\nSteps:\n${kind.steps(job).join('\n')}`;
}

/** Register more kinds (the persona checks, strategy steps). */
function addKind(name, def) { KINDS[name] = def; }

/** The subagents a kind gives claude -p (`--agents`: {name: {description, prompt, tools}})
 *  — only kinds with `subagents: true` have them; an AI client uses its own. */
function agentsFor(job, server = 'mdp') {
  const kind = kindOf(job.kind);
  // `server` = the name MDP's MCP server has in the run (its tools are mcp__<server>__…)
  return kind.subagents && typeof kind.agents === 'function' ? kind.agents(job, server) : null;
}

module.exports = { KINDS, kindOf, instructions, addKind, agentsFor, kitAgent };
