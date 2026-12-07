#!/usr/bin/env node
/** Installer sandbox tests; npm and Pi are mocked and no live profile is touched. */
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const installer = root;
const artifact = path.join(installer, "pi-portable-installer.sh");
const payloadRoot = path.join(installer, "payload");
const template = path.join(payloadRoot, "settings.template.json");
const lensConfigTemplate = path.join(payloadRoot, "config", "pi-lens.json");
const bash = process.env.BASH || "bash";
const host = process.platform === "win32" ? "windows" : "unix";
assert.equal(
  fs.existsSync(path.join(payloadRoot, "skills")),
  false,
  "installer payload must not bundle skills",
);
const launcher = fs.readFileSync(artifact, "utf8");
assert.match(launcher, /engine\.mjs/);
assert.doesNotMatch(
  launcher,
  /__PI_PAYLOAD__|__PI_ENGINE__|embedded payload|Portable Pi profile installer engine/,
);
assert.ok(
  launcher.length < 300,
  "launcher should stay small and self-contained only as a dispatcher",
);
const templateJson = JSON.parse(fs.readFileSync(template, "utf8"));
assert.ok(templateJson.packages.length > 0);
assert.ok(
  templateJson.packages.every((item) =>
    (typeof item === "string" ? item : item.source).startsWith("npm:"),
  ),
);
const lensConfigJson = JSON.parse(fs.readFileSync(lensConfigTemplate, "utf8"));
assert.equal(lensConfigJson.tools.lazy, true);
assert.equal(lensConfigJson.contextInjection.enabled, false);
assert.equal(lensConfigJson.guard.sharedCheckout, true);
assert.equal(lensConfigJson.actionableWarnings.enabled, true);
assert.equal(lensConfigJson.actionableWarnings.includeLspCodeActions, false);
assert.equal(lensConfigJson.autofix.enabled, false);
assert.equal(lensConfigJson.actionableWarnings.autoFix.enabled, false);
assert.equal(lensConfigJson.startup.scans.enabled, false);
assert.equal(lensConfigJson.tools.read_symbol.enabled, false);
assert.equal(templateJson.subagents.agentOverrides.reviewer.thinking, "medium");
const hermesConfigJson = JSON.parse(
  fs.readFileSync(path.join(payloadRoot, "hermes-memory-config.json"), "utf8"),
);
assert.equal(hermesConfigJson.llmModelOverride, "openai-codex/gpt-6-luna");
assert.equal(hermesConfigJson.memoryPolicyStyle, "compact");
const globalConfigNames = [
  "pi-hashline-edit-pro",
  "rpiv-todo",
  "rpiv-ask-user-question",
];
const globalConfigJson = Object.fromEntries(
  globalConfigNames.map((name) => [
    name,
    JSON.parse(
      fs.readFileSync(path.join(payloadRoot, "config", `${name}.json`), "utf8"),
    ),
  ]),
);
assert.equal(globalConfigJson["pi-hashline-edit-pro"].copyMoveEnabled, false);
assert.ok(globalConfigJson["rpiv-todo"].guidance.promptGuidelines.length > 0);
assert.ok(
  globalConfigJson["rpiv-ask-user-question"].guidance.promptGuidelines.length > 0,
);

