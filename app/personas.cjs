'use strict';
// Personas (2026-12-17) — WHO a deck is for and WHO presents it, one Markdown file
// each in a folder's `.mdp`:
//
//   <cdir>/audience-persona/<name>.md    a listener   (香川太郎 — 情報コース 2 年前期・まじめ)
//   <cdir>/presenter-persona/<name>.md   the speaker  (兒島 — 学部の授業担当・やさしめ，おもしろめ)
//
//   ---
//   name: 香川太郎                  shown name (default: the file name — the persona's id)
//   summary: 香川大学創造工学部情報コース 2 年前期・まじめ     one line
//   color: "#3b82f6"               the default avatar's colour (a silhouette)
//   icon: 香川太郎.icon.png         an image in the same folder (set_persona_icon / the panel)
//   target: 80                     the satisfaction (audience) / comfort (presenter) a deck
//                                  should EXCEED for this persona by default (0–100; 80)
//   primary: true                  in a deck's default audience / the default presenter
//   ---
//   # 香川太郎
//   ## 誰か … (the template's sections; free Markdown)
//   ## 満足度の尺度   (optional: the persona's own scale, one `- 80: …` line per anchor —
//                     app/personaScales.cjs; a presenter: 話しやすさの尺度 / 習熟度の尺度)
//
// They cascade like glossaries and skills: root→nearest, a nearer `.mdp`'s file of the
// same NAME replaces a parent's (the author, 2026-12-17: 上位の.mdpを取り込みつつ同名は
// オーバーライドする). A deck chooses its personas per slide with directives
// (app/deckPlan.cjs). Without any, its default audience is the primary personas of the
// NEAREST `.mdp` that has audience personas of its own (all of them when none is
// primary) — the rule of the old `audience/` folder, so a course's students and a talk's
// listeners never mix unless a deck asks for both; its default presenter likewise.
// The old `<cdir>/audience/<name>.md` files are read as audience personas too (`legacy`;
// a file of the same name in `audience-persona/` of the same `.mdp` wins).
// Shared by app/aiService.cjs (the app's IPC / web endpoint) and the MCP tools.

const { parseFrontmatter, strayProblem, setFrontmatterLine, yamlScalar, splitFrontmatter } = require('./skills.cjs');
const scalesLib = require('./personaScales.cjs');

const KINDS = {
  audience: { dir: 'audience-persona', legacyDir: 'audience', label: 'audience persona' },
  presenter: { dir: 'presenter-persona', legacyDir: null, label: 'presenter persona' },
};
const MAX_FILE = 64 * 1024;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ICON_EXT_RE = /\.(png|jpe?g|gif|webp|svg)$/i;
const MAX_ICON = 2 * 1024 * 1024;
const DEFAULT_TARGET = 80;
// The default avatars' colours (a persona without `color` gets one by its name).
const PALETTE = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f', '#9333ea', '#0f766e'];

const clean = (s, max = 2000) => String(s == null ? '' : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max);
const truthy = (v) => v === true || /^(true|yes|1)$/i.test(String(v == null ? '' : v).trim());
const kindOf = (k) => {
  const key = String(k || '').toLowerCase().replace(/[-_ ]?persona$/, '');
  if (!KINDS[key]) throw new Error('"kind" must be "audience" or "presenter".');
  return key;
};
const checkName = (name) => {
  const n = String(name == null ? '' : name).trim().replace(/\.md$/i, '');
  if (!NAME_RE.test(n)) throw new Error(`"${n}" is not a persona name — letters and digits (any script), then also _ . - ; at most 64 characters, no spaces.`);
  return n;
};
function colorFor(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
const targetOf = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/%$/, ''));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
};

/** One persona file → the fields MDP uses. `name` is the FILE name (the id directives
 *  and tools use); `title` the shown name. */
