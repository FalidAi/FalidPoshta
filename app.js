/* ===== MyMail — демо-почта на localStorage =====
   Регистрация по номеру телефона + код подтверждения,
   почтовый адрес вида name@mymail.app, папки, поиск,
   отправка писем между аккаунтами внутри приложения. */
'use strict';

const LS = {
  users: 'mymail_users_v1',      // { [phone]: user }
  session: 'mymail_session_v1',  // текущий телефон
  mails: 'mymail_mails_v1',      // массив всех писем
};
const DOMAIN = '@mymail.app';
const FOLDER_NAMES = { inbox:'📥 Входящие', sent:'📤 Отправленные', drafts:'📝 Черновики', archive:'📦 Архив', trash:'🗑 Корзина' };

/* ---------- утилиты ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function load(key, def) { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; } }
function save(key, val) { localStorage.setItem(key, JSON.stringify(val)); }

// «Хэш» пароля (демо! не использовать в проде)
function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function normalizePhone(raw) {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('8') && d.length === 11) d = '7' + d;
  return d;
}
function prettyPhone(p) {
  if (p.length === 11) return `+${p[0]} (${p.slice(1,4)}) ${p.slice(4,7)}-${p.slice(7,9)}-${p.slice(9)}`;
  return '+' + p;
}
function esc(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }
function fmtDate(ts) {
  const d = new Date(ts), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' });
  return d.toLocaleDateString('ru-RU', { day:'numeric', month:'short' });
}
function fmtFull(ts) {
  return new Date(ts).toLocaleString('ru-RU', { day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit' });
}

let toastTimer;
function toast(msg, type = 'ok') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3000);
}

/* ---------- состояние ---------- */
let state = {
  user: null,        // текущий пользователь
  folder: 'inbox',   // активная вкладка
  openId: null,      // открытое письмо
  search: '',
  regCode: null,     // выданный код регистрации
  codeStage: false,  // второй шаг регистрации (после кода)
};

const getUsers = () => load(LS.users, {});
const getMails = () => load(LS.mails, []);
const setMails = m => save(LS.mails, m);

/* ================= АВТОРИЗАЦИЯ ================= */

function initAuthTabs() {
  $$('.tab-btn[data-auth-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.tab-btn[data-auth-tab]').forEach(b => b.classList.toggle('active', b === btn));
      const isLogin = btn.dataset.authTab === 'login';
      $('#loginForm').classList.toggle('hidden', !isLogin);
      $('#registerForm').classList.toggle('hidden', isLogin);
      resetRegisterForm();
    });
  });
}

function resetRegisterForm() {
  state.regCode = null;
  state.codeStage = false;
  state.draftId = null;
  $('#regStep2').classList.add('hidden');
  $('#codeSection').classList.add('hidden');
  $('#regBtn').textContent = 'Получить код';
  $('#registerForm').reset();
}

$('#registerForm').addEventListener('submit', e => {
  e.preventDefault();
  const phone = normalizePhone($('#regPhone').value);

  if (!state.codeStage) {
    // Шаг 1: проверяем телефон и показываем дополнительные поля + код
    if (phone.length < 10) return toast('Введите корректный номер телефона', 'err');
    // на шаге 1 скрытые поля не должны блокировать отправку формы браузером
    $('#regName').required = false; $('#regEmail').required = false;
    if (getUsers()[phone]) return toast('Этот номер уже зарегистрирован. Войдите.', 'err');
    $('#regStep2').classList.remove('hidden');
    state.regCode = String(Math.floor(1000 + Math.random() * 9000));
    $('#codeSentTo').textContent = prettyPhone(phone);
    $('#demoCode').textContent = state.regCode.split('').join(' ');
    $('#codeSection').classList.remove('hidden');
    $('#regBtn').textContent = 'Зарегистрироваться';
    ['#regName', '#regEmail'].forEach(sel => $(sel).addEventListener('input', () => { $(sel).required = true; }, { once: true }));
    return;
  }

  // Шаг 2: проверяем код и создаём аккаунт
  if ($('#regCode').value.trim() !== state.regCode) return toast('Неверный код из SMS', 'err');
  const name = $('#regName').value.trim();
  const emailLocal = $('#regEmail').value.trim().toLowerCase();
  const password = $('#regPassword').value;
  if (!name) return toast('Введите имя', 'err');
  if (!/^[a-z0-9._-]{3,30}$/.test(emailLocal)) return toast('Название почты: латиница, цифры, . _ - (3–30 символов)', 'err');
  if (password.length < 6) return toast('Пароль минимум 6 символов', 'err');

  const users = getUsers();
  if (Object.values(users).some(u => u.email === emailLocal + DOMAIN)) {
    return toast('Такое название почты уже занято', 'err');
  }

  const user = {
    phone, name, email: emailLocal + DOMAIN,
    passHash: hash(password),
    createdAt: Date.now(),
  };
  users[phone] = user;
  save(LS.users, users);
  login(user);
  welcomeMail(user);
  toast(`Добро пожаловать, ${user.name}! Почта ${user.email} создана 🎉`);
});

