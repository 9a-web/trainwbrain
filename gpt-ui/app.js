'use strict';

const API = '/api/gpt';
const LS_TOKEN = 'gpt_token_v1';
const LS_THREADS = 'gpt_threads_v1';
const LS_LAST = 'gpt_last_thread_v1';

const $ = (id) => document.getElementById(id);
const el = {
  login: $('login'), app: $('app'), loginForm: $('login-form'), loginPass: $('login-pass'),
  loginError: $('login-error'), messages: $('messages'), empty: $('empty'),
  composer: $('composer'), input: $('input'), send: $('btn-send'), stop: $('btn-stop'),
  threads: $('threads'), drawer: $('drawer'), scrim: $('scrim'), banner: $('banner'),
  modelBadge: $('model-badge'), hint: $('hint-status'),
};

let token = localStorage.getItem(LS_TOKEN) || '';
let threads = loadThreads();
let currentId = localStorage.getItem(LS_LAST) || null;
let controller = null;
let modelName = '';

/* ------------------------------ хранилище ------------------------------ */

function loadThreads() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_THREADS) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}
function saveThreads() {
  try {
    // держим не больше 60 чатов, чтобы не переполнить localStorage
    threads = threads.slice(0, 60);
    localStorage.setItem(LS_THREADS, JSON.stringify(threads));
  } catch {}
}
function currentThread() {
  return threads.find((t) => t.id === currentId) || null;
}
function newThread() {
  const t = { id: String(Date.now()) + Math.random().toString(36).slice(2, 7), title: 'Новый чат', messages: [], updated: Date.now() };
  threads.unshift(t);
  currentId = t.id;
  localStorage.setItem(LS_LAST, currentId);
  saveThreads();
  return t;
}

/* ------------------------------ авторизация ---------------------------- */

async function checkAuth() {
  if (!token) return false;
  try {
    const r = await fetch(`${API}/health`, { headers: { 'X-GPT-Token': token } });
    if (r.status === 401) { token = ''; localStorage.removeItem(LS_TOKEN); return false; }
    if (!r.ok) return true; // сервер ответил, но не 401 — пусть пробует
    const d = await r.json();
    modelName = d.model || '';
    el.modelBadge.textContent = modelName || '—';
    showKeyState(d);
    return true;
  } catch { return false; }
}

function showKeyState(d) {
  if (d.key_state === 'revoked') {
    el.banner.textContent = '⚠️ ' + (d.key_message || 'Ключ отозван — нужен новый.');
    el.banner.classList.remove('hidden');
  } else if (d.key_expired) {
    el.banner.textContent = 'Ключ ChatGPT истёк — ответы недоступны. Нужен новый ключ.';
    el.banner.classList.remove('hidden');
  } else if (typeof d.days_left === 'number' && d.days_left < 2) {
    el.banner.textContent = `Ключ действует ещё ${d.days_left} дн. После этого интерфейс перестанет отвечать.`;
    el.banner.classList.remove('hidden');
  } else {
    el.banner.classList.add('hidden');
  }
  if (typeof d.days_left === 'number') {
    el.hint.textContent = `${d.model || modelName} · ключ ещё ${d.days_left} дн.`;
  }
}

function showLogin(msg) {
  el.app.classList.add('hidden');
  el.login.classList.remove('hidden');
  el.loginError.textContent = msg || '';
  setTimeout(() => el.loginPass.focus(), 80);
}

el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = el.loginPass.value.trim();
  if (!val) return;
  el.loginError.textContent = '';
  try {
    const r = await fetch(`${API}/health`, { headers: { 'X-GPT-Token': val } });
    if (r.status === 401) { el.loginError.textContent = 'Неверный пароль'; return; }
    if (!r.ok) { el.loginError.textContent = `Сервер ответил ${r.status}`; return; }
    token = val;
    localStorage.setItem(LS_TOKEN, token);
    const d = await r.json();
    modelName = d.model || '';
    el.modelBadge.textContent = modelName || '—';
    showKeyState(d);
    enterApp();
  } catch (err) {
    el.loginError.textContent = 'Нет связи с сервером';
  }
});

function enterApp() {
  el.login.classList.add('hidden');
  el.app.classList.remove('hidden');
  if (!threads.length) newThread();
  if (!currentThread()) currentId = threads[0]?.id || null;
  renderThreads();
  renderMessages();
}

