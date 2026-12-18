// house.js — Home control through Home Assistant (lights, TV, washer, doorbell), and questions for Sarathi's agents.
// Both addresses and tokens live only on this phone, like the other keys.
import { st, ext, toast, card, addCard, speak, esc, store } from './app.js';

// Model output is untrusted: only these domains and services can run, and only on devices Home Assistant listed.
export const ALLOWED = { light: ['turn_on', 'turn_off', 'toggle'], switch: ['turn_on', 'turn_off', 'toggle'],
  media_player: ['turn_on', 'turn_off', 'media_play', 'media_pause', 'volume_mute'], scene: ['turn_on'], script: ['turn_on'] };
const READ_ONLY = /washer|washing|door|bell|motion|camera|battery/i;  // sensors Jarvis may read but never control
let devices = store.get('jm.ha', []);  // [{ id, name, state }]
const base = u => String(u || '').replace(/\/+$/, '');

async function haApi(path, body) {
  const r = await fetch(base(st.ha) + '/api/' + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + st.haTok, 'Content-Type': 'application/json' } });
  if (!r.ok) throw new Error(r.status === 401 ? 'Home Assistant token was refused' : 'Home Assistant said ' + r.status);
  return r.json();
}

export async function refresh() {
  if (!st.ha || !st.haTok) return;
  try {
    const all = await haApi('states');
    devices = all.filter(s => s.entity_id.split('.')[0] in ALLOWED || READ_ONLY.test(s.entity_id + ' ' + (s.attributes?.friendly_name || '')))
      .slice(0, 120).map(s => ({ id: s.entity_id, name: s.attributes?.friendly_name || s.entity_id, state: String(s.state).slice(0, 40) }));
    store.set('jm.ha', devices);
  } catch (e) { console.warn('home', e.message); }
}

export function checkHome(v, list = devices) {
  const id = String(v?.entity || ''), [domain] = id.split('.'), service = String(v?.do || '');
  if (!list.some(d => d.id === id)) return 'unknown device ' + id;
  if (!ALLOWED[domain]?.includes(service)) return `not allowed: ${service} on ${id}`;
  const data = { entity_id: id }, b = Number(v.brightness);
  if (domain === 'light' && service === 'turn_on' && b >= 1 && b <= 100) data.brightness_pct = Math.round(b);
  return { domain, service, data };
}

async function home(v) {
  if (!st.ha || !st.haTok) { toast('Add your Home Assistant address and token in ⚙ first'); return; }
  const c = checkHome(v);
  if (typeof c === 'string') { toast('🏠 ' + c); return; }
  try { await haApi(`services/${c.domain}/${c.service}`, c.data); toast('🏠 Done: ' + (devices.find(d => d.id === c.data.entity_id)?.name || c.data.entity_id)); setTimeout(refresh, 1500); }
  catch (e) { toast('🏠 ' + e.message); }
}

async function sarathi(v) {
  const q = String(v?.q || v || '').trim().slice(0, 1000);
  if (!q) return;
  if (!st.sar || !st.sarTok) { toast('Add the Sarathi address and token in ⚙ first'); return; }
  try {
    const r = await fetch(base(st.sar) + '/ask', { method: 'POST', body: JSON.stringify({ q }),
      headers: { Authorization: 'Bearer ' + st.sarTok, 'Content-Type': 'application/json' } });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Sarathi said ' + r.status);
    const who = String(d.agent || 'sarathi'), who1 = who[0].toUpperCase() + who.slice(1);
    addCard(card('', `<h2>Sarathi · ${esc(who1)}</h2><p>${esc(d.answer)}</p>`));
    speak(String(d.answer));
  } catch (e) { toast('Sarathi: ' + (e.message === 'Failed to fetch' ? "can't reach Sarathi — is it running and on Tailscale?" : e.message)); }
}

ext.rules.push('HOME {"entity":"light.hall","do":"turn_on","brightness":20} - control a home device from the HOME DEVICES list: one HOME line per device. "do" is turn_on, turn_off or toggle (lights, switches), media_play, media_pause, volume_mute or turn_on/turn_off (TV), turn_on (scenes, scripts). brightness is 1-100, lights only. For "movie night" dim the lights to about 20 and turn the TV on. Answer questions about the washer, door or devices from the list; never invent devices.');
ext.rules.push('SARATHI {"q":"the question in the user\'s words"} - when the user asks Sarathi or one of the agents (Kuberan, Srinivas, Amudha, Anbu, Ilakkiya, Ponni and the others), or about their spending, bills, car, family dates, tasks or health plan. Say only "Asking Sarathi."');
ext.lines.HOME = home;
ext.lines.SARATHI = sarathi;
ext.context.push(() => devices.length ? 'HOME DEVICES (from Home Assistant, current state):\n' + devices.map(d => `- ${d.id} "${d.name}": ${d.state}`).join('\n') : '');

refresh(); setInterval(refresh, 60e3);
