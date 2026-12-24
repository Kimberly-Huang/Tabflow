import {
  $,
  el,
  icon,
  favicon,
  illustration,
  siteLabel,
  input,
  select,
  field,
  check,
} from "./ui.js";
import {
  eligible,
  protectedTab,
  host,
  bucket,
  closeExact,
  focus,
  copies,
  restore,
  applyGroup,
  snapshot,
  same,
  web,
} from "./tabs.js";
import {
  migrate,
  serial,
  library,
  writeItem,
  savePage,
  erase,
  syncLibrary,
} from "./store.js";
import { reconcile, move, localDraft, mission } from "./missions.js";
import { showSettings } from "./settings.js";
import { showOrganizer } from "./organizer.js";
import { workspaceUI } from "./workspaces.js";

const { local } = chrome.storage;
let prefs = {},
  tabs = [],
  records = [],
  spaces = [],
  saved = [],
  current,
  view = "tabs",
  scope = "all",
  order = "size",
  layout = "grid",
  query = "",
  searching = false,
  cursor = 0,
  task = null,
  draft = null,
  filter = "",
  selected = new Map(),
  expanded = new Set(),
  picking = false,
  windows = [],
  extraBoards = [],
  activeJob = null,
  serialNo = 0,
  timer,
  refreshTimer,
  dragged,
  initial = true;
const dialog = $("modal");
const lang = () =>
  prefs.lang || ((navigator.language || "").startsWith("zh") ? "zh" : "en");
const t = (en, zh) => (lang() === "zh" ? zh : en);
const count = (n, en, zh) =>
  t(n + " " + en + (n === 1 ? "" : en === "match" ? "es" : "s"), n + " " + zh);
const windowName = (id) =>
  t("Window ", "窗口 ") + (windows.indexOf(id) + 1 || "–");
const title = (p) => p.title || p.url;
const matches = (...text) =>
  !query || text.join(" ").toLowerCase().includes(query);
