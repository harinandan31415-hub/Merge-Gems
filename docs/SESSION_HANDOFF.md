# Session Handoff — Merge Gems

Last updated: 2026-12-28

## Active goal
No development goal is currently assigned. See [`docs/ACTIVE_GOAL.md`](ACTIVE_GOAL.md). Do not infer a new feature priority from the roadmap; establish the next goal from the user's request.

## Live repository checkpoint
- Repository: `harinandan31415-hub/Merge-Gems`
- Working branch: `v1-next`
- Strict rule: never modify `main`.
- Latest verified project-code commit before context-only documentation: `35095629b51b5d9a8d2e111749ebcd2e4d678029327aa5d9b18c0891923a4169`
- Commit subject: `test: handle reduced currency report catalog matrix`.
- Latest push workflow on that code checkpoint: [52080558861](https://github.com/harinandan31415-hub/Merge-Gems/actions/runs/52080558861), completed successfully.
- No open PR was found during the 2026-12-28 check.
- This handoff and the root `AI_CONTEXT.md` are context-only documentation; their commits are subsequent to the recorded code checkpoint.

## Objective
The long-term product objective is to continue development of the cozy browser-based gem-merging idle puzzle game while preserving accepted game rules and using automated evidence rather than time-consuming manual balance tuning. The current active development goal is unset; read `docs/ACTIVE_GOAL.md` before selecting work.

## Current implementation
- The game is a native HTML/CSS/JavaScript module project.
- The first playable milestone is complete: 4×4 board, crates, Quartz start, distinct gem merging, passive income, starter upgrades, discovered-only Encyclopedia, local save, capped offline progress, responsive layout, and browser QA.
- The live gem progression documented in `docs/GAME_DESIGN.md` is Quartz → Amethyst → Citrine → Rose Quartz → Garnet → Peridot → Topaz → Sapphire → Emerald → Ruby.
- Economy simulation, optimization, policy research, and browser integration checks are implemented under `tools/`.
- `docs/ECONOMY_BALANCE.md` contains extensive simulator evidence and caveats. Refer to specific sections before repeating studies.

## Recent research checkpoint
Research-only studies on `v1-next` have examined:
- Post-Ruby content depth, including provisional +4 and +6 gem tiers.
- Dust-funded reclamation and board expansion.
- Fixed and escalating Dust expansion prices and affordability.
- Purchase priorities, Space upgrade caps, reserve strategies, and their effects on progression.
- The most recent logged analyses remain exploratory. No research candidate has been adopted as a live feature or live economy change.

The latest code commit only adjusts a test for a reduced currency-report catalog matrix. The latest push regression workflow passed.

## Accepted roadmap state
- Milestone 1 — First playable: complete.
- Milestone 2 — Idle and collection depth: mystery presents/geodes, additional gem families and reviewed facts, upgrade branches/effects, gem-specific visual identity, and save export/import remain open.
- Milestones 3 and 4 remain future work; see `docs/ROADMAP.md` for the authoritative checklist.

## Important constraints
- Work only on `v1-next`; never modify `main`.
- Do not treat research-only simulator output as a product decision.
- Do not manually retune live gameplay without evidence and user direction.
- Preserve all economy accounting, simulator determinism, tests, and browser QA.
- Run only the validation relevant to the requested change, but do not claim tests passed unless they were actually run.

## Validation commands
See the current `README.md` for the authoritative list. Common checks include:
- `node --test tools/economy-sim.test.mjs`
- Relevant focused research/test scripts under `tools/`
- `node tools/browser-qa.mjs`
- The branch's GitHub Actions workflow, `Economy and browser regression`.

## Blockers / unknowns
No active code blocker or selected next feature was established by the current context-maintenance request. Do not invent a product priority; use the user's next task to choose the roadmap/research direction.

## Next action
No active goal is currently set. When the user establishes one, verify the live `v1-next` HEAD and current CI first. Then read the relevant roadmap/design/economy sections and implement only the requested next step. For economy work, prefer deterministic simulation and optimizer-based comparison over extended manual play-testing.

## References
- [Repository](https://github.com/harinandan31415-hub/Merge-Gems)
- [Roadmap](docs/ROADMAP.md)
- [Game design](docs/GAME_DESIGN.md)
- [Economy balance research](docs/ECONOMY_BALANCE.md)
- [Development log](docs/DEVELOPMENT_LOG.md)