/* ------------------------------ рендер -------------------------------- */

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Минимальный markdown: блоки кода, инлайн-код, жирный, курсив, заголовки, списки, ссылки.
function renderMarkdown(src) {
  const blocks = [];
  let text = String(src).replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (m, lang, code) => {
    const i = blocks.length;
    blocks.push({ lang: (lang || '').trim(), code });
    return `\u0000CODE${i}\u0000`;
  });

  text = escapeHtml(text);
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  const lines = text.split('\n');
  const out = [];
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const codeMatch = line.match(/^\u0000CODE(\d+)\u0000$/);
    if (codeMatch) { closeList(); out.push(renderCodeBlock(blocks[+codeMatch[1]])); continue; }
    if (!line.trim()) { closeList(); continue; }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) { closeList(); const lvl = h[1].length; out.push(`<h${lvl}>${h[2]}</h${lvl}>`); continue; }
    const ul = line.match(/^[-*+]\s+(.*)$/);
    if (ul) { if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${ul[1]}</li>`); continue; }
    const ol = line.match(/^\d+[.)]\s+(.*)$/);
    if (ol) { if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${ol[1]}</li>`); continue; }
    closeList();
    out.push(`<p>${line}</p>`);
  }
  closeList();
  return out.join('');
}

function renderCodeBlock({ lang, code }) {
  const body = escapeHtml(code.replace(/\n$/, ''));
  return `<div class="codeblock"><span class="lang">${escapeHtml(lang || 'code')}</span>` +
    `<button class="copy" type="button">Копировать</button>` +
    `<pre><code>${body}</code></pre></div>`;
}

function renderMessages() {
  const t = currentThread();
  el.messages.innerHTML = '';
  if (!t || !t.messages.length) {
    el.messages.appendChild(el.empty);
    el.empty.classList.remove('hidden');
    return;
  }
  el.empty.classList.add('hidden');
  for (const m of t.messages) el.messages.appendChild(bubbleFor(m));
  scrollToBottom(true);
}

function bubbleFor(msg) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${msg.role}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (msg.role === 'assistant') {
    bubble.innerHTML = renderMarkdown(msg.content || '');
    if (msg.meta) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = msg.meta;
      bubble.appendChild(meta);
    }
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Копировать';
    copy.onclick = () => copyText(msg.content || '');
    actions.appendChild(copy);
    bubble.appendChild(actions);
  } else {
    bubble.textContent = msg.content || '';
  }
  wrap.appendChild(bubble);
  return wrap;
}

function scrollToBottom(force) {
  const m = el.messages;
  const near = m.scrollHeight - m.scrollTop - m.clientHeight < 120;
  if (force || near) m.scrollTop = m.scrollHeight;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  }
}

el.messages.addEventListener('click', (e) => {
  const btn = e.target.closest('.codeblock .copy');
  if (!btn) return;
  const code = btn.parentElement.querySelector('code');
  copyText(code ? code.textContent : '');
  const old = btn.textContent;
  btn.textContent = 'Скопировано';
  setTimeout(() => { btn.textContent = old; }, 1200);
});

/* ------------------------------ отправка ------------------------------- */

el.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  send();
});

el.input.addEventListener('input', () => {
  el.input.style.height = 'auto';
  el.input.style.height = Math.min(el.input.scrollHeight, 140) + 'px';
  el.send.disabled = !el.input.value.trim();
});

el.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
});

