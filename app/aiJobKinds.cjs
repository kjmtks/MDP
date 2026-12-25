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

// the steps a job's params name (`steps`; `beats` as MDP ≤ 1.6 named them)
const stepsOf = (p) => { const v = p.steps != null ? p.steps : p.beats; return Array.isArray(v) ? v.filter((x) => x != null && x !== '') : []; };
const stepsArg = (p) => { const v = stepsOf(p); return v.length ? `, steps: ${JSON.stringify(v)}` : ''; };

const KINDS = {
  storyBuild: {
    label: 'Build the story graph',
    needsDeck: true,
    minutes: [3, 10],
    steps: (job) => [
      `1. get_story {path: "${job.deck}"} to see the story as it is (its notation comes with it; a deck whose story is still in an old flow file: move it in first with patch_story importFlow), and read the deck with read_deck (a few slides at a time).`,
      '2. The knowledge: the graphs the deck names (get_knowledge); none → find the folder\'s (list_files {glob: "**/*.kg.json"}) or make one where the decks that share it can reach it (patch_knowledge {create: true}): the concepts, definitions, examples and results the deck rests on, with relations named in free words (前提 where one must be understood before the other, 含む, 例 … — name them as the graph already does). Then patch_story setKnowledgeFiles.',
      '3. Write the story with patch_story: the sheet (setSheet — the scene, the audience\'s questions along the way, what should land), the TAGS (tag: ゴール = where the talk arrives, 含める = taught here, おさらい = known already, recalled briefly, 既知 = assumed known, no slide — get_story\'s `earlier` says what the decks before this one did with each node; the audience knows what they were taught), then the route: one step per node, on the slide where the talk takes it up (addStep {entry, slide}; the order of the steps is the order of the slides), side paths where something off the route should stay in mind, branches for backup slides. A deck still in the old form (@beat): convertBeats first. Keep the author\'s text where there is one.',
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
      '3. Reorder, merge and add slides so that they follow the route — knowledge before what needs it, the goals reached, the questions of the sheet raised before they are answered (patch_story moveStep moves a step with its slides; patch_deck, replace_slide, edit_slides … for the slides themselves).',
      '4. save_deck, then analyze_story and check_deck; report what is left.',
    ],
  },
  storySuggest: {
    label: 'Suggest a better story',
    needsDeck: true,
    minutes: [2, 6],
    steps: (job) => [
      `1. get_story {path: "${job.deck}"}, analyze_story, get_knowledge for its graphs, and read the deck with read_deck.`,
      '2. Do NOT write anything. Propose, as changes to the route (a step added, moved, removed or replaced by another node; a node visited earlier or later; a side path; a goal; a question of the sheet), how to make the story easier to follow for its audience (get_slide_plan names who each page is for; get_persona tells who they are).',
      '3. Put the proposal in the finish_ai_job summary — one line per change, the reason after it.',
    ],
  },
  // The stages of making a deck (the author's, 2026-12-20 and 12-25): the knowledge graph →
  // the tags (what this deck does with each node) → the route → the slide plan (how carefully
  // each step, how many slides, what is added) → the slides, step by step → trial and error
  // (the persona checks and the strategies have their own kinds). Each is made, then CHECKED
  // by an AI (knowledgeCheck, tagCheck, storyCheck, planCheck, slideCheck); `params.fix`
  // makes a build step answer its check's findings. A deck without a route skips the route
  // and the plan.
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
          '4. A graph read through a git link is read only here (get_story and get_knowledge say so): its findings cannot be applied — for each one, say in the summary what to change, so the person can make the change in a clone of its repository and push it (a finding you judge wrong: dismiss it with the reason). A graph in a clone (kept in git) is changed here like any other; the person commits and pushes it.',
          '5. The summary: the findings applied, dismissed (why) and left, and what the new check found.',
        ];
      }
      return [
        `1. get_story {path: "${job.deck}"} — the graphs the deck names (@knowledge) and its route (the steps); get_knowledge {path: <each graph>} — their nodes and links. None named: look for the folder's (list_files {glob: "**/*.kg.json"}).`,
        `2. What the graph should hold: what this deck (and the decks of its subject) rests on — read the deck (read_deck, a few slides at a time)${p.sources ? `, and the sources the person named: ${String(p.sources)}` : ' and the material beside it the folder points to (read_file, list_files)'}.`,
        '3. Build it up with patch_knowledge: a node per concept, definition, theorem, example or result — its kind, a one-line summary, its content (Markdown; formulas in TeX \\(…\\)), its sources — its level (1 = a main road, larger = more detail) — and the relations, named in free words (前提 where one must be understood before the other; name them as the graph already does — get_knowledge lists its `relations`). Reuse the nodes there are (by id); do not add twins. No graph yet: create one (patch_knowledge {path: "<folder>/<subject>.kg.json", create: true, label}) where the decks of the subject can share it — the folder\'s paradigms may say where —, then patch_story setKnowledgeFiles.',
        '4. get_knowledge again: fix the problems its check reports (`analysis`: a relation to no node, an isolated node that should be linked, a node without a summary, relation names that vary). Do not write slides or steps here.',
        '5. A graph read through a git link is read only here (get_knowledge says so): list in the summary what should change, for the person to make in a clone of its repository (or on its host) and push. A graph in a clone is changed here like any other; the person commits and pushes it.',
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
        '3. A graph kept in git (read through a git link, or in a clone) is checked like any other: MDP keeps its check outside the repository (checksAt). One read through a git link is read only here: record the fixes as operations all the same; the person makes them in a clone and pushes.',
        '4. The summary for the person: per graph the findings by severity, the major ones in a line each (at most five lines), and which can be applied with one click.',
      ];
    },
  },
  storyTags: {
    label: 'Tag the knowledge nodes',
    needsDeck: true,
    minutes: [2, 10],
    steps: (job) => {
      const p = job.params || {};
      if (p.fix) {
        return [
          `1. get_tag_checks {path: "${job.deck}"} — the newest tag check: the tags that do not hold (verdict, the kind they should have, issues, suggestion) and the nodes the goals need that no tag names (missing); get_story {path: "${job.deck}"} — the tags as they are now and \`earlier\` (what the decks before this one did with each node).`,
          '2. Mend the TAGS where the check found them doubtful or wrong (patch_story: tag {kind, node, replace: true} for another kind, untag, tag a missing node). A finding you judge wrong: leave the tag and say why in the summary. Do not draw the route or write slides here.',
          `3. analyze_story and fix its tag errors; then check the tags again: start_tag_check {path: "${job.deck}", onlyChanged: true, job: "${job.id}"} and follow its procedure (record_tag_check … done: true).`,
          '4. The summary: what you changed in the tags and why, and what the new check says.',
        ];
      }
      return [
        `1. get_story {path: "${job.deck}"} (the notation comes with it) — the graphs it names, the tags as they are, the route if it has one and \`earlier\`: what the decks before this one in its folder did with each node (taught, reviewed, assumed). get_knowledge for the graphs; get_slide_plan and get_persona for the audience; read the deck (read_deck) when it has slides.${p.brief ? ` The person's request: ${String(p.brief)}` : ''}`,
        '2. Tag the nodes with patch_story: ゴール (where the talk arrives; a few), 含める (taught in this deck), おさらい (known from before, recalled briefly), 既知 (assumed known: kept in mind, no slide — say where it was taught: tag {kind: "既知", node: "#mean", note: "第2回"}). What the audience knows depends on what it was taught before: a node an earlier deck taught is おさらい or 既知 here, not 含める — unless the audience personas say they will not have kept it. Tag what the goals need (by the graphs\' relations) that this audience does not know yet as 含める. A kind of the deck\'s own (発展, 触れない …: defineTag with its meaning) only where the folder\'s paradigms or the person ask for one. A deck with a route but no tags: routeToTags first, then adjust.',
        '3. Do not draw the route or write slides here — only the tags. Knowledge the goals need that no graph has: add it to the graph (patch_knowledge).',
        '4. analyze_story and fix its tag errors. The summary: the tags by kind, what you decided from the earlier decks and the personas, and what is left for the person.',
      ];
    },
  },
  tagCheck: {
    label: 'Check the tags',
    needsDeck: true,
    minutes: [2, 8],
    steps: (job) => {
      const p = job.params || {};
      const nodes = Array.isArray(p.nodes) && p.nodes.length ? `, nodes: ${JSON.stringify(p.nodes)}` : '';
      return [
        `1. start_tag_check {path: "${job.deck}", job: "${job.id}"${nodes}${p.onlyChanged ? ', onlyChanged: true' : ''}} — it returns the run's id, the tagged nodes to judge and the procedure.`,
        '2. Follow the procedure: judge each tagged node against the audience personas, the graphs and what the decks before this one did with it, and the nodes the goals need that no tag names; record with record_tag_check every few nodes (update_ai_job: progress {done, total} = the nodes); end with overall and done: true. Do not change the deck.',
        '3. The summary for the person: how many tags hold, the ones that do not with the kind they should have (at most five lines), and the nodes still to tag.',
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
          `1. get_story_checks {path: "${job.deck}"} — the newest story check: the sheet's verdict and the steps that do not hold (issues, suggestion); get_story {path: "${job.deck}"} — the story as it is now; get_knowledge for the nodes the route visits.`,
          '2. Mend the STORY where the check found it weak or broken (patch_story: addStep / moveStep / removeStep for a missing node or a wrong order, setStep {entry} for another node, setSheet / setSheetField for the sheet — the audience\'s questions, what should land). Knowledge a step needs that no graph has: add it to the graph (patch_knowledge). Keep what holds; do not write slide content here.',
          `3. analyze_story and fix its errors; then check the story again: start_story_check {path: "${job.deck}", onlyChanged: true, job: "${job.id}"} and follow its procedure (record_story_check … done: true).`,
          '4. The summary: what you changed in the story and why, and what the new check says.',
        ];
      }
      return [
        `1. get_story {path: "${job.deck}"} (the notation comes with it) and get_knowledge for the graphs it names; read the deck (read_deck) when it has slides.${p.brief ? ` The person's request: ${String(p.brief)}` : ''}`,
        '2. Draw the route with patch_story: the story sheet (setSheet — the scene, the audience\'s questions along the way, what should land, the conclusion), then the steps in the order the talk visits the nodes (addStep {entry: "#id"} — one node each; plain words for a point of this deck only). The TAGS say which nodes the route takes: every ゴール and 含める node on it, おさらい nodes briefly (a step, or a side path from the step that uses them), 既知 nodes not as steps (a side path when it helps). No tags yet: tag the goals and what the audience knows first (tag), or call routeToTags after the route and adjust. A step on slides that exist: addStep {entry, slide}; a step with no slides yet: addStep without slide (it gets an empty slide at the end; after: a step puts it after that step\'s slides). A deck still in the old form (@beat): convertBeats first. Side paths (addSidePath) for what to keep in mind off the route, with a label in words; branches (addBranch) for backup slides.',
        '3. Do not write slide content here — only the story\'s marks. Knowledge the route needs that no graph has: add it to the graph (patch_knowledge) rather than as the deck\'s own words, unless it belongs to this deck only.',
        '4. analyze_story and fix its errors (an id no graph has, a goal never reached, slides before the first step). The summary: the route as its numbered nodes, what you decided and what is left.',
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
        `1. start_story_check {path: "${job.deck}", job: "${job.id}"${stepsArg(p)}${p.onlyChanged ? ', onlyChanged: true' : ''}} — it returns the run's id, the steps to judge and the procedure.`,
        '2. Follow the procedure: walk the story as its audience, step by step, without the slides; record with record_story_check every few steps (update_ai_job: progress {done, total} = the steps) and the sheet; end with overall (line, retelling) and done: true. Do not change the deck.',
        '3. The summary for the person: how many steps hold, the steps that are weak or broken with their issue (at most five lines), the sheet\'s verdict, and the story as the audience would retell it.',
      ];
    },
  },
  storyPlan: {
    label: 'Plan the slides',
    needsDeck: true,
    minutes: [2, 10],
    steps: (job) => {
      const p = job.params || {};
      if (p.fix) {
        return [
          `1. get_plan_checks {path: "${job.deck}"} — the newest plan check: the budget's verdict and the steps whose plan does not fit (verdict, issues, proposal, suggestion); get_story {path: "${job.deck}"} — the plan as it is now.`,
          '2. Mend the PLAN where the check found it short (patch_story setPlan {step, …} — a proposal can be written as it is; setDeckPlan for the budget). A finding you judge wrong: leave the plan and say why in the summary. Do not write slide content here.',
          `3. Then check the plan again: start_plan_check {path: "${job.deck}", onlyChanged: true, job: "${job.id}"} and follow its procedure (record_plan_check … done: true).`,
          '4. The summary: what you changed in the plan and why, the total against the budget, and what the new check says.',
        ];
      }
      return [
        `1. get_story {path: "${job.deck}"} — the route (each step with its node's tags and its plan, if it has one), the deck's plan (the budget) and the slides on each step; get_slide_plan and get_persona for the audience; the folder's paradigms (bootstrap lists them; get_paradigm) — what each care means there, how long a slide or an exercise takes.${p.brief ? ` The person's request: ${String(p.brief)}` : ''}`,
        '2. Plan each step with patch_story setPlan {step, depth: 軽く | ふつう | 丁寧, slides (in all; 0 = it shares a slide with the step before), minutes, extras: ["演習: …（2 分）", "補足: …", "小テスト: …", "予想: …"]}: the care from the node\'s tags (ゴール → 丁寧, 含める → ふつう, おさらい / 既知 → 軽く) adjusted to the audience; the extras where the paradigms call for them (an exercise after a goal, a prediction before a surprise …). The deck\'s budget: setDeckPlan {minutes} when the person or the course names one; the steps\' minutes add up to it.',
        `3. Do not write slide content here — only the plan.${p.realize ? ' Then realizePlan: an empty slide for every slide the plan has and the deck does not yet.' : ''}`,
        '4. analyze_story and fix what it reports about the plan (a step over its slides, the total over the budget). The summary: the plan per step in one line each, the total minutes against the budget, and what is left for the person.',
      ];
    },
  },
  planCheck: {
    label: 'Check the slide plan',
    needsDeck: true,
    minutes: [2, 8],
    steps: (job) => {
      const p = job.params || {};
      return [
        `1. start_plan_check {path: "${job.deck}", job: "${job.id}"${stepsArg(p)}${p.onlyChanged ? ', onlyChanged: true' : ''}} — it returns the run's id, the steps with their plans and the procedure.`,
        '2. Follow the procedure: judge each step\'s plan against the audience personas, the folder\'s paradigms and the budget; record with record_plan_check every few steps (update_ai_job: progress {done, total} = the steps) and the budget; end with overall and done: true. Do not change the deck.',
        '3. The summary for the person: how many plans fit, the ones that do not with what to change (at most five lines), and the total against the budget.',
      ];
    },
  },
  storyGenerate: {
    label: 'Make the slides step by step',
    needsDeck: true,
    minutes: [5, 30],
    steps: (job) => {
      const p = job.params || {};
      const want = stepsOf(p);
      const which = want.length ? `the steps ${want.join(', ')}` : 'every step whose slides are still empty (get_story marks them skeleton)';
      return [
        `1. snapshot_deck {path: "${job.deck}"} first (the person compares with it in the Review panel → Changes).`,
        `2. get_story {path: "${job.deck}"} (the sheet says what the audience asks and what should land along the way), get_knowledge for the nodes the route visits (their content is the material), get_slide_spec for the notation, and get_slide_plan (whom each page is for).${p.fix ? ` These steps were found short by the newest slide check: get_slide_checks {path: "${job.deck}"} gives each one\'s missing / drift / suggestion — change their slides so that they carry what is missing, keep what already works (replace_slide / patch_deck for a small change, setStepSlides for a step written anew).` : ''}`,
        `3. Make the slides of ${which}, in order: for each, write its slides with patch_story {ops: [{op: "setStepSlides", step, slides: [markdown, …]}]} — one text per slide, no \`---\`, no story marks (the step's mark stays on its first slide; its plan stays after it). Follow the step's PLAN (get_story: how carefully, how many slides, what is added — an exercise, a supplement, a quiz, a prediction — with their minutes; a step without one: the care its node's tags suggest). The slides carry the step's node (what the knowledge graph says it is), make clear why it comes after the step before, and raise the sheet's question for that point before they answer it. Scripts (@script) when the deck has them.`,
        '   A deck WITHOUT a route (get_story says noRoute, or it has tags and no steps): there are no steps to write. Make the slides with patch_deck / append_slide so that the deck treats each tagged node as tagged — every ゴール reached, every 含める node taught, おさらい nodes recalled briefly, 既知 nodes used without being explained again.',
        '4. check_deck and fix what it reports; save_deck.',
        '5. Then check that the slides carry the story and the plan: start_slide_check {path, onlyChanged: true, job} and record each step — or each tagged node in a deck without a route — (record_slide_check … done: true). The summary: the steps (or nodes) made, the slide check\'s verdicts, what is left.',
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
        `1. start_slide_check {path: "${job.deck}", job: "${job.id}"${stepsArg(p)}${p.onlyChanged ? ', onlyChanged: true' : ''}} — it returns the run's id, the steps to read and the procedure.`,
        '2. Follow the procedure: read each step\'s slides against its node, the step before it, its plan and what the sheet says about that point — in a deck without a route, the whole deck against each tagged node —, and record with record_slide_check every few steps (update_ai_job: progress {done, total} = the steps or nodes); end with overall and done: true. Do not change the deck.',
        '3. The summary for the person: how many steps the slides carry, the steps that fall short with what is missing (at most five lines), and whether the slides or the story should change where they disagree (drift).',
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
