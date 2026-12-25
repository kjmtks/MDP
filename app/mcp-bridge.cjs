// MDP MCP control bridge — a token-authenticated HTTP server on 127.0.0.1 that the
// stdio MCP proxy (app/mcp-server.cjs, launched by Claude Desktop) forwards tool
// calls to. File tools run here against the VFS (mdplink — so `.mdplink` local/SSH
// targets work); live tools are relayed to the renderer over IPC. Opt-in from
// Settings → MCP; while running, {port, token} is handshaked via
// ~/.mdp/mcp-bridge.json (deleted on stop/quit).

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const mdplink = require('./mdplink.cjs');
const skillsLib = require('./skills.cjs');
const glossaryLib = require('./glossary.cjs');
const { createReviewTools } = require('./reviewTools.cjs');
const { createStoryTools } = require('./storyTools.cjs');
const storyLib = require('./story.cjs');
const { createAiTools } = require('./aiTools.cjs');
const { createJobTools } = require('./jobTools.cjs');
const { createStrategyTools } = require('./strategyTools.cjs');
// advanceComment / splitBlocks (the deck's `---` blocks, fence- and comment-aware)
// live in app/deckBlocks.cjs — the story graph's endpoints split decks the same way.
const { advanceComment, splitBlocks, withoutPresenterParts } = require('./deckBlocks.cjs');
const { createFileTools } = require('./fileTools.cjs');

let ctx = null;         // { getBaseDir, getWindow, getAssetPath }

// ---- workspace indirection ---------------------------------------------------
// Every tool call runs against a WORKSPACE, threaded through as `baseDir`:
//   * a plain PATH string in the desktop app — paths resolve through the VFS
//     (`.mdplink` local/SSH targets included), live tools go to the editor window,
//     and assets come from the app bundle (`ctx`);
//   * a per-request OBJECT on the shared web server (app/mcp-web.cjs) — the
//     signed-in user's own resolver and permission model, a headless renderer for
//     the visual tools, and that deployment's asset dir. One bridge then serves
//     many users, with no way for a call to reach outside its requester's spaces.
// Nothing else in this file touches mdplink.resolve / relay / ctx: it all goes
// through these five helpers, so both worlds stay in step.
const vres = (b, rel, mode) => (typeof b === 'string' ? mdplink.resolve(b, rel) : b.resolve(rel, mode || 'r'));
const vtree = async (b) => (typeof b === 'string' ? ((await mdplink.buildTree(b)).nodes || []) : (await b.tree()));
const rly = (b, method, params, timeoutMs) => (typeof b === 'string' ? relay(method, params, timeoutMs) : b.relay(method, params, timeoutMs));
const assetPath = (b, rel) => (typeof b === 'string' ? ctx.getAssetPath(rel) : b.assetPath(rel));
// Reading speed (characters per minute) behind the talk-time estimate; the desktop
// takes the user's setting, a shared server the same 320 default it used to.
const readingCpm = (b) => (typeof b === 'string' ? (ctx.getReadingCpm ? ctx.getReadingCpm() : 320) : b.readingCpm());
let server = null;
let token = null;
let port = 0;

// MDP_MCP_BRIDGE moves it (as app/mcp-server.cjs reads it): a test's own bridge never
// takes the place of the person's running MDP.
const handshakeFile = () => process.env.MDP_MCP_BRIDGE || path.join(os.homedir(), '.mdp', 'mcp-bridge.json');

// ---- asset authoring: how to write each kind + how to find existing ones -----
const ASSET_KINDS = {
  module:  { sub: 'modules',  ext: '.mdpmod.xml' },
  effect:  { sub: 'effects',  ext: '.mdpfx.xml'  },
  theme:   { sub: 'themes',   ext: '.css'        },
  snippet: { sub: 'snippets', ext: '.json'       },
  skill:   { sub: 'skills',   ext: '/SKILL.md'   },   // a folder per skill
  glossary: { sub: 'glossary', ext: '.md'         },
};

// Detailed authoring contract per asset kind — what get_asset_templates teaches so an
// AI can WRITE a valid, self-describing asset (beyond the bare template).
const ASSET_GUIDES = {
  module: [
    'MODULE (.mdpmod.xml) — a reusable slide component. Root <module> with:',
    '• <name> — unique id, used in a deck as `<!-- @name arg: val -->`.',
    '• <type> — block | inline (default block). BLOCK wraps a body and is closed with `<!-- @end -->`; INLINE flows within text (no @end).',
    '• <description> — one line. <tags> — comma-separated (drives search/taxonomy).',
    '• <aiSpec> — CDATA: HOW an AI should USE the module (its params, body format, 1–2 examples). ALWAYS write this — it is exactly what get_module_spec serves; without it, AIs must guess.',
    '• <parameters> — <param name type default label desc … />. type = text | number | boolean | select | color. select carries options="a,b" or "a:Label,b:Label". number takes min/max/step/integer. A list param uses type="[number]" / "[text]".',
    '• <snippets> — optional insert examples: <snippet><category/><label/><text><![CDATA[…]]></text><description/></snippet>.',
    '• <render> — CDATA JS, compiled as new Function("args","sections","content", body); RETURN an HTML string.',
    '    · args = param values (strings; declared arrays arrive typed). sections = the body split on `<!-- @ -->`. content = sections[0] trimmed.',
    '    · BLOCK-with-body: return `\\n\\n<div class="mdp-mod-x">\\n\\n${content}\\n\\n</div>\\n\\n`. The BLANK LINES let the slide\'s Markdown+KaTeX pass render Markdown INSIDE the div; without them the body stays literal text.',
    '    · PITFALL: a <span> must NOT wrap a blank-line body — Markdown emits a <p>, which is invalid inside <span> and gets reparented (broken layout). Use <div style="display:inline"> instead.',
    '    · SELF-CLOSING: a block module whose render never references `sections`/`content` is auto self-closing — params-only, rendered in place, NO `<!-- @end -->`. Force with <selfClosing>true|false</selfClosing>.',
    '    · SECTIONED: a render that uses `sections` gets the body split on `<!-- @ -->` (exposed as `sectioned` metadata). Nesting works: separators/@end bind to the INNERMOST open block, so a sectioned module can live inside another\'s section.',
    '    · Fields you render with esc() are PLAIN TEXT — \\(math\\) will show literally there. Route math-bearing content through a blank-line-wrapped element instead, and say which fields are plain in the <aiSpec>.',
    '    · Escape user args (& < >). LaTeX in params works, but prefer the body for math.',
    '• <style> — CDATA CSS; scope every rule under a module class (e.g. .mdp-mod-x). Injected ONCE per module name (CSS-only edits need an app restart to re-show in a running app).',
    '• <script> — CDATA JS: `{ init(el, ctx) { … }, destroy() {} }`. ctx = {id, root, presenting, role (owner|mirror), syncId, getShared(), setShared(patch), onShared(cb), sendAction(a), onAction(cb), onCleanup(cb), tag, emit(topic,payload), onBus(topic,cb), onCommand(cb)}. Add class `mdp-interactive` to an element to suppress slide nav. If you inject raw $…$ / \\(…\\) HTML, call window.renderMathInElement(el) — the Markdown KaTeX pass skips injected HTML.',
    '    · CLEANUP RULE: init() re-runs on the SAME DOM (teardown removes bus subscriptions but NOT DOM listeners) — every addEventListener MUST be paired with removeEventListener inside ctx.onCleanup(), or one click will fire stale duplicate handlers.',
    '    · SHARED STATE STARTS EMPTY with each show (the slideshow, the narrated auto-play, the presenter view / output window opened): every state is dropped and init() runs again — the owner sets its initial state when ctx.getShared() is empty, a mirror shows a default until it arrives. Within a show the state is kept.',
    '    · App event bus (window.mdpBus / ctx.emit / ctx.onBus): free-form topics reach every surface (preview / slideshow / presenter / remote). Every directive accepts a `tag: NAME` argument; ctx.onCommand((action, args, done) => …) then receives `cmd:NAME` commands — from other modules, from @script markers ([[emit-wait: cmd:NAME play | label]] pauses the narration until you call done()), and from the presenter script pane where markers render as clickable chips. Run side effects (audio etc.) only when ctx.role === "owner". `narration:pause|resume|skip` topics control the narrated auto-play.',
    '    · TTS: window.mdpTts.speak(text, {lang, voice, speaker, serverVoice, instructions, rate, onProgress}) speaks with the user-configured narrator (Web Speech / VOICEVOX / an OpenAI-compatible TTS server such as Irodori-TTS, falling back to Web Speech when that engine is down; `voice` = Web Speech narrator, `speaker` = VOICEVOX style id, `serverVoice` = the TTS server\'s voice id, `instructions` = how to speak, e.g. "明るく弾んだ若い女性の声" — Irodori\'s Voice Design, Japanese only); mdpTts.stop() stops. See @speakcard / @speak for the reference implementation of cross-surface audio.',
    'FIND existing: get_slide_spec (module index) then get_module_spec(names) for full specs; read_module(path) for raw source.',
  ].join('\n'),
  effect: [
    'EFFECT (.mdpfx.xml) — a transition / in-slide build animation. Root <effect> with:',
    '• <name> — used as `<!-- @transition NAME duration=800 easing=ease-out direction=back -->` (whole slide) or `<!-- @build NAME -->` (one build step).',
    '• Phases: <enter> (appearing), <emphasis> (attention), <leave> (disappearing) — each with <css> (initial state) and <cssActive> (animated-to state). Most effects only need <enter>.',
    '• Drive animation with the engine vars: var(--mdp-fx-duration, 300ms), var(--mdp-fx-easing, ease), var(--mdp-fx-direction).',
    '• Phase-class hook (CSS or JS fallback): `.mdp-effect.NAME[data-mdp-phase="enter-active"]`.',
    'Example <enter>: <css>opacity:0; transform:translateY(12px); transition:all var(--mdp-fx-duration,300ms) var(--mdp-fx-easing,ease);</css><cssActive>opacity:1; transform:none;</cssActive>',
    'FIND existing: get_slide_spec (effect index) then get_effect_spec(names).',
  ].join('\n'),
  theme: [
    'THEME (.css) — overrides the slide DESIGN TOKENS (distinct from the app-chrome --app-* vars). Set overrides on :root; change only what you need — unset tokens inherit the base theme.',
    'Color tokens: --bg-color, --text-color, --accent-color, --muted-color, --border-color, --danger-color, --success-color, --warning-color, --info-color, --panel-bg, --panel-text, --panel-border, --panel-header-bg, --table-bg, --code-bg, --code-text, --inline-code-bg, --inline-code-text, --code-highlight-bg, --code-filename-bg/-text.',
    'Sizing tokens: --base-font-size, --section-title-size, --cover-title-size, --cover-subtitle-size, --code-font-size, --code-line-height, --radius-sm, --table-width, --table-radius, --cover-accent-width.',
    'FIND existing: list_themes; read_theme("default") to copy the exact token set before editing.',
  ].join('\n'),
  snippet: [
    'SNIPPET file (.json in .mdp/snippets/) — insertable text snippets grouped by category. Content = a JSON ARRAY of categories:',
    '[ { "category": "My Group", "items": [ { "label": "Callout", "text": "<!-- @callout -->\\n…\\n<!-- @end -->\\n", "description": "optional" } ] } ]',
    'Each item: label (menu text), text (inserted verbatim at the cursor — use \\n for newlines), description (optional). A category whose name matches a built-in group MERGES into it.',
    'FIND existing: list_snippets.',
  ].join('\n'),
  skill: [
    'SKILL (.mdp/skills/<name>/SKILL.md) — the author\'s GUIDE for making slides in this folder. The slide spec lists every skill of a deck\'s folder, and an AI reads the ones that fit with get_skill before writing. Same format as Agent Skills (Claude Code / claude.ai can use the folder as-is):',
    '• Frontmatter between `---` lines: `name` (= the folder name), `description` — ONE line saying WHAT it covers and WHEN to read it; it is all the index shows, so be specific ("Read before writing or revising lecture slides: notation, definitions, one message per slide"). Optional `always: true` puts the whole text into the slide spec — reserve it for the folder\'s main expression guide and keep that one short.',
    '• Body: concrete, checkable rules, each with a short good/bad example ("Title = the slide\'s claim as a sentence — ✗ 実験結果 ✓ 提案法は誤差を半減した") — not general advice. Organise by topic (message & structure, wording, numbers & math, figures & tables, emphasis & colour, which MDP modules to use for what).',
    '• End with a `## Checklist` section of 5–12 yes/no items: check_deck / verify:true hand them back so every deck gets reviewed against them.',
    '• Optional reference files next to SKILL.md (an exemplary deck, a glossary) — name them in the body; get_skill(name, file) reads them.',
    '• A nearer .mdp\'s skill of the same name REPLACES a parent\'s (a subfolder can override the house guide).',
    '• When the user corrects your slides ("don\'t …", "always …"), offer to record the rule in the folder\'s skill so the next deck gets it right: patch_skill with `append` adds it under the right heading.',
    'WRITE with write_skill (new skill / full rewrite), patch_skill (exact-text edits, `append` a rule, `description` / `always`), delete_skill. Overwritten and deleted files are backed up to .mdp/mcp-backups.',
    'FIND existing: get_skill() (no name) lists the skills for a deck\'s folder.',
  ].join('\n'),
  glossary: [
    'GLOSSARY (.mdp/glossary/<name>.md) — how the NARRATOR reads a field\'s terms. Every deck beneath the folder reads each term with its reading in the narrated auto-play, the narrated videos and the rehearsal, as if its script had a ruby [[term|reading]] there — so no deck has to spell the readings out. One file per FIELD (machine-learning, statistics, 倫理…), reused by every deck of the field; a folder may have several.',
    '• The terms are Markdown table rows: the columns 用語 / term and 読み / reading (else the first two); a third column (メモ / note) is for people. Text around the table is free.',
    '• Frontmatter (optional): `description` — one line, the field it covers; `lang` — the narration language its readings are for (ja, en …). Without one, Japanese readings mean ja. A ja glossary never reads an English line (an English deck gets its own `lang: en` glossary).',
    '• Matching: as written — case-sensitive; a Latin term only as a whole word ("SHAP" is not read inside "SHAPE"); a space where Latin meets Japanese may stand or not ("Shapley 値" = "Shapley値"); the longest term wins ("Shapley値" before "Shapley"). Never inside a ruby, a marker, a formula or `code`.',
    '• A ruby written in a script still wins (for a reading only that sentence needs). Captions, the presenter view and the talk time show the term as written.',
    '• Cascade: a nearer .mdp\'s glossary of the same NAME replaces a parent\'s; on a TERM, the nearer glossary wins.',
    '• What belongs: terms a TTS misreads that RECUR in the field — acronyms (SHAP シャップ, ROC アールオーシー), names (Shapley シャプレー), field readings (重み おもみ, 標本 ひょうほん). A reading that one sentence needs stays a ruby in that script.',
    'WRITE with write_glossary (a new glossary or a full rewrite: `terms` or `content`), patch_glossary (`set` terms — added, or changed in place —, `remove` terms, `description` / `lang`), delete_glossary. Overwritten and deleted files are backed up to .mdp/mcp-backups.',
    'FIND existing: get_glossary() lists the glossaries a deck\'s folder reads; get_glossary(terms: […]) looks terms up; get_narration shows a slide\'s narration as spoken.',
  ].join('\n'),
};

// ---- slide skills: what the AI has read --------------------------------------
// The spec INDEXES a folder's skills (and inlines the `always` ones); the AI is told
// to read the ones that fit with get_skill. Remember what it read — per workspace,
// for a few hours (an MCP session has no id here) — so the write tools can remind
// it of skipped skills and check_deck can hand back the checklists in play.
const SKILL_READ_TTL = 3 * 60 * 60 * 1000;
const SKILL_REMIND_EVERY = 10 * 60 * 1000;
const skillReads = new Map();      // `${workspace}\0${skill path}` → ms
const skillReminded = new Map();   // `${workspace}\0${chain}` → ms
const wsKeyOf = (b) => (typeof b === 'string' ? b : b.key);
function markSkillsRead(baseDir, skills) {
  const now = Date.now();
  for (const s of skills) skillReads.set(`${wsKeyOf(baseDir)}\0${s.path}`, now);
  if (skillReads.size > 5000) {
    for (const [k, t] of skillReads) if (now - t > SKILL_READ_TTL) skillReads.delete(k);
  }
}
const skillWasRead = (baseDir, s) => Date.now() - (skillReads.get(`${wsKeyOf(baseDir)}\0${s.path}`) || 0) < SKILL_READ_TTL;
const readerOf = (baseDir) => (rel) => vres(baseDir, rel);

async function skillsForChain(baseDir, chain) {
  try { return await skillsLib.listSkills(chain, readerOf(baseDir), mdplink); } catch { return []; }
}
// The chain's SLIDE PARADIGMS (.mdp/paradigm/<name>/PARADIGM.md) — the skills moved there
// (2026-12-17) are read as these, so they count wherever a skill counts.
async function paradigmsForChain(baseDir, chain) {
  try { return await skillsLib.listGuides(chain, readerOf(baseDir), mdplink, { sub: skillsLib.PARADIGM_DIR, file: skillsLib.PARADIGM_FILE }); } catch { return []; }
}
const guideLine = (s, kind) => ({ name: s.name, ...(kind ? { kind } : {}), description: s.description, ...(s.always ? { always: true } : {}) });

// After a write: name the skills of the deck's folder the AI has not read — at most
// every SKILL_REMIND_EVERY per folder, so it stays a nudge, not noise.
async function skillNudge(baseDir, deckPath) {
  const chain = await mdpChainDirs(baseDir, deckPath).catch(() => null);
  if (!chain) return null;
  const [skills, pars] = await Promise.all([skillsForChain(baseDir, chain), paradigmsForChain(baseDir, chain)]);
  const unread = [...skills.map((s) => [s, '']), ...pars.map((s) => [s, 'paradigm'])].filter(([s]) => !skillWasRead(baseDir, s));
  if (!unread.length) return null;
  const key = `${wsKeyOf(baseDir)}\0${chain.join('|')}`;
  if (Date.now() - (skillReminded.get(key) || 0) < SKILL_REMIND_EVERY) return null;
  skillReminded.set(key, Date.now());
  return {
    unread: unread.map(([s, kind]) => ({ name: s.name, ...(kind ? { kind } : {}), description: s.description })),
    note: 'This deck\'s folder has slide skills / slide paradigms (the author\'s guides) you have not read in this session. Read the ones that fit with get_skill(name) (a paradigm: get_paradigm(name) too) and revise what you wrote to follow them.',
  };
}

// For check_deck / verify: the checklists of the skills in play (always-applied or
// read), plus the names of the ones not read yet.
async function skillReview(baseDir, deckPath) {
  const chain = await mdpChainDirs(baseDir, deckPath).catch(() => null);
  if (!chain) return null;
  const skills = await skillsForChain(baseDir, chain);
  const inPlay = skills.filter((s) => s.always || skillWasRead(baseDir, s));
  const checklist = inPlay.filter((s) => s.checklist.length).map((s) => ({ skill: s.name, items: s.checklist }));
  const unread = skills.filter((s) => !inPlay.includes(s)).map((s) => s.name);
  if (!checklist.length && !unread.length) return null;
  return {
    ...(checklist.length ? { checklist, note: 'Review the deck against every item (look at render_slides where needed) and fix what fails before reporting done.' } : {}),
    ...(unread.length ? { unread, unreadNote: 'Skills of this folder you have not read — get_skill(name) and check whether they apply.' } : {}),
  };
}

// ---- slide skills: writing (write_skill / patch_skill / delete_skill) ------------
const SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

// Where a skill change goes: an explicit `dir` (the folder whose .mdp; "" = the
// workspace root), else the skill's current home in the deck's chain — edited in
// place, which may be a PARENT folder's .mdp — else, for a new skill, the deck's
// nearest .mdp.
async function skillTarget(baseDir, p, { withShadowed = false } = {}) {
  const name = String(p.name ?? '').trim();
  if (!SKILL_NAME_RE.test(name)) throw new Error('"name" must be the skill\'s folder name: letters, digits, - and _.');
  const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
  const chain = await mdpChainDirs(baseDir, deckPath);
  const list = withShadowed ? await skillsLib.listSkills(chain, readerOf(baseDir), mdplink, { withShadowed: true }).catch(() => []) : await skillsForChain(baseDir, chain);
  const found = skillsLib.findSkill(list, name);
  let configDir;
  if (typeof p.dir === 'string') {
    const d = p.dir.trim().replace(/^[./\\]+$/, '').replace(/\/+$/, '');
    configDir = d ? `${requireDeckPath(d)}/.mdp` : '.mdp';
  } else {
    configDir = found ? found.configDir : chain[chain.length - 1];
  }
  let current = found && found.configDir === configDir ? found : null;
  // A skill read through a git link (skills.cjs listGuides) is never changed in place: the
  // writers refuse it — unless `dir` is given, which writes the .mdp's OWN copy (it replaces
  // the linked one of the same name for the decks beneath).
  if (current && current.link && typeof p.dir === 'string') current = null;
  // `dir` may name a .mdp that is NOT in the active deck's chain: the skill is then looked up
  // in that .mdp itself (2026-11-13: with a trial deck under @homes active, a reference file
  // for lectures/.mdp's lecture-exemplar was refused — "does not exist … write its SKILL.md
  // first" — although its SKILL.md had just been written there with the same `dir`).
  if (!current && typeof p.dir === 'string' && !chain.includes(configDir)) {
    current = skillsLib.findSkill(withShadowed ? await skillsLib.listSkills([configDir], readerOf(baseDir), mdplink, { withShadowed: true }).catch(() => []) : await skillsForChain(baseDir, [configDir]), name) || null;
    if (current && current.link) current = null;
  }
  const folder = current ? current.name : name;
  return { name: folder, dir: `${configDir}/skills/${folder}`, configDir, chain, current, other: found && !current ? found : null };
}