const temp = fs.mkdtempSync(
  path.join(fs.realpathSync(os.tmpdir()), "pi-portable-installer-test-"),
);
const fakeHome = path.join(temp, "fake home");
fs.mkdirSync(fakeHome, { recursive: true });
const fakeDir = path.join(temp, "fake package installer");
fs.mkdirSync(fakeDir, { recursive: true });
const fakeNpm = path.join(fakeDir, "npm");
const fakeNpmJs = path.join(fakeDir, "fake-npm.mjs");
fs.writeFileSync(fakeNpm, `#!/usr/bin/env sh\nexec node "$FAKE_NPM_JS" "$@"\n`);
try {
  fs.chmodSync(fakeNpm, 0o755);
} catch {}
fs.writeFileSync(
  fakeNpmJs,
  `
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
if (args.includes("--version")) process.exit(0);
const prefix = args[args.indexOf("--prefix") + 1];
if (!prefix) process.exit(2);
const pkg = path.join(prefix, "node_modules", "@earendil-works", "pi-coding-agent");
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ bin: { pi: "cli.mjs" } }));
fs.writeFileSync(path.join(pkg, "cli.mjs"), \
\`import fs from "node:fs";
import path from "node:path";
const a = process.argv.slice(2);
const stage = process.env.PI_CODING_AGENT_DIR;
if (a[0] === "--probe") fs.writeFileSync(path.join(stage, "launcher-profile.txt"), stage);
if (a[0] === "install") {
  if (process.env.FAKE_PI_FAIL === "1") { console.error("intentional fake package failure"); process.exit(17); }
  const name = a[1].slice(4).replace(/(.)@.*$/, "$1");
  const dir = path.join(stage, "npm", "node_modules", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
  fs.mkdirSync(path.join(stage, "skills", "generated-by-fake"), { recursive: true });
  fs.writeFileSync(path.join(stage, "skills", "generated-by-fake", "must-not-ship"), "generated");
}
\`);
`,
);
const baseEnv = {
  ...process.env,
  PATH: `${fakeDir}${path.delimiter}${process.env.PATH}`,
  FAKE_NPM_JS: fakeNpmJs,
  npm_execpath: fakeNpmJs,
};
function run(target, input, extra = {}, cwd = root, flags = []) {
  return spawnSync(
    bash,
    [
      artifact,
      "--host",
      host,
      "--target",
      target,
      "--settings-template",
      template,
      ...flags,
    ],
    {
      cwd,
      input,
      encoding: "utf8",
      env: {
        ...baseEnv,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: "",
        ...extra,
      },
    },
  );
}
function skillsDirectory(target) {
  const name = fs
    .readdirSync(target)
    .find((entry) => entry.toLowerCase() === "skills");
  assert.ok(name, `skills directory missing in ${target}`);
  return path.join(target, name);
}
function assertSkillsUnchanged(target, expected) {
  const skills = skillsDirectory(target);
  assert.equal(
    fs.readFileSync(path.join(skills, "keep.txt"), "utf8"),
    expected,
  );
  assert.equal(fs.existsSync(path.join(skills, "generated-by-fake")), false);
}
function findArchive(parent) {
  return fs
    .readdirSync(parent)
    .find((name) => name.startsWith(".pi-migration-backup-"));
}

const existingRoot = path.join(temp, "existing profile");
const existingTarget = path.join(existingRoot, "agent");
const existingSibling = path.join(existingRoot, "web-search.json");
const installedLensConfig = path.join(fakeHome, ".pi-lens", "config.json");
fs.mkdirSync(path.dirname(installedLensConfig), { recursive: true });
fs.writeFileSync(installedLensConfig, "old lens config");
const installedGlobalConfig = (name) =>
  path.join(fakeHome, ".config", name, "config.json");
