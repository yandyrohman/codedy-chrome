// Codedy Browser: connects to the Codedy hub on 127.0.0.1 and runs the tools that the AI
// CLIs in Codedy call. Every agent session gets its own tab group, named after its account.
import * as page from './page.js';

const PORT = 47321;
const HUB_URL = `ws://127.0.0.1:${PORT}`;
const VERSION = chrome.runtime.getManifest().version;

export const CLI_STYLE = {
  // colors: the gradient that spins around the tab and fills the popup's avatars
  claude: { short: 'Claude', color: '#D97757', colors: ['#D97757', '#F4B98E', '#C15F3C', '#FFD7B8'], group: 'orange' },
  codex: { short: 'Codex', color: '#5B8DEF', colors: ['#5B8DEF', '#8EE3F5', '#7C6CF2', '#E6F0FF'], group: 'blue' },
  gemini: { short: 'Antigravity', color: '#A78BFA', colors: ['#4796E3', '#9177C7', '#CA6673', '#E8A33D'], group: 'purple' },
  opencode: { short: 'OpenCode', color: '#34C79A', colors: ['#34C79A', '#C6F27A', '#2DB8C9', '#EAFFD0'], group: 'green' },
  unknown: { short: 'Agent', color: '#9CA3AF', colors: ['#9CA3AF', '#E5E7EB', '#6B7280'], group: 'grey' },
};
const styleOf = (cli) => CLI_STYLE[cli] || CLI_STYLE.unknown;

// ---- state ----

let ws = null;
let hubState = 'offline';           // offline | connecting | connected
let retryMs = 1000;
let retryTimer = null;
let sessions = new Map();           // session id -> agent info from the hub
let agents = {};                    // agent key -> { tabId, groupId, busy, last, calls }
let activity = [];                  // newest first
let paused = false;
let blocked = new Set();            // agent keys
const attached = new Set();         // tab ids the debugger is attached to
const consoles = new Map();         // tab id -> messages
const ports = new Set();            // open popups

const ready = (async () => {
  const s = await chrome.storage.session.get(['agents', 'activity']);
  agents = s.agents || {};
  activity = s.activity || [];
  const l = await chrome.storage.local.get(['paused']);
  paused = !!l.paused;
})();

let saveTimer = null;
function changed() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.session.set({ agents, activity }), 300);
  updateBadge();
  const state = snapshotState();
  for (const p of ports) {
    try { p.postMessage({ type: 'state', state }); } catch (e) { /* closed */ }
  }
}

function snapshotState() {
  return {
    hubState, paused, version: VERSION, port: PORT,
    sessions: liveAgents().map((s) => ({
      ...s, ...(agents[s.key] || {}), blocked: blocked.has(s.key),
      style: styleOf(s.cli),
    })),
    activity: activity.slice(0, 60),
  };
}

// One entry per agent (CLI process): its MCP session and its shell calls share a key
function liveAgents() {
  const byKey = new Map();
  for (const s of sessions.values()) {
    const k = s.key || s.session;
    const have = byKey.get(k);
    if (!have || (have.client === 'shell' && s.client !== 'shell')) byKey.set(k, { ...s, key: k });
  }
  return [...byKey.values()];
}

function keyOf(sid) {
  return sessions.get(sid)?.key || sid;
}

function infoOf(key) {
  return liveAgents().find((s) => s.key === key);
}

function updateBadge() {
  const live = liveAgents();
  const busy = live.find((s) => agents[s.key]?.busy);
  const n = live.length;
  chrome.action.setBadgeText({ text: paused ? '||' : n ? String(n) : '' });
  chrome.action.setBadgeBackgroundColor({
    color: paused ? '#6B7280' : busy ? styleOf(busy.cli).color : '#25A487',
  });
  const names = live.map((s) => `${s.cli_name} · ${s.name}`);
  chrome.action.setTitle({
    title: hubState !== 'connected' ? 'Codedy Browser: hub not running'
      : busy ? `Codedy Browser: ${busy.cli_name} · ${busy.name} is working`
        : names.length ? `Codedy Browser:\n${names.join('\n')}` : 'Codedy Browser: no agent connected',
  });
}

// ---- hub connection ----

