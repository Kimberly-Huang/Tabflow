import { bucket, snapshot } from "./tabs.js";
import { uid } from "./store.js";

// Reconcile exact instances first, then consume remaining same-URL instances
// once, so two identical pages can belong to different missions.
export function reconcile(records, tabs) {
  const used = new Set(),
    byId = new Map(tabs.map((t) => [t.id, t]));
  const groups = records.map((r) => ({ ...r, tabs: [] }));
  for (const exact of [true, false]) {
    for (const g of groups)
      for (const p of g.pages) {
        if (!exact && g.tabs.some((t) => t.id === p.tabId && t.url === p.url))
          continue;
        const t = exact
          ? byId.get(p.tabId)
          : tabs.find((t) => t.url === p.url && !used.has(t.id));
        if (t && t.url === p.url && !used.has(t.id)) {
          used.add(t.id);
          g.tabs.push(t);
        }
      }
  }
  return {
    groups: groups.filter((g) => g.tabs.length),
    free: tabs.filter((t) => !used.has(t.id)),
  };
}
export function mission(name, tabs, locked = false, id = uid()) {
  return {
    id,
    name: name.trim().slice(0, 80),
    locked,
    pages: tabs.map(snapshot),
  };
}
export function move(records, tabs, ids, dest, name) {
  const { groups } = reconcile(records, tabs);
  const picked = tabs.filter((t) => ids.includes(t.id));
  if (!picked.length || (dest && !groups.some((g) => g.id === dest)))
    throw Error("changed");
  const next = groups
    .map((g) => {
      const keep = g.tabs.filter((t) => !ids.includes(t.id));
      if (dest === g.id) keep.push(...picked);
      return mission(g.name, keep, g.locked || dest === g.id, g.id);
    })
    .filter((g) => g.pages.length);
  if (!dest) next.push(mission(name, picked, true));
  return next;
}
export function parseRules(raw = "") {
  return raw
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf("=>");
      if (i < 1 || !line.slice(i + 2).trim()) throw Error("rule");
      const match = line.slice(0, i).trim().toLowerCase(),
        name = line
          .slice(i + 2)
          .trim()
          .slice(0, 80);
      if (!match) throw Error("rule");
      return { match, name };
    });
}
export function ruleFor(tab, rules) {
  const url = new URL(tab.url);
  return rules.find((r) => {
    if (r.match.startsWith("title:"))
      return (
        !!r.match.slice(6).trim() &&
        (tab.title || "").toLowerCase().includes(r.match.slice(6).trim())
      );
    const [domain, ...rest] = r.match.split("/");
    return (
      !!domain &&
      (url.hostname === domain || url.hostname.endsWith("." + domain)) &&
      url.pathname.toLowerCase().startsWith("/" + rest.join("/"))
    );
  })?.name;
}
export function plan(records, tabs, rules, refresh = false) {
  const { groups } = reconcile(records, tabs);
  const keep = groups.filter((g) => g.locked || !refresh);
  const used = new Set(keep.flatMap((g) => g.tabs.map((t) => t.id)));
  const pending = tabs.filter((t) => !used.has(t.id));
  const byRule = bucket(pending, (t) => ruleFor(t, rules));
  const fixed = keep.map((g) => mission(g.name, g.tabs, g.locked, g.id));
  const additions = [];
  for (const [name, list] of byRule)
    if (name) additions.push(mission(name, list));
  return {
    fixed: combine(fixed, additions),
    pending: byRule.get(undefined) || [],
  };
}

// Extend an existing unlocked task without sending its name or its pages
// to the provider. An explicit split always creates independent tasks.
export function combine(existing, incoming) {
  const next = existing.map((g) => ({ ...g, pages: [...g.pages] }));
  for (const g of incoming) {
    const match =
      !g.locked &&
      next.find(
        (r) => !r.locked && r.name.toLowerCase() === g.name.toLowerCase(),
      );
    if (match) match.pages.push(...g.pages);
    else next.push({ ...g, pages: [...g.pages] });
  }
  return next;
}

// Local suggestions remain in memory until the user approves them. Rules
// take precedence, and unrecognized pages stay available for manual sorting.
export function localDraft(records, tabs, prefs, t, rebuild = false) {
  const { fixed, pending } = plan(
    records,
    tabs,
    parseRules(prefs.localRules),
    rebuild,
  );
  const topics = [
    [
      t("Development", "开发项目"),
      /github\.com|gitlab\.com|stackoverflow\.com|developer\.|localhost|pull request|开发文档/i,
    ],
    [
      t("Travel", "旅行计划"),
      /airbnb\.|booking\.com|tripadvisor\.|expedia\.|amtrak\.com|google\.com\/maps|maps\.google\.|旅行|旅游|攻略|行程|航班|酒店|\b(hotel|flights?|vacation|itinerary)\b/i,
    ],
    [
      t("Study", "学习资料"),
      /coursera\.|arxiv\.|scholar\.google|udemy\.|学习|教程|课程|\b(tutorial|lecture|course)\b/i,
    ],
    [
      t("Design", "设计灵感"),
      /figma\.com|behance\.|dribbble\.|canva\.|设计|\bdesign\b/i,
    ],
    [
      t("Work", "办公协作"),
      /notion\.|docs\.google|drive\.google|calendar\.google|slack\.|office\.com|mail\.google|outlook\./i,
    ],
    [t("Shopping", "购物"), /amazon\.|ebay\.|taobao\.|购物|商品/i],
    [t("Media", "影音"), /youtube\.|spotify\.|bilibili\.|netflix\./i],
  ];
  const buckets = bucket(pending, (p) => {
    const url = new URL(p.url);
    return topics.find(([, re]) =>
      re.test(url.hostname + url.pathname + " " + p.title),
    )?.[0];
  });
  const suggestions = [];
  for (const [name, members] of buckets)
    if (name) suggestions.push(mission(name, members));
  return combine(fixed, suggestions);
}
