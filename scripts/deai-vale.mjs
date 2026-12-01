// Writes the bundled Vale style (src/server/deai-vale/styles/PapilotDeai) from
// the focus view's AI-trace rules and lexicon. Vale uses Go's RE2, so rules
// that need lookaround are left to Papilot's own analyzer.
// Run: node scripts/deai-vale.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const data = name => JSON.parse(fs.readFileSync(path.join(root, 'src/web/focus/deai', name), 'utf8')).entries;
const out = path.join(root, 'src/server/deai-vale/styles/PapilotDeai');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const yaml = s => `'${String(s).replace(/'/g, "''")}'`;
const camel = id => id.split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');
const level = severity => severity >= 3 ? 'error' : severity === 2 ? 'warning' : 'suggestion';
const re2 = pattern => !/\(\?[=!<]|\\[1-9]/.test(pattern);
let written = 0;
for (const r of data('rules.json')) {
  if (!re2(r.pattern)) continue;
  const message = yaml(`AI 痕迹:${r.name_zh}。${r.fix_zh}`.replace(/%/g, '%%'));
  const scope = r.scope === 'sentence' ? 'sentence' : 'paragraph';
  const limit = r.maxPerSentence ? ['sentence', r.maxPerSentence] : r.maxPerParagraph ? ['paragraph', r.maxPerParagraph] : null;
  const body = limit
    ? `extends: occurrence\nmessage: ${message}\nlevel: ${level(r.severity)}\nscope: ${limit[0]}\nmax: ${limit[1]}\ntoken: ${yaml('(?i)' + r.pattern)}\n`
    : `extends: existence\nmessage: ${message}\nlevel: ${level(r.severity)}\nscope: ${scope}\nignorecase: true\nnonword: true\ntokens:\n  - ${yaml(r.pattern)}\n`;
  fs.writeFileSync(path.join(out, camel(r.id) + '.yml'), `# ${r.source}\n${body}`);
  written++;
}
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]").replace(/ /g, '\\s+');
const recent = data('lexicon.json').filter(e => e.year >= 2025 && e.weight >= 2 && !e.term.includes('_'));
for (const [name, weight, lvl] of [['LexiconStrong', 3, 'warning'], ['LexiconCommon', 2, 'suggestion']]) {
  const terms = recent.filter(e => e.weight === weight).map(e => `  - ${yaml(escape(e.term))}`);
  fs.writeFileSync(path.join(out, name + '.yml'), `extends: existence\nmessage: ${yaml("AI 痕迹:'%s' 是 2025-2026 年模型文本的高频用语,换成具体、朴素的说法或删掉。")}\nlevel: ${lvl}\nignorecase: true\ntokens:\n${terms.join('\n')}\n`);
}
console.log(`${written} rules and ${recent.length} lexicon terms written to ${path.relative(root, out)}`);