function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearTimeout(retryTimer);
  hubState = 'connecting';
  let sock;
  try {
    sock = new WebSocket(HUB_URL);
  } catch (e) {
    scheduleRetry();
    return;
  }
  ws = sock;
  sock.onopen = () => {
    retryMs = 1000;
    hubState = 'connected';
    sock.send(JSON.stringify({ type: 'hello', info: { version: VERSION, ua: navigator.userAgent } }));
    changed();
  };
  sock.onmessage = (ev) => onHubMessage(JSON.parse(ev.data));
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    hubState = 'offline';
    sessions = new Map();
    changed();
    scheduleRetry();
  };
  sock.onerror = () => { /* onclose follows */ };
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, retryMs);
  retryMs = Math.min(retryMs * 2, 10000);
}

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

async function onHubMessage(msg) {
  await ready;
  if (msg.type === 'welcome' || msg.type === 'sessions') {
    sessions = new Map(msg.sessions.map((s) => [s.session, s]));
    const keys = new Set(liveAgents().map((s) => s.key));
    for (const k of Object.keys(agents)) if (!keys.has(k)) endSession(k);
    for (const k of [...blocked]) if (!keys.has(k)) blocked.delete(k);
    changed();
  } else if (msg.type === 'call') {
    const res = await runCall(msg);
    send({ type: 'result', id: msg.id, ...res });
  } else if (msg.type === 'idle') {
    // The agent's prompt is done (its CLI's end-of-turn hook ran `codedy-browser done`)
    await hideOverlay(msg.key);
  } else if (msg.type === 'ping') {
    send({ type: 'pong', t: msg.t });
  }
}

function endSession(sid) {
  hideOverlay(sid);
  const a = agents[sid];
  delete agents[sid];
  if (a?.groupId != null) {
    // Leave the tabs open but say whose they were
    chrome.tabGroups.get(a.groupId).then((g) => chrome.tabGroups.update(g.id, {
      title: g.title.replace(/^● /, '') + ' (done)',
    })).catch(() => {});
  }
}

// ---- calls ----

async function runCall({ session, tool, args }) {
  const sid = keyOf(session);
  const info = sessions.get(session) || { cli: 'unknown', cli_name: 'Agent', name: session };
  const a = (agents[sid] ||= { tabId: null, groupId: null, calls: 0 });
  const started = Date.now();
  const entry = {
    t: started, session: sid, cli: info.cli, cli_name: info.cli_name, name: info.name,
    color: styleOf(info.cli).color,
    tool, summary: summarize(tool, args), ok: null, ms: 0,
  };
  if (!TOOLS[tool]) return fail(entry, `Unknown tool ${tool}.`);
  if (paused) return fail(entry, 'The user paused browser access in Codedy Browser.');
  if (blocked.has(sid)) return fail(entry, 'The user blocked this session in Codedy Browser.');
  a.busy = entry.summary;
  a.calls += 1;
  activity.unshift(entry);
  activity.length = Math.min(activity.length, 200);
  changed();
  try {
    const content = await TOOLS[tool](sid, info, args || {});
    entry.ok = true;
    return { ok: true, content: Array.isArray(content) ? content : [{ type: 'text', text: String(content) }] };
  } catch (e) {
    entry.ok = false;
    entry.error = String(e.message || e);
    return { ok: false, error: entry.error };
  } finally {
    entry.ms = Date.now() - started;
    a.busy = null;
    showOverlay(sid, info).catch(() => {});
    a.last = { tool, summary: entry.summary, t: Date.now(), ok: entry.ok };
    changed();
  }
}

function fail(entry, error) {
  entry.ok = false;
  entry.error = error;
  activity.unshift(entry);
  changed();
  return { ok: false, error };
}

function summarize(tool, a = {}) {
  const target = a.ref || a.selector || '';
  switch (tool) {
    case 'navigate': case 'tab_open': return `${tool} ${a.url || ''}`.trim();
    case 'type': return `type ${target} (${(a.text || '').length} chars)${a.submit ? ' + Enter' : ''}`;
    case 'press': return `press ${a.key}`;
    case 'tab_select': case 'tab_close': return `${tool} ${a.tabId ?? ''}`.trim();
    case 'evaluate': return `evaluate ${(a.expression || '').slice(0, 40)}`;
    case 'wait': return a.text ? `wait for "${a.text.slice(0, 30)}"` : `wait ${a.seconds || 1}s`;
    case 'select': return `select ${target} ${JSON.stringify(a.values || [])}`;
    default: return `${tool} ${target}`.trim();
  }
}

