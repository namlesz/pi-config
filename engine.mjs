#!/usr/bin/env node
/** Portable Pi profile installer engine. Uses only Node's standard library. */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const MIN_NODE = [22, 19, 0];
const installerRoot = path.dirname(fileURLToPath(import.meta.url));
const payloadRoot = path.join(installerRoot, "payload");
const RESET_ENTRIES = [
  "settings.json", "APPEND_SYSTEM.md", "mcp.json", "hermes-memory-config.json",
  "extensions", "bin/pi", "bin/pi.cmd", ".pi-runtime", "npm",
];
const RETIRED_ENTRIES = [
  "AGENTS.md", "SYSTEM.md", "agents", "prompts", "themes", "web-search.json",
  "subagents.json", "subagent-extensions",
];
const forbiddenResource =
  /(^|[/\\])(auth\.json|trust\.json|models-store\.json|subagents\.json|run-history|sessions|mcp-cache|mcp-onboarding|node_modules|friday\.md|rtk(?:[-.]|$)|herdr(?:[-.]|$)|orca(?:[-.]|$)|quotas?\.json|zentui(?:\.json|$))([/\\]|$)/i;
/** Secrets plus home-path segments naming the current user or PI_INSTALLER_FORBIDDEN_NAMES (comma-separated). */
function forbiddenContentPattern() {
  let current = "";
  try {
    current = os.userInfo().username;
  } catch {}
  const names = [current, ...(process.env.PI_INSTALLER_FORBIDDEN_NAMES || "").split(",")]
    .map((name) => name.trim())
    .filter((name) => name.length >= 3)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const segments = names.map((name) => `[\\\\/]${name}(?:[\\\\/]|$)`);
  return new RegExp(
    ["BEGIN (?:RSA|OPENSSH|EC|PRIVATE)", "sk-[A-Za-z0-9]{16,}", ...segments].join("|"),
    "im",
  );
}
const forbiddenContent = forbiddenContentPattern();
const excludedDirectoryNames = new Set([
  ".ruff_cache",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
]);

