import { el, check } from "./ui.js";
import { endpoint, excluded, payload, organize, permit } from "./ai.js";
import { same, bucket, host } from "./tabs.js";
import { reconcile, plan, parseRules, combine, mission } from "./missions.js";

export function showOrganizer(
  single,
  {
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
    job,
    setJob,
    latestPrefs,
  },
) {
  const { session, local } = chrome.storage;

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
        if (!list.length || job()) return;
        const controller = new AbortController();
        setJob(controller);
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
            JSON.stringify({ ...latestPrefs(), lang: lang() }) !==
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
          setJob(null);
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
