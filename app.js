/* ================================================================
   TabFlow — Dashboard App v2.0 (Pure Extension Edition)

   Changes from v1:
   ① chrome.storage.sync for cross-device saved tabs
   ② AI grouping built directly into the extension (no server needed)
      - API key stored in chrome.storage.sync
      - Per-mission rename / re-group / manual drag support
      - Caching: same tab fingerprint = instant load, zero tokens
   ③ AI interaction overhaul — partial re-group, drag-to-reassign
   ④ Honest privacy language helpers
   ⑤ Multi-window dimension in card rendering
   ================================================================ */

'use strict';

/* ----------------------------------------------------------------
   STORAGE STRATEGY
   We use chrome.storage.sync for "Saved for Later" and AI config
   so data follows the user across devices on the same Google account.
   chrome.storage.local is used for the AI mission cache (machine-
   specific, large payloads that might exceed sync quota).
   ---------------------------------------------------------------- */

const SYNC_KEYS = {
  DEFERRED:    'deferred',       // saved-for-later tabs (sync)
  AI_CONFIG:   'aiConfig',       // { apiKey, baseUrl, model } (sync)
  CUSTOM_RULES:'customRules',    // plain-English grouping prefs (sync)
};

const LOCAL_KEYS = {
  MISSION_CACHE: 'missionCache', // { fingerprint, missions[] } (local)
};

/* ----------------------------------------------------------------
   CHROME TABS — Direct API Access
   ---------------------------------------------------------------- */

let openTabs = [];

async function fetchOpenTabs() {
  try {
    const extensionId = chrome.runtime.id;
    const newtabUrl   = `chrome-extension://${extensionId}/index.html`;
    const tabs        = await chrome.tabs.query({});
    openTabs = tabs.map(t => ({
      id:       t.id,
      url:      t.url,
      title:    t.title,
      windowId: t.windowId,
      active:   t.active,
      isTabOut: t.url === newtabUrl || t.url === 'chrome://newtab/',
    }));
  } catch {
    openTabs = [];
  }
}

