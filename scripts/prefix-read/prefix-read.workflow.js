export const meta = {
  name: 'prefix-read',
  description: 'First-time-reader prefix read of a LaTeX paper: one cold reader per prefix (abstract only, then up to each section), fix at first use, re-read once',
  phases: [{ title: 'Cut' }, { title: 'Read' }, { title: 'Fix' }, { title: 'Reread' }],
}
// args: { tex: absolute path of main.tex, out: work folder, cutter: absolute path of prefixes.py,
//         rules: the paper's binding rules (verbatim from its spec), fixAbstract: true only when the owner asked }
const A = args || {}
const ISSUES = { type: 'object', properties: { issues: { type: 'array', items: { type: 'object', properties: {
  quote: { type: 'string' }, kind: { type: 'string' }, why: { type: 'string' }, reader_needs: { type: 'string' } },
  required: ['quote', 'kind', 'why', 'reader_needs'] } } }, required: ['issues'] }
const reader = (dir, f) => `You are a researcher in machine learning reading a new paper for the first time. You know the general field but nothing about this paper. Read ONLY the file ${dir}/${f}; open no other file or page. It holds the paper from its start up to one point; nothing after it exists for you.
Report every place where you must depend on something not yet given: a term, role, tier, symbol or acronym used before it is explained; a number whose population or comparison you cannot tell yet; a detail that arrives before the method it belongs to; a pointer forward instead of an explanation; a sentence too packed with specifics to follow on first read. Quote the fragment. No style preferences.`
const cut = async dir => (await agent(`Run: python "${A.cutter}" "${A.tex}" "${dir}" and return stdout verbatim. Nothing else.`, { label: 'cut', phase: 'Cut' })).split('\n').map(s => s.trim()).filter(s => s.startsWith('prefix_'))
const read = (dir, files, ph) => parallel(files.map(f => () => agent(reader(dir, f), { label: `${ph}:${f.slice(7, 22)}`, phase: ph, schema: ISSUES })))
const fmt = (files, rs) => rs.map((r, i) => `=== ${files[i]} ===\n` + (r ? r.issues.map(x => `- [${x.kind}] "${x.quote}" :: ${x.why} :: needs: ${x.reader_needs}`).join('\n') : '(failed)')).join('\n')
const fixer = (reports, round) => agent(`Fix ${A.tex} so every prefix stands alone for a first-time reader (round ${round}). Fix each issue at its first use in the earliest prefix that reports it: a plain one-clause gist there, or move the detail later where its context exists. Never fix with a forward reference. Early text says what we do and find in plain words with few numbers, each carrying its comparison. ${A.fixAbstract ? 'The owner asked to fix the abstract too.' : 'Do not edit the abstract; list abstract issues as proposals for the owner.'} Ignore style-only reports. Binding rules:\n${A.rules || ''}\nCompile the paper; do not commit. Return what you changed per issue.\n\n${reports}`, { label: `fix:${round}`, phase: 'Fix' })

phase('Cut')
const f1 = await cut(A.out + '/r1')
phase('Read')
const r1 = await read(A.out + '/r1', f1, 'Read')
phase('Fix')
const x1 = await fixer(fmt(f1, r1), 1)
phase('Reread')
const f2 = await cut(A.out + '/r2')
const r2 = await read(A.out + '/r2', f2, 'Reread')
const x2 = await fixer(fmt(f2, r2), 2)
return { counts1: r1.map(r => r ? r.issues.length : null), counts2: r2.map(r => r ? r.issues.length : null), x1, x2 }
