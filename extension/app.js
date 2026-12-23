import { $, el, icon, tile, input, select, field, check } from "./ui.js";
import {
  eligible,
  protectedTab,
  host,
  bucket,
  closeExact,
  focus,
  copies,
  missing,
  restore,
  applyGroup,
  snapshot,
  same,
  web,
} from "./tabs.js";
import {
  uid,
  migrate,
  serial,
  library,
  writeItem,
  savePage,
  erase,
  syncLibrary,
  readBackup,
} from "./store.js";
import {
  reconcile,
  mission,
  combine,
  move,
  plan,
  parseRules,
  ruleFor,
} from "./missions.js";
import {
  presets,
  endpoint,
  excluded,
  payload,
  request,
  organize,
} from "./ai.js";

const { local, session, sync } = chrome.storage;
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
async function edit(next, base = records) {
  await update("records", base, next);
  if (view !== "mission") navigate("mission");
  else clearSelection();
  toast(
    t("Missions updated", "已更新任务"),
    btn(t("Undo", "撤销"), "undo", async () => {
      await update("records", next, base);
      $("toast").hidden = true;
    }),
  );
}
function clearSelection() {
  selected.clear();
  picking = false;
  render();
}
function navigate(to, mode = "") {
  view = to;
  filter = mode;
  query = "";
  $("search").value = "";
  scope = "all";
  expanded.clear();
  clearSelection();
}
function render() {
  document.documentElement.lang = lang() === "zh" ? "zh-CN" : "en";
  document.documentElement.dataset.theme =
    prefs.theme === "system" || !prefs.theme
      ? theme.matches
        ? "dark"
        : "light"
      : prefs.theme;
  const labels = names(),
    { groups, free } = reconcile(records, tabs);
  const stats = {
    tabs: tabs.length,
    mission: groups.length,
    spaces: spaces.length,
    book: saved.filter((r) => !r.completed).length,
    archive: saved.filter((r) => r.completed).length,
  };
  $("search").placeholder = t(
    "Search tabs, missions and saved pages",
    "搜索标签、任务和收藏页面",
  );
  $("search").setAttribute("aria-label", $("search").placeholder);
  $("nav").replaceChildren(
    ...Object.entries(labels).map(([id, name]) => {
      const b = btn(
        name,
        id,
        () => navigate(id),
        !query && id === view ? "active" : "",
      );
      b.append(el("small", "", String(stats[id])));
      if (!query && view === id) b.setAttribute("aria-current", "page");
      return b;
    }),
  );
  $("rail").replaceChildren(
    btn(t("New workspace", "新建工作集"), "plus", () =>
      saveSpace(tabs.filter((t) => t.windowId === current)),
    ),
    el("p", "muted", t("TabFlow 3.0 · Local first", "TabFlow 3.0 · 本地优先")),
  );
  $("tools").replaceChildren(
    activeJob
      ? btn(
          t("Cancel AI", "取消 AI"),
          "close",
          () => activeJob.abort(),
          "outline",
        )
      : btn(t("Organize", "整理标签"), "ai", () => organizer(), "primary"),
    ib(t("Settings", "设置"), "settings", settings),
  );
  const scoped =
    scope === "all" ? tabs : tabs.filter((t) => String(t.windowId) === scope);
  const dupes = copies(scoped, current),
    extra = dupes.reduce((n, g) => n + g.length - 1, 0);
  const visible =
    filter === "dupes"
      ? dupes.flat()
      : filter === "pinned"
        ? scoped.filter((t) => t.pinned)
        : scoped;
  const date = new Intl.DateTimeFormat(lang() === "zh" ? "zh-CN" : "en", {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date());
  const subtitle = {
    tabs:
      count(visible.length, "tab", "个标签") +
      " · " +
      count(new Set(visible.map((t) => t.windowId)).size, "window", "个窗口"),
    mission:
      count(groups.length, "mission", "项任务") +
      " · " +
      t(free.length + " unassigned", free.length + " 个待整理"),
    spaces: t(
      "Resume a set of pages without opening duplicates.",
      "继续之前的工作，仅补开缺少的页面。",
    ),
    book: t("Pages you set aside for later.", "留给以后阅读的页面。"),
    archive: t("Pages marked as read.", "已完成阅读的页面。"),
  };
  $("intro").replaceChildren(
    el("div", "eyebrow", date),
    el("h1", "", query ? t("Search results", "搜索结果") : labels[view]),
    el(
      "p",
      "",
      query
        ? t("Across all windows and collections", "所有窗口与收藏")
        : subtitle[view],
    ),
  );
  const bar = $("bar"),
    notice = $("notice"),
    content = $("content");
  bar.replaceChildren();
  notice.replaceChildren();
  content.replaceChildren();
  content.setAttribute("aria-busy", "false");
  content.className = query ? "list" : layout;
  if (query) {
    searchResults();
    return;
  }
  if (view === "tabs") {
    if (extraBoards.length)
      notice.append(
        el(
          "div",
          "banner flex",
          icon("tabs"),
          el(
            "strong",
            "",
            t(
              "Other TabFlow pages in this window",
              "该窗口中的其他 TabFlow 页面",
            ) +
              " · " +
              extraBoards.length,
          ),
          btn(
            t("Review", "核对"),
            "right",
            () => reviewBoards(extraBoards),
            "outline",
          ),
        ),
      );
    bar.append(
      select(
        t("Window", "窗口"),
        [
          ["all", t("All windows", "所有窗口")],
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
      select(
        t("Filter", "筛选"),
        [
          ["", t("All tabs", "全部标签")],
          ["dupes", t("Duplicates", "重复标签")],
          ["pinned", t("Pinned", "已固定")],
        ],
        filter,
        (v) => {
          filter = v;
          clearSelection();
        },
      ),
      select(
        t("Order", "排序"),
        [
          ["size", t("Most tabs", "数量优先")],
          ["recent", t("Recent", "最近使用")],
          ["name", t("Site A–Z", "域名排序")],
        ],
        order,
        (v) => {
          order = v;
          render();
        },
      ),
    );
    if (extra && filter !== "pinned")
      notice.append(
        el(
          "div",
          "banner flex",
          icon("duplicate"),
          el(
            "strong",
            "",
            t(
              extra +
                " extra " +
                (extra === 1 ? "copy" : "copies") +
                " across " +
                dupes.length +
                (dupes.length === 1 ? " URL" : " URLs"),
              extra + " 个重复标签，涉及 " + dupes.length + " 个网址",
            ),
          ),
          btn(
            t("Review", "核对重复项"),
            "right",
            () => review(dupes.flat(), true),
            "outline",
          ),
        ),
      );
  }
  if (["tabs", "mission"].includes(view)) {
    if (tabs.length)
      bar.append(
        btn(
          picking ? t("Done", "完成") : t("Select", "多选"),
          "check",
          () => {
            picking ? clearSelection() : ((picking = true), render());
          },
          "push " + (picking ? "done" : "outline"),
        ),
      );
    if (view === "tabs" && visible.length)
      bar.append(
        ib(
          t("More actions", "更多操作"),
          "more",
          () => listActions(visible),
          "outline",
        ),
      );
    if (view === "mission")
      bar.append(
        btn(
          t("New mission", "新建任务"),
          "plus",
          () => chooseTabs(),
          "outline",
        ),
      );
  } else if (view === "spaces")
    bar.append(
      btn(
        t("New workspace", "新建工作集"),
        "plus",
        () => saveSpace(tabs),
        "outline",
      ),
    );
  else if (view === "archive" && stats.archive)
    bar.append(
      btn(
        t("Clear archive", "清空归档"),
        "trash",
        () =>
          confirmBox(
            t("Clear archive?", "清空归档？"),
            t("This deletes all archived links.", "将删除所有已归档的链接。"),
            async () => {
              for (const r of saved.filter((s) => s.completed))
                await erase(r, prefs.sync);
            },
          ),
        "outline danger",
      ),
    );
  bar.append(
    el(
      "div",
      "pair" + (!["tabs", "mission"].includes(view) ? " push" : ""),
      ...["grid", "list"].map((id) =>
        ib(
          id === "grid" ? t("Grid", "网格") : t("List", "列表"),
          id,
          async () => {
            layout = id;
            render();
            await local.set({ prefs: { ...prefs, layout } });
          },
          layout === id ? "active" : "",
        ),
      ),
    ),
  );
  if (picking)
    notice.prepend(
      el(
        "div",
        "banner flex",
        el(
          "strong",
          "",
          t(selected.size + " selected", "已选 " + selected.size + " 项"),
        ),
        btn(t("Select all", "全选"), null, () => {
          (view === "tabs" ? visible : tabs).forEach((t) =>
            selected.set(t.id, t),
          );
          render();
        }),
        ...(selected.size
          ? [
              btn(t("Move", "移动"), "move", () =>
                moveTo([...selected.values()]),
              ),
              btn(t("Save set", "保存工作集"), "spaces", () =>
                saveSpace([...selected.values()]),
              ),
              btn(
                t("Close", "关闭"),
                "close",
                () => review([...selected.values()]),
                "danger",
              ),
            ]
          : []),
      ),
    );
  if (view === "tabs") {
    const bySite = [...bucket(visible, host)];
    if (order === "recent")
      for (const [, list] of bySite)
        list.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    bySite.sort(([a, x], [b, y]) =>
      order === "name"
        ? a.localeCompare(b)
        : order === "recent"
          ? (y[0].lastAccessed || 0) - (x[0].lastAccessed || 0)
          : y.length - x.length || a.localeCompare(b),
    );
    for (const [site, list] of bySite) content.append(card(site, list));
  } else if (view === "mission") {
    for (const g of groups) content.append(card(g.name, g.tabs, g));
    if (free.length)
      content.append(card(t("Unassigned", "待整理"), free, { id: "free" }));
  } else if (view === "spaces") {
    for (const s of spaces) content.append(spaceCard(s));
  } else
    for (const s of saved.filter((s) => !!s.completed === (view === "archive")))
      content.append(el("div", "card", savedRow(s)));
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
function searchResults() {
  const { groups } = reconcile(records, tabs);
  const matching = new Set(
    groups
      .filter((g) => matches(g.name))
      .flatMap((g) => g.tabs.map((t) => t.id)),
  );
  const results = tabs.filter(
    (t) => matches(t.title, t.url) || matching.has(t.id),
  );
  const add = (name, rows) => {
    if (rows.length)
      $("content").append(
        el(
          "div",
          "card",
          el(
            "div",
            "group-head",
            el("h3", "", name),
            el("small", "", String(rows.length)),
          ),
          ...rows,
        ),
      );
  };
  add(
    names().tabs,
    results.map((p) => tabRow(p, true)),
  );
  for (const id of ["book", "archive"])
    add(
      names()[id],
      saved
        .filter(
          (s) =>
            !!s.completed === (id === "archive") && matches(s.title, s.url),
        )
        .map(savedRow),
    );
  for (const s of spaces.filter((s) =>
    matches(s.name, s.note, ...s.pages.map((p) => p.title + " " + p.url)),
  ))
    $("content").append(spaceCard(s));
  if (!$("content").children.length) empty();
}
function card(name, list, g) {
  const real = g && g.id !== "free";
  const key = g?.id || name;
  const box = el("section", "card");
  const label = el("h3", "", name);
  const n = new Set(list.map((t) => t.windowId)).size;
  const desc =
    count(list.length, "tab", "个标签") +
    (n > 1 ? " · " + count(n, "window", "个窗口") : "");
  box.append(
    el(
      "div",
      "group-head",
      g ? el("span", "tile", icon(g.locked ? "lock" : "mission")) : tile(name),
      el("div", "", label, el("small", "", desc)),
      ib(
        t("Actions for ", "更多操作 ") + name,
        "more",
        () => groupMenu(name, list, real ? g : null),
        "push",
      ),
    ),
  );
  const limit = expanded.has(key) ? list.length : layout === "list" ? 12 : 6;
  for (const p of list.slice(0, limit))
    box.append(tabRow(p, g ? true : n > 1 ? "window" : false));
  const foot = el("div", "foot");
  if (list.length > limit)
    foot.append(
      btn(
        t(
          "Show " + (list.length - limit) + " more",
          "再显示 " + (list.length - limit) + " 项",
        ),
        null,
        () => {
          expanded.add(key);
          render();
        },
        "subtle",
      ),
    );
  else
    foot.append(
      btn(
        t("Save set", "保存工作集"),
        "spaces",
        () => saveSpace(list, name),
        "subtle",
      ),
    );
  foot.append(
    btn(t("Review & close", "核对并关闭"), null, () => review(list), "muted"),
  );
  box.append(foot);
  if (real) {
    box.ondragover = (e) => {
      if (dragged) {
        e.preventDefault();
        box.classList.add("over");
      }
    };
    box.ondragleave = () => box.classList.remove("over");
    box.ondrop = (e) => {
      e.preventDefault();
      box.classList.remove("over");
      if (dragged) edit(move(records, tabs, [dragged.id], g.id)).catch(fail);
      dragged = null;
    };
  }
  return box;
}
function tabRow(p, details) {
  const jump = btn(title(p), null, () => focus(p), "jump");
  jump.title = title(p) + " · " + host(p) + " · " + windowName(p.windowId);
  if (details)
    jump.append(
      el(
        "small",
        "",
        (details === "window" ? "" : host(p) + " · ") + windowName(p.windowId),
      ),
    );
  const row = el("div", "row");
  if (picking && !query) {
    const choice = input("", "checkbox");
    choice.checked = selected.has(p.id);
    choice.setAttribute("aria-label", t("Select ", "选择 ") + title(p));
    choice.onchange = () => {
      choice.checked ? selected.set(p.id, p) : selected.delete(p.id);
      render();
    };
    row.append(choice);
  } else if (details === true) row.append(tile(host(p)));
  if (p.pinned || p.audible) {
    const mark = icon(p.pinned ? "pin" : "sound");
    mark.classList.add("ind");
    row.append(mark);
  }
  row.append(
    jump,
    ib(t("Save for later · ", "仅保存 · ") + title(p), "book", () =>
      saveOne(p, false),
    ),
    ib(t("Tab options · ", "标签操作 · ") + title(p), "more", () => tabMenu(p)),
  );
  if (!protectedTab(p))
    row.append(
      ib(t("Close · ", "关闭 · ") + title(p), "close", () => removePages([p])),
    );
  if (view === "mission") {
    row.draggable = true;
    row.ondragstart = (e) => {
      dragged = p;
      e.dataTransfer.setData("text/plain", String(p.id));
    };
    row.ondragend = () => (dragged = null);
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
    tile(host(s)),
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
function listActions(list) {
  modal(
    t("Visible tabs", "当前显示的标签"),
    el(
      "div",
      "menu",
      btn(t("Save workspace", "保存工作集"), "spaces", () => saveSpace(list)),
      btn(
        t("Review & close all visible", "核对并关闭当前显示的标签"),
        "close",
        () => review(list),
        "danger",
      ),
    ),
  );
}
function groupMenu(name, list, g) {
  const base = records;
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
  const base = records;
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
function review(rows, dedupe = false) {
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
      await removePages(picked);
    },
    "primary",
  );
  function updateLabel() {
    submit.disabled = picks.size === 0;
    submit.lastChild.textContent = t(
      "Close " + picks.size + " selected",
      "关闭选中的 " + picks.size + " 项",
    );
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
function saveSpace(rows, name = "") {
  if (!rows.length) {
    toast(t("Open a page first", "请先打开网页"));
    return;
  }
  const base = spaces;
  const label = input(name || new Date().toLocaleDateString()),
    note = input("", "textarea");
  label.maxLength = 80;
  note.maxLength = 1000;
  const [line, close] = check(
    t("Review tabs for closing after saving", "保存后核对要关闭的标签"),
  );
  modal(
    t("Save workspace", "保存工作集"),
    el(
      "p",
      "muted",
      count(rows.length, "tab", "个标签") +
        " · " +
        t("Stored on this device", "只保存在本机"),
    ),
    field(t("Name", "名称"), label),
    field(t("Notes", "备注"), note),
    line,
    actions(
      btn(
        t("Save workspace", "保存工作集"),
        "spaces",
        async () => {
          if (!label.value.trim()) return label.focus();
          const space = {
            id: uid(),
            name: label.value.trim(),
            note: note.value,
            pages: rows.map(snapshot),
            createdAt: Date.now(),
          };
          await update("spaces", base, [space, ...base]);
          if (close.checked) review(rows);
          else {
            dialog.close();
            navigate("spaces");
          }
        },
        "primary",
      ),
    ),
  );
}
function spaceCard(s) {
  const base = spaces;
  const header = el(
    "div",
    "group-head",
    el("span", "tile", icon("spaces")),
    el(
      "div",
      "",
      el("h3", "", s.name),
      el(
        "small",
        "",
        count(s.pages.length, "tab", "个标签") +
          " · " +
          new Date(s.createdAt).toLocaleDateString(),
      ),
    ),
    ib(
      t("Workspace actions", "工作集操作"),
      "more",
      () =>
        modal(
          s.name,
          el(
            "div",
            "menu",
            btn(t("Rename", "重命名"), "edit", () =>
              ask(t("Rename", "重命名"), s.name, (name) =>
                update(
                  "spaces",
                  base,
                  base.map((x) => (x.id === s.id ? { ...x, name } : x)),
                ),
              ),
            ),
            btn(
              t("Delete workspace", "删除工作集"),
              "trash",
              () =>
                confirmBox(t("Delete workspace?", "删除工作集？"), s.name, () =>
                  update(
                    "spaces",
                    base,
                    base.filter((x) => x.id !== s.id),
                  ),
                ),
              "danger",
            ),
          ),
        ),
      "push",
    ),
  );
  const left = missing(s.pages, tabs);
  return el(
    "section",
    "card",
    header,
    s.note ? el("p", "note muted", s.note) : null,
    ...s.pages.slice(0, 3).map((p) =>
      el(
        "div",
        "row",
        tile(host(p)),
        btn(title(p), null, () => openLink(p.url), "jump"),
      ),
    ),
    el(
      "div",
      "foot",
      btn(t("All pages", "全部页面"), "list", () =>
        modal(
          s.name,
          el(
            "div",
            "menu scroll",
            ...s.pages.map((p) =>
              btn(title(p), "arrow", () => openLink(p.url)),
            ),
          ),
        ),
      ),
      btn(
        left.length
          ? t("Resume · " + left.length, "恢复 · " + left.length)
          : t("All open", "已全部打开"),
        "arrow",
        () =>
          left.length
            ? confirmBox(
                s.name,
                t(
                  "Reopen " +
                    left.length +
                    " missing URLs. Additional windows will be created for separate groups.",
                  "仅补开 " +
                    left.length +
                    " 个缺失网址，按原窗口分配到当前窗口和新窗口。",
                ),
                async () => {
                  const result = await restore(s.pages, current);
                  toast(
                    t("Opened ", "已打开 ") +
                      result.opened +
                      (result.failed.length
                        ? t(" · Some failed", " · 部分失败")
                        : ""),
                  );
                },
                t("Resume", "恢复"),
              )
            : openLink(s.pages[0].url),
        "subtle",
      ),
    ),
  );
}
async function settings() {
  const { credential } = await session.get("credential");
  const language = select(
    "Language",
    [
      ["en", "English"],
      ["zh", "简体中文"],
    ],
    lang(),
  );
  const appearance = select(
    "Theme",
    [
      ["system", t("System", "跟随系统")],
      ["light", t("Light", "浅色")],
      ["dark", t("Dark", "深色")],
    ],
    prefs.theme || "system",
  );
  const [line, enable] = check(
    t("Sync my reading list via Chrome", "通过 Chrome 同步稍后阅读"),
    !!prefs.sync,
  );
  const rules = input(
    prefs.localRules || "",
    "textarea",
    "github.com/team => Project\ntitle:research => Research",
  );
  const matchCount = el("small");
  rules.oninput = () => {
    try {
      const r = parseRules(rules.value);
      matchCount.textContent = count(
        tabs.filter((p) => ruleFor(p, r)).length,
        "match",
        "个标签匹配",
      );
    } catch {
      matchCount.textContent = t("Check rule syntax", "规则格式有误");
    }
  };
  rules.oninput();
  const base = input(prefs.base || "", "url", "https://api.openai.com/v1");
  const model = input(prefs.model || "", "text", t("Model ID", "模型 ID"));
  const provider = select(
    t("Provider", "服务商"),
    [
      ["", t("Custom / disabled", "自定义或不启用")],
      ...Object.keys(presets).map((k) => [k, k]),
    ],
    prefs.provider || "",
    (v) => {
      const [url, m] = presets[v] || ["", ""];
      base.value = url;
      model.value = m;
      resetKey();
    },
  );
  const secret = input(
    "",
    "password",
    credential
      ? t("Saved for this session", "本次会话已保存")
      : t("Optional for local models", "本地模型可留空"),
  );
  let keep = true;
  function resetKey() {
    keep = false;
    secret.value = "";
    secret.placeholder = t("Enter a new key if needed", "需要时请输入新密钥");
  }
  base.oninput = resetKey;
  const rulesAI = input(prefs.rules || "", "textarea"),
    exclude = input(
      prefs.exclude || "",
      "textarea",
      "example.com, company.org",
    );
  rulesAI.maxLength = 1000;
  const save = btn(
    t("Save settings", "保存设置"),
    "check",
    async () => {
      parseRules(rules.value);
      const raw = base.value.trim(),
        url = raw ? endpoint(raw) : "";
      if (raw && !model.value.trim()) return model.focus();
      const key =
        secret.value.trim() ||
        (keep && credential?.url === url ? credential.key : "");
      if (key && url) await session.set({ credential: { url, key } });
      else await session.remove("credential");
      const next = {
        ...prefs,
        lang: language.value,
        theme: appearance.value,
        sync: enable.checked,
        localRules: rules.value,
        provider: provider.value,
        base: raw,
        model: model.value.trim(),
        exclude: exclude.value,
        rules: rulesAI.value,
      };
      if (activeJob) activeJob.abort();
      await local.set({ prefs: next });
      dialog.close();
      await load();
      const failed = enable.checked ? await syncLibrary() : 0;
      toast(
        failed
          ? t(
              "Some pages are local only. Retry sync in Settings.",
              "部分条目仅存本机，请在设置中重试同步。",
            )
          : t("Settings saved", "设置已保存"),
      );
    },
    "primary",
  );
  const details = el(
    "details",
    "",
    el("summary", "", t("Data & privacy", "数据与隐私")),
    el(
      "p",
      "muted",
      t(
        "Exports contain your saved URLs. Keys are excluded. Turning sync off stops new uploads but does not erase existing synced copies.",
        "导出文件包含保存的网址，不含密钥。关闭同步只停止新的上传，不删除已有同步副本。",
      ),
    ),
    el(
      "div",
      "menu",
      btn(t("Export local backup", "导出本地备份"), "archive", backup),
      btn(
        t("Import reading list and workspaces", "导入稍后阅读和工作集"),
        "plus",
        importData,
      ),
      btn(
        t("Retry reading-list sync", "重试同步稍后阅读"),
        "undo",
        async () => {
          if (!prefs.sync) throw Error("permission");
          const failed = await syncLibrary();
          $("issue").textContent =
            t("Unsynced pages: ", "未同步条目数 ") + failed;
        },
      ),
      btn(t("Clear session key", "清除会话密钥"), "lock", async () => {
        await session.remove("credential");
        resetKey();
        $("issue").textContent = t("Key removed", "密钥已清除");
      }),
      btn(
        t("Revoke optional site access", "撤销已授权网站权限"),
        "lock",
        async () => {
          const { origins } = await chrome.permissions.getAll();
          if (origins.length) await chrome.permissions.remove({ origins });
          $("issue").textContent = t("Site access removed", "已撤销网站权限");
        },
      ),
      btn(
        t("Clear local mission assignments", "清除本地任务分组"),
        "trash",
        () =>
          confirmBox(
            t("Clear missions?", "清除任务？"),
            t(
              "This includes manual edits. Saved workspaces are kept.",
              "会清除手动分组，保留已保存的工作集。",
            ),
            () => local.remove("records"),
          ),
        "danger",
      ),
      btn(
        t("Remove old 2.0 sync data", "删除 2.0 旧同步数据"),
        "trash",
        clearLegacy,
        "danger",
      ),
    ),
  );
  modal(
    t("Settings", "设置"),
    field("Language / 语言", language),
    field(t("Appearance", "外观"), appearance),
    line,
    el(
      "small",
      "",
      t(
        "Includes saved titles, full URLs and reading status. Local by default.",
        "包含收藏标题、完整网址和阅读状态，默认仅保存在本机。",
      ),
    ),
    prefs.legacy
      ? el(
          "div",
          "banner warn",
          t(
            "2.0 sync data may include a key. After upgrading other devices, remove it in Data & privacy.",
            "旧同步数据可能含密钥。其他设备升级后请在「数据与隐私」中删除。",
          ),
        )
      : null,
    el("hr"),
    el("h3", "", t("Local grouping rules", "本地分组规则")),
    field(
      t(
        "Domain, path prefix or title → mission",
        "域名、路径前缀或标题 → 任务",
      ),
      rules,
      t(
        "One pattern => name per line. First match wins.",
        "每行 匹配条件 => 任务名，首条匹配优先。",
      ),
    ),
    matchCount,
    el("hr"),
    el("h3", "", t("Optional AI", "可选 AI")),
    field(t("Provider", "服务商"), provider),
    field(t("API base or chat endpoint", "API 根地址或完整接口"), base),
    field(t("Model", "模型"), model),
    field(
      "API Key",
      secret,
      t(
        "Session only. Changing the endpoint clears the key on save.",
        "仅限本次浏览器会话，修改地址保存后会清除旧密钥。",
      ),
    ),
    field(t("Never send these domains", "排除这些域名"), exclude),
    field(
      t("Preferences sent with AI requests", "随 AI 请求发送的偏好"),
      rulesAI,
    ),
    btn(
      t("Test with a sample", "用示例测试连接"),
      "ai",
      async () => {
        const url = endpoint(base.value.trim());
        const key =
          secret.value.trim() ||
          (keep && credential?.url === url ? credential.key : "");
        await permit(url);
        await request(
          { base: url, model: model.value.trim(), lang: language.value },
          key,
          [{ id: 0, site: "example.org", title: "Example" }],
          new AbortController().signal,
        );
        $("issue").textContent = t("Connection successful", "连接成功");
      },
      "outline",
    ),
    el("hr"),
    details,
    actions(save),
  );
}
function clearLegacy() {
  confirmBox(
    t("Remove 2.0 sync data?", "删除 2.0 同步数据？"),
    t(
      "Deletes the old key, settings, rules and saved list from Chrome Sync on all devices. Upgrade each device and export a backup first.",
      "将从所有同步设备删除旧密钥、设置、规则和收藏列表。请先升级其他设备并备份。",
    ),
    async () => {
      await sync.remove(["aiConfig", "customRules", "deferred"]);
      await local.set({ prefs: { ...prefs, legacy: false } });
    },
  );
}
function backup() {
  const blob = new Blob(
    [JSON.stringify({ schema: 3, spaces, saved }, null, 2)],
    { type: "application/json" },
  );
  const a = el("a");
  a.href = URL.createObjectURL(blob);
  a.download = "tabflow-backup.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function importData() {
  const picker = input("", "file");
  picker.accept = ".json";
  modal(
    t("Import backup", "导入备份"),
    field(t("TabFlow JSON file", "TabFlow JSON 文件"), picker),
    el(
      "p",
      "muted",
      t(
        "Adds missing records only. Imported links remain local unless sync is enabled.",
        "仅补充缺少的记录。已开启同步时收藏链接也会同步。",
      ),
    ),
    actions(
      btn(
        t("Import", "导入"),
        "plus",
        async () => {
          const f = picker.files[0];
          if (!f || f.size > 5000000) throw Error("invalid");
          const data = readBackup(JSON.parse(await f.text()));
          await update("spaces", spaces, [
            ...spaces,
            ...data.spaces.filter((s) => !spaces.some((x) => x.id === s.id)),
          ]);
          for (const row of data.saved)
            if (!saved.some((r) => r.id === row.id))
              await writeItem(row, prefs.sync);
          dialog.close();
          await load();
        },
        "primary",
      ),
    ),
  );
}
async function permit(url) {
  const { protocol, hostname } = new URL(url);
  if (
    !(await chrome.permissions.request({
      origins: [protocol + "//" + hostname + "/*"],
    }))
  )
    throw Error("permission");
}
async function organizer(single = null) {
  if (activeJob) return;
  await load();
  if (single) {
    single = reconcile(records, tabs).groups.find((g) => g.id === single.id);
    if (!single) throw Error("changed");
  }
  const base = records,
    config = { ...prefs, lang: lang() };
  const force = check(t("Rebuild unlocked missions", "重新整理未锁定任务"));
  const preview = el("div"),
    menu = el("div", "actions");
  const compute = () => {
    const { fixed, pending } = single
      ? { fixed: base.filter((g) => g.id !== single.id), pending: single.tabs }
      : plan(base, tabs, parseRules(config.localRules), force[1].checked);
    const allowed = pending.filter((p) => !excluded(p, config.exclude));
    const selectedTabs = new Set(allowed);
    const text = el("div", "scroll");

    const opts = allowed.map((p) => {
      const item = payload([p])[0];
      const [line, box] = check(item.site + " · " + item.title, true);
      box.onchange = () => {
        box.checked ? selectedTabs.add(p) : selectedTabs.delete(p);
        go.disabled = !selectedTabs.size;
      };
      return line;
    });
    text.append(...opts);
    const go = btn(
      t("Send & organize", "发送并整理"),
      "ai",
      async () => {
        const url = endpoint(config.base);
        const list = [...selectedTabs];
        await permit(url);
        const before = await chrome.tabs.query({});
        const livePrefs = (await local.get("prefs")).prefs || {};
        if (
          JSON.stringify({ ...livePrefs, lang: lang() }) !==
            JSON.stringify(config) ||
          !list.every((p) =>
            before.some(
              (l) => same(l, p) && l.title === p.title && !l.pendingUrl,
            ),
          )
        )
          throw Error("changed");
        const { credential } = await session.get("credential");
        const key = credential?.url === url ? credential.key : "";
        if (!list.length || activeJob) return;
        const controller = new AbortController();
        activeJob = controller;
        dialog.close();
        render();
        try {
          const result = await organize(
            list,
            config,
            key,
            controller.signal,
            !!single,
          );
          const live = await chrome.tabs.query({});
          if (
            controller.signal.aborted ||
            !list.every((s) =>
              same(
                live.find((t) => t.id === s.id),
                s,
              ),
            ) ||
            JSON.stringify({ ...prefs, lang: lang() }) !==
              JSON.stringify(config)
          )
            throw Error("changed");
          const suggestions = result.groups.map((g) => mission(g.name, g.tabs));
          await edit(
            single ? [...fixed, ...suggestions] : combine(fixed, suggestions),
            base,
          );
          if (result.repaired)
            toast(
              t(
                "Invalid entries ignored. Review unassigned tabs.",
                "已略过异常条目，请检查待整理标签。",
              ),
            );
        } finally {
          activeJob = null;
          render();
        }
      },
      "primary",
    );
    go.disabled = !allowed.length;
    preview.replaceChildren(
      el(
        "p",
        "",
        t(
          fixed.length +
            " existing or rule-based groups · " +
            pending.length +
            " remaining",
          fixed.length + " 个保留或规则分组 · " + pending.length + " 个待整理",
        ),
      ),
    );
    if (config.base && allowed.length)
      preview.append(
        el(
          "p",
          "muted",
          t(
            "Only checked titles, domains, temporary numbers and AI preferences go to ",
            "仅将勾选的标题、域名、临时编号及偏好发送到 ",
          ) +
            endpoint(config.base) +
            " · " +
            config.model,
        ),
        el(
          "p",
          "muted",
          t(
            "Titles can contain sensitive details. Provider retention policies apply.",
            "标题可能含敏感信息，留存规则由服务商决定。",
          ),
        ),
        config.rules ? el("p", "muted", config.rules.slice(0, 1000)) : "",
        text,
      );
    else
      preview.append(
        el(
          "p",
          "muted",
          !config.base
            ? t(
                "AI is optional. Configure a provider or organize locally.",
                "AI 为可选项，可配置服务商或在本地整理。",
              )
            : t(
                "No eligible pages to send. Existing assignments are reused.",
                "没有可发送的页面，将沿用已有分组。",
              ),
        ),
      );
    if (pending.length > allowed.length)
      preview.append(
        el(
          "small",
          "",
          t("Excluded from AI: ", "AI 已排除 ") +
            (pending.length - allowed.length),
        ),
      );
    menu.replaceChildren(
      btn(t("AI settings", "AI 设置"), "settings", settings),
    );
    if (!single)
      menu.append(
        btn(
          t("Use local groups", "仅用本地分组"),
          "mission",
          async () => {
            const rest = [...bucket(pending, host)].map(([h, list]) =>
              mission(h, list),
            );
            await edit(combine(fixed, rest), base);
            dialog.close();
          },
          "outline",
        ),
      );
    if (config.base && allowed.length) menu.append(go);
  };
  force[1].onchange = compute;
  compute();
  modal(
    single ? t("Re-group mission", "重新分组") : t("Organize tabs", "整理标签"),
    single ? el("p", "", single.name) : force[0],
    preview,
    menu,
  );
}

async function start() {
  dialog.addEventListener("close", () => {
    if (!dialog.open) dialog.replaceChildren();
  });
  await migrate();
  if ((await local.get("prefs")).prefs?.sync) await syncLibrary();
  $("finder").prepend(icon("search"));
  $("search").oninput = (e) => {
    query = e.target.value.trim().toLowerCase();
    render();
  };
  document.addEventListener("keydown", (e) => {
    if (dialog.open || e.isComposing) return;
    const search = $("search");
    if (
      (e.key === "/" && e.target !== search) ||
      ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")
    ) {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if (e.key === "Escape") {
      search.value = "";
      query = "";
      clearSelection();
      search.focus();
    }
    if (query && ["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) {
      const rows = [...document.querySelectorAll("#content .jump")];
      if (!rows.length) return;
      if (e.key === "Enter") {
        if (e.target === search) {
          e.preventDefault();
          rows[0].click();
        }
        return;
      }
      e.preventDefault();
      const i = rows.indexOf(document.activeElement);
      rows[
        (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length
      ].focus();
    }
  });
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
