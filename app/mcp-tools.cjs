// The MDP MCP tool catalogue — ONE definition, shared by every front end that
// speaks MCP for MDP:
//   * app/mcp-server.cjs — the stdio proxy an MCP host (Claude Desktop, Claude
//     Code…) launches against the DESKTOP app.
//   * app/mcp-web.cjs    — the shared web server's per-user HTTP endpoint.
// Each tool's name is also the bridge method that implements it (app/mcp-bridge.cjs).
//
// Keep the two front ends honest about what they can actually serve: DESKTOP_ONLY
// lists the tools that drive the human's OWN editor window (open a tab, move the
// cursor, save the buffer). On a shared server there is no such window — the web
// endpoint hides them rather than failing halfway through a call.

const S = (properties, required) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });

const TOOLS = [
  {
    name: 'get_slide_spec',
    description: 'The complete MDP slide-authoring specification: file format, directives, authoring rules, plus every theme AVAILABLE FOR THE CURRENT DECK\'S FOLDER, COMPACT INDEXES of the available modules and animation effects (one line each, grouped), and the folder\'s SLIDE SKILLS — the author\'s own guides for making slides there (always-applied ones in full) — its SLIDE PARADIGMS (always-applied ones in full, the others as an index), its PERSONAS (the deck\'s default audience and presenter), and its GLOSSARIES\' terms (how the narrator reads them; a script needs no ruby for them). Call this FIRST before writing or editing any .slide.md content. To keep it small, modules, effects and most skills appear only as indexes — read the skills that fit the task with get_skill, and call get_module_spec / get_effect_spec for the full parameters/examples of what you pick (or suggest_modules / suggest_effects to pick by content/mood).',
    inputSchema: S({}),
  },
  {
    name: 'get_skill',
    description: 'Read one of the folder\'s SLIDE SKILLS — the author\'s guide for making slides in that folder (.mdp/skills/<name>/SKILL.md): how to phrase titles, how dense a slide may be, how to show math and figures, which modules to use for what, plus a checklist. The spec (get_slide_spec / bootstrap) lists the skills with a one-line description; read EVERY skill whose description fits the task BEFORE planning or writing slides, and follow it — where it disagrees with the generic spec, the skill wins. No `name` → the list for the deck\'s folder. `file` → one of the skill\'s reference files (e.g. an exemplary deck). When the user corrects your slides, offer to record the rule in the skill (patch_skill with `append`). A skill may also come from a GIT LINK in the .mdp (`.mdp/skills/<x>.mdpgitrepos` — a repository whose top folders are skills, e.g. a KJPortal project\'s skill library): the index marks it `link` / `readOnly`; read and follow it like any other — it is changed where the repository is kept, never through MDP.',
    inputSchema: S({ name: str('Skill name from the spec\'s "Slide skills" list (omit to list them)'), file: str('A reference file inside the skill folder, as listed in its `files`'), deck: str('Deck whose folder\'s skills to use (default: the active deck, else the workspace root)') }),
  },
  {
    name: 'write_skill',
    description: 'CREATE a slide skill, or REPLACE one wholesale (.mdp/skills/<name>/SKILL.md) — or, with `file`, write one of its reference files (a text file such as an exemplary .slide.md or a glossary). Give `description` (one line: what it covers and WHEN to read it — the index shows only this) and `content` = the Markdown guide (or a whole SKILL.md with frontmatter). `always: true` puts the full text into every slide spec (for the folder\'s main guide; keep it short). End the guide with a "## Checklist" of yes/no items. Where: `dir` = the folder whose .mdp gets it ("" = workspace root); default = where that skill already lives in the deck\'s chain, else the deck\'s nearest .mdp. For small changes use patch_skill instead. Written at once, without asking the person; a replaced file is backed up to .mdp/mcp-backups. Read get_asset_templates (kind "skill") for the template and how to write a guide AIs follow. A skill read through a git link is refused (it is changed where its repository is kept); with `dir` you write the .mdp\'s OWN copy, which replaces the linked one of the same name for the decks beneath.',
    inputSchema: S({ name: str('Skill folder name (letters/digits/-/_)'), description: str('One line: what the skill covers and when to read it'), content: str('The Markdown guide (body), or a whole SKILL.md incl. frontmatter; with `file`, that file\'s text'), always: { type: 'boolean', description: 'Include the whole guide in every slide spec (default false)' }, file: str('Write this reference file inside the skill folder instead of SKILL.md'), dir: str('Folder whose .mdp to write into ("" = workspace root)'), deck: str('Deck whose folder chain decides the default location (default: the active deck)') }, ['name', 'content']),
  },
  {
    name: 'patch_skill',
    description: 'UPDATE a slide skill without rewriting it: `append` = [{section, text}] adds lines at the end of the section with that heading (created before the Checklist if missing) — the way to RECORD A NEW RULE the user just gave; `edits` = [{old_str, new_str, all?}] exact-text replacements (atomic, like patch_deck; old_str must match exactly once); `description` / `always` change the frontmatter. `file` targets a reference file instead of SKILL.md. The skill is found in the deck\'s chain (a parent folder\'s skill is edited in place; pass `dir` to address one .mdp exactly). Written at once, without asking the person; the previous version is backed up to .mdp/mcp-backups.',
    inputSchema: S({ name: str('Skill name'), append: { type: 'array', description: 'Lines to add under headings', items: { type: 'object', properties: { section: str('Heading text, e.g. "文字" or "Checklist"'), text: str('Markdown to add, e.g. "- 見出しは半角コロン＋スペースで区切る"') }, required: ['section', 'text'] } }, edits: { type: 'array', description: 'Exact-text replacements, applied atomically in order', items: { type: 'object', properties: { old_str: str('Exact existing text'), new_str: str('Replacement text'), all: { type: 'boolean', description: 'Replace every occurrence' } }, required: ['old_str', 'new_str'] } }, description: str('New one-line description (frontmatter)'), always: { type: 'boolean', description: 'Include the whole guide in every slide spec' }, file: str('A reference file of the skill instead of SKILL.md'), dir: str('Folder whose .mdp holds the skill (default: found in the deck\'s chain)'), deck: str('Deck whose folder chain to search (default: the active deck)') }, ['name']),
  },
  {
    name: 'delete_skill',
    description: 'DELETE a slide skill (its whole folder) or, with `file`, one of its reference files. Found in the deck\'s chain like patch_skill (`dir` addresses one .mdp exactly); if a parent folder has a skill of the same name, that one applies again afterwards. Nothing asks the person: everything removed is backed up to .mdp/mcp-backups first. Delete only when the user asks.',
    inputSchema: S({ name: str('Skill name'), file: str('Delete only this reference file'), dir: str('Folder whose .mdp holds the skill (default: found in the deck\'s chain)'), deck: str('Deck whose folder chain to search (default: the active deck)') }, ['name']),
  },
  {
    name: 'get_glossary',
    description: 'The folder\'s GLOSSARIES — how the narrator reads the field\'s terms (.mdp/glossary/<name>.md, a table of 用語 | 読み; one per field, reused by every deck of it). Every deck beneath the folder reads each term with its reading in the narrated auto-play, the narrated videos and the rehearsal, as if its script had a ruby [[term|reading]] there — so a script needs NO ruby for a glossary term (a ruby it has still wins). No arguments → the glossaries the deck\'s folder reads (name, description, lang, term count, problems), every term as the narrator reads it (merged: a nearer glossary wins; first 300) and conflicting readings. `name` → that glossary\'s terms with their notes. `terms` → how each given term is read here (reading null = no glossary has it — the TTS reads it on its own). Terms match as written: case-sensitive, a Latin term as a whole word, a space between Latin and Japanese optional.',
    inputSchema: S({ name: str('A glossary name (omit to list them)'), terms: { type: 'array', items: { type: 'string' }, description: 'Look these terms up instead, e.g. ["SHAP", "Shapley値"]' }, deck: str('Deck whose folder\'s glossaries to use (default: the active deck, else the workspace root)') }),
  },
  {
    name: 'write_glossary',
    description: 'CREATE a glossary for a field — the narrator\'s readings of its terms (.mdp/glossary/<name>.md) — or REPLACE one wholesale. Give `terms` = [{term, reading, note?}] (written as a Markdown table) or `content` = the whole Markdown file (a "| 用語 | 読み | メモ |" table; optional frontmatter description / lang). `description`: one line, the field it covers. `lang`: the narration language of its readings (ja, en …; default: ja when the readings are Japanese) — a ja glossary never reads an English line. Put in it terms a TTS misreads that RECUR in the field (acronyms, names, field readings); a reading only one sentence needs stays a ruby. One glossary per FIELD: write it into the .mdp of the folder whose decks share the field (`dir`; "" = the workspace root; default: where that glossary already lives in the deck\'s chain, else the deck\'s nearest .mdp). To add or change a few terms use patch_glossary. Written at once, without asking the person; a replaced file is backed up to .mdp/mcp-backups. get_asset_templates (kind "glossary") has the format.',
    inputSchema: S({
      name: str('Glossary name = its file name without .md (letters of any script, digits, - _ .), e.g. "machine-learning"'),
      terms: { type: 'array', description: 'The terms (or give content)', items: { type: 'object', properties: { term: str('As written in scripts, e.g. "SHAP", "Shapley値"'), reading: str('What the narrator says, e.g. "シャップ"'), note: str('For people (optional)') }, required: ['term', 'reading'] } },
      content: str('The whole Markdown file (or give terms)'),
      description: str('One line: the field it covers'),
      lang: str('Narration language of its readings: ja, en …'),
      title: str('A heading for the file (with terms)'),
      dir: str('Folder whose .mdp to write into ("" = workspace root)'),
      deck: str('Deck whose folder chain decides the default location (default: the active deck)'),
    }, ['name']),
  },
  {
    name: 'patch_glossary',
    description: 'UPDATE a glossary without rewriting it — the way to ADD A TERM the narrator misreads: `set` = [{term, reading, note?}] adds new terms at the end of its table and changes the reading (and the note, when given) of terms already there, in place; `remove` = [term, …] deletes rows; `description` / `lang` change the frontmatter ("" removes); `edits` = [{old_str, new_str, all?}] exact-text replacements for anything else. Everything else in the file is kept. The glossary is found in the deck\'s chain (a parent folder\'s is edited in place; `dir` addresses one .mdp exactly). Reports `overridden` — terms a NEARER glossary reads otherwise (that reading is what the deck hears). Written at once, without asking the person; the previous version is backed up to .mdp/mcp-backups.',
    inputSchema: S({
      name: str('Glossary name'),
      set: { type: 'array', description: 'Terms to add or change', items: { type: 'object', properties: { term: str('As written in scripts'), reading: str('What the narrator says'), note: str('For people ("" clears; omit to keep)') }, required: ['term', 'reading'] } },
      remove: { type: 'array', items: { type: 'string' }, description: 'Terms to delete' },
      description: str('New one-line description ("" removes)'),
      lang: str('New narration language ("" removes — then inferred from the readings)'),
      edits: { type: 'array', description: 'Exact-text replacements, applied atomically in order', items: { type: 'object', properties: { old_str: str('Exact existing text'), new_str: str('Replacement text'), all: { type: 'boolean', description: 'Replace every occurrence' } }, required: ['old_str', 'new_str'] } },
      dir: str('Folder whose .mdp holds the glossary (default: found in the deck\'s chain)'),
      deck: str('Deck whose folder chain to search (default: the active deck)'),
    }, ['name']),
  },
  {
    name: 'delete_glossary',
    description: 'DELETE a glossary file. Found in the deck\'s chain like patch_glossary (`dir` addresses one .mdp exactly); if a parent folder has a glossary of the same name, that one applies again afterwards. Nothing asks the person: the file is backed up to .mdp/mcp-backups first. Delete only when the user asks.',
    inputSchema: S({ name: str('Glossary name'), dir: str('Folder whose .mdp holds the glossary (default: found in the deck\'s chain)'), deck: str('Deck whose folder chain to search (default: the active deck)') }, ['name']),
  },
  {
    name: 'get_module_spec',
    description: 'Get the FULL self-descriptions (parameters, body/section format, and examples) for specific modules by name — the detail deliberately omitted from get_slide_spec\'s compact index. Call this after scanning the index in get_slide_spec: pass the handful of module names you intend to use, then write their directives. Cheaper than dumping every module up front.',
    inputSchema: S({ names: { type: 'array', items: { type: 'string' }, description: 'Module names to expand, e.g. ["barchart","callout"] (with or without a leading @).' } }, ['names']),
  },
  {
    name: 'get_effect_spec',
    description: 'Get the FULL spec (parameters, aiSpec, examples) for specific animation EFFECTS by name — the detail omitted from get_slide_spec\'s compact effect index. Call after scanning that index: pass the effect names you\'ll use as a @transition or @build. Effects drive slide transitions (<!-- @transition NAME … -->) and in-slide builds (<!-- @build effect: NAME … -->).',
    inputSchema: S({ names: { type: 'array', items: { type: 'string' }, description: 'Effect names to expand, e.g. ["fade","zoom"].' } }, ['names']),
  },
  {
    name: 'suggest_effects',
    description: 'Recommend animation effects for a MOOD/INTENT (free text like "subtle", "energetic", "draw attention", "reveal step by step", "3d flip"). Returns a compact shortlist with whether each fits a @transition or @build, and its style tags. Then call get_effect_spec for the full args of the ones you adopt. Useful for authoring an effect-rich slide style.',
    inputSchema: S({ text: str('The mood/intent to match, e.g. "energetic and playful"'), limit: num('Max suggestions (default 6)') }, ['text']),
  },
  {
    name: 'find_modules',
    description: 'Search the available modules by free text and/or taxonomy tags, returning a COMPACT list (name, kind, tags, one-line description) — the same shape as the get_slide_spec index, filtered. Use it to narrow down when the index is large: e.g. tags:["statistics"] or query:"timeline". Then call get_module_spec for the full spec of the ones you pick. Tags come from each module\'s taxonomy (shown as [..] in the index).',
    inputSchema: S({ query: str('Free text matched against module name, description and tags (case-insensitive)'), tags: { type: 'array', items: { type: 'string' }, description: 'Only modules carrying ALL of these taxonomy tags, e.g. ["charts","comparison"].' } }),
  },
  {
    name: 'suggest_modules',
    description: 'Recommend modules for a slide\'s CONTENT: paste the slide markdown (or a short description of what the slide will show) and get a ranked shortlist of modules that fit, each with the reason it was suggested. Uses content signals (bullet lists, numbered steps, math, tables, comparisons, dates, percentages, headline numbers, code, quotes, images, label:value data) plus the taxonomy. Call get_module_spec for the full spec of any you adopt. Returns a note when a plain heading/list/table is likely best.',
    inputSchema: S({ text: str('The slide markdown, or a description of the intended slide content'), limit: num('Max suggestions (default 6)') }, ['text']),
  },
  {
    name: 'get_style_samples',
    description: 'Get sample deck bodies (from the folder\'s .mdp scope) to LEARN THE AUTHOR\'S WRITING STYLE, plus the currently-cached style profile and its freshness. Distill a concise profile from the samples, then save it with save_style_profile so future authoring matches the author\'s voice WITHOUT re-reading decks. If currentProfile already covers these decks (basedOn), re-analysis may be skippable.',
    inputSchema: S({ deck: str('Deck whose .mdp scope to sample (default: the active deck, else root)'), limit: num('How many decks to sample (default 3, max 8)') }),
  },
  {
    name: 'save_style_profile',
    description: 'Cache a distilled WRITING-STYLE profile into the folder\'s .mdp (content.json). It is then auto-injected into get_slide_spec for every future session, so you never need to re-read decks to match the author\'s voice. Record analyzedDate + basedOn for freshness. Overwrites the existing profile for that .mdp.',
    inputSchema: S({ profile: str('The distilled style description (Markdown)'), deck: str('Deck whose .mdp scope to save into (default: active deck\'s nearest .mdp)'), dir: str('Explicit folder whose .mdp to write (overrides deck scope)'), analyzedDate: str('Today\'s date (ISO), for freshness'), basedOn: { type: 'array', items: { type: 'string' }, description: 'Deck paths the profile was distilled from' } }, ['profile']),
  },
  {
    name: 'list_decks',
    description: 'List every slide deck (*.slide.md) in the open MDP workspace, as workspace-relative paths. TIP: to imitate the user\'s writing style, read one or two of their existing decks with read_deck and mirror their tone, density, module choices and phrasing.',
    inputSchema: S({}),
  },
  {
    name: 'read_deck',
    description: 'Read a deck\'s markdown source (the live editor content when it is open, else the file; an open tab WITHOUT unsaved edits is first reloaded when the file changed on disk, and one WITH them returns `diskChanged`). TOKEN-SAVER: pass `slides:[n,…]` (1-based; 0 = meta page) to read ONLY those slides instead of the whole deck — use get_deck_outline first to pick which. Embedded base64 images are SHORTENED to MDP_ELIDED_… placeholders (binaryElided); AUTO-RESTORED on write if kept verbatim, so images are never lost — patch_deck / replace_slide are still cheaper for edits. `view: "audience"` gives the slides as the audience meets them — what a persona check reads.',
    inputSchema: S({ path: str('Workspace-relative deck path, e.g. "talks/intro.slide.md"'), slides: { type: 'array', items: { type: 'number' }, description: 'Read only these 1-based slides (0 = meta), e.g. [4, 5, 6] (a range "4-6" is read too). Omit for the whole deck.' }, story: { type: 'boolean', description: 'false = leave out the story\'s marks (@knowledge, @story, @step, @branch; the old @beat) — read the slides as the audience meets them, without the design behind them (a reviewer\'s first read). Default true.' }, view: { type: 'string', enum: ['audience'], description: '"audience" = as the audience meets the slides: the @note, @time and @id, the plan directives (@audience, @presenter-persona, @paradigm) and the story\'s marks left out; the script (@script) stays, it is what they hear. What a persona check\'s reader reads. Never write that text back.' } }, ['path']),
  },
  {
    name: 'write_deck',
    description: 'Create or fully replace a deck. If the deck is open in the editor the change is applied there as an UNSAVED edit (the user reviews and saves); otherwise the file is written directly. Content must follow get_slide_spec (meta page, then `---`-separated slides). ROUND-TRIP SAVER: pass verify:true to get validate+lint+measure results in the SAME response (instead of 3 follow-up calls).',
    inputSchema: S({ path: str('Workspace-relative deck path (must end in .slide.md)'), content: str('Full deck markdown'), verify: { type: 'boolean', description: 'Also run check_deck (validate+lint+measure) and include `verification` in the response' } }, ['path', 'content']),
  },
  {
    name: 'append_slide',
    description: 'Append one slide to the end of a deck. Provide ONLY the slide body (no leading/trailing `---`).',
    inputSchema: S({ path: str('Deck path'), content: str('Markdown for the new slide (one slide, no --- separators)') }, ['path', 'content']),
  },
  {
    name: 'replace_slide',
    description: 'Replace one slide of a deck. slide=1 is the first slide after the meta page; slide=0 replaces the meta page itself.',
    inputSchema: S({ path: str('Deck path'), slide: num('Slide number (1-based; 0 = meta page)'), content: str('New markdown for that slide') }, ['path', 'slide', 'content']),
  },
  {
    name: 'set_notes',
    description: 'Write the SPEAKER NOTE (a supplementary reminder shown in the presenter view) for one slide, WITHOUT touching its visible content. Notes do NOT affect the talk-time estimate — for a read-aloud manuscript use set_script instead. mode="replace" (default) or "append"; notes="" clears. Markdown, multi-line OK (must not contain "-->").',
    inputSchema: S({ path: str('Deck path'), slide: num('Slide number (1-based)'), notes: str('Speaker-note Markdown ("" clears)'), mode: { type: 'string', enum: ['replace', 'append'], description: 'replace (default) or append' } }, ['path', 'slide', 'notes']),
  },
  {
    name: 'set_script',
    description: 'Write the READ-ALOUD SCRIPT (the manuscript the presenter will speak, verbatim) for one slide, WITHOUT touching its visible content. Shown prominently in the presenter view; its length drives the slide\'s talk-time estimate; the narrated auto-play speaks it with subtitles. IN-SCRIPT MARKERS: put one `[[step]]` where each in-slide @build should advance (exactly one per @build step, in order — lint flags mismatches). READINGS for the narrator are rubies `[[base|reading]]` — the base is exactly what is written before the `|`, e.g. `ルビの[[仕様|しよう]]を[[改良|かいりょう]]したい。`, `[[SVD|エスブイディー]]`; the TTS says the reading, while the presenter view, the subtitles and the talk-time estimate use only the base — give hard or ambiguous words one. Terms in the folder\'s GLOSSARY (get_glossary) are read with their reading already — no ruby for them; add a term that recurs in the field with patch_glossary. Write maths as KaTeX with its spoken reading as a ruby, `[[\\(x^2\\)|エックスの二乗]]` (the subtitle renders the maths; a formula without a reading is shown, not spoken; the older `\\(…\\)[[say: よみ]]` means the same) — do NOT spell maths out phonetically in plain text. Cues for modules during the narration: `[[emit: cmd:TAG ACTION | label]]` fires the command to the module whose directive has `tag: TAG`, `[[emit-wait: cmd:TAG ACTION timeout=30s | label]]` also pauses the narration until the module finishes, `[[pause: 2s]]` holds (see get_slide_spec). FOCUS CUES `[[look: #name]]` / `[[mark: #name]]` / `[[ink: arrow #a → #b]]` (a pen\'s strokes) show the viewer where to look as a line starts (get_focus_targets); `[[then]]` only splits the → presses of a talk given by hand. get_narration shows what the narrator will say and show, line by line. script="" clears. Markdown, multi-line OK (must not contain "-->").',
    inputSchema: S({ path: str('Deck path'), slide: num('Slide number (1-based)'), script: str('Read-aloud Markdown ("" clears)'), mode: { type: 'string', enum: ['replace', 'append'], description: 'replace (default) or append' } }, ['path', 'slide', 'script']),
  },
  {
    name: 'set_time',
    description: 'Set one slide\'s explicit speaking-time budget (`<!-- @time … -->`), overriding any estimate — use when distributing a target talk length across slides (e.g. a 10-minute talk). Accepts 90s / 2m / 1m30s / 1:30; time="" clears. Shown in the presenter countdown.',
    inputSchema: S({ path: str('Deck path'), slide: num('Slide number (1-based)'), time: str('Duration ("" clears), e.g. "90s", "1m30s", "1:30"') }, ['path', 'slide', 'time']),
  },
  {
    name: 'batch_set_slides',
    description: 'TOKEN-SAVER: set @note / @script / @time on MANY slides in ONE call (one write), instead of calling set_notes/set_script/set_time per slide. Ideal for generating a whole talk manuscript or distributing @time across a deck. `edits` = [{slide, note?, script?, time?, mode?}] (only the fields you pass are changed; "" clears one; mode="append" for note/script). Scripts support the narration markers — `[[step]]` per @build step, rubies `[[語|よみ]]` for readings (none for the folder\'s glossary terms) and `[[\\(…\\)|よみ]]` for maths, `[[emit…]]` cues for modules, focus cues (see set_script). Atomic: any invalid edit aborts the whole batch.',
    inputSchema: S({ path: str('Deck path'), edits: { type: 'array', description: 'Per-slide edits', items: { type: 'object', properties: { slide: num('1-based'), note: str('@note ("" clears)'), script: str('@script ("" clears)'), time: str('@time ("" clears)'), mode: { type: 'string', enum: ['replace', 'append'] } }, required: ['slide'] } }, verify: { type: 'boolean', description: 'Also run check_deck (validate+lint+measure) and include `verification` in the response' } }, ['path', 'edits']),
  },
  {
    name: 'list_modules',
    description: 'List the modules available for a deck\'s folder (its cascading .mdp scope), with the path of each definition file. To learn HOW to use a module, use the index in get_slide_spec plus get_module_spec (its parameters/examples); use read_module only when you need the exact template/CSS/script.',
    inputSchema: S({ deck: str('Deck path whose scope to use (default: the active deck)') }),
  },
  {
    name: 'read_module',
    description: 'Read a module\'s raw .mdpmod.xml definition (render template, styles, script, params).',
    inputSchema: S({ path: str('Module path from list_modules (workspace-relative, or "builtin:...")') }, ['path']),
  },
  {
    name: 'list_themes',
    description: 'List the slide themes available for a deck\'s folder (valid values for `<!-- @theme NAME -->`).',
    inputSchema: S({ deck: str('Deck path whose scope to use (default: the active deck)') }),
  },
  {
    name: 'get_active_deck',
    description: 'Which deck is open in the MDP editor: path, slide count, current preview slide, whether it has unsaved edits (`modified`), `answers` — {has, hidden, source: "deck" (as its <!-- @answers --> says) | "editor" (the preview\'s show/hide toggle, which set_answers changes), deck: what the deck itself says} — and `diskChanged` when the file on disk differs from what the editor loaded and the editor has unsaved edits (an unedited tab is simply reloaded first: someone changed the file on another computer or in another program). LOW-TOKEN by default (no content). Pass includeContent:true only if you need the live (possibly unsaved) text — embedded base64 comes back elided; for reading source prefer read_deck (per-slide selection).',
    inputSchema: S({ includeContent: { type: 'boolean', description: 'Include the live deck text (base64 elided). Default false.' } }),
  },
  {
    name: 'set_answers',
    description: 'Show or hide the deck\'s @answer blocks IN THE EDITOR (the preview\'s answers toggle — the preview, slideshow, presenter view and every render follow it): "show", "hide" (each answer a blank of its own size, as in the handout), or "default" = drop the toggle and follow the deck\'s <!-- @answers … --> (show when it says nothing). Returns the state after: {has, hidden, source, deck}. To LOOK at one render either way without changing the editor, pass `answers` to render_slide_image / render_slides / get_focus_targets / measure_slides instead; check_deck always checks the deck as its @answers says.',
    inputSchema: S({ path: str('Deck path (default: the active deck; opened if needed)'), mode: { type: 'string', enum: ['show', 'hide', 'default'], description: 'show | hide | default (follow the deck)' } }, ['mode']),
  },
  {
    name: 'open_deck',
    description: 'Open a deck in the MDP editor (required before measure_slides / render_slide_image / goto_slide on it).',
    inputSchema: S({ path: str('Deck path') }, ['path']),
  },
  {
    name: 'save_deck',
    description: 'SAVE the deck to disk. Edits made to an OPEN deck (write_deck / patch_deck / replace_slide / set_notes …) land in the editor as UNSAVED changes — call this to commit them to the file, the same as the user pressing Ctrl+S (the file\'s previous version is kept in .mdp/mcp-backups first). The deck is activated first. Returns saved:false when there was nothing to save. Never waits for the person: if the file was ALSO changed on disk since the editor loaded it (another computer, another program), nothing is written and the answer is `diskChanged` with what changed there (`diskDiff`) and the ways out — `merge: true` (keep both: the editor\'s edits and the disk\'s, when they touch different lines; overlapping changes are listed and nothing is written), `overwrite: true` (the editor\'s version wins; the disk\'s is backed up), or reload_deck {discardUnsaved: true} and redo your edits.',
    inputSchema: S({ path: str('Deck path to save (default: the active deck)'), merge: { type: 'boolean', description: 'When the file changed on disk: merge the disk\'s changes with the editor\'s (line by line; conflicts → nothing written)' }, overwrite: { type: 'boolean', description: 'When the file changed on disk: write the editor\'s version over it (the disk\'s is backed up to .mdp/mcp-backups)' } }),
  },
  {
    name: 'reload_deck',
    description: 'RELOAD the deck from disk into the editor, discarding whatever the editor holds — use after the file was changed outside MDP (another tool, an external editor, a git checkout) so the editor and preview show the real file. Refuses when the deck has unsaved editor changes unless discardUnsaved:true (save them first with save_deck if they matter). Returns the reloaded slide count.',
    inputSchema: S({ path: str('Deck path to reload (default: the active deck)'), discardUnsaved: { type: 'boolean', description: 'Reload even though the editor has unsaved changes, throwing them away (default false)' } }),
  },
  {
    name: 'goto_slide',
    description: 'Show a slide in the MDP preview (1-based).',
    inputSchema: S({ slide: num('Slide number, 1-based') }, ['slide']),
  },
  {
    name: 'insert_at_cursor',
    description: 'Insert markdown at the editor cursor of the active deck (for small additions while the user watches).',
    inputSchema: S({ text: str('Markdown to insert') }, ['text']),
  },
  {
    name: 'measure_slides',
    description: 'LOW-TOKEN layout check. Returns ONLY problem slides by default (`issues`: overflow/empty rows + each slide\'s metrics; healthy rows are omitted — pass all:true for every row) with the deck path echoed, and `breaks`: the line breaks to look at on every measured slide — warn: a comma, full stop or closing bracket starting a line, the last line of a wrapped block 5 full-width characters or fewer, a heading on two lines; info: a line beginning inside a phrase (a particle or an auxiliary cut off from its word, okurigana) — only wraps, never a line the author broke. Metrics: overflowX/overflowY (px CLIPPED beyond the slide box — anything > 0 must be fixed; 1–2 px of layout rounding count as 0), fillX/fillY (0..1), coverage (painted-area fraction), stepCount (in-slide build steps, when > 0). PASS `path` to target a specific deck (it is opened+waited for); omitting it measures whatever deck is active, which goes wrong when the user switches tabs. `slides:[n,…]` measures a subset. `answers` measures the @answer blocks shown or hidden for this call only.',
    inputSchema: S({ path: str('Deck path to measure (recommended; default: the active deck)'), slides: { type: 'array', items: { type: 'number' }, description: 'Measure only these 1-based slides. Omit for all.' }, all: { type: 'boolean', description: 'Return every measured row, not just issues (default false)' }, answers: { type: 'string', enum: ['show', 'hide'], description: 'This call only: draw the @answer blocks shown or hidden (hide = as in the handout), whatever the editor shows; omitted = as the editor shows them' } }),
  },
  {
    name: 'render_slide_image',
    description: 'Render ONE slide to an image (WebP), exactly as MDP displays it. PASS `path` to target a deck explicitly (opened+waited for; response echoes `deck`). For checking SEVERAL slides use render_slides (one composite image, one call) instead of repeating this. Higher token cost; prefer small widths. `focus` draws the slide\'s FOCUS CUES ([[look]] / [[mark]] in its @script) over it — "outline": every cue\'s target outlined and numbered in script order (targets not found are listed on the picture); "line:N": the slide exactly as the narrated auto-play shows it while narration line N plays (that build step, the looks and marks in force then); or cue markers to try before writing them, e.g. "[[look: item:2 spotlight]]" or "[[ink: arrow #a → #fig(60,40)]]". With `focus`, the response also says where each target landed (box in % of the slide) or why it was not found. `answers` draws the @answer blocks shown or hidden for this call only (the handout\'s look: "hide"), without changing the editor.',
    inputSchema: S({ path: str('Deck path (recommended; default: the active deck)'), slide: num('Slide number, 1-based'), width: num('Image width in px (default 512, max 1280)'), focus: str('Draw the focus cues: "outline" | "line:N" | cue markers such as "[[look: \\"phrase\\" ring]]"'), answers: { type: 'string', enum: ['show', 'hide'], description: 'This call only: draw the @answer blocks shown or hidden (hide = as in the handout), whatever the editor shows; omitted = as the editor shows them' } }, ['slide']),
  },
  {
    name: 'get_focus_targets',
    description: 'FOCUS CUES of ONE slide — what it can point at, and whether its cues land. Focus cues in a slide\'s @script show the viewer where to look while the narration plays (narrated auto-play, both video modes, and the presenter\'s chips): [[look: TARGET]] moves the one point of attention there (pointer — default —, ring, arrow, box, spotlight, blur); [[mark: TARGET]] leaves an annotation that stays until [[clear]] or the next slide (marker — default —, underline, circle). [[ink: SHAPE …]] writes like a pen, stroke by stroke, and stays like a mark: [[ink: arrow #from → #to]] (line = no head), circle, underline, box, cross, check, bracket — write the INTENT (the ends / targets, named places above all; a spot in a picture as #fig(62,40); optionally above / below / left / right, bend=0.3, via=0.5/0.4), never coordinates: the strokes are worked out each time the slide is shown, so they follow its layout; each ink cue\'s result carries `ink` (the side and bend taken, overText %, offSlide). A cue acts when its narration LINE starts (a line = one subtitle unit, about a sentence; never cut a sentence for a cue). POINT BY NAME (it survives edits of the slide): mark the place in the slide — \\focus{name}{…} around words, an image or a formula part (inside LaTeX too), <!-- @focus name -->…<!-- @end --> around blocks, tag: name on a module, data-focus="name" in an inline SVG — and write #name (item:#name / cell:#name / row:#name / col:#name = the bullet / cell / row / column holding it). Returns `targets`: every pointable thing on the rendered slide with the exact target string to write — the NAMED places first (#name), then what is found by its words or position (a phrase as shown "…", item:N, cell:R,C, row:…, col:…, math:N, fig:"label" — they break when the slide changes: name the place instead), images → area:x,y,w,h (% of the slide) — each with its box in % of the slide; `advice` when the slide\'s cues point by words or position; `cues`: the slide\'s cues in order, each with the narration line it acts on (or the wait / last build it rides on), the build step shown then and where every target landed; `problems`: error = not found (nothing is drawn), warn = several matches (the first is used — name the place) or not visible at that moment (an unrevealed build), note = several emphases in one line (all shown at once — not recommended) or a cue written far into its line (it shows as the line starts). Use it BEFORE writing cues (take target strings from `targets`) and AFTER (fix `problems`); see the result with render_slide_image focus:"outline" or "line:N". check_deck checks every slide\'s cues the same way (with the @answer blocks as the deck\'s @answers says; `answers` here sets them for this call).',
    inputSchema: S({ path: str('Deck path (recommended; default: the active deck)'), slide: num('Slide number, 1-based'), answers: { type: 'string', enum: ['show', 'hide'], description: 'This call only: the @answer blocks shown or hidden (hide = as in the handout), whatever the editor shows; omitted = as the editor shows them' } }, ['slide']),
  },
  {
    name: 'get_narration',
    description: 'What the NARRATION of slides will SAY and SHOW — check a script\'s readings, cuts and pacing without listening. Per slide, each narration line (one subtitle unit, about a sentence; its number N is render_slide_image focus "line:N") with its `caption` (as subtitled; KaTeX rendered) and `speech` (exactly what the TTS is sent: rubies, the folder\'s GLOSSARY and formulas\' readings applied — omitted when it is the caption as is), the build step shown and the focus cues acting as it starts; the events / waits / holds between; `glossary` = the terms a glossary read on the slide; `redundantRubies` = rubies that only repeat the glossary; `rubiesOverGlossary` = rubies that read a glossary term otherwise; `presses` = what each → does in a talk given BY HAND (builds, focus cues and [[emit]] events grouped as pressed — check where [[then]] splits). `slide` or `slides` (up to 30); neither = every slide with a script (first 30).',
    inputSchema: S({ path: str('Deck path (recommended; default: the active deck)'), slide: num('One slide (1-based)'), slides: { type: 'array', items: { type: 'number' }, description: 'Several slides (1-based, max 30)' } }),
  },
  {
    name: 'render_slides',
    description: 'Render SEVERAL chosen slides in ONE call as a single numbered composite image (WebP) — the middle ground between per-slide render_slide_image (1 round trip each) and the too-small render_deck_overview thumbnails. Up to 12 slides; `width` is the per-slide width. PASS `path` to target a deck explicitly (response echoes `deck`). `answers` draws the @answer blocks shown or hidden for this call only.',
    inputSchema: S({ slides: { type: 'array', items: { type: 'number' }, description: '1-based slide numbers to render (max 12)' }, width: num('Per-slide width in px (default 480, max 1200)'), path: str('Deck path (recommended; default: the active deck)'), answers: { type: 'string', enum: ['show', 'hide'], description: 'This call only: draw the @answer blocks shown or hidden (hide = as in the handout), whatever the editor shows; omitted = as the editor shows them' } }, ['slides']),
  },
  {
    name: 'get_deck_outline',
    description: 'LOW-TOKEN structure map of a deck (default: the active one): per slide its heading, bullet count, modules used, note volume and estimated `seconds` (from its `<!-- @time … -->` if set; else, with an @script, its narration as MDP measured it (`measuredSec`) or the read time of its script; else complexity), plus deck title and total estimatedMinutes. When the deck has recorded rehearsals, each slide also carries `rehearsalSec` (seconds actually spent in the LAST run) and the deck a `lastRehearsal` summary — call get_rehearsals for the full history. Prefer this over read_deck for orientation and style sampling of long decks. To make talk-time accurate, set `<!-- @time 90s -->` on slides.',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
  {
    name: 'get_rehearsals',
    description: 'Rehearsal history of a deck as MEASURED by MDP — presenter-tool stopwatch runs (source "presenter": seconds per slide while the timer ran, summed over revisits), TTS dry runs of the @script text (source "tts"), and narrations measured for the time estimates (source "autoplay" / "video": the narrated auto-play or a narrated video with "Update the time estimates" — their times are the current estimates of those scripts). Each run keeps the PLANNED budget of every slide at that time, so per slide you get planned vs actual vs `diffSec`, plus totals and whether the run reached the last slide. The CURRENT plan (from @time / @script) is returned alongside so you can rebalance: move `<!-- @time … -->` budgets toward what the speaker actually needs (set_time / batch_set_slides), and shorten or lengthen the `@script` of slides that consistently over/under-run. Newest runs first; nothing recorded → empty `runs`.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), last: num('How many recent runs to return (default 3, max 20)') }),
  },
  {
    name: 'search_decks',
    description: 'Search all decks in the workspace for SLIDES: each slide\'s heading and visible text, plus the deck title/subtitle — never speaker notes or scripts. Terms are AND-ed (a term may be met by the deck title). Returns decks best first, each with its matching slides (1-based `slide`, `heading`, `snippet`; at most 8 — `slideCount` is the total). Use to find past slides or decks to reuse/imitate.',
    inputSchema: S({ query: str('Search terms, whitespace-separated, all required (case-insensitive)') }, ['query']),
  },
  {
    name: 'patch_deck',
    description: 'Token-efficient partial edit: replace exact text fragments in a deck. ROUND-TRIP SAVER: pass `edits` = [{old_str, new_str, all?}, …] to apply MANY independent fixes in ONE call (atomic — any non-matching old_str aborts the whole batch before anything is written). Each old_str must match exactly once (or all:true). The single old_str/new_str form still works. verify:true adds validate+lint+measure to the response. Prefer this over write_deck for small changes.',
    inputSchema: S({ path: str('Deck path'), edits: { type: 'array', description: 'Batch of fixes applied atomically in order', items: { type: 'object', properties: { old_str: { type: 'string', description: 'Exact existing text' }, new_str: { type: 'string', description: 'Replacement text' }, all: { type: 'boolean', description: 'Replace all occurrences of this old_str' } }, required: ['old_str', 'new_str'] } }, old_str: str('Exact existing text (single-edit form)'), new_str: str('Replacement text (single-edit form)'), all: { type: 'boolean', description: 'Replace all occurrences (single-edit form)' }, verify: { type: 'boolean', description: 'Also run check_deck (validate+lint+measure) and include `verification` in the response' } }, ['path']),
  },
  {
    name: 'edit_slides',
    description: 'Slide-level structure edits: op="insert" adds a slide after position `after` (0 = right after the meta page); op="delete" removes slide `slide`; op="move" moves slide `slide` to position `to`. Slide numbers are 1-based.',
    inputSchema: S({ path: str('Deck path'), op: { type: 'string', enum: ['insert', 'delete', 'move'], description: 'Operation' }, content: str('Slide markdown (insert only, no --- separators)'), after: num('insert: insert after this slide (0..N)'), slide: num('delete/move: target slide (1..N)'), to: num('move: new position (1..N)') }, ['path', 'op']),
  },
  {
    name: 'list_images',
    description: 'The image aliases available to a deck: the image library (cascading .mdp scope) and, as deckImages, the deck\'s own <!-- @image alias --> definitions — in that deck an own definition wins over a library image of the same alias (overriddenByDeck), and of two own definitions the first is used. Each: alias, description, tags, kind and (for files) path. Reference an image in slides as ![alt](@alias). Use read_image to actually SEE one. With no `deck` and none open, lists the workspace-root library.',
    inputSchema: S({ deck: str('Deck path whose .mdp scope to use (default: the active deck, else the workspace root)') }),
  },
  {
    name: 'read_image',
    description: 'View an image (returned as an image block): by `alias`, resolved as the given deck\'s slides resolve it (its own @image definition first, then its .mdp image library), or any workspace image file by `path`. Use to write accurate captions/alt text or judge whether a figure fits a slide.',
    inputSchema: S({ alias: str('Image alias'), deck: str('Deck whose definitions and .mdp scope resolve the alias (default: the active deck, else root)'), path: str('Workspace-relative image path (alternative to alias)'), maxWidth: num('Downscale to this width (default 800)') }),
  },
  {
    name: 'validate_deck',
    description: 'FAST deterministic lint BEFORE visual checks: unknown module/directive names, disabled modules, unknown @theme / transition / build effect names, unknown or missing-required module parameters, unbalanced <!-- @end --> per slide, and image aliases (![](@alias) defined nowhere; an alias defined twice in the deck). Pass `text` to validate candidate content WITHOUT writing it (dry run). For the full one-shot inspection (this + lint + measure) use check_deck.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), text: str('Candidate deck markdown to validate WITHOUT writing (dry run)') }),
  },
  {
    name: 'lint_deck',
    description: 'DESIGN & CONSISTENCY advisories for a deck (default: the active one) — complements validate_deck (syntax) and measure_slides (overflow). Flags: slides with no heading, too many bullets, text-heavy slides with no visual, sparse slides, images missing alt text, duplicate headings, mixed heading levels, and missing @title/@theme. Returns findings with severity (warn/info) and slide number (0 = deck-level). Use after drafting to tighten a deck; apply your judgment — not every finding needs a change.',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
  {
    name: 'list_templates',
    description: 'List deck templates (workspace .mdp/templates + built-ins). Starting from the user\'s template keeps new decks consistent with their conventions.',
    inputSchema: S({}),
  },
  {
    name: 'read_template',
    description: 'Read a deck template\'s markdown (use as the skeleton for a new deck).',
    inputSchema: S({ path: str('Template path from list_templates (workspace-relative or "builtin:...")') }, ['path']),
  },
  {
    name: 'read_theme',
    description: 'Read a slide theme\'s CSS (by name from list_themes). Use to keep any custom styling (@addstyle) consistent with the theme\'s variables, or as a reference before writing a new theme.',
    inputSchema: S({ name: str('Theme name'), deck: str('Deck path whose scope to use (default: the active deck)') }, ['name']),
  },
  {
    name: 'render_deck_overview',
    description: 'One contact-sheet image of ALL slides (grid of small thumbnails, numbered) — judge overall balance, consistency and pacing in a single image. Thumbnails are too small to read text — for readable checks of specific slides use render_slides. PASS `path` to target a deck explicitly (response echoes `deck`). Moderate token cost.',
    inputSchema: S({ path: str('Deck path (recommended; default: the active deck)'), thumbWidth: num('Thumbnail width in px (default 260, max 400)') }),
  },
  {
    name: 'check_deck',
    description: 'ONE-SHOT full inspection — validate (syntax/unknown modules/params/unbalanced @end, and the focus cues\' text-level notes) + lint (design advisories incl. script-step-mismatch and math-in-plain-field) + measure (overflow, issues only) in a single response, replacing 3 separate calls; `focus` (only when the deck has focus cues) checks every [[look]] / [[mark]] target on its slide as rendered when the cue acts — found, in one place, visible; `glossary` (only when the folder has glossaries and something to report) lists rubies that only repeat a glossary reading, glossary rows that are not read and terms read two ways; `skills` hands back the checklists of the folder\'s slide skills to review the deck against. The measure and the focus check see the @answer blocks as the DECK says (<!-- @answers … -->; shown by default) — what the class sees — whatever the editor\'s toggle shows; `answers` says which, with one note when the editor shows them otherwise. DRY RUN: pass `text` instead of `path` to check candidate content BEFORE writing it (validate+lint only; nothing touches the editor or disk).',
    inputSchema: S({ path: str('Deck path to inspect (default: the active deck)'), text: str('Candidate deck markdown to check WITHOUT writing (dry run; validate+lint only)') }),
  },
  {
    name: 'bootstrap',
    description: 'START HERE: one call returning everything an authoring session needs — the full slide spec (format + module/effect indexes + themes + cached style profile + the folder\'s SLIDE SKILLS, the author\'s guides, and its GLOSSARIES\' terms, the narrator\'s readings) plus the workspace\'s deck list, templates and image aliases. Replaces the get_slide_spec + list_decks + list_templates + list_images opening sequence. Then: get_skill for the skills that fit the task; get_module_spec for the modules you pick; write with verify:true; check visually with render_slides.',
    inputSchema: S({ deck: str('Deck path whose .mdp scope to use for templates/images (default: the active deck)') }),
  },
  {
    name: 'get_asset_templates',
    description: 'How to AUTHOR a workspace asset. Call with a `kind` (module | effect | theme | snippet | skill | glossary) to get: its reference TEMPLATE, a detailed authoring GUIDE (schema, the render/CSS/script contract and pitfalls, the design tokens / file format — for a skill: how to write a slide guide an AI follows reliably; for a glossary: its table, how terms match, what belongs in one), and the list of ones that ALREADY EXIST in the workspace (so you imitate conventions and avoid duplicates). Omit `kind` for a guide overview of all kinds. Read this before write_asset.',
    inputSchema: S({ kind: { type: 'string', enum: ['module', 'effect', 'theme', 'snippet', 'skill', 'glossary'], description: 'Asset kind to get the template + guide + existing list for. Omit for an overview of all kinds.' } }),
  },
  {
    name: 'list_snippets',
    description: 'List the insertable text snippets available for a deck (built-ins + the deck\'s .mdp chain), grouped by category with each item\'s label. Use it to see what exists before adding more with write_asset (kind: "snippet").',
    inputSchema: S({ deck: str('Deck path whose .mdp scope to use (default: the active deck)') }),
  },
  {
    name: 'write_asset',
    description: 'CREATE or update a workspace asset: kind "module" (.mdpmod.xml — reusable slide component; self-describe it for AIs via <aiSpec>), "effect" (.mdpfx.xml — transition/build animation), "theme" (.css — slide design-token overrides) or "snippet" (.json — insertable text snippets grouped by category). Saved under the workspace .mdp and registered live, without asking the person — EXCEPT a module or effect with a <script> (it runs inside MDP): then the desktop app asks the person first, unless they set Settings → MCP to allow it. A replaced file is backed up to .mdp/mcp-backups. Tell the user what a script you write does. Study get_asset_templates (with this kind) and an existing asset first (get_slide_spec / get_module_spec / read_module / read_theme / list_snippets). Slide skills and glossaries have their own tools (write_skill / patch_skill / delete_skill, write_glossary / patch_glossary / delete_glossary).',
    inputSchema: S({ kind: { type: 'string', enum: ['module', 'effect', 'theme', 'snippet'], description: 'Asset kind' }, name: str('Asset name (letters/digits/-/_)'), content: str('Full file content (XML for module/effect, CSS for theme, a JSON array of {category,items} for snippet)'), dir: str('Folder whose .mdp to write into (default: workspace root)') }, ['kind', 'name', 'content']),
  },
  {
    name: 'export_video',
    description: 'Queue a NARRATED VIDEO of a deck — the narrated auto-play: each slide\'s @script read aloud by the user\'s TTS voice, the slides following along, subtitles burned in — saved beside the deck as <deck>.mp4 (REPLACING an earlier one), optionally with <deck>.vtt. mode "exact" (default) records the REAL auto-play in a hidden window: module scripts, slide transitions, build effects and `[[emit…]]` cues exactly as they run; it takes as long as the show plus the narration synthesis. mode "fast" renders still pictures joined by cross-fades, much quicker than real time, but module scripts and transitions do not play. Needs the desktop app and a narrator that produces audio (VOICEVOX or a TTS server, set in MDP — not Web Speech); hidden slides are left out unless includeHidden. A deck in a folder reached through an SSH link cannot be exported this way (nothing can be written there) — the user exports it from MDP (Export → Narrated video) and picks where to save it. Returns a jobId at once; the job runs in the background, one at a time — poll get_video_jobs for its progress and output path. Tell the user a video is being made (it appears in MDP\'s video queue panel).',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      mode: { type: 'string', enum: ['exact', 'fast'], description: 'exact (default): record the real auto-play; fast: still pictures + cross-fades' },
      height: { type: 'number', enum: [720, 1080, 2160], description: 'Frame height in pixels (default 1080); the width follows the deck\'s aspect' },
      subtitles: { type: 'boolean', description: 'Burn the subtitles into the picture (default true)' },
      vtt: { type: 'boolean', description: 'Also save the subtitles as <deck>.vtt (default false)' },
      includeHidden: { type: 'boolean', description: 'Include hidden slides (default false)' },
      fade: { type: 'boolean', description: 'fast mode only: cross-fade picture changes (default true)' },
      updateTimes: { type: 'boolean', description: 'Measure how long each slide\'s narration takes and make it that slide\'s time estimate (kept per script in the deck\'s rehearsal history; get_deck_outline shows it as measuredSec). Default false. Fast mode leaves out slides that wait for a module ([[emit-wait]] / [[wait]]).' },
    }),
  },
  {
    name: 'export_pdf',
    description: 'Export a deck to PDF — the Export menu\'s PDF: one page per slide, as printed (@pdfhide content left out, @pdfonly content printed) — saved BESIDE the deck as <deck>.pdf (or `name`), replacing an earlier one (backed up to .mdp/mcp-backups first). `answers`: "hide" makes the HANDOUT of a quiz / exercise deck — every @answer block left as a blank of its own size (default name <deck>-handout.pdf); "show" the instructor\'s copy; omitted = as the deck says (`<!-- @answers … -->`). The editor\'s own show/hide choice is put back afterwards, and `answersAfter` (read back from the editor) says so. A handout is read back: the words of every answer are looked for in the PDF\'s text (`answersChecked` {slides, pieces}); any found → `answerLeaks` [{slide, text}] and a warning (formulas are not compared, nor words the slides show anyway). Desktop app only; the deck is opened in the editor while it prints — after its modules and effects have finished loading, so their styles are in the PDF. Check the PDF with inspect_pdf (pages, paper size, a picture of the pages).',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), answers: { type: 'string', enum: ['show', 'hide'], description: 'Show or hide the @answer blocks (hide = a handout)' }, name: str('File name to save beside the deck (ends in .pdf)') }),
  },
  {
    name: 'export_pptx',
    description: 'Export a deck to PowerPoint (.pptx) — the Export menu\'s — saved BESIDE the deck as <deck>.pptx (or `name`), replacing an earlier one (backed up to .mdp/mcp-backups first). Each slide is one full-bleed picture, exactly as MDP shows it (math, charts, modules, the theme), and its @script goes into the slide\'s NOTES for the presenter: the markers dropped, each ruby as its word, formulas written out in Unicode with their readings in brackets (the @note is not included). Desktop app only; the deck is opened in the editor while it renders (one slide at a time — a long deck takes a while).',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), name: str('File name to save beside the deck (ends in .pptx)') }),
  },
  {
    name: 'get_video_jobs',
    description: 'The narrated-video export queue (cheap — poll it after export_video): per job its id, deck, mode, status (queued / running / done / failed / cancelled), stage (prepare = synthesizing the narration, record = recording the exact auto-play, render = fast rendering, finish = closing the file), progress (done/total narration lines or stretches), video seconds so far, and when done the output path(s) — or the error.',
    inputSchema: S({}),
  },
  {
    name: 'cancel_video',
    description: 'Cancel a queued or running narrated-video export (jobId from export_video / get_video_jobs), or every queued and running one with all:true. A cancelled job leaves no half-written file; an earlier finished video of the same deck stays.',
    inputSchema: S({ jobId: str('The job to cancel'), all: { type: 'boolean', description: 'Cancel every queued and running job' } }),
  },
  // ---- workspace files: everything around a deck, without touching the disk yourself (app/fileTools.cjs)
  {
    name: 'read_file',
    description: 'Read a TEXT file of the workspace (`.mdplink` folders included — a deck folder on the NAS reads like a local one): a lesson plan (授業計画.md), notes, a CSV, a figure\'s script, an .svg, a skill\'s reference file … `offset` (1-based line) and `limit` (lines) read a part; the answer gives `lines` (the total), `from`/`to`, size, mtime, and whether the file has a BOM or CRLF line endings (patch_file / write_file keep them). Use read_deck for a deck (the editor\'s text, slide by slide), get_rehearsals / get_review / get_flow for MDP\'s own records, read_image for a picture, inspect_pdf for a PDF. Paths are workspace-relative, as MDP\'s file tree shows them.',
    inputSchema: S({ path: str('Workspace-relative path, e.g. "KJNAS.mdplink/@personal/kojima/lectures/ビッグデータ解析/授業計画.md"'), offset: num('First line to read (1-based; default 1)'), limit: num('How many lines (default: to the end)') }, ['path']),
  },
  {
    name: 'write_file',
    description: 'Create or replace a TEXT file of the workspace (Markdown, txt, json, csv, py, tex, yaml, svg …) with `content`. A replaced file keeps its BOM and line endings and is backed up to .mdp/mcp-backups first; a JSON file must parse, and a skill / glossary / persona file must keep a frontmatter its reader reads right (else nothing is written). Written at once, without asking the person. If MDP has the file open WITH unsaved edits, nothing is written (the person may be editing it) unless force: true; an open tab without edits reloads. Not for decks (write_deck / patch_deck) nor for MDP\'s own files (links, settings, reviews, rehearsals, backups, modules and effects — write_asset). For a few changes use patch_file.',
    inputSchema: S({ path: str('Workspace-relative path'), content: str('The whole text'), force: { type: 'boolean', description: 'Write even though MDP has the file open with unsaved edits' } }, ['path', 'content']),
  },
  {
    name: 'patch_file',
    description: 'Edit a TEXT file of the workspace by exact replacements — `edits` = [{old_str, new_str, all?}] (old / new also accepted), applied atomically in order like patch_deck: each old_str must match exactly once (or all: true), else NOTHING is written; the replacement is taken literally ($ is not special). The file keeps its BOM and line endings; the previous version is backed up to .mdp/mcp-backups. Written at once, without asking the person (the checks and the open-tab rule of write_file apply). Several files at once: patch_files.',
    inputSchema: S({ path: str('Workspace-relative path'), edits: { type: 'array', description: 'Exact-text replacements, applied atomically in order', items: { type: 'object', properties: { old_str: str('Exact existing text'), new_str: str('Replacement text ("" deletes it)'), all: { type: 'boolean', description: 'Replace every occurrence' } }, required: ['old_str', 'new_str'] } }, force: { type: 'boolean', description: 'Write even though MDP has the file open with unsaved edits' } }, ['path', 'edits']),
  },
  {
    name: 'patch_files',
    description: 'Change SEVERAL text files in ONE step — e.g. three skills, a flow and the lesson plan after reviewing them together: `files` = [{path, edits} | {path, content}] (edits as in patch_file; content creates or replaces a file). Every edit must match and every result pass its check before ANYTHING is written; if writing one fails, the ones already written are put back. Each file keeps its BOM and line endings and is backed up to .mdp/mcp-backups. A skill\'s SKILL.md, a glossary, a persona and a flow file may be among them (their checks apply; MDP reloads them). Not for decks (patch_deck).',
    inputSchema: S({ files: { type: 'array', description: 'The files and their changes (max 50)', items: { type: 'object', properties: { path: str('Workspace-relative path'), edits: { type: 'array', items: { type: 'object', properties: { old_str: str('Exact existing text'), new_str: str('Replacement text'), all: { type: 'boolean' } }, required: ['old_str', 'new_str'] } }, content: str('The whole text (instead of edits)') }, required: ['path'] } }, force: { type: 'boolean', description: 'Write even though MDP has some of the files open with unsaved edits' } }, ['files']),
  },
  {
    name: 'put_file',
    description: 'Put a FIGURE, a PDF, a zip, an Office file or a recording into the workspace (svg png jpg gif webp bmp ico avif, pdf, zip, xlsx docx pptx — an exercise workbook, a handout —, mp4 m4v mov webm mp3 wav m4a ogg opus; text files too) — e.g. a chart your Python script wrote: `from` = its absolute path on this computer (a file in the temp folder, where your scratch files are, or in the workspace; desktop app), or `base64` = the bytes (≤ 14 MB), or `copy` = another workspace file (e.g. a backup to put back). The bytes must be what the name says (checked). Replacing a file keeps the old one in .mdp/mcp-backups. Re-using a figure\'s NAME is fine: the open deck and every render draw the new picture (MDP\'s inline-SVG cache for that path is dropped). Written at once, without asking the person.',
    inputSchema: S({ path: str('Workspace-relative destination, e.g. "…/ビッグデータ解析/figs/ci-box.svg"'), from: str('Absolute path of a file on this computer (temp folder or workspace)'), base64: str('The file\'s bytes, base64 (a data: URL prefix is accepted)'), copy: str('A workspace file to copy'), force: { type: 'boolean', description: 'Write even though MDP has the file open with unsaved edits' } }, ['path']),
  },
  {
    name: 'list_files',
    description: 'List a workspace folder: each entry\'s path, type (file / dir / link = a .mdplink folder link), size and mtime (ISO) — and `md5` on request (to check a figure was replaced, or two files are the same). `glob` filters by the path below `dir` ("*.svg", "figs/*.{svg,png}", "**/*.md" — ** goes into subfolders); `recursive` lists subfolders too (not through links; .git and .mdp/mcp-backups are skipped). Default: the workspace root, up to 1000 entries.',
    inputSchema: S({ dir: str('Workspace-relative folder (default: the workspace root), e.g. "KJNAS.mdplink/@personal/kojima/lectures/ビッグデータ解析/figs"'), glob: str('Filter, e.g. "*.svg" or "**/*.pdf"'), recursive: { type: 'boolean', description: 'Include subfolders (implied by a glob with / or **)' }, md5: { type: 'boolean', description: 'Add each file\'s md5 (up to 300 files)' }, limit: num('Max entries (default 1000, max 5000)') }),
  },
  {
    name: 'delete_file',
    description: 'Delete a file of the workspace — e.g. a figure no slide uses any more, or a draft deck. Nothing is lost: the file is MOVED to .mdp/mcp-backups/deleted/<time>/ first (the answer says where, and how to put it back: put_file {path, copy}; a deck through read_file + write_deck); an empty folder is simply removed. Done at once, without asking the person; refused for a file MDP has open with unsaved edits (unless force: true) and for MDP\'s own files (links, settings, reviews, rehearsals, backups, modules, effects).',
    inputSchema: S({ path: str('Workspace-relative path'), force: { type: 'boolean', description: 'Delete even though MDP has the file open with unsaved edits' } }, ['path']),
  },
  {
    name: 'inspect_pdf',
    description: 'Check a PDF of the workspace — e.g. right after export_pdf: its page count, each page\'s size in pt (and the distinct sizes: a deck\'s PDF has one per slide size, all alike), and a picture of the pages side by side, numbered with their sizes (drawn with MDP\'s pdf.js). `pages` = which (e.g. "1-4,10"; default all, the picture shows at most 40); `text: true` adds each page\'s text (to check that a handout\'s answers are blank, or nothing spilled onto an extra page); sheet: false = no picture.',
    inputSchema: S({ path: str('Workspace-relative path of the .pdf'), pages: str('Pages to look at, e.g. "1-4,10" (default: all)'), text: { type: 'boolean', description: 'Include each page\'s text' }, sheet: { type: 'boolean', description: 'The picture of the pages (default true)' }, width: num('Width of each page in the picture, px (default 220, 120–600)') }, ['path']),
  },
  // ---- the review: findings beside a deck, snapshots, the lecture's flow (app/reviewTools.cjs)
  {
    name: 'get_review',
    description: 'The REVIEW of a deck — findings kept beside it (`<deck>.review.json`): the person\'s own comments (made on MDP\'s preview; `by: "human"` — they come first), an AI reviewer\'s findings, the author\'s questions; each anchored to a slide (found again by its @id / heading after slides are added) and a place on it. Default: the open ones. In a review loop the AUTHOR reads them, fixes the slides and answers each with resolve_review; a REVIEWER reads them so as not to repeat itself and to check that earlier findings were really fixed. Also lists the deck\'s snapshots (snapshot_deck).',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), status: str('open (default) | all | resolved | declined | answered'), slide: num('Only this slide (1-based)') }),
  },
  {
    name: 'add_review',
    description: 'Add FINDINGS to a deck\'s review — what a reader would stumble on, each where it shows. Made for a REVIEWER reading the deck as its students would (it does not change the deck). Name the slide (1-based) and, when the point is narrower, `target` (a place as get_focus_targets names it: #name, item:"…", cell:"…", "words") and/or `quote` (the exact words). `aspect`: clarity (will THESE students understand it: a definition with no reason for it, an abstraction before any example, a calculation step left out, a symbol never defined, a slide that only states facts — no question, nothing to hold on to), uptake (read IN ORDER as a student who neither takes everything in at once nor keeps it: a word or symbol used here that they met once, slides or minutes ago, with no reminder; a surprising or hard-to-picture point stated once and built on at once — no prediction first, no example they can see whole, no time to think, no second meeting), accuracy, effect (does it serve the lesson\'s goal and the question it should answer), flow (the link from the slide before), style. `severity`: major (a student would lose the thread) / minor / nit. `text`: what is wrong FOR THE STUDENTS; `suggestion`: a concrete fix (a rewrite, an example, a figure, a question to the room). `kind: "question"` = something only the person can answer. One finding per problem, no praise. The person sees them on the slides (MDP\'s Review panel). Write formulas in TeX — \\(…\\), \\[…\\] — never as Unicode (σ², x̄), and use Markdown freely: the panel draws both as a slide does.',
    inputSchema: S({
      path: str('Deck path'),
      items: {
        type: 'array',
        description: 'The findings',
        items: {
          type: 'object',
          properties: {
            slide: num('Slide (1-based, as the tools number them)'),
            text: str('What is wrong, for the students'),
            suggestion: str('How to fix it'),
            aspect: str('clarity | uptake | accuracy | effect | flow | style | other'),
            severity: str('major | minor | nit'),
            kind: str('finding (default) | question | comment'),
            target: str('A place on the slide, as get_focus_targets names it'),
            quote: str('The exact words concerned'),
          },
          required: ['slide', 'text'],
        },
      },
      by: str('Who: "reviewer" (default), or a role such as "reviewer:struggling-student"'),
      round: num('The review round (1, 2, …)'),
    }, ['path', 'items']),
  },
  {
    name: 'resolve_review',
    description: 'Answer review items (ids from get_review): `status` resolved (fixed — say how in `reply`), declined (not changed — say why: misread, or the fix would hurt something else), answered (a question answered in `reply`), open (again). A `reply` alone adds to the item\'s thread. The person reads the replies in MDP; the reviewer\'s next round checks the resolved ones.',
    inputSchema: S({
      path: str('Deck path'),
      updates: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: str('Item id (get_review)'),
            status: str('resolved | declined | answered | open'),
            reply: str('What was done, or why not'),
            rule: { type: 'boolean', description: 'Mark (or unmark) it as a rule to keep' },
            decision: str('ONLY as the person decided (with by: "human"): fix | later | skip | "" (none). skip declines the item; clearing a skip opens it again'),
          },
          required: ['id'],
        },
      },
      by: str('Who answers: "author" (default); "human" when you record what the person said'),
    }, ['path', 'updates']),
  },
  {
    name: 'snapshot_deck',
    description: 'Keep the deck as it is NOW (the editor\'s text when open) as a snapshot — take one BEFORE revising a deck, so get_changes can show what the revision changed: a reviewer then reads only those slides, and the person sees them in MDP and can put a slide back. Kept under the workspace\'s .mdp/review-snapshots (the newest 20 per deck).',
    inputSchema: S({ path: str('Deck path'), label: str('A short label, e.g. "before round 1"'), by: str('Who takes it') }, ['path']),
  },
  {
    name: 'get_changes',
    description: 'What changed in a deck since a snapshot (default: the newest one on this computer; "first" = the oldest), slide by slide: changed (with a line diff), added, removed — slides matched by @id, then by their text, heading and order. A snapshot\'s text is kept on the computer that took it: one taken on another computer (get_review: `here: false`) cannot be compared here — take one with snapshot_deck. Use it to review ONLY the slides a revision touched, and to tell the person what a loop of revisions did.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), since: str('A snapshot id (get_review lists them), or "first"; default the newest on this computer'), diff: { type: 'boolean', description: 'Include each change\'s line diff (default true)' } }),
  },
  {
    name: 'get_flow',
    description: 'The deck\'s story as the old FLOW FILE text (kept for the skills and agents written for it): the story is IN the deck (@story / @step — get_story), and this gives it in the flow file\'s form — the sheet, then a `### n. #node` step per step of the route with "- スライド: slide a–b", "- 知識: #node", its side paths ("- 枝:") and "- 次:" — so a flow read the old way still works. A deck whose story is still in a retired `<deck>.flow.md` → that file\'s text, with how to move it in. No story → the template. `check`: the analysis (the story\'s findings).',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
  {
    name: 'write_flow',
    description: 'Write the deck\'s story in the old FLOW FILE form (kept for the skills and agents written for it): the text is turned into the deck\'s @story sheet and @step / @branch directives (every step of the flow → @step marks on the first slide it names — "- スライド: #id …" or "slide N" —, one per node its "- 知識:" names, else its title\'s words; its other fields go into the story sheet; a step naming no slide → a NEW slide for it; steps off the main line → @branch), REPLACING the deck\'s story; the deck is written like patch_deck (the editor\'s unsaved text when open). Or `edits` = [{old_str, new_str, all?}] on the text get_flow gives. Prefer get_story / patch_story: they edit the route step by step and keep every other line. Formulas in TeX \\(…\\), Markdown welcome.',
    inputSchema: S({ path: str('Deck path'), content: str('The whole flow text (Markdown)'), edits: { type: 'array', description: 'Exact-text replacements on get_flow\'s text instead of `content`, applied atomically in order', items: { type: 'object', properties: { old_str: str('Exact existing text'), new_str: str('Replacement text'), all: { type: 'boolean', description: 'Replace every occurrence' } }, required: ['old_str', 'new_str'] } } }, ['path']),
  },
  {
    name: 'get_story',
    description: 'The deck\'s STORY — written IN the deck: the KNOWLEDGE GRAPHS it routes through (`<!-- @knowledge x.kg.json -->` on the meta page; .kg.json files anywhere in the workspace — get_knowledge), the story SHEET (`<!-- @story: … -->`: the author\'s notes — the scene, the audience\'s questions, what should land), the TAGS (`<!-- @tag ゴール: #id -->`, 含める, おさらい, 既知 and kinds of the deck\'s own: what the deck does with each node — `tags`, `goals`, `assumed`), `earlier` (what the decks before this one in its folder — the lectures before — did with each node: what is known to this audience depends on it), the PLAN (`<!-- @plan … -->`: the deck\'s budget, each step\'s care / slides / minutes / extras — `plan`, a step\'s `plan`), the ROUTE = numbered STEPS (`<!-- @step: #id -->` on a slide: ONE node each — a graph node #id or the deck\'s own words —, numbered in the deck\'s order, running to the next step; dashed SIDE PATHS off a step), BRANCHES (slides off the route: backup, appendix), the slides on no step, and the ANALYSIS (ids no graph has, goals never reached, slides before the first step, a node twice in a row, a deck still in the old @beat form…). The person sees the same map and findings in the Story panel. A deck whose story is still in a retired flow file → `legacyFlow` and how to move it in. Returns the notation. `flow` = where the deck stands on the stages of making it — knowledge graph (then the knowledge check) → tags (then the tag check) → route = the story (then the story check, without the slides) → slide plan (then the plan check) → slides made step by step (then the slide check: do they carry the story) → trial and error (persona checks, strategies); a deck without a route (its @plan says 道筋なし) skips route and plan — with `next` and what to do there; `checks` = the newest knowledge, tag, story, plan and slide check in a few numbers; `knowledgeChanges` = what changed in a graph read through a git link (read only here, changed in its repository) since the deck last saw it — the nodes the story names that were removed, renamed, rewritten, moved to another level or got relations added or taken away (confirm_knowledge_changes takes them as seen).',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
  {
    name: 'patch_story',
    description: 'Edit the deck\'s story by OPERATIONS (in order, all or nothing), written into the deck like patch_deck (the editor\'s unsaved text when the deck is open — save_deck writes it —, else the file, its previous version in .mdp/mcp-backups); only the directives an operation touches change: addStep {entry, sidePaths?:[{path:[entries], label?} or "#a → #b（label）"], after?: step | null (a NEW slide after that step\'s slides; null = before the first step), sameSlide? (on that step\'s slide, right after it), slide?: N (on that slide, after its marks)} — none of after / slide = a new slide at the end; setStep {step, entry?, sidePaths?}; removeStep {step}; moveStep {step, after: step | null} (alone on its first slide: its slides move too; sharing a slide: only its mark); setStepSlide {step, slide}; setStepSlides {step, slides: [markdown, …]} (the step\'s slides written anew, one text per slide — no `---`, no story marks; the step\'s mark stays on the first: how slides are made step by step after the route is drawn); addSidePath {step, path:[entries], label?} / removeSidePath {step, index}; addBranch {title, from?: step, purpose?, knowledge?, slide?|after?: step} / setBranch / removeBranch {id}; setSheet {text}; setSheetField {field: goal|assumed, entries} (= the tags ゴール / 既知); the TAGS: tag {kind: ゴール | 含める | おさらい | 既知 (goal | include | review | known) or a word of the deck\'s own, node | entries, note?, replace? (out of the kinds this one excludes: 含める / おさらい / 既知 exclude one another, ゴール goes with 含める only — a node moved so keeps its note unless one is given), meaning?}, untag {node, kind?}, setTags {kind, entries}, defineTag {kind, meaning?, rename?}, removeTagKind {kind}, routeToTags (every graph node the route visits that no tag names → 含める); the PLAN: setPlan {step, depth?: 軽く | ふつう | 丁寧 (light | normal | careful), slides? (in all; 0 = it shares a slide), minutes?, note?, extras?: ["演習: …（2 分）" | {label, text, minutes}]} (null clears a field), setDeckPlan {minutes?, slides?, note?, route?: false = 道筋なし, the deck has no route}, realizePlan {steps?} (empty slides after each step\'s slides up to its plan — none taken away); setKnowledgeFiles {paths}; renameRef {from, to}; promote {name, to}; convertBeats (the old @beat form → steps: one @step per node where each beat was, the beats\' fields into the sheet; the step operations refuse a deck still in that form); importFlow {replace?} (the retired `<deck>.flow.md` → steps; the file goes to .mdp/mcp-backups once the deck on disk has the story; tags and plans stay); clearStory (tags and plans too). A step is named by its number (as the deck is now), its key ("#id", "#id~2" = the 2nd visit of #id, "local:words") or its node. An entry = "#id" (a graph node), "#id（note）" or the deck\'s own words. Every other value (a title, a label…) is text: an object there is refused. `retireFlow: true` (no ops) = move a flow file already taken in out of the way after save_deck. Returns the steps (with their tags and plans), the tags, the plan\'s totals, `created` keys, a `report` (routeToTags, realizePlan) and the analysis\'s errors and warnings.',
    inputSchema: S({ path: str('Deck path'), ops: { type: 'array', description: 'Edit operations, e.g. [{"op":"setKnowledgeFiles","paths":["../stat.kg.json"]}, {"op":"tag","kind":"ゴール","node":"#ttest"}, {"op":"tag","kind":"既知","entries":["#mean（前回の授業）"]}, {"op":"addStep","entry":"#se","slide":3}, {"op":"setPlan","step":"#se","depth":"丁寧","slides":3,"minutes":8,"extras":["演習: 標準誤差を手で計算する（2 分）"]}]', items: { type: 'object' } }, retireFlow: { type: 'boolean', description: 'Move the deck\'s retired flow file into .mdp/mcp-backups (after its story is saved in the deck)' } }, ['path']),
  },
  {
    name: 'analyze_story',
    description: 'Only the analysis of the deck\'s story (get_story has it too): `summary` (steps, branches, slides on steps, graphs, nodes visited, the deck\'s own entries, goals reached, counts), `findings` (level error / warn / info, the steps, nodes and slides each is about), the route as its numbered nodes and the slides on no step. Use it after patch_story or a revision of the slides, and tell the person what it says in their words.',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
  {
    name: 'start_story_check',
    description: 'Start a STORY CHECK (step ② of making a deck, after the route is drawn): an AI walks the deck\'s story AS ITS AUDIENCE, step by step, WITHOUT the slides — the sheet\'s goals, what it assumes known and the questions it names, each step\'s node after the one before (does it follow? is what it needs, by the graphs\' relations, visited before or known?) — and records per step sound (it holds) / weak (it holds, but the audience will stumble) / broken (the chain breaks here: a node that needs what comes later, a jump) with the issues and a suggestion; the sheet too (does the route reach its goals? is what it assumes known really known by this audience?). Creates the run (in the deck\'s records; the person sees the verdicts on the Story panel\'s steps) and returns its id, the steps to judge and the procedure. Then record_story_check as you go. Read the story with get_story, not the slides; do not change the deck during the check.',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      steps: { description: 'Only these steps: numbers, keys, "2-5" (default: all; the others keep the last check\'s verdict when the route around them did not change)' },
      onlyChanged: { type: 'boolean', description: 'Judge only the steps changed since the last story check (a step\'s neighbours count: the chain runs through them); the others keep its verdicts' },
      job: str('The AI job this check belongs to (its id), when it is one'),
      lang: str('ja | en: the language of what you record (default: the deck\'s)'),
    }),
  },
  {
    name: 'record_story_check',
    description: 'Record results of a story check (start_story_check): `steps` = [{step (number or key), verdict: "sound" | "weak" | "broken", line (ONE short sentence, the gist — about 40 full-width characters), issues: ["prerequisite: #se comes before #var", …] (each starting with its aspect: chain, prerequisite, knowledge, order, side), suggestion (what to change in the story; Markdown, formulas as \\(…\\))}]; `sheet` = {verdict, line, issues (aspects goal, assumed, question, conclusion, punchline, scene), suggestion}; a step recorded again replaces its record. End with overall {line, retelling: the story in three sentences as the audience would retell it} and done: true. Returns what is still to record.',
    inputSchema: S({
      path: str('Deck path'),
      run: str('The story check\'s run id'),
      steps: { type: 'array', items: { type: 'object' }, description: 'One entry per step (see the description)' },
      sheet: { type: 'object', description: '{verdict, line, issues, suggestion}: the story sheet' },
      overall: { type: 'object', description: '{line: one sentence on the story as a whole, retelling: three sentences}' },
      done: { type: 'boolean', description: 'The check has finished' },
    }, ['path', 'run']),
  },
  {
    name: 'get_story_checks',
    description: 'A deck\'s story checks: without `run`, the runs (newest first) and the newest in a few numbers with the sheet\'s verdict and the steps that do not hold (verdict, line, issues, suggestion — steps numbered as the story is now; stale = the story changed since, `changedSteps` / `unchecked` = what that check does not cover now); with `run`, every record of that run.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), run: str('One run (its id)') }),
  },
  {
    name: 'start_tag_check',
    description: 'Start a TAG CHECK (after the tags, before the route): are the deck\'s TAGS right for its audience? An AI reads them — ゴール, 含める, おさらい, 既知 and the deck\'s own kinds — against the audience personas, the knowledge graphs (what the goals need, by the relations\' words) and the decks before this one (get_story → `earlier`: what the lectures before taught or assumed — what is known to this audience depends on it), and records per tagged node right / doubtful / wrong (with the kind it should have) and the nodes the goals need that no tag names (`missing`). Creates the run (in the deck\'s records; the person sees it on the Story map) and returns its id, the nodes to judge and the procedure. Then record_tag_check as you go. Do not change the deck during the check.',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      nodes: { description: 'Only these tagged nodes: numbers (as listed), #ids, "2-5" (default: all; the others keep the last check\'s verdict when their tags and the goals did not change)' },
      onlyChanged: { type: 'boolean', description: 'Judge only the nodes whose tags (or the goals) changed since the last tag check; the others keep its verdicts' },
      job: str('The AI job this check belongs to (its id), when it is one'),
      lang: str('ja | en: the language of what you record (default: the deck\'s)'),
    }),
  },
  {
    name: 'record_tag_check',
    description: 'Record results of a tag check (start_tag_check): `nodes` = [{node (#id or its number), verdict: "right" | "doubtful" | "wrong", line (ONE short sentence, the gist — about 40 full-width characters), issues: ["earlier: 第3回 taught it — おさらい", …] (each starting with its aspect: audience, earlier, goal, scope, kind), kind (the kind it should have, when not this one), suggestion (Markdown, formulas as \\(…\\))}]; `missing` = [{node: "#id", kind: "含める" | "おさらい" | "既知" | …, why}] — the nodes the goals need that no tag names; a node recorded again replaces its record. End with overall {line, summary} and done: true. Returns what is still to record.',
    inputSchema: S({
      path: str('Deck path'),
      run: str('The tag check\'s run id'),
      nodes: { type: 'array', items: { type: 'object' }, description: 'One entry per tagged node (see the description)' },
      missing: { type: 'array', items: { type: 'object' }, description: '[{node, kind, why}]: nodes to tag' },
      overall: { type: 'object', description: '{line: one sentence on the tags as a whole, summary: what to change first}' },
      done: { type: 'boolean', description: 'The check has finished' },
    }, ['path', 'run']),
  },
  {
    name: 'get_tag_checks',
    description: 'A deck\'s tag checks: without `run`, the runs (newest first) and the newest in a few numbers with the tags that do not hold (verdict, line, kind, issues, suggestion) and the missing nodes (stale = a tag changed since; `changedNodes` / `unchecked` = what that check does not cover now); with `run`, every record of that run.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), run: str('One run (its id)') }),
  },
  {
    name: 'start_plan_check',
    description: 'Start a PLAN CHECK (after the route, before the slides): does the deck\'s SLIDE PLAN fit its audience and its time? Each step\'s plan (@plan after its @step: how carefully — 軽く / ふつう / 丁寧 —, how many slides, minutes, what is added: 演習, 補足, 小テスト, 予想 …; a step without one takes the depth its tags suggest) is judged against the audience personas, the folder\'s paradigms (what each depth means there, how long a point takes) and the deck\'s budget (the meta page\'s @plan), and recorded as fits / more / less / rethink with a `proposal` — a plan patch_story setPlan writes as it is; the budget as fits / over / under. Creates the run (in the deck\'s records; the person sees it in the Slide Plan panel) and returns its id, the steps with their plans and the procedure. Then record_plan_check as you go. Do not change the deck during the check.',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      steps: { description: 'Only these steps: numbers, keys, "2-5" (default: all; the others keep the last check\'s verdict when their plan, node and tags did not change)' },
      onlyChanged: { type: 'boolean', description: 'Judge only the steps whose plan changed since the last plan check; the others keep its verdicts' },
      job: str('The AI job this check belongs to (its id), when it is one'),
      lang: str('ja | en: the language of what you record (default: the deck\'s)'),
    }),
  },
  {
    name: 'record_plan_check',
    description: 'Record results of a plan check (start_plan_check): `steps` = [{step (number or key), verdict: "fits" | "more" | "less" | "rethink", line (ONE short sentence, the gist — about 40 full-width characters), issues: ["depth: a goal given 軽く", …] (each starting with its aspect: depth, slides, time, extras, order), proposal: {depth, slides, minutes, extras: [{label, text, minutes}]} (the plan to write instead), suggestion (Markdown, formulas as \\(…\\))}]; `budget` = {verdict: "fits" | "over" | "under", line, suggestion}; a step recorded again replaces its record. End with overall {line, minutes: the total you expect} and done: true. Returns what is still to record.',
    inputSchema: S({
      path: str('Deck path'),
      run: str('The plan check\'s run id'),
      steps: { type: 'array', items: { type: 'object' }, description: 'One entry per step (see the description)' },
      budget: { type: 'object', description: '{verdict, line, suggestion}: the deck\'s budget' },
      overall: { type: 'object', description: '{line: one sentence on the plan as a whole, minutes}' },
      done: { type: 'boolean', description: 'The check has finished' },
    }, ['path', 'run']),
  },
  {
    name: 'get_plan_checks',
    description: 'A deck\'s plan checks: without `run`, the runs (newest first) and the newest in a few numbers with the budget\'s verdict and the steps whose plan does not fit (verdict, line, issues, proposal, suggestion — steps numbered as the deck is now; stale = the plan changed since); with `run`, every record of that run.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), run: str('One run (its id)') }),
  },
  {
    name: 'start_slide_check',
    description: 'Start a SLIDE CHECK (after the slides are made): do the deck\'s slides carry its story? For each step of the route (get_story), its slides are read against its node (what the knowledge graph says it is), the step before it (does the audience see why this comes next?), its plan and its node\'s tags (the care, the count, the extras planned) and what the story sheet says about that point (the question, what should land), and recorded as met / partly / unmet with what is missing, what the slides do that the route does not say (drift) and what to change. A deck without a route (its @plan says 道筋なし, or no @step) is checked per TAGGED NODE instead: does the whole deck treat each node as it is tagged (a goal reached, a 含める node taught, an おさらい node recalled, a 既知 node used without explaining it)? Creates the run (kept in the deck\'s records; the person sees the verdicts on the Story panel\'s steps) and returns its id, the steps to read (from … to slides; a step with no slides yet is recorded as unmet by MDP) and the procedure. Then read and record_slide_check as you go. Do not change the deck during the check.',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      steps: { description: 'Only these steps: numbers, keys, "2-5" (default: all; the others keep the last check\'s verdict when their slides did not change)' },
      onlyChanged: { type: 'boolean', description: 'Read only the steps whose slides changed since the last slide check (the others keep its verdicts)' },
      job: str('The AI job this check belongs to (its id), when it is one'),
      lang: str('ja | en: the language of what you record (default: the deck\'s)'),
    }),
  },
  {
    name: 'record_slide_check',
    description: 'Record results of a slide check (start_slide_check): `steps` = [{step (number or key) — or node (#id) in a deck without a route, with slides: [the slides where it is treated] —, verdict: "met" | "partly" | "unmet", line (ONE short sentence, the gist — about 40 full-width characters), missing: ["knowledge: …", "transition: …", "question: …", "insight: …", "plan: …"], drift: ["what the slides do that the route does not say"], suggestion (what to change — the slides, the plan or the route; Markdown, formulas as \\(…\\))}]; a step recorded again replaces its record. End with overall {line} and done: true. Returns what is still to record.',
    inputSchema: S({
      path: str('Deck path'),
      run: str('The slide check\'s run id'),
      steps: { type: 'array', items: { type: 'object' }, description: 'One entry per step (see the description)' },
      overall: { type: 'object', description: '{line: one sentence on how well the slides carry the story}' },
      done: { type: 'boolean', description: 'The check has finished' },
    }, ['path', 'run']),
  },
  {
    name: 'get_slide_checks',
    description: 'A deck\'s slide checks: without `run`, the runs (newest first) and the newest in a few numbers with the steps it found short (verdict, line, missing, drift, suggestion — steps and slides as the deck is now; stale = the deck changed since, `changedSteps` / `unchecked` = what that check does not cover now); with `run`, every record of that run.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), run: str('One run (its id)') }),
  },
  {
    name: 'get_knowledge',
    description: 'A KNOWLEDGE GRAPH — a `.kg.json` file anywhere in the workspace, or in a git repository read through a git link (read only) — in KJPortal\'s format (JSON Graph Format, one canonical layout): what a field knows, shared by the decks that route through it. Nodes (id, label, kind — free words —, level — 1 the main roads, larger = more detail —, group = the node whose frame it is drawn in, summary, content = the material in Markdown + TeX, sources, urls = its pages (a Wiki page, a document: an https:// URL, wiki:page, repo:namespace/name/path or [name](any of them)), origin 既存 / 独自, tags, style = its look where it differs, aliases = ids it had before) and relations named in free words (MDP reads no meaning into them), each with an arrow\'s look (line, head) and its origin, tags and note; `relations` = the names the graph uses with their usual arrow (name a new relation from them); `analysis` = the format\'s check of the file (the same words KJPortal shows). `path` = one graph (`content: true` = every node\'s whole content); `deck` instead = the graphs that deck names. Find graphs with list_files {glob: "**/*.kg.json"}.',
    inputSchema: S({ path: str('A .kg.json file (workspace-relative)'), deck: str('Instead of path: the deck whose graphs to list (default: the active deck)'), content: { type: 'boolean', description: 'Every node\'s whole content (default: the first 160 characters)' } }),
  },
  {
    name: 'patch_knowledge',
    description: 'Edit a knowledge graph by OPERATIONS — KJPortal\'s kg_edit operations, in order, all or nothing; written in the canonical layout (the portal\'s bytes; a file in MDP 1.6\'s form is rewritten so once), unknown fields kept, the previous version in .mdp/mcp-backups: addNode {label, id?, kind?, level?, group?, summary?, content?, sources?, urls?, origin?, tags?, style?, links?: [{from | to, relation, line?, head?}], x?, y?}; setNode {id, label?, kind?, level?, group?, summary?, content?, sources?, urls?, origin?, tags?, style?, aliases?}; renameId {id, newId} (relations and views follow; the old id stays in aliases, so decks still find it); removeNode {id} (its relations go); addLink {source, target, relation, line?, head?, origin?, tags?, note?} / setLink {source, target, relation?, newRelation?, newSource?, newTarget?, line?, head?, origin?, tags?, note?} / removeLink {source, target, relation?} (addEdge / setEdge / removeEdge too); moveNodes {positions: {id: [x, y]}}; setView {name?, settings?, positions?}; setGraph {label?, description?, lang?}. `line` = solid | dashed | dotted | thick, `head` = end | both | none (the look only); `origin` = 既存 | 独自. `group` = the id of the node whose FRAME this one is drawn in (an upper node around its finer ones; empty or null = in no frame; never itself or a node it holds). `style` = the node\'s look, {color?: red | orange | yellow | green | teal | blue | purple | pink | gray, shape?: box | round | ellipse | hexagon, border?: solid | dashed | dotted | thick} — the fields given are laid over the node\'s look, an empty value or null resets one (style: null = the default look). Positions (x, y, moveNodes, setView) are the nodes\' CENTRES. `content`, `sources` and `urls` = text or a list of lines; `urls` = the node\'s pages, each an https:// URL, wiki:<page> or repo:<namespace>/<name>/<path> (pages of the service the graph is kept on — KJPortal\'s), or [name](any of them) — another form refuses the op; every other value is text (an object is refused). `create: true` makes a missing file (`label`, `lang` for it). A graph read through a git link is read only (refused: change it in a clone of its repository, then the person commits and pushes it). Put a graph where the decks that share it can reach it (a course folder, a research topic\'s folder); a deck names it with patch_story setKnowledgeFiles. Returns the ids made, renames, warnings (a relation without a name, a name that looks like a variant of one the graph has) and the graph\'s check.',
    inputSchema: S({ path: str('The .kg.json file (workspace-relative)'), ops: { type: 'array', description: 'Edit operations, e.g. [{"op":"addNode","label":"標準誤差","kind":"定義","summary":"…"}, {"op":"addEdge","source":"var","target":"se","relation":"前提"}]', items: { type: 'object' } }, create: { type: 'boolean', description: 'Make the file when it does not exist' }, label: str('A new graph\'s title'), lang: str('A new graph\'s language (ja, en…)'), expect: str('The text the file must still have (else nothing is written: a conflict)') }, ['path']),
  },
  {
    name: 'start_knowledge_check',
    description: 'Start a KNOWLEDGE CHECK (step ① of making a deck, after the graph is built up): an AI reads a knowledge graph whole and records what is wrong or missing — content that is wrong or unclear, knowledge the deck\'s goals need that the graph lacks, relations that are wrong or missing (what must be understood first, above all), nodes too coarse or too fine, twins, missing sources, notation that differs between nodes —, each finding with the nodes or the link it is about, a severity and, where graph operations can fix it, those operations (`ops`, as patch_knowledge takes them) for the person to apply with one click in the Story panel. `path` = one graph (.kg.json), or a deck (default: the active deck) = one run for each graph it names (its goals and story are the context). The run lives IN the graph file (the newest 4 kept; every deck of that graph sees it) — except for a graph kept in git (read through a git link, or in a clone with .git): a check is not knowledge and never goes into a repository, so MDP keeps its runs in the `.mdp` of the nearest folder outside the repository (`.mdp/kg-checks/…`, `checksAt`). A graph read through a git link is read only here: its findings are recorded with their ops as usual, but cannot be applied — the person makes the change in a clone and pushes it. Returns the run ids, the procedure and the graphs\' sizes; then get_knowledge {path, content: true} and record_knowledge_check as you go. Do not change the graph during the check.',
    inputSchema: S({
      path: str('A .kg.json, or a deck (default: the active deck) — then each graph it names'),
      job: str('The AI job this check belongs to (its id), when it is one'),
      lang: str('ja | en: the language of what you record (default: the graph\'s)'),
    }),
  },
  {
    name: 'record_knowledge_check',
    description: 'Record results of a knowledge check (start_knowledge_check) in its graph (a graph kept in git: in its runs\' file outside the repository): `findings` = [{kind: content | missing | relation | granularity | duplicate | source | notation | other, severity: major | minor | nit, line (ONE short sentence, the gist — about 40 full-width characters), nodes: ["id", …], edge: {source, target, relation?} (when it is about a link), detail (Markdown, formulas as \\(…\\)), suggestion, ops: [patch_knowledge operations that make the fix — checked now: one that would fail is dropped with a warning]}] (an entry with `finding: n` replaces finding n; at most 40 a run); `decisions` = [{finding, status: open | applied | dismissed, note}] (applied = the change is made, e.g. by your own patch_knowledge); `apply` = finding numbers whose ops to apply NOW (one write; the previous version in .mdp/mcp-backups; the findings marked applied). End with overall {line, summary} and done: true.',
    inputSchema: S({
      path: str('The graph (.kg.json) the run lives in'),
      run: str('The knowledge check\'s run id'),
      findings: { type: 'array', items: { type: 'object' }, description: 'Findings (see the description)' },
      decisions: { type: 'array', items: { type: 'object' }, description: '[{finding, status: open | applied | dismissed, note}]' },
      apply: { description: 'Finding numbers (a number or a list) whose ops to apply to the graph now' },
      overall: { type: 'object', description: '{line: one sentence on the graph, summary: a few lines (Markdown)}' },
      done: { type: 'boolean', description: 'The check has finished' },
    }, ['path', 'run']),
  },
  {
    name: 'get_knowledge_checks',
    description: 'Knowledge checks: `path` = a graph (.kg.json) → its runs (newest first) and the newest (or `run`) in full — every finding with its status (open / applied / dismissed), `changed` = a node it names changed since, `stale` = the graph changed since; a deck (default: the active deck) → for each graph it names the newest run in a few numbers with its open findings.',
    inputSchema: S({ path: str('A .kg.json, or a deck (default: the active deck)'), run: str('One run of that graph (its id)') }),
  },
  {
    name: 'confirm_knowledge_changes',
    description: 'Take as seen what get_story lists under `knowledgeChanges`: a knowledge graph read through a git link (read only here, changed in its repository) has a newer commit than the deck last saw, and some nodes the story names changed. Records the graph\'s commit now and the state of the nodes the story names in the deck\'s records — the same as 「確認した」 in the Story panel — so they are listed again only when they change after it. Call it after you have looked at each change and mended the deck where it matters. `graph` = one graph (its path as get_story gives it); default: every graph of the deck read through a git link.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), graph: str('One knowledge graph (its workspace path); default: all of the deck\'s') }),
  },
  {
    name: 'absorb_deck_files',
    description: 'Move per-deck side files into their decks: since MDP 1.6 a deck keeps its review, rehearsals and AI records (checks, strategy runs, the story map\'s layout) in a hidden block at its end, and the old `<deck>.review.json` / `.rehearsals.json` / `.ai.json` beside it are taken in (merged — the newer of two versions of an item wins) and removed. MDP does this by itself whenever it reads or writes one; this tool does a whole folder (or one deck) at once. `flows: true` also moves retired `<deck>.flow.md` files into their decks (as patch_story importFlow — it adds a slide for a step without slides). `dryRun` lists what would happen.',
    inputSchema: S({ path: str('A folder (default: the whole workspace) or one deck'), flows: { type: 'boolean', description: 'Also move retired flow files into their decks' }, dryRun: { type: 'boolean', description: 'Only list what would be done' } }),
  },
  {
    name: 'get_audience',
    description: 'WHO a deck is for — its audience personas: the persona files its meta page names with `@personas` when they bring any, else those the author keeps in the NEAREST .mdp that has audience personas (`.mdp/personas/<name>.persona.md`; older ones in `audience-persona/`, `audience/` — not added up over the folders above): who they are, what they already know, where they stumble, how much they can hold in mind, how they reacted before, what reaches them. Read it BEFORE writing a lecture or a talk and write every slide and script for them; a REVIEWER reads the deck as each persona would (primary first) and names it in add_review\'s `by` ("reviewer:<name>"). No persona → the template (ask the person, or draft one from the course\'s skill and show it to them). `name` → one persona.',
    inputSchema: S({ deck: str('Deck whose folder\'s audience to read (default: the active deck)'), name: str('One persona') }),
  },
  {
    name: 'write_audience',
    description: 'Write (create or replace) an audience persona: a persona file `<name>.persona.md` in `.mdp/personas/` (or where it already is; write_persona does the same with fields, any folder, and presenter personas too), Markdown with a frontmatter `kind: audience`, `summary` (who, in one line) and optional `primary: true`, then the sections of get_audience\'s template — who, what they already know, where they stumble, how much they can hold, interests, past reactions (add to them after each class), what reaches them. Default place: where the folder\'s audience already lives, else the deck\'s nearest .mdp; `dir` = the folder whose .mdp gets it ("" = workspace root). NOTE: personas in a folder\'s .mdp make that folder\'s audience its own — the ones above stop applying beneath it. Written at once, without asking the person; a replaced file is backed up to .mdp/mcp-backups.',
    inputSchema: S({ name: str('Persona name (the file name): letters, digits, - _ .'), content: str('The whole file (Markdown with frontmatter)'), deck: str('Deck whose folder it is for (default: the active deck)'), dir: str('The folder whose .mdp gets it ("" = workspace root)') }, ['name', 'content']),
  },
  {
    name: 'list_personas',
    description: 'The PERSONAS a deck can use: AUDIENCE personas (who it is for — "香川太郎: 香川大学創造工学部情報コース 2 年前期・まじめ") and PRESENTER personas (who gives it — "兒島: 大学教員・学部の授業担当．やさしめ，おもしろめ"), each ONE Markdown file `<name>.persona.md` (frontmatter `kind: audience | presenter`, a one-line `summary`, a `color` and optional `icon`, a `target` — the satisfaction / comfort a deck aims to EXCEED for them by default, 0–100 — and `primary`: in a deck\'s default). They come from the files and folders the deck names on its meta page (`<!-- @personas ../聴衆/, /共有/兒島.persona.md -->`, `sources`) and from its folders\' `.mdp/personas/` (root → nearest; older `.mdp/audience-persona/`, `presenter-persona/`, `audience/` too) — the deck\'s own replace a folder\'s of the same name, a nearer .mdp\'s a parent\'s. A persona inside a git link (a repository, e.g. a KJPortal project\'s persona library) is `readOnly`. `defaults` = what a deck without @audience / @presenter-persona gets. Which personas each SLIDE is for: get_slide_plan.',
    inputSchema: S({ deck: str('Deck whose folder\'s personas to list (default: the active deck)'), kind: str('"audience" or "presenter" (default: both)') }),
  },
  {
    name: 'get_persona',
    description: 'One persona in full: its frontmatter fields and its text (audience: who they are, what they know, where they stumble, what surprises them, how much they can hold, interests, past reactions, what reaches them; presenter: who, how they speak, what they know well, what they do NOT know well and must prepare, what they value, what they avoid, the time they have to prepare). Write the slides FOR an audience persona and so that the presenter persona can give them comfortably in their own voice. Also `scales` — what its numbers mean: the persona\'s own scales (sections 「## 満足度の尺度」 for each slide and 「## 全体の満足度の尺度」 for the talk as a whole, presenter 「## 話しやすさの尺度」 / 「## 習熟度の尺度」, one anchor a line `- 80: …`) or MDP\'s default — and `incomplete`, the template\'s sections still empty or a placeholder.',
    inputSchema: S({ name: str('Persona name (its file name)'), kind: str('"audience" (default) or "presenter"'), deck: str('Deck whose folder it is for (default: the active deck)'), file: str('Or the persona\'s own file (<name>.persona.md, or an older <folder>/.mdp/audience-persona/<name>.md) — then name / kind / deck are not needed') }),
  },
  {
    name: 'write_persona',
    description: 'Create or replace a persona — a persona FILE `<name>.persona.md` (Markdown with frontmatter: kind — written for you —, summary, color, icon, target, primary; then the sections of the template). `content` = the whole file; without `content` a NEW persona gets the template with the fields given (title = the shown name, summary, color #rrggbb, target 0–100, primary) and an existing one only those fields. Default place: where it already is (a persona read only — inside a git link — is refused: give `place` for your own copy), else the first folder the deck\'s @personas names, else the `.mdp/personas/` of the nearest .mdp that has personas of its kind, else the deck\'s nearest .mdp\'s; `place` = any workspace folder ("" = the root); `dir` = a folder whose .mdp/personas/ gets it. A new file outside .mdp/personas/ that the deck does not name yet: add it with set_slide_plan {personas: {add: [path]}}. The deck\'s own (@personas) replace a folder\'s of the same name; a nearer .mdp\'s a parent\'s. Its own scales: sections 「## 満足度の尺度」 (audience, each slide; English 「## Satisfaction scale」) and 「## 全体の満足度の尺度」 (the talk as a whole — the picture it leaves and the clarity and consideration of its slides, not the mean of the slides; 「## Overall satisfaction scale」), or 「## 話しやすさの尺度」 / 「## 習熟度の尺度」 (presenter: comfort / mastery), one anchor a line `- 80: what 80 means for this persona` (at least two, 0–100) — the checks judge by them instead of MDP\'s default, and its `target` is on the slides\' scale. Written at once without asking the person; a replaced file is backed up to .mdp/mcp-backups. Draw its icon with set_persona_icon.',
    inputSchema: S({ name: str('Persona name = file name (letters and digits in any script, then _ . -; no spaces) — e.g. 香川太郎'), kind: str('"audience" (default) or "presenter"'), content: str('The whole file (optional)'), title: str('Shown name (default: the file name)'), summary: str('One line: who this is'), color: str('#rrggbb (the default avatar\'s colour)'), target: num('0–100: what a deck should exceed for this persona by default (80 when not set)'), primary: { type: 'boolean', description: 'In a deck\'s default audience / the default presenter' }, deck: str('Deck it is for (default: the active deck)'), place: str('The folder the persona file goes in ("" = workspace root)'), dir: str('Or a folder whose .mdp/personas/ gets it ("" = workspace root)') }, ['name']),
  },
  {
    name: 'patch_persona',
    description: 'Small changes to a persona without rewriting it: exact-text `edits` [{old_str, new_str, all?}], `append` [{section, text}] (lines added at the end of a section — e.g. a reaction seen in class under これまでの反応; a missing section is created), the fields title / summary / color / target / primary (null or "" removes one), and `scale` — the persona\'s own scale section written or replaced: {satisfaction: [{value: 80, words: "…"}, …], overall: […]} for an audience persona (each slide; the talk as a whole), {comfort: […], mastery: […]} for a presenter (at least two anchors 0–100; also {"80": "…"} or ["80: …"]; null = the section removed, MDP\'s default again). The file\'s BOM and line ends are kept; the previous version is backed up.',
    inputSchema: S({ name: str('Persona name'), kind: str('"audience" (default) or "presenter"'), edits: { type: 'array', items: { type: 'object' }, description: '[{old_str, new_str, all?}]' }, append: { type: 'array', items: { type: 'object' }, description: '[{section: heading, text}]' }, title: str('Shown name'), summary: str('One line'), color: str('#rrggbb'), target: num('0–100'), primary: { type: 'boolean', description: 'In the default' }, scale: { type: 'object', description: '{satisfaction: [{value, words}, …], overall: […]} (audience) or {comfort: […], mastery: […]} (presenter); null for a measure = MDP\'s default' }, deck: str('Deck whose folder it is for (default: the active deck)'), file: str('Or the persona\'s own file — then name / kind / deck are not needed') }),
  },
  {
    name: 'delete_persona',
    description: 'Delete a persona (and its icon file). Both are backed up to .mdp/mcp-backups first; a parent .mdp\'s persona of the same name applies again. A persona read only (inside a git link) is refused.',
    inputSchema: S({ name: str('Persona name'), kind: str('"audience" (default) or "presenter"'), deck: str('Deck whose folder it is for (default: the active deck)') }, ['name']),
  },
  {
    name: 'set_persona_icon',
    description: 'Give a persona its icon (shown round, small — a face or a bust on a plain background reads best): `svg` = an SVG you DRAW (a plain drawing: no script, no event handler, no external reference — refused otherwise; viewBox square), `base64` = an image (PNG, JPEG, GIF, WebP), `from` = an image already in the workspace; or only `color` (#rrggbb) for the default silhouette; `clear` = back to the silhouette. The file is written beside the persona as `<name>.icon.<ext>` and named in its `icon:` field.',
    inputSchema: S({ name: str('Persona name'), kind: str('"audience" (default) or "presenter"'), svg: str('An SVG document'), base64: str('An image as base64 (a data: URL is fine)'), from: str('A workspace image path'), color: str('#rrggbb'), clear: { type: 'boolean', description: 'Remove the icon' }, deck: str('Deck whose folder it is for (default: the active deck)'), file: str('Or the persona\'s own file — then name / kind / deck are not needed') }),
  },
  {
    name: 'migrate_personas',
    description: 'Copy the personas of the older folders of a deck\'s chain (or of `dir`\'s .mdp) — `.mdp/audience-persona/`, `presenter-persona/`, `audience/` — into persona files `.mdp/personas/<name>.persona.md`, each with its `kind` (one from audience/ also gets a `summary` from its `description`, and a `color`), its icon copied beside it. The old files are KEPT (an older MDP still reads them); the copies win in this MDP, and a later change to an old file is reported on the persona (`oldCopy`). A persona already in personas/ is skipped.',
    inputSchema: S({ deck: str('Deck whose chain to migrate (default: the active deck)'), dir: str('Only this folder\'s .mdp ("" = workspace root)') }),
  },
  {
    name: 'migrate_audience',
    description: 'The older name of migrate_personas (the same tool).',
    inputSchema: S({ deck: str('Deck whose chain to migrate (default: the active deck)'), dir: str('Only this folder\'s .mdp ("" = workspace root)') }),
  },
  {
    name: 'get_slide_plan',
    description: 'Which personas and paradigms each SLIDE of a deck is for — written in the deck as directives: `<!-- @audience 香川太郎: 80, 山田花子: 30 -->` (the audience personas and the satisfaction 0–100 each slide should EXCEED for them; `none` = no audience check there), `<!-- @presenter-persona 兒島: 80 -->` (who presents it and the comfort to exceed), `<!-- @paradigm a, b -->` (the slide paradigms it follows — a slide skill of its folders may be named too: it is then followed like a paradigm). On the meta page = the deck\'s default; on a slide = that slide\'s own, replacing the default. The personas named there come from the persona files and folders the meta page\'s `<!-- @personas … -->` names and the folders\' .mdp (`personaSources`: what each entry brought). Returns the deck\'s default, each slide\'s plan in effect (and where it comes from: slide / deck / default / none), the personas and paradigms it can use, and problems (unknown names, numbers out of range, a persona file not found).',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
  {
    name: 'set_slide_plan',
    description: 'Change the plan directives of a deck: `slide` 0 = the deck\'s default (the meta page), 1… = a slide (as the other tools number them). `audience` = {name: value, …} or [{name, value?}] or "a: 80, b" (a value left out = the persona\'s target), "none" (no audience check here), or null (remove the slide\'s own — it inherits the default); `presenter` = {name, value?} / "name: 80" / "none" / null; `paradigms` = [names of slide paradigms or slide skills] / "none" / null. Several pages at once: `edits` [{slide, audience?, presenter?, paradigms?}]. `personas` = the deck\'s persona sources (`@personas` on the meta page): [entries as written] / "a, b" / null (none), or {add: [workspace paths of persona files (<name>.persona.md) or folders of them], remove: [paths or entries]} — written from the deck\'s folder. A directive already there is replaced in place; a new one goes at the end of the page. An open deck is changed in the editor (unsaved — save_deck writes it).',
    inputSchema: S({ path: str('Deck path'), personas: { description: 'The deck\'s @personas: [entries] | "a, b" | null | {add: [paths], remove: [paths or entries]}' }, slide: num('0 = the deck\'s default (meta page); 1… = a slide'), audience: { description: 'The audience: {name: value} | [{name, value?}] | "a: 80, b" | "none" | null' }, presenter: { description: 'The presenter: {name, value?} | "name: 80" | "none" | null' }, paradigms: { description: 'Paradigms: [names] | "none" | null' }, edits: { type: 'array', items: { type: 'object' }, description: '[{slide, audience?, presenter?, paradigms?}] — several pages in one write' } }, ['path']),
  },
  {
    name: 'list_paradigms',
    description: 'The SLIDE PARADIGMS of a deck\'s folder — the author\'s ways of making a KIND of slide or deck (a derivation, an exercise, a case, a lecture, a conference talk, the house style …), each `.mdp/paradigm/<name>/PARADIGM.md` (+ reference files), in the format of a slide skill. `always: true` ones apply to every slide (their text is in the slide spec); the others where a deck names them with `<!-- @paradigm … -->` (meta page = the whole deck; a slide = that slide; several allowed). They cascade root→nearest .mdp by name. A slide skill of the same name is hidden (it was moved into the paradigm). A paradigm may also come from a git link in the .mdp (`.mdp/paradigm/<x>.mdpgitrepos` — a repository of paradigms, or of skills such as a KJPortal project\'s skill library, whose folders\' SKILL.md is read as their PARADIGM.md): marked `link` / `readOnly`, never changed through MDP (write_paradigm with `dir` writes your own copy that replaces it). A deck may name a slide SKILL of its folders in @paradigm too (it follows it then; get_paradigm reads it as well).',
    inputSchema: S({ deck: str('Deck whose folder\'s paradigms to list (default: the active deck)') }),
  },
  {
    name: 'get_paradigm',
    description: 'Read a slide paradigm in full (its guide, checklist and reference files), or with `file` one reference file. Read every paradigm that applies to the slides you write (get_slide_plan says which) BEFORE writing them; where it disagrees with the generic spec, it wins.',
    inputSchema: S({ name: str('Paradigm name'), file: str('A reference file inside it'), deck: str('Deck whose folder it is for (default: the active deck)') }, ['name']),
  },
  {
    name: 'write_paradigm',
    description: 'Create or replace a slide paradigm (PARADIGM.md: `description` = which slides it is for and when to read it; `content` = the guide, ending with a "## Checklist" of yes/no items; `always: true` = every slide of the decks beneath), or with `file` one of its reference files. Where: `dir` = the folder whose .mdp gets it ("" = workspace root); default = where it already lives, else the deck\'s nearest .mdp. Written at once; a replaced file is backed up.',
    inputSchema: S({ name: str('Paradigm name (letters, digits, - _ .)'), content: str('The guide (or a whole PARADIGM.md with frontmatter)'), description: str('One line: which slides it is for, when to read it'), always: { type: 'boolean', description: 'Applies to every slide' }, file: str('A reference file inside it instead of PARADIGM.md'), deck: str('Deck whose folder it is for'), dir: str('The folder whose .mdp gets it ("" = workspace root)') }, ['name', 'content']),
  },
  {
    name: 'patch_paradigm',
    description: 'Small changes to a paradigm: exact `edits` [{old_str, new_str, all?}], `append` [{section, text}] (a rule added under a heading; a missing section is created before the Checklist), `description`, `always`; `file` = a reference file instead of PARADIGM.md. The file\'s BOM / line ends are kept; the previous version is backed up.',
    inputSchema: S({ name: str('Paradigm name'), edits: { type: 'array', items: { type: 'object' }, description: '[{old_str, new_str, all?}]' }, append: { type: 'array', items: { type: 'object' }, description: '[{section, text}]' }, description: str('New one-line description'), always: { type: 'boolean', description: 'Applies to every slide' }, file: str('A reference file'), deck: str('Deck whose folder it is for'), dir: str('The folder whose .mdp holds it') }, ['name']),
  },
  {
    name: 'delete_paradigm',
    description: 'Delete a slide paradigm (its folder) or, with `file`, one reference file — backed up to .mdp/mcp-backups first.',
    inputSchema: S({ name: str('Paradigm name'), file: str('Only this reference file'), deck: str('Deck whose folder it is for'), dir: str('The folder whose .mdp holds it') }, ['name']),
  },
  {
    name: 'start_persona_check',
    description: 'Start a PERSONA CHECK of a deck: `kind: "audience"` predicts how each AUDIENCE persona the deck\'s plan names (get_slide_plan) takes each slide — satisfaction 0–100 against the target the plan sets, which a slide should EXCEED (a low target = the slide is not for them) —, `kind: "presenter"` how its PRESENTER persona would give each slide (comfort and mastery 0–100) and what they must prepare. Creates the run (kept beside the deck, the person sees it arrive in MDP\'s Checks panel) and returns its id, each persona with its file and the slides it reads — NOT their targets: a reader told what a slide aims at leans toward it; MDP compares the numbers with the plan afterwards —, the reading procedure and the scale (the persona\'s own when its file has one). Then each persona reads the deck on its own — a subagent per persona (mdp-audience-persona / mdp-presenter-coach) when you have them — and records with record_persona_check. Hidden slides and `@audience none` are never read. `onlyChanged`: slides that have not changed since the last check of this kind keep its results (for an audience check, as the audience meets them: a change of the notes, the time budget or the story marks does not count); only the others are read — and `controls` (default 2, 0–5) unchanged slides are read again as controls: how far their new numbers differ (`drift`) is how much two checks differ by chance.',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      kind: { type: 'string', enum: ['audience', 'presenter'], description: 'audience (default) or presenter' },
      personas: { type: 'array', items: { type: 'string' }, description: 'Only these personas (default: every persona the plan names)' },
      slides: { description: 'Only these slides: "3-7, 10" or [3, 4] (default: all)' },
      onlyChanged: { type: 'boolean', description: 'Read only the slides changed since the last check of this kind' },
      controls: num('With onlyChanged: how many unchanged slides to read again as controls (default 2, 0–5)'),
      job: str('The AI job this check belongs to (its id), when it is one'),
    }),
  },
  {
    name: 'record_persona_check',
    description: 'Record ONE persona\'s results in a persona check (start_persona_check): `slides` = [{slide, …}] with the slide numbers as the tools number the deck now. Audience: {slide, predicted 0–100 (on the run\'s scale for the slides), line (what the persona says, in their voice — ONE short sentence, about 40 full-width characters), opinion (in full, Markdown; formulas as \\(…\\)), tags [words], suggestion, remarks}. Presenter: {slide, comfort 0–100, mastery 0–100, line, toLearn [{topic, explain, source}], questions [{q, a}], scriptFit [{line, why, rewrite}], remarks}. `remarks` (optional, at most 3 a slide) = what the persona says AT a place of the slide, pinned there on the person\'s preview: [{kind, target, quote, line, detail}] — kind for the audience question | stuck | comment | praise, for the presenter question (one the audience may ask that they cannot answer yet) | hard | unsure | comment; target = where, as get_focus_targets names it (a #name first, else 「the words as shown」, item:…, cell:…, math:N, fig:…); quote = the words there; line = one short sentence in their voice; detail = more (Markdown; formulas as \\(…\\)). A slide recorded again replaces the earlier record. Record every few slides; end with `overall` (audience {retelling, predicted — the satisfaction with the talk as a whole on the run\'s overall scale, judged from the retelling and the clarity and consideration of the slides, never the mean of the slides\' numbers —, line}; presenter {comfort, mastery, line, prepMinutes, summary}) and `done: true`. Returns what is still missing.',
    inputSchema: S({
      path: str('Deck path'),
      run: str('The check\'s run id'),
      persona: str('The persona\'s name'),
      slides: { type: 'array', items: { type: 'object' }, description: 'One entry per slide (see the description)' },
      overall: { type: 'object', description: 'The persona\'s overall result (see the description)' },
      done: { type: 'boolean', description: 'This persona has finished' },
    }, ['path', 'run', 'persona']),
  },
  {
    name: 'get_persona_checks',
    description: 'A deck\'s persona checks: without `run`, the runs (newest first) and the newest of each kind in numbers — met share (predicted ≥ target), weighted by the targets, mean shortfall, the slides that fall short and for whom, each persona\'s overall line, whether the deck changed since (stale), and `drift` — the control slides of an onlyChanged run read again: how far their numbers moved although nothing changed (a difference between two checks below it is noise); with `run`, every record of that run; with `run` + `persona`, that persona\'s part (its slides, the procedure, the scale, what it recorded in this run — never the targets nor an earlier check\'s results) — what a subagent reads first.',
    inputSchema: S({
      path: str('Deck path (default: the active deck)'),
      run: str('One run (its id)'),
      persona: str('With run: only this persona\'s part'),
      kind: { type: 'string', enum: ['audience', 'presenter'], description: 'Without run: only this kind' },
    }),
  },
  {
    name: 'list_strategies',
    description: 'GENERATION STRATEGIES a deck\'s folder sees: how an AI makes or improves a deck, as steps (build the story graph, make the slides, an audience / presenter check, a review round, ask the person …) and branches on numbers MDP computes ("audience above target, weighted, ≥ 80 % — else back to the story, at most 3 times"). Files `.mdp/strategy/<name>.json` (a nearer folder\'s replaces a parent\'s and a built-in of the same name); built-ins: 標準 (the author\'s), チェックだけ. Each with its title, description, steps, problems and by ("ai" = an AI\'s proposal not yet saved by the person).',
    inputSchema: S({ path: str('A deck in the folder (default: the active deck)') }),
  },
  {
    name: 'get_strategy',
    description: 'One strategy: its steps (the definition MDP reads), the arrows, its problems, and the VOCABULARY to write one (step types, the metrics a branch can test, comparisons). Read it before you propose or change a strategy.',
    inputSchema: S({ name: str('Strategy name'), path: str('A deck in the folder (default: the active deck)'), file: str('Or the strategy file itself') }),
  },
  {
    name: 'write_strategy',
    description: 'Write (create or replace) a strategy — your PROPOSAL of how to make or improve decks: {title, description, steps: [{id, type, next?, note?, …}]} (get_strategy has the vocabulary). Branches: {id, type: "branch", if: {metric, op, value}, then, else, maxLoops?, onLimit?} — every loop must go through a branch with maxLoops. story / generate steps take use: [audienceCheck, presenterCheck, review, ask] (the results they reflect); checks take personas / onlyChanged; ask takes question. Written where that strategy already lives in the folder\'s chain, else the deck\'s nearest .mdp (`dir` = another folder); by "ai" (MDP marks it as your proposal until the person saves it); the previous file backed up. Returns its problems: a strategy with errors is kept but cannot run.',
    inputSchema: S({ name: str('File name (letters and digits in any script, _ . -)'), strategy: { type: 'object', description: 'The definition' }, content: str('Or its JSON text'), path: str('A deck in the folder'), dir: str('The folder whose .mdp gets it'), by: str('Who wrote it (default "ai")') }, ['name']),
  },
  {
    name: 'delete_strategy',
    description: 'Delete a strategy file (backed up to .mdp/mcp-backups). A built-in cannot be deleted; deleting a folder\'s copy brings back what it replaced.',
    inputSchema: S({ name: str('Strategy name'), path: str('A deck in the folder'), dir: str('The folder whose .mdp holds it') }, ['name']),
  },
  {
    name: 'start_strategy',
    description: 'RUN a strategy on a deck: MDP keeps the run\'s state and gives you ONE step at a time — `instructions` (the procedure: which tools, what to record) and, for a story / generate step, `feedback` inside them (the checks\' results to reflect). Do the step, then finish_strategy_step. MDP decides every branch itself from numbers it computes (the persona checks, the story\'s analysis, the review) and counts the loops. One run at a time per deck (replace: true stops the one in progress). The person usually starts it in MDP as an AI job (then pass its `job` id).',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), strategy: str('Its name (list_strategies)'), brief: str('What the person wants made or improved (for a new deck: the topic, audience, length)'), job: str('The AI job this run belongs to'), replace: { type: 'boolean', description: 'Stop a run in progress and start anew' }, lang: str('ja | en') }, ['strategy']),
  },
  {
    name: 'finish_strategy_step',
    description: 'Finish the step a strategy run is at and get the NEXT one (its instructions; the branches MDP decided on the way, with the numbers; or that the run is done — then report to the person). A story / generate / review / deck-check step needs `summary` (what you did, 1–4 lines — the person reads it); a check step the persona check\'s run id as `check` (MDP reads its numbers; every persona must be done, or force: true); an ask step the person\'s `answer`.',
    inputSchema: S({ path: str('Deck path'), run: str('The run id'), step: str('The step you finished (a guard: refused when the run is elsewhere)'), summary: str('What you did'), check: str('A check step: the persona check\'s run id'), answer: str('An ask step: the person\'s answer'), force: { type: 'boolean', description: 'Go on with a check that is not finished' } }, ['path', 'run']),
  },
  {
    name: 'get_strategy_run',
    description: 'A deck\'s strategy runs (newest first) and one run in full — the step it is at with its instructions again (to CONTINUE a run after a break), the history (each step\'s summary, each check\'s numbers, each branch decided), the trend of the numbers by round, and the strategy\'s steps. `orphaned` = its AI job ended while the run was still going.',
    inputSchema: S({ path: str('Deck path (default: the active deck)'), run: str('One run (default: the one in progress, else the newest)') }),
  },
  {
    name: 'stop_strategy',
    description: 'Stop a strategy run (the person can stop one in MDP\'s Strategy panel too). The work done so far stays.',
    inputSchema: S({ path: str('Deck path'), run: str('The run id'), reason: str('Why') }, ['path', 'run']),
  },
  {
    name: 'get_ai_jobs',
    description: 'AI JOBS: the work the person queued in MDP for an AI (a persona check, a story to build, an icon to draw …) and the jobs already run. CALL IT when the person says "do MDP\'s pending jobs" / "MDP の保留中の作業を実行して": each queued job is done by start_ai_job {id} (its procedure comes back) → the work → finish_ai_job. `id` = one job with its whole log.',
    inputSchema: S({ status: str('queued | running | done | failed | cancelled (default: all)'), deck: str('Only the jobs of this deck'), id: str('One job, with its log'), limit: { type: 'number', description: 'At most this many (default 30)' } }),
  },
  {
    name: 'start_ai_job',
    description: 'Start an AI job and get its PROCEDURE (`instructions` — follow them; what is good comes from the folder\'s skills and paradigms they point to). `id` = a queued job from get_ai_jobs (the person asked for it in MDP); or `kind` + `path` = record work you start on your own, so the person sees it in MDP\'s Jobs panel (kinds: knowledgeBuild, knowledgeCheck, storyRoute, storyCheck, storyGenerate, slideCheck — the author\'s four steps, each made and then checked —, storyBuild, storyReorganize, storySuggest, personaIcon, audienceCheck, presenterCheck, strategyRun, custom — custom takes params.prompt, strategyRun params.strategy, storyGenerate / storyCheck / slideCheck params.steps, knowledgeCheck params.graph, knowledgeBuild / storyRoute / storyGenerate params.fix = answer their check\'s findings). Then update_ai_job as you go, finish_ai_job at the end.',
    inputSchema: S({ id: str('A queued job'), kind: str('A new job\'s kind'), path: str('The deck (a kind that needs one)'), params: { type: 'object', description: 'The kind\'s parameters (personaIcon: {name, kind}; strategyRun: {strategy, brief?}; custom: {prompt})' }, title: str('A short title for the Jobs panel'), lang: str('ja | en: the language of what you write for the person (default ja)') }),
  },
  {
    name: 'update_ai_job',
    description: 'Say what you are doing in a running AI job (a short note; the person follows it in MDP\'s Jobs panel) and/or its progress {done, total, label}. `thought` = the reasoning behind a step or a finding, in Markdown with formulas in TeX — the person reads it in the job\'s transcript (keep it to what they would want to know). An error "cancelled" means the person stopped it: stop working on it.',
    inputSchema: S({ id: str('The job'), note: str('One line for the person'), thought: str('The reasoning behind a step (Markdown, TeX), for the transcript'), progress: { type: 'object', description: '{done, total, label?}' } }, ['id']),
  },
  {
    name: 'finish_ai_job',
    description: 'End a running AI job: `summary` for the person (2–8 lines: what you did, what you found, what is left for them — in the job\'s language), or status "failed" with the reason.',
    inputSchema: S({ id: str('The job'), summary: str('For the person'), status: str('done (default) | failed'), reason: str('Why it failed'), result: { type: 'object', description: 'Structured results a kind asks for' } }, ['id']),
  },
  {
    name: 'cancel_ai_job',
    description: 'Cancel a queued or running AI job (e.g. one you started by mistake). The person can cancel one in MDP\'s Jobs panel too.',
    inputSchema: S({ id: str('The job') }, ['id']),
  },
  {
    name: 'review_readiness',
    description: 'CALL FIRST when asked to review a deck with AI (or to run the review loop): what a review needs and what is in place — the folder\'s personas (get_audience), slide skills, the flow file and its check, invisible <!-- @id --> on every content slide (the flow names slides by them), a snapshot, and (desktop) the Claude Code kit — the mdp-lecture-reviewer / mdp-lecture-reviser subagents and the /mdp-review-loop skill in ~/.claude. Each check has `ok` and, when not, `fix`: "loop" = the loop does it itself (flow, ids, snapshot), "loop + you" = the loop drafts it and the person confirms (a persona), "you" = only the person (install the kit from MDP\'s Review panel), "optional". `canStart` = nothing waits for the person; `command` = what the person types in Claude Code.',
    inputSchema: S({ path: str('Deck path (default: the active deck)') }),
  },
];

