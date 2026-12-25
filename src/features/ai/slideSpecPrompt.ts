import type { ModuleConfig, ModuleParam, ModuleData } from '../../utils/moduleParser';
import type { EffectConfig, EffectData } from '../../utils/effectParser';
import type { ThemeOption } from '../../types';

// Builds ONE English prompt that teaches a generative AI how to author MDP
// `.slide.md` files: a hardcoded description of the tool's slide format, followed
// by a self-description of every module installed in the workspace.
//
// Two layers:
//   1. SLIDE_FORMAT_SPEC — the tool's built-in syntax (stable, edited by hand here).
//   2. describeModuleForAI(config) — each module describes ITSELF, either from a
//      hand-written <aiSpec> in its .mdpmod.xml, or synthesized from its
//      description + parameters + snippets when no <aiSpec> is given.
//
// buildSlideSpecPrompt() / buildSlideSpecPromptFromLoaded() join the two so a UI
// (button / export / copy-to-clipboard) can hand the result to an LLM verbatim.

export const PROMPT_INTRO = `# Authoring MDP presentation slides

You are an expert author of presentations for **MDP**, a Markdown-based slide tool.
A presentation is a single \`.slide.md\` file: Markdown plus a small set of
HTML-comment directives (\`<!-- @name ... -->\`). Read the format, the rules, and the
installed themes/effects/modules below, then write slides. Prefer the installed
modules over raw HTML; keep slides concise and visual.

## How to work

- **Plan before generating.** Work from a per-slide plan — ideally a table giving,
  for each slide: number, title, the key points IN ORDER, the module or diagram to
  use, and any speaker note. If the user provides such a plan, follow it EXACTLY —
  do not merge, split, reorder, or pad slides. If the user did NOT provide one,
  first reply with a brief one-line-per-slide outline and get approval BEFORE
  writing the full file.
- **Be faithful to the source.** Treat any wording, numbers, equations,
  definitions, and citations the user gives as authoritative: reproduce them
  verbatim. Do not paraphrase, round, restate, or "improve" them unless explicitly
  permitted. Honour any terminology rules and any "do not include / confidential"
  boundaries the user sets. When something is ambiguous or missing, ASK rather than
  guess.
- **Output format.** When you write the file, output ONLY the raw \`.slide.md\`
  content — no surrounding code fence, no commentary before or after it.`;