// A skill that became a SLIDE PARADIGM of the same name (2026-12-17) is written where it
// is read: the paradigm. Its old copy stays for older MDPs and no newer one reads it — a
// patch there would change nothing, and write_skill would make a second, unread skill.
// `dir` given: that folder's .mdp (a nearer paradigm of the name); else where the paradigm is.
async function paradigmOfSkill(baseDir, p) {
  const name = String(p.name ?? '').trim();
  if (!SKILL_NAME_RE.test(name)) return null;
  const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
  const chain = [...await mdpChainDirs(baseDir, deckPath)];
  if (typeof p.dir === 'string') {
    const d = p.dir.trim().replace(/^[./\\]+$/, '').replace(/\/+$/, '');
    const c = d ? `${requireDeckPath(d)}/.mdp` : '.mdp';
    if (!chain.includes(c)) chain.push(c);
  }
  const pars = await skillsLib.listGuides(chain, readerOf(baseDir), mdplink, { sub: skillsLib.PARADIGM_DIR, file: skillsLib.PARADIGM_FILE }).catch(() => []);
  return skillsLib.findSkill(pars, name) || null;
}
async function skillViaParadigm(baseDir, method, p, par) {
  const q = { ...p, dir: typeof p.dir === 'string' ? p.dir : (par.configDir === '.mdp' ? '' : par.configDir.replace(/\/\.mdp$/, '')) };
  if (method === 'patch_paradigm' && !(Array.isArray(p.edits) && p.edits.length) && p.old_str != null) q.edits = [{ old_str: p.old_str, new_str: p.new_str, all: p.all }];
  const r = await aiTools.handle(method, q, baseDir);
  return { ...r, paradigm: par.name, note: `"${par.name}" is a SLIDE PARADIGM now (moved from the skills: ${par.path}) — so it was written there, where it is read; get_paradigm / patch_paradigm work on it too.${r.note ? ` ${r.note}` : ''}` };
}

// A YAML scalar for frontmatter: plain when that is unambiguous, else quoted.
const { yamlScalar } = skillsLib;

// Set (or add) one scalar field in a SKILL.md's frontmatter. The frontmatter is found
// exactly as the reader finds it, and the result is read back before anything is
// written (skills.cjs setFrontmatterLine): a setter that wanted `---` on the very
// first line, while the reader skipped empty lines above it, PREPENDED a second
// frontmatter (2026-10-27) — the skill lost its `name` and `always`.
function setFrontmatterField(text, key, value) {
  const line = `${key}: ${typeof value === 'boolean' ? String(value) : yamlScalar(value)}`;
  return skillsLib.setFrontmatterLine(text, key, line, typeof value === 'boolean' ? value : String(value).replace(/\s+/g, ' ').trim());
}

// Append lines at the end of the section whose heading is `section` (any level,
// case-insensitive); a missing section is created — before the Checklist, so the
// checklist stays last. This is how a new rule gets recorded.
function appendToSection(text, section, addition) {
  const fm = skillsLib.splitFrontmatter(text);        // the frontmatter as the reader finds it
  text = fm.src;
  const lines = text.split('\n');
  const start = fm.head ? fm.head.split('\n').length - (fm.head.endsWith('\n') ? 1 : 0) : 0;
  const title = String(section).trim().replace(/^#+\s*/, '');
  const want = title.toLowerCase();
  const heading = (l) => /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
  const add = String(addition).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '').split('\n');
  let inFence = false;
  let hIdx = -1;
  let level = 0;
  let checklistIdx = -1;
  for (let i = start; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence) continue;
    const h = heading(lines[i]);
    if (!h) continue;
    if (hIdx < 0 && h[2].trim().toLowerCase() === want) { hIdx = i; level = h[1].length; }
    if (checklistIdx < 0 && skillsLib.isChecklistHeading(h[2])) checklistIdx = i;
  }
  if (hIdx < 0) {
    let at = checklistIdx >= 0 ? checklistIdx : lines.length;
    while (at > start && !lines[at - 1].trim()) at--;          // right after the last text
    const block = ['', `## ${title}`, '', ...add];
    if (at < lines.length && lines[at].trim()) block.push('');   // keep a blank line before what follows
    lines.splice(at, 0, ...block);
    return lines.join('\n');
  }
  let end = lines.length;
  inFence = false;
  for (let i = hIdx + 1; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence) continue;
    const h = heading(lines[i]);
    if (h && h[1].length <= level) { end = i; break; }
  }
  let at = end;
  while (at > hIdx + 1 && !lines[at - 1].trim()) at--;
  lines.splice(at, 0, ...add);
  return lines.join('\n');
}

function checkSkillText(text, name) {
  const s = skillsLib.parseSkill(text, name);
  if (s.stray) throw new Error(`SKILL.md: ${s.problem} (with edits). Nothing was written.`);
  if (s.problem || !s.description) {
    throw new Error(`SKILL.md must start with frontmatter that gives at least a description:\n---\nname: ${name}\ndescription: what it covers and when to read it\n---\n(see get_asset_templates kind "skill"). Nothing was written.`);
  }
  return s;
}

// Keep the previous version of files an AI overwrites or deletes (like deck writes:
// one `.bak` per file under the root .mdp/mcp-backups). Returns the backup paths.
async function backupFiles(baseDir, paths) {
  const saved = [];
  for (const rel of paths) {
    try {
      // a deck's bytes as they are: its records block too (app/deckRecords.cjs)
      const buf = await mdplink.vfsReadBufferRaw(vres(baseDir, rel));
      const bak = `.mdp/mcp-backups/${rel.replace(/[\\/]/g, '__')}.bak`;
      await mdplink.vfsWrite(vres(baseDir, bak, 'w'), buf);
      saved.push(bak);
    } catch { /* nothing there yet, or no writable backup folder */ }
  }
  return saved;
}

// Read a text file as LF text, remembering its BOM / CRLF so a write keeps them.
async function readTextKeepingFormat(baseDir, rel) {
  const raw = String(await mdplink.vfsReadText(vres(baseDir, rel)));
  const bom = raw.startsWith(BOM);
  const body = bom ? raw.slice(1) : raw;
  return { text: body.replace(/\r\n?/g, '\n'), bom, crlf: /\r\n/.test(body) };
}
const withFormat = (text, fmt) => (fmt.bom ? BOM : '') + (fmt.crlf ? text.replace(/\n/g, '\r\n') : text);

// ---- glossaries: the narrator's readings of a field's terms -----------------------
// `<cdir>/glossary/<name>.md` (app/glossary.cjs): every deck beneath reads each term
// with its reading, as if its script had a ruby. get_glossary reads them; write /
// patch / delete_glossary change them — confirmed like the other assets, the previous
// version backed up — and the open deck re-reads them at once (glossaryChanged).
async function glossariesForChain(baseDir, chain) {
  try { return await glossaryLib.listGlossaries(chain, readerOf(baseDir), mdplink); } catch { return []; }
}
const langKey = (l) => String(l || '').toLowerCase().split(/[-_]/)[0];
// The language a script is read in, for its glossaries — features/glossary narrationLang.
const narrationLangOf = (s) => (/[぀-ヿ]/.test(s) ? 'ja' : /[가-힯]/.test(s) ? 'ko' : /[㐀-鿿]/.test(s) ? '' : /[A-Za-z]/.test(s) ? 'en' : '');
const noSpace = (s) => String(s).replace(/\s+/g, '');

// Where a glossary change goes: an explicit `dir` (the folder whose .mdp; "" = the
// workspace root), else the glossary's current home in the deck's chain — edited in
// place, which may be a PARENT folder's .mdp — else, for a new one, the deck's
// nearest .mdp.
async function glossaryTarget(baseDir, p) {
  const name = String(p.name ?? '').trim().replace(/\.md$/i, '');
  if (!glossaryLib.NAME_RE.test(name)) throw new Error('"name" must be the glossary\'s file name without .md — letters (any script), digits, - _ . (e.g. "machine-learning", "統計").');
  const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
  const chain = await mdpChainDirs(baseDir, deckPath);
  const inChain = await glossariesForChain(baseDir, chain);
  const found = glossaryLib.findGlossary(inChain, name);
  let configDir;
  if (typeof p.dir === 'string') {
    const d = p.dir.trim().replace(/^[./\\]+$/, '').replace(/\/+$/, '');
    configDir = d ? `${requireDeckPath(d)}/.mdp` : '.mdp';
  } else {
    configDir = found ? found.configDir : chain[chain.length - 1];
  }
  // That .mdp's own glossary of the name (a nearer one of the same name hides it from the chain's list).
  const current = found && found.configDir === configDir ? found : glossaryLib.findGlossary(await glossariesForChain(baseDir, [configDir]), name);
  const file = current ? current.path.slice(current.path.lastIndexOf('/') + 1) : `${name}.md`;
  const here = chain.indexOf(configDir);
  return {
    name: current ? current.name : name,
    path: `${configDir}/${glossaryLib.DIR}/${file}`,
    configDir, chain, deckPath, inChain, current,
    // The deck does not read it: its .mdp is not in the deck's chain, or a nearer one of the same name replaces it.
    ...(here < 0 ? { outside: true } : {}),
    ...(found && here >= 0 && chain.indexOf(found.configDir) > here ? { shadowedBy: found } : {}),
  };
}
const glossaryPlacement = (t) => (t.outside
  ? { warning: `${t.configDir} is not in the .mdp chain of ${t.deckPath || 'the workspace root'} — that deck does not read this glossary (decks beneath ${t.configDir.replace(/\/?\.mdp$/, '') || 'the workspace root'} do).` }
  : t.shadowedBy ? { warning: `A nearer glossary of the same name (${t.shadowedBy.path}) replaces this one for ${t.deckPath || 'these decks'}.` } : {});

// Terms given to write_glossary / patch_glossary, checked: every problem at once.
// `keepNote`: a note left out stays as it is (patch); '' clears it.
function glossaryTermsArg(list, what, keepNote) {
  if (!Array.isArray(list)) throw new Error(`"${what}" must be an array of {term, reading, note?}.`);
  const out = [];
  const bad = [];
  list.forEach((x, i) => {
    const term = String((x && x.term) ?? '').trim();
    const reading = String((x && x.reading) ?? '').trim();
    const why = !term ? 'no term' : !reading ? 'no reading' : glossaryLib.termProblem(term) || glossaryLib.readingProblem(reading);
    if (why) { bad.push(`${what}[${i}]${term ? ` "${term}"` : ''}: ${why}`); return; }
    const note = x.note === undefined || x.note === null ? undefined : String(x.note).trim();
    out.push({ term, reading, ...(note !== undefined && (keepNote || note) ? { note } : {}) });
  });
  if (bad.length) throw new Error(`${bad.join('; ')}. Nothing was written.`);
  return out;
}

// The open deck re-reads its glossaries (and the tree shows the file — only its
// folder is listed again).
const glossaryChanged = (baseDir, path) => {
  const paths = path ? [path] : [];
  rly(baseDir, 'glossaryChanged', { paths }, 5000).catch(() => rly(baseDir, 'refreshTree', { paths }, 5000).catch(() => {}));
};

// check_deck: the glossaries this deck reads — rows that are not read, one term read
// two ways — and the rubies of its scripts that only repeat a glossary reading.
async function glossaryReview(baseDir, deckPath, text) {
  const all = await glossariesForChain(baseDir, await mdpChainDirs(baseDir, deckPath));
  if (!all.length) return null;
  const merged = glossaryLib.mergeTerms(all);
  const redundant = [];
  splitBlocks(String(text || '')).forEach((block, bi) => {
    if (!bi) return;
    const script = [...block.matchAll(/<!--\s*@script:\s*([\s\S]*?)-->/g)].map((m) => m[1]).join('\n');
    if (!script) return;
    const lang = narrationLangOf(script);
    for (const m of script.matchAll(RUBY_RE)) {
      const g = merged.find((e) => noSpace(e.term) === noSpace(m[1]) && (!e.lang || !lang || langKey(e.lang) === lang));
      if (g && noSpace(g.reading) === noSpace(m[2])) redundant.push({ slide: bi, ruby: m[0], glossary: g.from });
    }
  });
  const problems = all.flatMap((g) => g.problems.map((x) => `${g.path}: ${x}`));
  const conflicts = glossaryLib.conflicts(all).map((c) => `"${c.term}": ${c.readings.map((r) => `${r.reading} (${r.glossary})`).join(' vs ')} — ${c.used} is used`);
  if (!redundant.length && !problems.length && !conflicts.length) return null;
  return {
    glossaries: all.map((g) => `${g.name} (${g.terms.length} terms${g.lang ? `, ${g.lang}` : ''})`),
    ...(redundant.length ? { redundantRubies: redundant.slice(0, 40), ...(redundant.length > 40 ? { moreRedundant: redundant.length - 40 } : {}) } : {}),
    ...(problems.length ? { problems: problems.slice(0, 30) } : {}),
    ...(conflicts.length ? { conflicts } : {}),
    note: 'redundantRubies only repeat what the folder\'s glossary already reads — they can go (patch_deck), or stay (a ruby always wins). problems = glossary rows that are not read (fix with patch_glossary); conflicts = one term read two ways by two glossaries.',
  };
}

// List the assets of one kind that already exist in the workspace-root `.mdp`
// (name + a short description) so the AI can see what's there before creating more.
async function listWorkspaceAssets(baseDir, kind) {
  const spec = ASSET_KINDS[kind];
  if (!spec || !baseDir) return [];
  if (kind === 'skill') {
    return (await skillsForChain(baseDir, ['.mdp'])).map((s) => ({ name: s.name, description: s.description, ...(s.always ? { always: true } : {}) }));
  }
  if (kind === 'glossary') {
    return (await glossariesForChain(baseDir, ['.mdp'])).map((g) => ({ name: g.name, ...(g.description ? { description: g.description } : {}), terms: g.terms.length }));
  }
  const out = [];
  let entries;
  try { entries = await mdplink.vfsList(vres(baseDir, `.mdp/${spec.sub}`)); }
  catch { return []; }
  for (const e of entries) {
    if (e.isDir || !e.name.toLowerCase().endsWith(spec.ext)) continue;
    const name = e.name.slice(0, -spec.ext.length);
    let description = '';
    try {
      const raw = await mdplink.vfsReadText(vres(baseDir, `.mdp/${spec.sub}/${e.name}`));
      if (kind === 'module' || kind === 'effect') {
        const m = raw.match(/<description>([\s\S]*?)<\/description>/i);
        description = m ? m[1].trim() : '';
      } else if (kind === 'snippet') {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) description = arr.map((c) => c && c.category).filter(Boolean).join(', ');
      }
    } catch { /* unreadable/invalid — list the name anyway */ }
    out.push(description ? { name, description } : { name });
  }
  return out;
}

// ---- renderer relay ----------------------------------------------------------
const pending = new Map();
let seq = 0;

function relay(method, params, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const win = ctx.getWindow();
    if (!win || win.isDestroyed()) return reject(new Error('The MDP editor window is not available.'));
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('The MDP editor did not respond in time.'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    win.webContents.send('mcp-request', { id, method, params });
  });
}

function handleRendererResponse(payload) {
  const p = pending.get(payload && payload.id);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(payload.id);
  if (payload.ok) p.resolve(payload.result);
  else p.reject(new Error(payload.error || 'editor error'));
}

// ---- helpers -----------------------------------------------------------------

const requireDeckPath = (p) => {
  if (!p || typeof p !== 'string') throw new Error('A workspace-relative "path" is required.');
  if (p.includes('..')) throw new Error('Path must not contain "..".');
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
};


// Exact-text edits `[{old_str, new_str, all?}]`, validated in order against the
// running text: each old_str must match once (or all:true), else NOTHING changes.
// The replacement is inserted literally — a string passed to String#replace would
// turn `$$` into `$` and expand `$&` (LaTeX and prices do contain those).
function applyExactEdits(text, edits, what) {
  let out = text;
  let replaced = 0;
  edits.forEach((ed, i) => {
    const oldStr = String(ed.old_str ?? '');
    const newStr = String(ed.new_str ?? '');
    const where = edits.length > 1 ? `edits[${i}]: ` : '';
    if (!oldStr) throw new Error(`${where}"old_str" is required.`);
    const count = out.split(oldStr).length - 1;
    if (count === 0) throw new Error(`${where}old_str not found in ${what} (it must match exactly, including whitespace). Nothing was written.`);
    if (count > 1 && !ed.all) throw new Error(`${where}old_str matches ${count} times — make it more specific, or pass all=true. Nothing was written.`);
    out = ed.all ? out.split(oldStr).join(newStr) : out.replace(oldStr, () => newStr);
    replaced += ed.all ? count : 1;
  });
  return { text: out, replaced };
}

const joinBlocks = (blocks) => blocks.join('\n---\n');

// `.mdp` cascade chain for a deck (root→nearest), same rule as the frontend
// resolver: ancestor dirs (bounded by the workspace root) that contain `.mdp`.
// Directories are matched by PATH: a `.mdplink` node is displayed without its
// extension, so a name match never entered a link. A deferred (SSH) subtree the
// tree hasn't listed is asked about directly instead.
async function mdpChainDirs(baseDir, deckPath) {
  const tree = await vtree(baseDir);
  // children of `dir`; null = not there; undefined = not listed yet (lazy)
  const childrenAt = (dir) => {
    if (!dir) return tree;
    let nodes = tree;
    let cur = '';
    for (const seg of dir.split('/')) {
      cur = cur ? `${cur}/${seg}` : seg;
      const f = nodes.find((n) => n.type === 'directory' && n.path === cur);
      if (!f) return null;
      if (f.lazy) return undefined;
      if (!f.children) return null;
      nodes = f.children;
    }
    return nodes;
  };
  const segs = (deckPath || '').split('/').filter(Boolean);
  segs.pop();
  const dirs = [''];
  let cur = '';
  for (const s of segs) { cur = cur ? `${cur}/${s}` : s; dirs.push(cur); }
  const onDisk = async (d) => {
    try { return await mdplink.vfsExists(vres(baseDir, d ? `${d}/.mdp` : '.mdp')); }
    catch { return false; }
  };
  const chain = [];
  for (const d of dirs) {
    const kids = childrenAt(d);
    const has = kids === undefined
      ? await onDisk(d)
      : !!kids && kids.some((n) => n.name === '.mdp' && n.type === 'directory');
    if (has) chain.push(d);
  }
  return chain.length ? chain.map((d) => (d ? `${d}/.mdp` : '.mdp')) : ['.mdp'];
}

// Effective DISABLED module names across the chain (nearest explicit wins).
async function disabledModules(baseDir, configDirs) {
  const state = new Map();
  for (const cdir of configDirs) {
    try {
      const c = JSON.parse(await mdplink.vfsReadText(vres(baseDir, `${cdir}/content.json`)));
      for (const [name, enabled] of Object.entries((c && c.modules) || {})) state.set(name, !!enabled);
    } catch { /* no content.json in this .mdp */ }
  }
  return new Set([...state].filter(([, en]) => !en).map(([n]) => n));
}

// Scope-aware asset listing: bundled defaults first, then each `.mdp` in the chain
// (nearest wins by file name).
async function listScoped(baseDir, configDirs, subdir, ext, builtinDir) {
  const byName = new Map();
  try {
    for (const f of fs.readdirSync(builtinDir)) {
      if (f.endsWith(ext)) byName.set(f, { name: f.slice(0, -ext.length), path: `builtin:${subdir}/${f}` });
    }
  } catch { /* no bundled dir */ }
  for (const cdir of configDirs) {
    try {
      for (const e of await mdplink.vfsList(vres(baseDir, `${cdir}/${subdir}`))) {
        if (!e.isDir && e.name.endsWith(ext)) byName.set(e.name, { name: e.name.slice(0, -ext.length), path: `${cdir}/${subdir}/${e.name}` });
      }
    } catch { /* subdir absent in this .mdp */ }
  }
  return [...byName.values()];
}

