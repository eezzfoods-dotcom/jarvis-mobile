// app.js — JARVIS mobile: settings, memory, reminders, the brain, panels, charts, phone actions.
// live.js (Live voice) and scan.js (camera HUD) are loaded on demand and use the exports below.

import { record, recording, stopRecording, beep } from './hear.js';
import { freeGenerate } from './free.js';
// Inside the Jarvis Android app, the phone's own speech recogniser and voice stand in for Chrome's (the app's WebView has neither).
export const NATIVE = window.JarvisNative || null;
const cbs = {};
export const onNative = (id, fn) => { cbs[id] = fn; };   // events the Android app sends, e.g. "msgs" when a message arrives
if (NATIVE) {
  let seq = 0;
  window.__native = (id, type, data) => cbs[id]?.(type, data);
  class NativeSR {
    constructor() { this.id = 'sr' + ++seq; this.lang = ''; this.continuous = false; this.interimResults = false; }
    start() {
      cbs[this.id] = (type, d) => {
        if (type === 'start') this.onstart?.();
        else if (type === 'result') this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: d.text }], { isFinal: d.final })] });
        else if (type === 'error') this.onerror?.({ error: d });
        else if (type === 'end') { delete cbs[this.id]; this.onend?.(); }
      };
      NATIVE.srStart(this.id, this.lang || navigator.language);
    }
    stop() { NATIVE.srStop(this.id); }
    abort() { NATIVE.srAbort(this.id); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = NativeSR;
  let voices = [];
  try { voices = JSON.parse(NATIVE.ttsVoices()); } catch (e) {}
  const synth = { onvoiceschanged: null, getVoices: () => voices,
    speak(u) { const id = 'tts' + ++seq; cbs[id] = t => { if (t === 'end') { delete cbs[id]; u.onend?.(); } };
      NATIVE.ttsSpeak(id, u.text, u.lang || u.voice?.lang || '', u.voice?.name || '', u.rate || 1); },
    cancel() { NATIVE.ttsStop(); } };
  cbs.voices = (t, d) => { voices = d; synth.onvoiceschanged?.(); };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; this.lang = ''; this.voice = null; this.rate = 1; } };
}
export const $ = s => document.querySelector(s);
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };

export const st = load('jm.settings', {});
let hist = load('jm.history', []);
export const mem = load('jm.memory', []);          // [{ fact, t }]
export const rems = load('jm.reminders', []);      // [{ id, text, at (ms), done }]
export function save() {
  try {
    localStorage.setItem('jm.settings', JSON.stringify(st));
    localStorage.setItem('jm.history', JSON.stringify(hist.slice(-16)));
    localStorage.setItem('jm.memory', JSON.stringify(mem));
    localStorage.setItem('jm.reminders', JSON.stringify(rems.slice(-200)));
    // The car screen (Android Auto) answers without this page, so it gets its own copy of what it needs.
    NATIVE?.setCar?.(JSON.stringify({ key: st.key || '', groq: st.groq || '', sar: st.sar || '', sarTok: st.sarTok || '', wa: st.waFollow || '', facts: mem.map(m => m.fact).slice(-30),
      place: load('jm.wx', null)?.place || '' }));
  } catch (e) {}
}

export const LANGS = { 'en-IN': 'English', 'hi-IN': 'Hindi', 'ta-IN': 'Tamil', 'te-IN': 'Telugu', 'kn-IN': 'Kannada', 'ml-IN': 'Malayalam',
  'mr-IN': 'Marathi', 'bn-IN': 'Bengali', 'gu-IN': 'Gujarati', 'pa-IN': 'Punjabi', 'ur-IN': 'Urdu', 'ar-SA': 'Arabic', 'es-ES': 'Spanish',
  'fr-FR': 'French', 'de-DE': 'German', 'ja-JP': 'Japanese', 'zh-CN': 'Chinese', 'en-US': 'English (US)', 'en-GB': 'English (UK)' };
st.lang ||= LANGS[navigator.language] ? navigator.language : 'en-IN';
st.to ||= 'hi-IN';
const LIVE_VOICES = ['Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr'];

// Feature modules plug in here: extra context for Gemini, extra reply lines, photo options.
export const ext = { context: [], rules: [], lines: {}, photo: [] };
if (NATIVE) ext.context.push(() => 'This is the Jarvis Android app: spotify, media, youtube, maps, navigate, alarm and timer actions happen by themselves, so say they are being done. Only calls and messages need the user to tap a button.');

// ── text ────────────────────────────────────────────────────────────────────
const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
export function md(s) {
  const out = []; let list = false, table = null;
  const flush = () => { if (table) { out.push('<div class="scroll"><table>' + table.map((r, i) => '<tr>' + r.map(c => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('') + '</tr>').join('') + '</table></div>'); table = null; } };
  for (const raw of String(s).split('\n')) {
    if (/^\s*\|.*\|\s*$/.test(raw)) {
      if (list) { out.push('</ul>'); list = false; }
      if (!/^\s*\|[\s:|-]+\|\s*$/.test(raw)) (table ||= []).push(raw.trim().slice(1, -1).split('|').map(c => c.trim()));
      continue;
    }
    flush();
    const l = esc(raw.trim()).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const li = /^[-*] /.test(l);
    if (li && !list) out.push('<ul>'); if (!li && list) out.push('</ul>'); list = li;
    if (li) out.push('<li>' + l.slice(2) + '</li>'); else if (l) out.push('<p>' + l + '</p>');
  }
  if (list) out.push('</ul>');
  flush();
  return out.join('');
}
const pad = n => String(n).padStart(2, '0');
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const fmtTime = ms => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

let toastT;
export function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3500);
}
export const setState = (s, msg) => { $('#reactor').className = s + (live?.on ? ' live' : ''); if (msg !== undefined) $('#status').textContent = msg; };

