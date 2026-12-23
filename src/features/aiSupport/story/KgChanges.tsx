import { Button } from '@mui/material';
import { t, useLang } from '../../../i18n';
import type { KgChangesOfGraph, KgNodeChange } from './storyTypes';

const shortOf = (c: { commit: string; short?: string }) => c.short || c.commit.slice(0, 7);

/** What changed in one node, in a few words each. Relations are shown from the node's side:
 *  → the node it points to, ← the node that points to it. */
function parts(c: KgNodeChange, labelOf: (id: string) => string): string[] {
  const out: string[] = [];
  const rel = (e: { source: string; target: string; relation: string }) => {
    const other = e.source === c.id ? `→ ${labelOf(e.target)}` : e.target === c.id ? `← ${labelOf(e.source)}` : `${labelOf(e.source)} → ${labelOf(e.target)}`;
    return e.relation ? `${other}（${e.relation}）` : other;
  };
  for (const w of c.what) {
    if (w === 'removed') out.push(t('removed from the graph'));
    else if (w === 'id') out.push(t('new id #{id} (was #{old})', { id: c.id, old: c.idWas || '' }));
    else if (w === 'name') out.push(t('renamed from “{old}”', { old: c.nameWas || '' }));
    else if (w === 'summary') out.push(t('summary changed'));
    else if (w === 'content') out.push(t('text changed'));
    else if (w === 'level' && c.level) out.push(t('level {from} → {to}', { from: c.level.from, to: c.level.to }));
    else if (w === 'relations') {
      for (const e of c.added || []) out.push(t('relation added: {rel}', { rel: rel(e) }));
      for (const e of c.removed || []) out.push(t('relation taken away: {rel}', { rel: rel(e) }));
    }
  }
  return out;
}

/** The head of the Story panel (spec §5.3): a graph read through a git link — changed in
 *  KJPortal — at a newer commit than this deck last saw, with the nodes its story names that
 *  changed since (each one a click away on the map) and 「確認した」, which takes them as seen. */
export function KgChangesBanner({ changes, busy, labelOf, onSelect, onConfirm }: {
  changes: KgChangesOfGraph[];
  busy: boolean;
  labelOf: (id: string) => string;
  onSelect: (key: string) => void;
  onConfirm: (path: string) => void;
}) {
  useLang();
  if (!changes.length) return null;
  return (
    <div className="mdp-story-banner mdp-story-kgchanges" data-banner="kg-changes">
      {changes.map((g) => (
        <div key={g.path} className="mdp-kgchg" data-kg={g.path}>
          <div className="mdp-kgchg-head">
            <span className="mdp-kgchg-title">
              {t('The knowledge graph “{name}” changed after this deck last saw it ({from} → {to}). What the story names:', { name: g.label || g.written, from: shortOf(g.seen), to: shortOf(g.now) })}
            </span>
            <span className="mdp-kgchg-acts">
              {g.portal && (
                <a className="mdp-ai-link" href={`${g.portal}?tab=history`} target="_blank" rel="noopener noreferrer" data-part="kgchg-history">{t('History in KJPortal')}</a>
              )}
              <Button size="small" variant="contained" disableElevation disabled={busy} sx={{ textTransform: 'none', flexShrink: 0 }}
                onClick={() => onConfirm(g.path)} data-act="kg-seen">{t('Checked')}</Button>
            </span>
          </div>
          <ul className="mdp-kgchg-list">
            {g.changes.map((c) => (
              <li key={c.id} data-node={c.id} data-what={c.what.join(' ')}>
                <button type="button" className="mdp-ai-link" onClick={() => onSelect(`#${c.id}`)}>{c.label}</button>
                {parts(c, labelOf).map((x, i) => <span key={i} className="mdp-kgchg-part">{x}</span>)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
