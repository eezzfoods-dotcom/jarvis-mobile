// home.js — the HUD around the reactor: instruments, one-tap commands, moving background, boot sequence.
import { $, esc, st, save, ask, rems, mem, toast, fmtTime, tools, ext } from './app.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── reactor detail (drawn once) ─────────────────────────────────────────────
{
  let t = '';
  for (let i = 0; i < 72; i++) { const a = i * 5 * Math.PI / 180, r1 = i % 6 ? 172 : 166; t += `<line class="tint" x1="${200 + r1 * Math.sin(a)}" y1="${200 - r1 * Math.cos(a)}" x2="${200 + 178 * Math.sin(a)}" y2="${200 - 178 * Math.cos(a)}" stroke-width="${i % 6 ? 1.2 : 2.5}" opacity=".7"/>`; }
  $('#ticks').innerHTML = t;
  let s = '';
  for (let i = 0; i < 10; i++) { const a0 = (i * 36 + 4) * Math.PI / 180, a1 = (i * 36 + 30) * Math.PI / 180, R = 108, r = 86;
    const p = (rr, a) => `${200 + rr * Math.sin(a)} ${200 - rr * Math.cos(a)}`;
    s += `<path class="tint" d="M${p(R, a0)} A${R} ${R} 0 0 1 ${p(R, a1)} L${p(r, a1)} A${r} ${r} 0 0 0 ${p(r, a0)}Z" fill="#4ff0ff" fill-opacity="${i % 2 ? .22 : .5}" stroke-width="1"/>`; }
  $('#segs').innerHTML = s;
}

