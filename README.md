# Portable Pi installer

`pi-portable-installer.sh` is a small, committed Bash launcher for the adjacent `engine.mjs`. The engine reads `payload/` and the adjacent host templates at runtime, so invocation works from any current directory. It requires **Bash** (Linux/macOS Bash or Windows Git Bash), Node.js >=22.19, and npm.

```bash
bash pi-portable-installer.sh --help
bash pi-portable-installer.sh --dry-run
bash pi-portable-installer.sh --host windows
```

The installer prompts for `windows` or `unix` when `--host` is omitted, then prints the exact clean replacement scope and requires typing `yes`. It archives the existing profile (except the existing `skills` directory, which remains in place and untouched), sibling `web-search.json`, and global `~/.pi-lens/config.json` outside the target, installs a fresh allowlist, and restores originals on failure. Never run it against the live development profile while developing the installer.

The default target is `$PI_CODING_AGENT_DIR` or `~/.pi/agent`; use `--target PATH` for a sandbox. `--settings-template PATH` accepts the approved complete template. The default installs the latest npm package versions and generates host-specific `APPEND_SYSTEM.md`; versions may differ between runs. RTK is not bundled, downloaded, installed, or copied. If needed, install it manually from <https://github.com/rtk-ai/rtk#installation>, then run `rtk init -g --agent pi` after setup.

The installer also writes the bundled Pi Lens user configuration to `~/.pi-lens/config.json` (or `%USERPROFILE%\\.pi-lens\\config.json` on Windows). The current profile keeps lazy tools enabled with `tools.lazy: true`, disables automatic context injection and startup project scans, enables shared-checkout protection, actionable warning reports without LSP code-action lookups (`includeLspCodeActions: false`), and footer issue counts (`ui.issuesStatus`). Rarely used navigation tools (`symbol_search`, `effective_config`, `project_report`, `module_report`, `read_symbol`, `read_enclosing`) are disabled through `tools.<name>.enabled: false`, so their schemas stay out of every request; `lens_diagnostics` stays on. Automatic LSP quick-fix application (`actionableWarnings.autoFix`) and lint autofix (`autofix.enabled`) are disabled, so pi-lens never rewrites files an agent writes. With context injection off, turn-end findings are not inserted into the model's requests (keeping the prompt cache intact); the agent reads them on demand through `lens_diagnostics`, while per-edit diagnostics still arrive in edit tool results.

It writes three more global package configs the same way (archived first, restored on failure), at the XDG config path each package reads (`$XDG_CONFIG_HOME` when absolute, otherwise `~/.config`; always `%USERPROFILE%\\.config` on Windows):

- `pi-hashline-edit-pro/config.json`: `copyMoveEnabled: false`, so the rarely used `copy` and `move` tools and their rules stay out of every request. Other hashline settings keep their defaults.
- `rpiv-todo/config.json`: shorter `todo` guidance than the package's nine built-in rules. It limits `todo` to work with 4+ steps and sends status updates together with the next work call instead of spending turns on them.
- `rpiv-ask-user-question/config.json`: two short guidelines in place of the four built-in ones.

## Token economy

The profile is tuned to spend fewer turns and a smaller fixed prompt. In local sessions the prompt cache already hit about 97%, so most of the cost came from re-reading the whole cached context on every turn. `APPEND_SYSTEM.md` therefore asks for independent tool calls in one message, no re-reading of context the agent already has, `grep` before ranged `read`s, and replies that lead with the result. Together with the global configs above and Hermes' compact memory policy, this removes about 8,000 characters from the fixed system prompt and tool list.

Credentials, sessions/history, caches, secrets, old roles, and retired resources are never shipped or copied into the new profile. Authentication must be repeated. Existing target skills are neither installed nor removed. Orca/Herdr desktop applications are not installed.

## Reference settings

`payload/settings.template.json` mirrors the portable settings of the local reference profile: the system theme, fullscreen UI, hardware cursor, streaming Mermaid, `code --wait` external editor, package skill filters, and tiered subagent overrides: GPT-6 Luna for `scout`, `researcher`, `delegate` and `worker` (high; a model and thinking level the user names for a run, such as Sol, override it); GPT-6.2 Sol for `reviewer` (medium), `oracle` (forked context, high) and `evidence-auditor` (high). `maxThinking` caps every child at `xhigh`, `modelScope` limits those roles to Luna, Sol, Claude Haiku 5.5 (Luna-tier alternative) and Claude Opus 5.5 (Sol-tier alternative), which a run can name explicitly, and `delegate` cannot launch nested subagents. VS Code's `code` command must be installed separately for the external editor to work. Profile paths are rendered from `{{PROFILE}}`; changelog tracking and other runtime state are omitted.

The package set includes `pi-cc-extensions` and `cc-safety-net`; `@buyong/pi-claude-bridge` is no longer included. The template omits `enabledModels`; each user chooses their own model list. No machine-specific configuration is bundled. Zentui and `pi-jev-skill-suggester` are no longer included. Pi Lens rule-authoring skills and the subagent `council-mode` skill are filtered out.

## Bundled subagent definitions

`payload/agents/` is installed as the profile's `agents/` directory:

- `scout.md` shadows the bundled pi-subagents scout with a shorter, conclusion-first report (about 60 lines, short code quotes) so the parent's context stays small. Package updates to the bundled scout prompt do not reach it.

`APPEND_SYSTEM.md` routes delegation to these roles.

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

`pi-hermes-memory` is installed fresh. Memory it stored in the old profile is archived with the rest of the profile and is not copied into the new one.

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

The sandbox suite mocks npm and Pi, uses a fake home directory, and never touches the live profile. The current suite was run on macOS; earlier versions passed on Windows. Linux is untested.
