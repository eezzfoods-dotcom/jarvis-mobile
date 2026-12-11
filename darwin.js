// darwin.js — Android app only: break timings from the user's own Darwinbox attendance page.
// The app logs in on Darwinbox's page (Jarvis never sees the password) and rereads the chosen page out of sight;
// Gemini turns the page text into break times, so it doesn't matter how Darwinbox lays the page out.
import { $, esc, NATIVE, ext, st, save, toast, generate, overlay, store, today, LITE_FIRST, errText, onNative } from './app.js';
import { addCmd } from './home.js';

const EVERY_MS = 10 * 60e3;
const hm = m => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;
const mins = t => { const [h, m] = (t || '').split(':').map(Number); return h * 60 + m; };

// One day's total, counting an open break up to now when the day is today.
export function total(day, now = new Date()) {
  return (day.breaks || []).reduce((s, b) => {
    const end = b.end ? mins(b.end) : day.date === today() ? now.getHours() * 60 + now.getMinutes() : mins(b.start);
    return s + Math.max(0, end - mins(b.start));
  }, 0);
}

export function parseBreaks(text) {
  const j = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
  if (j.error) throw new Error(j.error);
  const ok = t => /^\d{1,2}:\d{2}$/.test(t || '');
  return (j.days || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d.date)).map(d => ({
    date: d.date, in: ok(d.in) ? d.in : null, out: ok(d.out) ? d.out : null,
    breaks: (d.breaks || []).filter(b => ok(b.start)).map(b => ({ start: b.start, end: ok(b.end) ? b.end : null })) }));
}

// Newer reads replace a day; keep about a month.
export function merge(old, days) {
  const by = Object.fromEntries(old.map(d => [d.date, d]));
  for (const d of days) by[d.date] = d;
  return Object.values(by).sort((a, b) => a.date.localeCompare(b.date)).slice(-31);
}