$('#loginForm').addEventListener('submit', e => {
  e.preventDefault();
  const phone = normalizePhone($('#loginPhone').value);
  const user = getUsers()[phone];
  if (!user) return toast('Аккаунт с таким номером не найден. Зарегистрируйтесь.', 'err');
  if (user.passHash !== hash($('#loginPassword').value)) return toast('Неверный пароль', 'err');
  login(user);
  toast(`С возвращением, ${user.name}!`);
});

function login(user) {
  state.user = user;
  save(LS.session, user.phone);
  $('#authScreen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#avatarLetter').textContent = user.name[0].toUpperCase();
  state.folder = 'inbox';
  state.openId = null;
  state.search = '';
  $('#searchInput').value = '';
  setActiveFolder();
  render();
}

function logout() {
  localStorage.removeItem(LS.session);
  location.reload();
}

/* Приветственное письмо при регистрации */
function welcomeMail(user) {
  const mails = getMails();
  mails.push({
    id: uid(), owner: user.phone, folder: 'inbox', read: false, ts: Date.now(),
    fromName: 'Команда MyMail', fromAddr: 'support' + DOMAIN,
    to: [{ name: user.name, addr: user.email }],
    subject: 'Добро пожаловать в MyMail! 👋',
    body: `${user.name}, ваш адрес ${user.email} активен.\n\nЧто можно делать:\n• Писать письма другим пользователям MyMail (в поле «Кому» — их адрес или номер телефона)\n• Использовать папки: Входящие, Отправленные, Черновики, Архив, Корзина\n• Искать письма через строку поиска сверху\n• Открыть профиль (аватар справа вверху)\n\nПриятного пользования!`,
  });
  setMails(mails);
}

/* ================= ПИСЬМА ================= */

function myMails() {
  return getMails().filter(m => m.owner === state.user.phone);
}

function folderMails() {
  let list = myMails().filter(m => m.folder === state.folder);
  if (state.search) {
    const q = state.search.toLowerCase();
    list = list.filter(m =>
      (m.subject || '').toLowerCase().includes(q) ||
      (m.body || '').toLowerCase().includes(q) ||
      (m.fromName || '').toLowerCase().includes(q) ||
      (m.fromAddr || '').toLowerCase().includes(q) ||
      (m.to || []).some(t => t.addr.toLowerCase().includes(q))
    );
  }
  return list.sort((a, b) => b.ts - a.ts);
}

function findRecipient(addrRaw) {
  const a = addrRaw.trim().toLowerCase();
  const users = getUsers();
  if (/^\d+$/.test(normalizePhone(a))) {
    return users[normalizePhone(a)] || null;
  }
  return Object.values(users).find(u => u.email.toLowerCase() === a) || null;
}

/* ---------- список ---------- */
function renderList() {
  const box = $('#mailList');
  const list = folderMails();
  $('#folderTitle').textContent = FOLDER_NAMES[state.folder];

  if (!list.length) {
    box.innerHTML = `<div class="empty-list">${state.search ? 'Ничего не найдено 🔍' : 'Здесь пока пусто 📭'}</div>`;
    return;
  }
  box.innerHTML = list.map(m => {
    const who = state.folder === 'sent' || state.folder === 'drafts'
      ? (m.to || []).map(t => t.name || t.addr).join(', ')
      : (m.fromName || m.fromAddr);
    return `<div class="mail-item ${m.read ? '' : 'unread'} ${m.id === state.openId ? 'active' : ''}" data-id="${m.id}">
      <div class="row1"><span class="from">${esc(who)}</span><span class="date">${fmtDate(m.ts)}</span></div>
      <div class="subj">${esc(m.subject || '(без темы)')}</div>
      <div class="prev">${esc((m.body || '').slice(0, 70))}</div>
    </div>`;
  }).join('');

  box.querySelectorAll('.mail-item').forEach(el => {
    el.addEventListener('click', () => openMail(el.dataset.id));
  });
}

function updateBadge() {
  const unread = myMails().filter(m => m.folder === 'inbox' && !m.read).length;
  $('#inboxBadge').textContent = unread || '';
}