function parsePersona(text, fileName, kind) {
  const { data, body, hasFrontmatter, stray } = parseFrontmatter(String(text || ''));
  const heading = (/^#\s+(.+)$/m.exec(body) || [])[1] || '';
  const sections = [];
  const re = /^##\s+(.+)$/gm;
  let m;
  const marks = [];
  while ((m = re.exec(body))) marks.push({ heading: m[1].trim(), start: m.index, after: m.index + m[0].length });
  marks.forEach((s, i) => sections.push({ heading: s.heading, text: body.slice(s.after, i + 1 < marks.length ? marks[i + 1].start : body.length).trim() }));
  const color = COLOR_RE.test(String(data.color || '').trim()) ? String(data.color).trim().toLowerCase() : null;
  const icon = clean(data.icon, 200);
  const problems = [];
  if (stray) problems.push(strayProblem(stray));
  if (data.color != null && data.color !== '' && !color) problems.push(`color "${clean(data.color, 40)}" is not #rrggbb`);
  if (data.target != null && data.target !== '' && targetOf(data.target) == null) problems.push(`target "${clean(data.target, 40)}" is not 0–100`);
  if (icon && (!ICON_EXT_RE.test(icon) || /[\\/]/.test(icon))) problems.push(`icon "${icon}" must be an image file (png, jpg, gif, webp, svg) in the persona's own folder`);
  // the persona's own scale(s) — a section 「## 満足度の尺度」 … (app/personaScales.cjs)
  const sc = scalesLib.parseScales(sections, kind);
  problems.push(...sc.problems);
  const incomplete = incompleteSections(sections, kind);
  return {
    kind,
    name: fileName,
    title: clean(data.name, 80) || clean(heading, 80) || fileName,
    summary: clean(data.summary, 300) || clean(data.description, 300),
    color: color || colorFor(fileName),
    ...(color ? {} : { colorAuto: true }),
    icon: icon && !problems.some((p) => p.startsWith('icon')) ? icon : null,
    target: targetOf(data.target),
    primary: truthy(data.primary),
    body: body.trim(),
    sections,
    ...(Object.keys(sc.scales).length ? { scales: sc.scales } : {}),
    ...(incomplete.length ? { incomplete } : {}),
    ...(hasFrontmatter ? {} : { noFrontmatter: true }),
    ...(problems.length ? { problem: problems.join('; ') } : {}),
  };
}

/** The personas of one kind for a chain (root→nearest), a nearer file of the same
 *  name replacing a parent's. Each: the parsed fields + path, configDir, iconPath
 *  (workspace path), overrides (the configDir of the one it replaced), legacy. */
async function listPersonas(kind, chain, resolveTarget, vfs) {
  const k = kindOf(kind);
  const { dir, legacyDir } = KINDS[k];
  const byName = new Map();
  for (const cdir of chain) {
    const own = new Map();
    for (const sub of [legacyDir, dir].filter(Boolean)) {      // the new folder read last: it wins
      let files = [];
      try { files = (await vfs.vfsList(resolveTarget(`${cdir}/${sub}`))).filter((e) => !e.isDir && /\.md$/i.test(e.name) && !e.name.startsWith('.')); }
      catch { continue; }
      for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
        const name = f.name.replace(/\.md$/i, '');
        if (!NAME_RE.test(name)) continue;
        const path = `${cdir}/${sub}/${f.name}`;
        let text;
        try { text = String(await vfs.vfsReadText(resolveTarget(path))); } catch { continue; }
        const p = parsePersona(text.slice(0, MAX_FILE), name, k);
        own.set(name.toLowerCase(), {
          ...p,
          path,
          configDir: cdir,
          ...(p.icon ? { iconPath: `${cdir}/${sub}/${p.icon}` } : {}),
          ...(sub === legacyDir ? { legacy: true } : {}),
          ...(text.length > MAX_FILE ? { truncated: true } : {}),
        });
      }
    }
    for (const [key, p] of own) {
      const prev = byName.get(key);
      byName.delete(key);
      byName.set(key, prev ? { ...p, overrides: prev.configDir } : p);
    }
  }
  return [...byName.values()].sort((a, b) => (b.primary - a.primary) || a.name.localeCompare(b.name));
}

/** A deck's default personas of a kind (names): the primary personas of the NEAREST
 *  `.mdp` of the chain that has personas of this kind of its own — all of them when
 *  none is primary (audience); the primary one, else the only one (presenter). */
function defaultPersonas(kind, personas, chain) {
  const k = kindOf(kind);
  for (let i = chain.length - 1; i >= 0; i--) {
    const own = personas.filter((p) => p.configDir === chain[i]);
    if (!own.length) continue;
    const primary = own.filter((p) => p.primary);
    if (k === 'presenter') return primary.length ? [primary[0].name] : own.length === 1 ? [own[0].name] : [];
    return (primary.length ? primary : own).map((p) => p.name);
  }
  return [];
}

const findPersona = (personas, name) => {
  const key = String(name || '').trim().replace(/\.md$/i, '').toLowerCase();
  return personas.find((p) => p.name.toLowerCase() === key) || personas.find((p) => p.title.toLowerCase() === key) || null;
};

