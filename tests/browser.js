import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
process.on("uncaughtException", (err) => {
  console.error(
    "::error::" +
      String(err.stack)
        .replaceAll("%", "%25")
        .replaceAll("\n", "%0A")
        .slice(0, 1500),
  );
  process.exitCode = 1;
});
const dir = mkdtempSync(join(tmpdir(), "tabflow-release-"));
execFileSync("unzip", [
  "-q",
  `dist/TabFlow-${JSON.parse(readFileSync("package.json")).version}.zip`,
  "-d",
  dir,
]);
const c = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.TEST_CHROME,
  headless: true,
  locale: "en-US",
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
});
try {
  const sw =
    c.serviceWorkers()[0] ||
    (await c.waitForEvent("serviceworker", { timeout: 12000 }));
  const root = "chrome-extension://" + new URL(sw.url()).host;
  const errors = [],
    external = [];
  await c.route(/^https?:/, (route) => {
    const r = route.request();
    if (
      r.resourceType() === "document" &&
      r.url().startsWith("https://sample.test/")
    )
      return route.fulfill({
        contentType: "text/html",
        body: "<title>Demo " + new URL(r.url()).pathname.slice(1) + "</title>",
      });
    external.push(r.url());
    return route.abort();
  });
  for (const slug of ["one", "two", "two"]) {
    const page = await c.newPage();
    await page.goto("https://sample.test/" + slug);
  }
  const d = await c.newPage();
  d.on("pageerror", (e) => errors.push(e.message));
  d.setDefaultTimeout(6500);
  await d.goto(root + "/index.html");
  const click = (name) => d.getByRole("button", { name, exact: true }).click();
  await d.getByText("sample.test", { exact: true }).first().waitFor();
  await d.locator("#search").focus();
  await d.locator("#content .recent .jump").first().waitFor();
  await d.keyboard.press("ArrowDown");
  await d.keyboard.press("Escape");
  await d.locator("#content .stack").waitFor();
  await click("Organize");
  await click("New mission");
  await d.locator("dialog input").first().check();
  await click("Continue");
  await d
    .getByRole("dialog")
    .getByRole("button", { name: "New mission", exact: true })
    .click();
  await d.locator("dialog input").fill("Sample project");
  await click("Save");
  await d.locator("#tools").getByText("Cancel").click();
  assert.equal(
    await d.evaluate(
      async () => (await chrome.storage.local.get("records")).records,
    ),
    undefined,
  );
  await click("Save for later · Demo one");
  await d.getByText("Saved for later", { exact: true }).waitFor();
  await click("Review");
  await d.locator("dialog .primary").click();
  await d.waitForFunction(
    async () =>
      (await chrome.tabs.query({})).filter((t) =>
        t.url.startsWith("https://sample.test/"),
      ).length === 2,
  );
  await click("Reopen");
  await d.waitForFunction(
    async () =>
      (await chrome.tabs.query({})).filter((t) =>
        t.url.startsWith("https://sample.test/"),
      ).length === 3,
  );
  await d.waitForFunction(
    () => document.querySelectorAll("#content .row").length === 3,
  );
  await click("Organize");

  await d.getByRole("heading", { name: "Missions", exact: true }).waitFor();
  assert.equal(await d.locator("#content .card").count(), 1);
  await click("Apply groups");
  await click("Actions for sample.test");
  await click("Save as workspace");
  await d.locator("dialog .primary").click();
  await d.getByRole("heading", { name: "Workspaces", exact: true }).waitFor();
  await click("Open tabs");
  await click("Close · Demo one");
  await click("Workspaces");
  await click("Resume · 1");
  await d.locator("dialog .primary").click();
  await d.waitForFunction(async () =>
    (await chrome.tabs.query({})).some(
      (t) => t.url === "https://sample.test/one",
    ),
  );
  await click("Open tabs");
  for (const width of [1280, 900, 756, 680, 520, 360, 320]) {
    await d.setViewportSize({ width, height: 700 });
    assert.ok(
      await d.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "overflow at " + width,
    );
  }
  // Put a protected copy in a second real window. Only eligible pages
  // in the dashboard window can be included in a native Chrome group.
  const other = await d.evaluate(async () => {
    const win = await chrome.windows.create({
      url: "https://sample.test/one",
      focused: false,
    });
    await chrome.tabs.update(win.tabs[0].id, { pinned: true });
    return win.tabs[0].id;
  });
  await d.waitForFunction(
    () => document.querySelectorAll("#content .row").length === 4,
  );
  await click("Actions for sample.test");
  await click("Create Chrome group");
  await d.locator("dialog .primary").click();
  await d.waitForFunction(
    async () =>
      (await chrome.tabs.query({})).filter((p) => p.groupId !== -1).length ===
      3,
  );
  await click("Ungroup");
  await d.waitForFunction(async () =>
    (await chrome.tabs.query({})).every((p) => p.groupId === -1),
  );
  await click("Review");
  assert.equal(await d.locator("dialog input:disabled").count(), 1);
  await d.locator("dialog .primary").click();
  await d.waitForFunction(
    async () =>
      (await chrome.tabs.query({})).filter((t) =>
        t.url.startsWith("https://sample.test/"),
      ).length === 2,
  );
  assert.equal(
    await d.evaluate(async (id) => (await chrome.tabs.get(id)).pinned, other),
    true,
  );
  await click("Settings");
  await d.locator("dialog select").first().selectOption("zh");
  await d.locator("dialog .actions .primary").click();
  await d.getByRole("button", { name: "打开的标签", exact: true }).waitFor();
  await d.reload();
  await d.getByRole("button", { name: "打开的标签", exact: true }).waitFor();
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log("Packaged Chromium smoke passed");
} finally {
  await c.close();
  rmSync(dir, { recursive: true, force: true });
}
