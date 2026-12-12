import json, os, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import factory_gate as G

PR6 = """Refs #3

Built by the software factory (instance `factory-aimasterz-workspace-aw-3-r2`, revision r2) from a checker-accepted spec.

- artifact sha256 `6ee9`, checker verdict sha256 `657d`
- changed lines 107 in 2 file(s); low-risk policy `2a3a34db01e9`: **auto**
- tests: test_validate_agents.py rc 1

The factory has no merge, deploy, credential or settings rights.
"""
GOOD = PR6.replace("rc 1", "rc 0").replace("- tests:", "- done_when: met\n- tests:")


class BodyReasons(unittest.TestCase):
    def test_pr6_as_merged_is_refused(self):
        r = G.body_reasons(PR6, ["factory", "risk:low"])
        self.assertIn("factory_tests_not_green", r); self.assertIn("done_when_missing_in_body", r)

    def test_green_and_met_passes(self):
        self.assertEqual(G.body_reasons(GOOD, ["factory", "risk:low"]), [])
        self.assertEqual(G.body_reasons(GOOD.replace("rc 0", "repo CI only"), ["risk:low"]), [])

    def test_unmet_done_when_blocks_even_with_risk_low(self):
        r = G.body_reasons(GOOD.replace("done_when: met", "done_when: unmet"), ["factory", "risk:low"])
        self.assertEqual(r, ["done_when_not_met"])

    def test_needs_fix_label_blocks_even_with_risk_low(self):
        self.assertEqual(G.body_reasons(GOOD, ["risk:low", "needs-fix"]), ["label_needs_fix"])

    def test_any_nonzero_rc_blocks(self):
        self.assertIn("factory_tests_not_green", G.body_reasons(GOOD.replace("rc 0", "rc 0, b.py rc 2"), ["risk:low"]))

    def test_missing_tests_line_blocks(self):
        self.assertIn("tests_line_missing_in_body", G.body_reasons("- done_when: met\n", []))
        self.assertIn("tests_line_missing_in_body", G.body_reasons(None, []))


class TouchedTests(unittest.TestCase):
    cfg = {"match": r"(^|/)test_[^/]+\.py$"}

    def test_changed_test_and_sibling_of_changed_source(self):
        have = {"a/test_x.py", "a/test_y.py"}
        got = G.touched_tests(["a/x.py", "a/test_y.py", "docs/n.md", "a/z.py"], self.cfg, lambda c: c in have)
        self.assertEqual(got, ["a/test_x.py", "a/test_y.py"])

    def test_nothing_touched(self):
        self.assertEqual(G.touched_tests(["README.md"], self.cfg, lambda c: True), [])


class Evaluate(unittest.TestCase):
    def run_eval(self, body, labels, automerge="on"):
        pol = json.loads((Path(__file__).parent / "factory-risk-policy.json").read_text())
        pr = {"labels": [{"name": l} for l in labels], "head": {"ref": "factory/issue-3", "repo": {"full_name": "hussi9/aimasterz-workspace"}, "sha": "abc"},
              "user": {"login": "bot[bot]", "type": "Bot"}, "draft": False, "body": body, "title": "t"}
        files = [{"filename": "aimasterz/business-os/validate_agents.py", "additions": 3, "deletions": 1, "changes": 4, "status": "modified", "patch": "+x"}]
        def api(method, path, body=None, ok=None):
            return 200, pr
        G.api = api; G.pr_files = lambda repo, n: files
        return G.evaluate("hussi9/aimasterz-workspace", 6, {"FACTORY_APP_LOGIN": "bot[bot]", "FACTORY_AUTOMERGE": automerge})

    def test_clean_low_risk_pr_is_auto(self):
        _, _, decision, reasons, _ = self.run_eval(GOOD, ["factory", "risk:low"])
        self.assertEqual((decision, reasons), ("auto", []))

    def test_pr6_shape_is_held_in_the_gate(self):
        _, _, decision, reasons, _ = self.run_eval(PR6, ["factory", "risk:low"])
        self.assertEqual(decision, "hold"); self.assertIn("factory_tests_not_green", reasons)

    def test_needs_fix_with_risk_low_is_held(self):
        _, _, decision, reasons, _ = self.run_eval(GOOD, ["factory", "risk:low", "needs-fix"])
        self.assertEqual(decision, "hold"); self.assertIn("label_needs_fix", reasons)


class VerifyRun(unittest.TestCase):
    def test_red_test_fails_and_green_passes(self):
        root = Path(tempfile.mkdtemp()); d = root / "pkg"; d.mkdir()
        (d / "test_ok.py").write_text("import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n")
        (d / "test_bad.py").write_text("import unittest\nclass T(unittest.TestCase):\n    def test_a(self): self.fail('red')\n")
        here = Path(tempfile.mkdtemp()); (here / "factory-verify.json").write_text(json.dumps({"tests": {
            "match": r"(^|/)test_[^/]+\.py$", "argv": ["python3", "-B", "-m", "unittest", "discover", "-s", "{dir}", "-p", "{file}"]}}))
        G.HERE = here; os.environ.update(REPO="o/r", PR="1", VERIFY_ROOT=str(root), GH_TOKEN="secret-token")
        for files, want in ((["pkg/test_ok.py"], 0), (["pkg/test_ok.py", "pkg/test_bad.py"], 1)):
            G.pr_files = lambda repo, n, f=files: [{"filename": x} for x in f]
            self.assertEqual(G.cmd_verify(), want)

    def test_always_tests_run_even_when_untouched(self):
        root = Path(tempfile.mkdtemp()); d = root / "pkg"; d.mkdir()
        (d / "test_base.py").write_text("import unittest\nclass T(unittest.TestCase):\n    def test_a(self): self.fail('red on main')\n")
        here = Path(tempfile.mkdtemp()); (here / "factory-verify.json").write_text(json.dumps({"tests": {
            "match": r"(^|/)test_[^/]+\.py$", "always": ["pkg/test_base.py", "pkg/test_missing.py"],
            "argv": ["python3", "-B", "-m", "unittest", "discover", "-s", "{dir}", "-p", "{file}"]}}))
        G.HERE = here; os.environ.update(REPO="o/r", PR="1", VERIFY_ROOT=str(root))
        G.pr_files = lambda repo, n: [{"filename": "README.md"}]
        self.assertEqual(G.cmd_verify(), 1)

    def test_requires_missing_fixture_untouched_skips_touched_fails(self):
        root = Path(tempfile.mkdtemp()); d = root / "pkg"; d.mkdir()
        (d / "test_cat.py").write_text("import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n")
        here = Path(tempfile.mkdtemp()); (here / "factory-verify.json").write_text(json.dumps({"tests": {
            "match": r"(^|/)test_[^/]+\.py$", "always": ["pkg/test_cat.py"], "requires": {"pkg/test_cat.py": "../agents/agents.json"},
            "argv": ["python3", "-B", "-m", "unittest", "discover", "-s", "{dir}", "-p", "{file}"]}}))
        G.HERE = here; os.environ.update(REPO="o/r", PR="1", VERIFY_ROOT=str(root))
        G.pr_files = lambda repo, n: [{"filename": "README.md"}]
        self.assertEqual(G.cmd_verify(), 0)
        G.pr_files = lambda repo, n: [{"filename": "pkg/cat.py"}]
        self.assertEqual(G.cmd_verify(), 1)


if __name__ == "__main__":
    unittest.main()