// ── what Jarvis is told ─────────────────────────────────────────────────────
export const PERSONA = `You are JARVIS, a witty, concise British butler-AI on the user's Android phone. Call the user "sir" or "ma'am" sparingly.`;
export function context() {
  const now = new Date();
  const facts = mem.map(m => '- ' + m.fact).join('\n') || '(nothing yet)';
  const pending = rems.filter(r => !r.done).map(r => `- ${localIso(new Date(r.at))}: ${r.text}`).join('\n') || '(none)';
  return `Now: ${now.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}, local time ${localIso(now)} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).
The user's main language is ${LANGS[st.lang] || st.lang}, but always reply in the language of their LATEST message: English → English, Tamil → Tamil, and so on. Tamil (or another Indian language) typed in English letters counts as that language. Write Indian languages in their own script, not English letters, so they can be read aloud.
What you know about the user (use it naturally, do not recite it unasked):
${facts}
The user's pending reminders:
${pending}` + ext.context.map(f => { try { return f(); } catch (e) { return ''; } }).filter(Boolean).map(t => '\n' + t).join('');
}
export const TEXT_RULES = `Reply format, strictly:
1) First, one or two short sentences to be spoken aloud.
2) Then, only if useful, detail panels. Each starts with a line "## Title" followed by short paragraphs or "- " bullets.
3) Special lines, each on its own line, only when needed:
   ACTION {json} - make the phone do something. Allowed json: {"type":"call","number":"+..."} {"type":"sms","number":"+...","text":"..."}
     {"type":"whatsapp","name":"contact name","number":"+...","text":"..."} {"type":"maps","query":"..."} {"type":"navigate","to":"..."} {"type":"youtube","query":"..."}
     {"type":"spotify","query":"song, artist or playlist"} - use for any request to play music.
     {"type":"media","cmd":"next|previous|pause|play"} - skip, go back, pause or resume the music already playing.
     {"type":"web","url":"https://..."} {"type":"alarm","hour":7,"minute":30} {"type":"timer","seconds":300} {"type":"pc"}
     For call/sms/whatsapp leave "number" empty if unknown; the user will pick a contact.
     The phone shows a button for every ACTION and cannot press it by itself: say "tap the button to …", never claim it is already done.
   REMEMBER: <one short fact> - only when the user tells you something about themselves worth keeping, or asks you to remember/note something.
   FORGET: <words of a remembered fact> - when asked to forget something.
   REMIND {"text":"...","at":"YYYY-MM-DDTHH:MM"} - a reminder, in the user's local time.
   CHART {"title":"...","type":"line" or "bar","labels":["..."],"series":[{"name":"...","values":[numbers]}]} - for numbers over time or comparisons. Use real figures from search; never invent data.
Use Google Search for anything current (news, weather, prices, scores).
Tables: use markdown pipe tables inside a panel when comparing things.`;
const translateRules = () => `TRANSLATOR MODE IS ON. Do not answer or discuss what is said: translate it.
If the words are in ${LANGS[st.to]}, translate them into ${LANGS[st.lang]}; otherwise translate them into ${LANGS[st.to]}.
Reply: a first line "LANG <BCP-47 code of the translation, e.g. hi-IN>", then the translation alone (it is spoken), then "## Pronunciation" with a simple romanised reading if the script is not Latin.`;

// A full-screen panel for a feature (expenses, meeting notes, interpreter, photos).
export function overlay(id, title) {
  const el = document.createElement('div'); el.className = 'ov'; el.id = id;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
  el.innerHTML = `<div class="ovh"><h2 class="hud">${esc(title)}</h2><button data-close aria-label="Close">✕</button></div><div class="ovb"></div>`;
  document.body.append(el);
  const o = { el, body: el.querySelector('.ovb'), open() { el.classList.add('on'); o.onopen?.(); }, close() { el.classList.remove('on'); o.onclose?.(); } };
  el.querySelector('[data-close]').onclick = () => o.close();
  return o;
}
export const store = { get: (k, d) => load(k, d), set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('Phone storage is full'); return false; } } };
export const today = () => localIso(new Date()).slice(0, 10);
export const money = (n, cur) => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || st.cur || 'INR', maximumFractionDigits: 0 }).format(n); } catch (e) { return (cur || '') + ' ' + Math.round(n); } };

// ── reply → parts ───────────────────────────────────────────────────────────
export function parse(text) {
  const out = { actions: [], remember: [], forget: [], remind: [], charts: [], ext: [], lang: '' };
  const keep = [];
  for (const line of String(text).split('\n')) {
    let m;
    if ((m = line.match(/^\s*(ACTION|REMIND|CHART)\s*(\{.*\})\s*$/))) {
      try { out[{ ACTION: 'actions', REMIND: 'remind', CHART: 'charts' }[m[1]]].push(JSON.parse(m[2])); } catch (e) {}
    } else if ((m = line.match(/^\s*(REMEMBER|FORGET)\s*:\s*(.+)$/))) {
      out[m[1] === 'REMEMBER' ? 'remember' : 'forget'].push(m[2].trim());
    } else if ((m = line.match(/^\s*LANG\s+([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,4})?)\s*$/))) {
      out.lang = m[1];
    } else if ((m = line.match(/^\s*([A-Z][A-Z_]{2,})\s*:?\s*(.+?)\s*$/)) && ext.lines[m[1]]) {
      let v = m[2]; try { v = JSON.parse(v); } catch (e) {}
      out.ext.push([m[1], v]);
    } else keep.push(line);
  }
  const [speech, ...rest] = keep.join('\n').split(/^##\s+/m);
  out.speech = speech.trim();
  out.cards = rest.map(b => { const [t, ...body] = b.split('\n'); return { title: t.trim(), body: body.join('\n').trim() }; });
  return out;
}

