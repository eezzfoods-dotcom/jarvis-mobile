// watch.js — Watchlists: things Jarvis checks with Google Search whenever you open it (at most every 2 hours),
// showing what changed and alerting when a condition is met ("tell me when onion drops below 30").
import { $, esc, st, ext, toast, generate, card, addCard, store, speak } from './app.js';
import { addCmd } from './home.js';

const items = store.get('jm.watch', []);     // [{ id, q, cond, last: { value, number, change, alert, t }, hist: [number] }]
let lastCheck = store.get('jm.watchT', 0), busy = false;
const saveW = () => store.set('jm.watch', items);
const EVERY = 2 * 3600e3;

function add(w) {
  const q = String(w?.q || w || '').trim().slice(0, 120);
  if (!q) return;
  if (items.some(i => i.q.toLowerCase() === q.toLowerCase())) { toast('Already watching that'); return; }
  items.push({ id: Date.now(), q, cond: String(w?.cond || '').slice(0, 80), last: null, hist: [] });
  saveW(); render(); toast('👁 Watching: ' + q);
  setTimeout(() => check(true), 300);
}
ext.rules.push('WATCH {"q":"what to track, specific (e.g. 24k gold price per gram in Chennai)","cond":"optional alert condition, e.g. below 7000"} - when the user asks you to watch, track or monitor something, or to tell them when a price or situation changes.');
ext.lines.WATCH = add;
ext.context.push(() => items.length ? 'The user\'s watchlist (checked automatically):\n' + items.map(i => `- ${i.q}${i.cond ? ` (alert when ${i.cond})` : ''}: ${i.last?.value || 'not checked yet'}`).join('\n') : '');

// Model output is untrusted: match results back by id and keep plain values only.
export function applyResults(list, now = Date.now()) {
  const alerts = [];
  for (const r of Array.isArray(list) ? list : []) {
    const it = items.find(i => i.id === Number(r?.id)); if (!it) continue;
    const num = Number.isFinite(Number(r.number)) && r.number !== null && r.number !== '' ? Number(r.number) : null;
    const wasAlert = it.last?.alert;
    it.last = { value: String(r.value || '').slice(0, 80), number: num, change: String(r.change || '').slice(0, 140), alert: !!r.alert && !!it.cond, t: now };
    if (num !== null) { it.hist.push(num); it.hist = it.hist.slice(-20); }
    if (it.last.alert && !wasAlert) alerts.push(it);
  }
  saveW(); return alerts;
}

async function check(force) {
  if (busy || !st.key || !items.length || (!force && Date.now() - lastCheck < EVERY)) return;
  busy = true; $('#wlState').textContent = 'Checking…';
  const prompt = `Check the current state of each item on my watchlist using Google Search. Today is ${new Date().toDateString()}.
${items.map(i => `id ${i.id}: ${i.q}${i.cond ? ` | alert condition: ${i.cond}` : ''} | previous: ${i.last?.value || 'none'}`).join('\n')}
Reply with a JSON array only, no other text: [{"id":number,"value":"current value with unit, short","number":the main number or null,"change":"one short line on what changed since previous","alert":true only if the alert condition is met now}]`;
  try {
    let data;
    try { data = await generate({ contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }] }); }
    catch (e) { if ([400, 429, 503].includes(e.status)) data = await generate({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }, undefined, { free: false }); else throw e; }
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    const alerts = applyResults(JSON.parse(text.match(/\[[\s\S]*\]/)?.[0] || '[]'));
    lastCheck = Date.now(); store.set('jm.watchT', lastCheck);
    for (const a of alerts) {
      addCard(card('act', `<h2>👁 Watch alert</h2><p><b>${esc(a.q)}</b></p><p>${esc(a.last.value)} — ${esc(a.last.change)}</p>`, false));
      toast('👁 ' + a.q + ': ' + a.last.value); speak(`Alert: ${a.q} is now ${a.last.value}.`);
      try { if (Notification.permission === 'granted') (await navigator.serviceWorker.ready).showNotification('JARVIS watch alert', { body: `${a.q}: ${a.last.value}`, icon: 'icon-192.png' }); } catch (e) {}
    }
  } catch (e) { toast('Watchlist check failed: ' + e.message); }
  finally { busy = false; render(); }
}

// ── dashboard tile ──────────────────────────────────────────────────────────
const t = document.createElement('div');
t.className = 'tile frame t6 wide'; t.id = 'watchTile';
$('#dash').append(t);
const spark = h => {
  if (h.length < 2) return '';
  const lo = Math.min(...h), hi = Math.max(...h), r = hi - lo || 1;
  return `<svg viewBox="0 0 60 20" width="60" height="20" aria-hidden="true"><polyline fill="none" stroke="#4ff0ff" stroke-width="1.5" points="${h.map((v, i) => `${i * 60 / (h.length - 1)},${18 - (v - lo) / r * 16}`).join(' ')}"/></svg>`;
};
function render() {
  const ago = lastCheck ? Math.round((Date.now() - lastCheck) / 60000) : null;
  t.innerHTML = `<div style="display:flex;align-items:center;gap:8px"><p class="lab" style="margin:0 auto 0 0">Watchlist</p><small id="wlState">${ago === null ? '' : ago < 1 ? 'just now' : ago < 60 ? ago + ' min ago' : Math.round(ago / 60) + ' h ago'}</small><button id="wlRefresh" aria-label="Check now">↻</button></div>
    <ul class="list" style="margin-top:8px">${items.map(i => {
      const h = i.hist, d = h.length > 1 ? h.at(-1) - h.at(-2) : 0;
      return `<li><span><b>${esc(i.q)}</b>${i.cond ? ` <small>· alert ${esc(i.cond)}</small>` : ''}<br><span class="${i.last?.alert ? 'alert' : ''}">${esc(i.last?.value || 'not checked yet')}</span>
        ${d ? `<span class="${d > 0 ? 'up' : 'down'}"> ${d > 0 ? '▲' : '▼'}</span>` : ''}<br><small>${esc(i.last?.change || '')}</small></span>${spark(h)}<button data-w="${i.id}" aria-label="Stop watching">✕</button></li>`;
    }).join('') || '<li><span>Nothing watched yet. Say “watch the gold price” or add one below.</span></li>'}</ul>
    <div class="row" style="margin-top:8px"><input id="wlIn" placeholder="e.g. Onion price in Chennai, alert below 30" style="flex:1;font-size:16px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:10px;min-height:44px"><button id="wlAdd">Watch</button></div>`;
}
t.addEventListener('click', e => {
  if (e.target.closest('#wlRefresh')) check(true);
  if (e.target.closest('#wlAdd')) {
    const v = $('#wlIn').value.trim(); if (!v) return;
    const m = v.match(/^(.*?)[,;]\s*(?:alert|tell me|notify)?\s*(?:when|if)?\s*((?:below|above|under|over|less than|more than|drops|rises).*)$/i);
    add(m ? { q: m[1], cond: m[2] } : { q: v });
  }
  const x = e.target.closest('[data-w]');
  if (x) { const i = items.findIndex(w => String(w.id) === x.dataset.w); if (i >= 0) { items.splice(i, 1); saveW(); render(); } }
});
t.addEventListener('keydown', e => { if (e.target.id === 'wlIn' && e.key === 'Enter') $('#wlAdd').click(); });
render();
addCmd('eye', 'Watchlist', () => { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => $('#wlIn').focus(), 400); });
setTimeout(() => check(false), 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) check(false); });
window.__watch = { applyResults, check, items };
