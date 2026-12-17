'use strict';
// The MCP tools of generation strategies (2026-12-17; app/strategy.cjs):
//   list_strategies / get_strategy / write_strategy / delete_strategy — the strategies a
//   deck's folder sees (`<cdir>/strategy/<name>.json` over the .mdp chain, and the
//   built-ins); an AI's proposal is written with by "ai" and shown as such in MDP
//   start_strategy / finish_strategy_step / get_strategy_run / stop_strategy — a run: MDP
//   keeps its state, decides the branches from the numbers it computes and gives the AI
//   one step at a time
// Everything goes through app/aiService.cjs (area "strategy"), the same service as the
// Strategy panel. The bridge passes its helpers in.

const { createAiService } = require('./aiService.cjs');
const strategy = require('./strategy.cjs');
const jobsLib = require('./aiJobs.cjs');

const METHODS = new Set([
  'list_strategies', 'get_strategy', 'write_strategy', 'delete_strategy',
  'start_strategy', 'finish_strategy_step', 'get_strategy_run', 'stop_strategy',
]);

const VOCABULARY_NOTE = 'A strategy is {title, description, steps: [{id, type, …}]} — the first step is the start. Types: story (build / revise the story graph), generate (make / revise the slides from it), audienceCheck, presenterCheck (persona checks; personas?, onlyChanged?), review (a reviewer → reviser round), deckCheck, ask (question: what only the person can decide), branch ({if: {metric, op, value}, then, else, maxLoops?, onLimit?} — MDP decides it from numbers it computes; maxLoops = how often it may send the run BACK, then it goes to onLimit, by default the other way), done. A work step goes to `next` (default: the step written after it). story / generate take `use` (which results they reflect: audienceCheck, presenterCheck, review, ask — default the checks and answers of this run) and every step a `note` (more instructions for that step). Every loop must go through a branch with maxLoops.';

