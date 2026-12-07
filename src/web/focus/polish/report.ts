/* Detail polish: renders a result as a Markdown report (findings grouped by
 * rule id with line numbers, then the checklist of rules that need the PDF,
 * the plot scripts or a person). */
import { RULES, type PolishResult } from './index.ts';

const RULE = new Map(RULES.map(r => [r.id, r]));

export function renderReport(file: string, res: PolishResult, fixedPath?: string): string {
  const out: string[] = [`# Detail Polish Report`, '', `Source: \`${file}\``, ''];
  const byRule = new Map<string, typeof res.findings>();
  for (const f of res.findings) byRule.set(f.id, [...(byRule.get(f.id) ?? []), f]);
  const fixable = res.findings.filter(f => f.fix?.length).length;
  out.push(`${res.findings.length} findings under ${byRule.size} rules; ${fixable} have a safe fix${fixedPath ? `, ${res.applied} applied to \`${fixedPath}\`` : ' (run with --fix to apply)'}.`, '');
  out.push('## Findings', '');
  if (!byRule.size) out.push('None.', '');
  for (const [id, list] of byRule) {
    const r = RULE.get(id);
    out.push(`### ${id} ${r?.title ?? ''}`.trimEnd(), '');
    for (const f of list) out.push(`- Line ${f.line}: ${f.message}${f.fixed ? ' Fixed.' : f.fix?.length ? ' Fixable.' : ''}${f.excerpt ? ` \`${f.excerpt.replace(/`/g, "'")}\`` : ''}`);
    out.push('');
  }
  out.push('## Checklist', '', 'These rules need the rendered PDF, the plot scripts or a person. Check each place listed.', '');
  for (const item of res.checklist) {
    const where = item.where.map(w => w.line ? `line ${w.line} (${w.label})` : w.label).join('; ');
    out.push(`- [ ] **${item.rule.id} ${item.rule.title}.** ${where}`);
  }
  return out.join('\n') + '\n';
}

/** Compact terminal listing: one line per finding. */
export function renderTerminal(res: PolishResult): string {
  const lines = res.findings.map(f => `${String(f.line).padStart(5)}:${String(f.col).padEnd(3)} ${f.id.padEnd(7)} ${f.fixed ? '[fixed] ' : f.fix?.length ? '[fix] ' : ''}${f.message}`);
  lines.push('', `${res.findings.length} findings, ${res.findings.filter(f => f.fix?.length).length} fixable${res.fixed !== undefined ? `, ${res.applied} applied` : ''}; ${res.checklist.length} checklist rules.`);
  return lines.join('\n');
}
