"""Low-risk vs risky test for software-factory changes. Standard library only, Python 3.9+.

One implementation, two users: the builder on the Mini (services/bin/bos_factory_build.py) and the gate workflow
(.github/factory/factory_gate.py in each admitted repo, a byte-identical copy of this file next to it).
The rules live in factory-risk-policy.json (services/etc, copied byte-identical to .github/factory/).

classify(files, policy, repo, labels, branch) -> dict(decision, reasons, changed_lines, files)
  decision  "auto"  every low-risk condition holds and the repo allows auto-merge
            "hold"  low-risk holds but the repo is a release repo (a merge is a production release): needs-hussain
            "risky" something on the denylist, risk:high, a missing risk:low label, a bad branch or an oversize diff
`files` entries: filename, previous_filename (optional), status, additions, deletions, patch (None when binary or
too large), mode (optional, "120000" is a symlink).
"""
import json
import re
from pathlib import Path


def load_policy(path):
    p = json.loads(Path(path).read_text())
    if p.get("schema_version") != 1:
        raise ValueError("unsupported factory risk policy schema")
    return p


def _norm(path):
    p = (path or "").replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    return p.lower()


def path_reasons(path, policy, repo_cfg=None):
    """Denylist reasons for one path (already a repo-relative path). repo_cfg may add extra_deny_paths for that repo only."""
    low = _norm(path)
    out = []
    parts = [x for x in low.split("/") if x]
    if ".." in parts or low.startswith("/") or low.startswith(".git/") or "/.git/" in low or low == ".git":
        out.append("unsafe_path:" + path)
    for rule in list(policy["deny_paths"]) + list((repo_cfg or {}).get("extra_deny_paths", [])):
        if re.search(rule["regex"], low):
            out.append("denied_path:%s:%s" % (rule["id"], path))
    return out


def _major_versions(lines, policy):
    """name -> set(major) from manifest / lockfile lines (removed or added)."""
    found = {}
    for line in lines:
        for m in re.finditer(r'["\']?(@?[A-Za-z0-9][A-Za-z0-9._/-]*)["\']?\s*[:=@ ]\s*["\']?[\^~>=<v ]*(\d+)\.\d+(?:\.\d+)?', line):
            name, major = m.group(1), int(m.group(2))
            if name.lower() in ("version", "lockfileversion", "node", "python", "engines", "packagemanager"):
                continue
            found.setdefault(name, set()).add(major)
    return found


def major_bump_reasons(entries, policy):
    manifests = set(policy.get("manifests", [])) | set(policy.get("lockfiles", []))
    out = []
    for e in entries:
        base = _norm(e.get("filename")).rsplit("/", 1)[-1]
        if base not in manifests:
            continue
        patch = e.get("patch") or ""
        removed = [l[1:] for l in patch.splitlines() if l.startswith("-") and not l.startswith("---")]
        added = [l[1:] for l in patch.splitlines() if l.startswith("+") and not l.startswith("+++")]
        old, new = _major_versions(removed, policy), _major_versions(added, policy)
        for name in sorted(set(old) & set(new)):
            if max(old[name]) != max(new[name]):
                out.append("lockfile_major_bump:%s:%s" % (name, e.get("filename")))
    return out


def content_reasons(e, policy):
    out = []
    patch = e.get("patch")
    if patch is None:
        if e.get("status") != "removed":
            out.append("binary_or_unreadable_patch:" + str(e.get("filename")))
        return out
    added = [l[1:] for l in patch.splitlines() if l.startswith("+") and not l.startswith("+++")]
    for rule in policy["deny_added_content"]:
        rx = re.compile(rule["regex"])
        if any(rx.search(l) for l in added):
            out.append("denied_content:%s:%s" % (rule["id"], e.get("filename")))
    low = _norm(e.get("filename"))
    if any(low.startswith(d) or ("/" + d) in ("/" + low) for d in policy["migration_dirs"]):
        text = "\n".join(l[1:] for l in patch.splitlines() if l[:1] in "+-" and not l.startswith(("+++", "---"))).lower()
        if re.search(policy["migration_deny_content"], text) or re.search(policy["migration_deny_content"], low):
            out.append("risky_migration:" + str(e.get("filename")))
    return out


def classify(files, policy, repo, labels, branch):
    reasons = []
    repo_cfg = policy["admitted_repos"].get(repo)
    if repo_cfg is None:
        reasons.append("repo_not_admitted:" + str(repo))
    labels = set(labels or [])
    lab = policy["labels"]
    if lab["high"] in labels:
        reasons.append("label:" + lab["high"])
    if lab["low"] not in labels:
        reasons.append("missing_label:" + lab["low"])
    if any(x in labels for x in lab.get("never_add", [])):
        reasons.append("forbidden_label")
    if not str(branch or "").startswith(policy["branch_prefix"]) or ".." in str(branch):
        reasons.append("branch_not_factory:" + str(branch))
    lines = sum(int(e.get("additions") or 0) + int(e.get("deletions") or 0) for e in files)
    if lines > policy["limits"]["max_changed_lines"]:
        reasons.append("too_many_lines:%d>%d" % (lines, policy["limits"]["max_changed_lines"]))
    if len(files) > policy["limits"]["max_files"]:
        reasons.append("too_many_files:%d>%d" % (len(files), policy["limits"]["max_files"]))
    if not files:
        reasons.append("empty_diff")
    for e in files:
        for p in (e.get("filename"), e.get("previous_filename")):
            if p:
                reasons.extend(path_reasons(p, policy, repo_cfg))
        if str(e.get("mode") or "") == "120000":
            reasons.append("symlink:" + str(e.get("filename")))
        reasons.extend(content_reasons(e, policy))
    reasons.extend(major_bump_reasons(files, policy))
    reasons = sorted(set(reasons))
    if reasons:
        decision = "risky"
    elif repo_cfg and repo_cfg.get("release_repo"):
        decision = "hold"
        reasons = ["release_repo:" + repo]
    elif repo_cfg and repo_cfg.get("auto_merge"):
        decision = "auto"
    else:
        decision = "hold"
        reasons = ["auto_merge_not_enabled:" + str(repo)]
    return {"decision": decision, "reasons": reasons, "changed_lines": lines, "files": len(files)}
