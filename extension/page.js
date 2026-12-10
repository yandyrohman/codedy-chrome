// Functions that run inside the page through Runtime.evaluate. Each is serialized with
// toString(), so it must not use anything from outside its own body.

export function snapshot(maxChars) {
  const refs = (window.__cdyRefs ||= new Map());
  window.__cdyRefN ||= 0;
  const lines = [];
  let size = 0;
  let cut = false;
  const push = (depth, text) => {
    if (cut) return;
    const line = '  '.repeat(depth) + text;
    size += line.length + 1;
    if (size > maxChars) { cut = true; return; }
    lines.push(line);
  };
  const clean = (s, n = 120) => {
    s = (s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  };
  const ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem',
    'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox', 'searchbox',
    'slider', 'spinbutton', 'treeitem', 'listbox']);
  const LANDMARKS = { NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'contentinfo',
    ASIDE: 'complementary', FORM: 'form', DIALOG: 'dialog', TABLE: 'table' };
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK']);

  const role = (el) => {
    const r = el.getAttribute('role');
    if (r) return r.split(' ')[0];
    const t = el.tagName;
    if (t === 'A') return el.hasAttribute('href') ? 'link' : '';
    if (t === 'BUTTON' || t === 'SUMMARY') return 'button';
    if (t === 'SELECT') return el.multiple ? 'listbox' : 'combobox';
    if (t === 'TEXTAREA') return 'textbox';
    if (t === 'INPUT') {
      const type = (el.type || 'text').toLowerCase();
      if (type === 'hidden') return '';
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox' || type === 'radio') return type;
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      if (type === 'file') return 'file-input';
      return 'textbox';
    }
    if (el.isContentEditable && el.getAttribute('contenteditable') !== null) return 'textbox';
    if (/^H[1-6]$/.test(t)) return 'heading';
    if (t === 'IMG') return 'img';
    return '';
  };
  const interactive = (el, r) => ROLES.has(r) || r === 'file-input' ||
    (el.hasAttribute('onclick') && r !== 'heading') ||
    (el.tabIndex >= 0 && el.hasAttribute('tabindex') && !['heading', 'img'].includes(r));
  const labelOf = (el) => {
    const doc = el.ownerDocument;
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => doc.getElementById(id)?.innerText || '').join(' ');
      if (t.trim()) return t;
    }
    const aria = el.getAttribute('aria-label');
    if (aria) return aria;
    if (el.labels && el.labels.length) return el.labels[0].innerText;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
      if (['button', 'submit', 'reset'].includes(el.type)) return el.value;
      return el.placeholder || el.title || el.name || '';
    }
    const text = el.innerText;
    if (text && text.trim()) return text;
    const img = el.querySelector && el.querySelector('img[alt], svg[aria-label], [title]');
    return el.title || el.getAttribute('alt') ||
      (img && (img.getAttribute('alt') || img.getAttribute('aria-label') || img.title)) || '';
  };
  const visible = (el) => {
    // display: contents has no box of its own but its children do
    if (el.checkVisibility({ visibilityProperty: true })) return true;
    return getComputedStyle(el).display === 'contents';
  };
  const refFor = (el) => {
    if (!el.__cdyRef || refs.get(el.__cdyRef)?.deref() !== el) {
      el.__cdyRef = 'e' + (++window.__cdyRefN);
      refs.set(el.__cdyRef, new WeakRef(el));
    }
    return el.__cdyRef;
  };
  const extras = (el, r) => {
    const out = [];
    if (r === 'textbox' || r === 'searchbox' || r === 'spinbutton' || r === 'combobox' ||
        r === 'slider') {
      const v = el.isContentEditable ? el.innerText : el.value;
      if (el.tagName === 'SELECT') {
        const sel = [...el.selectedOptions].map((o) => o.text).join(', ');
        out.push(`value="${clean(sel, 60)}"`);
        out.push('options=[' + [...el.options].slice(0, 25).map((o) => JSON.stringify(clean(o.text, 40))).join(', ') +
          (el.options.length > 25 ? ', …' : '') + ']');
      } else if (v) out.push(`value="${clean(el.type === 'password' ? '••••' : v, 80)}"`);
    }
    if ('checked' in el && (r === 'checkbox' || r === 'radio' || r === 'switch')) out.push(el.checked ? 'checked' : 'unchecked');
    const ac = el.getAttribute('aria-checked'); if (ac && !('checked' in el)) out.push(`checked=${ac}`);
    if (el.getAttribute('aria-expanded')) out.push(`expanded=${el.getAttribute('aria-expanded')}`);
    if (el.getAttribute('aria-selected') === 'true') out.push('selected');
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.push('disabled');
    if (r === 'link') { const h = el.getAttribute('href'); if (h && !h.startsWith('javascript')) out.push(`href="${clean(h, 100)}"`); }
    return out.length ? ' ' + out.join(' ') : '';
  };

  const walk = (node, depth) => {
    if (cut) return;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (cut) return;
      if (child.nodeType === Node.TEXT_NODE) {
        const t = clean(child.textContent, 300);
        if (t) push(depth, '- text: ' + t);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child;
      if (SKIP.has(el.tagName) || el.id === 'codedy-browser-pill') continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;
      if (!visible(el)) continue;
      const r = role(el);
      if (r === 'heading') {
        const level = el.getAttribute('aria-level') || el.tagName.slice(1);
        push(depth, `- heading[${level}] "${clean(el.innerText, 150)}"`);
        if (el.querySelector('a[href],button,input')) walk(el, depth + 1);
        continue;
      }
      if (interactive(el, r)) {
        push(depth, `- ${r || 'clickable'} "${clean(labelOf(el))}"${extras(el, r)} [ref=${refFor(el)}]`);
        if (el.querySelector('a[href],button,input,select,textarea,[role=button],[role=link]') &&
            !['SELECT', 'TEXTAREA'].includes(el.tagName)) walk(el, depth + 1);
        continue;
      }
      if (r === 'img') {
        const alt = el.getAttribute('alt');
        if (alt) push(depth, `- img "${clean(alt, 100)}"`);
        continue;
      }
      if (el.tagName === 'IFRAME') {
        let doc = null;
        try { doc = el.contentDocument; } catch (e) { /* cross-origin */ }
        if (doc && doc.body) { push(depth, '- iframe:'); walk(doc.body, depth + 1); }
        else push(depth, `- iframe (other site: ${clean(el.src, 80)})`);
        continue;
      }
      if (el.tagName === 'svg') continue;
      const lm = el.getAttribute('role') === 'dialog' ? 'dialog' : LANDMARKS[el.tagName];
      if (lm) {
        const name = el.getAttribute('aria-label');
        push(depth, `- ${lm}${name ? ` "${clean(name, 60)}"` : ''}:`);
        walk(el, depth + 1);
      } else if (el.tagName === 'LI') {
        push(depth, '- listitem:');
        walk(el, depth + 1);
      } else {
        walk(el, depth);
      }
      if (el.shadowRoot) walk(el.shadowRoot, depth);
    }
  };
  walk(document.body || document.documentElement, 0);
  const head = [`Page: ${document.title}`, `URL: ${location.href}`,
    `Scroll: ${Math.round(scrollY)} of ${Math.max(0, document.documentElement.scrollHeight - innerHeight)} px`, ''];
  if (cut) lines.push(`… (cut at ${maxChars} characters; scroll or use text/evaluate for more)`);
  return head.concat(lines).join('\n');
}