// Merge the image-alias library across a `.mdp` chain (root→nearest, nearest wins
// by alias). Each entry: { alias, kind: 'path'|'data'|'url', rel?, data?, url?,
// description?, tags? }. `rel` is the workspace-relative path of a managed
// `.mdp/images/<f>` file (rebased to the owning `.mdp`).
async function readLibrary(baseDir, chain) {
  const byAlias = new Map();
  for (const cdir of chain) {
    let reg;
    try { reg = JSON.parse(await mdplink.vfsReadText(vres(baseDir, `${cdir}/images/registry.json`))); }
    catch { continue; } // this `.mdp` has no library
    for (const [alias, value] of Object.entries((reg && reg.images) || {})) {
      const v = String(value);
      const kind = v.startsWith('data:') ? 'data' : /^https?:/i.test(v) ? 'url' : 'path';
      byAlias.set(alias, {
        alias, kind,
        ...(kind === 'path' ? { rel: v.replace(/^\/?\.mdp\/images\//, `${cdir}/images/`) } : {}),
        ...(kind === 'data' ? { data: v } : {}),
        ...(kind === 'url' ? { url: v } : {}),
        ...(reg.descriptions && reg.descriptions[alias] ? { description: reg.descriptions[alias] } : {}),
        ...(reg.tags && reg.tags[alias] && reg.tags[alias].length ? { tags: reg.tags[alias] } : {}),
      });
    }
  }
  return byAlias;
}

// The deck a tool arg names (else the active one, else none) and its `.mdp` chain —
// the workspace ROOT scope when there is no deck, so the library is readable
// headlessly too.
async function deckScope(baseDir, deckArg) {
  const deckPath = deckArg ? requireDeckPath(deckArg) : await activeDeckPath(baseDir).catch(() => '');
  return { deckPath, chain: await mdpChainDirs(baseDir, deckPath) };
}

// A deck's OWN image definitions (`<!-- @image alias [desc: …; tags: …] -->` value
// `<!-- @end -->`) in document order, code samples skipped — the editor's
// imageRegistry.ts (keep in step). In that deck an own definition overrides the
// library's alias of the same name, and of two definitions the FIRST is used.
const IMAGE_DEF_RE = /<!--\s*@image\s+([\w-]+)[ \t]*([^\r\n]*?)[ \t]*-->\r?\n([\s\S]*?)\r?\n?\s*<!--\s*@end\s*-->/g;
const IMAGE_REF_RE = /!\[[^\]]*\]\(@([\w-]+)\)/g;
const maskCode = (text) => String(text || '').replace(/```[\s\S]*?```|`[^`]+`/g, (m) => m.replace(/[^\n]/g, ' '));
function deckImageDefs(text) {
  const out = [];
  for (const m of maskCode(text).matchAll(IMAGE_DEF_RE)) {
    const def = { alias: m[1], value: m[3].trim() };
    for (const seg of (m[2] || '').split(';')) {
      const i = seg.indexOf(':');
      if (i < 0) continue;
      const key = seg.slice(0, i).trim().toLowerCase(), val = seg.slice(i + 1).trim();
      if ((key === 'desc' || key === 'description') && val) def.description = val;
      else if (key === 'tags' || key === 'tag') { const t = val.split(',').map((x) => x.trim()).filter(Boolean); if (t.length) def.tags = t; }
    }
    out.push(def);
  }
  return out;
}
// A definition's value as the slides resolve it: data, a URL, or a workspace file —
// `/…` and a managed `.mdp/images/…` value from the workspace root, anything else
// from the deck's folder.
function imageValueEntry(value, deckPath) {
  const v = String(value || '');
  if (v.startsWith('data:')) return { kind: 'data', data: v };
  if (/^https?:/i.test(v)) return { kind: 'url', url: v };
  if (v.startsWith('/') || /(^|\/)\.mdp\/images\//.test(v)) return { kind: 'path', rel: v.replace(/^\/+/, '') };
  const dir = (deckPath || '').includes('/') ? deckPath.slice(0, deckPath.lastIndexOf('/') + 1) : '';
  return { kind: 'path', rel: path.posix.normalize(dir + v).replace(/^(\.\.\/)+/, '') };
}
// Image-alias findings for validate_deck / check_deck — the renderer's validateDeckText
// does the same for the editor's Check (keep in step): an alias defined neither in
// the deck nor in its library shows as a warning on the slide; a second definition
// of one alias in the deck is never used.
async function imageFindings(baseDir, deckPath, text) {
  const counts = new Map();
  for (const d of deckImageDefs(text)) counts.set(d.alias, (counts.get(d.alias) || 0) + 1);
  const lib = await readLibrary(baseDir, await mdpChainDirs(baseDir, deckPath || ''));
  const warnings = [];
  splitBlocks(String(text || '')).forEach((block, bi) => {
    const where = bi === 0 ? 'meta page' : `slide ${bi}`;
    for (const a of new Set([...maskCode(block).matchAll(IMAGE_REF_RE)].map((m) => m[1]))) {
      if (!counts.has(a) && !lib.has(a)) warnings.push(`${where}: unknown image alias "@${a}" — not defined in this deck or its image library (see list_images)`);
    }
  });
  for (const [a, n] of counts) if (n > 1) warnings.push(`image alias "${a}" is defined ${n} times in this deck — only the first definition is used; delete or rename the others`);
  return warnings;
}
const withWarnings = (r, extra) => (r && Array.isArray(r.warnings) && extra.length ? { ...r, warnings: [...r.warnings, ...extra] } : r);

// Directives that are part of the slide format itself (not module invocations).
// `tags` (deck tags — no longer a feature) stays so older decks that still carry one
// are not reported as using an unknown module.
const BUILTIN_DIRECTIVES = new Set([
  'title', 'subtitle', 'date', 'presenter', 'affiliation', 'contact', 'tags',
  'aspect', 'theme', 'css', 'transition', 'build', 'header', 'footer', 'end',
  'note', 'script', 'time', 'pageclass', 'id', 'caption', 'cover', 'hide', 'draw', 'drawing', 'addstyle',
  'image', 'description', 'answer', 'answers', 'resolution', 'endbuild', 'endanswer', 'focus', 'endfocus',
  'audience', 'presenter-persona', 'paradigm', 'paradigms', 'personas',
  // the deck's story (app/story.cjs) and its records block (app/deckRecords.cjs — a read
  // never shows it; listed for a deck read raw)
  'knowledge', 'story', 'step', 'beat', 'branch', 'tag', 'plan', 'mdp-records',
]);

// Lazy up to the closing `-->` (not `[^>]`, which truncates values containing '>').
const metaField = (meta, name) => ((meta.match(new RegExp(`<!--\\s*@${name}\\s+([\\s\\S]*?)\\s*-->`)) || [])[1] || '').trim();

// Embedded binary (inline base64 images / drawio) can be HUGE — a single
// `data:image/png;base64,…` is easily 100KB+ (~30k tokens). For the AI's view we
// replace each long base64 payload with a CONTENT-ADDRESSED placeholder
// (`…base64,MDP_ELIDED_<sha1-16>`). This is REVERSIBLE: on any deck write we expand
// each placeholder back to the real bytes by matching its hash against the current
// file (expandBinary), so even if the AI round-trips the shortened text through
// write_deck, the images are restored — not lost. A placeholder that can't be
// matched blocks the write (no silent data loss). Structure is kept for the AI.
const blobHash = (payload) => crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
const BLOB_RE = /(data:[\w.+-]+\/[\w.+-]+;base64,)([A-Za-z0-9+/=]{200,})/g;
const PLACEHOLDER_RE = /data:[\w.+-]+\/[\w.+-]+;base64,MDP_ELIDED_([0-9a-f]{16})/g;

function elideBinary(text) {
  let elided = 0;
  const out = text.replace(BLOB_RE, (_m, head, body) => { elided++; return `${head}MDP_ELIDED_${blobHash(body)}`; });
  return { text: out, elided };
}

// hash → full real `data:…` value, built from a text that still has real blobs.
function blobMap(text) {
  const map = new Map();
  for (const m of String(text).matchAll(BLOB_RE)) map.set(blobHash(m[2]), m[0]);
  return map;
}

// Expand MDP_ELIDED_<hash> placeholders in `content` using the real blobs present
// in `sourceText` (the current deck). Returns { text, unresolved }.
function expandBinary(content, sourceText) {
  if (!content.includes('MDP_ELIDED_')) return { text: content, unresolved: 0 };
  const map = blobMap(sourceText);
  let unresolved = 0;
  const text = content.replace(PLACEHOLDER_RE, (whole, hash) => {
    const real = map.get(hash);
    if (real) return real;
    unresolved++;
    return whole;
  });
  return { text, unresolved };
}

// Speaking-time model — MUST stay identical to the app's talkTime.ts so the number
// an AI sees (get_deck_outline) equals the one shown in the slide overview. Explicit
// `@time` wins; else a read-aloud `@script` ⇒ its narration as MEASURED (the
// auto-play / a video with "Update the time estimates", kept per script key in the
// rehearsal sidecar — measuredOf), else script length / reading speed; else
// complexity-driven. `cpm` (reading chars/min) is the user's calibrated setting.
const TT = { BASE: 20, BULLET: 7, VISUAL: 20, BODY_W: 0.5 };
// A slide's script key — identical to talkTime.ts scriptKey: FNV-1a of its @script
// text without whitespace, plus the text's length ('' = no script).
function scriptKeyOf(raw) {
  const text = [...String(raw || '').matchAll(/<!--\s*@script:\s*([\s\S]*?)-->/g)]
    .map((m) => m[1]).join('').replace(/\s+/g, '');
  if (!text) return '';
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(16).padStart(8, '0')}${text.length.toString(36)}`;
}
// What a slide's @script COUNTS — identical to talkTime.ts scriptChars (via
// autoplay.ts stripScriptMarkers / rubyBase): ruby readings (`[[語|よみ]]`) and
// `[[say:…]]` / `[[step]]` / event markers are not counted.
const RUBY_RE = /\[\[(?!\s*(?:emit-wait|emit|wait|pause|say|look|mark|clear|ink)\s*:)((?:\\\((?:(?!\\\))[\s\S])*\\\)|\\\[(?:(?!\\\])[\s\S])*\\\]|[^[\]|\n])+?)\|([^[\]|\n]+?)\]\]/g;
function scriptCharsOf(raw) {
  return [...String(raw).matchAll(/<!--\s*@script:\s*([\s\S]*?)-->/g)].map((m) => m[1]).join('')
    .replace(RUBY_RE, (_m, base) => base)
    .replace(/\[\[\s*say\s*:\s*([\s\S]*?)\]\]/gi, ' ')
    .replace(/\[\[\s*step\s*\]\]/gi, ' ')
    .replace(/\[\[\s*then\s*\]\]/gi, '')
    .replace(/\[\[\s*(emit-wait|emit|wait|pause)\s*:\s*([^\]]*?)\s*\]\]/gi, ' ')
    .replace(/\[\[\s*(look|mark|clear|ink)\s*(?::\s*([^\]]*?))?\s*\]\]/gi, '')
    .replace(/\s+/g, '').length;
}
function parseTimeToSeconds(str) {
  const s = String(str || '').trim().toLowerCase();
  if (!s) return null;
  let m = s.match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  let total = 0, matched = false;
  const re = /(\d+(?:\.\d+)?)\s*(h|hr|hours?|m|min|minutes?|s|sec|seconds?)/g;
  while ((m = re.exec(s))) { matched = true; const v = parseFloat(m[1]); total += m[2][0] === 'h' ? v * 3600 : m[2][0] === 'm' ? v * 60 : v; }
  if (matched) return Math.round(total);
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return null;
}
function slideSecondsFromRaw(raw, cpm, measuredSec) {
  const cps = (cpm > 0 ? cpm : 320) / 60;
  const em = String(raw).match(/<!--\s*@time\s+([\s\S]*?)\s*-->/i);
  const explicit = em ? parseTimeToSeconds(em[1]) : null;
  if (explicit != null) return explicit;
  if (measuredSec != null && measuredSec >= 0) return Math.round(measuredSec);
  const scriptChars = scriptCharsOf(raw);
  if (scriptChars > 0) return Math.round(scriptChars / cps);
  const noC = raw.replace(/<!--[\s\S]*?-->/g, ' ');
  const bullets = (noC.match(/^[ \t]*(?:[-*+]|\d+\.)\s+\S/gm) || []).length;
  const visuals = Math.floor((raw.match(/```/g) || []).length / 2) + (noC.match(/!\[[^\]]*\]\(/g) || []).length;
  const body = noC.replace(/\s+/g, '').length;
  return Math.round(TT.BASE + bullets * TT.BULLET + visuals * TT.VISUAL + (body / cps) * TT.BODY_W);
}

// `\focus{name}{…}` (a place a focus cue points at) shows only what it holds —
// identical to contentClean.ts unwrapFocus.
function unwrapFocus(text) {
  let s = text;
  const open = /\\focus\{[\p{L}\p{N}_.-]+\}\{/u;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '{') depth++;
      else if (s[i] === '}' && --depth === 0) break;
    }
    if (depth !== 0) break;
    s = s.slice(0, m.index) + s.slice(m.index + m[0].length, i) + s.slice(i + 1);
  }
  return s;
}

// A slide's heading and visible text for search_decks — mirrors the app's
// src/features/search/contentClean.ts: speaker notes, scripts and every other
// directive (HTML comments) are not searched; a @caption is shown, so its text is.
function slideSearchText(raw) {
  const visible = unwrapFocus(String(raw || '')
    .replace(/<!--\s*@image\s[^>]*?-->[\s\S]*?<!--\s*@end\s*-->/g, ' '))
    .replace(/data:[a-zA-Z0-9+./-]+;base64,[A-Za-z0-9+/=]+/g, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--\s*@caption\s+([\s\S]*?)\s*-->/gi, (_m, c) => `\n${c || ''}\n`)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/^[ \t]*```.*$/gm, ' ')
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t|:-]*-{3,}[ \t|:-]*$/gm, ' ')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\|/g, ' ');
  const m = visible.match(/^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m);
  const squash = (s) => s.replace(/\s+/g, ' ').trim().normalize('NFKC');
  const rest = m ? visible.slice(0, m.index) + visible.slice(m.index + m[0].length) : visible;
  return { heading: squash(m ? m[1] : ''), text: squash(rest) };
}

