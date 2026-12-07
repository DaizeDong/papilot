// Runs the five-level writing check on every case of an eval file and prints
// the findings as JSON: { "<case id>": [{ rule_id, detector, quote, match }] }.
// usage: node <tsx>/dist/cli.mjs evals/writing-toolkit/run.mts <cases.json>
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);
// A git worktree has no node_modules of its own: resolve packages it cannot find from the checkout
// that score.py found them in (PAPILOT_DEPS_ROOT).
const deps = process.env.PAPILOT_DEPS_ROOT;
if (deps) {
  const parent = pathToFileURL(deps.replace(/[\/]?$/, '/') + 'package.json').href;
  const hook = `export async function resolve(s, c, next) { try { return await next(s, c); } catch (e) {
    if (/^[./]|^[a-z]+:/i.test(s)) throw e; return next(s, { ...c, parentURL: ${JSON.stringify(parent)} }); } }`;
  register('data:text/javascript,' + encodeURIComponent(hook));
}
const L = await import(new URL('src/web/focus/levels/index.ts', root).href);
const { cases } = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { cases: { id: string; doc: string; genre?: string }[] };
const { data, rules } = await L.loadLevels();
const out: Record<string, unknown[]> = {};
for (const c of cases) {
  const doc = L.buildDoc('main.tex', new Map([['main.tex', c.doc]]), {});
  const profile = c.genre && c.genre !== 'auto' ? c.genre : L.resolveProfile('auto', doc);
  const report = L.runLevels(data, rules, doc, profile);
  out[c.id] = report.levels.flatMap((l: { findings: { rule_id: string; detector: string; quote: string; match?: string }[] }) =>
    l.findings.map(f => ({ rule_id: f.rule_id, detector: f.detector, quote: f.quote, match: f.match ?? '' })));
}
process.stdout.write(JSON.stringify(out));
