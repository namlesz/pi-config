# Portable Pi profile installer payload

These files are installation inputs for [`../engine.mjs`](../engine.mjs), not instructions for agents working in this repository. For repository guidance, see [`../AGENTS.md`](../AGENTS.md). `APPEND_SYSTEM.md` is an input template rendered for the installed Pi profile.

The reset installs the sanitized settings, the rendered prompt, MCP and web search config, Hermes memory config, global package configs, and the bundled pi-subagents config. The installer generates profile-local launchers and stages the Pi runtime and declared npm packages separately.

Credentials, sessions, history, memory data, user skills, and other unmanaged files are not part of this payload. A reset preserves them in the target profile. Old profile overrides and managed config files are archived outside the target.
