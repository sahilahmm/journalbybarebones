'use strict';
const $ = s => document.querySelector(s);
const ls = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v) } catch (e) {} };
const T = window.__TAURI__ && window.__TAURI__.core;
const inv = (c, a) => T ? T.invoke(c, a) : Promise.reject(new Error('not in app'));
let haptics = ls('haptics') !== '0';
const vib = n => { if (haptics && navigator.vibrate) navigator.vibrate(n) };
const h = (t, a = {}, ...k) => {
  const e = document.createElement(t);
  for (const [n, v] of Object.entries(a)) {
    if (n === 'class') e.className = v; else if (n === 'text') e.textContent = v;
    else if (n.startsWith('on')) e.addEventListener(n.slice(2), v); else e.setAttribute(n, v);
  }
  k.flat().forEach(c => c && e.append(c));
  return e;
};
const svg = p => '<svg viewBox="0 0 24 24">' + p + '</svg>';
const I = {
  back: svg('<path d="m15 6-6 6 6 6"/>'), fwd: svg('<path d="m9 6 6 6-6 6"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  photo: svg('<path d="M4 8a2 2 0 0 1 2-2h1.6l1.2-1.6h6.4L16.4 6H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><circle cx="12" cy="12.5" r="3.3"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'), trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
  toggle: svg('<rect x="2.5" y="7" width="19" height="10" rx="5"/><circle cx="8" cy="12" r="2.6"/>')
};

// ---------- state ----------
const pad = n => String(n).padStart(2, '0');
const key = (y, m, d) => y + '-' + pad(m + 1) + '-' + pad(d);
const today = () => { const t = new Date(); return key(t.getFullYear(), t.getMonth(), t.getDate()) };
const curYM = () => { const t = new Date(); return [t.getFullYear(), t.getMonth()] };
const parse = k => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const monthName = (y, m) => new Date(y, m, 1).toLocaleDateString('en', { month: 'long' });
const entry = k => J[k] || { mood: '', note: '', images: [] };
const isEmpty = e => !e.mood && !e.note.trim() && !e.images.length;
const MAX_PHOTOS = 8;

let J = {};                      // { 'YYYY-MM-DD': { mood: '' | 'red' | 'green', note, images: [id] } }
let [vy, vm] = curYM();          // month on screen
let sel = today();               // day whose card is open
let pen = null, page = 1, msg = '', msgT = 0, saveT = 0;

const CAL = $('#cal'), CARD = $('#card'), PP = $('#pp'), PC = $('#pc'), SUM = $('#sum'), DOCK = $('#dock'), PILL = $('#pill');
const PREV = $('#prev'), NEXT = $('#next'), THM = $('#thm'), PG = $('#pages');

// ---------- storage (Rust) ----------
let q = Promise.resolve();       // one write at a time, in order
const queue = f => { const r = q.then(f); q = r.catch(() => {}); return r };
const api = {
  load: () => T ? inv('journal_load') : Promise.resolve({}),
  save: k => queue(() => { const e = entry(k); return inv('journal_save_day', { date: k, mood: e.mood, note: e.note }) }),
  addImage: (date, full, thumb) => queue(() => inv('image_add', { date, full, thumb })),
  delImage: (date, id) => queue(() => inv('image_delete', { date, id })),
  search: query => inv('journal_search', { query })
};
function persist(k) {
  if (isEmpty(entry(k))) delete J[k];
  clearTimeout(saveT); saveT = 0;
  api.save(k).then(() => say('Saved'), () => say('Not saved', 2500));
}
function setMood(k, mood) { J[k] = { ...entry(k), mood }; persist(k) }

// ---------- overlays (Android back button closes them) ----------
const ovs = [];
function openOv(id) { if (ovs.includes(id)) return; ovs.push(id); $('#' + id).classList.add('on'); history.pushState({ ov: id }, '') }
function closeOv() { if (ovs.length) history.back() }
addEventListener('popstate', () => {
  const id = ovs.pop();
  if (!id) return;
  $('#' + id).classList.remove('on');
  if (id === 'srch') $('#sq').blur();
  if (id === 'view') viewing = null;
});
const fitVV = () => document.documentElement.style.setProperty('--vh', (window.visualViewport ? visualViewport.height : innerHeight) + 'px');
if (window.visualViewport) visualViewport.addEventListener('resize', fitVV);
addEventListener('resize', () => { fitVV(); PG.scrollLeft = page * PG.clientWidth });
fitVV();

// ---------- pill ----------
function say(t, ms = 1100) { msg = t; clearTimeout(msgT); msgT = setTimeout(() => { msg = ''; drawPill() }, ms); drawPill() }
function label() {
  if (msg) return msg;
  if (page === 0) return 'Your month';
  if (page === 2) return breathing ? 'Stop' : 'Breathe';
  const e = entry(today());
  if (pen) return pen === 'red' ? 'Rough day?' : 'Good day?';
  return e.mood === 'red' ? 'Rough today' : e.mood === 'green' ? 'Good today' : "How's today?";
}
function drawPill() {
  PP.innerHTML = '<span></span>';
  PP.firstChild.textContent = label();
  DOCK.dataset.p = page;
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
function usePen(c) { vib(8); pen = pen === c ? null : c; drawCal(); drawPill() }

// ---------- calendar ----------
function drawCal(dir) {
  const lead = new Date(vy, vm, 1).getDay(), n = daysIn(vy, vm), tk = today();
  let html = '', g = 0, r = 0;
  for (let i = 0; i < lead; i++) html += '<i></i>';
  for (let d = 1; d <= n; d++) {
    const k = key(vy, vm, d), e = J[k] || {}, fut = k > tk;
    if (e.mood === 'green') g++; else if (e.mood === 'red') r++;
    html += '<button class="day' + (e.mood === 'red' ? ' r' : e.mood === 'green' ? ' g' : '') + (k === tk ? ' now' : '') +
      (k === sel ? ' sel' : '') + ((e.note && e.note.trim()) || (e.images && e.images.length) ? ' nt' : '') + (fut ? ' fut' : '') +
      (pen && !e.mood && k === tk ? ' hint' : '') + '" data-d="' + k + '"' + (fut ? ' disabled' : '') + '>' + d + '</button>';
  }
  CAL.classList.remove('inR', 'inL');
  CAL.innerHTML = html;
  if (dir) { void CAL.offsetWidth; CAL.classList.add(dir > 0 ? 'inR' : 'inL') }
  const future = key(vy, vm, 1) > tk;
  if (g + r) SUM.innerHTML = '<span><i class="dot green"></i>' + g + ' good</span><span><i class="dot red"></i>' + r + ' hard</span>';
  else SUM.textContent = future ? '' : 'Pick a pencil, then tap a day.';
  $('#mt').textContent = monthName(vy, vm);
  $('#yr').textContent = vy;
}
function go(dir) {
  vm += dir;
  if (vm < 0) { vm = 11; vy-- } else if (vm > 11) { vm = 0; vy++ }
  const [cy, cm] = curYM();
  sel = vy === cy && vm === cm ? today() : null;
  vib(6); drawCal(dir); drawCard();
  if (page === 0) drawYou();
}
function tapDay(k) {
  if (pen) {
    setMood(k, entry(k).mood === pen ? '' : pen);
    sel = k; vib(12);
  } else if (sel === k) {
    const ta = CARD.querySelector('textarea');
    if (ta) ta.focus();
    return;
  } else { sel = k; vib(6) }
  drawCal(); drawCard(); drawPill();
  CARD.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------- day card ----------
function cardText(k) {
  const e = entry(k), w = k === today() ? 'today' : 'that day';
  return {
    mood: e.mood === 'red' ? 'Hard day' : e.mood === 'green' ? 'Good day' : 'Not marked',
    ph: e.mood === 'red' ? 'What made ' + w + ' hard?' : e.mood === 'green' ? 'What made ' + w + ' good?' : 'How was ' + (w === 'today' ? 'your day' : w) + '?'
  };
}
const imgCache = new Map();
function imgSrc(id, thumb) {
  const k = id + (thumb ? 't' : 'f');
  if (!imgCache.has(k)) imgCache.set(k, inv('image_get', { id, thumb }).then(b => 'data:image/jpeg;base64,' + b, e => { imgCache.delete(k); throw e }));
  return imgCache.get(k);
}
function drawThumbs() {
  const box = CARD.querySelector('.thumbs'), k = CARD.dataset.k;
  if (!box || !k) return;
  box.replaceChildren(...entry(k).images.map(id => {
    const im = h('img', { alt: 'Photo' });
    imgSrc(id, true).then(s => { im.src = s }, () => {});
    return h('button', { class: 'th', 'aria-label': 'Open photo', onclick: () => openView(k, id) }, im);
  }));
}
function drawCard() {
  if (!sel) { CARD.textContent = ''; delete CARD.dataset.k; return }
  const e = entry(sel), t = cardText(sel);
  if (CARD.dataset.k === sel) {   // same day still open: update in place so typing isn't interrupted
    CARD.querySelector('.dot').className = 'dot ' + e.mood;
    CARD.querySelector('small').textContent = t.mood;
    CARD.querySelector('textarea').placeholder = t.ph;
    drawThumbs();
    return;
  }
  const k = sel;
  CARD.dataset.k = k;
  const ta = h('textarea', { rows: 4, maxlength: 20000, placeholder: t.ph });
  ta.value = e.note;
  const add = h('button', { class: 'addph', onclick: () => $('#file').click() });
  add.innerHTML = I.photo + '<span>Photo</span>';
  CARD.replaceChildren(h('div', { class: 'card' },
    h('div', { class: 'ch' }, h('i', { class: 'dot ' + e.mood }),
      h('div', { class: 'mid' }, h('b', { text: parse(k).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' }) }), h('small', { text: t.mood }))),
    ta, h('div', { class: 'ph' }, add), h('div', { class: 'thumbs' })));
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.max(96, ta.scrollHeight) + 'px' };
  fit(); drawThumbs();
  ta.addEventListener('input', () => {
    fit();
    J[k] = { ...entry(k), note: ta.value };
    clearTimeout(saveT);
    saveT = setTimeout(() => persist(k), 600);
    drawCal();
  });
  ta.addEventListener('blur', () => { if (saveT) persist(k) });
}

// ---------- photos ----------
async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) }
  catch (e) { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file) }) }
  const w = bmp.width || bmp.naturalWidth, ht = bmp.height || bmp.naturalHeight;
  const enc = (max, qual) => {
    const s = Math.min(1, max / Math.max(w, ht)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(ht * s));
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', qual).split(',')[1];
  };
  const out = { full: enc(1600, .82), thumb: enc(360, .7) };
  if (bmp.close) bmp.close();
  return out;
}
$('#file').addEventListener('change', async ev => {
  const files = [...ev.target.files], k = CARD.dataset.k;
  ev.target.value = '';
  if (!k || !files.length) return;
  let ok = 0;
  for (const f of files) {
    if (entry(k).images.length >= MAX_PHOTOS) { say(MAX_PHOTOS + ' photos max', 2000); break }
    try {
      say('Adding photo…', 20000);
      const { full, thumb } = await shrink(f);
      const id = await api.addImage(k, full, thumb);
      J[k] = { ...entry(k), images: [...entry(k).images, id] };
      ok++;
      if (CARD.dataset.k === k) drawThumbs();
      drawCal();
    } catch (e) { say('Couldn’t add photo', 2500); return }
  }
  if (ok) say(ok > 1 ? ok + ' photos added' : 'Photo added');
});
let viewing = null, armT = 0;
function openView(k, id) {
  viewing = { k, id };
  const im = $('#vimg'); im.removeAttribute('src');
  const d = $('#vdel'); d.innerHTML = I.trash + '<span>Delete</span>'; d.dataset.arm = '';
  openOv('view');
  imgSrc(id, false).then(s => { if (viewing && viewing.id === id) im.src = s }, () => say('Couldn’t open photo', 2000));
}
$('#vdel').onclick = () => {
  const d = $('#vdel');
  if (!viewing) return;
  if (!d.dataset.arm) {
    d.dataset.arm = '1'; d.textContent = 'Tap again to delete';
    clearTimeout(armT); armT = setTimeout(() => { d.dataset.arm = ''; d.innerHTML = I.trash + '<span>Delete</span>' }, 3000);
    return;
  }
  const { k, id } = viewing;
  api.delImage(k, id).then(() => {
    J[k] = { ...entry(k), images: entry(k).images.filter(x => x !== id) };
    if (isEmpty(entry(k))) delete J[k];
    closeOv(); drawThumbs(); drawCal(); say('Photo deleted');
  }, () => say('Couldn’t delete', 2000));
};
$('#vx').innerHTML = I.close; $('#vx').onclick = closeOv;