async function closeTabsByUrls(urls) {
  if (!urls || urls.length === 0) return;
  const targetHostnames = [];
  const exactUrls = new Set();
  for (const u of urls) {
    if (u.startsWith('file://')) { exactUrls.add(u); }
    else { try { targetHostnames.push(new URL(u).hostname); } catch {} }
  }
  const allTabs = await chrome.tabs.query({});
  const toClose = allTabs.filter(tab => {
    const tabUrl = tab.url || '';
    if (tabUrl.startsWith('file://') && exactUrls.has(tabUrl)) return true;
    try { const h = new URL(tabUrl).hostname; return h && targetHostnames.includes(h); }
    catch { return false; }
  }).map(tab => tab.id);
  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

async function closeTabsExact(urls) {
  if (!urls || urls.length === 0) return;
  const urlSet  = new Set(urls);
  const allTabs = await chrome.tabs.query({});
  const toClose = allTabs.filter(t => urlSet.has(t.url)).map(t => t.id);
  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

async function focusTab(url) {
  if (!url) return;
  const allTabs       = await chrome.tabs.query({});
  const currentWindow = await chrome.windows.getCurrent();
  let matches = allTabs.filter(t => t.url === url);
  if (matches.length === 0) {
    try {
      const targetHost = new URL(url).hostname;
      matches = allTabs.filter(t => { try { return new URL(t.url).hostname === targetHost; } catch { return false; } });
    } catch {}
  }
  if (matches.length === 0) return;
  const match = matches.find(t => t.windowId !== currentWindow.id) || matches[0];
  await chrome.tabs.update(match.id, { active: true });
  await chrome.windows.update(match.windowId, { focused: true });
}

async function closeDuplicateTabs(urls, keepOne = true) {
  const allTabs = await chrome.tabs.query({});
  const toClose = [];
  for (const url of urls) {
    const matching = allTabs.filter(t => t.url === url);
    if (keepOne) {
      const keep = matching.find(t => t.active) || matching[0];
      for (const tab of matching) { if (tab.id !== keep.id) toClose.push(tab.id); }
    } else {
      for (const tab of matching) toClose.push(tab.id);
    }
  }
  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}

async function closeTabOutDupes() {
  const extensionId = chrome.runtime.id;
  const newtabUrl   = `chrome-extension://${extensionId}/index.html`;
  const allTabs     = await chrome.tabs.query({});
  const currentWindow = await chrome.windows.getCurrent();
  const tabOutTabs  = allTabs.filter(t => t.url === newtabUrl || t.url === 'chrome://newtab/');
  if (tabOutTabs.length <= 1) return;
  const keep =
    tabOutTabs.find(t => t.active && t.windowId === currentWindow.id) ||
    tabOutTabs.find(t => t.active) ||
    tabOutTabs[0];
  const toClose = tabOutTabs.filter(t => t.id !== keep.id).map(t => t.id);
  if (toClose.length > 0) await chrome.tabs.remove(toClose);
  await fetchOpenTabs();
}


/* ----------------------------------------------------------------
   SAVED FOR LATER — chrome.storage.SYNC (cross-device)

   FIX ④: We now use storage.sync so saved tabs follow the user
   across all devices signed into the same Chrome profile.
   NOTE: sync quota is ~100KB total / ~8KB per item. We guard
   against overflow by limiting total saved items to 200.
   ---------------------------------------------------------------- */

async function saveTabForLater(tab) {
  const result   = await chrome.storage.sync.get(SYNC_KEYS.DEFERRED);
  const deferred = result[SYNC_KEYS.DEFERRED] || [];
  // Guard against sync quota overflow
  if (deferred.length >= 200) {
    showToast('Saved list is full (200 max). Archive some items first.');
    return false;
  }
  deferred.push({
    id:        Date.now().toString(),
    url:       tab.url,
    title:     tab.title,
    savedAt:   new Date().toISOString(),
    completed: false,
    dismissed: false,
  });
  await chrome.storage.sync.set({ [SYNC_KEYS.DEFERRED]: deferred });
  return true;
}

async function getSavedTabs() {
  const result   = await chrome.storage.sync.get(SYNC_KEYS.DEFERRED);
  const deferred = result[SYNC_KEYS.DEFERRED] || [];
  const visible  = deferred.filter(t => !t.dismissed);
  return {
    active:   visible.filter(t => !t.completed),
    archived: visible.filter(t => t.completed),
  };
}

async function checkOffSavedTab(id) {
  const result   = await chrome.storage.sync.get(SYNC_KEYS.DEFERRED);
  const deferred = result[SYNC_KEYS.DEFERRED] || [];
  const tab      = deferred.find(t => t.id === id);
  if (tab) { tab.completed = true; tab.completedAt = new Date().toISOString(); }
  await chrome.storage.sync.set({ [SYNC_KEYS.DEFERRED]: deferred });
}

async function dismissSavedTab(id) {
  const result   = await chrome.storage.sync.get(SYNC_KEYS.DEFERRED);
  const deferred = result[SYNC_KEYS.DEFERRED] || [];
  const tab      = deferred.find(t => t.id === id);
  if (tab) tab.dismissed = true;
  await chrome.storage.sync.set({ [SYNC_KEYS.DEFERRED]: deferred });
}


/* ----------------------------------------------------------------
   AI CONFIG — chrome.storage.sync (cross-device)

   FIX ①: API key + provider config lives in storage.sync.
   This means once you set your key on your work computer, it
   automatically works on your home computer too.
   ---------------------------------------------------------------- */

async function getAIConfig() {
  const result = await chrome.storage.sync.get(SYNC_KEYS.AI_CONFIG);
  return result[SYNC_KEYS.AI_CONFIG] || null;
}

async function saveAIConfig(config) {
  await chrome.storage.sync.set({ [SYNC_KEYS.AI_CONFIG]: config });
}

async function getCustomRules() {
  const result = await chrome.storage.sync.get(SYNC_KEYS.CUSTOM_RULES);
  return result[SYNC_KEYS.CUSTOM_RULES] || '';
}

async function saveCustomRules(rules) {
  await chrome.storage.sync.set({ [SYNC_KEYS.CUSTOM_RULES]: rules });
}


/* ----------------------------------------------------------------
   AI MISSION CACHE — chrome.storage.local (machine-local)

   The cache stores the last AI grouping alongside a "fingerprint"
   of the tab set that produced it. If the fingerprint matches,
   we serve the cached result instantly (zero tokens).

   Fingerprint = sorted list of "title::url" joined with |
   ---------------------------------------------------------------- */

function computeFingerprint(tabs) {
  return tabs
    .map(t => `${t.title || ''}::${t.url || ''}`)
    .sort()
    .join('|');
}

async function getCachedMissions(fingerprint) {
  const result = await chrome.storage.local.get(LOCAL_KEYS.MISSION_CACHE);
  const cache  = result[LOCAL_KEYS.MISSION_CACHE];
  if (cache && cache.fingerprint === fingerprint) return cache.missions;
  return null;
}

async function setCachedMissions(fingerprint, missions) {
  await chrome.storage.local.set({
    [LOCAL_KEYS.MISSION_CACHE]: { fingerprint, missions, cachedAt: Date.now() },
  });
}

async function clearMissionCache() {
  await chrome.storage.local.remove(LOCAL_KEYS.MISSION_CACHE);
}


/* ----------------------------------------------------------------
   AI GROUPING ENGINE

   FIX ②: AI runs directly in the extension background via fetch()
   to the user's configured LLM provider. No local server needed.

   FIX ③ (privacy): We only send tab titles + URLs to the AI.
   The privacy notice in the UI is clear about this.

   Response shape:
   {
     missions: [
       { name: "...", emoji: "...", tabUrls: ["https://..."] },
       ...
     ],
     wittyComment: "..."
   }
   ---------------------------------------------------------------- */

async function organizeWithAI(tabs) {
  const config = await getAIConfig();
  if (!config || !config.apiKey) {
    return { error: 'no-config' };
  }

  const fingerprint = computeFingerprint(tabs);
  const cached      = await getCachedMissions(fingerprint);
  if (cached) return { missions: cached, wittyComment: null, fromCache: true };

  const customRules = await getCustomRules();

  const tabList = tabs
    .map((t, i) => `[${i}] ${t.title || '(no title)'} — ${t.url}`)
    .join('\n');

  const systemPrompt = `You are a tab organizer. Group browser tabs into named "missions" based on what the user is actually working on. Each mission should have a short memorable name (2–4 words), a relevant emoji, and a list of tab URLs that belong to it.

Rules:
- Merge tabs that are clearly part of the same task or project.
- Do not create missions with only 1 tab unless it is truly standalone.
- If there are tabs with no clear pattern, put them in a "Miscellaneous" mission.
- Every tab must appear in exactly one mission.
- Return ONLY valid JSON, no markdown fences, no explanation.
${customRules ? `\nUser's custom rules:\n${customRules}` : ''}

Response format:
{
  "missions": [
    { "name": "Mission Name", "emoji": "🔬", "tabUrls": ["https://..."] }
  ],
  "wittyComment": "A short, clever one-liner about the user's tab habits (max 15 words)"
}`;

  const userMessage = `Here are my open tabs:\n${tabList}`;

  try {
    const baseUrl = (config.baseUrl || 'https://api.openai.com').replace(/\/$/, '');
    const model   = config.model || 'gpt-4o-mini';

    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 2000,
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user',   content: userMessage },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      if (res.status === 401) return { error: 'auth-failed' };
      if (res.status === 429) return { error: 'rate-limited' };
      return { error: 'api-error', detail: errText };
    }

    const data    = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const cleaned = content.replace(/```json|```/g, '').trim();
    const parsed  = JSON.parse(cleaned);

    if (!parsed.missions || !Array.isArray(parsed.missions)) {
      return { error: 'bad-response' };
    }

    await setCachedMissions(fingerprint, parsed.missions);
    return { missions: parsed.missions, wittyComment: parsed.wittyComment || null };

  } catch (err) {
    if (err instanceof SyntaxError) return { error: 'bad-json' };
    return { error: 'network', detail: err.message };
  }
}

/* ----------------------------------------------------------------
   AI MISSION STATE
   In-memory store for current AI missions.
   Supports partial re-grouping (FIX ③).
   ---------------------------------------------------------------- */

let aiMissions     = [];      // current mission grouping
let aiWittyComment = '';
let aiMode         = false;   // true = showing AI missions, false = domain view

/* ----------------------------------------------------------------
   UI HELPERS
   ---------------------------------------------------------------- */

function playCloseSound() {
  try {
    const ctx      = new (window.AudioContext || window.webkitAudioContext)();
    const t        = ctx.currentTime;
    const duration = 0.25;
    const buffer   = ctx.createBuffer(1, ctx.sampleRate * duration, ctx.sampleRate);
    const data     = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const pos = i / data.length;
      const env = pos < 0.1 ? pos / 0.1 : Math.pow(1 - (pos - 0.1) / 0.9, 1.5);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type  = 'bandpass';
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(4000, t);
    filter.frequency.exponentialRampToValueAtTime(400, t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(t);
    setTimeout(() => ctx.close(), 500);
  } catch {}
}

function shootConfetti(x, y) {
  const colors = ['#c8713a','#e8a070','#5a7a62','#8aaa92','#5a6b7a','#8a9baa','#d4b896','#b35a5a'];
  for (let i = 0; i < 17; i++) {
    const el     = document.createElement('div');
    const isCircle = Math.random() > 0.5;
    const size   = 5 + Math.random() * 6;
    const color  = colors[Math.floor(Math.random() * colors.length)];
    el.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${size}px;height:${size}px;background:${color};border-radius:${isCircle?'50%':'2px'};pointer-events:none;z-index:9999;transform:translate(-50%,-50%);opacity:1;`;
    document.body.appendChild(el);
    const angle = Math.random() * Math.PI * 2;
    const speed = 60 + Math.random() * 120;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed - 80;
    const gravity  = 200;
    const startTime = performance.now();
    const duration  = 700 + Math.random() * 200;
    function frame(now) {
      const elapsed  = (now - startTime) / 1000;
      const progress = elapsed / (duration / 1000);
      if (progress >= 1) { el.remove(); return; }
      const px      = vx * elapsed;
      const py      = vy * elapsed + 0.5 * gravity * elapsed * elapsed;
      const opacity = progress < 0.5 ? 1 : 1 - (progress - 0.5) * 2;
      const rotate  = elapsed * 200 * (isCircle ? 0 : 1);
      el.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px)) rotate(${rotate}deg)`;
      el.style.opacity   = opacity;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
}

function animateCardOut(card) {
  if (!card) return;
  const rect = card.getBoundingClientRect();
  shootConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2);
  card.classList.add('closing');
  setTimeout(() => { card.remove(); checkAndShowEmptyState(); }, 300);
}

function showToast(message, type = '') {
  const toast   = document.getElementById('toast');
  const toastTx = document.getElementById('toastText');
  if (!toast || !toastTx) return;
  toastTx.textContent = message;
  toast.className = 'toast visible' + (type ? ' toast-' + type : '');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('visible'), 2800);
}

function checkAndShowEmptyState() {
  const missionsEl = document.getElementById('openTabsMissions');
  if (!missionsEl) return;
  const remaining = missionsEl.querySelectorAll('.mission-card:not(.closing)').length;
  if (remaining > 0) return;
  missionsEl.innerHTML = `
    <div class="missions-empty-state">
      <div class="empty-checkmark">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" />
        </svg>
      </div>
      <div class="empty-title">Inbox zero, but for tabs.</div>
      <div class="empty-subtitle">You're free.</div>
    </div>`;
  const countEl = document.getElementById('openTabsSectionCount');
  if (countEl) countEl.textContent = '0 domains';
}

function timeAgo(dateStr) {
  if (!dateStr) return '';
  const then      = new Date(dateStr);
  const now       = new Date();
  const diffMins  = Math.floor((now - then) / 60000);
  const diffHours = Math.floor((now - then) / 3600000);
  const diffDays  = Math.floor((now - then) / 86400000);
  if (diffMins < 1)   return 'just now';
  if (diffMins < 60)  return diffMins + ' min ago';
  if (diffHours < 24) return diffHours + ' hr' + (diffHours !== 1 ? 's' : '') + ' ago';
  if (diffDays === 1) return 'yesterday';
  return diffDays + ' days ago';
}

function getGreeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function getDateDisplay() {
  return new Date().toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
}


/* ----------------------------------------------------------------
   DOMAIN & TITLE CLEANUP HELPERS  (unchanged from v1)
   ---------------------------------------------------------------- */

const FRIENDLY_DOMAINS = {
  'github.com':'GitHub','www.github.com':'GitHub','gist.github.com':'GitHub Gist',
  'youtube.com':'YouTube','www.youtube.com':'YouTube','music.youtube.com':'YouTube Music',
  'x.com':'X','www.x.com':'X','twitter.com':'X','www.twitter.com':'X',
  'reddit.com':'Reddit','www.reddit.com':'Reddit','old.reddit.com':'Reddit',
  'substack.com':'Substack','www.substack.com':'Substack',
  'medium.com':'Medium','www.medium.com':'Medium',
  'linkedin.com':'LinkedIn','www.linkedin.com':'LinkedIn',
  'stackoverflow.com':'Stack Overflow','www.stackoverflow.com':'Stack Overflow',
  'news.ycombinator.com':'Hacker News',
  'google.com':'Google','www.google.com':'Google',
  'mail.google.com':'Gmail','docs.google.com':'Google Docs',
  'drive.google.com':'Google Drive','calendar.google.com':'Google Calendar',
  'meet.google.com':'Google Meet','gemini.google.com':'Gemini',
  'chatgpt.com':'ChatGPT','www.chatgpt.com':'ChatGPT','chat.openai.com':'ChatGPT',
  'claude.ai':'Claude','www.claude.ai':'Claude','code.claude.com':'Claude Code',
  'notion.so':'Notion','www.notion.so':'Notion',
  'figma.com':'Figma','www.figma.com':'Figma',
  'slack.com':'Slack','app.slack.com':'Slack',
  'discord.com':'Discord','www.discord.com':'Discord',
  'wikipedia.org':'Wikipedia','en.wikipedia.org':'Wikipedia',
  'amazon.com':'Amazon','www.amazon.com':'Amazon',
  'netflix.com':'Netflix','www.netflix.com':'Netflix',
  'spotify.com':'Spotify','open.spotify.com':'Spotify',
  'vercel.com':'Vercel','www.vercel.com':'Vercel',
  'npmjs.com':'npm','www.npmjs.com':'npm',
  'developer.mozilla.org':'MDN','arxiv.org':'arXiv','www.arxiv.org':'arXiv',
  'huggingface.co':'Hugging Face','www.huggingface.co':'Hugging Face',
  'producthunt.com':'Product Hunt','www.producthunt.com':'Product Hunt',
  'xiaohongshu.com':'RedNote','www.xiaohongshu.com':'RedNote',
  'local-files':'Local Files',
};

function friendlyDomain(hostname) {
  if (!hostname) return '';
  if (FRIENDLY_DOMAINS[hostname]) return FRIENDLY_DOMAINS[hostname];
  if (hostname.endsWith('.substack.com') && hostname !== 'substack.com')
    return capitalize(hostname.replace('.substack.com', '')) + "'s Substack";
  if (hostname.endsWith('.github.io'))
    return capitalize(hostname.replace('.github.io', '')) + ' (GitHub Pages)';
  let clean = hostname
    .replace(/^www\./, '')
    .replace(/\.(com|org|net|io|co|ai|dev|app|so|me|xyz|info|us|uk|co\.uk|co\.jp)$/, '');
  return clean.split('.').map(capitalize).join(' ');
}

function capitalize(str) { return str ? str.charAt(0).toUpperCase() + str.slice(1) : ''; }

function stripTitleNoise(title) {
  if (!title) return '';
  title = title.replace(/^\(\d+\+?\)\s*/, '');
  title = title.replace(/\s*\([\d,]+\+?\)\s*/g, ' ');
  title = title.replace(/\s*[\-\u2010-\u2015]\s*[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  title = title.replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  title = title.replace(/\s+on X:\s*/, ': ');
  title = title.replace(/\s*\/\s*X\s*$/, '');
  return title.trim();
}

function cleanTitle(title, hostname) {
  if (!title || !hostname) return title || '';
  const friendly = friendlyDomain(hostname);
  const domain   = hostname.replace(/^www\./, '');
  const seps     = [' - ', ' | ', ' — ', ' · ', ' – '];
  for (const sep of seps) {
    const idx = title.lastIndexOf(sep);
    if (idx === -1) continue;
    const suffix    = title.slice(idx + sep.length).trim();
    const suffixLow = suffix.toLowerCase();
    if (suffixLow === domain.toLowerCase() || suffixLow === friendly.toLowerCase() ||
        suffixLow === domain.replace(/\.\w+$/, '').toLowerCase() ||
        domain.toLowerCase().includes(suffixLow) || friendly.toLowerCase().includes(suffixLow)) {
      const cleaned = title.slice(0, idx).trim();
      if (cleaned.length >= 5) return cleaned;
    }
  }
  return title;
}

function smartTitle(title, url) {
  if (!url) return title || '';
  let pathname = '', hostname = '';
  try { const u = new URL(url); pathname = u.pathname; hostname = u.hostname; } catch { return title || ''; }
  const titleIsUrl = !title || title === url || title.startsWith(hostname) || title.startsWith('http');
  if ((hostname === 'x.com' || hostname === 'twitter.com' || hostname === 'www.x.com') && pathname.includes('/status/')) {
    const username = pathname.split('/')[1];
    if (username) return titleIsUrl ? `Post by @${username}` : title;
  }
  if (hostname === 'github.com' || hostname === 'www.github.com') {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const [owner, repo, ...rest] = parts;
      if (rest[0] === 'issues' && rest[1]) return `${owner}/${repo} Issue #${rest[1]}`;
      if (rest[0] === 'pull'   && rest[1]) return `${owner}/${repo} PR #${rest[1]}`;
      if (rest[0] === 'blob' || rest[0] === 'tree') return `${owner}/${repo} — ${rest.slice(2).join('/')}`;
      if (titleIsUrl) return `${owner}/${repo}`;
    }
  }
  if ((hostname === 'www.youtube.com' || hostname === 'youtube.com') && pathname === '/watch') {
    if (titleIsUrl) return 'YouTube Video';
  }
  if ((hostname === 'www.reddit.com' || hostname === 'reddit.com' || hostname === 'old.reddit.com') && pathname.includes('/comments/')) {
    const parts  = pathname.split('/').filter(Boolean);
    const subIdx = parts.indexOf('r');
    if (subIdx !== -1 && parts[subIdx + 1]) { if (titleIsUrl) return `r/${parts[subIdx + 1]} post`; }
  }
  return title || url;
}