// Low-token per-slide structure summary (heading, bullets, modules, notes, volume).
// `measured`: measuredOf(the deck's rehearsal runs) — a measured script's time.
function outlineDeck(text, cpm, measured) {
  const blocks = splitBlocks(text);
  const meta = blocks[0] || '';
  let pageCount = 0;
  const slides = blocks.slice(1).map((raw, i) => {
    const noComments = raw.replace(/<!--[\s\S]*?-->/g, ' ');
    const heading = ((noComments.match(/^\s*#{1,3}\s+(.+)$/m) || [])[1] || '').trim();
    const bullets = (noComments.match(/^\s*(?:[-*+]|\d+\.)\s+\S/gm) || []).length;
    const modules = [...new Set([...raw.matchAll(/<!--\s*@([a-zA-Z][\w-]*)/g)].map((m) => m[1]).filter((n) => !BUILTIN_DIRECTIVES.has(n)))];
    const notes = [...raw.matchAll(/<!--\s*@note:\s*([\s\S]*?)-->/g)].map((m) => m[1]);
    const chars = noComments.replace(/\s+/g, '').length;
    const noteChars = notes.join('').replace(/\s+/g, '').length;
    const scriptChars = scriptCharsOf(raw);
    const explicitTime = (raw.match(/<!--\s*@time\s+([\s\S]*?)\s*-->/i) || [])[1];
    const key = measured && measured.size ? scriptKeyOf(raw) : '';
    const m = key ? measured.get(key) || null : null;
    const usesMeasured = !!m && !(explicitTime && parseTimeToSeconds(explicitTime) != null);
    const hidden = /<!--\s*@hide\s*-->/i.test(raw);
    const cover = /<!--\s*@cover\s*-->/i.test(raw);
    const id = ((raw.match(/<!--\s*@id\s+([\w-]+)\s*-->/) || [])[1] || '').trim();
    // The number PRINTED bottom-right on the slide. Hidden slides and covers carry
    // no number and do NOT advance the count, so it drifts from the slide index —
    // keep this identical to the app's numbering in useSlideProcessor.
    const page = hidden || cover ? null : ++pageCount;
    return {
      slide: i + 1,
      ...(page ? { page } : {}),
      ...(id ? { id } : {}),
      heading: heading || undefined,
      bullets: bullets || undefined,
      modules: modules.length ? modules : undefined,
      chars,
      ...(noteChars ? { noteChars } : {}),
      ...(scriptChars ? { scriptChars } : {}),
      // Per-slide speaking-time estimate (seconds); `explicitTime` set = from @time,
      // `measuredSec` set = its script's narration as measured.
      seconds: hidden ? 0 : slideSecondsFromRaw(raw, cpm, m ? m.sec : null),
      ...(explicitTime ? { explicitTime: explicitTime.trim() } : {}),
      ...(usesMeasured ? { measuredSec: m.sec } : {}),
      ...(cover ? { cover: true } : {}),
      ...(hidden ? { hidden: true } : {}),
    };
  });
  const totalSeconds = slides.reduce((a, s) => a + (s.hidden ? 0 : s.seconds), 0);
  return {
    title: metaField(meta, 'title') || undefined,
    subtitle: metaField(meta, 'subtitle') || undefined,
    theme: metaField(meta, 'theme') || undefined,
    slideCount: slides.length,
    estimatedMinutes: Math.round((totalSeconds / 60) * 10) / 10,
    slides,
  };
}

// Rehearsal history sidecar: `<deck minus .md>.rehearsals.json` next to the deck,
// written by the app (presenter stopwatch / TTS dry run) \u2014 see the renderer's
// features/rehearsal/rehearsalStore.ts for the record shape. Missing \u2192 no runs.
const rehearsalPathFor = (deckPath) => deckPath.replace(/\.md$/i, '') + '.rehearsals.json';
async function readRehearsalRuns(baseDir, deckPath) {
  try {
    const parsed = JSON.parse(await mdplink.vfsReadText(vres(baseDir, rehearsalPathFor(deckPath))));
    return Array.isArray(parsed && parsed.runs) ? parsed.runs.filter((r) => r && typeof r === 'object' && Array.isArray(r.slides)) : [];
  } catch { return []; }
}
// Narrated runs (the auto-play / a video with "Update the time estimates") — not a
// person's rehearsal. Their records carry the slide's script key; the newest one of
// each key is that script's measured time (rehearsalStore.measuredTimesOf — keep
// identical).
const isNarrationRun = (r) => !!r && (r.source === 'autoplay' || r.source === 'video');
function measuredOf(runs) {
  const out = new Map();
  const sorted = runs.filter(isNarrationRun).sort((a, b) => String(b.endedAt || '').localeCompare(String(a.endedAt || '')));
  for (const run of sorted) {
    for (const s of run.slides || []) {
      if (!s || typeof s.key !== 'string' || !s.key || out.has(s.key) || !(Number(s.actualSec) >= 0)) continue;
      out.set(s.key, { sec: Number(s.actualSec), speechSec: s.speechSec, at: run.endedAt, source: run.source });
    }
  }
  return out;
}
// The run's record for a slide of the CURRENT deck: same position when the
// headings agree (or one side has none); else the one record with that heading
// (the slide was moved since the run); else nothing — an inserted slide must not
// inherit its neighbour's time.
function findRunSlide(records, slideNo, heading) {
  const h = String(heading || '').trim();
  const rh = (r) => String(r.heading || '').trim();
  const at = records.find((r) => r.slide === slideNo);
  if (at && (!h || !rh(at) || rh(at) === h)) return at;
  if (h) { const same = records.filter((r) => rh(r) === h); if (same.length === 1) return same[0]; }
  return null;
}

// A numeric argument of a @build directive (`step: 2`, `enter: 3`, `emphasis: 2`,
// `exit: 4`) \u2014 `key: value` only, as parseArguments reads it; undefined if absent.
function buildStepArg(args, key) {
  const m = String(args || '').match(new RegExp(`(?:^|[\\s,])${key}\\s*:\\s*(\\d+)`, 'i'));
  return m ? Number(m[1]) : undefined;
}

// Design / consistency LINT over a deck \u2014 advisory, complements validate_deck
// (syntax) and measure_slides (overflow). Pure text analysis: per-slide density &
// structure checks plus a few deck-level consistency checks. severity: 'warn' =
// likely a real problem, 'info' = a style nudge. slide 0 = a deck-level finding.
// `counted` = each slide's build steps as the slides count them (slideStepsOf: the
// renderer, modules expanded), index = slide - 1; without it the [[step]] check
// counts the written @build openers, which misses the steps a module makes.
function lintDeck(text, counted) {
  const blocks = splitBlocks(text);
  const meta = blocks[0] || '';
  const slideRaws = blocks.slice(1);
  const findings = [];
  const add = (slide, severity, code, message) => findings.push({ slide, severity, code, message });
  // The meta page's @build holds the deck-wide defaults (a build without its own
  // `step:` takes the default's, else 1).
  const metaBuild = meta.match(/<!--\s*@build\b([^>]*?)-->/i);
  const defaultBuildStep = (metaBuild && (buildStepArg(metaBuild[1], 'enter') ?? buildStepArg(metaBuild[1], 'step'))) || 1;

  if (!metaField(meta, 'title')) add(0, 'warn', 'no-title', 'The deck has no @title on the meta page.');
  if (!metaField(meta, 'theme')) add(0, 'info', 'no-theme', 'No @theme is set; the deck uses the default theme.');

  const headingLevels = [];
  const headingSeen = new Map();

  slideRaws.forEach((raw, i) => {
    const n = i + 1;
    const hidden = /<!--\s*@hide\s*-->/i.test(raw);
    if (hidden) return;
    const cover = /<!--\s*@cover\s*-->/i.test(raw);
    const noComments = raw.replace(/<!--[\s\S]*?-->/g, ' ');
    const modules = [...new Set([...raw.matchAll(/<!--\s*@([a-zA-Z][\w-]*)/g)].map((m) => m[1]).filter((x) => !BUILTIN_DIRECTIVES.has(x)))];
    const images = noComments.match(/!\[([^\]]*)\]\(([^)]+)\)/g) || [];
    const hasVisual = modules.length > 0 || images.length > 0;
    const chars = noComments.replace(/\s+/g, '').length;
    const bullets = (noComments.match(/^\s*(?:[-*+]|\d+\.)\s+\S/gm) || []).length;

    const hm = noComments.match(/^\s*(#{1,6})\s+(.+)$/m);
    if (!cover) {
      if (!hm) add(n, 'warn', 'no-heading', 'Slide has no heading (#).');
      else {
        headingLevels.push(hm[1].length);
        const key = hm[2].trim().toLowerCase();
        if (key) {
          if (headingSeen.has(key)) add(n, 'info', 'duplicate-heading', `Heading "${hm[2].trim()}" repeats slide ${headingSeen.get(key)}.`);
          else headingSeen.set(key, n);
        }
      }
    }
    if (bullets > 7) add(n, 'warn', 'too-many-bullets', `${bullets} bullets on one slide \u2014 split or group (aim \u2264 ~6).`);
    if (chars > 550 && !hasVisual) add(n, 'warn', 'text-heavy', `Text-heavy (${chars} chars) with no module/image \u2014 add a visual or split.`);
    if (!cover && chars < 40 && !hasVisual) add(n, 'info', 'sparse', 'Very little content and no visual \u2014 merge or expand.');
    for (const img of images) {
      const alt = (img.match(/!\[([^\]]*)\]/) || [])[1];
      if (!alt || !alt.trim()) { add(n, 'info', 'image-no-alt', 'Image has no alt text (add it for context / accessibility).'); break; }
    }
    if (noComments.split('\n').some((l) => l.trim().length > 220 && !l.trim().startsWith('|'))) {
      add(n, 'info', 'long-line', 'A very long line/paragraph \u2014 consider breaking it up.');
    }

    // @script [[step]] markers vs @build steps: the narrated auto-play advances ONE
    // step per [[step]], so a mismatch silently desyncs narration from reveals \u2014
    // and today the author has to count both by hand.
    const scriptText = [...raw.matchAll(/<!--\s*@script:\s*([\s\S]*?)-->/g)].map((m) => m[1]).join('\n');
    if (scriptText) {
      const stepMarks = (scriptText.match(/\[\[\s*step\s*\]\]/gi) || []).length;
      // The slide's steps as the build processor counts them: a @build without
      // `step:` / `enter:` appears at step 1 (or the meta page's @build default), so
      // two such blocks show TOGETHER; the count is the highest step any block uses
      // (enter / emphasis / exit). Counting the openers instead missed exactly that
      // (two unnumbered builds + two [[step]] looked fine) and flagged a slide with
      // two blocks sharing `step: 2`.
      const raws = [...raw.replace(/<!--\s*@script:[\s\S]*?-->/g, ' ').matchAll(/<!--\s*@build\b([^>]*?)-->/gi)].map((m) => m[1]);
      let buildSteps = 0;
      let unnumbered = 0;
      for (const a of raws) {
        const enter = buildStepArg(a, 'enter') ?? buildStepArg(a, 'step');
        if (enter === undefined) unnumbered++;
        buildSteps = Math.max(buildSteps, enter ?? defaultBuildStep, buildStepArg(a, 'emphasis') ?? 0, buildStepArg(a, 'exit') ?? 0);
      }
      // The slide's own count when the renderer gave it: a module can make steps of
      // its own (@exercise's answer, @explain's `steps:`) that no written @build
      // shows — two @exercise slides were reported as "0 step(s)" (2026-11-19).
      const own = counted && Number.isInteger(counted[i]) ? counted[i] : null;
      if (own !== null) buildSteps = own;
      if (stepMarks !== buildSteps && (stepMarks > 0 || buildSteps > 0)) {
        const hint = unnumbered > 1 && stepMarks > buildSteps
          ? ` ${unnumbered} @build blocks have no \`step:\` \u2014 they all appear at step ${defaultBuildStep}; number the later ones (\`step: 2\`, \`step: 3\`\u2026).`
          : '';
        add(n, 'warn', 'script-step-mismatch', `@script has ${stepMarks} [[step]] marker(s) but the slide's builds use ${buildSteps} step(s) \u2014 auto-play narration will desync from the reveals (one [[step]] per step).${hint}`);
      }
    }

    // KaTeX in a plain-text module field: some module fields are rendered as PLAIN
    // TEXT (escaped), so \(...\) shows up literally on the slide. Known fields:
    // @derivation's reason (right of the last |) \u2014 the expr side IS math-capable.
    for (const m of raw.matchAll(/<!--\s*@derivation[\s>][\s\S]*?-->([\s\S]*?)<!--\s*@end\s*-->/g)) {
      const body = m[1];
      const badReason = body.split('\n').some((line) => {
        const bar = line.lastIndexOf('|');
        return bar >= 0 && /\\\(|\\\[/.test(line.slice(bar + 1));
      });
      if (badReason) {
        add(n, 'warn', 'math-in-plain-field', '@derivation: the reason (right of "|") is rendered as plain text \u2014 \\(...\\) will show literally. Keep the reason in words; put maths in the expression (left) side.');
        break;
      }
    }
  });

  const uniqLevels = [...new Set(headingLevels)];
  if (uniqLevels.length > 1) add(0, 'info', 'mixed-heading-levels', `Slides mix heading levels (${uniqLevels.sort().map((l) => '#'.repeat(l)).join(', ')}) \u2014 pick one level for slide titles.`);

  findings.sort((a, b) => (a.slide - b.slide) || a.code.localeCompare(b.code));
  const summary = findings.reduce((acc, f) => (acc[f.severity] = (acc[f.severity] || 0) + 1, acc), {});
  return { slideCount: slideRaws.length, summary, findings };
}

// Each slide's build steps as the slides count them, for lintDeck: the renderer
// expands the modules (the bridge cannot run their renders) and runs the build pass
// on this split of the text, so the numbers line up with lintDeck's slides. null
// when the renderer cannot be asked — the lint then counts the written openers.
async function slideStepsOf(baseDir, text) {
  const blocks = splitBlocks(text);
  try {
    const r = await rly(baseDir, 'slideSteps', { meta: blocks[0] || '', slides: blocks.slice(1) }, 15000);
    return r && Array.isArray(r.steps) && r.steps.length === blocks.length - 1 ? r.steps : null;
  } catch {
    return null;
  }
}

// MDP decks are UTF-8. We read/write UTF-8 everywhere, but PRESERVE a file's
// original byte encoding on round-trip so an AI edit never introduces a spurious
// whole-file diff: strip a leading BOM for the AI's view, remember whether the file
// had one (+ its line endings), and re-apply both when writing back to disk.
const BOM = '\uFEFF';

// Current text of a deck (BOM-stripped) + its encoding profile: the live editor
// content when open, else the file. `nonUtf8` flags a file that is NOT valid UTF-8
// (e.g. Shift_JIS/CP932) — judged by a strict decoding, never by a U+FFFD in the text.
async function currentDeckText(baseDir, deckPath) {
  try {
    // The editor first compares an open tab with the file on disk: a tab without
    // unsaved edits is reloaded when the file changed (the author fixed a footer on
    // another computer — the tab kept showing, and every tool kept reading, the old
    // deck); one with edits is kept, and `diskChanged` says so.
    const r = await rly(baseDir, 'getDeckText', { path: deckPath }, 15000);
    if (r && r.open) {
      const text = String(r.text || '').replace(/^\uFEFF/, '');
      return { text, open: true, bom: false, crlf: /\r\n/.test(text), nonUtf8: false,
        ...(r.modified ? { modified: true } : {}),
        ...(r.diskChanged ? { diskChanged: true } : {}),
        ...(r.reloaded ? { reloaded: true } : {}),
        ...(r.answers ? { answers: r.answers } : {}),
      };
    }
  } catch { /* editor unavailable → fall back to disk */ }
  let buf;
  try { buf = await mdplink.vfsReadBuffer(vres(baseDir, deckPath)); }
  catch { return { text: '', open: false, bom: false, crlf: false, nonUtf8: false, missing: true }; }
  let text = buf.toString('utf-8');
  const bom = text.charCodeAt(0) === 0xFEFF;
  if (bom) text = text.slice(1);
  // strictly: a U+FFFD written in a valid UTF-8 deck (a lecture on mojibake) is text (fileTools' isUtf8)
  let nonUtf8 = false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { nonUtf8 = true; }
  return { text, open: false, bom, crlf: /\r\n/.test(text), nonUtf8 };
}

// What a tool reading or writing an OPEN deck reports about the editor: the file
// changed on disk while the editor holds unsaved edits (the tool worked on the
// editor's text; save_deck reports the difference and offers merge / overwrite), the
// tab was reloaded from disk first, and the @answer blocks' state.
const editorState = (cur, withAnswers = true) => ({
  ...(cur.diskChanged ? { diskChanged: 'The file on disk changed since the editor loaded it, and the editor has unsaved edits — this is the EDITOR\'s text. save_deck shows what changed on disk and offers merge: true / overwrite: true; reload_deck {discardUnsaved: true} takes the disk\'s version instead.' } : {}),
  ...(cur.reloaded ? { reloadedFromDisk: 'The file had changed on disk and the editor had no unsaved edits, so the editor reloaded it first — this is the file as it is now.' } : {}),
  ...(withAnswers && cur.answers ? { answers: cur.answers } : {}),
});

// Refuse to rewrite a file that is not valid UTF-8 — decoding it as UTF-8 and
// writing it back would replace every non-ASCII byte with U+FFFD, destroying the
// original text. Callers of any deck-WRITE must run this first.
function assertUtf8Writable(enc, deckPath) {
  if (enc && enc.nonUtf8) {
    throw new Error(`"${deckPath}" does not look like UTF-8 (it decoded with replacement characters, e.g. it may be Shift_JIS/CP932). Refusing to overwrite it — that would corrupt the text. Ask the user to re-save it as UTF-8 first.`);
  }
}

// Keep the PREVIOUS bytes of a closed deck before overwriting it, so a bad AI edit
// is recoverable. Backups live under the workspace root's `.mdp/mcp-backups/`
// (one per deck path, overwritten each write) — off in the deck folders.
async function backupDeck(baseDir, deckPath) {
  try {
    const prev = await mdplink.vfsReadBufferRaw(vres(baseDir, deckPath));   // with its records block
    const flat = deckPath.replace(/[\\/]/g, '__');
    await mdplink.vfsMkdirp(vres(baseDir, '.mdp/mcp-backups', 'w'));
    await mdplink.vfsWrite(vres(baseDir, `.mdp/mcp-backups/${flat}.bak`, 'w'), prev);
  } catch { /* file doesn't exist yet (new deck) → nothing to back up */ }
}

// Write a deck back: as an unsaved edit in the editor when open (the user reviews
// and saves), else straight to disk — preserving the original BOM + line endings,
// after stashing a recovery copy. Elided image placeholders are EXPANDED back to
// the real bytes (from the current file) so a round-tripped read_deck copy never
// drops images; an unmatched placeholder blocks the write instead of losing data.
async function writeDeckBack(baseDir, deckPath, newText, open, enc) {
  if (newText.includes('MDP_ELIDED_')) {
    const { text, unresolved } = expandBinary(newText, (enc && enc.text) || '');
    if (unresolved) {
      throw new Error(`This content has ${unresolved} shortened image placeholder(s) (MDP_ELIDED_…) that don't match any image in the current deck, so writing it would LOSE those images. read_deck shortens embedded images to save tokens — don't rebuild the whole deck from that copy; use patch_deck / replace_slide / append_slide for targeted edits.`);
    }
    newText = text;
  }
  if (open) {
    const r = await rly(baseDir, 'setOpenDeckText', { path: deckPath, text: newText }, 10000);
    if (r && r.applied) return { appliedTo: 'editor (unsaved — save_deck writes it to the file)', ...editorState(enc || {}, false) };
  }
  await backupDeck(baseDir, deckPath);
  let out = enc && enc.crlf ? newText.split('\n').join('\r\n') : newText;
  if (enc && enc.bom) out = BOM + out;
  await mdplink.vfsWrite(vres(baseDir, deckPath, 'w'), Buffer.from(out, 'utf-8'));
  rly(baseDir, 'refreshTree', { paths: [deckPath] }, 5000).catch(() => {});
  return { appliedTo: 'file (previous version saved to .mdp/mcp-backups/)' };
}

// Serialize the read-modify-write of any deck by PATH: MCP hosts can fire tool
// calls concurrently, and two overlapping edits to one deck would otherwise lose
// an update (both read the same base, the second write wins).
const deckLocks = new Map();
function withDeckLock(key, fn) {
  const prev = deckLocks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  deckLocks.set(key, run.then(() => {}, () => {}));
  return run;
}
// save_deck/reload_deck take the lock too: flushing (or discarding) a deck's editor
// buffer must not interleave with an in-flight read-modify-write of that same deck.
const WRITE_METHODS = new Set(['write_deck', 'append_slide', 'replace_slide', 'patch_deck', 'edit_slides', 'set_notes', 'set_script', 'set_time', 'batch_set_slides', 'save_deck', 'reload_deck']);
// Writes that author content — their result may carry a nudge about unread skills.
const AUTHORING_METHODS = new Set(['write_deck', 'append_slide', 'replace_slide', 'patch_deck', 'edit_slides', 'set_notes', 'set_script', 'set_time', 'batch_set_slides']);

// ---- tool implementations ------------------------------------------------------

async function callTool(method, params) {
  const baseDir = ctx.getBaseDir();
  if (!baseDir) throw new Error('No workspace folder is open in MDP.');
  return callToolFor(baseDir, method, params);
}

// Run one tool against a GIVEN workspace — the entry point for a caller that
// brings its own (the shared web server, one workspace per signed-in user).
async function callToolFor(baseDir, method, params) {
  const p = params || {};

  // Serialize concurrent writes to the SAME deck (lost-update prevention). The key
  // carries the workspace, because on a shared server the same relative path means
  // a different file for every user.
  if (WRITE_METHODS.has(method) && p.path && typeof p.path === 'string') {
    const deckPath = requireDeckPath(p.path);
    const key = `${typeof baseDir === 'string' ? baseDir : baseDir.key}\u0000${deckPath}`;
    const out = await withDeckLock(key, () => callToolInner(method, p, baseDir));
    // A verified write already reports the skills (verification.skills).
    if (AUTHORING_METHODS.has(method) && out && typeof out === 'object' && !out.verification) {
      const nudge = await skillNudge(baseDir, deckPath).catch(() => null);
      if (nudge) out.skills = nudge;
    }
    return out;
  }
  return callToolInner(method, p, baseDir);
}

// One-shot deck inspection: syntax/param validation (renderer, live registries) +
// design lint (local) + overflow measurement (renderer, issues only) in parallel.
// Used by check_deck and by the write tools' `verify: true`.
async function verifyDeck(baseDir, deckPath) {
  const cur = await currentDeckText(baseDir, deckPath);
  const { text } = cur;
  // Focus cues ([[look: …]] / [[mark: …]] / [[clear]]): their targets checked on the
  // rendered slides — only when the deck has any.
  const hasCues = /\[\[\s*(?:look|mark|clear|ink)\s*(?::|\]\])/i.test(text);
  // The slides are measured and their cues checked with the @answer blocks as the DECK
  // says — what the class sees —, never as the editor's toggle happens to show them:
  // a toggle left on "hide" turned every cue inside an answer into a "not visible"
  // warning (19 of them on 2026-10-28) and the measure into the handout's.
  const asDeck = 'deck';
  const [validate, lint, measure, skills, focus, imageWarn, glossary, reviewed, planned, checked, storyChecked] = await Promise.all([
    rly(baseDir, 'validateDeck', { path: deckPath }, 30000).catch((e) => ({ error: String((e && e.message) || e) })),
    slideStepsOf(baseDir, text).then((steps) => lintDeck(text, steps)),
    rly(baseDir, 'measureSlides', { path: deckPath, answers: asDeck }, 120000).catch((e) => ({ error: String((e && e.message) || e) })),
    skillReview(baseDir, deckPath).catch(() => null),
    hasCues ? rly(baseDir, 'focusCheck', { path: deckPath, answers: asDeck }, 120000).catch((e) => ({ error: String((e && e.message) || e) })) : null,
    imageFindings(baseDir, deckPath, text).catch(() => []),
    glossaryReview(baseDir, deckPath, text).catch(() => null),
    reviewTools.summary(baseDir, deckPath, text).catch(() => null),
    aiTools.planReview(baseDir, deckPath, text).catch(() => null),
    aiTools.checksReview(baseDir, deckPath, text).catch(() => null),
    storyTools.storyCheckReview(baseDir, deckPath, text).catch(() => null),
  ]);
  // One line about the answers when the editor shows them otherwise than the deck says
  // (the checks above did not follow the editor).
  // (The measure opened the deck, so its answer knows the editor's state even when
  // the deck was not open before.)
  const state = (measure && measure.answersState) || cur.answers || null;
  if (measure && measure.answersState) delete measure.answersState;
  const ans = state && state.has ? state : null;
  const answers = ans ? {
    answers: `${ans.deck === 'hide' ? 'hidden' : 'shown'} — as the deck says, which the class sees (the checks used that)`,
    ...(ans.source === 'editor' && ans.hidden !== (ans.deck === 'hide')
      ? { answersNote: `The editor's preview shows the @answer blocks ${ans.hidden ? 'HIDDEN' : 'shown'} (its toggle), unlike the deck. set_answers {mode: "default"} makes the editor follow the deck again; render tools take answers: "show" | "hide" for one call.` }
      : {}),
  } : {};
  return {
    path: deckPath, validate: withWarnings(validate, imageWarn), lint, measure,
    ...answers,
    ...(focus ? { focus } : {}),
    ...editorState(cur, false),
    ...(glossary ? { glossary } : {}),
    ...(skills ? { skills } : {}),
    ...(planned ? { plan: planned } : {}),
    // the persona checks (audience, presenter) and the knowledge / story / slide checks
    ...(checked || storyChecked ? { checks: { ...(checked || {}), ...(storyChecked || {}) } } : {}),
    ...(reviewed || {}),
    note: `validate = syntax/unknown modules/params/structure (errors block rendering); lint = design advisories (use judgment); measure = overflow/empty issues only (all clear when \`issues\` is empty); ${focus ? 'focus = each focus cue\'s targets on the slide as it is when the cue acts (error = nothing drawn; warn = drawn somewhere unintended or not visible then) — the cues\' text-level notes are in validate; ' : ''}${glossary ? 'glossary = the folder\'s glossaries as this deck reads them (needless rubies, unread rows, conflicting readings); ' : ''}skills = the checklists of this folder\'s slide skills — review the deck against them. ${reviewed && reviewed.review ? 'review = the findings beside the deck (get_review lists them: the person\'s own comments first); ' : ''}${reviewed && reviewed.story ? 'story = the deck\'s story: steps, errors, warnings, slides on no step (get_story / analyze_story for the findings); ' : ''}severity: warn = likely issue, info = style nudge.`,
  };
}

// The review's tools — a deck's findings, its snapshots, its flow (app/reviewTools.cjs).
// review_readiness also says whether the Claude Code kit (the review subagents and
// the loop skill) is installed — on the desktop, where Claude Code runs too.
const kitStatus = process.versions.electron ? () => require('./claudeReviewKit.cjs').kitStatus() : null;
const reviewTools = createReviewTools({ mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, splitBlocks, backupFiles, activeDeckPath, requireDeckPath, BOM, mdpChainDirs, kitStatus, applyExactEdits });
// The deck's story and the knowledge graphs (app/storyTools.cjs): get_story / patch_story /
// analyze_story, get_knowledge / patch_knowledge, absorb_deck_files.
const storyTools = createStoryTools({ mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, requireDeckPath, activeDeckPath, backupFiles });
// Personas, slide paradigms and the deck's plan directives (app/aiTools.cjs).
const aiTools = createAiTools({ mdplink, vres, rly, withDeckLock, wsKeyOf, currentDeckText, writeDeckBack, assertUtf8Writable, backupFiles, activeDeckPath, requireDeckPath, mdpChainDirs, applyExactEdits, appendToSection, markSkillsRead, skillWasRead });
// AI jobs (app/jobTools.cjs): the work the person queued in MDP, for any AI client.
const jobTools = createJobTools({ wsKeyOf, requireDeckPath, activeDeckPath });
// Generation strategies (app/strategyTools.cjs): the files and the runs, a step at a time.
const strategyTools = createStrategyTools({ mdplink, vres, rly, wsKeyOf, currentDeckText, backupFiles, activeDeckPath, requireDeckPath, mdpChainDirs });
// The general file tools — a lesson plan, a figure, a folder listing, a PDF's pages
// (app/fileTools.cjs).
const fileTools = createFileTools({ mdplink, vres, rly, withDeckLock, wsKeyOf, backupFiles, applyExactEdits, BOM, skillsLib, glossaryLib, markSkillsRead });

async function callToolInner(method, p, baseDir) {
  if (reviewTools.handles(method)) return reviewTools.handle(method, p, baseDir);
  if (storyTools.handles(method)) return storyTools.handle(method, p, baseDir);
  if (aiTools.handles(method)) return aiTools.handle(method, p, baseDir);
  if (jobTools.handles(method)) return jobTools.handle(method, p, baseDir);
  if (strategyTools.handles(method)) return strategyTools.handle(method, p, baseDir);
  if (fileTools.handles(method)) return fileTools.handle(method, p, baseDir);

  switch (method) {
    case 'list_decks': {
      const tree = await vtree(baseDir);
      const decks = [];
      (function walk(nodes) {
        for (const n of nodes || []) {
          if (n.type === 'file' && /\.slide\.md$/i.test(n.name)) decks.push(n.path);
          if (n.children) walk(n.children);
        }
      })(tree);
      return { decks, hint: 'Read one or two existing decks to imitate the user\'s style before authoring.' };
    }

    case 'get_style_samples': {
      // Sampled deck bodies (binary-elided) for distilling the author's style, plus
      // the currently-cached profile + its freshness, so the AI can decide whether a
      // (re)analysis is warranted. Scoped to a deck's `.mdp` chain (default: active).
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
      const chain = await mdpChainDirs(baseDir, deckPath);
      const nearestDir = chain[chain.length - 1];
      let profile = null;
      try { profile = JSON.parse(await mdplink.vfsReadText(vres(baseDir, `${nearestDir}/content.json`))).styleProfile || null; } catch { /* none */ }
      const tree = await vtree(baseDir);
      const decks = [];
      (function walk(nodes) { for (const n of nodes || []) { if (n.type === 'file' && /\.slide\.md$/i.test(n.name)) decks.push(n.path); if (n.children) walk(n.children); } })(tree);
      const limit = Math.min(Math.max(Number(p.limit) || 3, 1), 8);
      // Prefer decks nearest the scope folder (likely the same author/style).
      const scoreDeck = (dp) => (deckPath && dp.startsWith(deckPath.split('/').slice(0, -1).join('/')) ? 0 : 1);
      const chosen = decks.sort((a, b) => scoreDeck(a) - scoreDeck(b)).slice(0, limit);
      const samples = [];
      for (const dp of chosen) {
        try {
          const text = await mdplink.vfsReadText(vres(baseDir, dp));
          samples.push({ path: dp, content: elideBinary(text).text.slice(0, 8000) });
        } catch { /* skip unreadable */ }
      }
      return {
        scope: chain, configDir: nearestDir,
        currentProfile: profile,
        deckCount: decks.length,
        samples,
        note: 'Distill a concise style profile (tone, formality, sentence length, slide density, bullet vs prose, module/diagram habits, JP/EN, signature phrasings) from these samples, then save it with save_style_profile. If currentProfile exists and its basedOn already covers these decks, re-analysis may be unnecessary.',
      };
    }

    case 'save_style_profile': {
      if (typeof p.profile !== 'string' || !p.profile.trim()) throw new Error('"profile" (the distilled style description) is required.');
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
      const chain = await mdpChainDirs(baseDir, deckPath);
      const configDir = p.dir ? `${requireDeckPath(p.dir)}/.mdp` : chain[chain.length - 1];
      let content = {};
      try { content = JSON.parse(await mdplink.vfsReadText(vres(baseDir, `${configDir}/content.json`))) || {}; } catch { /* new */ }
      if (typeof content !== 'object' || Array.isArray(content)) content = {};
      content.version = content.version || 1;
      content.styleProfile = {
        text: p.profile.trim(),
        ...(p.analyzedDate ? { analyzedAt: String(p.analyzedDate) } : {}),
        ...(Array.isArray(p.basedOn) && p.basedOn.length ? { basedOn: p.basedOn.map(String) } : {}),
      };
      await mdplink.vfsWrite(vres(baseDir, `${configDir}/content.json`, 'w'), Buffer.from(JSON.stringify(content, null, 2), 'utf-8'));
      rly(baseDir, 'contentChanged', { paths: [`${configDir}/content.json`] }, 5000).catch(() => {});
      return { savedTo: `${configDir}/content.json`, note: 'Cached. It is now injected into get_slide_spec automatically — no need to re-read decks next time.' };
    }

    case 'read_deck': {
      // `slides` as the AIs write it: [1, 2, 3], "1-3", "2, 5", 4 (a procedure said "1-3";
      // a string used to read the WHOLE deck — the persona saw what came next)
      const slideNumbersOf = (v) => {
        const out = [];
        for (const x of (Array.isArray(v) ? v : v == null ? [] : String(v).split(','))) {
          const m = /^\s*(\d+)\s*(?:[-–〜~]\s*(\d+))?\s*$/.exec(String(x));
          if (!m) continue;
          const a = Number(m[1]); const b = m[2] != null ? Number(m[2]) : a;
          for (let n = Math.min(a, b); n <= Math.max(a, b) && out.length < 400; n++) out.push(n);
        }
        return out;
      };
      const deckPath = requireDeckPath(p.path);
      const cur0 = await currentDeckText(baseDir, deckPath);
      // story: false = without the story's marks (a reviewer reads as the audience first);
      // view: "audience" = as the audience meets the slides: the story's marks AND what only
      // the presenter has (notes, time budgets, ids, the plan) left out — what a persona
      // check's reader sees (2026-12-23: the readers took the notes' answers and revision
      // logs for what the audience hears). Every slide stays, so the numbers are the deck's.
      const audienceView = p.view === 'audience';
      if (p.view != null && !audienceView) throw new Error('view: "audience" is the only view (or leave it out for the source).');
      const hideStory = p.story === false || audienceView;
      let viewText = hideStory ? storyLib.withoutStory(cur0.text) : cur0.text;
      if (audienceView) viewText = withoutPresenterParts(viewText);
      const cur = viewText !== cur0.text ? { ...cur0, text: viewText } : cur0;
      const hiddenNote = audienceView
        ? { audienceView: 'As the audience meets the slides: the notes, time budgets, ids, plan directives and the story\'s marks are left out — never write this text back; edit slides with patch_deck / replace_slide on the source (read_deck without view).' }
        : null;
      const blocks = splitBlocks(cur.text);
      const slideCount = Math.max(0, blocks.length - 1);
      const encWarn = {
        ...(cur.nonUtf8 ? { encodingWarning: 'This file did NOT decode as valid UTF-8 (it shows replacement characters). It is likely Shift_JIS/CP932 or similar. Do NOT rewrite it with write_deck/patch_deck/etc. — that would corrupt the text; ask the user to convert it to UTF-8 first.' } : {}),
        ...editorState(cur),
      };

      // TOKEN-SAVER: `slides` (1-based; 0 = meta page) returns ONLY those blocks,
      // not the whole deck — for editing one slide of a long deck. Use
      // get_deck_outline first to pick which.
      const asked = slideNumbersOf(p.slides);
      if (asked.length) {
        const want = [...new Set(asked)].filter((n) => Number.isInteger(n) && n >= 0 && n < blocks.length).sort((a, b) => a - b);
        let elided = 0;
        const out = want.map((n) => { const e = elideBinary(blocks[n]); elided += e.elided; return { slide: n, content: e.text }; });
        return {
          path: deckPath, openInEditor: cur.open, slideCount, ...encWarn,
          ...(elided ? { binaryElided: 'Embedded images shortened to MDP_ELIDED_… placeholders (auto-restored on write; keep verbatim).' } : {}),
          ...(hiddenNote || (hideStory ? { storyHidden: 'The story\'s marks are left out (story: false) — do not write this text back; edit slides with patch_deck / replace_slide on what read_deck gives without it.' } : {})),
          slides: out,
        };
      }

      const { text: content, elided } = elideBinary(cur.text);
      return {
        path: deckPath, openInEditor: cur.open, slideCount, ...encWarn,
        ...(elided ? { binaryElided: `${elided} embedded image(s) were shortened to MDP_ELIDED_… placeholders to save tokens. They are auto-restored on write, so the images are NOT lost even if you write_deck this content back — but keep each placeholder EXACTLY as-is. Prefer patch_deck / replace_slide / append_slide for edits (cheaper and safer).` } : {}),
        ...(content.length > 40000 ? { sizeHint: 'Large deck — pass `slides:[n]` to read just the slides you need, or use get_deck_outline.' } : {}),
        ...(hiddenNote || (hideStory ? { storyHidden: 'The story\'s marks are left out (story: false) — never write this text back with write_deck: the story would be lost.' } : {})),
        content,
      };
    }

    case 'write_deck': {
      const deckPath = requireDeckPath(p.path);
      if (!/\.slide\.md$/i.test(deckPath)) throw new Error('Deck path must end in .slide.md');
      if (typeof p.content !== 'string') throw new Error('"content" is required.');
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const res = await writeDeckBack(baseDir, deckPath, p.content, cur.open, cur);
      const out = { path: deckPath, slideCount: Math.max(0, splitBlocks(p.content).length - 1), ...res };
      // verify: true → validate+lint+measure in the SAME response (write → inspect
      // was 4 round trips; now it's 1). Text checks only — images stay explicit.
      if (p.verify) out.verification = await verifyDeck(baseDir, deckPath);
      return out;
    }

    case 'append_slide': {
      const deckPath = requireDeckPath(p.path);
      if (typeof p.content !== 'string') throw new Error('"content" is required.');
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const blocks = splitBlocks(cur.text);
      blocks.push(`\n${p.content.trim()}\n`);
      const res = await writeDeckBack(baseDir, deckPath, joinBlocks(blocks), cur.open, cur);
      return { path: deckPath, slide: blocks.length - 1, slideCount: blocks.length - 1, ...res };
    }

    case 'replace_slide': {
      const deckPath = requireDeckPath(p.path);
      const n = Number(p.slide);
      if (typeof p.content !== 'string') throw new Error('"content" is required.');
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const blocks = splitBlocks(cur.text);
      if (!Number.isInteger(n) || n < 0 || n >= blocks.length) {
        throw new Error(`"slide" must be 0 (meta) … ${blocks.length - 1}; the deck has ${blocks.length - 1} slide(s).`);
      }
      blocks[n] = `\n${p.content.trim()}\n`;
      const res = await writeDeckBack(baseDir, deckPath, joinBlocks(blocks), cur.open, cur);
      return { path: deckPath, slide: n, slideCount: blocks.length - 1, ...res };
    }

    // set_notes / set_script share one implementation: attach a `<!-- @KIND: … -->`
    // block to a slide without touching its visible content. @note = supplementary
    // reminder; @script = the read-aloud manuscript (drives the talk-time estimate).
    case 'set_notes':
    case 'set_script': {
      const kind = method === 'set_script' ? 'script' : 'note';
      const field = method === 'set_script' ? 'script' : 'notes';
      const deckPath = requireDeckPath(p.path);
      const n = Number(p.slide);
      const textArg = p[field];
      if (typeof textArg !== 'string') throw new Error(`"${field}" is required (empty string clears it).`);
      if (textArg.includes('-->')) throw new Error(`The ${kind} must not contain "-->" (it would close the HTML comment).`);
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const blocks = splitBlocks(cur.text);
      if (!Number.isInteger(n) || n < 1 || n >= blocks.length) {
        throw new Error(`"slide" must be 1 … ${blocks.length - 1} (attaches to content slides, not the meta page).`);
      }
      let block = blocks[n];
      // In 'replace' (default) strip this kind's existing directives; 'append' keeps them.
      if (p.mode !== 'append') block = block.replace(new RegExp(`[ \\t]*<!--\\s*@${kind}:[\\s\\S]*?-->[ \\t]*\\r?\\n?`, 'g'), '');
      const content = textArg.trim();
      if (content) block = `${block.replace(/\s*$/, '')}\n<!-- @${kind}: ${content} -->\n`;
      blocks[n] = block;
      const res = await writeDeckBack(baseDir, deckPath, joinBlocks(blocks), cur.open, cur);
      return { path: deckPath, slide: n, mode: p.mode === 'append' ? 'append' : 'replace', cleared: !content, ...res };
    }

    // Set (or clear) a slide's explicit `<!-- @time … -->` budget.
    case 'set_time': {
      const deckPath = requireDeckPath(p.path);
      const n = Number(p.slide);
      const timeStr = String(p.time ?? '').trim();
      if (timeStr && parseTimeToSeconds(timeStr) == null) {
        throw new Error(`"time" is not a recognized duration — use forms like 90s, 2m, 1m30s, 1:30 (or "" to clear).`);
      }
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const blocks = splitBlocks(cur.text);
      if (!Number.isInteger(n) || n < 1 || n >= blocks.length) {
        throw new Error(`"slide" must be 1 … ${blocks.length - 1}.`);
      }
      let block = blocks[n].replace(/[ \t]*<!--\s*@time\s+[\s\S]*?-->[ \t]*\r?\n?/gi, '');
      if (timeStr) block = `${block.replace(/\s*$/, '')}\n<!-- @time ${timeStr} -->\n`;
      blocks[n] = block;
      const res = await writeDeckBack(baseDir, deckPath, joinBlocks(blocks), cur.open, cur);
      return { path: deckPath, slide: n, seconds: timeStr ? parseTimeToSeconds(timeStr) : null, cleared: !timeStr, ...res };
    }

    // TOKEN-SAVER: set @note/@script/@time on MANY slides in ONE call+write, instead
    // of N round-trips. `edits`: [{slide, note?, script?, time?, mode?}]. Atomic —
    // any invalid edit aborts the whole batch (nothing written).
    case 'batch_set_slides': {
      const deckPath = requireDeckPath(p.path);
      const edits = Array.isArray(p.edits) ? p.edits : null;
      if (!edits || !edits.length) throw new Error('"edits" (array of {slide, note?, script?, time?}) is required.');
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const blocks = splitBlocks(cur.text);
      const N = blocks.length - 1;
      const setKind = (block, kind, value, mode) => {
        const v = String(value);
        if (v.includes('-->')) throw new Error(`slide edit "${kind}" must not contain "-->".`);
        let b = block;
        if (kind === 'time') {
          b = b.replace(/[ \t]*<!--\s*@time\s+[\s\S]*?-->[ \t]*\r?\n?/gi, '');
          const tv = v.trim();
          if (tv) { if (parseTimeToSeconds(tv) == null) throw new Error(`"time" "${tv}" is not a recognized duration.`); b = `${b.replace(/\s*$/, '')}\n<!-- @time ${tv} -->\n`; }
        } else {
          if (mode !== 'append') b = b.replace(new RegExp(`[ \\t]*<!--\\s*@${kind}:[\\s\\S]*?-->[ \\t]*\\r?\\n?`, 'g'), '');
          const tv = v.trim();
          if (tv) b = `${b.replace(/\s*$/, '')}\n<!-- @${kind}: ${tv} -->\n`;
        }
        return b;
      };
      const edited = [];
      for (const ed of edits) {
        const n = Number(ed.slide);
        if (!Number.isInteger(n) || n < 1 || n > N) throw new Error(`edit for slide ${ed.slide}: out of range 1…${N}.`);
        let block = blocks[n];
        if ('note' in ed) block = setKind(block, 'note', ed.note ?? '', ed.mode);
        if ('script' in ed) block = setKind(block, 'script', ed.script ?? '', ed.mode);
        if ('time' in ed) block = setKind(block, 'time', ed.time ?? '');
        blocks[n] = block;
        edited.push(n);
      }
      const res = await writeDeckBack(baseDir, deckPath, joinBlocks(blocks), cur.open, cur);
      const out = { path: deckPath, edited, ...res };
      if (p.verify) out.verification = await verifyDeck(baseDir, deckPath);
      return out;
    }

    case 'list_modules': {
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir);
      const chain = await mdpChainDirs(baseDir, deckPath);
      const disabled = await disabledModules(baseDir, chain);
      const all = await listScoped(baseDir, chain, 'modules', '.mdpmod.xml', assetPath(baseDir, 'modules'));
      return { scope: chain, modules: all.map((m) => ({ ...m, disabled: disabled.has(m.name) || undefined })) };
    }

    case 'list_themes': {
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir);
      const chain = await mdpChainDirs(baseDir, deckPath);
      const themes = await listScoped(baseDir, chain, 'themes', '.css', assetPath(baseDir, 'themes'));
      return { scope: chain, themes: themes.map((t) => t.name) };
    }

    case 'list_snippets': {
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir);
      const chain = await mdpChainDirs(baseDir, deckPath);
      const cats = new Map(); // category -> [labels]
      const addFile = (raw) => {
        let arr; try { arr = JSON.parse(raw); } catch { return; }
        if (!Array.isArray(arr)) return;
        for (const c of arr) {
          if (!c || !Array.isArray(c.items)) continue;
          const key = String(c.category || 'Snippets');
          if (!cats.has(key)) cats.set(key, []);
          for (const it of c.items) if (it && it.label) cats.get(key).push(String(it.label));
        }
      };
      // Built-in defaults, then the deck's `.mdp` chain (root→nearest) — same merge as the app.
      try { addFile(fs.readFileSync(path.join(assetPath(baseDir, ''), 'default-snippets.json'), 'utf-8')); } catch { /* none bundled */ }
      for (const cdir of chain) {
        try {
          for (const e of await mdplink.vfsList(vres(baseDir, `${cdir}/snippets`))) {
            if (e.isDir || !e.name.toLowerCase().endsWith('.json')) continue;
            try { addFile(await mdplink.vfsReadText(vres(baseDir, `${cdir}/snippets/${e.name}`))); } catch { /* skip bad file */ }
          }
        } catch { /* no snippets dir in this `.mdp` */ }
      }
      const categories = [...cats.entries()].map(([category, items]) => ({ category, items }));
      return { scope: chain, categories, note: 'Insertable text snippets grouped by category (built-ins + workspace .mdp). Create or extend with write_asset (kind: "snippet"); see get_asset_templates (kind: "snippet") for the file format.' };
    }

    case 'read_module': {
      const mp = String(p.path || '');
      if (mp.startsWith('builtin:')) {
        const rel = mp.slice('builtin:'.length);
        if (rel.includes('..')) throw new Error('Invalid module path.');
        return fs.readFileSync(path.join(assetPath(baseDir, ''), rel), 'utf-8');
      }
      return await mdplink.vfsReadText(vres(baseDir, requireDeckPath(mp)));
    }

    case 'get_deck_outline': {
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
      const { text } = await currentDeckText(baseDir, deckPath);
      const runs = await readRehearsalRuns(baseDir, deckPath);
      const measured = measuredOf(runs);
      const outline = outlineDeck(text, readingCpm(baseDir), measured);
      const measuredSlides = outline.slides.filter((s) => s.measuredSec != null && !s.hidden).length;
      if (measuredSlides) outline.measuredSlides = measuredSlides;
      // Measured time from the most recent rehearsal (a person's, or the TTS dry run
      // — a narration measured for the estimates is already in `seconds`).
      const rehearsals = runs.filter((r) => !isNarrationRun(r));
      const last = rehearsals.length ? rehearsals[rehearsals.length - 1] : null;
      if (last) {
        outline.slides = outline.slides.map((s) => {
          const r = findRunSlide(last.slides, s.slide, s.heading);
          return r ? { ...s, rehearsalSec: r.actualSec } : s;
        });
        outline.lastRehearsal = { at: last.endedAt, source: last.source, totalSec: last.totalSec, plannedTotalSec: last.plannedTotalSec, complete: !!last.complete, runs: rehearsals.length };
      }
      return { path: deckPath, ...outline, note: '`slide` is the 1-based POSITION in the file; `page` is the number PRINTED bottom-right on the slide — they differ because covers and hidden slides carry no number. Cite `page` to the user and to readers; pass `slide` to tools that take a slide number. `id` is the slide\'s `@id` anchor, which `[](#id)` renders as that page number. Per-slide `seconds` and total `estimatedMinutes` are a rough talk-time estimate: a slide\'s `<!-- @time … -->` if set (explicitTime); else, for a slide with a `<!-- @script: … -->`, how long its narration took when MDP measured it (`measuredSec`: the narrated auto-play or a narrated video with "Update the time estimates" — words, pauses and the activities the script waits for, at the narrator\'s voice speed; it holds until that script is edited), else the script\'s read time at the user\'s reading speed; else a complexity estimate (base + bullets + visuals). @note does NOT affect time (it\'s supplementary). Set @time or write an @script for accuracy. Hidden slides excluded.' + (last ? ' `rehearsalSec` = seconds the speaker ACTUALLY spent on the slide in the last recorded rehearsal (get_rehearsals has every run, planned vs actual).' : '') };
    }

    case 'get_rehearsals': {
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
      const want = Math.max(1, Math.min(20, Number(p.last) || 3));
      const all = await readRehearsalRuns(baseDir, deckPath);
      const { text } = await currentDeckText(baseDir, deckPath);
      const outline = outlineDeck(text, readingCpm(baseDir), measuredOf(all));
      const current = outline.slides.map((s) => ({ slide: s.slide, heading: s.heading, plannedSec: s.seconds, ...(s.explicitTime ? { explicitTime: s.explicitTime } : {}), ...(s.measuredSec != null ? { measuredSec: s.measuredSec } : {}), ...(s.hidden ? { hidden: true } : {}) }));
      const r1 = (v) => Math.round(v * 10) / 10;
      const runs = all.slice(-want).reverse().map((run) => {
        const slides = run.slides.map((r) => ({
          slide: r.slide, heading: r.heading, plannedSec: r.plannedSec, actualSec: r1(r.actualSec),
          diffSec: r1(r.actualSec - r.plannedSec), ...(r.visits > 1 ? { visits: r.visits } : {}),
          ...(r.speechSec != null ? { speechSec: r1(r.speechSec) } : {}),
        }));
        const spokenTotal = slides.reduce((a, s) => a + s.actualSec, 0);
        return {
          id: run.id, source: run.source, startedAt: run.startedAt, endedAt: run.endedAt,
          totalSec: r1(run.totalSec), plannedTotalSec: run.plannedTotalSec, diffSec: r1(run.totalSec - run.plannedTotalSec),
          slideCount: run.slideCount, lastSlide: run.lastSlide, complete: !!run.complete,
          ...(run.readingCpm ? { readingCpm: run.readingCpm } : {}),
          ...(run.narrator ? { narrator: run.narrator } : {}),
          spokenSlides: slides.length, spokenTotalSec: r1(spokenTotal), slides,
        };
      });
      return {
        path: deckPath, sidecar: rehearsalPathFor(deckPath), totalRuns: all.length, runs,
        currentPlan: { totalSec: Math.round(outline.estimatedMinutes * 60), slides: current },
        note: runs.length
          ? 'Newest run first. Per slide: plannedSec = the budget at the time of the run (from @time, else the script/complexity estimate), actualSec = measured, diffSec = actual − planned (positive = over). A "presenter" run is a live stopwatch (revisits summed; a slide not visited is absent); a "tts" run is a synthetic read of the @script and only has slides with a script; an "autoplay" / "video" run is the narrated auto-play / a narrated video measured with "Update the time estimates" (words, pauses and the activities the script waits for; `speechSec` = the words alone; `narrator` = voice and speed) — its times ARE the current estimates of those scripts (currentPlan `measuredSec`). `complete:false` = stopped before the last slide, so its total is partial. `currentPlan` is the deck as it is NOW (budgets may have changed since the run). To adjust: set `@time` to what the speaker actually needs (set_time / batch_set_slides) and/or trim or expand the `@script` of slides that consistently over/under-run; keep the deck total inside the talk\'s limit.'
          : 'No rehearsal has been recorded for this deck yet. Runs are saved when the user times a run with the presenter tool (▶ then ‖ / reset), completes the TTS Rehearse dialog, or narrates the deck (auto-play, or export_video with updateTimes) with "Update the time estimates".',
      };
    }

    case 'lint_deck': {
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
      const { text } = await currentDeckText(baseDir, deckPath);
      return { path: deckPath, ...lintDeck(text, await slideStepsOf(baseDir, text)), note: 'Design & consistency advisories — complements validate_deck (syntax/params) and measure_slides (overflow/fill). severity: warn = likely issue, info = style nudge. slide 0 = deck-level. Use judgment; not every finding needs a change.' };
    }

    case 'search_decks': {
      // Slide by slide, like the app's search (src/features/search): the deck's
      // title/subtitle and each slide's heading and visible text — never speaker notes
      // or scripts. Terms are AND-ed; a term may also be met by the deck's title.
      const terms = String(p.query || '').normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) throw new Error('Provide "query".');
      const tree = await vtree(baseDir);
      const decks = [];
      (function walk(nodes) {
        for (const n of nodes || []) {
          if (n.type === 'file' && /\.slide\.md$/i.test(n.name)) decks.push(n.path);
          if (n.children) walk(n.children);
        }
      })(tree);
      const results = [];
      for (const deckPath of decks.slice(0, 300)) {
        let text;
        try { text = await mdplink.vfsReadText(vres(baseDir, deckPath)); } catch { continue; }
        const blocks = splitBlocks(text);
        const meta = blocks[0] || '';
        const title = metaField(meta, 'title');
        const subtitle = metaField(meta, 'subtitle');
        const deckNorm = `${title}\n${subtitle}`.normalize('NFKC').toLowerCase();
        const titleMatch = terms.every((t) => deckNorm.includes(t));
        const slides = [];
        let best = 0;
        blocks.slice(1).forEach((raw, i) => {
          const { heading, text: body } = slideSearchText(raw);
          const h = heading.toLowerCase();
          const b = body.toLowerCase();
          let score = 0;
          for (const t of terms) {
            if (h.includes(t)) score += 30;
            else if (b.includes(t)) score += 10;
            else if (!deckNorm.includes(t)) return;
          }
          if (!score) return;
          best = Math.max(best, score);
          const at = terms.map((t) => b.indexOf(t)).filter((x) => x >= 0).sort((x, y) => x - y)[0];
          const snippet = at === undefined ? '' : `${at > 40 ? '…' : ''}${body.slice(Math.max(0, at - 40), at + 60)}${at + 60 < body.length ? '…' : ''}`;
          slides.push({ slide: i + 1, ...(heading ? { heading } : {}), ...(snippet ? { snippet } : {}) });
        });
        if (!slides.length && !titleMatch) continue;
        results.push({
          path: deckPath, title: title || undefined, ...(titleMatch ? { titleMatch: true } : {}),
          slideCount: slides.length, slides: slides.slice(0, 8),
          score: best + (titleMatch ? 20 : 0) + Math.min(slides.length, 10),
        });
      }
      results.sort((a, b) => b.score - a.score);
      return { results: results.slice(0, 20).map(({ score, ...r }) => r) };
    }

    case 'patch_deck': {
      const deckPath = requireDeckPath(p.path);
      // BATCH form: `edits: [{old_str, new_str, all?}, ...]` — N independent fixes in
      // ONE call+write (was 1 round trip per fix). The legacy single old_str/new_str
      // form is normalized into a 1-item batch. ALL edits are validated against the
      // running text BEFORE anything is written (atomic: one bad edit fails the call).
      const edits = Array.isArray(p.edits) && p.edits.length
        ? p.edits
        : [{ old_str: p.old_str, new_str: p.new_str, all: p.all }];
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const { text, replaced } = applyExactEdits(cur.text, edits, 'the deck');
      const res = await writeDeckBack(baseDir, deckPath, text, cur.open, cur);
      const out = { path: deckPath, applied: edits.length, replaced, ...res };
      if (p.verify) out.verification = await verifyDeck(baseDir, deckPath);
      return out;
    }

    case 'edit_slides': {
      const deckPath = requireDeckPath(p.path);
      const cur = await currentDeckText(baseDir, deckPath);
      assertUtf8Writable(cur, deckPath);
      const blocks = splitBlocks(cur.text);
      const N = blocks.length - 1;
      const inRange = (v, lo, hi, what) => {
        if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`"${what}" must be ${lo}…${hi} (deck has ${N} slide(s)).`);
        return v;
      };
      if (p.op === 'insert') {
        if (typeof p.content !== 'string') throw new Error('"content" is required for insert.');
        const after = inRange(Number(p.after ?? N), 0, N, 'after');
        blocks.splice(after + 1, 0, `\n${p.content.trim()}\n`);
      } else if (p.op === 'delete') {
        blocks.splice(inRange(Number(p.slide), 1, N, 'slide'), 1);
      } else if (p.op === 'move') {
        const from = inRange(Number(p.slide), 1, N, 'slide');
        const to = inRange(Number(p.to), 1, N, 'to');
        const [b] = blocks.splice(from, 1);
        blocks.splice(to, 0, b);
      } else {
        throw new Error('"op" must be insert | delete | move.');
      }
      const res = await writeDeckBack(baseDir, deckPath, joinBlocks(blocks), cur.open, cur);
      return { path: deckPath, op: p.op, slideCount: blocks.length - 1, ...res };
    }

    case 'list_images': {
      const { deckPath, chain } = await deckScope(baseDir, p.deck);
      const lib = await readLibrary(baseDir, chain);
      const own = deckPath ? deckImageDefs((await currentDeckText(baseDir, deckPath)).text) : [];
      const ownAliases = new Set(own.map((d) => d.alias));
      // Expose `path` for managed files; hide the internal `data:` payload (huge).
      const images = [...lib.values()].map(({ rel, data, ...e }) => ({ ...e, ...(rel ? { path: rel } : {}), ...(ownAliases.has(e.alias) ? { overriddenByDeck: true } : {}) }));
      const seen = new Set();
      const deckImages = own.map((d) => {
        const { rel, data, ...e } = imageValueEntry(d.value, deckPath);
        const first = !seen.has(d.alias);
        seen.add(d.alias);
        return { alias: d.alias, ...e, ...(rel ? { path: rel } : {}), ...(d.description ? { description: d.description } : {}), ...(d.tags ? { tags: d.tags } : {}), ...(first ? {} : { unused: 'defined earlier in this deck — the first definition is used' }) };
      });
      return {
        scope: chain, ...(deckPath ? { deck: deckPath } : {}), images, ...(deckImages.length ? { deckImages } : {}),
        hint: 'Reference as ![alt](@alias); use read_image (alias or path) to see one. deckImages = the deck\'s own <!-- @image alias --> definitions: in that deck they win over a library image of the same alias (overriddenByDeck).',
      };
    }

    case 'list_templates': {
      const chain = await mdpChainDirs(baseDir, await activeDeckPath(baseDir).catch(() => ''));
      const templates = await listScoped(baseDir, chain, 'templates', '.md', assetPath(baseDir, 'templates'));
      return { templates };
    }

    case 'read_template': {
      const tp = String(p.path || '');
      if (tp.startsWith('builtin:')) {
        const rel = tp.slice('builtin:'.length);
        if (rel.includes('..')) throw new Error('Invalid template path.');
        return fs.readFileSync(path.join(assetPath(baseDir, ''), rel), 'utf-8');
      }
      return await mdplink.vfsReadText(vres(baseDir, requireDeckPath(tp)));
    }

    case 'read_theme': {
      const name = String(p.name || '').replace(/\.css$/i, '');
      if (!/^[\w.-]+$/.test(name)) throw new Error('Invalid theme name.');
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
      const chain = await mdpChainDirs(baseDir, deckPath);
      for (const cdir of [...chain].reverse()) { // nearest first
        try { return await mdplink.vfsReadText(vres(baseDir, `${cdir}/themes/${name}.css`)); } catch { /* keep looking */ }
      }
      try { return fs.readFileSync(path.join(assetPath(baseDir, 'themes'), `${name}.css`), 'utf-8'); }
      catch { throw new Error(`Theme "${name}" not found (see list_themes).`); }
    }

    case 'get_asset_templates': {
      const read = (rel) => { try { return fs.readFileSync(path.join(assetPath(baseDir, ''), rel), 'utf-8'); } catch { return ''; } };
      const SNIPPET_TEMPLATE = JSON.stringify(
        [{ category: 'My Snippets', items: [{ label: 'Example', text: 'Hello, MDP!\n', description: 'Inserted at the cursor' }] }],
        null, 2,
      );
      const templateFor = (k) => k === 'module' ? read('default-module.mdpmod.xml')
        : k === 'effect' ? read('default-effect.mdpfx.xml')
        : k === 'theme' ? read('themes/default.css')
        : k === 'snippet' ? SNIPPET_TEMPLATE
        : k === 'skill' ? read('default-skill.md')
        : k === 'glossary' ? glossaryLib.renderGlossary({
          title: 'machine-learning', description: '機械学習の用語の読み', lang: 'ja',
          terms: [{ term: 'SHAP', reading: 'シャップ', note: '説明手法' }, { term: 'Shapley値', reading: 'シャプレーち' }, { term: 'ROC曲線', reading: 'アールオーシーきょくせん' }],
        }) : '';
      const kind = p.kind ? String(p.kind) : null;
      // One kind → its template + authoring guide + what already exists (to imitate /
      // avoid duplicating). No kind → all of them, guides only (call again with a
      // kind for a template + the existing list).
      if (kind) {
        if (!ASSET_GUIDES[kind]) throw new Error('"kind" must be module | effect | theme | snippet | skill | glossary.');
        return {
          kind,
          template: templateFor(kind),
          guide: ASSET_GUIDES[kind],
          existing: await listWorkspaceAssets(baseDir, kind),
          note: kind === 'skill'
            ? 'Write with write_skill (name, description, content = the Markdown body; dir = which folder\'s .mdp). The `existing` list is the workspace-root .mdp only — get_skill() lists what a deck\'s folder actually sees.'
            : kind === 'glossary'
              ? 'Write with write_glossary (name, terms or content, description, lang; dir = which folder\'s .mdp) and add terms later with patch_glossary. The `existing` list is the workspace-root .mdp only — get_glossary() lists what a deck\'s folder actually reads.'
              : 'Write with write_asset (kind, name, content). The `existing` list is this workspace\'s .mdp only — for the full merged set (incl. built-ins) use the FIND tool named at the end of the guide.',
        };
      }
      return {
        kinds: Object.keys(ASSET_GUIDES),
        guides: ASSET_GUIDES,
        note: 'Call again with a `kind` to get that asset\'s TEMPLATE plus the list of ones that already exist, then create it with write_asset.',
      };
    }

    case 'write_asset': {
      const kind = String(p.kind || '');
      const name = String(p.name || '');
      const content = String(p.content ?? '');
      if (!/^[\w-]+$/.test(name)) throw new Error('"name" must be letters/digits/-/_.');
      if (!content.trim()) throw new Error('"content" is required.');
      const spec = {
        module: { sub: 'modules', ext: '.mdpmod.xml', check: /<module[\s>][\s\S]*<name>/ },
        effect: { sub: 'effects', ext: '.mdpfx.xml', check: /<effect[\s>][\s\S]*<name>/ },
        theme: { sub: 'themes', ext: '.css', check: /./ },
        snippet: { sub: 'snippets', ext: '.json', check: null },
      }[kind];
      if (kind === 'skill') throw new Error('Skills have their own tools: write_skill / patch_skill / delete_skill.');
      if (kind === 'glossary') throw new Error('Glossaries have their own tools: write_glossary / patch_glossary / delete_glossary.');
      if (!spec) throw new Error('"kind" must be module | effect | theme | snippet.');
      if (kind === 'snippet') {
        let parsed;
        try { parsed = JSON.parse(content); }
        catch { throw new Error('Snippet content must be valid JSON — see get_asset_templates (kind: "snippet").'); }
        if (!Array.isArray(parsed) || !parsed.every((c) => c && typeof c === 'object' && Array.isArray(c.items))) {
          throw new Error('Snippet content must be a JSON array of { category, items:[{ label, text }] } — see get_asset_templates (kind: "snippet").');
        }
      } else if (spec.check && !spec.check.test(content)) {
        throw new Error(`Content does not look like a valid ${kind} file — see get_asset_templates.`);
      }
      const dir = p.dir ? requireDeckPath(p.dir) : '';
      const rel = `${dir ? dir + '/' : ''}.mdp/${spec.sub}/${name}${spec.ext}`;
      const hasScript = (kind === 'module' || kind === 'effect') && /<script[\s>]/i.test(content);
      // A module's or an effect's <script> RUNS inside MDP: that one stays the person's
      // to approve (Settings → MCP: 'confirm', the default, shows a review dialog;
      // 'auto' approves silently) — whoever got an AI to write it should not also get
      // code run in the app unseen. Everything else is written at once (2026-10-29: an
      // MCP tool never waits for the person), the replaced file backed up.
      let ok = { approved: true };
      const replaced = await mdplink.vfsExists(vres(baseDir, rel)).catch(() => false);
      if (hasScript) {
        ok = await rly(baseDir, 'confirmAssetWrite', { kind, name, rel, hasScript, content, action: replaced ? 'update' : 'create' }, 300000);
        if (!ok || !ok.approved) throw new Error(`The user declined to save this ${kind} (its <script> would run inside MDP). Nothing was written.`);
      }
      const backups = replaced ? await backupFiles(baseDir, [rel]) : [];
      await mdplink.vfsWrite(vres(baseDir, rel, 'w'), Buffer.from(content, 'utf-8'));
      // The tree shows it (its folder listed again); a module / effect is registered
      // again live, a theme redrawn (the renderer reads `paths`).
      rly(baseDir, 'refreshTree', { paths: [rel] }, 5000).catch(() => {});
      const note = [
        hasScript ? `Registered live — its <script> will run in MDP.` : 'Registered live.',
        ok.note,   // e.g. "nobody reviewed this" where there is no user at the screen
      ].filter(Boolean).join(' ');
      return { saved: rel, ...(replaced ? { action: 'replaced', ...(backups[0] ? { backup: backups[0] } : {}) } : { action: 'created' }), note };
    }

    // Live tools → renderer.
    case 'validate_deck': {
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir).catch(() => '');
      const r = await rly(baseDir, 'validateDeck', { path: p.path ? deckPath : undefined, text: typeof p.text === 'string' ? p.text : undefined }, 30000);
      const text = typeof p.text === 'string' ? p.text : deckPath ? (await currentDeckText(baseDir, deckPath)).text : '';
      return withWarnings(r, await imageFindings(baseDir, deckPath, text).catch(() => []));
    }
    case 'read_image': {
      const maxWidth = p.maxWidth ? Number(p.maxWidth) : undefined;
      if (p.alias) {
        // Resolve the alias HERE as the deck's slides do — its OWN definition first
        // (the first one), then the `.mdp` library chain (works for any scope, and
        // headlessly) — then hand a concrete path/data to the renderer to rasterise
        // + downscale.
        const { deckPath, chain } = await deckScope(baseDir, p.deck);
        const alias = String(p.alias);
        const own = deckPath ? deckImageDefs((await currentDeckText(baseDir, deckPath)).text).find((d) => d.alias === alias) : null;
        const e = own ? imageValueEntry(own.value, deckPath) : (await readLibrary(baseDir, chain)).get(alias);
        if (!e) throw new Error(`Unknown image alias "${p.alias}" — not defined in this deck or its image library (see list_images).`);
        if (e.kind === 'url') throw new Error(`Alias "${p.alias}" points at a URL — it cannot be fetched (offline-first).`);
        return await rly(baseDir, 'readImage', e.kind === 'data' ? { dataUrl: e.data, maxWidth } : { path: e.rel, maxWidth }, 30000);
      }
      if (p.path) return await rly(baseDir, 'readImage', { path: requireDeckPath(p.path), maxWidth }, 30000);
      throw new Error('Provide "path" or "alias".');
    }
    case 'render_deck_overview': return await rly(baseDir, 'renderDeckOverview', { path: p.path ? requireDeckPath(p.path) : undefined, thumbWidth: p.thumbWidth ? Number(p.thumbWidth) : undefined }, 170000);
    case 'render_slides': {
      const slides = Array.isArray(p.slides) ? p.slides.map(Number).filter((n) => Number.isInteger(n)) : [];
      if (!slides.length) throw new Error('Provide "slides": an array of 1-based slide numbers (max 12).');
      return await rly(baseDir, 'renderSlides', { path: p.path ? requireDeckPath(p.path) : undefined, slides, width: p.width ? Number(p.width) : undefined, answers: p.answers === 'show' || p.answers === 'hide' ? p.answers : undefined }, 170000);
    }
    case 'check_deck': {
      // One-shot inspection: validate (syntax/params/structure) + lint (design
      // advisories) + measure (overflow — issues only), one response. With `text`
      // it's a DRY RUN: the candidate content is checked without writing anything
      // (no measure — rendering needs a real, open deck).
      if (typeof p.text === 'string' && p.text.trim()) {
        const scopeOf = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir).catch(() => '');
        const [validate, lint, imageWarn] = await Promise.all([
          rly(baseDir, 'validateDeck', { text: String(p.text) }, 30000),
          slideStepsOf(baseDir, String(p.text)).then((steps) => lintDeck(String(p.text), steps)),
          imageFindings(baseDir, scopeOf, String(p.text)).catch(() => []),
        ]);
        return { dryRun: true, validate: withWarnings(validate, imageWarn), lint, note: 'Dry run on the given text — nothing was written. measure/overflow needs the deck written + open (call check_deck with `path`, or write with verify: true).' };
      }
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
      return await verifyDeck(baseDir, deckPath);
    }
    case 'bootstrap': {
      // Everything an authoring session needs, ONE response: the full slide spec
      // (format + module/effect indexes + themes + cached style profile + the
      // folder's slide skills), plus the workspace's decks, templates and image
      // aliases. Replaces ~6 opening calls.
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => null);
      const chain = await mdpChainDirs(baseDir, deckPath || '');
      const [spec, decksR, templatesR, imagesR, skills, glossaries, audience, paradigms] = await Promise.all([
        rly(baseDir, 'spec', { skillDirs: chain, ...(deckPath ? { deck: deckPath } : {}) }, 30000),
        callToolInner('list_decks', {}, baseDir),
        callToolInner('list_templates', deckPath ? { deck: deckPath } : {}, baseDir).catch(() => ({ templates: [] })),
        callToolInner('list_images', deckPath ? { deck: deckPath } : {}, baseDir).catch(() => ({ images: [] })),
        skillsForChain(baseDir, chain),
        glossariesForChain(baseDir, chain),
        reviewTools.audienceIndex(baseDir, chain, deckPath || ''),
        paradigmsForChain(baseDir, chain),
      ]);
      markSkillsRead(baseDir, [...skills, ...paradigms].filter((s) => s.always));   // their text is in the spec
      const toRead = [...skills, ...paradigms].filter((s) => !s.always).map((s) => s.name);
      return {
        spec,
        decks: decksR.decks || [],
        templates: templatesR.templates || [],
        images: imagesR.images || [],
        activeDeck: deckPath || null,
        ...(skills.length ? { skills: skills.map((s) => guideLine(s)) } : {}),
        ...(paradigms.length ? { paradigms: paradigms.map((s) => guideLine(s)) } : {}),
        ...(glossaries.length ? { glossaries: glossaries.map((g) => ({ name: g.name, ...(g.description ? { description: g.description } : {}), lang: g.lang || 'any', terms: g.terms.length })) } : {}),
        ...(audience.length ? { audience } : {}),
        note: `One-shot environment: spec (authoring format + module/effect indexes + themes + style profile + slide skills${glossaries.length ? ' + the glossaries\' terms (no ruby needed for them)' : ''}) + decks + templates + image aliases. Next: ${toRead.length ? `get_skill for the skills / paradigms that fit (${toRead.join(', ')}); ` : ''}get_module_spec for the modules you pick; check_deck / verify:true after writing.`,
      };
    }
    case 'get_slide_spec': {
      const deckPath = await activeDeckPath(baseDir).catch(() => '');
      const chain = await mdpChainDirs(baseDir, deckPath);
      const spec = await rly(baseDir, 'spec', { skillDirs: chain, ...(deckPath ? { deck: deckPath } : {}) }, 30000);
      markSkillsRead(baseDir, [...await skillsForChain(baseDir, chain), ...await paradigmsForChain(baseDir, chain)].filter((s) => s.always));
      return spec;
    }
    case 'get_skill': {
      // The folder's slide skills (the author's guides): no name → the index; a name
      // → that skill's guide + checklist + reference files; name + file → one file.
      const deckPath = p.deck ? requireDeckPath(p.deck) : await activeDeckPath(baseDir).catch(() => '');
      const chain = await mdpChainDirs(baseDir, deckPath);
      const links = [];
      const skills = await skillsLib.listSkills(chain, readerOf(baseDir), mdplink, { links });
      if (!p.name) {
        const pars = await skillsLib.listGuides(chain, readerOf(baseDir), mdplink, { sub: skillsLib.PARADIGM_DIR, file: skillsLib.PARADIGM_FILE, links }).catch(() => []);
        const line = (s) => ({ name: s.name, ...(s.title ? { title: s.title } : {}), description: s.description, ...(s.always ? { always: true } : {}), path: s.path, ...(s.link ? { link: s.link, readOnly: true } : {}), ...(s.problem ? { problem: s.problem } : {}) });
        return {
          scope: chain,
          skills: skills.map(line),
          ...(pars.length ? { paradigms: pars.map(line) } : {}),
          ...(links.length ? { gitLinks: links, gitLinksNote: 'Skills (and paradigms) with `link` are read through a git link in the .mdp (a repository, e.g. a KJPortal project\'s skill library): read them like any other; they are changed where the repository is kept, never here. A link with `error` could not be read now — its skills are missing from this list.' } : {}),
          note: skills.length || pars.length
            ? `Read the ${pars.length ? 'skills and slide paradigms' : 'skills'} that fit the task with get_skill(name) before writing; \`always\` ones are already in get_slide_spec.${pars.length ? ' A SLIDE PARADIGM is the author\'s way of making a kind of slide (get_skill(name) reads it as well as get_paradigm(name)): `always` ones apply to every slide, the others where the deck\'s @paradigm names them — one that fits a deck without being named still applies: read it, and name it on the meta page (set_slide_plan).' : ''}`
            : 'This folder has no slide skills (.mdp/skills/<name>/SKILL.md) and no slide paradigms (.mdp/paradigm/<name>/PARADIGM.md). The generic rules of get_slide_spec apply.',
        };
      }
      let s = skillsLib.findSkill(skills, p.name);
      if (!s) {
        // A skill moved into a SLIDE PARADIGM of the same name (2026-12-17) is read as
        // that paradigm — what names it (the review kit, another skill) keeps working.
        const par = skillsLib.findSkill(await skillsLib.listGuides(chain, readerOf(baseDir), mdplink, { sub: skillsLib.PARADIGM_DIR, file: skillsLib.PARADIGM_FILE }).catch(() => []), p.name);
        if (par) {
          if (p.file) return { ...(await skillsLib.readSkillFile(par, p.file, readerOf(baseDir), mdplink)), paradigm: par.name };
          markSkillsRead(baseDir, [par]);
          const files = await skillsLib.listSkillFiles(par, readerOf(baseDir), mdplink);
          const moved = (await skillsLib.movedSkillsChanged(chain, readerOf(baseDir), mdplink).catch(() => [])).find((m) => m.paradigm === par.path);
          return {
            name: par.name, paradigm: true, description: par.description, ...(par.always ? { always: true } : {}),
            path: par.path, from: par.configDir, content: par.body, ...(moved ? { warning: skillsLib.movedSkillNote(moved) } : {}),
            ...(par.checklist.length ? { checklist: par.checklist } : {}), ...(files.length ? { files } : {}),
            note: `"${par.name}" is a SLIDE PARADIGM (${par.path}) — get_paradigm reads it too. Follow it where it applies (always: every slide; else the slides whose @paradigm names it).${files.length ? ' Reference files: get_paradigm(name, file) or get_skill(name, file).' : ''}`,
          };
        }
        const parNames = (await paradigmsForChain(baseDir, chain)).map((k) => k.name);
        throw new Error(`No skill "${p.name}" for this deck's folder. Available: ${[...skills.map((k) => k.name), ...parNames.map((n) => `${n} (paradigm)`)].join(', ') || '(none)'}.`);
      }
      if (p.file) return await skillsLib.readSkillFile(s, p.file, readerOf(baseDir), mdplink);
      markSkillsRead(baseDir, [s]);
      const files = await skillsLib.listSkillFiles(s, readerOf(baseDir), mdplink);
      return {
        name: s.name, ...(s.title ? { title: s.title } : {}),
        description: s.description, ...(s.always ? { always: true } : {}),
        path: s.path, from: s.configDir,
        ...(s.link ? { link: s.link, readOnly: s.readOnly, ...(s.web ? { web: s.web } : {}), readOnlyNote: 'Read through a git link (a repository): MDP never changes it — patch_skill / write_skill refuse it; it is changed where the repository is kept. write_skill with "dir" writes a copy of your own that replaces it for the decks beneath.' } : {}),
        ...(s.problem ? { problem: s.problem } : {}),
        content: s.body,
        ...(s.checklist.length ? { checklist: s.checklist } : {}),
        ...(files.length ? { files } : {}),
        ...(s.truncated ? { truncated: true } : {}),
        note: `The author's guide for decks in this folder — follow it for everything you write here; where it disagrees with the generic spec, the guide wins (the file format does not change).${files.length ? ' Its reference files: get_skill(name, file).' : ''}${s.checklist.length ? ' check_deck / verify:true will hand the checklist back for review.' : ''}`,
      };
    }
    case 'write_skill': {
      // Create or replace a skill's SKILL.md (or, with `file`, one of its reference
      // files). `content` is the Markdown body — or a whole SKILL.md with frontmatter.
      const moved = await paradigmOfSkill(baseDir, p);
      // a paradigm read through a git link is not written in place ("dir" writes one's own copy)
      if (moved && moved.link && typeof p.dir !== 'string') throw new Error(skillsLib.linkedGuideRefusal(moved, 'paradigm'));
      if (moved) return await skillViaParadigm(baseDir, 'write_paradigm', p, moved);
      const t = await skillTarget(baseDir, p);
      if (t.current && t.current.link) throw new Error(skillsLib.linkedGuideRefusal(t.current));
      const content = String(p.content ?? '').replace(/\r\n?/g, '\n');
      if (!content.trim()) throw new Error('"content" is required.');
      return await withDeckLock(`${wsKeyOf(baseDir)}\u0000skill:${t.dir}`, async () => {
        if (p.file && String(p.file) !== skillsLib.SKILL_FILE) {
          const rel = skillsLib.checkSkillFilePath(p.file);
          if (!skillsLib.isSkillTextFile(rel)) throw new Error('A reference file must be text (.md, .slide.md, .txt, .csv, .json …).');
          if (!t.current) throw new Error(`Skill "${t.name}" does not exist in ${t.configDir} — write its SKILL.md first.`);
          const path = `${t.dir}/${rel}`;
          const exists = await mdplink.vfsExists(vres(baseDir, path)).catch(() => false);
          const backups = exists ? await backupFiles(baseDir, [path]) : [];
          await mdplink.vfsWrite(vres(baseDir, path, 'w'), Buffer.from(content, 'utf-8'));
          rly(baseDir, 'refreshTree', { paths: [path] }, 5000).catch(() => {});
          return { saved: path, action: exists ? 'replaced' : 'created', ...(backups[0] ? { backup: backups[0] } : {}), note: 'Mention it in SKILL.md so readers know when to open it (get_skill(name, file) reads it).' };
        }
        const fm = skillsLib.splitFrontmatter(content);   // as the reader finds it (BOM, empty lines above)
        let text = fm.src;
        if (fm.inner == null) {
          if (/^---[ \t]*\n/.test(text)) throw new Error('The frontmatter is not closed — end it with a line "---". Nothing was written.');
          if (!p.description) throw new Error('Give "description" (one line: what the skill covers and when to read it) — or pass a whole SKILL.md with frontmatter as "content".');
          text = `---\nname: ${t.name}\ndescription: ${yamlScalar(p.description)}\n${p.always ? 'always: true\n' : ''}---\n\n${text.trim()}\n`;
        } else {
          if (p.description != null) text = setFrontmatterField(text, 'description', String(p.description));
          if (typeof p.always === 'boolean') text = setFrontmatterField(text, 'always', p.always);
        }
        // Agent Skills want `name` = the folder name.
        const fmName = skillsLib.parseFrontmatter(text).data.name;
        const renamed = fmName !== undefined && fmName !== t.name;
        if (fmName !== t.name) text = setFrontmatterField(text, 'name', t.name);
        const parsed = checkSkillText(text, t.name);
        const path = `${t.dir}/${skillsLib.SKILL_FILE}`;
        const backups = t.current ? await backupFiles(baseDir, [path]) : [];
        await mdplink.vfsWrite(vres(baseDir, path, 'w'), Buffer.from(text, 'utf-8'));
        markSkillsRead(baseDir, [{ path }]);
        rly(baseDir, 'refreshTree', { paths: [path] }, 5000).catch(() => {});
        return {
          saved: path,
          action: t.current ? 'replaced' : 'created',
          ...(backups[0] ? { backup: backups[0] } : {}),
          ...(renamed ? { renamed: `frontmatter name set to the folder name "${t.name}"` } : {}),
          ...(parsed.checklist.length ? {} : { hint: 'Add a "## Checklist" section of yes/no items — check_deck / verify:true hand it back for review.' }),
          ...(t.other ? { alsoIn: t.other.link && t.other.configDir === t.configDir
            ? `The skill "${t.other.name}" read through the git link ${t.other.link} is replaced by this copy for the decks beneath (the .mdp's own skill wins over its links').`
            : `A skill "${t.other.name}" also exists in ${t.other.configDir}${t.other.link ? ` (through the git link ${t.other.link})` : ''}; for each deck the nearer .mdp's copy wins.` } : {}),
          note: 'Decks beneath this folder now get it in their slide spec.',
        };
      });
    }
    case 'patch_skill': {
      // Small changes without rewriting the guide: exact-text `edits` (like
      // patch_deck), `append` lines under a heading (the way to add a rule), and the
      // frontmatter `description` / `always`.
      const moved = await paradigmOfSkill(baseDir, p);
      if (moved && moved.link && typeof p.dir !== 'string') throw new Error(skillsLib.linkedGuideRefusal(moved, 'paradigm'));
      if (moved) return await skillViaParadigm(baseDir, 'patch_paradigm', p, moved);
      const t = await skillTarget(baseDir, p);
      if (t.current && t.current.link) throw new Error(skillsLib.linkedGuideRefusal(t.current));
      if (!t.current) {
        if (t.other && t.other.link) throw new Error(`No skill "${String(p.name)}" of ${t.configDir}'s own — the one there is read through the git link ${t.other.link} and cannot be changed here. write_skill with this "dir" makes a copy of your own to change.`);
        throw new Error(`No skill "${String(p.name)}" in ${t.configDir}${t.other ? ` (there is one in ${t.other.configDir} — omit "dir" to edit that one)` : ''}. Create it with write_skill.`);
      }
      const file = p.file && String(p.file) !== skillsLib.SKILL_FILE ? skillsLib.checkSkillFilePath(p.file) : skillsLib.SKILL_FILE;
      const isMain = file === skillsLib.SKILL_FILE;
      if (!isMain && (p.description != null || typeof p.always === 'boolean')) throw new Error('"description" / "always" belong to SKILL.md — omit "file".');
      const edits = (Array.isArray(p.edits) && p.edits.length ? p.edits : (p.old_str != null ? [{ old_str: p.old_str, new_str: p.new_str, all: p.all }] : []))
        .map((ed) => ({ ...ed, old_str: String(ed.old_str ?? '').replace(/\r\n?/g, '\n'), new_str: String(ed.new_str ?? '').replace(/\r\n?/g, '\n') }));
      const appends = Array.isArray(p.append) ? p.append : (p.append ? [p.append] : []);
      if (!edits.length && !appends.length && p.description == null && typeof p.always !== 'boolean') {
        throw new Error('Nothing to change — pass `edits`, `append`, `description` or `always`.');
      }
      appends.forEach((a, i) => {
        if (!a || !String(a.section ?? '').trim() || !String(a.text ?? '').trim()) throw new Error(`append[${i}] needs "section" (a heading) and "text".`);
      });
      const path = `${t.dir}/${file}`;
      return await withDeckLock(`${wsKeyOf(baseDir)}\u0000skill:${t.dir}`, async () => {
        const fmt = await readTextKeepingFormat(baseDir, path).catch(() => { throw new Error(`"${file}" does not exist in skill "${t.name}".`); });
        let text = fmt.text;
        let replaced = 0;
        if (edits.length) ({ text, replaced } = applyExactEdits(text, edits, path));
        for (const a of appends) text = appendToSection(text, a.section, a.text);
        if (isMain) {
          if (p.description != null) text = setFrontmatterField(text, 'description', String(p.description));
          if (typeof p.always === 'boolean') text = setFrontmatterField(text, 'always', p.always);
          checkSkillText(text, t.name);
        }
        if (text === fmt.text) return { saved: null, note: 'No change — the skill already says that.' };
        const backups = await backupFiles(baseDir, [path]);
        await mdplink.vfsWrite(vres(baseDir, path, 'w'), Buffer.from(withFormat(text, fmt), 'utf-8'));
        markSkillsRead(baseDir, [{ path: `${t.dir}/${skillsLib.SKILL_FILE}` }]);
        rly(baseDir, 'refreshTree', { paths: [path] }, 5000).catch(() => {});
        return {
          saved: path,
          ...(edits.length ? { replaced } : {}),
          ...(appends.length ? { appended: appends.length } : {}),
          ...(backups[0] ? { backup: backups[0] } : {}),
        };
      });
    }
    case 'delete_skill': {
      // Remove a whole skill (its folder) or one reference file — at once (an MCP
      // tool never waits for the person); everything removed is backed up first. The old
      // copy of a skill that became a slide paradigm can be removed too (the paradigm stays).
      const t = await skillTarget(baseDir, p, { withShadowed: true });
      if (t.current && t.current.link) throw new Error(`${skillsLib.linkedGuideRefusal(t.current)} To stop reading the repository's skills here, the link file ${t.current.link} is removed — the person's to do in MDP.`);
      const movedTo = await paradigmOfSkill(baseDir, p);
      if (!t.current) {
        if (movedTo) throw new Error(`"${String(p.name)}" is a SLIDE PARADIGM now (${movedTo.path}) and has no old skill copy here — delete_paradigm removes the paradigm.`);
        throw new Error(`No skill "${String(p.name)}" in ${t.configDir}${t.other ? ` (there is one in ${t.other.configDir} — omit "dir" to delete that one)` : ''}.`);
      }
      return await withDeckLock(`${wsKeyOf(baseDir)}\u0000skill:${t.dir}`, async () => {
        if (p.file && String(p.file) !== skillsLib.SKILL_FILE) {
          const rel = skillsLib.checkSkillFilePath(p.file);
          const path = `${t.dir}/${rel}`;
          if (!(await mdplink.vfsExists(vres(baseDir, path)).catch(() => false))) throw new Error(`"${rel}" does not exist in skill "${t.name}".`);
          const backups = await backupFiles(baseDir, [path]);
          if (!backups.length) throw new Error(`Could not keep a copy of ${path} in .mdp/mcp-backups — nothing was deleted.`);
          await mdplink.vfsRemove(vres(baseDir, path, 'w'));
          rly(baseDir, 'refreshTree', { paths: [path] }, 5000).catch(() => {});
          return { deleted: path, backup: backups[0] };
        }
        const files = [skillsLib.SKILL_FILE, ...(await skillsLib.listSkillFiles(t.current, readerOf(baseDir), mdplink))];
        const backups = await backupFiles(baseDir, files.map((f) => `${t.dir}/${f}`));
        if (backups.length < files.length) throw new Error(`Could not keep a copy of every file of the skill in .mdp/mcp-backups (${backups.length} of ${files.length}) — nothing was deleted.`);
        await mdplink.vfsRemove(vres(baseDir, t.dir, 'w'));
        skillReads.delete(`${wsKeyOf(baseDir)}\u0000${t.dir}/${skillsLib.SKILL_FILE}`);
        rly(baseDir, 'refreshTree', { paths: [t.dir] }, 5000).catch(() => {});
        // A parent's skill of the same name takes over again for these decks.
        const fallback = skillsLib.findSkill(await skillsForChain(baseDir, t.chain), t.name);
        return {
          deleted: t.dir,
          files: files.length,
          ...(movedTo ? { note: `The old copy of a skill that is now the slide paradigm ${movedTo.path} — the paradigm stays and is what MDP reads; an older MDP no longer finds this skill.` } : {}),
          ...(backups.length ? { backups } : {}),
          ...(fallback ? { nowUsing: `${fallback.path} (a parent folder's skill of the same name now applies)` } : {}),
        };
      });
    }
    case 'get_glossary': {
      // The glossaries a deck's folder reads: no name → the index (+ every term as the
      // narrator reads it, while short); a name → that glossary; `terms` → how each is
      // read here.
      const { chain } = await deckScope(baseDir, p.deck);
      const all = await glossariesForChain(baseDir, chain);
      const merged = glossaryLib.mergeTerms(all);
      if (Array.isArray(p.terms) && p.terms.length) {
        return {
          scope: chain,
          terms: p.terms.slice(0, 200).map((x) => {
            const want = String(x ?? '').trim();
            const hits = merged.filter((e) => e.term === want || noSpace(e.term) === noSpace(want));
            if (hits.length) return { term: want, readings: hits.map((e) => ({ reading: e.reading, glossary: e.from, lang: e.lang || 'any', ...(e.note ? { note: e.note } : {}) })) };
            const otherCase = merged.filter((e) => e.term.toLowerCase() === want.toLowerCase()).map((e) => e.term);
            return { term: want, reading: null, ...(otherCase.length ? { otherCase } : {}) };
          }),
          note: 'reading null = no glossary of this folder has the term: the TTS reads it on its own — give it a ruby, or add it with patch_glossary when it recurs in the field. Terms match case-sensitively (otherCase = the same term in another case).',
        };
      }
      if (p.name) {
        const g = glossaryLib.findGlossary(all, p.name);
        if (!g) throw new Error(`No glossary "${p.name}" for this deck's folder. Available: ${all.map((x) => x.name).join(', ') || '(none)'}.`);
        const nearer = all.slice(all.indexOf(g) + 1);
        const overridden = g.terms.flatMap((t) => nearer.flatMap((o) => (langKey(o.lang) === langKey(g.lang) ? o.terms : [])
          .filter((x) => x.term === t.term && x.reading !== t.reading).map((x) => `${t.term}: ${o.name} reads ${x.reading}`)));
        return {
          name: g.name, ...(g.description ? { description: g.description } : {}),
          lang: g.lang || 'any', ...(g.langInferred && g.lang ? { langInferred: true } : {}),
          path: g.path, from: g.configDir,
          terms: g.terms,
          ...(g.problems.length ? { problems: g.problems } : {}),
          ...(overridden.length ? { overridden } : {}),
          ...(g.truncated ? { truncated: true } : {}),
          note: `Every deck of this folder reads these terms so, with no ruby in its script. Change them with patch_glossary (set / remove).${overridden.length ? ' overridden = terms a nearer glossary reads otherwise (that reading is heard).' : ''}`,
        };
      }
      const MAX_TERMS = 300;
      const byLang = {};
      for (const e of merged.slice(0, MAX_TERMS)) (byLang[e.lang || 'any'] ||= []).push(`${e.term}→${e.reading}`);
      const conflicts = glossaryLib.conflicts(all);
      return {
        scope: chain,
        glossaries: all.map((g) => ({
          name: g.name, ...(g.description ? { description: g.description } : {}),
          lang: g.lang || 'any', terms: g.terms.length, path: g.path, from: g.configDir,
          ...(g.problems.length ? { problems: g.problems.slice(0, 10) } : {}),
        })),
        ...(merged.length ? { terms: byLang } : {}),
        ...(merged.length > MAX_TERMS ? { moreTerms: merged.length - MAX_TERMS } : {}),
        ...(conflicts.length ? { conflicts: conflicts.map((c) => `"${c.term}": ${c.readings.map((r) => `${r.reading} (${r.glossary})`).join(' vs ')} — ${c.used} is used`) } : {}),
        note: all.length
          ? 'terms = every term as this folder\'s narration reads it (a nearer glossary wins) — write no ruby for them in a script. Add a term the TTS misreads with patch_glossary; get_glossary(name) shows one glossary with its notes.'
          : 'This folder has no glossary — readings come from the TTS engine or from rubies in the scripts. write_glossary starts one (one per field, in the .mdp of the folder whose decks share the field).',
      };
    }
    case 'write_glossary': {
      // A new glossary, or a full rewrite: `terms` (written as a table) or `content`
      // (the whole Markdown file).
      const t = await glossaryTarget(baseDir, p);
      const hasContent = typeof p.content === 'string' && !!p.content.trim();
      if (Array.isArray(p.terms) === hasContent) throw new Error('Give either "terms" ([{term, reading, note?}]) or "content" (the whole Markdown file) — one of the two.');
      let text;
      if (hasContent) {
        text = String(p.content).replace(/\r\n?/g, '\n');
        if (text.startsWith(BOM)) text = text.slice(1);
        if (p.description != null) text = glossaryLib.setField(text, 'description', String(p.description));
        if (p.lang != null) text = glossaryLib.setField(text, 'lang', String(p.lang).trim());
      } else {
        text = glossaryLib.renderGlossary({
          title: p.title ? String(p.title) : '', description: p.description ? String(p.description) : '',
          lang: p.lang ? String(p.lang).trim() : '', terms: glossaryTermsArg(p.terms, 'terms', false),
        });
      }
      glossaryLib.checkGlossaryText(text);
      const parsed = glossaryLib.parseGlossary(text, t.name);
      if (!parsed.terms.length) {
        throw new Error(`No term found${parsed.problems.length ? ` (${parsed.problems.slice(0, 5).join('; ')})` : ''} — a glossary is a Markdown table "| 用語 | 読み | メモ |" with one row per term. Nothing was written.`);
      }
      return await withDeckLock(`${wsKeyOf(baseDir)}\u0000glossary:${t.path}`, async () => {
        const exists = await mdplink.vfsExists(vres(baseDir, t.path)).catch(() => false);
        const fmt = exists ? await readTextKeepingFormat(baseDir, t.path).catch(() => null) : null;
        const backups = exists ? await backupFiles(baseDir, [t.path]) : [];
        await mdplink.vfsWrite(vres(baseDir, t.path, 'w'), Buffer.from(fmt ? withFormat(text, fmt) : text, 'utf-8'));
        glossaryChanged(baseDir, t.path);
        return {
          saved: t.path, action: exists ? 'replaced' : 'created',
          terms: parsed.terms.length, lang: parsed.lang || 'any',
          ...(backups[0] ? { backup: backups[0] } : {}),
          ...(parsed.problems.length ? { problems: parsed.problems.slice(0, 20) } : {}),
          ...glossaryPlacement(t),
          note: 'Decks beneath this folder now read these terms so (the open deck at once).',
        };
      });
    }
    case 'patch_glossary': {
      // Small changes, everything else in the file kept: `set` terms (added at the end
      // of its table, or changed in place), `remove` terms, the frontmatter
      // `description` / `lang`, and exact-text `edits`.
      const t = await glossaryTarget(baseDir, p);
      if (!t.current) {
        const other = glossaryLib.findGlossary(t.inChain, t.name);
        throw new Error(`No glossary "${t.name}" in ${t.configDir}${other && other.configDir !== t.configDir ? ` (there is one in ${other.configDir} — omit "dir" to edit that one)` : ''}. Create it with write_glossary.`);
      }
      const set = p.set != null ? glossaryTermsArg(p.set, 'set', true) : [];
      const remove = (Array.isArray(p.remove) ? p.remove : p.remove != null ? [p.remove] : []).map((x) => String(x ?? '').trim()).filter(Boolean);
      const edits = (Array.isArray(p.edits) ? p.edits : [])
        .map((ed) => ({ ...ed, old_str: String(ed.old_str ?? '').replace(/\r\n?/g, '\n'), new_str: String(ed.new_str ?? '').replace(/\r\n?/g, '\n') }));
      if (!set.length && !remove.length && !edits.length && p.description == null && p.lang == null) {
        throw new Error('Nothing to change — pass `set`, `remove`, `description`, `lang` or `edits`.');
      }
      return await withDeckLock(`${wsKeyOf(baseDir)}\u0000glossary:${t.path}`, async () => {
        const fmt = await readTextKeepingFormat(baseDir, t.path);
        let text = fmt.text;
        let replaced = 0;
        if (edits.length) ({ text, replaced } = applyExactEdits(text, edits, t.path));
        const r = glossaryLib.setTerms(text, set, remove);
        text = r.text;
        if (p.description != null) text = glossaryLib.setField(text, 'description', String(p.description));
        if (p.lang != null) text = glossaryLib.setField(text, 'lang', String(p.lang).trim());
        if (text.replace(/\n+$/, '') === fmt.text.replace(/\n+$/, '')) {
          return { saved: null, ...(r.missing.length ? { notFound: r.missing } : {}), note: 'No change — the glossary already says that.' };
        }
        glossaryLib.checkGlossaryText(text);
        const parsed = glossaryLib.parseGlossary(text, t.name);
        const backups = await backupFiles(baseDir, [t.path]);
        await mdplink.vfsWrite(vres(baseDir, t.path, 'w'), Buffer.from(withFormat(text, fmt), 'utf-8'));
        glossaryChanged(baseDir, t.path);
        // Terms a nearer glossary reads otherwise: this change is not what the deck hears.
        const at = t.inChain.findIndex((g) => g.path === t.path);
        const nearer = at >= 0 ? t.inChain.slice(at + 1) : [];
        const overridden = set.flatMap((s) => nearer.flatMap((g) => (langKey(g.lang) === langKey(parsed.lang) ? g.terms : [])
          .filter((x) => x.term === s.term && x.reading !== s.reading).map((x) => `${s.term}: ${g.name} reads ${x.reading}`)));
        return {
          saved: t.path,
          ...(r.added ? { added: r.added } : {}),
          ...(r.updated ? { updated: r.updated } : {}),
          ...(r.removed ? { removed: r.removed } : {}),
          ...(r.missing.length ? { notFound: r.missing } : {}),
          ...(edits.length ? { replaced } : {}),
          terms: parsed.terms.length,
          ...(backups[0] ? { backup: backups[0] } : {}),
          ...(parsed.problems.length ? { problems: parsed.problems.slice(0, 20) } : {}),
          ...(overridden.length ? { overridden, overriddenNote: 'A nearer glossary reads these terms otherwise — that reading is what the deck hears.' } : {}),
          ...glossaryPlacement(t),
        };
      });
    }
    case 'delete_glossary': {
      // Remove a glossary file — at once; backed up first.
      const t = await glossaryTarget(baseDir, p);
      if (!t.current) {
        const other = glossaryLib.findGlossary(t.inChain, t.name);
        throw new Error(`No glossary "${t.name}" in ${t.configDir}${other && other.configDir !== t.configDir ? ` (there is one in ${other.configDir} — omit "dir" to delete that one)` : ''}.`);
      }
      return await withDeckLock(`${wsKeyOf(baseDir)}\u0000glossary:${t.path}`, async () => {
        const backups = await backupFiles(baseDir, [t.path]);
        if (!backups.length) throw new Error(`Could not keep a copy of ${t.path} in .mdp/mcp-backups — nothing was deleted.`);
        await mdplink.vfsRemove(vres(baseDir, t.path, 'w'));
        glossaryChanged(baseDir, t.path);
        // A parent's glossary of the same name takes over again for these decks.
        const fallback = glossaryLib.findGlossary(await glossariesForChain(baseDir, t.chain), t.name);
        return {
          deleted: t.path, terms: t.current.terms.length,
          ...(backups[0] ? { backup: backups[0] } : {}),
          ...(fallback ? { nowUsing: `${fallback.path} (a parent folder's glossary of the same name now applies)` } : {}),
        };
      });
    }
    case 'get_module_spec': {
      const names = Array.isArray(p.names) ? p.names.map((n) => String(n)) : (p.name ? [String(p.name)] : []);
      if (!names.length) throw new Error('Provide "names": an array of module names (from the get_slide_spec index).');
      return await rly(baseDir, 'moduleSpec', { names }, 20000);
    }
    case 'find_modules': {
      const query = p.query != null ? String(p.query) : undefined;
      const tags = Array.isArray(p.tags) ? p.tags.map((t) => String(t)) : undefined;
      if (!query && !(tags && tags.length)) throw new Error('Provide "query" and/or "tags" to search modules.');
      return await rly(baseDir, 'findModules', { query, tags }, 20000);
    }
    case 'suggest_modules': {
      const text = String(p.text ?? '');
      if (!text.trim()) throw new Error('Provide "text": the slide content (or a description of it) to recommend modules for.');
      return await rly(baseDir, 'suggestModules', { text, limit: p.limit != null ? Number(p.limit) : undefined }, 20000);
    }
    case 'get_effect_spec': {
      const names = Array.isArray(p.names) ? p.names.map((n) => String(n)) : (p.name ? [String(p.name)] : []);
      if (!names.length) throw new Error('Provide "names": animation effect names (from the get_slide_spec effect index).');
      return await rly(baseDir, 'effectSpec', { names }, 20000);
    }
    case 'suggest_effects': {
      const text = String(p.text ?? '');
      if (!text.trim()) throw new Error('Provide "text": the mood/intent to recommend effects for (e.g. "subtle", "energetic").');
      return await rly(baseDir, 'suggestEffects', { text, limit: p.limit != null ? Number(p.limit) : undefined }, 20000);
    }
    case 'get_active_deck': {
      // withState: the answers' state, and the tab compared with the file on disk.
      const r = await rly(baseDir, 'activeDeck', { includeContent: !!p.includeContent, withState: true }, 15000);
      // Even on request, embedded base64 goes out elided (like read_deck) — a
      // "which deck is open?" probe must never cost a deck of image tokens.
      if (r && typeof r.content === 'string') {
        const { text, elided } = elideBinary(r.content);
        r.content = text;
        if (elided) r.binaryElided = elided;
      }
      return r;
    }
    case 'open_deck': return await rly(baseDir, 'openDeck', { path: requireDeckPath(p.path) }, 20000);
    // Never a dialog: when the file changed on disk since MDP loaded it, the editor
    // answers `diskChanged` (what changed there, and the ways out) instead of asking
    // the person to overwrite or reload; `merge` / `overwrite` are those ways. The
    // file's previous bytes are kept in .mdp/mcp-backups first, whatever happens.
    case 'save_deck': {
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
      await backupDeck(baseDir, deckPath);
      return await rly(baseDir, 'saveDeck', { path: deckPath, merge: !!p.merge, overwrite: !!p.overwrite }, 60000);
    }
    case 'set_answers': {
      const mode = String(p.mode || '');
      if (!['show', 'hide', 'default'].includes(mode)) throw new Error('"mode" must be "show", "hide" or "default" (follow the deck\'s <!-- @answers -->).');
      return await rly(baseDir, 'setAnswers', { path: p.path ? requireDeckPath(p.path) : undefined, mode }, 30000);
    }
    case 'reload_deck': return await rly(baseDir, 'reloadDeck', { path: p.path ? requireDeckPath(p.path) : undefined, discardUnsaved: !!p.discardUnsaved }, 30000);
    case 'goto_slide': return await rly(baseDir, 'gotoSlide', { slide: Number(p.slide) }, 10000);
    case 'insert_at_cursor': return await rly(baseDir, 'insertAtCursor', { text: String(p.text ?? '') }, 10000);
    case 'measure_slides': return await rly(baseDir, 'measureSlides', { path: p.path ? requireDeckPath(p.path) : undefined, slides: Array.isArray(p.slides) ? p.slides.map(Number).filter((n) => Number.isInteger(n)) : undefined, all: !!p.all, answers: p.answers === 'show' || p.answers === 'hide' ? p.answers : undefined }, 120000);
    case 'render_slide_image': return await rly(baseDir, 'renderSlideImage', { path: p.path ? requireDeckPath(p.path) : undefined, slide: Number(p.slide), width: p.width ? Number(p.width) : undefined, focus: p.focus !== undefined && p.focus !== null ? String(p.focus) : undefined, answers: p.answers === 'show' || p.answers === 'hide' ? p.answers : undefined }, 120000);
    // Focus cues: what a slide can point at, and where its cues act and land.
    case 'get_focus_targets': return await rly(baseDir, 'focusTargets', { path: p.path ? requireDeckPath(p.path) : undefined, slide: Number(p.slide), answers: p.answers === 'show' || p.answers === 'hide' ? p.answers : undefined }, 60000);
    // The narration as the auto-play runs it: each line captioned and spoken, the
    // glossary's readings, and the → presses of a talk given by hand.
    case 'get_narration': return await rly(baseDir, 'narration', {
      path: p.path ? requireDeckPath(p.path) : undefined,
      slide: p.slide !== undefined && p.slide !== null ? Number(p.slide) : undefined,
      slides: Array.isArray(p.slides) ? p.slides.map(Number).filter((n) => Number.isInteger(n)) : undefined,
    }, 60000);
    // Narrated video export: the renderer queues a job on the open (or given) deck;
    // it runs in the background and is followed with get_video_jobs.
    case 'export_video': return await rly(baseDir, 'exportVideo', {
      path: p.path ? requireDeckPath(p.path) : undefined,
      mode: p.mode === 'fast' ? 'fast' : 'exact',
      height: p.height !== undefined ? Number(p.height) : undefined,
      subtitles: p.subtitles, vtt: p.vtt, includeHidden: p.includeHidden, fade: p.fade, updateTimes: p.updateTimes,
    }, 60000);
    case 'get_video_jobs': return await rly(baseDir, 'videoJobs', {}, 8000);
    // The Export menu's PDF / PowerPoint of a deck, written BESIDE it (no dialog): a
    // handout is the PDF with the answers hidden. A file replaced is backed up first.
    case 'export_pdf':
    case 'export_pptx': {
      const pdf = method === 'export_pdf';
      const ext = pdf ? '.pdf' : '.pptx';
      const deckPath = p.path ? requireDeckPath(p.path) : await activeDeckPath(baseDir);
      const slash = deckPath.lastIndexOf('/');
      const dir = slash >= 0 ? deckPath.slice(0, slash + 1) : '';
      const base = deckPath.slice(slash + 1).replace(/\.slide\.md$/i, '').replace(/\.md$/i, '');
      let name = p.name != null ? String(p.name).trim() : '';
      if (name) {
        if (/[\\/]/.test(name) || name.startsWith('.') || !name.toLowerCase().endsWith(ext) || name.length <= ext.length) {
          throw new Error(`"name" must be a file name ending in ${ext} — it is saved beside the deck.`);
        }
      } else {
        name = `${base}${pdf && p.answers === 'hide' ? '-handout' : ''}${ext}`;
      }
      const output = `${dir}${name}`;
      const existed = await mdplink.vfsExists(vres(baseDir, output)).catch(() => false);
      const backups = existed ? await backupFiles(baseDir, [output]) : [];
      const r = pdf
        ? await rly(baseDir, 'exportPdf', { path: deckPath, output, answers: p.answers === 'hide' || p.answers === 'show' ? p.answers : undefined }, 180000)
        : await rly(baseDir, 'exportPptx', { path: deckPath, output }, 600000);
      rly(baseDir, 'refreshTree', { paths: [output] }, 5000).catch(() => {});
      return { ...r, ...(existed ? { replaced: true, ...(backups[0] ? { backup: backups[0] } : {}) } : {}) };
    }
    case 'cancel_video': return await rly(baseDir, 'cancelVideo', { jobId: p.jobId ? String(p.jobId) : undefined, all: !!p.all }, 8000);

    default:
      throw new Error(`Unknown tool: ${method}`);
  }
}

