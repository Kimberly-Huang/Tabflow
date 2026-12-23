// Live actions always address an instance. URLs are only used to validate a
// snapshot or reconcile a persisted workspace after a browser restart.
export function web(url) {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return (
      ["http:", "https:"].includes(u.protocol) && !u.username && !u.password
    );
  } catch {
    return false;
  }
}
export const eligible = (t) =>
  Number.isInteger(t.id) && web(t.url) && !t.incognito;
export const protectedTab = (t) => t.pinned || t.audible || !!t.pendingUrl;
export const same = (t, s) =>
  !!t &&
  eligible(t) &&
  t.id === s.id &&
  t.windowId === s.windowId &&
  t.url === s.url;
export function bucket(list, key) {
  const out = new Map();
  for (const item of list) {
    const k = key(item);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(item);
  }
  return out;
}
export const host = (t) => new URL(t.url).hostname;
export function copies(tabs, current) {
  return [...bucket(tabs, (t) => t.url).values()]
    .filter((list) => list.length > 1)
    .map((list) =>
      list.sort(
        (a, b) =>
          Number(protectedTab(b)) - Number(protectedTab(a)) ||
          Number(b.windowId === current) - Number(a.windowId === current) ||
          Number(b.active) - Number(a.active) ||
          (b.lastAccessed || 0) - (a.lastAccessed || 0),
      ),
    );
}
export async function focus(snapshot, api = chrome) {
  let tab = await api.tabs.get(snapshot.id);
  if (!same(tab, snapshot) || tab.pendingUrl) throw Error("changed");
  await api.tabs.update(tab.id, { active: true });
  await api.windows.update(tab.windowId, { focused: true });
}
export async function closeExact(snapshots, api = chrome) {
  const closed = [],
    skipped = [];
  for (const s of new Map(snapshots.map((t) => [t.id, t])).values()) {
    try {
      const t = await api.tabs.get(s.id);
      if (!same(t, s) || protectedTab(t) || protectedTab(s)) {
        skipped.push(s);
        continue;
      }
      await api.tabs.remove(t.id);
      closed.push(t);
    } catch {
      skipped.push(s);
    }
  }
  return { closed, skipped };
}
export function snapshot(t) {
  return {
    url: t.url,
    title: t.title || t.url,
    windowId: t.windowId,
    index: t.index,
    tabId: t.id,
  };
}
export function missing(pages, tabs) {
  const available = new Set(tabs.filter(eligible).map((t) => t.url));
  return pages.filter((p) => {
    if (!web(p.url) || available.has(p.url)) return false;
    available.add(p.url);
    return true;
  });
}
export async function restore(pages, current, api = chrome, undo = false) {
  const tabs = await api.tabs.query({});
  const pending = undo
    ? pages.filter((p) => web(p.url)).sort((a, b) => a.index - b.index)
    : missing(pages, tabs);
  const windows = new Set(
    tabs.filter((t) => !t.incognito).map((t) => t.windowId),
  );
  const destinations = new Map();
  let opened = 0,
    failed = [];
  for (const p of pending) {
    try {
      let dest = destinations.get(p.windowId);
      if (dest === undefined) {
        if (undo && windows.has(p.windowId)) dest = p.windowId;
        else if (!destinations.size) dest = current;
        else {
          const win = await api.windows.create({ url: p.url, focused: false });
          destinations.set(p.windowId, win.id);
          opened++;
          continue;
        }
        destinations.set(p.windowId, dest);
      }
      const opts = { url: p.url, active: false, windowId: dest };
      if (undo && Number.isInteger(p.index) && p.index >= 0)
        opts.index = p.index;
      await api.tabs.create(opts);
      opened++;
    } catch {
      failed.push(p);
    }
  }
  return { opened, failed };
}
export async function applyGroup(targets, current, name, api = chrome) {
  const ids = [];
  for (const s of targets) {
    const t = await api.tabs.get(s.id);
    if (
      !same(t, s) ||
      t.windowId !== current ||
      protectedTab(t) ||
      t.groupId !== -1
    )
      throw Error("changed");
    ids.push(t.id);
  }
  if (!ids.length) throw Error("changed");
  const id = await api.tabs.group({ tabIds: ids });
  await api.tabGroups.update(id, { title: name.slice(0, 80), color: "green" });
  return id;
}
