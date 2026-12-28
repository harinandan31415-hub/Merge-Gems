# Active Goal — Merge Gems

Last updated: 2026-12-28

<escape>Status: NO ACTIVE GOAL</escape>

## Active objective

No development goal has been assigned yet. Do not infer one from the roadmap, previous conversations, or the session handoff. Wait for the user to establish the next goal.

## Goal definition

When the user establishes a goal, replace this section with:

- **Objective:** One clear outcome.
- **Definition of done:** Observable, verifiable completion conditions.
- **Constraints:** Branch, compatibility, safety, architecture, and scope rules.
- **Validation:** Tests, checks, reviews, or other evidence required.
- **Progress:** Completed milestones and remaining work.
- **Current checkpoint:** Relevant code commit, files, PRs, and CI state.
- **Next action:** The single best concrete action.

## Goal lifecycle

Use one active goal per project unless the user explicitly asks for multiple.

- **Set a new goal:** Establish the objective and definition of done. Ask a clarification only when an essential detail is missing; otherwise use reasonable assumptions and state them.
- **Continue:** Interpret “Let's continue our work” as continuing this project's active goal when the project is already established in the conversation.
- **Fast:** “Let's continue our work fast” means prioritize the next highest-value action, minimize unnecessary explanation, and keep progress updates concise. It does not mean skipping validation or safeguards.
- **Status:** When asked for the current goal, summarize its objective, progress, blockers, and next action.
- **Pause:** Preserve the goal and checkpoint with status PAUSED. Do not discard unfinished work.
- **Resume:** Restore ACTIVE status and continue from the saved checkpoint after verifying live GitHub state.
- **Change:** Update the objective, definition of done, and constraints. Preserve important prior decisions; archive a materially replaced goal under `docs/goals/archive/` when useful.
- **Complete:** Verify every definition-of-done condition before marking COMPLETED. Record the evidence and final code checkpoint. Do not claim completion on the basis of intent alone.

## Project guardrails

Work exclusively on v1-next; never modify main. Keep simulator-only research separate from accepted live game behavior. Do not change live economy, progression, UI or saves without evidence and user direction.

## Goal maintenance rules

Update this file during substantial work, not after every trivial message. Keep progress factual and concise. Link implementation commits, PRs, test runs, and supporting documents. Distinguish code changes from documentation-only changes. Never mark tests passed unless a live result or actual test execution proves it.

## Initial next action

Choose the next user-approved feature or research task; do not infer a new priority from the roadmap.

The next goal should be explicitly chosen by the user.
