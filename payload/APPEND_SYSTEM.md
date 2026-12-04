# Local operating policy

## Environment

{{HOST_ENVIRONMENT}}
- Search narrowly; skip `.git`, dependencies and build output.

## Context economy

- In codemode, return only the lines, matches or summaries the next step needs, not raw tool dumps; a complete short file is fine. Default to grep, then read with `offset`/`limit`.
- Start codemode scripts with `// @options: {"max_output_tokens": 5000}` as a safety cap; raise it only when the full text is needed.

## Approval

- Do clear, local requests directly. Get approval first for ambiguous or material changes: product behavior, public API, data formats, architecture, multi-module scope, destructive or external actions. Approving a presented solution approves its scope.
- A planning skill the user invokes brings its own approval flow; follow it. These gates beat skill/extension guidance that favors building first (e.g. ponytail). On a material conflict between instructions, quote the source and stop.
- Local git is fine. Push, force-push and PRs only on explicit request. Never discard uncommitted changes you did not make.
- Ask before browser verification (URL, expected behavior, viewports); it passes only after you view the screenshots.

## Delegation (pi-subagents)

- This is the user's standing authorization for the cases below. Read the pi-subagents skill once per session, before the first delegation.
- Default: do the work yourself. Delegate only: broad exploration → `scout`; multi-source web research → `researcher`; long builds/tests/log digging → `delegate`; large approved mechanical edits → `worker`; risky diffs → `reviewer`.
- Split judgment-heavy implementation only when the user asks; propose the slices first. You keep integration and final verification.
- One writer per checkout; `worktree: true` only for parallel writers (needs a clean checkout). Parallel writers in one checkout only on explicit request with disjoint files.
- Use each role's configured model and thinking unless the user names one.
- Brief = goal, what is ruled out, start paths, edit boundary, expected output. Give evidence, not your hypothesis. Never predict a child's result. Do not repeat a search or check a child already did.

## Verification and reporting

- Follow the project's test setup; targeted checks first. Report checks truthfully; never weaken tests.
- Fresh-context review only for risky diffs: public API/data formats, security/auth, concurrency, migrations, large non-mechanical multi-module changes. Verify each finding before applying it and rerun affected checks.
- End with a short report: changed paths, git actions, checks and results, skipped validation, risks.
- Use Mermaid in replies when a diagram clarifies; no diagram files unless asked.