// ---------- search ----------
const SQ = $('#sq'), SR = $('#sres');
const CHIPS = [['Good', 'mood:good'], ['Hard', 'mood:bad'], ['Photos', 'has:photo'], ['Notes', 'has:note']];
const TIPS = [['"felt calm"', 'an exact phrase'], ['exam -physics', 'leave a word out'], ['mood:bad', 'only hard days'], ['has:photo', 'days with photos'], ['december monday', 'dates work too'], ['after:2026-11-01', 'after or before a date']];
const toks = () => SQ.value.split(/\s+/).filter(Boolean);
function toggleTok(t) {
  let a = toks();
  if (a.includes(t)) a = a.filter(x => x !== t);
  else { if (t.startsWith('mood:')) a = a.filter(x => !x.startsWith('mood:')); a.push(t) }
  SQ.value = a.join(' ') + (a.length ? ' ' : '');
  vib(5); sRun(true);
}
function drawChips() {
  $('#schips').replaceChildren(...CHIPS.map(([n, t]) => h('button', { class: 'chip' + (toks().includes(t) ? ' on' : ''), text: n, onclick: () => toggleTok(t) })));
}
function drawTips() {
  SR.replaceChildren(...TIPS.map(([c, d]) => h('button', { class: 'tip', onclick: () => { SQ.value = c.replace(/^"|"$/g, m => m) + ' '; SQ.focus(); sRun(true) } }, h('code', { text: c }), d)).reverse(),
    h('p', { class: 'hintp', text: 'Search tips' }));
}
function hitRow(x) {
  const title = parse(x.date).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const p = h('p');
  x.snippet.forEach(s => p.append(s.m ? h('mark', { text: s.t }) : document.createTextNode(s.t)));
  if (!x.snippet.length) p.textContent = x.images ? 'Photo' : 'No note';
  const pc = x.images ? h('span', { class: 'pc' }) : null;
  if (pc) pc.innerHTML = I.photo + x.images;
  return h('button', { class: 'hit', onclick: () => jumpTo(x.date) }, h('i', { class: 'dot ' + x.mood }), h('div', { class: 'mid' }, h('b', { text: title }), p), pc);
}
let sseq = 0, stimer = 0;
function sRun(now) {
  clearTimeout(stimer);
  stimer = setTimeout(async () => {
    const query = SQ.value.trim(), my = ++sseq;
    drawChips();
    if (!query) { drawTips(); return }
    try {
      const hits = await api.search(query);
      if (my !== sseq) return;
      SR.replaceChildren(...(hits.length ? hits.map(hitRow) : [h('p', { class: 'hintp', text: 'Nothing found' })]));
    } catch (e) { SR.replaceChildren(h('p', { class: 'hintp', text: 'Search failed' })) }
  }, now ? 0 : 130);
}
function openSearch() { openOv('srch'); drawChips(); sRun(true); setTimeout(() => SQ.focus(), 120) }
function jumpTo(date) {
  closeOv();
  vy = +date.slice(0, 4); vm = +date.slice(5, 7) - 1; sel = date;
  goPage(1); drawCal(); drawCard();
  setTimeout(() => CARD.scrollIntoView({ block: 'nearest' }), 80);
}
SQ.addEventListener('input', () => sRun());
SQ.addEventListener('keydown', e => { if (e.key === 'Enter') SQ.blur() });
$('#sx').innerHTML = I.close; $('#sx').onclick = closeOv;
$('#sbtn').innerHTML = I.search; $('#sbtn').onclick = openSearch;

