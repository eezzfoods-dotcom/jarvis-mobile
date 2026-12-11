// interp.js — Live interpreter: phone flat between two people; the top half faces the other person.
import { esc, st, toast, generate, overlay, LANGS, LITE_FIRST, errText, save } from './app.js';
import { record, recording, stopRecording } from './hear.js';
import { addCmd } from './home.js';

const ov = overlay('interp', 'Interpreter');
const opts = sel => Object.entries(LANGS).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
const half = (side, rot) => `<div class="frame" data-side="${side}" style="flex:1;display:flex;flex-direction:column;gap:8px;padding:12px;${rot ? 'transform:rotate(180deg)' : ''}">
  <select aria-label="Language">${opts(side === 'me' ? st.lang : st.to)}</select>
  <div class="it" style="flex:1;overflow:auto;font-size:22px;line-height:1.35"></div>
  <button class="go" style="justify-content:center">🎤 Tap and speak — any language</button></div>`;
ov.body.style.cssText = 'display:flex;flex-direction:column;gap:10px';
ov.body.innerHTML = half('them', true) + half('me', false);
const side = s => ov.body.querySelector(`[data-side=${s}]`);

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

// Either person taps and speaks in any language. Gemini hears which language it is: my language goes to theirs,
// anything else is them, so it comes to mine and their side switches to the language they just used.
const base = c => (c || '').slice(0, 2).toLowerCase();
export function route(heardLang, mine, theirs) {
  return base(heardLang) === base(mine) ? { from: 'me', to: 'them', target: theirs } : { from: 'them', to: 'me', target: mine, theirs: heardLang };
}
export function parseOut(text) {
  const j = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
  return { heard: (j.heard || '').trim(), lang: (j.lang || '').trim(), name: (j.name || '').trim(), translation: (j.translation || '').trim() };
}

function setTheirs(code, name) {
  const sel = side('them').querySelector('select');
  if (base(sel.value) === base(code)) return;
  if (![...sel.options].some(o => o.value === code)) sel.add(new Option(name || code, code));
  sel.value = code; st.to = code; save();
  toast(`🌐 They speak ${name || LANGS[code] || code}`);
}

async function turn(tapped) {
  if (recording()) { stopRecording(); return; }
  if (!st.key) { toast('Add your Gemini key in ⚙ first'); return; }
  speechSynthesis.cancel();
  const mine = side('me').querySelector('select').value, theirs = side('them').querySelector('select').value;
  const btns = ov.body.querySelectorAll('.go'), label = '🎤 Tap and speak — any language';
  btns.forEach(b => b.textContent = '● Listening… tap to stop');
  let audio;
  try { audio = await record({ near: st.near !== false }); }
  catch (e) { toast('Microphone blocked — allow it in site settings.'); }
  btns.forEach(b => b.textContent = label);
  if (!audio) { if (audio === null) toast('Did not catch that.'); return; }
  side(tapped === 'me' ? 'them' : 'me').querySelector('.it').textContent = '…';
  try {
    const data = await generate({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: audio.type, data: audio.data } }, { text:
      `You are a live interpreter between two people. Person A speaks ${LANGS[mine] || mine} (${mine}). Person B speaks ${LANGS[theirs] || theirs} (${theirs}), but may switch to another language.
Listen to the audio. If it is in ${LANGS[mine] || mine}, translate it into ${LANGS[theirs] || theirs}. If it is in any other language, translate it into ${LANGS[mine] || mine}.
This is spoken conversation: keep it natural and short. Write every language in its own script.
Reply with only JSON: {"heard": "the words as spoken", "lang": "language code of the speech, like ta-IN or fr-FR", "name": "that language's English name", "translation": "the translation"}
If there is no clear speech, reply {"heard": ""}.` }] }] }, LITE_FIRST);
    const out = parseOut((data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(''));
    if (!out.heard || !out.translation) { side(tapped === 'me' ? 'them' : 'me').querySelector('.it').textContent = ''; toast('Did not catch that.'); return; }
    const r = route(out.lang, mine, theirs);
    if (r.theirs) setTheirs(LANGS[r.theirs] ? r.theirs : (Object.keys(LANGS).find(k => base(k) === base(r.theirs)) || r.theirs), out.name);
    side(r.from).querySelector('.it').textContent = out.heard;
    side(r.to).querySelector('.it').textContent = out.translation;
    say(out.translation, r.target === mine ? mine : side('them').querySelector('select').value);
  } catch (e) { side(tapped === 'me' ? 'them' : 'me').querySelector('.it').textContent = errText(e); }
}
side('me').querySelector('button').onclick = () => turn('me');
side('them').querySelector('button').onclick = () => turn('them');
ov.onclose = () => { stopRecording(); speechSynthesis.cancel(); };

addCmd('people', 'Interpreter', () => ov.open());
window.__interp = { translate, turn, route, parseOut };
