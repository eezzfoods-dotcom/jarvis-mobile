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

// Resolves { type:'audio/wav', data } once the speaker pauses, or null if nobody spoke.
// shortcut: fixed energy thresholds, not a real voice-activity model; upgrade if noisy shops cut people off.
export async function record({ onLevel, quiet = 1300, max = 20000, wait = 7000 } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext({ sampleRate: RATE });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
  const node = new AudioWorkletNode(ctx, 'rec');
  ctx.createMediaStreamSource(stream).connect(node);
  const chunks = []; let floor = 0, n = 0, spoke = false, lastVoice = 0; const t0 = performance.now();
  return new Promise(done => {
    const finish = () => {
      stopNow = null; node.port.onmessage = null; stream.getTracks().forEach(t => t.stop()); ctx.close().catch(() => {}); onLevel?.(0);
      done(spoke ? { type: 'audio/wav', data: b64(wav(chunks)) } : null);
    };
    stopNow = finish;
    node.port.onmessage = e => {
      const c = e.data; chunks.push(c);
      let sum = 0; for (let k = 0; k < c.length; k++) sum += c[k] * c[k];
      const rms = Math.sqrt(sum / c.length) / 32768, now = performance.now();
      onLevel?.(Math.min(.6, rms * 6));
      if (n++ < 20) { floor = Math.max(floor, rms); return; }          // first ~150 ms: learn the room's noise level
      if (rms > Math.max(.02, floor * 2.5)) { spoke = true; lastVoice = now; }
      if ((spoke && now - lastVoice > quiet) || now - t0 > max || (!spoke && now - t0 > wait)) finish();
    };
  });
}
