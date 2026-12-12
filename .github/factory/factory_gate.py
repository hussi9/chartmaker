#!/usr/bin/env python3
"""Factory PR gate. Standard library only. Runs from the BASE revision of the repo (never from the PR's own code).

  factory_gate.py classify   decide auto / hold / risky for the PR; label needs-hussain when it is not auto; set output auto=true|false
  factory_gate.py merge      re-check everything against the live PR and squash-merge it, pinned to the verified head sha

Env: GH_TOKEN (the workflow's token), REPO (owner/name), PR (number), FACTORY_APP_LOGIN (the App bot's login, repo variable),
FACTORY_AUTOMERGE ('on' enables merging; anything else is the kill switch), GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
Rules: .github/factory/factory-risk-policy.json via .github/factory/factory_risk.py (the same code the Mini builder uses).
A PR is auto only if ALL hold: admitted repo, risk:low, factory/* head branch in this repo, opened by the App bot, not a draft,
<= 400 changed lines and 20 files, no denylisted path or content, repo allows auto-merge (a release repo never does: a merge there is a
production release of a live site), FACTORY_AUTOMERGE is 'on', every required check is green on the exact head sha, AND the PR itself does not
say it is unfinished: no `needs-fix` label, a body line `- done_when: met`, and a body `- tests:` line with no nonzero `rc N` (v2, Dec 4 2026:
PR #6 on aimasterz-workspace merged with `tests: test_validate_agents.py rc 1`; a failing test or an unmet done-when now blocks in the gate).

  factory_gate.py verify     (factory-verify job) run the tests the PR touches, from .github/factory/factory-verify.json, on the PR tree
"""
import json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import factory_risk as R

API = os.environ.get("GITHUB_API_URL", "https://api.github.com")


def api(method, path, body=None, ok=(200, 201, 204)):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("Authorization", "Bearer " + os.environ["GH_TOKEN"]); req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28"); req.add_header("User-Agent", "aimasterz-factory-gate")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode(); return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"message": raw[:200]}


def say(msg):
    print(msg)
    p = os.environ.get("GITHUB_STEP_SUMMARY")
    if p:
        with open(p, "a") as fh:
            fh.write(msg + "\n")


def output(k, v):
    p = os.environ.get("GITHUB_OUTPUT")
    if p:
        with open(p, "a") as fh:
            fh.write("%s=%s\n" % (k, v))


def pr_files(repo, n):
    files, page = [], 1
    while True:
        st, chunk = api("GET", "/repos/%s/pulls/%s/files?per_page=100&page=%d" % (repo, n, page))
        if st != 200:
            raise RuntimeError("cannot list PR files (HTTP %s)" % st)
        files.extend(chunk)
        if len(chunk) < 100 or len(files) > 300:
            break
        page += 1
    return files


def evaluate(repo, n, env=os.environ):
    policy = R.load_policy(HERE / "factory-risk-policy.json")
    st, pr = api("GET", "/repos/%s/pulls/%s" % (repo, n))
    if st != 200:
        raise RuntimeError("cannot read the PR (HTTP %s)" % st)
    short = repo.split("/")[-1]
    labels = [l["name"] for l in pr["labels"]]
    result = R.classify(pr_files(repo, n), policy, short, labels, pr["head"]["ref"])
    reasons = list(result["reasons"])
    if pr["head"]["repo"]["full_name"] != repo:
        reasons.append("head_from_fork")
    login = env.get("FACTORY_APP_LOGIN", "")
    if not login or pr["user"]["login"] != login or pr["user"].get("type") != "Bot":
        reasons.append("author_is_not_the_factory_app")
    if pr.get("draft"):
        reasons.append("draft")
    reasons.extend(body_reasons(pr.get("body"), labels))
    if env.get("FACTORY_AUTOMERGE") != policy["gate"]["auto_merge_on_value"]:
        reasons.append("auto_merge_switch_is_off")
    decision = result["decision"]
    if decision == "auto" and reasons != result["reasons"]:
        decision = "hold"
    if decision == "hold" and not reasons:
        reasons = result["reasons"]
    return policy, pr, decision, sorted(set(reasons)), result


TESTS_RC = re.compile(r"\brc\s+(-?\d+)")
BAD_LABELS = ("needs-fix",)


def body_reasons(body, labels):
    """Reasons the PR must not auto-merge because the factory's own record in the PR says it is unfinished or red. Fail closed:
    a missing done_when line or a missing tests line holds the PR too."""
    body = body or ""
    out = []
    for l in BAD_LABELS:
        if l in labels:
            out.append("label_" + l.replace("-", "_"))
    m = re.search(r"^[-*]\s*done_when:\s*([A-Za-z]+)", body, re.M)
    if not m:
        out.append("done_when_missing_in_body")
    elif m.group(1).lower() != "met":
        out.append("done_when_not_met")
    t = re.search(r"^[-*]\s*tests:(.*)$", body, re.M)
    if not t:
        out.append("tests_line_missing_in_body")
    elif any(int(x) != 0 for x in TESTS_RC.findall(t.group(1))):
        out.append("factory_tests_not_green")
    return out


def checks_green(repo, sha, required):
    st, res = api("GET", "/repos/%s/commits/%s/check-runs?per_page=100" % (repo, sha))
    if st != 200:
        return False, "cannot read check runs"
    by = {c["name"]: c for c in res["check_runs"]}
    for name in required:
        c = by.get(name)
        if not c or c["status"] != "completed" or c["conclusion"] != "success":
            return False, "required check %r is %s" % (name, (c or {}).get("conclusion") or "missing")
    return True, "ok"


