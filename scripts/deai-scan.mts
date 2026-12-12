/* AI-trace scan CLI.
 *
 *   node --import tsx scripts/deai-scan.mts <file.tex|file.md> [--glossary names.json] [--appendix] [--out report.md]
 *
 * Runs the focus view's AI-trace check on every paragraph of a paper and
 * prints the document score, one line per finding (line:col kind name
 * snippet), then the rare words and the lexicon terms with their counts.
 * A .tex file is split the way the focus view splits it, files it inputs
 * included: from the abstract to \appendix, or to the end with --appendix.
 * Listings and verbatim blocks are never read. --glossary names the paper's
 * own terms (an array of names, or an object whose keys are names), which the
 * rare-word check leaves alone. --out also writes the report as Markdown.
 * See docs/ai-detection.md. */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { analyze, band, properNames, type Hit } from '../src/web/focus/deai/analyzer.ts';
import { codeTerms, toPlain, words } from '../src/web/focus/deai/plain.ts';
import { documentParagraphs, loadSources, type Paragraph } from '../src/web/focus/latex.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const glossaryFile = flag('--glossary'), out = flag('--out'), appendix = args.includes('--appendix');
const file = args.find(a => !a.startsWith('--'));
if (!file) {
  console.error('usage: node --import tsx scripts/deai-scan.mts <file.tex|file.md> [--glossary names.json] [--appendix] [--out report.md]');
  process.exit(2);
}
const glossary = glossaryFile ? JSON.parse(readFileSync(glossaryFile, 'utf8')) as string[] | Record<string, unknown> : [];
const names = Array.isArray(glossary) ? glossary : Object.keys(glossary);

