# AI Context — Merge Gems

Last verified: 2026-12-28 (GitHub)

## Purpose
Merge Gems is a cozy browser-based idle puzzle game: open crates, discover real-world gemstones, merge matching gems, earn coins, and grow a crystal sanctuary.

## Repository and strict rules
- Repository: [harinandan31415-hub/Merge-Gems](https://github.com/harinandan31415-hub/Merge-Gems)
- **Work exclusively on `v1-next`. Never modify `main`.**
- Last verified project-code checkpoint before context documentation: `35095629b51b5d9a8d2e111749ebcd2e4d678029327aa5d9b18c0891923a4169`.
- Latest code commit at that checkpoint: `test: handle reduced currency report catalog matrix`.
- Latest push validation on that code checkpoint: [run 52080558861](https://github.com/harinandan31415-hub/Merge-Gems/actions/runs/52080558861), completed successfully.
- No open PR was found during the 2026-12-28 check. Recheck live state before any PR operation.

## Read order
1. `docs/ACTIVE_GOAL.md` — the current objective, completion criteria, progress, blockers, and next action. It is authoritative for what we are trying to accomplish now.
2. `docs/SESSION_HANDOFF.md` — latest working state and next action.
2. `README.md` — architecture, run instructions, and test/simulation commands.
3. `docs/GAME_DESIGN.md` — accepted game rules and design pillars.
4. `docs/ROADMAP.md` — milestones and unimplemented features.
5. `docs/ECONOMY_BALANCE.md` — extensive research results; read relevant sections, not the entire file by default.
6. `docs/DEVELOPMENT_LOG.md` — chronological durable changes.
7. Relevant implementation and tests under `src/` and `tools/`.

## Architecture and key files
- Native HTML, CSS, and JavaScript modules; no runtime dependencies or build step for the game.
- Entry point: `src/js/main.js`.
- Gem catalog: `src/js/data/gems.js`.
- Economy values: `src/js/data/economy.js`.
- Shared economy rules: `src/js/core/economy.js`.
- Automated simulation, optimization, research, and browser QA: `tools/`.
- Browser progress is stored in local storage; save export/import remains on the roadmap.

## Important invariants
- Distinguish accepted live game behavior from simulator-only experiments. Research output is not a design decision until the user accepts it.
- Preserve the deterministic simulator, accounting assertions, regression coverage, and reproducible random seeds.
- Use automated simulation/optimization and evidence-based comparisons for balance work; the user has said there is not time for extensive manual gameplay tuning.
- Do not change live economy values, progression, UI, or save behavior merely because a research candidate scores well.
- Preserve the cozy, unhurried design and the currently documented save/offline-progress rules.

## Current direction
Milestone 1 (first playable) is complete. Milestone 2 and later content remain on the roadmap. Recent work expanded research-only analysis of board recovery, Crystal Dust use, purchase priorities, and post-Ruby content depth. These studies did not change player-facing behavior or live economy settings.

## Goal workflow
- The active objective lives in `docs/ACTIVE_GOAL.md`; one active goal per project unless the user explicitly requests otherwise.
- “Let's continue with Merge Gems” resumes this repository and loads its active goal.
- Once the project is established in a conversation, “Let's continue our work” continues the same goal. Adding “fast” means prioritize the next valuable action and keep explanations concise, without skipping safety or validation.
- Support natural-language goal operations: set a new goal, report goal status, pause, resume, change, and complete after verifying the definition of done.
- Update the active goal and session handoff during substantial work. Archive materially replaced goals under `docs/goals/archive/` when useful.

## Resume
Verify live `v1-next` HEAD and CI, read `docs/ACTIVE_GOAL.md`, then read `docs/SESSION_HANDOFF.md`. Work only on `v1-next`; update both files before ending a substantial session.