def mark_hold(repo, n, policy, decision, reasons, result):
    api("POST", "/repos/%s/issues/%s/labels" % (repo, n), {"labels": [policy["labels"]["hold"]]})
    api("POST", "/repos/%s/issues/%s/comments" % (repo, n), {"body": "Factory gate: **%s**, so this PR is not auto-merged and needs Hussain.\n\n%s\n\n(%d changed lines, %d files)" % (
        decision, "\n".join("- `%s`" % r for r in reasons) or "- (no reason recorded)", result["changed_lines"], result["files"])})


def cmd_classify():
    repo, n = os.environ["REPO"], os.environ["PR"]
    policy, pr, decision, reasons, result = evaluate(repo, n)
    say("Factory gate for %s#%s: **%s** %s (%d lines, %d files)" % (repo, n, decision, reasons, result["changed_lines"], result["files"]))
    if decision == "auto":
        output("auto", "true"); output("head_sha", pr["head"]["sha"]); return 0
    output("auto", "false")
    if "auto_merge_switch_is_off" in reasons and len(reasons) == 1:
        return 0  # the switch is off: say so in the summary, do not spam the PR
    mark_hold(repo, n, policy, decision, reasons, result)
    return 0


def cmd_merge():
    repo, n, want = os.environ["REPO"], os.environ["PR"], os.environ["HEAD_SHA"]
    policy, pr, decision, reasons, result = evaluate(repo, n)
    if decision != "auto" or pr["head"]["sha"] != want:
        say("Factory gate: not merging %s#%s (%s, head moved: %s)" % (repo, n, reasons, pr["head"]["sha"] != want)); return 0
    ok, why = checks_green(repo, want, policy["admitted_repos"][repo.split("/")[-1]].get("required_checks", []))
    if not ok:
        say("Factory gate: not merging, %s" % why); return 0
    st, res = api("PUT", "/repos/%s/pulls/%s/merge" % (repo, n), {"merge_method": policy["gate"]["merge_method"], "sha": want,
                                                                    "commit_title": "%s (#%s)" % (pr["title"], n)})
    say("Factory gate: squash-merged %s#%s at %s" % (repo, n, want[:8]) if st == 200 else "Factory gate: merge refused (HTTP %s: %s)" % (st, (res or {}).get("message")))
    if st == 200:
        api("POST", "/repos/%s/issues/%s/comments" % (repo, n), {"body": "Factory gate: squash-merged. Low-risk, App-authored, required checks green on `%s`, kill switch `%s` was on." % (want[:8], policy["gate"]["auto_merge_repo_variable"])})
    return 0 if st == 200 else 3


def touched_tests(files, cfg, exists):
    """Test files to run for a PR: changed files matching cfg['match'], plus the sibling test_<name> of any changed source file."""
    pat = re.compile(cfg["match"]); out = []
    for f in files:
        cands = [f] if pat.search(f) else []
        d, b = os.path.split(f)
        cands.append(os.path.join(d, "test_" + b))
        for c in cands:
            if pat.search(c) and exists(c) and c not in out:
                out.append(c)
    return sorted(out)


def cmd_verify():
    """factory-verify: run the touched tests on the PR tree. The PR code runs here, so the token never reaches the child process."""
    repo, n = os.environ["REPO"], os.environ["PR"]
    root = Path(os.environ.get("VERIFY_ROOT", "head")).resolve()
    cfgp = HERE / "factory-verify.json"
    cfg = json.loads(cfgp.read_text()) if cfgp.exists() else {}
    tests = cfg.get("tests")
    if not tests:
        say("factory-verify: no per-file tests configured for %s (the repo's own check runs elsewhere in this job)" % repo); return 0
    names = [f["filename"] for f in pr_files(repo, n)]
    todo = touched_tests(names, tests, lambda c: (root / c).is_file())
    requires = tests.get("requires", {})  # test file -> path (relative to the checkout) its fixtures need; GitHub CI cannot always provide them
    missing = lambda t: t in requires and not (root / requires[t]).exists()
    held = [t for t in todo if missing(t)]  # touched but cannot run here: fail closed, a human decides
    for always in tests.get("always", []):  # tests that run on every PR, touched or not (a failing one blocks the merge)
        if always not in todo and (root / always).is_file():
            if missing(always):
                say("factory-verify: skipping untouched %s (needs %s, which GitHub CI does not have)" % (always, requires[always]))
            else:
                todo.append(always)
    todo = sorted(t for t in todo if t not in held)
    for t in held:
        say("- %s CANNOT RUN: needs %s (not in this checkout); a PR that touches it is held for a human" % (t, requires[t]))
    say("factory-verify: %d touched test file(s): %s" % (len(todo), ", ".join(todo) or "none"))
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR")}
    env.update(tests.get("env", {}))
    bad = 0
    for t in todo:
        argv = [a.replace("{file}", os.path.basename(t)).replace("{dir}", os.path.dirname(t) or ".") for a in tests["argv"]]
        r = subprocess.run(argv, cwd=str(root), env=env, capture_output=True, text=True, timeout=int(tests.get("timeout", 300)))
        say("- %s rc %d" % (t, r.returncode))
        if r.returncode:
            print((r.stdout + r.stderr)[-3000:]); bad += 1
    if tests.get("must_touch_a_test") and not todo:
        say("factory-verify: this repo requires the PR to touch a test; none found"); return 1
    return 1 if (bad or held) else 0


if __name__ == "__main__":
    sys.exit({"classify": cmd_classify, "merge": cmd_merge, "verify": cmd_verify}[sys.argv[1]]())