// The model's action is untrusted: only these shapes become links, every value encoded.
export function actionLink(a) {
  const num = String(a.number || '').replace(/[^0-9+*#]/g, '');
  const enc = encodeURIComponent, txt = enc(a.text || '');
  const int = (v, lo, hi) => Math.min(hi, Math.max(lo, parseInt(v, 10) || 0));
  switch (a.type) {
    case 'call': return num && { label: 'Call ' + num, url: 'tel:' + num };
    case 'sms': return num && { label: 'Text ' + num, url: `sms:${num}?body=${txt}` };
    case 'whatsapp': return num ? { label: 'WhatsApp ' + num, url: `https://wa.me/${num.replace(/\D/g, '')}?text=${txt}` }
      : a.text && { label: 'Send on WhatsApp', url: `https://wa.me/?text=${txt}` };
    case 'maps': return { label: 'Show on map', url: 'https://www.google.com/maps/search/?api=1&query=' + enc(a.query || '') };
    case 'navigate': return { label: 'Navigate', url: 'https://www.google.com/maps/dir/?api=1&destination=' + enc(a.to || '') };
    // Android app link: opens the Spotify app itself; the web player is only the fallback when Spotify is not installed.
    case 'spotify': return { label: '▶ Play on Spotify', url: `intent:search:${enc(a.query || '')}#Intent;scheme=spotify;package=com.spotify.music;S.browser_fallback_url=${enc('https://open.spotify.com/search/' + enc(a.query || ''))};end` };
    case 'youtube': return { label: 'Open YouTube', url: 'https://www.youtube.com/results?search_query=' + enc(a.query || '') };
    case 'web': return /^https?:\/\//i.test(a.url || '') && { label: 'Open link', url: a.url };
    case 'alarm': { const h = int(a.hour, 0, 23), m = int(a.minute, 0, 59);
      return { label: `Set alarm ${h}:${pad(m)}`, url: `intent:#Intent;action=android.intent.action.SET_ALARM;i.android.intent.extra.alarm.HOUR=${h};i.android.intent.extra.alarm.MINUTES=${m};S.android.intent.extra.alarm.MESSAGE=${enc(a.text || 'JARVIS')};b.android.intent.extra.alarm.SKIP_UI=true;end` }; }
    case 'timer': { const s = int(a.seconds, 1, 86400);
      return { label: `Start ${Math.round(s / 60) || 1}-min timer`, url: `intent:#Intent;action=android.intent.action.SET_TIMER;i.android.intent.extra.alarm.LENGTH=${s};b.android.intent.extra.alarm.SKIP_UI=true;end` }; }
    case 'pc': return /^https?:\/\//i.test(st.pc || '') && { label: 'Open PC Jarvis', url: st.pc };
  }
  return null;
}
const linkBtn = l => `<a class="go" role="button" href="${esc(l.url)}"${/^https?:/.test(l.url) ? ' target="_blank" rel="noopener"' : ''}>${esc(l.label)}</a>`;

// ── panels: tap to pull one up full screen, fling sideways to throw it away ──
export function card(cls, html, open = true) {
  const el = document.createElement('div');
  el.className = 'card ' + cls; el.innerHTML = html;
  if (open) { el.tabIndex = 0; el.setAttribute('role', 'button'); }
  let x0 = null, t0 = 0, dx = 0, id = null;
  el.addEventListener('pointerdown', e => { if (e.target.closest('a,button,input')) return; x0 = e.clientX; t0 = performance.now(); dx = 0; id = e.pointerId; });
  el.addEventListener('pointermove', e => {
    if (x0 === null || e.pointerId !== id) return;
    dx = e.clientX - x0;
    if (Math.abs(dx) > 8) { el.classList.add('drag'); el.setPointerCapture(id); el.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`; el.style.opacity = 1 - Math.min(.7, Math.abs(dx) / 400); }
  });
  const end = () => {
    if (x0 === null) return;
    const speed = Math.abs(dx) / Math.max(1, performance.now() - t0);
    el.classList.remove('drag'); x0 = null;
    if (Math.abs(dx) > el.offsetWidth * .4 || (Math.abs(dx) > 40 && speed > .8)) {
      el.style.transform = `translateX(${Math.sign(dx) * 150}%) rotate(${Math.sign(dx) * 20}deg)`; el.style.opacity = 0;
      setTimeout(() => el.remove(), 250);
    } else if (Math.abs(dx) <= 8) {
      el.style.transform = '';
      if (open) openFull(el);
    } else { el.style.transform = ''; el.style.opacity = ''; }
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', () => { x0 = null; el.classList.remove('drag'); el.style.transform = ''; el.style.opacity = ''; });
  el.addEventListener('keydown', e => { if (open && e.key === 'Enter') openFull(el); if (e.key === 'Delete') el.remove(); });
  return el;
}
let batch = false;   // while a whole reply is laid out, cards go in reading order; one at a time (Live), newest on top
export function addCard(el) {
  const box = $('#cards');
  batch ? box.append(el) : box.prepend(el);
  while (box.children.length > 14) box.lastElementChild.remove();
}

// Full screen: pinch to zoom, swipe down to put it back.
let zoom = 1;
function openFull(el) {
  zoom = 1; const body = $('#fullBody');
  body.style.transform = ''; body.innerHTML = el.innerHTML;
  const spec = el._chart; if (spec) body.querySelector('.fig')?.replaceWith(chartFig(spec));
  $('#full').classList.add('on'); $('#full').scrollTop = 0;
}
const closeFull = () => $('#full').classList.remove('on');
$('#full .x').onclick = closeFull;
$('#copyFull').onclick = async () => { try { await navigator.clipboard.writeText($('#fullBody').innerText); toast('Copied'); } catch (e) { toast('Copy failed'); } };
{
  const pts = new Map(); let d0 = 0, z0 = 1, y0 = null;
  const full = $('#full');
  full.addEventListener('pointerdown', e => { pts.set(e.pointerId, e); if (pts.size === 2) { const [a, b] = [...pts.values()]; d0 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); z0 = zoom; } y0 = pts.size === 1 && full.scrollTop <= 0 ? e.clientY : null; });
  full.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, e);
    if (pts.size === 2 && d0) { const [a, b] = [...pts.values()]; zoom = Math.min(3, Math.max(1, z0 * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / d0)); $('#fullBody').style.transform = `scale(${zoom})`; y0 = null; }
  });
  const up = e => { if (y0 !== null && pts.size === 1 && e.clientY - y0 > 90 && zoom === 1) closeFull(); pts.delete(e.pointerId); if (pts.size < 2) d0 = 0; };
  full.addEventListener('pointerup', up); full.addEventListener('pointercancel', up);
}

// ── charts ──────────────────────────────────────────────────────────────────
const COLORS = ['#5ff3ff', '#ffb347', '#ff6fae', '#8dff8a'];
export function cleanChart(c) {
  if (!c || !Array.isArray(c.labels) || !Array.isArray(c.series)) return null;
  const labels = c.labels.slice(0, 60).map(String);
  const series = c.series.slice(0, 4).map(s => ({ name: String(s?.name ?? ''), values: (Array.isArray(s?.values) ? s.values : []).slice(0, labels.length).map(Number) }))
    .filter(s => s.values.length && s.values.every(Number.isFinite));
  if (!labels.length || !series.length) return null;
  return { title: String(c.title || 'Chart'), type: c.type === 'bar' ? 'bar' : 'line', labels, series };
}
export function chartFig(c) {
  const fig = document.createElement('div'); fig.className = 'fig';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); fig.append(svg);
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
    const all = c.series.flatMap(s => s.values);
    let lo = Math.min(...all), hi = Math.max(...all);
    if (c.type === 'bar') lo = Math.min(0, lo);
    if (hi === lo) { hi += 1; lo -= 1; }
    const L = 44, R = 8, T = 8, B = 24, n = c.labels.length;
    const x = i => L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1));
    const y = v => T + (hi - v) * (H - T - B) / (hi - lo);
    const f = v => Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e4 ? (v / 1e3).toFixed(0) + 'k' : +v.toFixed(2);
    let s = '';
    for (let k = 0; k <= 3; k++) { const v = lo + (hi - lo) * k / 3, yy = y(v); s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#12384a"/><text x="${L - 6}" y="${yy + 4}" fill="#7fa9b8" font-size="11" text-anchor="end">${esc(f(v))}</text>`; }
    const ticks = W < 520 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
    for (const i of new Set(ticks)) s += `<text x="${x(i)}" y="${H - 6}" fill="#7fa9b8" font-size="11" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(c.labels[i].slice(0, 12))}</text>`;
    c.series.forEach((se, k) => {
      if (c.type === 'bar') {
        const bw = Math.max(2, (W - L - R) / n / c.series.length * .7);
        se.values.forEach((v, i) => { const cx = L + (i + .5) * (W - L - R) / n + (k - (c.series.length - 1) / 2) * bw; s += `<rect x="${cx - bw / 2}" y="${Math.min(y(v), y(0))}" width="${bw}" height="${Math.abs(y(v) - y(0))}" fill="${COLORS[k]}" rx="2"/>`; });
      } else s += `<polyline fill="none" stroke="${COLORS[k]}" stroke-width="2.5" points="${se.values.map((v, i) => x(i) + ',' + y(v)).join(' ')}"/>`;
    });
    svg.innerHTML = s;
  };
  new ResizeObserver(draw).observe(svg);
  return fig;
}
function chartCard(spec) {
  const c = cleanChart(spec); if (!c) return null;
  const el = card('chart', `<h2>${esc(c.title)}</h2><div class="fig"></div><div class="legend">${c.series.map((s, k) => `<span><i style="background:${COLORS[k]}"></i>${esc(s.name)}</span>`).join('')}</div>`);
  el._chart = c;
  el.querySelector('.fig').replaceWith(chartFig(c));
  return el;
}

// ── the things Jarvis can do (shared by normal and Live mode) ────────────────
export const tools = {
  panel(title, body) { addCard(card('', `<h2>${esc(title)}</h2>${md(body)}`)); return 'shown'; },
  chart(spec) { const el = chartCard(spec); if (!el) return 'chart data was invalid'; addCard(el); return 'shown'; },
  action(a) {
    a = a || {};
    if (a.type === 'reply') {
      if (!NATIVE?.reply) { toast('Replying needs the Jarvis Android app'); return 'not available here'; }
      const r = NATIVE.reply(String(a.to || ''), String(a.text || '')); toast((r.startsWith('sent') ? '✉ ' : '⚠ ') + r); return r;
    }
    if (a.type === 'media') { const ok = NATIVE?.media(String(a.cmd || '')); toast(ok ? '🎵 ' + a.cmd : 'Music control needs the Jarvis Android app'); return ok ? 'done' : 'not available here'; }
    // In the Android app, things that are safe to open straight away open without a tap; calls and messages still wait for one.
    if (NATIVE && a.type === 'spotify' && NATIVE.playMusic(String(a.query || ''))) { toast('▶ Playing on Spotify'); return 'playing'; }
    const l = NATIVE && ['youtube', 'maps', 'navigate', 'alarm', 'timer'].includes(a.type) && actionLink(a);
    const done = !!(l && NATIVE.open(l.url));
    const el = actionCard(a);
    if (done) el.querySelector('h2').textContent = a.type === 'alarm' ? '✓ Alarm set' : a.type === 'timer' ? '✓ Timer started' : '✓ Opened';
    addCard(el);
    return done ? 'done' : 'button shown; the user taps it to confirm';
  },
  remember(fact) {
    fact = String(fact || '').trim().slice(0, 200);
    if (!fact || mem.some(m => m.fact.toLowerCase() === fact.toLowerCase())) return 'already known';
    mem.push({ fact, t: Date.now() }); if (mem.length > 100) mem.shift(); save(); toast('🧠 Remembered: ' + fact); return 'saved';
  },
  forget(q) {
    q = String(q || '').toLowerCase().trim(); if (!q) return 'nothing to forget';
    const before = mem.length;
    for (let i = mem.length - 1; i >= 0; i--) if (mem[i].fact.toLowerCase().includes(q)) mem.splice(i, 1);
    save(); if (before !== mem.length) toast('🧠 Forgotten'); return before === mem.length ? 'no matching memory' : 'forgotten';
  },
  remind(r) {
    const at = new Date(String(r?.at || '')).getTime(), text = String(r?.text || '').trim().slice(0, 200);
    if (!text || !Number.isFinite(at)) return 'invalid reminder';
    if (at < Date.now() - 60e3) return 'that time has already passed';
    const rem = { id: Date.now() + Math.random(), text, at, done: false };
    rems.push(rem); save(); addCard(remCard(rem)); return 'reminder set for ' + fmtTime(at);
  },
};

function actionCard(a) {
  const link = actionLink(a);
  const needsContact = ['call', 'sms', 'whatsapp'].includes(a.type) && !link;
  const el = card('act', '<h2>Tap to confirm</h2>' + (link ? linkBtn(link) : needsContact ? '<p>Who should I contact?</p>' : `<p>I can't do "${esc(a.type)}" from here.</p>`), false);
  if (needsContact) {
    const b = document.createElement('button'); b.className = 'go'; b.textContent = 'Pick contact';
    b.onclick = async () => {
      if (!('contacts' in navigator)) { b.replaceWith(Object.assign(document.createElement('p'), { textContent: 'This browser cannot open contacts. Say the number instead.' })); return; }
      try { const [c] = await navigator.contacts.select(['name', 'tel']); if (c && c.tel[0]) el.replaceWith(actionCard({ ...a, number: c.tel[0] })); } catch (e) {}
    };
    el.append(b);
  }
  return el;
}
function remCard(r) {
  const d = new Date(r.at);
  const el = card('act', `<h2>⏰ Reminder set</h2><p><b>${esc(fmtTime(r.at))}</b> — ${esc(r.text)}</p>` +
    linkBtn({ label: 'Also set phone alarm', url: actionLink({ type: 'alarm', hour: d.getHours(), minute: d.getMinutes(), text: r.text }).url }), false);
  if ('Notification' in window && Notification.permission === 'default') {
    const b = document.createElement('button'); b.textContent = 'Allow notifications';
    b.onclick = () => Notification.requestPermission().then(() => b.remove()); el.append(b);
  }
  return el;
}

// ── reminders: checked while the app is open ────────────────────────────────
// shortcut: alerts only while Jarvis is open (web apps can't wake on Android); the phone-alarm button covers the rest.
async function alertReminder(r, missed) {
  const msg = (missed ? 'Missed reminder: ' : 'Reminder: ') + r.text;
  toast('⏰ ' + msg); if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([200, 100, 200]);
  addCard(card('act', `<h2>⏰ ${missed ? 'Missed reminder' : 'Reminder'}</h2><p><b>${esc(fmtTime(r.at))}</b> — ${esc(r.text)}</p>`, false));
  if (!missed && !live?.on) speak(msg);
  try { if (Notification.permission === 'granted') (await navigator.serviceWorker.ready).showNotification('JARVIS', { body: msg, icon: 'icon-192.png', vibrate: [200, 100, 200] }); } catch (e) {}
}
function checkReminders(start) {
  const now = Date.now(); let changed = false;
  for (const r of rems) if (!r.done && r.at <= now) { r.done = true; changed = true; alertReminder(r, start && now - r.at > 120e3); }
  if (changed) save();
}

// ── Gemini ──────────────────────────────────────────────────────────────────
// Same order as the PC Jarvis (core/gemini.py): fastest healthy ones first; 2.5 models are closed to new keys.
export const MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.6-flash', 'gemini-flash-latest'];
export const LITE_FIRST = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'];
// Gemini 3 models think before every reply unless told not to; for a phone assistant speed matters more.
// Google limits each model separately, per minute and per day. A model that hit a limit is skipped only until
// that limit clears (seconds for per-minute, midnight Pacific for per-day); the other models keep answering.
const rest = {};   // model (+ '+s' for web search) → { until, day }
let toldFree = false;
export function restFor(errText, now = Date.now()) {
  if (/PerDay/i.test(errText)) {
    const la = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
    return { until: now + 864e5 - ((la.getHours() * 60 + la.getMinutes()) * 60 + la.getSeconds()) * 1e3, day: true };
  }
  const s = +(/retryDelay"\s*:\s*"([\d.]+)s/.exec(errText) || /retry in ([\d.]+)\s*s/i.exec(errText) || [])[1] || 60;
  return { until: now + Math.min(s, 300) * 1e3 + 1e3, day: false };
}
const resting = (m, tools) => [m, tools && m + '+s'].some(k => k && rest[k]?.until > Date.now());
// The backups can't search the web, so the Android app hands them today's headlines (cached 15 min).
// shortcut: in Chrome (no app) there are no headlines — Google News blocks pages from reading it directly.
let newsCache = { t: 0, text: '' };
function headlines() {
  if (!NATIVE?.news) return Promise.resolve('');
  if (Date.now() - newsCache.t < 15 * 60e3) return Promise.resolve(newsCache.text);
  return new Promise(done => {
    const id = 'news' + Date.now(), quit = setTimeout(() => done(''), 5000);
    onNative(id, (type, text) => { clearTimeout(quit); if (text) newsCache = { t: Date.now(), text }; done(text || ''); });
    NATIVE.news(id);
  });
}
// The user's own question, searched on Google News through the app, for the backups' live answers.
function searchNews(q) {
  if (!NATIVE?.searchNews) return Promise.resolve('');
  return new Promise(done => {
    const id = 'sn' + Date.now(), quit = setTimeout(() => done(''), 6000);
    onNative(id, (type, text) => { clearTimeout(quit); done(text || ''); });
    NATIVE.searchNews(id, q);
  });
}
async function viaFree(body, keys) {
  const d = await freeGenerate(body, keys, await headlines(), searchNews);
  if (!toldFree) { toldFree = true; toast(`Gemini is resting: answering with free ${d.via === 'groq' ? 'Groq' : 'OpenRouter'}`); }
  return d;
}
// free: false for answers that must be current (watchlist prices): the backups cannot search the web and would guess.
export async function generate(body, models = MODELS, { free = true } = {}) {
  const keys = { groq: st.groq, openrouter: st.or }, backup = free && !!(keys.groq || keys.openrouter);
  const open = models.filter(m => !resting(m, !!body.tools));
  if (!open.length) {   // every model is resting: don't ask Google again until one is ready
    const e = new Error(waitText(models, !!body.tools)); e.status = 429;
    if (body.tools) throw e;   // callers retry without web search
    if (backup) { try { return await viaFree(body, keys); } catch (b) { e.message += ' — free backup failed too: ' + b.message; } }
    throw e;
  }
  let last, busy = false;
  body = { ...body, generationConfig: { thinkingConfig: { thinkingLevel: 'minimal' }, ...body.generationConfig } };
  for (const m of open) {
    let r, quick = true;
    for (;;) {
      const b = quick ? body : { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: undefined } };
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': st.key }, body: JSON.stringify(b) });
      if (r.ok) { const j = await r.json(); j.via = m; return j; }
      const raw = await r.text();
      last = { status: r.status, msg: (() => { try { return JSON.parse(raw).error.message; } catch (e) { return 'HTTP ' + r.status; } })() };
      if (r.status === 429) rest[body.tools && /search|ground/i.test(raw) ? m + '+s' : m] = restFor(raw);
      if (quick && r.status === 400 && /think/i.test(last.msg)) { quick = false; continue; }   // this model can't skip thinking: ask normally
      break;
    }
    if (r.status === 401 || r.status === 403 || /api key/i.test(last.msg)) { busy = false; break; }  // the key is refused: no model will help
    if ([429, 500, 503, 504].includes(r.status)) busy = true;
    // anything else (busy, retired, unsupported) → try the next model
  }
  const refused = /api key/i.test(last.msg) || [401, 403].includes(last.status);
  if (backup && (busy || refused) && !body.tools) {   // a refused Gemini key should not stop Jarvis when a free key works
    try { return await viaFree(body, keys); } catch (e) { last.msg += ' — free backup failed too: ' + e.message; }
  }
  const err = new Error(last.msg);
  err.status = busy ? 503 : last.status; throw err;
}
// When every model is resting: say whether it's seconds (per-minute limit) or the daily allowance.
function waitText(models, tools) {
  const r = models.map(m => [rest[m], tools && rest[m + '+s']].filter(x => x?.until > Date.now()).sort((a, b) => b.until - a.until)[0]).filter(Boolean);
  if (r.some(x => x.day) && r.every(x => x.day)) return 'Gemini quota exceeded for today';
  const s = Math.ceil((Math.min(...r.filter(x => !x.day).map(x => x.until)) - Date.now()) / 1e3);
  return `Gemini rate limit: ready again in ${s} s`;
}
export const QUOTA = /quota|exceeded|resource.?exhausted|rate.?limit/i;
export const QUOTA_TEXT = 'Your free Gemini allowance is used up for now. It refills every day at 1:30 pm India time. Add a free Groq or OpenRouter key in ⚙ so Jarvis keeps answering meanwhile.';
// Ask each service whether its key works, so a "key not valid" says which key, and a key pasted in the wrong box is caught.
export async function checkKeys() {
  const kinds = [
    ['Gemini', st.key, /^AIza/, k => fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': k } })],
    ['Groq', st.groq, /^gsk_/, k => fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + k } })],
    ['OpenRouter', st.or, /^sk-or-/, k => fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: 'Bearer ' + k } })]];
  const res = await Promise.all(kinds.filter(([, k]) => k).map(async ([name, k, , test]) => {
    const other = kinds.find(([n, , shape]) => n !== name && shape.test(k));
    if (other) return `${name} ✗ (that is a ${other[0]} key — wrong box)`;
    try { const r = await test(k); return r.ok ? `${name} ✓` : r.status === 429 ? `${name} ✓ (allowance used up for now)` : `${name} ✗ (key not valid)`; }
    catch (e) { return `${name} ? (could not connect)`; }
  }));
  return res.join(' · ') || 'No keys saved';
}
export const errText = e => /^Gemini rate limit: ready again in \d+ s$/.test(e.message) ? 'Gemini allows only a few questions a minute on the free plan. Ready' + e.message.split('ready')[1] + '.'
  : /free backup failed too: /.test(e.message) ? 'Gemini is used up and the free backup failed too: ' + e.message.split('free backup failed too: ')[1].slice(0, 160)
  : QUOTA.test(e.message) ? QUOTA_TEXT : /api key/i.test(e.message) ? 'Google refused your Gemini key. Open ⚙ and tap Save: Jarvis will check which key is wrong.'
  : e.status === 503 ? 'Google\'s servers are busy right now. Try again in a minute.'
  : e.slow ? 'That took too long: the servers are slow right now. Please ask again.' : 'Error: ' + e.message;