function usage() {
  console.log(`Portable Pi profile installer

Usage: pi-portable-installer.sh [options]

Options:
  --target PATH              managed profile (default: PI_CODING_AGENT_DIR or ~/.pi/agent)
  --settings-template PATH   approved complete settings template (never merged)
  --host windows|unix        selected host family (otherwise prompted; detected host is suggested)
  --backup PATH              archive directory (default: target sibling)
  --dry-run                  validate and print the exact plan; never prompt or write
  --check                    verify the installed profile without reinstalling
  --yes                      approve reset without prompts (requires explicit --target)
  --help                     show this help

Only managed configuration and retired overrides are archived and replaced.
Sessions, authentication, user skills and other unmanaged data stay in place.
`);
}
function fail(message) {
  throw new Error(message);
}
/** Case-folds only where the default filesystem is case-insensitive (Windows, macOS). */
function norm(p) {
  const resolved = path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "linux" ? resolved : resolved.toLowerCase();
}
function isWithin(parent, child) {
  const a = norm(parent);
  const b = norm(child);
  return b === a || b.startsWith(`${a}${path.sep}`);
}
function overlap(a, b) {
  return isWithin(a, b) || isWithin(b, a);
}
function display(p) {
  return process.platform === "win32" ? p.replaceAll("\\", "/") : p;
}
function expandHome(value) {
  if (!value) return value;
  if (value === "~") return os.homedir();
  if (value.startsWith(`~${path.sep}`) || value.startsWith("~/"))
    return path.join(os.homedir(), value.slice(2));
  return value;
}
function parseArgs(argv) {
  const out = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      out.help = true;
      continue;
    }
    if (["--dry-run", "--check", "--yes"].includes(arg)) {
      out[{ "--dry-run": "dryRun", "--check": "check", "--yes": "yes" }[arg]] = true;
      continue;
    }
    const takes = {
      "--target": "target",
      "--settings-template": "settingsTemplate",
      "--host": "host",
      "--backup": "backup",
    };
    if (takes[arg]) {
      if (!argv[i + 1] || argv[i + 1].startsWith("--"))
        fail(`${arg} requires a value`);
      out[takes[arg]] = argv[++i];
      continue;
    }
    fail(`unknown option: ${arg}`);
  }
  if ([out.dryRun, out.check, out.yes].filter(Boolean).length > 1)
    fail("--dry-run, --check and --yes cannot be combined");
  if (out.yes && !out.target) fail("--yes requires an explicit --target");
  if (out.check && out.backup) fail("--check does not take --backup");
  return out;
}
let inputInterface;
let pendingAnswer;
let pipedAnswers;
function askAnswer(prompt) {
  if (!process.stdin.isTTY) {
    process.stdout.write(prompt);
    if (pipedAnswers === undefined) {
      const input = fs.readFileSync(0, "utf8");
      pipedAnswers = input ? input.split(/\r?\n/) : [];
      if (input.endsWith("\n")) pipedAnswers.pop();
    }
    const answer = pipedAnswers.shift();
    return Promise.resolve({
      answer: (answer || "").trim(),
      eof: answer === undefined,
    });
  }
  if (!inputInterface) {
    inputInterface = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    inputInterface.on("close", () => {
      const resolve = pendingAnswer;
      pendingAnswer = undefined;
      resolve?.({ answer: "", eof: true });
    });
  }
  return new Promise((resolve) => {
    pendingAnswer = resolve;
    inputInterface.question(prompt, (answer) => {
      pendingAnswer = undefined;
      resolve({ answer: answer.trim(), eof: false });
    });
  });
}
function ask(prompt) {
  return askAnswer(prompt).then(({ answer }) => answer);
}
function closeInput() {
  inputInterface?.close();
  inputInterface = undefined;
  pendingAnswer = undefined;
  pipedAnswers = undefined;
}
function detectedHost() {
  if (process.platform === "win32") return "windows";
  if (process.platform === "linux" || process.platform === "darwin")
    return "unix";
  return null;
}
export async function chooseHost(opts) {
  const detected = detectedHost();
  if (!detected) fail(`unsupported execution platform: ${process.platform}`);
  if (opts.host && !["windows", "unix"].includes(opts.host))
    fail(`--host must be windows or unix, got ${opts.host}`);
  let host = opts.host;
  if (!host) {
    host = opts.dryRun || opts.check || opts.yes
      ? detected
      : (await ask(
          `Detected host: ${detected}. Select host family [windows|unix] (Enter accepts ${detected}): `,
        )) || detected;
  }
  if (!["windows", "unix"].includes(host))
    fail(`invalid host selection: ${host}`);
  if (!opts.dryRun && host !== detected)
    fail(
      `selected host ${host} does not match execution host ${detected}; refusing real installation`,
    );
  return host;
}
const HOST_PLACEHOLDER = "{{HOST_ENVIRONMENT}}";
export function renderAppend(shared, hostText) {
  if (!shared.includes(HOST_PLACEHOLDER))
    fail(`APPEND_SYSTEM.md is missing the ${HOST_PLACEHOLDER} placeholder`);
  return shared.replace(HOST_PLACEHOLDER, () => hostText.trim());
}
function version(raw) {
  const m = String(raw).match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function atLeast(actual, wanted) {
  return (
    actual &&
    (actual[0] > wanted[0] ||
      (actual[0] === wanted[0] &&
        (actual[1] > wanted[1] ||
          (actual[1] === wanted[1] && actual[2] >= wanted[2]))))
  );
}
function nodeCheck() {
  const actual = version(process.versions.node);
  if (!atLeast(actual, MIN_NODE))
    fail(
      `Node ${MIN_NODE.join(".")} or newer is required (found ${process.versions.node})`,
    );
}
function commandVersion(command, args) {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.error || r.status !== 0) return null;
  return { raw: `${r.stdout || ""}\n${r.stderr || ""}`, status: r.status };
}
function npmInvocation() {
  const configured =
    process.env.npm_execpath && path.resolve(process.env.npm_execpath);
  const bundled = path.join(
    path.dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npm-cli.js",
  );
  if (
    configured &&
    fs.existsSync(configured) &&
    /\.(?:c?m?js)$/.test(configured)
  )
    return { command: process.execPath, prefix: [configured] };
  if (fs.existsSync(bundled))
    return { command: process.execPath, prefix: [bundled] };
  return {
    command: process.platform === "win32" ? "npm.cmd" : "npm",
    prefix: [],
  };
}
function checkNpm() {
  const invocation = npmInvocation();
  if (!commandVersion(invocation.command, [...invocation.prefix, "--version"]))
    fail(
      "npm is required but could not be executed; install npm alongside Node.js before retrying",
    );
  return invocation;
}
function rejectSymlinkComponents(target) {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  const rest = absolute
    .slice(parsed.root.length)
    .split(path.sep)
    .filter(Boolean);
  for (const part of rest) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink())
        fail(`unsafe path: symlink/junction component: ${display(current)}`);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
}
/** Global package configs outside the profile, at the paths each package reads (XDG_CONFIG_HOME when absolute, off Windows). */
function globalConfigsFor(home) {
  const xdg = process.env.XDG_CONFIG_HOME;
  const configHome =
    process.platform !== "win32" && xdg && path.isAbsolute(xdg)
      ? path.resolve(xdg)
      : path.join(home, ".config");
  return [
    ["pi-lens", path.join(home, ".pi-lens")],
    ["pi-hashline-edit-pro", path.join(configHome, "pi-hashline-edit-pro")],
    ["rpiv-todo", path.join(configHome, "rpiv-todo")],
    ["rpiv-ask-user-question", path.join(configHome, "rpiv-ask-user-question")],
  ].map(([name, dir]) => ({
    name,
    dir,
    file: path.join(dir, "config.json"),
    payload: `config/${name}.json`,
  }));
}
/** Directories from `dir` up to (not including) the first existing ancestor, deepest first. */
function missingDirs(dir) {
  const missing = [];
  for (let current = dir; !fs.existsSync(current); current = path.dirname(current)) {
    if (path.dirname(current) === current) break;
    missing.push(current);
  }
  return missing;
}
function validatePaths(opts) {
  const home = path.resolve(os.homedir());
  const target = path.resolve(
    expandHome(
      opts.target ||
        process.env.PI_CODING_AGENT_DIR ||
        path.join(home, ".pi", "agent"),
    ),
  );
  if (
    [path.parse(target).root, home, path.join(home, ".pi")].some(
      (p) => norm(target) === norm(p),
    )
  )
    fail(
      `unsafe target: refusing filesystem root, home, or home/.pi itself: ${display(target)}`,
    );
  rejectSymlinkComponents(target);
  const parent = path.dirname(target);
  rejectSymlinkComponents(parent);
  if (fs.existsSync(target) && !fs.statSync(target).isDirectory())
    fail(`unsafe target: expected a directory: ${display(target)}`);
  const bin = path.join(target, "bin");
  rejectSymlinkComponents(bin);
  if (fs.existsSync(bin) && !fs.statSync(bin).isDirectory())
    fail(`unsafe path: expected a directory: ${display(bin)}`);
  const sibling = path.join(parent, "web-search.json");
  rejectSymlinkComponents(sibling);
  if (fs.existsSync(sibling) && !fs.statSync(sibling).isFile())
    fail(`unsafe sibling config path: expected a file: ${display(sibling)}`);
  const globalConfigs = globalConfigsFor(home);
  for (const { name, file } of globalConfigs) {
    rejectSymlinkComponents(file);
    if (fs.existsSync(file) && !fs.statSync(file).isFile())
      fail(`unsafe ${name} config path: expected a file: ${display(file)}`);
  }
  const backup = path.resolve(
    expandHome(
      opts.backup ||
        path.join(
          parent,
          `.pi-migration-backup-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`,
        ),
    ),
  );
  if (!opts.check && fs.existsSync(backup))
    fail(
      `backup path already exists; choose a new --backup path: ${display(backup)}`,
    );
  rejectSymlinkComponents(path.dirname(backup));
  if (overlap(installerRoot, target) || overlap(installerRoot, backup))
    fail("unsafe overlap: source and target/backup overlap");
  if (overlap(target, backup))
    fail("unsafe overlap: target and backup overlap");
  if (overlap(target, sibling) || overlap(backup, sibling))
    fail("unsafe overlap: sibling path overlaps target or backup");
  for (const { name, file } of globalConfigs)
    if (overlap(target, file) || overlap(backup, file) || overlap(sibling, file))
      fail(`unsafe overlap: ${name} config overlaps managed paths`);
  return {
    home,
    target,
    parent,
    sibling,
    globalConfigs,
    backup,
    source: installerRoot,
  };
}
function preserveProfileLocations(paths, files, settings) {
  function preserved(key, name) {
    const file = path.join(paths.target, name);
    rejectSymlinkComponents(file);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return;
    const text = fs.readFileSync(file, "utf8");
    try {
      const value = JSON.parse(text)?.[key];
      if (typeof value === "string" && value) return value;
    } catch {
      // Invalid JSON cannot supply a storage location.
    }
  }
  const sessionDir = preserved("sessionDir", "settings.json");
  if (sessionDir) settings.sessionDir = sessionDir;
  const memoryDir = preserved("memoryDir", "hermes-memory-config.json");
  if (memoryDir) {
    const config = JSON.parse(payloadText(files, "hermes-memory-config.json"));
    files["hermes-memory-config.json"] = Buffer.from(`${JSON.stringify({ ...config, memoryDir }, null, 2)}\n`);
  }
}
function validatePreservedLocations(paths, files, settings) {
  const writes = [
    ...[...RESET_ENTRIES, ...RETIRED_ENTRIES].map((name) => path.join(paths.target, name)),
    paths.backup, paths.sibling, ...paths.globalConfigs.map(({ file }) => file),
  ];
  const memoryDir = JSON.parse(payloadText(files, "hermes-memory-config.json")).memoryDir;
  for (const [label, dir] of [
    ["session directory", settings.sessionDir],
    ["session directory", process.env.PI_CODING_AGENT_SESSION_DIR],
    ["memory directory", memoryDir],
  ]) {
    if (!dir) continue;
    const absolute = path.resolve(expandHome(dir));
    const canonical = fs.existsSync(absolute) ? fs.realpathSync(absolute) : absolute;
    if (writes.some((file) => overlap(file, absolute) || overlap(file, canonical)))
      fail(`unsafe overlap: a configured ${label} overlaps managed paths`);
  }
  for (const dir of [paths.target, path.join(paths.target, "bin")]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isSymbolicLink()) continue;
      const link = path.join(dir, entry.name);
      if (writes.some((file) => norm(file) === norm(link)) || !fs.existsSync(link)) continue;
      const canonical = fs.realpathSync(link);
      if (writes.some((file) => isWithin(file, canonical)))
        fail(`unsafe overlap: preserved link points into a managed path: ${display(link)}`);
    }
  }
}
function recursivelyRender(value, context, parentKey = "") {
  if (Array.isArray(value))
    return value
      .map((v) => recursivelyRender(v, context, parentKey))
      .filter((v) => v !== null && v !== undefined);
  if (value && typeof value === "object") {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      const rendered = recursivelyRender(item, context, key);
      if (rendered !== null && rendered !== undefined) result[key] = rendered;
    }
    return result;
  }
  if (typeof value !== "string") return value;
  if (
    parentKey === "subagentOnlyExtensions" &&
    value.startsWith("npm/node_modules/")
  )
    value = `{{PROFILE}}/${value}`;
  if (value === "{{WINDOWS_BASH_PATH}}")
    return context.windows ? context.windowsBash : null;
  if (value.startsWith("{{WINDOWS_PATH:") && value.endsWith("}}"))
    return context.windows ? value.slice(15, -2) : null;
  return value
    .replaceAll("{{HOME}}", display(context.home))
    .replaceAll("{{PROFILE}}", display(context.profile));
}
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    fail(`invalid JSON template ${display(file)}: ${e.message}`);
  }
}
function settingsFor(opts, files, paths, host) {
  let raw;
  if (opts.settingsTemplate)
    raw = readJson(path.resolve(expandHome(opts.settingsTemplate)));
  else {
    try {
      raw = JSON.parse(files["settings.template.json"].toString("utf8"));
    } catch (e) {
      fail(`invalid local settings template: ${e.message}`);
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    fail("settings template must contain a JSON object");
  const windowsBash =
    process.platform === "win32" &&
    [
      "C:/Program Files/Git/bin/bash.exe",
      "C:/Program Files/Git/usr/bin/bash.exe",
    ]
      .map((p) => p.replaceAll("/", path.sep))
      .find(fs.existsSync);
  const rendered = recursivelyRender(raw, {
    home: paths.home,
    profile: paths.target,
    windows: host === "windows",
    windowsBash: windowsBash ? display(windowsBash) : "bash.exe",
  });
  if (
    host === "unix" &&
    typeof rendered.shellPath === "string" &&
    /^[A-Za-z]:[\\/]/.test(rendered.shellPath)
  )
    delete rendered.shellPath;
  const packages = Array.isArray(rendered.packages) ? rendered.packages : [];
  if (
    packages.some((item) => {
      const source = typeof item === "string" ? item : item && item.source;
      return typeof source !== "string" || !npmPackageName(source);
    })
  )
    fail("settings template packages must use npm: sources with a package name");
  if (!packages.length)
    fail(
      "settings template must specify the approved npm packages; refusing an empty package set",
    );
  rendered.packages = packages;
  return { settings: rendered, packages };
}
function filesUnder(dir) {
  if (!fs.existsSync(dir))
    fail(`local payload directory is missing: ${display(dir)}`);
  if (!fs.lstatSync(dir).isDirectory())
    fail(`local payload root is not a directory: ${display(dir)}`);
  const result = {};
  const walk = (current, relative = "") => {
    for (const entry of fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (forbiddenResource.test(name))
        fail(`forbidden local payload path: ${name}`);
      if (entry.isDirectory()) {
        if (!excludedDirectoryNames.has(entry.name)) walk(full, name);
      } else if (entry.isFile()) {
        const data = fs.readFileSync(full);
        if (forbiddenContent.test(data.toString("utf8")))
          fail(`possible secret or machine username in local payload: ${name}`);
        result[name] = data;
      } else
        fail(
          `local payload contains unsupported filesystem entry: ${display(full)}`,
        );
    }
  };
  walk(dir);
  for (const host of ["windows", "unix"]) {
    const file = path.join(installerRoot, `host-${host}.txt`);
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile())
      fail(`local host template is missing or not a regular file: ${display(file)}`);
    const data = fs.readFileSync(file);
    if (forbiddenContent.test(data.toString("utf8")))
      fail(`possible secret or machine username in host template: ${host}`);
    result[`__host-${host}.txt`] = data;
  }
  return result;
}
function payloadText(files, name) {
  if (!files[name]) fail(`local payload is missing ${name}`);
  return files[name].toString("utf8");
}
function profileConfig(files, settings, host) {
  return {
    ...Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith("extensions/"))),
    "hermes-memory-config.json": payloadText(files, "hermes-memory-config.json"),
    "mcp.json": payloadText(files, "config/mcp.json"),
    "APPEND_SYSTEM.md": renderAppend(payloadText(files, "APPEND_SYSTEM.md"), payloadText(files, `__host-${host}.txt`)),
    "settings.json": `${JSON.stringify(settings, null, 2)}\n`,
  };
}
async function writePayload(stage, files, settings, host) {
  for (const [name, data] of Object.entries(profileConfig(files, settings, host))) {
    const out = path.join(stage, name);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    await fsp.writeFile(out, data);
  }
}
function npmPackageName(source) {
  return /^npm:((?:@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*)(?:@.+)?$/i.exec(source)?.[1];
}
function packageSource(item) {
  return typeof item === "string" ? item : item.source;
}
function packageInventory(profile, name) {
  const pkg = path.join(profile, "npm", "node_modules", name);
  const manifest = path.join(pkg, "package.json");
  rejectSymlinkComponents(manifest);
  if (!fs.statSync(manifest).isFile()) fail(`invalid package manifest: ${name}`);
  const metadata = readJson(manifest);
  if (metadata.name !== name || typeof metadata.version !== "string")
    fail(`invalid installed package: ${name}`);
  const files = [];
  function walk(dir, prefix = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const file = `${prefix}${entry.name}`;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), `${file}/`);
      else if (entry.isFile()) files.push(file);
    }
  }
  walk(pkg);
  return { version: metadata.version, files: files.sort() };
}
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function piScript(runtime) {
  const pkg = path.join(
    runtime,
    "node_modules",
    "@earendil-works",
    "pi-coding-agent",
    "package.json",
  );
  rejectSymlinkComponents(pkg);
  if (!fs.statSync(pkg).isFile()) fail("invalid Pi package manifest");
  const metadata = readJson(pkg);
  const bin = typeof metadata.bin === "string" ? metadata.bin : metadata.bin?.pi;
  if (typeof bin !== "string" || !bin) fail("installed Pi package does not expose the pi CLI");
  const script = path.resolve(path.dirname(pkg), bin);
  if (!isWithin(path.dirname(pkg), script)) fail("Pi CLI points outside its package");
  rejectSymlinkComponents(script);
  if (!fs.statSync(script).isFile()) fail("Pi CLI is not a regular file");
  return script;
}
function runPi(runtime, stage, args) {
  const script = piScript(runtime);
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: stage,
    env: { ...process.env, PI_CODING_AGENT_DIR: stage, PI_CODING_AGENT_SESSION_DIR: path.join(stage, "sessions") },
    stdio: ["ignore", "inherit", "inherit"],
    ...(args[0] === "--version" ? { timeout: 10_000 } : {}),
  });
  if (result.error || result.status !== 0)
    fail(
      `Pi package operation failed${result.error ? `: ${result.error.message}` : ` (exit ${result.status})`}`,
    );
}
async function installStage(stage, settings) {
  const runtime = path.join(stage, ".pi-runtime");
  const npm = npmInvocation();
  const result = spawnSync(
    npm.command,
    [
      ...npm.prefix,
      "install",
      "--prefix",
      runtime,
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "@earendil-works/pi-coding-agent@latest",
    ],
    { cwd: stage, env: process.env, stdio: "inherit" },
  );
  if (result.error || result.status !== 0)
    fail(
      `Pi npm installation failed${result.error ? `: ${result.error.message}` : ` (exit ${result.status})`}`,
    );
  for (const item of settings.packages)
    runPi(runtime, stage, ["install", packageSource(item)]);
  runPi(runtime, stage, ["--version"]);
  const packages = Object.fromEntries(settings.packages.map((item) => {
    const name = npmPackageName(packageSource(item));
    return [name, packageInventory(stage, name)];
  }));
  await fsp.writeFile(path.join(runtime, "profile-inventory.json"), JSON.stringify({
    packages,
    cli: sha256(await fsp.readFile(piScript(runtime))),
  }));
  await fsp.writeFile(
    path.join(stage, "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  const bin = path.join(stage, "bin");
  await fsp.mkdir(bin, { recursive: true });
  for (const [name, content] of Object.entries(profileLaunchers(runtime)))
    await fsp.writeFile(path.join(bin, name), content, { mode: 0o755 });
}
function profileLaunchers(runtime) {
  const cli = piScript(runtime);
  const cliRelative = path
    .relative(
      path.dirname(
        path.join(
          runtime,
          "node_modules/@earendil-works/pi-coding-agent/package.json",
        ),
      ),
      cli,
    )
    .replaceAll("\\", "/");
  const launcher = `#!/usr/bin/env sh\nHERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nPROFILE=$(CDPATH= cd -- "$HERE/.." && pwd)\ncase "$(uname -s 2>/dev/null || true)" in MINGW*|MSYS*|CYGWIN*) command -v cygpath >/dev/null 2>&1 && PROFILE=$(cygpath -w "$PROFILE");; esac\nexport PI_CODING_AGENT_DIR="$PROFILE"\nexport PATH="$HERE:$PATH"\nexec node "$HERE/../.pi-runtime/node_modules/@earendil-works/pi-coding-agent/${cliRelative}" "$@"\n`;
  const cliWindows = path
    .relative(
      path.join(runtime, "node_modules/@earendil-works/pi-coding-agent"),
      cli,
    )
    .replaceAll("/", "\\");
  return {
    pi: launcher,
    "pi.cmd": `@echo off\r\nset "PATH=%~dp0;%PATH%"\r\nfor %%I in ("%~dp0..") do set "PI_CODING_AGENT_DIR=%%~fI"\r\nnode "%~dp0..\\.pi-runtime\\node_modules\\@earendil-works\\pi-coding-agent\\${cliWindows}" %*\r\n`,
  };
}
function printRtkGuidance() {
  console.log("Optional RTK setup (manual only):");
  console.log(
    "Install RTK manually from https://github.com/rtk-ai/rtk#installation",
  );
  console.log("After installation, run: rtk init -g --agent pi");
}
const installConfirmation =
  "Continue? Type exactly 'yes' to archive and install, or anything else to cancel:";
function scopeText(paths, settings, host) {
  return [
    `Selected host: ${host}${host === detectedHost() ? "" : " (dry-run simulation only)"}`,
    "WARNING: this resets managed Pi config and packages; it does not merge configuration.",
    `Target profile: ${display(paths.target)}`,
    `Sibling managed config: ${display(paths.sibling)}`,
    ...paths.globalConfigs.map(
      ({ name, file }) => `Global ${name} config: ${display(file)}`,
    ),
    `Old profile/config archive (outside target): ${display(paths.backup)}`,
    `Managed profile entries: ${RESET_ENTRIES.join(", ")}`,
    `Retired profile overrides: ${RETIRED_ENTRIES.join(", ")}`,
    `Latest package installs: ${settings.packages.map(packageSource).join(", ")}`,
    "RTK: not bundled or installed; install and configure it manually after setup if needed.",
    "Preserved in place: sessions, login, provider models, skills, memory and other unmanaged data. Existing sessionDir and memoryDir stay configured.",
  ].join("\n");
}
async function chooseRtkGuidance() {
  const { answer, eof } = await askAnswer(
    "Would you like manual RTK guidance after installation? [yes/no, Enter means no]:\n> ",
  );
  if (eof) return null;
  const normalized = answer.toLowerCase();
  if (!normalized || normalized === "no") return false;
  if (normalized === "yes") return true;
  fail("invalid RTK guidance choice; answer yes or no");
}
async function confirm(text) {
  return (await ask(`${text}\n> `)).toLowerCase() === "yes";
}
async function writeSiblingAtomic(paths, content) {
  const temporary = path.join(
    paths.parent,
    `.pi-portable-web-search-${process.pid}-${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    await fsp.writeFile(temporary, content, { flag: "wx" });
    if (
      process.env.PI_INSTALLER_TEST_MODE === "1" &&
      process.env.PI_INSTALLER_TEST_FAIL_SIBLING === "1"
    )
      fail("injected sibling write failure");
    await fsp.rename(temporary, paths.sibling);
  } catch (error) {
    error.siblingTemporary = temporary;
    try {
      await fsp.rm(temporary, { force: true });
    } catch (cleanupError) {
      error.siblingTemporaryCleanup = cleanupError;
    }
    throw error;
  }
}
async function moveFilePortable(source, destination) {
  await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
  try {
    await fsp.rm(source);
  } catch (error) {
    try {
      await fsp.rm(destination, { force: true });
    } catch (cleanupError) {
      error.portableMoveCleanup = cleanupError;
    }
    throw error;
  }
}
async function writeGlobalConfigAtomic(config, content) {
  await fsp.mkdir(config.dir, { recursive: true });
  const temporary = path.join(
    config.dir,
    `.${config.name}-config-${process.pid}-${Math.random().toString(36).slice(2)}.tmp`,
  );
  try {
    await fsp.writeFile(temporary, content, { flag: "wx" });
    await fsp.rename(temporary, config.file);
  } catch (error) {
    error.configTemporary = temporary;
    try {
      await fsp.rm(temporary, { force: true });
    } catch (cleanupError) {
      error.configTemporaryCleanup = cleanupError;
    }
    throw error;
  }
}
async function activateProfile(paths, stage, activation) {
  rejectSymlinkComponents(path.join(paths.target, "bin"));
  const snapshot = path.join(paths.backup, "profile");
  for (const name of [...RESET_ENTRIES, ...RETIRED_ENTRIES]) {
    const original = path.join(paths.target, name);
    if (!fs.lstatSync(original, { throwIfNoEntry: false })) continue;
    const saved = path.join(snapshot, name);
    await fsp.mkdir(path.dirname(saved), { recursive: true });
    await fsp.rename(original, saved);
    activation.moved.push(name);
  }
  for (const name of RESET_ENTRIES) {
    const staged = path.join(stage, name);
    if (!fs.lstatSync(staged, { throwIfNoEntry: false })) continue;
    const destination = path.join(paths.target, name);
    const dir = path.dirname(destination);
    const missing = missingDirs(dir);
    await fsp.mkdir(dir, { recursive: true });
    activation.createdDirs.unshift(...missing);
    await fsp.rename(staged, destination);
    activation.added.push(name);
  }
}
async function rollback(paths, state) {
  const {
    activation,
    movedSibling,
    newSibling,
    siblingTemporary,
    globalConfigs,
  } = state;
  const errors = [];
  const attempt = async (label, action) => {
    try {
      if (
        process.env.PI_INSTALLER_TEST_MODE === "1" &&
        process.env.PI_INSTALLER_TEST_ROLLBACK_FAIL === label
      )
        fail(`injected rollback failure: ${label}`);
      await action();
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
    }
  };
  if (siblingTemporary)
    await attempt("temporary sibling cleanup", () =>
      fsp.rm(siblingTemporary, { force: true }),
    );
  for (const name of [...activation.added].reverse())
    await attempt(`remove new profile entry ${name}`, () => {
      const file = path.join(paths.target, name);
      rejectSymlinkComponents(path.dirname(file));
      return fsp.rm(file, { recursive: true, force: true });
    });
  for (const name of [...activation.moved].reverse())
    await attempt(`restore original profile entry ${name}`, () => {
      const file = path.join(paths.target, name);
      const saved = path.join(paths.backup, "profile", name);
      rejectSymlinkComponents(path.dirname(file));
      rejectSymlinkComponents(path.dirname(saved));
      return fsp.rename(saved, file);
    });
  for (const dir of activation.createdDirs)
    await attempt(`remove created profile directory ${display(dir)}`, async () => {
      rejectSymlinkComponents(dir);
      try {
        await fsp.rmdir(dir);
      } catch (error) {
        if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error;
      }
    });
  if (newSibling)
    await attempt("remove new sibling config", () =>
      fsp.rm(paths.sibling, { force: true }),
    );
  if (movedSibling)
    await attempt("restore original sibling config", () =>
      fsp.rename(path.join(paths.backup, "web-search.json"), paths.sibling),
    );
  for (const entry of [...globalConfigs].reverse()) {
    const { config } = entry;
    if (entry.temporary)
      await attempt(`temporary ${config.name} config cleanup`, () =>
        fsp.rm(entry.temporary, { force: true }),
      );
    if (entry.written)
      await attempt(`remove new ${config.name} config`, () =>
        fsp.rm(config.file, { force: true }),
      );
    if (entry.moved)
      await attempt(`restore original ${config.name} config`, async () => {
        await fsp.mkdir(config.dir, { recursive: true });
        await moveFilePortable(
          path.join(paths.backup, config.name, "config.json"),
          config.file,
        );
      });
    if (entry.createdDirs.length)
      await attempt(`remove created ${config.name} directory`, async () => {
        for (const dir of entry.createdDirs) {
          try {
            await fsp.rmdir(dir);
          } catch (error) {
            if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error;
          }
        }
      });
  }
  return errors;
}
function checkProfile(paths, files, settings, host) {
  const issues = [];
  const check = (label, predicate) => {
    try {
      if (predicate()) return;
    } catch {}
    issues.push(label);
  };
  const read = (file) => {
    rejectSymlinkComponents(file);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
      fail("expected a regular file");
    return fs.readFileSync(file);
  };
  const compareFile = (file, expected) =>
    check(`missing or changed: ${display(file)}`, () =>
      read(file).equals(Buffer.from(expected)),
    );
  const profile = (...names) => path.join(paths.target, ...names);
  const config = profileConfig(files, settings, host);
  for (const [name, content] of Object.entries(config)) {
    if (name !== "settings.json") compareFile(profile(name), content);
  }
  check(`missing or changed: ${display(profile("settings.json"))}`, () => {
    const actual = JSON.parse(read(profile("settings.json")).toString("utf8"));
    for (const key of ["lastChangelogVersion", "extensionChangelogVersions"])
      if (!Object.hasOwn(settings, key)) delete actual[key];
    return isDeepStrictEqual(actual, settings);
  });
  compareFile(paths.sibling, payloadText(files, "config/web-search.json"));
  for (const { file, payload } of paths.globalConfigs)
    compareFile(file, payloadText(files, payload));
  for (const name of RETIRED_ENTRIES)
    check(`unmanaged override still active: ${display(profile(name))}`, () =>
      !fs.lstatSync(profile(name), { throwIfNoEntry: false }),
    );
  check(`unexpected entries in ${display(profile("extensions"))}`, () => {
    const dir = profile("extensions");
    rejectSymlinkComponents(dir);
    return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
      .every((entry) => {
        const name = path.relative(paths.target, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
        return entry.isDirectory()
          ? Object.keys(config).some((file) => file.startsWith(`${name}/`))
          : entry.isFile() && Object.hasOwn(config, name);
      });
  });
  let inventory;
  check("profile package inventory is missing or invalid", () => {
    inventory = JSON.parse(read(profile(".pi-runtime", "profile-inventory.json")));
    return typeof inventory?.cli === "string" &&
      Object.keys(inventory.packages).length === new Set(settings.packages.map((item) => npmPackageName(packageSource(item)))).size;
  });
  for (const item of settings.packages) {
    const name = npmPackageName(packageSource(item));
    check(`missing or changed installed package: ${name}`, () =>
      Object.hasOwn(inventory?.packages ?? {}, name) &&
        isDeepStrictEqual(packageInventory(paths.target, name), inventory.packages[name]),
    );
  }
  const runtime = profile(".pi-runtime");
  check("profile-local Pi launchers or runtime are missing or invalid", () => {
    const cli = piScript(runtime);
    for (const [name, content] of Object.entries(profileLaunchers(runtime))) {
      const file = profile("bin", name);
      if (!read(file).equals(Buffer.from(content))) return false;
      if (name === "pi" && process.platform !== "win32") fs.accessSync(file, fs.constants.X_OK);
    }
    return sha256(read(cli)) === inventory?.cli;
  });
  if (issues.length) fail(`profile verification failed:\n- ${issues.join("\n- ")}`);
}
export async function install(opts) {
  nodeCheck();
  const files = filesUnder(payloadRoot);
  const host = await chooseHost(opts);
  const paths = validatePaths(opts);
  const { settings, packages } = settingsFor(opts, files, paths, host);
  preserveProfileLocations(paths, files, settings);
  if (opts.check) {
    checkProfile(paths, files, settings, host);
    console.log(`Verified managed Pi configuration at ${display(paths.target)}.`);
    return;
  }
  validatePreservedLocations(paths, files, settings);
  if (opts.dryRun) {
    console.log(scopeText(paths, settings, host));
    console.log(installConfirmation);
    console.log("DRY RUN: no prompt, installs, archive, or writes performed.");
    return;
  }
  console.log(scopeText(paths, { packages }, host));
  const rtkGuidance = !opts.yes && (await chooseRtkGuidance());
  if (!opts.yes && (rtkGuidance === null || !(await confirm(installConfirmation)))) {
    console.log(
      "Cancelled; no target, managed configs, archive, downloads, or installs were changed.",
    );
    return;
  }
  checkNpm();
  await fsp.mkdir(path.dirname(paths.target), { recursive: true });
  const stage = await fsp.mkdtemp(
    path.join(path.dirname(paths.target), ".pi-portable-stage-"),
  );
  const state = {
    backupCreated: false,
    activation: { createdDirs: [], moved: [], added: [] },
    movedSibling: false,
    newSibling: false,
    siblingTemporary: undefined,
    globalConfigs: [],
  };
  try {
    await writePayload(stage, files, settings, host);
    await installStage(stage, settings);
    validatePaths({ ...opts, backup: paths.backup });
    validatePreservedLocations(paths, files, settings);
    await fsp.mkdir(path.dirname(paths.backup), { recursive: true });
    await fsp.mkdir(paths.backup, { mode: 0o700 });
    state.backupCreated = true;
    await activateProfile(paths, stage, state.activation);
    if (fs.existsSync(stage))
      await fsp.rm(stage, { recursive: true, force: true });
    for (const config of paths.globalConfigs) {
      const entry = {
        config,
        createdDirs: missingDirs(config.dir),
        moved: false,
        written: false,
        temporary: undefined,
      };
      state.globalConfigs.push(entry);
      if (fs.existsSync(config.file)) {
        await fsp.mkdir(path.join(paths.backup, config.name), {
          recursive: true,
        });
        await moveFilePortable(
          config.file,
          path.join(paths.backup, config.name, "config.json"),
        );
        entry.moved = true;
      }
      try {
        await writeGlobalConfigAtomic(config, payloadText(files, config.payload));
        entry.written = true;
      } catch (error) {
        entry.temporary = error.configTemporary;
        throw error;
      }
    }
    if (fs.existsSync(paths.sibling)) {
      await fsp.rename(
        paths.sibling,
        path.join(paths.backup, "web-search.json"),
      );
      state.movedSibling = true;
    }
    try {
      await writeSiblingAtomic(
        paths,
        payloadText(files, "config/web-search.json"),
      );
      state.newSibling = true;
    } catch (error) {
      state.siblingTemporary = error.siblingTemporary;
      throw error;
    }
    checkProfile(paths, files, settings, host);
    await fsp.writeFile(
      path.join(paths.backup, "INSTALL-MANIFEST.json"),
      `${JSON.stringify({ target: display(paths.target), sibling: display(paths.sibling), globalConfigs: Object.fromEntries(paths.globalConfigs.map(({ name, file }) => [name, display(file)])), packages, archivedAt: new Date().toISOString(), retired: RETIRED_ENTRIES, archivedProfileEntries: state.activation.moved }, null, 2)}\n`,
    );
    console.log(`Installed clean profile at ${display(paths.target)}.`);
    for (const { name, file } of paths.globalConfigs)
      console.log(`Installed ${name} config at ${display(file)}.`);
    console.log(`Archive preserved at ${display(paths.backup)}.`);
    console.log(
      `Add ${display(path.join(paths.target, "bin"))} to PATH to use the profile-local pi.`,
    );
    if (rtkGuidance) printRtkGuidance();
  } catch (error) {
    const rollbackErrors = await rollback(paths, state);
    if (error.siblingTemporaryCleanup)
      rollbackErrors.push(
        `temporary sibling cleanup: ${error.siblingTemporaryCleanup.message}`,
      );
    if (error.configTemporaryCleanup)
      rollbackErrors.push(
        `temporary global config cleanup: ${error.configTemporaryCleanup.message}`,
      );
    if (error.portableMoveCleanup)
      rollbackErrors.push(
        `portable file move cleanup: ${error.portableMoveCleanup.message}`,
      );
    try {
      if (fs.existsSync(stage))
        await fsp.rm(stage, { recursive: true, force: true });
    } catch (cleanupError) {
      rollbackErrors.push(`remove staging directory: ${cleanupError.message}`);
    }
    const recovery = rollbackErrors.length
      ? `ROLLBACK INCOMPLETE; Archive: ${display(paths.backup)}; recover manually: ${rollbackErrors.join("; ")}`
      : `Original profile/config restored where present${state.backupCreated ? `; archive retained at ${display(paths.backup)}` : "; no archive created"}`;
    fail(`INSTALL FAILED; ${recovery}. ${error.message}`);
  }
}
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    usage();
    return;
  }
  await install(opts);
}
if (process.env.PI_INSTALLER_TEST_LIBRARY !== "1")
  main()
    .catch((error) => {
      console.error(`ERROR: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(closeInput);
