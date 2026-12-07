"""Score the writing-toolkit detectors on a synthetic eval set.

A positive case is detected when a finding of one of its class's rules is
reported and, if the case names a marker, the finding's quote or match
contains it. A control's false positives are the findings of any rule in
class_rules. usage: python score.py <cases.json> [--json]
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))


def _tsx_cli() -> str:
    """tsx from this checkout, or from the main checkout when this is a git worktree."""
    roots = [REPO]
    try:
        common = subprocess.run(["git", "-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, timeout=30).stdout.strip()
        if common:
            roots.append(os.path.dirname(common))
    except OSError:
        pass
    for root in roots:
        cli = os.path.join(root, "node_modules", "tsx", "dist", "cli.mjs")
        if os.path.isfile(cli):
            return cli
    raise RuntimeError("tsx not found; run npm install in the papilot checkout (looked in %s)" % roots)


def run_findings(cases_path: str) -> dict:
    cli = _tsx_cli()
    env = dict(os.environ, PAPILOT_DEPS_ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(cli)))))
    proc = subprocess.run(["node", cli, os.path.join(HERE, "run.mts"), cases_path], cwd=REPO, env=env,
                          capture_output=True, text=True, encoding="utf-8", timeout=600)
    if proc.returncode != 0:
        raise RuntimeError("run.mts failed (%s): %s" % (proc.returncode, proc.stderr[-2000:]))
    return json.loads(proc.stdout)


def _norm(s: str) -> str:
    s = re.sub(r"\\[A-Za-z]+\*?", " ", s or "")
    return re.sub(r"\s+", " ", re.sub(r"[{}$~]", " ", s)).strip().lower()


def detected(case: dict, findings: list, class_rules: dict) -> bool:
    rules = set(class_rules[case["class"]])
    marker = _norm(case.get("marker") or "")
    for f in findings:
        if f["rule_id"] not in rules:
            continue
        if not marker or marker in _norm(f.get("quote", "") + " " + f.get("match", "")):
            return True
    return False


def false_positives(findings: list, class_rules: dict) -> list:
    rules = {r for rs in class_rules.values() for r in rs}
    return [f for f in findings if f["rule_id"] in rules]


def summary(cases_path: str, findings: dict | None = None) -> dict:
    data = json.load(open(cases_path, encoding="utf-8"))
    findings = findings if findings is not None else run_findings(cases_path)
    cr = data["class_rules"]
    rec = defaultdict(lambda: [0, 0])
    ctrl = [0, 0]
    detail = {}
    for c in data["cases"]:
        fs = findings.get(c["id"], [])
        if c["kind"] == "positive":
            hit = detected(c, fs, cr)
            rec[c["class"]][0] += hit
            rec[c["class"]][1] += 1
            detail[c["id"]] = hit
        else:
            fp = false_positives(fs, cr)
            ctrl[0] += bool(fp)
            ctrl[1] += 1
            detail[c["id"]] = [f["rule_id"] for f in fp]
    hits = sum(v[0] for v in rec.values())
    total = sum(v[1] for v in rec.values())
    return {"recall": {k: "%d/%d" % tuple(v) for k, v in sorted(rec.items())}, "recall_all": "%d/%d" % (hits, total),
            "controls_flagged": "%d/%d" % tuple(ctrl), "detail": detail}


if __name__ == "__main__":
    out = summary(sys.argv[1])
    if "--json" not in sys.argv:
        out.pop("detail")
    print(json.dumps(out, indent=1))
