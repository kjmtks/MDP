import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { apiClient } from '../../../api/apiClient';
import { richHtml } from '../../review/richHtml';
import type { AiJob, TranscriptEntry } from './jobTypes';
import { t, tRich, useLang } from '../../../i18n';

// A job's transcript (app/aiJobs.cjs, written by app/aiRunner.cjs from claude -p's
// stream, and by an AI client's update_ai_job {note, thought}): what was asked, the AI's
// words (Markdown, TeX by KaTeX, ```mermaid diagrams, ```svg pictures), its thinking
// (summaries, folded), each tool call with its input (folded), errors, the pictures a
// tool gave it (a rendered slide), the subagents' words, and the person's messages.

// kept while MDP runs: a card folded and opened again does not read everything again
const txCache = new Map<string, TranscriptEntry[]>();
const imgCache = new Map<string, string>();
const remember = <T,>(m: Map<string, T>, k: string, v: T, max: number) => {
  m.delete(k);
  m.set(k, v);
  while (m.size > max) m.delete(m.keys().next().value as string);
};

/** A Mermaid picture's own size, from its viewBox: its <svg> says width="100%", so as an
 *  <img> it has none — it filled a maximized panel (letters 90 px high), and in a
 *  fit-content box it came out 0 × 0. */
const svgBoxOf = (src: string): { w: number; h: number } | null => {
  const m = /^data:image\/svg\+xml;base64,(.*)$/.exec(src);
  if (!m) return null;
  try {
    const text = new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
    const vb = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(text);
    const w = vb ? parseFloat(vb[1]) : 0;
    const h = vb ? parseFloat(vb[2]) : 0;
    return w > 0 && h > 0 ? { w, h } : null;
  } catch { return null; }
};
const DIAGRAM_MAX_H = 480;

/** Markdown + TeX, then the diagrams: ```mermaid drawn by the slides' Mermaid (loaded
 *  only when one is there; at its own size, at most DIAGRAM_MAX_H high, smaller in a
 *  narrow panel), ```svg shown as a picture — an <img> runs nothing, and the SVG is
 *  sanitized all the same. */
const RichBlock: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
  const html = useMemo(() => richHtml(text, true), [text]);
  // ONE object per text: React 19 sets innerHTML again whenever this prop is a new
  // object — that would put the diagrams drawn below back to their code
  const inner = useMemo(() => ({ __html: html }), [html]);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.querySelectorAll('pre > code.language-svg').forEach((code) => {
      const svg = DOMPurify.sanitize(code.textContent || '', { USE_PROFILES: { svg: true, svgFilters: true } });
      if (!/^\s*<svg[\s>]/i.test(svg)) return;
      const img = document.createElement('img');
      img.className = 'mdp-tx-svg';
      img.alt = 'SVG';
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      code.parentElement?.replaceWith(img);
    });
    const mer = el.querySelectorAll('pre > code.language-mermaid');
    if (mer.length) {
      mer.forEach((code) => {
        const d = document.createElement('div');
        d.className = 'mermaid';
        d.textContent = code.textContent || '';
        code.parentElement?.replaceWith(d);
      });
      void import('../../slide/parser/mermaidPlugin').then((m) => m.processMermaid(el)).then(() => {
        el.querySelectorAll<HTMLImageElement>('.mermaid-img-wrapper img').forEach((img) => {
          const box = svgBoxOf(img.src);
          if (!box) return;
          img.style.width = `${Math.round(box.w * Math.min(1, DIAGRAM_MAX_H / box.h))}px`;
          img.parentElement?.classList.add('mdp-tx-sized');
        });
      }).catch(() => { /* left as text */ });
    }
  }, [html]);
  return <div ref={ref} className={`mdp-rich mdp-tx-rich${className ? ` ${className}` : ''}`} dangerouslySetInnerHTML={inner} />;
};

const TxImage: React.FC<{ jobId: string; n: number }> = ({ jobId, n }) => {
  useLang();
  const key = `${jobId}:${n}`;
  const [src, setSrc] = useState<string | null>(() => imgCache.get(key) ?? null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (imgCache.has(key)) return undefined;
    let alive = true;
    apiClient.aiCompute<{ dataUrl: string }>({ area: 'jobs', op: 'image', id: jobId, n })
      .then((r) => { remember(imgCache, key, r.dataUrl, 60); if (alive) setSrc(r.dataUrl); })
      .catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; };
  }, [jobId, n, key]);
  if (src === '') return <div className="mdp-tx-note">{t('(picture no longer kept)')}</div>;
  if (!src) return <div className="mdp-tx-img-wait" />;
  return (
    <img className={`mdp-tx-img${big ? ' big' : ''}`} src={src} alt={t('Picture {n} the AI looked at', { n })}
      title={big ? t('Smaller') : t('Larger')} onClick={() => setBig((b) => !b)} />
  );
};