/** Markdown paragraphs: blocks between blank lines, without front matter, fenced code, tables and markup. */
function markdownParagraphs(name: string, text: string): Paragraph[] {
  const lines = text.split(/\r?\n/), found: Paragraph[] = [];
  let block: string[] = [], blockLine = 0, fence = false, section = '';
  const flush = () => {
    const src = block.join('\n');
    block = [];
    if (src.split(/\s+/).filter(Boolean).length >= 8 && !/^\s*\|/.test(src)) found.push({ key: String(found.length), index: found.length + 1, file: name, line: blockLine + 1, section, subsection: '', src });
  };
  let i = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; if (block.length) flush(); continue; }
    if (fence) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) { if (block.length) flush(); section = heading[1]; continue; }
    if (!line.trim()) { if (block.length) flush(); continue; }
    if (!block.length) blockLine = i;
    block.push(line);
  }
  if (block.length) flush();
  return found;
}
const markdownText = (src: string) => src.replace(/`[^`\n]+`/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<[^>]+>/g, ' ').replace(/^\s*(?:[-*+]|\d+\.|>)\s+/gm, '').replace(/(\*\*|__|\*|(?<![A-Za-z])_|_(?![A-Za-z]))/g, '');

const markdown = /\.(?:md|markdown)$/i.test(file);
let paras: Paragraph[], macros: Record<string, string> = {};
const main = basename(file);
if (markdown) paras = markdownParagraphs(main, readFileSync(file, 'utf8'));
else {
  // Listings become comment lines, which the parser skips, so line numbers stay true.
  const CODE = /\\begin\{(lstlisting|verbatim|minted)\*?\}[^]*?\\end\{\1\*?\}/g;
  const prose = (text: string) => (appendix ? text.replace(/^(\s*)\\appendix\b/m, '$1%') : text).replace(CODE, block => block.replace(/^/gm, '%'));
  const sources = await loadSources(main, async name => ({ text: prose(readFileSync(join(dirname(file), name), 'utf8')), revision: '' }));
  macros = sources.macros;
  paras = documentParagraphs(main, sources.files, macros);
}

interface Row { where: string; hit: Hit }
const rows: Row[] = [], rare = new Map<string, number>(), lexicon = new Map<string, number>(), kinds: Record<string, number> = {};
let total = 0, weighted = 0, top = { score: -1, where: '' }, flagged = 0;
const plains = paras.map(p => toPlain(markdown ? markdownText(p.src) : p.src, macros));
// The glossary, plus names used across the paper and each paragraph's code words.
names.push(...properNames(plains));
paras.forEach((p, index) => {
  const plain = plains[index], n = words(plain).length;
  if (n < 8) return;
  const a = analyze(plain, { glossary: [...names, ...codeTerms(p.src)] });
  const prefix = p.file === main ? '' : p.file + ':';
  total += n; weighted += a.score * n;
  if (a.score >= 40) flagged++;
  if (a.score > top.score) top = { score: a.score, where: `${prefix}${p.line}` };
  // A finding sits where its snippet first appears in the paragraph's source, or at the paragraph's first line.
  for (const hit of [...a.hits].sort((x, y) => x.start - y.start)) {
    const at = hit.snippet ? p.src.indexOf(hit.snippet) : -1, before = at < 0 ? '' : p.src.slice(0, at);
    const line = p.line + (before.match(/\n/g) || []).length, col = at < 0 ? 1 : at - before.lastIndexOf('\n');
    rows.push({ where: `${prefix}${line}:${col}`, hit });
    kinds[hit.kind] = (kinds[hit.kind] || 0) + 1;
    if (hit.kind === 'rare') rare.set(hit.term!, (rare.get(hit.term!) || 0) + (hit.count || 1));
    if (hit.kind === 'lexicon') lexicon.set(hit.term!, (lexicon.get(hit.term!) || 0) + 1);
  }
});
const score = total ? Math.round(weighted / total) : 0;
const sorted = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const summary = [
  `AI-trace scan: ${file}`,
  `Paragraphs: ${paras.length}   Words: ${total}   Score: ${score}/100 (${band(score)}; word-weighted mean of the paragraph scores)`,
  `Highest paragraph: ${Math.max(top.score, 0)} at ${top.where || '-'}   Paragraphs at 40 or above: ${flagged}`,
  `Findings: ${rows.length} (rule ${kinds.rule || 0}, lexicon ${kinds.lexicon || 0}, rare ${kinds.rare || 0}, metric ${kinds.metric || 0})`,
];
const line = ({ where, hit }: Row) => `${where} ${hit.kind} ${hit.kind === 'rule' || hit.kind === 'metric' ? `${hit.ruleId} ${hit.name_zh}` : hit.name_zh}${hit.snippet ? ` "${hit.snippet}"` : ''}`;
const table = (title: string, head: string, m: Map<string, number>) => [`${title} (${m.size} distinct)`, ...sorted(m).map(([w, n]) => `${String(n).padStart(4)}  ${w}`), ...(m.size ? [] : [`  no ${head.toLowerCase()} found`])];
console.log([...summary, '', ...rows.map(line), '', ...table('Rare Words', 'Rare words', rare), '', ...table('Lexicon Terms', 'Lexicon terms', lexicon)].join('\n'));

if (out) {
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const md = (title: string, head: string, m: Map<string, number>) => [`## ${title}`, '', ...(m.size ? [`| ${head} | Count |`, '| --- | --- |', ...sorted(m).map(([w, n]) => `| ${cell(w)} | ${n} |`)] : ['None found.']), ''];
  writeFileSync(out, [`# AI-Trace Scan: ${main}`, '', ...summary.slice(1).map(s => `- ${s}`), '', '## Findings', '',
    ...(rows.length ? ['| Where | Kind | Name | Snippet |', '| --- | --- | --- | --- |', ...rows.map(({ where, hit }) => `| ${where} | ${hit.kind} | ${cell(hit.ruleId && hit.kind !== 'rare' ? `${hit.ruleId} ${hit.name_zh}` : hit.name_zh)} | ${cell(hit.snippet)} |`)] : ['None found.']), '',
    ...md('Rare Words', 'Word', rare), ...md('Lexicon Terms', 'Term', lexicon)].join('\n'));
  console.log(`\nReport: ${out}`);
}
