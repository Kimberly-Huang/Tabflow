export function mockChrome() {
  const urls = [
    ["github.com/", "GitHub"],
    ["github.com/kim/tabflow", "TabFlow project"],
    ["github.com/kim/tabflow/pull/13", "Review pull request #13"],
    ["docs.google.com/document/01", "Research brief · Q3"],
    ["docs.google.com/document/01", "Research brief · Q3"],
    ["docs.google.com/document/02", "Weekly planning notes"],
    ["www.figma.com/design/47", "Design system — components"],
    ["www.figma.com/design/82", "New tab exploration"],
    ["mail.google.com/mail/", "Inbox · Personal"],
    ["calendar.google.com/week", "Weekly schedule"],
    ["developer.chrome.com/docs/extensions", "Chrome Extensions API"],
    ["developer.chrome.com/docs/tabs", "Tabs API reference"],
    ["www.notion.so/roadmap", "Product roadmap"],
    ["www.notion.so/feedback", "Usability findings"],
    ["www.notion.so/weekly", "Weekly studio log"],
    ["www.youtube.com/watch?v=a", "Designing better navigation"],
    ["open.spotify.com/playlist", "Studio radio"],
  ];
  const list = urls.map(([u, title], i) => ({
    id: i + 1,
    windowId: i === 4 || i === 6 ? 2 : 1,
    url: "https://" + u,
    title,
    pinned: i === 0,
    audible: i === 16,
    groupId: -1,
    index: i,
  }));
  const area = (data = {}) => ({
    data,
    get: async (key) =>
      structuredClone(
        key === null
          ? data
          : Object.fromEntries(
              Object.entries(data).filter(([k]) =>
                Array.isArray(key) ? key.includes(k) : k === key,
              ),
            ),
      ),
    set: async (obj) => Object.assign(data, structuredClone(obj)),
    remove: async (key) => [key].flat().forEach((k) => delete data[k]),
  });
  const event = { addListener() {} };
  const tabs = {
    list,
    query: async () => structuredClone(list),
    get: async (id) => structuredClone(list.find((t) => t.id === id)),
    remove: async (id) => {
      const index = list.findIndex((t) => t.id === id);
      if (index < 0) throw Error("changed");
      list.splice(index, 1);
    },
    create: async (props) =>
      list.push({ id: 100 + list.length, windowId: 1, groupId: -1, ...props }),
    update: async (id) => {
      tabs.focused = id;
    },
    group: async () => 1,
    ungroup: async () => {},
  };
  for (const key of [
    "onCreated",
    "onRemoved",
    "onAttached",
    "onDetached",
    "onMoved",
    "onActivated",
    "onReplaced",
    "onUpdated",
  ])
    tabs[key] = event;
  return {
    tabs,
    tabGroups: { update: async () => {} },
    windows: { getCurrent: async () => ({ id: 1 }), update: async () => {} },
    storage: { local: area(), sync: area(), session: area(), onChanged: event },
    permissions: { request: async () => true },
  };
}
