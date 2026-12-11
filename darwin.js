// darwin.js — Android app only: everything on the user's own Darwinbox pages (attendance and breaks, Vibe posts,
// leave, holidays, approvals…). The app logs in on Darwinbox's page (Jarvis never sees the password) and rereads
// the pages the user added, out of sight. Gemini reads each page's text, so Darwinbox's layout doesn't matter.
import { $, esc, NATIVE, ext, st, save, toast, generate, overlay, store, today, LITE_FIRST, errText, onNative, card, addCard, ask } from './app.js';
import { addCmd } from './home.js';

const EVERY_MS = 10 * 60e3;
const hm = m => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;
const mins = t => { const [h, m] = (t || '').split(':').map(Number); return h * 60 + m; };
// Page text without "15h ago"-style times (they change every hour and would make every page look new), squeezed and capped,
// so a page costs a few thousand tokens, not twenty thousand.
export const squeeze = t => (t || '').replace(/\b\d+\s*(?:s|secs?|m|mins?|h|hrs?|hours?|d|days?|w|weeks?|mo|months?|y|years?)\s+ago\b|\bjust now\b/gi, '')
  .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().replace(/^([\s\S]{2000})[\s\S]+([\s\S]{6000})$/, '$1\n…\n$2');
const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };

// One day's break total, counting an open break up to now when the day is today.
// Darwinbox's attendance list gives a day's "Break Duration" (breakMin) rather than each break's start and end.
export function total(day, now = new Date()) {
  if (!(day.breaks || []).length) return day.breakMin ?? null;   // null: Darwinbox shows no break figure for that day (not the same as 0)
  return day.breaks.reduce((s, b) => {
    const end = b.end ? mins(b.end) : day.date === today() ? now.getHours() * 60 + now.getMinutes() : mins(b.start);
    return s + Math.max(0, end - mins(b.start));
  }, 0);
}