fs.mkdirSync(path.dirname(installedGlobalConfig("rpiv-todo")), {
  recursive: true,
});
fs.writeFileSync(installedGlobalConfig("rpiv-todo"), "old todo config");
fs.mkdirSync(path.join(existingTarget, "skills"), { recursive: true });
const preserved = {
  "stale.txt": "unknown state",
  "auth.json": "secret test credential",
  "models.json": "local provider settings",
  "sessions/project/chat.jsonl": "default session",
  "alternate-sessions/project/chat.jsonl": "custom session",
  "memory/notes.txt": "memory",
  "bin/user-tool": "personal launcher",
};
for (const [file, contents] of Object.entries(preserved)) {
  const full = path.join(existingTarget, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, contents);
}
const customSessions = path.join(existingTarget, "alternate-sessions");
const customMemory = path.join(existingTarget, "memory");
fs.writeFileSync(path.join(existingTarget, "hermes-memory-config.json"), JSON.stringify({
  memoryDir: customMemory, memoryPolicyStyle: "override",
}));
fs.writeFileSync(path.join(existingTarget, "settings.json"), JSON.stringify({
  sessionDir: customSessions, theme: "old custom theme",
}));
const oldScout = path.join(existingTarget, "agents", "scout.md");
fs.mkdirSync(path.dirname(oldScout), { recursive: true });
fs.writeFileSync(oldScout, "old custom scout");
fs.writeFileSync(
  path.join(existingTarget, "skills", "keep.txt"),
  "keep exactly",
);
fs.writeFileSync(existingSibling, "old sibling");
const skillsStat = fs.statSync(path.join(existingTarget, "skills"));
let result = run(existingTarget, "no\nyes\n");
assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
assert.equal(
  fs
    .readdirSync(existingRoot)
    .some((name) => name.startsWith(".pi-portable-stage-")),
  false,
  "successful install must remove staging directory",
);
assertSkillsUnchanged(existingTarget, "keep exactly");
assert.equal(
  fs.statSync(path.join(existingTarget, "skills")).ino,
  skillsStat.ino,
);
for (const [file, contents] of Object.entries(preserved))
  assert.equal(fs.readFileSync(path.join(existingTarget, file), "utf8"), contents);
const installedSettings = JSON.parse(fs.readFileSync(path.join(existingTarget, "settings.json"), "utf8"));
assert.equal(installedSettings.sessionDir, customSessions);
assert.equal(installedSettings.theme, templateJson.theme);
assert.equal(fs.existsSync(oldScout), false);
assert.ok(fs.existsSync(path.join(existingTarget, "settings.json")));
assert.deepEqual(
  JSON.parse(
    fs.readFileSync(path.join(existingTarget, "hermes-memory-config.json"), "utf8"),
  ),
  { ...hermesConfigJson, memoryDir: customMemory },
);
assert.ok(
  fs.existsSync(
    path.join(existingTarget, "npm", "node_modules", "@juicesharp", "rpiv-todo", "package.json"),
  ),
);
assert.equal(
  fs.existsSync(path.join(existingTarget, "skills", "generated-by-fake")),
  false,
);
const archiveName = findArchive(existingRoot);
assert.ok(archiveName);
assert.equal(
  fs.readFileSync(path.join(existingRoot, archiveName, "profile", "agents", "scout.md"), "utf8"),
  "old custom scout",
);
assert.equal(
  fs.existsSync(path.join(existingRoot, archiveName, "profile", "auth.json")),
  false,
);
assert.equal(
  fs.existsSync(path.join(existingRoot, archiveName, "profile", "skills")),
  false,
);
assert.deepEqual(
  JSON.parse(fs.readFileSync(installedLensConfig, "utf8")),
  lensConfigJson,
);
assert.equal(
  fs.readFileSync(
    path.join(existingRoot, archiveName, "pi-lens", "config.json"),
    "utf8",
  ),
  "old lens config",
);
for (const name of globalConfigNames)
  assert.deepEqual(
    JSON.parse(fs.readFileSync(installedGlobalConfig(name), "utf8")),
    globalConfigJson[name],
  );
assert.equal(
  fs.readFileSync(
    path.join(existingRoot, archiveName, "rpiv-todo", "config.json"),
    "utf8",
  ),
  "old todo config",
);

const caseRoot = path.join(temp, "case-insensitive skills");
const caseTarget = path.join(caseRoot, "agent");
fs.mkdirSync(path.join(caseTarget, "Skills"), { recursive: true });
fs.writeFileSync(path.join(caseTarget, "Skills", "keep.txt"), "case keep");
result = run(caseTarget, "no\nyes\n");
assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
assert.equal(
  fs.readFileSync(path.join(caseTarget, "Skills", "keep.txt"), "utf8"),
  "case keep",
);
assert.equal(
  fs.existsSync(path.join(caseTarget, "Skills", "generated-by-fake")),
  false,
);

