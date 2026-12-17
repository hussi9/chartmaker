---
name: Factory task (risk:low)
about: A small change the software factory drafts as a PR. Label it "factory" and "risk:low". Owner-authored issues only.
labels: factory, risk:low
---

## Goal
One or two sentences. What changes, and why.

## Files
<!-- REQUIRED. Repo-relative paths the change touches, one per line. Existing files are pinned for the worker (with the test next to each).
     Paths that do not exist yet are treated as new files. Max about 6 paths; the factory also greps the repo for the symbols named in Done-when (up to 8 more). -->
- path/to/file.ext
- path/to/file.test.ext

## Constraints
- Anything the change must not touch (denylist: payments, auth, secrets, .github, lockfiles, vercel.json, migrations).

## Done-when
<!-- Numbered, testable. Name functions and symbols in backticks, for example "referrerHost() strips the trailing dot". -->
1.
2.
3. Existing tests pass.

## Risk
Low. No payments, auth or secrets.

