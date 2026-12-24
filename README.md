# TabFlow 3.0.1

[![Check extension](https://github.com/Kimberly-Huang/Tabflow/actions/workflows/check.yml/badge.svg)](https://github.com/Kimberly-Huang/Tabflow/actions/workflows/check.yml) · [简体中文](README.zh-CN.md) · [Privacy](PRIVACY.md) · [Changes](CHANGELOG.md)

Find the right page, put related tabs together and pick up where you stopped. TabFlow replaces Chrome's new tab page. It runs inside your browser and works without an account, API key, build step or TabFlow server.

### Install or upgrade

1. [Download the repository](https://github.com/Kimberly-Huang/Tabflow/archive/refs/heads/main.zip) and extract it to a permanent location.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the **extension** folder. For a standalone TabFlow ZIP, select the extracted folder containing `manifest.json` directly.
3. Open a new tab. Settings lets you switch between English and Simplified Chinese and select light, dark or system appearance.

Use desktop Chrome 120 or newer. The dashboard manages regular HTTP and HTTPS tabs. Browser pages, private windows, local files and URLs with embedded credentials are excluded.

**Upgrading an unpacked 2.0 installation** — Keep your existing extension ID. Back up the folder, update the files in the original directory and click **Reload** there. For a clone, pull main first. Loading from a different path can create a separate installation with separate storage. Avoid removing the old extension before checking your data.

The first launch imports eligible saved and archived links and custom prompt preferences from the old sync keys. Check the reading list, export a backup, and upgrade other devices before choosing **Settings → Data & privacy → Remove old 2.0 sync data**. This last step removes legacy settings and the old synced API key across devices. If you used a synced credential, consider rotating it. Choose your provider again. Version 3 keeps keys in session storage.

If both versions are installed separately, update only the existing 3.x folder. The two IDs have independent storage. Leave the 2.0 installation and its synced data in place.

### A short tour

| Goal | How |
| --- | --- |
| Find a page | Click search or press `/` to see recent pages. Search titles, URLs, missions and workspace notes. Use arrows, Enter and Escape. Chrome may reserve shortcuts while its address bar has focus. |
| Review duplicates | Select a window or use all windows. Review exact URL matches and choose which copy to keep. TabFlow skips pinned, audible and navigating tabs. |
| Put work aside | The bookmark button saves without closing. The row menu also offers **Save and close**. Mark a page read to archive it, then mark it unread to bring it back. |
| Close a set | Review the selected instances, confirm, then use **Reopen** on the latest notification if needed. Reopening URLs cannot recover unsaved input or session history. |
| Organize by task | Use folder shortcuts to narrow the site cards. With no active missions, TabFlow suggests folders locally using titles, URLs and rules. **Organize** opens an editable preview. Save it with **Apply groups** or cancel to discard. Choose pages with **Select → Move**, drag rows between missions, or use a mission's menu to split, merge, rename or lock it. |
| Resume tomorrow | Choose **Save as workspace** in the site menu or **Save set** on a selection, add a note and save a workspace. Resume opens each missing URL once. The first group uses the current window and additional groups can create windows. |
| See a task in Chrome | Open a card menu and choose **Create Chrome group**. Only ungrouped, eligible tabs in the current window move. Use the notification to ungroup them. |

Missions track current work. Existing assignments are reused, and manual names and destinations lock by default. Rebuilding unlocked missions lets new rules take precedence over automatic assignments. Save a workspace before closing all pages in a task to keep a durable copy.

### Local rules

Add one rule per line in **Settings**. First match wins for eligible unassigned tabs. Page paths are matched by prefix. Local rules stay on the device.

```text
github.com/Kimberly-Huang/Tabflow => TabFlow
title:research brief => Research
docs.google.com => Writing
```

### Optional AI

Choose an OpenAI-compatible chat endpoint, enter a model available to your account and test with a synthetic sample. Presets for OpenAI, DeepSeek, Gemini, OpenRouter and Ollama are editable starting points. Availability, pricing and supported model IDs vary by provider. Custom endpoints can include the full `/chat/completions` path. Use HTTPS remotely. HTTP is supported for localhost and 127.0.0.1, including Ollama at `http://localhost:11434/v1` with a locally installed model. Local servers may require origin configuration.

Review the destination, titles and sites in **Organize → Grouping options** before sending. Uncheck any page or configure domain exclusions. The extension asks Chrome for the configured host when testing or sending. It sends at most 40 pages per request. Each batch receives temporary IDs. Unknown and duplicate IDs are ignored, and omissions remain unassigned. Malformed replies do not replace your missions. A service may charge for a request even when canceled.

### Development

The extension uses native ES modules. Node 22.13+ and npm are only needed for development. ZIP packaging uses the system zip and unzip utilities.

```sh
npm ci --ignore-scripts
npm test
npm run package
npx playwright install chromium
npm run test:browser
```

The browser test unpacks the ZIP in a fresh profile and uses synthetic sites. Set TEST_CHROME to an installed Chrome for Testing executable to use that instead. The output is `dist/TabFlow-3.0.1.zip`.

Pushes and pull requests run unit, DOM and packaged-browser checks. A matching version tag prepares an artifact and draft GitHub release. Submitting to the Chrome Web Store requires a separate manual run of **Prepare release** on the tag with the store option enabled and store secrets configured.

[MIT](LICENSE) · [Kimberly Huang](https://github.com/Kimberly-Huang)