// Finds an element by ref or selector, scrolls it into view and returns its centre in the
// top window's CSS pixels (adding the offsets of same-site iframes it sits in).
export function locate(args) {
  const { ref, selector, scroll = true } = args;
  let el = null;
  if (ref) el = window.__cdyRefs?.get(ref)?.deref();
  else if (selector) el = document.querySelector(selector);
  if (!el || !el.isConnected) {
    throw new Error(ref ? `No element ${ref} on the page now. Take a new snapshot.`
      : `No element matches ${selector}.`);
  }
  if (scroll) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  for (let w = el.ownerDocument.defaultView; w && w !== window.top; w = w.parent) {
    const fr = w.frameElement.getBoundingClientRect();
    x += fr.left; y += fr.top;
  }
  return { x, y, tag: el.tagName.toLowerCase(), w: r.width, h: r.height };
}

export function focusForTyping(args) {
  const { ref, selector, clear } = args;
  const el = ref ? window.__cdyRefs?.get(ref)?.deref() : document.querySelector(selector);
  if (!el || !el.isConnected) throw new Error('Element not found. Take a new snapshot.');
  if (el.tagName === 'SELECT') throw new Error('That is a <select>: use the select tool.');
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  el.focus();
  if (clear) {
    if ('value' in el && typeof el.select === 'function') {
      try { el.select(); } catch (e) { el.value = ''; }
    } else if (el.isContentEditable) {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      const sel = el.ownerDocument.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
    }
  }
  return true;
}