const pretty = (s?: string) => {
  if (!s) return '';
  try { return JSON.stringify(JSON.parse(s), null, 1); } catch { return s; }
};
const oneLine = (s: string | undefined, n = 90) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const clock = (iso: string) => { try { return new Date(iso).toLocaleTimeString(); } catch { return ''; } };

const Entry: React.FC<{ e: TranscriptEntry; jobId: string }> = ({ e, jobId }) => {
  useLang();
  const sub = e.agent ? <span className="mdp-tx-agent">{e.agent}</span> : null;
  switch (e.kind) {
    case 'prompt':
      return (
        <details className={`mdp-tx-prompt${e.agent ? ' sub' : ''}`} title={clock(e.at)}>
          <summary>{e.agent ? tRich('Task for <0/>', { 0: <span className="mdp-tx-agent">{e.agent}</span> }) : t('Request to the AI')} <span className="mdp-tx-peek">{oneLine(e.text, 70)}</span></summary>
          <div className="mdp-tx-pre">{e.text}</div>
        </details>
      );
    case 'text':
      return (
        <div className={`mdp-tx-text${e.agent ? ' sub' : ''}`} title={clock(e.at)}>
          {sub}
          <RichBlock text={e.text || ''} />
        </div>
      );
    case 'thinking':
      return (
        <details className={`mdp-tx-think${e.agent ? ' sub' : ''}`} title={clock(e.at)}>
          <summary><span className="mdp-tx-think-label">{t('Thinking')}</span>{sub} <span className="mdp-tx-peek">{oneLine(e.text)}</span></summary>
          <RichBlock text={e.text || ''} />
        </details>
      );
    case 'tool':
      return (
        <details className={`mdp-tx-tool${e.agent ? ' sub' : ''}`} title={clock(e.at)}>
          <summary>{sub}{e.line || e.tool}</summary>
          {e.input && e.input !== '{}' && <pre>{pretty(e.input)}</pre>}
        </details>
      );
    case 'error':
      return <div className={`mdp-tx-error${e.agent ? ' sub' : ''}`} title={clock(e.at)}>{sub}✗ {e.text}</div>;
    case 'image':
      return <div className={`mdp-tx-pic${e.agent ? ' sub' : ''}`} title={clock(e.at)}>{sub}{e.n ? <TxImage jobId={jobId} n={e.n} /> : null}</div>;
    case 'you':
      return (
        <div className="mdp-tx-you" title={clock(e.at)}>
          <span className="mdp-tx-you-label">{t('You')}</span>
          <RichBlock text={e.text || ''} />
        </div>
      );
    default:
      return <div className="mdp-tx-note" title={clock(e.at)}>{e.text}</div>;
  }
};

/** The transcript of one job, read as it grows (`job.transcript.count`). */
export const TranscriptView: React.FC<{ job: AiJob; tall?: boolean }> = ({ job, tall }) => {
  useLang();
  const count = job.transcript?.count ?? 0;
  const [entries, setEntries] = useState<TranscriptEntry[]>(() => txCache.get(job.id) || []);
  const entriesRef = useRef(entries);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (count === entriesRef.current.length) return undefined;
    let alive = true;
    void (async () => {
      try {
        let next = count < entriesRef.current.length ? [] : entriesRef.current;
        for (let guard = 0; guard < 40; guard++) {
          const r = await apiClient.aiCompute<{ entries: TranscriptEntry[]; total: number }>({ area: 'jobs', op: 'transcript', id: job.id, from: next.length, max: 400 });
          if (!alive) return;
          next = [...next, ...r.entries];
          if (!r.entries.length || next.length >= r.total) break;
        }
        entriesRef.current = next;
        remember(txCache, job.id, next, 24);
        setEntries(next);
        setError(null);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => { alive = false; };
  }, [job.id, count]);

  // follow the end while the reader is there
  const boxRef = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const b = boxRef.current;
    if (b && stick.current) b.scrollTop = b.scrollHeight;
  }, [entries.length]);

  return (
    <div className={`mdp-tx${tall ? ' tall' : ''}`} ref={boxRef} data-tx={job.id}
      onScroll={() => { const b = boxRef.current; if (b) stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}>
      {entries.map((e) => <Entry key={e.i} e={e} jobId={job.id} />)}
      {job.transcript?.full && <div className="mdp-tx-note">{t('The transcript reached its size limit — later steps are only in the log.')}</div>}
      {error && <div className="mdp-tx-error">{error}</div>}
    </div>
  );
};
