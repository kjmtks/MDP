'use strict';
// What a deck may name from the repositories linked into the workspace (2026-12-25, the
// author: 対応するタブなどで，どのペルソナや知識グラフを使うか，スキルを使うかを UI で選んで
// デッキに書き込むようにもしたい). A git link (`<name>.mdpgitrepos`, app/gitLink.cjs) shows a
// repository as a folder, but the file tree lists its contents only once it is opened, so the
// panels that offer a deck's personas (@personas) and knowledge graphs (@knowledge) ask here:
// the git links at the workspace root, directly in each `.mdp` of the deck's chain and in each
// such `.mdp`'s folder — e.g. `.mdp/ペルソナ.mdpgitrepos` (a KJPortal project's persona library)
// or `逆問題のナレッジグラフ.mdpgitrepos` (a knowledge-graph repository) — and what is in them.
// Pure over a `list(rel)` → [{name, isDir}] (mdplink.vfsList of a resolved path).

const GITLINK_RE = /\.mdpgitrepos$/i;
const DEPTH = 3;          // folders below a link that are looked into
const ENTRIES = 400;      // entries looked at in one link and below

const dirOf = (path) => String(path || '').split('/').slice(0, -1).join('/');
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The places to look in for links, for a deck whose `.mdp` chain is `chain` (root → nearest):
 *  the workspace root, each `.mdp`, each `.mdp`'s folder — once each, in that order. */
function linkPlaces(chain) {
  const out = [''];
  for (const c of Array.isArray(chain) ? chain : []) {
    const cdir = String(c || '').replace(/\/+$/, '');
    if (!cdir) continue;
    for (const p of [dirOf(cdir), cdir]) if (!out.includes(p)) out.push(p);
  }
  return out;
}

/** The git links in `places` → [{path, name (without .mdpgitrepos), place}], in place order
 *  then by name. A place that cannot be listed gives none. */
async function gitLinksIn(places, list) {
  const out = [];
  const seen = new Set();
  for (const place of places) {
    let entries;
    try { entries = await list(place); } catch { continue; }
    for (const e of [...entries].sort(byName)) {
      if (e.isDir || !GITLINK_RE.test(e.name) || e.name.startsWith('.')) continue;
      const path = place ? `${place}/${e.name}` : e.name;
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ path, name: e.name.replace(GITLINK_RE, ''), place });
    }
  }
  return out;
}

/** The files matching `re` in `dir` and below (a link inside is not followed), at most DEPTH
 *  folders down and ENTRIES entries; dot-entries skipped → {files: [workspace paths], truncated?}.
 *  Throws when `dir` itself cannot be listed (a link that cannot be read). */
async function filesUnder(dir, list, re, { depth = DEPTH, entries = ENTRIES } = {}) {
  const files = [];
  let left = entries;
  let truncated = false;
  const walk = async (d, level) => {
    const got = await list(d);
    const subs = [];
    for (const e of [...got].sort(byName)) {
      if (left-- <= 0) { truncated = true; break; }
      if (e.name.startsWith('.')) continue;
      const path = d ? `${d}/${e.name}` : e.name;
      if (!e.isDir) { if (re.test(e.name)) files.push(path); continue; }
      if (level < depth && e.name !== 'node_modules') subs.push(path);
    }
    for (const s of subs) await walk(s, level + 1).catch(() => { /* a folder that cannot be read */ });
  };
  await walk(dir, 0);
  return { files: files.sort(), ...(truncated ? { truncated: true } : {}) };
}

/** A path inside a link, as the link's own folders name it ('' = the link's root). */
const relIn = (linkPath, path) => (path === linkPath ? '' : String(path).slice(linkPath.length + 1));

module.exports = { GITLINK_RE, linkPlaces, gitLinksIn, filesUnder, relIn, dirOf };
