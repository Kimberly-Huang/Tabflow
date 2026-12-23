import { test } from "node:test";
import assert from "node:assert/strict";
import {
  endpoint,
  excluded,
  payload,
  validate,
  organize,
  request,
} from "../extension/ai.js";
import {
  mission,
  reconcile,
  plan,
  parseRules,
  move,
} from "../extension/missions.js";
const tabs = Array.from({ length: 100 }, (_, id) => ({
  id,
  title: "Project 申请 " + id,
  url: "https://docs.example.com/" + id + "?secret=x#frag",
}));
test("provider endpoints accept full paths, no double v1, http limited to loopback", () => {
  for (const base of [
    "https://g.test/v1beta/openai",
    "https://api.test/v1",
    "http://localhost:11434/v1",
  ])
    assert.equal(endpoint(base + "/"), base + "/chat/completions");
  assert.equal(
    endpoint("https://a.test/v1/chat/completions"),
    "https://a.test/v1/chat/completions",
  );
  for (const s of [
    "http://remote.test",
    "https://a:b@provider.test",
    "file:///tmp",
  ])
    assert.throws(() => endpoint(s));
});
test("raw URLs, identifiers, emails and excluded sites do not enter tab metadata", () => {
  for (const site of [
    "localhost",
    "127.0.0.1",
    "docs.internal",
    "portal.corp",
    "x.secret.com",
    "[::1]",
  ])
    assert.ok(excluded({ url: "https://" + site }, "secret.com"));
  const item = payload([
    { ...tabs[0], title: "Note https://a.test/?token=secret x@example.com" },
  ])[0];
  assert.deepEqual(item, {
    id: 0,
    site: "docs.example.com",
    title: "Note … …",
  });
});
test("model validation isolates unknown and duplicate IDs and rejects unusable replies", () => {
  const r = validate(
    {
      missions: [
        { name: "a", ids: [1, 1, 10] },
        { name: "b", ids: [1, 0] },
      ],
    },
    3,
  );
  assert.equal(r.repaired, true);
  assert.deepEqual(
    r.groups.flatMap((g) => g.ids),
    [1, 0],
  );
  for (const m of [
    null,
    {},
    { missions: [] },
    { missions: [{ name: "ok", ids: "x" }] },
  ])
    assert.throws(() => validate(m, 1), /format/);
});
test("request handles auth, limits, fenced JSON and errors", async () => {
  const call = (fn) =>
    request(
      { base: "https://model.test", model: "fake" },
      "",
      [{}],
      new AbortController().signal,
      false,
      fn,
    );
  for (const [status, err] of [
    [401, "auth"],
    [429, "limit"],
    [500, "service"],
  ])
    await assert.rejects(
      call(async () => ({ status })),
      new RegExp(err),
    );
  const result = await call(async (url, init) => {
    assert.equal(init.redirect, "error");
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: '```json\n{"missions":[{"name":"A","ids":[0]}]}\n```',
            },
          },
        ],
      }),
    };
  });
  assert.equal(result.groups[0].name, "A");
});
test("large requests are split and cover all labels once", async () => {
  let calls = 0;
  const result = await organize(tabs, {}, "", null, false, async (c, k, b) => {
    calls++;
    return validate(
      { missions: [{ name: "Project", ids: b.map((t) => t.id) }] },
      b.length,
    );
  });
  assert.equal(calls, 3);
  assert.equal(result.groups[0].tabs.length, 100);
});
test("missions survive reordering, exact duplicates and manual correction", () => {
  const list = [tabs[0], { ...tabs[0], id: 1 }, tabs[2]];
  const records = list.map((t, i) => mission(String(i), [t]));
  const after = reconcile(records.slice(1), list.slice(1));
  assert.equal(after.groups[0].id, records[1].id);
  const next = move(records, list, [2], records[1].id);
  assert.equal(next[1].pages.length, 2);
  assert.ok(next[1].locked);
  assert.equal(plan(next, list, [], true).pending.length, 1);
});
test("rules are deterministic and incremental", () => {
  const rules = parseRules("example.com/1 => One\ntitle:申请 2 => Two");
  const result = plan(
    [mission("Manual", [tabs[0]], true)],
    tabs.slice(0, 4),
    rules,
  );
  assert.deepEqual(
    result.fixed.map((m) => m.name),
    ["Manual", "One", "Two"],
  );
  assert.deepEqual(result.pending, [tabs[3]]);
});
import { combine } from "../extension/missions.js";
test("incremental suggestions reuse groups without touching locked assignments", () => {
  const base = [mission("work", [tabs[1]]), mission("Keep", [tabs[2]], true)];
  const list = combine(base, [
    mission("Work", [tabs[3]]),
    mission("Keep", [tabs[4]]),
  ]);
  assert.equal(list[0].pages.length, 2);
  assert.equal(base[0].pages.length, 1);
  assert.equal(list[1].pages.length, 1);
  assert.equal(list.length, 3);
});
test("300 tabs reattach across new sessions with no member overlap", () => {
  const many = Array.from({ length: 300 }, (_, i) => ({
    ...tabs[i % 100],
    id: i,
  }));
  const original = Array.from({ length: 10 }, (_, i) =>
    mission("Task " + i, many.slice(30 * i, 30 * i + 30)),
  );
  const result = reconcile(
    original,
    many.map((p) => ({ ...p, id: p.id + 500 })),
  );
  assert.equal(result.free.length, 0);
  assert.equal(
    new Set(result.groups.flatMap((g) => g.tabs.map((p) => p.id))).size,
    300,
  );
});