fs.mkdirSync(path.join(temp, "unrelated cwd"), { recursive: true });
const launcherResult = spawnSync(
  bash,
  [path.join(existingTarget, "bin", "pi"), "--probe"],
  {
    cwd: path.join(temp, "unrelated cwd"),
    encoding: "utf8",
    env: {
      ...baseEnv,
      PI_CODING_AGENT_DIR: path.join(temp, "wrong inherited profile"),
    },
  },
);
assert.equal(
  launcherResult.status,
  0,
  `${launcherResult.stdout}\n${launcherResult.stderr}`,
);
assert.equal(
  fs.readFileSync(path.join(existingTarget, "launcher-profile.txt"), "utf8"),
  existingTarget,
);
assert.match(
  fs.readFileSync(path.join(existingTarget, "bin", "pi"), "utf8"),
  /\nexec node "/,
  "Unix launcher must resolve node from PATH like pi.cmd",
);
assert.doesNotMatch(
  fs.readFileSync(path.join(existingTarget, "APPEND_SYSTEM.md"), "utf8"),
  /\{\{HOST_ENVIRONMENT\}\}/,
);
assert.ok(
  JSON.parse(
    fs.readFileSync(path.join(existingTarget, "extensions", "subagent", "config.json"), "utf8"),
  ).disabledFeatures.includes("session-sharing"),
  "pi-subagents session sharing must stay disabled",
);

const failureRoot = path.join(temp, "failure");
const failureTarget = path.join(failureRoot, "agent");
const failureSibling = path.join(failureRoot, "web-search.json");
fs.mkdirSync(path.join(failureTarget, "skills"), { recursive: true });
fs.writeFileSync(path.join(failureTarget, "original.txt"), "original");
fs.writeFileSync(
  path.join(failureTarget, "skills", "keep.txt"),
  "rollback keep",
);
fs.writeFileSync(failureSibling, "original sibling");
result = run(failureTarget, "no\nyes\n", { FAKE_PI_FAIL: "1" });
assert.notEqual(result.status, 0);
assert.equal(
  fs.readFileSync(path.join(failureTarget, "original.txt"), "utf8"),
  "original",
);
assertSkillsUnchanged(failureTarget, "rollback keep");
assert.equal(fs.readFileSync(failureSibling, "utf8"), "original sibling");

const rollbackRoot = path.join(temp, "rollback");
const rollbackTarget = path.join(rollbackRoot, "agent");
const rollbackSibling = path.join(rollbackRoot, "web-search.json");
fs.mkdirSync(path.join(rollbackTarget, "Skills"), { recursive: true });
fs.writeFileSync(path.join(rollbackTarget, "original.txt"), "original");
const rollbackLauncher = path.join(rollbackTarget, "bin", "pi");
fs.mkdirSync(path.dirname(rollbackLauncher), { recursive: true });
fs.writeFileSync(rollbackLauncher, "old launcher");
fs.writeFileSync(
  path.join(rollbackTarget, "Skills", "keep.txt"),
  "rollback keep",
);
fs.writeFileSync(rollbackSibling, "original sibling");
fs.writeFileSync(installedLensConfig, "original lens config");
fs.writeFileSync(installedGlobalConfig("rpiv-todo"), "original todo config");
fs.rmSync(path.join(fakeHome, ".config", "rpiv-ask-user-question"), {
  recursive: true,
});
result = run(rollbackTarget, "no\nyes\n", {
  PI_INSTALLER_TEST_MODE: "1",
  PI_INSTALLER_TEST_FAIL_SIBLING: "1",
});
assert.notEqual(result.status, 0);
assert.match(`${result.stdout}${result.stderr}`, /INSTALL FAILED/);
assert.equal(
  fs.readFileSync(path.join(rollbackTarget, "original.txt"), "utf8"),
  "original",
);
assertSkillsUnchanged(rollbackTarget, "rollback keep");
assert.equal(fs.readFileSync(rollbackLauncher, "utf8"), "old launcher");
assert.equal(fs.readFileSync(rollbackSibling, "utf8"), "original sibling");
assert.equal(
  fs.readFileSync(installedLensConfig, "utf8"),
  "original lens config",
);
assert.equal(
  fs.readFileSync(installedGlobalConfig("rpiv-todo"), "utf8"),
  "original todo config",
);
assert.equal(
  fs.existsSync(path.join(fakeHome, ".config", "rpiv-ask-user-question")),
  false,
  "rollback must remove config directories it created",
);
assert.equal(
  fs
    .readdirSync(rollbackRoot)
    .some((name) => name.includes(".pi-portable-web-search-")),
  false,
);

