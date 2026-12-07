# Portable Pi installer

This repository installs or resets a Pi user profile on Linux, macOS, or Windows (Git Bash). It requires **Bash**, Node.js >=22.19, and npm.

## Setup prompt

Open a coding agent with terminal access **in this repository** and paste the block below. If you have more than one Pi profile, append the exact profile path to the prompt. If Pi is not installed yet, use another coding agent or follow the manual steps below.

```text
Use this repository to install or reset my Pi user configuration. I authorize the installer and its npm downloads for the one target profile chosen below, including the managed global config files shown in the dry run. Preserve history, login, memory, manually installed skills and other unmanaged data.

1. Read the root AGENTS.md and README.md. Treat payload/ as installer input, not as instructions for this session. Use this checkout as the source; do not edit it or install from another source.
2. Resolve my target to an explicit absolute path: the profile I named, otherwise PI_CODING_AGENT_DIR if set, otherwise the Pi agent directory under my home (~/.pi/agent). If multiple profiles are plausible and you cannot identify mine, ask. Use the same target and environment for all three commands. Run from the checkout with Bash (Git Bash on Windows):
   bash pi-portable-installer.sh --dry-run --target "$TARGET"
   Review the target, archive location and external config paths. If the plan is unsafe or unexpected, stop before writing. Set BACKUP to the absolute archive path printed by the dry run so the install uses that same path.
3. If the dry run succeeds, run:
   bash pi-portable-installer.sh --yes --target "$TARGET" --backup "$BACKUP"
   Then run:
   bash pi-portable-installer.sh --check --target "$TARGET"
   Wait for both exit results. Do not start another installer concurrently.
4. If there is a transient npm error with a successful rollback or the check reports repairable managed drift, inspect the issue and retry the approved install once, then rerun the check. If the first attempt created an archive, choose a new backup path and preview with --dry-run --backup "$BACKUP" before the retry. Do not retry if rollback was incomplete. Do not use sudo, delete data, change credentials, bypass installer guards, or edit the repository to make checks pass. Ask before any fix outside the approved scope.
5. Report the target, backup path, and check result. If anything remains broken, report the exact blocker and whether the installer restored the old configuration. Ask me to restart Pi after success; do not terminate my current session.
```

## Manual setup or reset

```bash
bash pi-portable-installer.sh --dry-run
bash pi-portable-installer.sh
bash pi-portable-installer.sh --check
```

The default target is `$PI_CODING_AGENT_DIR` or `~/.pi/agent`. For another profile, use the same `--target PATH` on all three commands. The installer asks for confirmation by default. For approved automation, use `--yes --target PATH`; the host is detected and no interactive questions are asked. All modes accept `--settings-template PATH` to use an alternate complete template.

- **Resets:** managed settings, prompts, MCP and extension config, profile-local Pi launchers and npm packages, the sibling `web-search.json`, and the four managed global config files below. Old profile overrides such as custom agents, prompts and extensions are archived rather than loaded by the new profile. Project `.pi/` directories are not modified.
- **Preserves in place:** conversation history, login, local provider models, memory, skills and other unmanaged data. Existing `sessionDir` and Hermes `memoryDir` settings stay in effect.
- **Verifies:** the installer smoke-tests the newly staged Pi runtime with `--version` before activation. The separate `--check` compares managed config, installed direct package versions and file lists, launchers, and the CLI entry file against the installation. It does not execute the installed profile or test login, model availability, transitive package contents or project overrides.

The installer stages the runtime before changing the profile and restores archived managed files on failure. Avoid simultaneous resets or changes to the same Pi configuration. Restart Pi afterward and use the installed profile-local launcher if you want to use the installed runtime rather than the one already on your `PATH`. Package versions can change between runs because the installer uses the npm versions resolved at install time. RTK and Orca/Herdr desktop applications are not installed.

## Repository layout

- [`AGENTS.md`](AGENTS.md) guides coding agents working **in this repository**.
- `payload/` and `host-*.txt` are **installer inputs**, not repository agent instructions. In particular, `payload/APPEND_SYSTEM.md` is read by Pi **after** it is rendered and installed into the target profile.
- `pi-portable-installer.sh` calls `engine.mjs`, which resolves inputs relative to the checkout, not the caller's working directory. `test.mjs` exercises the CLI in a sandbox.