async function activeDeckPath(baseDir) {
  const r = await rly(baseDir, 'activeDeck', {}, 8000).catch(() => null);
  if (!r || !r.path) throw new Error('No deck is open — pass "deck" or open one with open_deck.');
  return r.path;
}

// ---- server lifecycle ------------------------------------------------------------

const isLoopback = (addr) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

function init(context) { ctx = context; }

function start() {
  return new Promise((resolve) => {
    if (server) return resolve({ running: true, port });
    token = crypto.randomBytes(24).toString('hex');
    server = http.createServer((req, res) => {
      const deny = (code, msg) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: msg })); };
      if (!isLoopback(req.socket.remoteAddress)) return deny(403, 'forbidden');
      if (req.method !== 'POST' || req.url !== '/rpc') return deny(404, 'not found');
      // Decode across chunks: `body += buffer` decoded each chunk alone, so a character split
      // at a chunk boundary (64 KB) came out as U+FFFD — a write_deck of a long Japanese deck lost one.
      req.setEncoding('utf8');
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 20 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        try {
          const { token: t, method, params } = JSON.parse(body);
          const a = Buffer.from(String(t || ''));
          const b = Buffer.from(String(token || ''));
          if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return deny(403, 'bad token');
          const result = await callTool(method, params);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, result }));
        } catch (e) {
          deny(200, String((e && e.message) || e));
        }
      });
    });
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      try {
        fs.mkdirSync(path.dirname(handshakeFile()), { recursive: true });
        fs.writeFileSync(handshakeFile(), JSON.stringify({ port, token, pid: process.pid }));
      } catch { /* handshake write best-effort */ }
      resolve({ running: true, port });
    });
  });
}

function stop() {
  if (server) { try { server.close(); } catch { /* ignore */ } server = null; }
  port = 0;
  token = null;
  try {
    // Only remove our own handshake (another MDP instance may own the file).
    const h = JSON.parse(fs.readFileSync(handshakeFile(), 'utf8'));
    if (h.pid === process.pid) fs.unlinkSync(handshakeFile());
  } catch { /* ignore */ }
  return { running: false };
}

const isRunning = () => !!server;
const getPort = () => port;

module.exports = { init, start, stop, isRunning, getPort, handleRendererResponse, callToolFor };