export const SLIDE_FORMAT_SPEC = `## File structure

- The file is split into blocks by a line containing exactly \`---\` (three
  dashes). A \`---\` inside a fenced code block does NOT split.
- The FIRST block (everything before the first \`---\`) is the **meta page**. It is
  CONFIGURATION ONLY and is NEVER displayed as a slide. Put the deck-wide settings
  here (title, theme, aspect, transition, header/footer, …). Anything you write
  before the first \`---\` — even plain text — is treated as meta and never shown.
- Each block AFTER the first \`---\` is one slide, shown in order. So always lay the
  file out as: meta page → \`---\` → slide 1 → \`---\` → slide 2 → …
- Meta-page settings apply to the WHOLE deck. A \`@transition\` set on the meta page
  is the DEFAULT transition for EVERY slide; a \`@transition\` (or \`@header\`/\`@footer\`)
  repeated on an individual slide overrides it for that one slide only.

## Meta-page (global) commands — put these in the first block

Each is an HTML comment on its own line:

- \`<!-- @title TEXT -->\`, \`<!-- @subtitle TEXT -->\`, \`<!-- @date TEXT -->\`,
  \`<!-- @presenter TEXT -->\`, \`<!-- @affiliation TEXT -->\`, \`<!-- @contact TEXT -->\`
  — presentation metadata, shown on the cover slide.
- \`<!-- @aspect W:H -->\` — slide aspect ratio, e.g. \`<!-- @aspect 16:9 -->\`.
- \`<!-- @resolution H -->\` or \`<!-- @resolution WxH -->\` — how many CSS pixels the
  canvas is laid out in (default: 720 tall, width from \`@aspect\`). The shape and
  the design are unchanged — themes, modules and the base stylesheet all scale
  with it — only the pixel grid gets finer. Raise it for very dense pages such as
  A0 posters, where the default leaves body type near 6px and a hairline cannot
  render thinner than 1px (~1.6mm once printed at A0) — e.g.
  \`<!-- @resolution 2880 -->\` alongside \`<!-- @aspect 841:1189 -->\` gives a 4x finer
  grid and takes the KaTeX fraction rule down to ~0.4mm. Custom CSS in a deck
  should multiply its lengths by \`var(--mdp-px)\` to follow suit.
- \`<!-- @theme NAME -->\` — apply a slide theme (NAME is one of the installed themes
  listed under "Themes" below). \`<!-- @css PATH -->\` — load extra CSS.
- \`<!-- @transition NAME key: value, … -->\` — sets the default transition applied
  to EVERY slide. NAME is an effect (see "Animation effects" below). Common args:
  \`duration\`, \`easing\`.
- \`<!-- @build key: value, … -->\` — deck-wide default settings for in-slide build
  animations (each \`@build\` block may still override them).
- \`<!-- @answers hide -->\` — hide every \`@answer\` block of the deck (see "Answers"
  below); \`show\` (the default) shows them. Deck-wide defaults for the blocks may
  follow, e.g. \`<!-- @answers label: 解答欄 -->\` (answers still shown).

## Header / footer — block regions (meta page = all slides; a slide = that slide only)

\`\`\`
<!-- @header -->
markdown (or modules) shown at the top of every slide
<!-- @end -->

<!-- @footer -->
markdown shown at the bottom of every slide
<!-- @end -->
\`\`\`

Put them on the meta page to apply to all slides. Repeating a \`@header\`/\`@footer\`
block on a single slide OVERRIDES the global one for that slide; an EMPTY block
(\`<!-- @header --><!-- @end -->\`) suppresses it on that slide.

## Per-slide commands

- \`<!-- @cover -->\` — render this slide as the title/cover page (uses the meta fields).
- \`<!-- @pageclass NAME -->\` — add a CSS class to the slide (theme-specific styling).
- \`<!-- @id NAME -->\` — LABEL this slide: a stable anchor a hyperlink can
  jump to (\`[text](#NAME)\`) and a page reference can print (\`[](#NAME)\`).
  NAME is unique within the deck (letters/digits/-/_). Label any slide you mean
  to refer to later and refer to it BY ITS LABEL — never by a hard-coded number,
  which goes stale the moment a slide is inserted.
- \`<!-- @caption TEXT -->\` — placed immediately BEFORE an image or table to caption it.
- \`<!-- @transition NAME key: value -->\` — override the transition for this slide.
- \`<!-- @note: TEXT -->\` — speaker note: a SUPPLEMENTARY reminder (hidden on the
  slide; shown in the presenter view). Does NOT affect the talk-time estimate.
- \`<!-- @script: TEXT -->\` — a READ-ALOUD manuscript for this slide (what the
  presenter plans to say, verbatim). Shown prominently in the presenter view; its
  length drives the talk-time estimate at the user's reading speed — until MDP has
  MEASURED it: once the narrated auto-play or a narrated video runs with "Update the
  time estimates", the slide's estimate is how long its narration actually took
  (words, pauses, and the activities the script waits for, e.g. a timer), until the
  script is edited (get_deck_outline: \`measuredSec\`). Use this (not @note) when the
  intent is to read the slide out.
  - **Build sync:** if the slide has in-slide builds (\`@build\` steps), put a
    \`[[step]]\` marker in the @script where each build should advance. The narrated
    auto-play reads a segment, advances one build step at the marker, then reads on —
    keeping the words in sync with the reveals. One \`[[step]]\` per build step, in
    order. Markers are invisible on the slide and in the presenter view; they only
    pace the auto-play. Example: \`<!-- @script: First the problem. [[step]] Now the
    fix. -->\` on a slide whose second point is a \`@build\`.
  - **Sentences are the subtitle units:** the narrated auto-play and the narrated
    video speak and caption the script one SENTENCE at a time (a very short one rides
    with its neighbour). A sentence wider than two caption lines (~66 full-width
    characters, ~120 Latin) is cut at its most natural pause — a comma 、/, first —
    into even pieces, each spoken on its own. So write sentences of moderate length,
    with commas where a speaker would pause; avoid a very long sentence without any.
  - **Readings for the narrator (ruby):** tell the TTS how to pronounce a word or a
    formula with \`[[base|reading]]\` — the base is exactly what is written before the
    \`|\`: \`ルビの[[仕様|しよう]]を[[改良|かいりょう]]したい。\`, \`[[SVD|エスブイディー]]\`,
    \`[[第一種の過誤|だいいっしゅのかご]]\`. The narrator says the reading; the subtitles
    and the talk-time estimate show / count only the base, and the presenter view
    shows the base with a dashed underline, its reading popping up on hover — never
    on the slide. Use it where a TTS would misread (technical terms, names,
    acronyms, unusual readings), not for everyday words. A term in the folder's
    GLOSSARY ("Glossary for this folder" below, when there is one) is already read
    with its reading in every deck of the folder — write no ruby for it, unless
    that sentence must read it differently (a written ruby always wins).
  - **Math in the script:** write formulas in KaTeX — \`\\(…\\)\` inline, \`\\[…\\]\`
    display — and they are RENDERED in the on-screen subtitle (the caption and the
    spoken audio are separate, so the caption can show real math). A formula is SPOKEN
    only when it has a reading — make it the base of a ruby; a formula without one is
    shown but not read aloud. Example:
    \`基本角周波数を [[\\(\\omega_0 = 2\\pi/T\\)|オメガゼロ イコール 2パイ割るティー]] とおくと，…\`
    — the caption shows \\(\\omega_0=2\\pi/T\\); the narrator says "オメガゼロ イコール 2パイ割るティー".
    (The older \`\\(…\\) [[say: よみ]]\` means the same.) Prefer KaTeX + a ruby over
    spelling maths out phonetically in plain text.
  - **Event markers (app-wide bus):** a script can fire events on the app event bus
    (mdpBus) at exact points, e.g. to have an on-slide module play an example and
    then continue narrating:
    \`[[emit: TOPIC arg1 arg2 | label]]\` — fire and keep reading;
    \`[[emit-wait: TOPIC args timeout=30s | label]]\` — fire, PAUSE the narration
    until the receiver signals done (or the timeout), then resume;
    \`[[wait: TOPIC timeout=10s]]\` — wait for an event; \`[[pause: 2s]]\` — timed pause.
    Address a module instance by giving its directive a \`tag:\` argument (any module
    accepts it, like x/y): \`<!-- @speakcard tag: ex1 … -->\` is commanded with topic
    \`cmd:ex1\` (e.g. \`[[emit-wait: cmd:ex1 play main | 例文①]]\`). In the presenter
    view these markers render as clickable CHIPS, so a human presenter fires the
    same events manually while reading the script. Markers never appear on slides.
    Official modules that take commands: \`@speak\` / \`@speakcard\` (play [main|sub] |
    stop; emit-wait waits for the speech to end), \`@timer\` (start | pause | toggle |
    reset | set 90; emit-wait on start waits for 0:00), \`@video\` (play | pause |
    toggle | restart | stop | seek 12 | mute | unmute; emit-wait on play waits for a
    video file to end) — e.g. \`<!-- @timer tag: think, minutes: 1 -->\` +
    \`[[emit-wait: cmd:think start timeout=70s | 1分]]\`; \`@exercise\` (a question, its
    timer and its answer in one block — its timer takes the @timer commands under
    the exercise's tag). get_module_spec lists each module's commands.
    The speech modules pick their READER: \`engine: auto | webspeech | server | voicevox\`
    with \`voice\` (a Web Speech narrator name, the TTS server's voice id, or a VOICEVOX
    style id), \`prompt\` (server: how to speak) and \`extra\` (server: its own options as
    name=value pairs, e.g. Chatterbox \`"cfg_weight=0.3, exaggeration=0.7"\` — only the
    ones that server takes are sent; its language option follows the line's \`lang\`) or
    \`pitch\`/\`intonation\`/\`volume\` (VOICEVOX), and \`fallback: auto | webspeech | none\`
    for when that engine cannot speak — on \`@speakcard\` per line (\`mainengine\`,
    \`mainvoice\`, \`mainextra\`, …, \`subengine\`, …). \`voice: @name\` names a voice preset
    saved in the author's app (engine, voice, prompt and options in one); use one only
    when the author has it — elsewhere the line is read by its language.
  - **Focus cues (where to look):** show the viewer WHERE on the slide the narration
    is — in the narrated auto-play, both narrated videos, and (as clickable chips)
    the presenter view. \`[[look: TARGET]]\` moves the ONE point of attention there
    (the previous look goes); \`[[mark: TARGET]]\` leaves an annotation that STAYS
    until \`[[clear]]\` / \`[[clear: TARGET]]\` or the next slide. A style may follow
    the target(s): look — \`pointer\` (default), \`ring\`, \`arrow\`, \`box\`,
    \`spotlight\` (dims the rest), \`blur\`; mark — \`marker\` (default, a highlighter),
    \`underline\`, \`circle\`; \`color=#d32f2f\` is optional. A theme may tune their look
    on \`.mdp-focus-layer\`: \`--mdp-focus-color\` (looks), \`--mdp-focus-pen\` (underline,
    circle), \`--mdp-focus-marker\`, \`--mdp-focus-line\` / \`--mdp-focus-gap\` (× the line
    width / the room from the text), \`--mdp-focus-dim\`, \`--mdp-focus-blur\`.
    TARGET — NAME the place in the slide, then point at the name (write them this
    way: a name survives every later edit of the slide's words and order). Wrap the
    words — or an image, or a formula — in \`\\focus{name}{…}\`: it renders unchanged,
    inside LaTeX too (\`\\(E=\\focus{rhs}{mc^2}\\)\` marks a PART of a formula); wrap
    whole blocks (a list, a table, a code block, a diagram) in
    \`<!-- @focus name -->\` … \`<!-- @end -->\`; a module is named by its \`tag: name\`,
    a part of an inline SVG figure by \`data-focus="name"\`; a cover's parts are
    named \`title\`, \`subtitle\`, \`date\`, \`presenter\`, \`affiliation\`, \`contact\`.
    Then \`[[look: #name]]\`;
    \`item:#name\` / \`cell:#name\` / \`row:#name\` / \`col:#name\` = the bullet / cell /
    row / column holding it. Names: letters, digits, \`_ - .\`, one place per name on
    a slide. Pointing by what the slide SHOWS also works — \`"phrase"\` / \`「語句」\`
    (\`#2\` = its 2nd occurrence), \`item:3\`, \`cell:2,3\`, \`row:…\`, \`col:…\` (the first
    table, header row included), \`math:2\`, \`fig:"label"\` — but breaks when those
    change: don't write it. \`area:x,y,w,h\` (% of the slide) is for a spot inside an
    image, which a name cannot mark. Several things at once are ONE cue:
    \`[[look: #a, #b]]\`.
    TIMING: a cue acts when its narration LINE starts — a line is a subtitle unit,
    one sentence (a sentence under ~12 characters rides with the next). So write ONE
    emphasis per sentence, at the start of the sentence about it:
    \`[[look: item:2]]二つ目の条件は…。[[look: math:rhs]]右辺は…。\`. Two emphases in
    one sentence both show as it starts (allowed, not recommended); NEVER cut or
    reword a sentence just to time a cue — every cut is heard. After a \`[[step]]\`
    the slide is at that build step: point at a build's content only after its
    \`[[step]]\`. Cues are never spoken, captioned or counted in the talk time. Check
    with get_focus_targets (the slide's pointable targets and where each cue lands),
    render_slide_image focus:"outline" / "line:N", and check_deck (\`focus\`).
    PEN INK — \`[[ink: SHAPE …]]\` writes on the slide like a pen, stroke by stroke,
    as its line starts, and STAYS like a mark (until \`[[clear]]\` / \`[[clear: #name]]\` —
    which takes an arrow touching #name away whole — or the next slide): \`[[ink: arrow
    #from → #to]]\` (\`line\` = without a head), \`[[ink: circle #a]]\` (several:
    \`#a, #b\`), \`underline\`, \`box\`, \`cross\`, \`check #q [left|right]\`, \`bracket #rows
    [left|right]\`. Write the INTENT, never coordinates: an arrow's ends are targets —
    named places above all — and it attaches to their edges; a spot inside a picture
    is \`#fig(62,40)\` (62 %, 40 % of the named picture's box). The strokes are worked out
    every time the slide is shown, from where its targets are THEN, so the ink follows
    the slide when the author later adds a line, changes a font or moves a figure. An
    arrow finds its own way — off the text, short and simple (a gentle bow, between two
    rows of a table, round a block); to choose, add \`above\` /
    \`below\` / \`left\` / \`right\`, \`bend=0.3\` (how far, a fraction of its length; 0 =
    straight) or, for a longer route, \`via=0.5/0.4\` (points it passes: t along it 0 → 1,
    s across it, + = its left, fractions of its length — they move with its ends).
    \`color=\`, \`dur=1.2s\` (how long it takes to write) are optional. Ink is an emphasis:
    one per sentence, like a look or a mark. get_focus_targets reports each ink cue as
    drawn (\`ink\`: the side and bend taken, how much of it runs over text, off the
    slide, and \`via\` when it chose the route — write that to keep it); see it with
    render_slide_image focus:"line:N". The author may reshape or add ink by hand in
    the preview (edit layout): it writes the same text — an end re-anchored, \`via=\`,
    \`color=\`, the shape; a new ink right before the words of the line picked —, so
    keep such choices.
    A talk given BY HAND follows the same order: → does the script's \`[[step]]\`s,
    cues and events (\`[[emit]]\` / \`[[emit-wait]]\`, fired — not waited for) one press
    at a time, as written (markers with nothing but spaces between them —
    \`[[step]][[look: row:2]]\` — are one press; a press ends after an
    \`[[emit-wait]]\` and at a \`[[wait]]\` / \`[[pause]]\`), then turns the slide.
    \`[[then]]\` splits there and does nothing else: \`[[step]][[then]][[look: row:2]]\`
    shows the build with one press and points with the next (by hand; the auto-play
    ignores it — a \`[[pause: 1s]]\` would make it wait too).
- \`<!-- @time 90s -->\` — this slide's speaking-time budget (overrides the estimate,
  a measured one too). Accepts \`90s\`, \`2m\`, \`1m30s\`, \`1:30\` (mm:ss). Shown live in
  the presenter view (per-slide + whole-deck countdown).
- The PLAN for the AI checks (invisible; on the META page = the deck's default, on a
  slide = that slide's own, replacing the default there):
  \`<!-- @audience 香川太郎: 80, 山田花子: 30 -->\` — the audience personas the slide is
  for and the satisfaction 0–100 it should EXCEED for each (a name alone = the
  persona's own target, else 80; \`none\` = no audience check here);
  \`<!-- @presenter-persona 兒島: 80 -->\` — who presents it and the comfort to exceed
  (one name); \`<!-- @paradigm craft-math, activity -->\` — the slide paradigms it
  follows (several; \`none\` = none here; a slide SKILL of the folder may be named too —
  it is then followed like a paradigm). Names are the deck's personas / the folder's
  paradigms and skills (see their sections below); set_slide_plan writes these for you.
  WHICH personas a deck can name: the persona FILES its meta page lists with
  \`<!-- @personas ../聴衆/, /共有/兒島.persona.md -->\` (from the deck's folder, \`/x\` =
  from the workspace root; a folder = every \`*.persona.md\` in it, a git link's too —
  read only), and the folders' \`.mdp/personas/\`; a deck's own replace a folder's of
  the same name. A persona file is \`<name>.persona.md\` anywhere, its frontmatter
  saying \`kind: audience\` or \`kind: presenter\` (write_persona makes one;
  set_slide_plan \`personas\` writes the directive).
- The deck's STORY (invisible; the Story panel draws it; get_story / patch_story write
  it for you, analyze_story checks it). It is a ROUTE through KNOWLEDGE GRAPHS — JSON
  Graph files (\`*.kg.json\`) anywhere in the workspace, shared by decks (get_knowledge /
  patch_knowledge edit them; a relation is free words — the story check reads them). On
  the META page: \`<!-- @knowledge ../知識/統計.kg.json -->\` (the graphs; relative to the
  deck's folder, \`/x\` = from the workspace root; several with commas) and the story sheet
  \`<!-- @story: … -->\` (free Markdown — the scene, the audience's questions, what should
  land, the conclusion). The TAGS, also on the meta page, say what this deck does with each
  node:
  \`\`\`
  <!-- @tag ゴール: #ttest -->
  <!-- @tag 含める: #se, #t-dist, #df -->
  <!-- @tag おさらい: #sd -->
  <!-- @tag 既知: #mean（前回の授業）, #var -->
  <!-- @tag 発展（時間があれば触れる）: #welch -->
  \`\`\`
  ゴール = where the talk arrives, 含める = taught here, おさらい = known already and
  recalled briefly, 既知 = assumed known (no slide needed for it; 前提 is the same); a kind
  of the deck's own carries its meaning in brackets; English: goal, include, review, known.
  A node may have several tags; a note in brackets after a node says how. What the
  audience knows depends on the lectures before (get_story → \`earlier\`). The sheet's old
  \`- ゴール:\` / \`- 前提:\` lines are read as tags. The PLAN: \`<!-- @plan 60 分 -->\` on the
  meta page = the deck's budget (\`道筋なし\` there = the deck has no route: its slides follow
  the tags alone).
  On a SLIDE, a STEP of the route: ONE node, from this slide to the slide before the next
  step's:
  \`\`\`
  <!-- @step: #se -->
  <!-- @plan 丁寧，3 枚，8 分
  - 演習: 標準誤差を手で計算する（2 分）
  -->
  <!-- @step: #clt
  - 枝: #non-normal（質疑で聞かれたら）
  -->
  \`\`\`
  A step's \`@plan\` (right after its @step) = how carefully its node is explained (軽く /
  ふつう / 丁寧), how many slides it takes in all (0 = it shares a slide), its minutes and
  what is added (演習, 補足, 小テスト, 予想 … — free words, minutes in brackets); without
  one, the care its node's tags suggest (ゴール → 丁寧, 含める → ふつう, おさらい / 既知
  → 軽く). The node: \`#id\` from a graph, \`#id（note）\`, or plain words for this deck's own (drawn
  in a dotted box). Steps are numbered by the slides' order (several on one slide in the
  order written); a node visited twice has two numbers. A step has no fields — the
  audience's question, what should land and the link to the next belong to the sheet and
  the script; its only lines are side paths \`- 枝: #a → #b（label）\` from its node (drawn
  dashed: kept in mind, no slide of its own). The route never forks. Slides OFF the route
  (an aside, backup slides): \`<!-- @branch: 補足: 対応のある場合 {x1}\` + \`- から: #test\`
  (the step it leaves from: its number or its node) + \`- 用途: 質問が出たら\` + \`-->\`.
  Write \`-->\` inside a value as \`--&gt;\`. MDP ≤ 1.6 wrote \`<!-- @beat: title\` with
  several nodes and fields: still read, rewritten as steps by patch_story convertBeats.

## In-slide builds (step-by-step reveals)

\`\`\`
<!-- @build step: 2, effect: fade, duration: 300ms -->
content that appears on step 2
<!-- @end -->
\`\`\`

Common args: \`step\`/\`enter\` (step it appears), \`effect\` (an effect NAME — see
"Animation effects" below), \`duration\`, \`easing\`, \`emphasis\`/\`exit\` (+
\`emphasisEffect\`/\`exitEffect\`), \`stagger\`, \`auto\` (auto-advance ms).
A build without \`step\` appears at step 1, so several unnumbered builds on one slide
show TOGETHER: number the later ones (\`step: 2\`, \`step: 3\`…), one \`[[step]]\` in the
script per step; blocks may share a step.

## Answers — one deck for the instructor's copy and the handout

\`\`\`
<!-- @build effect: fade -->
<!-- @answer -->
the answer and its explanation (markdown or modules)
<!-- @end -->
<!-- @end -->
\`\`\`

Wrap the answer to a quiz or exercise in \`@answer\`. Shown (the default) it is plain
content. Hidden — \`<!-- @answers hide -->\` on the meta page, or the editor's
answers toggle — it keeps its place as a blank framed box, and nothing of it is
printed or exported, so the same deck gives the handout. Args (each block's own
over the \`@answers\` defaults): \`space\` — \`auto\` (default; the blank is as large
as the answer), a length (\`120px\`, \`4em\`; a blank of that height) or \`none\`
(nothing left — for content only the instructor's copy has, such as a hint);
\`label\` — text in the blank's corner (e.g. \`解答欄\`); \`frame: none\` — no outline.
\`@answer\` may sit inside a \`@build\` (revealed after the quiz) and hold modules or
builds; it closes with \`<!-- @end -->\`, or \`<!-- @endanswer -->\` when it sits inside
a module's body (like \`<!-- @endbuild -->\`). Content that should never be in a PDF,
answers or not (a quiz timer, a video), goes in the \`@pdfhide\` module instead;
\`@pdfonly\` is its counterpart (printed only). A think-time question with its timer
and its answer is ONE \`@exercise\` block (the timer left out of the PDF, the answer
an @answer revealed on the next build step) — not a nest of @pdfhide, @timer,
@build and @answer.

## Module directives

Modules are reusable components invoked with an HTML comment. Two forms:

- **Inline** (self-contained, no closing tag): \`<!-- @name key: value, key2: value2 -->\`
- **Block** (wraps a body): \`<!-- @name key: value -->\` … \`<!-- @end -->\`. Inside a
  block, \`<!-- @ -->\` (bare) separates the body into multiple SECTIONS.

⚠️ **CRITICAL — a block body must OPEN with its directive.** Every \`<!-- @ -->\`
separator and every \`<!-- @end -->\` must be inside a block that a \`<!-- @name … -->\`
opened just above. NEVER write a bare \`<!-- @ -->\` or a \`<!-- @end -->\` on its own —
that produces a broken slide (the comments render as nothing and the text spills out
raw). If you want a plain list of items (e.g. topics, an agenda), either open a REAL
module first — call get_module_spec for its exact body format, e.g.
\`<!-- @steps -->\` A \`<!-- @ -->\` B \`<!-- @end -->\` — or just use a Markdown list
(\`- A\` / \`- B\`). Do not invent module syntax: if you didn't open a \`<!-- @name -->\`,
do not emit \`<!-- @ -->\` or \`<!-- @end -->\`. Also REPLACE any template placeholder
text (e.g. "New Section", "Message") with the slide's real content.

Argument syntax (the \`key: value\` list):
- Pairs separated by commas: \`a: 1, b: hello\`.
- Quote values with spaces: \`label: "Hello world"\`.
- List values use brackets: \`ratio: [1, 2, 1]\`. Escape a literal comma/bracket
  inside a value with a backslash: \`\\,\` \`\\[\` \`\\]\`.
- Positioned modules accept \`x\`, \`y\` (center %, 0–100), \`w\`, \`h\` (size %), \`rot\`
  (degrees) — but normally you let the user place them on the canvas; don't add
  these unless a specific position is requested.
- Every module also accepts \`tag: NAME\` — a stable address for the app event bus,
  so \`@script\` markers (\`[[emit-wait: cmd:NAME …]]\`) or other modules can command
  this instance. Add it only when a script/module actually targets the instance.

## Markdown features

- Standard Markdown: headings, lists, task lists (\`- [ ]\`/\`- [x]\`), tables, blockquotes,
  ordered lists with a custom start (\`5. …\`).
- Math (KaTeX): inline \`\\( … \\)\`, display \`\\[ … \\]\`.
- Code fences with extras: \`\`\`lang:filename.ext start:10{2,4-6}\`\`\` — optional filename,
  starting line number, and \`{ }\` highlighted line ranges.
- Images \`![alt](path)\`. For diagrams and charts, see the next section.
- Slide hyperlinks (jump to a page; the viewer can then go Back/Forward through the
  jump history): \`[text](#5)\` → page 5 of THIS deck; \`[text](#NAME)\` → the slide with
  \`<!-- @id NAME -->\`; \`[text](other.slide.md)\` / \`other.slide.md#5\` / \`other.slide.md#NAME\`
  → another deck (path relative to this deck's folder). Other URLs open externally.
- PAGE REFERENCES — leave the link text EMPTY and the printed page number is
  substituted: \`[](#NAME)\` renders the number shown bottom-right on the slide
  tagged \`<!-- @id NAME -->\`, and stays correct when slides move. Write the
  surrounding wording yourself, e.g. \`詳細は p.[](#method) を参照\` or
  \`see page [](#results)\`. Resolution is deck-wide, so it accounts for covers
  and hidden slides (which carry no page number). An unresolvable target — another
  deck, a hidden/cover slide, an unknown NAME — renders \`?\`, your cue that the
  label is wrong.

## Diagrams & charts

To ADD a diagram, prefer a TEXT-BASED diagram — those are easy to generate, edit,
and theme. Put each in a fenced code block with a special language tag.

### Mermaid — \`\`\`@mermaid  (recommended for generated diagrams)
Flowcharts, sequence, class, state, ER, gantt, pie, mindmap, … Write Mermaid
syntax as the fence body:

\`\`\`@mermaid
flowchart LR
  A[Start] --> B{Decision}
  B -->|yes| C[Do it]
  B -->|no| D[Skip]
\`\`\`

\`\`\`@mermaid
sequenceDiagram
  Client->>Server: Request
  Server-->>Client: Response
\`\`\`

### PlantUML — \`\`\`@plantuml
UML diagrams (sequence, class, activity, component, use-case). Body is PlantUML:

\`\`\`@plantuml
@startuml
Alice -> Bob: Request
Bob --> Alice: Response
@enduml
\`\`\`

### Chart.js — \`\`\`@chartjs  (data charts)
Bar / line / pie / radar / … The fence body is a Chart.js config in JSON:

\`\`\`@chartjs
{ "type": "bar",
  "data": { "labels": ["Q1", "Q2", "Q3"],
            "datasets": [{ "label": "Sales", "data": [12, 19, 7] }] } }
\`\`\`

### drawio / inline SVG — \`![@drawio](SRC)\`
Diagrams drawn in the app's built-in drawio editor are saved as an SVG and
embedded as a data-URI image, e.g. \`![@drawio](data:image/svg+xml;base64,…)\`.
SRC may be ANY SVG — a \`data:image/svg+xml\` data-URI OR a workspace \`.svg\` path —
and is inlined into the slide so theme CSS can restyle its text.

You cannot reproduce the editor's SVG by hand, so to GENERATE a vector diagram,
embed your own SVG as a **base64** data-URI (base64 is safest — it contains no
spaces or \`)\` that would break the \`![…](…)\` image parser):

  \`![@drawio](data:image/svg+xml;base64,PHN2Zy4uLg==)\`   (base64 of your \`<svg>…</svg>\`)

SVG tips: include a \`viewBox\`; do NOT hard-code text \`fill\` (leave it so the theme
colours the labels). For most generated diagrams, **prefer \`@mermaid\`** — it is far
less error-prone than emitting base64 SVG.

An inlined SVG is shown at its own \`width\`/\`height\` (shrunk to fit). To size one,
use a module made for it (\`@graph imagesize: 300px\` or \`40%\`) or an HTML image —
\`<img src="fig.svg" width="300">\`, \`<img src="fig.svg" style="height: 200px">\`;
a CSS rule aimed at \`img\` does not reach it (it is no longer an \`<img>\`).

## Putting it together — a complete file

\`\`\`
<!-- @title Quarterly Review -->
<!-- @subtitle Q2 results -->
<!-- @presenter Alice Smith -->
<!-- @aspect 16:9 -->
<!-- @theme dark -->
<!-- @transition slide duration: 400ms -->
<!-- @footer -->
Acme Inc. — Confidential
<!-- @end -->

---
<!-- @cover -->

---
## Agenda

- [Results](#details)
- Roadmap
- Q&A

<!-- @build step: 2 -->
…and one more thing
<!-- @end -->

<!-- @note: Pause here for questions. -->

---
<!-- @id details -->
## Side by side

<!-- @multicolumn ratio: [1, 1] -->
Left column
<!-- @ -->
Right column
<!-- @end -->
\`\`\`

Everything above the first \`---\` is the (hidden) meta page; the slides that follow
inherit its theme, 16:9 aspect, \`slide\` transition, and footer.`;