/* ----------------------------------------------------------------
   SVG ICONS
   ---------------------------------------------------------------- */
const ICONS = {
  tabs:    `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M3 8.25V18a2.25 2.25 0 0 0 2.25 2.25h13.5A2.25 2.25 0 0 0 21 18V8.25m-18 0V6a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 6v2.25m-18 0h18" /></svg>`,
  close:   `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>`,
  archive: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z" /></svg>`,
  focus:   `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 19.5 15-15m0 0H8.25m11.25 0v11.25" /></svg>`,
  ai:      `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456Z" /></svg>`,
  edit:    `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" /><path stroke-linecap="round" stroke-linejoin="round" d="M19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" /></svg>`,
  refresh: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" /></svg>`,
  window:  `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M3 4.5h14.25M3 9h9.75M3 13.5h5.25m5.25-.75L17.25 9m0 0L21 12.75M17.25 9v12" /></svg>`,
  settings:`<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" /><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></svg>`,
};


/* ----------------------------------------------------------------
   IN-MEMORY STORE
   ---------------------------------------------------------------- */
let domainGroups = [];


/* ----------------------------------------------------------------
   FILTER HELPERS
   ---------------------------------------------------------------- */

function getRealTabs() {
  return openTabs.filter(t => {
    const url = t.url || '';
    return !url.startsWith('chrome://') && !url.startsWith('chrome-extension://') &&
           !url.startsWith('about:') && !url.startsWith('edge://') && !url.startsWith('brave://');
  });
}

