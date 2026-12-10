/* Pioneer — moteur de rangement (v2)
   Loi de Tesler : c'est l'application qui absorbe la complexité de la disposition.

   Ce que l'on optimise, dans l'ordre (études de lisibilité des diagrammes) :
   1. aucun lien ne traverse un nœud, aucun libellé ne masque un texte ;
   2. le moins de croisements possible (Purchase 1997 : l'esthétique qui pèse le plus sur la
      compréhension ; Ware et al. 2002 : croisements et continuité des chemins) ;
   3. un sens de lecture constant : l'ordre des frères = l'ordre du cours (jamais permuté),
      groupes séparés par l'espace (proximité, Gestalt), structure plus aérée ;
   4. une carte lisible d'un coup d'œil sur l'écran réel (échelle d'ajustement).

   Quatre dispositions candidates, notées puis comparées (« libre » est préférée tant qu'elle reste propre) :
   - « libre » : rendu fait à la main — base centrée sans colonnes, léger désordre déterministe,
     éventail, liens en bouquet ; l'amplitude baisse si un lien traverse un nœud ;
   - « droite » : arbre horizontal (lecture gauche → droite, haut → bas) — la plus familière ;
   - « centrée » : racine au centre, branches de part et d'autre, ordre horaire (convention
     des cartes mentales), utile quand la racine a beaucoup de branches ;
   - « pyramide » : de haut en bas, pour les petites hiérarchies larges et peu profondes.
   Les frères sont empilés par contours (Reingold–Tilford, tailles variables, van der Ploeg
   2014) : un petit sous-arbre se glisse à côté d'un grand sans espace perdu. */
