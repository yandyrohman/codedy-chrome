const port = chrome.runtime.connect({ name: 'popup' });
const $ = (id) => document.getElementById(id);
let state = null;

port.onMessage.addListener((msg) => {
  if (msg.type === 'state') {
    state = msg.state;
    render();
  }
});

$('pause').addEventListener('change', (e) => port.postMessage({ type: 'pause', value: e.target.checked }));
$('clear').addEventListener('click', () => port.postMessage({ type: 'clear' }));

function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

function shortPath(p) {
  return (p || '').replace(/^\/home\/[^/]+/, '~').replace(/^\/root/, '~root');
}

function render() {
  const s = state;
  const hub = $('hub');
  hub.className = 'hub ' + (s.hubState === 'connected' ? 'ok' : s.hubState === 'offline' ? 'bad' : '');
  hub.textContent = s.paused ? 'Paused: agents are refused'
    : s.hubState === 'connected' ? 'Connected to Codedy'
      : s.hubState === 'connecting' ? 'Connecting to Codedy…' : 'Codedy hub is not running';
  $('pause').checked = s.paused;

  const list = $('agents');
  list.replaceChildren();
  const empty = $('agents-empty');
  if (s.hubState !== 'connected') {
    empty.hidden = false;
    empty.innerHTML = 'The hub starts when a CLI in Codedy loads the <code>codedy-browser</code> tools. ' +
      'Open Claude Code, Codex, Antigravity or OpenCode in Codedy, then check with <code>codedy-browser status</code>.';
  } else if (!s.sessions.length) {
    empty.hidden = false;
    empty.textContent = 'No agent is connected. Agents appear here as soon as they start in Codedy.';
  } else {
    empty.hidden = true;
  }

  const tpl = $('agent-tpl');
  for (const a of s.sessions) {
    const li = tpl.content.firstElementChild.cloneNode(true);
    li.style.setProperty('--agent-color', a.style.color);
    li.querySelector('.cli').textContent = a.cli_name;
    li.querySelector('.name').textContent = a.name;
    const email = li.querySelector('.email');
    email.textContent = a.email && a.email !== a.name ? a.email : '';
    const account = a.account && a.account !== 'default' ? `account ${a.account}` : 'default account';
    li.querySelector('.where').textContent = `${shortPath(a.cwd)} · ${account}`;
    const st = li.querySelector('.state');
    if (a.blocked) {
      st.textContent = 'Blocked: its calls are refused';
      st.className = 'state blocked';
    } else if (a.busy) {
      st.textContent = `Working: ${a.busy}`;
      st.className = 'state working';
      li.classList.add('busy');
    } else if (a.last) {
      st.textContent = `Last: ${a.last.summary}, ${ago(a.last.t)}${a.last.ok === false ? ' (failed)' : ''}`;
    } else {
      st.textContent = `Connected ${ago(a.since * 1000)}, no browser calls yet`;
    }
    const show = li.querySelector('[data-act="show"]');
    show.disabled = a.tabId == null;
    show.onclick = () => port.postMessage({ type: 'show', session: a.key });
    const block = li.querySelector('[data-act="block"]');
    block.textContent = a.blocked ? 'Allow' : 'Block';
    block.onclick = () => port.postMessage({ type: 'block', session: a.key, value: !a.blocked });
    li.querySelector('[data-act="disconnect"]').onclick =
      () => port.postMessage({ type: 'disconnect', session: a.key });
    list.appendChild(li);
  }

  const act = $('activity');
  act.replaceChildren();
  $('activity-empty').hidden = s.activity.length > 0;
  for (const e of s.activity) {
    const li = document.createElement('li');
    const style = (s.sessions.find((x) => x.key === e.session) || {}).style;
    li.style.setProperty('--agent-color', style?.color || '#b4a9c7');
    if (e.ok === false) li.className = 'fail';
    const time = document.createElement('time');
    time.textContent = new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const what = document.createElement('span');
    what.className = 'what';
    const did = document.createElement('span');
    did.textContent = `${e.summary}${e.error ? `: ${e.error}` : ''}`;
    const by = document.createElement('span');
    by.className = 'by';
    by.textContent = `${e.cli_name} · ${e.name}`;
    what.append(did, by);
    what.title = `${e.cli_name} · ${e.name}\n${e.summary}${e.error ? `\n${e.error}` : ''}`;
    const ms = document.createElement('span');
    ms.className = 'ms';
    ms.textContent = e.ok === null ? '…' : `${e.ms} ms`;
    li.append(time, what, ms);
    act.appendChild(li);
  }
}

// Keep the "x ago" texts fresh
setInterval(() => state && render(), 5000);
