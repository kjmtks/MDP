'use strict';
// Audience — who a folder's decks are for: the students of a course, the listeners of
// a talk. One file per PERSONA in a folder's `.mdp`, read by everything that writes
// or reviews a deck there (the slide spec lists them; an AI reviewer reads the deck
// as each of them would):
//
//   <cdir>/audience/<name>.md    ---
//                                description: 学部 2 年．確率・統計の講義は受けたが，ほとんど理解していない
//                                primary: true          # optional: the audience the deck must work for
//                                ---
//                                # 〔名前〕
//                                ## 誰か / ## すでに知っていること / ## つまずくこと / …
//
// The body is free Markdown (the template has the sections that help a reviewer).
// Unlike glossaries and skills (stores: more terms or rules never hurt), the audience
// is ONE setting: the NEAREST `.mdp` of the chain that has any persona defines it
// whole, and its parents' are not added (a course's students are not also a talk's
// listeners — mixed, a reviewer would ask for "deeper" and "gentler" at once). A
// folder without personas inherits the nearest parent's. What every audience shares
// (how the author teaches) belongs in a skill. Shared by app/main.cjs, server.cjs and
// app/mcp-bridge.cjs.
//
// Since 2026-12-17 personas live in `<cdir>/audience-persona/` (app/personas.cjs: they
// cascade by name and a deck picks them per slide with @audience). This file still
// gives the AUDIENCE IN EFFECT the old way (the nearest .mdp with any persona, both
// folders read) for what asks for "the folder's audience": get_audience, the slide
// spec, the review kit.
// Since 2026-12-25 a persona is also a file `<name>.persona.md` anywhere, which a deck names
// with `@personas` (app/personas.cjs listPool): given the deck, the audience in effect is
// the audience personas its @personas brings when it brings any; else, as before, those of
// the nearest .mdp that has any (its personas/ and older folders).

const { parseFrontmatter, strayProblem } = require('./skills.cjs');
const personasLib = require('./personas.cjs');

const DIR = 'audience';              // the older folder (read)
const NEW_DIR = 'audience-persona';  // where personas are written since 2026-12-17
const MAX_FILE = 64 * 1024;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;

const clean = (s, max = 2000) => String(s == null ? '' : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max);
const truthy = (v) => v === true || /^(true|yes|1)$/i.test(String(v || '').trim());

/** One persona file: its name, one-line description, whether it is the primary
 *  audience, and its text (the body without the frontmatter); `problem` when a second
 *  frontmatter block hides fields. */
function parseAudience(text, name) {
  const { data, body, stray } = parseFrontmatter(String(text || ''));
  const title = (/^#\s+(.+)$/m.exec(body) || [])[1] || '';
  return {
    name,
    description: clean(data.summary, 300) || clean(data.description, 300),
    ...(truthy(data.primary) ? { primary: true } : {}),
    ...(title.trim() ? { title: clean(title, 120) } : {}),
    body: String(body || '').trim(),
    ...(stray ? { problem: strayProblem(stray) } : {}),
  };
}

/** The audience in effect for a deck: the audience personas its @personas brings (`deck` =
 *  {path, text}) when it brings any; else the personas of the NEAREST `.mdp` of its chain
 *  (root→nearest) that has any — its parents' are not added; primary ones first. Each: name,
 *  description, primary, title, body, problem, path, configDir (null for the deck's own), from
 *  ('deck' or its .mdp), source (the deck's entry), layout, readOnly. */
async function listAudience(chain, resolveTarget, vfs, deck = null) {
  const pool = await personasLib.listPool({ chain, deck: deck && typeof deck.text === 'string' ? deck : null }, resolveTarget, vfs);
  const list = pool.audience;
  let chosen = list.filter((p) => p.from === 'deck');
  if (!chosen.length) {
    for (const cdir of [...chain].reverse()) {
      const own = list.filter((p) => p.from !== 'deck' && p.configDir === cdir);
      if (own.length) { chosen = own; break; }
    }
  }
  const out = chosen.map((p) => ({
    name: p.name,
    description: p.summary,
    ...(p.primary ? { primary: true } : {}),
    ...(p.title && p.title !== p.name ? { title: p.title } : {}),
    body: String(p.body || '').trim(),
    ...(p.problem ? { problem: p.problem } : {}),
    path: p.path,
    configDir: p.configDir || null,
    from: p.from || p.configDir || null,
    ...(p.source ? { source: p.source } : {}),
    ...(p.layout ? { layout: p.layout } : {}),
    ...(p.readOnly ? { readOnly: p.readOnly } : {}),
    ...(p.truncated ? { truncated: true } : {}),
  })).sort((a, b) => a.name.localeCompare(b.name));
  return [...out.filter((p) => p.primary), ...out.filter((p) => !p.primary)];
}

/** A persona by name, case-insensitively. */
function findAudience(list, name) {
  const key = String(name || '').trim().replace(/\.md$/i, '').toLowerCase();
  return list.find((p) => p.name.toLowerCase() === key) || null;
}

/** A new persona — the sections a reviewer reads a deck by. */
function audienceTemplate(name) {
  return [
    '---',
    `description: ${name} — 誰か（学年・立場）と，この内容についての出発点を一行で`,
    'primary: true',
    '---',
    '',
    `# ${name}`,
    '',
    '## 誰か',
    '- 学年・所属・人数，この授業（発表）がその人にとって何か（必修か，なぜ聞くのか）',
    '',
    '## すでに知っていること',
    '- 前提にしてよいこと（受けた授業，使える数学・道具）',
    '',
    '## 知らないこと・つまずくこと',
    '- 前提にできないこと，よく誤解すること，置いていかれやすい所',
    '',
    '## 意外なこと・想像しにくいこと',
    '- この人の予想や直感と逆になること，見たことのない抽象的なもの（一度では入らない．予想 → 外れる例 → 考える時間 → 理由，あとでもう一度）',
    '',
    '## 頭に置ける量・覚えていられること',
    '- 1 枚で覚えておける新しいことの数，似た言葉の区別，一度聞いただけのことがいつまで残るか（何枚・何分），前の回のことをどれだけ覚えているか，集中が続く時間',
    '',
    '## 関心・動機',
    '- 何に興味があり，何のために聞くか',
    '',
    '## これまでの反応',
    '- クイズの誤答，授業中の質問，感想（日付と回を添えて書き足していく）',
    '',
    '## 届くもの',
    '- この人に効いた説明の仕方（極端な例，数を入れた式，図，身近な場面…）',
    '',
  ].join('\n');
}

/** The personas for the slide spec / a reviewer: their text, at most `cap` characters
 *  in all (the primary ones first). */
function describeAudience(list, cap = 20000) {
  let left = cap;
  const out = [];
  for (const p of list) {
    if (left <= 0) break;
    const text = p.body.length > left ? `${p.body.slice(0, left)}…` : p.body;
    left -= text.length;
    out.push({ name: p.name, description: p.description, ...(p.primary ? { primary: true } : {}), from: p.from || p.configDir, path: p.path, ...(p.problem ? { problem: p.problem } : {}), text });
  }
  return out;
}

module.exports = { DIR, NEW_DIR, NAME_RE, parseAudience, listAudience, findAudience, audienceTemplate, describeAudience };
