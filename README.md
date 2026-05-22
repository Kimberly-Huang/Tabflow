# TabFlow

**Turn tab chaos into clarity.**

TabFlow replaces your Chrome new tab page with a clean dashboard showing everything you have open — grouped by domain. One click and AI organizes your tabs into named **missions**, writes a witty comment about your browsing habits, and lets you close entire missions with a satisfying swoosh + confetti.

Built for people who open too many tabs and never close them.

---

## Features

- **See all your open tabs at a glance** — grouped by domain on a clean grid
- **"Organize with AI"** — one click, tabs become named missions like *"Debugging the auth flow"*
- **Rename missions** — click the pencil icon on any AI mission to rename it inline
- **Re-group missions** — ask AI to split any mission that feels too broad
- **Witty AI commentary** — a personal one-liner about your tab habits after each organize
- **Result caching** — same tabs as last time? Instant load, zero tokens used
- **Multi-window view** — see when a domain is spread across windows, with a breakdown view
- **Close tabs with style** — swoosh sound + confetti burst
- **Duplicate detection** — flags same page open twice, one-click cleanup
- **Save for later** — bookmark any tab before closing; syncs across devices
- **Custom grouping rules** — teach the AI your preferences in plain English
- **Always works without AI** — domain grouping is instant and free, AI is opt-in

---

## Install (2 minutes, no terminal needed)

**1. Clone this repo**

```bash
git clone https://github.com/Kimberly-Huang/tabflow.git
```

**2. Load the Chrome extension**

1. Go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `extension/` folder

**3. Open a new tab — you're done.**

TabFlow is a pure Chrome extension. No server, no Node.js, no npm install.

**4. (Optional) Set up AI**

Click the ⚙ icon in the top-right corner of the new tab page and enter your LLM API key. Then click **Organize with AI**.

---

## AI Setup

TabFlow works with any OpenAI-compatible API:

| Provider | Base URL | Recommended model |
|---|---|---|
| OpenAI | `https://api.openai.com` | `gpt-4o-mini` |
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` |
| Anthropic (OpenRouter) | `https://openrouter.ai/api` | `anthropic/claude-haiku` |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.0-flash` |
| Ollama (local, 100% offline) | `http://localhost:11434` | `llama3.2` |
| Any OpenAI-compatible API | your endpoint | your model |

Your API key is stored in `chrome.storage.sync` — it automatically syncs across all devices signed into your Chrome profile.

---

## Privacy

**What TabFlow sends to the AI (only when you click "Organize with AI"):**
- Tab titles
- Tab URLs

**What TabFlow never sends:**
- Tab content or page text
- Browsing history
- Saved tabs or bookmarks

TabFlow has no backend server. Your data goes directly from your browser to your configured LLM provider — no middleman.

> **Want 100% local?** Configure Ollama (`http://localhost:11434`) as your provider. Nothing leaves your machine.

---

## Cross-device sync

TabFlow uses `chrome.storage.sync` for:
- **Saved for later** tabs
- **API key** and provider settings
- **Custom grouping rules**

Everything follows you across devices as long as you're signed into Chrome with the same Google account.

---

## Custom Grouping Rules

Add plain-English instructions in the AI settings panel:

> "Treat all social media as one mission called 'Doom Scrolling'. Group GitHub tabs by repository."

More examples:
- `"I'm a student. Group tabs by course/subject."`
- `"Always group Google Docs by project name, not by domain."`
- `"Each YouTube video should be its own mission."`

---

## Tech stack

| What | How |
|---|---|
| Extension | Chrome Manifest V3 |
| AI calls | `fetch()` to any OpenAI-compatible API |
| Cross-device sync | `chrome.storage.sync` |
| Local cache | `chrome.storage.local` |
| Sound | Web Audio API (synthesized, no files) |
| Animations | CSS transitions + JS confetti particles |

No server. No Node.js. No database.

---

## License

MIT

---

Built by [Kimberly Huang](https://github.com/Kimberly-Huang)
