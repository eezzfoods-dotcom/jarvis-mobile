// tv.js — Jarvis as a remote for the Google TV on the home Wi-Fi (Android app 2.6+). Pair once in ⚙, then
// "turn on the TV", "volume up", "open Netflix". The phone talks to the TV directly: no PC or Home Assistant.
import { NATIVE, onNative, ext, toast, $ } from './app.js';
import { checkTv, TV_KEYS, TV_APPS } from './tvrules.js';

const can = !!NATIVE?.tvSend;
let seq = 0;

// Ask the app and wait for its "tv" answer (a string).
function call(fn, ...args) {
  return new Promise(res => {
    const id = 'tv' + ++seq;
    const t = setTimeout(() => { onNative(id, undefined); res('the TV took too long to answer'); }, 25e3);
    onNative(id, (type, d) => { clearTimeout(t); onNative(id, undefined); res(String(d ?? '')); });
    NATIVE[fn](id, ...args);
  });
}

function showState() {
  const el = $('#tvState');
  if (!el) return;
  el.textContent = !can ? 'Needs the Jarvis Android app 2.6 or newer.' : NATIVE.tvHost() ? 'Paired with the TV at ' + NATIVE.tvHost() + '.' : 'Not paired yet. Phone and TV must be on the same Wi-Fi.';
}

async function pair() {
  if (!can) { toast('TV control needs the Jarvis Android app 2.6'); return; }
  toast('📺 Looking for your TV…');
  let list = [];
  try { list = JSON.parse(await call('tvFind')); } catch (e) {}
  let host = list[0]?.host;
  if (list.length > 1) {
    const pick = prompt('Which TV?\n' + list.map((t, i) => `${i + 1}. ${t.name} (${t.host})`).join('\n'), '1');
    host = list[Number(pick) - 1]?.host;
  }
  if (!host) host = (prompt("Couldn't find the TV by itself. Type its IP address (TV: Settings → Network & Internet → your Wi-Fi):", '') || '').trim();
  if (!host) return;
  toast('📺 Connecting…');
  const r = await call('tvPair', host);
  if (r !== 'ok') { toast('📺 ' + r); return; }
  const code = prompt('Type the 6-character code shown on the TV:', '');
  if (!code) return;
  const r2 = await call('tvCode', code.trim());
  toast(r2 === 'ok' ? '📺 TV paired. Try "Hey Jarvis, turn on the TV".' : '📺 ' + r2);
  showState();
}

async function tv(v) {
  if (!can) { toast('TV control needs the Jarvis Android app 2.6'); return; }
  if (!NATIVE.tvHost()) { toast('📺 Pair the TV first: ⚙ → Pair the TV'); return; }
  const c = checkTv(v);
  if (typeof c === 'string') { toast('📺 ' + c); return; }
  const r = await call('tvSend', JSON.stringify(c));
  toast('📺 ' + (r === 'ok' ? 'Done' : r));
}

if ($('#tvPair')) {
  $('#tvPair').onclick = pair;
  $('#tvForget').onclick = () => { if (can && confirm('Forget the paired TV?')) { NATIVE.tvForget(); showState(); } };
  $('#gear')?.addEventListener('click', showState);
  showState();
}

if (can) {
  ext.rules.push(`TVREMOTE {"power":"on"} or {"power":"off"} or {"key":"VOLUME_UP","times":3} or {"app":"netflix"} - control the user's Google TV (Toshiba 65") directly. One TVREMOTE line per action. keys: ${TV_KEYS.join(', ')}; "times" 1-10. apps: ${Object.keys(TV_APPS).join(', ')}. Use TVREMOTE lines (not HOME) for the TV. Say in a few words what you're doing.`);
  ext.lines.TVREMOTE = tv;
  ext.context.push(() => NATIVE.tvHost() ? 'The Google TV is paired, so TVREMOTE lines work.' : 'The Google TV is not paired yet: if asked to control it, say to pair it in ⚙ first.');
}