// ---------- theme, settings, lock ----------
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches };
function setTheme(t) { document.documentElement.dataset.theme = t; ls('theme', t); drawTheme() }
function drawTheme() { THM.classList.toggle('dk', isDark()) }
let tapT = 0;
THM.onclick = () => {      // one tap: dark mode. double tap: settings
  if (tapT) { clearTimeout(tapT); tapT = 0; vib([10, 40, 10]); openOv('set'); drawSettings(); return }
  tapT = setTimeout(() => {
    tapT = 0; setTheme(isDark() ? 'light' : 'dark'); vib(8);
    if (!ls('dtHint')) { ls('dtHint', '1'); say('Double tap for settings', 2400) }
  }, 260);
};
const lockOn = () => ls('lock') === '1';
const authenticate = reason => inv('plugin:biometric|authenticate', { reason, allowDeviceCredential: true, title: 'Journal', subtitle: reason });
function sw(on, fn, off) {
  const b = h('button', { class: 'sw', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Toggle' });
  b.disabled = !!off;
  b.onclick = async () => {
    const want = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(want)); vib(8);
    let ok = true;
    try { ok = (await fn(want)) !== false } catch (e) { ok = false }
    if (!ok) b.setAttribute('aria-checked', String(!want));
  };
  return b;
}
const row = (title, sub, ctl) => h('div', { class: 'row' }, h('div', {}, h('b', { text: title }), h('small', { text: sub })), ctl);
function drawSettings() {
  const lockRow = row('Phone lock', T ? 'Ask for your fingerprint, face, PIN or pattern before opening' : 'Works in the phone app', null);
  const lockSub = lockRow.querySelector('small');
  lockRow.append(sw(lockOn(), async on => {
    try { await authenticate(on ? 'Turn on phone lock' : 'Turn off phone lock') }
    catch (e) { lockSub.textContent = 'Couldn’t verify. Make sure your phone has a screen lock set up.'; return false }
    ls('lock', on ? '1' : '0'); lockSub.textContent = 'Ask for your fingerprint, face, PIN or pattern before opening';
  }, !T));
  $('#setb').replaceChildren(
    row('Dark mode', 'Easier on the eyes at night', sw(isDark(), on => setTheme(on ? 'dark' : 'light'))),
    row('Haptics', 'A light buzz when you tap', sw(haptics, on => { haptics = on; ls('haptics', on ? '1' : '0'); if (on) vib(12) })),
    lockRow,
    h('p', { class: 'note', text: 'Journal by BareBones 0.1 beta. Everything you write stays on this phone.' }));
}
$('#setx').innerHTML = I.back; $('#setx').onclick = closeOv;

let authing = false, hiddenAt = 0;
const root = document.documentElement;
async function unlock() {
  if (authing) return;
  if (!T) { root.classList.remove('locked'); return }
  authing = true; $('#lockmsg').textContent = 'Locked';
  try { await authenticate('Open your journal'); root.classList.remove('locked') }
  catch (e) { $('#lockmsg').textContent = 'Not verified' }
  finally { authing = false }
}
$('#unlock').onclick = unlock;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); stopBreath(); return }
  if (lockOn() && !authing && Date.now() - hiddenAt > 30000) { root.classList.add('locked'); unlock() }
  drawCal(); drawPill();
});