function checkTabOutDupes() {
  const tabOutTabs = openTabs.filter(t => t.isTabOut);
  const banner     = document.getElementById('tabOutDupeBanner');
  const countEl    = document.getElementById('tabOutDupeCount');
  if (!banner) return;
  if (tabOutTabs.length > 1) {
    if (countEl) countEl.textContent = tabOutTabs.length;
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}


/* ----------------------------------------------------------------
   OVERFLOW CHIPS
   ---------------------------------------------------------------- */

function buildOverflowChips(hiddenTabs, urlCounts = {}) {
  const hiddenChips = hiddenTabs.map(tab => buildChipHtml(tab, urlCounts)).join('');
  return `
    <div class="page-chips-overflow" style="display:none">${hiddenChips}</div>
    <div class="page-chip page-chip-overflow clickable" data-action="expand-chips">
      <span class="chip-text">+${hiddenTabs.length} more</span>
    </div>`;
}

function buildChipHtml(tab, urlCounts = {}, groupDomain = '') {
  let label    = cleanTitle(smartTitle(stripTitleNoise(tab.title || ''), tab.url), groupDomain);
  try {
    const parsed = new URL(tab.url);
    if (parsed.hostname === 'localhost' && parsed.port) label = `${parsed.port} ${label}`;
  } catch {}
  const count     = urlCounts[tab.url] || 1;
  const dupeTag   = count > 1 ? ` <span class="chip-dupe-badge">(${count}x)</span>` : '';
  const chipClass = count > 1 ? ' chip-has-dupes' : '';
  const safeUrl   = (tab.url || '').replace(/"/g, '&quot;');
  const safeTitle = label.replace(/"/g, '&quot;');
  let domain = '';
  try { domain = new URL(tab.url).hostname; } catch {}
  const faviconUrl = domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=16` : '';
  return `<div class="page-chip clickable${chipClass}" data-action="focus-tab" data-tab-url="${safeUrl}" title="${safeTitle}" draggable="true" data-tab-title="${safeTitle}">
    ${faviconUrl ? `<img class="chip-favicon" src="${faviconUrl}" alt="" onerror="this.style.display='none'">` : ''}
    <span class="chip-text">${label}</span>${dupeTag}
    <div class="chip-actions">
      <button class="chip-action chip-save" data-action="defer-single-tab" data-tab-url="${safeUrl}" data-tab-title="${safeTitle}" title="Save for later">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0 1 11.186 0Z" /></svg>
      </button>
      <button class="chip-action chip-close" data-action="close-single-tab" data-tab-url="${safeUrl}" title="Close this tab">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2.5" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
      </button>
    </div>
  </div>`;
}


/* ----------------------------------------------------------------
   DOMAIN CARD RENDERER  (FIX ⑤: window badge added)
   ---------------------------------------------------------------- */

function renderDomainCard(group) {
  const tabs      = group.tabs || [];
  const tabCount  = tabs.length;
  const isLanding = group.domain === '__landing-pages__';
  const stableId  = 'domain-' + group.domain.replace(/[^a-z0-9]/g, '-');

  // Count duplicates
  const urlCounts   = {};
  for (const tab of tabs) urlCounts[tab.url] = (urlCounts[tab.url] || 0) + 1;
  const dupeUrls    = Object.entries(urlCounts).filter(([, c]) => c > 1);
  const hasDupes    = dupeUrls.length > 0;
  const totalExtras = dupeUrls.reduce((s, [, c]) => s + c - 1, 0);

  // FIX ⑤: Count distinct windows
  const windowIds     = [...new Set(tabs.map(t => t.windowId))];
  const multiWindow   = windowIds.length > 1;
  const windowBadge   = multiWindow
    ? `<span class="open-tabs-badge window-badge" title="Tabs spread across ${windowIds.length} windows">
        ${ICONS.window} ${windowIds.length} windows
      </span>`
    : '';

  const tabBadge = `<span class="open-tabs-badge">
    ${ICONS.tabs} ${tabCount} tab${tabCount !== 1 ? 's' : ''} open
  </span>`;

  const dupeBadge = hasDupes
    ? `<span class="open-tabs-badge" style="color:var(--accent-amber);background:rgba(200,113,58,0.08);">
        ${totalExtras} duplicate${totalExtras !== 1 ? 's' : ''}
      </span>`
    : '';

  // Deduplicate for display
  const seen      = new Set();
  const uniqueTabs = [];
  for (const tab of tabs) { if (!seen.has(tab.url)) { seen.add(tab.url); uniqueTabs.push(tab); } }

  const visibleTabs = uniqueTabs.slice(0, 8);
  const extraCount  = uniqueTabs.length - visibleTabs.length;

  const pageChips = visibleTabs.map(tab => buildChipHtml(tab, urlCounts, group.domain)).join('')
    + (extraCount > 0 ? buildOverflowChips(uniqueTabs.slice(8), urlCounts) : '');

  let actionsHtml = `
    <button class="action-btn close-tabs" data-action="close-domain-tabs" data-domain-id="${stableId}">
      ${ICONS.close} Close all ${tabCount} tab${tabCount !== 1 ? 's' : ''}
    </button>`;

  if (hasDupes) {
    const dupeUrlsEncoded = dupeUrls.map(([url]) => encodeURIComponent(url)).join(',');
    actionsHtml += `
      <button class="action-btn" data-action="dedup-keep-one" data-dupe-urls="${dupeUrlsEncoded}">
        Close ${totalExtras} duplicate${totalExtras !== 1 ? 's' : ''}
      </button>`;
  }

  // Window breakdown hint for multi-window groups
  if (multiWindow) {
    actionsHtml += `
      <button class="action-btn" data-action="show-window-breakdown" data-domain-id="${stableId}" title="Show which tabs are in which window">
        ${ICONS.window} By window
      </button>`;
  }

  return `
    <div class="mission-card domain-card ${hasDupes ? 'has-amber-bar' : 'has-neutral-bar'}" data-domain-id="${stableId}" data-mission-name="${group.label || friendlyDomain(group.domain)}">
      <div class="status-bar"></div>
      <div class="mission-content">
        <div class="mission-top">
          <span class="mission-name">${isLanding ? 'Homepages' : (group.label || friendlyDomain(group.domain))}</span>
          ${tabBadge}${dupeBadge}${windowBadge}
        </div>
        <div class="mission-pages">${pageChips}</div>
        <div class="actions">${actionsHtml}</div>
      </div>
      <div class="mission-meta">
        <div class="mission-page-count">${tabCount}</div>
        <div class="mission-page-label">tabs</div>
      </div>
    </div>`;
}


/* ----------------------------------------------------------------
   AI MISSION CARD RENDERER (FIX ③: rename + re-group buttons)
   ---------------------------------------------------------------- */

function renderAIMissionCard(mission, missionIndex) {
  const tabs      = mission.tabs || [];
  const tabCount  = tabs.length;
  const stableId  = `ai-mission-${missionIndex}`;
  const emoji     = mission.emoji || '📌';

  // Window badge for AI missions too (FIX ⑤)
  const windowIds   = [...new Set(tabs.map(t => t.windowId).filter(Boolean))];
  const multiWindow = windowIds.length > 1;
  const windowBadge = multiWindow
    ? `<span class="open-tabs-badge window-badge">${ICONS.window} ${windowIds.length} windows</span>`
    : '';

  const tabBadge = `<span class="open-tabs-badge">${ICONS.tabs} ${tabCount} tab${tabCount !== 1 ? 's' : ''} open</span>`;

  const urlCounts = {};
  for (const tab of tabs) urlCounts[tab.url] = (urlCounts[tab.url] || 0) + 1;
  const uniqueTabs  = [...new Map(tabs.map(t => [t.url, t])).values()];
  const visibleTabs = uniqueTabs.slice(0, 8);
  const extraCount  = uniqueTabs.length - visibleTabs.length;

  const pageChips = visibleTabs.map(tab => buildChipHtml(tab, urlCounts)).join('')
    + (extraCount > 0 ? buildOverflowChips(uniqueTabs.slice(8), urlCounts) : '');

  return `
    <div class="mission-card ai-mission-card has-ai-bar" data-domain-id="${stableId}" data-mission-index="${missionIndex}" data-mission-name="${mission.name}">
      <div class="status-bar"></div>
      <div class="mission-content">
        <div class="mission-top">
          <span class="mission-name ai-mission-name">
            <span class="mission-emoji">${emoji}</span>
            <span class="mission-label" data-mission-index="${missionIndex}">${mission.name}</span>
            <button class="icon-btn rename-btn" data-action="rename-mission" data-mission-index="${missionIndex}" title="Rename this mission">
              ${ICONS.edit}
            </button>
          </span>
          ${tabBadge}${windowBadge}
        </div>
        <div class="mission-pages" id="${stableId}-pages">${pageChips}</div>
        <div class="actions">
          <button class="action-btn close-tabs" data-action="close-ai-mission" data-mission-index="${missionIndex}">
            ${ICONS.close} Close all ${tabCount} tab${tabCount !== 1 ? 's' : ''}
          </button>
          <button class="action-btn" data-action="regroup-mission" data-mission-index="${missionIndex}" title="Ask AI to re-split this mission">
            ${ICONS.refresh} Re-group
          </button>
        </div>
      </div>
      <div class="mission-meta">
        <div class="mission-page-count">${tabCount}</div>
        <div class="mission-page-label">tabs</div>
      </div>
    </div>`;
}


/* ----------------------------------------------------------------
   AI SETTINGS PANEL
   ---------------------------------------------------------------- */

async function renderAISettingsPanel() {
  const config      = await getAIConfig() || {};
  const customRules = await getCustomRules();
  const panel       = document.getElementById('aiSettingsPanel');
  if (!panel) return;

  panel.innerHTML = `
    <div class="ai-settings-inner">
      <div class="ai-settings-title">${ICONS.settings} AI Settings</div>

      <!-- FIX ④: Honest privacy statement -->
      <div class="ai-privacy-notice">
        <strong>Privacy:</strong> When you click "Organize with AI", your open tab titles and URLs
        are sent to your configured LLM provider. Nothing is stored on any server — only your browser
        and the LLM you choose see this data. Use a local model (e.g. Ollama) for 100% offline operation.
      </div>

      <div class="settings-row">
        <label>Provider base URL</label>
        <input id="aiBaseUrl" type="text" placeholder="https://api.openai.com" value="${config.baseUrl || ''}" />
        <div class="settings-hint">OpenAI, DeepSeek, Anthropic, OpenRouter, Ollama — any OpenAI-compatible API</div>
      </div>
      <div class="settings-row">
        <label>API Key</label>
        <input id="aiApiKey" type="password" placeholder="sk-..." value="${config.apiKey || ''}" />
        <div class="settings-hint">Stored in chrome.storage.sync — syncs across your devices automatically.</div>
      </div>
      <div class="settings-row">
        <label>Model</label>
        <input id="aiModel" type="text" placeholder="gpt-4o-mini" value="${config.model || ''}" />
        <div class="settings-hint">Cheap fast models work great: gpt-4o-mini, deepseek-chat, gemini-flash</div>
      </div>
      <div class="settings-row">
        <label>Custom grouping rules</label>
        <textarea id="aiCustomRules" rows="3" placeholder='e.g. "Treat all social media as one mission called Doom Scrolling. Group GitHub tabs by repository."'>${customRules}</textarea>
      </div>
      <div class="settings-actions">
        <button class="action-btn action-btn-primary" data-action="save-ai-settings">Save settings</button>
        <button class="action-btn" data-action="close-ai-settings">Cancel</button>
      </div>
    </div>`;
}


/* ----------------------------------------------------------------
   WINDOW BREAKDOWN MODAL (FIX ⑤)
   Shows a breakdown of tabs per window for a given domain group.
   ---------------------------------------------------------------- */

function showWindowBreakdown(group) {
  const byWindow = {};
  for (const tab of (group.tabs || [])) {
    const wid = tab.windowId || 'unknown';
    if (!byWindow[wid]) byWindow[wid] = [];
    byWindow[wid].push(tab);
  }

  const windowCount = Object.keys(byWindow).length;
  const rows = Object.entries(byWindow).map(([wid, tabs], i) => {
    const chips = tabs.map(t => {
      const label = cleanTitle(smartTitle(stripTitleNoise(t.title || ''), t.url), group.domain);
      return `<div class="window-tab-item">${label}</div>`;
    }).join('');
    return `<div class="window-group"><div class="window-group-label">Window ${i + 1} — ${tabs.length} tab${tabs.length !== 1 ? 's' : ''}</div>${chips}</div>`;
  }).join('');

  showModal(
    `${friendlyDomain(group.domain)} across ${windowCount} windows`,
    rows
  );
}

function showModal(title, bodyHtml) {
  let overlay = document.getElementById('tabOutModal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'tabOutModal';
    overlay.className = 'modal-overlay';
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = `
    <div class="modal-box">
      <div class="modal-header">
        <span class="modal-title">${title}</span>
        <button class="modal-close" data-action="close-modal">${ICONS.close}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>`;
  overlay.style.display = 'flex';
}

function closeModal() {
  const overlay = document.getElementById('tabOutModal');
  if (overlay) overlay.style.display = 'none';
}


/* ----------------------------------------------------------------
   SAVED FOR LATER — Render Checklist Column
   ---------------------------------------------------------------- */

async function renderDeferredColumn() {
  const column         = document.getElementById('deferredColumn');
  const list           = document.getElementById('deferredList');
  const empty          = document.getElementById('deferredEmpty');
  const countEl        = document.getElementById('deferredCount');
  const archiveEl      = document.getElementById('deferredArchive');
  const archiveCountEl = document.getElementById('archiveCount');
  const archiveList    = document.getElementById('archiveList');
  if (!column) return;

  try {
    const { active, archived } = await getSavedTabs();
    if (active.length === 0 && archived.length === 0) { column.style.display = 'none'; return; }
    column.style.display = 'block';
    if (active.length > 0) {
      countEl.textContent = `${active.length} item${active.length !== 1 ? 's' : ''}`;
      list.innerHTML = active.map(renderDeferredItem).join('');
      list.style.display = 'block';
      empty.style.display = 'none';
    } else {
      list.style.display = 'none';
      countEl.textContent = '';
      empty.style.display = 'block';
    }
    if (archived.length > 0) {
      archiveCountEl.textContent = `(${archived.length})`;
      archiveList.innerHTML = archived.map(renderArchiveItem).join('');
      archiveEl.style.display = 'block';
    } else {
      archiveEl.style.display = 'none';
    }
  } catch (err) {
    console.warn('[tabflow] Could not load saved tabs:', err);
    column.style.display = 'none';
  }
}

function renderDeferredItem(item) {
  let domain = '';
  try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}
  const faviconUrl = `https://www.google.com/s2/favicons?domain=${domain}&sz=16`;
  return `
    <div class="deferred-item" data-deferred-id="${item.id}">
      <input type="checkbox" class="deferred-checkbox" data-action="check-deferred" data-deferred-id="${item.id}">
      <div class="deferred-info">
        <a href="${item.url}" target="_blank" rel="noopener" class="deferred-title" title="${(item.title||'').replace(/"/g,'&quot;')}">
          <img src="${faviconUrl}" alt="" style="width:14px;height:14px;vertical-align:-2px;margin-right:4px" onerror="this.style.display='none'">${item.title || item.url}
        </a>
        <div class="deferred-meta"><span>${domain}</span><span>${timeAgo(item.savedAt)}</span></div>
      </div>
      <button class="deferred-dismiss" data-action="dismiss-deferred" data-deferred-id="${item.id}" title="Dismiss">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
      </button>
    </div>`;
}

function renderArchiveItem(item) {
  const ago = item.completedAt ? timeAgo(item.completedAt) : timeAgo(item.savedAt);
  return `
    <div class="archive-item">
      <a href="${item.url}" target="_blank" rel="noopener" class="archive-item-title" title="${(item.title||'').replace(/"/g,'&quot;')}">${item.title || item.url}</a>
      <span class="archive-item-date">${ago}</span>
    </div>`;
}


/* ----------------------------------------------------------------
   MAIN DASHBOARD RENDERER
   ---------------------------------------------------------------- */

async function renderStaticDashboard() {
  const greetingEl = document.getElementById('greeting');
  const dateEl     = document.getElementById('dateDisplay');
  if (greetingEl) greetingEl.textContent = getGreeting();
  if (dateEl)     dateEl.textContent     = getDateDisplay();

  await fetchOpenTabs();
  const realTabs = getRealTabs();

  // Landing page detection
  const LANDING_PAGE_PATTERNS = [
    { hostname: 'mail.google.com',     test: (p, h) => !h.includes('#inbox/') && !h.includes('#sent/') && !h.includes('#search/') },
    { hostname: 'x.com',               pathExact: ['/home'] },
    { hostname: 'www.linkedin.com',    pathExact: ['/'] },
    { hostname: 'github.com',          pathExact: ['/'] },
    { hostname: 'www.youtube.com',     pathExact: ['/'] },
    ...(typeof LOCAL_LANDING_PAGE_PATTERNS !== 'undefined' ? LOCAL_LANDING_PAGE_PATTERNS : []),
  ];

  function isLandingPage(url) {
    try {
      const parsed = new URL(url);
      return LANDING_PAGE_PATTERNS.some(p => {
        const hostnameMatch = p.hostname ? parsed.hostname === p.hostname
          : p.hostnameEndsWith ? parsed.hostname.endsWith(p.hostnameEndsWith) : false;
        if (!hostnameMatch) return false;
        if (p.test)       return p.test(parsed.pathname, url);
        if (p.pathPrefix) return parsed.pathname.startsWith(p.pathPrefix);
        if (p.pathExact)  return p.pathExact.includes(parsed.pathname);
        return parsed.pathname === '/';
      });
    } catch { return false; }
  }

  domainGroups = [];
  const groupMap    = {};
  const landingTabs = [];
  const customGroups = typeof LOCAL_CUSTOM_GROUPS !== 'undefined' ? LOCAL_CUSTOM_GROUPS : [];

  function matchCustomGroup(url) {
    try {
      const parsed = new URL(url);
      return customGroups.find(r => {
        const hostMatch = r.hostname ? parsed.hostname === r.hostname
          : r.hostnameEndsWith ? parsed.hostname.endsWith(r.hostnameEndsWith) : false;
        if (!hostMatch) return false;
        if (r.pathPrefix) return parsed.pathname.startsWith(r.pathPrefix);
        return true;
      }) || null;
    } catch { return null; }
  }

  for (const tab of realTabs) {
    try {
      if (isLandingPage(tab.url)) { landingTabs.push(tab); continue; }
      const customRule = matchCustomGroup(tab.url);
      if (customRule) {
        const key = customRule.groupKey;
        if (!groupMap[key]) groupMap[key] = { domain: key, label: customRule.groupLabel, tabs: [] };
        groupMap[key].tabs.push(tab);
        continue;
      }
      let hostname = tab.url && tab.url.startsWith('file://') ? 'local-files' : new URL(tab.url).hostname;
      if (!hostname) continue;
      if (!groupMap[hostname]) groupMap[hostname] = { domain: hostname, tabs: [] };
      groupMap[hostname].tabs.push(tab);
    } catch {}
  }

  if (landingTabs.length > 0) groupMap['__landing-pages__'] = { domain: '__landing-pages__', tabs: landingTabs };

  const landingHostnames = new Set(LANDING_PAGE_PATTERNS.map(p => p.hostname).filter(Boolean));
  const landingSuffixes  = LANDING_PAGE_PATTERNS.map(p => p.hostnameEndsWith).filter(Boolean);
  function isLandingDomain(domain) {
    return landingHostnames.has(domain) || landingSuffixes.some(s => domain.endsWith(s));
  }

  domainGroups = Object.values(groupMap).sort((a, b) => {
    const aL = a.domain === '__landing-pages__', bL = b.domain === '__landing-pages__';
    if (aL !== bL) return aL ? -1 : 1;
    const aP = isLandingDomain(a.domain), bP = isLandingDomain(b.domain);
    if (aP !== bP) return aP ? -1 : 1;
    return b.tabs.length - a.tabs.length;
  });

  const openTabsSection      = document.getElementById('openTabsSection');
  const openTabsMissionsEl   = document.getElementById('openTabsMissions');
  const openTabsSectionCount = document.getElementById('openTabsSectionCount');
  const openTabsSectionTitle = document.getElementById('openTabsSectionTitle');

  if (domainGroups.length > 0 && openTabsSection) {
    if (openTabsSectionTitle) openTabsSectionTitle.textContent = 'Open tabs';
    openTabsSectionCount.innerHTML = `${domainGroups.length} domain${domainGroups.length !== 1 ? 's' : ''} &nbsp;&middot;&nbsp; <button class="action-btn close-tabs" data-action="close-all-open-tabs" style="font-size:11px;padding:3px 10px;">${ICONS.close} Close all ${realTabs.length} tabs</button>`;
    openTabsMissionsEl.innerHTML = domainGroups.map(g => renderDomainCard(g)).join('');
    openTabsSection.style.display = 'block';
  } else if (openTabsSection) {
    openTabsSection.style.display = 'none';
  }

  // Update AI button availability
  updateAIButtonState();

  const statTabs = document.getElementById('statTabs');
  if (statTabs) statTabs.textContent = openTabs.length;

  checkTabOutDupes();
  await renderDeferredColumn();
}

async function renderAIDashboard() {
  // Map missions back to tab objects
  const realTabs  = getRealTabs();
  const tabsByUrl = {};
  for (const tab of realTabs) tabsByUrl[tab.url] = tab;

  aiMissions = aiMissions.map(m => ({
    ...m,
    tabs: (m.tabUrls || []).map(url => tabsByUrl[url]).filter(Boolean),
  }));

  const openTabsSection      = document.getElementById('openTabsSection');
  const openTabsMissionsEl   = document.getElementById('openTabsMissions');
  const openTabsSectionCount = document.getElementById('openTabsSectionCount');
  const openTabsSectionTitle = document.getElementById('openTabsSectionTitle');

  if (openTabsSectionTitle) openTabsSectionTitle.textContent = 'AI missions';

  const totalTabs = aiMissions.reduce((s, m) => s + (m.tabs || []).length, 0);
  openTabsSectionCount.innerHTML = `${aiMissions.length} mission${aiMissions.length !== 1 ? 's' : ''} &nbsp;&middot;&nbsp; ${totalTabs} tabs &nbsp;&middot;&nbsp; <button class="action-btn" data-action="exit-ai-mode" style="font-size:11px;padding:3px 10px;">${ICONS.refresh} Back to domains</button>`;

  openTabsMissionsEl.innerHTML = aiMissions.map((m, i) => renderAIMissionCard(m, i)).join('');
  openTabsSection.style.display = 'block';

  // Show witty comment if present
  const commentEl = document.getElementById('aiWittyComment');
  if (commentEl && aiWittyComment) {
    commentEl.textContent = aiWittyComment;
    commentEl.style.display = 'block';
  } else if (commentEl) {
    commentEl.style.display = 'none';
  }
}

async function updateAIButtonState() {
  const btn    = document.getElementById('organizeAIBtn');
  const config = await getAIConfig();
  if (!btn) return;
  if (!config || !config.apiKey) {
    btn.title = 'Set up your API key in AI Settings first';
    btn.classList.add('btn-needs-config');
  } else {
    btn.title = 'Organize tabs into AI missions';
    btn.classList.remove('btn-needs-config');
  }
}

async function renderDashboard() {
  if (aiMode) {
    await renderAIDashboard();
  } else {
    await renderStaticDashboard();
  }
}


/* ----------------------------------------------------------------
   EVENT HANDLERS
   ---------------------------------------------------------------- */

document.addEventListener('click', async (e) => {
  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;

  // ---- Modal close ----
  if (action === 'close-modal') { closeModal(); return; }

  // ---- AI organize ----
  if (action === 'organize-ai') {
    const config = await getAIConfig();
    if (!config || !config.apiKey) {
      // Open settings if not configured
      document.getElementById('aiSettingsPanel').style.display = 'block';
      await renderAISettingsPanel();
      return;
    }

    const btn = document.getElementById('organizeAIBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Thinking…'; }

    const realTabs  = getRealTabs();
    const result    = await organizeWithAI(realTabs);

    if (btn) { btn.disabled = false; btn.innerHTML = `${ICONS.ai} Organize with AI`; }

    if (result.error) {
      const msgs = {
        'no-config':   'Add your API key in AI Settings first.',
        'auth-failed': 'API key rejected. Check your key in AI Settings.',
        'rate-limited':'Rate limited. Try again in a moment.',
        'bad-response':'AI returned an unexpected format. Try again.',
        'bad-json':    'AI response could not be parsed. Try again.',
        'network':     'Network error. Check your connection.',
        'api-error':   'API error. Check your provider settings.',
      };
      showToast(msgs[result.error] || 'Something went wrong. Try again.', 'error');
      return;
    }

    aiMissions     = result.missions;
    aiWittyComment = result.wittyComment || '';
    aiMode         = true;

    if (result.fromCache) showToast('Loaded from cache (same tabs as last time)');
    else showToast('Missions created! ✨');

    await renderAIDashboard();
    return;
  }

  // ---- Exit AI mode ----
  if (action === 'exit-ai-mode') {
    aiMode = false;
    const commentEl = document.getElementById('aiWittyComment');
    if (commentEl) commentEl.style.display = 'none';
    await renderStaticDashboard();
    return;
  }

  // ---- Open AI settings ----
  if (action === 'open-ai-settings') {
    const panel = document.getElementById('aiSettingsPanel');
    if (!panel) return;
    const isVisible = panel.style.display === 'block';
    panel.style.display = isVisible ? 'none' : 'block';
    if (!isVisible) await renderAISettingsPanel();
    return;
  }

  // ---- Save AI settings ----
  if (action === 'save-ai-settings') {
    const apiKey  = document.getElementById('aiApiKey')?.value?.trim();
    const baseUrl = document.getElementById('aiBaseUrl')?.value?.trim();
    const model   = document.getElementById('aiModel')?.value?.trim();
    const rules   = document.getElementById('aiCustomRules')?.value?.trim();
    await saveAIConfig({ apiKey, baseUrl, model });
    if (rules !== undefined) await saveCustomRules(rules);
    await clearMissionCache(); // clear cache when config changes
    document.getElementById('aiSettingsPanel').style.display = 'none';
    showToast('AI settings saved ✓');
    await updateAIButtonState();
    return;
  }

  // ---- Close AI settings ----
  if (action === 'close-ai-settings') {
    document.getElementById('aiSettingsPanel').style.display = 'none';
    return;
  }

  // ---- Rename AI mission (FIX ③) ----
  if (action === 'rename-mission') {
    const idx     = parseInt(actionEl.dataset.missionIndex, 10);
    const mission = aiMissions[idx];
    if (!mission) return;

    const labelEl = document.querySelector(`.mission-label[data-mission-index="${idx}"]`);
    if (!labelEl) return;

    const input = document.createElement('input');
    input.type  = 'text';
    input.value = mission.name;
    input.className = 'mission-rename-input';
    labelEl.replaceWith(input);
    input.focus();
    input.select();

    const commit = async () => {
      const newName = input.value.trim() || mission.name;
      aiMissions[idx].name = newName;
      const span       = document.createElement('span');
      span.className   = 'mission-label';
      span.dataset.missionIndex = idx;
      span.textContent = newName;
      input.replaceWith(span);
      // Update cache with new name
      const fingerprint = computeFingerprint(getRealTabs());
      await setCachedMissions(fingerprint, aiMissions);
    };

    input.addEventListener('blur',  commit);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); commit(); } if (ev.key === 'Escape') { input.value = mission.name; commit(); } });
    return;
  }

  // ---- Re-group a single AI mission (FIX ③) ----
  if (action === 'regroup-mission') {
    const idx     = parseInt(actionEl.dataset.missionIndex, 10);
    const mission = aiMissions[idx];
    if (!mission) return;

    const config = await getAIConfig();
    if (!config || !config.apiKey) { showToast('Add your API key in AI Settings first.'); return; }

    actionEl.disabled = true;
    actionEl.textContent = 'Regrouping…';

    const missionTabs = mission.tabs || [];
    const tabList     = missionTabs.map((t, i) => `[${i}] ${t.title || ''} — ${t.url}`).join('\n');
    const customRules = await getCustomRules();

    const systemPrompt = `You are a tab organizer. The user thinks the following tabs might belong to multiple missions. 
Re-split them into 2–4 sub-missions (or keep as 1 if they really do belong together).
Return ONLY valid JSON with this shape:
{ "missions": [{ "name": "...", "emoji": "...", "tabUrls": ["..."] }] }
${customRules ? `\nUser's custom rules:\n${customRules}` : ''}`;

    try {
      const baseUrl = (config.baseUrl || 'https://api.openai.com').replace(/\/$/, '');
      const res     = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model:       config.model || 'gpt-4o-mini',
          max_tokens:  800,
          temperature: 0.3,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user',   content: tabList },
          ],
        }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data    = await res.json();
      const content = data?.choices?.[0]?.message?.content || '';
      const parsed  = JSON.parse(content.replace(/```json|```/g, '').trim());

      if (parsed.missions && parsed.missions.length > 0) {
        // Replace this mission with the new sub-missions
        aiMissions.splice(idx, 1, ...parsed.missions);
        // Update cache
        const fingerprint = computeFingerprint(getRealTabs());
        await setCachedMissions(fingerprint, aiMissions);
        await renderAIDashboard();
        showToast(`Split into ${parsed.missions.length} missions`);
      } else {
        showToast('Nothing to split — they belong together.');
      }
    } catch (err) {
      showToast('Re-group failed. Try again.');
    } finally {
      actionEl.disabled    = false;
      actionEl.innerHTML   = `${ICONS.refresh} Re-group`;
    }
    return;
  }

  // ---- Close an AI mission ----
  if (action === 'close-ai-mission') {
    const idx  = parseInt(actionEl.dataset.missionIndex, 10);
    const mission = aiMissions[idx];
    if (!mission) return;
    const urls = (mission.tabs || []).map(t => t.url);
    await closeTabsExact(urls);
    playCloseSound();
    const card = actionEl.closest('.mission-card');
    if (card) animateCardOut(card);
    aiMissions.splice(idx, 1);
    showToast(`Closed ${urls.length} tab${urls.length !== 1 ? 's' : ''}`);
    const statTabs = document.getElementById('statTabs');
    if (statTabs) statTabs.textContent = openTabs.length;
    return;
  }

  // ---- Close duplicate TabFlow tabs ----
  if (action === 'close-tabout-dupes') {
    await closeTabOutDupes();
    playCloseSound();
    const banner = document.getElementById('tabOutDupeBanner');
    if (banner) { banner.style.transition = 'opacity 0.4s'; banner.style.opacity = '0'; setTimeout(() => { banner.style.display = 'none'; banner.style.opacity = '1'; }, 400); }
    showToast('Closed extra TabFlow tabs');
    return;
  }

  const card = actionEl.closest('.mission-card');

  // ---- Expand overflow chips ----
  if (action === 'expand-chips') {
    const overflowContainer = actionEl.parentElement.querySelector('.page-chips-overflow');
    if (overflowContainer) { overflowContainer.style.display = 'contents'; actionEl.remove(); }
    return;
  }

  // ---- Focus a tab ----
  if (action === 'focus-tab') {
    const tabUrl = actionEl.dataset.tabUrl;
    if (tabUrl) await focusTab(tabUrl);
    return;
  }

  // ---- Close a single tab ----
  if (action === 'close-single-tab') {
    e.stopPropagation();
    const tabUrl = actionEl.dataset.tabUrl;
    if (!tabUrl) return;
    const allTabs = await chrome.tabs.query({});
    const match   = allTabs.find(t => t.url === tabUrl);
    if (match) await chrome.tabs.remove(match.id);
    await fetchOpenTabs();
    playCloseSound();
    const chip = actionEl.closest('.page-chip');
    if (chip) {
      const rect = chip.getBoundingClientRect();
      shootConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2);
      chip.style.transition = 'opacity 0.2s, transform 0.2s';
      chip.style.opacity    = '0';
      chip.style.transform  = 'scale(0.8)';
      setTimeout(() => {
        chip.remove();
        document.querySelectorAll('.mission-card').forEach(c => {
          if (c.querySelectorAll('.page-chip[data-action="focus-tab"]').length === 0) animateCardOut(c);
        });
      }, 200);
    }
    const statTabs = document.getElementById('statTabs');
    if (statTabs) statTabs.textContent = openTabs.length;
    showToast('Tab closed');
    return;
  }

  // ---- Save a single tab for later ----
  if (action === 'defer-single-tab') {
    e.stopPropagation();
    const tabUrl   = actionEl.dataset.tabUrl;
    const tabTitle = actionEl.dataset.tabTitle || tabUrl;
    if (!tabUrl) return;
    const saved = await saveTabForLater({ url: tabUrl, title: tabTitle });
    if (!saved) return;
    const allTabs = await chrome.tabs.query({});
    const match   = allTabs.find(t => t.url === tabUrl);
    if (match) await chrome.tabs.remove(match.id);
    await fetchOpenTabs();
    const chip = actionEl.closest('.page-chip');
    if (chip) { chip.style.transition = 'opacity 0.2s, transform 0.2s'; chip.style.opacity = '0'; chip.style.transform = 'scale(0.8)'; setTimeout(() => chip.remove(), 200); }
    showToast('Saved for later');
    await renderDeferredColumn();
    return;
  }

  // ---- Check off a saved tab ----
  if (action === 'check-deferred') {
    const id = actionEl.dataset.deferredId;
    if (!id) return;
    await checkOffSavedTab(id);
    const item = actionEl.closest('.deferred-item');
    if (item) {
      item.classList.add('checked');
      setTimeout(() => { item.classList.add('removing'); setTimeout(() => { item.remove(); renderDeferredColumn(); }, 300); }, 800);
    }
    return;
  }

  // ---- Dismiss a saved tab ----
  if (action === 'dismiss-deferred') {
    const id = actionEl.dataset.deferredId;
    if (!id) return;
    await dismissSavedTab(id);
    const item = actionEl.closest('.deferred-item');
    if (item) { item.classList.add('removing'); setTimeout(() => { item.remove(); renderDeferredColumn(); }, 300); }
    return;
  }

  // ---- Close all tabs in a domain group ----
  if (action === 'close-domain-tabs') {
    const domainId = actionEl.dataset.domainId;
    const group    = domainGroups.find(g => 'domain-' + g.domain.replace(/[^a-z0-9]/g, '-') === domainId);
    if (!group) return;
    const urls     = group.tabs.map(t => t.url);
    const useExact = group.domain === '__landing-pages__' || !!group.label;
    if (useExact) await closeTabsExact(urls); else await closeTabsByUrls(urls);
    if (card) { playCloseSound(); animateCardOut(card); }
    domainGroups.splice(domainGroups.indexOf(group), 1);
    const groupLabel = group.domain === '__landing-pages__' ? 'Homepages' : (group.label || friendlyDomain(group.domain));
    showToast(`Closed ${urls.length} tab${urls.length !== 1 ? 's' : ''} from ${groupLabel}`);
    const statTabs = document.getElementById('statTabs');
    if (statTabs) statTabs.textContent = openTabs.length;
    return;
  }

  // ---- Window breakdown (FIX ⑤) ----
  if (action === 'show-window-breakdown') {
    const domainId = actionEl.dataset.domainId;
    const group    = domainGroups.find(g => 'domain-' + g.domain.replace(/[^a-z0-9]/g, '-') === domainId);
    if (group) showWindowBreakdown(group);
    return;
  }

  // ---- Dedup ----
  if (action === 'dedup-keep-one') {
    const urlsEncoded = actionEl.dataset.dupeUrls || '';
    const urls        = urlsEncoded.split(',').map(u => decodeURIComponent(u)).filter(Boolean);
    if (urls.length === 0) return;
    await closeDuplicateTabs(urls, true);
    playCloseSound();
    actionEl.style.transition = 'opacity 0.2s'; actionEl.style.opacity = '0';
    setTimeout(() => actionEl.remove(), 200);
    if (card) {
      card.querySelectorAll('.chip-dupe-badge').forEach(b => { b.style.transition = 'opacity 0.2s'; b.style.opacity = '0'; setTimeout(() => b.remove(), 200); });
      card.querySelectorAll('.open-tabs-badge').forEach(badge => { if (badge.textContent.includes('duplicate')) { badge.style.transition = 'opacity 0.2s'; badge.style.opacity = '0'; setTimeout(() => badge.remove(), 200); } });
      card.classList.remove('has-amber-bar'); card.classList.add('has-neutral-bar');
    }
    showToast('Closed duplicates, kept one copy each');
    return;
  }

  // ---- Close ALL open tabs ----
  if (action === 'close-all-open-tabs') {
    const allUrls = openTabs.filter(t => t.url && !t.url.startsWith('chrome') && !t.url.startsWith('about:')).map(t => t.url);
    await closeTabsByUrls(allUrls);
    playCloseSound();
    document.querySelectorAll('#openTabsMissions .mission-card').forEach(c => {
      shootConfetti(c.getBoundingClientRect().left + c.offsetWidth / 2, c.getBoundingClientRect().top + c.offsetHeight / 2);
      animateCardOut(c);
    });
    showToast('All tabs closed. Fresh start.');
    return;
  }
});

