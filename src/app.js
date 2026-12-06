'use strict';
const $ = s => document.querySelector(s);
const CAL = $('#cal'), CARD = $('#card'), PP = $('#pp'), PC = $('#pc'), SUM = $('#sum'), NEXT = $('#next'), PREV = $('#prev'), THM = $('#thm');
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v) } catch (e) {} };
const vib = n => navigator.vibrate && navigator.vibrate(n);
const T = window.__TAURI__ && window.__TAURI__.core;

let J = {};                 // { 'YYYY-MM-DD': { mood: '' | 'red' | 'green', note } }
let pen = null;             // armed pencil: 'red' | 'green' | null
let sel = null;             // date whose card is open
let msg = '', msgT = 0, saveT = 0;
const now = new Date();
let vy = now.getFullYear(), vm = now.getMonth();

// Storage: Rust (journal.json on the phone) inside the app, localStorage in a plain browser.
const api = {
  async load() {
    if (T) return await T.invoke('journal_load');
    try { return JSON.parse(store('journal') || '{}') } catch (e) { return {} }
  },
  async save(date, mood, note) {
    if (T) return T.invoke('journal_save_day', { date, mood, note });
    store('journal', JSON.stringify(J));
  }
};

const pad = n => String(n).padStart(2, '0');
const key = (y, m, d) => y + '-' + pad(m + 1) + '-' + pad(d);
const today = () => { const t = new Date(); return key(t.getFullYear(), t.getMonth(), t.getDate()) };
const parse = k => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
const entry = k => J[k] || { mood: '', note: '' };

function persist(k) {
  const e = entry(k);
  if (!e.mood && !e.note.trim()) delete J[k];
  clearTimeout(saveT); saveT = 0;
  api.save(k, e.mood, e.note).then(() => say('Saved'), () => say('Could not save', 2500));
}
function setMood(k, mood) {
  J[k] = { mood, note: entry(k).note };
  persist(k);
}

// ---------- pill ----------
function say(t, ms = 1100) { msg = t; clearTimeout(msgT); msgT = setTimeout(() => { msg = ''; drawPill() }, ms); drawPill() }
function drawPill() {
  const e = entry(today());
  const label = msg ||
    (pen ? (pen === 'red' ? 'Rough day?' : 'Good day?')
      : e.mood === 'red' ? 'Rough today' : e.mood === 'green' ? 'Good today' : "How's today?");
  PP.innerHTML = '<span></span>';
  PP.firstChild.textContent = label;
  PC.querySelectorAll('.pen').forEach(b => {
    b.classList.toggle('up', b.dataset.c === pen);
    b.classList.toggle('dim', !!pen && b.dataset.c !== pen);
  });
}
const pencil = c => {
  const col = c === 'red' ? '#d6453a' : '#2f9e5d', dk = c === 'red' ? '#a8322a' : '#237a47';
  return '<button class="pen ' + c + '" data-c="' + c + '" aria-label="' + (c === 'red' ? 'Red pencil, bad day' : 'Green pencil, good day') + '">' +
    '<svg viewBox="0 0 24 80"><path d="M12 2 18 20H6Z" fill="#f0d2a4"/><path d="M12 2 14.5 9.5H9.5Z" fill="' + dk + '"/>' +
    '<rect x="6" y="20" width="12" height="42" fill="' + col + '"/><rect x="6" y="20" width="4" height="42" fill="#fff" opacity=".22"/>' +
    '<rect x="6" y="62" width="12" height="8" fill="#c9ccd1"/><rect x="6" y="64.5" width="12" height="1" fill="#8a8f98"/><rect x="6" y="67" width="12" height="1" fill="#8a8f98"/>' +
    '<rect x="6" y="70" width="12" height="8" rx="3" fill="#f2a9b0"/></svg></button>';
};
function usePen(c) {
  vib(8);
  pen = pen === c ? null : c;
  drawCal(); drawPill();
}

