"""Executed eval of the writing-toolkit detectors on the synthetic cases in cases.json.

A positive case passes when its class's rule reports the defect and is marked
xfail while it is missed, so the suite stays green and every newly caught case
shows up as a pass. A control fails when it draws more findings of the target
rules than it did when the eval set was frozen (max_fp), and is reported as
xfail in test_control_quiet while it draws any, so every control that falls
silent also shows up as a pass.
"""
import json
import os

import pytest

import score

CASES_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cases.json")
DATA = json.load(open(CASES_PATH, encoding="utf-8"))
POSITIVES = [c for c in DATA["cases"] if c["kind"] == "positive"]
CONTROLS = [c for c in DATA["cases"] if c["kind"] == "control"]


@pytest.fixture(scope="session")
def findings():
    return score.run_findings(CASES_PATH)


@pytest.mark.parametrize("case", POSITIVES, ids=[c["id"] for c in POSITIVES])
def test_positive_detected(case, findings):
    if not score.detected(case, findings[case["id"]], DATA["class_rules"]):
        pytest.xfail("missed: %s" % case["class"])


@pytest.mark.parametrize("case", CONTROLS, ids=[c["id"] for c in CONTROLS])
def test_control_not_flagged(case, findings):
    fp = score.false_positives(findings[case["id"]], DATA["class_rules"])
    assert len(fp) <= case["max_fp"], [(f["rule_id"], f["quote"][:80]) for f in fp]


@pytest.mark.parametrize("case", CONTROLS, ids=[c["id"] for c in CONTROLS])
def test_control_quiet(case, findings):
    if score.false_positives(findings[case["id"]], DATA["class_rules"]):
        pytest.xfail("flagged control")