export function selectOptions(args) {
  const { ref, selector, values } = args;
  const el = ref ? window.__cdyRefs?.get(ref)?.deref() : document.querySelector(selector);
  if (!el || el.tagName !== 'SELECT') throw new Error('That element is not a <select>.');
  const want = new Set(values);
  const chosen = [];
  for (const o of el.options) {
    const hit = want.has(o.value) || want.has(o.text.trim());
    if (hit && !el.multiple && chosen.length) continue;
    o.selected = hit;
    if (hit) chosen.push(o.text.trim());
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  if (!chosen.length) throw new Error('None of those options exist.');
  return chosen;
}

export function pageText(args) {
  const { ref, selector, max = 40000 } = args;
  const el = ref ? window.__cdyRefs?.get(ref)?.deref()
    : selector ? document.querySelector(selector) : document.body;
  if (!el) throw new Error('Element not found. Take a new snapshot.');
  const t = (el.innerText || el.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > max ? t.slice(0, max) + '\n… (cut)' : t;
}

export function hasText(text) {
  return (document.body?.innerText || '').includes(text);
}

// The pill at the bottom right that says which agent is using the tab
export function showPill(args) {
  const { label, color, action } = args;
  let host = document.getElementById('codedy-browser-pill');
  if (!host) {
    host = document.createElement('div');
    host.id = 'codedy-browser-pill';
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .pill{display:flex;align-items:center;gap:8px;max-width:420px;padding:8px 12px 8px 10px;
        border-radius:999px;background:rgba(24,18,36,.92);color:#fff;
        font:500 12px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
        box-shadow:0 4px 18px rgba(0,0,0,.35);transition:opacity .4s;opacity:1}
      .pill.hide{opacity:0}
      .dot{flex:none;width:9px;height:9px;border-radius:50%}
      .who{font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .act{opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;
    const pill = document.createElement('div');
    pill.className = 'pill';
    for (const c of ['dot', 'who', 'act']) {
      const s = document.createElement('span'); s.className = c; pill.appendChild(s);
    }
    root.append(style, pill);
    (document.body || document.documentElement).appendChild(host);
  }
  const root = host.shadowRoot;
  const pill = root.querySelector('.pill');
  root.querySelector('.dot').style.background = color;
  root.querySelector('.who').textContent = label;
  root.querySelector('.act').textContent = action;
  pill.classList.remove('hide');
  clearTimeout(window.__cdyPillTimer);
  window.__cdyPillTimer = setTimeout(() => pill.classList.add('hide'), 4000);
  return true;
}

// A glowing gradient frame around the viewport while an agent works in the tab.
// It fades out after a few quiet seconds and comes back with the next action.
export function showFrame(args) {
  const { color, glow } = args;
  let host = document.getElementById('codedy-browser-frame');
  if (!host) {
    host = document.createElement('div');
    host.id = 'codedy-browser-frame';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host{all:initial}
      .wrap{position:fixed;inset:0;opacity:0;transition:opacity .5s ease}
      .wrap.on{opacity:1}
      .ring{position:absolute;inset:0;padding:3px;
        background:linear-gradient(115deg,var(--c1),var(--c2),var(--c1),var(--c2),var(--c1));
        background-size:300% 300%;animation:flow 6s linear infinite;
        -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
        -webkit-mask-composite:xor;mask-composite:exclude}
      .glow{position:absolute;inset:0;
        box-shadow:inset 0 0 22px 2px color-mix(in srgb,var(--c1) 55%,transparent),
                   inset 0 0 60px 6px color-mix(in srgb,var(--c2) 22%,transparent);
        animation:breathe 2.6s ease-in-out infinite}
      @keyframes flow{from{background-position:0% 50%}to{background-position:300% 50%}}
      @keyframes breathe{0%,100%{opacity:.65}50%{opacity:1}}
      @media (prefers-reduced-motion:reduce){.ring,.glow{animation:none}}`;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = '<div class="glow"></div><div class="ring"></div>';
    root.append(style, wrap);
    (document.body || document.documentElement).appendChild(host);
  }
  host.style.setProperty('--c1', color);
  host.style.setProperty('--c2', glow || color);
  const wrap = host.shadowRoot.querySelector('.wrap');
  requestAnimationFrame(() => wrap.classList.add('on'));
  clearTimeout(window.__cdyFrameTimer);
  window.__cdyFrameTimer = setTimeout(() => wrap.classList.remove('on'), 8000);
  return true;
}

// The agent's pointer: glides to (x, y), then shows a click ripple if asked.
// Resolves once it has arrived, so the real click lands after the pointer does.
export function moveCursor(args) {
  const { x, y, color, label, click } = args;
  let host = document.getElementById('codedy-browser-cursor');
  if (!host) {
    host = document.createElement('div');
    host.id = 'codedy-browser-cursor';
    host.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host{all:initial}
      .cur{position:fixed;left:0;top:0;transition:transform .55s cubic-bezier(.22,.8,.26,1),opacity .4s;
        will-change:transform;opacity:1}
      .cur.hide{opacity:0}
      svg{display:block;filter:drop-shadow(0 2px 4px rgba(0,0,0,.35))}
      .tag{position:absolute;left:18px;top:20px;padding:3px 8px;border-radius:999px;color:#fff;
        font:600 11px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;white-space:nowrap;
        box-shadow:0 2px 8px rgba(0,0,0,.25)}
      .ripple{position:fixed;left:0;top:0;width:36px;height:36px;margin:-18px 0 0 -18px;border-radius:50%;
        border:2px solid var(--c);animation:ripple .55s ease-out forwards}
      @keyframes ripple{from{transform:var(--at) scale(.2);opacity:1}to{transform:var(--at) scale(1.4);opacity:0}}
      @media (prefers-reduced-motion:reduce){.cur{transition:opacity .2s}}`;
    const cur = document.createElement('div');
    cur.className = 'cur';
    cur.innerHTML = `<svg width="22" height="24" viewBox="0 0 22 24" aria-hidden="true">
      <path d="M2 1.5 L2 19.5 L7 15 L10.3 22.3 L13.6 20.8 L10.4 13.7 L17 13.3 Z"
        fill="var(--c)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
      <span class="tag"></span>`;
    root.append(style, cur);
    (document.body || document.documentElement).appendChild(host);
    const start = window.__cdyCursorAt || { x: innerWidth / 2, y: innerHeight / 2 };
    cur.style.transition = 'none';
    cur.style.transform = `translate(${start.x}px,${start.y}px)`;
    cur.getBoundingClientRect();
    cur.style.transition = '';
  }
  const root = host.shadowRoot;
  const cur = root.querySelector('.cur');
  host.style.setProperty('--c', color);
  const tag = root.querySelector('.tag');
  tag.textContent = label || '';
  tag.style.background = color;
  tag.style.display = label ? '' : 'none';
  cur.classList.remove('hide');
  cur.style.transform = `translate(${x}px,${y}px)`;
  window.__cdyCursorAt = { x, y };
  clearTimeout(window.__cdyCursorTimer);
  window.__cdyCursorTimer = setTimeout(() => cur.classList.add('hide'), 8000);
  return new Promise((resolve) => setTimeout(() => {
    if (click) {
      const r = document.createElement('div');
      r.className = 'ripple';
      r.style.setProperty('--at', `translate(${x}px,${y}px)`);
      r.style.transform = `translate(${x}px,${y}px)`;
      root.appendChild(r);
      setTimeout(() => r.remove(), 700);
    }
    resolve(true);
  }, 560));
}