// ── clock & greeting ────────────────────────────────────────────────────────
function tick() {
  const d = new Date(), h = d.getHours();
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  $('#clock').innerHTML = `${esc(hm)}<small>${String(d.getSeconds()).padStart(2, '0')}</small>`;
  $('#date').textContent = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const name = mem.map(m => m.fact.match(/^my name is ([\p{L} .'-]{2,30})$/iu)?.[1]).find(Boolean);
  $('#greet').textContent = `${h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}, ${name ? name.trim() : 'sir'}.`;
  $('#roL').innerHTML = `TIME<b>${esc(hm)}</b>`;
}
tick(); setInterval(tick, 1000);

// ── next reminder ───────────────────────────────────────────────────────────
function nextRem() {
  const up = rems.filter(r => !r.done).sort((a, b) => a.at - b.at);
  const n = up[0];
  if (!n) { $('#nextRem').innerHTML = '<div class="sub">Nothing scheduled.<br>Say “remind me to…”</div>'; return; }
  const mins = Math.max(0, Math.round((n.at - Date.now()) / 60000));
  const left = mins < 60 ? `in ${mins} min` : mins < 1440 ? `in ${Math.floor(mins / 60)} h ${mins % 60} min` : fmtTime(n.at);
  $('#nextRem').innerHTML = `<div class="big" style="font-size:22px">${esc(left)}</div><div style="margin-top:6px">${esc(n.text)}</div><div class="sub">${esc(fmtTime(n.at))}${up.length > 1 ? ` · ${up.length - 1} more` : ''}</div>`;
}
nextRem(); setInterval(nextRem, 15e3);
$('#remTile').onclick = () => $('#memBtn').click();

// ── systems: battery, network, memory ───────────────────────────────────────
let bat = null;
function sys() {
  const net = navigator.onLine ? (navigator.connection?.effectiveType || 'online').toUpperCase() : 'OFFLINE';
  const pct = bat ? Math.round(bat.level * 100) : null;
  $('#sNet').innerHTML = `<svg class="ico"><use href="#i-wifi"/></svg> <b>${esc(net)}</b>`;
  $('#sBat').innerHTML = pct === null ? '' : `<svg class="ico"><use href="#i-bat"/></svg> <b>${pct}%</b>${bat.charging ? ' ⚡' : ''}`;
  $('#sys').innerHTML = (pct === null ? '' : `<div class="meter${pct < 20 ? ' low' : ''}"><i style="width:${pct}%"></i></div>`) +
    `<div class="kv"><span>Power</span><b>${pct === null ? '—' : pct + '%' + (bat.charging ? ' · charging' : '')}</b>
    <span>Network</span><b>${esc(net)}${navigator.connection?.downlink ? ' · ' + navigator.connection.downlink + ' Mb/s' : ''}</b>
    <span>Memory core</span><b>${mem.length} fact${mem.length === 1 ? '' : 's'}</b>
    <span>Reminders</span><b>${rems.filter(r => !r.done).length} pending</b></div>`;
  $('#roR').innerHTML = pct === null ? `NET<b>${esc(net)}</b>` : `POWER<b>${pct}%</b>`;
}
navigator.getBattery?.().then(b => { bat = b; for (const e of ['levelchange', 'chargingchange']) b.addEventListener(e, sys); sys(); }).catch(() => {});
addEventListener('online', sys); addEventListener('offline', sys); navigator.connection?.addEventListener?.('change', sys);
sys(); setInterval(sys, 30e3);

// ── weather (Open-Meteo: free, no key) ──────────────────────────────────────
const WMO = c => c === 0 ? ['Clear', 'sun'] : c <= 2 ? ['Partly cloudy', 'part'] : c === 3 ? ['Overcast', 'cloud'] : c <= 48 ? ['Fog', 'cloud']
  : c <= 57 ? ['Drizzle', 'rain'] : c <= 67 ? ['Rain', 'rain'] : c <= 77 ? ['Snow', 'snow'] : c <= 82 ? ['Showers', 'rain'] : ['Thunderstorm', 'storm'];
const WXI = {
  sun: '<circle cx="26" cy="26" r="10" fill="#ffb347"/><g stroke="#ffb347" stroke-width="3" stroke-linecap="round"><path d="M26 6v5M26 41v5M6 26h5M41 26h5M12 12l3.5 3.5M36.5 36.5L40 40M12 40l3.5-3.5M36.5 15.5L40 12"/></g>',
  part: '<circle cx="20" cy="20" r="9" fill="#ffb347"/><path d="M16 40h22a8 8 0 0 0 0-16 11 11 0 0 0-21 3 6.5 6.5 0 0 0-1 13z" fill="#bfefff"/>',
  cloud: '<path d="M12 40h28a9 9 0 0 0 0-18 13 13 0 0 0-25 3 7.5 7.5 0 0 0-3 15z" fill="#9fc3d1"/>',
  rain: '<path d="M12 32h28a9 9 0 0 0 0-18 13 13 0 0 0-25 3 7.5 7.5 0 0 0-3 15z" fill="#9fc3d1"/><g stroke="#4ff0ff" stroke-width="3" stroke-linecap="round"><path d="M18 38l-3 7M28 38l-3 7M38 38l-3 7"/></g>',
  snow: '<path d="M12 32h28a9 9 0 0 0 0-18 13 13 0 0 0-25 3 7.5 7.5 0 0 0-3 15z" fill="#cfe8f0"/><g fill="#fff"><circle cx="17" cy="41" r="2.5"/><circle cx="27" cy="44" r="2.5"/><circle cx="37" cy="41" r="2.5"/></g>',
  storm: '<path d="M12 30h28a9 9 0 0 0 0-18 13 13 0 0 0-25 3 7.5 7.5 0 0 0-3 15z" fill="#7d97a3"/><path d="M27 30l-6 10h6l-3 9 10-13h-6l4-6z" fill="#ffb347"/>',
};
function drawWx(w) {
  const [name, ic] = WMO(w.code);
  const temps = w.hourly.slice(0, 12), lo = Math.min(...temps), hi = Math.max(...temps), rng = hi - lo || 1;
  const pts = temps.map((t, i) => `${i * 100 / 11},${40 - (t - lo) / rng * 32}`).join(' ');
  $('#wx').innerHTML = `<div class="wx"><svg class="wxi" viewBox="0 0 52 52" aria-hidden="true">${WXI[ic]}</svg>
    <div><div class="big">${Math.round(w.temp)}°</div><div class="sub">${esc(name)} · ${esc(w.place || '')}</div></div></div>
    <div class="sub">H ${Math.round(w.hi)}° · L ${Math.round(w.lo)}° · Rain ${w.rain ?? 0}% · Wind ${Math.round(w.wind)} km/h</div>
    <svg class="spark" viewBox="0 0 100 44" preserveAspectRatio="none" width="100%" aria-label="Next 12 hours"><polyline points="${pts}" fill="none" stroke="#4ff0ff" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
async function weather(force) {
  try {
    const cached = JSON.parse(localStorage.getItem('jm.wx') || 'null');
    if (cached && !force && Date.now() - cached.t < 30 * 60e3) return drawWx(cached);
  } catch (e) {}
  $('#wx').innerHTML = '<div class="sub">Locating…</div>';
  try {
    const p = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { timeout: 10000, maximumAge: 30 * 60e3 }));
    const { latitude: la, longitude: lo } = p.coords;
    const [f, g] = await Promise.all([
      fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&current=temperature_2m,weather_code,wind_speed_10m&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto`).then(r => r.json()),
      fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${la}&longitude=${lo}&localityLanguage=en`).then(r => r.json()).catch(() => ({})),
    ]);
    const now = new Date(), idx = Math.max(0, f.hourly.time.findIndex(t => new Date(t) >= now) - 1);
    const w = { t: Date.now(), temp: f.current.temperature_2m, code: f.current.weather_code, wind: f.current.wind_speed_10m,
      hi: f.daily.temperature_2m_max[0], lo: f.daily.temperature_2m_min[0], rain: f.daily.precipitation_probability_max[0],
      hourly: f.hourly.temperature_2m.slice(idx, idx + 12), place: g.city || g.locality || '',
      days: f.daily.time.map((d, i) => [d, f.daily.temperature_2m_max[i], f.daily.temperature_2m_min[i], f.daily.precipitation_probability_max[i]]) };
    localStorage.setItem('jm.wx', JSON.stringify(w)); drawWx(w);
  } catch (e) { $('#wx').innerHTML = `<div class="sub">${e.code === 1 ? 'Location blocked — allow it in site settings, then tap.' : 'Weather unavailable. Tap to retry.'}</div>`; }
}
$('#wxTile').onclick = () => weather(true);
// Give the brain the phone's own weather so "how is the weather today" needs no web search or guessing where the user is.
ext.context.push(() => {
  let w = null; try { w = JSON.parse(localStorage.getItem('jm.wx')); } catch (e) {}
  if (!w || Date.now() - w.t > 3 * 3600e3) { if (geoOK) weather(); return 'The user\'s location is not known yet. For weather here, answer for the city they mention, or ask them to tap the weather tile on the home screen to allow location.'; }
  return `Weather where the user is (${w.place || 'current location'}), measured at ${new Date(w.t).toLocaleTimeString()}: now ${Math.round(w.temp)}°C, ${WMO(w.code)[0]}, wind ${Math.round(w.wind)} km/h.`
    + (w.days || [[ 'today', w.hi, w.lo, w.rain ]]).map(([d, hi, lo, r]) => ` ${d}: high ${Math.round(hi)}°, low ${Math.round(lo)}°, rain chance ${r ?? 0}%.`).join('')
    + ' Use this for weather here; search only for other places.';
});
let geoOK = false;   // only look up location by itself once the user has allowed it (no surprise prompts)
navigator.permissions?.query({ name: 'geolocation' }).then(p => { if ((geoOK = p.state === 'granted')) weather(); }).catch(() => {});
try { const c = JSON.parse(localStorage.getItem('jm.wx') || 'null'); if (c) drawWx(c); } catch (e) {}

// ── compass ─────────────────────────────────────────────────────────────────
let compassOn = false;
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function onOrient(e) {
  const hd = e.webkitCompassHeading ?? (e.absolute || e.type === 'deviceorientationabsolute' ? 360 - e.alpha : null);
  if (hd == null || Number.isNaN(hd)) return;
  $('#dial').style.transform = `rotate(${-hd}deg)`;
  $('#cmpTxt').textContent = `${Math.round(hd)}° ${DIRS[Math.round(hd / 45) % 8]}`;
}
$('#cmpTile').onclick = async () => {
  if (compassOn) return;
  try { if (DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch (e) {}
  compassOn = true; $('#cmpTxt').textContent = 'Turn slowly…';
  addEventListener('deviceorientationabsolute', onOrient); addEventListener('deviceorientation', onOrient);
  setTimeout(() => { if ($('#cmpTxt').textContent === 'Turn slowly…') $('#cmpTxt').textContent = 'No compass sensor found'; }, 4000);
};

// ── flashlight ──────────────────────────────────────────────────────────────
let torch = null;
async function flashlight(btn) {
  if (torch) { torch.getTracks().forEach(t => t.stop()); torch = null; btn.setAttribute('aria-pressed', false); return; }
  try {
    torch = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    const track = torch.getVideoTracks()[0];
    if (!track.getCapabilities?.().torch) throw new Error('This phone does not let the browser use the flashlight.');
    await track.applyConstraints({ advanced: [{ torch: true }] });
    btn.setAttribute('aria-pressed', true);
  } catch (e) { torch?.getTracks().forEach(t => t.stop()); torch = null; toast(e.name === 'NotAllowedError' ? 'Camera blocked — allow it to use the flashlight.' : e.message); }
}

// ── one-tap commands ────────────────────────────────────────────────────────
async function pickContact(type) {
  if (!('contacts' in navigator)) { prefill(type === 'call' ? 'Call ' : 'Send a WhatsApp message to '); return; }
  try { const [c] = await navigator.contacts.select(['name', 'tel']); if (c?.tel?.[0]) { tools.action({ type, number: c.tel[0] }); scrollTo({ top: $('#cards').offsetTop - 80, behavior: 'smooth' }); } } catch (e) {}
}
function prefill(text) { const t = $('#txt'); t.value = text; t.focus(); t.setSelectionRange(text.length, text.length); toast('Finish the sentence, then press enter'); }
const CMDS = [
  ['phone', 'Call', () => pickContact('call')],
  ['chat', 'WhatsApp', () => pickContact('whatsapp')],
  ['nav', 'Navigate', () => prefill('Navigate to ')],
  ['torch', 'Torch', flashlight],
  ['timer', 'Timer', () => prefill('Start a timer for ')],
  ['alarm', 'Alarm', () => prefill('Set an alarm for ')],
  ['news', 'News', () => ask('Top news headlines right now: my country first, then world. One panel per story with two lines each.', null, 'Latest news')],
  ['chart', 'Markets', () => ask('How are the markets today? Main stock index of my country, gold, and USD to my currency. Add a CHART of the index this week.', null, 'Markets')],
  ['play', 'YouTube', () => prefill('Play on YouTube: ')],
  ['food', 'Recipe', () => prefill('Give me a recipe for ')],
  ['calc', 'Calculate', () => prefill('Calculate ')],
  ['note', 'Notes', () => $('#memBtn').click()],
  ['sun', 'Weather', () => ask('Weather forecast for the next 3 days where I am, with a CHART of daily highs and lows.', null, 'Forecast')],
  ['globe', 'Translate', () => $('[data-c=tr]').click()],
  ['scan', 'Scan', () => $('[data-c=scan]').click()],
  ['pc', 'PC Jarvis', () => st.pc ? tools.action({ type: 'pc' }) : toast('Add your PC Jarvis address in ⚙ settings first')],
];
$('#cmds').innerHTML = CMDS.map(([ic, label], i) => `<button data-i="${i}"${ic === 'torch' ? ' aria-pressed="false"' : ''}><svg class="ico"><use href="#i-${ic}"/></svg>${esc(label)}</button>`).join('');
$('#cmds').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { blip(); CMDS[+b.dataset.i][2](b); } });
// Feature modules add their own buttons to the "Business & tools" grid.
export function addCmd(icon, label, fn) {
  const b = document.createElement('button');
  b.innerHTML = `<svg class="ico"><use href="#i-${icon}"/></svg>${esc(label)}`;
  b.onclick = () => { blip(); fn(b); };
  $('#cmds2').append(b);
}

// ── a soft UI blip ──────────────────────────────────────────────────────────
let actx;
function blip() {
  try {
    actx ||= new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.setValueAtTime(1100, actx.currentTime); o.frequency.exponentialRampToValueAtTime(1700, actx.currentTime + .06);
    g.gain.setValueAtTime(.04, actx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, actx.currentTime + .12);
    o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .13);
  } catch (e) {}
}
$('#reactor').addEventListener('click', blip); $('#chips').addEventListener('click', e => e.target.closest('button') && blip());

// ── moving background: hex grid, drifting particles, a slow scan line ──────
{
  const cv = $('#bg'), cx = cv.getContext('2d'); let W, H, hex, parts = [];
  const resize = () => {
    const d = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = W * d; cv.height = H * d; cx.setTransform(d, 0, 0, d, 0, 0);
    hex = new Path2D(); const r = 22, w = r * Math.sqrt(3);
    for (let y = 0, row = 0; y < H + r * 2; y += r * 1.5, row++) for (let x = row % 2 ? w / 2 : 0; x < W + w; x += w) {
      for (let k = 0; k < 6; k++) { const a = Math.PI / 3 * k + Math.PI / 6; k ? hex.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)) : hex.moveTo(x + r * Math.cos(a), y + r * Math.sin(a)); }
      hex.closePath();
    }
    parts = Array.from({ length: Math.round(W * H / 14000) }, () => ({ x: Math.random() * W, y: Math.random() * H, v: .1 + Math.random() * .35, r: .6 + Math.random() * 1.6 }));
  };
  resize(); addEventListener('resize', resize);
  let last = 0, scan = 0;
  const frame = t => {
    requestAnimationFrame(frame);
    if (document.hidden || t - last < 33) return; last = t;
    cx.clearRect(0, 0, W, H);
    const g = cx.createRadialGradient(W / 2, H * .2, 0, W / 2, H * .2, Math.max(W, H) * .8);
    g.addColorStop(0, 'rgba(79,240,255,.10)'); g.addColorStop(1, 'rgba(79,240,255,.015)');
    cx.strokeStyle = g; cx.lineWidth = 1; cx.stroke(hex);
    cx.fillStyle = 'rgba(79,240,255,.55)';
    for (const p of parts) { p.y -= p.v; if (p.y < -4) { p.y = H + 4; p.x = Math.random() * W; } cx.globalAlpha = .25 + .5 * Math.sin(t / 900 + p.x); cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 7); cx.fill(); }
    cx.globalAlpha = 1;
    scan = (scan + 1.2) % (H + 200);
    const sg = cx.createLinearGradient(0, scan - 120, 0, scan);
    sg.addColorStop(0, 'rgba(79,240,255,0)'); sg.addColorStop(1, 'rgba(79,240,255,.06)');
    cx.fillStyle = sg; cx.fillRect(0, scan - 120, W, 120);
  };
  if (reduce) { frame(0); } else requestAnimationFrame(frame);
}

// ── boot sequence (once per visit) ──────────────────────────────────────────
{
  const boot = $('#boot');
  if (reduce || sessionStorage.getItem('jm.booted')) boot.remove();
  else {
    sessionStorage.setItem('jm.booted', 1);
    const lines = ['J.A.R.V.I.S. MOBILE', 'INITIALISING SYSTEMS …', `MEMORY CORE · ${mem.length} RECORDS`, `REMINDERS · ${rems.filter(r => !r.done).length} PENDING`,
      st.key ? 'NEURAL LINK · ESTABLISHED' : 'NEURAL LINK · KEY REQUIRED', 'ALL SYSTEMS ONLINE'];
    let i = 0; const txt = $('#bootTxt');
    requestAnimationFrame(() => boot.querySelector('i').style.width = '100%');
    const step = setInterval(() => { txt.textContent += (i ? '\n' : '') + '> ' + lines[i++]; if (i === lines.length) { clearInterval(step); setTimeout(done, 350); } }, 190);
    const done = () => { clearInterval(step); boot.classList.add('off'); setTimeout(() => boot.remove(), 600); };
    boot.addEventListener('click', done);
  }
}