function createStrategyTools(h) {
  const { mdplink, vres, rly, wsKeyOf, currentDeckText, backupFiles, activeDeckPath, requireDeckPath, mdpChainDirs } = h;
  const notify = (baseDir, paths) => {
    rly(baseDir, 'aiChanged', { paths }, 5000).catch(() => rly(baseDir, 'refreshTree', { paths }, 5000).catch(() => {}));
  };
  const serviceFor = (baseDir) => createAiService({
    resolve: (rel, mode) => vres(baseDir, rel, mode),
    vfs: mdplink,
    changed: (paths) => notify(baseDir, paths),
    backup: (paths) => backupFiles(baseDir, paths),
    // only to tell a run whose job has ended (the runs' `orphaned`)
    jobs: { key: () => wsKeyOf(baseDir), runner: null },
  });
  const deckOf = async (p, baseDir) => (p.deck ? requireDeckPath(p.deck) : p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir).catch(() => ''));
  const chainOf = async (baseDir, deckPath) => mdpChainDirs(baseDir, deckPath || '');
  const cdirOf = (dir) => {
    const d = String(dir).trim().replace(/^[./\\]+$/, '').replace(/\/+$/, '');
    return d ? `${requireDeckPath(`${d}/x`).replace(/\/?x$/, '')}/.mdp` : '.mdp';
  };
  const vocabulary = () => ({
    types: Object.fromEntries(Object.entries(strategy.TYPES).map(([k, v]) => [k, v.help])),
    metrics: Object.fromEntries(Object.entries(strategy.METRICS).map(([k, v]) => [k, `${v.label} (${v.unit === 'share' ? 'a share: write 0.8 or "80%"' : v.unit})`])),
    ops: Object.keys(strategy.OPS),
  });
  // who runs it: MDP's own runner (claude -p) or an AI client
  const byOf = (baseDir, jobId) => {
    if (!jobId) return 'ai-client';
    try { if (jobsLib.sharedStore().get(wsKeyOf(baseDir), String(jobId)).runner === 'claude-p') return 'claude-p'; } catch { /* not a job here */ }
    return 'ai-client';
  };
  const deckText = async (baseDir, deckPath) => {
    const cur = await currentDeckText(baseDir, deckPath);
    if (cur.missing) throw new Error(`No deck at ${deckPath}.`);
    return cur.text;
  };

  async function handle(method, p, baseDir) {
    switch (method) {
      case 'list_strategies': {
        const deckPath = await deckOf(p, baseDir);
        const chain = await chainOf(baseDir, deckPath);
        const r = await serviceFor(baseDir).compute({ area: 'strategy', op: 'list', dirs: chain });
        return {
          ...(deckPath ? { deck: deckPath } : {}), ...r,
          note: 'A folder\'s strategy replaces a built-in or a parent\'s of the same name. get_strategy {name} has its steps; start_strategy {path, strategy} runs one on a deck (the person usually starts it in MDP as an AI job). by "ai" = an AI\'s proposal the person has not saved as their own.',
        };
      }
      case 'get_strategy': {
        const deckPath = await deckOf(p, baseDir);
        const chain = await chainOf(baseDir, deckPath);
        if (!p.name && !p.file) throw new Error('Give the strategy\'s `name`.');
        const r = await serviceFor(baseDir).compute({ area: 'strategy', op: 'get', dirs: chain, ...(p.file ? { path: String(p.file).replace(/\\/g, '/') } : { name: p.name }) });
        return { ...r, text: undefined, vocabulary: vocabulary(), note: VOCABULARY_NOTE };
      }
      case 'write_strategy': {
        const deckPath = await deckOf(p, baseDir);
        const chain = await chainOf(baseDir, deckPath);
        const name = strategy.checkName(p.name);
        const svc = serviceFor(baseDir);
        const content = p.strategy != null ? p.strategy : p.content;
        if (content == null) throw new Error('Give the strategy: `strategy` (an object) or `content` (its JSON text).');
        const list = await svc.listStrategies(chain);
        const found = list.find((s) => !s.builtin && s.name.toLowerCase() === name.toLowerCase());
        const cdir = typeof p.dir === 'string' ? cdirOf(p.dir) : found ? found.configDir : chain[chain.length - 1] || '.mdp';
        const path = `${cdir}/${strategy.STRATEGY_DIR}/${found && found.configDir === cdir ? found.name : name}.json`;
        const r = await svc.compute({ area: 'strategy', op: 'save', path, def: typeof content === 'string' ? undefined : content, text: typeof content === 'string' ? content : undefined, by: p.by == null ? 'ai' : String(p.by) });
        const errors = r.problems.filter((x) => x.level === 'error');
        return {
          saved: path, created: r.created, ...(r.backup ? { backup: r.backup } : {}),
          title: r.title, steps: r.steps, problems: r.problems, edges: r.edges,
          ...(r.overrides ? { overrides: r.overrides } : {}),
          note: errors.length
            ? `Written, but it cannot run until these are fixed: ${errors.map((e) => e.text).join(' ')}`
            : 'Written. MDP shows it as an AI proposal (by "ai") until the person saves it in the Strategy panel; start_strategy runs it.',
        };
      }
      case 'delete_strategy': {
        const deckPath = await deckOf(p, baseDir);
        const chain = await chainOf(baseDir, deckPath);
        const svc = serviceFor(baseDir);
        const name = strategy.checkName(p.name);
        const list = await svc.listStrategies(typeof p.dir === 'string' ? [cdirOf(p.dir)] : chain);
        const found = list.find((s) => !s.builtin && s.name.toLowerCase() === name.toLowerCase());
        if (!found) throw new Error(`No strategy file "${name}" in ${typeof p.dir === 'string' ? cdirOf(p.dir) : 'this folder\'s .mdp chain'} (a built-in cannot be deleted).`);
        const r = await svc.compute({ area: 'strategy', op: 'remove', path: found.path });
        const after = await svc.listStrategies(chain);
        const again = after.find((s) => s.name.toLowerCase() === name.toLowerCase());
        return { ...r, ...(again ? { note: `"${name}" now comes from ${again.builtin ? 'the built-ins' : again.configDir}.` } : {}) };
      }
      case 'start_strategy': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        const name = p.strategy || p.name;
        if (!name) throw new Error('Give the `strategy` to run (list_strategies).');
        const text = await deckText(baseDir, deckPath);
        const chain = await chainOf(baseDir, deckPath);
        const r = await serviceFor(baseDir).compute({
          area: 'strategy', op: 'start', deck: deckPath, text, dirs: chain, name,
          job: p.job ? String(p.job) : null, by: byOf(baseDir, p.job), brief: p.brief, replace: !!p.replace,
          lang: p.lang || (/[぀-ヿ㐀-鿿]/.test(text.slice(0, 4000)) ? 'ja' : 'en'),
        });
        return { path: deckPath, ...r, note: 'Do the step as `instructions` say, then finish_strategy_step — MDP gives the next one. If the conversation breaks off, get_strategy_run {path} gives the step the run is at.' };
      }
      case 'finish_strategy_step': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        if (!p.run) throw new Error('Give the `run` id (start_strategy returned it).');
        const text = await deckText(baseDir, deckPath);
        const chain = await chainOf(baseDir, deckPath);
        const r = await serviceFor(baseDir).compute({
          area: 'strategy', op: 'finish', deck: deckPath, text, dirs: chain, run: p.run,
          step: p.step, summary: p.summary, answer: p.answer, check: p.check, force: !!p.force,
        });
        return { path: deckPath, ...r };
      }
      case 'get_strategy_run': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        const cur = await currentDeckText(baseDir, deckPath);
        const svc = serviceFor(baseDir);
        const one = await svc.compute({ area: 'strategy', op: 'run', deck: deckPath, text: cur.missing ? '' : cur.text, run: p.run });
        if (!one.view) return { path: deckPath, ...one };
        const list = await svc.compute({ area: 'strategy', op: 'runs', deck: deckPath });
        const v = one.view;
        return {
          path: deckPath,
          runs: list.runs,
          run: one.run, ...(one.step ? { step: one.step } : {}), ...(one.instructions ? { instructions: one.instructions } : {}),
          ...(one.ended ? { ended: one.ended } : {}),
          lines: v.lines, trend: v.trend, history: v.history,
          strategy: { title: v.title, from: v.from, steps: v.def.steps, edges: v.edges },
          ...(v.brief ? { brief: v.brief } : {}),
          ...(v.orphaned ? { orphaned: true, jobStatus: v.jobStatus, note: `Its job ended (${v.jobStatus}) while the run was at "${v.current}" — continue it from that step, or stop_strategy.` } : {}),
        };
      }
      case 'stop_strategy': {
        const deckPath = await deckOf(p, baseDir);
        if (!deckPath) throw new Error('Give the deck: `path`.');
        if (!p.run) throw new Error('Give the `run` id.');
        return { path: deckPath, ...(await serviceFor(baseDir).compute({ area: 'strategy', op: 'stop', deck: deckPath, run: p.run, reason: p.reason, by: 'ai' })) };
      }
      default:
        throw new Error(`Unknown method ${method}`);
    }
  }

  return { handles: (m) => METHODS.has(m), handle, serviceFor };
}

module.exports = { createStrategyTools, METHODS, VOCABULARY_NOTE };
