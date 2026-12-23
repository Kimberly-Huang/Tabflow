import { test } from "node:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
test("extension has a single manifest and all required assets", () => {
  const manifest = JSON.parse(fs.readFileSync("extension/manifest.json"));
  assert.ok(!fs.existsSync("manifest.json"));
  for (const file of [
    manifest.background.service_worker,
    manifest.chrome_url_overrides.newtab,
    ...Object.values(manifest.icons),
  ])
    assert.ok(fs.existsSync("extension/" + file));
  for (const file of fs
    .readdirSync("extension")
    .filter((f) => f.endsWith(".js") && !f.includes(".local.")))
    execFileSync(process.execPath, ["--check", "extension/" + file]);
});