const theme = matchMedia("(prefers-color-scheme: dark)");
const names = () => ({
  tabs: t("Open tabs", "打开的标签"),
  mission: t("Missions", "任务"),
  spaces: t("Workspaces", "工作集"),
  book: t("Read later", "稍后阅读"),
  archive: t("Archive", "已归档"),
});
function btn(label, glyph, fn, cls = "", only = false) {
  const b = el(
    "button",
    cls + (only ? " icon" : ""),
    glyph && icon(glyph),
    only ? null : label,
  );
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.onclick = async (e) => {
    if (b.disabled) return;
    try {
      const pending = fn(e);
      if (pending?.then) {
        b.disabled = true;
        await pending;
      }
    } catch (err) {
      fail(err);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
const ib = (label, glyph, fn, cls = "") => btn(label, glyph, fn, cls, true);
function toast(text, action) {
  clearTimeout(timer);
  $("toast").replaceChildren(text, ...(action ? [action] : []));
  $("toast").hidden = false;
  timer = setTimeout(() => ($("toast").hidden = true), action ? 11000 : 4500);
}
function fail(error) {
  const message =
    {
      changed: t(
        "Tabs changed. Review the current list.",
        "标签已变化，请重新核对。",
      ),
      invalid: t("This file or URL is not supported.", "不支持此文件或网址。"),
      format: t(
        "Invalid AI reply. Your groups are unchanged.",
        "AI 结果无效，保留原分组。",
      ),
      auth: t("Check your provider and key.", "请检查服务商和密钥。"),
      limit: t(
        "Request limit reached. Try later.",
        "已达到请求限制，请稍后重试。",
      ),
      network: t(
        "Connection failed. Check the endpoint and its origin policy.",
        "连接失败，请检查地址与跨域设置。",
      ),
      service: t(
        "Check the endpoint and model name.",
        "请检查接口地址和模型名称。",
      ),
      timeout: t("The provider timed out.", "模型请求超时。"),
      cancelled: t("Canceled.", "已取消。"),
      endpoint: t(
        "Use an HTTPS endpoint or local loopback URL.",
        "请使用 HTTPS 或本机回环地址。",
      ),
      rule: t(
        "Use one pattern => name per line.",
        "每行格式为 匹配条件 => 任务名。",
      ),
      permission: t(
        "Permission was not granted. Nothing was sent.",
        "未获得权限，没有发送数据。",
      ),
    }[error?.message] ||
    t(
      "Operation failed. Check storage and permissions, then retry.",
      "操作失败，请检查存储空间和权限后重试。",
    );
  if (dialog.open && $("issue")) $("issue").textContent = message;
  else toast(message);
  schedule();
}
function modal(name, ...nodes) {
  const h = el("h2", "", name);
  h.id = "modalTitle";
  const issue = el("p", "danger");
  issue.id = "issue";
  issue.role = "alert";
  dialog.replaceChildren(
    el(
      "div",
      "dialogtitle",
      h,
      ib(t("Close", "关闭"), "close", () => dialog.close()),
    ),
    ...nodes,
    issue,
  );
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const actions = (...buttons) =>
  el(
    "div",
    "actions",
    btn(t("Cancel", "取消"), null, () => dialog.close()),
    ...buttons,
  );
function confirmBox(name, info, run, label = t("Confirm", "确认")) {
  modal(
    name,
    el("p", "", info),
    actions(
      btn(
        label,
        null,
        async () => {
          await run();
          dialog.close();
          await load();
        },
        "primary",
      ),
    ),
  );
}
function ask(name, value, run) {
  const box = input(value);
  box.maxLength = 80;
  const save = btn(
    t("Save", "保存"),
    "check",
    async () => {
      if (!box.value.trim()) return box.focus();
      await run(box.value.trim());
      dialog.close();
      await load();
    },
    "primary",
  );
  box.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) save.click();
  };
  modal(name, field(t("Name", "名称"), box), actions(save));
  box.select();
}
const schedule = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => load().catch(failRead), 120);
};
function failRead() {
  $("content").replaceChildren(
    el(
      "div",
      "empty",
      t("Could not read your tabs or storage.", "读取标签或存储失败。"),
      btn(t("Reload", "重新加载"), null, () => location.reload(), "primary"),
    ),
  );
}
async function load() {
  const n = ++serialNo;
  const [all, win, data] = await Promise.all([
    chrome.tabs.query({}),
    chrome.windows.getCurrent(),
    local.get(["prefs", "records", "spaces"]),
  ]);
  const libraryRows = await library(false);
  if (n !== serialNo) return;
  prefs = data.prefs || {};
  records = data.records || [];
  spaces = data.spaces || [];
  saved = libraryRows;
  current = win.id;
  tabs = all.filter(eligible);
  extraBoards = chrome.runtime
    ? all.filter(
        (p) =>
          p.windowId === current &&
          !p.active &&
          !protectedTab(p) &&
          p.url === chrome.runtime.getURL("index.html"),
      )
    : [];
  if (
    scope !== "all" &&
    current !== Number(scope) &&
    !tabs.some((p) => String(p.windowId) === scope)
  )
    scope = "all";
  windows = [
    current,
    ...new Set(tabs.map((t) => t.windowId).filter((id) => id !== current)),
  ];
  for (const [id, s] of selected)
    if (
      !same(
        tabs.find((t) => t.id === id),
        s,
      )
    )
      selected.delete(id);
  if (initial) {
    layout = prefs.layout || layout;
    initial = false;
  }
  render();
}
async function update(key, old, value) {
  await serial(async () => {
    const data = await local.get(key);
    if (JSON.stringify(data[key] || []) !== JSON.stringify(old))
      throw Error("changed");
    await local.set({ [key]: value });
  });
  await load();
}
function working() {
  return draft?.next ?? records;
}
function resetSearch() {
  searching = false;
  query = "";
  cursor = 0;
  $("search").value = "";
  $("search").blur();
}
function leaveSearch() {
  resetSearch();
  clearSelection();
}
function navigate(to, mode = "") {
  view = to;
  filter = mode;
  task = null;
  scope = "all";
  resetSearch();
  expanded.clear();
  clearSelection();
}
function clearSelection() {
  selected.clear();
  picking = false;
  render();
}
function changeTask(id) {
  task = id === task ? null : id;
  filter = "";
  resetSearch();
  expanded.clear();
  clearSelection();
}
function recent(a, b) {
  return (b.lastAccessed || 0) - (a.lastAccessed || 0);
}
function preview(next, base = records, source = tabs) {
  if (draft || JSON.stringify(base) !== JSON.stringify(records))
    throw Error("changed");
  draft = { base, next, source, previous: view, undo: null };
  view = "mission";
  resetSearch();
  expanded.clear();
  clearSelection();
}
function discard() {
  activeJob?.abort();
  view = draft.previous;
  draft = null;
  expanded.clear();
  $("toast").hidden = true;
  clearSelection();
}
async function applyPreview() {
  const plan = draft;
  const live = (await chrome.tabs.query({})).filter(eligible);
  if (
    plan !== draft ||
    plan.source.length !== live.length ||
    !plan.source.every((p) => live.some((q) => same(q, p)))
  )
    throw Error("changed");
  await update("records", plan.base, plan.next);
  draft = null;
  navigate("tabs");
  undoEdit(plan.next, plan.base);
}
function undoEdit(next, base) {
  toast(
    t("Missions updated", "已更新任务"),
    btn(t("Undo", "撤销"), "undo", async () => {
      await update("records", next, base);
      $("toast").hidden = true;
    }),
  );
}
async function edit(next, base = working()) {
  if (draft) {
    if (base !== draft.next) throw Error("changed");
    draft.undo = base;
    draft.next = next;
    clearSelection();
    return;
  }
  await update("records", base, next);
  clearSelection();
  undoEdit(next, base);
}
function folderColor(box, i) {
  box.classList.add("folder" + (i % 3));
  return box;
}
function dropTarget(box, g) {
  box.ondragover = (e) => {
    if (dragged) {
      e.preventDefault();
      box.classList.add("over");
    }
  };
  box.ondragleave = (e) => {
    if (!box.contains(e.relatedTarget)) box.classList.remove("over");
  };
  box.ondrop = (e) => {
    e.preventDefault();
    box.classList.remove("over");
    const p = dragged;
    dragged = null;
    if (!p || g.tabs.some((q) => q.id === p.id)) return;
    if (
      !same(
        tabs.find((t) => t.id === p.id),
        p,
      )
    )
      return fail(Error("changed"));
    try {
      const base = working();
      const from = g.suggested
        ? [...base, mission(g.name, g.tabs, false, g.id)]
        : base;
      edit(move(from, tabs, [p.id], g.id), base).catch(fail);
    } catch (error) {
      fail(error);
    }
  };
  return box;
}
function folders(groups) {
  const nav = el("div", "folders");
  const chip = (g, i) => {
    const b = folderColor(
      btn(
        g.name,
        "spaces",
        () => changeTask(g.id),
        task === g.id ? "active" : "",
      ),
      i,
    );
    b.lastChild.replaceWith(el("span", "clip", g.name));
    b.append(el("small", "", String(g.tabs.length)));
    b.setAttribute("aria-pressed", String(g.id === task));
    b.title =
      g.name +
      " · " +
      count(g.tabs.length, "tab", "个标签") +
      (g.suggested ? t(" · Suggested", " · 建议分组") : "");
    return dropTarget(b, g);
  };
  const shown = groups.slice(0, 3);
  const active = groups.find((g) => g.id === task);
  if (active && !shown.includes(active)) shown[2] = active;
  nav.append(...shown.map((g) => chip(g, groups.indexOf(g))));
  if (groups.length > 3)
    nav.append(
      btn("+" + (groups.length - 3), null, () =>
        modal(
          names().mission,
          el(
            "div",
            "menu scroll",
            ...groups.map((g) =>
              btn(g.name, "spaces", () => {
                dialog.close();
                changeTask(g.id);
              }),
            ),
          ),
        ),
      ),
    );
  return nav;
}
function folderHeader(group, rows, i) {
  const header = folderColor(
    el(
      "div",
      "task-head flex",
      illustration(i),
      el(
        "div",
        "caption",
        el("h3", "", group.name),
        el(
          "small",
          "",
          count(rows.length, "tab", "个标签") +
            " · " +
            count(bucket(rows, host).size, "site", "个网站") +
            (group.suggested ? t(" · Suggested", " · 建议分组") : ""),
        ),
      ),
    ),
    i,
  );
  if (rows.length)
    header.append(
      btn(
        t("Save set", "保存工作集"),
        "spaces",
        () => saveSpace(rows, group.name),
        "outline",
      ),
      ib(t("Mission actions", "任务操作"), "more", () =>
        groupMenu(group.name, rows, group.suggested ? null : group),
      ),
    );
  header.append(
    ib(t("Exit mission", "退出任务"), "close", () => changeTask(null)),
  );
  return header;
}
function visibleGroups() {
  const { groups, free } = reconcile(working(), tabs);
  if (!draft && !groups.length && free.length) {
    const suggested = localDraft([], tabs, prefs, t);
    return {
      groups: reconcile(suggested, tabs).groups.map((g) => ({
        ...g,
        id: "suggestion-" + g.name,
        suggested: true,
      })),
      free,
    };
  }
  return { groups, free };
}
function toolbar(visible) {
  const opts = el("div", "flex ops");
  if (filter || layout === "list")
    opts.append(
      btn(t("Reset view", "恢复卡片"), "grid", async () => {
        filter = "";
        await setLayout("grid");
      }),
    );
  if (windows.length > 1)
    opts.append(
      select(
        t("Window", "窗口"),
        [
          ["all", t("All windows", "全部窗口")],
          ...windows.map((id) => [
            String(id),
            windowName(id) + (id === current ? t(" · Current", " · 当前") : ""),
          ]),
        ],
        scope,
        (v) => {
          scope = v;
          clearSelection();
        },
      ),
    );
  if (visible.length)
    opts.append(
      btn(t("Select", "多选"), "check", () => {
        picking = true;
        render();
      }),
    );
  opts.append(
    ib(t("More actions", "更多操作"), "more", () => listActions(visible)),
  );
  return opts;
}
function selectionBar(list) {
  const picked = [...selected.values()];
  const bar = el(
    "div",
    "flex selection",
    ib(t("Done", "完成"), "close", clearSelection),
    el(
      "strong",
      "",
      t(picked.length + " selected", "已选 " + picked.length + " 项"),
    ),
    btn(
      picked.length === list.length
        ? t("Clear all", "取消全选")
        : t("Select all", "全选"),
      null,
      () => {
        if (picked.length === list.length) selected.clear();
        else for (const p of list) selected.set(p.id, p);
        render();
      },
    ),
  );
  if (picked.length)
    bar.append(
      btn(t("Move", "移动"), "move", () => moveTo(picked), "push"),
      btn(t("Save set", "保存工作集"), "spaces", () => saveSpace(picked)),
      btn(t("Read later", "稍后阅读"), "book", () => saveMany(picked)),
      btn(t("Save and close", "保存并关闭"), "archive", () =>
        review(picked, false, true),
      ),
      btn(t("Close", "关闭"), "close", () => review(picked), "danger"),
    );
  return bar;
}
function render() {
  document.documentElement.lang = lang() === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.theme =
    !prefs.theme || prefs.theme === "system"
      ? theme.matches
        ? "dark"
        : "light"
      : prefs.theme;
  const labels = names(),
    now = new Date(),
    h = now.getHours(),
    lib = saved.filter((r) => !r.completed);
  const { groups, free } = visibleGroups();
  const scoped =
    scope === "all" ? tabs : tabs.filter((p) => String(p.windowId) === scope);
  const group = groups.find((g) => g.id === task);
  if (!group && !draft) task = null;
  const scopedGroups =
    scope === "all"
      ? groups
      : groups
          .map((g) => ({
            ...g,
            tabs: g.tabs.filter((p) => String(p.windowId) === scope),
          }))
          .filter((g) => g.tabs.length || g.id === task);
  const subset = group ? scoped.filter((p) => group.tabs.includes(p)) : scoped;
  const visible =
    filter === "dupes"
      ? copies(subset, current).flat()
      : filter === "pinned"
        ? subset.filter((p) => p.pinned)
        : subset;
  $("greet").textContent = draft
    ? t("Organize", "智能整理")
    : h < 12
      ? t("Good morning", "早上好")
      : h < 18
        ? t("Good afternoon", "下午好")
        : t("Good evening", "晚上好");
  $("date").textContent = draft
    ? t("Preview · No tabs will close", "整理预览 · 不会关闭标签")
    : new Intl.DateTimeFormat(lang() === "zh" ? "zh-CN" : "en", {
        weekday: "long",
        month: "long",
        day: "numeric",
      }).format(now);
  $("finder").hidden = !!draft;
  $("search").placeholder =
    document.documentElement.clientWidth <= 830
      ? t("Search or view recent", "搜索或查看最近访问")
      : t("Search tabs or see recent pages", "搜索标签或查看最近访问");
  $("search").setAttribute("aria-label", $("search").placeholder);
  $("finder").querySelector("kbd").hidden = searching;
  const tools = $("tools"),
    bar = $("bar"),
    notice = $("notice"),
    content = $("content"),
    shelf = $("shelf");
  for (const area of [tools, bar, notice, content, shelf])
    area.replaceChildren();
  content.setAttribute("aria-busy", "false");
  content.className = layout;
  shelf.hidden = !!draft;
  if (draft) {
    tools.append(
      btn(t("Cancel", "取消"), null, discard),
      activeJob
        ? btn(t("Cancel AI", "取消 AI"), "close", () => activeJob.abort())
        : btn(t("Apply groups", "应用分组"), "check", applyPreview, "primary"),
    );
    if (draft.undo)
      tools.prepend(
        ib(t("Undo last edit", "撤销上一步"), "undo", () => {
          draft.next = draft.undo;
          draft.undo = null;
          render();
        }),
      );
    bar.append(
      el("h2", "", labels.mission),
      el(
        "small",
        "",
        count(tabs.length, "tab", "个标签") +
          " · " +
          t("Drag or click to move", "拖动或点击标签调整分组"),
      ),
      el("span", "rule"),
      btn(t("New mission", "新建任务"), "plus", () => chooseTabs(), "outline"),
      btn(t("Grouping options", "整理选项"), "ai", () => organizer()),
    );
    content.className = "grid previews";
    for (const [i, g] of groups.entries())
      content.append(card(g.name, g.tabs, g, i));
    if (free.length)
      content.append(
        card(t("Unassigned", "待整理"), free, { id: "free" }, groups.length),
      );
    if (!content.children.length) empty();
    return;
  }
  tools.append(
    activeJob
      ? btn(
          t("Cancel AI", "取消 AI"),
          "close",
          () => activeJob.abort(),
          "outline",
        )
      : btn(
          t("Organize", "智能整理"),
          "ai",
          async () => {
            await load();
            if (!draft) preview(localDraft(records, tabs, prefs, t));
          },
          "primary",
        ),
    ib(t("Settings", "设置"), "settings", settings),
  );
  shelf.append(
    btn(labels.book, "book", () => navigate("book"), "subtle"),
    el("small", "", String(lib.length)),
    ...lib.slice(0, 2).map((p) => {
      const b = btn(title(p), null, () => openLink(p.url), "pill");
      b.replaceChildren(favicon(p), el("span", "clip", title(p)));
      return b;
    }),
    btn(labels.spaces, "spaces", () => navigate("spaces"), "push"),
    el("small", "", String(spaces.length)),
  );
  if (prefs.legacy)
    shelf.append(
      btn(t("Check 2.0 data", "核对 2.0 数据"), "lock", settings, "danger"),
    );
  if (searching) {
    searchResults(groups);
    return;
  }
  const home = btn(labels.tabs, null, () => navigate("tabs"), "home");
  home.append(el("em", "qty", String(scoped.length)));
  if (view === "tabs") {
    if (picking) bar.append(selectionBar(visible));
    else {
      bar.append(
        home,
        folders(scopedGroups),
        el("span", "rule"),
        toolbar(visible),
      );
      if (group)
        notice.append(folderHeader(group, visible, groups.indexOf(group)));
    }
    if (layout === "list") recentList([...visible].sort(recent));
    else {
      const sites = [...bucket(visible, host)];
      if (order === "recent") for (const [, list] of sites) list.sort(recent);
      sites.sort(([a, x], [b, y]) =>
        order === "name"
          ? a.localeCompare(b)
          : order === "recent"
            ? recent(x[0], y[0])
            : y.length - x.length || a.localeCompare(b),
      );
      const columns = Math.min(
        sites.length,
        document.documentElement.clientWidth >= 1340
          ? 4
          : document.documentElement.clientWidth >= 930
            ? 3
            : document.documentElement.clientWidth >= 620
              ? 2
              : 1,
      );
      const stacks = Array.from({ length: columns }, () => ({
        node: el("div", "stack"),
        height: 0,
      }));
      for (const [site, list] of sites) {
        const stack = stacks.reduce((a, b) => (a.height <= b.height ? a : b));
        stack.node.append(card(site, list));
        stack.height +=
          2 + Math.min(expanded.has(site) ? Infinity : 6, list.length);
      }
      content.style.setProperty("--cols", columns || 1);
      content.append(...stacks.map((c) => c.node));
    }
  } else {
    bar.append(
      home,
      el("span", "divider"),
      el("h2", "", labels[view]),
      el("span", "rule"),
    );
    if (view === "spaces") {
      bar.append(
        btn(
          t("New workspace", "新建工作集"),
          "plus",
          () => saveSpace(tabs),
          "outline",
        ),
      );
      for (const s of spaces) content.append(spaceCard(s));
    } else {
      const archive = view === "archive";
      if (!archive)
        bar.append(btn(labels.archive, "archive", () => navigate("archive")));
      else if (saved.some((r) => r.completed))
        bar.append(
          btn(
            t("Clear archive", "清空归档"),
            "trash",
            () =>
              confirmBox(
                t("Clear archive?", "清空归档？"),
                t(
                  "This deletes all archived links.",
                  "将删除所有已归档的链接。",
                ),
                async () => {
                  for (const r of saved.filter((s) => s.completed))
                    await erase(r, prefs.sync);
                },
              ),
            "danger",
          ),
        );
      for (const s of saved.filter((s) => !!s.completed === archive))
        content.append(el("div", "card", savedRow(s)));
    }
  }
  if (!content.children.length) empty();
}