if (NATIVE?.darwinRead) {
  const ov = overlay('breaks', 'Break timings');
  let data = store.get('jm.breaks', { t: 0, days: [], note: '' }), busy = false;

  const draw = () => {
    const rows = [...data.days].reverse().map(d => {
      const open = d.date === today() && d.breaks.some(b => !b.end);
      return `<tr><td>${esc(d.date)}${d.in ? `<br><small>${esc(d.in)}–${esc(d.out || '…')}</small>` : ''}</td>
        <td>${d.breaks.map(b => `${esc(b.start)}–${b.end ? esc(b.end) : '<b>now</b>'}`).join('<br>') || '—'}</td>
        <td>${hm(total(d))}${open ? ' <b>· on break</b>' : ''}</td></tr>`;
    }).join('');
    ov.body.innerHTML = `<p><small>${data.t ? 'Checked ' + new Date(data.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not checked yet'}${data.note ? ' · ' + esc(data.note) : ''}</small></p>
      ${rows ? `<table><tr><th>Day</th><th>Breaks</th><th>Total</th></tr>${rows}</table>` : '<p>No break times yet.</p>'}
      <button class="go" id="dbNow">↻ Check Darwinbox now</button> <button class="go" id="dbSetup">Log in / choose page</button>`;
    $('#dbNow').onclick = () => check(true);
    $('#dbSetup').onclick = setup;
  };

  const read = () => new Promise(done => {
    const id = 'db' + Date.now(), quit = setTimeout(() => done(''), 40000);
    onNative(id, (type, text) => { clearTimeout(quit); done(text || ''); });
    NATIVE.darwinRead(id);
  });

  async function use(text, loud) {
    if (text === '__NOURL__') { data.note = 'Set up Darwinbox in ⚙ first'; if (loud) setup(); return; }
    if (text === '__LOGIN__') { data.note = 'Darwinbox logged you out: tap "Log in / choose page"'; if (loud) toast(data.note); return; }
    if (!text.trim()) { data.note = 'Darwinbox did not answer'; return; }
    const res = await generate({ contents: [{ role: 'user', parts: [{ text:
`Below is the text of the user's own Darwinbox attendance page. Today is ${today()}.
Find each day's break timings (break start and end), plus clock-in and clock-out if shown. Use 24-hour HH:MM. A break with no end yet: "end": null.
Reply with only JSON: {"days":[{"date":"YYYY-MM-DD","in":"HH:MM or null","out":"HH:MM or null","breaks":[{"start":"HH:MM","end":"HH:MM or null"}]}]}
If the page shows no attendance at all, reply {"error":"this page has no attendance or break times"}.

${text}` }] }] }, LITE_FIRST);
    const days = parseBreaks((res.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join(''));
    data = { t: Date.now(), days: merge(data.days, days), note: days.length ? '' : 'No break times on that page' };
  }

  async function check(loud) {
    if (busy || !st.dbDomain) return;
    busy = true; if (loud) toast('Checking Darwinbox…');
    try { await use(await read(), loud); }
    catch (e) { data.note = errText(e); if (loud) toast(data.note); }
    busy = false; store.set('jm.breaks', data); draw();
  }

  function setup() {
    const d = ($('#dbDomain').value || st.dbDomain || '').trim();
    if (!d) { $('#gear').click(); toast('Type your company\'s Darwinbox address first, e.g. acme.darwinbox.in'); return; }
    if (!NATIVE.darwinOpen(d)) toast('That is not a Darwinbox address. It looks like yourcompany.darwinbox.in');
  }
  // The page the user just picked: read it straight away.
  onNative('darwin', async (type, text) => { ov.open(); busy = true; toast('Reading break times…');
    try { await use(text, true); } catch (e) { data.note = errText(e); } busy = false; store.set('jm.breaks', data); draw(); });

  ext.context.push(() => {
    if (!st.dbDomain) return '';
    const last = data.days.slice(-7);
    if (!last.length) return 'Darwinbox break timings: none read yet. If asked, say to open the Breaks panel and tap "Check Darwinbox now".';
    return `The user's break timings from their Darwinbox attendance (checked ${new Date(data.t).toLocaleString()}):\n` + last.map(d =>
      `- ${d.date}${d.in ? ` (in ${d.in}, out ${d.out || 'not yet'})` : ''}: ${d.breaks.map(b => `${b.start}–${b.end || 'still on break'}`).join(', ') || 'no breaks'}; total ${hm(total(d))}`).join('\n');
  });

  // Settings: company address, log in, forget.
  $('#appSet').insertAdjacentHTML('beforeend', `<label for="dbDomain">Darwinbox address (for break timings)</label>
    <input id="dbDomain" autocomplete="off" placeholder="yourcompany.darwinbox.in">
    <button type="button" id="dbLogin">Log in to Darwinbox and choose the page</button> <button type="button" id="dbForget">Disconnect Darwinbox</button>`);
  $('#gear').addEventListener('click', () => { $('#dbDomain').value = st.dbDomain || ''; });
  $('#dbLogin').onclick = () => { st.dbDomain = $('#dbDomain').value.trim(); save(); setup(); };
  $('#dbForget').onclick = () => { NATIVE.darwinForget(); st.dbDomain = ''; save(); data = { t: 0, days: [], note: '' }; store.set('jm.breaks', data); $('#dbDomain').value = ''; toast('Darwinbox disconnected'); };
  $('#sheet').addEventListener('submit', () => { st.dbDomain = $('#dbDomain').value.trim(); save(); });

  ov.onopen = () => { draw(); if (Date.now() - data.t > 60e3) check(false); };
  addCmd('timer', 'Breaks', () => ov.open());
  // "Live": refresh every 10 minutes while Jarvis is open.
  setInterval(() => { if (!document.hidden && Date.now() - data.t >= EVERY_MS) check(false); }, 60e3);
  if (st.dbDomain && Date.now() - data.t >= EVERY_MS) setTimeout(() => check(false), 5000);
}
window.__darwin = { total, parseBreaks, merge };
