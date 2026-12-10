// hear.js — record one spoken request, stop by itself when the user goes quiet, return it as WAV for Gemini.
// Gemini then understands whatever language was spoken (the phone's recogniser only knows one at a time).
export const RATE = 16000;

// 16-bit mono PCM chunks → WAV file bytes.
export function wav(chunks, rate = RATE) {
  const n = chunks.reduce((a, c) => a + c.length, 0), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44; for (const c of chunks) { new Int16Array(buf, o, c.length).set(c); o += c.length * 2; }
  return buf;
}
export const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
export const WORKLET = `class R extends AudioWorkletProcessor{process(i){const c=i[0][0];if(c){const o=new Int16Array(c.length);for(let k=0;k<c.length;k++){const v=Math.max(-1,Math.min(1,c[k]));o[k]=v<0?v*32768:v*32767}this.port.postMessage(o,[o.buffer])}return true}}registerProcessor('rec',R)`;

export function beep(f = 880) {
  try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = f; g.gain.value = .08;
    o.connect(g).connect(a.destination); o.start(); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + .15); o.stop(a.currentTime + .16); setTimeout(() => a.close(), 300); } catch (e) {}
}

let stopNow = null;
export const recording = () => !!stopNow;
export const stopRecording = () => stopNow?.();

// Auto gain is off on purpose: it boosts far voices and the TV up to the level of the person holding the phone.
export const MIC = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false } };

// Is this chunk someone speaking close to the phone? A voice near the mic is far louder than the room's
// background (TV, other people talking), so it must stand well above a noise floor that follows the room.
// shortcut: loudness only, not a real voice model; upgrade if loud shops still get through.
export function voiceGate(near = true) {
  let floor = .01, peak = 0;
  return c => {
    let sum = 0; for (let k = 0; k < c.length; k++) sum += c[k] * c[k];
    const rms = Math.sqrt(sum / c.length) / 32768;
    peak = Math.max(rms, peak * .998);   // the loudest recent speaker; halves in about 3 s
    // Once someone close has spoken, sound under a third of their level (the TV, the next table) stops counting.
    const voice = rms > Math.max(near ? .02 : .012, floor * (near ? 4 : 2.5), near ? peak * .3 : 0);
    // Someone already talking keeps counting as talking at a much lower level: the ends of sentences are quiet.
    // (still above an eighth of their loudest, so the TV carrying on afterwards does not keep the recording open).
    const still = rms > Math.max(.008, floor * 1.5, near ? peak * .12 : 0);
    floor = rms < floor ? floor * .7 + rms * .3 : voice ? floor : floor * .995 + rms * .005;   // drops fast, rises slowly
    return { rms, voice, still };
  };
}

// Resolves { type:'audio/wav', data } with just the speech (plus a little either side), or null if nobody spoke near the phone.
export async function record({ onLevel, near = true, quiet = 1200, max = 20000, wait = 7000 } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia(MIC);
  const ctx = new AudioContext({ sampleRate: RATE });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
  const node = new AudioWorkletNode(ctx, 'rec');
  ctx.createMediaStreamSource(stream).connect(node);
  const chunks = [], gate = voiceGate(near); let first = -1, last = -1, lastVoice = 0; const t0 = performance.now();
  return new Promise(done => {
    const finish = () => {
      stopNow = null; node.port.onmessage = null; stream.getTracks().forEach(t => t.stop()); ctx.close().catch(() => {}); onLevel?.(0);
      const pad = Math.ceil(RATE * .3 / 128);   // ~0.3 s either side so first and last syllables are kept
      done(first < 0 ? null : { type: 'audio/wav', data: b64(wav(chunks.slice(Math.max(0, first - pad), last + pad))) });
    };
    stopNow = finish;
    node.port.onmessage = e => {
      const c = e.data; chunks.push(c);
      const { rms, voice, still } = gate(c), now = performance.now(), spoke = first >= 0;
      onLevel?.(Math.min(.6, rms * 6));
      if (spoke ? still : voice) { if (!spoke) first = chunks.length - 1; last = chunks.length - 1; lastVoice = now; }
      if ((spoke && now - lastVoice > quiet) || now - t0 > max || (!spoke && now - t0 > wait)) finish();
    };
  });
}