function empty() {
  const info = {
    tabs: t(
      "Open a website or change the filters to see tabs here.",
      "打开网页或更改筛选条件即可查看标签。",
    ),
    mission: t(
      "Open some pages, then organize them into tasks.",
      "打开网页后即可整理为任务。",
    ),
    spaces: t(
      "Save related tabs together and resume them later.",
      "将相关标签一起保存，下次继续。",
    ),
    book: t(
      "Use the bookmark button beside a tab to save it here.",
      "点击标签旁的书签按钮即可保存在这里。",
    ),
    archive: t(
      "Mark a saved page as read to move it here.",
      "将收藏页标记为已读后会显示在这里。",
    ),
  };
  $("content").append(
    el(
      "div",
      "empty",
      el("div", "stamp", icon(query ? "search" : view)),
      el(
        "h2",
        "",
        query
          ? t("No matches", "没有匹配结果")
          : view === "tabs" && !filter
            ? t("A fresh start", "从这里开始")
            : t("Nothing here yet", "这里还没有内容"),
      ),
      el(
        "p",
        "",
        query
          ? t(
              "Try a site name or part of a title.",
              "试着搜索网站名或部分标题。",
            )
          : info[view],
      ),
      !query && view !== "tabs"
        ? btn(
            t("See open tabs", "查看打开的标签"),
            "tabs",
            () => navigate("tabs"),
            "outline",
          )
        : null,
    ),
  );
}
function searchResults(groups) {
  const matching = new Set(
    groups
      .filter((g) => matches(g.name))
      .flatMap((g) => g.tabs.map((p) => p.id)),
  );
  const list = tabs
    .filter((p) => matches(p.title, p.url) || matching.has(p.id))
    .sort(recent);
  const bar = $("bar"),
    content = $("content");
  content.className = "results";
  if (picking) bar.append(selectionBar(list));
  else {
    bar.append(
      el(
        "h2",
        "",
        query
          ? t("Search results", "搜索结果")
          : t("Recently used", "最近访问"),
      ),
      el("em", "qty", String(list.length)),
      el("span", "rule"),
      el("small", "hint", t("↑ ↓ Choose   ↵ Switch", "↑ ↓ 选择　↵ 切换")),
    );
    if (list.length)
      bar.append(
        btn(t("Select", "多选"), "check", () => {
          picking = true;
          render();
        }),
      );
    bar.append(btn(t("Back to cards", "返回卡片"), "undo", leaveSearch));
  }
  if (list.length) recentList(list);
  if (query && !picking) {
    for (const g of groups.filter((g) => matches(g.name)))
      content.append(
        btn(
          g.name,
          "spaces",
          () => {
            task = null;
            view = "tabs";
            scope = "all";
            changeTask(g.id);
          },
          "outline",
        ),
      );
    for (const id of ["book", "archive"]) {
      const rows = saved.filter(
        (p) => !!p.completed === (id === "archive") && matches(p.title, p.url),
      );
      if (rows.length)
        content.append(
          el(
            "section",
            "card",
            el("h3", "group-head", names()[id]),
            ...rows.map(savedRow),
          ),
        );
    }
    for (const s of spaces.filter((s) =>
      matches(s.name, s.note, ...s.pages.map((p) => p.title + " " + p.url)),
    ))
      content.append(spaceCard(s));
  }
  if (!content.children.length) empty();
  markCursor();
}
function markCursor() {
  const rows = [...$("content").querySelectorAll(".jump")];
  if (cursor >= rows.length) cursor = 0;
  rows.forEach((r, i) =>
    r.closest(".row")?.classList.toggle("highlight", cursor === i && !picking),
  );
}
function recentList(rows) {
  if (!rows.length) return;
  const mid = Math.ceil(rows.length / 2);
  $("content").append(
    el(
      "div",
      "recent",
      ...[rows.slice(0, mid), rows.slice(mid)].map((list) =>
        el("div", "", ...list.map((p) => tabRow(p, "time"))),
      ),
    ),
  );
}
function card(name, list, g, i = 0) {
  const real = g && g.id !== "free",
    key = g?.id || name;
  const box = el("section", "card");
  const label = el("h3", "clip", g ? name : siteLabel(name));
  label.title = name;
  const duplicateRows = copies(list, current).flat();
  const head = el("div", "group-head");
  if (g) {
    folderColor(box, i);
    box.classList.add("folder");
    head.append(
      el(
        "div",
        "caption",
        label,
        el(
          "small",
          "",
          count(list.length, "tab", "个标签") +
            " · " +
            count(bucket(list, host).size, "site", "个网站"),
        ),
      ),
      illustration(i),
    );
    if (real) {
      head.append(
        ib(t("Actions for ", "更多操作 ") + name, "more", () =>
          groupMenu(name, list, g),
        ),
      );
      dropTarget(box, g);
    }
  } else {
    head.append(
      favicon(list[0]),
      label,
      el("em", "qty", String(list.length)),
      el("span", "push"),
    );
    if (duplicateRows.length) {
      box.classList.add("duplicates");
      const reviewBtn = btn(
        t("Review", "核对重复项"),
        "duplicate",
        () => review(duplicateRows, true),
        "flag",
      );
      reviewBtn.lastChild.textContent = t("Duplicate", "重复");
      head.append(reviewBtn);
    }
    head.append(
      ib(t("Actions for ", "更多操作 ") + name, "more", () =>
        groupMenu(name, list),
      ),
    );
  }
  box.append(head);
  const limit = expanded.has(key) || draft ? list.length : 6;
  for (const p of list.slice(0, limit))
    box.append(tabRow(p, duplicateRows.includes(p) ? "window" : ""));
  if (list.length > limit)
    box.append(
      btn(
        t(
          "Show " + (list.length - limit) + " more",
          "再显示 " + (list.length - limit) + " 项",
        ),
        "plus",
        () => {
          expanded.add(key);
          render();
        },
        "expand",
      ),
    );
  if (real)
    box.append(
      btn(
        g.locked ? t("Unlock", "解除锁定") : t("Lock mission", "锁定任务"),
        g.locked ? "check" : "lock",
        () =>
          edit(
            working().map((r) =>
              r.id === g.id ? { ...r, locked: !r.locked } : r,
            ),
          ),
        "expand",
      ),
    );
  return box;
}
function age(p) {
  if (!p.lastAccessed) return windowName(p.windowId);
  const m = Math.max(0, Math.floor((Date.now() - p.lastAccessed) / 60000));
  if (m < 1) return t("Just now", "刚刚");
  const unit = m < 60 ? "minute" : m < 1440 ? "hour" : "day";
  return new Intl.RelativeTimeFormat(lang(), { style: "short" }).format(
    -Math.floor(m / (m < 60 ? 1 : m < 1440 ? 60 : 1440)),
    unit,
  );
}
function tabRow(p, details) {
  const row = el("div", "row");
  const jump = btn(
    title(p),
    null,
    async () => {
      if (draft) return moveTo([p]);
      if (picking) {
        row.querySelector("input").click();
        return;
      }
      await focus(p);
      if (searching) leaveSearch();
    },
    "jump",
  );
  jump.title = title(p) + " · " + host(p) + " · " + windowName(p.windowId);
  jump.replaceChildren(favicon(p), el("span", "clip", title(p)));
  if (p.pinned || p.audible) jump.append(icon(p.pinned ? "pin" : "sound"));
  if (details && !draft)
    jump.append(
      el("small", "push", details === "time" ? age(p) : windowName(p.windowId)),
    );
  if (picking) {
    const choice = input("", "checkbox");
    choice.dataset.instance = String(p.id);
    choice.checked = selected.has(p.id);
    choice.setAttribute("aria-label", t("Select ", "选择 ") + title(p));
    choice.onchange = () => {
      choice.checked ? selected.set(p.id, p) : selected.delete(p.id);
      render();
      document
        .querySelector('[data-instance="' + p.id + '"]')
        ?.focus({ preventScroll: true });
    };
    row.classList.toggle("highlight", choice.checked);
    row.append(choice, jump);
    return row;
  }
  row.append(jump);
  if (draft) {
    if (
      !draft.base.some((r) =>
        r.pages.some((page) => page.tabId === p.id && page.url === p.url),
      )
    )
      jump.append(el("small", "fresh", t("New", "新")));
    row.append(ib(t("Move to mission", "移至任务"), "move", () => moveTo([p])));
  } else {
    const existing = saved.find((s) => s.url === p.url && !s.completed);
    const bookmark = ib(
      (existing
        ? t("Saved · ", "已保存 · ")
        : t("Save for later · ", "仅保存 · ")) + title(p),
      "book",
      () => (existing ? navigate("book") : saveOne(p, false)),
      existing ? "saved" : "",
    );
    const tools = el(
      "div",
      "row-actions",
      bookmark,
      ib(t("Tab options · ", "标签操作 · ") + title(p), "more", () =>
        tabMenu(p),
      ),
    );
    if (!protectedTab(p))
      tools.append(
        ib(
          t("Close · ", "关闭 · ") + title(p),
          "close",
          () => removePages([p]),
          "danger",
        ),
      );
    row.append(tools);
  }
  if (!searching) {
    row.draggable = true;
    row.ondragstart = (e) => {
      dragged = p;
      e.dataTransfer.setData("text/plain", String(p.id));
    };
    row.ondragend = () => {
      dragged = null;
    };
  }
  return row;
}

