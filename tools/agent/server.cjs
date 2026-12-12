#!/usr/bin/env node
/* Mode agent — serveur : sert l'app, garde un Chromium mobile (Pixel 7) ouvert, exécute des commandes courtes.
   Lancer :  node tools/agent/server.cjs [--video DIR] &      puis :  tools/agent/a 'open m-plan-a; st; chk'
   Voir tools/agent/README.md. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const APP_PORT = +process.env.AGENT_APP_PORT || 8123;
const CMD_PORT = +process.env.AGENT_PORT || 7777;
const OUT = process.env.AGENT_OUT || path.join(os.tmpdir(), 'agent');
fs.mkdirSync(OUT, { recursive: true });
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const VIDEO = arg('--video');

/* ---------- serveur statique ---------- */
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
}).listen(APP_PORT, '127.0.0.1');

/* ---------- découpe des commandes ---------- */
function split(src) {
  const cmds = []; let cur = []; let tok = null; let qch = null;
  const push = () => { if (tok !== null) { cur.push(tok); tok = null; } };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    // « js … » : tout le reste de la ligne, brut
    if (!qch && tok === null && !cur.length && src.startsWith('js ', i)) { const e = src.indexOf('\n', i); cmds.push(['js', src.slice(i + 3, e < 0 ? src.length : e)]); i = e < 0 ? src.length : e; continue; }
    if (qch) { if (c === '\\' && src[i + 1] === qch) { tok += qch; i++; } else if (c === qch) qch = null; else tok += c; continue; }
    if (c === '"' || c === "'" || c === '«') { qch = c === '«' ? '»' : c; if (tok === null) tok = ''; continue; }
    if (c === ';' || c === '\n') { push(); if (cur.length) cmds.push(cur); cur = []; continue; }
    if (/\s/.test(c)) { push(); continue; }
    tok = (tok || '') + c;
  }
  push(); if (cur.length) cmds.push(cur);
  return cmds;
}

let browser, ctx, page;
const LIB = fs.readFileSync(path.join(__dirname, 'inpage.js'), 'utf8');

async function boot() {
  browser = await chromium.launch();
  ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block', ...(VIDEO ? { recordVideo: { dir: VIDEO, size: { width: 412, height: 839 } } } : {}) });
  await ctx.addInitScript(LIB);
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.goto(`http://127.0.0.1:${APP_PORT}/`);
  await page.waitForFunction(() => window.R && R.store && R.store.data && R.store.data.maps && R.store.data.maps.length > 0, null, { timeout: 30000 });
  await page.evaluate(() => { const s = R.store.data.settings; s.onboarded = true; for (const c of R.store.data.courses) { s.studyBy = s.studyBy || {}; } R.store.changed('settings'); });
  await page.waitForTimeout(1500); await closeDialogs();
}
async function closeDialogs() {
  for (let i = 0; i < 3; i++) {
    const b = page.locator('.dialog button:has-text("Passer"), .dialog button:has-text("Plus tard"), .dialog button:has-text("Réviser")').first();
    if (await b.count()) { await b.click().catch(() => {}); await page.waitForTimeout(250); } else break;
  }
}
const ev = (fn, ...a) => page.evaluate(({ fn, a }) => { const r = AG[fn](...a); return r === undefined ? 'ok' : r; }, { fn, a });
const resolvePt = async (a, b) => (/^[ne]\d+$|^[a-z]/i.test(a) && b === undefined) || (/^[a-z]/i.test(a)) ? (await ev('box', a)).slice(0, 2) : [+a, +b];

async function settle() { await page.waitForTimeout(120); }

/* Ce que l'agent voit = ce que l'utilisateur recevra : un navigateur neuf (stockage vide) recharge
   le cours livré, ouvre la carte et compare positions, tailles, liens et diagnostic. */
const SIG = () => { const m = R.agentHook.map; return JSON.stringify([m.nodes.map((n) => [n.id, Math.round(n.x), Math.round(n.y), n.w, n.h, n.title]), m.edges.map((e) => [e.id, e.from, e.to, e.kind, !!e.wasTree, e.label || '', e.bend || 0, e.a1 || 0, e.a2 || 0]), !!m.arranged, m.linkVer || 0]); };
async function verify(id) {
  const a = await page.evaluate(SIG);
  const c2 = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
  try {
    await c2.addInitScript(LIB); const p2 = await c2.newPage();
    await p2.goto(`http://127.0.0.1:${APP_PORT}/`);
    await p2.waitForFunction(() => window.R && R.store && R.store.data && R.store.data.maps && R.store.data.maps.length > 0, null, { timeout: 30000 });
    await p2.evaluate((id) => { location.hash = '#/carte/' + id; }, id);
    await p2.waitForFunction((id) => window.R && R.agentHook && R.agentHook.map.id === id, id, { timeout: 10000 });
    await p2.waitForTimeout(800);
    const b = await p2.evaluate(SIG); const k = await p2.evaluate(() => AG.chk());
    return (a === b ? 'vérif : IDENTIQUE chez un utilisateur neuf' : 'vérif : DIFFÉRENT chez un utilisateur neuf !') + ' · chk ' + k;
  } finally { await c2.close(); }
}

