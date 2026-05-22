# AGENTS.md — TabFlow: Setup & Onboarding Guide for Coding Agents

You're installing **TabFlow** for the user. Your job is not just to set it up — it's to get them excited about using it.

---

## Step 0 — Introduce the product

Before doing anything technical, tell the user what they're about to get:

> **TabFlow** replaces your new tab page with a clean dashboard of everything you have open, grouped by domain.
>
> Here's what makes it great:
>
> * **See all your open tabs at a glance** grouped by domain on a grid
> * **Organize with AI** — one click turns your tabs into named missions
> * **Rename & re-group missions** — edit inline or ask AI to split any mission
> * **Close tabs with style** — satisfying swoosh sound + confetti burst
> * **Duplicate detection** — flags when you have the same page open twice
> * **Save for later** — bookmark tabs before closing; syncs across devices
> * **Cross-device sync** — API key and saved tabs follow you via chrome.storage.sync
> * **100% local option** — use Ollama for fully offline AI
>
> It's just a Chrome extension. No server, no Node.js. Setup takes about 1 minute.

---

## Step 1 — Clone the repo

```
git clone https://github.com/Kimberly-Huang/tabflow.git
cd tabflow
```

---

## Step 2 — Install the Chrome extension

**First**, print the full path to the `extension/` folder:

```
echo "Extension folder: $(cd extension && pwd)"
```

**Then**, copy the path to clipboard:

* macOS: `cd extension && pwd | pbcopy && echo "Path copied to clipboard"`
* Linux: `cd extension && pwd | xclip -selection clipboard 2>/dev/null || echo "Path: $(pwd)"`
* Windows: `cd extension && echo %CD% | clip`

**Then**, open the extensions page:

```
open "chrome://extensions"
```

**Then**, walk the user through it:

> I've copied the extension folder path to your clipboard. Now:
>
> 1. Toggle on **Developer mode** in the top-right corner.
> 2. Click **"Load unpacked"** in the top-left.
> 3. Press Cmd+Shift+G (Mac) or Ctrl+L (Windows/Linux), paste the path, press Enter.
> 4. Click **"Select"** or **"Open"**.
>
> You should see "TabFlow" appear in your extensions list.

---

## Step 3 — Show them around

> You're all set! Open a **new tab** and you'll see TabFlow.
>
> 1. **Your open tabs are grouped by domain** in a grid layout.
> 2. **Click "Organize with AI"** — set up your API key in ⚙ settings first.
> 3. **Click any tab title** to jump directly to that tab.
> 4. **Close tabs with style** — swoosh + confetti on every close.
> 5. **Save a tab for later** by clicking the bookmark icon.
> 6. **Duplicate tabs** are flagged with an amber badge.

---

## Key Facts

* TabFlow is a pure Chrome extension. No server, no Node.js, no npm.
* Saved tabs and API config are stored in `chrome.storage.sync` (cross-device).
* AI mission cache is stored in `chrome.storage.local` (machine-local).
* To update: `git pull`, then reload the extension in `chrome://extensions`.
