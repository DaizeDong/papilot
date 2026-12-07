/* Detail polish CLI.
 *
 *   node --import tsx scripts/detail-polish.mts <file.tex|file.md|file.html>
 *        [--colors colors.json] [--glossary names.json] [--case title|sentence|majority]
 *        [--log file.log] [--fix] [--out report.md]
 *
 * Prints findings by rule id with line numbers. --fix writes a fixed copy
 * next to the input (<name>.polished.<ext>); the input is never changed.
 * --out writes a Markdown report that also lists the checklist rules. See
 * docs/detail-polish.md. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { formatOf, polish } from '../src/web/focus/polish/index.ts';
import { renderReport, renderTerminal } from '../src/web/focus/polish/report.ts';
import type { CaseRule } from '../src/web/focus/polish/core.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const colors = flag('--colors'), glossary = flag('--glossary'), out = flag('--out'), caseRule = flag('--case') as CaseRule | undefined, logFile = flag('--log');
const fix = args.includes('--fix');
const file = args.find(a => !a.startsWith('--'));
if (!file) {
  console.error('usage: node --import tsx scripts/detail-polish.mts <file.tex|file.md|file.html> [--colors colors.json] [--glossary names.json] [--case title|sentence|majority] [--log file.log] [--fix] [--out report.md]');
  process.exit(2);
}
const readJson = (p?: string) => p ? JSON.parse(readFileSync(p, 'utf8')) : undefined;
const src = readFileSync(file, 'utf8');
const autoLog = file.replace(/\.tex$/i, '.log');
const log = logFile ? readFileSync(logFile, 'utf8') : /\.tex$/i.test(file) && existsSync(autoLog) ? readFileSync(autoLog, 'utf8') : undefined;
if (caseRule && !['title', 'sentence', 'majority'].includes(caseRule)) { console.error('--case must be title, sentence or majority'); process.exit(2); }

const res = polish(src, formatOf(file), { colors: readJson(colors), glossary: readJson(glossary), caseRule: caseRule ?? 'title', log }, fix);
let fixedPath: string | undefined;
if (fix && res.fixed !== undefined) {
  const ext = extname(file);
  fixedPath = join(dirname(file), basename(file, ext) + '.polished' + ext);
  writeFileSync(fixedPath, res.fixed);
}
console.log(renderTerminal(res));
if (fixedPath) console.log(`Fixed copy: ${fixedPath}`);
if (out) { writeFileSync(out, renderReport(file, res, fixedPath)); console.log(`Report: ${out}`); }
