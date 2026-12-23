import { el, icon, tile, input, check, field } from "./ui.js";
import { snapshot, missing, restore, host } from "./tabs.js";
import { uid } from "./store.js";
export function workspaceUI({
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
}) {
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
                  confirmBox(
                    t("Delete workspace?", "删除工作集？"),
                    s.name,
                    () =>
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
  return { saveSpace, spaceCard };
}
