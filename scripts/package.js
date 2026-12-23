import { execFileSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
const manifest = JSON.parse(fs.readFileSync("extension/manifest.json"));
const version = process.env.RELEASE_VERSION || manifest.version;
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(manifest.version, version);
assert.equal(JSON.parse(fs.readFileSync("package.json")).version, version);
const files = [
  "manifest.json",
  "index.html",
  "style.css",
  "app.js",
  "ui.js",
  "workspaces.js",
  "settings.js",
  "organizer.js",
  "missions.js",
  "store.js",
  "tabs.js",
  "ai.js",
  "background.js",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png",
];
for (const name of files.filter((f) => f.endsWith(".js"))) {
  const code = fs.readFileSync("extension/" + name, "utf8");
  for (const [, dep] of code.matchAll(/from ["']\.\/([^"']+)["']/g))
    assert.ok(files.includes(dep), "Missing import " + dep);
}
const dir = "dist";
fs.mkdirSync(dir, { recursive: true });
const zip = dir + "/TabFlow-" + version + ".zip";
fs.rmSync(zip, { force: true });
execFileSync("zip", ["-Xq", "../" + zip, ...files], { cwd: "extension" });
assert.deepEqual(
  execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" })
    .trim()
    .split("\n")
    .sort(),
  files.sort(),
);
assert.equal(
  JSON.parse(execFileSync("unzip", ["-p", zip, "manifest.json"])).version,
  version,
);
console.log(zip);
