import { useEffect, useMemo, useState } from 'react';
import { loadSources, documentParagraphs, renderLatex, wordDiff, type Paragraph } from './latex.ts';
import { toPlain } from './deai/plain.ts';

/* Before/after view: the paper as it was at a chosen commit, aligned with
 * the current paragraphs, so each one can be read as it was, as it is, or as
 * a word diff; deleted paragraphs are listed on their own. */

export interface Commit { hash: string; date: string; subject: string }
export interface Pair { before?: Paragraph; status: 'same' | 'changed' | 'new' }
type Api = <T>(route: string, body?: unknown) => Promise<T>;

const words = (src: string) => new Set(src.toLowerCase().match(/[a-z0-9]+/g) || []);
const jaccard = (a: Set<string>, b: Set<string>) => { let common = 0; for (const w of a) if (b.has(w)) common++; return common / Math.max(1, a.size + b.size - common); };

/** Pairs each current paragraph with its earlier version: identical text
 *  first, then the most similar unmatched paragraph, searched near its place. */
export function align(base: Paragraph[], cur: Paragraph[]): { pairs: Record<string, Pair>; deleted: Paragraph[] } {
  const taken = new Set<number>(), pairs: Record<string, Pair> = {};
  const bySrc = new Map<string, number[]>();
  base.forEach((p, i) => bySrc.set(p.src, [...(bySrc.get(p.src) || []), i]));
  const position: number[] = [];
  cur.forEach((p, j) => {
    const i = (bySrc.get(p.src) || []).find(k => !taken.has(k));
    if (i !== undefined) { taken.add(i); pairs[p.key] = { before: base[i], status: 'same' }; position[j] = i; }
  });
  const sets = base.map(p => words(p.src));
  cur.forEach((p, j) => {
    if (pairs[p.key]) return;
    const prev = position.slice(0, j).filter(x => x !== undefined).pop() ?? -1;
    const mine = words(p.src);
    let best = -1, score = 0.3;
    base.forEach((_, i) => {
      if (taken.has(i)) return;
      const s = jaccard(mine, sets[i]) - (i < prev ? 0.15 : 0) - Math.min(0.15, Math.abs(i - prev - 1) * 0.01);
      if (s > score) { score = s; best = i; }
    });
    if (best >= 0) { taken.add(best); position[j] = best; pairs[p.key] = { before: base[best], status: 'changed' }; }
    else pairs[p.key] = { status: 'new' };
  });
  return { pairs, deleted: base.filter((_, i) => !taken.has(i)) };
}

/** The paragraphs of the paper at a commit, read through git. */
export function useBaseline(projectId: string, main: string, rev: string, macros: Record<string, string>, api: Api) {
  const [paras, setParas] = useState<Paragraph[] | null>(null);
  useEffect(() => {
    setParas(null);
    if (!rev || !main || !projectId) return;
    let stop = false;
    (async () => {
      const fetchFile = async (file: string) => {
        const r = await api<{ text: string | null }>(`/api/focus/${projectId}/at?file=${encodeURIComponent(file)}&rev=${rev}`);
        if (r.text === null) throw new Error('missing');
        return { text: r.text, revision: rev };
      };
      try { const s = await loadSources(main, fetchFile); if (!stop) setParas(documentParagraphs(main, s.files, macros)); }
      catch { if (!stop) setParas([]); }
    })();
    return () => { stop = true; };
  }, [projectId, main, rev, macros, api]);
  return paras;
}

export function BaselinePicker({ commits, first, dirty, value, onChange }: { commits: Commit[]; first: string; dirty: boolean; value: string; onChange: (rev: string) => void }) {
  const head = commits[0]?.hash;
  return <label className="fx-meta fx-inline" title="选一个 Git 版本,和现在的稿子逐段对比改了什么">和旧版对比 <select value={value} onChange={e => onChange(e.target.value)}>
    <option value="">不对比</option>
    {first && <option value={first}>主文件最早的版本(导入时)</option>}
    {head && <option value={head}>{dirty ? '上次提交(看未提交的改动)' : '上次提交'}</option>}
    {commits.slice(1, 15).map(c => <option key={c.hash} value={c.hash}>{c.date.slice(5, 16).replace('T', ' ')} · {c.subject.slice(0, 40)}</option>)}
  </select></label>;
}

/** The header line: what changed against the baseline, and the deleted paragraphs. */
export function CompareSummary({ pairs, deleted, macros, labels, onlyChanged, setOnlyChanged }: {
  pairs: Record<string, Pair>; deleted: Paragraph[]; macros: Record<string, string>; labels: Record<string, string>; onlyChanged: boolean; setOnlyChanged: (v: boolean) => void;
}) {
  const changed = Object.values(pairs).filter(p => p.status === 'changed').length, added = Object.values(pairs).filter(p => p.status === 'new').length;
  return <div className="fx-cmp-head">
    <span>和基准相比:改了 <b>{changed}</b> 段,新增 <b>{added}</b> 段,删除 <b>{deleted.length}</b> 段</span>
    <button type="button" className="fx-chip" aria-pressed={onlyChanged} title="隐藏没改过的段落" onClick={() => setOnlyChanged(!onlyChanged)}>只看改过的段落</button>
    {deleted.length > 0 && <details className="fx-cmp-deleted"><summary>看删掉的段落</summary>
      {deleted.map(p => <div key={p.key} className="fx-text fx-del-block"><span className="fx-pid">原 ¶{p.index} · {p.section}</span><span dangerouslySetInnerHTML={{ __html: renderLatex(p.src, macros, labels) }}/></div>)}
    </details>}
  </div>;
}

/** One paragraph's earlier version, current version, or word diff. */
export function CompareText({ pair, src, macros, labels, current }: { pair: Pair; src: string; macros: Record<string, string>; labels: Record<string, string>; current: string }) {
  const [view, setView] = useState<'before' | 'after' | 'diff'>(pair.status === 'changed' ? 'diff' : 'after');
  useEffect(() => { setView(pair.status === 'changed' ? 'diff' : 'after'); }, [pair.status]);
  const before = useMemo(() => pair.before ? renderLatex(pair.before.src, macros, labels) : '', [pair.before, macros, labels]);
  const diff = useMemo(() => pair.before && pair.status === 'changed' ? wordDiff(toPlain(pair.before.src, macros), toPlain(src, macros)) : [], [pair, src, macros]);
  if (pair.status === 'same') return <div className="fx-text" dangerouslySetInnerHTML={{ __html: current }}/>;
  if (pair.status === 'new') return <><span className="fx-cmp-badge">新增段落</span><div className="fx-text fx-ins-block" dangerouslySetInnerHTML={{ __html: current }}/></>;
  return <>
    <span className="fx-seg fx-cmp-seg" role="group" aria-label="这段怎么显示">
      <button type="button" aria-pressed={view === 'before'} onClick={() => setView('before')}>原文</button>
      <button type="button" aria-pressed={view === 'after'} onClick={() => setView('after')}>修改后</button>
      <button type="button" aria-pressed={view === 'diff'} onClick={() => setView('diff')}>对比</button>
    </span>
    {view === 'before' && <div className="fx-text" dangerouslySetInnerHTML={{ __html: before }}/>}
    {view === 'after' && <div className="fx-text" dangerouslySetInnerHTML={{ __html: current }}/>}
    {view === 'diff' && <div className="fx-text fx-cmp-diff">{diff.map((part, k) => <span key={k} className={'fx-' + part.kind}>{part.text}</span>)}</div>}
  </>;
}