async function send() {
  const text = el.input.value.trim();
  if (!text || controller) return;

  const t = currentThread() || newThread();
  t.messages.push({ role: 'user', content: text });
  if (t.title === 'Новый чат') t.title = text.slice(0, 48);
  t.updated = Date.now();
  saveThreads();
  renderThreads();

  el.input.value = '';
  el.input.style.height = 'auto';
  el.send.disabled = true;

  el.empty.classList.add('hidden');
  el.messages.appendChild(bubbleFor({ role: 'user', content: text }));

  const reply = { role: 'assistant', content: '', meta: '' };
  const node = bubbleFor(reply);
  el.messages.appendChild(node);
  const bubble = node.querySelector('.bubble');
  scrollToBottom(true);

  controller = new AbortController();
  el.stop.classList.remove('hidden');
  el.send.classList.add('hidden');

  const started = Date.now();
  let acc = '';
  let pending = false;

  const paint = () => {
    pending = false;
    bubble.innerHTML = renderMarkdown(acc) + '<span class="cursor"></span>';
    scrollToBottom(false);
  };

  try {
    const r = await fetch(`${API}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GPT-Token': token },
      body: JSON.stringify({ messages: t.messages.map((m) => ({ role: m.role, content: m.content })) }),
      signal: controller.signal,
    });

    if (r.status === 401) { token = ''; localStorage.removeItem(LS_TOKEN); showLogin('Сессия истекла'); return; }
    if (r.status === 429) { acc = 'Слишком много запросов. Подождите минуту.'; paint(); }
    if (!r.body) throw new Error('нет потока');

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data:')) continue;
          let evt;
          try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
          if (evt.type === 'delta') {
            acc += evt.text;
            if (!pending) { pending = true; requestAnimationFrame(paint); }
          } else if (evt.type === 'done') {
            const secs = ((evt.elapsed_ms || (Date.now() - started)) / 1000).toFixed(1);
            reply.meta = `${modelName || 'codex'} · ${secs} с · ${evt.chars || acc.length} симв.`;
          } else if (evt.type === 'error') {
            acc += (acc ? '\n\n' : '') + '⚠️ ' + (evt.message || 'Ошибка');
            paint();
          }
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      acc += (acc ? '\n\n' : '') + '⚠️ ' + err.message;
    }
  } finally {
    controller = null;
    el.stop.classList.add('hidden');
    el.send.classList.remove('hidden');
    el.send.disabled = !el.input.value.trim();

    reply.content = acc || '(пустой ответ)';
    t.messages.push(reply);
    t.updated = Date.now();
    saveThreads();
    renderThreads();
    bubble.innerHTML = renderMarkdown(reply.content);
    if (reply.meta) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = reply.meta;
      bubble.appendChild(meta);
    }
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Копировать';
    copy.onclick = () => copyText(reply.content);
    actions.appendChild(copy);
    bubble.appendChild(actions);
    scrollToBottom(false);
  }
}

el.stop.addEventListener('click', () => { if (controller) controller.abort(); });

/* ------------------------------ чаты ---------------------------------- */

function renderThreads() {
  el.threads.innerHTML = '';
  for (const t of threads) {
    const row = document.createElement('div');
    row.className = 'thread' + (t.id === currentId ? ' active' : '');
    const name = document.createElement('span');
    name.textContent = t.title || 'Без названия';
    const del = document.createElement('span');
    del.className = 'del';
    del.textContent = '✕';
    del.onclick = (e) => {
      e.stopPropagation();
      threads = threads.filter((x) => x.id !== t.id);
      if (currentId === t.id) { currentId = threads[0]?.id || null; localStorage.setItem(LS_LAST, currentId || ''); }
      saveThreads(); renderThreads(); renderMessages();
    };
    row.appendChild(name);
    row.appendChild(del);
    row.onclick = () => {
      currentId = t.id;
      localStorage.setItem(LS_LAST, currentId);
      renderThreads(); renderMessages(); closeDrawer();
    };
    el.threads.appendChild(row);
  }
}

function openDrawer() { el.drawer.classList.add('open'); el.scrim.classList.remove('hidden'); }
function closeDrawer() { el.drawer.classList.remove('open'); el.scrim.classList.add('hidden'); }

$('btn-menu').onclick = openDrawer;
$('btn-close-drawer').onclick = closeDrawer;
el.scrim.onclick = closeDrawer;
$('btn-new').onclick = () => { newThread(); renderThreads(); renderMessages(); closeDrawer(); el.input.focus(); };
$('btn-logout').onclick = () => {
  token = ''; localStorage.removeItem(LS_TOKEN); closeDrawer(); showLogin('');
};

document.querySelectorAll('.chip').forEach((b) => {
  b.onclick = () => { el.input.value = b.dataset.prompt || ''; el.input.dispatchEvent(new Event('input')); el.input.focus(); };
});

/* ------------------------------ старт --------------------------------- */

// Пароль можно передать ссылкой: /gpt/?p=ПАРОЛЬ — удобно открывать с телефона.
(function takeTokenFromUrl() {
  try {
    const u = new URL(window.location.href);
    const p = u.searchParams.get('p') || u.searchParams.get('token');
    if (p) {
      token = p.trim();
      localStorage.setItem(LS_TOKEN, token);
      u.searchParams.delete('p');
      u.searchParams.delete('token');
      history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
    }
  } catch {}
})();

(async () => {
  if (await checkAuth()) enterApp();
  else showLogin('');
})();
