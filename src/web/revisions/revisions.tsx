import './revisions.css';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildReview, parseLog, applyDecisions, reviewKey, wordDiff, type Change, type Review, type ReviewInput } from './model.ts';
import { useTheme } from '../theme.tsx';
import { browserStorage } from '../storage.ts';
import { t } from '../i18n.ts';
import exampleText from '../../../examples/revision-review/revised.md?raw';
import exampleBase from '../../../examples/revision-review/draft.md?raw';
import exampleLog from '../../../examples/revision-review/changes.jsonl?raw';

/* The revision review page: the whole document with every change highlighted
 * in its stage's colour and numbered. A number opens the change's stage,
 * reason and word diff, where it can be accepted or rejected; the list beside
 * the text groups the changes by stage, and changes to other files have a
 * section of their own. Decisions stay in this browser; the reviewed text is
 * downloaded with rejected changes put back. */

type Decision = 'accept' | 'reject';
const STAGE_COLOURS = 6;
const stageClass = (review: Review, k: number) => review.unlogged && k === review.stages.length - 1 ? 'rv-su' : `rv-s${k % STAGE_COLOURS}`;
const stageName = (review: Review, k: number) => review.generated && k === review.stages.length - 1 ? t(review.stages[k]) : review.stages[k];
const example = (): ReviewInput => ({ text: exampleText, base: exampleBase, log: parseLog(exampleLog), name: 'revised.md' });

interface Block { kind: 'h' | 'p' | 'li' | 'pre'; level?: number; ranges: [number, number][]; start: number; next: number }