// ---- tabs and groups ----

function groupTitle(info) {
  const name = (info.name || '').length > 26 ? info.name.slice(0, 25) + '…' : info.name || '';
  return `${styleOf(info.cli).short} · ${name}`;
}

async function addToGroup(sid, info, tabId) {
  const a = agents[sid];
  try {
    if (a.groupId != null) {
      try {
        await chrome.tabGroups.get(a.groupId);
        await chrome.tabs.group({ groupId: a.groupId, tabIds: [tabId] });
        return;
      } catch (e) { a.groupId = null; }
    }
    a.groupId = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(a.groupId, {
      title: groupTitle(info), color: styleOf(info.cli).group, collapsed: false,
    });
  } catch (e) { /* the tab may live in a window type without groups */ }
}

async function openTab(sid, info, url) {
  const tab = await chrome.tabs.create({ url: url || 'about:blank', active: true });
  agents[sid].tabId = tab.id;
  await addToGroup(sid, info, tab.id);
  if (url) await waitLoad(tab.id, 20000);
  return tab.id;
}

async function currentTab(sid, info) {
  const a = agents[sid];
  if (a.tabId != null) {
    try {
      await chrome.tabs.get(a.tabId);
      return a.tabId;
    } catch (e) { a.tabId = null; }
  }
  return openTab(sid, info, null);
}

function waitLoad(tabId, timeout = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id, change) => {
      if (id === tabId && change.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeout);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => {
      if (t.status === 'complete' && !t.pendingUrl) setTimeout(() => {
        chrome.tabs.get(tabId).then((t2) => { if (t2.status === 'complete') finish(); }, finish);
      }, 150);
    }, finish);
  });
}

async function settle(tabId) {
  await sleep(350);
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (t && t.status === 'loading') await waitLoad(tabId, 10000);
}

