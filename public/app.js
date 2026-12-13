// Rolecall front end: hash router + localStorage progress. No build step.
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const store = { get: slug => { try { return JSON.parse(localStorage.getItem('rolecall:' + slug)) || { sessions: {} }; } catch { return { sessions: {} }; } }, set: (slug, v) => localStorage.setItem('rolecall:' + slug, JSON.stringify(v)) };
const api = async (url, opts) => { const r = await fetch(url, opts); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; };
const cache = {};
const loadCo = async slug => cache[slug] || (cache[slug] = await api('/api/companies/' + slug));
const accent = c => document.documentElement.style.setProperty('--accent', c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#2f6f6a');

// Images are hotlinked; if one fails to load, show a neutral tile (never reveals the answer).
function img(im, cls) { return im && im.url ? `<img class="${cls}" src="${esc(im.url)}" alt="${esc(im.alt || '')}" referrerpolicy="no-referrer" loading="lazy" onerror="${cls === 'fimg' ? 'this.remove()' : `this.outerHTML='<div class=tile aria-hidden=true>?</div>'`}">` : ''; }

// ---------- Home ----------
async function home() {
  accent(); const d = await api('/api/companies');
  $app.innerHTML = `<h1>Study a company, don't sit through it.</h1>
  <p class="mute">Pick a company to get a short study plan with a quick lesson and pop quizzes, or generate a new one.</p>
  <div class="grid">${d.companies.map(c => `<a class="card co" style="border-top-color:${esc(c.accent || '#2f6f6a')}" href="#/c/${c.slug}"><strong>${esc(c.name)}</strong><p class="mute small">${esc(c.tagline || '')}</p><span class="pill">${esc(c.role || '')}</span>${c.sample ? '<span class="pill">sample pack</span>' : ''}${bestLine(c.slug)}</a>`).join('')}</div>
  <h2>Add a company</h2><form class="card" id="gen">
    <div class="row"><input name="company" placeholder="Company name (e.g. Grab)" required><input name="website" placeholder="Website (optional, https://...)"></div>
    <div class="row" style="margin-top:10px"><input name="role" value="Product / Project Management" aria-label="Role"><button>Generate study plan</button></div>
    ${d.hasKey ? '' : '<p class="small mute" style="margin:10px 0 0">No API key found. Copy <code>.env.example</code> to <code>.env</code>, add your <code>ANTHROPIC_API_KEY</code> and restart the server to enable live generation.</p>'}
    <div id="msg"></div></form>`;
  document.getElementById('gen').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const msg = document.getElementById('msg'); const btn = e.target.querySelector('button');
    btn.disabled = true; msg.innerHTML = '<p class="mute small" style="margin-top:10px">Reading their site and the latest news, then writing your quizzes. This takes about a minute…</p>';
    try { const p = await api('/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(f) }); delete cache[p.slug]; location.hash = '#/c/' + p.slug; }
    catch (err) { msg.innerHTML = `<div class="err">${esc(err.message)}</div>`; btn.disabled = false; }
  };
}
function bestLine(slug) { const p = store.get(slug); const n = Object.keys(p.sessions).length; return n ? `<p class="small mute" style="margin:8px 0 0">${n} session${n > 1 ? 's' : ''} attempted</p>` : ''; }

// ---------- Company / study plan ----------
async function company(slug) {
  const c = await loadCo(slug); accent(c.accent); const p = store.get(slug);
  const done = c.sessions.filter(s => p.sessions[s.id]).length;
  $app.innerHTML = `<div class="crumb"><a href="#/">All companies</a></div>
  <h1>${esc(c.name)}</h1><p class="mute">${esc(c.overview || c.tagline || '')}</p>
  ${c.note ? `<p class="small mute">${esc(c.note)}</p>` : ''}
  <div class="card"><strong>Mission:</strong> ${esc(c.mission)}${c.vision ? `<br><strong>Vision:</strong> ${esc(c.vision)}` : ''}</div>
  <div class="bar" aria-label="progress"><i style="width:${done / c.sessions.length * 100}%"></i></div><p class="small mute">${done} of ${c.sessions.length} sessions done</p>
  <h2>Your study plan</h2>
  ${c.sessions.map((s, i) => { const r = p.sessions[s.id]; return `<a class="card sess" href="#/c/${slug}/s/${s.id}"><span class="num">${i + 1}</span><span class="meta"><strong>${esc(s.title)}</strong><br><span class="small mute">${esc(s.summary)}</span></span><span class="score">${r ? `Best ${r.best}/${r.total}` : ((p.read || {})[s.id] || []).length ? `Read ${(p.read[s.id]).length}/${(s.cards || []).length}` : 'Not started'}</span></a>`; }).join('')}
  <a class="card sess" href="#/c/${slug}/mock"><span class="num">★</span><span class="meta"><strong>Mock round</strong><br><span class="small mute">10 random questions from every session</span></span><span class="score">${p.mock ? `Best ${p.mock.best}/${p.mock.total}` : ''}</span></a>
  <h2>Sources</h2><ul class="small">${(c.sources || []).map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')}</ul>
  <p><button class="ghost" id="del">Delete this pack</button></p>`;
  document.getElementById('del').onclick = async () => { if (confirm('Delete ' + c.name + '?')) { await api('/api/companies/' + slug, { method: 'DELETE' }); delete cache[slug]; location.hash = '#/'; } };
}

// ---------- Session: one continuous lesson page (dropdowns), then quiz ----------
async function session(slug, sid) {
  const c = await loadCo(slug); accent(c.accent); const s = c.sessions.find(x => x.id === sid); if (!s) return (location.hash = '#/c/' + slug);
  const cards = s.cards || [];
  const crumb = `<div class="crumb"><a href="#/">All</a> / <a href="#/c/${slug}">${esc(c.name)}</a> / ${esc(s.title)}</div>`;
  const read = new Set(((store.get(slug).read || {})[sid]) || []);
  const startQuiz = () => quiz(c, shuffle(s.quiz), crumb, s.title, r => { const p = store.get(slug); const old = p.sessions[sid]; p.sessions[sid] = { best: Math.max(old ? old.best : 0, r.score), total: r.total }; store.set(slug, p); }, '#/c/' + slug + '/s/' + sid);
  if (!cards.length) return startQuiz();
  $app.innerHTML = `${crumb}<h1>${esc(s.title)}</h1><p class="mute">${esc(s.summary)}</p>
  <div class="lessonbar"><span id="prog" class="small mute"></span><span class="tools"><button class="ghost sm" id="exp">Expand all</button><button class="ghost sm" id="col">Collapse all</button></span></div>
  <div class="bar"><i id="pbar"></i></div>
  <div class="lesson">${cards.map((k, i) => `<details class="topic" data-i="${i}"><summary><span class="chev" aria-hidden="true"></span><span class="ttl">${esc(k.front)}</span><span class="tick" aria-label="read"></span></summary><div class="tbody">${k.image ? `<p>${img(k.image, 'fimg')}</p>` : ''}<p>${esc(k.back)}</p></div></details>`).join('')}</div>
  <div class="card cta"><div><strong>Ready to test yourself?</strong><br><span class="small mute" id="ctasub"></span></div><button id="startq">Take the quiz</button></div>`;
  const topics = [...$app.querySelectorAll('.topic')];
  const update = () => {
    topics.forEach(t => t.classList.toggle('read', read.has(+t.dataset.i)));
    document.getElementById('prog').textContent = `${read.size} of ${cards.length} topics opened`;
    document.getElementById('pbar').style.width = read.size / cards.length * 100 + '%';
    document.getElementById('ctasub').textContent = read.size === cards.length ? `${s.quiz.length} questions. You have read everything.` : `${s.quiz.length} questions. Open the remaining topics first for the best score.`;
    const p = store.get(slug); p.read = p.read || {}; p.read[sid] = [...read]; store.set(slug, p);
  };
  topics.forEach(t => t.addEventListener('toggle', () => { if (t.open) { read.add(+t.dataset.i); update(); } }));
  document.getElementById('exp').onclick = () => topics.forEach(t => (t.open = true));
  document.getElementById('col').onclick = () => topics.forEach(t => (t.open = false));
  document.getElementById('startq').onclick = startQuiz;
  update();
}
async function mock(slug) {
  const c = await loadCo(slug); accent(c.accent);
  const qs = shuffle(c.sessions.flatMap(s => s.quiz)).slice(0, 10);
  quiz(c, qs, `<div class="crumb"><a href="#/c/${slug}">${esc(c.name)}</a> / Mock round</div>`, 'Mock round', r => { const p = store.get(slug); p.mock = { best: Math.max(p.mock ? p.mock.best : 0, r.score), total: r.total }; store.set(slug, p); }, '#/c/' + slug + '/mock');
}

// ---------- Quiz engine ----------
function quiz(c, qs, crumb, title, onDone, retryHref) {
  let n = 0, score = 0; const missed = [];
  const next = () => { n++; n < qs.length ? show() : finish(); };
  const finish = () => {
    onDone({ score, total: qs.length });
    const pct = score / qs.length;
    $app.innerHTML = `${crumb}<div class="card" style="text-align:center"><div class="big">${score}/${qs.length}</div><p>${pct === 1 ? 'Perfect round.' : pct >= .7 ? 'Nicely done. Review the misses below.' : 'Good start. Flip through the cards again and retry.'}</p>
    ${missed.length ? `<div style="text-align:left"><h2>Worth a second look</h2>${missed.map(q => `<p><strong>${esc(q.q)}</strong><br><span class="small mute">${esc(q.explanation || '')}</span></p>`).join('')}</div>` : ''}
    <div class="row" style="justify-content:center"><a class="btn ghost" href="#/c/${c.slug}">Back to plan</a><button id="again">Try again</button></div></div>`;
    document.getElementById('again').onclick = () => { if (location.hash === retryHref) route(); else location.hash = retryHref; };
  };
  const result = (ok, q, extra = '') => {
    if (ok) score++; else missed.push(q);
    const src = q.source ? ` <a href="${esc(q.source)}" target="_blank" rel="noopener noreferrer">Source</a>` : '';
    $app.querySelector('.qbody').insertAdjacentHTML('beforeend', `<div class="fb ${ok ? 'ok' : 'bad'}"><strong>${ok ? 'Correct.' : 'Not quite.'}</strong> ${extra}${esc(q.explanation || '')}${src}</div><p><button id="go">${n < qs.length - 1 ? 'Next question' : 'See results'}</button></p>`);
    document.getElementById('go').onclick = next; document.getElementById('go').focus();
  };
  const show = () => {
    const q = qs[n]; const bar = `<div class="bar"><i style="width:${n / qs.length * 100}%"></i></div><p class="small mute">${esc(title)}: question ${n + 1} of ${qs.length}</p>`;
    let body = '';
    if (q.type === 'tf') body = `<button class="opt" data-v="true">True</button><button class="opt" data-v="false">False</button>`;
    else if (q.type === 'match') body = '<p class="small mute">Pick one on the left, then its match on the right.</p><div class="match"><div class="col" id="L"></div><div class="col" id="R"></div></div>';
    else { const order = shuffle(q.options.map((t, k) => k)); body = order.map(k => `<button class="opt" data-k="${k}">${esc(q.options[k])}</button>`).join(''); }
    $app.innerHTML = `${crumb}${bar}<div class="card qbody">${q.image ? `<p style="text-align:center">${img(q.image, 'qimg')}</p>` : ''}<h2 style="margin-top:0">${esc(q.q)}</h2>${body}</div>`;
    if (q.type === 'match') return matchUI(q);
    const opts = [...$app.querySelectorAll('.opt')];
    opts.forEach(b => b.onclick = () => {
      const ok = q.type === 'tf' ? (b.dataset.v === 'true') === q.answer : Number(b.dataset.k) === q.answer;
      opts.forEach(o => { o.disabled = true; const right = q.type === 'tf' ? (o.dataset.v === 'true') === q.answer : Number(o.dataset.k) === q.answer; if (right) o.classList.add('ok'); });
      if (!ok) b.classList.add('bad'); result(ok, q);
    });
  };
  const matchUI = q => {
    const L = shuffle(q.pairs.map((p, k) => ({ t: p.left, k }))), R = shuffle(q.pairs.map((p, k) => ({ t: p.right, k })));
    const lc = document.getElementById('L'), rc = document.getElementById('R'); let sel = null, matched = 0, errors = 0;
    const mk = (col, it, side) => { const b = document.createElement('button'); b.className = 'chip'; b.textContent = it.t; b.dataset.k = it.k; b.dataset.side = side; col.appendChild(b); return b; };
    L.forEach(it => mk(lc, it, 'l')); R.forEach(it => mk(rc, it, 'r'));
    $app.querySelectorAll('.chip').forEach(b => b.onclick = () => {
      if (b.classList.contains('done')) return;
      if (b.dataset.side === 'l') { lc.querySelectorAll('.chip').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); sel = b; return; }
      if (!sel) return;
      if (sel.dataset.k === b.dataset.k) { sel.classList.remove('sel'); sel.classList.add('done'); b.classList.add('done'); sel = null; matched++; if (matched === q.pairs.length) result(errors === 0, q, errors ? `You needed ${errors} wrong guess${errors > 1 ? 'es' : ''}. ` : ''); }
      else { errors++; b.classList.add('wrong'); setTimeout(() => b.classList.remove('wrong'), 500); }
    });
  };
  show();
}

// ---------- Router ----------
async function route() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (!h[0]) await home();
    else if (h[0] === 'c' && h[2] === 's') await session(h[1], h[3]);
    else if (h[0] === 'c' && h[2] === 'mock') await mock(h[1]);
    else if (h[0] === 'c') await company(h[1]);
    else await home();
    window.scrollTo(0, 0);
  } catch (e) { $app.innerHTML = `<div class="err">${esc(e.message)}</div><p><a href="#/">Back home</a></p>`; }
}
window.addEventListener('hashchange', route); route();
