// Runs the five-level writing check on every case of an eval file and prints
// the findings as JSON: { "<case id>": [{ rule_id, detector, quote, match }] }.
// usage: node <tsx>/dist/cli.mjs evals/writing-toolkit/run.mts <cases.json>
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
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
