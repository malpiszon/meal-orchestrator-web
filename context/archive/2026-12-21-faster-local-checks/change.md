---
change_id: faster-local-checks
title: Cut local check time - lighter end-of-turn and pre-commit hooks, fewer local phase checks
status: archived
created: 2026-12-21
updated: 2026-12-21
archived_at: 2026-12-21T17:22:05Z
---

## Notes

Local checks made each agent turn (~3 min) and each commit (~2 min before the signing prompt) slow, and repeated what CI runs anyway. Decision: keep locally only what the agent can fix in context; leave the rest to CI and accept that an occasional error surfaces there. Measurements and the decision are in #255.

On this checkout's filesystem the checks run 10-35x slower than on a native Linux filesystem; moving the repo is a separate, open decision. If it moves, ESLint and `astro check` could go back into the end-of-turn hook (~15 s together there).
