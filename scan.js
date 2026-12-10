// scan.js — Scan mode: live camera with HUD labels on what Jarvis sees. Tap a label, or "Ask about this", for more.
import { $, esc, st, generate, LITE_FIRST, shrink, photoChoices, ask, toast, errText } from './app.js';

const EVERY_MS = 10000;   // one look every 10 s: each look is a Gemini request from the daily allowance
let stream = null, timer = null, busy = false, lastFrame = null, items = [];
const video = $('#scan video'), svg = $('#scan svg'), msg = $('#scanMsg');

const PROMPT = `Identify up to 6 distinct, notable things in this camera frame: objects, products and brands, text, plants, animals, food, landmarks.
For people say only "person" — never guess who someone is.
Return JSON: [{"label":"short name","detail":"one useful fact, under 12 words","box":[ymin,xmin,ymax,xmax]}] with box values 0-1000.`;

export async function start() {
  if (!st.key) { toast('Add your Gemini key in ⚙ first'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
  } catch (e) { toast('Camera blocked — allow it in site settings.'); return; }
  video.srcObject = stream; await video.play().catch(() => {});
  $('#scan').classList.add('on'); svg.innerHTML = ''; items = []; msg.textContent = 'Scanning…';
  look(); timer = setInterval(look, EVERY_MS);
}

export function stop() {
  clearInterval(timer); timer = null;
  stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null;
  $('#scan').classList.remove('on');
}

async function look() {
  if (busy || !stream || document.hidden || !video.videoWidth) return;
  busy = true;
  try {
    const frame = await shrink(video, 768);
    const data = await generate({ contents: [{ role: 'user', parts: [{ text: PROMPT }, { inline_data: { mime_type: frame.type, data: frame.data } }] }],
      generationConfig: { responseMimeType: 'application/json' } }, LITE_FIRST);
    if (!stream) return;
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    items = clean(JSON.parse(text)); lastFrame = frame;
    msg.textContent = items.length ? 'Tap a label to ask about it' : 'Nothing notable yet — point at something';
    draw();
  } catch (e) { msg.textContent = e instanceof SyntaxError ? 'Scanning…' : errText(e); }
  finally { busy = false; }
}

// Model output is untrusted: keep only well-formed items, clamp the boxes.
export function clean(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 6).filter(i => i && i.label && Array.isArray(i.box) && i.box.length === 4 && i.box.every(Number.isFinite))
    .map(i => ({ label: String(i.label).slice(0, 40), detail: String(i.detail || '').slice(0, 90), box: i.box.map(v => Math.min(1000, Math.max(0, v))) }));
}

function draw() {
  // The video fills the screen with object-fit: cover, so map frame coordinates through the same crop.
  const W = svg.clientWidth, H = svg.clientHeight, vw = video.videoWidth, vh = video.videoHeight;
  const k = Math.max(W / vw, H / vh), ox = (W - vw * k) / 2, oy = (H - vh * k) / 2;
  const X = v => ox + v / 1000 * vw * k, Y = v => oy + v / 1000 * vh * k;
  svg.innerHTML = items.map((it, n) => {
    const [y0, x0, y1, x1] = it.box, x = X(x0), y = Y(y0), w = X(x1) - x, h = Y(y1) - y;
    const ty = y > 52 ? y - 8 : y + h + 22, tx = Math.min(Math.max(8, x), W - 200);
    return `<g class="tag" data-n="${n}">
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#5ff3ff" stroke-width="2" rx="6"/>
      <path d="M${x} ${y + 14}V${y}H${x + 14}M${x + w - 14} ${y + h}H${x + w}V${y + h - 14}" stroke="#ffb347" stroke-width="4" fill="none"/>
      <rect x="${tx - 4}" y="${ty - 34}" width="${Math.min(260, 10 + 8 * Math.max(it.label.length, it.detail.length * .78))}" height="44" rx="8" fill="#02070dd9"/>
      <text x="${tx + 4}" y="${ty - 16}" fill="#5ff3ff" font-size="15" font-family="Rajdhani,sans-serif" font-weight="700">${esc(it.label)}</text>
      <text x="${tx + 4}" y="${ty}" fill="#d8f6ff" font-size="11">${esc(it.detail.slice(0, 34))}</text></g>`;
  }).join('');
}

svg.addEventListener('click', e => {
  const g = e.target.closest('.tag'); if (!g || !lastFrame) return;
  const it = items[+g.dataset.n]; stop();
  ask(`Tell me more about the ${it.label} in this picture: what it is, useful facts, and what I can do with it.`, lastFrame, '🎯 ' + it.label);
});
$('#scanAsk').onclick = async () => { const f = video.videoWidth ? await shrink(video) : lastFrame; stop(); if (f) photoChoices(f); };
$('#scanClose').onclick = stop;
addEventListener('resize', () => items.length && draw());