let asking = 0;   // each question's number; a late answer to an older question is dropped
const SLOW_MS = 45000;

export async function ask(text, image, label) {
  const images = (Array.isArray(image) ? image : [image]).filter(Boolean);
  if (!st.key) { openSettings(); setState('', 'Add your Gemini key first'); return; }
  if (live?.on && !images.length) { live.sendText(text); return; }
  $('#said').textContent = label || (text ? '“' + text + '”' : '');
  setState('thinking', 'Thinking…'); const t0 = performance.now(); delete $('#said').dataset.via;
  $('#reply').textContent = '';   // the old answer would look like the answer to this question
  const my = ++asking;
  const parts = [{ text: text || 'What am I looking at? Identify it and give the most useful details.' }];
  for (const im of images) parts.push({ inline_data: { mime_type: im.type, data: im.data } });
  const body = { system_instruction: { parts: [{ text: PERSONA + '\n' + context() + '\n' + TEXT_RULES + (st.tr ? '\n' + translateRules() : '') }] },
    contents: [...hist.slice(-12), { role: 'user', parts }] };
  body.system_instruction.parts[0].text += ext.rules.map(r => '\n' + r).join('');
  try {
    const data = await Promise.race([
      generate({ ...body, tools: [{ google_search: {} }] })
        .catch(e => { if ([400, 429, 503].includes(e.status)) return generate(body); throw e; }),  // search quota/limits → answer without it
      new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { slow: true })), SLOW_MS))]);
    if (my !== asking) return;
    const cand = data.candidates?.[0];
    let heard = '';
    const raw = (cand?.content?.parts || []).map(p => p.text || '').join('');
    const reply = raw.replace(/^\s*HEARD:\s*(.*)$/m, (_, h) => { heard = h.trim(); return ''; }).trim() || 'I have nothing on that, I am afraid.';
    if (heard) $('#said').textContent = '“' + heard + '”';
    else if (label === '🎤 …') $('#said').textContent = '';
    else if (/^\s*HEARD:\s*$/m.test(raw) && reply === 'I have nothing on that, I am afraid.') { setState('', 'Only background sound — ' + idle()); if (st.wake) setTimeout(wakeListen, 400); return; }
    const sources = (cand?.groundingMetadata?.groundingChunks || []).map(c => c.web).filter(w => w && /^https?:/.test(w.uri)).slice(0, 5);
    hist.push({ role: 'user', parts: [{ text: heard || parts[0].text }] }, { role: 'model', parts: [{ text: reply }] });
    save();
    show(parse(reply), sources);
    $('#said').dataset.via = `${data.via === 'groq' ? 'Groq' : data.via === 'openrouter' ? 'OpenRouter' : data.via || ''} · ${((performance.now() - t0) / 1000).toFixed(1)} s`;
  } catch (e) { if (my !== asking) return; setState('', errText(e)); if (st.wake) setTimeout(wakeListen, 1500); }
}

