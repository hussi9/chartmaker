#!/usr/bin/env python3
"""Factory PR gate. Standard library only. Runs from the BASE revision of the repo (never from the PR's own code).

  factory_gate.py classify   decide auto / hold / risky for the PR; label needs-hussain when it is not auto; set output auto=true|false
  factory_gate.py merge      re-check everything against the live PR and squash-merge it, pinned to the verified head sha

Env: GH_TOKEN (the workflow's token), REPO (owner/name), PR (number), FACTORY_APP_LOGIN (the App bot's login, repo variable),
FACTORY_AUTOMERGE ('on' enables merging; anything else is the kill switch), GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
Rules: .github/factory/factory-risk-policy.json via .github/factory/factory_risk.py (the same code the Mini builder uses).
A PR is auto only if ALL hold: admitted repo, risk:low, factory/* head branch in this repo, opened by the App bot, not a draft,
<= 400 changed lines and 20 files, no denylisted path or content, repo allows auto-merge (a release repo never does: a merge there is a
production release of a live site), FACTORY_AUTOMERGE is 'on', and every required check is green on the exact head sha.
"""
import json, os, sys, urllib.error, urllib.request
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
    if env.get("FACTORY_AUTOMERGE") != policy["gate"]["auto_merge_on_value"]:
        reasons.append("auto_merge_switch_is_off")
    decision = result["decision"]
    if decision == "auto" and reasons != result["reasons"]:
        decision = "hold"
    if decision == "hold" and not reasons:
        reasons = result["reasons"]
    return policy, pr, decision, sorted(set(reasons)), result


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


if __name__ == "__main__":
    sys.exit({"classify": cmd_classify, "merge": cmd_merge}[sys.argv[1]]())