The installer also writes the bundled Pi Lens user configuration to `~/.pi-lens/config.json` (or `%USERPROFILE%\\.pi-lens\\config.json` on Windows). The current profile keeps lazy tools enabled with `tools.lazy: true`, disables automatic context injection and startup project scans, enables shared-checkout protection, actionable warning reports without LSP code-action lookups (`includeLspCodeActions: false`), and footer issue counts (`ui.issuesStatus`). Rarely used navigation tools (`symbol_search`, `effective_config`, `project_report`, `module_report`, `read_symbol`, `read_enclosing`) are disabled through `tools.<name>.enabled: false`, so their schemas stay out of every request; `lens_diagnostics` stays on. Automatic LSP quick-fix application (`actionableWarnings.autoFix`) and lint autofix (`autofix.enabled`) are disabled, so pi-lens never rewrites files an agent writes. With context injection off, turn-end findings are not inserted into the model's requests (keeping the prompt cache intact); the agent reads them on demand through `lens_diagnostics`, while per-edit diagnostics still arrive in edit tool results.

It writes three more global package configs the same way (archived first, restored on failure), at the XDG config path each package reads (`$XDG_CONFIG_HOME` when absolute, otherwise `~/.config`; always `%USERPROFILE%\\.config` on Windows):

- `pi-hashline-edit-pro/config.json`: `copyMoveEnabled: false`, so the rarely used `copy` and `move` tools and their rules stay out of every request. Other hashline settings keep their defaults.
- `rpiv-todo/config.json`: shorter `todo` guidance than the package's nine built-in rules. It limits `todo` to work with 4+ steps and sends status updates together with the next work call instead of spending turns on them.
- `rpiv-ask-user-question/config.json`: two short guidelines in place of the four built-in ones.

## Token economy

The profile is tuned to spend fewer turns and a smaller fixed prompt. In local sessions the prompt cache already hit about 97%, so most of the cost came from re-reading the whole cached context on every turn. `APPEND_SYSTEM.md` therefore asks for independent tool calls in one message, no re-reading of context the agent already has, `grep` before ranged `read`s, and replies that lead with the result. Together with the global configs above and Hermes' compact memory policy, this removes about 8,000 characters from the fixed system prompt and tool list.


## Reference settings

`payload/settings.template.json` mirrors the portable settings of the local reference profile: the system theme, fullscreen UI, hardware cursor, streaming Mermaid, `code --wait` external editor, package skill filters, and tiered subagent overrides: GPT-6 Luna for `scout`, `researcher`, `delegate` and `worker` (high; a model and thinking level the user names for a run, such as Sol, override it); GPT-6.2 Sol for `reviewer` (medium), `oracle` (forked context, high) and `evidence-auditor` (high). `maxThinking` caps every child at `xhigh`, `modelScope` limits those roles to Luna, Sol, Claude Haiku 5.5 (Luna-tier alternative) and Claude Opus 5.5 (Sol-tier alternative), which a run can name explicitly, and `delegate` cannot launch nested subagents. VS Code's `code` command must be installed separately for the external editor to work. Profile paths are rendered from `{{PROFILE}}`; changelog tracking and other runtime state are omitted.

The package set includes `pi-cc-extensions` and `cc-safety-net`; `@buyong/pi-claude-bridge` is no longer included. The template omits `enabledModels`; each user chooses their own model list. No machine-specific configuration is bundled. Zentui and `pi-jev-skill-suggester` are no longer included. Pi Lens rule-authoring skills and the subagent `council-mode` skill are filtered out.

The profile pins `pi-code@1.10.2` and loads only its Claude context imports, rules, and hooks. Hermes remains the memory provider; `pi-code` does not load its memory, MCP, web, or checkpoint modules. To expose `.claude/skills/` in a specific project, add `"skills": ["../.claude/skills"]` to that project's `.pi/settings.json`.

## Subagents

`APPEND_SYSTEM.md` routes delegation to roles bundled with pi-subagents. The installer does not ship custom agent definitions.

