// free.js — free backup brains for when the Gemini allowance is used up: Groq first (fast, and its free Whisper
// turns voice into text), then OpenRouter's free models. Both use the OpenAI chat format; replies are returned
// shaped like Gemini's, so the rest of Jarvis does not notice which one answered.
const P = {
  groq: { base: 'https://api.groq.com/openai/v1', prefer: /compound-mini|compound|gpt-oss-120b|llama-3\.3-70b|llama-4-maverick|kimi-k2|qwen3/, vision: /llama-4|vision/ },
  openrouter: { base: 'https://openrouter.ai/api/v1', prefer: /llama-4-maverick|llama-3\.3-70b|deepseek|qwen3|gemma-3|gpt-oss/, vision: /vision|llama-4|gemma-3|qwen.*vl/ },
};
const NOT_CHAT = /whisper|guard|tts|embed|orpheus|playai|distil|moderation/i;
const NOTE = '\n(If you have a web search tool, use it for live information such as prices, news, schedules or scores. Without one, and with nothing below that answers it, say you cannot check that at the moment instead of guessing.)';

const fail = async r => { const j = await r.json().catch(() => ({})); const e = new Error(j.error?.message || 'HTTP ' + r.status); e.status = r.status; return e; };

// Which models this key can use; asked once a day, so new free models are picked up without an app update.
async function models(name, key) {
  const k = 'jm.free.' + name;
  try { const c = JSON.parse(localStorage.getItem(k)); if (c && Date.now() - c.t < 864e5) return c.list; } catch (e) {}
  const r = await fetch(P[name].base + '/models', { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw await fail(r);
  const list = (await r.json()).data
    .filter(m => name !== 'openrouter' || String(m.id).endsWith(':free'))
    .map(m => ({ id: m.id, img: (m.architecture?.input_modalities || []).includes('image') || P[name].vision.test(m.id) }));
  localStorage.setItem(k, JSON.stringify({ t: Date.now(), list }));
  return list;
}

// Up to 3 candidates: the preferred families first, then anything else that can chat (and see, if a photo is attached).
export function pick(list, prefer, needImage) {
  const ok = list.filter(m => !NOT_CHAT.test(m.id) && (!needImage || m.img));
  const alts = prefer.source.split('|').map(a => new RegExp(a)), rank = m => { const i = alts.findIndex(a => a.test(m.id)); return i < 0 ? alts.length : i; };
  return ok.map((m, i) => [rank(m), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 3).map(x => x[2].id);   // earlier in prefer = better
}

async function transcribe(key, audio) {
  const ids = (await models('groq', key)).map(m => m.id);
  const model = ids.find(id => /whisper-large-v3-turbo/.test(id)) || ids.find(id => /whisper/.test(id)) || 'whisper-large-v3-turbo';
  const fd = new FormData();
  fd.append('file', new Blob([Uint8Array.from(atob(audio.data), c => c.charCodeAt(0))], { type: audio.mime_type }), 'speech.wav');
  fd.append('model', model);
  // Hint the words Jarvis hears most, so short or accented commands aren't guessed as another language ("Gracias").
  fd.append('prompt', 'Hey Jarvis. Darwinbox, break timings, attendance, leave, weather, news, Spotify, remind me. English, Tamil or Hindi.');
  const r = await fetch(P.groq.base + '/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd });
  if (!r.ok) throw await fail(r);
  return (await r.json()).text || '';
}

// Gemini request → OpenAI messages. Voice is turned into text with Groq's Whisper (the other services cannot hear).
async function toMessages(body, groqKey, news) {
  const msgs = [];
  const sys = (body.system_instruction?.parts || []).map(p => p.text).join('\n');
  msgs.push({ role: 'system', content: (sys || 'You are a helpful assistant.') + NOTE
    + (news ? `\nLive headlines fetched just now from Google News India — use them for news questions:\n${news}` : '') });
  for (const c of body.contents || []) {
    const content = [];
    for (const p of c.parts || []) {
      if (p.text) content.push({ type: 'text', text: p.text });
      const d = p.inline_data;
      if (d?.mime_type?.startsWith('image/')) content.push({ type: 'image_url', image_url: { url: `data:${d.mime_type};base64,${d.data}` } });
      else if (d?.mime_type?.startsWith('audio/')) {
        if (!groqKey) throw new Error('voice needs a free Groq key');
        content.push({ type: 'text', text: 'What was said in the audio (transcribed): ' + await transcribe(groqKey, d) });
      }
    }
    const img = content.some(x => x.type === 'image_url');
    msgs.push({ role: c.role === 'model' ? 'assistant' : 'user', content: img ? content : content.map(x => x.text).join('\n') });
  }
  return msgs;
}

// "Please try again in 7.5s" / "in 1m2s" from a per-minute limit → milliseconds to wait (only short waits).
export function waitFor(msg) {
  const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(msg || '');
  const ms = m ? ((+m[1] || 0) * 60 + parseFloat(m[2])) * 1000 + 500 : 0;
  return ms > 0 && ms <= 20000 ? ms : 0;
}

// What Whisper heard in the last voice message ('' = only noise), or null when the question was typed.
export function transcript(msgs) {
  const u = [...msgs].reverse().find(m => m.role === 'user');
  const t = typeof u?.content === 'string' ? u.content : (u?.content || []).map(x => x.text || '').join('\n');
  const h = /transcribed\): ([\s\S]*)$/.exec(t);
  return h ? h[1].trim() : null;
}

// The user's question inside the messages: typed text, or what Whisper heard. Long texts (documents, Darwinbox pages) aren't questions.
export function question(msgs) {
  const u = [...msgs].reverse().find(m => m.role === 'user');
  const t = typeof u?.content === 'string' ? u.content : (u?.content || []).map(x => x.text || '').join('\n');
  const heard = /transcribed\): ([\s\S]*)$/.exec(t);
  const q = (heard ? heard[1] : t).replace(/\b(hey\s+)?jarvis\b[,.!]?/gi, '').trim();
  return q && q.length <= 200 ? q : '';
}

export async function freeGenerate(body, keys, news = '', search = null) {
  const tried = [];
  let msgs = null;
  for (const name of ['groq', 'openrouter']) {
    const key = keys[name];
    if (!key) continue;
    try {
      if (!msgs) {
        msgs = await toMessages(body, keys.groq, news);
        const q = search && question(msgs), found = q && await search(q).catch(() => '');
        if (found) msgs[0].content += `\nGoogle News search results for "${q}", fetched just now (newest first). Use them for current events, match schedules, scores and results:\n${found}`;
      }
      const heard = transcript(msgs);
      if (heard === '') return { candidates: [{ content: { parts: [{ text: 'HEARD:' }] } }], via: name };   // only noise: the app says so, no model asked
      const img = msgs.some(m => Array.isArray(m.content));
      for (const model of pick(await models(name, key), P[name].prefer, img)) {
        const send = () => fetch(P[name].base + '/chat/completions', {
          method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: msgs, temperature: .6, max_tokens: 2048 }) });
        let r = await send();
        const wait = r.status === 429 ? waitFor(await r.clone().text()) : 0;
        if (wait) { await new Promise(ok => setTimeout(ok, wait)); r = await send(); }
        if (!r.ok) { const e = await fail(r); tried.push(`${name}: ${e.message}`); if (e.status === 401) break; continue; }
        let text = (await r.json()).choices?.[0]?.message?.content || '';
        text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();                 // some free models write out their reasoning
        if (body.generationConfig?.responseMimeType === 'application/json') text = text.replace(/^```(?:json)?\s*|\s*```$/g, '');
        if (!text.replace(/^\s*HEARD:.*$/m, '').trim()) { tried.push(`${name} ${model}: empty answer`); continue; }   // try the next model
        if (heard && !/^\s*HEARD:/m.test(text)) text = `HEARD: ${heard}\n${text}`;   // show what Whisper heard
        return { candidates: [{ content: { parts: [{ text }] } }], via: name };
      }
    } catch (e) { tried.push(`${name}: ${e.message}`); }
  }
  throw new Error(tried.join('; ') || 'no free backup key');
}