// Authoring rules that prevent the most common MDP mistakes and keep output
// consistent. These matter as much as the syntax spec for accuracy.
export const AUTHORING_RULES = `## Authoring rules & common pitfalls

Structure
- Slides are separated by \`---\`; the block BEFORE the first \`---\` is the meta page
  (config only, never shown). Count slide numbers from AFTER the first \`---\`. To
  show a literal \`---\` line in body content, put it inside a fenced code block.

Module sections (the #1 cause of broken layouts)
- A block module that expects N sections needs EXACTLY N−1 \`<!-- @ -->\` separators
  in its body. Each module's entry under "Installed modules" states how many it
  expects — e.g. \`@card\`, \`@compare\`, \`@definition\`, \`@faq\`, \`@infobox\` take
  exactly 2 sections; \`@bignumber\` up to 3; \`@columns\` / \`@multicolumn\` / \`@gallery\`
  / \`@grid\` / \`@process\` / \`@timeline\` take ONE section per item. A missing
  separator collapses the body into a single section and breaks the layout.
- **Nesting sectioned modules:** a block module CAN sit inside another block
  module's section (e.g. \`@derivation\` inside a \`@grid\` cell). Separators and
  \`<!-- @end -->\` always belong to the INNERMOST open block — close the inner
  module before writing the outer's next \`<!-- @ -->\`. In the index, \`(block,
  sectioned)\` = body uses separators; \`(block, no @end)\` = params-only.

Arguments vs. body
- Arguments are a \`key: value\` list separated by commas. If a value would contain
  \`,\` \`:\` \`[\` \`]\` or \`"\`, do NOT put it in an argument — put that text in the
  module BODY instead (or escape a comma as \`\\,\`). This is exactly why \`@qr\`'s URL
  and \`@references\`' BibTeX belong in the body, not in an argument.
- Do NOT add position args (\`x\`/\`y\`/\`w\`/\`h\`/\`rot\`) unless a specific placement was
  requested — let modules flow in document order. Stray coordinates misplace things.

Math & references
- Math is KaTeX with \`\\( … \\)\` (inline) and \`\\[ … \\]\` (display) — NOT \`$ … $\`.
  Paste LaTeX sources unchanged; if the source uses \`$…$\`, only convert the
  delimiters, never the math itself.
- Math works inside Markdown TABLE cells too: \`|\` and \`\\|\` inside \`\\( … \\)\` /
  \`\\[ … \\]\` do NOT split the cell (MDP rewrites them to \`\\vert\` / \`\\Vert\` before the
  table is parsed). \`$ … $\` math in a table is not protected — use \`\\( … \\)\`.
- Render citations with \`@references\` and BibTeX entries in its body — don't retype
  references by hand (it mis-attributes sources). A corporate author goes in double
  braces (\`author = {{World Health Organization}}\`) and is printed whole, not abbreviated.

Diagrams & images
- Build diagrams as TEXT: \`@mermaid\` (flow/sequence/…), \`@chartjs\` (charts),
  \`@plantuml\` (UML). Avoid hand-authored base64 SVG — it is error-prone. For a
  chart, use the EXACT series/labels/values given; never invent numbers.
- Mind Mermaid SIZE: diagrams render at their natural size and easily overflow the
  slide (or shrink to unreadable). Keep each diagram modest (roughly ≤ 8–12 nodes),
  keep node labels short, prefer \`flowchart LR\` on a wide slide (TD grows tall
  fast), and SPLIT a large diagram across slides instead of cramming it. Give a
  diagram its own slide (title + diagram) rather than squeezing it under long text.
- You cannot fetch external images. Use a workspace image path the user provides;
  otherwise leave a clear placeholder. For SVG, include a \`viewBox\` and don't
  hard-code text \`fill\` (let the theme colour it). For non-Latin (e.g. Japanese)
  labels in a drawio/SVG, set the font with \`@addstyle\`, e.g. a CSS section of
  \`.mdp-drawio-svg { --mdp-drawio-font: "Noto Sans JP"; }\`.

Style & density (defaults — always apply)
- IMITATE the author's existing style: when existing decks or sample slides are
  available (or provided), study one or two FIRST and mirror their tone, wording,
  heading style, slide density and module choices — the new deck should read as if
  the same author wrote it. Only deviate when explicitly asked.
- NO sparse slides: every slide should use most of the canvas. A slide with just a
  heading and a line or two looks unfinished — merge it into a neighbour, or enrich
  it (a diagram, an example, a module like \`@callout\`/\`@metrics\`). The inverse also
  holds: don't overflow — split a slide that exceeds the canvas.
- Keep each slide light in TEXT (aim for ≤ ~5 bullets) — fullness should come from
  structure and visuals, not walls of text.

Timing
- If the user gives a target talk length (e.g. "10-minute talk"), set a
  \`<!-- @time … -->\` budget on each slide so the totals add up to the target — this
  is far more reliable than leaving it to be estimated, and it drives the presenter
  view's countdown. Spend more time on complex/important slides, less on covers.
- If the user wants a spoken SCRIPT, put it in \`<!-- @script: … -->\` (not @note) —
  that both provides the read-aloud text in the presenter view AND makes the
  talk-time estimate reflect it. Reserve @note for brief reminders. Write any maths in
  the script as KaTeX (\`\\(…\\)\`) so the subtitle renders it, give each formula a
  spoken reading with a ruby \`[[\\(…\\)|よみ]]\`, and add rubies (\`[[語|よみ]]\`) to words
  a TTS would misread (see @script above) — not to the folder's glossary terms.
- A slide's measured time (\`measuredSec\` in get_deck_outline) is what its narration
  really took; prefer it over the length estimate when balancing a deck. Rewriting a
  script retires its measurement — the estimate falls back to the script's length
  until the user narrates the deck again.

Consistency
- Set the theme and aspect ONCE on the meta page (don't repeat per slide); choose
  the deck transition there too.
- Use the SAME module for the same kind of content throughout (e.g. always
  \`@callout\` for takeaways, \`@metrics\` for KPIs).
- Prefer theme colour variables (e.g. \`var(--accent-color)\`) over hard-coded colours
  so the palette stays consistent.
- Header/footer go on the meta page for all slides; repeat on a slide to override,
  or use an empty \`<!-- @header --><!-- @end -->\` to suppress it on that slide.`;