// ---------- calendar ----------
const MONTH = (y, m) => new Date(y, m, 1).toLocaleDateString('en', { month: 'long' });
function drawHeader() {
  $('#mt').textContent = MONTH(vy, vm);
  $('#yr').textContent = vy;
  const cur = vy === now.getFullYear() && vm === now.getMonth();
  NEXT.hidden = cur;   // can't go past this month
}
function drawCal(dir) {
  const lead = new Date(vy, vm, 1).getDay(), n = new Date(vy, vm + 1, 0).getDate(), tk = today();
  let h = '', g = 0, r = 0;
  for (let i = 0; i < lead; i++) h += '<i></i>';
  for (let d = 1; d <= n; d++) {
    const k = key(vy, vm, d), e = J[k] || {}, fut = k > tk;
    if (e.mood === 'green') g++; else if (e.mood === 'red') r++;
    h += '<button class="day' + (e.mood === 'red' ? ' r' : e.mood === 'green' ? ' g' : '') + (k === tk ? ' now' : '') +
      (k === sel ? ' sel' : '') + (e.note && e.note.trim() ? ' nt' : '') + (fut ? ' fut' : '') + (pen && !e.mood && k === tk ? ' hint' : '') +
      '" data-d="' + k + '"' + (fut ? ' disabled' : '') + '>' + d + '</button>';
  }
  CAL.classList.remove('inR', 'inL');
  CAL.innerHTML = h;
  if (dir) { void CAL.offsetWidth; CAL.classList.add(dir > 0 ? 'inR' : 'inL') }
  if (!Object.keys(J).length) SUM.innerHTML = '<span>Pick a pencil, then tap a day.</span>';
  else SUM.innerHTML = '<span><i class="dot green"></i>' + g + ' good</span><span><i class="dot red"></i>' + r + ' bad</span>';
  drawHeader();
}
function go(dir) {
  if (dir > 0 && vy === now.getFullYear() && vm === now.getMonth()) return;
  vm += dir;
  if (vm < 0) { vm = 11; vy-- } else if (vm > 11) { vm = 0; vy++ }
  sel = null;
  vib(6); drawCal(dir); drawCard();
}
function tapDay(k) {
  if (pen) {
    setMood(k, entry(k).mood === pen ? '' : pen);
    sel = k; vib(12);
  } else {
    sel = sel === k ? null : k;
  }
  drawCal(); drawCard(); drawPill();
  if (sel) CARD.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------- day card ----------
function words(k) { return k === today() ? 'today' : 'that day' }
function cardText(k) {
  const e = entry(k), w = words(k);
  return {
    mood: e.mood === 'red' ? 'Bad day' : e.mood === 'green' ? 'Good day' : 'Not marked',
    ph: e.mood === 'red' ? 'What made ' + w + ' hard?' : e.mood === 'green' ? 'What made ' + w + ' good?' : 'How was ' + (w === 'today' ? 'your day' : w) + '?'
  };
}
function drawCard() {
  if (!sel) { CARD.innerHTML = ''; CARD.removeAttribute('data-k'); return }
  const e = entry(sel), t = cardText(sel);
  if (CARD.dataset.k === sel) {   // same day still open: update in place so typing isn't interrupted
    CARD.querySelector('.dot').className = 'dot ' + e.mood;
    CARD.querySelector('small').textContent = t.mood;
    CARD.querySelector('textarea').placeholder = t.ph;
    return;
  }
  const title = parse(sel).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' });
  CARD.dataset.k = sel;
  CARD.innerHTML = '<div class="card"><div class="ch"><i class="dot ' + e.mood + '"></i><div class="mid"><b></b><small></small></div></div><textarea rows="4" maxlength="20000"></textarea></div>';
  CARD.querySelector('b').textContent = title;
  CARD.querySelector('small').textContent = t.mood;
  const ta = CARD.querySelector('textarea');
  ta.placeholder = t.ph;
  ta.value = e.note;
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.max(120, ta.scrollHeight) + 'px' };
  fit();
  const k = sel;
  ta.addEventListener('input', () => {
    fit();
    J[k] = { mood: entry(k).mood, note: ta.value };
    clearTimeout(saveT);
    saveT = setTimeout(() => persist(k), 600);
    drawCal();
  });
  ta.addEventListener('blur', () => { if (saveT) { clearTimeout(saveT); persist(k) } });
}

// ---------- theme ----------
const SUN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const MOON = '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>';
const isDark = () => document.documentElement.dataset.theme === 'dark' ||
  (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme:dark)').matches);
function drawTheme() { THM.innerHTML = isDark() ? SUN : MOON }

// ---------- wiring ----------
CAL.addEventListener('click', e => { const b = e.target.closest('.day'); if (b && !b.disabled) tapDay(b.dataset.d) });
PC.addEventListener('click', e => { const b = e.target.closest('.pen'); if (b) usePen(b.dataset.c) });
PREV.innerHTML = '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>';
NEXT.innerHTML = '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
PREV.onclick = () => go(-1);
NEXT.onclick = () => go(1);
$('#mt').onclick = () => { vy = now.getFullYear(); vm = now.getMonth(); drawCal(); };
THM.onclick = () => {
  const t = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = t; store('theme', t); drawTheme(); vib(6);
};
let tx = 0, ty = 0;
$('#main').addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY }, { passive: true });
$('#main').addEventListener('touchend', e => {
  if (e.target.closest('#card')) return;
  const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { drawCal(); drawPill() } });

(async function init() {
  const th = store('theme');
  if (th) document.documentElement.dataset.theme = th;
  drawTheme();
  $('#wk').innerHTML = 'SMTWTFS'.split('').map(c => '<span>' + c + '</span>').join('');
  PC.innerHTML = pencil('red') + pencil('green');
  try { J = await api.load() || {} } catch (e) { J = {} }
  drawCal(); drawPill();
})();
