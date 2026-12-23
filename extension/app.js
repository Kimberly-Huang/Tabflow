import { $, el, icon, tile, input, select, field, check } from "./ui.js";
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
import { reconcile, move } from "./missions.js";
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
    if (prefs.legacy)
      notice.append(
        el(
          "div",
          "banner warn flex",
          icon("lock"),
          el(
            "strong",
            "",
            t(
              "Check your migrated 2.0 data. Old keys may still be in Chrome Sync.",
              "请核对 2.0 迁移结果，旧密钥可能仍留在 Chrome 同步中。",
            ),
          ),
          btn(
            t("Data & privacy", "数据与隐私"),
            null,
            async () => {
              await settings();
              const details = dialog.querySelector("details");
              details.open = true;
              details.scrollIntoView();
            },
            "outline",
          ),
        ),
      );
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
  const label = el("h3", "", g ? name : name.replace(/^www\./, ""));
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
    edit,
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