// Tools that only make sense in the desktop app: they act on the editor window the
// user is looking at (its active tab, cursor, unsaved buffer). The web endpoint
// serves everything else — file tools run against the requester's own spaces and
// the visual tools go through a headless renderer (app/mcp-render.cjs).
const DESKTOP_ONLY = new Set([
  'get_active_deck', 'open_deck', 'save_deck', 'reload_deck', 'goto_slide', 'insert_at_cursor', 'set_answers',
  // The narrated-video export runs in the desktop app (hidden window, streamed file);
  // the PDF is printed from the editor window, the PowerPoint rendered there.
  'export_video', 'get_video_jobs', 'cancel_video', 'export_pdf', 'export_pptx',
  // The general file tools (app/fileTools.cjs) — the desktop only FOR NOW: they would
  // work on a shared server too (each path through the requester's own spaces), but
  // whether to offer them there (quotas, what an AI may put into a shared space) is
  // still to be decided with the author.
  'read_file', 'write_file', 'patch_file', 'patch_files', 'put_file', 'list_files', 'delete_file', 'inspect_pdf',
]);

// Tools whose answer can only come from MDP's renderer: the live module / effect
// registries (and the authoring spec built from them), layout measurement, and
// every picture. The web endpoint serves these through a headless browser
// (app/mcp-render.cjs) and hides them when that is not available, rather than
// advertising tools that would fail on use.
const NEEDS_RENDERER = new Set([
  'get_slide_spec', 'get_module_spec', 'get_effect_spec', 'find_modules',
  'suggest_modules', 'suggest_effects', 'validate_deck', 'measure_slides',
  'render_slides', 'render_slide_image', 'render_deck_overview', 'read_image',
  'bootstrap', 'get_focus_targets', 'get_narration', 'inspect_pdf',
]);

// A tool's answer as MCP content. A picture comes as an image block AND — when the
// answer says more than that (render_slide_image's `focus`, inspect_pdf's page sizes,
// the deck it was drawn from) — a text block with the rest: hosts used to receive the
// image alone, and those findings were lost.
function toContent(result) {
  if (result && result.__image) {
    const { __image, mimeType, ...rest } = result;
    const content = [{ type: 'image', data: __image, mimeType: mimeType || 'image/png' }];
    if (Object.keys(rest).length) content.push({ type: 'text', text: JSON.stringify(rest, null, 2) });
    return content;
  }
  return [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }];
}

module.exports = { TOOLS, DESKTOP_ONLY, NEEDS_RENDERER, toContent };