const AUDIENCE_SECTIONS = [
  ['誰か', '学年・所属・どの授業／場面で聞くか．一文で言える姿．'],
  ['すでに知っていること', '前提として使える知識（この科目より前に習ったこと，使える道具）．'],
  ['知らないこと・つまずくこと', 'まだ知らない語や考え方，よくつまずく所と，そのときの反応．'],
  ['意外なこと・想像しにくいこと', '一度聞いただけでは受け取れないこと（直感に反する結果，見たことのない量）．'],
  ['頭に置ける量・覚えていられること', '一枚で受け取れる新しいことの数，前の枚・前回の内容をどれだけ覚えているか（目安）．'],
  ['関心・動機', '何に興味を持ち，何のために聞くか．'],
  ['これまでの反応', '実際の授業・発表で見た反応（日付つき）．'],
  ['届くもの', '何があると「わかった」「おもしろい」と感じるか．'],
];
const PRESENTER_SECTIONS = [
  ['誰か', '立場と，どの場面で話すか（授業担当者として，学会の発表者として…）．'],
  ['話し方と持ち味', '口調，間の取り方，ユーモア（やさしめ，おもしろめ…）．台本の手本になる一節があれば．'],
  ['よく知っていること', '自信をもって説明でき，質問にも答えられる分野．'],
  ['よく知らないこと', '準備が要る所．未知の技術・新しい結果など，発表の前に理解しておくべきもの．'],
  ['大事にしていること', '発表で譲れないこと（学術的に正確，聴衆の目線，結論を先に…）．'],
  ['苦手なこと・避けたいこと', '言いにくい言い回し，やりたくない演出．'],
  ['準備に使える時間', '一回の発表の準備にかけられる時間の目安．'],
];

// A template section left to fill (2026-12-23): a check reads such a persona mostly by
// what it cannot do — the audience persona ふつうの2年生 had 関心・動機「（作者が書き足す）」
// and これまでの反応「（まだ記録がない．日付と回を添えて書き足す）」. Empty = only the
// template's hint (a comment) or nothing; placeholder = a whole line in brackets that says
// it is still to be written.
const TODO_RE = /書き足|追記|未記入|記入する|まだ|TODO|TBD|to be (?:written|added|filled)|not yet|fill (?:it )?in/i;
const PLACEHOLDER_LINE_RE = /^(?:[-*+・]\s*)?[（(][^（）()]*[）)]$/;
function incompleteSections(sections, kind) {
  const names = new Set((kind === 'presenter' ? PRESENTER_SECTIONS : AUDIENCE_SECTIONS).map(([h]) => h));
  const out = [];
  for (const s of sections || []) {
    if (!names.has(s.heading)) continue;
    // a bare bullet ("- ") holds nothing either
    const lines = String(s.text || '').replace(/<!--[\s\S]*?-->/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !/^[-*+・]$/.test(l));
    if (!lines.length) { out.push({ section: s.heading, why: 'empty' }); continue; }
    const ph = lines.find((l) => PLACEHOLDER_LINE_RE.test(l) && TODO_RE.test(l));
    if (ph) out.push({ section: s.heading, why: 'placeholder', text: ph.replace(/^[-*+・]\s*/, '').slice(0, 120) });
  }
  return out;
}

/** A persona text with its own scale of `measure` (satisfaction; comfort, mastery) set to
 *  `anchors` ([{value, words}]) or removed (null → MDP's default again). */
function setPersonaScale(text, kind, measure, anchors) {
  const k = kindOf(kind);
  const ms = scalesLib.measuresOf(k);
  if (!ms.some((m) => m.id === measure)) throw new Error(`scale: ${k === 'presenter' ? 'a presenter' : 'an audience'} persona has the scale${ms.length > 1 ? 's' : ''} ${ms.map((m) => m.id).join(' and ')} — not "${measure}".`);
  const list = anchors == null ? null : scalesLib.anchorsArg(anchors, measure);
  return scalesLib.setScaleSection(String(text == null ? '' : text).replace(/^\uFEFF/, ''), k, measure, list);
}

/** A new persona file (frontmatter + the kind's sections, each with a hint). */
function personaTemplate(kind, { name, title, summary, color, target, primary } = {}) {
  const k = kindOf(kind);
  const n = checkName(name);
  const sections = k === 'presenter' ? PRESENTER_SECTIONS : AUDIENCE_SECTIONS;
  const fm = [
    '---',
    ...(title && title !== n ? [`name: ${yamlScalar(String(title))}`] : []),
    `summary: ${yamlScalar(clean(summary, 300) || (k === 'presenter' ? '（立場・場面と話し方を一行で）' : '（誰か・場面・特徴を一行で）'))}`,
    `color: "${COLOR_RE.test(String(color || '')) ? String(color).toLowerCase() : colorFor(n)}"`,
    ...(targetOf(target) != null ? [`target: ${targetOf(target)}`] : []),
    ...(primary ? ['primary: true'] : []),
    '---',
  ];
  const body = [`# ${title || n}`, '', ...sections.flatMap(([h, hint]) => [`## ${h}`, '', `<!-- ${hint} -->`, ''])];
  return `${fm.join('\n')}\n\n${body.join('\n').trim()}\n`;
}