// Modal overlay click-outside to close
document.addEventListener('click', (e) => {
  if (e.target.id === 'tabOutModal') closeModal();
});

// Archive toggle
document.addEventListener('click', (e) => {
  const toggle = e.target.closest('#archiveToggle');
  if (!toggle) return;
  toggle.classList.toggle('open');
  const body = document.getElementById('archiveBody');
  if (body) body.style.display = body.style.display === 'none' ? 'block' : 'none';
});

// Archive search
document.addEventListener('input', async (e) => {
  if (e.target.id !== 'archiveSearch') return;
  const q = e.target.value.trim().toLowerCase();
  const archiveList = document.getElementById('archiveList');
  if (!archiveList) return;
  try {
    const { archived } = await getSavedTabs();
    if (q.length < 2) { archiveList.innerHTML = archived.map(renderArchiveItem).join(''); return; }
    const results = archived.filter(item => (item.title || '').toLowerCase().includes(q) || (item.url || '').toLowerCase().includes(q));
    archiveList.innerHTML = results.map(renderArchiveItem).join('') || '<div style="font-size:12px;color:var(--muted);padding:8px 0">No results</div>';
  } catch (err) { console.warn('[tabflow] Archive search failed:', err); }
});


/* ----------------------------------------------------------------
   INITIALIZE
   ---------------------------------------------------------------- */
renderDashboard();