// "00:45", "0:45:10", "1h 5m", "45 min" → minutes; blank or unreadable → null (unknown, never 0).
export function duration(v) {
  const s = String(v ?? '').trim(); let m;
  if ((m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s))) return +m[1] * 60 + +m[2] + Math.round((+m[3] || 0) / 60);
  if ((m = /^(?:(\d+)\s*h(?:rs?|ours?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/i.exec(s)) && (m[1] || m[2])) return (+m[1] || 0) * 60 + (+m[2] || 0);
  return null;
}

// Darwinbox's attendance list view, read exactly (no AI): Date | Attendance | Request Status | Time In | Time Out |
// Break Duration | Final Work Duration | Total Work Duration | Overtime. Empty cells simply have no time, so a row's
// times come in that order: 1 = in only, 2 = in and out, 5 or more = in, out, break, final, total.
export function parseAttendance(text, upto = today()) {
  // The full table has a "Break Duration" header; the phone layout may drop headers but still has dated rows with times.
  if (!/Break Duration/i.test(text || '') && !/\b\d{2}\/\d{2}\/\d{4}\b[\s\S]{0,80}?\b\d{1,2}:\d{2}:\d{2}\b/.test(text || '')) return [];
  const parts = text.split(/\b(\d{2}\/\d{2}\/\d{4})\b/), days = [], hhmm = t => t ? t.replace(/:\d{2}$/, '').padStart(5, '0') : null;
  for (let i = 1; i < parts.length; i += 2) {
    const [dd, mm, yy] = parts[i].split('/'), date = `${yy}-${mm}-${dd}`;
    if (date > upto) continue;
    const t = parts[i + 1].match(/\b\d{1,2}:\d{2}:\d{2}\b/g) || [];
    const full = t.length >= 5;
    days.push({ date, status: (parts[i + 1].match(/Present|Absent|Weekly Off|Holiday|Half ?Day|Unpaid Leave|Leave/i) || [''])[0],
      in: hhmm(t[0]), out: hhmm(t.length > 1 ? t[1] : null), break: full ? t[2] : null, breakMin: full ? duration(t[2]) : null,
      worked: full ? t[3] : null, breaks: [] });
  }
  return days;
}

export function parsePage(text) {
  const j = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
  const ok = t => /^\d{1,2}:\d{2}$/.test(t || '');
  return {
    title: String(j.title || 'Darwinbox').slice(0, 60), summary: String(j.summary || ''), me: String(j.me || '').trim().slice(0, 60),
    items: (Array.isArray(j.items) ? j.items : []).map(String).filter(Boolean).slice(0, 20),
    days: (j.days || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date <= today()).map(d => ({   // the list also has days still to come
      date: d.date, in: ok(d.in) ? d.in : null, out: ok(d.out) ? d.out : null, breakMin: duration(d.break),
      breaks: (d.breaks || []).filter(b => ok(b.start)).map(b => ({ start: b.start, end: ok(b.end) ? b.end : null })) })),
  };
}

// Newer reads replace a day; keep about a month.
export function merge(old, days) {
  const by = Object.fromEntries(old.map(d => [d.date, d]));
  for (const d of days) by[d.date] = d;
  return Object.values(by).sort((a, b) => a.date.localeCompare(b.date)).slice(-31);
}

// Which of the links found on the user's Darwinbox to read: useful pages first, never anything that acts
// (logout, approve, delete…). shortcut: menus drawn without real links aren't found; then only the given page is read.
const RISKY = /log ?out|sign ?out|delete|remove|approve|reject|withdraw|cancel|revoke|download|export|print|apply|submit|javascript:/i;
const USEFUL = /attendance|leave|holiday|vibe|post|announce|payslip|salary|pay|approval|request|task|timesheet|shift|calendar|profile|notification|inbox|policy|reimburse|expense|goal|feedback|event|birthday/i;
export function pick(links, root, max = 12) {
  const seen = new Set([root.replace(/\/$/, '')]), out = [];
  for (const [href, label] of links || []) {
    const key = href.replace(/\/$/, '');
    if (seen.has(key) || RISKY.test(href + ' ' + label)) continue;
    let where = href; try { const x = new URL(href); where = x.pathname + x.search + x.hash; } catch (e) {}   // not the host: "darwINBOX"
    seen.add(key); out.push({ href, where: where + ' ' + label, score: USEFUL.test(where + ' ' + label) ? 1 : 0 });
  }
  const first = /attendance|break|timesheet|clock|punch/i;   // breaks matter most: read them first
  const good = out.filter(l => l.score).sort((a, b) => first.test(b.where) - first.test(a.where));
  return (good.length ? good : out.slice(0, 8)).slice(0, max).map(l => l.href);
}
// Native hands back "__LOGIN__", "__NOURL__", or JSON {text, links}.
export function unpack(raw) {
  if (!raw || raw === '__LOGIN__' || raw === '__NOURL__') return { flag: raw || 'empty', text: '', links: [] };
  try { const j = JSON.parse(raw); return { text: j.text || '', links: j.links || [] }; } catch (e) { return { text: raw, links: [] }; }
}

// What's on the page now that wasn't last time (nothing on a page's first read, so adding a page doesn't flood).
export const fresh = (before, now) => before ? now.filter(i => !before.includes(i)) : [];

if (NATIVE?.darwinRead) {
  const ov = overlay('darwin', 'Darwinbox');
  const old = store.get('jm.breaks', null);   // 1.7 kept only break times
  let done = 0, todo = 0;   // progress of the read in progress
  let data = store.get('jm.darwin', { pages: {}, days: old?.days || [], t: 0, note: '' }), busy = false;
  if (data.v !== 4) data = { ...data, pages: {}, days: [], v: 4 };   // re-read everything with the exact attendance reader   // pages read before "only what's about me" get read again
  const urls = () => { try { return JSON.parse(NATIVE.darwinPages()); } catch (e) { return []; } };
  const keep = () => store.set('jm.darwin', data);

  const draw = () => {
    const pages = Object.entries(data.pages).filter(([, p]) => p.summary || p.items.length);
    const days = [...data.days].reverse().slice(0, 14).map(d => {
      const open = d.date === today() && d.breaks.some(b => !b.end);
      return `<tr><td>${esc(d.date)}${d.in ? `<br><small>${esc(d.in)}–${esc(d.out || '…')}</small>` : ''}</td>
        <td>${d.breaks.map(b => `${esc(b.start)}–${b.end ? esc(b.end) : '<b>now</b>'}`).join('<br>') || '—'}</td>
        <td>${d.break ? esc(d.break) : total(d) == null ? '<small>not shown yet</small>' : hm(total(d))}${open ? ' <b>· on break</b>' : ''}</td></tr>`;
    }).join('');
    ov.body.innerHTML = `<p><small>${busy ? `Reading your Darwinbox… ${done} of ${todo} pages` : data.t ? 'Checked ' + new Date(data.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not checked yet'}${data.note ? ' · ' + esc(data.note) : ''}</small></p>
      ${days ? `<h3>Breaks</h3><table><tr><th>Day</th><th>Breaks</th><th>Total</th></tr>${days}</table>` : ''}
      ${pages.map(([u, p]) => `<div class="frame" style="padding:10px;margin:8px 0"><h3>${esc(p.title)}</h3>
        ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}${p.raw ? `<details><summary><small>What Jarvis read</small></summary><pre style="white-space:pre-wrap;font-size:11px;max-height:50vh;overflow:auto">${esc(p.raw)}</pre></details>` : ''}${p.items.length ? `<ul>${p.items.slice(0, 10).map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}</div>`).join('')
        || '<p>Nothing read yet.</p>'}
      <button class="go" id="dbNow">↻ Check now</button> <button class="go" id="dbSetup">Log in again</button>`;
    $('#dbNow').onclick = () => check(true);
    $('#dbSetup').onclick = setup;
  };

  const read = url => new Promise(done => {
    const id = 'db' + Date.now(), quit = setTimeout(() => done(''), 40000);
    onNative(id, (type, text) => { clearTimeout(quit); done(text || ''); });
    NATIVE.darwinRead(id, url);
  });

  // Returns false when Darwinbox has logged the user out (no point reading the other pages).
  async function use(url, text) {
    const table = parseAttendance(text);
    text = squeeze(text);
    if (!text) return;
    const prev = data.pages[url], h = hash(text);
    if (table.length) {   // the attendance list: exact, free, no AI — always re-read, never skipped
      data.days = merge(data.days, table);
      const line = d => `${d.date}${d.status ? ' ' + d.status : ''}: in ${d.in || '—'}, out ${d.out || '—'}, break ${d.break || 'not shown yet'}${d.worked ? ', worked ' + d.worked : ''}`;
      const last = table.filter(d => d.in || d.status).slice(-7).reverse();
      const cols = /Break Duration/i.test(text) ? 'full table' : 'table without a Break Duration column';
      data.pages[url] = { title: 'Attendance', summary: (last[0] ? 'Latest: ' + line(last[0]) : '') + ` · read exactly (${cols}, ${table.length} days)`, items: last.map(line), days: table, hash: h, t: Date.now(), raw: text };
      return;
    }
    if (prev && prev.hash === h) { prev.raw = text; return; }   // unchanged page: no AI call
    const res = await generate({ contents: [{ role: 'user', parts: [{ text:
`Below is the text of a page from the user's own Darwinbox (their company's HR app). Today is ${today()}.
${data.me ? `The user is ${data.me}.` : 'The user is the logged-in employee (their name is usually on the profile card or menu).'}
Keep ONLY what is about the user or needs them: their own attendance, breaks, leave, payslip, tasks, approvals or requests waiting for them,
posts that mention or are addressed to them, and company announcements that change their day (holidays, office closures, deadlines).
Leave out everything about other people, such as other people's birthdays, work anniversaries, welcomes and general posts.
Reply with only JSON:
{"me": "the logged-in user's full name if the page shows it, else empty",
 "title": "short name of this page, e.g. Attendance, Leave, Holidays, Approvals, Payslip, Vibe",
 "summary": "one or two sentences on what matters to the user here; empty if nothing on the page is about them",
 "items": ["each separate thing about the user, one short line each, newest first, at most 20; [] if nothing"],
 "days": [only if the page shows the user's attendance, one entry per day: {"date":"YYYY-MM-DD","in":"HH:MM or null","out":"HH:MM or null","break":"that day's total break duration as shown (Break Duration column), e.g. 00:45, or null","breaks":[{"start":"HH:MM","end":"HH:MM or null if still on break"}] or [] if only the duration is shown}]}
Dates on Darwinbox are written DD/MM/YYYY. Leave out days after today. If a day's Break Duration cell is empty, use "break": null (never "00:00"). If a day has no Break Duration but shows both Total Work Duration and Final Work Duration, its break is Total minus Final.
Use 24-hour times. Write items the same way each time so they can be compared.

${text}` }] }] }, LITE_FIRST);
    const p = parsePage((res.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join(''));
    const nw = fresh(prev?.items, p.items);
    if (p.me && !data.me) data.me = p.me;
    data.pages[url] = { ...p, hash: h, t: Date.now(), raw: text };   // raw: shown under "What Jarvis read", stays on the phone
    if (p.days.length) data.days = merge(data.days, p.days);
    if (nw.length) {
      addCard(card('', `<h2>🆕 Darwinbox · ${esc(p.title)}</h2><ul>${nw.slice(0, 8).map(i => `<li>${esc(i)}</li>`).join('')}</ul>`));
      toast(`🆕 Darwinbox ${p.title}: ${nw[0]}`);
    }
  }

  // True when Darwinbox was actually read.
  async function check(loud) {
    if (busy || !st.dbDomain) return false;
    const root = urls()[0];
    if (!root) { if (loud) setup(); return false; }
    busy = true; data.note = ''; if (loud) toast('Reading your Darwinbox…');
    try {
      const home = unpack(await read(root));
      if (home.flag === '__LOGIN__') data.note = 'Darwinbox logged you out: tap "Log in again"';
      else {
        const list = pick(home.links, root);
        todo = list.length + 1; done = 1;
        try { await use(root, home.text); } catch (e) { data.note = errText(e); }
        draw();
        for (const u of list) {
          const pg = unpack(await read(u));
          if (pg.flag === '__LOGIN__') { data.note = 'Darwinbox logged you out: tap "Log in again"'; break; }
          try { await use(u, pg.text); } catch (e) { data.note = errText(e); }   // one page failing must not stop the rest
          done++; draw();
        }
        data.t = Date.now();
      }
      if (data.note && loud) toast(data.note);
    } catch (e) { data.note = errText(e); if (loud) toast(data.note); }
    busy = false; keep(); draw();
    return !/logged you out/.test(data.note) && !!data.t;   // something was read, even if a page failed
  }

  function setup() {
    const d = ($('#dbDomain').value || st.dbDomain || '').trim();
    if (!d) { $('#gear').click(); toast('Paste your Darwinbox link first, e.g. https://esds.darwinbox.in/…'); return; }
    if (!NATIVE.darwinOpen(d)) toast('That is not a Darwinbox link. It looks like https://yourcompany.darwinbox.in/…');
  }
  // Logged in: read everything straight away.
  onNative('darwin', () => { ov.open(); data.t = 0; check(true); });

  ext.context.push(() => {
    if (!st.dbDomain) return 'Darwinbox (the user\'s company HR app) is not connected yet. If they ask about it (breaks, attendance, leave, Vibe posts…), tell them how: open ⚙, paste their Darwinbox link, tap "Log in to Darwinbox", log in, then tap "Done".';
    const pages = Object.values(data.pages);
    const last = data.days.slice(-7);
    if (!pages.length && !last.length) return 'Darwinbox: nothing read yet. If asked, say to open the Darwinbox panel and add pages.';
    return `From the user's own Darwinbox (company HR app), checked ${new Date(data.t).toLocaleString()}:\n`
      + pages.map(p => `## ${p.title}\n${p.summary}\n${p.items.map(i => '- ' + i).join('\n')}`).join('\n')
      + (last.length ? '\n## Break timings\n' + last.map(d => `- ${d.date}${d.in ? ` (in ${d.in}, out ${d.out || 'not yet'})` : ''}: ${d.breaks.map(b => `${b.start}–${b.end || 'still on break'}`).join(', ') || (d.breakMin ? 'times not shown' : 'no breaks')}; ${total(d) == null ? 'Darwinbox shows no break duration for this day yet (do not say 0; say it is not shown yet)' : 'total break ' + (d.break ? d.break + ' (h:mm:ss)' : hm(total(d)))}`).join('\n') : '');
  });

  // Asked about Darwinbox when its information is missing or old: check it now, then answer again.
  ext.rules.push('If Darwinbox is connected and the user asks about Darwinbox information that is missing above or was checked more than 15 minutes ago, say you are checking Darwinbox now, and add the line: DARWIN check');
  let autoAt = 0;
  ext.lines.DARWIN = () => {
    if (!st.dbDomain || busy || Date.now() - autoAt < 120e3) return;   // once per 2 minutes, so it can't loop
    autoAt = Date.now();
    check(true).then(read => { if (read) ask('Darwinbox was just checked. Answer my last question from it.', null, '🔄 Darwinbox checked'); });
  };

  // Settings: company address, log in, forget.
  $('#appSet').insertAdjacentHTML('beforeend', `<label for="dbDomain">Darwinbox link (paste any link from your Darwinbox)</label>
    <input id="dbDomain" autocomplete="off" placeholder="https://yourcompany.darwinbox.in/…">
    <button type="button" id="dbLogin">Log in to Darwinbox</button> <button type="button" id="dbForget">Disconnect Darwinbox</button>`);
  $('#gear').addEventListener('click', () => { $('#dbDomain').value = st.dbDomain || ''; });
  $('#dbLogin').onclick = () => { st.dbDomain = $('#dbDomain').value.trim(); save(); setup(); };
  $('#dbForget').onclick = () => { NATIVE.darwinForget(); st.dbDomain = ''; save(); data = { pages: {}, days: [], t: 0, note: '' }; keep(); localStorage.removeItem('jm.breaks'); $('#dbDomain').value = ''; toast('Darwinbox disconnected'); };
  $('#sheet').addEventListener('submit', () => { st.dbDomain = $('#dbDomain').value.trim(); save(); });

  ov.onopen = () => { draw(); if (Date.now() - data.t > 60e3) check(false); };
  addCmd('people', 'Darwinbox', () => ov.open());
  // "Live": refresh every 10 minutes while Jarvis is open; new things pop up as cards.
  setInterval(() => { if (!document.hidden && Date.now() - data.t >= EVERY_MS) check(false); }, 60e3);
  if (st.dbDomain && Date.now() - data.t >= EVERY_MS) setTimeout(() => check(false), 5000);
}
window.__darwin = { parseAttendance, total, parsePage, merge, fresh, pick, unpack, squeeze, duration };
