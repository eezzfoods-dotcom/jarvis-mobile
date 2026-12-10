// live.js — Live conversation: a two-way voice call with Gemini Live, interruptible.
// Same setup as the PC Jarvis (main.py): 16 kHz PCM up, 24 kHz PCM down, transcripts both ways.
import { $, st, PERSONA, context, tools, setState, toast, setLiveChip, QUOTA, errText } from './app.js';
import { MIC, voiceGate } from './hear.js';

const LIVE_MODEL = 'models/gemini-3.1-flash-live-preview';
const URL_ = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export let on = false;
let ws, micCtx, outCtx, stream, node, playhead = 0, sources = [], said = '', reply = '', turnDone = true, ready = false;

const S = { type: 'STRING' }, N = { type: 'NUMBER' }, I = { type: 'INTEGER' };
const obj = (properties, required = []) => ({ type: 'OBJECT', properties, required });
const FUNCS = [
  { name: 'show_panel', description: 'Show an information panel on screen. Use for any detail worth reading: lists, steps, facts, results.', parameters: obj({ title: S, body: { type: 'STRING', description: 'short paragraphs or "- " bullets' } }, ['title', 'body']) },
  { name: 'show_chart', description: 'Show a line or bar chart for numbers over time or comparisons. Use only real figures (search first).', parameters: obj({ title: S, type: { type: 'STRING', enum: ['line', 'bar'] }, labels: { type: 'ARRAY', items: S }, series: { type: 'ARRAY', items: obj({ name: S, values: { type: 'ARRAY', items: N } }) } }, ['title', 'labels', 'series']) },
  { name: 'phone_action', description: 'Prepare a phone action; the user taps a button to confirm. Leave number empty when unknown and the user will pick a contact.', parameters: obj({ type: { type: 'STRING', enum: ['call', 'sms', 'whatsapp', 'maps', 'navigate', 'youtube', 'spotify', 'media', 'reply', 'web', 'alarm', 'timer', 'pc'] }, number: S, text: S, query: S, to: S, url: S, cmd: S, hour: I, minute: I, seconds: I }, ['type']) },
  { name: 'remember', description: 'Keep a short fact about the user for future conversations. Only when the user states something about themselves worth keeping, or asks you to remember.', parameters: obj({ fact: S }, ['fact']) },
  { name: 'forget', description: 'Delete remembered facts that contain these words.', parameters: obj({ match: S }, ['match']) },
  { name: 'set_reminder', description: 'Set a reminder.', parameters: obj({ text: S, at: { type: 'STRING', description: 'local time, YYYY-MM-DDTHH:MM' } }, ['text', 'at']) },
];
const run = { show_panel: a => tools.panel(a.title, a.body), show_chart: a => tools.chart(a), phone_action: a => tools.action(a),
  remember: a => tools.remember(a.fact), forget: a => tools.forget(a.match), set_reminder: a => tools.remind(a) };

const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const send = m => ws?.readyState === 1 && ws.send(JSON.stringify(m));

export async function start() {
  if (on) return;
  if (!st.key) { toast('Add your Gemini key in ⚙ first'); return; }
  speechSynthesis?.cancel();
  // Audio contexts must be made inside the tap, or Chrome keeps them silent.
  micCtx = new AudioContext({ sampleRate: 16000 });
  outCtx = new AudioContext({ sampleRate: 24000 });
  on = true; ready = false; setLiveChip(true);
  setState('thinking', 'Connecting live…'); $('#said').textContent = ''; $('#reply').textContent = '';
  try {
    stream = await navigator.mediaDevices.getUserMedia(MIC);
  } catch (e) { stop(); setState('', 'Microphone blocked — allow it in site settings.'); return; }

  ws = new WebSocket(`${URL_}?key=${encodeURIComponent(st.key)}`);
  ws.onopen = () => send({ setup: {
    model: LIVE_MODEL,
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: st.lvoice || 'Charon' } } } },
    systemInstruction: { parts: [{ text: `${PERSONA}\nThis is a live voice call: keep spoken answers short and natural, and stop when interrupted.
Put anything worth reading on screen with show_panel or show_chart instead of reading it all out. Use the other functions to act, remember and set reminders. Use Google Search for anything current.\n${context()}` }] },
    tools: [{ googleSearch: {} }, { functionDeclarations: FUNCS }],
    inputAudioTranscription: {}, outputAudioTranscription: {},
    // Be slow to decide someone started talking (background) and quick to decide they stopped (faster replies).
    realtimeInputConfig: { automaticActivityDetection: { startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH', silenceDurationMs: 500 } },
    contextWindowCompression: { slidingWindow: {} },
  } });
  ws.onmessage = async e => {
    let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text()); } catch (err) { return; }
    if (m.setupComplete) { ready = true; await startMic(); setState('listening', 'Live — just talk. Tap the reactor to hang up.'); return; }
    if (m.toolCall) {
      const functionResponses = (m.toolCall.functionCalls || []).map(c => {
        let result; try { result = run[c.name] ? run[c.name](c.args || {}) : 'unknown function'; } catch (err) { result = 'failed: ' + err.message; }
        return { id: c.id, name: c.name, response: { result } };
      });
      send({ toolResponse: { functionResponses } });
    }
    // shortcut: no session resumption, so a call past Google's time limit ends; resume via sessionResumption handles if that bites.
    const sc = m.serverContent; if (!sc) { if (m.goAway) toast('Live call ending soon (time limit). Tap 🎙 Live to start a new one.'); return; }
    if (sc.interrupted) flush();
    if (sc.inputTranscription?.text) { if (turnDone) { said = ''; reply = ''; turnDone = false; } said += sc.inputTranscription.text; $('#said').textContent = '“' + said.trim() + '”'; }
    if (sc.outputTranscription?.text) { reply += sc.outputTranscription.text; $('#reply').textContent = reply.trim(); }
    for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) play(p.inlineData.data);
    if (sc.turnComplete) turnDone = true;
  };
  ws.onclose = e => {
    const why = QUOTA.test(e.reason) || /api key/i.test(e.reason) ? errText({ message: e.reason }) : !ready ? `Live mode could not start${e.reason ? ': ' + e.reason : ''}.` : e.code === 1000 ? 'Live call ended.' : `Live call dropped${e.reason ? ': ' + e.reason : ''}.`;
    if (on) { stop(); setState('', why); }
  };
  ws.onerror = () => {};
}

