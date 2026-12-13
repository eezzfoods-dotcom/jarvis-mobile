// msgs.js — Android app only: new WhatsApp/SMS messages (read aloud by the app itself), asking about them,
// replying by voice, and the "find my phone" code word. The phone does the work; this is Jarvis's side.
import { $, esc, NATIVE, ext, card, addCard, onNative, st, save, toast } from './app.js';

if (NATIVE?.messages) {
  $('#appSet').hidden = false;
  const list = () => { try { return JSON.parse(NATIVE.messages()); } catch (e) { return []; } };

  ext.context.push(() => {
    if (!NATIVE.msgAccess()) return 'Jarvis cannot see the user\'s messages yet: if they ask, tell them to open ⚙ and tap "Allow Jarvis to see messages".';
    const m = list().slice(-15);
    return m.length ? 'Recent WhatsApp/SMS messages on the phone (newest last):\n' + m.map(x => `- ${new Date(x.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} [${x.app}] ${x.who}: ${x.text}`).join('\n') : 'No new messages since Jarvis started.';
  });
  ext.rules.push('To reply to one of those messages: first say the reply back and ask "Shall I send it?". Only when the user then says yes, add: ACTION {"type":"reply","to":"<sender name exactly as listed>","text":"<the reply>"}');

  onNative('msgs', () => {
    const m = list().at(-1); if (!m) return;
    addCard(card('', `<h2>✉ ${esc(m.who)} · ${esc(m.app)}</h2><p>${esc(m.text)}</p><small>Say “reply to ${esc(m.who.split(/[ :]/)[0])} …” to answer</small>`));
  });

  const fill = () => { $('#readMode').value = st.readMode || 'off'; $('#findCode').value = st.findCode || ''; $('#msgAccess').textContent = NATIVE.msgAccess() ? '✓ Jarvis can see messages' : 'Allow Jarvis to see messages'; };
  $('#gear').addEventListener('click', fill);
  $('#msgAccess').onclick = () => { NATIVE.openMsgAccess(); toast('Turn on JARVIS in the list. If Android says "Restricted setting", see the steps Claude gave you.'); };
  $('#testRing').onclick = () => { NATIVE.testRing(); toast('Ringing: open Jarvis again to stop it'); };
  $('#sheet').addEventListener('submit', () => {
    const code = $('#findCode').value.trim();
    if (code && code.length < 4) toast('The find-my-phone word needs at least 4 letters');
    Object.assign(st, { readMode: $('#readMode').value, findCode: code.length >= 4 ? code : '' }); save();
    NATIVE.setPrefs(st.readMode, st.findCode);
  });
  if (!st.quiet1) { st.readMode = 'off'; st.quiet1 = 1; save(); }   // user asked: no voice for new messages, only the card on screen
  NATIVE.setPrefs(st.readMode || 'off', st.findCode || '');
}
