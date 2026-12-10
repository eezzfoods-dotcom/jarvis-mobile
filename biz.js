// biz.js — Business mode: receipts and spoken expenses into a ledger, spending charts, CSV,
// customer replies and product comparison.
import { $, esc, st, ask, ext, toast, generate, card, addCard, chartFig, shrink, errText, setState, overlay, store, today, money } from './app.js';
import { addCmd } from './home.js';

export const CATS = ['Stock', 'Rent', 'Utilities', 'Salaries', 'Transport', 'Food', 'Supplies', 'Maintenance', 'Marketing', 'Personal', 'Other'];
export const ledger = store.get('jm.ledger', []);   // [{ id, t, date: 'YYYY-MM-DD', vendor, category, total, currency, items: [{ name, qty, price }] }]
const saveL = () => store.set('jm.ledger', ledger);

// Model output is untrusted: only a positive amount makes an entry.
export function cleanExpense(e) {
  if (!e || typeof e !== 'object') return null;
  const total = Number(String(e.total ?? '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(total) || total <= 0) return null;
  return {
    id: Date.now() + Math.random(), t: Date.now(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : today(),
    vendor: String(e.vendor || '').slice(0, 60) || 'Unknown',
    category: CATS.includes(e.category) ? e.category : 'Other',
    total: Math.round(total * 100) / 100,
    currency: /^[A-Z]{3}$/.test(String(e.currency || '').toUpperCase()) ? String(e.currency).toUpperCase() : (st.cur || 'INR'),
    items: (Array.isArray(e.items) ? e.items : []).slice(0, 40).map(i => ({ name: String(i?.name || '').slice(0, 60), qty: Number(i?.qty) || 1, price: Number(i?.price) || 0 })).filter(i => i.name),
  };
}
function addExpense(e) {
  const x = cleanExpense(e);
  if (!x) { toast('Could not find an amount to record'); return null; }
  ledger.push(x); saveL(); addCard(expenseCard(x)); tile();
  return x;
}
function expenseCard(x) {
  const el = card('act', `<h2>₹ Expense saved</h2><p><b>${esc(money(x.total, x.currency))}</b> · ${esc(x.vendor)} · ${esc(x.category)} · ${esc(x.date)}</p>` +
    (x.items.length ? `<p class="sub">${esc(x.items.slice(0, 5).map(i => i.name).join(', '))}${x.items.length > 5 ? '…' : ''}</p>` : ''), false);
  const b = Object.assign(document.createElement('button'), { textContent: 'Open expenses' }); b.onclick = () => openLedger(); el.append(b);
  return el;
}

// What Jarvis knows about the books (for "how much did I spend…", "what did I pay for X last time").
const monthKey = d => d.slice(0, 7);
function totalsBy(list, key) { const m = {}; for (const x of list) m[key(x)] = (m[key(x)] || 0) + x.total; return m; }
ext.context.push(() => {
  if (!ledger.length) return '';
  const mk = today().slice(0, 7), month = ledger.filter(x => monthKey(x.date) === mk);
  const cats = Object.entries(totalsBy(month, x => x.category)).map(([c, v]) => `${c} ${Math.round(v)}`).join(', ');
  const recent = ledger.slice(-30).reverse().map(x => `${x.date} ${x.vendor} [${x.category}] ${x.currency} ${x.total}` +
    (x.items.length ? ': ' + x.items.slice(0, 6).map(i => `${i.name} ${i.qty}x${i.price}`).join('; ') : '')).join('\n');
  return `Business expense ledger (answer spending and "last price paid" questions from this):
This month: ${month.length} entries, total ${Math.round(month.reduce((a, x) => a + x.total, 0))}; by category: ${cats || 'none'}.
Recent entries:\n${recent.slice(0, 3000)}`;
});
ext.rules.push(`EXPENSE {"date":"YYYY-MM-DD","vendor":"...","category":"one of ${CATS.join('/')}","total":number,"currency":"INR","items":[{"name":"...","qty":1,"price":0}]} - when the user says they paid, spent or bought something, record it.`);
ext.lines.EXPENSE = e => addExpense(e);

// ── receipts ────────────────────────────────────────────────────────────────
const RECEIPT = `Read this receipt, bill or invoice. Return JSON only:
{"date":"YYYY-MM-DD","vendor":"shop or supplier name","category":"one of ${CATS.join(', ')}","total":number,"currency":"3-letter code","items":[{"name":"...","qty":number,"price":number per unit}]}
Use the grand total actually paid. If something is unreadable, leave it out.`;
export async function scanReceipt(image) {
  setState('thinking', 'Reading the receipt…'); $('#said').textContent = '🧾 Receipt';
  try {
    const data = await generate({ contents: [{ role: 'user', parts: [{ text: RECEIPT }, { inline_data: { mime_type: image.type, data: image.data } }] }], generationConfig: { responseMimeType: 'application/json' } });
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    const x = addExpense(JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || 'null'));
    setState('', x ? `Saved ${money(x.total, x.currency)} from ${x.vendor}` : 'I could not read a total on that receipt.');
    $('#reply').textContent = x ? `Recorded under ${x.category}.` : '';
  } catch (e) { setState('', e instanceof SyntaxError ? 'I could not read that receipt. Try a sharper photo.' : errText(e)); }
}
ext.photo.push({ label: '🧾 Save as receipt / bill', run: scanReceipt });

// ── the expenses screen ─────────────────────────────────────────────────────
const ov = overlay('ledger', 'Expenses');
function weekStart(dstr) { const d = new Date(dstr + 'T12:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.toISOString().slice(0, 10); }
function renderLedger() {
  const mk = today().slice(0, 7), prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
  const pk = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  const sum = l => l.reduce((a, x) => a + x.total, 0);
  const month = ledger.filter(x => monthKey(x.date) === mk), last = ledger.filter(x => monthKey(x.date) === pk);
  const cur = ledger.at(-1)?.currency || st.cur || 'INR';
  const cats = Object.entries(totalsBy(month, x => x.category)).sort((a, b) => b[1] - a[1]);
  const top = cats[0]?.[1] || 1;
  // last 8 weeks
  const weeks = []; const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7);   // noon: toISOString stays on the same date in every time zone
  for (let i = 7; i >= 0; i--) { const w = new Date(d); w.setDate(d.getDate() - 7 * i); weeks.push(w.toISOString().slice(0, 10)); }
  const byWeek = totalsBy(ledger, x => weekStart(x.date));
  const diff = sum(last) ? Math.round((sum(month) / sum(last) - 1) * 100) : null;
  ov.body.innerHTML = `
    <div class="tile frame"><p class="lab">This month</p><div class="big">${esc(money(sum(month), cur))}</div>
      <div class="sub">${month.length} entries${diff === null ? '' : ` · <span class="${diff > 0 ? 'down' : 'up'}">${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)}%</span> vs last month (${esc(money(sum(last), cur))})`}</div></div>
    <div class="tile frame" style="margin-top:12px"><p class="lab">Last 8 weeks</p><div id="wkChart"></div></div>
    <div class="tile frame" style="margin-top:12px"><p class="lab">By category · this month</p><div class="bars">${cats.map(([c, v]) => `<div><span>${esc(c)}</span><i style="width:${Math.max(3, v / top * 100)}%"></i><b>${esc(money(v, cur))}</b></div>`).join('') || '<div class="sub">No expenses this month yet.</div>'}</div></div>
    <div class="row" style="margin:14px 0"><button class="go" id="lgScan">🧾 Scan receipt</button><button id="lgAsk">Ask about my spending</button><button id="lgCsv">Share CSV</button></div>
    <p class="lab">All entries</p>
    <ul class="list">${ledger.slice().reverse().map(x => `<li><span><b>${esc(x.vendor)}</b><br><small>${esc(x.date)} · ${esc(x.category)}${x.items.length ? ' · ' + x.items.length + ' items' : ''}</small></span><b>${esc(money(x.total, x.currency))}</b><button data-del="${x.id}" aria-label="Delete">✕</button></li>`).join('') || '<li><span>Nothing yet. Scan a receipt, or say “I paid 500 for transport”.</span></li>'}</ul>`;
  ov.body.querySelector('#wkChart').append(chartFig({ type: 'bar', labels: weeks.map(w => w.slice(5)), series: [{ name: 'Spent', values: weeks.map(w => Math.round(byWeek[w] || 0)) }] }));
  ov.body.querySelector('#lgScan').onclick = () => pickPhoto(false).then(ims => ims[0] && (ov.close(), scanReceipt(ims[0])));
  ov.body.querySelector('#lgAsk').onclick = () => { ov.close(); ask('Analyse my business spending: where is the money going, what changed vs last month, and three ways to save. Include a CHART by category.', null, 'Spending analysis'); };
  ov.body.querySelector('#lgCsv').onclick = shareCsv;
}
ov.body.addEventListener('click', e => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  const i = ledger.findIndex(x => String(x.id) === b.dataset.del);
  if (i >= 0 && window.confirm?.('Delete this entry?') !== false) { ledger.splice(i, 1); saveL(); renderLedger(); tile(); }
});
export function openLedger() { renderLedger(); ov.open(); }

export function toCsv(list) {
  const q = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  return ['date,vendor,category,total,currency,items', ...list.map(x => [x.date, x.vendor, x.category, x.total, x.currency, x.items.map(i => `${i.name} ${i.qty}x${i.price}`).join('; ')].map(q).join(','))].join('\n');
}
async function shareCsv() {
  const csv = toCsv(ledger), file = new File([csv], `expenses-${today()}.csv`, { type: 'text/csv' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Expenses' });
    else { await navigator.clipboard.writeText(csv); toast('CSV copied — paste it into Sheets or Excel'); }
  } catch (e) { if (e.name !== 'AbortError') toast('Could not share: ' + e.message); }
}

// ── dashboard tile ──────────────────────────────────────────────────────────
const t = document.createElement('div');
t.className = 'tile frame t2 tapme'; t.tabIndex = 0; t.setAttribute('role', 'button');
$('#dash').append(t);
function tile() {
  const mk = today().slice(0, 7), month = ledger.filter(x => monthKey(x.date) === mk);
  const cur = ledger.at(-1)?.currency || st.cur || 'INR';
  const top = Object.entries(totalsBy(month, x => x.category)).sort((a, b) => b[1] - a[1])[0];
  t.innerHTML = `<p class="lab">Expenses · this month</p><div class="big" style="font-size:26px">${esc(money(month.reduce((a, x) => a + x.total, 0), cur))}</div>
    <div class="sub">${month.length} entries${top ? ` · most on ${esc(top[0])}` : ''}<br>Tap to open · scan receipts</div>`;
}
t.onclick = openLedger; tile();

// ── photos for comparison and receipts ──────────────────────────────────────
function pickPhoto(multiple) {
  return new Promise(res => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple });
    if (!multiple) i.capture = 'environment';
    i.onchange = async () => res(await Promise.all([...i.files].slice(0, 4).map(f => shrink(f, 1024))));
    i.click();
  });
}
const COMPARE = 'Compare the products in these photos. Spoken part: which one I should pick and why, in one or two sentences. Then a panel "## Comparison" with a markdown table (rows: price if visible or typical price, key specs, quality/reviews, value), and a panel "## Verdict". Search for real prices and reviews.';
let first = null;
ext.photo.push({ label: '⚖ Compare with another photo', run: async im => { first = im; toast('Now take a photo of the second item'); const [b] = await pickPhoto(false); if (b) ask(COMPARE, [first, b], '⚖ Compare'); } });

