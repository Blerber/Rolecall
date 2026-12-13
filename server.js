// Rolecall: zero-dependency local server (Node 18+).
// Serves the UI, stores generated company packs in data/companies/, and
// generates new packs from a company's public site + recent news using Claude.
const http = require('http');
const fs = require('fs');
const path = require('path');

// --- tiny .env loader (no dependencies) ---
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.MODEL || 'claude-sonnet-5-5';
const PUBLIC = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data', 'companies');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = req => new Promise((resolve, reject) => {
  let b = ''; req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { reject(e); } });
});

// --- fetching helpers ---
async function getText(url, ms = 12000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RolecallBot/0.1; personal study tool)', 'Accept': 'text/html,application/xhtml+xml,application/xml' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { text: await r.text(), url: r.url };
  } finally { clearTimeout(t); }
}
const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
function htmlToText(html) {
  return decode(html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function pickImages(html, base) {
  const out = [];
  const add = (u, alt) => { try { const abs = new URL(decode(u), base).href; if (/^https?:/.test(abs) && !/\.(svg|ico|gif)(\?|$)/i.test(abs) && !/sprite|pixel|tracking|1x1|favicon/i.test(abs) && !out.some(o => o.url === abs)) out.push({ url: abs, alt: (alt || '').trim() }); } catch {} };
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/gi)) add(m[1], 'Page image');
  for (const m of html.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/gi)) add(m[1], 'Page image');
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = (m[0].match(/\bsrc=["']([^"']+)["']/i) || [])[1]; const alt = (m[0].match(/\balt=["']([^"']*)["']/i) || [])[1];
    if (src && !src.startsWith('data:') && alt) add(src, alt);
    if (out.length >= 12) break;
  }
  return out.slice(0, 12);
}
function pickLinks(html, base) {
  const host = new URL(base).host; const seen = new Set(); const out = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(decode(m[1]), base); if (u.host !== host || seen.has(u.pathname)) continue;
      if (/about|who-we|what-we|product|service|mission|vision|strateg|our-|news|impact/i.test(u.pathname) && !/\.(pdf|jpg|png)$/i.test(u.pathname)) { seen.add(u.pathname); out.push(u.href); }
    } catch {}
    if (out.length >= 5) break;
  }
  return out;
}
async function getNews(name) {
  try {
    const { text } = await getText(`https://news.google.com/rss/search?q=${encodeURIComponent('"' + name + '"')}&hl=en-SG&gl=SG&ceid=SG:en`);
    return [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10).map(m => {
      const g = tag => decode(((m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)) || [])[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
      return { title: g('title'), url: g('link'), date: g('pubDate'), source: g('source') };
    }).filter(n => n.title);
  } catch { return []; }
}

// --- Claude ---
async function claude(system, user, maxTokens = 9000) {
  if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('No ANTHROPIC_API_KEY set. Copy .env.example to .env and add your key, then restart.'), { code: 400 });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] })
  });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error('Claude API: ' + (j.error && j.error.message || r.status)), { code: 502 });
  return j.content.map(c => c.text || '').join('');
}
const parseJson = t => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < 0) throw new Error('Model did not return JSON'); return JSON.parse(t.slice(a, b + 1)); };

const SYSTEM = `You build study packs that help a job candidate learn a company before an interview. Use ONLY the supplied source material (website text, news headlines). Never invent facts; if the sources do not support a fact, leave it out. Questions must be factual, unambiguous and answerable from the pack. Write in a clear, calm, friendly tone. Output a single JSON object and nothing else.`;

function buildPrompt(name, role, site, pages, images, news) {
  return `Company: ${name}
Candidate role focus: ${role}
Official site: ${site}

SOURCE PAGES (url then text):
${pages.map(p => `--- ${p.url}\n${p.text.slice(0, 6000)}`).join('\n\n')}

CANDIDATE IMAGES (index: url | alt):
${images.map((im, i) => `${i}: ${im.url} | ${im.alt}`).join('\n') || '(none)'}

RECENT NEWS (index: title | source | date):
${news.map((n, i) => `${i}: ${n.title} | ${n.source} | ${n.date}`).join('\n') || '(none)'}

Return JSON with this shape:
{
 "tagline": "company motto or one-line description",
 "mission": "string", "vision": "string or empty",
 "overview": "2-3 sentence plain summary",
 "accent": "#hex colour that suits the brand",
 "sessions": [ exactly 5, ids and titles: {"id":"who","title":"Who they are"}, {"id":"products","title":"Products & services"}, {"id":"strategy","title":"Strategy & goals"}, {"id":"news","title":"Latest news"}, {"id":"interview","title":"Interview angles for ${role}"} each with:
   "summary": "1-2 sentences",
   "cards": [4-6 flashcards {"front":"question/term","back":"answer","image":null or index into CANDIDATE IMAGES}],
   "quiz": [5-6 questions, varied types, each with "explanation" and optional "image": index into CANDIDATE IMAGES or null]
 ]
}
Question types:
 {"type":"mcq","q":"...","options":["a","b","c","d"],"answer":0}
 {"type":"tf","q":"statement","answer":true}
 {"type":"match","q":"Match each ... ","pairs":[{"left":"..","right":".."} x4]}
 {"type":"scenario","q":"a realistic ${role} interview-style question","options":[4 options],"answer":0}
Rules: use at least one of each of mcq, tf and match across the pack; the "interview" session should be mostly scenario questions; the "news" session must be based only on the news headlines and cite "newsIndex" (index into RECENT NEWS) per question where relevant. Shuffle which option index is correct.`;
}