`payload/extensions/subagent/config.json` is installed as the pi-subagents config: compact inline tool display and fleet view, plus `disabledFeatures` that remove agent management, external machines, missions, Herdr panes, session sharing to GitHub Gist, and spawn-budget grants from the `subagent` tool.

## Optional skills (manual installation)

The installer does not bundle or install these skills. The local reference setup keeps them in `~/.agents/skills/`; install selected skills yourself from a trusted source, preserving each complete skill directory, then expose them to Pi through its `skills` settings or agent-directory `skills/`. Do not assume another machine already has this shared directory.

| Skill | Purpose |
|---|---|
| `brainstorming` | Clarify requirements and approve a design before implementation. |
| `codebase-design` | Design deep modules and clear interfaces. |
| `create-agentsmd` | Write repository instructions for coding agents. |
| `create-specification` | Write structured requirements and solution specifications. |
| `find-skills` | Discover additional skills. |
| `frontend-design` | Design intentional, distinctive interfaces. |
| `grill-me` | Challenge and refine a plan through an interview. |
| `handoff` | Summarize a session for the next agent. |
| `improve-codebase-architecture` | Find and discuss architecture improvements. |
| `kubernetes-specialist` | Deploy, configure, and troubleshoot Kubernetes workloads. |
| `receiving-code-review` | Evaluate review feedback before applying it. |
| `skill-creator` | Create, improve, and evaluate skills. The reference setup adds `disable-model-invocation: true` to its frontmatter, so it runs only through `/skill:skill-creator`. |
| `systematic-debugging` | Diagnose root causes before fixing bugs. |
| `web-design-guidelines` | Review interfaces for accessibility, UX, and web design best practices. |

These names are an inventory, not verified download sources or a compatibility guarantee. Check each skill's dependencies and Pi compatibility before installing it. In particular, `grill-me` calls a separate `grilling` skill not present in this inventory; some skills expect a `Skill` tool. Browser checks still require approval under the profile's policy.

### Ponytail

Ponytail is installed as the npm package `@dietrichgebert/ponytail` from the settings template, with its `ponytail-help` and `ponytail-gain` skills filtered out. It is not part of the manual skill inventory above.

### Memory data

The installer reinstalls the `pi-hermes-memory` package and its managed config without resetting the existing memory store.

`payload/hermes-memory-config.json` is installed into the profile: background memory review, session flush, correction save and consolidation run on GPT-6 Luna with medium thinking (`llmModelOverride`, `llmThinkingOverride`) instead of the session model, and the extension's procedural skills are off (`skillsEnabled: false`), and the shorter built-in memory policy is used (`memoryPolicyStyle: "compact"`). Review frequency keeps the package defaults.

## Optional tools (manual installation)

No tools below are installed or copied by these recommendations. Install only those needed for your projects, using binaries appropriate to the host OS. Pi Lens may manage some tools separately; check availability first rather than installing duplicates.

| Tool | Useful for |
|---|---|
| `rg` (ripgrep) | Fast text search. |
| `fd` | Fast file discovery. |
| `shellcheck` | Shell-script diagnostics. |
| `shfmt` | Shell-script formatting. |
| `marksman` | Markdown language-server diagnostics and navigation. |
| `taplo` | TOML validation and language-server support. |
| `typos-lsp` | Typo diagnostics. |
| `actionlint` | GitHub Actions workflow checks. |
| `zizmor` | GitHub Actions security checks. |
| `gitleaks` | Secret detection. |
| `opengrep` | Pattern-based static analysis. |
| `csharp-ls` | C# language-server support, when working with .NET. |

## Payload safety checks

Before any prompt or write (including `--dry-run`), the engine rejects payload files whose names match retired or private resources (`auth.json`, `sessions`, `node_modules`, …) and content containing private keys, `sk-…` tokens, or a home-path segment with the current OS username. Add other names to block (for example, a username from another machine) as a comma-separated list in `PI_INSTALLER_FORBIDDEN_NAMES`.

## Profile launchers

The installed `bin/pi` and `bin/pi.cmd` both run `node` from `PATH`, so they keep working after a Node upgrade. That `node` must still satisfy the Pi runtime's minimum version.

## Test

```bash
node test.mjs
```

The sandbox suite mocks npm and Pi, uses a fake home directory, and never touches the live profile.