(function (R) {
  'use strict';

  /* Paramètres — valeurs réglées sur le banc d'essai (16 cartes réelles + cartes générées) */
  const P = {
    depthGap: 96,     // parent → enfants (droite / centrée) : place pour les libellés
    downGap: 64,      // pyramide : entre deux niveaux
    leafGap: 32,      // entre deux feuilles sœurs (au-dessus de la distance de sécurité)
    sibGap: 32,       // entre deux sœurs qui ont des enfants
    structGap: 40,    // entre deux branches de structure (sections, sous-sections)
    cousinGap: 32,    // entre deux groupes voisins, aux niveaux plus profonds
    downSibGap: 24,   // pyramide : entre deux sœurs
    rootGap: 96,      // entre deux arbres indépendants
    // « vers le bas » : parties côte à côte sous la racine, chacune en grappe (molécule)
    treeColGap: 72,   // entre deux parties voisines
    treeGap: 40,      // bas du parent → haut du premier enfant (air de lecture entre niveaux)
    treeSib: 24,      // entre deux feuilles sœurs d'une liste
    treeGroup: 40,    // après une sœur qui a des enfants (on change de groupe)
    treeSpine: 22,    // l'arête verticale part à cette distance du bord gauche du parent
    treeStub: 28,     // longueur minimale du trait horizontal qui mène à l'enfant
    molGap: 34,       // bord du parent → bord de l'enfant (place pour la courbe)
    molPad: 18,       // marge autour de chaque nœud posé
    molSpread: 125,   // demi-ouverture max de l'atome (degrés autour de la direction d'arrivée)
    molStep: 32,      // demi-ouverture ajoutée par enfant
    molLane: 220,     // couloir laissé libre pour le lien entrant
    molTry: 7,        // pas angulaire quand une place est prise (degrés)
    molJa: 10,        // léger désordre déterministe (degrés, stable d'un rangement à l'autre)
    molJy: 18,
    molLight: 0.34,   // une partie pèse au plus ce tiers de la plus grosse → elle peut graviter au-dessus de la racine
    w: {              // poids de la note globale (plus bas = mieux)
      // échelle commune : 1 croisement ≈ 300 px de renvoi à suivre des yeux (Ware et al. 2002 :
      // longueur et croisements pèsent sur le suivi d'un chemin) ; 1 nœud traversé ≈ 5 croisements
      hit: 60,        // lien qui traverse un nœud (masque un texte)
      cross: 12,      // croisement entre un renvoi et un autre lien
      over: 10,       // trait collé à un autre lien (par 100 px), branche et renvoi du même nœud compris
      label: 25,      // libellé qui recouvre un nœud ou un autre libellé
      len: 4,         // longueur des renvois (par 100 px)
      fit: 20,        // -log(échelle d'ajustement) : passer de 50 % à 80 % vaut ~2 croisements
      amb: 4,         // voisins de colonne de groupes différents trop proches (proximité ambiguë)
      seq: 12,        // bonus par étape rangée en séquence (méthode, chronologie)
      reach: 1.5,     // arcs hiérarchiques très longs (par 100 px au-delà de 220 px)
      aspect: 6,      // écart de forme avec l'écran (|log| du rapport des proportions)
      // familiarité ; « libre » est préférée (rendu fait à la main) tant qu'elle reste propre :
      // les contraintes (nœud traversé, libellé masqué, croisement) pèsent bien plus lourd
      mode: { right: 0, balanced: 15, down: 10, organic: -18, tree: -60 },
    },
  };
  // rôle de lecture de chaque type : structure, contenu, appui (exemple, source…), synthèse
  P.satIndent = 16;   // un appui (exemple, arrêt, citation…) se décale comme une annotation
  P.satGap = 24;      // deux appuis consécutifs se serrent (ils forment un bloc), à la distance de sécurité
  P.summaryGap = 32;  // « À retenir » se détache de ce qui précède
  P.seq = 1;          // séquences (méthodes, chronologies) en ligne
  const SUPPORT = new Set(['juris', 'doctrine', 'texte', 'citation', 'personne', 'etude']);
  const role = (n) => (!n ? 'core' : R.store.TYPES[n.type] && R.store.TYPES[n.type].rank ? 'struct' : n.type === 'retenir' ? 'summary' : SUPPORT.has(n.type) ? 'support' : 'core');
  /** Espace de recherche de l'optimiseur : chaque disposition est affinée sur ces réglages */
  const SEARCH = {
    depthGap: [88, 96, 112],
    cousinGap: [32, 40, 48],
    leafGap: [32, 40],
    structGap: [32, 40, 48],
    satIndent: [0, 16, 32],
    seq: [1, 0],
  };
  const GAP_X = P.depthGap, GAP_Y = 16, GAP_ROOT = P.rootGap; // compatibilité
  const SEQ = { gap: 40 }; // séquence : écart entre deux étapes (place pour la flèche)

  /** Gabarits par apparence (marges, bornes de largeur) — reflètent editor.css. La typographie (police, corps,
      gras) vient de R.store.styleOf : chasse moyenne = corps × cw de la police, interligne = corps × 1.3. */
  const BOX = {
    notion: { pad: 43, base: 27, min: 64, max: 260 },
    struct: { pad: 43, base: 27, min: 120, max: 340 },
    idee:   { pad: 31, base: 22, min: 64, max: 260 },
    ref:    { pad: 33, base: 22, min: 64, max: 260 },
  };

  /** Estimation de taille hors DOM (seed, import, vignettes, avant la première mesure) */
  function estimate(n, map) {
    const S = R.store;
    const T = S.TYPES[n.type] || {};
    const sty = S.styleOf(n, map);
    const B = T.rank ? BOX.struct : BOX[sty.look];
    const cw = sty.fs * sty.font.cw * (sty.bold ? 1.07 : 1);
    const pre = sty.prefix ? (T.kicker || '').length + 5 : 0;
    const len = (n.title || 'Sans titre').length + pre;
    const w = sty.w || Math.min(B.max, Math.max(B.min, len * cw + B.pad));
    const perLine = Math.max(4, Math.floor((w - B.pad) / cw));
    const lines = Math.max(1, Math.ceil(len / perLine));
    const top = ((T.kicker && !sty.prefix) || n.note || (n.review && n.review.rating)) ? 18 : 0;
    const h = Math.max(sty.h, Math.round(B.base + top + lines * sty.fs * 1.3));
    return { w, h };
  }
  /** Libellé d'un lien : une ligne jusqu'à LABEL_W px, au-delà il passe à la ligne (une petite phrase
      tient sur deux lignes) — reflète .edge-label (max-width) dans editor.css */
  const LABEL_W = 240;
  const labelSize = (text) => {
    const w = Math.round(String(text).length * 5.6 + 18); // recalibré sur les libellés mesurés (11 px)
    return { w: Math.min(w, LABEL_W), h: 19 + (Math.ceil(w / LABEL_W) - 1) * 14 };
  };

  /* ------------------------------------------------------------------ */
  /* Géométrie des liens (partagée par l'éditeur, les vignettes et la note) */
  /* ------------------------------------------------------------------ */
  const DIRS = { r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] };
  /** Arrondi réel d'un nœud (editor.css : notion --shape-l 16, idée --shape-m 12, référence 4 ;
      réglage « Arrondi » du nœud sinon), borné par la demi-taille comme le fait le navigateur */
  const LOOK_R = { notion: 16, idee: 12, ref: 4 };
  function radiusOf(n, s) {
    let r = Number.isFinite(n.r) ? n.r : null;
    if (r === null) { try { r = LOOK_R[S.styleOf(n).look]; } catch (e) { r = 12; } }
    return Math.max(0, Math.min(r == null ? 12 : r, s.w / 2, s.h / 2));
  }
  /** Colle un point du côté `side` sur le contour arrondi du nœud : dans un coin, il glisse vers
      l'intérieur jusqu'à l'arc (le trait reste soudé au nœud, même dans l'arrondi) */
  function hug(n, s, p, side) {
    const r = radiusOf(n, s);
    if (!r) return p;
    const vert = side === 'l' || side === 'r';
    const along = vert ? p[1] - n.y : p[0] - n.x, len = vert ? s.h : s.w;
    const d = along < r ? r - along : along > len - r ? along - (len - r) : 0;
    if (d <= 0) return p;
    const inset = r - Math.sqrt(Math.max(0, r * r - Math.min(d, r) ** 2));
    const q = p.slice();
    if (side === 'r') q[0] -= inset; else if (side === 'l') q[0] += inset;
    else if (side === 'b') q[1] -= inset; else q[1] += inset;
    return q;
  }
  function sidePoint(n, s, side) {
    if (side === 'r') return [n.x + s.w, n.y + s.h / 2];
    if (side === 'l') return [n.x, n.y + s.h / 2];
    if (side === 'b') return [n.x + s.w / 2, n.y + s.h];
    return [n.x + s.w / 2, n.y];
  }
  /** Cubique p1 → p2, tangentes d1 (sortie) et d2 (entrée), longueur des poignées c */
  function cubic(p1, d1, p2, d2, c) {
    const c1 = [p1[0] + d1[0] * c, p1[1] + d1[1] * c];
    const c2 = [p2[0] + d2[0] * c, p2[1] + d2[1] * c];
    const at = (t) => {
      const u = 1 - t;
      return [
        u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0],
        u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1],
      ];
    };
    return { p1, p2, d1, d2, c1, c2, at, d: `M${p1[0]},${p1[1]} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}` };
  }
  const handle = (p1, p2) => Math.max(24, Math.min(140, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 0.45));
  function sample(cv, n = 16) {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(cv.at(i / n));
    return pts;
  }
  const polyLen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };

  /** Côtés d'attache d'un lien hiérarchique, selon la disposition */
  function treeSides(mode, a, sa, b, sb, top = false) {
    if (mode === 'down') return b.y + sb.h / 2 >= a.y + sa.h / 2 ? ['b', 't'] : ['t', 'b'];
    if (mode === 'tree' && isIndented(a, sa, b, sb)) return ['b', 'l'];
    const gap = 6;
    if (b.x >= a.x + sa.w + gap) return ['r', 'l'];
    if (b.x + sb.w <= a.x - gap) return ['l', 'r'];
    return b.y + sb.h / 2 > a.y + sa.h / 2 ? ['b', 't'] : ['t', 'b'];
  }
  /**
   * Polyligne à coins arrondis (connecteurs d'organigramme) : { d, at(t) } comme une courbe.
   * pts : sommets ; r : rayon des coins.
   */
  function elbow(pts, r = 10) {
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
      const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const rr = Math.min(r, l1 / 2, l2 / 2);
      if (rr < 0.5) { d += ` L${b[0]},${b[1]}`; continue; }
      const p = [b[0] - ((b[0] - a[0]) / l1) * rr, b[1] - ((b[1] - a[1]) / l1) * rr];
      const q = [b[0] + ((c[0] - b[0]) / l2) * rr, b[1] + ((c[1] - b[1]) / l2) * rr];
      d += ` L${p[0]},${p[1]} Q${b[0]},${b[1]} ${q[0]},${q[1]}`;
    }
    const z = pts[pts.length - 1];
    d += ` L${z[0]},${z[1]}`;
    const segs = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); segs.push(l); total += l; }
    const at = (t) => {
      let k = t * total;
      for (let i = 0; i < segs.length; i++) {
        if (k <= segs[i] || i === segs.length - 1) { const f = segs[i] ? Math.min(1, k / segs[i]) : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]; }
        k -= segs[i];
      }
      return z;
    };
    return { d, at, p1: pts[0], p2: z };
  }
  /** « Vers le bas », sous une partie : l'enfant est en dessous et décalé à droite de l'arête */
  const spineX = (a, sa) => a.x + Math.min(P.treeSpine, sa.w / 2);
  const isIndented = (a, sa, b, sb) => b.x >= spineX(a, sa) + 8 && b.y + sb.h / 2 >= a.y + sa.h + 4;
  /** Liste indentée : arête verticale sous le parent, puis trait horizontal vers l'enfant. cv.lt :
      position du libellé, au milieu du trait horizontal (il se lit entre l'arête et l'enfant) */
  function spineCurve(a, sa, b, sb) {
    const sx = spineX(a, sa), p1 = hug(a, sa, [sx, a.y + sa.h], 'b'), cy = b.y + sb.h / 2;
    const cv = elbow([p1, [sx, cy], [b.x, cy]]);
    const stub = b.x - sx, total = cy - p1[1] + stub;
    cv.lt = total > 0 ? 1 - stub / 2 / total : 0.5;
    return cv;
  }
  /** Pyramide : parent → bus horizontal à mi-hauteur → enfant (bus partagé par les frères) */
  function busDown(p1, p2, busY) {
    if (Math.abs(p1[0] - p2[0]) < 1) return elbow([p1, p2]);
    return elbow([p1, [p1[0], busY], [p2[0], busY], p2]);
  }

  /**
   * Séquences repérées sur la carte (enfants alignés en ligne à droite du parent) :
   * enfant → frère précédent. at : id → {x, y, w, h}.
   */
  function sequencePrev(map, at, mode = map.layout) {
    const out = new Map();
    if (mode === 'down' || mode === 'tree') return out;
    const kids = new Map();
    for (const e of map.edges) if (e.kind === 'tree') { if (!kids.has(e.from)) kids.set(e.from, []); kids.get(e.from).push(e.to); }
    for (const [pid, ids] of kids) {
      if (ids.length < 3) continue;
      const p = at.get(pid);
      const ks = ids.map((i) => at.get(i));
      if (!p || ks.some((k) => !k)) continue;
      if (ks.some((k) => Math.abs(k.y - ks[0].y) > 1 || k.x < p.x + p.w)) continue;
      ks.sort((a, b) => a.x - b.x);
      for (let i = 1; i < ks.length; i++) out.set(ks[i].id, ks[i - 1].id);
    }
    return out;
  }
  /* ---- Stabilisateur et tracé manuel ------------------------------------
     calm(cv, k) : 0 = courbe telle quelle, 1 = coude orthogonal propre ; entre les deux, les deux
     tracés sont échantillonnés à abscisse égale, mélangés, puis relissés (Catmull-Rom). */
  const snapDir = (v) => (Math.abs(v[0]) >= Math.abs(v[1]) ? [Math.sign(v[0]) || 1, 0] : [0, Math.sign(v[1]) || 1]);
  /** Coude orthogonal entre p1 (sortie d1) et p2 (entrée par d2, tourné vers l'extérieur du nœud) */
  function orthoOf(p1, d1, p2, d2, r = 14, opt = {}) {
    const h1 = !!d1[0], h2 = !!d2[0];
    let pts;
    // bus : coordonnée imposée du tronc (fratrie d'un même parent → un seul tronc, des embranchements nets)
    // lanes : tronçons déjà tracés par d'autres liens → on décale le nôtre au lieu de le superposer
    const lane = (v, axis, a, b) => {
      const L = opt.lanes;
      if (!L || !L.length) return v;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const busy = (x) => L.some((q) => q.axis === axis && q.src !== opt.src && Math.abs(q.v - x) < 9 && q.hi > lo + 4 && q.lo < hi - 4);
      for (const k of [0, 12, -12, 24, -24, 36, -36]) if (!busy(v + k)) return v + k;
      return v;
    };
    if (h1 && h2) {
      let mx = opt.bus != null ? opt.bus : (p1[0] + p2[0]) / 2;
      if (opt.bus == null) mx = lane(mx, 'v', p1[1], p2[1]);
      pts = [p1, [mx, p1[1]], [mx, p2[1]], p2];
    } else if (!h1 && !h2) {
      let my = opt.bus != null ? opt.bus : (p1[1] + p2[1]) / 2;
      if (opt.bus == null) my = lane(my, 'h', p1[0], p2[0]);
      pts = [p1, [p1[0], my], [p2[0], my], p2];
    }
    else if (h1) pts = [p1, [p2[0], p1[1]], p2];
    else pts = [p1, [p1[0], p2[1]], p2];
    pts = pts.filter((q, i) => !i || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.5);
    const o = elbow(pts, r);
    // libellé : au milieu du dernier tronçon, propre à ce lien (jamais sur un tronc partagé)
    let tot = 0;
    for (let i = 1; i < pts.length; i++) tot += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const n = pts.length - 1, last = Math.hypot(pts[n][0] - pts[n - 1][0], pts[n][1] - pts[n - 1][1]);
    o.stub = tot ? (tot - last / 2) / tot : 0.5;
    o.pts = pts;
    return o;
  }
  /** Points échantillonnés à abscisse curviligne régulière */
  function resample(cv, n) {
    const raw = sample(cv, n * 3), acc = [0];
    for (let i = 1; i < raw.length; i++) acc.push(acc[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
    const L = acc[acc.length - 1] || 1, out = [];
    for (let k = 0, j = 1; k <= n; k++) {
      const want = (k / n) * L;
      while (j < raw.length - 1 && acc[j] < want) j++;
      const f = acc[j] - acc[j - 1] ? (want - acc[j - 1]) / (acc[j] - acc[j - 1]) : 0;
      out.push([raw[j - 1][0] + (raw[j][0] - raw[j - 1][0]) * f, raw[j - 1][1] + (raw[j][1] - raw[j - 1][1]) * f]);
    }
    return out;
  }
  /** Courbe lisse passant par des points (Catmull-Rom → cubiques) : { d, at } */
  function through(pts) {
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    const n = pts.length - 1;
    const at = (t) => { const x = Math.max(0, Math.min(1, t)) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f]; };
    return { d, at, p1: pts[0], p2: pts[n] };
  }
  function calm(cv, k, rects, ends, opt = {}) {
    if (!(k > 0) || !cv || !cv.at) return cv;
    const p1 = cv.at(0), p2 = cv.at(1);
    if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) < 4) return cv;
    const d1 = cv.d1 || snapDir([cv.at(0.03)[0] - p1[0], cv.at(0.03)[1] - p1[1]]);
    const d2 = cv.d2 || snapDir([cv.at(0.97)[0] - p2[0], cv.at(0.97)[1] - p2[1]]);
    const o = orthoOf(p1, snapDir(d1), p2, snapDir(d2), 6 + 14 * k, opt);
    // un coude qui traverserait un nœud (renvois contournants) : on garde le trajet calculé
    if (rects && sample(o, 24).some((q, i) => i > 1 && i < 23 && rects.some((r) => !(ends && ends.includes(r.id)) && inRect(q, r, -2)))) return cv;
    // tronçons occupés : le suivant se range à côté
    if (opt.lanes && o.pts) for (let i = 1; i < o.pts.length; i++) {
      const a = o.pts[i - 1], b = o.pts[i];
      if (Math.abs(a[0] - b[0]) < 0.5) opt.lanes.push({ axis: 'v', v: a[0], lo: Math.min(a[1], b[1]), hi: Math.max(a[1], b[1]), src: opt.src });
      else if (Math.abs(a[1] - b[1]) < 0.5) opt.lanes.push({ axis: 'h', v: a[1], lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]), src: opt.src });
    }
    const lt = k >= 0.5 ? o.stub : null;
    if (k >= 0.97) return Object.assign(o, { d1, d2, lt });
    const N = 24, A = resample(cv, N), B = resample(o, N);
    const out = through(A.map((a, i) => [a[0] + (B[i][0] - a[0]) * k, a[1] + (B[i][1] - a[1]) * k]));
    return Object.assign(out, { d1, d2, lt });
  }
  /** Point d'ancrage choisi à la main : côté s (t|r|b|l) et position t (0–1) le long de ce côté */
  function anchorPoint(n, s, a) {
    // n'importe où sur le côté, coins compris : dans l'arrondi, le point suit l'arc
    const t = Math.max(0, Math.min(1, a.t == null ? 0.5 : a.t));
    const p = a.s === 'l' ? [n.x, n.y + s.h * t] : a.s === 'r' ? [n.x + s.w, n.y + s.h * t]
      : a.s === 't' ? [n.x + s.w * t, n.y] : [n.x + s.w * t, n.y + s.h];
    return hug(n, s, p, a.s);
  }
  /** Ancre la plus proche d'un point (aimantée au bord du nœud, milieux à ±4 %) */
  function nearestAnchor(n, s, p) {
    const c = [
      ['l', Math.abs(p[0] - n.x), (p[1] - n.y) / s.h], ['r', Math.abs(p[0] - n.x - s.w), (p[1] - n.y) / s.h],
      ['t', Math.abs(p[1] - n.y), (p[0] - n.x) / s.w], ['b', Math.abs(p[1] - n.y - s.h), (p[0] - n.x) / s.w],
    ].sort((x, y) => x[1] - y[1])[0];
    let t = Math.max(0, Math.min(1, c[2]));
    if (Math.abs(t - 0.5) < 0.04) t = 0.5;
    return { s: c[0], t: Math.round(t * 100) / 100 };
  }
  /**
   * Tracé d'un lien retouché : ancres a1/a2 (sinon le côté calculé), forme (courbe, droite, coude)
   * et point de courbure bend (décalage depuis le milieu des ancres). base : tracé automatique.
   */
  function manualCurve(e, a, sa, b, sb, base) {
    const st = e.style || {};
    const p1 = e.a1 ? anchorPoint(a, sa, e.a1) : (base ? base.at(0) : [a.x + sa.w, a.y + sa.h / 2]);
    const p2 = e.a2 ? anchorPoint(b, sb, e.a2) : (base ? base.at(1) : [b.x, b.y + sb.h / 2]);
    const d1 = e.a1 ? DIRS[e.a1.s] : (base && base.d1) || snapDir([p2[0] - p1[0], p2[1] - p1[1]]);
    const d2 = e.a2 ? DIRS[e.a2.s] : (base && base.d2) || snapDir([p1[0] - p2[0], p1[1] - p2[1]]);
    const m = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
    const shape = st.shape || 'auto';
    // points de passage libres : le trait passe par chacun, dans l'ordre
    if (e.via && e.via.length) return Object.assign(throughCurve(p1, d1, p2, d2, e.via.map((q) => viaPoint(p1, p2, q)), shape), { d1, d2 });
    if (shape === 'straight' && !e.bend) return Object.assign(elbow([p1, p2]), { d1, d2 });
    if (shape === 'elbow') {
      if (!e.bend) return Object.assign(orthoOf(p1, d1, p2, d2, 14), { d1, d2 });
      const k = [m[0] + e.bend.x, m[1] + e.bend.y];
      const pts = d1[0] ? [p1, [k[0], p1[1]], [k[0], p2[1]], p2] : [p1, [p1[0], k[1]], [p2[0], k[1]], p2];
      return Object.assign(elbow(pts, 14), { d1, d2 });
    }
    if (e.bend) {
      // la courbe passe par le point de courbure (quadratique « par le point » → cubique)
      const k = [m[0] + e.bend.x, m[1] + e.bend.y];
      if (shape === 'straight') return Object.assign(elbow([p1, k, p2], 18), { d1, d2 });
      const q = [2 * k[0] - m[0], 2 * k[1] - m[1]];
      const c1 = [p1[0] + (q[0] - p1[0]) * 2 / 3, p1[1] + (q[1] - p1[1]) * 2 / 3], c2 = [p2[0] + (q[0] - p2[0]) * 2 / 3, p2[1] + (q[1] - p2[1]) * 2 / 3];
      const at = (t) => { const u = 1 - t; return [0, 1].map((i) => u * u * u * p1[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * p2[i]); };
      return { p1, p2, d1, d2, c1, c2, at, d: `M${p1[0]},${p1[1]} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}` };
    }
    if (base && !e.a1 && !e.a2 && shape === 'auto') return base;
    return cubic(p1, d1, p2, d2, handle(p1, p2));
  }

  /**
   * Points de passage d'un lien (e.via) : repère attaché aux ancres — u le long de p1 → p2,
   * v en travers, tous deux en fraction de la longueur. Le tracé suit donc les nœuds qu'on
   * déplace (il s'étire, tourne, se resserre) au lieu de rester cloué dans le vide.
   */
  function viaFrame(p1, p2) {
    let dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    if (Math.hypot(dx, dy) < 1) { dx = 1; dy = 0; }
    return [dx, dy];
  }
  function viaPoint(p1, p2, q) {
    const [dx, dy] = viaFrame(p1, p2);
    return [p1[0] + q.u * dx - q.v * dy, p1[1] + q.u * dy + q.v * dx];
  }
  function toVia(p1, p2, p) {
    const [dx, dy] = viaFrame(p1, p2), l2 = dx * dx + dy * dy;
    const rx = p[0] - p1[0], ry = p[1] - p1[1];
    const r = (x) => Math.round(x * 1000) / 1000;
    return { u: r((rx * dx + ry * dy) / l2), v: r((ry * dx - rx * dy) / l2) };
  }
  /** Rang où insérer un point saisi en p sur la ligne p1 → via… → p2 (segment le plus proche) */
  function viaInsertAt(p1, p2, pts, p) {
    const P = [p1, ...pts, p2];
    let best = 0, bd = Infinity;
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2));
      const d = Math.hypot(a[0] + vx * t - p[0], a[1] + vy * t - p[1]);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  /**
   * Tracé passant par des points : courbe = spline de Catmull-Rom (tangentes de départ et
   * d'arrivée imposées par les ancres), droite = polyligne aux coins arrondis, coude = marches
   * orthogonales qui touchent chaque point.
   */
  function throughCurve(p1, d1, p2, d2, pts, shape) {
    const P = [p1, ...pts, p2].filter((q, i, A) => !i || i === A.length - 1 || Math.hypot(q[0] - A[i - 1][0], q[1] - A[i - 1][1]) > 0.5);
    if (shape === 'straight') return elbow(P, 18);
    if (shape === 'elbow') {
      const out = [P[0]];
      let horiz = !!d1[0];
      for (let i = 1; i < P.length; i++) {
        const c = out[out.length - 1], t = P[i];
        if (i === P.length - 1) horiz = !d2[0]; // on arrive dans l'axe de l'ancre d'arrivée
        out.push(horiz ? [t[0], c[1]] : [c[0], t[1]], t);
        horiz = !horiz;
      }
      return elbow(out.filter((q, i, A) => !i || Math.hypot(q[0] - A[i - 1][0], q[1] - A[i - 1][1]) > 0.5), 14);
    }
    const n = P.length - 1, T = [];
    const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let i = 0; i <= n; i++) {
      if (i === 0) { const l = dist(P[0], P[1]); T.push([d1[0] * l, d1[1] * l]); }
      else if (i === n) { const l = dist(P[n - 1], P[n]); T.push([-d2[0] * l, -d2[1] * l]); }
      else T.push([(P[i + 1][0] - P[i - 1][0]) / 2, (P[i + 1][1] - P[i - 1][1]) / 2]);
    }
    const segs = [];
    let d = `M${P[0][0]},${P[0][1]}`, total = 0;
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[i + 1];
      const c1 = [a[0] + T[i][0] / 3, a[1] + T[i][1] / 3], c2 = [b[0] - T[i + 1][0] / 3, b[1] - T[i + 1][1] / 3];
      d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${b[0]},${b[1]}`;
      const l = dist(a, b) || 0.001;
      segs.push({ a, b, c1, c2, l }); total += l;
    }
    const at = (t) => {
      let k = Math.max(0, Math.min(1, t)) * total;
      for (let i = 0; i < segs.length; i++) {
        const g = segs[i];
        if (k <= g.l || i === segs.length - 1) {
          const f = Math.min(1, k / g.l), u = 1 - f;
          return [0, 1].map((j) => u * u * u * g.a[j] + 3 * u * u * f * g.c1[j] + 3 * u * f * f * g.c2[j] + f * f * f * g.b[j]);
        }
        k -= g.l;
      }
      return P[n];
    };
    return { p1: P[0], p2: P[n], at, d };
  }

  /** Courbe d'un lien hiérarchique (ou d'un lien sans contrainte) */
  /** Pyramide : parents dont la fratrie de feuilles est rangée en colonne (même x, à droite du centre) */
  function leafCols(pairs, at) {
    const kids = new Map(), parents = new Set(pairs.map((p) => p[0]));
    for (const [f, t] of pairs) { if (!kids.has(f)) kids.set(f, []); kids.get(f).push(t); }
    const out = new Set();
    for (const [f, ch] of kids) {
      const a = at(f);
      if (!a || ch.length < 3 || ch.some((c) => parents.has(c))) continue;
      const xs = ch.map((c) => at(c)).filter(Boolean).map((r) => r.x);
      if (xs.length === ch.length && Math.max(...xs) - Math.min(...xs) < 1.5 && xs[0] > a.x + a.w / 2) out.add(f);
    }
    return out;
  }
  function treeCurve(mode, a, sa, b, sb, top = false, col = false) {
    const [s1, s2] = treeSides(mode, a, sa, b, sb, top);
    if (mode === 'tree' && s1 === 'b' && s2 === 'l') return spineCurve(a, sa, b, sb);
    if (mode === 'down') {
      // colonne de feuilles : tronc vertical sous le parent, puis l'enfant par son flanc gauche
      const cx = a.x + sa.w / 2, off = b.x - cx;
      if (b.y >= a.y + sa.h + 4 && off > COL_IN - 3 && (off < COL_IN + 3 || (col && off < COL_IN + 300))) {
        const cy = b.y + sb.h / 2, cv = elbow([[cx, a.y + sa.h], [cx, cy], [b.x, cy]]);
        // libellé au milieu du bras horizontal : il dit à quel enfant il va
        const total = cy - a.y - sa.h + off;
        cv.lt = total > 0 ? 1 - off / 2 / total : 0.5;
        return cv;
      }
      const p1 = sidePoint(a, sa, s1), p2 = sidePoint(b, sb, s2);
      return busDown(p1, p2, p1[1] + (p2[1] - p1[1]) / 2);
    }
    const p1 = sidePoint(a, sa, s1), p2 = sidePoint(b, sb, s2);
    // libre : les départs s'étalent sur le flanc du parent selon la hauteur de l'enfant
    // (les courbes ne naissent pas toutes du même point, comme tracées à la main)
    if ((mode === 'organic' || mode === 'tree') && (s1 === 'l' || s1 === 'r')) {
      // jusque dans l'arrondi des coins : le départ y suit l'arc (hug), soudé au nœud
      const lim = Math.max(0, sa.h / 2 - 4);
      p1[1] += Math.max(-lim, Math.min(lim, (p2[1] - p1[1]) * 0.3));
      const q1 = hug(a, sa, p1, s1); p1[0] = q1[0];
      // et partent déjà orientés vers leur enfant (bouquet) : les courbes d'une grande fratrie
      // divergent dès le départ au lieu de courir côte à côte
      const dx = Math.abs(p2[0] - p1[0]) || 1, sl = Math.max(-1.1, Math.min(1.1, (p2[1] - p1[1]) / dx));
      const n = Math.hypot(1, sl);
      return cubic(p1, [DIRS[s1][0] / n, sl / n], p2, DIRS[s2], handle(p1, p2));
    }
    return cubic(p1, DIRS[s1], p2, DIRS[s2], handle(p1, p2));
  }

  const inRect = (p, r, pad) => p[0] > r.x - pad && p[0] < r.x + r.w + pad && p[1] > r.y - pad && p[1] < r.y + r.h + pad;
  function segCross(a, b, c, d) {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }
  const bboxOf = (P) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of P) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; } return [x0, y0, x1, y1]; };
  function polyCross(A, B, bA, bB) {
    bA = bA || bboxOf(A); bB = bB || bboxOf(B);
    if (bA[2] < bB[0] || bB[2] < bA[0] || bA[3] < bB[1] || bB[3] < bA[1]) return 0;
    let n = 0;
    for (let i = 0; i < A.length - 1; i++) {
      const a = A[i], b = A[i + 1];
      const ax0 = Math.min(a[0], b[0]), ax1 = Math.max(a[0], b[0]), ay0 = Math.min(a[1], b[1]), ay1 = Math.max(a[1], b[1]);
      if (ax1 < bB[0] || ax0 > bB[2] || ay1 < bB[1] || ay0 > bB[3]) continue;
      for (let j = 0; j < B.length - 1; j++) {
        const c = B[j], d = B[j + 1];
        if (Math.max(c[0], d[0]) < ax0 || Math.min(c[0], d[0]) > ax1 || Math.max(c[1], d[1]) < ay0 || Math.min(c[1], d[1]) > ay1) continue;
        if (segCross(a, b, c, d)) n++;
      }
    }
    return n;
  }
  /** Grille des segments des liens déjà tracés (cellules de 64 px), tenue à jour au fil des appels :
      le comptage des croisements ne teste que les segments voisins (cartes de 1 000 nœuds). */
  function segGrid(polys) {
    const C = 64;
    const g = polys._sgrid || (polys._sgrid = { cells: new Map(), n: 0 });
    for (; g.n < polys.length; g.n++) {
      const pts = polys[g.n].pts;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], q = pts[i];
        const cx0 = Math.floor(Math.min(p[0], q[0]) / C), cx1 = Math.floor(Math.max(p[0], q[0]) / C);
        const cy0 = Math.floor(Math.min(p[1], q[1]) / C), cy1 = Math.floor(Math.max(p[1], q[1]) / C);
        for (let x = cx0; x <= cx1; x++) for (let y = cy0; y <= cy1; y++) {
          const k = x + ',' + y;
          let list = g.cells.get(k);
          if (!list) g.cells.set(k, (list = []));
          list.push([g.n, p, q]);
        }
      }
    }
    return g.cells;
  }
  /** Croisements d'une polyligne avec les liens tracés : au plus `cap` par lien, liens exclus par skipPoly(i) */
  function crossCount(pts, polys, skipPoly, cap = 2) {
    const cells = segGrid(polys), C = 64;
    const per = new Map(), seen = new Set();
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const cx0 = Math.floor(Math.min(a[0], b[0]) / C), cx1 = Math.floor(Math.max(a[0], b[0]) / C);
      const cy0 = Math.floor(Math.min(a[1], b[1]) / C), cy1 = Math.floor(Math.max(a[1], b[1]) / C);
      seen.clear();
      for (let x = cx0; x <= cx1; x++) for (let y = cy0; y <= cy1; y++) {
        const list = cells.get(x + ',' + y);
        if (!list) continue;
        for (const seg of list) {
          if (seen.has(seg) || skipPoly(seg[0]) || (per.get(seg[0]) || 0) >= cap) continue;
          seen.add(seg);
          if (segCross(a, b, seg[1], seg[2])) per.set(seg[0], (per.get(seg[0]) || 0) + 1);
        }
      }
    }
    let n = 0;
    for (const v of per.values()) n += v;
    return n;
  }
  /** Index spatial des nœuds (cellules de 96 px), mis en cache sur le tableau de rectangles */
  const rectGrids = new WeakMap();
  function rectsNear(all, pts, pad) {
    const C = 96;
    let g = rectGrids.get(all);
    if (!g) {
      g = new Map();
      for (const r of all) for (let x = Math.floor(r.x / C); x <= Math.floor((r.x + r.w) / C); x++) for (let y = Math.floor(r.y / C); y <= Math.floor((r.y + r.h) / C); y++) {
        const k = x + ',' + y; if (!g.has(k)) g.set(k, []); g.get(k).push(r);
      }
      rectGrids.set(all, g);
    }
    const out = new Set();
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      for (let x = Math.floor((Math.min(p[0], q[0]) - pad) / C); x <= Math.floor((Math.max(p[0], q[0]) + pad) / C); x++)
        for (let y = Math.floor((Math.min(p[1], q[1]) - pad) / C); y <= Math.floor((Math.max(p[1], q[1]) + pad) / C); y++) {
          const list = g.get(x + ',' + y); if (list) for (const r of list) out.add(r);
        }
    }
    return out;
  }
  /** Une polyligne touche-t-elle le rectangle r agrandi de pad ? (Liang–Barsky, segment par segment) */
  function segsHitRect(pts, r, pad) {
    const x0 = r.x - pad, y0 = r.y - pad, x1 = r.x + r.w + pad, y1 = r.y + r.h + pad;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      if (Math.max(p[0], q[0]) < x0 || Math.min(p[0], q[0]) > x1 || Math.max(p[1], q[1]) < y0 || Math.min(p[1], q[1]) > y1) continue;
      const dx = q[0] - p[0], dy = q[1] - p[1];
      let t0 = 0, t1 = 1, ok = true;
      for (const [pp, qq] of [[-dx, p[0] - x0], [dx, x1 - p[0]], [-dy, p[1] - y0], [dy, y1 - p[1]]]) {
        if (pp === 0) { if (qq < 0) { ok = false; break; } continue; }
        const t = qq / pp;
        if (pp < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; } else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
      }
      if (ok) return true;
    }
    return false;
  }
  /** Nombre de nœuds (hors extrémités) traversés par une polyligne */
  function nodeHits(pts, rects, skip, pad = 5) {
    let n = 0;
    for (const r of rects) {
      if (skip.has(r.id)) continue;
      if (pts.some((p) => inRect(p, r, pad))) n++;
    }
    return n;
  }

  /**
   * Trajet d'un renvoi : 16 combinaisons de côtés d'attache (dont les arcs « par le côté »
   * qui contournent une colonne), notées sur les nœuds traversés, les croisements avec les
   * autres liens et la longueur. ctx : { rects:[{id,x,y,w,h}], polys:[{pts, ends:Set}], fast }
   */
  function routeOrth(a, sa, b, sb, ctx = {}) {
    const rects = ctx.rects || [];
    const skip = new Set([a.id, b.id]);
    const cands = [];
    const ca = [a.x + sa.w / 2, a.y + sa.h / 2], cb = [b.x + sb.w / 2, b.y + sb.h / 2];
    const busyAt = (id, side) => !!(ctx.busy && (ctx.busy.get(id) || '').includes(side));
    const add = (cv, pts, s1, s2, style) => {
      const hits = style === 'elbow' ? orthHits(cv.pts, rects, skip) : nodeHits(pts, rects, skip);
      const len = polyLen(pts);
      const vert = (s1 === 't' || s1 === 'b') + (s2 === 't' || s2 === 'b');
      // un renvoi n'arrive pas par le côté où arrive la hiérarchie : on ne le confond pas avec un parent
      const busy = (busyAt(a.id, s1) && !ctx.fromJ) + busyAt(b.id, s2);
      const bends = style === 'elbow' ? cv.pts.length - 2 : 0;
      // style : renvois orthogonaux à coins arrondis (distincts des courbes de la hiérarchie)
      cands.push({ cv, pts, hits, len, cost: hits * 10000 + len + vert * 10 + busy * 240 + bends * 18 + (style === 'curve' ? 120 : 0) });
    };
    for (const s1 of ctx.side || 'rlbt') for (const s2 of 'rlbt') {
      const p1 = sidePoint(a, sa, s1), p2 = sidePoint(b, sb, s2);
      const d1 = DIRS[s1], d2 = DIRS[s2];
      const h1 = s1 === 'r' || s1 === 'l', h2 = s2 === 'r' || s2 === 'l';
      // sortie et entrée dans le bon sens (pas de demi-tour contre son propre nœud)
      const out = (p, d, q) => (q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1];
      let pts = null;
      if (s1 === s2) {
        // crochet par le couloir libre le plus proche, du côté choisi
        const horiz = h1;
        const sgn = s1 === 'r' || s1 === 'b' ? 1 : -1;
        const base = sgn > 0 ? Math.max(p1[horiz ? 0 : 1], p2[horiz ? 0 : 1]) : Math.min(p1[horiz ? 0 : 1], p2[horiz ? 0 : 1]);
        const lo = Math.min(p1[horiz ? 1 : 0], p2[horiz ? 1 : 0]), hi = Math.max(p1[horiz ? 1 : 0], p2[horiz ? 1 : 0]);
        const X = corridor(base, sgn, lo, hi, rects, skip, horiz);
        pts = horiz ? [p1, [X, p1[1]], [X, p2[1]], p2] : [p1, [p1[0], X], [p2[0], X], p2];
      } else if (h1 === h2) {
        // côtés opposés : Z par le milieu, si l'on part vers la cible
        if (out(p1, d1, p2) < 24 || out(p2, d2, p1) < 24) continue;
        if (h1) { const X = (p1[0] + p2[0]) / 2; pts = [p1, [X, p1[1]], [X, p2[1]], p2]; }
        else { const Y = (p1[1] + p2[1]) / 2; pts = [p1, [p1[0], Y], [p2[0], Y], p2]; }
      } else {
        // côtés perpendiculaires : un seul coude
        const corner = h1 ? [p2[0], p1[1]] : [p1[0], p2[1]];
        if (out(p1, d1, corner) < 16 || out(p2, d2, corner) < 16) continue;
        pts = [p1, corner, p2];
      }
      const cv = elbow(pts, 12);
      cv.pts = pts;
      add(cv, sample(cv, 24), s1, s2, 'elbow');
    }
    // repli : courbes libres (si aucun tracé orthogonal n'est propre)
    for (const s1 of ctx.side || 'rlbt') for (const s2 of 'rlbt') {
      if (s1 === s2) continue;
      const p1 = sidePoint(a, sa, s1), p2 = sidePoint(b, sb, s2);
      const d1 = DIRS[s1], d2 = DIRS[s2];
      if (d1[0] * (cb[0] - ca[0]) + d1[1] * (cb[1] - ca[1]) < 0 || d2[0] * (ca[0] - cb[0]) + d2[1] * (ca[1] - cb[1]) < 0) continue;
      const cv = cubic(p1, d1, p2, d2, handle(p1, p2));
      add(cv, sample(cv, 24), s1, s2, 'curve');
    }
    if (!cands.length) { const cv = cubic(sidePoint(a, sa, 'r'), [1, 0], sidePoint(b, sb, 'l'), [-1, 0], 60); cands.push({ cv, pts: sample(cv), hits: 0, len: 0, cost: 0 }); }
    cands.sort((x, y) => x.cost - y.cost);
    let best = cands[0];
    if (!ctx.fast) {
      // départage des meilleurs trajets : croisements, et place pour le libellé
      const polys = ctx.polys || [];
      const mine = (i) => polys[i].ends && (polys[i].ends.has(a.id) || polys[i].ends.has(b.id));
      for (const k of cands.slice(0, ctx.noGrid ? 5 : 10)) {
        const cross = crossCount(k.pts, polys, mine, 1);
        k.cross = cross;
        k.cost2 = k.cost + cross * 300; // 1 croisement ≈ 300 px de détour (même échelle que la note globale)
        if (ctx.label) {
          const spot = placeLabel(k.cv, ctx.label, rects, (ctx.placed || []).slice());
          if (spot.ov > 0) k.cost2 += 420; // un libellé qui cacherait un texte : autre trajet
        }
      }
      best = cands.slice(0, 10).sort((x, y) => x.cost2 - y.cost2)[0];
    }
    // dernier recours : aucun tracé candidat n'est propre → recherche de chemin orthogonal (A*)
    // sur une grille fine, nœuds interdits, coudes pénalisés : s'il existe un passage, on le trouve
    if (best.hits && !ctx.fast && !ctx.noGrid) {
      const g = gridRoute(a, sa, b, sb, rects, skip, ctx.busy);
      if (g) return { ...g.cv, pts: g.pts, hits: 0, len: g.len, cross: 0, cost: 0 };
    }
    // cost - len : pénalités seules (côtés de la hiérarchie, détours…)
    return { ...best.cv, pts: best.pts, hits: best.hits, len: best.len, cross: best.cross || 0, cost: best.cost - best.len };
  }

  /* ---- Renvois : liberté contrôlée ----
     Candidats : courbes directes (deux tensions), courbes à un point de passage (déviation de part
     et d'autre de la corde, ±12 / 25 / 45 % plafonnés à 360 px), contournement par les coins du
     premier nœud gênant, et le tracé orthogonal. Tous notés sur les MÊMES critères, mesurés :
       nœuds traversés (test exact, un point tous les 8 px)  10 000 chacun
       croisements avec les autres liens                     300 chacun
       chevauchement (trait collé à un autre sur sa longueur) 2 par px
       frôlement d'un nœud (< 14 px)                        40 chacun
       longueur + courbure (un détour se paie)               px, et ∫|virage| × longueur
       arrivée par le côté de la hiérarchie                  240
       tracé orthogonal                                      +70 (il reste choisi quand il est net)
       sortie du cadre de la carte                           6 par px
     Élagage : note grossière (16 points, nœuds proches seulement) de tous les candidats, note
     exacte des 10 meilleurs. Stabilité : le trajet retenu au rendu précédent (ctx.prev) reçoit
     un bonus de 120 ; le tracé précédent lui-même, extrémités immobiles, 450 — il
     ne cède qu'à un nœud traversé ou à plus d'un croisement évité (pas de bascule pour un détail) ; départage déterministe par l'identifiant. */
  const RW = { hit: 10000, cross: 300, overlap: 80, near: 40, busy: 240, bend: 0.6, orth: 70, out: 6, label: 420, keep: 120, stay: 450 };
  const turning = (P) => { let s = 0; for (let i = 2; i < P.length; i++) { const a = Math.atan2(P[i - 1][1] - P[i - 2][1], P[i - 1][0] - P[i - 2][0]), b = Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]); let d = Math.abs(b - a); if (d > Math.PI) d = 2 * Math.PI - d; s += d; } return s; };
  /** deux cubiques raccordées en M (tangente continue) */
  function via(p1, d1, M, tM, p2, d2) {
    const a = cubic(p1, d1, M, [-tM[0], -tM[1]], handle(p1, M) * 0.8), b = cubic(M, tM, p2, d2, handle(M, p2) * 0.8);
    return { d: a.d + ' ' + b.d.replace(/^M[^C]*/, ''), at: (t) => (t < 0.5 ? a.at(t * 2) : b.at(t * 2 - 1)), p1, p2 };
  }
  const hash01 = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return ((h >>> 0) % 1000) / 1000; };
  /** grille des points des liens déjà tracés (chevauchement) : cellule → indices des tracés ;
      tenue à jour au fil des appels (les tracés s'ajoutent un à un) */
  /** Longueur (px) d'un trajet collée au trait d'un autre lien : cellule de 8 px et ses voisines.
      Les 6 px autour des deux nœuds reliés ne comptent pas (plusieurs liens y sortent forcément). */
  function overRun(pts, grid, a, sa, b, sb) {
    const nearEnd = (p, r, s) => p[0] > r.x - 6 && p[0] < r.x + s.w + 6 && p[1] > r.y - 6 && p[1] < r.y + s.h + 6;
    let over = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i];
      if (nearEnd(p, a, sa) || nearEnd(p, b, sb)) continue;
      const cx = Math.floor(p[0] / 8), cy = Math.floor(p[1] / 8);
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) if (grid.get((cx + dx) + ',' + (cy + dy))) hit = true;
      if (hit) over += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    }
    return over;
  }
  function pointGrid(polys) {
    const C = 8;
    const g = polys._grid || (polys._grid = { cells: new Map(), n: 0 });
    for (; g.n < polys.length; g.n++) {
      const pts = polys[g.n].pts;
      for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = pts[i - 1], [x2, y2] = pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 6));
        for (let k = 0; k <= n; k++) {
          const key = Math.floor((x1 + (x2 - x1) * k / n) / C) + ',' + Math.floor((y1 + (y2 - y1) * k / n) / C);
          let list = g.cells.get(key);
          if (!list) g.cells.set(key, (list = []));
          if (list[list.length - 1] !== g.n) list.push(g.n);
        }
      }
    }
    return g.cells;
  }
  function route(a, sa, b, sb, ctx = {}) {
    if (ctx.fast) return routeOrth(a, sa, b, sb, ctx);
    const skip = new Set([a.id, b.id]);
    const ca = [a.x + sa.w / 2, a.y + sa.h / 2], cb = [b.x + sb.w / 2, b.y + sb.h / 2];
    const D0 = Math.hypot(cb[0] - ca[0], cb[1] - ca[1]);
    // seuls les nœuds proches de la corde peuvent gêner (cartes de 1 000 nœuds)
    const reach = Math.min(D0, 360) * 0.5 + 80;
    const bx0 = Math.min(a.x, b.x) - reach, by0 = Math.min(a.y, b.y) - reach, bx1 = Math.max(a.x + sa.w, b.x + sb.w) + reach, by1 = Math.max(a.y + sa.h, b.y + sb.h) + reach;
    const all = ctx.rects || [];
    const rects = all.filter((r) => !skip.has(r.id) && r.x < bx1 && r.x + r.w > bx0 && r.y < by1 && r.y + r.h > by0);
    let frame = null;
    if (all.length) { frame = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; for (const r of all) { frame.x0 = Math.min(frame.x0, r.x - 40); frame.y0 = Math.min(frame.y0, r.y - 40); frame.x1 = Math.max(frame.x1, r.x + r.w + 40); frame.y1 = Math.max(frame.y1, r.y + r.h + 40); } }
    const busyAt = (id, side) => !!(ctx.busy && (ctx.busy.get(id) || '').includes(side));
    const cands = [];
    const rough = (cv, key, s1, s2, style) => {
      const pts = sample(cv, 16);
      let hits = 0;
      for (const r of rects) if (pts.some((p) => inRect(p, r, 4))) hits++;
      const len = polyLen(pts);
      const busy = (busyAt(a.id, s1) && !ctx.fromJ) + busyAt(b.id, s2);
      const turn = style === 'orth' ? 0 : turning(pts); // un coude arrondi n'est pas une courbure : son coût est RW.orth
      cands.push({ cv, key, s1, s2, style, turn, cost: hits * RW.hit + len + turn * len * RW.bend / Math.PI + busy * RW.busy + (style === 'orth' ? RW.orth : 0) });
    };
    for (const s1 of ctx.side || 'rlbt') for (const s2 of 'rlbt') {
      const p1 = sidePoint(a, sa, s1), p2 = sidePoint(b, sb, s2), d1 = DIRS[s1], d2 = DIRS[s2];
      // sortie vers la cible, entrée depuis la source (pas de demi-tour contre son propre nœud)
      if ((p2[0] - p1[0]) * d1[0] + (p2[1] - p1[1]) * d1[1] < -40 || (p1[0] - p2[0]) * d2[0] + (p1[1] - p2[1]) * d2[1] < -40) continue;
      const D = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1;
      rough(cubic(p1, d1, p2, d2, handle(p1, p2)), s1 + s2 + 'c', s1, s2, 'curve');
      rough(cubic(p1, d1, p2, d2, handle(p1, p2) * 0.5), s1 + s2 + 'c2', s1, s2, 'curve');
      rough(cubic(p1, d1, p2, d2, handle(p1, p2) * 1.5), s1 + s2 + 'c3', s1, s2, 'curve');
      const t = [(p2[0] - p1[0]) / D, (p2[1] - p1[1]) / D], n = [-t[1], t[0]], mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      for (const k of [-0.6, -0.45, -0.3, -0.18, -0.08, 0.08, 0.18, 0.3, 0.45, 0.6]) {
        const off = Math.sign(k) * Math.min(Math.abs(k) * D, Math.abs(k) * 360);
        rough(via(p1, d1, [mid[0] + n[0] * off, mid[1] + n[1] * off], t, p2, d2), s1 + s2 + 'v' + k, s1, s2, 'via');
      }
    }
    cands.sort((x, y) => x.cost - y.cost);
    // contournement : points de passage aux coins du premier nœud gênant de la meilleure courbe
    const top = cands[0];
    if (top && top.cost >= RW.hit) {
      const pts = sample(top.cv, 16);
      const r = rects.find((q) => pts.some((p) => inRect(p, q, 4)));
      if (r) for (const s1 of ctx.side || 'rlbt') for (const s2 of 'rlbt') {
        const p1 = sidePoint(a, sa, s1), p2 = sidePoint(b, sb, s2);
        const D = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1, t = [(p2[0] - p1[0]) / D, (p2[1] - p1[1]) / D];
        [[r.x - 22, r.y - 22], [r.x + r.w + 22, r.y - 22], [r.x - 22, r.y + r.h + 22], [r.x + r.w + 22, r.y + r.h + 22]]
          .forEach((M, i) => rough(via(p1, DIRS[s1], M, t, p2, DIRS[s2]), s1 + s2 + 'k' + i, s1, s2, 'via'));
      }
    }
    // le tracé orthogonal reste un candidat (sans A* : il n'est pris que s'il est propre)
    const o = routeOrth(a, sa, b, sb, { ...ctx, fast: false, noGrid: true, label: null }); // son meilleur tracé (croisements compris) rejoint la note exacte
    rough({ d: o.d, at: o.at, p1: o.p1, p2: o.p2 }, 'orth', 'x', 'x', 'orth');
    cands.sort((x, y) => x.cost - y.cost);
    // note exacte des meilleurs
    const polys = ctx.polys || [];
    const grid = pointGrid(polys);
    const mine = (i) => polys[i].ends && (polys[i].ends.has(a.id) || polys[i].ends.has(b.id));
    // les 10 meilleurs, plus le trajet précédent et le tracé orthogonal s'ils n'y sont pas
    const fine = cands.slice(0, 10);
    for (const k of cands.slice(10)) if (k.style === 'orth' || (ctx.prev && k.key === ctx.prev)) fine.push(k);
    // le trajet du rendu précédent, si ses extrémités n'ont pas bougé : il concourt tel quel (même tracé au pixel)
    const sig = [a.x, a.y, sa.w, sa.h, b.x, b.y, sb.w, sb.h].map(Math.round).join(',');
    const pr = ctx.prevRoute;
    if (pr && pr.sig === sig && pr.pts) fine.push({ cv: pr, pts: pr.pts, key: 'prev', s1: pr.s1 || 'x', s2: pr.s2 || 'x', style: pr.style, turn: pr.turn || 0, keep: true });
    let labelled = 0;
    fine.sort((x, y) => x.cost - y.cost);
    const exact = (k) => {
      // polyligne fine (un segment tous les ~16 px, 24 à 96 segments) et test EXACT segment / rectangle
      const pts = k.pts || sample(k.cv, Math.min(96, Math.max(24, Math.ceil(polyLen(sample(k.cv, 16)) / 16))));
      let hits = 0, near = 0;
      for (const r of rectsNear(all, pts, 14)) { if (skip.has(r.id) || !segsHitRect(pts, r, 14)) continue; if (segsHitRect(pts, r, 4)) hits++; else near++; }
      // croisements sur un échantillon de 32 points (une courbe lisse ne cache pas de croisement entre deux)
      let cross = 0;
      const cp = k.style === 'orth' || k.style === 'grid' ? (k.cv.pts || pts) : sample(k.cv, 32);
      cross = crossCount(cp, polys, mine, 2);
      // chevauchement : points du trajet posés sur le trait d'un autre lien (hors extrémités)
      // chevauchement : points du trajet posés sur (ou longeant à < 8 px) le trait d'un autre lien,
      // y compris un lien qui part du même nœud (branche + renvoi superposés) — hors zone de sortie
      const over = overRun(pts, grid, a, sa, b, sb);
      const len = polyLen(pts);
      let out = 0;
      if (frame) for (const p of pts) out = Math.max(out, frame.x0 - p[0], p[0] - frame.x1, frame.y0 - p[1], p[1] - frame.y1);
      // tracé orthogonal : son côté de sortie se lit sur ses extrémités (sinon une branche déjà posée
      // de ce côté passerait inaperçue et le renvoi la longerait)
      const sideOf = (q, r, sr) => q[0] >= r.x + sr.w - 2 ? 'r' : q[0] <= r.x + 2 ? 'l' : q[1] <= r.y + 2 ? 't' : 'b';
      const s1 = k.s1 === 'x' ? sideOf(pts[0], a, sa) : k.s1, s2 = k.s2 === 'x' ? sideOf(pts[pts.length - 1], b, sb) : k.s2;
      const busy = (busyAt(a.id, s1) && !ctx.fromJ) + busyAt(b.id, s2);
      k.pts = pts; k.hits = hits; k.len = len; k.cross = cross;
      k.cost2 = hits * RW.hit + len + cross * RW.cross + Math.max(0, over - 8) * RW.overlap + near * RW.near + busy * RW.busy
        + (k.turn != null ? k.turn : turning(sample(k.cv, 16))) * len * RW.bend / Math.PI + (k.style === 'orth' || k.style === 'grid' ? RW.orth : 0) + Math.max(0, out) * RW.out
        - (over > 8 ? 0 : k.keep ? RW.stay : ctx.prev && ctx.prev === k.key ? RW.keep : 0) + hash01((ctx.id || '') + k.key) * 0.5;
      if (ctx.label && !hits && labelled++ < 2) { const spot = placeLabel(k.cv, ctx.label, rects, (ctx.placed || []).slice(), { segs: ctx.polys, ends: [a.id, b.id] }); if (spot.ov > 0 || spot.clash) k.cost2 += RW.label; }
    };
    fine.forEach(exact);
    fine.sort((x, y) => x.cost2 - y.cost2);
    let best = fine[0];
    // aucun trajet net (nœud traversé, ou deux croisements) : le chemin orthogonal par A* concourt aussi
    if (best.hits || best.cross >= 2) {
      const g = gridRoute(a, sa, b, sb, all, skip, ctx.busy);
      if (g) {
        const k = { cv: g.cv, pts: g.pts, key: 'grid', s1: 'x', s2: 'x', style: 'grid', turn: 0 };
        exact(k);
        if (k.cost2 < best.cost2 || best.hits) best = k;
      }
    }
    if (best.keep) return { ...best.cv, hits: best.hits, cross: best.cross, cost: best.cost2 - best.len };
    return { ...best.cv, pts: best.pts, hits: best.hits, len: best.len, cross: best.cross, cost: best.cost2 - best.len, key: best.key, style: best.style, s1: best.s1, s2: best.s2, turn: best.turn, sig };
  }

  /** Routage orthogonal par A* (cellules de 12 px, coût = longueur + 6 cellules par coude) */
  function gridRoute(a, sa, b, sb, rects, skip, busy) {
    const C = 12, M = 160;
    let x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = Math.max(a.x + sa.w, b.x + sb.w), y1 = Math.max(a.y + sa.h, b.y + sb.h);
    for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
    x0 -= M; y0 -= M; x1 += M; y1 += M;
    const W = Math.ceil((x1 - x0) / C), H = Math.ceil((y1 - y0) / C);
    if (W * H > 250000) return null;
    const blocked = new Uint8Array(W * H);
    const block = (r, pad) => {
      const i0 = Math.max(0, Math.floor((r.x - pad - x0) / C)), i1 = Math.min(W - 1, Math.floor((r.x + r.w + pad - x0) / C));
      const j0 = Math.max(0, Math.floor((r.y - pad - y0) / C)), j1 = Math.min(H - 1, Math.floor((r.y + r.h + pad - y0) / C));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) blocked[j * W + i] = 1;
    };
    for (const r of rects) if (!skip.has(r.id)) block(r, 8);
    const cell = (p) => [Math.max(0, Math.min(W - 1, Math.floor((p[0] - x0) / C))), Math.max(0, Math.min(H - 1, Math.floor((p[1] - y0) / C)))];
    // départs / arrivées possibles : un point juste hors de chaque côté libre
    const ends = (n, s, id) => 'rlbt'.split('').filter((sd) => !(busy && (busy.get(id) || '').includes(sd))).map((sd) => {
      const p = sidePoint(n, s, sd), d = DIRS[sd];
      return { sd, p, q: [p[0] + d[0] * (C + 6), p[1] + d[1] * (C + 6)] };
    });
    const starts = ends(a, sa, a.id), goals = ends(b, sb, b.id);
    if (!starts.length || !goals.length) return null;
    const goalAt = new Map();
    for (const gl of goals) { const [i, j] = cell(gl.q); if (!blocked[j * W + i]) goalAt.set(j * W + i, gl); }
    if (!goalAt.size) return null;
    const dist = new Float64Array(W * H * 4).fill(Infinity);
    const prev = new Int32Array(W * H * 4).fill(-1);
    // tas binaire minimal
    const heap = [];
    const push = (k, f) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const gs = [...goalAt.keys()].map((k) => [k % W, Math.floor(k / W)]);
    const hfun = (i, j) => Math.min(...gs.map(([gi, gj]) => Math.abs(gi - i) + Math.abs(gj - j)));
    const DV = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const startOf = new Map();
    for (const st of starts) {
      const [i, j] = cell(st.q);
      if (blocked[j * W + i]) continue;
      const dir = 'rlbt'.indexOf(st.sd);
      const k = (j * W + i) * 4 + dir;
      dist[k] = 0; startOf.set(k, st); push(k, hfun(i, j));
    }
    let found = -1, n = 0;
    while (heap.length && n++ < 200000) {
      const [, k] = pop();
      const c = k >> 2, dir = k & 3, i = c % W, j = Math.floor(c / W);
      if (goalAt.has(c)) { found = k; break; }
      for (let nd = 0; nd < 4; nd++) {
        const ni = i + DV[nd][0], nj = j + DV[nd][1];
        if (ni < 0 || nj < 0 || ni >= W || nj >= H || blocked[nj * W + ni]) continue;
        const nk = (nj * W + ni) * 4 + nd;
        const cost = dist[k] + 1 + (nd !== dir ? 6 : 0);
        if (cost < dist[nk]) { dist[nk] = cost; prev[nk] = k; push(nk, cost + hfun(ni, nj)); }
      }
    }
    if (found < 0) return null;
    // remonte le chemin, garde les coudes
    const cells = [];
    for (let k = found; k >= 0; k = prev[k]) { const c = k >> 2; cells.push([x0 + (c % W) * C + C / 2, y0 + Math.floor(c / W) * C + C / 2]); if (startOf.has(k)) break; }
    cells.reverse();
    let first = null;
    for (const [k, st] of startOf) { const c = k >> 2; if (Math.abs(x0 + (c % W) * C + C / 2 - cells[0][0]) < 1 && Math.abs(y0 + Math.floor(c / W) * C + C / 2 - cells[0][1]) < 1) first = st; }
    const gl = goalAt.get(cell(cells[cells.length - 1])[1] * W + cell(cells[cells.length - 1])[0]);
    if (!first || !gl) return null;
    // aligne le premier et le dernier segment sur les points d'attache
    const raw = [first.p, ...cells, gl.p];
    if (first.sd === 'r' || first.sd === 'l') raw[1] = [raw[1][0], first.p[1]]; else raw[1] = [first.p[0], raw[1][1]];
    const L = raw.length;
    if (gl.sd === 'r' || gl.sd === 'l') raw[L - 2] = [raw[L - 2][0], gl.p[1]]; else raw[L - 2] = [gl.p[0], raw[L - 2][1]];
    const pts = [raw[0]];
    for (let i = 1; i < raw.length - 1; i++) {
      const p = pts[pts.length - 1], q = raw[i], r = raw[i + 1];
      const colinear = (Math.abs(p[0] - q[0]) < 0.5 && Math.abs(q[0] - r[0]) < 0.5) || (Math.abs(p[1] - q[1]) < 0.5 && Math.abs(q[1] - r[1]) < 0.5);
      if (!colinear) pts.push(q);
    }
    pts.push(raw[L - 1]);
    // remet d'équerre (les points d'attache peuvent décaler d'une demi-cellule)
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      if (Math.abs(p[0] - q[0]) > 0.5 && Math.abs(p[1] - q[1]) > 0.5) pts.splice(i, 0, [q[0], p[1]]);
    }
    if (orthHits(pts, rects, skip, 2)) return null;
    const cv = elbow(pts, 10);
    cv.pts = pts;
    return { cv, pts: sample(cv, 24), len: polyLen(pts) };
  }
  /** Couloir libre : première ligne (verticale si horiz, sinon horizontale) au-delà de base, du
      côté sgn, qui ne coupe aucun nœud sur la bande [lo, hi] */
  function corridor(base, sgn, lo, hi, rects, skip, horiz) {
    let X = base + sgn * 22;
    for (let i = 0; i < 60; i++) {
      const blk = rects.find((r) => {
        if (skip.has(r.id)) return false;
        const a0 = horiz ? r.y : r.x, a1 = horiz ? r.y + r.h : r.x + r.w;
        if (a1 < lo - 6 || a0 > hi + 6) return false;
        const b0 = horiz ? r.x : r.y, b1 = horiz ? r.x + r.w : r.y + r.h;
        return X > b0 - 12 && X < b1 + 12;
      });
      if (!blk) return X;
      X = sgn > 0 ? (horiz ? blk.x + blk.w : blk.y + blk.h) + 22 : (horiz ? blk.x : blk.y) - 22;
    }
    return X;
  }
  /** Nœuds traversés par une polyligne orthogonale (test exact segment / rectangle) */
  function orthHits(pts, rects, skip, pad = 5) {
    let n = 0;
    for (const r of rects) {
      if (skip.has(r.id)) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
        const xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2);
        if (xb > r.x - pad && xa < r.x + r.w + pad && yb > r.y - pad && ya < r.y + r.h + pad) { n++; break; }
      }
    }
    return n;
  }

  /**
   * Place un libellé le long d'une courbe, là où il ne cache ni un nœud (extrémités comprises)
   * ni un autre libellé. obstacles : rectangles ; placed : libellés déjà posés (muté).
   */
  const TS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.27, 0.73, 0.2, 0.8];
  function overlapArea(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  }
  /* Marges (en px, police de libellé 11 px : 0,5 em ≈ 6) : libellé ↔ libellé 6, ↔ nœud 5,
     ↔ trait d'un AUTRE lien 4 ; zones d'exclusion : la pointe de flèche et le départ du trait,
     les jonctions de fourche (opts.zones). Un libellé qui ne trouve aucune place nette est posé
     au moins mauvais endroit ET marqué en conflit (clash) — jamais caché ni déclaré résolu. */
  const LM = { label: 6, node: 5, seg: 4, end: 12 };
  function segHitsBox(box, list) {
    const x0 = box.x, y0 = box.y, x1 = box.x + box.w, y1 = box.y + box.h;
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    for (const [p, q] of list) {
      if (Math.max(p[0], q[0]) < x0 || Math.min(p[0], q[0]) > x1 || Math.max(p[1], q[1]) < y0 || Math.min(p[1], q[1]) > y1) continue;
      if ((p[0] > x0 && p[0] < x1 && p[1] > y0 && p[1] < y1) || (q[0] > x0 && q[0] < x1 && q[1] > y0 && q[1] < y1)) return true;
      for (let k = 0; k < 4; k++) if (segCross(p, q, corners[k], corners[(k + 1) % 4])) return true;
    }
    return false;
  }
  function placeLabel(cv, size, obstacles, placed, { prefer = 0.5, segs = null, ends = null, zones = null } = {}) {
    let best = null;
    const ts = prefer === 0.5 ? TS : [prefer, ...TS];
    // seuls les obstacles proches de la courbe comptent (cartes de 1 000 nœuds)
    const sp = sample(cv, 12);
    const pad = Math.max(size.w, size.h) + 40;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of sp) { bx0 = Math.min(bx0, p[0]); by0 = Math.min(by0, p[1]); bx1 = Math.max(bx1, p[0]); by1 = Math.max(by1, p[1]); }
    const near = (r) => r.x < bx1 + pad && r.x + r.w > bx0 - pad && r.y < by1 + pad && r.y + r.h > by0 - pad;
    const obs = obstacles.filter(near), lbl = placed.filter(near);
    // segments des AUTRES liens proches de la courbe (le trait du lien lui-même ne compte pas)
    const foreign = [];
    for (const P of segs || []) {
      if ((ends && P.ends && ends.every((id) => P.ends.has(id))) || !P.pts) continue;
      const near2 = [];
      for (let i = 1; i < P.pts.length; i++) {
        const p = P.pts[i - 1], q = P.pts[i];
        if (Math.max(p[0], q[0]) < bx0 - pad || Math.min(p[0], q[0]) > bx1 + pad || Math.max(p[1], q[1]) < by0 - pad || Math.min(p[1], q[1]) > by1 + pad) continue;
        near2.push([p, q]);
      }
      if (near2.length) foreign.push(near2);
    }
    const p1 = cv.at(0), p2 = cv.at(1);
    const excl = [{ x: p2[0] - LM.end, y: p2[1] - LM.end, w: 2 * LM.end, h: 2 * LM.end }, { x: p1[0] - LM.end / 2, y: p1[1] - LM.end / 2, w: LM.end, h: LM.end }, ...(zones || [])];
    // sur le trait d'abord ; à défaut, collé au trait d'un côté ou de l'autre — jamais plus loin :
    // un libellé qui flotte à l'écart ne se lit plus comme celui de son lien
    for (const shift of [0, 1, -1]) {
      for (const t of ts) {
        const p = cv.at(t);
        let x = p[0], y = p[1];
        if (shift) {
          const q = cv.at(Math.min(1, t + 0.02)), o = cv.at(Math.max(0, t - 0.02));
          let nx = -(q[1] - o[1]), ny = q[0] - o[0];
          const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
          const off = Math.abs(nx) > Math.abs(ny) ? size.w / 2 + 2 : size.h / 2 + 2; // le bord du libellé touche le trait
          x += nx * off * Math.sign(shift); y += ny * off * Math.sign(shift);
        }
        const box = { x: x - size.w / 2, y: y - size.h / 2, w: size.w, h: size.h };
        const grow = (m) => ({ x: box.x - m, y: box.y - m, w: box.w + 2 * m, h: box.h + 2 * m });
        const bn = grow(LM.node), bl = grow(LM.label), bs = grow(LM.seg);
        // cacher un texte (nœud) est pire que croiser un trait : chevauchement réel × 6, marge × 1
        let ov = 0, cut = 0;
        for (const r of obs) { const hard = overlapArea(box, r); ov += hard * 6 + (overlapArea(bn, r) - hard); }
        for (const r of lbl) ov += overlapArea(bl, r) * 1.5;
        for (const r of excl) ov += overlapArea(box, r);
        for (const list of foreign) if (segHitsBox(bs, list)) cut++;
        const cost = ov + cut * 400 + Math.abs(t - prefer) * 60 + Math.abs(shift) * 90;
        if (!best || cost < best.cost) best = { x, y, cost, ov, cut, box, t, shift };
        if (ov === 0 && !cut && t === ts[0] && !shift) break;
      }
      if (best.ov === 0 && !best.cut) break;
    }
    best.clash = best.ov > 0 || best.cut > 0;
    placed.push(best.box);
    return best;
  }

  /** Côtés occupés par la hiérarchie : id → 'rl…' (pos(id) → {x,y}, sz(id) → {w,h}) */
  function busySides(map, mode, at, szOf) {
    const busy = new Map();
    const add = (id, s) => busy.set(id, (busy.get(id) || '') + s);
    const child = new Set(map.edges.filter((e) => e.kind === 'tree').map((e) => e.to));
    for (const e of map.edges) {
      if (e.kind !== 'tree') continue;
      const a = at.get(e.from), b = at.get(e.to);
      if (!a || !b) continue;
      const [s1, s2] = treeSides(mode, a, szOf(a), b, szOf(b), !child.has(e.from));
      add(e.from, s1); add(e.to, s2);
    }
    return busy;
  }

  /* ------------------------------------------------------------------ */
  /* Disposition                                                         */
  /* ------------------------------------------------------------------ */
  const isStruct = (n) => !!(R.store.TYPES[n.type] && R.store.TYPES[n.type].rank);

  /** Arbre courant : enfants dans l'ordre du cours (l'ordre de lecture actuel, jamais permuté) */
  function buildTree(map) {
    const S = R.store;
    const byId = new Map(map.nodes.map((n) => [n.id, n]));
    const kids = new Map();
    for (const n of map.nodes) kids.set(n.id, n.collapsed ? [] : S.childrenOf(map, n.id).map((c) => c.id));
    // libellé le plus long des liens d'arbre sortant de chaque parent
    const labels = new Map();
    const labelTo = new Map(); // libellé du lien qui arrive à chaque enfant
    for (const e of map.edges || []) if (e.kind === 'tree' && e.label) { labels.set(e.from, Math.max(labels.get(e.from) || 0, String(e.label).length)); labelTo.set(e.to, String(e.label).length); }
    // renvois entre deux nœuds : deux voisins reliés s'écartent (place pour la flèche et son libellé)
    // (la place réservée suit la taille réelle du libellé : en largeur pour deux voisins côte à côte,
    // en hauteur pour deux voisins l'un sous l'autre — le libellé ne mord plus sur les nœuds)
    const links = new Map();
    for (const e of map.edges || []) if (e.kind !== 'tree') {
      const ls = e.label ? labelSize(e.label) : null;
      const v = ls ? { w: ls.w + 24, h: ls.h + 16 } : { w: 16, h: 16 };
      for (const k of [e.from + '|' + e.to, e.to + '|' + e.from]) { const o = links.get(k); links.set(k, o ? { w: Math.max(o.w, v.w), h: Math.max(o.h, v.h) } : v); }
    }
    return { byId, kids, roots: S.roots(map).map((n) => n.id), labels, labelTo, links };
  }
  /** Écart en profondeur réservé aux libellés des liens parent → enfant (0 si aucun, multiple de 8) */
  function labelExtra(T, parentId, wide = T.depthX) {
    const L = T.labels && T.labels.get(parentId);
    // vers la droite / centrée : le libellé se lit sur le bras propre de l'enfant (après le tronc
    // commun, posé à ≤ 60 px du parent) → l'écart réserve sa vraie largeur, pas un forfait
    const base = !L ? 0 : wide ? Math.max(0, labelSize('x'.repeat(L)).w + 84 - P.depthGap) : Math.min(64, 16 + L * 6);
    return Math.ceil(base / 8) * 8 + ((T.boost && T.boost.get(parentId)) || 0);
  }
  /** Air ajouté avant un enfant dont le libellé (ou celui de son voisin) manquait de place */
  const sibExtra = (T, id) => (T.sib && T.sib.get(id)) || 0;

  /**
   * Empile des sous-arbres le long de l'axe « largeur » au plus serré, par contours :
   * chaque sous-arbre est décrit par ses niveaux { d0, d1 (profondeur), lo, hi (largeur) }.
   */
  function stack(subs, sepAt) {
    const offs = [];
    let acc = null;
    subs.forEach((s, i) => {
      if (!acc) { offs.push(0); acc = s.lv.map((l) => ({ ...l })); return; }
      let o = -Infinity;
      for (let la = 0; la < acc.length; la++) for (let lb = 0; lb < s.lv.length; lb++) {
        const A = acc[la], B = s.lv[lb];
        if (A.d1 <= B.d0 || B.d1 <= A.d0) continue; // pas de recouvrement en profondeur
        o = Math.max(o, A.hi + sepAt(i, la, lb) - B.lo);
      }
      if (o === -Infinity) o = offs[i - 1];
      offs.push(o);
      s.lv.forEach((l, k) => {
        const m = { d0: l.d0, d1: l.d1, lo: l.lo + o, hi: l.hi + o };
        if (acc[k]) { const A = acc[k]; A.d0 = Math.min(A.d0, m.d0); A.d1 = Math.max(A.d1, m.d1); A.lo = Math.min(A.lo, m.lo); A.hi = Math.max(A.hi, m.hi); }
        else acc[k] = m;
      });
    });
    return { offs, lv: acc || [] };
  }

  /**
   * Disposition d'un sous-arbre en coordonnées locales (d = profondeur depuis le bord du
   * nœud racine, b = largeur). dim(n) → { dl (taille en profondeur), bl (en largeur) }.
   */
  function subtree(id, T, dim, cfg, seen, level = 1) {
    const n = T.byId.get(id);
    const own = dim(n);
    seen.add(id);
    const ch = (T.kids.get(id) || []).filter((c) => !seen.has(c));
    if (!ch.length) {
      // feuille d'appui (exemple, source…) : décalée comme une annotation de la ligne au-dessus
      const ind = cfg.satIndent && role(n) === 'support' && level > 1 ? cfg.satIndent : 0;
      return { pos: new Map([[id, { d: ind, b: 0 }]]), lv: [{ d0: ind, d1: ind + own.dl, lo: 0, hi: own.bl }], c: own.bl / 2, leaf: true, struct: isStruct(n), role: role(n) };
    }
    return group(id, own, ch, T, dim, cfg, seen, level);
  }
  /**
   * Colonnes alignées (une colonne par niveau, comme une grille) : tous les nœuds d'un même
   * niveau commencent au même endroit — on lit la carte colonne par colonne (alignement,
   * Purchase et al. 2010), et un lien ne coupe jamais le coin d'un nœud plus large.
   * Renvoie le décalage de chaque niveau depuis le niveau 0.
   */
  function columns(rootIds, T, dim, gap, first = 0, indent = 0) {
    const maxD = [], extra = [];
    const seen = new Set();
    let frontier = rootIds.map((id) => [id, first]);
    while (frontier.length) {
      const next = [];
      for (const [id, L] of frontier) {
        if (seen.has(id)) continue;
        seen.add(id);
        const nn = T.byId.get(id);
        const ind = indent && role(nn) === 'support' && !(T.kids.get(id) || []).length && L > 1 ? indent : 0;
        maxD[L] = Math.max(maxD[L] || 0, dim(nn).dl + ind);
        extra[L] = Math.max(extra[L] || 0, labelExtra(T, id));
        for (const c of T.kids.get(id) || []) next.push([c, L + 1]);
      }
      frontier = next;
    }
    const cols = [0];
    for (let L = 1; L < maxD.length + 1; L++) cols[L] = cols[L - 1] + (maxD[L - 1] || 0) + gap + (extra[L - 1] || 0);
    return cols;
  }
  /** Supplément d'écart entre deux voisins reliés par un renvoi (0, 16, ou 24 s'il est libellé) */
  const linkGap = (T, x, y, ax = 'h') => { const v = T.links && T.links.get(x + '|' + y); return v ? v[ax] : 0; };
  /** Écart entre deux frères : il dit s'ils vont ensemble (proximité, Gestalt) */
  /** Pyramide : retrait d'une colonne de feuilles par rapport au centre de son parent (tronc) */
  const COL_IN = 18;
  function sepFor(cfg, a, b) {
    if (a.struct || b.struct) return cfg.structGap;
    if (b.role === 'summary') return cfg.summaryGap;
    if (a.leaf && b.leaf && a.role === 'support' && b.role === 'support') return cfg.satGap;
    if (a.leaf && b.leaf) return cfg.leafGap;
    return cfg.sibGap;
  }
  /**
   * Séquence : les étapes d'une méthode, une suite ET d'étapes, ou une chronologie (dates) se
   * rangent en LIGNE, reliées par des flèches — une frise se lit d'un trait, de gauche à droite.
   */
  function isSequence(id, ch, T) {
    const p = T.byId.get(id);
    if (!p || ch.length < 3 || ch.length > 6) return false;
    if (ch.some((c) => (T.kids.get(c) || []).length)) return false;
    const kids = ch.map((c) => T.byId.get(c));
    if (kids.some((k) => (k.title || '').length > 34)) return false;
    if (kids.every((k) => k.type === 'date')) return true;
    if (p.type === 'methode' && kids.every((k) => ['etape', 'idee', 'methode'].includes(k.type))) return true;
    if (kids.every((k) => k.type === 'etape')) return true;
    return false;
  }
  function group(id, own, ch, T, dim, cfg, seen, level = 0) {
    if (cfg.seq && isSequence(id, ch, T)) {
      const cd0 = cfg.cols && cfg.cols[level + 1] != null ? cfg.cols[level + 1] - cfg.cols[level] : own.dl + cfg.gap + labelExtra(T, id);
      const pos = new Map([[id, { d: 0, b: 0 }]]);
      const mid = own.bl / 2;
      // étapes alignées par le haut : même y, donc l'ordre de lecture (y puis x) reste celui du cours
      const top = mid - Math.max(...ch.map((c) => dim(T.byId.get(c)).bl)) / 2;
      let d = cd0, lo = Math.min(0, top), hi = own.bl;
      for (const c of ch) {
        seen.add(c);
        const s = dim(T.byId.get(c));
        pos.set(c, { d, b: top });
        hi = Math.max(hi, top + s.bl);
        d += s.dl + SEQ.gap;
      }
      const n = T.byId.get(id);
      return { pos, lv: [{ d0: 0, d1: own.dl, lo: 0, hi: own.bl }, { d0: cd0, d1: d - SEQ.gap, lo, hi }], c: mid, leaf: false, struct: !!(n && isStruct(n)), role: role(n) };
    }
    // pyramide : une fratrie de feuilles se range en colonne sous le parent, accrochée à un tronc
    // (organigramme compact) au lieu de s'étaler sur toute la largeur
    if (cfg.leafCol && ch.length >= 3 && ch.every((c) => !(T.kids.get(c) || []).length)) {
      const cd0 = own.dl + cfg.gap;
      const pos = new Map([[id, { d: 0, b: 0 }]]);
      // le libellé se pose sur le bras horizontal de chaque enfant (pas sur le tronc partagé) :
      // le bras s'allonge à la taille du plus long libellé de la fratrie
      const L = T.labels && T.labels.get(id);
      const x0 = own.bl / 2 + COL_IN + (L ? labelSize('x'.repeat(L)).w + 22 : 0);
      let d = cd0, hi = own.bl;
      const lv = [{ d0: 0, d1: own.dl, lo: 0, hi: own.bl }];
      let pc = null;
      for (const c of ch) {
        seen.add(c);
        const s = dim(T.byId.get(c));
        if (pc) d += Math.max(0, linkGap(T, pc, c, 'h') - AIR - 4);
        pc = c;
        pos.set(c, { d, b: x0 });
        hi = Math.max(hi, x0 + s.bl);
        d += s.dl + AIR + 4; // l'air de lecture entre voisins est déjà là : rien ne la poussera de côté
      }
      lv.push({ d0: cd0, d1: d, lo: own.bl / 2 - 4, hi });
      const n = T.byId.get(id);
      return { pos, lv, c: own.bl / 2, leaf: false, struct: !!(n && isStruct(n)), role: role(n) };
    }
    const subs = ch.map((c) => subtree(c, T, dim, cfg, seen, level + 1));
    // les enfants commencent après le parent — ou au début de la colonne suivante (colonnes alignées)
    const cd = cfg.cols && cfg.cols[level + 1] != null ? cfg.cols[level + 1] - cfg.cols[level] : own.dl + cfg.gap + labelExtra(T, id);
    for (const s of subs) for (const l of s.lv) { l.d0 += cd; l.d1 += cd; }
    const st = stack(subs, (i, la, lb) => (la === 0 && lb === 0 ? sepFor(cfg, subs[i - 1], subs[i]) + linkGap(T, ch[i - 1], ch[i], cfg.ax) + sibExtra(T, ch[i]) : cfg.cousinGap + sibExtra(T, ch[i])));
    const first = st.offs[0] + subs[0].c, last = st.offs[subs.length - 1] + subs[subs.length - 1].c;
    const mid = (first + last) / 2;
    const pb = mid - own.bl / 2;
    const pos = new Map([[id, { d: 0, b: pb }]]);
    subs.forEach((s, i) => { for (const [k, v] of s.pos) pos.set(k, { d: v.d + cd, b: v.b + st.offs[i] }); });
    return { pos, lv: [{ d0: 0, d1: own.dl, lo: pb, hi: pb + own.bl }, ...st.lv], c: mid, leaf: false, struct: !!(T.byId.get(id) && isStruct(T.byId.get(id))), role: role(T.byId.get(id)) };
  }

  /** Une racine et sa descendance, selon la disposition → { id: {x, y} } relatifs (racine en 0,0) */
  function layoutTree(rootId, T, size, mode, split, prm = P) {
    const out = {};
    const root = T.byId.get(rootId);
    const rs = size(root);
    T.depthX = mode !== 'down' && mode !== 'tree' && !prm.organic;
    if (mode === 'tree') return layoutDown(rootId, T, size, prm);
    if (mode === 'down') {
      const cfg = { ax: 'w', leafCol: true, gap: prm.downGap, leafGap: prm.downSibGap, sibGap: prm.downSibGap, structGap: prm.downSibGap + 16, cousinGap: prm.downSibGap, satGap: prm.downSibGap, summaryGap: prm.downSibGap + 12 };
      const dimD = (n) => { const s = size(n); return { dl: s.h, bl: s.w }; };
      cfg.cols = columns([rootId], T, dimD, prm.downGap);
      const L = subtree(rootId, T, dimD, cfg, new Set(), 0);
      const r0 = L.pos.get(rootId);
      for (const [id, v] of L.pos) out[id] = { x: v.b - r0.b, y: v.d };
      return out;
    }
    const cfg = { gap: prm.depthGap, leafGap: prm.leafGap, sibGap: prm.sibGap, structGap: prm.structGap, cousinGap: prm.cousinGap, satGap: prm.satGap, summaryGap: prm.summaryGap, satIndent: prm.satIndent };
    const dim = (n) => { const s = size(n); return { dl: s.w, bl: s.h }; };
    const kids = (T.kids.get(rootId) || []);
    out[rootId] = { x: 0, y: 0 };
    if (!kids.length) return out;
    const sides = mode === 'balanced'
      ? [{ ids: kids.slice(0, split), dir: 1 }, { ids: kids.slice(split).reverse(), dir: -1 }]
      : [{ ids: kids, dir: 1 }];
    const seen = new Set([rootId]);
    for (const side of sides) {
      if (!side.ids.length) continue;
      // colonnes de ce côté : niveau 1 = enfants de la racine
      const cols = prm.organic ? null : columns(side.ids, T, dim, prm.depthGap, 1, prm.satIndent);
      // séquences en ligne : seulement quand la lecture va vers la droite (sinon l'ordre s'inverserait)
      const scfg = { ...cfg, cols, seq: side.dir > 0 && prm.seq !== 0 };
      const subs = side.ids.map((c) => subtree(c, T, dim, scfg, seen, 1));
      const st = stack(subs, (i, la, lb) => (la === 0 && lb === 0 ? sepFor(cfg, subs[i - 1], subs[i]) + linkGap(T, side.ids[i - 1], side.ids[i]) + sibExtra(T, side.ids[i]) : cfg.cousinGap + sibExtra(T, side.ids[i])));
      const first = st.offs[0] + subs[0].c, last = st.offs[subs.length - 1] + subs[subs.length - 1].c;
      const shift = rs.h / 2 - (first + last) / 2; // la racine au milieu de ses branches
      // racine → enfants : même réserve de libellé qu'entre deux colonnes
      const g0 = prm.depthGap + (prm.organic ? 0 : labelExtra(T, rootId));
      subs.forEach((s, i) => {
        for (const [id, v] of s.pos) {
          const w = size(T.byId.get(id)).w;
          const x = side.dir > 0 ? rs.w + g0 + v.d : -g0 - v.d - w;
          out[id] = { x, y: v.b + st.offs[i] + shift };
        }
      });
    }
    return out;
  }

  /**
   * « Vers le bas » : la racine en haut, ses enfants (les grandes parties) côte à côte de gauche à
   * droite dans l'ordre du cours — on voit d'un coup d'œil en combien de parties la carte se divise.
   * Sous chaque partie, pas de liste ni de branches : des atomes. Les enfants d'un nœud gravitent
   * autour de lui, sur tout le tour sauf le côté d'où arrive le lien de son propre parent (un
   * couloir laissé libre), dans l'ordre du cours (en tournant depuis la gauche). Les feuilles se
   * posent au plus près, les enfants qui portent eux-mêmes une grappe un peu plus loin ; chaque
   * enfant reprend le même motif autour de lui, dans le prolongement de sa direction. Chaque
   * place est essayée du plus près au plus loin, et retenue seulement si ni le nœud, ni son lien,
   * ni le libellé du lien ne touchent ce qui est déjà posé. Léger désordre déterministe.
   */
  function layoutDown(rootId, T, size, prm) {
    // un plan qui descend : le titre en haut à gauche, chaque idée sous son parent, en retrait,
    // reliée à l'arête verticale qui descend sous lui. Les grandes parties se lisent dans l'ordre,
    // de haut en bas, séparées d'un blanc plus large.
    const out = {};
    const seen = new Set();
    const lbl = (id) => { const L = T.labels && T.labels.get(id); return L ? labelSize('x'.repeat(L)) : null; };
    const list = (id, x, y, depth) => {
      seen.add(id);
      out[id] = { x, y };
      const s = size(T.byId.get(id));
      const ch = (T.kids.get(id) || []).filter((c) => !seen.has(c));
      if (!ch.length) return y + s.h;
      const ls = lbl(id);
      const cx = x + Math.min(prm.treeSpine, s.w / 2) + (ls ? Math.max(prm.treeStub, ls.w + 16) : prm.treeStub) + ((T.boost && T.boost.get(id)) || 0);
      let cy = y + s.h + (depth === 0 ? prm.treeGroup : prm.treeGap), prev = null;
      for (const c of ch) {
        if (seen.has(c)) continue;
        const n = T.byId.get(c);
        if (prev) {
          const group = depth === 0 ? prm.treeGroup * 1.5 : (T.kids.get(prev) || []).length || isStruct(T.byId.get(prev)) || isStruct(n) ? prm.treeGroup : prm.treeSib;
          cy += group + linkGap(T, prev, c) + sibExtra(T, c) + (ls ? Math.max(0, ls.h + 8 - size(n).h) : 0);
        }
        cy = list(c, cx, cy, depth + 1);
        prev = c;
      }
      return cy;
    };
    list(rootId, 0, 0, 0);
    return out;
  }

  function bbox(pos, T, size, ids) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of ids) {
      const p = pos[id]; if (!p) continue;
      const s = size(T.byId.get(id));
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + s.w); y1 = Math.max(y1, p.y + s.h);
    }
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }

  /** Disposition complète d'une carte pour un mode donné (positions absolues) */
  function place(map, T, size, mode, split, prm = P) {
    const out = {};
    let cursor = 0;
    const done = new Set();
    for (const r of T.roots) {
      const loc = layoutTree(r, T, size, mode, split && r === T.roots[0] ? split : Math.ceil((T.kids.get(r) || []).length / 2), prm);
      const ids = Object.keys(loc).filter((id) => !done.has(id));
      ids.forEach((id) => done.add(id));
      const bb = bbox(loc, T, size, ids);
      // arbres successifs : les uns sous les autres (pyramide : côte à côte)
      const across = mode === 'down';
      const dx = across ? cursor - bb.x0 : -bb.x0;
      const dy = across ? -bb.y0 : cursor - bb.y0;
      for (const id of ids) out[id] = { x: loc[id].x + dx, y: loc[id].y + dy };
      cursor += (across ? bb.w : bb.h) + prm.rootGap;
    }
    // la première racine ne bouge pas (pas de saut de caméra)
    const a = T.byId.get(T.roots[0]);
    if (a && out[a.id]) {
      const ddx = a.x - out[a.id].x, ddy = a.y - out[a.id].y;
      for (const id in out) { out[id].x = Math.round(out[id].x + ddx); out[id].y = Math.round(out[id].y + ddy); }
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Distance de sécurité                                                */
  /* ------------------------------------------------------------------ */
  /* Garantie finale, quelle que soit la disposition : deux nœuds gardent au moins SAFE px entre
     eux. Un nœud trop proche est poussé avec toute sa sous-branche (la structure ne se déforme
     pas), le long de l'axe des frères (vertical, horizontal en pyramide) ; ce qui est en dessous
     est poussé à son tour. La première racine ne bouge pas. Sert aussi à réparer une carte dont
     les tailles réelles ont changé (autre écran, police). */
  const SAFE = 16;
  /** Air de lecture (carte zoomée) : deux nœuds voisins gardent AIR px ; reliés par un renvoi,
      ils s'écartent encore (place pour la flèche, et pour son libellé s'il en a un) */
  const AIR = 32;
  function aerate(map, pos, size, mode) {
    map = treeView(map);
    const link = new Map();
    for (const e of map.edges) if (e.kind !== 'tree') { const v = e.label ? 32 : 16; link.set(e.from + '|' + e.to, v); link.set(e.to + '|' + e.from, v); }
    // deux voisins de groupes différents s'écartent plus que deux frères (proximité, Gestalt)
    const par = new Map();
    for (const e of map.edges) if (e.kind === 'tree') par.set(e.to, e.from);
    return separate(map, pos, size, mode, (a, b) => AIR + (par.get(a) !== par.get(b) ? 16 : 0) + (link.get(a + '|' + b) || 0));
  }
  /** Deux nœuds à moins de SAFE px l'un de l'autre ? */
  function crowded(map, pos, size) {
    const S = R.store;
    const r = map.nodes.filter((n) => pos[n.id]).map((n) => { const z = size(S.node(map, n.id) || n), p = pos[n.id]; return [p.x, p.y, p.x + z.w, p.y + z.h]; });
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
      const a = r[i], b = r[j];
      if (Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + SAFE > 0.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + SAFE > 0.5) return true;
    }
    return false;
  }
  function separate(map, pos, size, mode, pad = SAFE) {
    map = treeView(map);
    const padOf = typeof pad === 'function' ? pad : () => pad;
    const S = R.store;
    const ids = map.nodes.map((n) => n.id).filter((id) => pos[id]);
    const kids = new Map();
    for (const e of map.edges) if (e.kind === 'tree') { if (!kids.has(e.from)) kids.set(e.from, []); kids.get(e.from).push(e.to); }
    const has = new Set(map.edges.filter((e) => e.kind === 'tree').map((e) => e.to));
    const root = ids.find((id) => !has.has(id));
    const sub = (id, out = new Set()) => { if (out.has(id)) return out; out.add(id); for (const k of kids.get(id) || []) sub(k, out); return out; };
    const sz = new Map(ids.map((id) => [id, size(S.node(map, id) || map.nodes.find((n) => n.id === id))]));
    const vertical = mode !== 'down';
    // « vers le bas » : deux parties voisines s'écartent de côté (toute la partie glisse vers la droite)
    const par = new Map();
    for (const e of map.edges) if (e.kind === 'tree') par.set(e.to, e.from);
    const partOf = (id) => { let x = id, k = 0; while (par.has(x) && par.get(x) !== root && k++ < 999) x = par.get(x); return par.get(x) === root ? x : null; };
    let moved = false;
    for (let it = 0; it < 400; it++) {
      let fix = null;
      for (let i = 0; i < ids.length && !fix; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j], A = pos[a], B = pos[b], sa = sz.get(a), sb = sz.get(b), pad = padOf(a, b);
        const ox = Math.min(A.x + sa.w, B.x + sb.w) - Math.max(A.x, B.x) + pad;
        const oy = Math.min(A.y + sa.h, B.y + sb.h) - Math.max(A.y, B.y) + pad;
        if (ox <= 0.5 || oy <= 0.5) continue;
        // le second dans le sens de lecture (plus bas / plus à droite) s'écarte vers l'avant ;
        // s'il est la racine ou un ancêtre de l'autre, c'est le premier qui recule
        if (mode === 'tree') {
          const pa = partOf(a), pb = partOf(b);
          if (pa && pb && pa !== pb) {
            const second = A.x + sa.w / 2 <= B.x + sb.w / 2 ? pb : pa;
            fix = { id: second, d: ox, sgn: 1, v: false };
            break;
          }
        }
        // pyramide : deux sœurs d'une même colonne s'écartent vers le bas (la colonne reste une colonne)
        const v = vertical || (par.get(a) === par.get(b) && Math.abs(A.x - B.x) < 2);
        const [first, second] = v ? (A.y + sa.h / 2 <= B.y + sb.h / 2 ? [a, b] : [b, a]) : (A.x + sa.w / 2 <= B.x + sb.w / 2 ? [a, b] : [b, a]);
        const d = v ? oy : ox;
        if (second !== root && !sub(second).has(first)) fix = { id: second, d, sgn: 1, v };
        else if (first !== root && !sub(first).has(second)) fix = { id: first, d, sgn: -1, v };
        else continue;
        break;
      }
      if (!fix) break;
      moved = true;
      const mv = sub(fix.id);
      // pyramide : une branche poussée de côté emmène les branches sœurs qui la suivent (à chaque
      // niveau), sinon le tronc d'une voisine passerait à travers la branche déplacée
      if (mode === 'down' && !fix.v) {
        const cx = (id) => pos[id].x + sz.get(id).w / 2;
        for (let x = fix.id, k = 0; par.has(x) && k++ < 999; x = par.get(x)) {
          for (const sb of kids.get(par.get(x)) || []) if (sb !== x && (fix.sgn > 0 ? cx(sb) > cx(x) : cx(sb) < cx(x))) sub(sb, mv);
        }
      }
      for (const id of mv) { if (fix.v) pos[id].y += fix.sgn * Math.ceil(fix.d); else pos[id].x += fix.sgn * Math.ceil(fix.d); }
    }
    return moved;
  }

  /* ------------------------------------------------------------------ */
  /* Disposition « libre » (organique)                                   */
  /* ------------------------------------------------------------------ */
  /* Un rendu « fait à la main » : la base centrée sans colonnes alignées, puis un léger
     désordre déterministe (hachage de l'identifiant : stable d'un rangement à l'autre),
     transmis à toute la sous-branche, et un éventail — les frères des extrémités se
     rapprochent du parent, la branche s'ouvre comme une molécule. Les chevauchements sont
     ensuite écartés ; l'amplitude baisse tant qu'un lien traverse un nœud ou qu'un libellé
     masque un texte (le désordre est permis, pas le fouillis). */
  function rnd(id, k) { let h = 2166136261 ^ k; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return ((h >>> 0) % 10007) / 10007; }
  const ORG = { jx: 32, jy: 14, fan: 48, pad: 24, iters: 80, gapMin: 80 };
  function placeOrganic(map, T, size, split, prm, amp) {
    const base = place(map, T, size, 'balanced', split, { ...prm, organic: true, seq: 0, satIndent: 0 });
    if (!amp) return base;
    const parent = new Map();
    for (const [pid, ks] of T.kids) for (const k of ks) parent.set(k, pid);
    const sz = (id) => size(T.byId.get(id));
    const cx = (id, P) => P[id].x + sz(id).w / 2;
    const off = {};
    const pos = {};
    for (const id in base) pos[id] = { ...base[id] };
    // parcours en largeur depuis les racines : un parent est décalé avant ses enfants
    let frontier = T.roots.slice();
    for (const r of T.roots) off[r] = { x: 0, y: 0 };
    while (frontier.length) {
      const next = [];
      for (const pid of frontier) {
        const ks = (T.kids.get(pid) || []).filter((k) => base[k]);
        const po = off[pid] || { x: 0, y: 0 };
        for (const sideSign of [1, -1]) {
          const grp = ks.filter((k) => Math.sign(cx(k, base) - cx(pid, base)) === sideSign || (sideSign === 1 && cx(k, base) === cx(pid, base)));
          grp.forEach((k, i) => {
            const t = grp.length > 1 ? (i / (grp.length - 1)) * 2 - 1 : 0;
            const lx = sideSign * ((rnd(k, 1) - 0.5) * 2 * ORG.jx - ORG.fan * t * t) * amp;
            const ly = (rnd(k, 2) - 0.5) * 2 * ORG.jy * amp;
            off[k] = { x: po.x + lx, y: po.y + ly };
          });
        }
        next.push(...ks);
      }
      frontier = next;
    }
    for (const id in pos) if (off[id]) { pos[id].x += off[id].x; pos[id].y += off[id].y; }
    // un enfant ne vient jamais à moins de ORG.gapMin du bord de son parent (place pour la courbe,
    // la jonction ET / OU et un libellé) : sinon on recule toute sa sous-branche
    const sub = (id, out = []) => { out.push(id); for (const k of T.kids.get(id) || []) if (pos[k]) sub(k, out); return out; };
    let q = T.roots.slice();
    while (q.length) {
      const nx = [];
      for (const pid of q) for (const k of T.kids.get(pid) || []) {
        if (!pos[k]) continue;
        const side = cx(k, base) >= cx(pid, base) ? 1 : -1;
        // une grande fratrie a besoin de longueur pour que ses courbes s'écartent (bouquet)
        const nk = (T.kids.get(pid) || []).length;
        const need = Math.min(120, ORG.gapMin + Math.max(0, nk - 4) * 7) + labelExtra(T, pid, false);
        const gap = side > 0 ? pos[k].x - (pos[pid].x + sz(pid).w) : pos[pid].x - (pos[k].x + sz(k).w);
        if (gap < need) { const d = side * (need - gap); for (const id of sub(k)) pos[id].x += d; }
        nx.push(k);
      }
      q = nx;
    }
    // écarter les chevauchements (marge ORG.pad) ; la première racine ne bouge pas
    const ids = Object.keys(pos);
    const fixed = T.roots[0];
    for (let it = 0; it < ORG.iters; it++) {
      let moved = false;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j], A = pos[a], B = pos[b], sa = sz(a), sb = sz(b);
        const ox = Math.min(A.x + sa.w, B.x + sb.w) - Math.max(A.x, B.x) + ORG.pad;
        const oy = Math.min(A.y + sa.h, B.y + sb.h) - Math.max(A.y, B.y) + ORG.pad;
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        // écarte selon l'axe du plus petit recouvrement ; en y, l'ordre de lecture est conservé
        const [up, dn] = A.y + sa.h / 2 <= B.y + sb.h / 2 ? [a, b] : [b, a];
        if (oy <= ox * 1.4) {
          const d = oy / 2 + 0.5;
          if (up !== fixed) pos[up].y -= dn === fixed ? 2 * d : d;
          if (dn !== fixed) pos[dn].y += up === fixed ? 2 * d : d;
        } else {
          const [l, r] = A.x <= B.x ? [a, b] : [b, a];
          const d = ox / 2 + 0.5;
          if (l !== fixed) pos[l].x -= r === fixed ? 2 * d : d;
          if (r !== fixed) pos[r].x += l === fixed ? 2 * d : d;
        }
      }
      if (!moved) break;
    }
    for (const id in pos) { pos[id].x = Math.round(pos[id].x); pos[id].y = Math.round(pos[id].y); }
    return pos;
  }

  /* ------------------------------------------------------------------ */
  /* Note d'une disposition                                              */
  /* ------------------------------------------------------------------ */
  /**
   * Libellés des liens d'arbre qui n'ont pas leur place : posés comme à l'écran (même courbe,
   * mêmes obstacles, libellés déjà posés, traits des autres liens), ceux qui recouvrent un nœud,
   * un autre libellé ou coupent un trait.
   */
  function labelClashes(map, pos, size, mode) {
    const rects = [], at = new Map();
    for (const n of map.nodes) { const p = pos[n.id]; if (!p) continue; const s = size(n); const r = { id: n.id, x: p.x, y: p.y, w: s.w, h: s.h }; rects.push(r); at.set(n.id, r); }
    const seqPrev = sequencePrev(map, at, mode);
    const child = new Set(map.edges.filter((e) => e.kind === 'tree').map((e) => e.to));
    const cols = mode === 'down' ? leafCols(map.edges.filter((e) => e.kind === 'tree').map((e) => [e.from, e.to]), (id) => at.get(id)) : new Set();
    const polys = [], items = [];
    for (const e of map.edges) {
      if (e.kind !== 'tree') continue;
      const a = at.get(e.from), b = at.get(e.to);
      if (!a || !b) continue;
      const prev = seqPrev.get(e.to);
      let cv;
      if (prev) { const q = at.get(prev); cv = elbow([[q.x + q.w, q.y + q.h / 2], [b.x, b.y + b.h / 2]]); }
      else cv = treeCurve(mode, a, a, b, b, !child.has(e.from), cols.has(e.from));
      polys.push({ pts: sample(cv, 8), ends: new Set([e.from, e.to]) });
      if (e.label) items.push({ e, cv });
    }
    // renvois libellés (frères d'une séquence, liens transverses) : vérifiés eux aussi
    const links = map.edges.filter((e) => e.kind !== 'tree' && e.label && at.get(e.from) && at.get(e.to)).slice(0, 240);
    for (const e of links) {
      const cv = route(at.get(e.from), at.get(e.from), at.get(e.to), at.get(e.to), { rects, fast: true });
      if (!cv || !cv.at) continue;
      polys.push({ pts: sample(cv, 8), ends: new Set([e.from, e.to]) });
      items.push({ e, cv, link: true });
    }
    const placed = [], out = [];
    for (const it of items) {
      const prefer = it.cv.lt != null ? it.cv.lt : 0.5;
      const p = placeLabel(it.cv, labelSize(it.e.label), rects, placed, { prefer, segs: polys, ends: [it.e.from, it.e.to] });
      placed.push(p.box);
      // un frôlement de marge ne compte pas ; un texte caché ou un trait coupé, si — et un libellé
      // chassé de sa place (poussé à côté du trait, ou glissé loin le long du lien) faute d'espace
      const sev = (p.ov > 120 ? p.ov : 0) + p.cut * 400 + (p.shift ? 160 : 0) + (Math.abs((p.t == null ? prefer : p.t) - prefer) > 0.3 ? 80 : 0);
      if (sev) { it.e._sev = sev; it.e._link = !!it.link; out.push(it.e); }
    }
    return out;
  }

  function evaluate(map, pos, size, mode, vp = {}, quick = false) {
    map = treeView(map);
    const S = R.store;
    const rects = [];
    const at = new Map();
    for (const n of map.nodes) {
      const p = pos[n.id]; if (!p) continue;
      const s = size(n);
      const r = { id: n.id, x: p.x, y: p.y, w: s.w, h: s.h };
      rects.push(r); at.set(n.id, r);
    }
    const polys = [];
    const treeLabels = [];
    const busy = busySides(map, mode, at, (r) => r);
    const seqPrev = sequencePrev(map, at, mode);
    const child = new Set(map.edges.filter((e) => e.kind === 'tree').map((e) => e.to));
    const colPar = mode === 'down' ? leafCols(map.edges.filter((e) => e.kind === 'tree').map((e) => [e.from, e.to]), (id) => at.get(id)) : new Set();
    for (const e of map.edges) {
      if (e.kind !== 'tree') continue;
      const a = at.get(e.from), b = at.get(e.to);
      if (!a || !b) continue;
      let cv;
      const prev = seqPrev.get(e.to);
      if (prev) { const q = at.get(prev); cv = elbow([[q.x + q.w, q.y + q.h / 2], [b.x, b.y + b.h / 2]]); }
      else cv = treeCurve(mode, a, a, b, b, !child.has(e.from), colPar.has(e.from));
      polys.push({ pts: sample(cv, 8), ends: new Set([e.from, e.to]) });
      if (e.label) treeLabels.push({ cv, label: e.label });
    }
    let hits = 0, cross = 0, len = 0, lblOv = 0, over = 0;
    const placed = [];
    for (const t of treeLabels) { const p = placeLabel(t.cv, labelSize(t.label), rects, placed, { prefer: t.cv.lt != null ? t.cv.lt : 0.5 }); placed.push(p.box); if (p.ov > 0) lblOv++; }
    for (const e of map.edges) {
      if (e.kind !== 'link') continue;
      const a = at.get(e.from), b = at.get(e.to);
      if (!a || !b) continue;
      // note d'une disposition : le routeur orthogonal (rapide, prévisible) suffit à comparer les dispositions ;
      // le tracé définitif (courbes, points de passage) est choisi au rendu, disposition fixée
      const rt = routeOrth(a, a, b, b, { rects, polys, placed, busy, fast: quick, label: e.label ? labelSize(e.label) : null });
      hits += rt.hits; cross += rt.cross; len += rt.len;
      if (rt.pts) over += overRun(rt.pts, pointGrid(polys), a, a, b, b);
      polys.push({ pts: rt.pts, ends: new Set([e.from, e.to]) });
      if (e.label) { const p = placeLabel(rt, labelSize(e.label), rects, placed); placed.push(p.box); if (p.ov > 0) lblOv++; }
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
    const W = x1 - x0, H = y1 - y0;
    const vw = vp.w || 1280, vh = vp.h || 800;
    const fit = Math.min(1.2, Math.min(vw / (W + 64), vh / (H + 64)));
    // proximité ambiguë (Gestalt) : deux voisins de colonne qui n'ont pas le même parent doivent
    // être nettement plus éloignés que deux frères — sinon l'œil les croit du même groupe
    const parentOf = new Map();
    for (const e of map.edges) if (e.kind === 'tree') parentOf.set(e.to, e.from);
    const horizontal = mode !== 'down';
    const cols = new Map();
    for (const r of rects) { const k = Math.round((horizontal ? r.x : r.y) / 12); if (!cols.has(k)) cols.set(k, []); cols.get(k).push(r); }
    let amb = 0, sibGaps = [], cousinGaps = [];
    for (const list of cols.values()) {
      list.sort((a, b) => (horizontal ? a.y - b.y : a.x - b.x));
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i];
        const g = horizontal ? b.y - (a.y + a.h) : b.x - (a.x + a.w);
        if (parentOf.get(a.id) === parentOf.get(b.id)) sibGaps.push(g); else cousinGaps.push(g);
      }
    }
    const medSib = sibGaps.length ? sibGaps.sort((a, b) => a - b)[Math.floor(sibGaps.length / 2)] : 10;
    for (const g of cousinGaps) if (g < medSib * 1.8) amb++;
    // longs arcs de la hiérarchie : un parent loin de ses enfants oblige à suivre une longue courbe
    let reach = 0;
    // (« vers le bas » : l'arête d'une liste est droite, sa longueur ne coûte rien à suivre)
    if (mode !== 'tree') for (const e of map.edges) {
      if (e.kind !== 'tree') continue;
      const a = at.get(e.from), b = at.get(e.to);
      if (!a || !b) continue;
      const d = horizontal ? Math.abs((b.y + b.h / 2) - (a.y + a.h / 2)) : Math.abs((b.x + b.w / 2) - (a.x + a.w / 2));
      reach += Math.max(0, d - 220) / 100;
    }
    // forme : une carte au format de l'écran se parcourt sans gymnastique
    const aspect = Math.abs(Math.log((W / Math.max(1, H)) / (vw / vh)));
    const w = P.w;
    const cost = w.hit * hits + w.cross * cross + w.label * lblOv + w.len * (len / 100) - w.fit * Math.log(Math.max(0.02, fit))
      + w.over * (over / 100) + w.amb * amb + w.reach * reach + w.aspect * aspect + (w.mode[mode] || 0)
      - w.seq * new Set(seqPrev.values()).size / 2; // une frise lue d'un trait vaut un peu de largeur
    return { cost, hits, cross, lblOv, over: Math.round(over), len: Math.round(len), fit: +fit.toFixed(3), amb, reach: +reach.toFixed(1), aspect: +aspect.toFixed(2), W: Math.round(W), H: Math.round(H) };
  }

  /**
   * Range la carte. opts.mode : 'auto' (défaut) | 'tree' | 'right' | 'balanced' | 'down' | 'organic'.
   * Renvoie { pos: {id: {x, y}}, mode, score, tried: [...] } sans muter la carte.
   */
  /** Carte « tout en renvois » vue comme un arbre : les liens qui portent la hiérarchie dérivée
      (R.store.hierarchy) comptent comme hiérarchiques, les autres comme renvois. Copie légère (mêmes
      nœuds, liens copiés) : la carte elle-même n'est pas modifiée. Carte à hiérarchie explicite : telle quelle. */
  function treeView(map) {
    const S = R.store;
    if (!S || !S.hierarchy || map._treeView) return map;
    const H = S.hierarchy(map);
    if (!H.derived) return map;
    const par = new Set(H.parent.values());
    if (!par.size) return map;
    const view = { ...map, _treeView: true, edges: map.edges.map((e) => (par.has(e) ? (e.kind === 'tree' ? e : { ...e, kind: 'tree' }) : e.kind === 'tree' ? { ...e, kind: 'link' } : e)) };
    delete view.linkVer;
    return view;
  }

  function arrange(map, size = (n) => estimate(n, map), opts = {}) {
    map = treeView(map);
    const T = buildTree(map);
    if (!T.roots.length) return { pos: {}, mode: 'right', score: null, tried: [] };
    // la carte du plan est toujours une pyramide : sommaire lisible d'un coup d'œil
    // le choix de l'utilisateur prime toujours ; sans choix, le plan d'un dossier part en pyramide
    const want = opts.mode ? opts.mode : map.role === 'plan' ? 'down' : 'auto';
    const main = T.kids.get(T.roots[0]) || [];
    const cands = [];
    const push = (mode, split) => cands.push({ mode, split });
    if (want === 'auto' || want === 'right') push('right');
    // vers le bas : dès deux parties, on voit d'emblée comment la carte se divise (préférée en automatique)
    if (want === 'tree' || (want === 'auto' && main.length >= 2)) push('tree');
    // pyramide : seulement pour une petite hiérarchie peu profonde (sinon trop large pour être lue)
    const depthOf = (id, d = 0, seen = new Set()) => { if (seen.has(id)) return d; seen.add(id); return Math.max(d, ...(T.kids.get(id) || []).map((c) => depthOf(c, d + 1, seen))); };
    const small = map.nodes.length <= 24 && depthOf(T.roots[0]) <= 3;
    if (want === 'down' || (want === 'auto' && small)) push('down');
    if (want === 'balanced' || (want === 'auto' && main.length >= 4)) {
      // coupures candidates autour de l'équilibre des hauteurs (ordre horaire conservé)
      const n = main.length;
      if (n < 2) push('balanced', n);
      else {
        const hs = main.map((c) => { const L = subtree(c, T, (x) => { const s = size(x); return { dl: s.w, bl: s.h }; }, { gap: P.depthGap, leafGap: P.leafGap, sibGap: P.sibGap, structGap: P.structGap, cousinGap: P.cousinGap }, new Set([T.roots[0]])); const l = L.lv; let lo = Infinity, hi = -Infinity; for (const v of l) { lo = Math.min(lo, v.lo); hi = Math.max(hi, v.hi); } return hi - lo; });
        const total = hs.reduce((s, x) => s + x, 0);
        let acc = 0, k = 1;
        for (let i = 0; i < n; i++) { acc += hs[i]; if (acc >= total / 2) { k = i + 1; break; } }
        const ks = new Set([k, k - 1, k + 1, Math.ceil(n / 2)].filter((x) => x >= 1 && x < n));
        for (const s of ks) push('balanced', s);
      }
    }
    // libre : mêmes coupures que la centrée (ou tout à droite pour une petite racine)
    if (want === 'auto' || want === 'organic') {
      const splits = new Set(cands.filter((c) => c.mode === 'balanced').map((c) => c.split));
      if (!splits.size) splits.add(main.length >= 4 ? Math.ceil(main.length / 2) : main.length);
      for (const sp of splits) push('organic', sp);
    }
    let best = null;
    const tried = [];
    const run = (c, prm, quick = false) => {
      if (c.mode === 'organic') {
        // l'amplitude du désordre baisse tant que la carte n'est pas propre
        let pick = null;
        for (const amp of [1, 0.55, 0.25, 0]) {
          const pos = placeOrganic(map, T, size, c.split, prm, amp);
          const sc = evaluate(map, pos, size, 'organic', opts.viewport, quick);
          const cand = { pos, mode: 'organic', split: c.split, prm, score: { ...sc, amp } };
          if (!pick || sc.cost < pick.score.cost) pick = cand;
          if (sc.hits === 0 && sc.lblOv === 0) { pick = cand; break; }
        }
        tried.push({ mode: 'organic', split: c.split, ...pick.score });
        return pick;
      }
      const pos = place(map, T, size, c.mode, c.split, prm);
      const sc = evaluate(map, pos, size, c.mode, opts.viewport, quick);
      tried.push({ mode: c.mode, split: c.split, ...sc });
      return { pos, mode: c.mode, split: c.split, prm, score: sc };
    };
    // vers le bas : réglages appris (corrections à la main), départs proposés par les cartes
    // semblables (méta-apprentissage), puis affinage réglage par réglage avec la note apprise
    const L = opts.learn === false ? null : R.learn;
    const tuneTree = (c) => {
      const own = { ...P, ...L.params() };
      const note = (prm) => { const pos = place(map, T, size, 'tree', c.split, prm); return { prm, v: L.cost(L.features(map, pos, size, opts.viewport)) }; };
      const base = note(own);
      let cur = base;
      for (const p of L.suggest(map)) { const t = note({ ...own, ...p }); if (t.v < cur.v - 0.01) cur = t; }
      if (!opts.fast && map.nodes.length <= 120) {
        for (const [k, vals] of Object.entries(L.TUNE)) for (const v of vals) {
          if (cur.prm[k] === v) continue;
          const t = note({ ...cur.prm, [k]: v });
          if (t.v < cur.v - 0.01) cur = t;
        }
      }
      if (!opts.fast && cur !== base) L.remember(map, cur.prm, base.v - cur.v);
      return run(c, cur.prm);
    };
    // 1) chaque disposition avec les réglages par défaut
    const firsts = cands.map((c) => (c.mode === 'tree' && L ? tuneTree(c) : run(c, P))).sort((a, b) => a.score.cost - b.score.cost);
    best = firsts[0];
    // 2) l'optimiseur affine les deux meilleures (descente par coordonnées sur SEARCH) :
    //    écarts, colonnes, retraits — chaque réglage n'est gardé que s'il améliore la note
    const budget = opts.fast ? 0 : map.nodes.length > 80 ? 1 : 2;
    for (const start of firsts.slice(0, opts.fast ? 0 : 2)) {
      // affinage en évaluation rapide (sans départage des croisements), note complète à la fin
      let cur = run({ mode: start.mode, split: start.split }, start.prm, true);
      const base = cur;
      for (let round = 0; round < budget; round++) {
        let improved = false;
        for (const [k, vals] of Object.entries(SEARCH)) {
          if (cur.mode === 'tree' || (cur.mode === 'down' && k !== 'structGap')) continue;
          if (cur.mode === 'organic' && !['depthGap', 'cousinGap', 'leafGap'].includes(k)) continue;
          for (const v of vals) {
            if (cur.prm[k] === v) continue;
            const cand = run({ mode: cur.mode, split: cur.split }, { ...cur.prm, [k]: v }, true);
            if (cand.score.cost < cur.score.cost - 0.01) { cur = cand; improved = true; }
          }
        }
        if (!improved) break;
      }
      if (cur === base) continue;
      const full = run({ mode: cur.mode, split: cur.split }, cur.prm);
      if (full.score.cost < best.score.cost) best = full;
    }
    // garantie finale : distance de sécurité entre tous les nœuds, quelle que soit la disposition
    const finish = (src) => {
      const pos = {};
      for (const id in src) pos[id] = { ...src[id] };
      separate(map, pos, size, best.mode);
      // vers le bas : le plan a déjà gardé ses distances — l'aérer le disloquerait
      // l'air n'est gardé que s'il n'a rien cassé (sur une très grande carte, les poussées en chaîne
      // peuvent ne pas converger et laisser des nœuds se chevaucher : on garde alors la version sûre)
      if (best.mode !== 'tree') {
        const airy = {};
        for (const id in pos) airy[id] = { ...pos[id] };
        aerate(map, airy, size, best.mode);
        if (!crowded(map, airy, size)) Object.assign(pos, airy);
      }
      return pos;
    };
    let pos = finish(best.pos);
    // place des libellés : là où un libellé ne tient pas sur son lien (il recouvrirait un nœud, un
    // autre libellé ou un trait), on donne de l'air — plus de longueur au lien, plus d'écart entre
    // l'enfant et ses voisins — et on refait la disposition ; on garde la meilleure, en peu de tours
    // indices venus du rendu réel (l'éditeur a vu un libellé décalé, un trait qui traverse un nœud…) :
    // arêtes « from|to » → nombre de fois signalées ; on leur donne d'emblée l'air correspondant
    const hints = opts.hints && opts.hints.size ? opts.hints : null;
    if (opts.labelFit !== false && (hints || map.edges.some((e) => e.label))) {
      let bad = labelClashes(map, pos, size, best.mode);
      T.boost = new Map(); T.sib = new Map();
      const parentOf = new Map();
      for (const [pid, ks] of T.kids) for (const k of ks) parentOf.set(k, pid);
      const grow = (e) => {
        const ls = e.label ? labelSize(e.label) : { w: 40, h: 20 };
        // renvoi : on écarte ses deux bouts (la place réservée au libellé grandit)
        if (e._link) {
          for (const k of [e.from + '|' + e.to, e.to + '|' + e.from]) { const o = T.links.get(k) || { w: 16, h: 16 }; T.links.set(k, { w: Math.min(o.w + 32, ls.w + 160), h: Math.min(o.h + 20, ls.h + 100) }); }
          return;
        }
        T.boost.set(e.from, Math.min(200, (T.boost.get(e.from) || 0) + (best.mode === 'tree' ? 16 : 24)));
        const add = Math.ceil(ls.h / 2 + 6);
        T.sib.set(e.to, Math.min(128, (T.sib.get(e.to) || 0) + add));
        // le voisin qui suit s'écarte aussi : le libellé a de l'air des deux côtés
        const ks = T.kids.get(parentOf.get(e.to)) || [];
        const nx = ks[ks.indexOf(e.to) + 1];
        if (nx) T.sib.set(nx, Math.min(128, (T.sib.get(nx) || 0) + add));
      };
      if (hints) {
        for (const e of map.edges) {
          const n = hints.get(e.from + '|' + e.to) || hints.get(e.to + '|' + e.from);
          if (!n) continue;
          e._link = e.kind !== 'tree';
          for (let i = 0; i < Math.min(6, n); i++) grow(e);
        }
        pos = finish(run({ mode: best.mode, split: best.split }, best.prm).pos);
        bad = labelClashes(map, pos, size, best.mode);
      }
      for (let round = 0, R2 = map.nodes.length > 150 ? 2 : map.nodes.length > 60 ? 4 : 6; round < R2 && bad.length; round++) {
        for (const e of bad) grow(e);
        const again = finish(run({ mode: best.mode, split: best.split }, best.prm, true).pos);
        const b2 = labelClashes(map, again, size, best.mode);
        const sum = (l) => l.reduce((t, e) => t + e._sev, 0);
        if (b2.length < bad.length || (b2.length === bad.length && sum(b2) < sum(bad) * 0.8)) { pos = again; bad = b2; }
        else if (b2.length > bad.length) break;
      }
      for (const e of map.edges) { delete e._sev; delete e._link; }
      T.boost = null; T.sib = null;
    }
    return { pos, mode: best.mode, score: best.score, params: best.prm, tried };
  }

  /** Compatibilité : positions seules, dans la disposition actuelle (ou celle demandée) */
  function tidy(map, size = (n) => estimate(n, map), opts = {}) {
    return arrange(map, size, { mode: opts.mode || map.layout || 'right', viewport: opts.viewport }).pos;
  }

  /** Sens de croissance d'une branche : où poser un enfant, un frère */
  function flow(map, node) {
    if (map.layout === 'down') return { child: 'down', sib: 'x' };
    const S = R.store;
    // vers le bas : plan en retrait — l'enfant se pose dessous, décalé à droite ; les frères s'empilent
    if (map.layout === 'tree') return { child: 'indent', sib: 'y' };
    const p = S.parentOf(map, node.id);
    // côté gauche d'une carte centrée : la branche pousse vers la gauche
    if (p && node.x + 1 < p.x) return { child: 'left', sib: 'y' };
    if (!p && (map.layout === 'balanced' || map.layout === 'organic')) return { child: 'right', sib: 'y' };
    let a = p;
    while (a) { const pp = S.parentOf(map, a.id); if (!pp) break; if (a.x + 1 < pp.x) return { child: 'left', sib: 'y' }; a = pp; }
    return { child: 'right', sib: 'y' };
  }

  /** Position d'un nouvel enfant : après le dernier enfant existant, du bon côté */
  function childSlot(map, parent, size = (n) => estimate(n, map)) {
    const S = R.store;
    const ch = S.childrenOf(map, parent.id);
    const ps = size(parent);
    const f = flow(map, parent);
    if (f.child === 'indent') {
      // sous le dernier enfant et toute sa descendance, au même retrait
      if (!ch.length) return { x: parent.x + Math.min(P.treeSpine, ps.w / 2) + P.treeStub, y: parent.y + ps.h + P.treeGap };
      const last = ch[ch.length - 1];
      let bottom = last.y + size(last).h;
      for (const id of S.descendants(map, last.id)) { const n = S.node(map, id); if (n) bottom = Math.max(bottom, n.y + size(n).h); }
      return { x: last.x, y: bottom + P.treeSib };
    }
    if (f.child === 'down') {
      if (!ch.length) return { x: parent.x + ps.w / 2 - 60, y: parent.y + ps.h + P.downGap };
      const last = ch[ch.length - 1];
      return { x: last.x + size(last).w + P.downSibGap, y: last.y };
    }
    // séquence en ligne (méthode, chronologie) : l'étape suivante se pose à droite de la dernière
    if (ch.length >= 2 && ch.every((c) => Math.abs(c.y - ch[0].y) <= 1) && ch[0].x > parent.x + ps.w) {
      const last = ch.reduce((m, c) => (c.x > m.x ? c : m), ch[0]);
      return { x: last.x + size(last).w + SEQ.gap, y: last.y };
    }
    const side = ch.filter((c) => (f.child === 'left' ? c.x < parent.x : c.x >= parent.x));
    if (!side.length) return f.child === 'left' ? { x: parent.x - P.depthGap - 160, y: parent.y + ps.h / 2 - 22 } : { x: parent.x + ps.w + P.depthGap, y: parent.y + ps.h / 2 - 22 };
    const last = side.reduce((m, c) => (c.y > m.y ? c : m), side[0]);
    return { x: last.x, y: last.y + size(last).h + GAP_Y };
  }

  /** Place libre pour un nouveau nœud de w × h près de `at` : `at` si rien ne la gêne, sinon la plus
      proche en descendant (et en montant, sauf `down`) par demi-hauteurs, puis une colonne plus loin du
      côté `side` (1 droite, -1 gauche). Aucun autre nœud ne bouge (pas de rangement à l'ajout). */
  function freeSlot(map, at, w, h, size = (n) => estimate(n, map), { side = 1, down = false, pad = 16 } = {}) {
    const rects = map.nodes.map((n) => { const s = size(n); return [n.x - pad, n.y - pad, n.x + s.w + pad, n.y + s.h + pad]; });
    const free = (x, y) => !rects.some((r) => x < r[2] && x + w > r[0] && y < r[3] && y + h > r[1]);
    const step = Math.max(20, Math.round(h / 2));
    for (let col = 0; col < 8; col++) {
      const x = at.x + side * col * (w + P.depthGap / 2);
      for (let k = 0; k <= 30; k++) {
        if (free(x, at.y + k * step)) return { x, y: at.y + k * step };
        if (!down && k && free(x, at.y - k * step)) return { x, y: at.y - k * step };
      }
    }
    return { x: at.x, y: at.y };
  }

  /* Version du moteur de rangement : À INCRÉMENTER à chaque changement de disposition ou de
     rangement (layout.js, tailles, libellés…). Au chargement, toute carte rangée par une version
     antérieure est rangée à nouveau (store.load → relayout), avec « Annuler » à l'ouverture. */
  const ENGINE = 6; // 6 : réserve de libellé réelle en droite/centrée (racine comprise) ; vers le bas, libellé sur la descente de l'enfant ; vérification auto sur le rendu réel ; 5 : défaut « Libre » rétabli ; écarts réservés à la taille des libellés ; libellés de colonne sur le bras ; boucle de vérification des libellés (renvois compris) ; 4 : liens porteurs tracés en arbre ; 3 : 3 : cartes « tout en renvois » rangées selon leur hiérarchie dérivée
  // disposition choisie pour une carte (sans choix : pyramide pour le plan d'un dossier, libre sinon)
  const defaultPick = (m) => (m.role === 'plan' ? 'down' : 'organic');
  const pickOf = (m) => m.layoutPick || defaultPick(m);

  R.layout = {
    ENGINE, pickOf, defaultPick, P, SEARCH, role, GAP_X, GAP_Y, GAP_ROOT,
    estimate, labelSize,
    arrange, tidy, evaluate, childSlot, freeSlot, treeView, flow, separate, SAFE, _labelClashes: labelClashes,
    treeSides, treeCurve, leafCols, sequencePrev, LABEL_W, calm, orthoOf, manualCurve, viaPoint, toVia, viaInsertAt, throughCurve, anchorPoint, nearestAnchor, hug, radiusOf, busySides, sidePoint, cubic, elbow, busDown, route, placeLabel, sample,
  };
})(window.R);
