// pilot.js — Pilot mode (Android app 2.9+), like OpenUltron's: "Pilot, open YouTube and play Ilaiyaraaja songs".
// The phone app reads the buttons on screen by name and taps, types and scrolls for you. A panel on top shows each
// step with a Stop button; sending, posting, buying or deleting waits for your Yes; banking and payment apps are off limits.
import { NATIVE, onNative, ext, toast, speak, card, addCard, esc, $, tools } from './app.js';

const can = !!NATIVE?.pilot;
let seq = 0;

function state() {
  const el = $('#pilotState');
  if (!el) return;
  const s = can ? NATIVE.pilotState() : 'none';
  el.textContent = s === 'none' ? 'Needs the Jarvis Android app 2.9 or newer.' : s === 'off'
    ? 'Off. Tap the button, then Installed apps → JARVIS Pilot → On. It turns itself off after each task (and after 10 min unused) so GPay keeps working.'
    : 'On. Say "Pilot, …". It turns itself off after the task so GPay keeps working.';
}

export function pilot(v) {
  const goal = String(v?.goal ?? v ?? '').trim();
  if (!goal) return;
  if (!can) { toast('Pilot needs the Jarvis Android app 2.9'); return; }
  if (NATIVE.pilotState() === 'off') { toast('Pilot is off (it turns itself off so GPay works). Switch on JARVIS Pilot, then ask again.'); NATIVE.pilotSettings(); return; }
  const id = 'pilot' + ++seq, el = card('act', `<h2>🧭 Pilot</h2><p><b>${esc(goal)}</b></p><ol></ol>`, true);
  addCard(el);
  onNative(id, (type, d) => {
    const [kind, ...rest] = String(d ?? '').split('|'), text = rest.join('|');
    if (kind === 'step') { el.querySelector('ol').insertAdjacentHTML('beforeend', `<li>${esc(text)}</li>`); return; }
    el.querySelector('p').insertAdjacentHTML('afterend', `<p>${kind === 'done' ? '✅' : kind === 'ask' ? '❓' : '⏹️'} ${esc(text)}</p>`);
    speak(text);
    onNative(id, undefined);
  });
  NATIVE.pilot(id, goal);
}

if ($('#pilotOn')) {
  $('#pilotOn').onclick = () => can ? NATIVE.pilotSettings() : toast('Pilot needs the Jarvis Android app 2.9');
  $('#gear')?.addEventListener('click', state);
  document.addEventListener('visibilitychange', state);
  state();
}

if (can) {
  ext.rules.push('PILOT {"goal":"<what to do, in his words>"} - use the phone FOR the user inside other apps: open an app, search, scroll, play, like, type a message for him to check. ' +
    'Only when he asks you to do it on the phone ("pilot", "open YouTube and play…", "scroll down in Instagram"). Never for payments, banking, passwords or codes. ' +
    'Pilot shows each step, asks before sending or posting, and he can press Stop. Say in a few words that you are starting.');
  ext.lines.PILOT = pilot;
  // The model sometimes still writes an ACTION whatsapp/sms line: with Pilot on, send it through Pilot instead of a confirm card.
  const action = tools.action;
  tools.action = a => {
    const who = String(a?.name || a?.to || a?.number || '').trim(), text = String(a?.text || '').trim();
    if (!['whatsapp', 'sms'].includes(a?.type) || !text || !who || NATIVE.pilotState() === 'off') return action(a);
    pilot(`Send ${a.type === 'sms' ? 'SMS' : 'WhatsApp'} to ${who}: ${text}`);
    return 'sending with Pilot';
  };
  ext.context.push(() => NATIVE.pilotState() === 'off' ? 'Pilot is off (it turns itself off after each task so GPay works). If he asks you to do something on the phone or send a WhatsApp, still write the PILOT line: the app opens the switch for him.'
    : 'Pilot is ON. To send a WhatsApp or SMS message, or do anything inside an app, use a PILOT line (not an ACTION link or a confirm card). ' +
      'Put the contact name and his exact words in the goal, e.g. PILOT {"goal":"Send WhatsApp to Siva: reaching in 10 mins"}.');
}