// ── customer replies ────────────────────────────────────────────────────────
const rov = overlay('custReply', 'Customer reply');
rov.body.innerHTML = `<label class="lab" for="crMsg">Customer's message</label>
  <textarea id="crMsg" placeholder="Paste or type what the customer wrote…"></textarea>
  <label class="lab" for="crTone" style="display:block;margin-top:12px">Tone</label>
  <select id="crTone" style="width:100%;font-size:16px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:10px;min-height:44px">
    <option>Polite and professional</option><option>Warm and friendly</option><option>Apologetic, offering a fix</option><option>Firm but polite</option><option>Short and quick</option></select>
  <label class="lab" for="crNote" style="display:block;margin-top:12px">What I want to say (optional)</label>
  <input id="crNote" placeholder="e.g. delivery tomorrow, 10% discount" style="width:100%;font-size:16px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:10px;min-height:44px">
  <div class="row" style="margin-top:14px"><button class="go" id="crGo">Write reply</button><button id="crPaste">Paste from clipboard</button></div>`;
rov.body.querySelector('#crPaste').onclick = async () => { try { rov.body.querySelector('#crMsg').value = await navigator.clipboard.readText(); } catch (e) { toast('Long-press the box and choose Paste'); } };
rov.body.querySelector('#crGo').onclick = () => {
  const msg = rov.body.querySelector('#crMsg').value.trim(); if (!msg) { toast('Paste the customer message first'); return; }
  const tone = rov.body.querySelector('#crTone').value, note = rov.body.querySelector('#crNote').value.trim();
  rov.close();
  ask(`A customer sent me this message:\n"""${msg.slice(0, 3000)}"""\nWrite my reply. Tone: ${tone}.${note ? ' Points to include: ' + note + '.' : ''} Use my business details from memory if relevant. Reply in the customer's language.
Spoken part: one line saying the reply is ready. Panel "## Reply" containing only the reply text. Panel "## Why this works" in one or two bullets.
End with ACTION {"type":"whatsapp","number":"","text":"<the exact reply>"}.`, null, '✉ Customer reply');
};

addCmd('receipt', 'Scan receipt', () => pickPhoto(false).then(ims => ims[0] && scanReceipt(ims[0])));
addCmd('wallet', 'Expenses', openLedger);
addCmd('reply', 'Customer reply', () => rov.open());
addCmd('compare', 'Compare', () => pickPhoto(true).then(ims => { if (ims.length > 1) ask(COMPARE, ims, '⚖ Compare'); else if (ims.length) { first = ims[0]; toast('Pick at least two photos — or take the second now'); pickPhoto(false).then(([b]) => b && ask(COMPARE, [first, b], '⚖ Compare')); } }));
window.__biz = { cleanExpense, toCsv, ledger };
