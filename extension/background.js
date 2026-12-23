import { eligible } from "./tabs.js";
let timer;
async function update() {
  const tabs = await chrome.tabs.query({});
  const count = tabs.filter(eligible).length;
  await chrome.action.setBadgeText({ text: count ? String(count) : "" });
  await chrome.action.setBadgeBackgroundColor({ color: "#265645" });
}
function queue() {
  clearTimeout(timer);
  timer = setTimeout(update, 150);
}
chrome.runtime.onInstalled.addListener(queue);
chrome.runtime.onStartup.addListener(queue);
chrome.tabs.onCreated.addListener(queue);
chrome.tabs.onRemoved.addListener(queue);
chrome.tabs.onUpdated.addListener((_, change) => {
  if (change.url) queue();
});
chrome.action.onClicked.addListener(async (active) => {
  const url = chrome.runtime.getURL("index.html");
  const tabs = await chrome.tabs.query({});
  const found = tabs.find(
    (t) =>
      t.windowId === active.windowId &&
      (t.url === url || t.url === "chrome://newtab/"),
  );
  if (found) await chrome.tabs.update(found.id, { active: true });
  else await chrome.tabs.create({ url, windowId: active.windowId });
});
queue();
