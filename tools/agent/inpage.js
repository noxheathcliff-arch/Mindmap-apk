/* Mode agent — bibliothèque injectée dans la page (window.AG).
   Agit sur la carte ouverte via R.agentHook ; chaque modification passe par mutate (Annuler marche). */
(() => {
  const AG = (window.AG = {});
  const H = () => { const h = window.R && R.agentHook; if (!h) throw new Error('aucune carte ouverte'); return h; };
  const S = () => R.store;
  let alias = { n: [], e: [] }; // n3 → id, e5 → id

  const rid = (k, a) => String(a); // ids réels (courts dans les fichiers de cours)
  const node = (a) => { const id = rid('n', a); const n = H().map.nodes.find((x) => x.id === id); if (!n) throw new Error('nœud ? ' + a); return n; };
  const edge = (a) => { const id = rid('e', a); const e = H().map.edges.find((x) => x.id === id); if (!e) throw new Error('lien ? ' + a); return e; };
  const an = (id) => id;
  const ae = (id) => id;
  const isTree = (e) => e.kind !== 'link' || e.wasTree;
  const sz = (n) => H().size(n);
  const ctr = (n) => { const s = sz(n); return { x: n.x + s.w / 2, y: n.y + s.h / 2 }; };
  const q = (s, k = 28) => { s = String(s || '').replace(/\s+/g, ' '); return s.length > k ? s.slice(0, k - 1) + '…' : s; };
  const r0 = Math.round;
  const edit = (fn, type = 'edit') => { const h = H(); h.mutate(() => { fn(); h.handMade(); }, { type }); };

  const kids = (id) => H().map.edges.filter((e) => isTree(e) && e.from === id).map((e) => e.to);
  const subtree = (id) => { const out = [], seen = new Set([id]); const st = [id]; while (st.length) { for (const k of kids(st.pop())) if (!seen.has(k)) { seen.add(k); out.push(k); st.push(k); } } return out; };

  /** état compact : nœuds puis liens, avec alias courts */
  AG.st = (full) => {
    const m = H().map;
    alias = { n: m.nodes.map((n) => n.id), e: m.edges.map((e) => e.id) };
    const L = [`# ${m.title} [${m.id}] ${m.nodes.length}n ${m.edges.length}e`];
    m.nodes.forEach((n) => { const s = sz(n); L.push(`${n.id} ${r0(n.x)},${r0(n.y)} ${r0(s.w)}x${r0(s.h)} ${n.type} "${q(n.title, full ? 200 : 40)}"${n.w ? ' w=' + n.w : ''}${n.fs ? ' fs=' + n.fs : ''}`); });
    m.edges.forEach((e) => L.push(`${e.id} ${e.from}>${e.to}${isTree(e) ? '' : ' ~'} "${q(e.label, full ? 200 : 46)}"${e.bend ? ` b=${r0(e.bend.x)},${r0(e.bend.y)}` : ''}`));
    return L.join('\n');
  };

  /* ---------- géométrie écran ---------- */
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const inter = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
  const area = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const poly = (path, k) => {
    // points du trait en coordonnées écran
    const len = path.getTotalLength(); const N = Math.max(8, Math.min(60, Math.ceil(len / 14)));
    const M = path.getScreenCTM(); const pts = [];
    for (let i = 0; i <= N; i++) { const p = path.getPointAtLength((len * i) / N); pts.push({ x: M.a * p.x + M.c * p.y + M.e, y: M.b * p.x + M.d * p.y + M.f }); }
    return pts;
  };
  const segX = (p1, p2, p3, p4) => {
    const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
    if (Math.abs(d) < 1e-9) return false;
    const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
    const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
    return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
  };
  const inside = (p, r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

  /** longueur visible d'un lien (hors des deux boîtes), en px monde */
  const freeLen = (e) => {
    const h = H(); const rec = h.st.edgeEls.get(e.id); if (!rec || !rec.path) return null;
    const k = h.st.view.k || 1;
    const a = h.st.els.get(e.from), b = h.st.els.get(e.to); if (!a || !b) return null;
    const ra = rectOf(a), rb = rectOf(b);
    const pts = poly(rec.path).filter((p) => !inside(p, ra) && !inside(p, rb));
    let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return L / k;
  };

  /** problèmes seulement. C clash, N libellé/nœud, L libellé/libellé, S lien trop court, T titre déborde, O nœuds superposés, X croisement */
  AG.chk = () => {
    const h = H(); const v0 = { ...h.st.view };
    if (v0.k < 0.5) { h.st.view.k = 0.6; h.applyView(); h.canvas.classList.remove('far'); }
    try { return chk(); } finally { if (v0.k < 0.5) { Object.assign(h.st.view, v0); h.applyView(); } }
  };
  const chk = () => {
    const h = H(), m = h.map, k = h.st.view.k || 1;
        const out = [];
    const nodes = m.nodes.map((n) => ({ n, el: h.st.els.get(n.id) })).filter((x) => x.el);
    nodes.forEach((x) => (x.r = rectOf(x.el)));
    const labs = [];
    for (const e of m.edges) {
      const rec = h.st.edgeEls.get(e.id); if (!rec || !rec.label || !rec.label.textContent || rec.label.offsetParent === null) continue;
      const r = rectOf(rec.label); if (!r.w) continue;
      labs.push({ e, r, rec });
      if (rec.label.classList.contains('clash')) out.push(`C ${ae(e.id)}`);
    }
    for (const l of labs) for (const x of nodes) if (x.n.id !== l.e.from && x.n.id !== l.e.to ? inter(l.r, x.r, -1) : area(l.r, x.r) > 0.25 * l.r.w * l.r.h) out.push(`N ${ae(l.e.id)}/${an(x.n.id)} ${r0(area(l.r, x.r) / k / k)}`);
    for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) if (inter(labs[i].r, labs[j].r, -1)) out.push(`L ${ae(labs[i].e.id)}/${ae(labs[j].e.id)}`);
    for (const l of labs) { const f = freeLen(l.e); const need = Math.max(l.r.w, l.r.h) / k; if (f != null && f < need + 12) out.push(`S ${ae(l.e.id)} ${r0(f)}<${r0(need + 12)}`); }
    for (const x of nodes) {
      const t = x.el.querySelector('.node-title');
      if (t && (t.scrollWidth > t.clientWidth + 2 || t.scrollHeight > t.clientHeight + 2)) out.push(`T ${an(x.n.id)}`);
    }
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (inter(nodes[i].r, nodes[j].r, 4 * k)) out.push(`O ${an(nodes[i].n.id)}/${an(nodes[j].n.id)}`);
    const P = m.edges.map((e) => { const rec = h.st.edgeEls.get(e.id); return rec && rec.path && rec.g.style.display !== 'none' ? { e, p: poly(rec.path) } : null; }).filter(Boolean);
    let nx = 0;
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j];
      if ([a.e.from, a.e.to].some((v) => v === b.e.from || v === b.e.to)) continue;
      let hit = false;
      for (let u = 1; u < a.p.length && !hit; u++) for (let v = 1; v < b.p.length && !hit; v++) if (segX(a.p[u - 1], a.p[u], b.p[v - 1], b.p[v])) hit = true;
      if (hit) { nx++; out.push(`X ${ae(a.e.id)}/${ae(b.e.id)}`); }
    }
    return out.length ? out.join('\n') + `\n= ${out.length} pb` : 'ok';
  };

  /* ---------- modifications directes ---------- */
  AG.mv = (id, x, y) => edit(() => {
    const n = node(id); const rel = /^[+-]/.test(String(x)) && String(x).length > 1 || /^[+-]/.test(String(y));
    const dx = rel ? +x : +x - n.x, dy = rel ? +y : +y - n.y;
    n.x += dx; n.y += dy;
  }, 'move');
  /** déplace le nœud ET tous ses descendants */
  AG.mvt = (id, dx, dy) => edit(() => { const n = node(id); for (const v of [n.id, ...subtree(n.id)]) { const t = node(v); t.x += +dx; t.y += +dy; } }, 'move');
  /** place le centre du nœud en (cx, cy) */
  AG.at = (id, cx, cy, tree) => edit(() => { const n = node(id); const c = ctr(n); const dx = +cx - c.x, dy = +cy - c.y; for (const v of tree ? [n.id, ...subtree(n.id)] : [n.id]) { const t = node(v); t.x += dx; t.y += dy; } }, 'move');
  AG.ttl = (id, t) => edit(() => { node(id).title = t; });
  AG.note = (id, t) => edit(() => { node(id).note = t; });
  AG.lbl = (id, t) => edit(() => { edge(id).label = t; });
  AG.w = (id, px) => edit(() => { const n = node(id); if (+px) n.w = +px; else delete n.w; });
  AG.sty = (id, kv) => edit(() => { const n = node(id); for (const [k, v] of Object.entries(kv)) { if (v === '' || v == null) delete n[k]; else n[k] = /^-?\d+(\.\d+)?$/.test(v) ? +v : v === 'true' ? true : v === 'false' ? false : v; } });
  AG.bend = (id, x, y) => edit(() => { const e = edge(id); if (x === 'x' || x == null) delete e.bend; else e.bend = { x: +x, y: +y }; delete e.via; });
  /** ancre d'un bout de lien : end a1|a2, side t|r|b|l (x = auto), t 0..1 le long du côté */
  AG.anc = (id, end, side, t = 0.5) => edit(() => { const e = edge(id); if (side === 'x' || side == null) delete e[end]; else e[end] = { s: side, t: +t }; });
  /** position écran (centre) d'un lien : libellé ou zone de clic ; 'a1'/'a2' = poignées du lien sélectionné */
  AG.ebox = (id) => {
    const c = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2), Math.round(r.width), Math.round(r.height)]; };
    if (id === 'a1' || id === 'a2') { const el = document.querySelector('.eh-' + id); return el && el.getClientRects().length ? c(el).join(' ') : 'aucune'; }
    const els = [...document.querySelectorAll('[data-edge="' + id + '"]')].filter((x) => x.getClientRects().length);
    return els.length ? els.map((x) => x.className.baseVal != null ? 'trait ' + c(x).join(' ') : 'libellé ' + c(x).join(' ')).join(' | ') : 'invisible';
  };
  AG.flip = (id) => edit(() => { const e = edge(id); [e.from, e.to] = [e.to, e.from]; });
  AG.add = (parent, title, label, cx, cy, type) => {
    let nid;
    edit(() => {
      const m = H().map, p = node(parent), pc = ctr(p);
      const n = S().newNode({ type: type || 'notion', title, x: 0, y: 0 });
      m.nodes.push(n); nid = n.id;
      const s = { w: 160, h: 44 };
      n.x = (cx != null ? +cx : pc.x + 220) - s.w / 2; n.y = (cy != null ? +cy : pc.y) - s.h / 2;
      m.edges.push({ id: 'e' + Math.random().toString(36).slice(2, 9), from: p.id, to: n.id, kind: 'tree', label: label || '' });
    }, 'add');
    AG.st();
    return an(nid);
  };
  AG.link = (a, b, label) => { edit(() => { H().map.edges.push({ id: 'e' + Math.random().toString(36).slice(2, 9), from: node(a).id, to: node(b).id, kind: 'link', label: label || '' }); }, 'add'); AG.st(); return ae(H().map.edges[H().map.edges.length - 1].id); };
  AG.del = (id) => { edit(() => { const m = H().map; const ei = m.edges.findIndex((e) => e.id === rid('e', id)); if (ei >= 0 && !m.nodes.some((n) => n.id === rid('n', id))) { m.edges.splice(ei, 1); return; } const n = node(id); m.nodes.splice(m.nodes.indexOf(n), 1); m.edges = m.edges.filter((e) => e.from !== n.id && e.to !== n.id); }, 'delete'); AG.st(); };

  /** disposition en orbite : enfants (et leurs sous-arbres) autour du parent, rayon r, de a0° à a1° (0 = droite, 90 = bas) */
  AG.orbit = (parent, r, a0 = 0, a1 = 360, list) => edit(() => {
    const p = node(parent), pc = ctr(p);
    const ks = list ? list.map((x) => node(x).id) : kids(p.id);
    const full = Math.abs(+a1 - +a0) >= 360;
    const n = ks.length, step = n <= 1 ? 0 : (+a1 - +a0) / (full ? n : n - 1);
    ks.forEach((id, i) => {
      const ang = ((+a0 + step * i) * Math.PI) / 180;
      const c = ctr(node(id)); const tx = pc.x + +r * Math.cos(ang), ty = pc.y + +r * Math.sin(ang);
      const dx = tx - c.x, dy = ty - c.y;
      for (const v of [id, ...subtree(id)]) { const t = node(v); t.x += dx; t.y += dy; }
    });
  }, 'move');

  /** éventail moléculaire : enfants de id posés en arc dans le prolongement grand-parent → id (racine : cercle complet).
      r = distance des centres, spread = ouverture en degrés, rot = rotation en degrés */
  AG.fan = (id, r, spread, rot = 0) => edit(() => {
    const n = node(id), c = ctr(n);
    const pe = H().map.edges.find((e) => isTree(e) && e.to === n.id);
    const ks = kids(n.id); if (!ks.length) return;
    let base = 0, sp = +spread || 360;
    if (pe) { const g = ctr(node(pe.from)); base = Math.atan2(c.y - g.y, c.x - g.x) * 180 / Math.PI; } else sp = +spread || 360;
    const full = sp >= 360, k = ks.length;
    const step = k <= 1 ? 0 : sp / (full ? k : k - 1);
    const a0 = base + +rot - (full || k <= 1 ? 0 : sp / 2);
    ks.forEach((kid, i) => {
      const ang = ((a0 + step * i) * Math.PI) / 180, kc = ctr(node(kid));
      const dx = c.x + +r * Math.cos(ang) - kc.x, dy = c.y + +r * Math.sin(ang) - kc.y;
      for (const v of [kid, ...subtree(kid)]) { const t = node(v); t.x += dx; t.y += dy; }
    });
  }, 'move');

  /** rangement moléculaire : titre au centre, branches en secteurs proportionnels à leur taille,
      anneaux elliptiques (rx, ry par niveau), sens horaire depuis start°. Puis écarte les chevauchements. */
  AG.mol = (rx = 330, ry = 190, start = -90, root) => {
    const m = H().map;
    const R0 = root ? node(root) : m.nodes.find((n) => !m.edges.some((e) => isTree(e) && e.to === n.id));
    const leaves = (id) => { const k = kids(id); return k.length ? k.reduce((s, c) => s + leaves(c), 0) : 1; };
    edit(() => {
      const c0 = ctr(R0);
      const place = (id, d, a0, a1) => {
        const k = kids(id); const tot = k.reduce((s, c) => s + leaves(c), 0); let a = a0;
        for (const c of k) {
          const span = ((a1 - a0) * leaves(c)) / tot, mid = a + span / 2, t = node(c), s = sz(t);
          const rad = (mid * Math.PI) / 180;
          t.x = c0.x + +rx * d * Math.cos(rad) - s.w / 2; t.y = c0.y + +ry * d * Math.sin(rad) - s.h / 2;
          place(c, d + 1, a, a + span); a += span;
        }
      };
      place(R0.id, 1, +start, +start + 360);
      relax(R0.id, 60);
    }, 'move');
    return 'ok';
  };
  /** écarte les nœuds qui se touchent : le plus loin du centre recule le long de son rayon */
  const relax = (rootId, iters = 40, gap = 24) => {
    const m = H().map, c0 = ctr(node(rootId));
    for (let it = 0; it < iters; it++) {
      let moved = false;
      for (let i = 0; i < m.nodes.length; i++) for (let j = i + 1; j < m.nodes.length; j++) {
        const A = m.nodes[i], B = m.nodes[j], sa = sz(A), sb = sz(B);
        const ox = Math.min(A.x + sa.w, B.x + sb.w) - Math.max(A.x, B.x) + gap, oy = Math.min(A.y + sa.h, B.y + sb.h) - Math.max(A.y, B.y) + gap;
        if (ox <= 0 || oy <= 0) continue;
        const ca = ctr(A), cb = ctr(B);
        const far = Math.hypot(ca.x - c0.x, ca.y - c0.y) > Math.hypot(cb.x - c0.x, cb.y - c0.y) ? A : B;
        if (far.id === rootId) continue;
        const cf = ctr(far), d = Math.hypot(cf.x - c0.x, cf.y - c0.y) || 1;
        const step = Math.min(ox, oy) / 2 + 2;
        for (const v of [far.id, ...subtree(far.id)]) { const t = node(v); t.x += ((cf.x - c0.x) / d) * step; t.y += ((cf.y - c0.y) / d) * step; }
        moved = true;
      }
      if (!moved) break;
    }
  };
  AG.relax = (gap) => { const m = H().map; const R0 = m.nodes.find((n) => !m.edges.some((e) => isTree(e) && e.to === n.id)); edit(() => relax(R0.id, 60, gap ? +gap : 24), 'move'); return 'ok'; };

  /** règle « allonger si nécessaire » : pour chaque lien dont le libellé ne tient pas, éloigne l'enfant (et son sous-arbre) du strict nécessaire */
  AG.grow = (only) => {
    const h = H(), k = h.st.view.k || 1; const moved = [];
    const list = only ? [edge(only)] : h.map.edges;
    edit(() => {
      for (const e of list) {
        const rec = h.st.edgeEls.get(e.id); if (!rec || !rec.label || !rec.label.textContent) continue;
        const r = rectOf(rec.label); const need = Math.max(r.w, r.h) / k + 16; const f = freeLen(e);
        if (f == null || f >= need) continue;
        const a = ctr(node(e.from)), b = ctr(node(e.to)); const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const by = need - f; const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
        for (const v of [e.to, ...subtree(e.to)]) { const t = node(v); t.x += ux * by; t.y += uy * by; }
        moved.push(`${ae(e.id)}+${r0(by)}`);
      }
    }, 'move');
    return moved.join(' ') || 'rien';
  };

  /** élargit les nœuds dont le titre déborde, du strict nécessaire */
  AG.fitw = () => {
    const h = H(), k = h.st.view.k || 1, out = [];
    edit(() => { for (const n of h.map.nodes) { const el = h.st.els.get(n.id), t = el && el.querySelector('.node-title'); if (!t) continue; const over = t.scrollWidth - t.clientWidth; if (over > 2 || t.scrollHeight > t.clientHeight + 2) { n.w = Math.round(sz(n).w + Math.max(over, 16) + 6); out.push(n.id + '=' + n.w); } } });
    return out.join(' ') || 'rien';
  };
  /** boîte d'écran d'un nœud / libellé (pour la souris) */
  AG.box = (id) => {
    const h = H();
    const nid = rid('n', id); if (h.st.els.get(nid)) { const r = rectOf(h.st.els.get(nid)); return [r0(r.x + r.w / 2), r0(r.y + r.h / 2), r0(r.w), r0(r.h)]; }
    const rec = h.st.edgeEls.get(rid('e', id)); if (rec) { const r = rectOf(rec.label); return [r0(r.x + r.w / 2), r0(r.y + r.h / 2), r0(r.w), r0(r.h)]; }
    throw new Error('? ' + id);
  };
  AG.fit = () => { H().fit(false, 1.1); return 'k=' + H().st.view.k.toFixed(2); };
  /** zoom k centré sur un nœud (ou sur le point monde x,y) */
  AG.zoom = (k, id, y) => {
    const h = H(), r = h.canvas.getBoundingClientRect(); let c;
    if (id == null) { const v = h.st.view; c = { x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - v.y) / v.k }; } else if (y != null) c = { x: +id, y: +y }; else c = ctr(node(id));
    Object.assign(h.st.view, { k: +k, x: r.width / 2 - c.x * +k, y: r.height / 2 - c.y * +k }); h.applyView();
    return 'k=' + (+k).toFixed(2);
  };
  AG.undo = () => { H().undo(); return 'ok'; };
  AG.tidy = (mode) => { H().tidy(mode || undefined); return 'ok'; };
  AG.dump = () => { const m = H().map; return JSON.stringify({ id: m.id, nodes: m.nodes, edges: m.edges, layout: m.layout, arranged: m.arranged, keepPos: m.keepPos, linkVer: m.linkVer }); };
})();