// ---------- pages ----------
const goPage = (i, smooth = true) => PG.scrollTo({ left: i * PG.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
function setPage(p) {
  page = p;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', +b.dataset.p === p));
  if (p !== 2) stopBreath();
  if (p === 0) drawYou();
  if (p === 2) drawCalmHead();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  drawPill(); vib(5);
}
PG.addEventListener('scroll', () => {
  const p = Math.round(PG.scrollLeft / PG.clientWidth);
  if (p !== page && p >= 0 && p <= 2) setPage(p);
}, { passive: true });
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => goPage(+b.dataset.p));

// ---------- You: a calm look at the month ----------
function mono(p) {   // smooth curve that never overshoots
  const n = p.length, dx = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0]; m[i] = (p[i + 1][1] - p[i][1]) / dx[i] }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = t[i + 1] = 0; continue }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i] }
  }
  let d = 'M' + p[0][0].toFixed(1) + ' ' + p[0][1].toFixed(1);
  for (let i = 0; i < n - 1; i++) {
    const w = dx[i] / 3;
    d += 'C' + (p[i][0] + w).toFixed(1) + ' ' + (p[i][1] + t[i] * w).toFixed(1) + ' ' + (p[i + 1][0] - w).toFixed(1) + ' ' + (p[i + 1][1] - t[i + 1] * w).toFixed(1) + ' ' + p[i + 1][0].toFixed(1) + ' ' + p[i + 1][1].toFixed(1);
  }
  return d;
}
function chart(marks, n) {
  const W = 320, H = 150, L = 16, R = 16, yg = 38, yb = 112;
  const X = d => L + (d - 1) / (n - 1) * (W - L - R), Y = v => v > 0 ? yg : yb;
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Your mood across the month"><defs><linearGradient id="lg" gradientUnits="userSpaceOnUse" x1="0" y1="' + yg + '" x2="0" y2="' + yb + '"><stop offset="0" style="stop-color:var(--gr)"/><stop offset="1" style="stop-color:var(--rd)"/></linearGradient></defs>';
  s += '<line class="gl" x1="' + L + '" x2="' + (W - R) + '" y1="' + yg + '" y2="' + yg + '"/><line class="gl" x1="' + L + '" x2="' + (W - R) + '" y1="' + yb + '" y2="' + yb + '"/>';
  s += '<text x="' + L + '" y="' + (yg - 10) + '">Good</text><text x="' + L + '" y="' + (yb + 20) + '">Hard</text>';
  [1, 8, 15, 22, n].forEach(d => { s += '<text x="' + X(d).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="middle">' + d + '</text>' });
  const pts = marks.map(([d, v]) => [X(d), Y(v)]);
  if (pts.length > 1) s += '<path class="ln" pathLength="1" d="' + mono(pts) + '"/>';
  marks.forEach(([d, v]) => { s += '<circle cx="' + X(d).toFixed(1) + '" cy="' + Y(v) + '" r="4.5" style="fill:var(' + (v > 0 ? '--gr' : '--rd') + ')"/>' });
  return s + '</svg>';
}
function drawYou() {
  const n = daysIn(vy, vm), marks = [];
  let g = 0, r = 0, notes = 0, photos = 0, run = 0, best = 0;
  for (let d = 1; d <= n; d++) {
    const e = J[key(vy, vm, d)];
    if (e && e.mood === 'green') { run++; best = Math.max(best, run) } else run = 0;
    if (!e) continue;
    if (e.mood === 'green') g++; else if (e.mood === 'red') r++;
    if (e.mood) marks.push([d, e.mood === 'green' ? 1 : -1]);
    if (e.note.trim()) notes++;
    photos += e.images.length;
  }
  const line = !marks.length ? 'Mark a few days and your month will take shape here.'
    : g + ' good and ' + r + ' hard day' + (r === 1 ? '' : 's') + ' so far.' + (best > 1 ? ' Longest good run: ' + best + ' days.' : '');
  const tile = (v, l, dot) => '<div class="tile"><b>' + v + '</b><span>' + (dot ? '<i class="dot ' + dot + '"></i>' : '') + l + '</span></div>';
  $('#you').innerHTML = '<header class="ph1"><h1 class="ttl">You</h1><p class="sub">' + monthName(vy, vm) + ' ' + vy + '</p></header>' +
    '<div class="cc">' + chart(marks, n) + '</div>' +
    '<p class="note">' + line + '</p>' +
    '<div class="tiles">' + tile(g, 'Good days', 'green') + tile(r, 'Hard days', 'red') + tile(notes, 'Days written') + tile(photos, 'Photos') + '</div>';
}

// ---------- Calm: breathing, grounding, prompts ----------
const PATS = {
  box: ['Box', [['Breathe in', 4, 1], ['Hold', 4, null], ['Breathe out', 4, .55], ['Hold', 4, null]]],
  calm: ['4·7·8', [['Breathe in', 4, 1], ['Hold', 7, null], ['Breathe out', 8, .55]]],
  slow: ['Slow', [['Breathe in', 5, 1], ['Breathe out', 5, .55]]]
};
let pat = 'box', breathing = false, bt = 0, bc = 0, bi = 0;
function step() {
  const [name, secs, to] = PATS[pat][1][bi % PATS[pat][1].length];
  let left = secs;
  $('#ot').textContent = name; $('#oc').textContent = left;
  const o = $('#orb'); o.style.transitionDuration = secs + 's';
  if (to !== null) o.style.transform = 'scale(' + to + ')';
  vib(name === 'Hold' ? 6 : 14);
  clearInterval(bc); bc = setInterval(() => { left--; if (left > 0) $('#oc').textContent = left }, 1000);
  bt = setTimeout(() => { bi++; step() }, secs * 1000);
}
function startBreath() {
  if (breathing) return;
  breathing = true; bi = 0; $('#bgo').textContent = 'Stop'; step(); drawPill();
}
function stopBreath() {
  clearTimeout(bt); clearInterval(bc);
  if (!breathing) return;
  breathing = false;
  const o = $('#orb'); o.style.transitionDuration = '.8s'; o.style.transform = 'scale(.55)';
  $('#ot').textContent = 'Ready'; $('#oc').textContent = ''; $('#bgo').textContent = 'Start'; drawPill();
}
const GR = [['5', 'things you can see'], ['4', 'things you can touch or feel'], ['3', 'things you can hear'], ['2', 'things you can smell'], ['1', 'thing you can taste']];
let gi = -1;
function drawGround() {
  const el = $('#gr');
  const dots = '<div class="dots">' + GR.map((_, i) => '<i class="' + (i <= gi ? 'on' : '') + '"></i>').join('') + '</div>';
  if (gi < 0) el.innerHTML = '<h3>Ground yourself</h3><p class="s">When your mind is racing, name what is around you. Take your time with each one.</p>';
  else if (gi < GR.length) el.innerHTML = '<h3>Ground yourself</h3><div class="big">' + GR[gi][0] + '</div><p class="q">' + GR[gi][1] + '</p>' + dots;
  else el.innerHTML = '<h3>Ground yourself</h3><p class="q">Take one slow breath. Notice how you feel now.</p>' + dots;
  const b = h('button', { class: 'btn soft', text: gi < 0 ? 'Start' : gi < GR.length ? 'Next' : 'Again', onclick: () => { gi = gi >= GR.length ? -1 : gi + 1; vib(8); drawGround() } });
  el.append(h('div', { class: 'rw' }, b));
}
const PROMPTS = ['What is one thing that went better than I expected today?', 'What am I grateful for right now?', 'What is weighing on me, and what is one small step I can take?', 'Who made today a little easier?', 'What did I need today that I did not get?', 'What is something I am proud of this week?', 'What would I tell a friend who had a day like mine?', 'What made me smile or laugh today?', 'What is one thing I can let go of tonight?', 'What do I want tomorrow to feel like?', 'What small thing brought me comfort today?', 'What did I learn about myself today?', 'What am I looking forward to?', 'Where did I feel calm today?', 'What is one kind thing I can do for myself tomorrow?', 'What is on my mind that I have not said out loud?', 'What drained my energy today, and what gave some back?', 'What is one thing I handled well?', 'How is my body feeling right now, and what does it need?', 'What would make tomorrow a little lighter?'];
let pi = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 864e5) % PROMPTS.length;
function writePrompt() {
  [vy, vm] = curYM();
  const k = today(), e = entry(k);
  sel = k;
  J[k] = { ...e, note: (e.note.trim() ? e.note.replace(/\s+$/, '') + '\n\n' : '') + PROMPTS[pi] + '\n' };
  persist(k);
  delete CARD.dataset.k;
  goPage(1); drawCal(); drawCard();
  setTimeout(() => {
    const ta = CARD.querySelector('textarea');
    if (!ta) return;
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); CARD.scrollIntoView({ block: 'nearest' });
  }, 380);
}
function drawCalmHead() {
  $('#csub').textContent = entry(today()).mood === 'red' ? 'Rough day. Start with one slow breath.' : 'A minute for yourself';
}
function initCalm() {
  $('#calm').innerHTML = '<header class="ph1"><h1 class="ttl">Calm</h1><p class="sub" id="csub"></p></header>' +
    '<div class="cd"><h3>Breathe</h3><div class="seg" id="seg"></div><div class="orb"><i id="orb"></i><div class="ot"><b id="ot">Ready</b><small id="oc"></small></div></div><button class="btn wide" id="bgo">Start</button></div>' +
    '<div class="cd" id="gr"></div>' +
    '<div class="cd"><h3>Today’s prompt</h3><p class="q" id="qt"></p><div class="rw"><button class="btn" id="qw">Write about it</button><button class="btn soft" id="qn">Another</button></div></div>' +
    '<div class="cd"><h3>Little things that help</h3><ul class="lt"><li>Drink a glass of water</li><li>Stretch your neck and shoulders for 30 seconds</li><li>Open a window or step outside for a minute</li><li>Put your phone down for ten minutes</li><li>Eat something, even something small</li><li>Message someone you trust</li></ul></div>' +
    '<p class="note">A hard stretch that keeps coming back is worth talking about. Reach out to someone you trust, a doctor or a counsellor. If you feel unsafe or might hurt yourself, call your local emergency number or go to the nearest hospital now.</p>';
  const seg = $('#seg');
  Object.entries(PATS).forEach(([k, [name]]) => seg.append(h('button', {
    class: k === pat ? 'on' : '', text: name,
    onclick: e => { stopBreath(); pat = k; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); vib(5) }
  })));
  $('#bgo').onclick = () => breathing ? stopBreath() : startBreath();
  const drawQ = () => { $('#qt').textContent = PROMPTS[pi] };
  drawQ(); drawGround();
  $('#qn').onclick = () => { pi = (pi + 1) % PROMPTS.length; drawQ(); vib(6) };
  $('#qw').onclick = writePrompt;
  drawCalmHead();
}
PILL.addEventListener('click', () => { if (page === 2) breathing ? stopBreath() : startBreath() });

// ---------- wiring ----------
CAL.addEventListener('click', e => { const b = e.target.closest('.day'); if (b && !b.disabled) tapDay(b.dataset.d) });
PC.addEventListener('click', e => { const b = e.target.closest('.pen'); if (b) usePen(b.dataset.c) });
PREV.innerHTML = I.back; NEXT.innerHTML = I.fwd;
PREV.onclick = () => go(-1); NEXT.onclick = () => go(1);
$('#mt').onclick = () => { [vy, vm] = curYM(); sel = today(); drawCal(); drawCard(); if (page === 0) drawYou() };

(async function init() {
  PG.scrollLeft = PG.clientWidth;   // start on the calendar
  const th = ls('theme');
  if (th) document.documentElement.dataset.theme = th;
  THM.innerHTML = I.toggle; drawTheme();
  $('#wk').innerHTML = 'SMTWTFS'.split('').map(c => '<span>' + c + '</span>').join('');
  PC.innerHTML = pencil('red') + pencil('green');
  initCalm();
  if (lockOn()) unlock(); else root.classList.remove('locked');
  try { J = await api.load() || {} } catch (e) { J = {} }
  drawCal(); drawCard(); drawPill();
})();