// Show a reply that did not come from ask() (e.g. meeting notes), and keep it for follow-up questions.
export function present(reply, label) {
  hist.push({ role: 'user', parts: [{ text: label }] }, { role: 'model', parts: [{ text: reply }] }); save();
  $('#said').textContent = label; show(parse(reply), []);
}

function show(p, sources) {
  $('#reply').textContent = p.speech;
  $('#cards').innerHTML = '';
  batch = true;
  for (const a of p.actions) tools.action(a);
  for (const r of p.remind) { const res = tools.remind(r); if (!res.startsWith('reminder set')) toast('⏰ ' + res); }
  for (const c of p.cards) tools.panel(c.title, c.body);
  for (const c of p.charts) tools.chart(c);
  for (const [tag, v] of p.ext) { try { ext.lines[tag](v); } catch (e) { console.warn(tag, e); } }
  if (sources.length) addCard(card('', `<h2>Sources</h2>${md(sources.map(s => `- [${s.title}](${s.uri})`).join('\n'))}`));
  batch = false;
  for (const f of p.remember) tools.remember(f);
  for (const f of p.forget) tools.forget(f);
  const first = p.cards[0];
  speak(p.speech || (first ? first.title + '. ' + first.body.replace(/[|#*-]+/g, ' ').slice(0, 300) : ''), p.lang);
}

// ── voice out / in (normal mode) ────────────────────────────────────────────
// Which language a reply is written in, from its script, so Tamil text is never read by an English voice.
const SCRIPTS = [[/[\u0B80-\u0BFF]/, 'ta-IN'], [/[\u0900-\u097F]/, 'hi-IN'], [/[\u0C00-\u0C7F]/, 'te-IN'], [/[\u0C80-\u0CFF]/, 'kn-IN'],
  [/[\u0D00-\u0D7F]/, 'ml-IN'], [/[\u0980-\u09FF]/, 'bn-IN'], [/[\u0A80-\u0AFF]/, 'gu-IN'], [/[\u0A00-\u0A7F]/, 'pa-IN'], [/[\u0600-\u06FF]/, 'ur-IN']];
export const scriptLang = t => (SCRIPTS.find(([re]) => re.test(t)) || [])[1] || '';
const warned = {};
// The voice choice shared by chat replies and the interpreter: the voice picked in settings when it fits the language, else one that does.
export function utter(text, lang) {
  lang ||= scriptLang(text);
  if (lang && !speechSynthesis.getVoices().some(v => v.lang.toLowerCase().startsWith(lang.slice(0, 2))) && !warned[lang]) {
    warned[lang] = 1; toast(`No ${LANGS[lang] || lang} voice on this phone. Install it: Android Settings → Text-to-speech → Speech Services by Google → Install voice data.`);
  }
  const u = new SpeechSynthesisUtterance(text.replace(/[*#_]/g, ''));
  const want = (lang || st.lang || '').slice(0, 2).toLowerCase();
  const vs = speechSynthesis.getVoices();
  const mine = vs.find(v => v.name === st.voice);
  u.voice = mine && (!lang || mine.lang.toLowerCase().startsWith(want)) ? mine : vs.find(v => v.lang.toLowerCase().startsWith(want)) || mine || null;
  if (lang) u.lang = lang;
  u.rate = 1.05;
  return u;
}
export function speak(text, lang) {
  if (!('speechSynthesis' in window) || !text) return after();
  const u = utter(text, lang); u.onend = u.onerror = after;
  setState('speaking', 'Speaking…'); speechSynthesis.cancel(); speechSynthesis.speak(u);
}
const idle = () => st.wake ? 'Say “Hey Jarvis”' : 'Tap the reactor and speak';
function after() { setState('', idle()); if (st.hf && !live?.on) setTimeout(listen, NATIVE ? 1000 : 400); else if (st.wake) setTimeout(wakeListen, 400); }

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
const VOICE = 'My spoken request is in this audio. Only the person speaking close to the phone counts: ignore background voices, TV, music and noise. Start your reply with one line "HEARD: <their exact words, in the script of the language they spoke>", then answer in the same language they spoke. If there is no clear request from someone close to the phone, reply with only the line "HEARD:" and nothing else.';
async function listen() {
  if (live?.on) { live.stop(); return; }
  if (recording()) { stopRecording(); return; }
  if (!st.key) { ask(''); return; }
  if (!window.AudioWorkletNode || !navigator.mediaDevices?.getUserMedia) return listenSR();
  if (wakeRec) { const r = wakeRec; await new Promise(ok => { r.onend = () => { wakeRec = null; ok(); }; r.abort(); }); }
  speechSynthesis.cancel(); beep();
  setState('listening', 'Listening… speak in any language');
  let audio;
  try { audio = await record({ near: st.near !== false, onLevel: v => $('#reactor').style.setProperty('--lvl', v.toFixed(2)) }); }
  catch (e) { setState('', 'Microphone blocked — allow it in site settings.'); return; }
  if (!audio) { setState('', 'Did not hear anything. ' + idle()); if (st.wake) setTimeout(wakeListen, 400); return; }
  beep(660);
  ask(VOICE, audio, '🎤 …');
}

// "Hey Jarvis": while the app is open, an English listener waits for the name, then the request is recorded as above.
const WAKE = /\b(jarvis|jarvi|jervis|jarvees|jarvus|charvis)\b|ஜார்விஸ்|ஜார்வி|ஜாவிஸ்|जार्विस|జార్విస్|ಜಾರ್ವಿಸ್|ജാർവിസ്/i;
let wakeRec = null, wakeLock = null, wakeFails = 0;
function wakeListen() {
  if (!st.wake || wakeRec || !SR || document.hidden || live?.on || recording() || /thinking|speaking|listening/.test($('#reactor').className)) return;
  // Listens in the user's own language (Google's Tamil listener also hears English words like "Jarvis"), and keeps
  // listening to the end of the sentence, so "Jarvis, what's the weather" in one breath is asked straight away.
  const r = wakeRec = new SR(); r.lang = st.lang || 'en-IN'; r.continuous = true; r.interimResults = true;
  let hit = false, cmd = '';
  r.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript, m = t.match(WAKE);
      if (!m) continue;
      hit = true;
      if (e.results[i].isFinal) { cmd = t.slice(m.index + m[0].length).replace(/^[\s,.!?।]+/, '').trim(); r.abort(); return; }
    }
  };
  r.onerror = e => { if (e.error === 'not-allowed') { st.wake = false; save(); wakeChip(); setState('', 'Microphone blocked — tap Hey Jarvis to try again.'); } else if (e.error !== 'no-speech' && e.error !== 'aborted') wakeFails++; };
  r.onstart = () => { wakeFails = 0; };
  r.onend = () => { wakeRec = null; if (hit && cmd.split(/\s+/).length >= 2) { beep(660); ask(cmd); } else if (hit) listen(); else if (st.wake) setTimeout(wakeListen, Math.min(10000, 300 + wakeFails * 2000)); };
  try { r.start(); } catch (e) { wakeRec = null; }
}
async function keepAwake() { NATIVE?.keepScreenOn(!!st.wake); try { if (st.wake && !document.hidden) wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && st.wake) { keepAwake(); wakeListen(); } });

function listenSR() {
  if (live?.on) { live.stop(); return; }
  if (!SR) { setState('', 'Voice input needs Chrome on Android. Type instead.'); return; }
  if (rec) { rec.stop(); return; }
  speechSynthesis.cancel();
  rec = new SR(); rec.lang = st.tr && st.swap ? st.to : st.lang; rec.interimResults = true;
  let final = '';
  rec.onresult = e => { const r = e.results[e.results.length - 1]; $('#said').textContent = r[0].transcript; if (r.isFinal) final = r[0].transcript; };
  rec.onerror = e => setState('', e.error === 'not-allowed' ? 'Microphone blocked — allow it in site settings.' : 'Did not catch that.');
  rec.onend = () => { rec = null; if (final) ask(final); else if ($('#reactor').classList.contains('listening')) setState('', 'Tap the reactor and speak'); };
  setState('listening', 'Listening…'); rec.start();
}
$('#reactor').onclick = listen;
$('#hf').onclick = () => { st.hf = !st.hf; $('#hf').setAttribute('aria-pressed', !!st.hf); save(); if (st.hf) listen(); };
$('#hf').setAttribute('aria-pressed', !!st.hf);
$('#txt').onkeydown = e => { if (e.key === 'Enter' && e.target.value.trim()) { ask(e.target.value.trim()); e.target.value = ''; } };

// ── photos: shrink, then ask what to do with it ─────────────────────────────
let pending = null;
export async function shrink(src, max = 1280) {
  const img = src instanceof Blob ? await createImageBitmap(src) : src;
  const w = img.videoWidth || img.width, h = img.videoHeight || img.height, k = Math.min(1, max / Math.max(w, h));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { type: 'image/jpeg', data: c.toDataURL('image/jpeg', .85).split(',')[1] };
}
export function photoChoices(image) {
  const typed = $('#txt').value.trim();
  if (typed && !ext.photo.length) { $('#txt').value = ''; ask(typed, image); return; }
  pending = image;
  const box = $('#photo > div'), cancel = box.querySelector('[data-close]');
  box.querySelectorAll('[data-x]').forEach(b => b.remove());
  if (typed) { const b = Object.assign(document.createElement('button'), { className: 'go', textContent: 'Ask: ' + typed.slice(0, 40) }); b.dataset.x = 1;
    b.onclick = () => { $('#photo').classList.remove('on'); $('#txt').value = ''; ask(typed, image); }; box.insertBefore(b, box.children[1]); }
  for (const o of ext.photo) { const b = Object.assign(document.createElement('button'), { className: 'go', textContent: o.label }); b.dataset.x = 1;
    b.onclick = () => { $('#photo').classList.remove('on'); o.run(image); }; box.insertBefore(b, cancel); }
  $('#photo').classList.add('on');
}
$('#photo').querySelectorAll('[data-p]').forEach(b => b.onclick = () => { $('#photo').classList.remove('on'); ask(b.dataset.p, pending, b.textContent.trim()); });
$('#cam').onclick = () => $('#camIn').click();
$('#camIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) photoChoices(await shrink(f)); };

// ── chips ───────────────────────────────────────────────────────────────────
let live = null;
const chip = c => $(`#chips [data-c=${c}]`);
function swapLabel() {
  const a = st.lang.slice(0, 2), b = st.to.slice(0, 2);
  chip('swap').textContent = st.swap ? `⇄ ${b}→${a}` : `⇄ ${a}→${b}`;
  chip('swap').hidden = !st.tr; chip('tr').setAttribute('aria-pressed', !!st.tr);
}
function wakeChip() { chip('wake').setAttribute('aria-pressed', !!st.wake); }
chip('wake').onclick = () => {
  st.wake = !st.wake; save(); wakeChip();
  if (st.wake) { keepAwake(); toast('Say “Hey Jarvis”, wait for the beep, then speak. The screen stays on while this is on.'); setState('', idle()); wakeListen(); }
  else { wakeRec?.abort(); NATIVE?.keepScreenOn(false); wakeLock?.release?.().catch(() => {}); wakeLock = null; setState('', idle()); }
};
wakeChip(); if (st.wake) { setState('', idle()); keepAwake(); setTimeout(wakeListen, 1500); }

// Shake the phone to talk; turn it face down to make Jarvis (and the music) stop.
function hush() {
  speechSynthesis.cancel(); if (recording()) stopRecording(); if (live?.on) live.stop();
  NATIVE?.media('pause'); NATIVE?.stopRing?.(); setState('', 'Stopped (phone turned over). ' + idle());
}
export function motion() {
  let peaks = [], down = 0, flipped = false, rest = 0;
  return (e, now = performance.now()) => {
    if (st.motion === false) return;
    const a = e.acceleration, g = e.accelerationIncludingGravity;
    if (a && a.x != null && now > rest) {
      const m = Math.hypot(a.x, a.y, a.z);
      if (m > 15 && (!peaks.length || now - peaks.at(-1) > 120)) peaks.push(now);
      peaks = peaks.filter(t => now - t < 900);
      if (peaks.length >= 3) { peaks = []; rest = now + 2500; listen(); return 'shake'; }   // three hard jolts: not a bump in the road
    }
    if (g && g.z != null) {
      if (g.z < -8.5) { down ||= now; if (!flipped && now - down > 600) { flipped = true; hush(); return 'flip'; } }
      else if (g.z > -3) { down = 0; flipped = false; }
    }
  };
}
window.addEventListener('devicemotion', motion());
chip('live').onclick = async () => {
  try {
    live ||= await import('./live.js');
    if (live.on) live.stop(); else live.start();
  } catch (e) { toast('Live mode failed to load: ' + e.message); }
};
chip('scan').onclick = async () => { try { (await import('./scan.js')).start(); } catch (e) { toast('Scan failed to load: ' + e.message); } };
chip('doc').onclick = () => { $('#txt').value = ''; $('#camIn').click(); };
chip('tr').onclick = () => { st.tr = !st.tr; st.swap = false; save(); swapLabel(); toast(st.tr ? `🌐 Translating ${LANGS[st.lang]} ⇄ ${LANGS[st.to]}` : 'Translator off'); };
chip('swap').onclick = () => { st.swap = !st.swap; save(); swapLabel(); };
chip('brief').onclick = async () => {
  let where = '';
  try {
    const p = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { timeout: 6000, maximumAge: 3600e3 }));
    where = ` I am at latitude ${p.coords.latitude.toFixed(2)}, longitude ${p.coords.longitude.toFixed(2)}.`;
  } catch (e) {}
  ask(`Give me my morning briefing.${where} Spoken part: a warm greeting and the two or three most important things today.
Panels: "## Weather" (here today: now, high/low, rain chance), "## Headlines" (5 top stories: my country first, then world), "## Today" (my reminders today and anything I should know).
Add a CHART of today's hourly temperature if you can find real figures.`, null, '☀ Morning briefing');
};
swapLabel();
export function setLiveChip(on) { chip('live').setAttribute('aria-pressed', on); }

// ── sheets: settings and memory ─────────────────────────────────────────────
document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s || e.target.closest('[data-close]')) s.classList.remove('on'); }));
const opts = (map, cur) => Object.entries(map).map(([v, n]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(n)}</option>`).join('');
function fillVoices() {
  const vs = 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
  $('#voice').innerHTML = '<option value="">Phone default</option>' + vs.map(v => `<option${v.name === st.voice ? ' selected' : ''}>${esc(v.name)}</option>`).join('');
}
function openSettings() {
  $('#key').value = st.key || ''; $('#pc').value = st.pc || '';
  $('#lang').innerHTML = opts(LANGS, st.lang); $('#to').innerHTML = opts(LANGS, st.to);
  $('#lvoice').innerHTML = opts(Object.fromEntries(LIVE_VOICES.map(v => [v, v])), st.lvoice || 'Charon');
  $('#near').value = st.near === false ? '0' : '1';
  $('#motion').value = st.motion === false ? '0' : '1';
  $('#groq').value = st.groq || ''; $('#or').value = st.or || '';
  for (const k of ['ha', 'haTok', 'sar', 'sarTok', 'waFollow']) $('#' + k).value = st[k] || '';
  fillVoices(); $('#sheet').classList.add('on');
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = fillVoices;
$('#gear').onclick = openSettings;
$('#sheet').onsubmit = e => {
  e.preventDefault();
  Object.assign(st, { key: $('#key').value.trim(), voice: $('#voice').value, pc: $('#pc').value.trim(), lang: $('#lang').value, to: $('#to').value, lvoice: $('#lvoice').value, near: $('#near').value === '1', motion: $('#motion').value === '1', groq: $('#groq').value.trim(), or: $('#or').value.trim(),
    ha: $('#ha').value.trim(), haTok: $('#haTok').value.trim(), sar: $('#sar').value.trim(), sarTok: $('#sarTok').value.trim(), waFollow: $('#waFollow').value.trim() });
  save(); swapLabel(); $('#sheet').classList.remove('on'); setState('', 'Checking your keys…');
  checkKeys().then(t => { setState('', t); if (t.includes('✗')) toast('Key problem: ' + t); });
};

function renderMem() {
  $('#facts').innerHTML = mem.map((m, i) => `<li><span>${esc(m.fact)}</span><button data-f="${i}" aria-label="Forget">✕</button></li>`).join('') || '<li><span>Nothing yet.</span></li>';
  const open = rems.map((r, i) => [r, i]).filter(([r]) => !r.done).sort((a, b) => a[0].at - b[0].at);
  $('#rems').innerHTML = open.map(([r, i]) => `<li><span>${esc(r.text)}</span><small>${esc(fmtTime(r.at))}</small><button data-r="${i}" aria-label="Delete reminder">✕</button></li>`).join('') || '<li><span>No reminders.</span></li>';
}
$('#memBtn').onclick = () => { renderMem(); $('#mem').classList.add('on'); };
$('#mem').addEventListener('click', e => {
  const f = e.target.closest('[data-f]'), r = e.target.closest('[data-r]');
  if (f) { mem.splice(+f.dataset.f, 1); save(); renderMem(); }
  if (r) { rems.splice(+r.dataset.r, 1); save(); renderMem(); }
});
$('#factAdd').onclick = () => { const v = $('#factIn').value.trim(); if (v) { tools.remember(v); $('#factIn').value = ''; renderMem(); } };
$('#forget').onclick = () => { hist = []; save(); $('#cards').innerHTML = ''; $('#reply').textContent = 'Conversation forgotten.'; toast('Conversation forgotten (memory kept)'); };

// ── start ───────────────────────────────────────────────────────────────────
if (!st.key) setState('', 'Tap ⚙ to add your Gemini key');
checkReminders(true);
setInterval(checkReminders, 15e3);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
window.__jm = { scriptLang, parse, actionLink, cleanChart, tools, mem, rems, photoChoices };   // for the self-check

// Android back button (app): close whatever is open on top; false means nothing was open.
window.__back = () => {
  const o = [...document.querySelectorAll('#scan.on, #full.on, .ov.on, .sheet.on')].pop();
  if (!o) return false;
  const x = o.querySelector('#scanClose, #full .x, [data-close]');
  x ? x.click() : o.classList.remove('on');
  return true;
};