async function generate({ company, website, role }) {
  const name = String(company || '').trim().slice(0, 80);
  if (!name) throw Object.assign(new Error('Company name required'), { code: 400 });
  role = String(role || 'Product / Project Management').slice(0, 80);
  let site = String(website || '').trim();
  if (!site) {
    const guess = await claude('Reply with only the official homepage URL (https://...) of the company. No other text.', name, 60);
    site = (guess.match(/https?:\/\/[^\s"'<>]+/) || [])[0] || '';
  }
  if (!/^https?:\/\//.test(site)) site = 'https://' + site;
  const home = await getText(site);
  const pages = [{ url: home.url, text: htmlToText(home.text) }];
  let images = pickImages(home.text, home.url);
  const subs = await Promise.allSettled(pickLinks(home.text, home.url).map(u => getText(u)));
  for (const s of subs) if (s.status === 'fulfilled') { pages.push({ url: s.value.url, text: htmlToText(s.value.text) }); images = images.concat(pickImages(s.value.text, s.value.url)); }
  const seen = new Set(); images = images.filter(i => !seen.has(i.url) && seen.add(i.url)).slice(0, 20);
  const news = await getNews(name);
  const raw = await claude(SYSTEM, buildPrompt(name, role, home.url, pages, images, news));
  const g = parseJson(raw);
  const img = i => (Number.isInteger(i) && images[i]) ? { url: images[i].url, alt: images[i].alt || name } : null;
  for (const s of g.sessions || []) {
    for (const c of s.cards || []) c.image = img(c.image);
    for (const q of s.quiz || []) { q.image = img(q.image); if (Number.isInteger(q.newsIndex) && news[q.newsIndex]) q.source = news[q.newsIndex].url; delete q.newsIndex; }
  }
  const pack = { slug: slugify(name), name, website: home.url, role, sample: false, generatedAt: new Date().toISOString(), ...g,
    sources: [...pages.map(p => ({ title: p.url, url: p.url })), ...news.slice(0, 6).map(n => ({ title: n.title, url: n.url }))] };
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, pack.slug + '.json'), JSON.stringify(pack, null, 2));
  return pack;
}

// --- routes ---
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/companies') {
      fs.mkdirSync(DATA, { recursive: true });
      const list = fs.readdirSync(DATA).filter(f => f.endsWith('.json')).map(f => {
        const c = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
        return { slug: c.slug, name: c.name, tagline: c.tagline, accent: c.accent, sample: !!c.sample, role: c.role, generatedAt: c.generatedAt };
      });
      return send(res, 200, { companies: list, hasKey: !!process.env.ANTHROPIC_API_KEY });
    }
    let m = p.match(/^\/api\/companies\/([a-z0-9-]+)$/);
    if (req.method === 'GET' && m) {
      const f = path.join(DATA, m[1] + '.json');
      return fs.existsSync(f) ? send(res, 200, fs.readFileSync(f)) : send(res, 404, { error: 'Not found' });
    }
    if (req.method === 'DELETE' && m) {
      const f = path.join(DATA, m[1] + '.json'); if (fs.existsSync(f)) fs.unlinkSync(f); return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/generate') {
      return send(res, 200, await generate(await readBody(req)));
    }
    if (req.method === 'GET') {
      const rel = p === '/' ? 'index.html' : p.slice(1);
      const f = path.normalize(path.join(PUBLIC, rel));
      if (f.startsWith(PUBLIC + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream');
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    send(res, e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message || 'Server error' });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Rolecall running at http://localhost:${PORT}  (live generation: ${process.env.ANTHROPIC_API_KEY ? 'on' : 'off, add ANTHROPIC_API_KEY to .env'})`));