// "example.com" → https://example.com, "localhost:3000" → http://localhost:3000
function fullUrl(url) {
  url = String(url).trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^[^/]+:\d+(\/|$)/.test(url)) return url;
  const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|[^/]*\.local\b)/.test(url);
  return `${local ? 'http' : 'https'}://${url}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

chrome.tabs.onRemoved.addListener((tabId) => {
  attached.delete(tabId);
  cursorAt.delete(tabId);
  consoles.delete(tabId);
  for (const a of Object.values(agents)) {
    if (a.tabId === tabId) a.tabId = null;
    if (a.shownTab === tabId) a.shownTab = null;
  }
  changed();
});

// ---- debugger (Chrome DevTools Protocol) ----

async function attach(tabId) {
  if (attached.has(tabId)) return;
  const tab = await chrome.tabs.get(tabId);
  if (/^(chrome|edge|about:devtools|chrome-extension|devtools):/.test(tab.url || '') &&
      !tab.url.startsWith('about:blank')) {
    throw new Error(`Chrome does not allow extensions to control ${tab.url}. Navigate somewhere else first.`);
  }
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    if (!/already attached/i.test(e.message)) throw e;
  }
  attached.add(tabId);
  consoles.set(tabId, consoles.get(tabId) || []);
  await cdp(tabId, 'Runtime.enable').catch(() => {});
  await cdp(tabId, 'Page.enable').catch(() => {});
}

function cdp(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

chrome.debugger.onDetach.addListener(({ tabId }) => { attached.delete(tabId); });

chrome.debugger.onEvent.addListener(({ tabId }, method, params) => {
  if (method === 'Page.domContentEventFired') redrawOverlay(tabId);
  const list = consoles.get(tabId);
  if (!list) return;
  if (method === 'Runtime.consoleAPICalled') {
    const text = params.args.map((a) => a.value ?? a.description ?? a.type).join(' ');
    list.push(`[${params.type}] ${text}`.slice(0, 2000));
  } else if (method === 'Runtime.exceptionThrown') {
    const d = params.exceptionDetails;
    list.push(`[error] ${d.exception?.description || d.text}`.slice(0, 2000));
  }
  if (list.length > 300) list.splice(0, list.length - 300);
});

async function evaluate(tabId, fn, arg) {
  const expression = `(${fn.toString()})(${JSON.stringify(arg ?? null)})`;
  const r = await cdp(tabId, 'Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true, userGesture: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error((d.exception?.description || d.text || 'Script error').split('\n')[0].replace(/^Error: /, ''));
  }
  return r.result.value;
}

async function ready_(sid, info) {
  const tabId = await currentTab(sid, info);
  await attach(tabId);
  return tabId;
}

// Light up the tab's frame: the user sees which tab an agent is working in
async function pill(tabId, info) {
  await evaluate(tabId, page.showFrame, { colors: styleOf(info.cli).colors }).catch(() => {});
}

// Glide the agent's pointer to (x, y) before the real mouse event, so the user sees where it acts
async function pointTo(tabId, info, p, click = false) {
  cursorAt.set(tabId, { x: p.x, y: p.y });
  await evaluate(tabId, page.moveCursor, {
    x: p.x, y: p.y, click, color: styleOf(info.cli).color,
    label: `Codedy ${styleOf(info.cli).short}`,
  }).catch(() => {});
}

// ---- the frame and pointer stay on from the agent's first call until its prompt is done ----
// Claude Code and Codex say when a prompt is done (install.sh adds their hooks); for other CLIs,
// or an interrupted prompt, they go after IDLE_MS without a call.
const IDLE_MS = 5 * 60000;
const idleTimers = new Map();   // agent key -> timer
const cursorAt = new Map();     // tab id -> the pointer's last position

async function drawOverlay(tabId, cli) {
  if (!attached.has(tabId)) return;
  const st = styleOf(cli);
  await evaluate(tabId, page.showFrame, { colors: st.colors }).catch(() => {});
  let p = cursorAt.get(tabId);
  if (!p) {
    p = await evaluate(tabId, () => ({ x: innerWidth / 2, y: innerHeight / 2 })).catch(() => null);
    if (p) cursorAt.set(tabId, p);
  }
  if (p) {
    await evaluate(tabId, page.moveCursor, {
      x: p.x, y: p.y, instant: true, color: st.color, label: `Codedy ${st.short}`,
    }).catch(() => {});
  }
}

async function showOverlay(sid, info) {
  const a = agents[sid];
  if (!a || a.tabId == null) return;
  clearTimeout(idleTimers.get(sid));
  idleTimers.set(sid, setTimeout(() => hideOverlay(sid), IDLE_MS));
  if (a.shownTab != null && a.shownTab !== a.tabId) {
    await evaluate(a.shownTab, page.hideOverlay).catch(() => {});
  }
  a.shownTab = a.tabId;
  a.cli = info.cli;
  await drawOverlay(a.tabId, info.cli);
}

async function hideOverlay(sid) {
  clearTimeout(idleTimers.get(sid));
  idleTimers.delete(sid);
  const a = agents[sid];
  if (!a || a.shownTab == null) return;
  const tabId = a.shownTab;
  a.shownTab = null;
  if (attached.has(tabId)) await evaluate(tabId, page.hideOverlay).catch(() => {});
}

// A new page in a tab an agent is working in: put the frame and pointer back
function redrawOverlay(tabId) {
  for (const a of Object.values(agents)) {
    if (a.shownTab === tabId) drawOverlay(tabId, a.cli).catch(() => {});
  }
}

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'complete') redrawOverlay(tabId);
});

async function pageLine(tabId) {
  const t = await chrome.tabs.get(tabId);
  return `Tab ${tabId}: ${t.title || '(no title)'} — ${t.pendingUrl || t.url}`;
}

const BUTTONS = { left: 'left', right: 'right', middle: 'middle' };

async function mouseClick(tabId, x, y, button = 'left', count = 1) {
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (let i = 1; i <= count; i++) {
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: i });
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: i });
  }
}

const KEYS = {
  Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'],
  Delete: [46, 'Delete'], ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'],
  ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'], Home: [36, 'Home'], End: [35, 'End'],
  PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], Space: [32, 'Space', ' '], Insert: [45, 'Insert'],
};
for (let i = 1; i <= 12; i++) KEYS[`F${i}`] = [111 + i, `F${i}`];
const ALIASES = { esc: 'Escape', return: 'Enter', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft',
  right: 'ArrowRight', del: 'Delete', ' ': 'Space', spacebar: 'Space' };
const MODS = { alt: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, shift: 8 };

async function pressKey(tabId, combo) {
  const parts = combo === '+' ? ['+'] : combo.split('+').filter(Boolean);
  let key = parts.pop();
  let modifiers = 0;
  for (const m of parts) {
    const bit = MODS[m.toLowerCase()];
    if (!bit) throw new Error(`Unknown modifier ${m}`);
    modifiers |= bit;
  }
  key = ALIASES[key.toLowerCase()] || key;
  const named = KEYS[key] || KEYS[key[0].toUpperCase() + key.slice(1)];
  let params;
  if (named) {
    params = { key: named[1] === 'Space' ? ' ' : named[1], code: named[1], windowsVirtualKeyCode: named[0], text: named[2] };
  } else if (key.length === 1) {
    const up = key.toUpperCase();
    const code = /[A-Z]/.test(up) ? `Key${up}` : /\d/.test(key) ? `Digit${key}` : '';
    const ch = modifiers & 8 ? up : key;
    params = { key: ch, code, windowsVirtualKeyCode: up.charCodeAt(0), text: ch };
  } else {
    throw new Error(`Unknown key ${key}`);
  }
  if (modifiers & (1 | 2 | 4)) delete params.text;
  const commands = (modifiers & 2) && key.toLowerCase() === 'a' ? ['selectAll'] : undefined;
  await cdp(tabId, 'Input.dispatchKeyEvent', {
    type: params.text ? 'keyDown' : 'rawKeyDown', modifiers, ...params, unmodifiedText: params.text, commands,
  });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...params });
}

async function screenshot(tabId, full) {
  const metrics = await cdp(tabId, 'Page.getLayoutMetrics');
  const dpr = await evaluate(tabId, () => window.devicePixelRatio);
  const vv = metrics.cssVisualViewport;
  const scale = Math.min(1, 1 / dpr);
  let params;
  if (full) {
    const size = metrics.cssContentSize;
    params = { format: 'jpeg', quality: 80, captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: size.width, height: Math.min(size.height, 12000), scale } };
  } else {
    params = { format: 'png',
      clip: { x: vv.pageX, y: vv.pageY, width: vv.clientWidth, height: vv.clientHeight, scale } };
  }
  const shot = () => Promise.race([cdp(tabId, 'Page.captureScreenshot', params),
    sleep(6000).then(() => { throw new Error('timeout'); })]);
  try {
    return { data: (await shot()).data, mime: `image/${params.format}` };
  } catch (e) {
    // Background tabs may not paint: show the tab, then try again
    const t = await chrome.tabs.get(tabId);
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    await sleep(300);
    return { data: (await shot()).data, mime: `image/${params.format}` };
  }
}

// ---- the tools (names match TOOLS in host/codedy-browser) ----

const TOOLS = {
  async tabs(sid) {
    const tabs = await chrome.tabs.query({});
    const owner = new Map();
    for (const [s, a] of Object.entries(agents)) if (a.tabId != null) owner.set(a.tabId, s);
    const groups = new Map();
    for (const g of await chrome.tabGroups.query({})) groups.set(g.id, g.title);
    const lines = tabs.map((t) => {
      const marks = [];
      if (owner.get(t.id) === sid) marks.push('YOUR CURRENT TAB');
      else if (owner.has(t.id)) {
        const o = infoOf(owner.get(t.id));
        marks.push(`used by ${o ? `${o.cli_name} · ${o.name}` : 'another agent'}`);
      }
      if (t.groupId > -1 && groups.get(t.groupId)) marks.push(`group "${groups.get(t.groupId)}"`);
      if (t.active) marks.push('visible');
      return `[${t.id}] ${t.title || '(no title)'} — ${t.url}${marks.length ? `  (${marks.join(', ')})` : ''}`;
    });
    return lines.join('\n') || 'No tabs.';
  },

  async tab_open(sid, info, { url }) {
    url = url && fullUrl(url);
    const tabId = await openTab(sid, info, url);
    await attach(tabId).catch(() => {});
    await pill(tabId, info, url ? `opened ${url}` : 'opened a tab');
    return pageLine(tabId);
  },

  async tab_select(sid, info, { tabId }) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) throw new Error(`No tab ${tabId}. Use tabs to list them.`);
    agents[sid].tabId = tabId;
    await chrome.tabs.update(tabId, { active: true });
    await attach(tabId).catch(() => {});
    await pill(tabId, info, 'is using this tab');
    return pageLine(tabId);
  },

  async tab_close(sid, info, { tabId }) {
    const id = tabId ?? agents[sid].tabId;
    if (id == null) throw new Error('You have no current tab.');
    await chrome.tabs.remove(id);
    if (agents[sid].tabId === id) agents[sid].tabId = null;
    return `Closed tab ${id}.`;
  },

  async navigate(sid, info, { url }) {
    url = fullUrl(url);
    const a = agents[sid];
    let tabId = a.tabId;
    if (tabId != null && !(await chrome.tabs.get(tabId).catch(() => null))) tabId = a.tabId = null;
    if (tabId == null) {
      tabId = await openTab(sid, info, url);
    } else {
      const loaded = waitLoad(tabId, 20000);
      await chrome.tabs.update(tabId, { url });
      await loaded;
    }
    await attach(tabId).catch(() => {});
    await pill(tabId, info, `opened ${url}`);
    return pageLine(tabId);
  },

  async back(sid, info) {
    const tabId = await ready_(sid, info);
    await chrome.tabs.goBack(tabId).catch(() => { throw new Error('No page to go back to.'); });
    await settle(tabId);
    return pageLine(tabId);
  },

  async forward(sid, info) {
    const tabId = await ready_(sid, info);
    await chrome.tabs.goForward(tabId).catch(() => { throw new Error('No page to go forward to.'); });
    await settle(tabId);
    return pageLine(tabId);
  },

  async reload(sid, info) {
    const tabId = await ready_(sid, info);
    const loaded = waitLoad(tabId, 20000);
    await chrome.tabs.reload(tabId);
    await loaded;
    return pageLine(tabId);
  },

  async snapshot(sid, info, { max_chars }) {
    const tabId = await ready_(sid, info);
    await pill(tabId, info, 'reading the page');
    return evaluate(tabId, page.snapshot, max_chars || 40000);
  },

  async click(sid, info, args) {
    const tabId = await ready_(sid, info);
    const p = await evaluate(tabId, page.locate, args);
    await pill(tabId, info, `clicking ${args.ref || args.selector}`);
    await pointTo(tabId, info, p, true);
    await mouseClick(tabId, p.x, p.y, BUTTONS[args.button] || 'left', args.double ? 2 : 1);
    await settle(tabId);
    return `Clicked ${args.ref || args.selector} (${p.tag}). ${await pageLine(tabId)}`;
  },

  async hover(sid, info, args) {
    const tabId = await ready_(sid, info);
    const p = await evaluate(tabId, page.locate, args);
    await pill(tabId, info, `hovering ${args.ref || args.selector}`);
    await pointTo(tabId, info, p);
    await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
    await sleep(200);
    return `Mouse is over ${args.ref || args.selector}.`;
  },

  async type(sid, info, args) {
    const tabId = await ready_(sid, info);
    const clear = args.clear !== false;
    await pill(tabId, info, `typing into ${args.ref || args.selector}`);
    const at = await evaluate(tabId, page.locate, { ref: args.ref, selector: args.selector }).catch(() => null);
    if (at) await pointTo(tabId, info, at, true);
    await evaluate(tabId, page.focusForTyping, { ref: args.ref, selector: args.selector, clear });
    const text = args.text ?? '';
    if (text) await cdp(tabId, 'Input.insertText', { text });
    else if (clear) await pressKey(tabId, 'Delete');
    if (args.submit) {
      await pressKey(tabId, 'Enter');
      await settle(tabId);
    }
    return `Typed ${text.length} characters into ${args.ref || args.selector}${args.submit ? ' and pressed Enter' : ''}.`;
  },

  async press(sid, info, { key }) {
    const tabId = await ready_(sid, info);
    await pill(tabId, info, `pressing ${key}`);
    await pressKey(tabId, key);
    await settle(tabId);
    return `Pressed ${key}. ${await pageLine(tabId)}`;
  },

  async select(sid, info, args) {
    const tabId = await ready_(sid, info);
    const chosen = await evaluate(tabId, page.selectOptions, { ...args, values: args.values || [] });
    return `Selected ${chosen.join(', ')}.`;
  },

  async scroll(sid, info, args) {
    const tabId = await ready_(sid, info);
    if (args.ref || args.selector) {
      await evaluate(tabId, page.locate, args);
      return `Scrolled ${args.ref || args.selector} into view.`;
    }
    const m = await cdp(tabId, 'Page.getLayoutMetrics');
    const vv = m.cssVisualViewport;
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: vv.clientWidth / 2, y: vv.clientHeight / 2, deltaX: 0, deltaY: args.dy ?? 600,
    });
    await sleep(300);
    const y = await evaluate(tabId, () => [Math.round(scrollY), document.documentElement.scrollHeight - innerHeight]);
    return `Scrolled. Now at ${y[0]} of ${Math.max(0, y[1])} px.`;
  },

  async screenshot(sid, info, { full_page }) {
    const tabId = await ready_(sid, info);
    // Screenshots show the page, not our frame or pointer
    const pillShown = (on) => evaluate(tabId, (v) => {
      for (const id of ['frame', 'cursor']) {
        const el = document.getElementById(`codedy-browser-${id}`);
        if (el) el.style.visibility = v ? '' : 'hidden';
      }
    }, on).catch(() => {});
    await pillShown(false);
    const shot = await screenshot(tabId, !!full_page).finally(() => pillShown(true));
    return [{ type: 'image', data: shot.data, mimeType: shot.mime },
      { type: 'text', text: await pageLine(tabId) }];
  },

  async text(sid, info, args) {
    const tabId = await ready_(sid, info);
    return evaluate(tabId, page.pageText, args);
  },

  async evaluate(sid, info, { expression }) {
    const tabId = await ready_(sid, info);
    await pill(tabId, info, 'running a script');
    const r = await cdp(tabId, 'Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true, replMode: true,
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(d.exception?.description || d.text);
    }
    const v = r.result;
    if (v.type === 'undefined') return 'undefined';
    const out = 'value' in v ? JSON.stringify(v.value, null, 1) : v.description || v.type;
    return out.length > 40000 ? out.slice(0, 40000) + '\n… (cut)' : out;
  },

  async wait(sid, info, { seconds, text }) {
    if (!text) {
      await sleep(Math.min(30, seconds ?? 1) * 1000);
      return `Waited ${Math.min(30, seconds ?? 1)} s.`;
    }
    const tabId = await ready_(sid, info);
    const until = Date.now() + Math.min(30, seconds ?? 30) * 1000;
    while (Date.now() < until) {
      if (await evaluate(tabId, page.hasText, text).catch(() => false)) return `"${text}" is on the page.`;
      await sleep(400);
    }
    throw new Error(`"${text}" did not appear.`);
  },

  async console(sid, info, { clear }) {
    const tabId = await ready_(sid, info);
    const list = consoles.get(tabId) || [];
    const out = list.slice(-200).join('\n') || 'No console messages yet (they are collected from the moment you start using a tab).';
    if (clear) list.length = 0;
    return out;
  },
};

// ---- popup ----

chrome.runtime.onConnect.addListener((p) => {
  if (p.name !== 'popup') return;
  ports.add(p);
  ready.then(() => p.postMessage({ type: 'state', state: snapshotState() }));
  p.onDisconnect.addListener(() => ports.delete(p));
  p.onMessage.addListener(async (msg) => {
    if (msg.type === 'pause') {
      paused = !!msg.value;
      await chrome.storage.local.set({ paused });
    } else if (msg.type === 'block') {
      if (msg.value) blocked.add(msg.session); else blocked.delete(msg.session);
    } else if (msg.type === 'disconnect') {
      for (const s of sessions.values()) {
        if ((s.key || s.session) === msg.session) send({ type: 'disconnect', session: s.session });
      }
    } else if (msg.type === 'show') {
      const tabId = agents[msg.session]?.tabId;
      if (tabId != null) {
        const t = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
        if (t) await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
      }
    } else if (msg.type === 'clear') {
      activity = [];
    } else if (msg.type === 'reconnect') {
      retryMs = 1000;
      connect();
    }
    changed();
  });
});

// ---- start ----

chrome.alarms.create('codedy-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => connect());
chrome.runtime.onStartup.addListener(() => connect());
chrome.runtime.onInstalled.addListener(() => connect());
ready.then(() => { updateBadge(); connect(); });