/** Paragraph-level blocks with their offsets; Markdown heading and list markers are left out of the ranges. */
function blocks(text: string): Block[] {
  const spans: [number, number][] = [];
  let start = 0;
  for (const m of text.matchAll(/\n[ \t]*\n\s*/g)) { spans.push([start, m.index!]); start = m.index! + m[0].length; }
  spans.push([start, text.length]);
  const kept = spans.filter(([a, b]) => text.slice(a, b).trim());
  return kept.map(([a, b], i) => {
    const src = text.slice(a, b), next = kept[i + 1]?.[0] ?? text.length + 1;
    const heading = /^(#{1,6})[ \t]+/.exec(src);
    if (heading) return { kind: 'h', level: heading[1].length, ranges: [[a + heading[0].length, b]], start: a, next };
    if (/^(```|~~~|\$\$|\||    )/.test(src)) return { kind: 'pre', ranges: [[a, b]], start: a, next };
    const lines = [...src.matchAll(/[^\n]+/g)];
    if (lines.every(l => /^\s*([-*+]|\d+[.)])\s+/.test(l[0]))) {
      return { kind: 'li', ranges: lines.map(l => { const lead = /^\s*([-*+]|\d+[.)])\s+/.exec(l[0])![0].length; return [a + l.index! + lead, a + l.index! + l[0].length] as [number, number]; }), start: a, next };
    }
    return { kind: 'p', ranges: [[a, b]], start: a, next };
  });
}

function Diff({ before, after }: { before: string; after: string }) {
  return <div className="rv-diff">{wordDiff(before, after).map((p, i) => p.kind === 'same' ? <Fragment key={i}>{p.text}</Fragment> : p.kind === 'del' ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>)}</div>;
}

function Decide({ value, onChange }: { value?: Decision; onChange: (d?: Decision) => void }) {
  return <div className="rv-decide" role="group" aria-label={t('Decision')}>
    <button type="button" className="rv-accept" aria-pressed={value === 'accept'} onClick={() => onChange(value === 'accept' ? undefined : 'accept')}>{t('Accept')}</button>
    <button type="button" className="rv-reject" aria-pressed={value === 'reject'} onClick={() => onChange(value === 'reject' ? undefined : 'reject')}>{t('Reject')}</button>
  </div>;
}

function Loader({ onLoad, onCancel }: { onLoad: (input: ReviewInput) => void; onCancel?: () => void }) {
  const [text, setText] = useState(''), [log, setLog] = useState(''), [base, setBase] = useState(''), [name, setName] = useState(''), [error, setError] = useState('');
  const read = (set: (s: string) => void, named?: boolean) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    set(await file.text()); if (named) setName(file.name);
  };
  const submit = () => {
    try {
      if (!text.trim()) throw new Error(t('Add the revised document first.'));
      if (!log.trim() && !base.trim()) throw new Error(t('Add a change log, an earlier version, or both.'));
      onLoad({ text, name: name.trim(), log: log.trim() ? parseLog(log) : undefined, base: base.trim() ? base : undefined });
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  const field = (id: string, label: string, hint: string, value: string, set: (s: string) => void, accept: string, named?: boolean) => <div className="rv-field">
    <label htmlFor={id}>{label}</label>
    <p className="rv-hint">{hint}</p>
    <input type="file" accept={accept} onChange={read(set, named)} aria-label={t('{what} from a file', { what: label })}/>
    <textarea id={id} value={value} onChange={e => set(e.target.value)} rows={5} spellCheck={false}/>
  </div>;
  return <section className="rv-load" aria-label={t('Open a revision')}>
    <h2>{t('Open a Revision')}</h2>
    <p className="rv-hint">{t('Paste or choose the revised document, then a change log, the earlier version, or both. With both, each difference is matched to the log line whose new text contains it.')}</p>
    <div className="rv-fields">
      {field('rv-text', t('Revised document'), t('Markdown or plain text.'), text, setText, '.md,.markdown,.txt,.tex', true)}
      {field('rv-log', t('Change log'), t('JSON lines: stage, file, location, before, after, reason, owner_text.'), log, setLog, '.jsonl,.json,.txt')}
      {field('rv-base', t('Earlier version'), t('Optional. Differences missing from the log are listed as unlogged.'), base, setBase, '.md,.markdown,.txt,.tex')}
    </div>
    <label className="rv-name">{t('Document file name')} <input value={name} onChange={e => setName(e.target.value)} placeholder="paper.md"/></label>
    {error && <p className="rv-error" role="alert">{error}</p>}
    <div className="rv-load-actions">
      <button type="button" className="rv-primary" onClick={submit}>{t('Show Changes')}</button>
      <button type="button" onClick={() => onLoad(example())}>{t('Open the Example')}</button>
      {onCancel && <button type="button" onClick={onCancel}>{t('Cancel')}</button>}
    </div>
  </section>;
}

export function RevisionApp() {
  const { resolved, setTheme } = useTheme();
  const params = new URLSearchParams(location.search);
  const [input, setInput] = useState<ReviewInput | null>(() => params.has('example') ? example() : null);
  const [loading, setLoading] = useState(false);
  const review = useMemo(() => input ? buildReview(input) : null, [input]);
  const key = review ? 'papilot:revisions:' + reviewKey(review) : '';
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  useEffect(() => { try { setDecisions(key ? JSON.parse(browserStorage.getItem(key) || '{}') : {}); } catch { setDecisions({}); } }, [key]);
  const decide = (id: string, d?: Decision) => setDecisions(old => {
    const next = { ...old }; if (d) next[id] = d; else delete next[id];
    if (key) browserStorage.setItem(key, JSON.stringify(next));
    return next;
  });
  const [filter, setFilter] = useState<number | null>(null);
  const [open, setOpen] = useState<{ id: string; pinned: boolean; x: number; y: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const openRef = useRef(open); openRef.current = open;
  const leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const byId = useMemo(() => new Map(review?.changes.map(c => [c.id, c]) || []), [review]);

  const show = (id: string, anchor: Element | null, pinned: boolean) => {
    const r = anchor?.getBoundingClientRect();
    setOpen({ id, pinned, x: r ? r.left : 16, y: r ? r.bottom : 80 });
  };
  // Keep the card on screen once its size is known.
  useEffect(() => {
    const el = card.current; if (!el || !open || innerWidth <= 640) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = Math.min(Math.max(12, open.x - 20), innerWidth - w - 12), y = open.y + 8;
    if (y + h > innerHeight - 8) y = Math.max(8, open.y - h - 30);
    el.style.left = x + 'px'; el.style.top = y + 'px';
  });
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    const click = (e: MouseEvent) => { const target = e.target as Element; if (open.pinned && !card.current?.contains(target) && !target.closest('.rv-mk, mark.rv-hl, .rv-side a')) setOpen(null); };
    const scroll = () => { if (!open.pinned) setOpen(null); };
    addEventListener('keydown', key); addEventListener('click', click); addEventListener('scroll', scroll, { passive: true });
    return () => { removeEventListener('keydown', key); removeEventListener('click', click); removeEventListener('scroll', scroll); };
  }, [open]);

  const hover = useMemo(() => matchMedia('(hover: hover) and (pointer: fine)').matches, []);
  const dim = (c: Change) => filter !== null && c.stageIndex !== filter;

  const documentView = useMemo(() => {
    if (!review) return null;
    const { text } = review;
    const hunks = review.inText.flatMap(c => c.hunks.map(h => ({ ...h, change: c }))).sort((a, b) => a.start - b.start);
    const marked = new Set<string>();
    const render = (block: Block, [a, b]: [number, number], last: boolean): ReactNode[] => {
      const out: ReactNode[] = [];
      let pos = a;
      // Markdown bold and italics: the markers are hidden and the text between them styled.
      const hidden: [number, number][] = [], styles: [number, number, 'strong' | 'em'][] = [];
      if (block.kind !== 'pre') for (const m of text.slice(a, b).matchAll(/\*\*(?=\S)([^]*?\S)\*\*|(?<![*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g)) {
        const at = a + m.index!, w = m[1] !== undefined ? 2 : 1, end = at + m[0].length;
        hidden.push([at, at + w], [end - w, end]); styles.push([at + w, end - w, w === 2 ? 'strong' : 'em']);
      }
      let n = 0;
      const styled = (from: number, to: number): ReactNode[] => {
        if (!hidden.length) return [text.slice(from, to)];
        const cuts = [...new Set([from, to, ...hidden.flat(), ...styles.flatMap(x => [x[0], x[1]])].filter(x => x >= from && x <= to))].sort((x, y) => x - y);
        const nodes: ReactNode[] = [];
        for (let k = 0; k + 1 < cuts.length; k++) {
          const [x, y] = [cuts[k], cuts[k + 1]];
          if (hidden.some(([h0, h1]) => h0 <= x && y <= h1)) continue;
          let node: ReactNode = text.slice(x, y);
          for (const [s0, s1, tag] of styles) if (s0 <= x && y <= s1) node = tag === 'strong' ? <strong key={'s' + n++}>{node}</strong> : <em key={'e' + n++}>{node}</em>;
          nodes.push(typeof node === 'string' ? <Fragment key={'t' + n++}>{node}</Fragment> : node);
        }
        return nodes;
      };
      for (const h of hunks) {
        const zero = h.start === h.end;
        // A deletion between blocks belongs to the end of the block before it.
        const inside = zero ? h.start >= a && (h.start < b || (last && h.start < block.next)) : h.start < b && h.end > a;
        if (!inside) continue;
        const s = Math.min(Math.max(h.start, a, pos), b), e = zero ? s : Math.max(s, Math.min(h.end, b));
        if (!zero && e === s) continue;
        if (s > pos) out.push(...styled(pos, s));
        const c = h.change, cls = stageClass(review, c.stageIndex), d = decisions[c.id];
        const state = `${dim(c) ? ' rv-dim' : ''}${d ? ' rv-' + d : ''}`;
        if (!marked.has(c.id)) {
          marked.add(c.id);
          out.push(<button key={'m' + c.id} type="button" id={'rv-m' + c.id} className={`rv-mk ${cls}${state}`} aria-label={t('Change {n}', { n: c.label })}
            onClick={e => { e.stopPropagation(); if (openRef.current?.id === c.id && openRef.current.pinned) setOpen(null); else show(c.id, e.currentTarget, true); }}
            onMouseEnter={hover ? e => { clearTimeout(leave.current); if (!openRef.current?.pinned) show(c.id, e.currentTarget, false); } : undefined}
            onMouseLeave={hover ? () => { leave.current = setTimeout(() => setOpen(o => o?.pinned ? o : null), 200); } : undefined}>{d === 'accept' ? '✓' : d === 'reject' ? '✕' : ''}{c.label}</button>);
        }
        const pick = (e: React.MouseEvent) => { e.stopPropagation(); show(c.id, document.getElementById('rv-m' + c.id), true); };
        out.push(zero
          ? <mark key={'d' + h.start + c.id} className={`rv-hl rv-gone ${cls}${state}`} title={t('Deleted: {text}', { text: h.removed.trim() })} onClick={pick}>⌫</mark>
          : <mark key={'h' + h.start + c.id} className={`rv-hl ${cls}${state}`} onClick={pick}>{styled(s, e)}</mark>);
        pos = e;
      }
      if (pos < b) out.push(...styled(pos, b));
      return out;
    };
    return blocks(text).map((block, i) => {
      const parts = block.ranges.map((r, k) => render(block, r, k === block.ranges.length - 1));
      if (block.kind === 'h') { const H = `h${Math.min(6, (block.level || 1) + 1)}` as 'h2'; return <H key={i}>{parts[0]}</H>; }
      if (block.kind === 'li') return <ul key={i}>{parts.map((p, k) => <li key={k}>{p}</li>)}</ul>;
      if (block.kind === 'pre') return <pre key={i}>{parts[0]}</pre>;
      return <p key={i} className={/^\*\*(Figure|Table|Fig\.)/.test(text.slice(block.start, block.start + 12)) ? 'rv-caption' : undefined}>{parts[0]}</p>;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review, decisions, filter, hover]);

  if (!review || loading) return <div className="rv"><header className="rv-top"><h1>{t('Revision Review')}</h1></header>
    <Loader onLoad={value => { setInput(value); setLoading(false); setOpen(null); setFilter(null); }} onCancel={review ? () => setLoading(false) : undefined}/></div>;

  const counts = review.stages.map((_, k) => review.changes.filter(c => c.stageIndex === k).length);
  const owner = review.changes.filter(c => c.owner).length;
  const accepted = Object.values(decisions).filter(d => d === 'accept').length, rejected = Object.values(decisions).filter(d => d === 'reject').length;
  const current = open ? byId.get(open.id) : undefined;
  const save = (name: string, body: string, type: string) => {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const docName = input?.name || 'document.md';
  const jump = (c: Change, e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const target = document.getElementById(c.hunks.length ? 'rv-m' + c.id : 'rv-o' + c.id);
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    target.classList.remove('rv-flash'); void (target as HTMLElement).offsetWidth; target.classList.add('rv-flash');
    if (c.hunks.length) setTimeout(() => show(c.id, target, true), 350);
  };

  return <div className="rv">
    <header className="rv-top">
      <div className="rv-title">
        <h1>{t('Revision Review')}</h1>
        <p className="rv-meta">{input?.name ? input.name + ' · ' : ''}{t('{n} changes', { n: review.changes.length })} · {t('{n} in the text', { n: review.inText.length })}{review.outside.length ? ' · ' + t('{n} outside it', { n: review.outside.length }) : ''}{owner ? ' · ' + t("{n} edit the author's text", { n: owner }) : ''} · {t('{a} accepted, {r} rejected', { a: accepted, r: rejected })}</p>
      </div>
      <div className="rv-actions">
        <button type="button" onClick={() => setLoading(true)}>{t('Open Another')}</button>
        <button type="button" onClick={() => save(docName.replace(/(\.[^./\\]+)?$/, '.reviewed$1'), applyDecisions(review, id => decisions[id] === 'reject'), 'text/plain')} title={t('The document with rejected changes put back')}>{t('Download Result')}</button>
        <button type="button" onClick={() => save('decisions.jsonl', review.changes.map(c => JSON.stringify({ change: c.label, stage: c.stage, file: c.file, location: c.location, decision: decisions[c.id] || 'pending' })).join('\n') + '\n', 'application/json')}>{t('Export Decisions')}</button>
        <button type="button" onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')} aria-label={t('Switch to the {theme} theme', { theme: resolved === 'dark' ? t('light') : t('dark') })}>{resolved === 'dark' ? '☀' : '☾'}</button>
      </div>
      <div className="rv-filters" role="group" aria-label={t('Show one stage')}>
        <button type="button" className="rv-chip rv-all" aria-pressed={filter === null} onClick={() => { setFilter(null); setOpen(null); }}>{t('All Stages')} <b>{review.changes.length}</b></button>
        {review.stages.map((s, k) => <button key={s} type="button" className={`rv-chip ${stageClass(review, k)}`} aria-pressed={filter === k} onClick={() => { setFilter(filter === k ? null : k); setOpen(null); }}><i/>{stageName(review, k)} <b>{counts[k]}</b></button>)}
      </div>
    </header>
    <div className="rv-layout">
      <main className="rv-main">
        <article className="rv-paper">{documentView}</article>
        {review.outside.some(c => !dim(c)) && <section className="rv-outside" aria-labelledby="rv-outside">
          <h2 id="rv-outside">{t('Changes Outside the Text')}</h2>
          <p className="rv-hint">{t('Changes to other files, and logged changes that could not be placed in the document.')}</p>
          {review.outside.filter(c => !dim(c)).map(c => <article key={c.id} id={'rv-o' + c.id} className={`rv-ocard ${stageClass(review, c.stageIndex)}`}>
            <header><span className="rv-n">{c.label}</span><span className="rv-pill">{stageName(review, c.stageIndex)}</span>{c.owner && <span className="rv-owner">{t("Author's text")}</span>}</header>
            <p className="rv-loc"><code>{c.file}</code>{c.location ? ' · ' + c.location : ''}</p>
            {c.missing && <p className="rv-missing">{t('Not placed: {why}.', { why: t(c.missing) })}</p>}
            {c.reason && <p><b>{t('Reason')}</b> {c.reason}</p>}
            <Diff before={c.before} after={c.after}/>
            <Decide value={decisions[c.id]} onChange={d => decide(c.id, d)}/>
          </article>)}
        </section>}
      </main>
      <aside className="rv-side" aria-label={t('Changes by stage')}>
        <h2>{t('Changes by Stage')}</h2>
        {review.stages.map((s, k) => filter !== null && filter !== k ? null : <div key={s} className={`rv-group ${stageClass(review, k)}`}>
          <h3><i/>{stageName(review, k)} <span>{counts[k]}</span></h3>
          <ol>{review.changes.filter(c => c.stageIndex === k).map(c => <li key={c.id} className={decisions[c.id] ? 'rv-' + decisions[c.id] : undefined}>
            <a href={'#' + (c.hunks.length ? 'rv-m' : 'rv-o') + c.id} onClick={e => jump(c, e)}><b>{c.label}</b> {c.location || (c.after || c.before).trim().slice(0, 60)}{!c.hunks.length && <em> · {c.missing ? t('not placed') : c.file}</em>}</a>
          </li>)}</ol>
        </div>)}
      </aside>
    </div>
    {current && <div ref={card} className={`rv-card ${stageClass(review, current.stageIndex)}`} role="dialog" aria-label={t('Change {n}', { n: current.label })}
      style={{ left: open!.x, top: open!.y + 8 }} onMouseEnter={() => { clearTimeout(leave.current); setOpen(o => o && { ...o, pinned: true }); }}>
      <div className="rv-card-head"><span className="rv-n">#{current.label}</span><span className="rv-pill">{stageName(review, current.stageIndex)}</span>{current.owner && <span className="rv-owner">{t("Author's text")}</span>}
        <button type="button" className="rv-x" aria-label={t('Close')} onClick={() => setOpen(null)}>×</button></div>
      {(current.file || current.location) && <p className="rv-loc">{[current.file, current.location].filter(Boolean).join(' · ')}</p>}
      {current.reason ? <p><b>{t('Reason')}</b> {current.reason}</p> : current.id.startsWith('u') && review.unlogged ? <p className="rv-missing">{t('No line of the change log covers this difference.')}</p> : null}
      <Diff before={current.before} after={current.after}/>
      <Decide value={decisions[current.id]} onChange={d => decide(current.id, d)}/>
    </div>}
  </div>;
}
