import { $, el, select, input, field, check } from "./ui.js";
import { syncLibrary, writeItem, readBackup } from "./store.js";
import { presets, endpoint, request, permit } from "./ai.js";
import { parseRules, ruleFor } from "./missions.js";

export async function showSettings({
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
  cancelJob,
}) {
  const { local, session, sync } = chrome.storage;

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
      const prev = await local.get("prefs");
      if (JSON.stringify(prev.prefs || {}) !== JSON.stringify(prefs))
        throw Error("changed");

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
      cancelJob();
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
          if (origins?.length) await chrome.permissions.remove({ origins });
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
}
