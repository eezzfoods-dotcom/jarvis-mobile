// meet.js — Meeting notes: record a meeting or call, then get a transcript, summary, decisions,
// action items and reminders. Audio is sent in 5-minute parts so long meetings fit Gemini's request size.
import { esc, st, toast, generate, overlay, store, present, tools, PERSONA, context, TEXT_RULES, errText, setState } from './app.js';
import { addCmd } from './home.js';

const RATE = 16000, PART = 5 * 60 * RATE, MAX_MIN = 60;
const meetings = store.get('jm.meetings', []);    // [{ t, title, reply, transcript }]
const ov = overlay('meet', 'Meeting notes');
let stream, ctx, node, parts = [], cur = [], curLen = 0, t0 = 0, timer, lock;

ov.body.innerHTML = `
  <div class="tile frame" style="text-align:center">
    <p class="lab">Put the phone in the middle of the table</p>
    <div class="big orb" id="mtTime" style="font-size:44px">00:00</div>
    <div class="meter" style="max-width:320px;margin:12px auto"><i id="mtLvl" style="width:0"></i></div>
    <button class="go" id="mtRec" style="min-width:200px;justify-content:center">● Start recording</button>
    <div class="sub" id="mtMsg">Up to ${MAX_MIN} minutes. Audio is sent to Gemini only when you stop.</div>
  </div>
  <p class="lab" style="margin-top:18px">Past meetings</p>
  <ul class="list" id="mtList"></ul>`;
const $o = s => ov.body.querySelector(s);

function list() {
  $o('#mtList').innerHTML = meetings.slice().reverse().map((m, i) => `<li><span><b>${esc(m.title)}</b><br><small>${esc(new Date(m.t).toLocaleString())}</small></span><button data-open="${meetings.length - 1 - i}">Open</button><button data-del="${meetings.length - 1 - i}" aria-label="Delete">✕</button></li>`).join('') || '<li><span>No meetings recorded yet.</span></li>';
}
$o('#mtList').addEventListener('click', e => {
  const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
  if (o) { const m = meetings[+o.dataset.open]; ov.close(); present(m.reply, '🎙 ' + m.title); tools.panel('Transcript', m.transcript); }
  if (d) { meetings.splice(+d.dataset.del, 1); store.set('jm.meetings', meetings); list(); }
});
ov.onopen = list;

// 16-bit mono PCM → WAV file bytes.
export function wav(chunks, rate = RATE) {
  const n = chunks.reduce((a, c) => a + c.length, 0), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44; for (const c of chunks) { new Int16Array(buf, o, c.length).set(c); o += c.length * 2; }
  return buf;
}
const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

async function start() {
  if (!st.key) { toast('Add your Gemini key in ⚙ first'); return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { toast('Microphone blocked — allow it in site settings.'); return; }
  ctx = new AudioContext({ sampleRate: RATE });
  const code = `class R extends AudioWorkletProcessor{process(i){const c=i[0][0];if(c){const o=new Int16Array(c.length);for(let k=0;k<c.length;k++){const v=Math.max(-1,Math.min(1,c[k]));o[k]=v<0?v*32768:v*32767}this.port.postMessage(o,[o.buffer])}return true}}registerProcessor('rec',R)`;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  node = new AudioWorkletNode(ctx, 'rec');
  let peak = 0;
  node.port.onmessage = e => {
    const c = e.data; cur.push(c); curLen += c.length;
    for (let k = 0; k < c.length; k += 16) peak = Math.max(peak, Math.abs(c[k]));
    if (curLen >= PART) { parts.push(cur); cur = []; curLen = 0; }
  };
  ctx.createMediaStreamSource(stream).connect(node);
  parts = []; cur = []; curLen = 0; t0 = Date.now();
  try { lock = await navigator.wakeLock?.request('screen'); } catch (e) {}
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    $o('#mtTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    $o('#mtLvl').style.width = Math.min(100, peak / 32768 * 160) + '%'; peak = 0;
    if (s >= MAX_MIN * 60) stop();
  }, 250);
  $o('#mtRec').textContent = '■ Stop & make notes'; $o('#mtMsg').textContent = 'Recording… keep Jarvis open.';
}

function release() {
  clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); ctx?.close().catch(() => {}); lock?.release?.().catch(() => {});
  stream = ctx = node = lock = null;
}
async function stop() {
  if (!stream) return;
  if (curLen) parts.push(cur);
  const all = parts; parts = []; cur = []; curLen = 0;
  release();
  $o('#mtRec').textContent = '● Start recording'; $o('#mtLvl').style.width = 0;
  if (!all.length) return;
  $o('#mtRec').disabled = true;
  try {
    const texts = [];
    for (let i = 0; i < all.length; i++) {
      $o('#mtMsg').textContent = `Transcribing part ${i + 1} of ${all.length}…`;
      const data = await generate({ contents: [{ role: 'user', parts: [
        { text: 'Transcribe this meeting audio. Label speakers as Speaker 1, Speaker 2… (use real names if they are said). Keep the original language. Output only the transcript.' },
        { inline_data: { mime_type: 'audio/wav', data: b64(wav(all[i])) } }] }] });
      texts.push((data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim());
    }
    const transcript = texts.join('\n').trim();
    if (!transcript) throw new Error('No speech was heard in the recording.');
    $o('#mtMsg').textContent = 'Writing the notes…';
    const data = await generate({ system_instruction: { parts: [{ text: PERSONA + '\n' + context() + '\n' + TEXT_RULES }] },
      contents: [{ role: 'user', parts: [{ text: `Transcript of a meeting recorded ${new Date(t0).toLocaleString()}:\n"""${transcript.slice(0, 120000)}"""\n
Write the meeting notes. Spoken part: a one-sentence summary. Panels: "## Summary" (up to 5 bullets), "## Decisions", "## Action items" (- who: what, by when), "## Follow-up message" (a short message I could send to the attendees).
Add a REMIND line for every action item that has a date or time. Do not repeat the transcript.` }] }] });
    const reply = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    const title = reply.split('\n')[0].replace(/[#*]/g, '').slice(0, 70) || 'Meeting';
    meetings.push({ t: t0, title, reply, transcript: transcript.slice(0, 30000) });
    while (meetings.length > 20) meetings.shift();
    store.set('jm.meetings', meetings);
    ov.close(); present(reply, '🎙 Meeting notes'); tools.panel('Transcript', transcript.slice(0, 30000));
    $o('#mtMsg').textContent = 'Done.';
  } catch (e) { $o('#mtMsg').textContent = e.status ? errText(e) : e.message; setState(''); }
  finally { $o('#mtRec').disabled = false; }
}
$o('#mtRec').onclick = () => stream ? stop() : start();
ov.onclose = () => { if (stream) toast('Still recording — open Meeting notes to stop'); };

addCmd('rec', 'Meeting notes', () => ov.open());
window.__meet = { wav };