function updateStorage() {
  const used = new Blob([JSON.stringify(getMails())]).size;
  const limit = 4 * 1024 * 1024; // условные 4 МБ
  $('#storageFill').style.width = Math.min(100, used / limit * 100) + '%';
  $('#storageText').textContent = `${(used / 1024).toFixed(1)} КБ из 4 МБ`;
}

/* ---------- просмотр ---------- */
function openMail(id) {
  const mails = getMails();
  const m = mails.find(x => x.id === id && x.owner === state.user.phone);
  if (!m) return;
  if (m.folder === 'drafts') return editDraft(id);
  if (!m.read) { m.read = true; setMails(mails); }
  state.openId = id;
  hideCompose();
  $('#detailEmpty').classList.add('hidden');
  const v = $('#mailView');
  v.classList.remove('hidden');
  const dirLabel = m.folder === 'sent' || m.folder === 'drafts'
    ? 'Кому: ' + (m.to || []).map(t => t.addr).join(', ')
    : 'От: ' + m.fromAddr;
  v.innerHTML = `
    <div class="mv-head">
      <h1>${esc(m.subject || '(без темы)')}</h1>
      <div class="mv-meta">
        <div class="mv-avatar">${esc((m.fromName || m.fromAddr)[0].toUpperCase())}</div>
        <div class="mv-from"><b>${esc(m.fromName || 'Без имени')}</b><div>${esc(dirLabel)}</div></div>
        <div class="mv-time">${fmtFull(m.ts)}</div>
      </div>
      <div class="mv-actions">
        <button class="btn ghost small" data-act="reply">↩️ Ответить</button>
        <button class="btn ghost small" data-act="forward">➡️ Переслать</button>
        ${m.folder !== 'archive' ? '<button class="btn ghost small" data-act="archive">📦 В архив</button>' : ''}
        ${m.folder !== 'trash' ? '<button class="btn danger small" data-act="trash">🗑 Удалить</button>' : '<button class="btn ghost small" data-act="restore">♻️ Вернуть</button>'}
        ${m.folder === 'trash' ? '<button class="btn danger small" data-act="delete">❌ Навсегда</button>' : ''}
      </div>
      ${m.external ? `<div style="margin-top:10px;font-size:12px;color:${m.delivered ? 'var(--ok)' : 'var(--danger)'}">${m.delivered ? '✅ Внешняя доставка выполнена через 1secmail' : '⚠ Внешняя отправка не удалась (нет сервера/CORS) — сохранено локально'}</div>` : ''}
      <div class="mv-body">${esc(m.body)}</div>
    </div>`;
  v.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => mailAction(b.dataset.act, m)));
  renderList();
  updateBadge();
}

function moveMail(id, folder) {
  const mails = getMails();
  const m = mails.find(x => x.id === id);
  if (m) { m.folder = folder; setMails(mails); }
  state.openId = null;
  $('#mailView').classList.add('hidden');
  $('#detailEmpty').classList.remove('hidden');
  render();
}

function mailAction(act, m) {
  switch (act) {
    case 'reply': showCompose({ to: m.fromAddr, subject: 'Re: ' + (m.subject || ''), replyTo: m.id }); break;
    case 'forward': showCompose({ to: '', subject: 'Fwd: ' + (m.subject || ''), body: '\n\n---------- Пересланное сообщение ----------\nОт: ' + m.fromAddr + '\nТема: ' + m.subject + '\n\n' + m.body }); break;
    case 'archive': moveMail(m.id, 'archive'); toast('Перемещено в архив'); break;
    case 'trash': moveMail(m.id, 'trash'); toast('Перемещено в корзину'); break;
    case 'restore': moveMail(m.id, 'inbox'); toast('Восстановлено'); break;
    case 'delete': {
      if (!confirm('Удалить это письмо навсегда?')) return;
      setMails(getMails().filter(x => x.id !== m.id));
      state.openId = null;
      $('#mailView').classList.add('hidden');
      $('#detailEmpty').classList.remove('hidden');
      render(); toast('Удалено навсегда');
      break;
    }
  }
}

/* ---------- внешняя доставка (best-effort, без своего сервера) ----------
   MyMail — статичное приложение без бэкенда, поэтому реальная отправка
   наружу идёт через публичный API 1secmail (он же генерирует временные
   ящики вида name@1secmail.com). Если запрос блокируется CORS или сервис
   недоступен — письмо сохраняется в папке «Отправленные» с пометкой. */
const EXT_DOMAINS = ['1secmail.com','1secmail.org','1secmail.net','web-library.net','gmx.temp-mail.io'];