function savedRow(s) {
  const link = btn(title(s), null, () => openLink(s.url), "jump");
  link.append(el("small", "", host(s)));
  link.title = s.url;
  return el(
    "div",
    "row",
    favicon(s),
    link,
    ib(
      s.completed ? t("Mark unread", "恢复未读") : t("Mark read", "标为已读"),
      s.completed ? "undo" : "check",
      async () => {
        if (!(await writeItem({ ...s, completed: !s.completed }, prefs.sync)))
          toast(
            t("Updated locally. Sync pending.", "已在本机更新，等待同步。"),
          );
        await load();
      },
    ),
    ib(t("Delete", "删除"), "trash", () =>
      confirmBox(t("Delete saved page?", "删除收藏？"), title(s), () =>
        erase(s, prefs.sync),
      ),
    ),
  );
}
async function openLink(url) {
  if (!web(url)) throw Error("invalid");
  const found = tabs.find((t) => t.url === url);
  if (found) await focus(found);
  else await chrome.tabs.create({ url });
}
async function saveOne(p, close) {
  const { synced } = await savePage(p, prefs.sync);
  dialog.close();
  if (close && synced) return removePages([p]);
  toast(
    synced
      ? t("Saved for later", "已保存至稍后阅读")
      : t(
          "Saved locally. Sync pending, tab kept open.",
          "已在本机保存，等待同步，原标签已保留。",
        ),
  );
  await load();
}
function tabMenu(p) {
  modal(
    title(p),
    el("p", "muted", host(p) + " · " + windowName(p.windowId)),
    el(
      "div",
      "menu",
      btn(t("Move to mission", "移至任务"), "move", () => moveTo([p])),
      btn(t("Save for later", "仅保存"), "book", () => saveOne(p, false)),
      !protectedTab(p)
        ? btn(t("Save and close", "保存并关闭"), "archive", () =>
            saveOne(p, true),
          )
        : el("p", "muted", t("Protected tab", "已保护标签")),
    ),
  );
}
function reviewBoards(snapshot) {
  confirmBox(
    t("Close extra TabFlow pages?", "关闭多余的 TabFlow 页面？"),
    t(
      "Only inactive TabFlow pages in this window will close. Unsaved settings may be lost.",
      "仅关闭本窗口后台的 TabFlow 页面，未保存的设置可能丢失。",
    ),
    async () => {
      const self = await chrome.tabs.getCurrent();
      for (const old of snapshot) {
        const p = await chrome.tabs.get(old.id).catch(() => null);
        if (
          p &&
          p.id !== self.id &&
          !p.active &&
          !protectedTab(p) &&
          p.windowId === self.windowId &&
          p.url === chrome.runtime.getURL("index.html")
        )
          await chrome.tabs.remove(p.id);
      }
    },
  );
}
async function setLayout(value) {
  await serial(async () => {
    const { prefs: latest } = await local.get("prefs");
    await local.set({ prefs: { ...latest, layout: value } });
  });
  layout = value;
  dialog.close();
  clearSelection();
}
async function saveMany(rows, close = false) {
  let ok = true;
  const urls = new Set(saved.filter((s) => !s.completed).map((s) => s.url));
  for (const p of rows) {
    if (urls.has(p.url)) continue;
    const { synced } = await savePage(p, prefs.sync);
    if (!synced) ok = false;
    urls.add(p.url);
  }
  if (close && ok) return removePages(rows);
  toast(
    ok
      ? t("Saved for later", "已保存至稍后阅读")
      : t(
          "Saved locally. Sync pending, tabs kept open.",
          "已保存到本地，等待同步，标签保留。",
        ),
  );
  clearSelection();
  await load();
}
function listActions(list) {
  const apply = (key, v) => {
    if (key === "order") order = v;
    else filter = v;
    dialog.close();
    clearSelection();
  };
  const menu = el(
    "div",
    "menu",
    field(
      t("Order", "排序"),
      select(
        t("Order", "排序"),
        [
          ["size", t("Most tabs", "数量优先")],
          ["recent", t("Recent", "最近使用")],
          ["name", t("Site A–Z", "域名排序")],
        ],
        order,
        (v) => apply("order", v),
      ),
    ),
    field(
      t("Filter", "筛选"),
      select(
        t("Filter", "筛选"),
        [
          ["", t("All tabs", "全部标签")],
          ["dupes", t("Duplicates", "重复标签")],
          ["pinned", t("Pinned", "已固定")],
        ],
        filter,
        (v) => apply("filter", v),
      ),
    ),
    btn(
      layout === "grid"
        ? t("Recent list", "最近访问列表")
        : t("Website cards", "网站卡片"),
      layout === "grid" ? "list" : "grid",
      () => setLayout(layout === "grid" ? "list" : "grid"),
    ),
    btn(t("New mission", "新建任务"), "plus", () => chooseTabs(list)),
    btn(t("Grouping options", "整理选项"), "ai", () => organizer()),
    btn(t("Save workspace", "保存工作集"), "spaces", () => saveSpace(list)),
  );
  if (extraBoards.length)
    menu.append(
      btn(
        t("Review extra TabFlow pages", "核对多余的 TabFlow 页面"),
        "tabs",
        () => reviewBoards(extraBoards),
      ),
    );
  const dupes = copies(list, current).flat();
  if (dupes.length)
    menu.append(
      btn(t("Review duplicates", "核对重复项"), "duplicate", () =>
        review(dupes, true),
      ),
    );
  if (list.length)
    menu.append(
      btn(
        t("Review & close all visible", "核对并关闭当前显示的标签"),
        "close",
        () => review(list),
        "danger",
      ),
    );
  modal(t("Visible tabs", "当前显示的标签"), menu);
}

