const paths = {
  search: "M20.5 20.5 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  tabs: "M3 7h18M6 5h1M3 4Q3 3 4 3h16q1 0 1 1v15q0 1-1 1H4q-1 0-1-1Z",
  mission: "M12 2l9 5-9 5-9-5zM3 12l9 5 9-5M3 17l9 5 9-5",
  book: "M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z",
  archive: "M3 4h18v4H3zM5 8v12h14V8M10 12h4",
  spaces: "M3 6q0-1 1-1h5l2 2h9q1 0 1 1v11H3Z",
  close: "M6 6l12 12M18 6 6 18",
  plus: "M5 12h14M12 5v14",
  duplicate: "M8 8h12v12H8zM4 16V4h12",
  ai: "M10 3Q10 12 2 12Q10 12 10 21Q10 12 18 12Q10 12 10 3zM19 2v6M16 5h6",
  settings:
    "M3 6h3m4 0h11M3 12h11m4 0h3M3 18h4m4 0h10M6 4h4v4H6ZM14 10h4v4h-4ZM7 16h4v4H7Z",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  list: "M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  right: "M8 5l7 7-7 7",
  check: "M4 12l5 5L20 6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
  pin: "M8 3h8l-1 6 4 5H5l4-5zM12 14v7",
  sound: "M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14",
  arrow: "M5 19 19 5M6 5h13v13",
  undo: "M9 5 3 11l6 6M3 11h11q7 0 7 8",
  move: "M3 12h18M15 6l6 6-6 6",
  edit: "M4 16 17 3l4 4-13 13H4zM14 6l4 4",
  trash: "M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7",
  sort: "M4 6h16M4 12h11M4 18h6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2",
};
export const $ = (id) => document.getElementById(id);
export function el(tag, cls = "", ...kids) {
  const elem = document.createElement(tag);
  if (cls) elem.className = cls;
  elem.append(...kids.filter((k) => k != null && k !== false));
  return elem;
}
export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", paths[name]);
  if (name === "more") path.setAttribute("stroke-width", "4");
  svg.append(path);
  return svg;
}
export function select(title, options, value, fn) {
  const s = el("select");
  s.setAttribute("aria-label", title);
  s.title = title;
  for (const [key, label] of options) {
    const o = el("option", "", label);
    o.value = key;
    s.append(o);
  }
  s.value = value;
  if (fn) s.onchange = () => fn(s.value);
  return s;
}
export function input(value = "", type = "text", placeholder = "") {
  const f = el(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") f.type = type;
  f.autocomplete = "off";
  f.value = value;
  f.placeholder = placeholder;
  return f;
}
export function field(label, control, note = "") {
  return el(
    "label",
    "field",
    el("span", "", label),
    control,
    note ? el("small", "", note) : null,
  );
}
export function check(label, checked = false) {
  const box = input("", "checkbox");
  box.checked = checked;
  return [el("label", "check", box, label), box];
}
export function tile(text) {
  const str = text.replace(/^www\./, "");
  let n = 0;
  for (const ch of str) n = (n * 31 + ch.charCodeAt(0)) % 997;
  return el("span", "tile tone" + (n % 6), str[0]?.toUpperCase() || "•");
}

// Load icons only through Chrome's local favicon service. Never insert a
// remote favicon URL supplied by a tab into the dashboard.
export function favicon(page) {
  const fallback = () => tile(new URL(page.url).hostname);
  if (!chrome.runtime?.getURL) return fallback();
  const url = new URL(chrome.runtime.getURL("/_favicon/"));
  url.searchParams.set("pageUrl", page.url);
  url.searchParams.set("size", "32");
  const img = el("img", "favicon");
  img.alt = "";
  img.loading = "lazy";
  img.onerror = () => img.replaceWith(fallback());
  img.src = url.href;
  return img;
}

const services = {
  "github.com": "GitHub",
  "docs.google.com": "Google Docs",
  "drive.google.com": "Google Drive",
  "mail.google.com": "Gmail",
  "calendar.google.com": "Google Calendar",
  "maps.google.com": "Google Maps",
  "figma.com": "Figma",
  "notion.so": "Notion",
  "app.notion.com": "Notion",
  "youtube.com": "YouTube",
  "open.spotify.com": "Spotify",
  "airbnb.com": "Airbnb",
  "linkedin.com": "LinkedIn",
  "chatgpt.com": "ChatGPT",
  "google.com": "Google",
  "x.com": "X",
  "xiaohongshu.com": "小红书",
  "reddit.com": "Reddit",
};
export function siteLabel(site) {
  const key = site.replace(/^www\./, "");
  return Object.hasOwn(services, key) ? services[key] : key;
}
export function illustration(index) {
  const drawings = [
    "M6 21 28 10l22 11-22 11ZM6 28l22 11 22-11M6 35l22 11 22-11M41 6v8m-4-4h8",
    "M2 38 20 13l10 14 6-7 17 18ZM14 22l6 2 4-4M8 43h21m6 0h10M4 13h7M35 8a7 7 0 1 1 12 6",
    "M27 16Q15 8 4 12v27q12-3 23 4 11-7 23-4V12q-12-4-23 4v27M10 20l11 2m-11 5 11 2m12-7 11-2m-11 9 11-2M27 3v5m-9-3 2 3m16-3-2 3",
  ];
  const art = icon("mission");
  art.classList.add("art");
  art.setAttribute("viewBox", "0 0 56 50");
  art.firstChild.setAttribute("d", drawings[index % 3]);
  return art;
}