async function startMic() {
  // Collects ~100 ms of samples, hands them over as 16-bit PCM.
  const code = `class P extends AudioWorkletProcessor{constructor(){super();this.b=new Int16Array(1600);this.n=0}
process(i){const c=i[0][0];if(!c)return true;for(let k=0;k<c.length;k++){const v=Math.max(-1,Math.min(1,c[k]));this.b[this.n++]=v<0?v*32768:v*32767;
if(this.n===this.b.length){this.port.postMessage(this.b.buffer.slice(0));this.n=0}}return true}}registerProcessor('pcm',P)`;
  await micCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  node = new AudioWorkletNode(micCtx, 'pcm');
  const gate = voiceGate(st.near !== false); let heldUntil = 0;
  node.port.onmessage = e => {
    let pcm = new Int16Array(e.data);
    // Only voices close to the phone reach Gemini; the room in between is sent as silence (kept 0.6 s after each word).
    if (gate(pcm).voice) heldUntil = performance.now() + 600;
    else if (performance.now() > heldUntil) { pcm = new Int16Array(pcm.length); }
    let peak = 0; for (let k = 0; k < pcm.length; k += 8) peak = Math.max(peak, Math.abs(pcm[k]));
    if (!sources.length) $('#reactor').style.setProperty('--lvl', Math.min(.6, peak / 32768 * 2).toFixed(2));
    send({ realtimeInput: { audio: { data: b64(pcm.buffer), mimeType: 'audio/pcm;rate=16000' } } });
  };
  micCtx.createMediaStreamSource(stream).connect(node);
  await micCtx.resume();
}

function play(data) {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  const buf = outCtx.createBuffer(1, pcm.length, 24000), ch = buf.getChannelData(0);
  let peak = 0; for (let k = 0; k < pcm.length; k++) { ch[k] = pcm[k] / 32768; peak = Math.max(peak, Math.abs(ch[k])); }
  const src = outCtx.createBufferSource(); src.buffer = buf; src.connect(outCtx.destination);
  playhead = Math.max(playhead, outCtx.currentTime + .05);
  src.start(playhead); playhead += buf.duration;
  sources.push(src);
  setState('speaking'); $('#reactor').style.setProperty('--lvl', Math.min(.6, peak).toFixed(2));
  src.onended = () => { sources = sources.filter(s => s !== src); if (!sources.length && on) { setState('listening'); $('#reactor').style.setProperty('--lvl', 0); } };
  outCtx.resume();
}
function flush() { for (const s of sources) try { s.stop(); } catch (e) {} sources = []; playhead = 0; if (on) setState('listening'); }

export function sendText(text) {
  $('#said').textContent = '“' + text + '”'; reply = ''; turnDone = false; said = text;
  send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } });
}

export function stop() {
  on = false; ready = false; setLiveChip(false); flush();
  try { ws?.close(1000); } catch (e) {}
  stream?.getTracks().forEach(t => t.stop());
  for (const c of [micCtx, outCtx]) c?.close().catch(() => {});
  ws = stream = node = micCtx = outCtx = null;
  $('#reactor').style.setProperty('--lvl', 0);
  setState('', 'Live call ended. Tap the reactor to talk normally.');
}
