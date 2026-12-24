import { test, after } from "node:test";
import { JSDOM } from "jsdom";
import fs from "node:fs";
import assert from "node:assert/strict";
import { mockChrome } from "./fixture.js";
const dom = new JSDOM(fs.readFileSync("extension/index.html", "utf8"));
const w = dom.window;
Object.assign(globalThis, {
  document: w.document,
  chrome: mockChrome(),
  matchMedia: () => ({ addEventListener() {} }),
});
Object.defineProperty(navigator, "locks", {
  value: { request: (_, fn) => fn() },
});
w.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
w.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
const timeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
  const id = timeout(fn, ms, ...args);
  if (ms > 4000) id.unref();
  return id;
};
after(() => {
  globalThis.setTimeout = timeout;
  dom.window.close();
});
const wait = async () => new Promise((resolve) => setTimeout(resolve, 15));
const $ = (s) => document.querySelector(s);
const click = async (label, scope = "body") => {
  const b = [...$(scope).querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === label,
  );
  assert.ok(b, "Missing button " + label);
  b.click();
  await wait();
  assert.equal($("#issue")?.textContent || "", "");
};
const search = (q) => {
  $("#search").value = q;
  $("#search").dispatchEvent(new w.Event("input"));
};
chrome.storage.local.data.prefs = { lang: "en" };
await import("../extension/app.js");
await wait();
test("dashboard loads and global search handles one character and Enter", async () => {
  assert.equal(document.querySelectorAll(".card").length, 9);
  search("Q");
  assert.match($("#content").textContent, /Research/);
  search("pull request");
  $("#search").dispatchEvent(
    new w.KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
  );
  await wait();
  assert.equal(chrome.tabs.focused, 3);
  search("");
});
test("save only, read, unarchive, and open original without duplicating", async () => {
  await click("Save for later · TabFlow project");
  assert.equal(chrome.tabs.list.length, 17);
  await click("Read later");
  await click("Mark read");
  await click("Archive");
  await click("Mark unread");
  await click("Read later");
  await click("TabFlow project");
  assert.equal(chrome.tabs.focused, 2);
  await click("Open tabs");
});
test("review exact duplicates, then undo", async () => {
  await click("Review");
  assert.equal(document.querySelectorAll("dialog input:checked").length, 1);
  await click("Close 1 selected", "dialog");
  assert.equal(chrome.tabs.list.length, 16);
  await click("Reopen", "#toast");
  assert.equal(chrome.tabs.list.length, 17);
});
test("workspace snapshot and resume preview", async () => {
  await click("Actions for github.com");
  await click("Save as workspace", "dialog");
  await click("Save workspace", "dialog");
  assert.equal(chrome.storage.local.data.spaces.length, 1);
  assert.ok($("#content").textContent.includes("All open"));
});
test("manual edits survive reordering and cannot render as markup", async () => {
  await click("Organize");
  await click("Actions for Development");
  await click("Rename", "dialog");
  $("dialog input").value = "<b>My project</b>";
  await click("Save", "dialog");
  assert.ok(!$("#content b"));
  assert.match($("#content").textContent, /My project/);
  await click("Actions for <b>My project</b>");
  await click("Dissolve mission · keep tabs", "dialog");
  await click("Apply groups");
  await click("Actions for docs.google.com");
  await click("Review & close", "dialog");
  assert.ok($("dialog").textContent.includes("Research brief"));
  await click("Cancel", "dialog");
});
test("AI preview and invalid data repair leave unknowns unassigned", async () => {
  await click("Settings");
  const provider = document.querySelectorAll("dialog select")[2];
  provider.value = "Ollama";
  provider.onchange();
  await click("Save settings", "dialog");
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.ok(!body.messages[1].content.includes("https://"));
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                missions: [{ name: "Project", ids: [0, 0, 90] }],
              }),
            },
          },
        ],
      }),
    };
  };
  await click("Organize");
  await click("Grouping options", "#bar");
  await click("Send & organize", "dialog");
  assert.ok($("#content").textContent.includes("Unassigned"));
  assert.ok($("#content").textContent.includes("Project"));
  await click("Cancel", "#tools");
});
test("canceling a regroup leaves the stored assignments and reading list intact", async () => {
  const before = structuredClone(chrome.storage.local.data);
  await click("Open tabs");
  await click("Organize");
  assert.ok($("#content .folder"));
  await click("New mission", "#bar");
  $("dialog input").click();
  await click("Continue", "dialog");
  await click("New mission", "dialog");
  $("dialog input").value = "Draft only";
  await click("Save", "dialog");
  assert.match($("#content").textContent, /Draft only/);
  await click("Cancel", "#tools");
  assert.deepEqual(chrome.storage.local.data, before);
  assert.ok($("#content .stack"));
});
test("recent search works without typing and keeps the keyboard in the input", async () => {
  chrome.tabs.list[0].lastAccessed = Date.now();
  chrome.tabs.list[1].lastAccessed = Date.now() - 60000;
  const input = $("#search");
  input.focus();
  assert.ok($("#content .recent"));
  const key = (k) =>
    input.dispatchEvent(
      new w.KeyboardEvent("keydown", { bubbles: true, key: k }),
    );
  key("ArrowDown");
  assert.equal(document.activeElement, input);
  key("Enter");
  await wait();
  assert.equal(chrome.tabs.focused, 2);
  assert.ok($("#content .stack"));
});
test("a changed URL blocks a stale group preview", async () => {
  const base = structuredClone(chrome.storage.local.data.records);
  await click("Organize");
  const p = chrome.tabs.list[0],
    url = p.url;
  p.url = "https://new.example/";
  $("#tools .primary").click();
  await wait();
  assert.match($("#toast").textContent, /changed/);
  assert.deepEqual(chrome.storage.local.data.records, base);
  p.url = url;
  await new Promise((resolve) => setTimeout(resolve, 150));
  await click("Cancel", "#tools");
});
test("mission chips filter site cards and window counts, without writing suggestions", async () => {
  const original = structuredClone(chrome.storage.local.data);
  const p = chrome.storage.local.data.prefs;
  chrome.storage.local.data.prefs = { ...p, lang: "en" };
  await click("Open tabs");
  const chip = $(".folders button");
  assert.ok(chip);
  chip.click();
  const active = $(".folders button.active");
  assert.ok(active);
  assert.equal(
    Number(active.querySelector("small").textContent),
    document.querySelectorAll("#content .row").length,
  );
  const scope = $("#bar select");
  scope.value = "2";
  scope.dispatchEvent(new w.Event("change"));
  assert.equal(
    Number($(".folders button.active small").textContent),
    document.querySelectorAll("#content .row").length,
  );
  await click("Open tabs");
  assert.deepEqual(chrome.storage.local.data, original);
});
