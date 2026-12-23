import { web, snapshot } from "./tabs.js";
export const uid = () => crypto.randomUUID();
const prefix = "read:";
export const isItem = (r) =>
  r &&
  typeof r.id === "string" &&
  /^[\w-]{1,100}$/.test(r.id) &&
  typeof r.title === "string" &&
  web(r.url);
export const bytes = (key, value) =>
  new TextEncoder().encode(key + JSON.stringify(value)).length;
export const serial = (fn) => navigator.locks.request("tabflow-v3", fn);
export async function migrate(api = chrome.storage) {
  return serial(async () => {
    const local = await api.local.get(["schema", "prefs"]);
    if (local.schema === 3) return;
    const {
      deferred = [],
      customRules,
      aiConfig,
    } = await api.sync.get(["deferred", "customRules", "aiConfig"]);
    const changes = {
      schema: 3,
      prefs: {
        ...local.prefs,
        rules: typeof customRules === "string" ? customRules : "",
        legacy: !!(deferred.length || aiConfig || customRules),
      },
    };
    for (const [i, item] of deferred.entries()) {
      if (item.dismissed || !web(item.url)) continue;
      const id =
        "legacy-" + i + "-" + String(item.id).replace(/\W/g, "").slice(0, 40);
      changes[prefix + id] = {
        id,
        title: String(item.title || item.url),
        url: item.url,
        savedAt: item.savedAt || "",
        completed: !!item.completed,
        updated: 0,
      };
    }
    // Commit migration marker together with rows. Keep legacy sync until user
    // explicitly clears it after upgrading all devices. Never copy old keys.
    await api.local.set(changes);
    await api.local.remove("missionCache");
  });
}
export async function writeItem(item, sync = false, api = chrome.storage) {
  if (!isItem(item)) throw Error("invalid");
  const key = prefix + item.id;
  const row = { ...item, updated: Date.now() };
  await api.local.set({ [key]: row });
  if (!sync) return true;
  try {
    if (bytes(key, row) > 8192) throw Error("quota");
    await api.sync.set({ [key]: row });
    return true;
  } catch {
    return false;
  }
}
export async function savePage(tab, sync, api = chrome.storage) {
  const page = snapshot(tab);
  const item = {
    id: uid(),
    url: page.url,
    title: page.title,
    savedAt: new Date().toISOString(),
    completed: false,
  };
  const synced = await writeItem(item, sync, api);
  return { item, synced };
}
export async function library(sync, api = chrome.storage) {
  const data = await api.local.get(null);
  if (sync) {
    const remote = await api.sync.get(null);
    for (const [k, v] of Object.entries(remote)) {
      if (!k.startsWith(prefix) || !isItem(v) || k !== prefix + v.id) continue;
      if (!data[k] || data[k].updated < v.updated) data[k] = v;
    }
  }
  return Object.entries(data)
    .filter(([k, v]) => k.startsWith(prefix) && isItem(v) && !v.deleted)
    .map(([, v]) => v)
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}
export async function erase(item, sync, api = chrome.storage) {
  const key = prefix + item.id;
  if (sync) {
    // A small tombstone stops an offline copy replacing the deletion.
    const marker = { id: item.id, deleted: true, updated: Date.now() };
    await api.sync.set({ [key]: marker });
  }
  await api.local.remove(key);
}
export async function syncLibrary(api = chrome.storage) {
  const local = await api.local.get(null),
    remote = await api.sync.get(null);
  let failed = 0;
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (!k.startsWith(prefix)) continue;
    const a = local[k],
      b = remote[k];
    if (b && b.deleted && (!a || a.updated <= b.updated)) {
      if (a) await api.local.remove(k);
      continue;
    }
    if (b && isItem(b) && (!a || b.updated > a.updated)) {
      await api.local.set({ [k]: b });
      continue;
    }
    if (a && isItem(a) && (!b || a.updated > b.updated))
      try {
        await api.sync.set({ [k]: a });
      } catch {
        failed++;
      }
  }
  return failed;
}

export function readBackup(data) {
  if (
    data?.schema !== 3 ||
    !Array.isArray(data.saved) ||
    !Array.isArray(data.spaces)
  )
    throw Error("invalid");
  const saved = data.saved.map((row) => {
    if (!isItem(row)) throw Error("invalid");
    return {
      id: row.id,
      title: row.title,
      url: row.url,
      completed: !!row.completed,
      savedAt: String(row.savedAt || ""),
    };
  });
  const spaces = data.spaces.map((s) => {
    if (
      !s ||
      typeof s.id !== "string" ||
      !/^[\w-]{1,100}$/.test(s.id) ||
      typeof s.name !== "string" ||
      !s.name.trim() ||
      !Array.isArray(s.pages) ||
      !s.pages.length
    )
      throw Error("invalid");
    const pages = s.pages.map((p) => {
      if (
        !p ||
        typeof p.url !== "string" ||
        !web(p.url) ||
        typeof p.title !== "string"
      )
        throw Error("invalid");
      return {
        url: p.url,
        title: p.title,
        windowId: Number.isInteger(p.windowId) ? p.windowId : 0,
        index: Number.isInteger(p.index) ? p.index : 0,
      };
    });
    return {
      id: s.id,
      name: s.name.slice(0, 80),
      note: String(s.note || "").slice(0, 1000),
      createdAt: Number.isFinite(s.createdAt) ? s.createdAt : Date.now(),
      pages,
    };
  });
  for (const list of [saved, spaces])
    if (new Set(list.map((r) => r.id)).size !== list.length)
      throw Error("invalid");
  return { saved, spaces };
}