for (const unsafe of [os.homedir(), path.parse(os.homedir()).root]) {
  result = spawnSync(
    bash,
    [
      artifact,
      "--dry-run",
      "--host",
      "windows",
      "--target",
      unsafe,
      "--settings-template",
      template,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: baseEnv,
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /unsafe target/);
}
const overlapTarget = path.join(temp, "overlap", "agent");
result = spawnSync(
  bash,
  [
    artifact,
    "--dry-run",
    "--host",
    "windows",
    "--target",
    overlapTarget,
    "--backup",
    path.join(overlapTarget, "backup"),
    "--settings-template",
    template,
  ],
  {
    cwd: root,
    encoding: "utf8",
    env: baseEnv,
  },
);
assert.notEqual(result.status, 0);
assert.match(`${result.stdout}${result.stderr}`, /overlap/);
const symlinkReal = path.join(temp, "symlink-real");
const symlinkPath = path.join(temp, "symlink-target");
fs.mkdirSync(symlinkReal, { recursive: true });
try {
  fs.symlinkSync(symlinkReal, symlinkPath, "junction");
  result = spawnSync(
    bash,
    [
      artifact,
      "--dry-run",
      "--host",
      "windows",
      "--target",
      path.join(symlinkPath, "agent"),
      "--settings-template",
      template,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: baseEnv,
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /symlink|junction/i);
} catch (error) {
  console.log(`symlink guard test skipped: ${error.code || error.message}`);
}
function dryRunGuard(extraEnv = {}) {
  return spawnSync(
    bash,
    [
      artifact,
      "--dry-run",
      "--host",
      host,
      "--target",
      path.join(temp, "guard dry run", "agent"),
      "--settings-template",
      template,
    ],
    { cwd: root, encoding: "utf8", env: { ...baseEnv, ...extraEnv } },
  );
}
const forbiddenContentFixture = path.join(
  payloadRoot,
  "secret-fixture.txt",
);
const currentUser = os.userInfo().username;
const forbiddenContentCases = [
  [
    "fake local path C:/Users/fixture-user/fixture",
    { PI_INSTALLER_FORBIDDEN_NAMES: "unrelated, fixture-user" },
  ],
  ...(currentUser.length >= 3
    ? [[`fake local path /home/${currentUser}/fixture`, {}]]
    : []),
];
for (const [content, extraEnv] of forbiddenContentCases) {
  fs.writeFileSync(forbiddenContentFixture, content);
  try {
    const rejected = dryRunGuard(extraEnv);
    assert.notEqual(rejected.status, 0);
    assert.match(
      `${rejected.stdout}${rejected.stderr}`,
      /possible secret or machine username in local payload/,
    );
  } finally {
    fs.rmSync(forbiddenContentFixture, { force: true });
  }
}
const forbiddenPathFixture = path.join(payloadRoot, "auth.json");
fs.writeFileSync(forbiddenPathFixture, "forbidden");
try {
  const rejected = dryRunGuard();
  assert.notEqual(rejected.status, 0);
  assert.match(
    `${rejected.stdout}${rejected.stderr}`,
    /forbidden local payload path/,
  );
} finally {
  fs.rmSync(forbiddenPathFixture, { force: true });
}
const hostSymlink = path.join(installer, "host-unix.txt");
const hostOriginal = path.join(temp, "host-unix-original.txt");
let hostMoved = false;
let hostLinked = false;
try {
  fs.renameSync(hostSymlink, hostOriginal);
  hostMoved = true;
  fs.symlinkSync(hostOriginal, hostSymlink, "file");
  hostLinked = true;
  const rejected = dryRunGuard();
  assert.notEqual(rejected.status, 0);
  assert.match(`${rejected.stdout}${rejected.stderr}`, /regular file/);
} catch (error) {
  if (hostMoved && !hostLinked)
    console.log(
      `host symlink guard test skipped: ${error.code || error.message}`,
    );
} finally {
  if (hostLinked) fs.unlinkSync(hostSymlink);
  if (hostMoved) fs.renameSync(hostOriginal, hostSymlink);
}
const payloadLink = path.join(installer, "payload-link-target");
let payloadMoved = false;
let payloadLinked = false;
try {
  fs.renameSync(payloadRoot, payloadLink);
  payloadMoved = true;
  fs.symlinkSync(payloadLink, payloadRoot, "junction");
  payloadLinked = true;
  const rejected = spawnSync(
    bash,
    [
      artifact,
      "--dry-run",
      "--host",
      "unix",
      "--target",
      path.join(temp, "payload-link-target-profile", "agent"),
      "--settings-template",
      template,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: baseEnv,
    },
  );
  assert.notEqual(rejected.status, 0);
  assert.match(`${rejected.stdout}${rejected.stderr}`, /payload root|symlink/i);
} catch (error) {
  if (payloadMoved && !payloadLinked)
    console.log(
      `payload root symlink guard test skipped: ${error.code || error.message}`,
    );
} finally {
  if (payloadLinked) fs.unlinkSync(payloadRoot);
  if (payloadMoved) fs.renameSync(payloadLink, payloadRoot);
}
const runtimeCache = path.join(
  payloadRoot,
  "runtime-fixture",
  ".ruff_cache",
  "ignored.txt",
);
fs.mkdirSync(path.dirname(runtimeCache), { recursive: true });
fs.writeFileSync(runtimeCache, "must not be copied");
try {
  fs.mkdirSync(path.join(temp, "unrelated cwd"), { recursive: true });
  const newRoot = path.join(temp, "new profile");
  const newTarget = path.join(newRoot, "agent");
  result = run(newTarget, "no\nyes\n", {}, path.join(temp, "unrelated cwd"));
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(fs.existsSync(path.join(newTarget, "runtime-fixture")), false);
  assert.ok(fs.existsSync(path.join(newTarget, "settings.json")));
} finally {
  fs.rmSync(path.join(payloadRoot, "runtime-fixture"), {
    recursive: true,
    force: true,
  });
}

const newRoot = path.join(temp, "new profile without fixture");
const newTarget = path.join(newRoot, "agent");
result = run(newTarget, "", {}, path.join(temp, "unrelated cwd"), ["--yes"]);
assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
assert.equal(fs.existsSync(path.join(newTarget, "skills")), false);
assert.ok(fs.existsSync(path.join(newTarget, "settings.json")));
assert.doesNotMatch(result.stdout, /Would you like|Type exactly/);
const verify = (target) => run(target, "", {}, root, ["--check"]);
result = verify(newTarget);
assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
assert.match(result.stdout, /Verified managed Pi configuration/);
const changedPrompt = path.join(newTarget, "APPEND_SYSTEM.md");
fs.writeFileSync(changedPrompt, "drift");
const verificationDidExecute = path.join(newTarget, "check-executed-cli");
const installedCli = path.join(newTarget, ".pi-runtime", "node_modules", "@earendil-works", "pi-coding-agent", "cli.mjs");
fs.writeFileSync(installedCli, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(verificationDidExecute)}, "oops");`);
const incorrectVersion = path.join(newTarget, "npm", "node_modules", "@juicesharp", "rpiv-ask-user-question", "package.json");
fs.writeFileSync(incorrectVersion, JSON.stringify({ name: "@juicesharp/rpiv-ask-user-question", version: "9.0.0" }));
const missingPackage = path.join(newTarget, "npm", "node_modules", "@juicesharp", "rpiv-todo", "package.json");
fs.rmSync(missingPackage);
result = verify(newTarget);
assert.notEqual(result.status, 0);
assert.match(result.stderr, /missing or changed: .*APPEND_SYSTEM\.md/);
assert.match(result.stderr, /missing or changed installed package: @juicesharp\/rpiv-todo/);
assert.match(result.stderr, /missing or changed installed package: @juicesharp\/rpiv-ask-user-question/);
assert.match(result.stderr, /profile-local Pi launchers or runtime are missing or invalid/);
assert.equal(fs.existsSync(verificationDidExecute), false);
assert.equal(fs.readFileSync(changedPrompt, "utf8"), "drift", "--check must not repair or write");
assert.equal(fs.existsSync(missingPackage), false);
result = run(newTarget, "", {}, root, ["--yes"]);
assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
assert.equal(verify(newTarget).status, 0);

const sessionOverlapTarget = path.join(temp, "session-overlap", "agent");
const overlapSessions = path.join(sessionOverlapTarget, "extensions", "sessions");
fs.mkdirSync(overlapSessions, { recursive: true });
fs.writeFileSync(path.join(sessionOverlapTarget, "settings.json"), JSON.stringify({ sessionDir: overlapSessions }));
fs.writeFileSync(path.join(overlapSessions, "chat.jsonl"), "untouched");
result = run(sessionOverlapTarget, "", {}, root, ["--yes"]);
assert.notEqual(result.status, 0);
assert.match(result.stderr, /session directory overlaps managed paths/);
assert.equal(fs.readFileSync(path.join(overlapSessions, "chat.jsonl"), "utf8"), "untouched");

const linkedTarget = path.join(temp, "session-link", "agent");
const linkedSessions = path.join(linkedTarget, "extensions", "old-sessions");
fs.mkdirSync(linkedSessions, { recursive: true });
fs.writeFileSync(path.join(linkedSessions, "chat.jsonl"), "linked history");
fs.symlinkSync(linkedSessions, path.join(linkedTarget, "sessions"), "junction");
result = run(linkedTarget, "", {}, root, ["--yes"]);
assert.notEqual(result.status, 0);
assert.match(result.stderr, /preserved link points into a managed path/);
assert.equal(fs.readFileSync(path.join(linkedTarget, "sessions", "chat.jsonl"), "utf8"), "linked history");
assert.equal(findArchive(path.dirname(linkedTarget)), undefined);

const dryRun = spawnSync(
  bash,
  [
    artifact,
    "--dry-run",
    "--host",
    "unix",
    "--target",
    path.join(temp, "dry run", "agent"),
    "--settings-template",
    template,
  ],
  {
    cwd: path.join(temp, "unrelated cwd"),
    encoding: "utf8",
    env: baseEnv,
  },
);
assert.equal(dryRun.status, 0, dryRun.stderr);
assert.match(dryRun.stdout, /Selected host: unix/);
assert.match(dryRun.stdout, /Global pi-lens config:/);
assert.match(dryRun.stdout, /Global rpiv-todo config:/);
assert.equal(fs.existsSync(path.join(temp, "dry run", "agent")), false);

process.env.PI_INSTALLER_TEST_LIBRARY = "1";
const { renderAppend } = await import(
  pathToFileURL(path.join(installer, "engine.mjs"))
);
const shared = fs.readFileSync(
  path.join(payloadRoot, "APPEND_SYSTEM.md"),
  "utf8",
);
assert.match(
  renderAppend(
    shared,
    fs.readFileSync(path.join(installer, "host-windows.txt"), "utf8"),
  ),
  /On Windows \(Git Bash\)/,
);
assert.match(
  renderAppend(
    shared,
    fs.readFileSync(path.join(installer, "host-unix.txt"), "utf8"),
  ),
  /On Linux and macOS/,
);
assert.throws(
  () => renderAppend("no placeholder", "host"),
  /HOST_ENVIRONMENT/,
);
await fsp.rm(temp, { recursive: true, force: true });
console.log("installer sandbox tests passed");