const paramTypeName = (p: ModuleParam): string =>
  p.isArray ? `list of ${p.type || 'text'}` : (p.type || 'text');

const describeParam = (p: ModuleParam): string => {
  const meta: string[] = [paramTypeName(p)];
  if (p.required) meta.push('required');
  if (p.type === 'number') {
    const r: string[] = [];
    if (p.min != null) r.push(`min ${p.min}`);
    if (p.max != null) r.push(`max ${p.max}`);
    if (p.integer) r.push('integer');
    if (r.length) meta.push(r.join(', '));
  }
  let line = `- \`${p.name}\` (${meta.join('; ')})`;
  const label = p.label && p.label !== p.name ? p.label : '';
  const human = [label, p.description].filter(Boolean).join(' — ');
  if (human) line += ` — ${human}`;
  if (p.options && p.options.length) {
    line += `. Options: ${p.options.map((o) => (o.value === o.label ? o.value : `${o.value} (${o.label})`)).join(', ')}`;
  }
  if (p.default !== undefined && p.default !== '') line += `. Default: ${p.default}`;
  return line;
};

/** One module's self-description for the AI prompt — its own \`<aiSpec>\` if it
 *  provides one, otherwise synthesized from description + parameters + snippets. */
export function describeModuleForAI(c: ModuleConfig): string {
  const kind = c.type === 'inline' ? 'inline' : c.inlineRender ? 'block (renders inline)' : c.selfClosing ? 'block (self-closing, NO body)' : c.sectioned ? 'block (sectioned body: `<!-- @ -->` separators)' : 'block (single body)';
  const out: string[] = [`### \`@${c.name}\` — ${kind} module`];
  if (c.description) out.push(c.description);

  if (c.aiSpec) {
    out.push(c.aiSpec);
  } else if (c.parameters.length) {
    out.push('Parameters:');
    out.push(c.parameters.map(describeParam).join('\n'));
  } else {
    out.push('No parameters.');
  }

  out.push(
    c.type === 'inline' || c.inlineRender
      ? `Syntax: \`<!-- @${c.name} key: value, … -->\` (self-contained).`
      : c.selfClosing
        ? `Syntax: \`<!-- @${c.name} key: value, … -->\` — self-contained, takes NO body and NO \`<!-- @end -->\` (all data is in the parameters).`
        : c.sectioned
          ? `Syntax: \`<!-- @${c.name} key: value, … -->\` … \`<!-- @end -->\` — the body is split into SECTIONS by \`<!-- @ -->\`. Nesting: a nested block module's separators belong to the INNERMOST open block, so this module can sit inside another sectioned module's section.`
          : `Syntax: \`<!-- @${c.name} key: value, … -->\` … \`<!-- @end -->\` (the whole body is one content region).`,
  );

  if (c.manipulate) {
    const m = c.manipulate;
    const axes = [m.move && `move ${m.move}`, m.resize && `resize ${m.resize}`, m.rotate && 'rotate'].filter(Boolean).join(', ');
    if (axes) out.push(`Placeable on the canvas (${axes}); position/size persist as x/y/w/h/rot percent args.`);
  }
  if (c.interactive) out.push('Interactive: clicking it does not advance the slideshow.');

  const examples = (c.snippets || []).filter((s) => s && s.text).slice(0, 2);
  if (examples.length) {
    out.push('Examples:');
    out.push(examples.map((s) => `  ${s.text}${s.description ? `   # ${s.description}` : ''}`).join('\n'));
  }
  return out.join('\n');
}

/** The module taxonomy: TWO levels — groups (top) each own a set of leaf tags.
 *  A module's first `<tags>` entry decides its group; the rest are secondary.
 *  The taxonomy is a DOWNLOADED ASSET (official-assets/taxonomy.json → synced to
 *  a workspace's `.mdp/`), NOT bundled into the app. Callers load it and pass it
 *  in; a workspace can also override it per folder via `.mdp/taxonomy.json`. When
 *  no taxonomy is available (e.g. before the first asset sync) the index falls
 *  back to a flat, ungrouped list. */
export interface TaxonomyGroup { id: string; label: string; desc?: string; tags: string[] }
export interface Taxonomy { groups: TaxonomyGroup[] }

// Legacy fallback: map an old free-form snippet category to a group id, for
// modules that predate `<tags>`. All shipped modules now declare `<tags>`, so
// this only catches user modules that haven't been tagged yet.
const LEGACY_SNIPPET_TO_GROUP: Record<string, string> = {
  math: 'math', data: 'charts', media: 'content', diagram: 'diagrams',
  diagrams: 'diagrams', shapes: 'diagrams', layout: 'layout', structure: 'layout',
  'presentation ui': 'content', content: 'content', 'ui parts': 'ui', interactive: 'ui',
};

/** The effective taxonomy, or null when none is loaded (→ flat index). */
function resolveTaxonomy(tax?: Taxonomy): Taxonomy | null {
  if (tax && Array.isArray(tax.groups) && tax.groups.length) return tax;
  return null;
}

/** tag → group id, from the taxonomy. */
function buildTagGroupMap(tax: Taxonomy): Record<string, string> {
  const m: Record<string, string> = {};
  for (const g of tax.groups) for (const t of g.tags || []) m[t.toLowerCase()] = g.id;
  return m;
}

/** The group id a module belongs to: its first tag's group, else a legacy
 *  snippet-category fallback, else 'other'. */
function moduleGroupId(c: ModuleConfig, tagGroup: Record<string, string>): string {
  const primary = (c.tags && c.tags[0]) ? c.tags[0].toLowerCase() : '';
  if (primary && tagGroup[primary]) return tagGroup[primary];
  const rawSnip = (c.snippets && c.snippets[0] && c.snippets[0].category ? String(c.snippets[0].category) : '').trim().toLowerCase();
  return LEGACY_SNIPPET_TO_GROUP[rawSnip] || 'other';
}

/** The FIRST sentence of a description — enough to screen on, without the full
 *  when-to-use prose. Keeps the index roughly one line per module. */
function shortDescription(desc: string): string {
  const d = (desc || '').replace(/\s+/g, ' ').trim();
  if (!d) return '';
  const m = d.match(/^(.*?[.．。])(\s|$)/);
  const first = (m ? m[1] : d).trim();
  return first.length > 150 ? first.slice(0, 147).trimEnd() + '…' : first;
}

/** One compact line describing a module for the index. */
function moduleIndexLine(c: ModuleConfig): string {
  const kind = c.type === 'inline' ? 'inline' : c.inlineRender ? 'block→inline' : c.selfClosing ? 'block, no @end' : c.sectioned ? 'block, sectioned' : 'block';
  const secondary = (c.tags || []).slice(1);
  const tagStr = secondary.length ? ` [${secondary.join(', ')}]` : '';
  const desc = shortDescription(c.description);
  return `- \`@${c.name}\` (${kind})${tagStr}${desc ? ` — ${desc}` : ''}`;
}

/** A one-line legend of the categories that actually contain modules — so the AI
 *  knows each group's ROLE and can screen at the group level first. Empty when no
 *  taxonomy is loaded (the index is then flat, so there is nothing to legend). */
export function describeCategoryLegend(modules: ModuleConfig[], override?: Taxonomy): string {
  const tax = resolveTaxonomy(override);
  if (!tax) return '';
  const tagGroup = buildTagGroupMap(tax);
  const used = new Set(modules.map((m) => moduleGroupId(m, tagGroup)));
  return tax.groups
    .filter((g) => used.has(g.id))
    .map((g) => `- **${g.label}** — ${g.desc || ''}`.trimEnd())
    .join('\n');
}

/** A COMPACT one-line-per-module index for the prompt. The AI screens on this
 *  (≈12× smaller than dumping every aiSpec), then pulls the full spec for the few
 *  modules it will use via get_module_spec. When a taxonomy is loaded, modules are
 *  grouped by it (in its order) and each line shows secondary tags; without one it
 *  falls back to a single flat, alphabetical list. */
export function describeModuleIndex(modules: ModuleConfig[], override?: Taxonomy): string {
  const tax = resolveTaxonomy(override);
  const byName = (a: ModuleConfig, b: ModuleConfig) => a.name.localeCompare(b.name);

  if (!tax) {
    return modules.slice().sort(byName).map(moduleIndexLine).join('\n');
  }

  const tagGroup = buildTagGroupMap(tax);
  const byGroup = new Map<string, ModuleConfig[]>();
  for (const c of modules) {
    const gid = moduleGroupId(c, tagGroup);
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid)!.push(c);
  }
  // Emit groups in taxonomy order; any group id not in the taxonomy trails at the end.
  const order = tax.groups.map((g) => g.id);
  const seen = new Set(order);
  const trailing = [...byGroup.keys()].filter((id) => !seen.has(id)).sort();
  const label = (id: string) => tax.groups.find((g) => g.id === id)?.label || id;

  const lines: string[] = [];
  for (const gid of [...order, ...trailing]) {
    const mods = byGroup.get(gid);
    if (!mods || !mods.length) continue;
    lines.push(`\n### ${label(gid)}`);
    for (const c of mods.sort(byName)) lines.push(moduleIndexLine(c));
  }
  return lines.join('\n').trim();
}

/** Compact search over modules by tag and/or free text (name/description/tags) —
 *  what the find_modules tool returns. Results are one-liners like the index;
 *  the AI then calls get_module_spec for the full spec of the ones it wants. */
export function findModules(
  modules: ModuleConfig[],
  opts: { query?: string; tags?: string[] } = {},
): string {
  const q = (opts.query || '').trim().toLowerCase();
  const wantTags = (opts.tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  const matches = modules.filter((c) => {
    const tags = (c.tags || []).map((t) => t.toLowerCase());
    if (wantTags.length && !wantTags.every((t) => tags.includes(t))) return false;
    if (q) {
      const hay = `${c.name} ${c.description || ''} ${tags.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (!matches.length) {
    return `_(No modules match${wantTags.length ? ` tags [${wantTags.join(', ')}]` : ''}${q ? ` query "${q}"` : ''}. See the full index in get_slide_spec.)_`;
  }
  return matches
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => {
      const kind = c.type === 'inline' ? 'inline' : c.inlineRender ? 'block→inline' : c.selfClosing ? 'block, no @end' : c.sectioned ? 'block, sectioned' : 'block';
      const tagStr = (c.tags || []).length ? ` [${(c.tags || []).join(', ')}]` : '';
      const desc = shortDescription(c.description);
      return `- \`@${c.name}\` (${kind})${tagStr}${desc ? ` — ${desc}` : ''}`;
    })
    .join('\n');
}

// Content SIGNALS → the tags/modules they suggest. Each rule tests a slide's raw
// markdown; a match contributes its tags (matched against module.tags) plus any
// directly-boosted module names, and a short human reason. Data-light heuristics,
// deliberately conservative — they RANK candidates, they don't decide.
//
// The word-shaped rules carry their Japanese equivalents too, and the label:value
// rule takes any non-separator label (`\w` matched no CJK at all, so a deck written
// in Japanese got no suggestions from these rules — the very decks this is for).
interface SuggestRule { test: RegExp; tags?: string[]; boost?: string[]; reason: string }
const SUGGEST_RULES: SuggestRule[] = [
  { test: /(^|\n)\s*[-*+]\s+\S.*(\n\s*[-*+]\s+\S.*){2,}/, tags: ['list', 'process', 'cycle'], boost: ['steps', 'checklist', 'iconlist', 'agenda', 'cycle'], reason: 'a bullet list (3+ items)' },
  { test: /(^|\n)\s*\d+[.)]\s+\S/, tags: ['process', 'flow'], boost: ['steps', 'flow', 'roadmap'], reason: 'a numbered/ordered list' },
  { test: /\b(first|second|then|next|after that|finally|step\s*\d)\b|まず|はじめに|次に|その後|最後に|手順\s*\d|ステップ\s*\d/i, tags: ['process', 'flow'], boost: ['steps', 'flow', 'process'], reason: 'sequential wording (first/then/finally)' },
  { test: /\$[^$\n]+\$|\\\(|\\\[|\\frac|\\sum|\\int/, tags: ['equations', 'proofs'], boost: ['explain', 'equation', 'formula', 'theorem', 'cases', 'derivation'], reason: 'inline math' },
  { test: /\\underbrace|\\overbrace|\\begin\{aligned\}|ここで|where\s+\\\(/, boost: ['explain'], reason: 'a formula explained part by part or line by line' },
  { test: /(^|\n)\s*\|.*\|.*\|/, tags: ['table', 'comparison'], boost: ['table', 'comparetable', 'heatmap', 'matrix'], reason: 'a pipe table' },
  { test: /考えてみよう|考える時間|予想しよう|演習|確認問題|\b(exercise|quiz|think about)\b/i, boost: ['exercise'], reason: 'a question for the audience (think, then the answer)' },
  { test: /[tF]\s*分布|正規分布|χ\s*(\^?2|²)|\\chi\^2|自由度|上側確率|\b(t-table|z-table|degrees of freedom)\b/i, boost: ['disttable'], reason: 'a statistical table (t, z, chi-square, F)' },
  { test: /\b(vs\.?|versus|compared? (to|with)|pros?\b.*\bcons?)\b|と(の)?比較|比較する|長所.*短所|メリット.*デメリット|従来手法/i, tags: ['comparison'], boost: ['compare', 'comparetable', 'spectrum'], reason: 'a comparison' },
  { test: /\b(strengths?|weakness(es)?|opportunit(y|ies)|threats?)\b|強み.*弱み|機会.*脅威/i, boost: ['swot'], reason: 'SWOT vocabulary' },
  { test: /\b(19|20)\d{2}\b|\bQ[1-4]\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b|\d{1,2}\s*月|令和\s*\d|第\s*[1-4]\s*四半期/i, tags: ['timeline'], boost: ['timeline', 'roadmap', 'gantt'], reason: 'dates / a schedule' },
  { test: /\b\d+(\.\d+)?\s?%/, tags: ['kpi', 'charts'], boost: ['progress', 'gauge', 'stackedbar', 'funnel', 'statdelta'], reason: 'percentages' },
  { test: /(^|\n)\s*#{1,3}\s*\S.*\n[\s\S]*\b\d[\d,]{2,}\b/, tags: ['kpi'], boost: ['bignumber', 'statdelta', 'metrics'], reason: 'a headline number' },
  { test: /```|(^|\n)\s*\$\s+\S|\bnpm |\bgit /, boost: ['terminal', 'browser'], reason: 'code / a shell command' },
  { test: /(^|\n)\s*>\s+\S|["“][^"”]{20,}["”]/, boost: ['quote', 'balloon'], reason: 'a quotation' },
  { test: /!\[[^\]]*\]\([^)]+\)/, tags: ['media'], boost: ['graph', 'gallery'], reason: 'an image' },
  { test: /\b(agenda|outline|contents|today'?s topics|overview)\b|目次|アジェンダ|本日の(内容|流れ)|発表の流れ/i, boost: ['agenda'], reason: 'an agenda/overview' },
  // A label may be any text (CJK included) but not markup: a line starting with
  // `<`, `#` or `>` is a directive/heading/quote, not data — `<!-- @time: 30 -->`
  // must not read as a chart.
  { test: /(^|\n)\s*-?\s*[^\s:|：｜<>#][^:|：｜<\n]*[:|：｜]\s*-?\d+(\.\d+)?(\s*[,、]\s*-?\d+(\.\d+)?)*/, tags: ['charts', 'statistics'], boost: ['barchart', 'stackedbar', 'radar', 'scatter', 'histogram', 'boxplot'], reason: 'numeric label:value data' },
];

/** Recommend modules for a slide's CONTENT (or a described intent). Runs the signal
 *  rules to gather candidate tags + boosts, scores every module against them (tags,
 *  boosts, and name/description keyword overlap), and returns the top matches with a
 *  reason. Powers a `suggest_modules` MCP tool and a future in-editor affordance. */
export function suggestModules(
  modules: ModuleConfig[],
  text: string,
  opts: { limit?: number } = {},
): Array<{ name: string; type: string; tags: string[]; reason: string; description: string }> {
  const src = String(text || '');
  const limit = Math.max(1, Math.min(12, opts.limit || 6));
  const wantTags = new Map<string, number>();
  const boost = new Map<string, number>();
  const reasons = new Map<string, Set<string>>();
  const addReason = (name: string, r: string) => { if (!reasons.has(name)) reasons.set(name, new Set()); reasons.get(name)!.add(r); };

  for (const rule of SUGGEST_RULES) {
    if (!rule.test.test(src)) continue;
    for (const t of rule.tags || []) wantTags.set(t, (wantTags.get(t) || 0) + 1);
    for (const b of rule.boost || []) { boost.set(b, (boost.get(b) || 0) + 3); addReason(b, rule.reason); }
  }

  const scored = modules.map((c) => {
    let score = 0;
    const tags = (c.tags || []).map((t) => t.toLowerCase());
    for (const [t, w] of wantTags) if (tags.includes(t)) { score += w * 2; }
    if (boost.has(c.name)) score += boost.get(c.name)!;
    // Tag hits also earn a reason from the rules that wanted those tags.
    if (score > 0) {
      for (const rule of SUGGEST_RULES) {
        if (!(rule.tags || []).some((t) => tags.includes(t))) continue;
        if (!rule.test.test(src)) continue;
        addReason(c.name, rule.reason);
      }
    }
    return { c, score };
  }).filter((x) => x.score > 0);

  scored.sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name));
  return scored.slice(0, limit).map(({ c }) => ({
    name: c.name,
    type: c.type === 'inline' ? 'inline' : c.inlineRender ? 'block→inline' : 'block',
    ...(c.selfClosing ? { selfClosing: true } : {}),
    ...(c.sectioned ? { sectioned: true } : {}),
    tags: c.tags || [],
    reason: [...(reasons.get(c.name) || [])].join('; '),
    description: shortDescription(c.description),
  }));
}

/** Full self-descriptions for a NAMED subset of modules (what the get_module_spec
 *  tool returns). Unknown names are reported so the AI can correct itself. */
export function describeModulesByName(modules: ModuleConfig[], names: string[]): string {
  const byName = new Map(modules.map((m) => [m.name.toLowerCase(), m]));
  const wanted = names.map((n) => String(n).replace(/^@/, '').trim()).filter(Boolean);
  const found: string[] = [];
  const missing: string[] = [];
  for (const n of wanted) {
    const m = byName.get(n.toLowerCase());
    if (m) found.push(describeModuleForAI(m));
    else missing.push(n);
  }
  const parts: string[] = [];
  if (found.length) parts.push(found.join('\n\n'));
  if (missing.length) parts.push(`_(No module named: ${missing.map((n) => `@${n}`).join(', ')}. Check the index in get_slide_spec.)_`);
  if (!parts.length) parts.push('_(No module names given.)_');
  return parts.join('\n\n');
}

// Effects carry a usage bucket as their first tag. Group + order for the index.
const EFFECT_BUCKETS: Array<{ id: string; label: string }> = [
  { id: 'transition', label: 'Transitions (scene change between slides)' },
  { id: 'emphasis', label: 'Emphasis (draw attention in place / in-slide builds)' },
  { id: 'special', label: 'Special' },
];
function effectBucket(e: EffectConfig): string {
  const primary = (e.tags && e.tags[0]) ? e.tags[0].toLowerCase() : '';
  return EFFECT_BUCKETS.some((b) => b.id === primary) ? primary : 'other';
}

/** A COMPACT one-line-per-effect index, grouped by usage bucket. Like the module
 *  index: the AI screens here, then calls get_effect_spec for the full args/examples
 *  of the few it will use. ~3–4× smaller than dumping every effect's aiSpec. */
export function describeEffectIndex(effects: EffectConfig[]): string {
  const byBucket = new Map<string, EffectConfig[]>();
  for (const e of effects) {
    const b = effectBucket(e);
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b)!.push(e);
  }
  const order = [...EFFECT_BUCKETS.map((b) => b.id), 'other'];
  const label = (id: string) => EFFECT_BUCKETS.find((b) => b.id === id)?.label || 'Other';
  const lines: string[] = [];
  for (const id of order) {
    const list = byBucket.get(id);
    if (!list || !list.length) continue;
    lines.push(`\n### ${label(id)}`);
    for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
      const style = (e.tags || []).slice(1);
      const styleStr = style.length ? ` [${style.join(', ')}]` : '';
      const desc = shortDescription(e.description);
      lines.push(`- \`${e.name}\`${styleStr}${desc ? ` — ${desc}` : ''}`);
    }
  }
  return lines.join('\n').trim();
}

/** ONE effect's full self-description (aiSpec if present, else description + args)
 *  — what get_effect_spec returns. */
export function describeEffectForAI(e: EffectConfig): string {
  const out: string[] = [`### \`${e.name}\``];
  if (e.description) out.push(e.description);
  if (e.aiSpec) out.push(e.aiSpec);
  else if (e.parameters.length) { out.push('Parameters:'); out.push(e.parameters.map(describeParam).join('\n')); }
  out.push(`Use as a transition: \`<!-- @transition ${e.name} duration: 500ms -->\` (meta page = deck default; a slide = that slide only). Use in a build: \`<!-- @build effect: ${e.name} -->\`.`);
  const ex = (e.snippets || []).filter((s) => s && s.text).slice(0, 2);
  if (ex.length) { out.push('Examples:'); out.push(ex.map((s) => `  ${s.text}`).join('\n')); }
  return out.join('\n');
}

/** Full self-descriptions for NAMED effects (get_effect_spec tool). */
export function describeEffectsByName(effects: EffectConfig[], names: string[]): string {
  const byName = new Map(effects.map((e) => [e.name.toLowerCase(), e]));
  const found: string[] = [], missing: string[] = [];
  for (const n of names.map((x) => String(x).replace(/^@/, '').trim()).filter(Boolean)) {
    const e = byName.get(n.toLowerCase());
    if (e) found.push(describeEffectForAI(e)); else missing.push(n);
  }
  const parts: string[] = [];
  if (found.length) parts.push(found.join('\n\n'));
  if (missing.length) parts.push(`_(No effect named: ${missing.join(', ')}. See the effect index in get_slide_spec.)_`);
  return parts.length ? parts.join('\n\n') : '_(No effect names given.)_';
}

// intent keyword → effect tags it favors (for suggest_effects).
const EFFECT_INTENT_RULES: Array<{ test: RegExp; tags: string[] }> = [
  { test: /\b(subtle|calm|quiet|professional|formal|minimal|gentle|clean)\b/i, tags: ['subtle', 'fade'] },
  { test: /\b(energetic|lively|fun|playful|dynamic|bold|exciting|punchy)\b/i, tags: ['energetic', 'motion'] },
  { test: /\b(attention|highlight|emphasi|important|call ?out|pop|notice)\b/i, tags: ['attention', 'emphasis'] },
  { test: /\b(reveal|appear|show|unveil|introduce|entrance|enter)\b/i, tags: ['reveal', 'transition'] },
  { test: /\b(move|motion|slide|travel|fly|glide|drift)\b/i, tags: ['motion'] },
  { test: /\b(3d|flip|rotate|depth|perspective)\b/i, tags: ['3d', 'motion'] },
  { test: /\b(mask|wipe|iris|curtain)\b/i, tags: ['mask', 'reveal'] },
  { test: /\b(transition|between slides|scene change)\b/i, tags: ['transition'] },
  { test: /\b(build|step|reveal one by one|in-?slide)\b/i, tags: ['emphasis'] },
];

/** Recommend effects for an INTENT/mood (free text). Scores effects by how many of
 *  the intent's favored tags they carry. Returns a compact, reasoned shortlist. */
export function suggestEffects(effects: EffectConfig[], text: string, opts: { limit?: number } = {}): string {
  const src = String(text || '');
  const want = new Map<string, number>();
  for (const r of EFFECT_INTENT_RULES) if (r.test.test(src)) for (const t of r.tags) want.set(t, (want.get(t) || 0) + 1);
  const limit = Math.max(1, Math.min(12, opts.limit || 6));
  if (!want.size) return '_(Describe the mood/intent, e.g. "subtle", "energetic", "draw attention", "reveal step by step".)_';
  const scored = effects.map((e) => {
    const tags = (e.tags || []).map((t) => t.toLowerCase());
    let s = 0; for (const [t, w] of want) if (tags.includes(t)) s += w;
    return { e, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.e.name.localeCompare(b.e.name)).slice(0, limit);
  if (!scored.length) return '_(No effect matched that intent — see the effect index in get_slide_spec.)_';
  return scored.map(({ e }) => {
    const bucket = effectBucket(e);
    const use = bucket === 'emphasis' ? '@build' : '@transition';
    return `- \`${e.name}\` (${use}) [${(e.tags || []).join(', ')}] — ${shortDescription(e.description)}`;
  }).join('\n');
}

/** Theme list for the prompt — what \`<!-- @theme NAME -->\` accepts. */
function describeThemesForAI(themes: ThemeOption[]): string {
  return [...themes]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => (t.name === t.fileName ? `- \`${t.name}\`` : `- \`${t.name}\` (or \`${t.fileName}\`)`))
    .join('\n');
}

/** Fonts section: which font families render identically on every machine here,
 *  and how slides / themes should name them. */
function describeFontsForAI(
  fonts: { family: string; category: string }[],
  defaults: { body?: string; heading?: string; mono?: string },
  required: { family: string; category?: string; state: string; fallback?: string[]; note?: string }[] = [],
): string {
  const role = (family: string) => {
    const roles = (['body', 'heading', 'mono'] as const).filter((k) => (defaults[k] || '').toLowerCase() === family.toLowerCase());
    return roles.length ? ` — this folder's ${roles.join(' / ')} font` : '';
  };
  const list = fonts.length
    ? [...fonts].sort((a, b) => a.family.localeCompare(b.family))
      .map((f) => `- \`${f.family}\` (${f.category})${role(f.family)}`).join('\n')
    : '_(None — this folder has no `.mdp/fonts`, so text uses whatever fonts the viewer\'s computer has.)_';
  // Declared in `.mdp/fonts/requirements.json` but not stored as a package: the
  // deck needs them, yet each viewer must have them installed.
  const unpackaged = required.filter((r) => r.state !== 'packaged');
  const declared = unpackaged.length
    ? `\n\nDeclared as REQUIRED but not stored with the deck (\`.mdp/fonts/requirements.json\`) — ` +
      `usable only because the folder says viewers must install them:\n\n` +
      unpackaged.map((r) => `- \`${r.family}\`${r.category ? ` (${r.category})` : ''}${role(r.family)} — ` +
        `${r.state === 'local' ? 'installed on this computer' : 'NOT installed on this computer: renders and measures with the fallback here'}` +
        `${r.fallback?.length ? `; fallback ${r.fallback.map((f) => `\`${f}\``).join(', ')}` : ''}${r.note ? `; note: ${r.note}` : ''}`).join('\n') +
      `\n\nWhen naming one of these, always add its fallback, e.g. \`font-family: "${unpackaged[0].family}"${unpackaged[0].fallback?.length ? `, "${unpackaged[0].fallback[0]}"` : ''}, sans-serif\`.`
    : '';
  return (
    `## Fonts\n\n` +
    `Fonts stored in the folder's \`.mdp/fonts\` render the SAME on every machine, offline. ` +
    `Available families:\n\n${list}${declared}\n\n` +
    `- The base stylesheet and the official themes read the variables \`--mdp-font-body\`, ` +
    `\`--mdp-font-heading\` and \`--mdp-font-mono\` (set per folder in "Configure (.mdp)" → Fonts), ` +
    `and otherwise prefer Noto Sans JP / Noto Serif JP / JetBrains Mono when present. Do not ` +
    `override fonts deck-wide without a reason.\n` +
    `- To set the font of ONE slide or element, use \`@addstyle\` with a family from the list, ` +
    `e.g. \`.slide-content blockquote { font-family: "Noto Serif JP", serif; }\`.\n` +
    `- A theme you write (write_asset) should use \`font-family: var(--mdp-font-body, "Noto Sans JP", sans-serif)\` ` +
    `for text and \`var(--mdp-font-mono, "JetBrains Mono", monospace)\` for code, so the folder's settings apply.\n` +
    `- Never name a family that is not listed above: it is neither stored with the deck nor ` +
    `declared as required, so each viewer would get a different substitute.`
  );
}

interface SkillForAI {
  name: string;
  description: string;
  always: boolean;
  body: string;
}
const MAX_INLINE_SKILL = 16000;

// Nest a skill's own headings under its "### Skill" heading (`#` → `####`, capped
// at `######`) so its "## Checklist" does not read as a section of the spec itself.
function demoteHeadings(md: string, by = 3): string {
  let fence = false;
  return md.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) return line;
    const m = /^(#{1,6})(\s.*)$/.exec(line);
    return m ? `${'#'.repeat(Math.min(6, m[1].length + by))}${m[2]}` : line;
  }).join('\n');
}

/** The folder's slide skills (`.mdp/skills/<name>/SKILL.md`, the author's guides).
 *  For MCP: an index plus the full text of the `always` ones — the AI reads the rest
 *  with get_skill. `inlineAll` (a prompt pasted into a chat, where there are no
 *  tools): every skill in full. */
function describeSkillsForAI(skills: SkillForAI[], inlineAll = false): string {
  if (!skills.length) return '';
  const inline = skills.filter((s) => inlineAll || s.always);
  const index = skills
    .map((s) => `- \`${s.name}\` — ${s.description || '(no description)'}${!inlineAll && s.always ? ' **(always applied — full text below)**' : ''}`)
    .join('\n');
  const full = inline.map((s) => {
    const body = s.body.length > MAX_INLINE_SKILL
      ? `${s.body.slice(0, MAX_INLINE_SKILL)}\n\n…(truncated${inlineAll ? '' : ` — get_skill("${s.name}") returns the rest`})`
      : s.body;
    return `### Skill \`${s.name}\`${inlineAll ? '' : ' (always applied)'}\n\n${demoteHeadings(body)}`;
  });
  const howTo = inlineAll
    ? 'Follow every skill below for everything you write, and before answering review the deck against each skill\'s **Checklist**.'
    : 'Before planning or writing ANY slide, read every skill whose description fits the task with `get_skill(name)` ' +
      '(when unsure, read it — they are short); always-applied ones are included below. After writing, review the deck ' +
      'against each skill\'s **Checklist** — `check_deck` / `verify: true` hand the checklists back — and fix what fails. ' +
      'When the user corrects your slides, offer to record the rule in the skill (`patch_skill` with `append`).';
  return [
    '## Slide skills for this folder',
    'The author keeps GUIDES for making slides in this folder (`.mdp/skills/<name>/SKILL.md`). They are the author\'s ' +
    'own rules: where a skill and the generic rules above disagree, FOLLOW THE SKILL (the file format itself does not change).',
    index,
    howTo,
    ...full,
  ].join('\n\n');
}

/** A slide paradigm of the folder (`.mdp/paradigm/<name>/PARADIGM.md`, app/aiService.cjs):
 *  the author's way of making a KIND of slide — same format as a skill. */
export interface ParadigmForAI { name: string; description: string; always?: boolean; body?: string }

/** The folder's slide paradigms: an index plus the full text of the `always` ones (MCP:
 *  get_paradigm reads the others); `inlineAll` (a copied prompt): every one in full. */
function describeParadigmsForAI(paradigms: ParadigmForAI[], inlineAll = false): string {
  if (!paradigms.length) return '';
  const index = paradigms
    .map((p) => `- \`${p.name}\` — ${p.description || '(no description)'}${!inlineAll && p.always ? ' **(always applied — full text below)**' : ''}`)
    .join('\n');
  const full = paradigms.filter((p) => (inlineAll || p.always) && p.body).map((p) => {
    const body = (p.body || '').length > MAX_INLINE_SKILL
      ? `${(p.body || '').slice(0, MAX_INLINE_SKILL)}\n\n…(truncated${inlineAll ? '' : ` — get_paradigm("${p.name}") returns the rest`})`
      : (p.body || '');
    return `### Paradigm \`${p.name}\`${inlineAll ? '' : ' (always applied)'}\n\n${demoteHeadings(body)}`;
  });
  return [
    '## Slide paradigms for this folder',
    'The author keeps PARADIGMS — ways of making a kind of slide or deck (a derivation, an exercise, a case, a lecture, a ' +
    'conference talk, the house style …) — in `.mdp/paradigm/<name>/PARADIGM.md`. `always` ones apply to every slide; the ' +
    'others apply where the deck names them: `<!-- @paradigm a, b -->` on the meta page (the whole deck) or on a slide ' +
    '(that slide; it replaces the deck\'s list there; a slide skill named there is followed like a paradigm). Where a paradigm ' +
    'and the generic rules above disagree, FOLLOW THE PARADIGM.',
    index,
    inlineAll
      ? 'Follow the paradigms the deck and each slide name, and review the result against each one\'s **Checklist**.'
      : 'Before writing a slide, read every paradigm that applies to it with `get_paradigm(name)` (get_slide_plan lists them per ' +
        'slide); name the ones a new slide follows with `@paradigm` (set_slide_plan). check_deck hands their checklists back.',
    ...full,
  ].join('\n\n');
}

/** A persona of the folder (app/personas.cjs): who a deck is for, or who presents it. */
/** `fromDeck`: one of the persona files the deck's `@personas` names (not a folder's). */
export interface PersonaForAI { name: string; title?: string; summary: string; body: string; target?: number | null; primary?: boolean; fromDeck?: boolean }
export interface PersonasForAI {
  audience: PersonaForAI[];
  presenter: PersonaForAI[];
  defaults: { audience: string[]; presenter: string[] };
  /** The deck's `@personas` entries, as written. */
  sources?: string[];
}

/** The folder's personas: the deck's DEFAULT audience and presenter in full (what to
 *  write for, and who must be able to give it), the others as an index — a deck picks
 *  them per slide with @audience / @presenter-persona. */
function describePersonasForAI(p: PersonasForAI | undefined, inlineAll = false): string {
  if (!p || (!p.audience.length && !p.presenter.length)) return '';
  const lower = (s: string) => s.toLowerCase();
  const isDefault = (kind: 'audience' | 'presenter', name: string) => p.defaults[kind].some((n) => lower(n) === lower(name));
  let left = inlineAll ? 30000 : 12000;
  const block = (kind: 'audience' | 'presenter', x: PersonaForAI) => {
    const body = x.body.replace(/^#[ \t]+.*\n?/, '').trim();
    const text = body.length > left ? `${body.slice(0, Math.max(0, left))}…` : body;
    left -= text.length;
    return `### ${kind === 'audience' ? 'Audience' : 'Presenter'} persona \`${x.name}\`${x.title && x.title !== x.name ? ` (${x.title})` : ''}${x.summary ? ` — ${x.summary}` : ''}${x.target != null ? ` · target ${x.target}` : ''}\n\n${demoteHeadings(text)}`;
  };
  const line = (x: PersonaForAI) => `- \`${x.name}\`${x.title && x.title !== x.name ? ` (${x.title})` : ''} — ${x.summary || '(no summary)'}${x.target != null ? ` · target ${x.target}` : ''}${x.fromDeck ? ' · named by the deck' : ''}`;
  const inFull = [
    ...p.audience.filter((x) => inlineAll || isDefault('audience', x.name)).map((x) => block('audience', x)),
    ...p.presenter.filter((x) => inlineAll || isDefault('presenter', x.name)).map((x) => block('presenter', x)),
  ];
  return [
    '## Personas for this deck (who it is for, who gives it)',
    'AUDIENCE personas are the people a deck is for; PRESENTER personas the people who give it. Each is a persona FILE ' +
    '`<name>.persona.md` (frontmatter `kind: audience` or `kind: presenter`) — in a folder the deck names on its meta page, ' +
    '`<!-- @personas ../聴衆/, /共有/兒島.persona.md -->` (a folder = every persona file in it, a git link\'s too, read only), ' +
    'or in a folder\'s `.mdp/personas/` (older folders `.mdp/audience-persona/`, `.mdp/presenter-persona/` are read too); ' +
    'the deck\'s own replace a folder\'s of the same name' +
    (p.sources && p.sources.length ? ` (this deck names ${p.sources.map((x) => `\`${x}\``).join(', ')})` : '') +
    '. A deck says per slide which audience personas it is for and the satisfaction (0–100) it ' +
    'should EXCEED for each — `<!-- @audience 香川太郎: 80, 山田花子: 30 -->`, `none` = not checked there — and who presents ' +
    'it, `<!-- @presenter-persona 兒島: 80 -->` (the comfort to exceed); on the meta page = the deck\'s default, on a slide = ' +
    'that slide\'s own. A low number is deliberate: that persona may be in the room, but the slide does not aim at them. ' +
    'What a number means is the persona\'s own SCALE when its file has one (a section 「## 満足度の尺度」 for each slide and ' +
    '「## 全体の満足度の尺度」 for the talk as a whole — the picture it leaves and how clear and considerate its slides are, ' +
    'never the mean of the slides —; presenter 「## 話しやすさの尺度」 / 「## 習熟度の尺度」; one anchor a line `- 80: …`), ' +
    'else MDP\'s default (get_persona → `scales`). ' +
    'Write every slide FOR its audience (start from what they know, define what they do not, keep to what they can hold) and ' +
    'so that its PRESENTER can give it comfortably in their own voice — what they do not know well must be explained in the ' +
    'notes or the script.',
    p.audience.length ? `**Audience personas** (the deck's default: ${p.defaults.audience.map((n) => `\`${n}\``).join(', ') || 'none'}):\n${p.audience.map(line).join('\n')}` : '',
    p.presenter.length ? `**Presenter personas** (the deck's default: ${p.defaults.presenter.map((n) => `\`${n}\``).join(', ') || 'none'}):\n${p.presenter.map(line).join('\n')}` : '',
    inlineAll ? '' : 'get_slide_plan shows which personas each slide is for; get_persona reads any of them in full; set_slide_plan assigns them.',
    ...inFull,
  ].filter(Boolean).join('\n\n');
}

/** One glossary of the folder (`.mdp/glossary/<name>.md`): how the narrator reads
 *  the field's terms (features/glossary). */
export interface GlossaryForAI {
  name: string;
  description: string;
  lang: string;
  terms: { term: string; reading: string }[];
}
const MAX_SPEC_TERMS = 300;
const MAX_SPEC_TERMS_INLINE = 1500;

/** The folder's glossaries: what they are, and their terms (merged as the narrator
 *  reads them — a nearer glossary wins on a term of its language), so an AI neither
 *  repeats them as rubies nor leaves a recurring term without one. A long list is cut
 *  (get_glossary has every term). `inlineAll`: a prompt pasted into a chat — no
 *  tools, a longer list. */
function describeGlossariesForAI(glossaries: GlossaryForAI[], inlineAll = false): string {
  const files = glossaries.filter((g) => g.terms && g.terms.length);
  if (!files.length) return '';
  const lang = (l: string) => String(l || '').toLowerCase().split(/[-_]/)[0];
  const merged = new Map<string, { term: string; reading: string; lang: string }>();
  for (const g of files) for (const t of g.terms) merged.set(`${lang(g.lang)}\u0000${t.term}`, { term: t.term, reading: t.reading, lang: lang(g.lang) });
  const cap = inlineAll ? MAX_SPEC_TERMS_INLINE : MAX_SPEC_TERMS;
  const all = [...merged.values()];
  const shown = all.slice(0, cap);
  const groups = new Map<string, string[]>();
  for (const t of shown) groups.set(t.lang, [...(groups.get(t.lang) || []), `${t.term}→${t.reading}`]);
  const index = files
    .map((g) => `- \`${g.name}\` (${g.lang ? `${g.lang} lines` : 'every language'}, ${g.terms.length} term${g.terms.length === 1 ? '' : 's'})${g.description ? ` — ${g.description}` : ''}`)
    .join('\n');
  const terms = [...groups.entries()]
    .map(([l, list]) => `**Terms${l ? ` (${l} lines)` : ' (every language)'}:** ${list.join('; ')}`)
    .join('\n\n');
  const more = all.length > shown.length
    ? `\n\n…and ${all.length - shown.length} more${inlineAll ? '' : ' — get_glossary(terms: [...]) looks any term up'}.`
    : '';
  const howTo = inlineAll
    ? 'When a script needs a term the TTS would misread that is not here, give it a ruby — and suggest the author add it to a glossary, so later decks need none.'
    : 'When a term the TTS would misread will recur in this field, ADD it to a glossary — `patch_glossary(name, set: [{term, reading}])` — instead of writing the same ruby in deck after deck (written at once; the previous version is kept in .mdp/mcp-backups); `get_glossary` lists the glossaries and looks terms up, `write_glossary` starts one for a new field. A ruby stays right for a reading that belongs to one sentence only.';
  return [
    '## Glossary for this folder (the narrator\'s readings)',
    'The author keeps GLOSSARIES of how the narrator reads this field\'s terms (`.mdp/glossary/<name>.md`). In every deck of ' +
    'this folder the narrated auto-play, the narrated videos and the rehearsal read each term below with its reading, as if ' +
    'it had a ruby — so write NO ruby for these terms (a ruby you write still wins: use one only where a sentence must read ' +
    'a term differently). Captions, the presenter view and the talk time show the term as written. Terms match as written: ' +
    'case-sensitive, a Latin term only as a whole word ("SHAP" is not read inside "SHAPE"), and a space where Latin meets ' +
    'Japanese may stand or not ("Shapley 値" = "Shapley値"); a glossary for one language reads only lines in that language.',
    index,
    howTo,
    terms + more,
  ].join('\n\n');
}

/** One persona of the folder's audience (`.mdp/audience/<name>.md`; features/audience). */
/** `configDir` null / `from: 'deck'` = a persona file the deck's @personas names. */
export interface AudienceForAI { name: string; description: string; primary?: boolean; body: string; configDir: string | null; from?: string }

/** Who the folder's decks are for: every persona of its audience in full (they are
 *  short, and they are what to write for), the primary ones first; a long set is cut.
 *  `inlineAll`: a prompt pasted into a chat (no tools). */
function describeAudienceForAI(audience: AudienceForAI[], inlineAll = false): string {
  if (!audience.length) return '';
  let left = inlineAll ? 30000 : 12000;
  const blocks: string[] = [];
  for (const [i, p] of audience.entries()) {
    if (left <= 0) { blocks.push(`…and ${audience.length - i} more${inlineAll ? '' : ' — get_audience has them'}.`); break; }
    // its own `# name` is the block's heading already
    const body = p.body.replace(/^#[ \t]+.*\n?/, '').trim();
    const text = body.length > left ? `${body.slice(0, left)}…` : body;
    left -= text.length;
    blocks.push(`### Persona \`${p.name}\`${p.primary ? ' (primary)' : ''}${p.description ? ` — ${p.description}` : ''}\n\n${demoteHeadings(text)}`);
  }
  return [
    '## Audience for this deck (who it is for)',
    'The author keeps PERSONAS of the people the decks are for (persona files `<name>.persona.md` with `kind: audience` — in a ' +
    'folder the deck names with `@personas`, or in a folder\'s `.mdp/personas/` — the students of a ' +
    'course, the listeners of a talk). Write every slide and script FOR THEM: start from what they already know, define what ' +
    'they do not, keep to what they can hold in mind, use what has reached them before.' +
    (inlineAll ? '' : ' A reviewer reads the deck as each of them would (add_review `by: "reviewer:<name>"`); what a class ' +
    'teaches about them goes back into their file (write_audience).'),
    ...blocks,
  ].join('\n\n');
}

export interface SlideSpecExtras {
  effects?: EffectConfig[];
  themes?: ThemeOption[];
  // The folder's slide skills (the author's guides) and whether to inline all of
  // them (a copied prompt has no get_skill tool) or only the `always` ones (MCP).
  skills?: SkillForAI[];
  skillsInline?: boolean;
  // The folder's glossaries (the narrator's readings of its terms); `glossariesInline`
  // = a copied prompt (no tools: more terms, no tool advice).
  glossaries?: GlossaryForAI[];
  glossariesInline?: boolean;
  // Who the folder's decks are for (its audience's personas); `audienceInline` = a
  // copied prompt (no tools).
  audience?: AudienceForAI[];
  audienceInline?: boolean;
  // The folder's slide paradigms (`.mdp/paradigm/`) and personas (audience / presenter);
  // `…Inline` = a copied prompt (no tools: everything in full).
  paradigms?: ParadigmForAI[];
  paradigmsInline?: boolean;
  personas?: PersonasForAI;
  personasInline?: boolean;
  // Workspace fonts stored in the folder's `.mdp/fonts` chain, and the folder's
  // default-font choices (content.json `fonts`).
  fonts?: { family: string; category: string }[];
  fontDefaults?: { body?: string; heading?: string; mono?: string };
  // Fonts the chain declares in `.mdp/fonts/requirements.json`, with where each
  // stands on this computer (packaged / local / missing).
  fontRequirements?: { family: string; category?: string; state: string; fallback?: string[]; note?: string }[];
  // Folder-specific house style / instructions (from the `.mdp` chain's aiNotes).
  aiNotes?: string;
  // The author's cached WRITING-STYLE profile (from the `.mdp` chain) — distilled
  // once from their decks, so authoring matches their voice without re-reading.
  styleProfile?: string;
  // Per-folder taxonomy override (from `.mdp/taxonomy.json`). When it has a
  // non-empty `groups` array it fully replaces the bundled default taxonomy that
  // groups/labels the module index; otherwise the default is used.
  taxonomy?: Taxonomy;
}

/** Assemble the full slide-authoring prompt: built-in format spec, then the
 *  workspace's installed themes, animation effects, and modules. */
export function buildSlideSpecPrompt(modules: ModuleConfig[], extras: SlideSpecExtras = {}): string {
  const parts: string[] = [PROMPT_INTRO, SLIDE_FORMAT_SPEC, AUTHORING_RULES];

  if (extras.themes && extras.themes.length) {
    parts.push(`## Themes\n\nApply with \`<!-- @theme NAME -->\` on the meta page. Installed themes:\n\n${describeThemesForAI(extras.themes)}`);
  }
  parts.push(describeFontsForAI(extras.fonts || [], extras.fontDefaults || {}, extras.fontRequirements || []));
  if (extras.effects && extras.effects.length) {
    parts.push(
      `## Animation effects (${extras.effects.length})\n\n` +
      `A compact INDEX follows — one line per effect, grouped by usage. The SAME names ` +
      `drive slide transitions (\`<!-- @transition NAME … -->\`) and in-slide builds ` +
      `(\`<!-- @build effect: NAME … -->\`). To keep this prompt small, only the index is ` +
      `shown; after picking the few you'll use, call \`get_effect_spec(names: ["fade","zoom"])\` ` +
      `for their full args + examples. \`suggest_effects(text: "energetic")\` recommends by ` +
      `mood. Each line shows style \`[tags]\`.\n\n` +
      describeEffectIndex(extras.effects),
    );
  }

  if (modules.length) {
    const legend = describeCategoryLegend(modules, extras.taxonomy);
    const legendBlock = legend
      ? `**Categories** (screen at this level first, then scan the group you need):\n\n${legend}\n\n`
      : '';
    parts.push(
      `## Installed modules (${modules.length})\n\n` +
      `A compact INDEX follows — one line per module, grouped by category. To keep this ` +
      `prompt small, only the index is shown here, NOT each module's full spec.\n\n` +
      legendBlock +
      `**How to use a module:** scan the index, pick the 1–5 that fit, then call ` +
      `\`get_module_spec(names: ["foo", "bar"])\` to get their FULL specs — parameters, ` +
      `body/section format, and examples — before writing the directive. A module line ` +
      `shows its \`(kind)\` and any secondary \`[tags]\` (it also fits those topics). ` +
      `Invoke a module with its \`<!-- @name … -->\` directive (block modules take a body ` +
      `ending in \`<!-- @end -->\`, with \`<!-- @ -->\` between sections). When a plain ` +
      `heading, list, image or table is clearer than any module, just use Markdown.\n\n` +
      describeModuleIndex(modules, extras.taxonomy),
    );
  } else {
    parts.push(`## Installed modules\n\n_(No modules are available for this folder.)_`);
  }

  // Folder-specific guides, style + instructions come LAST so they override anything above.
  const skillsPart = describeSkillsForAI(extras.skills || [], !!extras.skillsInline);
  if (skillsPart) parts.push(skillsPart);
  const paradigmsPart = describeParadigmsForAI(extras.paradigms || [], !!extras.paradigmsInline);
  if (paradigmsPart) parts.push(paradigmsPart);
  const glossaryPart = describeGlossariesForAI(extras.glossaries || [], !!extras.glossariesInline);
  if (glossaryPart) parts.push(glossaryPart);
  // The personas supersede the older audience section when the folder has any.
  const personasPart = describePersonasForAI(extras.personas, !!extras.personasInline);
  if (personasPart) parts.push(personasPart);
  else {
    const audiencePart = describeAudienceForAI(extras.audience || [], !!extras.audienceInline);
    if (audiencePart) parts.push(audiencePart);
  }
  if (extras.styleProfile && extras.styleProfile.trim()) {
    parts.push(`## The author's writing style\n\nA style profile distilled from this author's existing decks — WRITE IN THIS VOICE (wording, density, structure). It is current; you do not need to re-read their decks:\n\n${extras.styleProfile.trim()}`);
  }
  if (extras.aiNotes && extras.aiNotes.trim()) {
    parts.push(`## House style for this folder\n\nThe author has set these instructions for decks in this folder — follow them:\n\n${extras.aiNotes.trim()}`);
  }
  return parts.join('\n\n');
}

/** Convenience overload for the live registries (\`loadedModules\` / \`loadedEffects\`). */
export function buildSlideSpecPromptFromLoaded(
  loadedModules: Record<string, ModuleData>,
  loadedEffects?: Record<string, EffectData>,
  themes?: ThemeOption[],
): string {
  return buildSlideSpecPrompt(Object.values(loadedModules).map((m) => m.config), {
    effects: loadedEffects ? Object.values(loadedEffects).map((e) => e.config) : undefined,
    themes,
  });
}
