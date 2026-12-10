// play.js — Tutor quizzes and choose-your-path stories: tappable cards from QUIZ and CHOICES reply lines.
import { $, esc, ext, card, addCard, ask } from './app.js';
import { addCmd } from './home.js';

let score = { right: 0, total: 0 };
ext.rules.push(`For a quiz question add a line: QUIZ {"q":"question","options":["A","B","C","D"],"answer":<index of the right option>,"why":"one-line explanation"} (one QUIZ line per question, at most 5).
For stories, games or when the user should pick what happens next, end with a line: CHOICES ["option 1","option 2","option 3"] (2–4 short options).`);

export function cleanQuiz(v) {
  if (!v || typeof v.q !== 'string' || !Array.isArray(v.options)) return null;
  const options = v.options.filter(o => typeof o === 'string').slice(0, 6);
  const answer = Number(v.answer);
  if (options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) return null;
  return { q: v.q.slice(0, 300), options: options.map(o => o.slice(0, 160)), answer, why: String(v.why || '').slice(0, 300) };
}

ext.lines.QUIZ = v => {
  const z = cleanQuiz(v); if (!z) return;
  const el = card('', `<h2>❓ ${esc(z.q)}</h2><div class="opts">${z.options.map((o, i) => `<button data-i="${i}">${esc(o)}</button>`).join('')}</div><p class="why" hidden></p>`, false);
  el.querySelector('.opts').onclick = e => {
    const b = e.target.closest('[data-i]'); if (!b || el.dataset.done) return;
    el.dataset.done = 1; const ok = +b.dataset.i === z.answer;
    score.total++; if (ok) score.right++;
    el.querySelectorAll('[data-i]').forEach(x => { x.disabled = true; if (+x.dataset.i === z.answer) x.classList.add('right'); });
    if (!ok) b.classList.add('wrong');
    const p = el.querySelector('.why'); p.hidden = false;
    p.innerHTML = `<b>${ok ? '✔ Correct' : '✘ Not quite'}</b> — ${esc(z.why)} <small>(score ${score.right}/${score.total})</small>`;
  };
  addCard(el);
};

ext.lines.CHOICES = v => {
  const list = (Array.isArray(v) ? v : []).filter(o => typeof o === 'string' && o.trim()).slice(0, 4);
  if (!list.length) return;
  const el = card('', `<h2>What next?</h2><div class="opts">${list.map(o => `<button>${esc(o.slice(0, 120))}</button>`).join('')}</div>`, false);
  el.querySelectorAll('button').forEach((b, i) => b.onclick = () => ask(list[i]));
  addCard(el);
};

addCmd('cap', 'Tutor', () => { score = { right: 0, total: 0 }; const t = $('#txt'); t.value = 'Teach me and quiz me on '; t.focus(); });
addCmd('book', 'Story', () => ask('Start a short interactive adventure story with me as the hero. Keep each part under 120 words and let me choose what happens next.', null, '📖 Story'));
window.__play = { cleanQuiz };