/** Set (or remove, with null / '') frontmatter fields of a persona text; a text without
 *  a frontmatter gets one. The result is read back (setFrontmatterLine) — nothing is
 *  returned that the reader would read otherwise. */
function setPersonaFields(text, fields) {
  let out = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (const [key, value] of Object.entries(fields || {})) {
    if (!/^(name|summary|color|icon|target|primary|description)$/.test(key)) throw new Error(`"${key}" is not a persona field.`);
    if (value === undefined) continue;
    if (value === null || value === '' || (key === 'primary' && !truthy(value))) {
      if (parseFrontmatter(out).data[key] !== undefined) out = setFrontmatterLine(out, key, null);
      continue;
    }
    if (key === 'color' && !COLOR_RE.test(String(value))) throw new Error('"color" must be #rrggbb.');
    if (key === 'target' && targetOf(value) == null) throw new Error('"target" must be 0–100.');
    if (key === 'icon' && (!ICON_EXT_RE.test(String(value)) || /[\\/]/.test(String(value)))) throw new Error('"icon" must be an image file name in the persona\'s folder.');
    let line;
    let expect;
    if (key === 'primary') { line = 'primary: true'; expect = true; }
    else if (key === 'target') { expect = String(targetOf(value)); line = `target: ${expect}`; }
    else if (key === 'color') { expect = String(value).toLowerCase(); line = `color: "${expect}"`; }
    else { expect = String(value).replace(/\s+/g, ' ').trim(); line = `${key}: ${yamlScalar(expect)}`; }
    out = setFrontmatterLine(out, key, line, expect);
  }
  return out;
}

/** Check a persona text before it is written: one frontmatter, readable fields. */
function checkPersonaText(text, name, kind) {
  const p = parsePersona(text, name, kind);
  if (p.problem && /second frontmatter/.test(p.problem)) throw new Error(`Not written: ${p.problem}.`);
  return p;
}

// ---- icons -------------------------------------------------------------------------
// An icon is an image file beside the persona (`<name>.icon.<ext>`), named in `icon:`.
// An SVG drawn by an AI is checked first: no script, no event handler, no external
// reference, no foreignObject — and the app shows icons only through <img> (an SVG in
// an <img> runs nothing and loads nothing), never inlined.
function sanitizeSvg(svg) {
  let s = String(svg == null ? '' : svg).replace(/^﻿/, '').trim();
  if (!/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)) throw new Error('"svg" must be an SVG document starting with <svg.');
  if (s.length > 200 * 1024) throw new Error('The SVG is larger than 200 KB — draw it simpler.');
  const refuse = [
    [/<script\b/i, 'a <script>'],
    [/<foreignObject\b/i, 'a <foreignObject>'],
    [/\son[a-z]+\s*=/i, 'an event handler (on…=)'],
    [/<!ENTITY|<!DOCTYPE/i, 'a DOCTYPE / entity'],
    [/(?:href|src)\s*=\s*["']\s*(?!#|data:image\/)/i, 'an external reference (href / src that is not #id or data:image)'],
    [/url\(\s*['"]?\s*(?!#)/i, 'an external url()'],
    [/@import/i, 'an @import'],
    [/javascript:/i, 'javascript:'],
  ];
  for (const [re, what] of refuse) if (re.test(s)) throw new Error(`The SVG has ${what} — refused (an icon is a plain drawing).`);
  s = s.replace(/<\?xml[^>]*\?>\s*/i, '');
  if (!/\sxmlns\s*=/.test(s.slice(0, s.indexOf('>')))) s = s.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `${s}\n`;
}
const IMAGE_MAGIC = [
  ['png', (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['gif', (b) => b.length > 6 && b.slice(0, 3).toString('latin1') === 'GIF'],
  ['webp', (b) => b.length > 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP'],
];
/** The extension an image's bytes say it is (png / jpg / gif / webp), or null. */
const imageKind = (buf) => (IMAGE_MAGIC.find(([, ok]) => ok(buf)) || [null])[0];

module.exports = {
  KINDS, NAME_RE, COLOR_RE, ICON_EXT_RE, MAX_ICON, DEFAULT_TARGET, PALETTE,
  kindOf, checkName, colorFor, targetOf,
  parsePersona, listPersonas, defaultPersonas, findPersona, personaTemplate,
  setPersonaFields, checkPersonaText, sanitizeSvg, imageKind,
  AUDIENCE_SECTIONS, PRESENTER_SECTIONS, incompleteSections, setPersonaScale,
};
