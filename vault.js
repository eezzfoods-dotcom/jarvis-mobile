// vault.js — Visual memory: save photos with a note ("where I parked", "this invoice"), ask about them later.
// Images stay in the phone's IndexedDB; only the short text descriptions go to Gemini as context.
import { $, esc, ext, toast, generate, overlay, store, card, addCard, LITE_FIRST } from './app.js';
import { addCmd } from './home.js';

const index = store.get('jm.vault', []);   // [{ id, t, note, desc }]
const db = new Promise((ok, no) => { const r = indexedDB.open('jarvis', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (mode, fn) => { const d = await db; return new Promise((ok, no) => { const q = fn(d.transaction('photos', mode).objectStore('photos')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); };
const getImg = async id => (await tx('readonly', s => s.get(id)))?.img;
const src = im => `data:${im.type};base64,${im.data}`;

export async function savePhoto(image, note) {
  let desc = '';
  try {
    const data = await generate({ contents: [{ role: 'user', parts: [{ text: 'Describe this photo in one line (max 25 words): what it shows, any readable text, numbers, places or brands.' }, { inline_data: { mime_type: image.type, data: image.data } }] }] }, LITE_FIRST);
    desc = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim().slice(0, 300);
  } catch (e) { /* save it anyway, without a description */ }
  const item = { id: 'p' + Date.now().toString(36), t: Date.now(), note: String(note || '').slice(0, 200), desc };
  await tx('readwrite', s => s.put({ id: item.id, img: image }));
  index.push(item); store.set('jm.vault', index);
  toast('📸 Saved to visual memory'); return item;
}
async function del(id) { await tx('readwrite', s => s.delete(id)); index.splice(index.findIndex(x => x.id === id), 1); store.set('jm.vault', index); }

ext.photo.push({ label: '📸 Save to visual memory', run: im => { const note = $('#txt').value.trim(); $('#txt').value = ''; savePhoto(im, note); } });
ext.context.push(() => index.length ? 'Saved photos (visual memory; newest last): ' + index.slice(-40).map(x => `[${x.id}] ${new Date(x.t).toLocaleDateString()} note:"${x.note}" shows:"${x.desc}"`).join('; ') : '');
ext.rules.push('When a saved photo answers the question (e.g. "where did I park", "show the photo of …"), add a line: SHOWPHOTO <id> — using an id from the saved photos list.');
ext.lines.SHOWPHOTO = async v => {
  const id = String(v).trim(), item = index.find(x => x.id === id); if (!item) return;
  const el = card('', `<h2>📸 ${esc(item.note || 'Saved photo')}</h2><small>${esc(new Date(item.t).toLocaleString())}</small><p>${esc(item.desc)}</p>`);
  addCard(el);
  const im = await getImg(id); if (im) el.insertAdjacentHTML('beforeend', `<img alt="${esc(item.note || item.desc)}" src="${src(im)}">`);
};

const ov = overlay('vault', 'Visual memory');
ov.onopen = async () => {
  ov.body.innerHTML = index.length ? '<p class="sub">Tip: type a note, then 📷 → Save to visual memory. Ask "where did I park?" later.</p><div class="thumbs"></div>' : '<p>No photos saved yet. Take a photo with 📷 and choose “Save to visual memory”. Type a note first to label it.</p>';
  const box = ov.body.querySelector('.thumbs');
  for (const x of index.slice().reverse()) {
    const im = await getImg(x.id); if (!im) continue;
    const b = document.createElement('button'); b.innerHTML = `<img alt="${esc(x.note || x.desc)}" src="${src(im)}">`;
    b.onclick = async () => { if (confirm(`${x.note || x.desc}\n\nDelete this photo?`)) { await del(x.id); b.remove(); } };
    box.append(b);
  }
};
addCmd('photos', 'Photos', () => ov.open());
window.__vault = { savePhoto, index };