function groupMenu(name, list, g) {
  if (draft) {
    const base = working();
    return modal(
      name,
      el(
        "div",
        "menu",
        btn(t("Rename", "重命名"), "edit", () =>
          ask(t("Rename mission", "重命名任务"), name, (n) =>
            edit(
              base.map((r) =>
                r.id === g.id ? { ...r, name: n, locked: true } : r,
              ),
              base,
            ),
          ),
        ),
        btn(t("Move or merge", "移动或合并"), "move", () => moveTo(list)),
        btn(t("Split manually", "手动拆分"), "plus", () => chooseTabs(list)),
        btn(
          t("Dissolve mission · keep tabs", "解散任务并保留标签"),
          "trash",
          async () => {
            await edit(
              base.filter((r) => r.id !== g.id),
              base,
            );
            dialog.close();
          },
          "danger",
        ),
      ),
    );
  }

  const base = working();
  const opts = el(
    "div",
    "menu",
    btn(t("Save as workspace", "保存为工作集"), "spaces", () =>
      saveSpace(list, name),
    ),
    btn(t("Move or merge", "移动或合并"), "move", () => moveTo(list)),
    btn(t("Show by window", "按窗口查看"), "tabs", () => byWindow(name, list)),
  );
  if (g)
    opts.prepend(
      btn(t("Rename", "重命名"), "edit", () =>
        ask(t("Rename mission", "重命名任务"), name, (n) =>
          edit(
            base.map((r) =>
              r.id === g.id ? { ...r, name: n, locked: true } : r,
            ),
            base,
          ),
        ),
      ),
      btn(
        g.locked ? t("Unlock", "解除锁定") : t("Lock mission", "锁定任务"),
        "lock",
        async () => {
          await edit(
            base.map((r) => (r.id === g.id ? { ...r, locked: !r.locked } : r)),
            base,
          );
          dialog.close();
        },
      ),
      btn(t("Split manually", "手动拆分"), "plus", () => chooseTabs(list)),
      btn(t("Re-group with AI", "用 AI 拆分"), "ai", () => organizer(g)),
    );
  const targets = list.filter(
    (p) => p.windowId === current && !protectedTab(p) && p.groupId === -1,
  );
  if (targets.length)
    opts.append(
      btn(t("Create Chrome group", "创建 Chrome 原生组"), "tabs", () =>
        confirmBox(
          name,
          t(
            "Group " +
              targets.length +
              " ungrouped, unprotected tabs in this window. This may move tabs together.",
            "将当前窗口 " +
              targets.length +
              " 个未分组、未保护标签移到同一原生组。",
          ),
          async () => {
            const id = await applyGroup(targets, current, name);
            toast(
              t("Chrome group created", "已创建原生组"),
              btn(t("Ungroup", "取消分组"), "undo", async () => {
                const ids = (await chrome.tabs.query({ groupId: id }))
                  .filter((p) => targets.some((s) => same(p, s)))
                  .map((p) => p.id);
                if (ids.length) await chrome.tabs.ungroup(ids);
                $("toast").hidden = true;
              }),
            );
          },
        ),
      ),
    );
  if (g)
    opts.append(
      btn(
        t("Dissolve mission · keep tabs", "解散任务并保留标签"),
        "trash",
        async () => {
          await edit(
            base.filter((r) => r.id !== g.id),
            base,
          );
          dialog.close();
        },
        "danger",
      ),
    );
  opts.append(
    btn(
      t("Review & close", "核对并关闭"),
      "close",
      () => review(list),
      "danger",
    ),
  );
  modal(name, opts);
}
function byWindow(name, list) {
  const body = el("div", "scroll");
  for (const [id, rows] of bucket(list, (p) => p.windowId))
    body.append(
      el("h3", "", windowName(id)),
      ...rows.map((p) =>
        btn(
          title(p),
          "arrow",
          async () => {
            dialog.close();
            await focus(p);
          },
          "jump",
        ),
      ),
      btn(
        t("Review this window", "核对此窗口"),
        "tabs",
        () => review(rows),
        "outline",
      ),
    );
  modal(name, body);
}
function chooseTabs(list = tabs) {
  const body = el("div", "scroll"),
    chosen = new Set();
  for (const p of list) {
    const [line, c] = check(title(p) + " · " + windowName(p.windowId));
    c.onchange = () => (c.checked ? chosen.add(p.id) : chosen.delete(p.id));
    body.append(line);
  }
  modal(
    t("Choose tabs", "选择标签"),
    body,
    actions(
      btn(
        t("Continue", "继续"),
        "right",
        () => {
          if (chosen.size) moveTo(list.filter((p) => chosen.has(p.id)));
          else throw Error("changed");
        },
        "primary",
      ),
    ),
  );
}
function moveTo(rows) {
  const base = working();
  function perform(id, name) {
    if (
      !rows.every((r) =>
        same(
          tabs.find((p) => p.id === r.id),
          r,
        ),
      )
    )
      throw Error("changed");
    return edit(
      move(
        base,
        tabs,
        rows.map((p) => p.id),
        id,
        name,
      ),
      base,
    );
  }
  modal(
    t("Move to mission", "移至任务"),
    el(
      "p",
      "muted",
      t(
        "Manual changes lock the destination against automatic regrouping.",
        "手动更改会锁定目标任务，防止自动重分。",
      ),
    ),
    el(
      "div",
      "menu",
      btn(
        t("New mission", "新建任务"),
        "plus",
        () =>
          ask(t("New mission", "新建任务"), "", (name) => perform(null, name)),
        "outline",
      ),
      ...reconcile(base, tabs).groups.map((g) =>
        btn(g.name, "mission", async () => {
          await perform(g.id);
          dialog.close();
        }),
      ),
    ),
  );
}
function review(rows, dedupe = false, saving = false) {
  const body = el("div", "scroll"),
    picks = new Set();
  const groups = dedupe ? copies(rows, current) : [rows];
  const submit = btn(
    t("Close selected", "关闭选中项"),
    "close",
    async () => {
      const picked = rows.filter((p) => picks.has(p.id));
      if (dedupe) {
        const live = await chrome.tabs.query({});
        for (const group of groups)
          if (
            group.some((p) => picks.has(p.id)) &&
            !group.some(
              (p) =>
                !picks.has(p.id) &&
                same(
                  live.find((l) => l.id === p.id),
                  p,
                ),
            )
          )
            throw Error("changed");
      }
      dialog.close();
      if (saving) await saveMany(picked, true);
      else await removePages(picked);
    },
    "primary",
  );
  function updateLabel() {
    submit.disabled = picks.size === 0;
    submit.lastChild.textContent = saving
      ? t("Save and close ", "保存并关闭 ") + picks.size
      : t(
          "Close " + picks.size + " selected",
          "关闭选中的 " + picks.size + " 项",
        );
    submit.setAttribute("aria-label", submit.lastChild.textContent);
    submit.title = submit.lastChild.textContent;
  }
  for (const list of groups) {
    if (dedupe) body.append(el("p", "muted", list[0].url));
    list.forEach((p, i) => {
      const blocked = protectedTab(p);
      const [line, box] = check(
        el(
          "span",
          "",
          title(p),
          el(
            "small",
            "",
            " · " +
              host(p) +
              " · " +
              windowName(p.windowId) +
              (blocked ? t(" · Protected", " · 已保护") : ""),
          ),
        ),
        !blocked && (!dedupe || i !== 0),
      );
      box.disabled = blocked;
      if (box.checked) picks.add(p.id);
      box.onchange = () => {
        if (
          box.checked &&
          dedupe &&
          list.every((q) => q.id === p.id || picks.has(q.id))
        )
          box.checked = false;
        box.checked ? picks.add(p.id) : picks.delete(p.id);
        updateLabel();
      };
      body.append(line);
    });
  }
  updateLabel();
  modal(
    dedupe
      ? t("Keep at least one copy", "每组至少保留一份")
      : t("Review before closing", "关闭前核对"),
    el(
      "p",
      "muted",
      t(
        "Pinned, playing and navigating tabs are protected. Undo reopens URLs only. Unsaved form changes may be lost.",
        "固定、发声及跳转中的标签受保护。撤销仅重新打开网址，未保存的表单可能丢失。",
      ),
    ),
    body,
    actions(submit),
  );
}
async function removePages(rows) {
  const { closed, skipped } = await closeExact(rows);
  selected.clear();
  picking = false;
  const pages = closed.map(snapshot);
  const undo = btn(t("Reopen", "重新打开"), "undo", async () => {
    const result = await restore(pages, current, chrome, true);
    toast(
      t("Reopened ", "已重新打开 ") +
        result.opened +
        (result.failed.length ? t(" · Some failed", " · 部分失败") : ""),
    );
    await load();
  });
  toast(
    t("Closed ", "已关闭 ") +
      closed.length +
      (skipped.length ? t(" · Skipped ", " · 跳过 ") + skipped.length : ""),
    pages.length ? undo : null,
  );
  await load();
}
function workspaces() {
  return workspaceUI({
    t,
    tabs,
    current,
    spaces,
    title,
    count,
    ask,
    update,
    btn,
    ib,
    dialog,
    modal,
    actions,
    openLink,
    confirmBox,
    toast,
    review,
    navigate,
  });
}
function saveSpace(rows, name) {
  return workspaces().saveSpace(rows, name);
}
function spaceCard(s) {
  return workspaces().spaceCard(s);
}
function settings() {
  return showSettings({
    prefs,
    tabs,
    spaces,
    saved,
    lang,
    t,
    count,
    btn,
    modal,
    actions,
    toast,
    dialog,
    confirmBox,
    load,
    update,
    cancelJob: () => activeJob?.abort(),
  });
}
async function organizer(single = null) {
  if (activeJob) return;
  await load();
  const source = tabs,
    origin = draft,
    previous = draft?.next;
  showOrganizer(single, {
    records,
    tabs,
    prefs,
    t,
    lang,
    btn,
    modal,
    dialog,
    toast,
    edit: (next, base) => {
      if (draft !== origin || draft?.next !== previous) throw Error("changed");
      if (draft) {
        if (JSON.stringify(draft.base) !== JSON.stringify(base))
          throw Error("changed");
        draft.undo = draft.next;
        draft.next = next;
        draft.source = source;
        render();
      } else preview(next, base, source);
    },
    settings,
    render,
    job: () => activeJob,
    setJob: (job) => (activeJob = job),
    latestPrefs: () => prefs,
  });
}
async function start() {
  dialog.addEventListener("close", () => {
    if (!dialog.open) dialog.replaceChildren();
  });
  await migrate();
  if ((await local.get("prefs")).prefs?.sync) await syncLibrary();
  $("finder").prepend(icon("search"));
  const search = $("search");
  search.onfocus = () => {
    if (!searching && !draft) {
      searching = true;
      cursor = 0;
      clearSelection();
    }
  };
  search.oninput = () => {
    searching = true;
    cursor = 0;
    query = search.value.trim().toLowerCase();
    clearSelection();
  };
  document.addEventListener("keydown", (e) => {
    if (dialog.open || e.isComposing) return;
    if (e.key === "Escape") {
      if (picking) clearSelection();
      else if (draft) discard();
      else if (searching) leaveSearch();
      else navigate("tabs");
      return;
    }
    if (draft) return;
    if (
      (e.key === "/" && e.target !== search) ||
      ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")
    ) {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if (!searching || picking || e.target !== search) return;
    const rows = [...$("content").querySelectorAll(".jump")];
    if (!rows.length) return;
    if (e.key === "Enter") {
      e.preventDefault();
      rows[cursor].click();
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      cursor =
        (cursor + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      markCursor();
      rows[cursor].scrollIntoView?.({ block: "nearest" });
    }
  });
  document.defaultView.addEventListener("resize", render);
  await load();
  for (const event of [
    "onCreated",
    "onRemoved",
    "onAttached",
    "onDetached",
    "onMoved",
    "onActivated",
    "onReplaced",
  ])
    chrome.tabs[event].addListener(schedule);
  chrome.tabs.onUpdated.addListener((_, change) => {
    if (
      ["url", "title", "pinned", "audible", "groupId", "status"].some(
        (k) => k in change,
      )
    )
      schedule();
  });
  chrome.storage.onChanged.addListener(async (changes, area) => {
    try {
      if (area === "local") schedule();
      if (
        area === "sync" &&
        prefs.sync &&
        Object.keys(changes).some((k) => k.startsWith("read:"))
      ) {
        await syncLibrary();
        schedule();
      }
    } catch {
      failRead();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) schedule();
  });
  theme.addEventListener("change", render);
}
start().catch(failRead);