async function deliverExternal(fromAddr, toAddr, subject, body) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch('https://api.1secmail.com/api/v1/?action=send', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: fromAddr, to: toAddr, subject, text: body }),
    });
    return r.ok;
  } catch { return false; } finally { clearTimeout(t); }
}

/* ---------- написание ---------- */
function showCompose(prefill = {}) {
  if (!prefill.keepDraft) state.draftId = null;
  $('#detailEmpty').classList.add('hidden');
  $('#mailView').classList.add('hidden');
  const f = $('#composeForm');
  f.classList.remove('hidden');
  $('#composeTitle').textContent = prefill.replyTo ? 'Ответ на письмо' : 'Новое письмо';
  $('#cTo').value = prefill.to || '';
  $('#cSubject').value = prefill.subject || '';
  $('#cBody').value = prefill.body || '';
  $('#composeStatus').textContent = '';
  $('#replyToId').value = prefill.replyTo || '';
  $('#cTo').focus();
}

function hideCompose() { $('#composeForm').classList.add('hidden'); }

function collectCompose() {
  return {
    to: $('#cTo').value,
    subject: $('#cSubject').value.trim(),
    body: $('#cBody').value,
  };
}

function saveDraftIfNeeded() {
  // обновляем существующий черновик или не трогаем
  const mails = getMails();
  const d = mails.find(m => m.id === state.draftId);
  if (d) {
    const c = collectCompose();
    d.subject = c.subject; d.body = c.body; d.updatedTs = Date.now();
    setMails(mails);
    return d;
  }
  return null;
}

$('#draftBtn').addEventListener('click', () => {
  const c = collectCompose();
  if (!c.to && !c.body && !c.subject) return toast('Нечего сохранять', 'err');
  const mails = getMails();
  const existing = state.draftId ? mails.find(m => m.id === state.draftId) : null;
  if (existing) {
    existing.subject = c.subject; existing.body = c.body; existing.ts = Date.now();
  } else {
    state.draftId = uid();
    mails.push({
      id: state.draftId, owner: state.user.phone, folder: 'drafts', read: true, ts: Date.now(),
      fromName: state.user.name, fromAddr: state.user.email,
      to: [{ name: '', addr: c.to }], subject: c.subject, body: c.body,
    });
  }
  setMails(mails);
  toast('Черновик сохранён 💾');
  render();
});

$('#composeForm').addEventListener('submit', async e => {
  e.preventDefault();
  const c = collectCompose();
  const status = $('#composeStatus');
  const recip = findRecipient(c.to);

  if (recip) {
    // Внутренняя доставка между аккаунтами MyMail
    const mails = getMails();
    const now = Date.now();
    const base = {
      id: uid(), ts: now,
      fromName: state.user.name, fromAddr: state.user.email,
      to: [{ name: recip.name, addr: recip.email }],
      subject: c.subject, body: c.body,
    };
    mails.push({ ...base, owner: state.user.phone, folder: 'sent', read: true });
    mails.push({ ...base, id: uid(), owner: recip.phone, folder: 'inbox', read: false });
    setMails(mails.filter(m => m.id !== state.draftId));
    state.draftId = null;
    status.classList.remove('err');
    status.textContent = `✅ Доставлено на ${recip.email}`;
    render();
    toast(`Письмо доставлено: ${recip.name} (${recip.email})`);
    setTimeout(() => { hideCompose(); showDetailDefault(); }, 900);
    return;
  }

  // Внешний адрес — пробуем реально отправить через публичный API
  const toClean = c.to.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toClean)) {
    status.classList.add('err');
    status.textContent = '⚠ Получатель не найден в MyMail и адрес выглядит некорректно.';
    return;
  }
  status.textContent = '⏳ Отправка…';
  const ok = await deliverExternal(state.user.email, toClean, c.subject || '(без темы)', c.body);
  const mails = getMails();
  mails.push({
    id: uid(), owner: state.user.phone, folder: 'sent', read: true, ts: Date.now(),
    fromName: state.user.name, fromAddr: state.user.email,
    to: [{ name: '', addr: toClean }], subject: c.subject, body: c.body,
    external: true, delivered: ok,
  });
  setMails(mails.filter(m => m.id !== state.draftId));
  state.draftId = null;
  status.classList.remove('err');
  if (ok) {
    status.textContent = `✅ Письмо отправлено на ${toClean}`;
    toast(`Отправлено на ${toClean}`);
    setTimeout(() => { hideCompose(); showDetailDefault(); }, 900);
  } else {
    status.textContent = `ℹ Сохранено в «Отправленные». Прямая отправка на ${toClean} сейчас недоступна (статичное демо без сервера).`;
    toast('Сохранено в «Отправленные» (внешняя отправка недоступна)', 'err');
  }
  render();
});

