import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closeExact,
  copies,
  missing,
  focus,
  web,
  applyGroup,
  restore,
} from "../extension/tabs.js";
import {
  savePage,
  library,
  syncLibrary,
  erase,
  migrate,
} from "../extension/store.js";
const t = (id, custom = {}) => ({
  id,
  url: "https://github.com/" + id,
  windowId: 1,
  index: id,
  groupId: -1,
  ...custom,
});
function mock(list) {
  const removed = [];
  return {
    removed,
    tabs: {
      get: async (id) => list.find((t) => t.id === id),
      remove: async (id) => removed.push(id),
    },
  };
}
test("a group cannot swallow homepages, new tabs or same URLs in other windows", async () => {
  const api = mock([t(1), t(2), t(3, { url: t(2).url, windowId: 2 })]);
  await closeExact([t(2), t(2)], api);
  assert.deepEqual(api.removed, [2]);
});
test("moved, redirected, protected, private and missing instances are skipped", async () => {
  const api = mock(
    [
      { pinned: true },
      { audible: true },
      { pendingUrl: "https://b.test" },
      { windowId: 3 },
      { url: "https://a.test" },
      { incognito: true },
    ].map((o, i) => t(i, o)),
  );
  assert.equal(
    (
      await closeExact(
        Array.from({ length: 7 }, (_, i) => t(i)),
        api,
      )
    ).skipped.length,
    7,
  );
  await assert.rejects(focus(t(4), api), /changed/);
  assert.deepEqual(api.removed, []);
});
test("exact dedup prefers protected tabs and never drops distinct parameters", () => {
  const a = t(1),
    b = t(2, { url: a.url, pinned: true });
  assert.deepEqual(copies([a, b, t(3, { url: a.url + "?p" })], 1), [[b, a]]);
});
test("restore unique missing pages across windows and preserve explicit undo copies", async () => {
  const pages = [t(1), t(2), t(2), t(3, { windowId: 2 })];
  assert.equal(missing(pages, [t(1)]).length, 2);
  const api = {
    tabs: { query: async () => [t(1)], create: async () => {} },
    windows: { create: async () => ({ id: 5 }) },
  };
  assert.equal((await restore(pages, 1, api)).opened, 2);
  assert.equal((await restore(pages, 1, api, true)).opened, 4);
  assert.ok(
    !web("file:///test") &&
      !web("javascript:void(0)") &&
      !web("https://a:b@c.test"),
  );
});
test("native groups refuse members already grouped", async () => {
  await assert.rejects(
    applyGroup([t(1)], 1, "A", mock([t(1, { groupId: 2 })])),
    /changed/,
  );
});
function area(data = {}) {
  return {
    data,
    get: async (k) =>
      structuredClone(
        k
          ? Object.fromEntries(
              Object.entries(data).filter(([key]) => k.includes(key)),
            )
          : data,
      ),
    set: async (v) => Object.assign(data, v),
    remove: async (k) => delete data[k],
  };
}
test("two simultaneous saves persist separately, oversized sync retains a local copy", async () => {
  const api = { local: area(), sync: area() };
  await Promise.all([savePage(t(1), true, api), savePage(t(2), true, api)]);
  assert.equal((await library(true, api)).length, 2);
  assert.equal(
    (await savePage(t(3, { title: "文".repeat(4000) }), true, api)).synced,
    false,
  );
  assert.equal((await library(false, api)).length, 3);
  api.local.set = async () => {
    throw Error("full");
  };
  await assert.rejects(savePage(t(4), true, api), /full/);
});
test("sync deletion clears an older device record", async () => {
  const api = { local: area(), sync: area() };
  const { item } = await savePage(t(1), true, api);
  const other = area({ ...api.local.data });
  await erase(item, true, api);
  await syncLibrary({ local: other, sync: api.sync });
  assert.deepEqual(other.data, {});
});
test("legacy upgrade is idempotent and never imports a secret", async () => {
  Object.defineProperty(navigator, "locks", {
    value: { request: (_, fn) => fn() },
    configurable: true,
  });
  const api = {
    local: area(),
    sync: area({
      aiConfig: { apiKey: "legacy-secret" },
      deferred: [t(1), t(2, { dismissed: true }), t(3, { completed: true })],
    }),
  };
  await migrate(api);
  await migrate(api);
  assert.equal((await library(false, api)).length, 2);
  assert.ok(!JSON.stringify(api.local.data).includes("legacy-secret"));
});
import { readBackup } from "../extension/store.js";
test("backup import accepts ordinary links, strips unrelated fields and rejects invalid or repeated records", () => {
  const row = { id: "abc", title: "Demo", url: t(1).url, secret: "unused" };
  const data = {
    schema: 3,
    saved: [row],
    spaces: [{ id: "set", name: "Demo", pages: [row] }],
  };
  assert.equal(readBackup(data).saved[0].secret, undefined);
  assert.equal(readBackup(data).spaces[0].pages[0].secret, undefined);
  assert.throws(() => readBackup({ ...data, saved: [row, row] }));
  assert.throws(() =>
    readBackup({ ...data, saved: [{ ...row, url: "file:///x" }] }),
  );
});
