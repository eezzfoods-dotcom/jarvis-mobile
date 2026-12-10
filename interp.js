// interp.js — Live interpreter: phone flat between two people; the top half faces the other person.
import { esc, st, toast, generate, overlay, LANGS, LITE_FIRST, errText } from './app.js';
import { addCmd } from './home.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const ov = overlay('interp', 'Interpreter');
const opts = sel => Object.entries(LANGS).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
const half = (side, rot) => `<div class="frame" data-side="${side}" style="flex:1;display:flex;flex-direction:column;gap:8px;padding:12px;${rot ? 'transform:rotate(180deg)' : ''}">
  <select aria-label="Language">${opts(side === 'me' ? st.lang : st.to)}</select>
  <div class="it" style="flex:1;overflow:auto;font-size:22px;line-height:1.35"></div>
  <button class="go" style="justify-content:center">🎤 Tap and speak</button></div>`;
ov.body.style.cssText = 'display:flex;flex-direction:column;gap:10px';
ov.body.innerHTML = half('them', true) + half('me', false);
const side = s => ov.body.querySelector(`[data-side=${s}]`);
let rec = null;

export async function translate(text, from, to) {
  const data = await generate({ contents: [{ role: 'user', parts: [{ text:
    `Translate from ${LANGS[from] || from} to ${LANGS[to] || to}. This is spoken conversation: keep it natural and short. Output only the translation.\n\n${text}` }] }] }, LITE_FIRST);
  return (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
}

function say(text, lang) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = lang;
  u.voice = speechSynthesis.getVoices().find(v => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase())) || null;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

async function turn(from) {
  const to = from === 'me' ? 'them' : 'me';
  const A = side(from), B = side(to), la = A.querySelector('select').value, lb = B.querySelector('select').value;
  if (rec) { rec.stop(); return; }
  if (!SR) { toast('Voice input needs Chrome on Android'); return; }
  if (!st.key) { toast('Add your Gemini key in ⚙ first'); return; }
  speechSynthesis.cancel();
  rec = new SR(); rec.lang = la; rec.interimResults = true;
  const btn = A.querySelector('button'); btn.textContent = '● Listening… tap to stop';
  let final = '';
  rec.onresult = e => { const r = e.results[e.results.length - 1]; A.querySelector('.it').textContent = r[0].transcript; if (r.isFinal) final = r[0].transcript; };
  rec.onerror = e => toast(e.error === 'not-allowed' ? 'Microphone blocked — allow it in site settings.' : 'Did not catch that.');
  rec.onend = async () => {
    rec = null; btn.textContent = '🎤 Tap and speak';
    if (!final) return;
    B.querySelector('.it').textContent = '…';
    try { const t = await translate(final, la, lb); B.querySelector('.it').textContent = t; say(t, lb); }
    catch (e) { B.querySelector('.it').textContent = errText(e); }
  };
  rec.start();
}
side('me').querySelector('button').onclick = () => turn('me');
side('them').querySelector('button').onclick = () => turn('them');
ov.onclose = () => { rec?.stop(); speechSynthesis.cancel(); };

addCmd('people', 'Interpreter', () => ov.open());
window.__interp = { translate, turn };
