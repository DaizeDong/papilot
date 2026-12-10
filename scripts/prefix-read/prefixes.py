"""Cut a LaTeX paper into reading prefixes: abstract only, then through the end of each main-text section (appendix never included).
Simple \\newcommand macros from the generated inputs are resolved so readers see numbers. Usage: prefixes.py <main.tex> <outdir>"""
import re, sys
from pathlib import Path

main = Path(sys.argv[1]); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
src = main.read_text(encoding='utf-8')
macros = {}
for m in re.finditer(r'\\input\{([^}]+)\}', src[:src.find('\\begin{document}')]):
    p = (main.parent / m.group(1)).with_suffix('.tex')
    if p.exists():
        for d in re.finditer(r'\\(?:newcommand|providecommand|renewcommand)\{\\(\w+)\}\{((?:[^{}]|\{[^{}]*\})*)\}', p.read_text(encoding='utf-8')):
            macros[d.group(1)] = d.group(2)
for d in re.finditer(r'\\newcommand\{\\(\w+)\}\{((?:[^{}]|\{[^{}]*\})*)\}', src[:src.find('\\begin{document}')]):
    macros.setdefault(d.group(1), d.group(2))
body = src[src.find('\\begin{document}'):]
app = body.find('\\appendix')
body = body[:app] if app > 0 else body

def resolve(t):
    for _ in range(3):
        t = re.sub(r'\\(\w+)\{\}', lambda m: macros.get(m.group(1), m.group(0)), t)
        t = re.sub(r'\\(\w+)(?![\w{])', lambda m: macros.get(m.group(1), m.group(0)), t)
    t = t.replace('\\ensuremath{-}', '-').replace('{,}', ',').replace('\\%', '%').replace('\\$', '$')
    return t

secs = [m.start() for m in re.finditer(r'^\\section\{', body, flags=re.M)]
ab = re.search(r'\\begin\{abstract\}(.*?)\\end\{abstract\}', body, re.S)
names = []
(out / 'prefix_00_abstract.txt').write_text(resolve(ab.group(1)).strip(), encoding='utf-8'); names.append('prefix_00_abstract.txt')
for i, s in enumerate(secs):
    end = secs[i + 1] if i + 1 < len(secs) else len(body)
    title = re.match(r'\\section\{([^}]*)\}', body[s:]).group(1)
    fn = f'prefix_{i+1:02d}_{re.sub(r"[^A-Za-z]+", "_", resolve(title)).strip("_")[:30]}.txt'
    (out / fn).write_text(resolve(body[:end]), encoding='utf-8'); names.append(fn)
print('\n'.join(names))