/* ---------- commandes ---------- */
const C = {
  async ls(f) { return page.evaluate((f) => R.store.data.maps.filter((m) => !f || (m.title + m.id).toLowerCase().includes(f.toLowerCase())).map((m) => `${m.id} "${m.title}" ${m.nodes.length}n`).join('\n'), f || ''); },
  async open(id, mode) {
    await page.evaluate(([id, mode]) => { location.hash = '#/carte/' + id + (mode === 'plan' ? '/plan' : ''); }, [id, mode]);
    await page.waitForFunction((id) => window.R && R.agentHook && R.agentHook.map.id === id, id, { timeout: 10000 });
    await closeDialogs(); await page.waitForTimeout(500);
    return ev('st');
  },
  async mode(m) { await page.evaluate((m) => R.agentHook.setMode(m), m); await settle(); return 'ok'; },
  async st(full) { return ev('st', !!full); },
  async chk() { await settle(); return ev('chk'); },
  async verif() { return verify(await page.evaluate(() => R.agentHook.map.id)); },
  mv: (id, x, y) => ev('mv', id, x, y), mvt: (id, dx, dy) => ev('mvt', id, dx, dy), at: (id, x, y, t) => ev('at', id, x, y, !!t),
  ttl: (id, ...t) => ev('ttl', id, t.join(' ')), note: (id, ...t) => ev('note', id, t.join(' ')), lbl: (id, ...t) => ev('lbl', id, t.join(' ')),
  w: (id, px) => ev('w', id, px), bend: (id, x, y) => ev('bend', id, x, y), flip: (id) => ev('flip', id), ebox: (id) => ev('ebox', id), anc: (id, end, side, t) => ev('anc', id, end, side, t),
  sty: (id, ...kv) => ev('sty', id, Object.fromEntries(kv.map((s) => s.split('=')))),
  add: (p, t, l, x, y, type) => ev('add', p, t, l, x ?? null, y ?? null, type), link: (a, b, l) => ev('link', a, b, l), del: (id) => ev('del', id),
  mol: (rx, ry, st, root) => ev('mol', rx ?? 330, ry ?? 190, st ?? -90, root), relax: (g) => ev('relax', g),
  fan: (id, r, sp, rot) => ev('fan', id, r, sp, rot ?? 0),
  orbit: (p, r, a0, a1, ...list) => ev('orbit', p, r, a0 ?? 0, a1 ?? 360, list.length ? list : undefined),
  grow: (id) => ev('grow', id), fit: () => ev('fit'), zoom: (k, id) => ev('zoom', k, id), undo: () => ev('undo'), tidy: (m) => ev('tidy', m), box: (id) => ev('box', id).then((b) => b.join(' ')),
  /* souris / doigt — coordonnées écran CSS (412x839) ou id de nœud/lien */
  async tap(a, b) { const [x, y] = await resolvePt(a, b); await page.mouse.click(x, y); await settle(); return `tap ${x},${y}`; },
  async dbl(a, b) { const [x, y] = await resolvePt(a, b); await page.mouse.dblclick(x, y); await settle(); return 'ok'; },
  async drag(x1, y1, x2, y2, steps = 12) { await page.mouse.move(+x1, +y1); await page.mouse.down(); await page.mouse.move(+x2, +y2, { steps: +steps }); await page.mouse.up(); await settle(); return 'ok'; },
  async dragn(id, dx, dy, steps = 12) { const [x, y] = await ev('box', id); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + +dx / 2, y + +dy / 2, { steps: +steps }); await page.mouse.move(x + +dx, y + +dy, { steps: +steps }); await page.mouse.up(); await settle(); return 'ok'; },
  async wheel(x, y, dy) { await page.mouse.move(+x, +y); await page.mouse.wheel(0, +dy); await settle(); return 'ok'; },
  async key(k) { await page.keyboard.press(k); await settle(); return 'ok'; },
  async type(...t) { await page.keyboard.type(t.join(' ')); return 'ok'; },
  async click(sel) { await page.locator(sel).first().click(); await settle(); return 'ok'; },
  async wait(ms) { await page.waitForTimeout(+ms); return 'ok'; },
  /** capture JPEG ; shot [nom] [échelle] [id…] — avec des ids, recadre sur ces éléments */
  async shot(name = 'shot', scale = '1', ...ids) {
    await closeDialogs(); await settle();
    const f = path.join(OUT, name.replace(/[^\w.-]/g, '_') + '.jpg');
    let clip;
    if (ids.length) {
      const bs = []; for (const id of ids) bs.push(await ev('box', id));
      const x0 = Math.min(...bs.map((b) => b[0] - b[2] / 2)) - 24, y0 = Math.min(...bs.map((b) => b[1] - b[3] / 2)) - 24;
      const x1 = Math.max(...bs.map((b) => b[0] + b[2] / 2)) + 24, y1 = Math.max(...bs.map((b) => b[1] + b[3] / 2)) + 24;
      clip = { x: Math.max(0, x0), y: Math.max(0, y0), width: Math.min(412, x1) - Math.max(0, x0), height: Math.min(839, y1) - Math.max(0, y0) };
    }
    await page.screenshot({ path: f, type: 'jpeg', quality: 60, scale: scale === '2' ? 'device' : 'css', clip });
    return f;
  },
  async js(...src) { const r = await page.evaluate(src.join(' ')); return typeof r === 'string' ? r : JSON.stringify(r); },
  /** réécrit la carte ouverte dans un fichier de cours (positions, tailles, libellés) ; save [fichier] */
  async save(file = 'cours/cours-droit-consommation.json') {
    const m = JSON.parse(await ev('dump'));
    const fp = path.join(ROOT, file); const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const t = d.maps.find((x) => x.id === m.id); if (!t) throw new Error('carte absente du fichier : ' + m.id);
    const keep = new Set(['id', 'type', 'title', 'note', 'x', 'y', 'w', 'h', 'r', 'fs', 'font', 'bold', 'pre', 'color', 'em', 'collapsed', 'logic', 'ref', 'refNode', 'img']);
    t.nodes = m.nodes.map((n) => Object.fromEntries(Object.entries(n).filter(([k, v]) => keep.has(k) && v !== undefined && v !== null && v !== '' && !(k === 'collapsed' && !v)).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 10) / 10 : v])));
    // liens écrits EXACTEMENT comme vus par l'agent (kind + wasTree) : une carte arranged n'est plus
    // migrée chez l'utilisateur, donc remettre 'tree' ici changerait le tracé et les libellés chez lui
    t.edges = m.edges.map((e) => { const o = {}; for (const k of ['id', 'from', 'to', 'kind', 'wasTree', 'label', 'group', 'join', 'a1', 'a2', 'bend', 'via', 'style']) if (e[k] !== undefined && e[k] !== null && e[k] !== '' && e[k] !== false) o[k] = e[k]; if (o.bend) o.bend = { x: Math.round(o.bend.x), y: Math.round(o.bend.y) }; return o; });
    if (m.linkVer) t.linkVer = m.linkVer; else delete t.linkVer;
    t.arranged = true; t.needsLayout = false; delete t.layoutPick;
    fs.writeFileSync(fp, JSON.stringify(d, null, 1) + '\n');
    // nouvelle version du cours livré : rev + 1 (CLAUDE.md)
    const ap = path.join(ROOT, 'js/app.js'); let s = fs.readFileSync(ap, 'utf8');
    let rev = null;
    s = s.replace(/\{ key: '[^']+', rev: (\d+), file: '([^']+)'/g, (all, r, f) => { if (f !== file) return all; rev = +r + 1; return all.replace('rev: ' + r, 'rev: ' + rev); });
    if (rev) fs.writeFileSync(ap, s);
    return `sauvé ${m.id} → ${file}${rev ? ' (rev ' + rev + ')' : ''}\n` + await verify(m.id);
  },
  /** recharge la bibliothèque inpage.js sans relancer le navigateur */
  async lib() { await page.evaluate(fs.readFileSync(path.join(__dirname, 'inpage.js'), 'utf8')); return 'lib ok'; },
  async quit() { setTimeout(async () => { await ctx.close(); await browser.close(); process.exit(0); }, 50); return 'bye' + (VIDEO ? ' (vidéo dans ' + VIDEO + ')' : ''); },
};

async function run(src) {
  const out = [];
  for (const [cmd, ...a] of split(src)) {
    let f = C[cmd];
    // toute fonction de inpage.js (window.AG) est appelable directement, arguments en texte
    if (!f && (await page.evaluate((c) => !!(window.AG && typeof AG[c] === 'function'), cmd))) f = (...a) => ev(cmd, ...a);
    if (!f) { out.push(`? ${cmd}`); continue; }
    try { const r = await f(...a); if (r && r !== 'ok') out.push(String(r)); } catch (e) { out.push(`! ${cmd}: ${String(e.message).split('\n')[0]}`); break; }
  }
  return out.join('\n') || 'ok';
}

boot().then(() => {
  http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c));
    req.on('end', async () => { const r = await run(body); res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(r + '\n'); });
  }).listen(CMD_PORT, '127.0.0.1', () => console.log(`agent prêt : ${CMD_PORT} (app ${APP_PORT}, sorties ${OUT})`));
}).catch((e) => { console.error(e); process.exit(1); });