function showDetailDefault() {
  $('#detailEmpty').classList.remove('hidden');
  $('#mailView').classList.add('hidden');
}

function editDraft(id) {
  const m = getMails().find(x => x.id === id);
  if (!m) return;
  state.draftId = id;
  const addr = ((m.to[0] || {}).addr || '').split(';')[0].trim();
  showCompose({ keepDraft: true, to: addr.startsWith('черновик:') ? '' : addr, subject: m.subject, body: m.body });
}

/* ================= РЕНДЕР ================= */

function render() {
  renderList();
  updateBadge();
  updateStorage();
}

function setActiveFolder() {
  $$('.folder').forEach(b => b.classList.toggle('active', b.dataset.folder === state.folder));
}

$$('.folder').forEach(btn => {
  btn.addEventListener('click', () => {
    state.folder = btn.dataset.folder;
    state.openId = null;
    state.draftId = null;
    hideCompose();
    showDetailDefault();
    setActiveFolder();
    render();
  });
});

$('#refreshBtn').addEventListener('click', () => { render(); toast('Обновлено ⟳'); });

$('#searchInput').addEventListener('input', e => { state.search = e.target.value; renderList(); });

$('#composeBtn').addEventListener('click', () => { state.draftId = null; showCompose(); });
$('#closeCompose').addEventListener('click', () => { hideCompose(); showDetailDefault(); });

/* ================= ПРОФИЛЬ ================= */

$('#profileBtn').addEventListener('click', () => {
  const u = state.user;
  const all = myMails();
  $('#pAvatar').textContent = u.name[0].toUpperCase();
  $('#pName').textContent = u.name;
  $('#pEmail').textContent = u.email;
  $('#pPhone').textContent = prettyPhone(u.phone);
  $('#statTotal').textContent = all.length;
  $('#statUnread').textContent = all.filter(m => !m.read && m.folder === 'inbox').length;
  $('#statSent').textContent = all.filter(m => m.folder === 'sent').length;
  $('#profileModal').classList.remove('hidden');
});
$('#closeProfile').addEventListener('click', () => $('#profileModal').classList.add('hidden'));
$('#profileModal').addEventListener('click', e => { if (e.target === $('#profileModal')) $('#profileModal').classList.add('hidden'); });

$('#changeNameBtn').addEventListener('click', () => {
  const name = prompt('Новое имя:', state.user.name);
  if (!name || !name.trim()) return;
  const users = getUsers();
  users[state.user.phone].name = name.trim();
  save(LS.users, users);
  state.user.name = name.trim();
  $('#avatarLetter').textContent = state.user.name[0].toUpperCase();
  $('#profileBtn').dispatchEvent(new Event('click'));
  toast('Имя обновлено ✏️');
});

$('#addDemoBtn').addEventListener('click', () => {
  const mails = getMails();
  const demos = [
    ['Анна Смирнова', 'anna' + DOMAIN, 'Привет! Как дела?', 'Привет! Давно не общались. Как ты? Напиши, когда будет время ☕'],
    ['Сервис MyMail', 'no-reply' + DOMAIN, 'Подтверждение адреса', 'Ваш адрес ' + state.user.email + ' успешно подтверждён. Спасибо, что с нами!'],
    ['Игорь (работа)', 'igor' + DOMAIN, 'Отчёт за декабрь', 'Во вложении черновик отчёта. Посмотри до конца недели, пожалуйста.'],
  ];
  demos.forEach(([n, a, s, b], i) => mails.push({
    id: uid(), owner: state.user.phone, folder: 'inbox', read: false, ts: Date.now() - i * 3600_000,
    fromName: n, fromAddr: a, to: [{ name: state.user.name, addr: state.user.email }], subject: s, body: b,
  }));
  setMails(mails);
  $('#profileModal').classList.add('hidden');
  state.folder = 'inbox'; setActiveFolder(); render();
  toast('Добавлено 3 тестовых письма 🧪');
});

$('#clearAllBtn').addEventListener('click', () => {
  if (!confirm('Удалить ВСЕ письма этого аккаунта?')) return;
  setMails(getMails().filter(m => m.owner !== state.user.phone));
  state.openId = null; hideCompose(); showDetailDefault(); render();
  toast('Почта очищена 🧹');
});

$('#logoutBtn').addEventListener('click', logout);

/* ================= СТАРТ ================= */

initAuthTabs();
(function boot() {
  const session = load(LS.session, null);
  const user = session && getUsers()[session];
  if (user) login(user);
  else $('#authScreen').classList.remove('hidden');
})();
