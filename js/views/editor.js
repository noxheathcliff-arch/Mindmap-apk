/* Pioneer — Éditeur de carte
   Canvas infini (pan / zoom / pincement), nœuds typés, liens hiérarchiques et renvois,
   panneau de note (docké / latéral / bottom sheet), annuler/rétablir, mode masqué. */
(function (R) {
  'use strict';
  const { U, ui, store: S, motion } = R;
  const { h } = U;
  R.views = R.views || {};

  const MIN_K = 0.2, MAX_K = 2.5;
  const EDGE_PRESETS = ['ET', 'OU', 'sauf', 'implique', 'voir', 'car', 'donc'];
  // apprendre / réviser : la vue choisie à la main sur une carte, et les indices déjà montrés (le temps de la session)
  const chosenMode = new Map();
  const hinted = new Set();

  R.views.editor = {
    mount(el, route) {
      const map = S.map(route.id);
      if (!map) {
        el.appendChild(h('div.page', h('div.page-scroll', ui.emptyState({
          icon: 'map', title: 'Carte introuvable', text: 'Elle a peut-être été supprimée.',
          action: ui.btn('Retour aux cours', { variant: 'filled', onClick: () => R.app.go('#/') }),
        }))));
        return {};
      }
      return new Editor(el, map, route);
    },
  };

  /* ==================================================================== */
  function Editor(root, map, route) {
    const ed = this;
    /** Vue d'ouverture : celle demandée (lien vers la fiche, nœud à montrer…), sinon celle choisie
        tout à l'heure sur cette carte, sinon la fiche si l'on est venu apprendre */
    function startMode(r) {
      const q = r.q || {};
      if (r.mode === 'plan' || q.n || q.new || q.refaire || q.print) return r.mode || 'map';
      return chosenMode.get(map.id) || (S.studyOf(map.courseId) === 'learn' ? 'plan' : 'map');
    }
    const course = () => S.course(map.courseId);
    // cours partagé : son apparence (course.look) s'applique tant que la carte est ouverte
    const releaseLook = S.useLook(map.courseId);

    const st = {
      view: { x: 0, y: 0, k: 1 },
      sel: new Set(),
      primary: null,
      selEdge: null,
      els: new Map(),        // id → élément nœud
      sizes: new Map(),      // id → {w,h}
      edgeEls: new Map(),    // id → {g, path, hit, label}
      bundleEls: new Map(),  // fourche → {g, trunk, hit, label}
      joinEls: new Map(),    // jonction → {g, trunk, hit, label}
      editing: null,
      linking: null,
      masked: false,
      revealed: new Set(),
      holes: null,           // carte à trous : { order, set, grade, only, cur, pending }
      steps: null,           // pas à pas : { order, i, timer } — seuls les i premiers nœuds existent
      guide: null,           // fil de lecture : { from, to, start, edge } (recalculé à chaque rendu)
      undo: [], redo: [],
      coalesce: null, coalesceAt: 0,
      mode: startMode(route),
      paneOpen: false,
      sheet: 'closed',
      paneFor: undefined,
      noteTab: null,
      fresh: new Set(),      // nœuds nés (animation)
      origin: new Map(),     // id → parent d'où le nœud émerge (clonage)
      retract: new Map(),    // id → parent dans lequel le nœud se range (repli)
      lastTap: null,
      destroyed: false,
    };
    // un nœud qui change de taille après coup (police, progression, image, texte) : sans ça, les
    // liens restent accrochés à l'ancien bord et semblent se décoller
    let sizeDirty = false;
    const sizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
      for (const en of entries) {
        const el = en.target, id = el.dataset.id, old = id && st.sizes.get(id);
        if (!old || el.classList.contains('dying') || !el.isConnected) continue;
        if (Math.abs(el.offsetWidth - old.w) > 1 || Math.abs(el.offsetHeight - old.h) > 1) { el.dataset.sized = ''; sizeDirty = true; }
      }
      if (sizeDirty && !st.destroyed) requestAnimationFrame(() => { if (!sizeDirty || st.destroyed) return; sizeDirty = false; measure(); renderEdges(); });
    }) : null;
    ed.st = st;

    /* ------------------------------------------------------------------ */
    /* DOM                                                                */
    /* ------------------------------------------------------------------ */
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'edges');
    svg.innerHTML = '<defs>' +
      '<marker id="arw" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" style="fill:var(--outline)"/></marker>' +
      '<marker id="arw-c" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" style="fill:context-stroke"/></marker>' +
      '<marker id="arw-sel" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1.5 L9,5 L1,8.5 z" style="fill:var(--on-surface)"/></marker>' +
      '</defs><g class="edges-g"></g><path class="temp-edge" d=""/>';
    const edgesG = svg.querySelector('.edges-g');
    const tempEdge = svg.querySelector('.temp-edge');

    const nodesLayer = h('div.nodes');
    const labelsLayer = h('div.edge-labels');
    // étiquettes de fourche au-dessus des nœuds : le libellé commun ne doit jamais être masqué
    const junctionLayer = h('div.edge-labels.junctions');
    // libellés au-dessus des nœuds : un libellé masqué par un nœud est une information perdue
    // poignées du lien sélectionné (départ, arrivée, courbure) : au-dessus de tout, taille constante à l'écran
    const handlesLayer = h('div.edge-handles', { hidden: true },
      ['a1', 'a2'].map((w) => h('div.eh', { dataset: { eh: w }, class: 'eh-' + w, 'aria-hidden': 'true' }, h('i', h('b')))));
    const world = h('div.world', svg, nodesLayer, labelsLayer, junctionLayer, handlesLayer);
    const marquee = h('div.marquee', { hidden: true });
    const grid = h('div.grid', { 'aria-hidden': 'true' });
    const canvas = h('div.canvas', { tabindex: '0', role: 'application', 'aria-label': 'Carte mentale — ' + map.title, dataset: { hero: 'map:' + map.id + ':thumb' } }, grid, world, marquee);

    const ctxBar = h('div.ctx-bar', { role: 'toolbar', 'aria-label': 'Actions du nœud' });
    const banner = h('div.ed-banner', { hidden: true, role: 'status' });
    const zoomLabel = h('button.zoom-label', { type: 'button', 'data-tip': 'Zoom 100 %', onclick: () => zoomTo(1) }, '100 %');
    const vtool = buildVToolbar();
    const coach = h('div.coach', { hidden: true });
    const planHost = h('div.plan-host', { hidden: true });
    // fil de lecture : quand le nœud à lire ensuite est hors de l'écran, une pastille au bord
    // pointe vers lui ; la toucher y mène
    const guidePin = h('button.guide-pin', { type: 'button', hidden: true, 'aria-label': 'Aller au nœud suivant à lire', onclick: (e) => { e.stopPropagation(); if (st.guide && st.guide.start && !st.sel.size) { const to = st.guide.to; focusHole(to); } else guideNext(); } },
      h('span.guide-pin-arrow', R.icon('arrowUp', 18)), h('span.guide-pin-l'));
    guidePin.addEventListener('pointerdown', (e) => e.stopPropagation());
    const stage = h('div.ed-stage', canvas, vtool, ctxBar, banner, coach, planHost, guidePin);

    const pane = h('aside.pane', { 'aria-label': 'Note du nœud' });
    const paneHandle = h('div.sheet-handle', { 'aria-hidden': 'true' }, h('span'));
    const paneInner = h('div.pane-inner');
    pane.append(paneHandle, paneInner);

    const bottomBar = h('div.bottombar', { role: 'toolbar' });
    const saveState = h('span.save-state', { 'aria-live': 'polite' }, R.icon('check', 16), h('span', 'Enregistré'));
    const titleBtn = h('button.ed-title', { type: 'button', 'data-tip': 'Renommer la carte', onclick: () => { if (!guard()) R.actions.renameMap(map); }, dataset: { hero: 'map:' + map.id + ':title' } });
    const crumbCourse = h('a.crumb', { href: '#/cours/' + map.courseId });
    // dossiers du plan entre le cours et la carte : « Partie I › Chapitre 1 »
    const crumbPath = h('span.ed-path');
    const undoBtn = ui.iconBtn('undo', { title: 'Annuler', onClick: () => undo() });
    const redoBtn = ui.iconBtn('redo', { title: 'Rétablir', onClick: () => redo() });
    undoBtn.dataset.kbd = `${U.mod} Z`; redoBtn.dataset.kbd = `${U.mod} ⇧ Z`;
    const paneBtn = ui.iconBtn('panel', { title: 'Panneau de note', cls: 'only-docked', onClick: () => togglePane() });
    /* Lecture seule : un interrupteur dans la barre ; allumé, il affiche son libellé */
    const lockBtn = h('button.ed-lock', { type: 'button' }, h('span.ed-lock-ic'), h('span.ed-lock-l', 'Lecture seule'));
    lockBtn.addEventListener('click', () => toggleReadOnly());
    const moreBtn = ui.iconBtn('more', { title: 'Options de la carte' });
    moreBtn.addEventListener('click', () => R.actions.mapMenu(moreBtn, map, () => R.app.go('#/cours/' + map.courseId, { replace: true }), { inEditor: true }));
    // venu apprendre : la fiche (Plan) passe devant la carte, dans la barre comme à l'ouverture
    const learning = S.studyOf(map.courseId) === 'learn';
    const modeSeg = h('div.segmented.seg-sm.mode-seg', { role: 'tablist', 'aria-label': 'Affichage' },
      learning ? [segBtn('plan', 'Plan', 'outline'), segBtn('map', 'Carte', 'map')] : [segBtn('map', 'Carte', 'map'), segBtn('plan', 'Plan', 'outline')]);

    function segBtn(mode, label, icon) {
      const b = h('button.seg-btn', { type: 'button', role: 'tab', dataset: { mode }, 'data-tip': label + ' (P)' }, R.icon(icon, 18), h('span.seg-l', label));
      b.addEventListener('click', () => setMode(mode));
      return b;
    }
    ui.segIndicator(modeSeg, 'editor-mode');

    const topbar = h('header.topbar.ed-topbar',
      ui.iconBtn('back', { title: 'Retour', onClick: () => { flushEdit(); R.app.go(S.folder(map.folderId) ? '#/dossier/' + map.folderId : '#/cours/' + map.courseId); } }),
      h('div.ed-crumbs', crumbCourse, crumbPath, h('span.crumb-sep', R.icon('chevronRight', 16)), titleBtn),
      modeSeg,
      h('div.topbar-actions', lockBtn, saveState, h('span.only-wide-ed.ed-history', undoBtn, redoBtn),
        ui.iconBtn('search', { title: 'Rechercher', cls: 'ed-search', onClick: (e) => R.search.open('', { from: e.currentTarget }) }), paneBtn, moreBtn));

    const body = h('div.ed-body', stage, pane);
    const page = h('div.page.page-editor', topbar, body, bottomBar);
    root.appendChild(page);

    /* ------------------------------------------------------------------ */
    /* Lecture seule                                                      */
    /* ------------------------------------------------------------------ */
    /* La carte se lit, se parcourt et se révise (sélection, notes, replier, isoler, masqué,
       Plan) ; tout ce qui change son contenu est refusé ici et, par sécurité, dans mutate. */
    const ro = () => !!map.readOnly;
    let roNudgeAt = 0;
    /** true si l'action doit être refusée (et le signale, sans répéter le message) */
    function guard() {
      if (!ro()) return false;
      const now = Date.now();
      if (now - roNudgeAt > 2500) {
        roNudgeAt = now;
        ui.snack('Carte en lecture seule', { action: 'Modifier', onAction: () => S.setReadOnly(map.id, false) });
      }
      // l'interrupteur se signale : petit balancement, une fois
      lockBtn.classList.remove('nudge'); void lockBtn.offsetWidth; lockBtn.classList.add('nudge');
      return true;
    }
    function toggleReadOnly() {
      const on = !ro();
      S.setReadOnly(map.id, on);
      if (on) ui.snack('Lecture seule : la carte ne peut plus être modifiée', { action: 'Annuler', onAction: () => S.setReadOnly(map.id, false), duration: 3000 });
    }
    function applyReadOnly(first) {
      const on = ro();
      page.classList.toggle('is-ro', on);
      lockBtn.setAttribute('aria-pressed', String(on));
      lockBtn.setAttribute('aria-label', on ? 'Lecture seule activée — autoriser les modifications' : 'Passer en lecture seule');
      lockBtn.dataset.tip = on ? 'Autoriser les modifications' : 'Lecture seule';
      const ic = lockBtn.querySelector('.ed-lock-ic');
      U.clear(ic); ic.appendChild(R.icon(on ? 'lock' : 'lockOpen', 20));
      if (first) return;
      if (on) { flushEdit(); if (st.linking) stopLinking(); if (st.selEdge) select(null); st.noteTab = 'read'; }
      ic.classList.remove('swap'); void ic.offsetWidth; ic.classList.add('swap');
      ctxKey = ''; bbKey = '';
      render(); renderPane(true); positionCtx(); renderBottomBar(); updateBanner();
    }

    /* ------------------------------------------------------------------ */
    /* Historique                                                         */
    /* ------------------------------------------------------------------ */
    const snapshot = () => JSON.stringify({ nodes: map.nodes, edges: map.edges, layout: map.layout || null, layoutPick: map.layoutPick || null, calm: map.calm || 0, typeColors: map.typeColors || null, arranged: !!map.arranged });
    /* disposition faite main (nœud déplacé, lien retouché, stabilisateur réglé) : la carte n'est plus
       rangée d'office (S.relayoutOutdated, migration des liens) ; « Ranger » relancé la rend au moteur */
    const handMade = () => { map.arranged = true; };
    /* tracé des liens (ancres, forme, points, courbure, point de fusion) : pour repérer une retouche */
    const traceSig = () => JSON.stringify(map.edges.map((e) => [e.a1, e.a2, e.bend, e.via, e.style && e.style.shape, e.jxy]));
    /* view : changement d'affichage (replier, isoler), permis en lecture seule */
    function mutate(fn, { coalesce, pane: refreshPane = true, type = 'edit', view = false } = {}) {
      if (!view && guard()) return undefined;
      const now = Date.now();
      if (!(coalesce && st.coalesce === coalesce && now - st.coalesceAt < 1500)) {
        st.undo.push(snapshot());
        if (st.undo.length > 150) st.undo.shift();
        st.redo = [];
      }
      st.coalesce = coalesce || null;
      st.coalesceAt = now;
      const r = fn();
      // les fourches restent cohérentes après toute modification (suppression, nature…)
      S.normalizeGroups(map.edges);
      S.touchMap(map, type);
      render();
      if (refreshPane) renderPane(true);
      updateHistoryBtns();
      return r;
    }
    function restoreSnap(s) {
      cancelCheck(); // annuler pendant une vérification : elle ne remet pas son rendu ensuite
      const d = JSON.parse(s);
      map.nodes = d.nodes; map.edges = d.edges;
      // la disposition fait partie de l'état (elle fixe l'ordre de lecture)
      if ('layout' in d) { if (d.layout) map.layout = d.layout; else delete map.layout; }
      if ('layoutPick' in d) { if (d.layoutPick) map.layoutPick = d.layoutPick; else delete map.layoutPick; }
      if ('calm' in d) { if (d.calm) map.calm = d.calm; else delete map.calm; }
      if ('typeColors' in d) { if (d.typeColors) map.typeColors = d.typeColors; else delete map.typeColors; }
      if ('arranged' in d) { if (d.arranged) map.arranged = true; else delete map.arranged; }
      for (const id of [...st.sel]) if (!S.node(map, id)) st.sel.delete(id);
      if (st.primary && !S.node(map, st.primary)) st.primary = [...st.sel][0] || null;
      if (st.selEdge && !map.edges.find((e) => e.id === st.selEdge)) st.selEdge = null;
      st.coalesce = null;
      S.touchMap(map, 'edit');
      render();
      renderPane(true);
      updateHistoryBtns();
    }
    function undo() {
      if (!st.undo.length || ro()) return;
      flushEdit();
      st.redo.push(snapshot());
      const s = st.undo.pop();
      // annuler un rangement qui a corrigé l'organisation : ces corrections sont refusées, elles ne reviennent pas
      if (st.autoSnap && st.autoSnap.snap === s) { declineKeys(st.autoSnap.keys); st.autoSnap = null; }
      restoreSnap(s);
      ui.snack('Annulé', { duration: 1200 });
    }
    function redo() { if (!st.redo.length || ro()) return; flushEdit(); st.undo.push(snapshot()); restoreSnap(st.redo.pop()); ui.snack('Rétabli', { duration: 1200 }); }
    function updateHistoryBtns() {
      for (const b of U.$$('[data-act="undo"]', page).concat(undoBtn)) b.disabled = !st.undo.length;
      for (const b of U.$$('[data-act="redo"]', page).concat(redoBtn)) b.disabled = !st.redo.length;
    }

    /* ------------------------------------------------------------------ */
    /* Vue / caméra                                                       */
    /* ------------------------------------------------------------------ */
    const saveViewport = U.debounce(() => { map.viewport = { ...st.view }; S.save(); }, 400);
    /* will-change seulement pendant le mouvement : au repos le navigateur re-rastérise
       le texte à la bonne échelle (sinon flou après un zoom) */
    const stillSoon = U.debounce(() => canvas.classList.remove('moving'), 160);
    let lastGrid = 0;
    function applyView() {
      const { x, y, k } = st.view;
      world.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      world.style.setProperty('--ik', String(1 / k));
      const g = 24 * k;
      if (g !== lastGrid) { grid.style.backgroundSize = `${g}px ${g}px`; lastGrid = g; }
      // la grille ne bouge que modulo un pas : translation composite, pas de repeinte
      grid.style.transform = `translate(${(((x + 48) % g) + g) % g}px, ${(((y + 48) % g) + g) % g}px)`;
      canvas.classList.add('moving');
      stillSoon();
      canvas.classList.toggle('far', k < 0.45);
      zoomLabel.textContent = Math.round(k * 100) + ' %';
      positionCtx();
      positionGuide();
      saveViewport();
    }
    function zoomAt(cx, cy, factor) {
      const r = canvas.getBoundingClientRect();
      const px = cx - r.left, py = cy - r.top;
      const k = U.clamp(st.view.k * factor, MIN_K, MAX_K);
      const f = k / st.view.k;
      st.view.x = px - (px - st.view.x) * f;
      st.view.y = py - (py - st.view.y) * f;
      st.view.k = k;
      applyView();
    }
    let camStop = null;
    /** Caméra : déplacement visible du début à la fin → ease-in-out ;
        durée proportionnée à la distance (racine), interruptible. */
    function animateView(target, duration) {
      if (camStop) camStop();
      const from = { ...st.view };
      if (duration == null) {
        const r = canvas.getBoundingClientRect();
        const dist = Math.hypot(target.x - from.x, target.y - from.y) + Math.abs(Math.log(target.k / from.k)) * Math.min(r.width, r.height);
        duration = motion.durationFor(dist, { min: 200, max: 480 });
      }
      camStop = motion.tween({
        duration, ease: motion.ease.inOut,
        onUpdate: (p, e) => {
          const t = e(p);
          st.view.x = from.x + (target.x - from.x) * t;
          st.view.y = from.y + (target.y - from.y) * t;
          st.view.k = from.k + (target.k - from.k) * t;
          applyView();
        },
        onDone: () => { camStop = null; },
      });
    }
    function zoomTo(k) {
      const r = visibleRect();
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      const wx = (cx - st.view.x) / st.view.k, wy = (cy - st.view.y) / st.view.k;
      k = U.clamp(k, MIN_K, MAX_K);
      animateView({ k, x: cx - wx * k, y: cy - wy * k }, 240);
    }
    /** Zone du canvas non masquée par le panneau / la feuille (coordonnées canvas) */
    function visibleRect() {
      const r = canvas.getBoundingClientRect();
      let w = r.width, hgt = r.height;
      const mode = paneMode();
      if (st.mode === 'map' && isPaneShown()) {
        if (mode === 'side') w -= pane.getBoundingClientRect().width;
        if (mode === 'bottom') hgt = Math.max(160, pane.getBoundingClientRect().top - r.top);
      }
      if (U.isCompact()) hgt -= 8;
      if (st.rb && !tray.hidden) hgt = Math.max(160, tray.getBoundingClientRect().top - r.top);
      return { x: 0, y: 0, w, h: hgt };
    }
    function bbox(ids) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of map.nodes) {
        if (ids && !ids.has(n.id)) continue;
        if (!st.els.has(n.id)) continue;
        const s = size(n);
        x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
        x1 = Math.max(x1, n.x + s.w); y1 = Math.max(y1, n.y + s.h);
      }
      return x0 === Infinity ? null : { x0, y0, x1, y1 };
    }
    function fit(animate = true, maxK = 1.1, ids) {
      const b = bbox(ids);
      if (!b) return;
      const r = visibleRect();
      const pad = U.isCompact() ? 32 : 72;
      const k = U.clamp(Math.min((r.w - pad * 2) / (b.x1 - b.x0), (r.h - pad * 2) / (b.y1 - b.y0)), MIN_K, maxK);
      const target = { k, x: r.x + r.w / 2 - ((b.x0 + b.x1) / 2) * k, y: r.y + r.h / 2 - ((b.y0 + b.y1) / 2) * k };
      if (animate) animateView(target); else { Object.assign(st.view, target); applyView(); }
    }
    /** Cadrage d'ouverture : vue d'ensemble si elle reste lisible, sinon la racine à 85 % */
    function initialView() {
      const b = bbox();
      if (!b) return;
      const r = visibleRect();
      const pad = U.isCompact() ? 32 : 72;
      const k = Math.min((r.w - pad * 2) / (b.x1 - b.x0), (r.h - pad * 2) / (b.y1 - b.y0));
      // carte du plan : la pyramide entière compte plus que la taille du texte
      if (k >= (map.role === 'plan' ? 0.35 : 0.7)) { fit(false, 1); return; }
      const root = S.roots(map)[0];
      // vue d'ensemble d'abord (Shneiderman) : la racine et ses branches principales lisibles d'un coup
      const first = new Set([root.id, ...S.childrenOf(map, root.id).map((c) => c.id)]);
      const fb = bbox(first);
      if (fb) {
        const kf = Math.min((r.w - pad * 2) / (fb.x1 - fb.x0), (r.h - pad * 2) / (fb.y1 - fb.y0));
        if (kf >= 0.55) {
          // cadrée à gauche (droite) / au centre (centrée) : la suite de la lecture reste en vue
          const kk2 = Math.min(0.95, kf);
          const x = map.layout === 'balanced' || map.layout === 'organic' ? r.x + r.w / 2 - ((fb.x0 + fb.x1) / 2) * kk2 : r.x + pad - fb.x0 * kk2;
          Object.assign(st.view, { k: kk2, x, y: r.y + r.h / 2 - ((fb.y0 + fb.y1) / 2) * kk2 });
          applyView();
          return;
        }
      }
      const s = size(root);
      const kk = U.isCompact() ? 0.8 : 0.85;
      const left = U.isCompact() ? 24 : 112;
      // on ouvre sur la racine, là où commence la lecture : à gauche (droite), au centre (centrée), en haut (pyramide)
      if (map.layout === 'balanced' || map.layout === 'organic') Object.assign(st.view, { k: kk, x: r.x + r.w / 2 - (root.x + s.w / 2) * kk, y: r.y + r.h / 2 - (root.y + s.h / 2) * kk });
      else if (map.layout === 'tree') Object.assign(st.view, { k: kk, x: left - root.x * kk, y: r.y + 24 - root.y * kk });
      else if (map.layout === 'down') Object.assign(st.view, { k: kk, x: r.x + r.w / 2 - (root.x + s.w / 2) * kk, y: r.y + 24 - root.y * kk });
      else Object.assign(st.view, { k: kk, x: left - root.x * kk, y: r.h / 2 - (root.y + s.h / 2) * kk });
      applyView();
    }
    function centerOn(id, { minK, animate = true } = {}) {
      const n = S.node(map, id);
      if (!n) return;
      const s = size(n);
      const r = visibleRect();
      const k = minK ? Math.max(st.view.k, minK) : st.view.k;
      const target = { k, x: r.x + r.w / 2 - (n.x + s.w / 2) * k, y: r.y + r.h / 2 - (n.y + s.h / 2) * k };
      if (animate) animateView(target); else { Object.assign(st.view, target); applyView(); }
    }
    function ensureVisible(id) {
      const n = S.node(map, id);
      if (!n) return;
      const s = size(n);
      const r = visibleRect();
      const k = st.view.k;
      const sx = n.x * k + st.view.x, sy = n.y * k + st.view.y;
      const m = 48;
      if (sx < r.x + m || sy < r.y + m || sx + s.w * k > r.x + r.w - m || sy + s.h * k > r.y + r.h - m) centerOn(id);
    }
    function toWorld(cx, cy) {
      const r = canvas.getBoundingClientRect();
      return { x: (cx - r.left - st.view.x) / st.view.k, y: (cy - r.top - st.view.y) / st.view.k };
    }

    /* ------------------------------------------------------------------ */
    /* Rendu des nœuds                                                    */
    /* ------------------------------------------------------------------ */
    function size(n) {
      return st.sizes.get(n.id) || R.layout.estimate(n, map);
    }
    const sizeFn = (n) => size(n);

    function nodeEl(n) {
      const el = h('div.node', { dataset: { id: n.id }, role: 'treeitem', tabindex: '-1' });
      el.innerHTML = '<span class="node-top"><span class="node-kicker"></span><span class="node-meta"></span></span><span class="node-title"><span class="node-pre"></span><span class="hl"></span></span>' +
        '<span class="node-order" aria-hidden="true"></span>' +
        '<button type="button" class="node-collapse" tabindex="-1" aria-label="Replier"></button>' +
        '<span class="node-handle" data-handle="1" aria-hidden="true" title="Glisser pour relier · cliquer pour ajouter un enfant"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg></span>' +
        '<span class="node-resize" data-resize="1" aria-hidden="true" title="Glisser pour redimensionner · double-clic : taille automatique"></span>';
      return el;
    }

    /** Nœud d'une carte du plan qui renvoie à un dossier ou une carte du cours : son adresse */
    function refTarget(n) {
      if (!n.ref) return null;
      const f = S.folder(n.ref);
      if (f) return { href: '#/dossier/' + f.id, label: 'Ouvrir ' + (f.label || 'le dossier') };
      const m = S.map(n.ref);
      if (!m) return null;
      // unité rangée dans une carte partagée : ouvrir la carte sur son nœud
      if (n.refNode && S.node(m, n.refNode)) return { href: '#/carte/' + m.id + '?n=' + n.refNode, label: 'Ouvrir dans ' + (m.label || 'la carte') };
      return { href: '#/carte/' + m.id, label: 'Ouvrir ' + (m.label || 'la carte') };
    }

    /** Apparence, typographie, teinte et forme réglées (R.store.styleOf) → classes et variables CSS du nœud */
    function applyStyle(el, sty, ssig) {
      el._ssig = ssig;
      if (el._look !== sty.look) {
        if (el._look) el.classList.remove('look-' + el._look);
        el.classList.add('look-' + sty.look);
        el._look = sty.look;
      }
      R.fonts.ensure(sty.fontKey);
      el.style.setProperty('--nf', R.fonts.family(sty.fontKey));
      el.style.setProperty('--nfs', sty.fs + 'px');
      el.style.setProperty('--nfw', sty.bold ? '700' : '400');
      const hue = sty.color && S.HUES[sty.color];
      el.classList.toggle('tinted', !!hue);
      if (hue) { el.style.setProperty('--nh', String(hue.h)); el.style.setProperty('--nc', String(hue.c)); }
      else { el.style.removeProperty('--nh'); el.style.removeProperty('--nc'); }
      el.style.width = sty.w ? sty.w + 'px' : '';
      el.classList.toggle('sized-w', !!sty.w);
      el.style.minHeight = sty.h ? sty.h + 'px' : '';
      el.style.borderRadius = sty.r === null ? '' : sty.r + 'px';
      el.dataset.sized = '';
    }

    function paintNode(el, n, ctx) {
      const T = S.TYPES[n.type];
      const bs = ctx.stats;
      const sty = ctx.style;
      const pre = sty.prefix ? ctx.pre : '';
      const ssig = [sty.look, sty.fontKey, sty.fs, sty.bold, sty.color || '', sty.w, sty.h, sty.r === null ? '' : sty.r].join('|');
      const sig = [n.type, n.title, n.em, !!n.note.trim(), n.review.rating, n.collapsed, ctx.childCount, n.logic, ctx.kicker, n.ref || '', n.refNode || '',
        bs ? `${bs.reviewable}/${Math.round(bs.progress * 100)}` : '', pre].join('|');
      if (el._type !== n.type) {
        if (el._type) el.classList.remove('t-' + el._type, 'rank-' + (S.TYPES[el._type].rank || 0));
        el.classList.add('t-' + n.type);
        el.classList.toggle('struct', !!T.rank);
        if (T.rank) el.classList.add('rank-' + T.rank);
        el._type = n.type;
      }
      if (el._ssig !== ssig) applyStyle(el, sty, ssig);
      if (el._sig !== sig) {
        el._sig = sig;
        el.querySelector('.node-kicker').textContent = ctx.kicker;
        el.querySelector('.node-pre').textContent = pre;
        el.classList.toggle('has-pre', !!pre);
        const hl = el.querySelector('.hl');
        if (st.editing !== n.id) titleInto(hl, n);
        el.classList.toggle('untitled', !n.title);
        const meta = el.querySelector('.node-meta');
        U.clear(meta);
        // structure : maîtrise de toute la branche (chapitre, leçon, section), en anneau discret dans la ligne du haut
        if (bs && bs.reviewable) {
          const pc = Math.round(bs.progress * 100);
          meta.appendChild(h('span.node-ring', { title: `Maîtrise de la branche : ${pc} %`, style: { '--ring': bs.progress } }, h('i'), pc + ' %'));
        }
        if (n.note.trim()) meta.appendChild(R.icon('note', 14, 'node-has-note'));
        if (n.review.rating) meta.appendChild(ui.mastery(n.review.rating, 10));
        const ref = refTarget(n);
        if (ref) meta.appendChild(h('span.node-go', { title: ref.label }, R.icon('chevronRight', 14)));
        el.classList.toggle('is-ref', !!ref);
        el.classList.toggle('has-top', !!(T.kicker || (bs && bs.reviewable) || n.note.trim() || n.review.rating || ref));
        const col = el.querySelector('.node-collapse');
        col.textContent = n.collapsed ? '+' + ctx.descCount : '';
        col.setAttribute('aria-label', n.collapsed ? `Déplier (${ctx.descCount})` : 'Replier');
        el.dataset.sized = '';
      }
      el.classList.toggle('untitled', !n.title);
      const ord = el.querySelector('.node-order');
      if (ord.textContent !== (ctx.order || '')) ord.textContent = ctx.order || '';
      el.classList.toggle('has-kids', ctx.childCount > 0);
      el.classList.toggle('collapsed', n.collapsed);
      el.classList.toggle('selected', st.sel.has(n.id));
      el.classList.toggle('primary', st.primary === n.id);
      el.classList.toggle('editing', st.editing === n.id);
      el.classList.toggle('link-source', !!st.linking && st.linking.from === n.id);
      el.classList.toggle('link-pick', !!st.linking && st.linking.picked.includes(n.id));
      const HS = st.masked ? st.holes : null;
      const masked = !!HS && HS.set.has(n.id) && !st.revealed.has(n.id);
      el.classList.toggle('masked', masked);
      el.classList.toggle('hole-cur', !!HS && HS.cur === n.id && !HS.done);
      el.classList.toggle('hole-ko', !!HS && HS.grade.get(n.id) === 'ko');
      el.classList.toggle('step-cur', !!st.steps && st.steps.i < st.steps.order.length && st.steps.order[st.steps.i - 1] === n.id);
      {
        const G = st.guide;
        const chip = !G ? '' : G.start && G.from === n.id ? 'Départ' : G.to === n.id ? 'Ensuite' : !G.to && G.from === n.id ? 'Fin' : '';
        el.classList.toggle('start-root', !!G && G.start && G.from === n.id);
        el.classList.toggle('guide-next', !!G && G.to === n.id);
        let tag = el.querySelector(':scope > .node-start');
        if (chip && !tag) { tag = h('span.node-start', { 'aria-hidden': 'true' }); el.appendChild(tag); }
        if (tag) { if (chip) tag.textContent = chip; else tag.remove(); }
      }
      el.setAttribute('aria-selected', String(st.sel.has(n.id)));
      el.setAttribute('aria-label', `${ctx.kicker && T.rank ? ctx.kicker : T.label} : ${n.title || 'Sans titre'}`);
      el.style.transform = `translate(${n.x}px, ${n.y}px)`;
      paintRb(el, n);
    }

    function render() {
      if (st.destroyed) return;
      const hidden = hiddenNow();
      st.guide = guideNow();
      // hiérarchie réelle ou dérivée des renvois (S.hierarchy) : repli, racine, numéros
      const H = S.hierarchy(map);
      const parents = H.parent;
      const childCount = {};
      for (const [id, ks] of H.kids) childCount[id] = ks.length;
      const alive = new Set();
      const emerging = [];
      const nums = S.structNumbers(map);
      const idx = S.structIndex(map);
      // ordre de lecture des branches principales : 1, 2, 3… dans l'ordre du cours, pas selon la place
      // (sauf leçons/sections, déjà numérotées ; « À retenir » en dernier)
      const order = new Map();
      for (const r of S.roots(map)) {
        const kids = S.courseKids(map, r.id);
        const own = kids.filter((k) => !S.isStruct(k.type));
          if (own.length >= 3) own.forEach((k, i) => order.set(k.id, String(i + 1)));
      }
      for (const n of map.nodes) {
        if (hidden.has(n.id)) continue;
        alive.add(n.id);
        let el = st.els.get(n.id);
        if (!el || el.classList.contains('dying')) {
          if (el) el.remove();
          el = nodeEl(n);
          st.els.set(n.id, el);
          nodesLayer.appendChild(el);
          if (st.ready) {
            const from = st.origin.get(n.id);
            if (from && S.node(map, from)) emerging.push({ n, el, from });
            else { el.classList.add('born'); setTimeout(() => el.classList.remove('born'), 300); }
          }
        }
        paintNode(el, n, {
          childCount: childCount[n.id] || 0,
          descCount: n.collapsed ? S.descendants(map, n.id).length : 0,
          isRoot: !parents.has(n.id),
          kicker: S.kickerOf(map, n, nums),
          style: S.styleOf(n, map),
          pre: S.isStruct(n.type) ? S.prefixOf(map, n, idx) : '',
          order: order.get(n.id) || '',
          stats: S.isStruct(n.type) ? S.branchStats(map, n.id) : null,
        });
      }
      st.fresh.clear();
      const leaving = [];
      for (const [id, el] of st.els) {
        if (alive.has(id)) continue;
        st.els.delete(id);
        st.sizes.delete(id);
        el.classList.remove('selected', 'primary');
        const to = st.retract.get(id);
        if (to && alive.has(to) && !motion.reduced()) leaving.push({ id, el, to });
        else {
          el.classList.add('dying');
          setTimeout(() => el.remove(), motion.reduced() ? 0 : 170);
        }
      }
      measure();
      playEmerge(emerging);
      playRetract(leaving);
      renderEdges(hidden);
      positionCtx();
      renderBottomBar();
      updateBanner();
      paintLinkPreview();
      canvas.classList.toggle('is-masked', st.masked);
      canvas.classList.toggle('is-steps', !!st.steps);
      positionGuide();
      if (ed._stepsBtn) ed._stepsBtn.classList.toggle('on', !!st.steps);
      canvas.classList.toggle('is-rb', !!st.rb);
      if (st.rb) paintTray();
      canvas.classList.toggle('is-linking', !!st.linking);
    }

    /* Clonage (UX in Motion) : un nouvel élément naît de son parent — son lien se dessine
       depuis la poignée du parent pendant qu'il glisse en place. 240 ms ease-out, cascade 20 ms. */
    function anchorOf(id) {
      const p = S.node(map, id);
      const s = size(p);
      const f = R.layout.flow(map, p);
      if (f.child === 'down') return { x: p.x + s.w / 2, y: p.y + s.h };
      if (f.child === 'indent') return { x: p.x + Math.min(R.layout.P.treeSpine, s.w / 2), y: p.y + s.h };
      return { x: f.child === 'left' ? p.x : p.x + s.w, y: p.y + s.h / 2 };
    }
    function playEmerge(list) {
      if (!list.length) return;
      list.sort((a, b) => a.n.y - b.n.y);
      list.forEach(({ n, el, from }, i) => {
        st.origin.delete(n.id);
        if (motion.reduced() || !el.animate) return;
        const a = anchorOf(from);
        const s = size(n);
        const dx = a.x - (n.x + s.w / 2), dy = a.y - (n.y + s.h / 2);
        // court glissement depuis le côté du parent, sans changer de taille : le lien qui se
        // dessine depuis le parent (drawBorn, même durée) arrive pile sur le bord du nœud
        const k = Math.min(1, 18 / (Math.hypot(dx, dy) || 1));
        el.animate([
          { translate: `${dx * k}px ${dy * k}px`, opacity: 0 },
          { translate: '0px 0px', opacity: 1 },
        ], { duration: motion.dur.md, delay: Math.min(i, 8) * 20, easing: motion.css.out, fill: 'backwards' });
      });
    }
    /* Repli : les enfants rentrent dans leur parent (sortie, ease-in, 200 ms) */
    function playRetract(list) {
      if (!list.length) return;
      list.forEach(({ id, el, to }, i) => {
        st.retract.delete(id);
        const n = S.node(map, id);
        const a = anchorOf(to);
        const w = el.offsetWidth, hh = el.offsetHeight;
        const nx = n ? n.x : 0, ny = n ? n.y : 0;
        const dx = a.x - (nx + w / 2), dy = a.y - (ny + hh / 2);
        el.style.pointerEvents = 'none';
        const anim = el.animate([
          { translate: '0px 0px', scale: 1, opacity: 1 },
          { translate: `${dx}px ${dy}px`, scale: 0.6, opacity: 0 },
        ], { duration: 200, delay: Math.min(i, 6) * 12, easing: motion.css.in, fill: 'forwards' });
        anim.finished.then(() => el.remove(), () => el.remove());
      });
    }

    function measure() {
      for (const [id, el] of st.els) {
        if (el.classList.contains('dying')) continue;
        if (el.dataset.sized === '1' && st.sizes.has(id)) continue;
        st.sizes.set(id, { w: el.offsetWidth, h: el.offsetHeight });
        el.dataset.sized = '1';
        if (sizeWatch && !el.__watched) { el.__watched = true; sizeWatch.observe(el); }
      }
    }

    /* ------------------------------------------------------------------ */
    /* Rendu des liens                                                    */
    /* ------------------------------------------------------------------ */
    function anchors(a, sa, b, sb) {
      const gap = 6;
      let p1, p2, d1, d2;
      if (b.x >= a.x + sa.w + gap) { p1 = [a.x + sa.w, a.y + sa.h / 2]; p2 = [b.x, b.y + sb.h / 2]; d1 = [1, 0]; d2 = [-1, 0]; }
      else if (b.x + sb.w <= a.x - gap) { p1 = [a.x, a.y + sa.h / 2]; p2 = [b.x + sb.w, b.y + sb.h / 2]; d1 = [-1, 0]; d2 = [1, 0]; }
      else if (b.y + sb.h / 2 > a.y + sa.h / 2) { p1 = [a.x + sa.w / 2, a.y + sa.h]; p2 = [b.x + sb.w / 2, b.y]; d1 = [0, 1]; d2 = [0, -1]; }
      else { p1 = [a.x + sa.w / 2, a.y]; p2 = [b.x + sb.w / 2, b.y + sb.h]; d1 = [0, -1]; d2 = [0, 1]; }
      return { p1, p2, d1, d2 };
    }
    function curve(p1, d1, p2, d2, t = 0.5) {
      const dist = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const c = Math.max(24, Math.min(140, dist * 0.45));
      const c1 = [p1[0] + d1[0] * c, p1[1] + d1[1] * c];
      const c2 = [p2[0] + d2[0] * c, p2[1] + d2[1] * c];
      const u = 1 - t;
      const b = (i) => u * u * u * p1[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * p2[i];
      return { d: `M${p1[0]},${p1[1]} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`, mid: [b(0), b(1)] };
    }
    /** Point d'une courbe « M… C… » produite par curve() (pour échantillonner les branches) */
    function bez(c, t) {
      const n = c.d.match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
      const u = 1 - t;
      const f = (i) => u * u * u * n[i] + 3 * u * u * t * n[i + 2] + 3 * u * t * t * n[i + 4] + t * t * t * n[i + 6];
      return [f(0), f(1)];
    }
    function edgeLabel(e) {
      if (e.label) return e.label;
      if (e.kind === 'tree') {
        const p = S.node(map, e.from);
        if (p && p.logic) return p.logic === 'et' ? 'ET' : 'OU';
      }
      return '';
    }

    /* ---- Fourches ---------------------------------------------------------
       Une fourche = un tronc depuis la source, un point de séparation, puis une
       branche par élément. Deux origines :
        - explicite : liens partageant un `group` (libellé commun, choisi par l'utilisateur) ;
        - implicite : enfants d'un nœud ET/OU sans libellé propre → « ET » affiché une fois.
       Une branche retouchée à la main (courbure, forme, ancre d'arrivée) reste accrochée à la jonction :
       seul un départ déplacé (ancre a1) la sort de sa fourche. */
    const shaped = (e) => !!(e.a1 || e.a2 || e.bend || (e.via && e.via.length) || (e.style && e.style.shape));
    /** Séquences en ligne (méthode, chronologie) : enfant → étape précédente */
    function seqMap(visible) {
      const at = new Map();
      for (const n of map.nodes) { const s2 = size(n); at.set(n.id, { id: n.id, x: n.x, y: n.y, w: s2.w, h: s2.h }); }
      return R.layout.sequencePrev({ edges: visible }, at, map.layout);
    }
    function computeBundles(visible, seq = new Map()) {
      const seqIds = new Set([...seq.keys(), ...seq.values()]);
      const bundles = new Map();
      const add = (key, e, explicit) => {
        if (!bundles.has(key)) bundles.set(key, { key, explicit, from: e.from, kind: e.kind, edges: [] });
        bundles.get(key).edges.push(e);
      };
      // un départ déplacé (a1) est celui de toute la fourche : les branches qui le partagent restent
      // ensemble ; seule une branche dont le départ diffère de ses sœurs se dessine à part
      const a1k = (e) => (e.a1 ? '@' + e.a1.s + (e.a1.t == null ? 0.5 : e.a1.t) : '');
      for (const e of visible) {
        if (e.group) add('g:' + e.group + a1k(e), e, true);
        else if (e.kind === 'tree' && !e.label && !seqIds.has(e.to)) {
          const p = S.node(map, e.from);
          if (!p || !p.logic) continue;
          // un faisceau par côté (carte centrée : la racine a des enfants des deux côtés)
          const c = S.node(map, e.to);
          const side = map.layout === 'down' || map.layout === 'tree' ? '' : c && c.x < p.x ? ':L' : ':R';
          add('l:' + e.from + side + a1k(e), e, false);
        }
      }
      // ET / OU et fourches libellées : dès deux branches (plus de peigne : chaque enfant garde sa courbe)
      for (const [k, b] of bundles) if (b.edges.length < 2) bundles.delete(k);
      return bundles;
    }
    function bundleLabel(b) {
      const e = b.edges[0];
      if (e.label) return e.label;
      if (b.kind === 'tree') { const p = S.node(map, b.from); if (p && p.logic) return p.logic === 'et' ? 'ET' : 'OU'; }
      return '';
    }
    /** Géométrie : côté de sortie vers le barycentre des cibles, jonction à ~42 % de l'écart */
    function bundleGeometry(b, byId, rects, busy = new Map()) {
      const a = byId.get(b.from);
      const sa = size(a);
      if (b.kind === 'link' && rects && !st.fastEdges) {
        // fourche de renvois : le côté de sortie dont le tronc et les branches ne traversent aucun nœud
        let best = null;
        for (const side of 'rlbt') {
          const d1 = R.layout.sidePoint ? ({ r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] })[side] : null;
          const p1 = R.layout.sidePoint(a, sa, side);
          // la jonction porte le libellé : assez loin de la source pour qu'il ne la recouvre pas (demi-largeur + 0,5 em)
          const ls = R.layout.labelSize(bundleLabel(b) || '');
          const reachJ = Math.max(40, (d1[0] ? ls.w / 2 : ls.h / 2) + 6 + 6);
          const J = [p1[0] + d1[0] * reachJ, p1[1] + d1[1] * reachJ];
          const trunk = [p1, [(p1[0] + J[0]) / 2, (p1[1] + J[1]) / 2], J];
          let flaws = rects.some((r) => r.id !== a.id && trunk.some((p) => p[0] > r.x - 4 && p[0] < r.x + r.w + 4 && p[1] > r.y - 4 && p[1] < r.y + r.h + 4)) ? 1 : 0;
          if ((busy.get(a.id) || '').includes(side)) flaws++;
          let cost = 0;
          for (const e of b.edges) {
            const t = byId.get(e.to);
            const rt = R.layout.route({ id: a.id, x: J[0], y: J[1] }, { w: 0, h: 0 }, { id: t.id, x: t.x, y: t.y }, size(t), { rects, fast: true, side, busy, fromJ: true });
            flaws += rt.hits + (rt.cost >= 240 ? 1 : 0);
            cost += rt.len;
          }
          cost += flaws * 1000;
          if (!best || cost < best.cost) best = { cost, flaws, p1, d1, J };
        }
        // propre = ni nœud traversé, ni sortie ou arrivée par le côté de la hiérarchie
        best.bad = best.flaws > 0;
        return best;
      }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const e of b.edges) {
        const t = byId.get(e.to), st2 = size(t);
        x0 = Math.min(x0, t.x); y0 = Math.min(y0, t.y); x1 = Math.max(x1, t.x + st2.w); y1 = Math.max(y1, t.y + st2.h);
      }
      // côté de sortie : direction dominante entre le centre de la source et celui des cibles
      const dx = (x0 + x1) / 2 - (a.x + sa.w / 2), dy = (y0 + y1) / 2 - (a.y + sa.h / 2);
      let p1, d1;
      const fixed = b.edges[0].a1;
      if (fixed) {
        // départ choisi à la main : le tronc sort de ce point, perpendiculaire au bord
        p1 = R.layout.anchorPoint(a, sa, fixed);
        d1 = ({ r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] })[fixed.s] || [0, 1];
      } else if (b.kind === 'tree' && map.layout === 'down') {
        // pyramide : la jonction est sur le bus, à mi-chemin entre le parent et ses enfants
        d1 = [0, Math.sign(dy) || 1];
        p1 = [a.x + sa.w / 2, d1[1] > 0 ? a.y + sa.h : a.y];
        const gapY = d1[1] > 0 ? y0 - p1[1] : p1[1] - y1;
        return { p1, d1, J: [p1[0], p1[1] + d1[1] * Math.max(12, gapY / 2)] };
      } else if (Math.abs(dx) >= Math.abs(dy) * 0.6) {
        d1 = [Math.sign(dx) || 1, 0];
        p1 = [d1[0] > 0 ? a.x + sa.w : a.x, a.y + sa.h / 2];
      } else {
        d1 = [0, Math.sign(dy) || 1];
        p1 = [a.x + sa.w / 2, d1[1] > 0 ? a.y + sa.h : a.y];
      }
      // écart entre la source et la cible la plus proche, mesuré dans la direction de sortie
      let gap;
      if (d1[0] > 0) gap = x0 - p1[0]; else if (d1[0] < 0) gap = p1[0] - x1;
      else if (d1[1] > 0) gap = y0 - p1[1]; else gap = p1[1] - y1;
      const reach = U.clamp(gap * 0.42, 24, 120);
      const J = [p1[0] + d1[0] * reach, p1[1] + d1[1] * reach];
      if (b.explicit && b.kind === 'tree' && !fixed) {
        // branche libellée : le tronc part vers ses propres cibles (deux branches d'un même
        // parent — « causes », « conséquences » — ont chacune leur tronc et leur libellé)
        const ax = d1[0] ? 1 : 0, c = ax ? (y0 + y1) / 2 : (x0 + x1) / 2, half = (ax ? sa.h : sa.w) / 2 - 6;
        p1[ax] += U.clamp((c - p1[ax]) * 0.25, -half, half);
        J[ax] = p1[ax] + U.clamp((c - p1[ax]) * 0.5, -90, 90);
        // assez de longueur dans l'axe pour que le S du tronc reste doux
        const lat = Math.abs(J[ax] - p1[ax]), along = Math.max(reach, Math.min(lat * 0.8, gap * 0.6));
        J[1 - ax] = p1[1 - ax] + d1[1 - ax] * along;
      }
      return { p1, d1, J };
    }
    function branchCurve(J, d1, t, kind) {
      const pt = { x: J[0], y: J[1] };
      if (kind === 'tree' && map.layout === 'down') {
        const st2 = size(t), below = d1[1] >= 0;
        return R.layout.busDown(J, [t.x + st2.w / 2, below ? t.y : t.y + st2.h], J[1]);
      }
      const { p2, d2 } = anchors(pt, { w: 0, h: 0 }, t, size(t));
      return R.layout.cubic(J, d1, p2, d2, Math.max(24, Math.min(140, Math.hypot(p2[0] - J[0], p2[1] - J[1]) * 0.45)));
    }
    /* ---- Jonctions (convergences) -----------------------------------------
       L'inverse d'une fourche : plusieurs sources envoient chacune une branche, les branches
       se rejoignent en un point J, puis un seul tronc fléché mène au résultat. Le badge ET / OU
       (ou le libellé commun) se pose sur J. Une branche d'une jonction n'appartient à aucune fourche. */
    function computeJoins(visible) {
      const joins = new Map();
      for (const e of visible) {
        if (!e.join) continue;
        const k = 'j:' + e.join;
        if (!joins.has(k)) joins.set(k, { key: k, join: e.join, to: e.to, edges: [] });
        const j = joins.get(k);
        if (e.to === j.to) j.edges.push(e);
      }
      for (const [k, j] of joins) if (j.edges.length < 2) joins.delete(k);
      return joins;
    }
    /** Ce qui se lit sur J : le libellé libre d'abord, sinon ET / OU, sinon rien (un simple point) */
    function joinLabel(j) {
      const e = j.edges[0];
      if (e.label) return e.label;
      return e.op === 'et' ? 'ET' : e.op === 'ou' ? 'OU' : '';
    }
    /** Apparence d'une jonction (celle de ses branches) posée sur le tronc : la flèche y est, au bout */
    function paintJoinTrunk(trunk, e, sel) {
      const es = e.style || {};
      const arrow = es.arrow === 'none' ? 'none' : 'end';
      paintEdgeStyle({ path: trunk, seq: true }, { kind: 'link', style: { ...es, arrow } }, sel);
    }
    /** Géométrie : côté d'entrée du résultat face au barycentre des sources, J à ~42 % de l'écart */
    function joinGeometry(j, byId) {
      const t = byId.get(j.to), stt = size(t);
      let cx = 0, cy = 0, n = 0;
      const srcs = [];
      for (const e of j.edges) {
        const a = byId.get(e.from); if (!a) continue;
        const sa = size(a); srcs.push({ a, sa });
        cx += a.x + sa.w / 2; cy += a.y + sa.h / 2; n++;
      }
      cx /= n || 1; cy /= n || 1;
      const dx = cx - (t.x + stt.w / 2), dy = cy - (t.y + stt.h / 2);
      let side;
      if (Math.abs(dx) >= Math.abs(dy) * 0.6) side = dx < 0 ? 'l' : 'r'; else side = dy < 0 ? 't' : 'b';
      const d = ({ r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] })[side];
      const p2 = R.layout.sidePoint(t, stt, side);
      // écart entre le résultat et la source la plus proche, mesuré vers les sources
      let gap = Infinity;
      for (const { a, sa } of srcs) {
        const g = side === 'l' ? p2[0] - (a.x + sa.w) : side === 'r' ? a.x - p2[0] : side === 't' ? p2[1] - (a.y + sa.h) : a.y - p2[1];
        gap = Math.min(gap, g);
      }
      if (!Number.isFinite(gap)) gap = 80;
      const reach = U.clamp(gap * 0.42, 24, 120);
      const auto = [p2[0] + d[0] * reach, p2[1] + d[1] * reach];
      const off = j.edges[0].jxy;
      if (!off) return { p2, d, J: auto, auto };
      // point de fusion déplacé à la main : décalage depuis le point automatique (il suit le résultat) ;
      // le tronc entre par le côté du résultat qui fait face au nouveau point
      const J = [auto[0] + off.x, auto[1] + off.y];
      const tc = [t.x + stt.w / 2, t.y + stt.h / 2], ox = J[0] - tc[0], oy = J[1] - tc[1];
      const s2 = Math.abs(ox) / (stt.w / 2 || 1) >= Math.abs(oy) / (stt.h / 2 || 1) ? (ox < 0 ? 'l' : 'r') : (oy < 0 ? 't' : 'b');
      const q2 = R.layout.sidePoint(t, stt, s2);
      const vx = J[0] - q2[0], vy = J[1] - q2[1], l = Math.hypot(vx, vy);
      return { p2: q2, d: l > 1 ? [vx / l, vy / l] : ({ r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] })[s2], J, auto };
    }
    /** Branche d'une jonction : de la source jusqu'à J, où elle arrive dans l'axe du tronc */
    function joinBranch(a, gm) {
      const sa = size(a);
      const { p1, d1 } = anchors(a, sa, { x: gm.J[0], y: gm.J[1] }, { w: 0, h: 0 });
      return R.layout.cubic(p1, d1, gm.J, gm.d, Math.max(24, Math.min(140, Math.hypot(gm.J[0] - p1[0], gm.J[1] - p1[1]) * 0.45)));
    }
    /** Apparence choisie à la main : couleur (palette partagée avec les nœuds), épaisseur, trait, flèches */
    function paintEdgeStyle(rec, e, sel) {
      const es = e.style || {}, path = rec.path, hue = es.c && S.HUES[es.c];
      path.classList.toggle('hued', !!hue);
      if (hue) { path.style.setProperty('--eh', hue.h); path.style.setProperty('--ec', hue.c); }
      path.style.strokeWidth = es.w ? es.w + 'px' : '';
      path.style.strokeDasharray = es.dash === 'dash' ? '7 6' : es.dash === 'dot' ? '0.5 6' : es.dash === 'solid' ? 'none' : '';
      path.classList.toggle('dotted', es.dash === 'dot');
      const auto = e.kind === 'link' || rec.seq;
      const arrow = es.arrow || 'auto';
      const end = arrow === 'end' || arrow === 'both' || (arrow === 'auto' && auto);
      const mk = sel && !hue ? 'url(#arw-sel)' : hue || es.w ? 'url(#arw-c)' : 'url(#arw)';
      if (end) path.setAttribute('marker-end', mk); else path.removeAttribute('marker-end');
      if (arrow === 'both') path.setAttribute('marker-start', mk); else path.removeAttribute('marker-start');
    }
    function drawBorn(rec, e) {
      if (!rec.born) return;
      rec.born = false;
      if (U.reducedMotion()) return;
      if (e.kind === 'tree') {
        const len = rec.path.getTotalLength();
        rec.path.style.strokeDasharray = len;
        rec.path.style.strokeDashoffset = len;
        rec.path.getBoundingClientRect();
        rec.path.style.transition = 'stroke-dashoffset 240ms var(--ease-out)';
        rec.path.style.strokeDashoffset = '0';
        setTimeout(() => { rec.path.style.strokeDasharray = ''; rec.path.style.strokeDashoffset = ''; rec.path.style.transition = ''; }, 300);
      } else rec.g.classList.add('fade-in');
    }
    function setLabel(el, text, { sel, logic }) {
      if (el.textContent !== text && text && el._ready && !motion.reduced()) {
        el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
      }
      el._ready = true;
      el.textContent = text;
      el.hidden = !text;
      el.classList.toggle('sel', !!sel);
      el.classList.toggle('logic', !!logic);
    }

    /* Vérification automatique du rangement, sur le rendu réel : tant qu'un libellé est décalé, posé
       sur un nœud ou coupé, ou qu'un trait traverse un nœud, on range à nouveau en donnant de l'air
       aux liens fautifs (indices), on garde le meilleur rendu — sans clic, quelle que soit la
       disposition. Cartes à positions manuelles (atelier, faites main) : jamais touchées. */
    const checkKey = () => R.layout.ENGINE + ':' + (map.layoutPick || map.layout || R.layout.defaultPick(map));
    const canCheck = () => {
      if (map.readOnly || map.keepPos || map.arranged || map.nodes.length < 2 || st.mode !== 'map') return false;
      const c = S.data.courses.find((x) => x.id === map.courseId);
      return !(c && c.title === 'Atelier rangement');
    };
    let checking = null, checkGen = 0;
    // un choix de disposition (ou un rangement) en cours de vérification l'annule : l'ancienne
    // vérification ne doit jamais remettre son « meilleur » rendu par-dessus le nouveau choix
    const cancelCheck = () => { checkGen++; };
    function selfCheck(force = false) {
      if (checking) return force ? checking.then(() => selfCheck(true)) : Promise.resolve(false);
      if (st.destroyed || !canCheck() || (!force && map.checked === checkKey())) return Promise.resolve(false);
      renderEdges();
      const posNow = () => { const o = {}; for (const n of map.nodes) o[n.id] = { x: n.x, y: n.y }; return o; };
      let best = { score: ed.defectScore || 0, pos: posNow(), layout: map.layout };
      const trace = [best.score];
      if (best.score === 0) { map.checked = checkKey(); S.save(); return Promise.resolve(false); }
      const badge = h('div.arrange-busy', { role: 'status', 'aria-live': 'polite' }, 'Rangement…');
      canvas.parentNode.appendChild(badge);
      canvas.classList.add('arranging');
      const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const hints = new Map();
      const MAX = map.nodes.length > 150 ? 3 : 7;
      const gen = checkGen, stale = () => st.destroyed || gen !== checkGen;
      checking = (async () => {
        try {
          for (let i = 0; i < MAX && best.score > 0; i++) {
            if (stale()) return false;
            badge.textContent = 'Rangement… ' + (i + 1) + '/' + MAX;
            await frame();
            if (stale()) return false;
            // 1er tour : rangement avec les vraies tailles ; ensuite : air pour les liens fautifs
            if (i > 0) for (const d of ed.defects || []) { const k = d.from + '|' + d.to; hints.set(k, (hints.get(k) || 0) + (d.sev >= 3 ? 2 : 1)); }
            const res = R.layout.arrange(map, sizeFn, { mode: R.layout.pickOf(map), viewport: viewportSize(), hints });
            for (const n of map.nodes) if (res.pos[n.id]) Object.assign(n, res.pos[n.id]);
            map.layout = res.mode;
            render(); renderEdges();
            const sc = ed.defectScore || 0;
            trace.push(sc);
            if (sc < best.score) best = { score: sc, pos: posNow(), layout: map.layout };
          }
          if (stale()) return false;
          for (const n of map.nodes) if (best.pos[n.id]) Object.assign(n, best.pos[n.id]);
          map.layout = best.layout;
          map.layoutVer = R.layout.ENGINE;
          map.checked = checkKey();
          S.save();
          render(); renderEdges();
          return true;
        } finally {
          badge.remove(); canvas.classList.remove('arranging'); checking = null;
        }
      })();
      return checking;
    }

    function renderEdges(hidden = hiddenNow()) {
      const alive = new Set();
      const byId = new Map(map.nodes.map((n) => [n.id, n]));
      const visible = map.edges.filter((e) => {
        const a = byId.get(e.from), b = byId.get(e.to);
        return a && b && !hidden.has(a.id) && !hidden.has(b.id);
      });
      const seq = seqMap(visible);
      // jonctions d'abord : un lien qui converge ne peut pas aussi faire partie d'une fourche
      const joins = computeJoins(visible);
      const joinOf = new Map();
      for (const j of joins.values()) for (const e of j.edges) joinOf.set(e.id, j);
      const bundles = computeBundles(visible.filter((e) => !joinOf.has(e.id)), seq);
      // colonne vertébrale du cours : les liens hiérarchiques issus d'un chapitre ou d'une leçon sont plus appuyés
      const spine = (from, kind) => {
        const r = kind === 'tree' && S.TYPES[byId.get(from).type].rank;
        return r && r < 3 ? ' spine' : '';
      };
      // aides à la lecture : profondeur (traits plus fins en s'éloignant de la racine) et
      // branche de premier niveau (une teinte par branche : on suit une idée d'un bout à l'autre)
      const lvl = new Map(), branch = new Map();
      {
        const roots = S.roots(map);
        const q = roots.map((r) => [r.id, 0, -1]);
        while (q.length) {
          const [id, d, b] = q.shift();
          if (lvl.has(id)) continue;
          lvl.set(id, d); branch.set(id, b);
          S.childrenOf(map, id).forEach((c, i) => q.push([c.id, d + 1, d === 0 ? i : b]));
        }
      }
      const aids = S.lookOf(map.courseId).readingAids;
      const BH = (i) => Math.round((25 + i * 137.508) % 360); // angle d'or : deux branches voisines ne se ressemblent jamais
      const deco = (from, to, kind) => {
        if (kind !== 'tree') return '';
        const d = Math.min(3, (lvl.get(from) || 0) + 1);
        return ` lv-${d}${aids && branch.get(to) >= 0 ? ' tint' : ''}`;
      };
      const hueOf = (to) => (branch.get(to) >= 0 ? BH(branch.get(to)) : null);
      canvas.classList.toggle('reading-aids', aids);
      // stabilisateur : 0 = courbes libres, 1 = coudes orthogonaux
      const calmK = map.calm || 0;
      const selEdgeObj = st.selEdge ? map.edges.find((x) => x.id === st.selEdge) : null;
      const selGroup = selEdgeObj && selEdgeObj.group;
      const selJoin = selEdgeObj && selEdgeObj.join;

      // stabilisateur : une fratrie (même parent, même côté) partage UN tronc, posé à mi-chemin de
      // l'enfant le plus proche → chaque enfant a son propre embranchement, où se pose son libellé
      const HP = S.hierarchy(map).parent;
      const colPar = map.layout === 'down' ? R.layout.leafCols([...HP].map(([c, e]) => [e.from, c]), (id) => { const n = byId.get(id); return n && !hidden.has(id) && { x: n.x, y: n.y, w: size(n).w }; }) : new Set();
      const lanes = [];
      const busMemo = new Map();
      // vers le bas : le libellé se pose sur la descente propre à l'enfant (sous le bus), jamais sur le bus
      // commun que toute la fratrie traverse
      const dropT = (cv) => {
        if (map.layout !== 'down' || !cv.at) return null;
        const z = cv.at(1);
        let t = 1;
        while (t > 0.02 && Math.abs(cv.at(t - 0.02)[0] - z[0]) < 1) t -= 0.02;
        if (t >= 0.97 || t <= 0.03) return null;
        return Math.min(0.97, (t + 1) / 2);
      };
      const busOf = (e, cv) => {
        const p1 = cv.at(0), q = cv.at(0.03), dx = q[0] - p1[0], dy = q[1] - p1[1];
        const hz = Math.abs(dx) >= Math.abs(dy), sg = Math.sign(hz ? dx : dy) || 1;
        const key = e.from + (hz ? 'h' : 'v') + sg;
        if (busMemo.has(key)) return busMemo.get(key);
        let gap = Infinity;
        for (const f of visible) {
          if (f.from !== e.from || (f.kind !== 'tree' && HP.get(f.to) !== f) || shaped(f) || seq.get(f.to)) continue;
          const c = byId.get(f.to);
          if (!c || hidden.has(c.id)) continue;
          const sc = size(c);
          const near = hz ? (sg > 0 ? c.x - p1[0] : p1[0] - (c.x + sc.w)) : (sg > 0 ? c.y - p1[1] : p1[1] - (c.y + sc.h));
          if (near > 8) gap = Math.min(gap, near);
        }
        const v = gap < Infinity ? (hz ? p1[0] : p1[1]) + sg * Math.max(10, Math.min(gap / 2, 60)) : null;
        busMemo.set(key, v);
        return v;
      };
      const rects = [];
      for (const n of map.nodes) if (!hidden.has(n.id)) { const s2 = size(n); rects.push({ id: n.id, x: n.x, y: n.y, w: s2.w, h: s2.h }); }
      const rectAt = new Map(rects.map((r) => [r.id, r]));
      // signature de la géométrie : si rien n'a bougé ni changé (sélection, survol…), les renvois gardent leur tracé sans recalcul
      const geoSig = rects.map((r) => `${r.id}:${Math.round(r.x)},${Math.round(r.y)},${r.w},${r.h}`).join('|') + '#' + visible.map((e) => e.id + e.kind + e.label + (e.group || '') + (e.join ? '+' + e.join + (e.op || '') + (e.jxy ? '@' + e.jxy.x + ',' + e.jxy.y : '') : '') + (shaped(e) ? JSON.stringify([e.a1, e.a2, e.bend, e.via, e.style && e.style.shape]) : '')).join('|') + '#' + map.layout + (map.calm || 0);
      const sameGeo = st.geoSig === geoSig;
      if (!st.fastEdges) st.geoSig = geoSig;
      if (!st.routePrev) st.routePrev = new Map();
      const busy = R.layout.busySides({ edges: visible }, map.layout, rectAt, (r) => r);
      // fourche de renvois sans tracé propre (cibles trop éloignées) : on la dessine en renvois
      // séparés plutôt qu'un tronc qui traverserait la carte — elle reste une fourche dans les données
      const geoPre = new Map();
      for (const [k, b] of bundles) {
        const gm = bundleGeometry(b, byId, rects, busy);
        if (gm.bad && !st.fastEdges) bundles.delete(k); else geoPre.set(k, gm);
      }
      const bundleOf = new Map();
      for (const b of bundles.values()) for (const e of b.edges) bundleOf.set(e.id, b);
      st.bundleOf = bundleOf;
      // 1) troncs + étiquette unique des fourches
      const aliveB = new Set();
      const geo = new Map();
      for (const b of bundles.values()) {
        aliveB.add(b.key);
        let br = st.bundleEls.get(b.key);
        if (!br) {
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          const trunk = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          trunk.setAttribute('class', 'edge trunk');
          hit.setAttribute('class', 'edge-hit');
          g.append(hit, trunk);
          edgesG.appendChild(g);
          const label = h('button.edge-label.junction', { type: 'button', tabindex: '-1' });
          junctionLayer.appendChild(label);
          br = { g, trunk, hit, label };
          st.bundleEls.set(b.key, br);
          if (st.ready && b.edges.some((e) => ed._newEdges.has(e.id) || st.origin.has(e.to))) g.classList.add('fade-in');
        }
        const gm = geoPre.get(b.key) || bundleGeometry(b, byId, rects, busy);
        geo.set(b.key, gm);
        // tronc en S doux : il quitte la source et arrive à la jonction dans l'axe des branches
        // (même tangente des deux côtés du point de séparation : aucun angle)
        // (poignées mesurées dans l'axe de sortie : un tronc qui descend en biais ne fait pas de boucle)
        const tl = Math.max(4, Math.abs((gm.J[0] - gm.p1[0]) * gm.d1[0] + (gm.J[1] - gm.p1[1]) * gm.d1[1]) * 0.5);
        const d = `M${gm.p1[0]},${gm.p1[1]} C${gm.p1[0] + gm.d1[0] * tl},${gm.p1[1] + gm.d1[1] * tl} ${gm.J[0] - gm.d1[0] * tl},${gm.J[1] - gm.d1[1] * tl} ${gm.J[0]},${gm.J[1]}`;
        br.trunk.setAttribute('d', d);
        br.hit.setAttribute('d', d);
        // tronc d'une fourche explicite : cliquable (sélectionne la fourche) ; implicite : non
        if (b.explicit) { br.hit.dataset.edge = b.edges[0].id; br.hit.style.pointerEvents = ''; }
        else { delete br.hit.dataset.edge; br.hit.style.pointerEvents = 'none'; }
        const sel = b.explicit && selGroup && b.edges[0].group === selGroup;
        const related = st.sel.has(b.from) || b.edges.some((e) => st.sel.has(e.to));
        br.trunk.setAttribute('class', `edge trunk k-${b.kind}${spine(b.from, b.kind)}${deco(b.from, b.edges[0].to, b.kind)}${sel ? ' sel' : ''}${related ? ' rel' : ''}`);
        { const hh = b.kind === 'tree' && (lvl.get(b.from) || 0) > 0 ? hueOf(b.edges[0].to) : null; if (hh != null) br.trunk.style.setProperty('--bh', hh); else br.trunk.classList.remove('tint'); }
        const lbl = bundleLabel(b);
        setLabel(br.label, lbl, { sel, logic: !b.edges[0].label && !!lbl });
        if (b.explicit) { br.label.dataset.edge = b.edges[0].id; delete br.label.dataset.logicFrom; }
        else { br.label.dataset.logicFrom = b.from; delete br.label.dataset.edge; }
        br.label.setAttribute('aria-label', b.explicit ? `Fourche « ${lbl || 'sans libellé'} » (${b.edges.length} branches)` : `Logique ${lbl} — changer`);
        br.label.style.transform = `translate(${gm.J[0]}px, ${gm.J[1]}px) translate(-50%, -50%)`;
        if (lbl) { const w = br.label.offsetWidth || 28, hh = br.label.offsetHeight || 19; br.label._box = { x: gm.J[0] - w / 2, y: gm.J[1] - hh / 2, w, h: hh }; }
        else br.label._box = null;
      }
      for (const [k, br] of st.bundleEls) {
        if (aliveB.has(k)) continue;
        br.g.remove(); br.label.remove();
        st.bundleEls.delete(k);
      }
      // 1 bis) jonctions : tronc fléché J → résultat, badge ET / OU sur J
      const aliveJ = new Set();
      const jgeo = new Map();
      for (const j of joins.values()) {
        aliveJ.add(j.key);
        let jr = st.joinEls.get(j.key);
        if (!jr) {
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          const trunk = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          hit.setAttribute('class', 'edge-hit');
          g.append(hit, trunk);
          edgesG.appendChild(g);
          const label = h('button.edge-label.junction.join-label', { type: 'button', tabindex: '-1' });
          junctionLayer.appendChild(label);
          jr = { g, trunk, hit, label };
          st.joinEls.set(j.key, jr);
          if (st.ready && j.edges.some((e) => ed._newEdges.has(e.id))) g.classList.add('fade-in');
        }
        const gm = joinGeometry(j, byId);
        jgeo.set(j.key, gm);
        const d = `M${gm.J[0]},${gm.J[1]} L${gm.p2[0]},${gm.p2[1]}`;
        jr.trunk.setAttribute('d', d);
        jr.hit.setAttribute('d', d);
        jr.hit.dataset.edge = j.edges[0].id;
        const sel = !!(selJoin && j.join === selJoin);
        const related = st.sel.has(j.to) || j.edges.some((e) => st.sel.has(e.from));
        jr.trunk.setAttribute('class', `edge trunk k-join${sel ? ' sel' : ''}${related ? ' rel' : ''}`);
        paintJoinTrunk(jr.trunk, j.edges[0], sel);
        const lbl = joinLabel(j);
        setLabel(jr.label, lbl, { sel, logic: !j.edges[0].label && !!lbl });
        // ni libellé ni ET / OU : un petit point neutre, toujours saisissable (menu, glisser)
        jr.label.hidden = false;
        jr.label.classList.toggle('join-dot', !lbl);
        jr.label.classList.toggle('moved', !!j.edges[0].jxy);
        jr.label.dataset.edge = j.edges[0].id;
        if (lbl) delete jr.label.dataset.tip; else jr.label.dataset.tip = 'Jonction : toucher pour nommer, glisser pour déplacer';
        jr.label.setAttribute('aria-label', `Jonction ${lbl || 'sans libellé'} (${j.edges.length} branches) — modifier`);
        jr.label.style.transform = `translate(${gm.J[0]}px, ${gm.J[1]}px) translate(-50%, -50%)`;
        if (lbl) { const w = jr.label.offsetWidth || 28, hh = jr.label.offsetHeight || 19; jr.label._box = { x: gm.J[0] - w / 2, y: gm.J[1] - hh / 2, w, h: hh }; }
        else jr.label._box = { x: gm.J[0] - 7, y: gm.J[1] - 7, w: 14, h: 14 };
      }
      st.jgeo = jgeo;
      for (const [k, jr] of st.joinEls) {
        if (aliveJ.has(k)) continue;
        jr.g.remove(); jr.label.remove();
        st.joinEls.delete(k);
      }

      // 2) liens : simples, ou branches d'une fourche (depuis la jonction).
      //    L'arbre d'abord, puis les renvois : chacun choisit le trajet qui ne traverse aucun
      //    nœud et croise le moins de liens ; les libellés se posent là où ils ne cachent rien.
      const polys = [];
      const placed = [];
      for (const br of st.bundleEls.values()) if (!br.label.hidden && br.label._box) placed.push(br.label._box);
      for (const jr of st.joinEls.values()) if (!jr.label.hidden && jr.label._box) placed.push(jr.label._box);
      // renvois dans un ordre stable (par identifiant) : le rendu ne dépend pas de l'ordre du fichier
      // (hiérarchie d'abord — arbre puis liens porteurs —, pour que les renvois se rangent à côté de ses troncs)
      const byIdOrd = (x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
      const ordered = visible.filter((e) => e.kind === 'tree')
        .concat(visible.filter((e) => e.kind !== 'tree' && HP.get(e.to) === e).sort(byIdOrd))
        .concat(visible.filter((e) => e.kind !== 'tree' && HP.get(e.to) !== e).sort(byIdOrd));
      // zones d'exclusion des libellés : les jonctions de fourche
      const zones = [];
      for (const gm of geo.values()) if (gm && gm.J) zones.push({ x: gm.J[0] - 10, y: gm.J[1] - 10, w: 20, h: 20 });
      for (const gm of jgeo.values()) zones.push({ x: gm.J[0] - 10, y: gm.J[1] - 10, w: 20, h: 20 });
      const lblRecs = [];
      if (!st.routeKey) st.routeKey = new Map();
      for (const e of ordered) {
        const a = byId.get(e.from), b = byId.get(e.to);
        alive.add(e.id);
        let rec = st.edgeEls.get(e.id);
        if (!rec) {
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('class', 'edge');
          hit.setAttribute('class', 'edge-hit');
          hit.dataset.edge = e.id;
          // zone de clic avant le trait visible : .edge-hit:hover + .edge (survol)
          g.append(hit, path);
          edgesG.appendChild(g);
          const label = h('button.edge-label', { type: 'button', tabindex: '-1', dataset: { edge: e.id } });
          labelsLayer.appendChild(label);
          rec = { g, path, hit, label, born: ed._newEdges?.has(e.id) || (st.ready && st.origin.has(e.to)) };
          st.edgeEls.set(e.id, rec);
        }
        const jn = joinOf.get(e.id);
        const bundle = jn ? null : bundleOf.get(e.id);
        rec.seq = false;
        rec.joined = !!jn;
        const sel = st.selEdge === e.id || (selGroup && e.group === selGroup) || (selJoin && e.join === selJoin);
        const related = st.sel.has(e.from) || st.sel.has(e.to);
        let c;
        if (jn) {
          // branche de jonction : de la source jusqu'au point de convergence (la flèche est sur le tronc)
          const gm = jgeo.get(jn.key);
          c = joinBranch(a, gm);
          rec.mid = gm.J;
          rec.cv = c; rec.bundled = false;
          setLabel(rec.label, '', {});
          polys.push({ pts: R.layout.sample(c, 8), ends: new Set([e.from, e.to]) });
        } else if (bundle) {
          const gm = geo.get(bundle.key);
          // dans une fourche, le départ (a1) est celui du tronc : la branche, elle, part de la jonction
          const eb = e.a1 ? Object.assign({}, e, { a1: null }) : e;
          if (e.kind === 'link') {
            // branche de fourche : depuis la jonction, trajet qui évite les nœuds (sortie dans l'axe du tronc)
            const side = gm.d1[0] > 0 ? 'r' : gm.d1[0] < 0 ? 'l' : gm.d1[1] > 0 ? 'b' : 't';
            const cv = R.layout.route({ id: bundle.from, x: gm.J[0], y: gm.J[1] }, { w: 0, h: 0 }, { id: b.id, x: b.x, y: b.y }, size(b), { rects, polys, busy, fromJ: true, fast: !!st.fastEdges, side });
            c = shaped(eb) ? R.layout.manualCurve(eb, a, size(a), b, size(b), Object.assign({}, cv, { d1: gm.d1 })) : { d: cv.d, at: cv.at };
            polys.push({ pts: R.layout.sample(cv, 12), ends: new Set([e.from, e.to]) });
          } else {
            const base = branchCurve(gm.J, gm.d1, b, e.kind);
            // branche retouchée : sa forme part de la jonction, elle ne quitte pas la fourche
            c = shaped(eb) ? R.layout.manualCurve(eb, a, size(a), b, size(b), Object.assign({}, base, { d1: gm.d1 })) : R.layout.calm(base, calmK);
          }
          rec.mid = gm.J;
          rec.cv = c; rec.bundled = true;
          setLabel(rec.label, '', {});
          if (e.kind === 'tree') polys.push({ pts: R.layout.sample(c.at ? c : { at: (t) => bez(c, t) }, 6), ends: new Set([e.from, e.to]) });
        } else {
          let cv;
          // un lien retouché à la main quitte la séquence : il se dessine depuis son parent
          const prevStep = e.kind === 'tree' && !shaped(e) && seq.get(e.to) ? byId.get(seq.get(e.to)) : null;
          if (prevStep) {
            // étape suivante d'une séquence : flèche depuis l'étape précédente (« puis »)
            const sp = size(prevStep), sb = size(b);
            cv = R.layout.elbow([[prevStep.x + sp.w, b.y + Math.min(sp.h, sb.h) / 2], [b.x, b.y + Math.min(sp.h, sb.h) / 2]]);
          } else if (e.kind === 'tree') {
            cv = R.layout.treeCurve(map.layout, a, size(a), b, size(b), !S.parentEdge(map, a.id), colPar.has(a.id));
            // (vers le bas : le libellé se pose sur le trait qui mène à l'enfant — lu avant calm, qui recopie la courbe)
            const lt = cv.lt;
            cv = shaped(e) ? R.layout.manualCurve(e, a, size(a), b, size(b), cv) : R.layout.calm(cv, calmK, null, null, { bus: calmK > 0 ? busOf(e, cv) : null, lanes, src: 'p:' + e.from });
            if (lt != null && !shaped(e) && cv.lt == null) cv.lt = lt;
            if (!shaped(e) && cv.lt == null) { const t = dropT(cv); if (t != null) cv.lt = t; }
          } else {
            const sa = size(a), sb = size(b);
            const lb = edgeLabel(e);
            // le libellé est mesuré AVANT le trajet (sa vraie taille guide le choix du trajet)
            if (lb && rec.label.textContent !== lb) setLabel(rec.label, lb, { sel });
            const prevR = st.routePrev.get(e.id);
            // lien qui porte la hiérarchie (parent → enfant) : tracé d'arbre, dans le sens de la disposition
            // (même côté de sortie pour toute la fratrie, tronc commun au stabilisateur) — le routeur
            // ne reprend la main que si ce trajet traverserait un nœud
            let hv = null;
            if (!shaped(e) && HP.get(e.to) === e) {
              const tc = R.layout.treeCurve(map.layout, a, sa, b, sb, !HP.get(a.id), colPar.has(a.id));
              const pts = R.layout.sample(tc, 20);
              if (!rects.some((r) => r.id !== e.from && r.id !== e.to && pts.some((q, i) => i > 0 && i < 20 && q[0] > r.x - 3 && q[0] < r.x + r.w + 3 && q[1] > r.y - 3 && q[1] < r.y + r.h + 3))) hv = tc;
            }
            if (hv) {
              const lt = hv.lt;
              cv = R.layout.calm(hv, calmK, rects, [e.from, e.to], { bus: calmK > 0 ? busOf(e, hv) : null, lanes, src: 'p:' + e.from });
              if (lt != null && cv.lt == null) cv.lt = lt;
              // libellé plutôt vers l'enfant : près du parent, les traits d'une fratrie se touchent
              if (cv.lt == null) cv = Object.assign({}, cv, { lt: dropT(cv) ?? 0.62 });
            } else if (sameGeo && prevR && !st.fastEdges) cv = prevR;
            else {
              cv = R.layout.route({ id: a.id, x: a.x, y: a.y }, sa, { id: b.id, x: b.x, y: b.y }, sb, { rects, polys, placed, busy, fast: !!st.fastEdges, id: e.id, prev: st.routeKey.get(e.id), prevRoute: prevR,
                label: lb ? { w: rec.label.offsetWidth || R.layout.labelSize(lb).w, h: rec.label.offsetHeight || 19 } : null });
              if (!st.fastEdges) { if (cv.key) st.routeKey.set(e.id, cv.key); st.routePrev.set(e.id, cv); }
            }
            if (!hv) cv = shaped(e) ? R.layout.manualCurve(e, a, sa, b, sb, cv) : R.layout.calm(cv, calmK, rects, [e.from, e.to], { lanes, src: e.id });
          }
          c = { d: cv.d };
          rec.cv = cv; rec.bundled = false;
          polys.push({ pts: R.layout.sample(cv, e.kind === 'tree' ? 6 : 14), ends: new Set([e.from, e.to]) });
          const lbl = prevStep ? '' : edgeLabel(e);
          setLabel(rec.label, lbl, { sel, logic: !e.label && !!lbl });
          rec.seq = !!prevStep;
          if (lbl) {
            // ET / OU sur un lien isolé : près de l'enfant ; libellé : là où il ne cache rien
            const sz = { w: rec.label.offsetWidth || R.layout.labelSize(lbl).w, h: rec.label.offsetHeight || 19 };
            const prefer = !e.label && e.kind === 'tree' ? 0.78 : cv.lt != null ? cv.lt : 0.5;
            const spot = R.layout.placeLabel(cv, sz, rects, placed, { prefer, segs: polys, ends: [e.from, e.to], zones });
            rec.mid = [spot.x, spot.y];
            rec.label.style.transform = `translate(${spot.x}px, ${spot.y}px) translate(-50%, -50%)`;
            lblRecs.push({ rec, cv, sz, prefer, spot, ends: [e.from, e.to] });
          } else { rec.mid = cv.at(0.5); rec.label.classList.remove('clash'); }
        }
        rec.path.setAttribute('d', c.d);
        rec.hit.setAttribute('d', c.d);
        rec.path.setAttribute('class', jn ? `edge k-join branch${sel ? ' sel' : ''}${related ? ' rel' : ''}`
          : `edge k-${e.kind}${spine(e.from, e.kind)}${deco(e.from, e.to, e.kind)}${bundle ? ' branch' : ''}${sel ? ' sel' : ''}${related ? ' rel' : ''}${st.guide && e.to === st.guide.to && st.guide.edges.has(e.id) ? ' start-path' : ''}`);
        if (e.kind === 'tree' && hueOf(e.to) != null) rec.path.style.setProperty('--bh', hueOf(e.to));
        paintEdgeStyle(rec, e, sel);
        if (jn) { rec.path.removeAttribute('marker-end'); rec.path.removeAttribute('marker-start'); }
        rec.path.classList.toggle('seq', !!rec.seq);
        drawBorn(rec, e);
      }
      // reprise : un libellé posé tôt ne connaissait pas les traits tracés après lui — on le
      // replace en connaissant tout ; un conflit qui reste est marqué (.clash), jamais caché
      let clashes = 0;
      if (!st.fastEdges) for (const x of lblRecs) {
        if (x.spot.clash) {
          const others = placed.filter((bx) => bx !== x.spot.box);
          const again = R.layout.placeLabel(x.cv, x.sz, rects, others, { prefer: x.prefer, segs: polys, ends: x.ends, zones });
          if (again.cost < x.spot.cost) {
            placed[placed.indexOf(x.spot.box)] = again.box;
            x.spot = again;
            x.rec.mid = [again.x, again.y];
            x.rec.label.style.transform = `translate(${again.x}px, ${again.y}px) translate(-50%, -50%)`;
          }
        }
        x.rec.label.classList.toggle('clash', !!x.spot.clash);
        if (x.spot.clash) clashes++;
      }
      ed.labelClashes = clashes;
      // défauts du rendu réel (vérification automatique du rangement) : libellé sur un nœud, coupé
      // par un trait, chassé de sa place ; trait qui traverse un nœud étranger
      if (!st.fastEdges) {
        const defects = [];
        const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
        const ovA = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        for (const x of lblRecs) {
          const sp = x.spot;
          const onNode = rects.some((r) => ovA(sp.box, r) > 4);
          const drift = !!sp.shift || Math.abs((sp.t == null ? x.prefer : sp.t) - x.prefer) > 0.3;
          // libellé loin de son propre trait (on ne sait plus à quel lien il appartient)
          const c0 = [sp.box.x + sp.box.w / 2, sp.box.y + sp.box.h / 2];
          const own = R.layout.sample(x.cv, 32);
          let far = 1e9;
          for (let i = 1; i < own.length; i++) far = Math.min(far, segDist(c0, own[i - 1], own[i]));
          const isFar = far > Math.max(8, sp.box.h * 0.6);
          // libellé traversé par un autre trait
          const inn = { x: sp.box.x + 2, y: sp.box.y + 2, w: sp.box.w - 4, h: sp.box.h - 4 };
          const inB = (q) => q[0] > inn.x && q[0] < inn.x + inn.w && q[1] > inn.y && q[1] < inn.y + inn.h;
          const cut = polys.some((P) => {
            if (!P.pts || (P.ends && P.ends.has(x.ends[0]) && P.ends.has(x.ends[1]))) return false;
            let k = 0;
            for (let i = 1; i < P.pts.length; i++) for (let j = 0; j < 4; j++) {
              const a = P.pts[i - 1], b = P.pts[i], t = j / 4;
              if (inB([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) && ++k >= 2) return true;
            }
            return false;
          });
          const sev = (onNode ? 4 : 0) + (sp.cut || cut ? 3 : 0) + (isFar ? 3 : 0) + (!onNode && sp.ov > 40 ? 1 : 0) + (drift ? 1 : 0);
          if (sev) defects.push({ from: x.ends[0], to: x.ends[1], sev });
        }
        for (const P of polys) {
          if (!P.ends || !P.pts || P.pts.length < 4) continue;
          const inner = P.pts.slice(1, -1);
          if (rects.some((r) => !P.ends.has(r.id) && inner.some((q) => q[0] > r.x + 4 && q[0] < r.x + r.w - 4 && q[1] > r.y + 4 && q[1] < r.y + r.h - 4))) {
            const [from, to] = [...P.ends];
            defects.push({ from, to, sev: 3 });
          }
        }
        ed.defects = defects;
        ed.defectScore = defects.reduce((t, d) => t + d.sev, 0);
      }
      if (ed._newEdges) ed._newEdges.clear();
      positionHandles();
      for (const [id, rec] of st.edgeEls) {
        if (alive.has(id)) continue;
        rec.g.remove(); rec.label.remove();
        st.edgeEls.delete(id);
      }
    }
    ed._newEdges = new Set();

    /**
     * Extrémités et points de passage du lien tel qu'il est dessiné (les poignées s'y posent).
     * s0 → p2 : repère des points de passage (s0 = la jonction pour une branche de fourche).
     */
    function edgeGeom(e) {
      const rec = st.edgeEls.get(e.id);
      const a = S.node(map, e.from), b = S.node(map, e.to);
      if (!rec || !rec.cv || !rec.cv.at || !a || !b || rec.joined) return null;
      const sa = size(a), sb = size(b), L = R.layout;
      // branche de fourche : le tracé part de la jonction — la poignée de départ se pose sur le bord le plus proche
      const p1 = e.a1 ? L.anchorPoint(a, sa, e.a1) : rec.bundled ? L.anchorPoint(a, sa, L.nearestAnchor(a, sa, rec.cv.at(0))) : rec.cv.at(0);
      const p2 = e.a2 ? L.anchorPoint(b, sb, e.a2) : rec.cv.at(1);
      const s0 = rec.bundled ? rec.cv.at(0) : p1;
      const m = [(s0[0] + p2[0]) / 2, (s0[1] + p2[1]) / 2];
      // ancien point de courbure unique (bend) : affiché comme un point de passage, converti à la prise
      const vp = e.via && e.via.length ? e.via.map((q) => L.viaPoint(s0, p2, q)) : e.bend ? [[m[0] + e.bend.x, m[1] + e.bend.y]] : [];
      // poignées « + » : au milieu (sur le trait) de chaque tronçon entre deux points
      const knots = [s0, ...vp, p2], samp = L.sample(rec.cv, 64), ghosts = [];
      for (let i = 0; i < knots.length - 1; i++) {
        const c = [(knots[i][0] + knots[i + 1][0]) / 2, (knots[i][1] + knots[i + 1][1]) / 2];
        let best = samp[0], bd = Infinity;
        for (const q of samp) { const d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd) { bd = d; best = q; } }
        ghosts.push(best);
      }
      return { a, b, sa, sb, p1, p2, s0, m, vp, ghosts, bundled: rec.bundled };
    }
    /** Fige le repère (ancres) et convertit l'ancien point de courbure avant de toucher aux points de passage */
    function freezeVia(ex, g) {
      const L = R.layout;
      if (!ex.a1 && !g.bundled) ex.a1 = L.nearestAnchor(g.a, g.sa, g.p1);
      if (!ex.a2) ex.a2 = L.nearestAnchor(g.b, g.sb, g.p2);
      const s0 = g.bundled ? st.edgeEls.get(ex.id).cv.at(0) : L.anchorPoint(g.a, g.sa, ex.a1), p2 = L.anchorPoint(g.b, g.sb, ex.a2);
      // les points restent où on les voit : on les ré-exprime dans le repère figé
      ex.via = g.vp.map((q) => L.toVia(s0, p2, q));
      delete ex.bend;
      return { s0, p2 };
    }
    function ehEl(w, cls) {
      let el = handlesLayer.querySelector(`[data-eh="${w}"]`);
      if (!el) {
        el = h('div.eh', { dataset: { eh: w }, class: cls, 'aria-hidden': 'true' }, h('i', h('b')));
        handlesLayer.appendChild(el);
        if (!handlesLayer.hidden && !motion.reduced()) el.firstChild.firstChild.animate([{ scale: 0 }, { scale: 1 }], { duration: 260, easing: 'cubic-bezier(.42,1.67,.21,.9)' });
      }
      return el;
    }
    function positionHandles() {
      const e = st.selEdge && !ro() && !st.masked && !st.steps && !st.linking ? map.edges.find((x) => x.id === st.selEdge) : null;
      const g = e && edgeGeom(e);
      if (!g) { handlesLayer.hidden = true; return; }
      const dragging = st.ehDrag;
      const pos = { a1: g.p1, a2: g.p2 };
      const keep = new Set(['a1', 'a2']);
      g.vp.forEach((p, i) => { pos['v' + i] = p; keep.add('v' + i); ehEl('v' + i, 'eh-bend eh-v'); });
      // pendant qu'on tire un point, les « + » restent figés et s'effacent en CSS
      // (ne pas les retirer : le doigt peut tenir l'un d'eux en capture)
      if (!dragging) g.ghosts.forEach((p, i) => { pos['g' + i] = p; keep.add('g' + i); ehEl('g' + i, 'eh-ghost'); });
      for (const el of [...handlesLayer.children]) {
        const w = el.dataset.eh, p = pos[w];
        if (dragging && w[0] === 'g') continue;
        if (!keep.has(w) || !p) { el.remove(); continue; }
        el.style.transform = `translate(${p[0]}px, ${p[1]}px)`;
        el.classList.toggle('set', w[0] === 'v' || !!e[w]);
        el.classList.toggle('grab', dragging === w);
      }
      if (handlesLayer.hidden) {
        handlesLayer.hidden = false;
        // apparition : les poignées naissent depuis le trait (échelonnées, départ → points → arrivée)
        if (!motion.reduced()) [...handlesLayer.children].forEach((el, i) => el.firstChild.firstChild.animate([{ scale: 0 }, { scale: 1.15 }, { scale: 1 }], { duration: 320, delay: Math.min(i, 8) * 30, easing: 'cubic-bezier(.42,1.67,.21,.9)', fill: 'backwards' }));
      }
    }

    /* ------------------------------------------------------------------ */
    /* Sélection                                                          */
    /* ------------------------------------------------------------------ */
    function select(id, { add = false, toggle = false, keepEdge = false } = {}) {
      if (!keepEdge) st.selEdge = null;
      if (!id) { st.sel.clear(); st.primary = null; st.multi = false; }
      else if (toggle) {
        if (st.sel.has(id)) { st.sel.delete(id); if (st.primary === id) st.primary = [...st.sel][0] || null; }
        else { st.sel.add(id); st.primary = id; }
      } else {
        if (!add) st.sel.clear();
        st.sel.add(id); st.primary = id;
      }
      render();
      renderPane();
    }
    function selectEdge(id) {
      st.sel.clear(); st.primary = null; st.selEdge = id;
      render();
      renderPane();
    }
    const primaryNode = () => (st.primary ? S.node(map, st.primary) : null);

    /* ------------------------------------------------------------------ */
    /* Opérations                                                         */
    /* ------------------------------------------------------------------ */
    function hideCoach() {
      if (coach.hidden) return;
      coach.classList.remove('in');
      setTimeout(() => (coach.hidden = true), 200);
    }
    function addChild(parentId, { edit = true, title = '', type, at, prep } = {}) {
      if (guard()) return null;
      const p = S.node(map, parentId);
      if (!p) return null;
      hideCoach();
      if (p.collapsed) p.collapsed = false;
      const n = S.newNode({ type: type || defaultChildType(p), title, x: 0, y: 0 });
      const slot = at || childPlace(p, n);
      Object.assign(n, { x: slot.x, y: slot.y });
      mutate(() => {
        if (prep) prep(n);
        map.nodes.push(n);
        // renvoi (pointillé) par défaut : la hiérarchie se déduit des liens (S.hierarchy)
        const e = { id: U.uid('e'), from: p.id, to: n.id, kind: 'link', label: '' };
        map.edges.push(e);
        st.origin.set(n.id, p.id);
        ed._newEdges.add(e.id);
        nudgeOverlaps(n);
      }, { pane: false });
      st.sel = new Set([n.id]); st.primary = n.id; st.selEdge = null;
      render();
      renderPane(true);
      ensureVisible(n.id);
      if (edit) startEdit(n.id, true);
      return n;
    }
    /** Disposition à plat (libre, droite, centrée) : on pose le nouveau nœud dans une place libre, sans rien déplacer */
    const freeFlow = () => map.layout !== 'tree' && map.layout !== 'down';
    /** Place d'un nouvel enfant : au-delà de la source, du côté opposé à son lien entrant (à droite par
        défaut), sous ses enfants déjà posés de ce côté, dans une place libre */
    function childPlace(p, n) {
      if (!freeFlow()) return R.layout.childSlot(map, p, sizeFn);
      const ps = size(p), ns = R.layout.estimate(n, map);
      const inc = S.parentOf(map, p.id) || (() => { const e = map.edges.find((x) => x.to === p.id); return e ? S.node(map, e.from) : null; })();
      const side = inc && inc.x + size(inc).w / 2 > p.x + ps.w / 2 + 1 ? -1 : 1;
      const kids = S.childrenOf(map, p.id).filter((c) => (side > 0 ? c.x + size(c).w / 2 >= p.x + ps.w / 2 : c.x + size(c).w / 2 < p.x + ps.w / 2));
      let at;
      if (kids.length) {
        const last = kids.reduce((m, c) => (c.y > m.y ? c : m), kids[0]);
        const ls = size(last);
        at = { x: side > 0 ? last.x : last.x + ls.w - ns.w, y: last.y + ls.h + R.layout.GAP_Y };
      } else at = { x: side > 0 ? p.x + ps.w + R.layout.P.depthGap : p.x - R.layout.P.depthGap - ns.w, y: p.y + ps.h / 2 - ns.h / 2 };
      return R.layout.freeSlot(map, at, ns.w, ns.h, sizeFn, { side });
    }
    function addSibling(id) {
      if (guard()) return;
      const p = S.parentOf(map, id);
      if (!p) {
        const n0 = S.node(map, id);
        const s0 = size(n0);
        const type = n0.type === 'notion' ? 'notion' : n0.type;
        const est = R.layout.estimate(S.newNode({ type }), map);
        return addFree(R.layout.freeSlot(map, { x: n0.x, y: n0.y + s0.h + 40 }, est.w, est.h, sizeFn, { down: true }), type);
      }
      const cur = S.node(map, id);
      const cs = size(cur);
      const sibs = S.childrenOf(map, p.id);
      const idx = sibs.findIndex((s) => s.id === id);
      const next = sibs[idx + 1];
      // « vers le bas » (plan en retrait) : le frère se pose sous la branche courante, et tout ce
      // qui suit dans le plan descend d'autant
      if (map.layout === 'tree') {
        const gap = R.layout.P.treeSib;
        let bottom = cur.y + cs.h;
        for (const d of S.descendants(map, id)) { const x = S.node(map, d); if (x) bottom = Math.max(bottom, x.y + size(x).h); }
        const at = { x: cur.x, y: bottom + gap };
        // ce qui suit descend avant que le frère ne naisse (même pas d'annulation)
        const prep = (n) => { const shift = size(n).h + gap; for (const x of map.nodes) if (x.y >= at.y - 1) x.y += shift; };
        return addChild(p.id, { type: cur.type, at, edit: true, prep });
      }
      // disposition à plat : le frère se pose sous le nœud, dans une place libre (rien ne bouge)
      if (freeFlow()) {
        const est = R.layout.estimate(S.newNode({ type: cur.type }), map);
        const side = p.x + size(p).w / 2 > cur.x + cs.w / 2 + 1 ? -1 : 1;
        const at = R.layout.freeSlot(map, { x: cur.x, y: cur.y + cs.h + R.layout.GAP_Y }, est.w, est.h, sizeFn, { down: true, side });
        return addChild(p.id, { type: cur.type, at, edit: true });
      }
      // pyramide : les frères se suivent de gauche à droite
      const across = map.layout === 'down';
      const sibGap = R.layout.P.downSibGap;
      let at = across ? { x: cur.x + cs.w + sibGap, y: cur.y } : { x: cur.x, y: cur.y + cs.h + R.layout.GAP_Y };
      const n = addChild(p.id, { type: cur.type, at, edit: true });
      if (n && next) { // pousse les frères suivants
        const shift = across ? size(n).w + sibGap : size(n).h + R.layout.GAP_Y;
        for (const s of sibs.slice(idx + 1)) { if (across) moveBranch(s.id, shift, 0); else moveBranch(s.id, 0, shift); }
        render();
      }
      return n;
    }
    function addFree(at, type = 'notion') {
      if (guard()) return;
      const n = S.newNode({ type, title: '', x: at.x, y: at.y });
      mutate(() => { map.nodes.push(n); st.fresh.add(n.id); }, { pane: false });
      st.sel = new Set([n.id]); st.primary = n.id; st.selEdge = null;
      render();
      renderPane(true);
      startEdit(n.id, true);
      return n;
    }
    function defaultChildType(p) {
      // structure : on poursuit le plan (Chapitre → Section → Sous-section), ou on imite les frères déjà posés
      if (S.isStruct(p.type)) {
        const ch = S.childrenOf(map, p.id);
        if (ch.length) return ch[ch.length - 1].type;
        return p.type === 'chapitre' ? 'section' : p.type === 'section' ? 'soussection' : p.type === 'soussection' ? 'paragraphe' : 'notion';
      }
      if (p.type === 'notion') return 'idee';
      return 'idee';
    }
    /** Évite qu'un nouveau nœud recouvre un nœud existant */
    function nudgeOverlaps(n) {
      const s = size(n);
      for (let i = 0; i < 30; i++) {
        const hit = map.nodes.find((o) => o.id !== n.id && !(n.x + s.w < o.x || o.x + size(o).w < n.x || n.y + s.h < o.y || o.y + size(o).h < n.y));
        if (!hit) return;
        n.y = hit.y + size(hit).h + R.layout.GAP_Y;
      }
    }
    function moveBranch(id, dx, dy) {
      const ids = [id, ...S.descendants(map, id)];
      for (const i of ids) { const n = S.node(map, i); n.x += dx; n.y += dy; }
    }
    function deleteNodes(ids) {
      if (guard()) return;
      ids = [...ids].filter((id) => S.node(map, id));
      if (!ids.length) return;
      const all = new Set();
      // seule la hiérarchie explicite (liens 'tree') emporte la descendance : un renvoi ne supprime rien d'autre
      for (const id of ids) { all.add(id); for (const d of S.descendants(map, id, true)) all.add(d); }
      const prevParent = S.parentOf(map, ids[0]);
      // sortie courte (160 ms ease-in) : pas d'anticipation sur une action fréquente
      mutate(() => {
        map.nodes = map.nodes.filter((n) => !all.has(n.id));
        map.edges = map.edges.filter((e) => !all.has(e.from) && !all.has(e.to));
        st.sel.clear(); st.primary = null; st.selEdge = null;
      });
      if (prevParent && S.node(map, prevParent.id)) select(prevParent.id);
      ui.snack(all.size > 1 ? `${all.size} nœuds supprimés` : 'Nœud supprimé', { action: 'Annuler', onAction: undo });
    }
    function deleteEdge(id) {
      if (guard()) return;
      mutate(() => { map.edges = map.edges.filter((e) => e.id !== id); st.selEdge = null; });
      ui.snack('Lien supprimé', { action: 'Annuler', onAction: undo });
    }
    function connect(from, to) {
      if (guard()) return;
      if (from === to) return;
      if (map.edges.some((e) => (e.from === from && e.to === to) || (e.from === to && e.to === from))) {
        ui.snack('Ces deux nœuds sont déjà reliés');
        return;
      }
      // renvoi (pointillé) par défaut : rien n'est rattaché ailleurs, aucune hiérarchie ne change ;
      // la feuille du lien peut en faire un lien hiérarchique
      const e = { id: U.uid('e'), from, to, kind: 'link', label: '' };
      mutate(() => { map.edges.push(e); ed._newEdges.add(e.id); });
      const tel = st.els.get(to);
      if (tel && !motion.reduced()) { tel.classList.remove('linked'); void tel.offsetWidth; tel.classList.add('linked'); setTimeout(() => tel.classList.remove('linked'), 300); }
      motion.haptic(10);
      ui.snack('Renvoi créé', { action: 'Modifier', onAction: () => selectEdge(e.id) });
    }
    function setType(ids, type) {
      if (guard()) return;
      mutate(() => { for (const id of ids) { const n = S.node(map, id); if (n) n.type = type; } });
      if (st.styleSheet) st.styleSheet();
    }
    function setLogic(id, logic) {
      if (guard()) return;
      mutate(() => { const n = S.node(map, id); if (n) n.logic = logic; });
    }
    /* Nœuds de structure (Chapitre, Section, Sous-section, Leçon) */
    const STRUCT_THIS = { chapitre: 'ce chapitre', lecon: 'cette leçon', section: 'cette section', soussection: 'cette sous-section', paragraphe: 'ce paragraphe' };
    function reviewBranch(n) { R.app.go(`#/reviser/carte/${map.id}/${n.id}`); }
    /** Rivaux repliables : les autres nœuds du même type qui ont une descendance */
    function rivals(n) { return map.nodes.filter((o) => o.type === n.type && o.id !== n.id && S.childrenOf(map, o.id).length); }
    /** Isoler : replie les autres chapitres (ou leçons…), déplie celui-ci, puis le cadre avec sa branche */
    function isolate(n) {
      const others = rivals(n).filter((o) => !o.collapsed);
      const visibleBefore = new Set(st.els.keys());
      for (const o of others) for (const d of S.descendants(map, o.id)) if (visibleBefore.has(d)) st.retract.set(d, o.id);
      mutate(() => {
        for (const o of others) o.collapsed = true;
        for (const a of [...S.ancestors(map, n.id), n]) a.collapsed = false;
      }, { view: true });
      const ids = new Set([n.id, ...S.descendants(map, n.id)]);
      setTimeout(() => fit(true, 1, ids), 60);
    }
    function structMenuItems(n) {
      if (!S.isStruct(n.type)) return [];
      const bs = S.branchStats(map, n.id);
      return [
        bs.reviewable ? { label: `Réviser ${STRUCT_THIS[n.type]}`, icon: 'cards', onClick: () => reviewBranch(n) } : null,
        rivals(n).length ? { label: `Isoler ${STRUCT_THIS[n.type]}`, icon: 'target', onClick: () => isolate(n) } : null,
      ].filter(Boolean);
    }
    function toggleCollapse(id) {
      const n = S.node(map, id);
      if (!n || !S.childrenOf(map, id).length) return;
      const visibleBefore = new Set(st.els.keys());
      if (!n.collapsed) for (const d of S.descendants(map, id)) { if (visibleBefore.has(d)) st.retract.set(d, id); }
      mutate(() => {
        n.collapsed = !n.collapsed;
        if (!n.collapsed) {
          const hidden = S.hiddenSet(map);
          for (const d of S.descendants(map, id)) if (!hidden.has(d)) st.origin.set(d, id);
        }
      }, { view: true });
    }
    function duplicateBranch(id) {
      if (guard()) return;
      const ids = [id, ...S.descendants(map, id)];
      const idMap = {};
      const b = bbox(new Set(ids));
      const dy = b ? b.y1 - b.y0 + 32 : 80;
      mutate(() => {
        for (const i of ids) {
          const n = S.node(map, i);
          const c = JSON.parse(JSON.stringify(n));
          c.id = U.uid('n'); idMap[i] = c.id; c.y += dy; c.review = { box: 0, due: 0, last: 0, rating: null };
          map.nodes.push(c); st.origin.set(c.id, i);
        }
        const groupMap = {}, joinMap = {};
        for (const e of map.edges.filter((x) => ids.includes(x.from) && ids.includes(x.to))) {
          const copy = { ...e, id: U.uid('e'), from: idMap[e.from], to: idMap[e.to] };
          // une fourche (ou une jonction) dupliquée devient une fourche (une jonction) indépendante
          if (e.group) copy.group = groupMap[e.group] || (groupMap[e.group] = U.uid('g'));
          if (e.join) copy.join = joinMap[e.join] || (joinMap[e.join] = U.uid('j'));
          if (e.jxy) copy.jxy = { ...e.jxy };
          map.edges.push(copy);
        }
        const pe = S.parentEdge(map, id);
        if (pe) map.edges.push({ id: U.uid('e'), from: pe.from, to: idMap[id], kind: pe.kind, label: '' });
      });
      select(idMap[id]);
      ensureVisible(idMap[id]);
    }

    /** Disposition : automatique (le moteur compare et garde la plus lisible) ou imposée */
    const LAYOUT_CHOICES = [
      ['organic', 'Libre (par défaut)', 'Les branches s’ouvrent en éventail, un peu en désordre, comme à la main — sans qu’aucun lien ne traverse un nœud.',
        '<rect x="9" y="10" width="6" height="4.5" rx="1.2"/><rect x="2" y="3.5" width="5" height="4" rx="1.2"/><rect x="3.5" y="17" width="5" height="4" rx="1.2"/><rect x="17" y="2.5" width="5" height="4" rx="1.2"/><rect x="16" y="16.5" width="5.5" height="4" rx="1.2"/><path d="M9 11.5C7 10 6.5 8.5 6 7.5M9.5 14.5C8.5 16 7.5 16.5 7 17M15 11c1.2-1.5 2-3 2.5-4.5M14.5 14.5c1 1 1.8 1.6 2.3 2"/>'],
      ['right', 'Vers la droite', 'La lecture la plus familière : de gauche à droite, de haut en bas, dans l’ordre du cours.',
        '<rect x="2" y="9.5" width="6" height="5" rx="1.2"/><rect x="15" y="3.5" width="7" height="4" rx="1.2"/><rect x="15" y="10" width="7" height="4" rx="1.2"/><rect x="15" y="16.5" width="7" height="4" rx="1.2"/><path d="M8 12h3.5M11.5 5.5v13M11.5 5.5H15M11.5 12H15M11.5 18.5H15"/>'],
      ['auto', 'Automatique', 'Pioneer compare les dispositions et garde la plus lisible pour cette carte et cet écran.',
        '<rect x="2.5" y="9.5" width="7" height="5" rx="1.2"/><path d="M9.5 12h3"/><path d="M17 3.5l1.1 2.6 2.6 1.1-2.6 1.1L17 10.9l-1.1-2.6-2.6-1.1 2.6-1.1z"/><path d="M17.5 14.5v5M15 17h5"/>'],
      ['tree', 'Vers le bas', 'Comme un plan de cours : le titre en haut, puis chaque partie et ses idées l’une sous l’autre, en retrait, dans l’ordre de lecture.',
        '<rect x="8.5" y="2" width="7" height="4.5" rx="1.2"/><rect x="2" y="11" width="7" height="3.5" rx="1.2"/><rect x="15" y="10" width="7" height="3.5" rx="1.2"/><rect x="1" y="18.5" width="4.5" height="3.5" rx="1"/><rect x="7.5" y="19" width="4.5" height="3.5" rx="1"/><rect x="17" y="18" width="4.5" height="3.5" rx="1"/><path d="M10.5 6.5C8 7.5 6 8.5 5.5 11M13.5 6.5c2.5 1 4.5 2 5 3.5M4.5 14.5c-.5 1.5-1 2.5-1.25 4M6 14.5c1 1.5 2.5 2.5 3.75 4.5M18.5 13.5c.5 1.5.75 2.5.75 4.5"/>'],
      ['balanced', 'Centrée', 'Le sujet au centre, les branches de chaque côté, dans le sens des aiguilles d’une montre.',
        '<rect x="9" y="9.5" width="6" height="5" rx="1.2"/><rect x="1.5" y="4" width="5" height="4" rx="1.2"/><rect x="1.5" y="16" width="5" height="4" rx="1.2"/><rect x="17.5" y="4" width="5" height="4" rx="1.2"/><rect x="17.5" y="16" width="5" height="4" rx="1.2"/><path d="M9 12H6.5M6.5 6v12M15 12h2.5M17.5 6v12"/>'],
      ['down', 'Pyramide', 'De haut en bas : pour une petite hiérarchie large et peu profonde.',
        '<rect x="9" y="2.5" width="6" height="5" rx="1.2"/><rect x="2" y="16" width="5" height="5" rx="1.2"/><rect x="9.5" y="16" width="5" height="5" rx="1.2"/><rect x="17" y="16" width="5" height="5" rx="1.2"/><path d="M12 7.5v4.5M4.5 12h15M4.5 12v4M12 12v4M19.5 12v4"/>'],
    ];
    function chooseLayout() {
      if (guard()) return;
      const cur = R.layout.pickOf(map);
      let closeFn = null;
      const list = h('div.choice-list.form-choice.layout-choices', { role: 'radiogroup', 'aria-label': 'Disposition de la carte' },
        LAYOUT_CHOICES.map(([v, title, text, icon]) => {
          const b = h('button.list-item.choice', { type: 'button', role: 'radio', 'aria-checked': String(v === cur) },
            h('span.layout-ic', { html: `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>` }),
            h('span.choice-l', h('b', title.replace(' (par défaut)', '') + (v === R.layout.defaultPick(map) ? ' (par défaut)' : '')), h('span.choice-sub', v === 'auto' && map.layout ? `${text} Actuellement : ${LAYOUT_CHOICES.find((c) => c[0] === map.layout)[1].toLowerCase()}.` : text)),
            h('span.choice-check', R.icon('check', 20)));
          b.addEventListener('click', () => { closeFn && closeFn(); setTimeout(() => tidy(v), 160); });
          return b;
        }));
      // aides à la lecture : un interrupteur pour toutes les cartes (pour ce cours seul s'il a son apparence)
      const aidsOn = () => S.lookOf(map.courseId).readingAids;
      const aids = h('button.list-item.choice.layout-aids', { type: 'button', role: 'switch', 'aria-checked': String(aidsOn()) },
        h('span.layout-ic', { html: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h7" stroke="oklch(.6 .12 25)"/><path d="M4 12h11" stroke="oklch(.6 .12 162)"/><path d="M4 17h8" stroke="oklch(.6 .12 300)"/><circle cx="19" cy="7" r="2.6" fill="currentColor" stroke="none"/></svg>' }),
        h('span.choice-l', h('b', 'Aides à la lecture'), h('span.choice-sub', 'Une teinte douce par branche principale et les numéros d’ordre de lecture (1, 2, 3…). Pour toutes les cartes.')),
        h('span.choice-check', R.icon('check', 20)));
      aids.addEventListener('click', () => {
        const L = S.lookTarget(map.courseId);
        if (L) L.readingAids = !aidsOn(); else S.data.settings.readingAids = !aidsOn();
        aids.setAttribute('aria-checked', String(aidsOn()));
        S.save(); render();
      });
      const autoOn = () => S.data.settings.autoOrganize !== false;
      const autoOrg = h('button.list-item.choice.layout-aids', { type: 'button', role: 'switch', 'aria-checked': String(autoOn()) },
        h('span.layout-ic', R.icon('sparkle', 24)),
        h('span.choice-l', h('b', 'Corriger l’organisation en rangeant'), h('span.choice-sub', 'Ranger applique les corrections établies par la carte (libellés, rattachements dits par les notes…), vérifiées et annulables. Les probables restent des propositions.')),
        h('span.choice-check', R.icon('check', 20)));
      autoOrg.addEventListener('click', () => {
        S.data.settings.autoOrganize = !autoOn();
        autoOrg.setAttribute('aria-checked', String(autoOn()));
        S.save();
      });
      // stabilisateur : redresse les liens vers des coudes propres, sans toucher aux nœuds
      const calmOut = h('output.calm-val');
      const calmLbl = (v) => v <= 0 ? 'Libre' : v >= 0.97 ? 'Coudes nets' : v < 0.4 ? 'Léger' : v < 0.75 ? 'Moyen' : 'Fort';
      const calmIn = h('input.slider', { type: 'range', min: '0', max: '1', step: '0.05', value: String(map.calm || 0), 'aria-label': 'Stabilisateur des liens' });
      const calmSync = () => { const v = +calmIn.value; calmOut.textContent = calmLbl(v); calmIn.style.setProperty('--p', (v * 100) + '%'); };
      calmSync();
      calmIn.addEventListener('input', () => {
        calmSync();
        mutate(() => { const v = Math.round(+calmIn.value * 100) / 100; if (v) map.calm = v; else delete map.calm; handMade(); }, { coalesce: 'calm', pane: false });
      });
      const calmRow = h('div.calm-row',
        h('span.layout-ic', { html: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18c4 0 4-12 9-12s5 12 9 12" opacity=".35"/><path d="M3 18h6V6h12"/></svg>' }),
        h('div.calm-body', h('div.calm-head', h('b', 'Stabilisateur des liens'), calmOut),
          h('span.choice-sub', 'Des courbes libres aux coudes nets. Les liens retouchés à la main gardent leur tracé.'), calmIn));
      const body = h('div', list, h('p.overline.layout-sep', 'Liens'), calmRow, h('p.overline.layout-sep', 'Affichage'), h('div.choice-list.form-choice.layout-choices', aids, autoOrg));
      ui.dialog({ title: 'Disposition', icon: 'tidy', body, cls: 'dialog-layout', onOpen: (_, close) => { closeFn = close; } });
    }
    R.actions.chooseLayout = chooseLayout;

    /** Titre d'un nœud, avec son fragment mis en relief (n.em) quand il y en a un */
    function titleInto(el, n) {
      const t = n.title || 'Sans titre';
      const i = n.em ? t.toLowerCase().indexOf(n.em.toLowerCase()) : -1;
      if (i < 0) { el.textContent = t; return; }
      U.clear(el);
      el.append(t.slice(0, i), h('mark.node-em', t.slice(i, i + n.em.length)), t.slice(i + n.em.length));
    }
    /* Organisation : le rangement relit aussi les relations (js/organize.js) et propose
       des liens libellés, des branches, des définitions décomposées. Rien n'est appliqué
       sans accord ; tout s'annule d'un geste. */
    // refus : gardés avec la carte (une correction refusée ne revient pas au rangement suivant)
    const declined = st.declined || (st.declined = new Set(map.organizeDeclined || []));
    function declineKeys(keys) {
      for (const k of keys) declined.add(k);
      map.organizeDeclined = [...declined].slice(-200);
      S.save();
    }
    function auditNow() {
      if (!R.organize || ro()) return { fixes: [], notes: [], stats: null };
      try {
        // les refus de la session sont connus du moteur : un élément refusé redevient disponible pour les autres corrections
        return R.organize.audit(map, { declined, course: map.courseId ? S.mapsOf(map.courseId) : null });
      } catch (e) { console.warn(e); return { fixes: [], notes: [], stats: null }; }
    }
    const suggestions = () => auditNow().fixes;
    function openOrganize() {
      if (guard()) return;
      flushEdit();
      const { fixes: list, notes, stats } = auditNow();
      const log = (map.organizeLog || []).slice(-8).reverse();
      if (!list.length && !notes.length && !log.length) { ui.snack('Organisation : rien à améliorer', { duration: 2000 }); return; }
      // sûr : coché ; probable : décoché, à vérifier ; signalé : à corriger à la main
      const on = new Set(list.filter((x) => x.certainty !== 'probable').map((x) => x.key));
      let okBtn = null, closeFn = null;
      const count = () => {
        if (!okBtn) return;
        okBtn.querySelector('.btn-label').textContent = on.size ? `Appliquer (${on.size})` : 'Appliquer';
        okBtn.disabled = !on.size;
      };
      const item = (x) => {
        const b = h('button.list-item.choice.org-item', { type: 'button', role: 'checkbox', 'aria-checked': String(on.has(x.key)), 'data-kind': x.kind },
          h('span.choice-l', h('b', x.title), x.detail ? h('span.choice-sub', x.detail) : null,
            x.preview && x.preview.length ? h('span.org-preview', x.preview.slice(0, 7).map((t) => h('span', t))) : null),
          h('span.choice-check', R.icon('check', 20)));
        b.addEventListener('click', () => {
          if (on.has(x.key)) on.delete(x.key); else on.add(x.key);
          b.setAttribute('aria-checked', String(on.has(x.key)));
          count();
        });
        return b;
      };
      const sure = list.filter((x) => x.certainty !== 'probable'), maybe = list.filter((x) => x.certainty === 'probable');
      const group = (title, sub, els) => els.length ? [h('p.overline.org-group', title), sub ? h('p.org-group-sub', sub) : null,
        h('div.choice-list.form-choice.org-list', { role: 'group', 'aria-label': title }, els)] : [];
      const noteEls = notes.map((x) => {
        const b = h('button.list-item.org-note', { type: 'button', 'data-kind': x.kind },
          h('span.choice-l', h('b', x.title), h('span.choice-sub', x.detail)), R.icon('target', 18));
        b.addEventListener('click', () => { closeFn && closeFn(false); setTimeout(() => { select(x.ids[0]); centerOn(x.ids[0]); }, 200); });
        return b;
      });
      const body = h('div.org-body',
        h('p.dialog-text', 'Des liens libellés se lisent comme des phrases et s’apprennent mieux qu’une liste. Rien n’est réécrit : seules les relations changent.'),
        stats ? h('p.org-stat', `Relations nommées : ${Math.round(stats.relationRate * 100)} % (visé : ${Math.round(R.organize.RULES.labelledTarget * 100)} %) · renvois : ${stats.links}/${R.organize.linkBudget(stats.nodes)}`) : null,
        ...group('Établi par la carte', null, sure.map(item)),
        ...group('Probable — à vérifier', 'Indice seulement (mots partagés) : cochez si le cours le dit.', maybe.map(item)),
        ...group('À corriger à la main', 'La carte ne permet pas de trancher sans inventer.', noteEls),
        ...group('Déjà appliqué au rangement', 'Établi par la carte, vérifié après coup ; Annuler juste après le rangement le refuse pour de bon.',
          log.map((x) => h('div.list-item.org-done', { 'data-kind': x.kind },
            h('span.choice-l', h('b', x.title), h('span.choice-sub', `${U.relTime(x.at)} · ${x.detail}`),
              x.preview && x.preview.length ? h('span.org-preview', x.preview.map((t) => h('span', t))) : null)))));
      ui.dialog({
        title: 'Améliorer l’organisation', icon: 'tidy', body, cls: 'dialog-layout dialog-org',
        actions: [{ label: 'Plus tard', value: false }, { label: on.size ? `Appliquer (${on.size})` : 'Appliquer', value: true, variant: 'filled', primary: true }],
        onOpen: (box, close) => { closeFn = close; okBtn = box.querySelector('.dialog-actions .btn:last-child'); count(); },
      }).then((ok) => {
        if (!ok) return;
        declineKeys(list.filter((x) => !on.has(x.key)).map((x) => x.key));
        const pick = list.filter((x) => on.has(x.key));
        if (!pick.length) return;
        const snap = snapshot();
        const before = new Set(R.organize.check(map));
        let n = 0;
        for (const x of pick) { try { x.apply(map); n++; } catch (e) { console.warn(e); } }
        S.normalizeGroups(map.edges);
        // contrôle après correction : toute violation NOUVELLE rend la carte telle qu'elle était
        const broken = R.organize.check(map).filter((v) => !before.has(v));
        if (broken.length) {
          console.warn('organisation annulée', broken);
          restoreSnap(snap);
          ui.snack('Organisation annulée : la carte serait devenue incohérente', { duration: 3500 });
          return;
        }
        st.undo.push(snap); st.redo = []; st.coalesce = null;
        S.touchMap(map, 'edit');
        render(); updateHistoryBtns();
        // la structure a changé : on range dans la foulée (une seule étape d'annulation)
        // disposition faite main : on n'y touche pas (« Ranger » reste au choix)
        if (!map.arranged && !map.keepPos) setTimeout(() => tidy(null, { quiet: true, noUndo: true }), 60);
        ui.snack(n > 1 ? `${n} améliorations appliquées` : 'Amélioration appliquée', { action: 'Annuler', onAction: undo, duration: 4000 });
      });
    }
    R.actions.organize = openOrganize;
    /** Rangement : les corrections ÉTABLIES (sûres) sont appliquées d'elles-mêmes, une à une, chacune
        vérifiée (intégrité, effet, texte conservé) puis tracée dans le journal de la carte. Les
        probables restent des propositions ; les doutes, des signalements. Rend le nombre appliqué. */
    function autoOrganize() {
      if (!R.organize || ro() || S.data.settings.autoOrganize === false) return { done: [], undone: [] };
      let res = { done: [], undone: [] };
      try {
        const sure = auditNow().fixes.filter((x) => x.certainty === 'sure');
        if (!sure.length) return res;
        res = R.organize.applyVerified(map, sure);
      } catch (e) { console.warn(e); return res; }
      if (res.undone.length) console.warn('organisation : corrections défaites', res.undone.map((x) => x.fix.key + ' — ' + x.why));
      if (res.done.length) {
        const at = Date.now();
        map.organizeLog = [...(map.organizeLog || []), ...res.done.map((f) => R.organize.logEntry(f, at))].slice(-60);
      }
      return res;
    }
    let lastHint = '';
    function hintOrganize() {
      const { fixes, notes } = auditNow();
      const list = fixes.filter((x) => x.certainty !== 'probable');
      const sig = list.map((x) => x.key).concat(notes.map((x) => x.key)).join('|');
      const n = list.length;
      if (sig === lastHint) return; // pas de rappel identique à chaque rangement
      lastHint = sig;
      if (n) ui.snack(n > 1 ? `Organisation : ${n} améliorations possibles` : 'Organisation : 1 amélioration possible', { action: 'Voir', onAction: openOrganize, duration: 5000 });
      else if (notes.length) ui.snack(notes.length > 1 ? `Organisation : ${notes.length} points à vérifier` : 'Organisation : 1 point à vérifier', { action: 'Voir', onAction: openOrganize, duration: 5000 });
    }

    /** Ranger : pose à pose, trajectoires en arc. mode : disposition choisie (sinon celle de
        l'utilisateur, sinon automatique — le moteur compare droite, centrée et pyramide). */
    let tidyStop = null;
    function viewportSize() { const r = canvas.getBoundingClientRect(); return { w: r.width || innerWidth, h: r.height || innerHeight }; }
    function tidy(mode, opts = {}) {
      const userTidy = !opts.quiet; // l'application des suggestions range sans relancer l'analyse
      if (typeof mode !== 'string') mode = null; // appelé depuis un bouton : l'argument est l'élément
      if (guard()) return;
      flushEdit();
      measure();
      // corrections établies d'abord (la structure change la disposition), dans la même étape d'annulation
      let auto = null;
      if (userTidy) {
        const snap = snapshot();
        auto = autoOrganize();
        if (auto.done.length) {
          st.undo.push(snap); st.redo = []; st.coalesce = null;
          st.autoSnap = { snap, keys: auto.done.map((f) => f.key) };
          opts = { ...opts, noUndo: true };
          S.touchMap(map, 'edit');
          render(); measure(); updateHistoryBtns();
        } else auto = null;
      }
      const announce = () => {
        if (!auto) return false;
        const n = auto.done.length;
        ui.snack(`Rangé · ${n > 1 ? n + ' corrections d’organisation appliquées' : '1 correction d’organisation appliquée'}`, { action: 'Voir', onAction: openOrganize, duration: 5000 });
        return true;
      };
      cancelCheck();
      const pick = mode || R.layout.pickOf(map);
      const res = R.layout.arrange(map, sizeFn, { mode: pick, viewport: viewportSize() });
      const target = res.pos;
      const modeChanged = res.mode !== (map.layout || 'organic');
      const from = {};
      for (const n of map.nodes) from[n.id] = { x: n.x, y: n.y };
      const moved = map.nodes.some((n) => target[n.id] && (Math.abs(target[n.id].x - n.x) > 1 || Math.abs(target[n.id].y - n.y) > 1));
      const pickChanged = pick !== R.layout.pickOf(map);
      if (!moved && !modeChanged && !pickChanged) { fit(); if (userTidy && !announce()) setTimeout(hintOrganize, 500); selfCheck(true).then((d) => { if (d) fit(true); }); return; }
      if (!opts.noUndo) { st.undo.push(snapshot()); st.redo = []; st.coalesce = null; }
      // on fixe la disposition avant l'animation (rien ne bouge en route)
      map.layout = res.mode;
      map.layoutVer = R.layout.ENGINE;
      delete map.relaid;
      delete map.arranged; // rangement automatique choisi : la carte suit de nouveau le moteur
      if (pick === R.layout.defaultPick(map)) delete map.layoutPick; else map.layoutPick = pick;
      if (!moved) { S.touchMap(map, 'edit'); render(); fit(); announce(); selfCheck(true).then((d) => { if (d) fit(true); }); return; }
      if (tidyStop) tidyStop();
      /* Overlapping action : chaque niveau de profondeur démarre 24 ms après son
         parent (plafond 120 ms). Arcs : x et y suivent des courbes différentes. */
      const depth = {};
      for (const n of map.nodes) depth[n.id] = Math.min(5, S.ancestors(map, n.id).length);
      const D = 440, LAG = 24, TOTAL = D + 5 * LAG;
      tidyStop = motion.tween({
        duration: TOTAL, ease: (p) => p,
        onUpdate: (p) => {
          const t = p * TOTAL;
          for (const n of map.nodes) {
            const tg = target[n.id];
            if (!tg) continue;
            const q = U.clamp((t - depth[n.id] * LAG) / D, 0, 1);
            const ex = motion.ease.out(q), ey = motion.ease.inOut(q);
            n.x = from[n.id].x + (tg.x - from[n.id].x) * ex;
            n.y = from[n.id].y + (tg.y - from[n.id].y) * ey;
            const el = st.els.get(n.id);
            if (el) el.style.transform = `translate(${n.x}px, ${n.y}px)`;
          }
          st.fastEdges = true; renderEdges(); st.fastEdges = false;
          positionCtx();
        },
        onDone: () => {
          for (const n of map.nodes) if (target[n.id]) { n.x = target[n.id].x; n.y = target[n.id].y; }
          tidyStop = null;
          S.touchMap(map, 'edit');
          render();
          updateHistoryBtns();
          fit(true);
          if (userTidy && !announce()) setTimeout(hintOrganize, 700);
          // le rendu réel est vérifié : libellés décalés, traits qui traversent → on corrige seul
          selfCheck(true).then((d) => { if (d) fit(true); });
        },
      });
    }

    /* ------------------------------------------------------------------ */
    /* Édition du titre en place                                          */
    /* ------------------------------------------------------------------ */
    function startEdit(id, isNew = false) {
      if (guard()) return;
      if (st.masked || st.steps) return;
      flushEdit();
      const n = S.node(map, id);
      const el = st.els.get(id);
      if (!n || !el) return;
      st.editing = id;
      el.classList.add('editing');
      const hl = el.querySelector('.hl');
      hl.textContent = n.title;
      try { hl.contentEditable = 'plaintext-only'; } catch (e) { hl.contentEditable = 'true'; }
      if (hl.contentEditable !== 'plaintext-only') hl.contentEditable = 'true';
      hl.spellcheck = true;
      hl.dataset.placeholder = isNew ? placeholderFor(n) : 'Sans titre';
      hl.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(hl);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      if (U.isCompact()) centerOn(id, { minK: 1 });
      positionCtx();
      const original = n.title;
      const onInput = () => {
        el.dataset.sized = '';
        st.sizes.delete(id);
        measure();
        renderEdges();
        positionCtx();
      };
      const finish = (commit) => {
        if (st.editing !== id) return;
        st.editing = null;
        hl.removeEventListener('keydown', onKey);
        hl.removeEventListener('input', onInput);
        hl.removeEventListener('blur', onBlur);
        hl.contentEditable = 'false';
        el.classList.remove('editing');
        const text = hl.textContent.replace(/\s+/g, ' ').trim();
        if (!commit && isNew && !original) { deleteSilently(id); renderPane(true); return; }
        if (commit && text !== original) {
          mutate(() => { n.title = text; if (n.em && !text.toLowerCase().includes(n.em.toLowerCase())) delete n.em; });
        } else {
          hl.textContent = original || 'Sans titre';
          el._sig = null;
          render();
        }
        renderPane(true);
      };
      const onKey = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); canvas.focus({ preventScroll: true }); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(isNew && hl.textContent.trim() ? true : false); canvas.focus({ preventScroll: true }); }
        else if (e.key === 'Tab') { e.preventDefault(); finish(true); if (e.shiftKey) { const p = S.parentOf(map, id); if (p) addSibling(p.id); } else addChild(id); }
      };
      const onBlur = () => setTimeout(() => finish(true), 0);
      hl.addEventListener('keydown', onKey);
      hl.addEventListener('input', onInput);
      hl.addEventListener('blur', onBlur);
      ed._finishEdit = finish;
    }
    function flushEdit() { if (st.editing && ed._finishEdit) ed._finishEdit(true); }
    function deleteSilently(id) {
      // nœud créé puis abandonné (Échap) : on annule purement sa création
      const parent = S.parentOf(map, id);
      const top = st.undo[st.undo.length - 1];
      if (top && !top.includes('"' + id + '"')) {
        restoreSnap(st.undo.pop());
        if (parent && S.node(map, parent.id)) select(parent.id);
        return;
      }
      map.nodes = map.nodes.filter((n) => n.id !== id);
      map.edges = map.edges.filter((e) => e.from !== id && e.to !== id);
      S.normalizeGroups(map.edges);
      st.sel.delete(id);
      if (st.primary === id) st.primary = null;
      S.touchMap(map, 'edit');
      if (parent) select(parent.id); else render();
    }
    function placeholderFor(n) {
      return {
        notion: 'Notion…', definition: 'Définition…', juris: 'Cass. civ. …', texte: 'Art. …', idee: 'Idée…',
        chapitre: 'Titre du chapitre…', lecon: 'Titre de la leçon…', section: 'Titre de la section…', soussection: 'Titre de la sous-section…', paragraphe: 'Titre du paragraphe…',
        doctrine: 'Auteur, position…', retenir: 'À retenir…', methode: 'Méthode…',
        citation: '« … »', personne: 'Nom…', date: '1789…', chiffre: '42 %…', formule: 'E = mc²…',
        etape: 'Étape…', conseil: 'Conseil…', exercice: 'Exercice…', etude: 'Auteur, année — objet…',
      }[n.type];
    }

    /* ------------------------------------------------------------------ */
    /* Barre contextuelle (flottante ≥ 600 px)                            */
    /* ------------------------------------------------------------------ */
    function ctxItems() {
      const n = primaryNode();
      if (st.selEdge) return ro() ? null : edgeItems();
      if (!n) return null;
      if (ro()) return roItems(n);
      if (st.sel.size > 1) {
        return [
          { label: `${st.sel.size} sélectionnés`, text: true },
          { icon: 'join', label: 'Faire converger', act: (b) => convergeMenu(b), tip: 'Plusieurs éléments → un seul résultat (ET / OU)' },
          { icon: 'type', label: 'Type', act: (b) => typeMenu(b, [...st.sel]) },
          { icon: 'palette', label: 'Apparence', act: (b) => styleSheet([...st.sel], b), tip: 'Couleur, forme, police' },
          { icon: 'tidy', label: 'Ranger', act: tidy },
          { icon: 'trash', label: 'Supprimer', act: () => deleteNodes(st.sel), danger: true },
        ];
      }
      const kids = S.childrenOf(map, n.id).length;
      return [
        { chip: true, label: S.TYPES[n.type].label, act: (b) => typeMenu(b, [n.id]), tip: 'Type du nœud (1–9, Alt 1–5 : structure)' },
        { icon: 'child', label: 'Enfant', act: () => addChild(n.id), tip: 'Décomposer', kbd: 'Tab' },
        { icon: 'note', label: 'Note', act: () => openPane(true), tip: 'Écrire la note', kbd: 'Espace', on: !!n.note.trim() },
        { icon: 'link', label: 'Relier', act: () => startLinking(n.id), tip: 'Relier à un ou plusieurs nœuds', kbd: 'L' },
        S.isStruct(n.type)
          ? (S.branchStats(map, n.id).reviewable ? { icon: 'cards', label: 'Réviser', act: () => reviewBranch(n), tip: `Réviser ${STRUCT_THIS[n.type]}` } : null)
          : { icon: 'logic', label: n.logic ? (n.logic === 'et' ? 'ET' : 'OU') : 'ET/OU', act: (b) => logicMenu(b, n), tip: 'Conditions cumulatives ou alternatives', on: !!n.logic },
        kids ? { icon: n.collapsed ? 'expand' : 'collapse', label: n.collapsed ? 'Déplier' : 'Replier', act: () => toggleCollapse(n.id), tip: n.collapsed ? 'Déplier la branche' : 'Replier la branche', kbd: '.' } : null,
        { icon: 'palette', label: 'Apparence', act: (b) => styleSheet([n.id], b), tip: 'Couleur, forme, police', kbd: 'A' },
        { icon: 'more', label: 'Plus', act: (b) => nodeMenu(b, n) },
      ].filter(Boolean);
    }
    /** Lecture seule : lire, réviser, replier, centrer — rien qui modifie la carte */
    function roItems(n) {
      if (st.sel.size > 1) return [{ label: `${st.sel.size} sélectionnés`, text: true }];
      const kids = S.childrenOf(map, n.id).length;
      return [
        { icon: 'note', label: 'Note', act: () => openPane(false), tip: 'Lire la note', kbd: 'Espace', on: !!n.note.trim() },
        S.isStruct(n.type) && S.branchStats(map, n.id).reviewable ? { icon: 'cards', label: 'Réviser', act: () => reviewBranch(n), tip: `Réviser ${STRUCT_THIS[n.type]}` } : null,
        kids ? { icon: n.collapsed ? 'expand' : 'collapse', label: n.collapsed ? 'Déplier' : 'Replier', act: () => toggleCollapse(n.id), tip: n.collapsed ? 'Déplier la branche' : 'Replier la branche', kbd: '.' } : null,
        { icon: 'target', label: 'Centrer', act: () => centerOn(n.id), tip: 'Centrer sur ce nœud' },
        { icon: 'more', label: 'Plus', act: (b) => nodeMenu(b, n) },
      ].filter(Boolean);
    }
    function edgeItems() {
      const e = map.edges.find((x) => x.id === st.selEdge);
      if (!e) return null;
      const id = e.id;
      // la barre est mise en cache : chaque action retrouve le lien courant (annuler remplace les objets)
      const cur = () => map.edges.find((x) => x.id === id);
      const run = (fn) => (b) => { const x = cur(); if (x) fn(x, b); };
      const grp = S.groupOf(map, e);
      const menu = edgeMenuItems(e);
      const jn = S.joinOf(map, e);
      if (jn.length) return [
        { chip: true, label: e.label || 'Libellé', act: run((x, b) => edgeSheet(x, b)), tip: `Libellé libre de la jonction (${jn.length} branches)`, v: `${e.join}|${jn.length}` },
        { icon: 'logic', label: e.op ? opName(e.op) : 'ET / OU', act: run((x, b) => ui.menu(b, joinMenuItems(x, b))), tip: 'ET, OU ou sans ; point de fusion', v: `${e.op || ''}|${e.jxy ? 1 : 0}` },
        { icon: 'palette', label: 'Apparence', act: run((x, b) => edgeSheet(x, b)), tip: 'Couleur, trait, flèche de toute la jonction' },
        { icon: 'link', label: 'Détacher', act: run((x) => detachJoinBranch(x)), tip: 'Détacher cette branche de la jonction' },
        { icon: 'swap', label: 'Séparer', act: run((x) => unjoin(x)), tip: 'Séparer la jonction en liens simples' },
        { icon: 'trash', label: 'Supprimer', act: run((x) => deleteEdge(x.id)), danger: true, kbd: 'Suppr', tip: 'Supprimer cette branche' },
      ];
      return [
        { chip: true, label: e.label || 'Libellé', act: run((x, b) => edgeSheet(x, b)), tip: grp.length ? `Libellé commun aux ${grp.length} branches` : 'Libellé du lien', v: `${e.group || ''}|${grp.length}` },
        { icon: 'palette', label: 'Apparence', act: run((x, b) => edgeSheet(x, b)), tip: 'Couleur, trait, flèche, ancres et tracé' },
        { icon: 'fork', label: 'Branche', act: run((x) => startLinking(x.from, { extend: x.id })), tip: grp.length ? 'Ajouter une branche à la fourche' : 'Ajouter une branche (même libellé)' },
        { icon: 'swap', label: e.kind === 'tree' ? 'Hiérarchie' : 'Renvoi', act: run((x) => toggleEdgeKind(x)), tip: e.kind === 'tree' ? 'Transformer en renvoi (pointillé)' : 'Transformer en lien hiérarchique' },
        menu.length ? { icon: 'more', label: 'Plus', act: run((x, b) => ui.menu(b, edgeMenuItems(x))), v: menu.map((m) => m.label).join('/') } : null,
        { icon: 'trash', label: 'Supprimer', act: run((x) => deleteEdge(x.id)), danger: true, kbd: 'Suppr', tip: grp.length ? 'Supprimer cette branche' : 'Supprimer le lien' },
      ].filter(Boolean);
    }
    /** Options secondaires d'un lien (divulgation progressive) */
    function edgeMenuItems(e) {
      const grp = S.groupOf(map, e);
      const src = S.node(map, e.from);
      const siblings = map.edges.filter((x) => x.from === e.from && x.kind === e.kind && x.id !== e.id && (!e.group || x.group !== e.group));
      const items = [];
      if (siblings.length) items.push({ label: `Regrouper les liens de « ${(src && src.title) || 'Sans titre'} »`, icon: 'fork', onClick: () => regroup(e) });
      const incoming = new Set(map.edges.filter((x) => x.to === e.to).map((x) => x.from));
      if (incoming.size >= 2 && !e.join) items.push({ label: `Faire converger ici (${incoming.size} liens)`, icon: 'join', onClick: () => joinIncoming(e) });
      if (grp.length) {
        items.push({ label: 'Détacher cette branche', icon: 'link', onClick: () => detachBranch(e) });
        items.push({ label: 'Séparer la fourche', icon: 'swap', onClick: () => ungroup(e) });
        items.push({ divider: true });
        items.push({ label: `Supprimer toute la fourche (${grp.length})`, icon: 'trash', danger: true, onClick: () => deleteFork(e) });
      }
      return items;
    }
    function buildBar(host, items, { labels = false } = {}) {
      U.clear(host);
      for (const it of items) {
        if (it.text) { host.appendChild(h('span.ctx-text', it.label)); continue; }
        let b;
        if (it.chip) {
          b = h('button.chip.chip-assist', { type: 'button', 'data-tip': it.tip }, h('span', it.label), R.icon('chevronDown', 16));
        } else {
          b = h('button.ctx-btn', { type: 'button', 'aria-label': it.label, 'data-tip': labels ? null : (it.tip || it.label), 'data-kbd': labels ? null : it.kbd, class: (it.danger ? 'danger ' : '') + (it.on ? 'on' : '') },
            R.icon(it.icon, 20), labels ? h('span.ctx-l', it.label) : null);
        }
        if (it.act) b.addEventListener('click', (e) => {
          e.stopPropagation();
          it.act(b);
          // rend la main au canvas pour enchaîner au clavier (Tab, Entrée…)
          setTimeout(() => { if (document.activeElement === b || document.activeElement === document.body) canvas.focus({ preventScroll: true }); }, 0);
        });
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        host.appendChild(b);
      }
    }
    let ctxKey = '';
    function positionCtx() {
      if (U.isCompact() || st.mode !== 'map' || st.masked || st.steps || st.linking || gesture?.moved || st.editing) { ctxBar.classList.remove('in'); return; }
      const items = ctxItems();
      if (!items) { ctxBar.classList.remove('in'); ctxKey = ''; return; }
      const key = JSON.stringify([st.selEdge, items.map((i) => [i.label, i.on, i.icon, i.v, i.tip])]);
      if (key !== ctxKey) { buildBar(ctxBar, items); ctxKey = key; }
      let ax, ay, ah;
      if (st.selEdge) {
        const rec = st.edgeEls.get(st.selEdge);
        if (!rec || !rec.mid) { ctxBar.classList.remove('in'); return; }
        ax = rec.mid[0]; ay = rec.mid[1]; ah = 0;
      } else {
        const b = bbox(st.sel);
        if (!b) { ctxBar.classList.remove('in'); return; }
        ax = (b.x0 + b.x1) / 2; ay = b.y0; ah = b.y1 - b.y0;
      }
      const k = st.view.k;
      const sx = ax * k + st.view.x, sy = ay * k + st.view.y;
      const cw = ctxBar.offsetWidth || 320, chh = ctxBar.offsetHeight || 48;
      const r = visibleRect();
      let top = sy - chh - 14;
      if (top < 8) top = sy + ah * k + 14 + (st.selEdge ? 10 : 0);
      const left = U.clamp(sx - cw / 2, 8, r.w - cw - 8);
      ctxBar.style.transform = `translate(${left}px, ${top}px)`;
      ctxBar.classList.add('in');
    }

    /* ------------------------------------------------------------------ */
    /* Fiche « Apparence » : couleur (ce nœud / tout le type), forme,      */
    /* police, corps, gras, préfixe — chaque geste se voit sur la carte.   */
    /* ------------------------------------------------------------------ */
    const hueCss = (k, l = 0.62) => { const c = S.HUES[k]; return c ? `oklch(${l} ${c.c} ${c.h})` : 'transparent'; };
    function styleSheet(ids, origin) {
      if (guard()) return;
      ids = ids.filter((id) => S.node(map, id));
      if (!ids.length) return;
      const nodes = () => ids.map((id) => S.node(map, id)).filter(Boolean);
      const first = () => nodes()[0];
      const key = ids.join(',');
      // un geste continu (curseur) = un seul pas d'annulation
      const set = (field, fn, live) => mutate(() => { for (const n of nodes()) fn(n); }, { coalesce: live ? `sty:${field}:${key}` : null, pane: false });
      let scope = 'node';
      const box = h('div.sty');

      const sec = (label, ...kids) => h('section.sty-sec', h('h3.sty-label', label), ...kids);
      /** Curseur avec « Auto » sous le minimum utile : valeur 0/absente = réglage par défaut */
      function slider({ label, min, max, step, value, auto, fmt, onInput }) {
        const out = h('output.sty-val');
        const inp = h('input.slider', { type: 'range', min: String(auto), max: String(max), step: String(step), value: String(value == null ? auto : value), 'aria-label': label });
        const sync = () => {
          const v = +inp.value;
          out.textContent = v <= auto ? 'Auto' : fmt(v);
          inp.style.setProperty('--p', ((v - auto) / (max - auto) * 100) + '%');
        };
        sync();
        inp.addEventListener('input', () => { sync(); const v = +inp.value; onInput(v <= auto ? null : Math.max(min, v)); });
        return h('div.sty-slide', h('div.sty-slide-h', h('span', label), out), inp);
      }
      const switchRow = (label, sub, on, onToggle) => {
        const b = h('button.list-item.choice.sty-switch', { type: 'button', role: 'switch', 'aria-checked': String(on) },
          h('span.choice-l', h('b', label), sub ? h('span.choice-sub', sub) : null), h('span.m3-switch', { 'aria-hidden': 'true' }, h('i')));
        b.addEventListener('click', () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(v)); onToggle(v); });
        return b;
      };

      function paint() {
        const n = first();
        if (!n) return;
        const sty = S.styleOf(n, map);
        const T = S.TYPES[n.type];
        const types = [...new Set(nodes().map((x) => x.type))];
        U.clear(box);

        // type : la silhouette suit l'apparence (Notion, Idée, Référence)
        const sw0 = R.colors.swatch(n.type);
        const dot = sty.color && S.HUES[sty.color] ? hueCss(sty.color) : sw0 ? sw0.line || sw0.bg : 'var(--on-surface-variant)';
        const typeChip = h('button.chip.type-chip', { type: 'button', 'aria-label': 'Type — changer' },
          h('span.type-dot', { style: { background: dot } }), h('span', types.length > 1 ? 'Types mêlés' : T.label), R.icon('chevronDown', 18));
        typeChip.addEventListener('click', () => typeMenu(typeChip, ids));
        const lookL = S.LOOKS[sty.look];
        box.appendChild(h('div.sty-head', typeChip,
          types.length === 1 && lookL !== T.label ? h('span.sty-look', 'Silhouette « ' + lookL + ' »') : null));

        // couleur + portée
        const scopeSeg = h('div.segmented.seg-xs.sty-scope', { role: 'radiogroup', 'aria-label': 'Portée de la couleur' },
          [['node', ids.length > 1 ? 'Ces nœuds' : 'Ce nœud'], ['type', types.length > 1 ? 'Tous ces types' : `Tous les « ${T.label} »`]].map(([v, l]) => {
            const b = h('button.seg-btn', { type: 'button', role: 'radio', 'aria-checked': String(scope === v) }, l);
            b.addEventListener('click', () => { scope = v; paint(); });
            return b;
          }));
        ui.segIndicator(scopeSeg, 'sty-scope');
        const cur = scope === 'node' ? (n.color || null) : ((map.typeColors || {})[n.type] || null);
        const pick = (k) => {
          if (scope === 'node') set('color', (x) => { if (k) x.color = k; else delete x.color; });
          else mutate(() => {
            const tc = { ...(map.typeColors || {}) };
            for (const t of types) { if (k) tc[t] = k; else delete tc[t]; }
            if (Object.keys(tc).length) map.typeColors = tc; else delete map.typeColors;
            // « tous les <type> » : la couleur posée nœud par nœud cède la place
            for (const x of map.nodes) if (types.includes(x.type)) delete x.color;
          }, { pane: false });
          paint();
        };
        const sw = h('div.sty-swatches', { role: 'radiogroup', 'aria-label': 'Couleur' },
          h('button.sty-sw.sty-sw-none', { type: 'button', role: 'radio', 'aria-checked': String(!cur), 'aria-label': 'Couleur par défaut', 'data-tip': 'Par défaut', onclick: () => pick(null) }, R.icon('close', 16)),
          Object.entries(S.HUES).map(([k, c]) => h('button.sty-sw', { type: 'button', role: 'radio', 'aria-checked': String(cur === k), 'aria-label': c.label, 'data-tip': c.label, style: { background: hueCss(k) }, onclick: () => pick(k) })));
        box.appendChild(sec('Couleur', scopeSeg, sw,
          scope === 'type' ? h('p.sty-help', 'S’applique aux nœuds de ce type sur cette carte, et retire leurs couleurs posées une à une.') : null));

        // forme : largeur, hauteur, arrondi (Auto = taille calculée sur le texte)
        box.appendChild(sec('Forme',
          slider({ label: 'Largeur', min: S.SIZE.w[0], max: S.SIZE.w[1], step: 10, auto: 70, value: n.w, fmt: (v) => v + ' px',
            onInput: (v) => set('w', (x) => { if (v) x.w = v; else delete x.w; }, true) }),
          slider({ label: 'Hauteur', min: S.SIZE.h[0], max: S.SIZE.h[1], step: 10, auto: 30, value: n.h, fmt: (v) => v + ' px',
            onInput: (v) => set('h', (x) => { if (v) x.h = v; else delete x.h; }, true) }),
          slider({ label: 'Arrondi', min: S.SIZE.r[0], max: S.SIZE.r[1], step: 1, auto: -1, value: Number.isFinite(n.r) ? n.r : null, fmt: (v) => v + ' px',
            onInput: (v) => set('r', (x) => { if (v != null) x.r = v; else delete x.r; }, true) })));

        // police : champ qui se déplie, chaque police écrite dans sa graphie avec le titre du nœud en aperçu
        const lv = S.typoOf(sty.level);
        const fonts = ui.fontPicker({ value: n.font || null, def: lv.font, key: 'node-font',
          sample: (n.title || '').trim().slice(0, 60) || S.TYPES[n.type].label,
          onPick: (k) => set('font', (x) => { if (k) x.font = k; else delete x.font; }) });
        box.appendChild(sec('Texte', fonts,
          slider({ label: 'Taille', min: S.SIZE.fs[0], max: S.SIZE.fs[1], step: 1, auto: 9, value: n.fs, fmt: (v) => v + ' px',
            onInput: (v) => set('fs', (x) => { if (v) x.fs = v; else delete x.fs; }, true) }),
          switchRow('Gras', null, sty.bold, (v) => set('bold', (x) => { x.bold = v; })),
          nodes().every((x) => S.isStruct(x.type))
            ? switchRow('Préfixe numéroté', `« ${S.prefixOf(map, n)} » devant le titre`, sty.prefix, (v) => set('pre', (x) => { x.pre = v; }))
            : null));

        const reset = ui.btn('Tout réinitialiser', { icon: 'undo', variant: 'text', onClick: () => {
          set('reset', (x) => { for (const f of ['color', 'w', 'h', 'r', 'font', 'fs', 'bold', 'pre']) delete x[f]; });
          paint();
        } });
        box.appendChild(h('div.sty-foot', reset));
      }
      paint();
      // st.styleSheet : redessine la fiche quand le type change depuis son menu (préfixe, apparence)
      ui.dialog({ title: ids.length > 1 ? `Apparence · ${ids.length} nœuds` : 'Apparence', body: box, cls: 'dialog-style', origin, autoFocus: false, sheet: true,
        actions: [{ label: 'Terminé', value: true, variant: 'filled', primary: true }],
        onOpen: (dlg) => {
          st.styleSheet = paint;
          // la fiche couvre une partie du canevas : on recadre le nœud dans ce qui reste visible (aperçu en direct)
          setTimeout(() => {
            const n = first(); if (!n || !dlg.isConnected) return;
            const cr = canvas.getBoundingClientRect(), br = dlg.getBoundingClientRect(), s = size(n), k = st.view.k;
            const free = U.isCompact() ? { x: 0, y: 0, w: cr.width, h: Math.max(120, br.top - cr.top) } : { x: 0, y: 0, w: Math.max(200, br.left - cr.left), h: cr.height };
            const sx = n.x * k + st.view.x, sy = n.y * k + st.view.y, m = 32;
            if (sx >= free.x + m && sy >= free.y + m && sx + s.w * k <= free.x + free.w - m && sy + s.h * k <= free.y + free.h - m) return;
            animateView({ k, x: free.x + free.w / 2 - (n.x + s.w / 2) * k, y: free.y + free.h / 2 - (n.y + s.h / 2) * k });
          }, 120);
        } }).then(() => { st.styleSheet = null; });
    }

    function typeMenu(anchor, ids) {
      const cur = S.node(map, ids[0])?.type;
      const hint = (t) => {
        const i = S.TYPE_ORDER.indexOf(t);
        if (i >= 0 && i < 9) return String(i + 1);
        const j = S.STRUCT_ORDER.indexOf(t);
        return j >= 0 && !U.isCompact() ? 'Alt ' + (j + 1) : null;
      };
      const items = [];
      for (const g of S.TYPE_GROUPS) {
        items.push({ header: g.label });
        for (const t of g.types) items.push({ label: S.TYPES[t].label, checked: t === cur, hint: hint(t), swatch: R.colors.swatch(t), onClick: () => setType(ids, t) });
      }
      ui.menu(anchor, items, { align: 'start', focusChecked: true });
    }
    function logicMenu(anchor, n) {
      ui.menu(anchor, [
        { header: 'Les éléments rattachés sont…' },
        { label: 'Sans précision', checked: !n.logic, onClick: () => setLogic(n.id, null) },
        { label: 'Cumulatifs (ET)', checked: n.logic === 'et', onClick: () => setLogic(n.id, 'et') },
        { label: 'Alternatifs (OU)', checked: n.logic === 'ou', onClick: () => setLogic(n.id, 'ou') },
      ], { align: 'start' });
    }
    /** Sélection multiple au toucher : chaque toucher ajoute ou retire un élément ; toucher le vide termine */
    function startMulti(id) {
      st.multi = true;
      if (!st.sel.has(id)) select(id);
      ui.snack('Touchez d’autres éléments pour les ajouter — puis « Converger »');
    }
    function nodeMenu(anchor, n) {
      const kids = S.childrenOf(map, n.id).length;
      if (ro()) {
        ui.menu(anchor, [
          { label: 'Lire la note', icon: 'note', onClick: () => openPane(false) },
          { label: 'Centrer', icon: 'target', onClick: () => centerOn(n.id) },
          ...structMenuItems(n),
          kids ? { label: n.collapsed ? 'Déplier' : 'Replier', icon: n.collapsed ? 'expand' : 'collapse', onClick: () => toggleCollapse(n.id) } : null,
          { label: 'Réviser cette carte', icon: 'cards', onClick: () => R.app.go('#/reviser/carte/' + map.id) },
          { divider: true },
          { label: 'Autoriser les modifications', icon: 'lockOpen', onClick: () => S.setReadOnly(map.id, false) },
        ].filter(Boolean));
        return;
      }
      ui.menu(anchor, [
        { label: 'Renommer', icon: 'edit', hint: 'F2', onClick: () => startEdit(n.id) },
        { label: 'Ajouter un frère', icon: 'sibling', hint: 'Entrée', onClick: () => addSibling(n.id) },
        { label: 'Apparence…', icon: 'palette', hint: 'A', onClick: () => styleSheet([n.id]) },
        { label: 'Sélectionner plusieurs', icon: 'check', onClick: () => startMulti(n.id) },
        { label: 'Dupliquer la branche', icon: 'copy', onClick: () => duplicateBranch(n.id) },
        { label: 'Centrer', icon: 'target', onClick: () => centerOn(n.id) },
        ...structMenuItems(n),
        { label: 'Réviser cette carte', icon: 'cards', onClick: () => R.app.go('#/reviser/carte/' + map.id) },
        { divider: true },
        { label: kids ? 'Supprimer la branche' : 'Supprimer', icon: 'trash', danger: true, hint: 'Suppr', onClick: () => deleteNodes([n.id]) },
      ]);
    }
    /** Libellés personnels déjà utilisés dans toutes les cartes, du plus fréquent au moins fréquent */
    function customLabels() {
      const count = new Map();
      for (const m of S.data.maps) for (const x of m.edges) {
        const l = (x.label || '').trim();
        if (l && !EDGE_PRESETS.includes(l)) count.set(l, (count.get(l) || 0) + 1);
      }
      return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([l]) => l);
    }
    /** Fiche du lien : libellé (80 car.), apparence, ancres, tracé — aperçu en direct, Annuler restaure, Valider = un seul pas */
    function edgeSheet(e, origin) {
      if (guard() || !e) return;
      const id = e.id;
      const cur = () => map.edges.find((x) => x.id === id);
      const before = snapshot(), traceBefore = traceSig();
      const grp = S.groupOf(map, e);
      // jonction : libellé, ET / OU et apparence valent pour toutes les branches (et le tronc)
      const jn0 = S.joinOf(map, e);
      let scope = jn0.length ? 'join' : grp.length ? 'fork' : 'edge';
      const targets = () => {
        const x = cur(); if (!x) return [];
        if (scope === 'join') { const j = S.joinOf(map, x); return j.length ? j : [x]; }
        const g = S.groupOf(map, x); return scope === 'fork' && g.length ? g : [x];
      };
      // aperçu : on modifie la carte sans pas d'annulation ; Valider l'enregistre d'un bloc
      const live = (fn) => { if (!cur()) return; fn(); S.normalizeGroups(map.edges); render(); };
      const styleSet = (k, v) => live(() => {
        for (const x of targets()) {
          const sty = { ...(x.style || {}) };
          if (v == null) delete sty[k]; else sty[k] = v;
          if (Object.keys(sty).length) x.style = sty; else delete x.style;
        }
      });
      const box = h('div.sty.es');
      const sec = (label, ...kids) => h('section.sty-sec', h('h3.sty-label', label), ...kids);
      const seg = (label, opts, value, onPick, cls = '') => {
        const el = h('div.segmented.seg-xs.es-seg', { role: 'radiogroup', 'aria-label': label, class: cls },
          opts.map(([v, l, ic]) => {
            const b = h('button.seg-btn', { type: 'button', role: 'radio', 'aria-checked': String(value === v), 'aria-label': ic ? l : null, 'data-tip': ic ? l : null }, ic ? h('span.es-ic', { html: ic }) : l);
            b.addEventListener('click', () => { onPick(v); paint(); });
            return b;
          }));
        return el;
      };
      const title = (nid) => { const n = S.node(map, nid); return (n && (n.title || '').trim()) || 'Sans titre'; };
      // mini-tracés des options (forme, trait, flèche) : on choisit en voyant
      const svgI = (d, extra = '') => `<svg viewBox="0 0 32 16" width="32" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ${extra}><path d="${d}"/></svg>`;
      const SHAPES = [['auto', 'Auto'], ['curve', 'Courbe', svgI('M3 13C12 13 20 3 29 3')], ['straight', 'Droit', svgI('M3 13L29 3')], ['elbow', 'Coude', svgI('M3 13H16V3H29', 'stroke-linejoin="round"')]];
      const DASHES = [['solid', 'Plein', svgI('M3 8H29')], ['dash', 'Tirets', svgI('M3 8H29', 'stroke-dasharray="6 4"')], ['dot', 'Points', svgI('M3 8H29', 'stroke-dasharray="0.5 5"')]];
      const ARROWS = [['auto', 'Auto'], ['none', 'Aucune', svgI('M3 8H29')], ['end', 'Fin', svgI('M3 8H28M23 3L28 8L23 13', 'stroke-linejoin="round"')], ['both', 'Deux', svgI('M4 8H28M23 3L28 8L23 13M9 3L4 8L9 13', 'stroke-linejoin="round"')]];
      const SIDE_OPTS = [['auto', 'Auto'], ['t', 'Haut'], ['r', 'Droite'], ['b', 'Bas'], ['l', 'Gauche']];

      // libellé : champ contouré, compteur, puces (le libellé est commun à toute la fourche)
      const field = ui.fieldOutlined({ label: jn0.length ? `Libellé de la jonction · ${jn0.length} branches` : grp.length ? `Libellé commun · ${grp.length} branches` : 'Libellé du lien', value: e.label || '', icon: 'edit', maxlength: S.LABEL_MAX, placeholder: jn0.length ? 'Ex. conditions de validité, ensemble, à défaut…' : 'Ex. sauf si, à défaut, renvoie à…' });
      const count = h('span.es-count');
      const syncCount = () => { const n = field.input.value.length; count.textContent = `${n} / ${S.LABEL_MAX}`; count.classList.toggle('near', n >= S.LABEL_MAX - 10); };
      field.wrap.appendChild(h('div.es-support', h('span', 'Court et parlant : il se lit sur la carte et en révision.'), count));
      const setLabel = (l) => live(() => { const x = cur(); const m = S.joinOf(map, x).length ? S.joinOf(map, x) : S.groupOf(map, x); for (const y of (m.length ? m : [x])) y.label = l; });
      field.input.addEventListener('input', () => { syncCount(); setLabel(field.input.value.trim().slice(0, S.LABEL_MAX)); paintChips(); });
      syncCount();
      const chips = h('div.es-chips');
      const mineAtOpen = customLabels();
      function paintChips() {
        U.clear(chips);
        const v = field.input.value.trim();
        const chip = (l, mine) => {
          const b = h('button.chip.chip-filter', { type: 'button', 'aria-pressed': String(v === l), class: mine ? 'mine' : '' }, v === l ? R.icon('check', 16) : null, h('span', l));
          b.addEventListener('click', () => {
            field.input.value = v === l ? '' : l;
            field.input.dispatchEvent(new Event('input'));
          });
          return b;
        };
        const mine = mineAtOpen;
        if (mine.length) chips.appendChild(h('div.es-chiprow', h('span.es-chip-h', 'Mes libellés'), mine.map((l) => chip(l, true))));
        chips.appendChild(h('div.es-chiprow', h('span.es-chip-h', 'Suggestions'), EDGE_PRESETS.map((l) => chip(l))));
      }
      paintChips();
      const labelSec = sec('Libellé', field.wrap, chips);
      const look = h('div.es-look');

      function paint() {
        const x = cur();
        if (!x) return;
        const es = x.style || {};
        U.clear(look);
        const isJoin = scope === 'join' && S.joinOf(map, x).length;
        if (isJoin) {
          // ET / OU : facultatif (aucun par défaut) ; le libellé libre, s'il existe, se lit à sa place
          const opSeg = seg('Liaison', [['none', 'Sans'], ['et', 'ET'], ['ou', 'OU']], x.op || 'none', (v) => live(() => { for (const y of targets()) { if (v === 'none') delete y.op; else y.op = v; } }), 'es-op');
          look.appendChild(sec('Liaison', opSeg, h('p.sty-help', 'Facultatif. ET : toutes les branches sont requises ; OU : une seule suffit. Un libellé saisi plus haut s’affiche à la place.')));
        }
        // portée de l'apparence : cette branche ou toute la fourche
        if (!isJoin && S.groupOf(map, x).length) {
          const sc = seg('Portée', [['edge', 'Cette branche'], ['fork', 'Toute la fourche']], scope, (v) => { scope = v; }, 'sty-scope');
          look.appendChild(sc); ui.segIndicator(sc, 'es-scope');
        }
        const sw = h('div.sty-swatches', { role: 'radiogroup', 'aria-label': 'Couleur du lien' },
          h('button.sty-sw.sty-sw-none', { type: 'button', role: 'radio', 'aria-checked': String(!es.c), 'aria-label': 'Couleur par défaut', 'data-tip': 'Par défaut', onclick: () => { styleSet('c', null); paint(); } }, R.icon('close', 16)),
          Object.entries(S.HUES).map(([k, c]) => h('button.sty-sw', { type: 'button', role: 'radio', 'aria-checked': String(es.c === k), 'aria-label': c.label, 'data-tip': c.label, style: { background: hueCss(k) }, onclick: () => { styleSet('c', k); paint(); } })));
        look.appendChild(sec('Couleur', sw));
        const jArrows = ARROWS.filter(([v]) => v !== 'both');
        // épaisseur : 0 = Auto (épaisseur du thème)
        const out = h('output.sty-val');
        const inp = h('input.slider', { type: 'range', min: '0.5', max: '8', step: '0.5', value: String(es.w || 0.5), 'aria-label': 'Épaisseur' });
        const sync = () => { const v = +inp.value; out.textContent = v < 1 ? 'Auto' : v + ' px'; inp.style.setProperty('--p', ((v - 0.5) / 7.5 * 100) + '%'); };
        sync();
        inp.addEventListener('input', () => { sync(); const v = +inp.value; styleSet('w', v < 1 ? null : v); });
        look.appendChild(sec('Trait',
          h('div.sty-slide', h('div.sty-slide-h', h('span', 'Épaisseur'), out), inp),
          seg('Trait', DASHES, es.dash || 'solid', (v) => styleSet('dash', v === 'solid' ? null : v)),
          h('div.es-row', h('span.es-row-l', isJoin ? 'Flèche du tronc' : 'Flèche'), seg('Flèche', isJoin ? jArrows : ARROWS, es.arrow === 'both' && isJoin ? 'end' : es.arrow || 'auto', (v) => styleSet('arrow', v === 'auto' ? null : v)))));
        if (isJoin) {
          // tracé : le point de fusion se glisse sur la carte ; ici, on le remet à sa place
          const back = ui.btn('Point de fusion automatique', { icon: 'undo', variant: 'text', onClick: () => { live(() => { for (const y of targets()) delete y.jxy; }); paint(); } });
          back.disabled = !x.jxy;
          look.appendChild(sec('Point de fusion',
            h('p.sty-help', 'Glissez le point (ou la pastille) de la jonction sur la carte pour le déplacer ; il suit ensuite le résultat.'),
            h('div.sty-foot', back)));
          return;
        }
        // tracé : forme, ancres, courbure
        const sideSeg = (k) => seg(k === 'a1' ? 'Départ' : 'Arrivée', SIDE_OPTS, x[k] ? x[k].s : 'auto', (v) => live(() => { const y = cur(); if (v === 'auto') delete y[k]; else y[k] = { s: v, t: 0.5 }; }), 'es-sides');
        const reshaped = x.a1 || x.a2 || x.bend || (x.via && x.via.length) || es.shape;
        const reset = ui.btn('Réinitialiser le tracé', { icon: 'undo', variant: 'text', onClick: () => {
          live(() => { for (const y of targets()) { delete y.a1; delete y.a2; delete y.bend; delete y.via; if (y.style) { const s2 = { ...y.style }; delete s2.shape; if (Object.keys(s2).length) y.style = s2; else delete y.style; } } });
          paint();
        } });
        reset.disabled = !reshaped;
        look.appendChild(sec('Tracé',
          seg('Forme', SHAPES, es.shape || 'auto', (v) => styleSet('shape', v === 'auto' ? null : v)),
          h('div.es-row', h('span.es-row-l', `Départ · ${title(x.from)}`), sideSeg('a1')),
          h('div.es-row', h('span.es-row-l', `Arrivée · ${title(x.to)}`), sideSeg('a2')),
          h('p.sty-help', 'Glissez le trait pour le déformer : un point naît sous le doigt (les « + » en ajoutent entre deux points). Les extrémités s’aimantent aux bords. Double-clic sur un point pour le retirer ; aligné sur ses voisins, il disparaît au lâcher.'),
          h('div.sty-foot', reset)));
      }
      paint();
      box.append(
        jn0.length ? h('div.es-head',
          h('div.es-ends', h('span.es-node', `${jn0.length} éléments`), h('span.es-arrow', R.icon('chevronRight', 18)), h('span.es-node', title(e.to))),
          h('span.es-kind', R.icon('join', 16), 'Jonction'))
        : h('div.es-head',
          h('div.es-ends', h('span.es-node', title(e.from)), h('span.es-arrow', R.icon('chevronRight', 18)), h('span.es-node', title(e.to))),
          h('span.es-kind', R.icon(e.kind === 'tree' ? 'fork' : 'link', 16), e.kind === 'tree' ? 'Hiérarchie' : 'Renvoi')),
        labelSec, look);
      ui.dialog({ title: jn0.length ? 'Jonction' : 'Lien', body: box, cls: 'dialog-style dialog-edge', origin, autoFocus: !U.isCompact(), sheet: true,
        actions: [{ label: 'Annuler', value: false }, { label: 'Valider', value: true, variant: 'filled', primary: true }],
        onOpen: () => {
          st.edgeSheet = paint;
          if (!U.isCompact()) setTimeout(() => field.input.focus({ preventScroll: true }), 60);
        } }).then((ok) => {
        st.edgeSheet = null;
        const after = snapshot();
        if (after === before) return;
        if (!ok) { restoreSnap(before); return; }
        if (traceSig() !== traceBefore) handMade();
        st.undo.push(before); if (st.undo.length > 150) st.undo.shift();
        st.redo = []; st.coalesce = null;
        S.touchMap(map, 'edit');
        render(); renderPane(true); updateHistoryBtns();
        ui.snack(jn0.length ? 'Jonction mise à jour' : 'Lien mis à jour', { action: 'Annuler', onAction: undo });
      });
    }
    function setEdgeLabel(e, l) {
      const members = S.joinOf(map, e).length ? S.joinOf(map, e) : S.groupOf(map, e);
      mutate(() => { for (const x of (members.length ? members : [e])) x.label = l; });
    }
    /** La nature (hiérarchie / renvoi) s'applique à toute la fourche */
    function toggleEdgeKind(e) {
      const members = S.groupOf(map, e).length ? S.groupOf(map, e) : [e];
      if (e.kind === 'link') {
        const blocked = members.filter((x) => !S.canTree(map, x.from, x.to));
        if (blocked.length) {
          ui.snack(members.length > 1
            ? `Impossible : ${blocked.length > 1 ? 'des éléments ont' : 'un élément a'} déjà un parent (ou cela créerait une boucle).`
            : 'Impossible : ce nœud a déjà un parent (ou cela créerait une boucle).');
          return;
        }
        mutate(() => { for (const x of members) { x.kind = 'tree'; delete x.wasTree; } });
      } else mutate(() => { for (const x of members) x.kind = 'link'; });
    }
    /** Créer une fourche : un lien unique qui se sépare vers plusieurs éléments */
    function createFork(from, targets) {
      targets = targets.filter((t) => t !== from && !map.edges.some((x) => (x.from === from && x.to === t) || (x.from === t && x.to === from)));
      if (!targets.length) { ui.snack('Ces éléments sont déjà reliés'); return null; }
      if (targets.length === 1) { connect(from, targets[0]); return null; }
      // renvois par défaut (la feuille du lien peut en faire une décomposition hiérarchique)
      const group = U.uid('g');
      const made = targets.map((t) => ({ id: U.uid('e'), from, to: t, kind: 'link', label: '', group }));
      mutate(() => { for (const x of made) { map.edges.push(x); ed._newEdges.add(x.id); } });
      for (const t of targets) {
        const tel = st.els.get(t);
        if (tel && !motion.reduced()) { tel.classList.remove('linked'); void tel.offsetWidth; tel.classList.add('linked'); setTimeout(() => tel.classList.remove('linked'), 300); }
      }
      motion.haptic(10);
      selectEdge(made[0].id);
      ui.snack(`Fourche créée vers ${targets.length} éléments`, { action: 'Libellé', onAction: () => openForkLabel(made[0]) });
      return made[0];
    }
    /** Ajouter des branches à un lien (il devient une fourche) — même nature, même libellé */
    function addBranches(e, targets) {
      targets = targets.filter((t) => t !== e.from && !map.edges.some((x) => (x.from === e.from && x.to === t) || (x.from === t && x.to === e.from)));
      if (!targets.length) { ui.snack('Ces éléments sont déjà reliés'); return; }
      const ok = e.kind === 'tree' ? targets.filter((t) => S.canTree(map, e.from, t)) : targets;
      const skipped = targets.length - ok.length;
      if (!ok.length) { ui.snack('Impossible : ces éléments ont déjà un parent (ou cela créerait une boucle).'); return; }
      const group = e.group || U.uid('g');
      mutate(() => {
        e.group = group;
        for (const t of ok) { const x = { id: U.uid('e'), from: e.from, to: t, kind: e.kind, label: e.label, group }; map.edges.push(x); ed._newEdges.add(x.id); }
      });
      motion.haptic(10);
      selectEdge(e.id);
      ui.snack(`${ok.length > 1 ? ok.length + ' branches ajoutées' : 'Branche ajoutée'}${skipped ? ` · ${skipped} ignorée${skipped > 1 ? 's' : ''} (déjà rattachée)` : ''}`);
    }
    /** Regrouper tous les liens de même nature qui partent de la même source */
    async function regroup(e) {
      const members = map.edges.filter((x) => x.from === e.from && x.kind === e.kind);
      if (members.length < 2) return;
      const others = [...new Set(members.map((x) => x.label).filter((l) => l && l !== e.label))];
      if (others.length) {
        const ok = await ui.confirm('Regrouper ces liens ?', `Ils partageront le libellé « ${e.label || 'aucun'} ». ${others.length > 1 ? 'Les libellés' : 'Le libellé'} « ${others.join(' », « ')} » ${others.length > 1 ? 'seront remplacés' : 'sera remplacé'}.`, { ok: 'Regrouper', icon: 'fork' });
        if (!ok) return;
      }
      const group = e.group || U.uid('g');
      mutate(() => { for (const x of members) { x.group = group; x.label = e.label; } });
      selectEdge(e.id);
      ui.snack(`Fourche de ${members.length} branches`, { action: 'Annuler', onAction: undo });
    }
    function detachBranch(e) {
      mutate(() => { delete e.group; });
      selectEdge(e.id);
      ui.snack('Branche détachée (elle garde son libellé)', { action: 'Annuler', onAction: undo });
    }
    function ungroup(e) {
      const members = S.groupOf(map, e);
      mutate(() => { for (const x of members) delete x.group; });
      selectEdge(e.id);
      ui.snack(`Fourche séparée en ${members.length} liens`, { action: 'Annuler', onAction: undo });
    }
    function deleteFork(e) {
      const ids = new Set(S.groupOf(map, e).map((x) => x.id));
      mutate(() => { map.edges = map.edges.filter((x) => !ids.has(x.id)); st.selEdge = null; });
      ui.snack(`Fourche supprimée (${ids.size} branches)`, { action: 'Annuler', onAction: undo });
    }
    /* ---- Jonctions : plusieurs causes, un seul résultat ------------------- */
    const opName = (op) => (op === 'et' ? 'ET' : op === 'ou' ? 'OU' : 'sans ET / OU');
    /** Nouveau résultat : enfant de la source du milieu (le rangement le pose après le groupe),
        renvois depuis les autres sources, toutes réunies par une jonction ET */
    function convergeNew(ids) {
      if (guard()) return;
      flushEdit();
      const src = [...ids].map((id) => S.node(map, id)).filter(Boolean);
      if (src.length < 2) { ui.snack('Sélectionnez au moins deux nœuds'); return; }
      const vert = map.layout === 'down' || map.layout === 'tree';
      src.sort((a, b) => (vert ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x));
      const mid = src[(src.length - 1) >> 1];
      const slot = R.layout.childSlot(map, mid, sizeFn);
      // après tout le groupe : au-delà de la source la plus avancée dans le sens de la lecture
      const sm = size(mid);
      if (vert) { if (slot.y > mid.y) slot.y = Math.max(slot.y, ...src.map((a) => a.y + size(a).h + 48)); }
      else if (slot.x > mid.x + sm.w / 2) slot.x = Math.max(slot.x, ...src.map((a) => a.x + size(a).w + 64));
      const n = S.newNode({ type: defaultChildType(mid), title: '', x: slot.x, y: slot.y });
      const join = U.uid('j');
      const made = [];
      mutate(() => {
        if (mid.collapsed) mid.collapsed = false;
        map.nodes.push(n);
        // renvois ; celui de la source du milieu d'abord : il porte la hiérarchie dérivée
        for (const a of [mid, ...src.filter((x) => x !== mid)]) {
          const e = { id: U.uid('e'), from: a.id, to: n.id, kind: 'link', label: '', join };
          map.edges.push(e); ed._newEdges.add(e.id); made.push(e);
        }
        st.origin.set(n.id, mid.id);
        nudgeOverlaps(n);
      }, { pane: false });
      st.sel = new Set([n.id]); st.primary = n.id; st.selEdge = null;
      render();
      renderPane(true);
      ensureVisible(n.id);
      motion.haptic(10);
      startEdit(n.id, true);
      ui.snack(`Jonction de ${src.length} éléments : écrivez le résultat`, { action: 'Nommer la jonction', onAction: () => { const x = map.edges.find((y) => y.id === made[0].id); if (x) edgeSheet(x); } });
      return n;
    }
    /** Converger vers un nœud existant : un lien depuis chaque source (créé s'il manque), réunis en jonction */
    function convergeOnto(toId, ids) {
      if (guard()) return;
      flushEdit();
      const t = S.node(map, toId);
      if (!t) return;
      const src = [...ids].filter((id) => id !== toId && S.node(map, id));
      // une source qui descend du résultat bouclerait : elle est écartée
      const usable = src.filter((id) => !map.edges.some((x) => x.from === toId && x.to === id));
      if (usable.length < 2) { ui.snack('Il faut au moins deux sources qui ne partent pas du résultat'); return; }
      const join = U.uid('j');
      let first = null;
      mutate(() => {
        for (const id of usable) {
          let e = map.edges.find((x) => x.from === id && x.to === toId);
          if (!e) {
            e = { id: U.uid('e'), from: id, to: toId, kind: 'link', label: '' };
            map.edges.push(e); ed._newEdges.add(e.id);
          }
          e.join = join; delete e.op; delete e.jxy; delete e.group;
          if (!first) first = e;
        }
      });
      selectEdge(first.id);
      ui.snack(`Jonction vers « ${t.title || 'Sans titre'} »`, { action: 'Annuler', onAction: undo });
    }
    /** Réunir en jonction les liens qui arrivent déjà au même nœud */
    function joinIncoming(e) {
      const seen = new Set();
      const members = map.edges.filter((x) => x.to === e.to && !seen.has(x.from) && seen.add(x.from));
      if (members.length < 2) return;
      const join = e.join || U.uid('j');
      const op = e.op || null;
      mutate(() => { for (const x of members) { x.join = join; if (op) x.op = op; else delete x.op; delete x.group; } });
      selectEdge(e.id);
      ui.snack(`Jonction de ${members.length} branches`, { action: 'Annuler', onAction: undo });
    }
    function setJoinOp(e, op) {
      const members = S.joinOf(map, e);
      if (!members.length) return;
      mutate(() => { for (const x of members) { if (op) x.op = op; else delete x.op; } });
      ui.snack(op === 'et' ? 'ET : toutes les conditions sont requises' : op === 'ou' ? 'OU : une seule suffit' : 'Jonction sans ET / OU');
    }
    function unjoin(e) {
      const members = S.joinOf(map, e);
      mutate(() => { for (const x of members) { delete x.join; delete x.op; delete x.jxy; } });
      selectEdge(e.id);
      ui.snack(`Jonction séparée en ${members.length} liens`, { action: 'Annuler', onAction: undo });
    }
    function detachJoinBranch(e) {
      mutate(() => { delete e.join; delete e.op; delete e.jxy; });
      selectEdge(e.id);
      ui.snack('Branche détachée de la jonction', { action: 'Annuler', onAction: undo });
    }
    function resetJoinPoint(e) {
      const members = S.joinOf(map, e);
      if (!members.some((x) => x.jxy)) return;
      mutate(() => { for (const x of members) delete x.jxy; });
      ui.snack('Point de fusion automatique', { action: 'Annuler', onAction: undo });
    }
    function joinMenuItems(e, origin) {
      const jn = S.joinOf(map, e);
      return [
        { label: e.label ? `Libellé : « ${e.label.slice(0, 30)} »…` : 'Nommer la jonction…', icon: 'edit', onClick: () => edgeSheet(e, origin) },
        { label: 'ET — toutes les conditions', icon: e.op === 'et' ? 'check' : 'logic', onClick: () => setJoinOp(e, 'et') },
        { label: 'OU — une seule suffit', icon: e.op === 'ou' ? 'check' : 'logic', onClick: () => setJoinOp(e, 'ou') },
        { label: 'Sans ET / OU', icon: !e.op ? 'check' : 'close', onClick: () => setJoinOp(e, null) },
        { divider: true },
        { label: 'Apparence…', icon: 'palette', onClick: () => edgeSheet(e, origin) },
        e.jxy ? { label: 'Point de fusion automatique', icon: 'undo', onClick: () => resetJoinPoint(e) } : null,
        { label: 'Détacher cette branche', icon: 'link', onClick: () => detachJoinBranch(e) },
        { label: `Séparer la jonction (${jn.length})`, icon: 'swap', onClick: () => unjoin(e) },
      ].filter(Boolean);
    }
    /** Menu « Converger » d'une sélection multiple */
    function convergeMenu(b) {
      const ids = [...st.sel];
      const p = primaryNode();
      ui.menu(b, [
        { label: 'Vers un nouveau résultat', icon: 'join', onClick: () => convergeNew(ids) },
        p && ids.length > 2 ? { label: `Vers « ${(p.title || 'Sans titre').slice(0, 40)} » (dernier choisi)`, icon: 'target', onClick: () => convergeOnto(p.id, ids) } : null,
      ].filter(Boolean));
    }
    /** Ouvre le menu de libellé sur l'élément visible le plus proche (barre flottante ou barre basse) */
    function openForkLabel(e) {
      if (!map.edges.includes(e)) return;
      if (st.selEdge !== e.id) selectEdge(e.id);
      requestAnimationFrame(() => {
        const anchor = (!U.isCompact() && ctxBar.querySelector('.chip')) || bottomBar.querySelector('.ctx-btn') || (st.edgeEls.get(e.id) || {}).label;
        edgeSheet(e, anchor || null);
      });
    }

    /* ------------------------------------------------------------------ */
    /* Barre d'outils verticale (≥ 600 px) & barre basse (mobile)         */
    /* ------------------------------------------------------------------ */
    function buildVToolbar() {
      const t = h('div.vtoolbar', { role: 'toolbar', 'aria-label': 'Outils de la carte', 'aria-orientation': 'vertical' });
      const add = (icon, tip, act, kbd, cls) => {
        const b = h('button.vt-btn', { type: 'button', 'aria-label': tip, 'data-tip': tip, 'data-kbd': kbd, class: cls || '' }, R.icon(icon, 22));
        b.addEventListener('click', act);
        t.appendChild(b);
        return b;
      };
      add('plus', 'Nouveau nœud libre', () => addFreeCenter(), 'double-clic', 'vt-primary vt-edit');
      add('tidy', 'Ranger la carte', () => tidy(), 'R', 'vt-edit');
      add('fit', 'Ajuster à l’écran', () => fit(), 'F');
      ed._stepsBtn = add('play', 'Pas à pas (nœud par nœud)', () => toggleSteps(), 'V');
      ed._maskBtn = add('eyeOff', 'Carte à trous (révision)', () => toggleMask(), 'H');
      add('swap', 'Reconstruire la carte (exercice)', () => toggleRebuild());
      t.appendChild(h('div.vt-sep'));
      add('zoomIn', 'Zoom avant', () => zoomTo(st.view.k * 1.25), '+');
      t.appendChild(zoomLabel);
      add('zoomOut', 'Zoom arrière', () => zoomTo(st.view.k / 1.25), '−');
      return t;
    }
    function addFreeCenter() {
      const r = visibleRect();
      const c = canvas.getBoundingClientRect();
      const p = toWorld(c.left + r.w / 2, c.top + r.h / 2);
      addFree({ x: p.x - 60, y: p.y - 20 });
    }

    let bbKey = '';
    function renderBottomBar() {
      let items;
      const n = primaryNode();
      if (st.mode === 'plan') items = [];
      else if (st.linking) items = [
        { icon: 'close', label: 'Annuler', act: stopLinking },
        { icon: 'check', label: st.linking.picked.length ? `Terminer (${st.linking.picked.length})` : 'Terminer', act: finishLinking, on: !!st.linking.picked.length },
      ];
      else if (st.steps) {
        const P = st.steps, end = P.i >= P.order.length;
        items = [
          { icon: 'back', label: 'Précédent', act: () => stepBy(-1), tip: 'Retirer le dernier (←)' },
          end ? { icon: 'undo', label: 'Revoir', act: stepRestart, on: true, tip: 'Recommencer depuis le début' }
            : { icon: 'chevronRight', label: 'Suivant', act: () => stepBy(1), on: true, tip: 'Afficher le suivant (→, espace)' },
          { icon: P.timer ? 'pause' : 'play', label: P.timer ? 'Pause' : 'Auto', act: stepAuto, tip: 'Défilement automatique (A)' },
          { icon: 'eye', label: 'Tout', act: () => stepBy(P.order.length), tip: 'Tout afficher' },
          { icon: 'close', label: 'Quitter', act: toggleSteps },
        ];
      }
      else if (st.masked) {
        const H = holeStats();
        items = H.pending ? [
          { icon: 'close', label: 'Oublié', act: () => gradeHole('ko'), tip: 'Je ne l’avais pas retrouvé (1)' },
          { icon: 'check', label: 'Retrouvé', act: () => gradeHole('ok'), on: true, tip: 'Je l’avais retrouvé (2)' },
        ] : H.done ? [
          H.ko ? { icon: 'undo', label: `Oubliés (${H.ko})`, act: () => restartHoles(true), on: true, tip: 'Refaire les trous oubliés' }
            : { icon: 'undo', label: 'Refaire', act: () => restartHoles(false) },
          { icon: 'fit', label: 'Ajuster', act: () => fit() },
          { icon: 'close', label: 'Quitter', act: toggleMask },
        ] : [
          { icon: 'eye', label: 'Révéler', act: () => { if (st.holes && st.holes.cur) reveal(st.holes.cur); }, on: true },
          { icon: 'chevronRight', label: 'Suivant', act: () => nextHole() },
          { icon: 'fit', label: 'Ajuster', act: () => fit() },
          { icon: 'close', label: 'Quitter', act: toggleMask },
        ];
      }
      else if (ro()) {
        const kids = n && st.sel.size === 1 ? S.childrenOf(map, n.id).length : 0;
        items = n && st.sel.size === 1 ? [
          { icon: 'note', label: 'Note', act: () => openPane(false), on: !!n.note.trim() },
          st.guide && st.guide.to ? { icon: 'chevronRight', label: 'Ensuite', act: guideNext, tip: 'Aller au nœud suivant à lire' } : null,
          kids ? { icon: n.collapsed ? 'expand' : 'collapse', label: n.collapsed ? 'Déplier' : 'Replier', act: () => toggleCollapse(n.id) } : null,
          { icon: 'target', label: 'Centrer', act: () => centerOn(n.id) },
          { icon: 'more', label: 'Plus', act: (b) => nodeMenu(b, n) },
        ].filter(Boolean) : st.sel.size > 1 ? [
          { icon: 'close', label: 'Désélect.', act: () => select(null) },
        ] : [
          { icon: 'fit', label: 'Ajuster', act: () => fit() },
          { icon: 'play', label: 'Pas à pas', act: toggleSteps, tip: 'Afficher la carte nœud par nœud (V)' },
          { icon: 'eyeOff', label: 'Trous', act: toggleMask, tip: 'Carte à trous' },
          { icon: 'swap', label: 'Refaire', act: toggleRebuild, tip: 'Reconstruire la carte' },
          { icon: 'lockOpen', label: 'Modifier', act: () => S.setReadOnly(map.id, false), tip: 'Autoriser les modifications' },
        ].filter(Boolean);
      }
      else if (st.selEdge) items = edgeItems() || [];
      else if (n && st.sel.size === 1) {
        items = [
          { icon: 'child', label: 'Enfant', act: () => addChild(n.id) },
          { icon: 'note', label: 'Note', act: () => openPane(true), on: !!n.note.trim() },
          { icon: 'link', label: 'Relier', act: () => startLinking(n.id) },
          { icon: 'type', label: 'Type', act: (b) => typeMenu(b, [n.id]) },
          { icon: 'more', label: 'Plus', act: (b) => mobileNodeMenu(b, n) },
        ];
      } else if (st.sel.size > 1) {
        items = [
          { icon: 'join', label: 'Converger', act: (b) => convergeMenu(b) },
          { icon: 'type', label: 'Type', act: (b) => typeMenu(b, [...st.sel]) },
          { icon: 'palette', label: 'Style', act: (b) => styleSheet([...st.sel], b) },
          { icon: 'trash', label: 'Supprimer', act: () => deleteNodes(st.sel), danger: true },
          { icon: 'close', label: 'Désélect.', act: () => select(null) },
        ];
      } else {
        items = [
          { icon: 'plus', label: 'Nœud', act: addFreeCenter },
          map.role === 'plan' ? { icon: 'swap', label: 'Refaire', act: toggleRebuild, tip: 'Reconstruire la carte' } : { icon: 'tidy', label: 'Ranger', act: tidy },
          { icon: 'fit', label: 'Ajuster', act: () => fit() },
          { icon: 'eyeOff', label: 'Trous', act: toggleMask, tip: 'Carte à trous' },
          { icon: 'undo', label: 'Annuler', act: undo, id: 'undo' },
        ];
      }
      const key = JSON.stringify([st.selEdge, items.map((i) => [i.label, i.on, i.icon, i.v, i.tip])]);
      if (key === bbKey) return;
      bbKey = key;
      U.clear(bottomBar);
      items = items.map((i) => (i.chip ? { ...i, icon: 'edit', chip: false } : i));
      buildBar(bottomBar, items, { labels: true });
      U.$$('.ctx-btn', bottomBar).forEach((b, i) => { if (items[i] && items[i].id) b.dataset.act = items[i].id; });
      bottomBar.classList.remove('swap'); void bottomBar.offsetWidth; bottomBar.classList.add('swap');
      updateHistoryBtns();
    }
    function mobileNodeMenu(anchor, n) {
      const kids = S.childrenOf(map, n.id).length;
      if (ro()) { nodeMenu(anchor, n); return; }
      ui.menu(anchor, [
        { label: 'Renommer', icon: 'edit', onClick: () => startEdit(n.id) },
        { label: 'Ajouter un frère', icon: 'sibling', onClick: () => addSibling(n.id) },
        { label: 'Apparence…', icon: 'palette', onClick: () => setTimeout(() => styleSheet([n.id]), 160) },
        ...structMenuItems(n),
        S.isStruct(n.type) ? null : { label: n.logic === 'et' ? 'Cumulatifs (ET) ✓' : n.logic === 'ou' ? 'Alternatifs (OU) ✓' : 'Cumulatifs / alternatifs…', icon: 'logic', onClick: () => setTimeout(() => logicMenu(anchor, n), 160) },
        kids ? { label: n.collapsed ? 'Déplier' : 'Replier', icon: n.collapsed ? 'expand' : 'collapse', onClick: () => toggleCollapse(n.id) } : null,
        { label: 'Dupliquer la branche', icon: 'copy', onClick: () => duplicateBranch(n.id) },
        { label: 'Annuler', icon: 'undo', onClick: undo },
        { divider: true },
        { label: kids ? 'Supprimer la branche' : 'Supprimer', icon: 'trash', danger: true, onClick: () => deleteNodes([n.id]) },
      ], { placement: 'top' });
    }

    /* ------------------------------------------------------------------ */
    /* Bandeau (liaison, mode masqué)                                     */
    /* ------------------------------------------------------------------ */
    function updateBanner() {
      let content = null;
      if (st.linking) {
        const L = st.linking;
        const n = S.node(map, L.from);
        const k = L.picked.length;
        const ext = L.extend && map.edges.find((x) => x.id === L.extend);
        const what = ext ? 'Ajoute des branches' + (ext.label ? ` « ${ext.label} »` : '') + ' : touche les éléments' : 'Relier « ';
        content = [R.icon(ext ? 'fork' : 'link', 18),
          ext ? h('span', what, k ? [' · ', h('b', String(k))] : null)
            : h('span', what, h('b', (n && n.title) || 'Sans titre'), ' » à : ', k ? h('b', `${k} élément${k > 1 ? 's' : ''}`) : 'touche un ou plusieurs éléments'),
          ui.btn('Annuler', { variant: 'text', onClick: stopLinking }),
          ui.btn(k > 1 && !ext ? 'Créer la fourche' : 'Terminer', { variant: 'text', cls: 'banner-done', disabled: !k, onClick: finishLinking })];
      } else if (st.steps) {
        const P = st.steps, wide = !U.isCompact();
        const cur = S.node(map, P.order[P.i - 1]);
        const end = P.i >= P.order.length;
        content = [R.icon(P.timer ? 'pause' : 'play', 18),
          h('span', h('b', `${P.i} / ${P.order.length}`), end ? ' · carte complète' : (cur && cur.title ? ` · ${cur.title.length > 48 ? cur.title.slice(0, 47) + '…' : cur.title}` : '')),
          wide ? ui.btn('Précédent', { variant: 'text', disabled: P.i <= 1, onClick: () => stepBy(-1) }) : null,
          wide ? ui.btn(end ? 'Revoir' : 'Suivant', { variant: 'text', cls: 'banner-done', onClick: () => (end ? stepRestart() : stepBy(1)) }) : null,
          wide ? ui.btn('Quitter', { variant: 'text', onClick: toggleSteps }) : null].filter(Boolean);
      } else if (st.masked) {
        const H = holeStats();
        const wide = !U.isCompact();
        const score = h('b', `${H.ok}/${H.total} retrouvé${H.ok > 1 ? 's' : ''}`);
        if (H.pending) content = [R.icon('eye', 18), h('span', 'L’avais-tu retrouvé ? · ', score),
          wide ? ui.btn('Oublié', { variant: 'text', onClick: () => gradeHole('ko') }) : null,
          wide ? ui.btn('Retrouvé', { variant: 'text', cls: 'banner-done', onClick: () => gradeHole('ok') }) : null];
        else if (H.done) content = [R.icon('checkCircle', 18), h('span', 'Bilan : ', score, H.ko ? ` · ${H.ko} à revoir` : ' · sans faute'),
          wide ? ui.btn(H.ko ? `Refaire les oubliés (${H.ko})` : 'Refaire', { variant: 'text', cls: 'banner-done', onClick: () => restartHoles(!!H.ko) }) : null,
          wide ? ui.btn('Quitter', { variant: 'text', onClick: toggleMask }) : null];
        else content = [R.icon('eyeOff', 18), h('span', 'Retrouve la notion cachée, puis touche-la · ', score),
          wide ? ui.btn('Suivant', { variant: 'text', onClick: () => nextHole() }) : null,
          wide ? ui.btn('Tout révéler', { variant: 'text', onClick: revealAll }) : null,
          wide ? ui.btn('Quitter', { variant: 'text', onClick: toggleMask }) : null];
        content = content.filter(Boolean);
      }
      banner.classList.toggle('slim', !!st.steps && !st.linking && U.isCompact());
      if (!content) { banner.classList.remove('in'); banner.hidden = true; return; }
      U.clear(banner);
      U.append(banner, content);
      banner.hidden = false;
      requestAnimationFrame(() => banner.classList.add('in'));
    }
    /* Relier : on touche un ou plusieurs éléments, puis « Terminer ».
       1 élément → lien simple (comme avant) ; plusieurs → fourche ;
       extend → les éléments deviennent de nouvelles branches du lien sélectionné. */
    function startLinking(id, { extend = null } = {}) {
      if (guard()) return;
      flushEdit();
      st.linking = { from: id, picked: [], extend };
      select(null);
      render();
    }
    function stopLinking() { st.linking = null; tempEdge.setAttribute('d', ''); render(); }
    function togglePick(id) {
      const L = st.linking;
      if (!L || id === L.from) return;
      const i = L.picked.indexOf(id);
      if (i >= 0) L.picked.splice(i, 1); else { L.picked.push(id); motion.haptic(6); }
      render();
    }
    function finishLinking() {
      const L = st.linking;
      if (!L) return;
      stopLinking();
      if (!L.picked.length) return;
      if (L.extend) {
        const e = map.edges.find((x) => x.id === L.extend);
        if (e) addBranches(e, L.picked);
        return;
      }
      if (L.picked.length === 1) { connect(L.from, L.picked[0]); select(L.picked[0]); return; }
      createFork(L.from, L.picked);
    }
    /** Aperçu en pointillé des liens à créer pendant la sélection des cibles */
    function paintLinkPreview() {
      const L = st.linking;
      if (!L || !L.picked.length) { if (!gesture || gesture.type !== 'connect') tempEdge.setAttribute('d', ''); return; }
      const src = S.node(map, L.from);
      if (!src) return;
      const targets = L.picked.map((t) => S.node(map, t)).filter(Boolean);
      const byId = new Map(map.nodes.map((n) => [n.id, n]));
      let d = '';
      if (targets.length > 1) {
        const gm = bundleGeometry({ from: L.from, edges: targets.map((t) => ({ to: t.id })) }, byId);
        d = `M${gm.p1[0]},${gm.p1[1]} L${gm.J[0]},${gm.J[1]} ` + targets.map((t) => branchCurve(gm.J, gm.d1, t).d).join(' ');
      } else {
        const t = targets[0];
        const { p1, p2, d1, d2 } = anchors(src, size(src), t, size(t));
        d = curve(p1, d1, p2, d2).d;
      }
      tempEdge.setAttribute('d', d);
    }
    /* Carte à trous : les titres (hors racines) se cachent ; on les retrouve dans l'ordre de lecture.
       Chaque trou dévoilé se note Retrouvé / Oublié, ce qui alimente la révision (Leitner) du nœud. */
    function holeOrder(only) {
      const hidden = S.hiddenSet(map);
      const roots = new Set(S.roots(map).map((r) => r.id));
      const rank = S.readingOrder(map);
      return map.nodes.filter((n) => !roots.has(n.id) && !hidden.has(n.id) && n.title.trim() && (!only || only.has(n.id)))
        .sort((x, y) => rank.get(x.id) - rank.get(y.id)).map((n) => n.id);
    }
    function startHoles(only) {
      const order = holeOrder(only);
      st.holes = { order, set: new Set(order), grade: new Map(), only, cur: order[0] || null, pending: null };
      st.revealed.clear();
    }
    function holeStats() {
      const H = st.holes;
      if (!H) return { total: 0, ok: 0, ko: 0, pending: null, done: false };
      let ok = 0, ko = 0;
      for (const g of H.grade.values()) if (g === 'ok') ok++; else ko++;
      const done = !H.pending && H.order.every((id) => st.revealed.has(id));
      H.done = done;
      return { total: H.order.length, ok, ko, pending: H.pending, done };
    }
    /** Cadre le trou avec son parent : « parent —libellé→ ▒▒▒ » se lit comme une question.
        Zone utile = sous le bandeau, au-dessus de la barre basse. */
    function focusHole(id) {
      const n = id && S.node(map, id);
      if (!n) return;
      const c = canvas.getBoundingClientRect();
      const r = visibleRect();
      const bb = banner.hidden ? null : banner.getBoundingClientRect();
      const top = bb && bb.height ? Math.max(0, bb.bottom - c.top + 8) : 0;
      const bar = bottomBar.getBoundingClientRect();
      const bot = bar.height ? Math.min(r.h, bar.top - c.top - 8) : r.h;
      const area = { x: r.x, y: top, w: r.w, h: Math.max(120, bot - top) };
      const p = S.parentOf(map, id);
      const box = (list) => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const m of list) { const s = size(m); x0 = Math.min(x0, m.x); y0 = Math.min(y0, m.y); x1 = Math.max(x1, m.x + s.w); y1 = Math.max(y1, m.y + s.h); }
        return { x0, y0, x1, y1 };
      };
      const pad = 24;
      let b = box(p ? [n, p] : [n]);
      let k = Math.min(1, (area.w - 2 * pad) / (b.x1 - b.x0), (area.h - 2 * pad) / (b.y1 - b.y0));
      if (k < .42) { b = box([n]); k = Math.min(1, Math.max(.6, st.view.k), (area.w - 2 * pad) / (b.x1 - b.x0)); }
      animateView({ k, x: area.x + area.w / 2 - (b.x0 + b.x1) / 2 * k, y: area.y + area.h / 2 - (b.y0 + b.y1) / 2 * k });
    }
    function toggleMask() {
      flushEdit();
      st.masked = !st.masked;
      st.revealed.clear();
      st.holes = null;
      if (st.masked) { select(null); closePaneIfOverlay(); startHoles(null); }
      ed._maskBtn.classList.toggle('on', st.masked);
      render();
      if (st.masked) focusHole(st.holes.cur);
    }
    function restartHoles(onlyForgotten) {
      const H = st.holes;
      const only = onlyForgotten && H ? new Set([...H.grade].filter(([, g]) => g === 'ko').map(([id]) => id)) : null;
      startHoles(only && only.size ? only : null);
      render();
      focusHole(st.holes.cur);
    }
    function revealAll() {
      const H = st.holes;
      if (H) H.pending = null;
      const ids = (H ? H.order : []).filter((id) => !st.revealed.has(id));
      ids.forEach((id, i) => setTimeout(() => { st.revealed.add(id); if (st.masked) render(); }, i * 35));
    }
    function reveal(id) {
      const H = st.holes;
      if (!H || !H.set.has(id)) return;
      if (st.revealed.has(id)) {
        if (!H.grade.has(id)) { H.pending = id; H.cur = id; render(); }
        return;
      }
      st.revealed.add(id);
      H.cur = id;
      H.pending = id;
      render();
      const el = st.els.get(id);
      if (el) { el.classList.add('revealing'); setTimeout(() => el.classList.remove('revealing'), 500); }
    }
    function gradeHole(g) {
      const H = st.holes;
      const id = H && H.pending;
      if (!id) return;
      H.grade.set(id, g);
      H.pending = null;
      const n = S.node(map, id);
      if (n && S.isReviewable(map, n)) S.rate(map, n, g === 'ok' ? 'compris' : 'revoir');
      motion.haptic(g === 'ok' ? 6 : 14);
      nextHole();
    }
    /** Trou suivant (encore caché) dans l'ordre de lecture ; à la fin, le bilan. */
    function nextHole() {
      const H = st.holes;
      if (!H) return;
      H.pending = null;
      const o = H.order;
      const i = o.indexOf(H.cur);
      let nx = null;
      for (let k = 1; k <= o.length; k++) { const id = o[(i + k + o.length) % o.length]; if (!st.revealed.has(id)) { nx = id; break; } }
      if (nx) { H.cur = nx; render(); focusHole(nx); return; }
      const last = H.cur;
      H.cur = null;
      render();
      const S2 = holeStats();
      const el = st.els.get(last);
      if (el && !S2.ko) { const r = el.getBoundingClientRect(); motion.burst(r.left + r.width / 2, r.top + r.height / 2); }
      ui.snack(S2.ko ? `${S2.ok} sur ${S2.total} retrouvés. Les oubliés reviendront en révision.` : `Sans faute : ${S2.total} sur ${S2.total} !`);
    }

    /* Pas à pas : la carte se construit dans l'ordre du cours. Au départ, seule la racine existe ;
       chaque « Suivant » fait naître le nœud suivant depuis son parent (lien qui se dessine).
       Les nœuds pas encore atteints sont absents (ni nœud, ni lien), pas seulement estompés. */
    function hiddenNow() {
      const base = S.hiddenSet(map);
      if (!st.steps) return base;
      const out = new Set(base);
      const shown = new Set(st.steps.order.slice(0, st.steps.i));
      for (const n of map.nodes) if (!shown.has(n.id)) out.add(n.id);
      return out;
    }
    function stepOrder() {
      const hidden = S.hiddenSet(map);
      const rank = S.readingOrder(map);
      return map.nodes.filter((n) => !hidden.has(n.id)).sort((x, y) => rank.get(x.id) - rank.get(y.id)).map((n) => n.id);
    }
    function toggleSteps() {
      flushEdit();
      if (st.steps) {
        clearInterval(st.steps.timer);
        st.steps = null;
        render();
        fit();
        return;
      }
      if (st.masked) toggleMask();
      if (st.rb) toggleRebuild();
      if (st.linking) stopLinking();
      select(null); closePaneIfOverlay(); dropHint(); if (tour) tour.end();
      const order = stepOrder();
      if (!order.length) return;
      st.steps = { order, i: 1, timer: null };
      render();
      focusHole(order[0]);
    }
    /** Avance (+1) ou recule (−1) d'un nœud ; « Tout » = d = Infinity. */
    function stepBy(d, { auto = false } = {}) {
      const P = st.steps;
      if (!P) return;
      if (!auto && P.timer) { clearInterval(P.timer); P.timer = null; }
      const from = P.i;
      const to = U.clamp(from + d, 1, P.order.length);
      if (to === from) { if (d > 0 && P.timer) { clearInterval(P.timer); P.timer = null; render(); } return; }
      const parentIn = (id, upto) => { const q = S.parentOf(map, id); return q && P.order.indexOf(q.id) < upto ? q.id : null; };
      if (to > from) for (let k = from; k < to; k++) { const id = P.order[k]; const q = parentIn(id, k); if (q) st.origin.set(id, q); }
      else for (let k = to; k < from; k++) { const id = P.order[k]; const q = parentIn(id, to); if (q) st.retract.set(id, q); }
      P.i = to;
      // fiche ouverte : elle suit le nœud courant (lecture continue, sans la refermer)
      const follow = isPaneShown() && st.mode === 'map';
      if (follow) select(P.order[to - 1]);
      render();
      if (follow) renderPane(true);
      if (to - from > 1 && !follow) fit();
      else focusHole(P.order[to - 1]);
      if (to === P.order.length && P.timer) { clearInterval(P.timer); P.timer = null; render(); }
    }
    /** Pas à pas, fiche ouverte : ‹ i / n › dans l'en-tête de la fiche (la barre du bas est dessous) */
    function stepNav() {
      const P = st.steps;
      const end = P.i >= P.order.length;
      return h('div.step-nav', { role: 'group', 'aria-label': 'Pas à pas' },
        ui.iconBtn('chevronLeft', { title: 'Précédent', disabled: P.i <= 1, onClick: () => stepBy(-1) }),
        h('span.step-count', { 'aria-live': 'polite' }, `${P.i} / ${P.order.length}`),
        end ? ui.iconBtn('undo', { title: 'Revoir depuis le début', onClick: stepRestart })
          : ui.iconBtn('chevronRight', { title: 'Suivant', onClick: () => stepBy(1) }));
    }
    function stepAuto() {
      const P = st.steps;
      if (!P) return;
      if (P.timer) { clearInterval(P.timer); P.timer = null; render(); return; }
      if (P.i >= P.order.length) P.i = 1;
      P.timer = setInterval(() => { if (st.destroyed || !st.steps) { clearInterval(P.timer); return; } stepBy(1, { auto: true }); }, 2400);
      render();
      stepBy(1, { auto: true });
    }
    function stepRestart() {
      const P = st.steps;
      if (!P) return;
      stepBy(-P.order.length);
    }

    /* Fil de lecture : sans sélection, la racine porte « Départ » et le chemin vers la première
       branche s'anime ; un nœud sélectionné montre le suivant à lire (« Ensuite »), dans l'ordre
       du cours. Permanent : il avance avec la sélection. « Fin » sur le dernier nœud. */
    function guideNow() {
      if (!ro() || st.steps || st.masked || st.rb || st.linking || st.mode !== 'map' || map.nodes.length < 3) return null; // en édition : aucun fil de lecture
      const order = stepOrder();
      if (!order.length) return null;
      let from, to, start = false;
      if (st.primary && st.sel.size === 1 && order.includes(st.primary)) {
        from = st.primary; to = order[order.indexOf(st.primary) + 1] || null;
      } else if (!st.sel.size) {
        from = order[0]; to = order[1] || null; start = true;
      } else return null;
      // tous les liens qui arrivent sur le suivant se colorent, pas seulement le lien hiérarchique
      const edges = new Set(to ? map.edges.filter((e) => e.to === to).map((e) => e.id) : []);
      const pe = to && S.parentEdge(map, to);
      return { from, to, start, edge: pe ? pe.id : null, edges };
    }
    function positionGuide() {
      const G = st.guide, n = G && G.to && S.node(map, G.to);
      if (!n || st.editing) { guidePin.hidden = true; return; }
      const { x, y, k } = st.view, sz = size(n);
      const c = canvas.getBoundingClientRect(), r = visibleRect();
      const bar = bottomBar.getBoundingClientRect();
      const bot = bar.height && bar.top > c.top ? Math.min(r.h, bar.top - c.top) : r.h;
      const top = 64, m = 12;
      const x0 = n.x * k + x, y0 = n.y * k + y, x1 = x0 + sz.w * k, y1 = y0 + sz.h * k;
      if (x1 > 48 && x0 < r.w - 48 && y1 > top + 24 && y0 < bot - 24) { guidePin.hidden = true; return; }
      const cx = r.w / 2, cy = (top + bot) / 2, tx = (x0 + x1) / 2, ty = (y0 + y1) / 2;
      const dx = tx - cx, dy = ty - cy;
      const pw = 112, ph = 40;
      const sx = dx ? ((dx > 0 ? r.w - m - pw / 2 : m + pw / 2) - cx) / dx : Infinity;
      const sy = dy ? ((dy > 0 ? bot - m - ph / 2 : top + ph / 2) - cy) / dy : Infinity;
      const t = Math.min(Math.abs(sx), Math.abs(sy));
      guidePin.hidden = false;
      guidePin.querySelector('.guide-pin-l').textContent = 'Ensuite';
      let px = cx + dx * t - pw / 2, py = cy + dy * t - ph / 2;
      // jamais sur un nœud visible : la pastille glisse le long de son bord jusqu'à une place libre
      const hid = hiddenNow(), boxes = [];
      for (const o of map.nodes) {
        if (hid.has(o.id)) continue;
        const os = size(o), ox = o.x * k + x, oy = o.y * k + y;
        if (ox + os.w * k < 0 || ox > r.w || oy + os.h * k < top || oy > bot) continue;
        boxes.push([ox - 6, oy - 6, ox + os.w * k + 6, oy + os.h * k + 6]);
      }
      const free = (qx, qy) => !boxes.some(([a0, b0, a1, b1]) => qx < a1 && qx + pw > a0 && qy < b1 && qy + ph > b0);
      if (!free(px, py)) {
        const vert = Math.abs(sx) <= Math.abs(sy); // collée à un bord gauche/droit : on glisse en hauteur
        for (let d = 24; d < 600; d += 24) {
          const c1 = vert ? [px, U.clamp(py + d, top, bot - m - ph)] : [U.clamp(px + d, m, r.w - m - pw), py];
          const c2 = vert ? [px, U.clamp(py - d, top, bot - m - ph)] : [U.clamp(px - d, m, r.w - m - pw), py];
          if (free(...c1)) { [px, py] = c1; break; }
          if (free(...c2)) { [px, py] = c2; break; }
        }
      }
      const ang = Math.atan2(ty - (py + ph / 2), tx - (px + pw / 2));
      guidePin.style.transform = `translate(${px}px, ${py}px)`;
      guidePin.querySelector('.guide-pin-arrow').style.rotate = `${ang * 180 / Math.PI + 90}deg`;
    }
    function guideNext() {
      const G = st.guide;
      if (!G || !G.to) return;
      select(G.to);
      focusHole(G.to);
    }

    /* Reconstruire la carte : la vraie carte reste en place (liens, libellés, disposition),
       mais les titres (hors racines) sont vides. Les titres attendent mélangés en bas ; on les
       glisse au doigt sur leur emplacement (ou : toucher un titre, puis l'emplacement).
       « Vérifier » : les justes se verrouillent, les faux reviennent en bas. */
    const tray = h('div.rb-tray', { hidden: true, role: 'region', 'aria-label': 'Titres à replacer' });
    stage.appendChild(tray);
    const rbTitle = (id) => { const n = S.node(map, id); return n ? n.title.trim() : ''; };
    function toggleRebuild() {
      flushEdit();
      if (st.rb) { st.rb = null; tray.hidden = true; root.classList.remove('rb-on'); render(); return; }
      if (st.masked) toggleMask();
      select(null); closePaneIfOverlay();
      const hidden = S.hiddenSet(map);
      const roots = new Set(S.roots(map).map((r) => r.id));
      const rank = S.readingOrder(map);
      const ids = map.nodes.filter((n) => !roots.has(n.id) && !hidden.has(n.id) && n.title.trim())
        .sort((x, y) => rank.get(x.id) - rank.get(y.id)).map((n) => n.id);
      if (ids.length < 2) { ui.snack('Pas assez d’éléments à replacer sur cette carte.'); return; }
      const deck = ids.slice();
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      st.rb = { set: new Set(ids), slot: new Map(ids.map((id) => [id, null])), deck, locked: new Set(), missed: new Set(), pick: null, ko: new Set(), tries: 0 };
      root.classList.add('rb-on');
      tray.hidden = false;
      render();
      requestAnimationFrame(rbView);
    }
    const rbFree = () => st.rb.deck.filter((c) => ![...st.rb.slot.values()].includes(c));
    /** pose la carte c sur l'emplacement k (null = retour en bas) ; l'occupant prend la place quittée */
    function rbPlace(c, k) {
      const B = st.rb;
      if (!B || (k && (!B.set.has(k) || B.locked.has(k)))) return;
      let from = null;
      for (const [sid, cid] of B.slot) if (cid === c) from = sid;
      if (from && B.locked.has(from)) return;
      if (k == null) { if (from) B.slot.set(from, null); }
      else {
        const prev = B.slot.get(k);
        if (from) B.slot.set(from, prev || null);
        B.slot.set(k, c);
        B.ko.delete(k);
      }
      B.pick = null;
      motion.haptic(6);
      render();
    }
    function rbCheck() {
      const B = st.rb;
      if (!B) return;
      B.tries++;
      let bad = 0;
      for (const [sid, cid] of B.slot) {
        if (B.locked.has(sid) || !cid) continue;
        if (rbTitle(cid) === rbTitle(sid)) {
          B.locked.add(sid);
          const n = S.node(map, sid);
          if (n && S.isReviewable(map, n)) S.rate(map, n, B.missed.has(sid) ? 'revoir' : 'compris');
        } else { bad++; B.missed.add(sid); B.ko.add(sid); B.slot.set(sid, null); }
      }
      motion.haptic(bad ? 14 : 6);
      render();
      if (B.locked.size === B.set.size) {
        const r = canvas.getBoundingClientRect();
        if (!B.missed.size) motion.burst(r.left + r.width / 2, r.top + r.height / 3);
        ui.snack(B.missed.size ? `Carte reconstruite. ${B.missed.size} à revoir.` : 'Sans faute : la carte est reconstruite !');
      } else if (bad) ui.snack(`${bad} mal placé${bad > 1 ? 's' : ''} : ${bad > 1 ? 'ils reviennent' : 'il revient'} en bas.`);
    }
    function paintTray() {
      const B = st.rb;
      if (!B) return;
      U.clear(tray);
      const free = rbFree();
      const done = B.locked.size === B.set.size;
      const placed = B.set.size - free.length;
      const head = h('div.rb-head',
        h('p.rb-t', done ? `Reconstruite : ${B.set.size - B.missed.size}/${B.set.size} du premier coup`
          : free.length ? `Replace les titres · ${placed}/${B.set.size}` : 'Tout est posé'),
        done ? ui.btn('Refaire', { variant: 'text', onClick: () => { toggleRebuild(); toggleRebuild(); } }) : null,
        !done && !free.length ? ui.btn('Vérifier', { variant: 'filled', icon: 'check', onClick: rbCheck }) : null,
        ui.btn(done ? 'Terminer' : 'Quitter', { variant: done ? 'filled' : 'text', onClick: toggleRebuild }));
      tray.appendChild(head);
      if (done) return;
      if (free.length) {
        tray.appendChild(h('p.rb-sub', B.pick ? 'Touche maintenant son emplacement sur la carte.' : 'Glisse chaque titre sur son emplacement vide. Les libellés des flèches t’aident.'));
        tray.appendChild(h('div.rb-pool', free.map((c) => rbCard(c))));
      }
    }
    function rbCard(c) {
      const b = h('button.rb-card', { type: 'button', class: st.rb.pick === c ? 'picked' : '' }, rbTitle(c));
      b.addEventListener('pointerdown', (e) => rbDrag(e, c, b));
      b.addEventListener('click', () => { if (b._dragged) return; st.rb.pick = st.rb.pick === c ? null : c; motion.haptic(4); render(); });
      return b;
    }
    /** cadrage de l'exercice : tout si lisible, sinon la racine et deux niveaux, lisibles (on fait glisser la carte pour le reste) */
    function rbView() {
      const b = bbox(); if (!b) return;
      const r = visibleRect(), pad = U.isCompact() ? 24 : 64;
      const k = Math.min((r.w - pad * 2) / (b.x1 - b.x0), (r.h - pad * 2) / (b.y1 - b.y0));
      if (k >= 0.6) { fit(true, 1); return; }
      const rt = S.roots(map)[0]; const ids = new Set([rt.id]);
      for (const c of S.childrenOf(map, rt.id)) { ids.add(c.id); for (const g of S.childrenOf(map, c.id)) ids.add(g.id); }
      const fb = bbox(ids);
      const kf = fb ? Math.min((r.w - pad * 2) / (fb.x1 - fb.x0), (r.h - pad * 2) / (fb.y1 - fb.y0)) : 0;
      if (kf >= 0.6) { fit(true, 1, ids); return; }
      const rb = bbox(new Set([rt.id])); const kk = 0.75;
      animateView({ k: kk, x: r.w / 2 - (rb.x0 + rb.x1) / 2 * kk, y: pad + 8 - rb.y0 * kk });
    }
    /** pendant un glisser : le doigt près d'un bord fait défiler la carte */
    function rbEdgePan(x, y) {
      const r = canvas.getBoundingClientRect(), v = visibleRect(), m = 44, sp = 9;
      let vx = 0, vy = 0;
      if (x < r.left + m) vx = sp; else if (x > r.left + v.w - m) vx = -sp;
      if (y < r.top + m) vy = sp; else if (y > r.top + v.h - m && y < r.top + v.h + 4) vy = -sp;
      if (!vx && !vy) return false;
      st.view.x += vx; st.view.y += vy; applyView(); return true;
    }
    /** Glisser une carte (depuis le bas ou depuis un emplacement) ; un simple appui retombe sur onTap */
    function rbDrag(e, c, src, onTap) {
      if (e.pointerType === 'mouse' && e.button !== 0) return false;
      const x0 = e.clientX, y0 = e.clientY;
      let ghost = null, over = null, dx = 0, dy = 0, lx = 0, ly = 0, raf = 0;
      const tick = () => { raf = 0; if (!ghost) return; if (rbEdgePan(lx, ly)) { hover(lx, ly); raf = requestAnimationFrame(tick); } };
      const hover = (x, y) => { const t = target(x, y); if (t !== over) { if (over) over.classList.remove('rb-over'); over = t; if (over) over.classList.add('rb-over'); } };
      const target = (x, y) => {
        const t = document.elementFromPoint(x, y);
        if (!t) return null;
        if (t.closest('.rb-tray')) return tray;
        const id = hitNode(t);
        return id && st.rb.set.has(id) && !st.rb.locked.has(id) ? st.els.get(id) : null;
      };
      const move = (ev) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
          const r = src.getBoundingClientRect();
          dx = Math.min(x0 - r.left, 140); dy = Math.min(y0 - r.top, 30);
          ghost = h('div.rb-ghost', rbTitle(c));
          document.body.appendChild(ghost);
          src.classList.add('rb-lifted');
          root.classList.add('rb-dragging');
          motion.haptic(4);
        }
        ev.preventDefault();
        ghost.style.transform = `translate(${ev.clientX - dx}px, ${ev.clientY - dy}px) rotate(-2deg)`;
        lx = ev.clientX; ly = ev.clientY; hover(lx, ly);
        if (!raf) raf = requestAnimationFrame(tick);
      };
      const up = (ev) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (raf) cancelAnimationFrame(raf);
        if (!ghost) { if (onTap && ev.type === 'pointerup') onTap(); return; }
        src._dragged = true; setTimeout(() => { src._dragged = false; }, 0);
        ghost.remove(); src.classList.remove('rb-lifted'); root.classList.remove('rb-dragging');
        if (over) over.classList.remove('rb-over');
        if (ev.type === 'pointercancel' || !over) { render(); return; }
        rbPlace(c, over === tray ? null : over.dataset.id);
      };
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      return true;
    }
    /** appui sur un emplacement de la carte : y poser le titre choisi, ou reprendre celui qui y est */
    function rbDown(e, id) {
      const B = st.rb;
      if (!B.set.has(id) || B.locked.has(id)) return;
      const c = B.slot.get(id);
      if (c) {
        e.preventDefault();
        rbDrag(e, c, st.els.get(id), () => { if (B.pick) rbPlace(B.pick, id); else rbPlace(c, null); });
      } else if (B.pick) rbPlace(B.pick, id);
    }
    function paintRb(el, n) {
      const B = st.rb;
      const on = !!B && B.set.has(n.id);
      const c = on ? B.slot.get(n.id) : null;
      const key = on ? [c || '', B.locked.has(n.id), B.ko.has(n.id), !!B.pick].join('|') : '';
      if (el._rb === key) return;
      el._rb = key;
      el.classList.toggle('rb-slot', on);
      el.classList.toggle('rb-empty', on && !c);
      el.classList.toggle('rb-ok', on && B.locked.has(n.id));
      el.classList.toggle('rb-ko', on && !c && B.ko.has(n.id));
      el.classList.toggle('rb-target', on && !c && !!B.pick);
      let lab = el.querySelector(':scope > .rb-label');
      if (on && c) {
        if (!lab) { lab = h('span.rb-label'); el.appendChild(lab); }
        lab.textContent = rbTitle(c);
      } else if (lab) lab.remove();
    }

    /* ------------------------------------------------------------------ */
    /* Gestes (souris, tactile, stylet)                                   */
    /* ------------------------------------------------------------------ */
    const pointers = new Map();
    const panVel = motion.velocity();
    let flingStop = null;
    let gesture = null;
    let longPress = null;

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('lostpointercapture', (e) => { if (pointers.has(e.pointerId)) onCancel(e); });
    canvas.addEventListener('contextmenu', onContext);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', (e) => e.preventDefault());

    function hitNode(t) { const el = t.closest && t.closest('.node'); return el && !el.classList.contains('dying') ? el.dataset.id : null; }

    function onDown(e) {
      if (st.editing && e.target.closest('.node.editing .hl')) return; // laisse le curseur de texte
      if (e.button === 2) return;
      if (e.button === 1) e.preventDefault();
      canvas.focus({ preventScroll: true });
      canvas.classList.remove('kbd');
      // tout geste interrompt la caméra, l'inertie et « Ranger » (interruptible, sans saut)
      if (camStop) { camStop(); camStop = null; }
      if (flingStop) { flingStop(); flingStop = null; }
      if (tidyStop) { tidyStop(); tidyStop = null; S.touchMap(map, 'edit'); render(); }
      if (st.rb && pointers.size === 0) { const id = hitNode(e.target); if (id) { rbDown(e, id); return; } }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      panVel.reset(); panVel.add(e.clientX, e.clientY);
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }

      if (pointers.size === 2) { startPinch(); return; }
      if (pointers.size > 2) return;
      flushEdit();

      const eh = e.target.closest && e.target.closest('[data-eh]');
      if (eh && st.selEdge && !ro() && !st.masked && !st.steps && !st.linking) {
        const which = eh.dataset.eh, now = Date.now(), cur = map.edges.find((x) => x.id === st.selEdge);
        // double-clic sur une poignée : l'ancre revient au tracé automatique, le point de passage disparaît
        if (st.lastEhTap && st.lastEhTap.w === which && now - st.lastEhTap.t < 350) {
          st.lastEhTap = null;
          if (cur && which[0] === 'v') {
            const i = +which.slice(1);
            mutate(() => {
              if (cur.via) { cur.via.splice(i, 1); if (!cur.via.length) delete cur.via; }
              delete cur.bend;
              handMade();
            });
            ui.snack(cur.via ? 'Point retiré' : 'Tracé sans détour');
          } else if (cur && cur[which]) { mutate(() => { delete cur[which]; handMade(); }); ui.snack('Ancre automatique'); }
          return;
        }
        st.lastEhTap = { w: which, t: now };
        gesture = { type: 'edge-handle', which, edgeId: st.selEdge, start: { x: e.clientX, y: e.clientY }, moved: false, id: e.pointerId };
        st.ehDrag = which; // anticipation : la poignée s'écrase à la prise
        positionHandles();
        return;
      }
      const nodeId = hitNode(e.target);
      if (nodeId && e.target.closest('[data-resize]') && !ro() && !st.masked && !st.steps && !st.linking) {
        const n = S.node(map, nodeId), s = size(n), now = Date.now();
        // double-clic sur la poignée : retour à la taille automatique
        if (st.lastResizeTap && st.lastResizeTap.id === nodeId && now - st.lastResizeTap.t < 350) {
          st.lastResizeTap = null;
          if (n.w || n.h) mutate(() => { delete n.w; delete n.h; });
          return;
        }
        st.lastResizeTap = { id: nodeId, t: now };
        gesture = { type: 'resize', nodeId, start: { x: e.clientX, y: e.clientY }, moved: false, id: e.pointerId, w0: s.w, h0: s.h, tw: false, th: false };
        const el = st.els.get(nodeId);
        if (el) el.classList.add('resizing'); // anticipation : la poignée s'écrase à la prise
        return;
      }
      const handle = e.target.closest('[data-handle]');
      const collapseBtn = e.target.closest('.node-collapse');
      const edgeId = e.target.dataset?.edge || e.target.closest('.edge-label')?.dataset.edge;
      const logicFrom = e.target.closest('.edge-label')?.dataset.logicFrom;
      if (logicFrom && !nodeId) {
        gesture = { type: 'logic', from: logicFrom, anchor: e.target.closest('.edge-label'), start: { x: e.clientX, y: e.clientY }, id: e.pointerId };
        return;
      }
      const start = { x: e.clientX, y: e.clientY };

      if (handle && nodeId) {
        gesture = { type: 'connect', from: nodeId, start, moved: false, id: e.pointerId };
        return;
      }
      if (collapseBtn && nodeId) {
        gesture = { type: 'tap-collapse', id: e.pointerId, nodeId, start };
        return;
      }
      if (nodeId && e.target.closest('.node-go') && !st.linking && !(e.shiftKey || e.metaKey || e.ctrlKey)) {
        gesture = { type: 'tap-ref', id: e.pointerId, nodeId, start };
        return;
      }
      if (nodeId && e.target.closest('.node-has-note') && !st.linking && !st.masked && !(e.shiftKey || e.metaKey || e.ctrlKey)) {
        gesture = { type: 'tap-note', id: e.pointerId, nodeId, start };
        return;
      }
      if (nodeId) {
        const n = S.node(map, nodeId);
        gesture = { type: 'node', nodeId, start, moved: false, id: e.pointerId, shift: e.shiftKey || e.metaKey || e.ctrlKey, alt: e.altKey, pointerType: e.pointerType };
        if (e.pointerType !== 'mouse') {
          longPress = setTimeout(() => {
            if (!gesture || gesture.moved || gesture.nodeId !== nodeId) return;
            gesture.type = 'none';
            if (navigator.vibrate) navigator.vibrate(12);
            if (!st.sel.has(nodeId)) select(nodeId);
            const el = st.els.get(nodeId);
            if (el) nodeMenu(el, n);
          }, 480);
        }
        return;
      }
      if (edgeId) {
        gesture = { type: 'edge', edgeId, start, id: e.pointerId, joinAnchor: e.target.closest('.join-label') };
        return;
      }
      // fond
      const shiftMarquee = e.shiftKey && e.pointerType === 'mouse';
      gesture = shiftMarquee
        ? { type: 'marquee', start, id: e.pointerId, moved: false }
        : { type: 'pan', start, view: { ...st.view }, id: e.pointerId, moved: false, pointerType: e.pointerType };
      if (!shiftMarquee && e.pointerType !== 'mouse') {
        longPress = setTimeout(() => {
          if (!gesture || gesture.moved || gesture.type !== 'pan') return;
          gesture.type = 'none';
          if (navigator.vibrate) navigator.vibrate(12);
          const p = toWorld(start.x, start.y);
          const anchor = h('span', { style: { position: 'fixed', left: start.x + 'px', top: start.y + 'px', width: '1px', height: '1px' } });
          document.body.appendChild(anchor);
          ui.menu(anchor, [
            ro() ? null : { label: 'Nouveau nœud ici', icon: 'plus', onClick: () => addFree({ x: p.x - 60, y: p.y - 20 }) },
            ro() ? null : { label: 'Ranger la carte', icon: 'tidy', onClick: tidy },
            { label: 'Ajuster à l’écran', icon: 'fit', onClick: () => fit() },
          ].filter(Boolean), { align: 'start' });
          setTimeout(() => anchor.remove(), 300);
        }, 520);
      }
    }

    function onMove(e) {
      if (!pointers.has(e.pointerId)) {
        if (e.pointerType === 'mouse') canvas.classList.remove('kbd');
        return;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture && gesture.type === 'pinch') { updatePinch(); return; }
      if (!gesture || gesture.id !== e.pointerId) return;
      const dx = e.clientX - gesture.start.x, dy = e.clientY - gesture.start.y;
      const thresh = e.pointerType === 'mouse' ? 3 : 8;
      if (!gesture.moved && Math.hypot(dx, dy) > thresh) {
        gesture.moved = true;
        clearTimeout(longPress);
        onDragStart(e);
      }
      if (!gesture.moved) return;

      if (gesture.type === 'pan') {
        // suivi 1:1 du doigt, aucun easing pendant le geste
        st.view.x = gesture.view.x + dx;
        st.view.y = gesture.view.y + dy;
        panVel.add(e.clientX, e.clientY);
        applyView();
      } else if (gesture.type === 'node') {
        const k = st.view.k;
        const ddx = (e.clientX - gesture.last.x) / k, ddy = (e.clientY - gesture.last.y) / k;
        gesture.last = { x: e.clientX, y: e.clientY };
        for (const id of gesture.moving) {
          const n = S.node(map, id);
          n.x += ddx; n.y += ddy;
          const el = st.els.get(id);
          if (el) el.style.transform = `translate(${n.x}px, ${n.y}px)`;
        }
        st.fastEdges = true; renderEdges(); st.fastEdges = false;
        autoPan(e);
      } else if (gesture.type === 'resize') {
        const n = S.node(map, gesture.nodeId), el = st.els.get(gesture.nodeId);
        if (!n || !el) return;
        const k = st.view.k, Z = S.SIZE;
        // un axe ne bouge que s'il a vraiment été tiré : élargir seul ne fige pas la hauteur
        if (Math.abs(dx) / k > 4) gesture.tw = true;
        if (Math.abs(dy) / k > 4) gesture.th = true;
        if (gesture.tw) n.w = Math.round(U.clamp(gesture.w0 + dx / k, Z.w[0], Z.w[1]));
        if (gesture.th) n.h = Math.round(U.clamp(gesture.h0 + dy / k, Z.h[0], Z.h[1]));
        if (n.w) { el.style.width = n.w + 'px'; el.classList.add('sized-w'); }
        if (n.h) el.style.minHeight = n.h + 'px';
        st.sizes.set(n.id, { w: el.offsetWidth, h: el.offsetHeight });
        st.fastEdges = true; renderEdges(); st.fastEdges = false;
        positionCtx();
      } else if (gesture.type === 'join-drag') {
        const members = map.edges.filter((x) => x.join === gesture.join);
        const gm = st.jgeo && st.jgeo.get('j:' + gesture.join);
        if (!members.length || !gm) return;
        const p = toWorld(e.clientX, e.clientY);
        const off = { x: Math.round(p.x + gesture.grab[0] - gm.auto[0]), y: Math.round(p.y + gesture.grab[1] - gm.auto[1]) };
        for (const x of members) { if (off.x || off.y) x.jxy = { ...off }; else delete x.jxy; }
        st.fastEdges = true; renderEdges(); st.fastEdges = false;
        autoPan(e);
      } else if (gesture.type === 'edge-handle') {
        const ex = map.edges.find((x) => x.id === gesture.edgeId);
        if (!ex) return;
        const p = toWorld(e.clientX, e.clientY);
        if (gesture.which[0] === 'v') {
          const i = +gesture.which.slice(1), L = R.layout, f = gesture.frame;
          ex.via[i] = L.toVia(f.s0, f.p2, [p.x, p.y]);
          // aligné sur ses voisins : il s'aimante (trait droit à cet endroit) — retiré au lâcher
          const P = [f.s0, ...ex.via.map((q) => L.viaPoint(f.s0, f.p2, q)), f.p2];
          const A = P[i], B = P[i + 2], vx = B[0] - A[0], vy = B[1] - A[1], l = Math.hypot(vx, vy) || 1;
          const off = Math.abs((p.x - A[0]) * vy - (p.y - A[1]) * vx) / l;
          const near = off < 8 / st.view.k;
          if (near !== !!gesture.straight) motion.haptic(6);
          gesture.straight = near;
          if (near) {
            const t = ((p.x - A[0]) * vx + (p.y - A[1]) * vy) / (l * l);
            ex.via[i] = L.toVia(f.s0, f.p2, [A[0] + vx * t, A[1] + vy * t]);
          }
        } else {
          const n = S.node(map, gesture.which === 'a1' ? ex.from : ex.to);
          const a = R.layout.nearestAnchor(n, size(n), [p.x, p.y]);
          const prev = ex[gesture.which];
          if (prev && (prev.s !== a.s || (a.t === 0.5) !== (prev.t === 0.5))) motion.haptic(6); // changement de bord ou milieu atteint
          // départ d'une branche de fourche : c'est le tronc de toute la fourche qui bouge — elle ne se détache pas
          if (gesture.which === 'a1' && !gesture.fork) { const fb = st.bundleOf && st.bundleOf.get(ex.id); gesture.fork = fb ? fb.edges.map((x) => x.id) : [ex.id]; }
          if (gesture.which === 'a1') for (const id of gesture.fork) { const y = map.edges.find((x) => x.id === id); if (y) y.a1 = a; }
          else ex[gesture.which] = a;
        }
        st.fastEdges = true; renderEdges(); st.fastEdges = false;
        positionCtx();
      } else if (gesture.type === 'connect') {
        const from = S.node(map, gesture.from);
        const s = size(from);
        const p = toWorld(e.clientX, e.clientY);
        const p1 = p.x >= from.x + s.w / 2 ? [from.x + s.w, from.y + s.h / 2] : [from.x, from.y + s.h / 2];
        const d1 = p.x >= from.x + s.w / 2 ? [1, 0] : [-1, 0];
        tempEdge.setAttribute('d', curve(p1, d1, [p.x, p.y], [-d1[0], 0]).d);
        const over = hitNode(document.elementFromPoint(e.clientX, e.clientY) || canvas);
        for (const [id, el] of st.els) el.classList.toggle('drop-target', id === over && id !== gesture.from);
        if (over && over !== gesture.from && over !== gesture.over) motion.haptic(6); // seuil franchi
        gesture.over = over;
        autoPan(e);
      } else if (gesture.type === 'marquee') {
        const r = canvas.getBoundingClientRect();
        const x0 = Math.min(gesture.start.x, e.clientX) - r.left, y0 = Math.min(gesture.start.y, e.clientY) - r.top;
        Object.assign(marquee.style, { left: x0 + 'px', top: y0 + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' });
        marquee.hidden = false;
        const a = toWorld(Math.min(gesture.start.x, e.clientX), Math.min(gesture.start.y, e.clientY));
        const b = toWorld(Math.max(gesture.start.x, e.clientX), Math.max(gesture.start.y, e.clientY));
        st.sel.clear();
        for (const n of map.nodes) {
          if (!st.els.has(n.id)) continue;
          const s = size(n);
          if (n.x < b.x && n.x + s.w > a.x && n.y < b.y && n.y + s.h > a.y) st.sel.add(n.id);
        }
        st.primary = [...st.sel][0] || null;
        for (const [id, el] of st.els) el.classList.toggle('selected', st.sel.has(id));
      }
    }

    function onDragStart(e) {
      // glisser depuis l'icône de note déplace le nœud, comme ailleurs sur le nœud
      if (gesture.type === 'tap-note' || gesture.type === 'tap-ref') Object.assign(gesture, { type: 'node', shift: false, alt: e.altKey, pointerType: e.pointerType });
      if ((gesture.type === 'node' || gesture.type === 'connect') && ro()) {
        // lecture seule : on ne déplace pas le nœud, on fait glisser la carte
        Object.assign(gesture, { type: 'pan', view: { ...st.view } });
        canvas.classList.add('is-panning');
        return;
      }
      if (gesture.type === 'resize') {
        st.undo.push(snapshot()); st.redo = []; st.coalesce = null;
        canvas.classList.add('is-resizing');
        return;
      }
      if (gesture.type === 'edge' && !st.linking && !st.masked && !ro()) {
        // jonction : la pastille, le point ou une branche se glissent → le point de fusion se déplace
        const jx = map.edges.find((x) => x.id === gesture.edgeId);
        const gm = jx && jx.join && st.jgeo && st.jgeo.get('j:' + jx.join);
        if (gm) {
          if (st.selEdge !== jx.id) { st.sel.clear(); st.primary = null; st.selEdge = jx.id; render(); renderPane(); }
          st.undo.push(snapshot()); st.redo = []; st.coalesce = null;
          const p = toWorld(gesture.start.x, gesture.start.y);
          // prise relative : le point ne saute pas sous le doigt
          Object.assign(gesture, { type: 'join-drag', join: jx.join, grab: [gm.J[0] - p.x, gm.J[1] - p.y] });
          canvas.classList.add('is-eh');
          return;
        }
      }
      if (gesture.type === 'edge' && !st.linking && !st.masked && !ro()) {
        // tirer le trait lui-même : il se déforme là où on l'a saisi (un point de passage naît sous le doigt)
        if (st.selEdge !== gesture.edgeId) { st.sel.clear(); st.primary = null; st.selEdge = gesture.edgeId; render(); renderPane(); }
        const ex = map.edges.find((x) => x.id === gesture.edgeId), g = ex && edgeGeom(ex);
        if (!g) { gesture.type = 'none'; return; }
        const p = toWorld(gesture.start.x, gesture.start.y);
        Object.assign(gesture, { type: 'edge-handle', which: 'v' + R.layout.viaInsertAt(g.s0, g.p2, g.vp, [p.x, p.y]), insert: [p.x, p.y], moved: true });
      }
      if (gesture.type === 'edge-handle') {
        const ex = map.edges.find((x) => x.id === gesture.edgeId), g = ex && edgeGeom(ex);
        if (!g) { gesture.type = 'none'; st.ehDrag = null; return; }
        st.undo.push(snapshot()); st.redo = []; st.coalesce = null;
        let w = gesture.which;
        if (w[0] === 'g') { w = 'v' + w.slice(1); gesture.insert = g.ghosts[+gesture.which.slice(1)]; }
        if (w[0] === 'v') {
          // les ancres se figent : les points se mesurent dans un repère qui ne bouge plus
          // (branche de fourche : le départ reste la jonction, on ne fige que l'arrivée)
          gesture.frame = freezeVia(ex, g);
          if (gesture.insert) {
            if (ex.via.length >= 12) { gesture.type = 'none'; st.ehDrag = null; ui.snack('12 points au plus'); return; }
            ex.via.splice(+w.slice(1), 0, R.layout.toVia(gesture.frame.s0, gesture.frame.p2, gesture.insert));
            motion.haptic(8);
          }
          gesture.which = w; st.ehDrag = w;
        }
        canvas.classList.add('is-eh');
        positionHandles();
        return;
      }
      if (gesture.type === 'node') {
        if (st.masked || st.steps || st.linking) { gesture.type = 'none'; return; }
        const id = gesture.nodeId;
        if (!st.sel.has(id)) { st.sel = new Set([id]); st.primary = id; st.selEdge = null; render(); renderPane(); }
        st.undo.push(snapshot()); st.redo = []; st.coalesce = null;
        const moving = new Set();
        for (const s of st.sel) { moving.add(s); if (!gesture.alt) for (const d of S.descendants(map, s)) moving.add(d); }
        gesture.moving = [...moving].filter((i) => st.els.has(i) || S.node(map, i));
        // apprentissage : on garde la disposition d'avant pour comparer avec la correction
        if (R.learn && map.layout === 'tree') gesture.before = Object.fromEntries(map.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
        gesture.last = { x: e.clientX, y: e.clientY };
        for (const i of gesture.moving) { const el = st.els.get(i); if (el) el.classList.add('dragging'); }
        canvas.classList.add('is-dragging');
        positionCtx();
      } else if (gesture.type === 'pan') {
        canvas.classList.add('is-panning');
      }
    }

    let panRaf = null;
    function autoPan(e) {
      const r = canvas.getBoundingClientRect();
      const m = 40;
      let vx = 0, vy = 0;
      if (e.clientX < r.left + m) vx = 10; else if (e.clientX > r.right - m) vx = -10;
      if (e.clientY < r.top + m) vy = 10; else if (e.clientY > r.bottom - m) vy = -10;
      cancelAnimationFrame(panRaf);
      if (!vx && !vy) return;
      const step = () => {
        if (!gesture || !gesture.moved) return;
        st.view.x += vx; st.view.y += vy;
        if (gesture.type === 'node') {
          for (const id of gesture.moving) {
            const n = S.node(map, id); n.x -= vx / st.view.k; n.y -= vy / st.view.k;
            const el = st.els.get(id); if (el) el.style.transform = `translate(${n.x}px, ${n.y}px)`;
          }
          renderEdges();
        }
        applyView();
        panRaf = requestAnimationFrame(step);
      };
      panRaf = requestAnimationFrame(step);
    }

    function onUp(e) {
      clearTimeout(longPress);
      cancelAnimationFrame(panRaf);
      const g = gesture;
      pointers.delete(e.pointerId);
      if (g && g.type === 'pinch') {
        if (pointers.size < 2) { gesture = null; canvas.classList.remove('is-panning'); }
        return;
      }
      if (!g || g.id !== e.pointerId) return;
      gesture = null;
      canvas.classList.remove('is-dragging', 'is-panning', 'is-resizing', 'is-eh');

      if (g.type === 'edge-handle') {
        st.ehDrag = null;
        if (g.moved && g.straight && g.which[0] === 'v') {
          // lâché dans l'alignement : le point disparaît, le trait se tend
          const ex = map.edges.find((x) => x.id === g.edgeId);
          if (ex && ex.via) { ex.via.splice(+g.which.slice(1), 1); if (!ex.via.length) delete ex.via; }
        }
        if (g.moved) {
          handMade();
          // follow-through : la poignée relâchée rebondit avant de se poser (transition ressort)
          S.normalizeGroups(map.edges);
          S.touchMap(map, 'edit');
          updateHistoryBtns();
          render();
          if (st.edgeSheet) st.edgeSheet();
        } else positionHandles();
        return;
      }
      if (g.type === 'join-drag') {
        handMade();
        S.normalizeGroups(map.edges);
        S.touchMap(map, 'edit');
        updateHistoryBtns();
        render();
        if (st.edgeSheet) st.edgeSheet();
        motion.haptic(8);
        return;
      }
      if (g.type === 'resize') {
        const el = st.els.get(g.nodeId);
        if (el) {
          el.classList.remove('resizing');
          // follow-through : le nœud se pose avec un léger rebond
          if (g.moved && !motion.reduced()) el.animate([{ scale: 1.025 }, { scale: 0.995 }, { scale: 1 }], { duration: 350, easing: 'cubic-bezier(.42,1.67,.21,.9)' });
        }
        if (g.moved) {
          st.sizes.delete(g.nodeId);
          S.touchMap(map, 'edit');
          updateHistoryBtns();
          render();
          if (st.styleSheet) st.styleSheet();
        }
        return;
      }
      if (g.type === 'pan') {
        if (!g.moved) { if (st.steps) stepBy(1); else onTapBackground(e); }
        else {
          // conservation du momentum : la carte continue sur sa lancée puis ralentit
          const v = panVel.get();
          flingStop = motion.decay({
            velocity: v, rate: 0.994,
            onUpdate: (dx, dy) => { st.view.x += dx; st.view.y += dy; applyView(); },
            onDone: () => { flingStop = null; },
          });
        }
      } else if (g.type === 'node') {
        if (g.moved) {
          // dépôt : le nœud redescend avec un ressort amorti (transition CSS --ease-settle)
          for (const i of g.moving) { const el = st.els.get(i); if (el) el.classList.remove('dragging'); }
          // dépôt sur un autre nœud ? (Maj) → rattacher
          for (const id of g.moving) { const n = S.node(map, id); n.x = Math.round(n.x); n.y = Math.round(n.y); }
          handMade();
          if (g.before && R.learn) {
            try { R.learn.observe(R.layout.treeView(map), g.before, Object.fromEntries(map.nodes.map((n) => [n.id, { x: n.x, y: n.y }])), g.moving, sizeFn, viewportSize()); } catch (err) { /* l'apprentissage ne bloque jamais l'édition */ }
          }
          S.touchMap(map, 'edit');
          updateHistoryBtns();
          render();
        } else onTapNode(g.nodeId, e, g);
      } else if (g.type === 'connect') {
        if (ro()) { onTapNode(g.from, e, { shift: false }); return; }
        tempEdge.setAttribute('d', '');
        for (const el of st.els.values()) el.classList.remove('drop-target');
        if (!g.moved) addChild(g.from);
        else if (g.over && g.over !== g.from) connect(g.from, g.over);
        else {
          const p = toWorld(e.clientX, e.clientY);
          const from = S.node(map, g.from);
          addChild(g.from, { at: { x: Math.round(p.x - (p.x < from.x ? 140 : 0)), y: Math.round(p.y - 20) } });
        }
      } else if (g.type === 'tap-collapse') {
        toggleCollapse(g.nodeId);
      } else if (g.type === 'tap-ref') {
        const ref = refTarget(S.node(map, g.nodeId) || {});
        if (ref && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < 10) { flushEdit(); R.app.go(ref.href); }
      } else if (g.type === 'tap-note') {
        clearTimeout(st.noteTimer);
        if (Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < 10) openNote(g.nodeId);
      } else if (g.type === 'edge') {
        if (st.linking || st.masked || st.steps || ro()) return;
        selectEdge(g.edgeId);
        // pastille (ou point) d'une jonction : libellé, ET / OU, apparence, point de fusion, détacher, séparer
        const je = g.joinAnchor && map.edges.find((x) => x.id === g.edgeId);
        if (je && je.join) ui.menu(g.joinAnchor, joinMenuItems(je, g.joinAnchor));
      } else if (g.type === 'logic') {
        if (st.linking || st.masked || st.steps || ro()) return;
        const p = S.node(map, g.from);
        if (p) { select(p.id); logicMenu(g.anchor, p); }
      } else if (g.type === 'marquee') {
        marquee.hidden = true;
        render(); renderPane();
      }
    }
    function onCancel(e) {
      clearTimeout(longPress);
      pointers.delete(e.pointerId);
      if (gesture && gesture.type === 'node' && gesture.moved) {
        for (const i of gesture.moving) { const el = st.els.get(i); if (el) el.classList.remove('dragging'); }
        S.touchMap(map, 'edit');
      }
      if (gesture && gesture.type === 'resize') {
        const el = st.els.get(gesture.nodeId); if (el) el.classList.remove('resizing');
        if (gesture.moved) { st.sizes.delete(gesture.nodeId); S.touchMap(map, 'edit'); }
      }
      if (gesture && (gesture.type === 'edge-handle' || gesture.type === 'join-drag') && gesture.moved) S.touchMap(map, 'edit');
      st.ehDrag = null;
      tempEdge.setAttribute('d', '');
      marquee.hidden = true;
      if (pointers.size === 0) gesture = null;
      canvas.classList.remove('is-dragging', 'is-panning', 'is-resizing', 'is-eh');
      render();
    }

    function startPinch() {
      clearTimeout(longPress);
      if (gesture && gesture.type === 'node' && gesture.moved) {
        for (const i of gesture.moving) { const el = st.els.get(i); if (el) el.classList.remove('dragging'); }
        S.touchMap(map, 'edit');
      }
      tempEdge.setAttribute('d', '');
      const [a, b] = [...pointers.values()];
      gesture = { type: 'pinch', d0: Math.hypot(b.x - a.x, b.y - a.y), c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: { ...st.view }, moved: true };
      canvas.classList.add('is-panning');
    }
    function updatePinch() {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return;
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const g = gesture;
      const r = canvas.getBoundingClientRect();
      const k = U.clamp(g.view.k * (d / g.d0), MIN_K, MAX_K);
      const wx = (g.c0.x - r.left - g.view.x) / g.view.k, wy = (g.c0.y - r.top - g.view.y) / g.view.k;
      st.view.k = k;
      st.view.x = c.x - r.left - wx * k;
      st.view.y = c.y - r.top - wy * k;
      applyView();
    }

    function onWheel(e) {
      e.preventDefault();
      if (camStop) { camStop(); camStop = null; }
      if (flingStop) { flingStop(); flingStop = null; }
      const isMouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY) && !e.shiftKey);
      if (e.ctrlKey || e.metaKey || isMouseWheel) {
        const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        zoomAt(e.clientX, e.clientY, Math.exp(-dy * (e.ctrlKey && !isMouseWheel ? 0.01 : 0.0018)));
      } else {
        st.view.x -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
        st.view.y -= e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        applyView();
      }
    }

    function onTapNode(id, e, g) {
      const now = Date.now();
      const dbl = st.lastTap && st.lastTap.id === id && now - st.lastTap.t < 350;
      st.lastTap = { id, t: now };
      if (st.masked) { reveal(id); return; }
      if (st.steps) { select(id); openNote(id); return; }
      if (st.linking) { togglePick(id); return; }
      if (g.shift || st.multi) { select(id, { toggle: true }); if (!st.sel.size) st.multi = false; return; }
      clearTimeout(st.noteTimer);
      if (dbl) { st.lastTap = null; select(id); if (ro()) openNote(id); else startEdit(id); return; }
      // 2e toucher sur le nœud déjà sélectionné → sa note (après la fenêtre du double-toucher)
      const again = st.sel.size === 1 && st.sel.has(id) && !st.selEdge;
      select(id);
      if (again) st.noteTimer = setTimeout(() => { if (!st.destroyed && !st.editing && st.sel.has(id)) openNote(id); }, 360);
    }
    function onTapBackground(e) {
      const now = Date.now();
      const dbl = st.lastTap && st.lastTap.id === '__bg' && now - st.lastTap.t < 350 && Math.hypot(e.clientX - st.lastTap.x, e.clientY - st.lastTap.y) < 30;
      st.lastTap = { id: '__bg', t: now, x: e.clientX, y: e.clientY };
      if (st.linking) return; // en sélection multiple, un toucher dans le vide n'annule pas
      if (dbl && !st.masked && !st.steps && !ro()) {
        st.lastTap = null;
        const p = toWorld(e.clientX, e.clientY);
        addFree({ x: Math.round(p.x - 60), y: Math.round(p.y - 20) }, map.nodes.length ? 'idee' : 'notion');
        return;
      }
      if (st.sel.size || st.selEdge) select(null);
    }
    function onContext(e) {
      e.preventDefault();
      const id = hitNode(e.target);
      if (id) {
        if (!st.sel.has(id)) select(id);
        const anchor = h('span', { style: { position: 'fixed', left: e.clientX + 'px', top: e.clientY + 'px', width: '1px', height: '1px' } });
        document.body.appendChild(anchor);
        nodeMenu(anchor, S.node(map, id));
        setTimeout(() => anchor.remove(), 300);
      } else if (e.pointerType === 'mouse' || !e.pointerType) {
        const p = toWorld(e.clientX, e.clientY);
        const anchor = h('span', { style: { position: 'fixed', left: e.clientX + 'px', top: e.clientY + 'px', width: '1px', height: '1px' } });
        document.body.appendChild(anchor);
        ui.menu(anchor, [
          ro() ? null : { label: 'Nouveau nœud ici', icon: 'plus', onClick: () => addFree({ x: p.x - 60, y: p.y - 20 }) },
          ro() ? null : { label: 'Ranger la carte', icon: 'tidy', hint: 'R', onClick: tidy },
          { label: 'Ajuster à l’écran', icon: 'fit', hint: 'F', onClick: () => fit() },
          { label: st.steps ? 'Quitter le pas à pas' : 'Pas à pas', icon: 'play', hint: 'V', onClick: toggleSteps },
          { label: st.masked ? 'Quitter la carte à trous' : 'Carte à trous', icon: 'eyeOff', hint: 'H', onClick: toggleMask },
          { label: st.rb ? 'Quitter l’exercice' : 'Reconstruire la carte', icon: 'swap', onClick: toggleRebuild },
          ro() ? { divider: true } : null,
          ro() ? { label: 'Autoriser les modifications', icon: 'lockOpen', onClick: () => S.setReadOnly(map.id, false) } : null,
        ].filter(Boolean), { align: 'start' });
        setTimeout(() => anchor.remove(), 300);
      }
    }

    /* ------------------------------------------------------------------ */
    /* Clavier                                                            */
    /* ------------------------------------------------------------------ */
    function onKey(e) {
      if (st.destroyed || U.$('.dialog') || U.$('.menu.in') || U.$('.search')) return;
      if (U.isTyping()) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key;
      if (k.startsWith('Arrow') || k === 'Tab' || k === 'Enter') canvas.classList.add('kbd');
      if (mod && k.toLowerCase() === 'z') { e.preventDefault(); if (ro()) return; e.shiftKey ? redo() : undo(); return; }
      if (mod && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && k.toLowerCase() === 'a' && st.mode === 'map') { e.preventDefault(); st.sel = new Set([...st.els.keys()]); st.primary = [...st.sel][0] || null; render(); renderPane(); return; }
      if (e.altKey && !mod && /^Digit[1-5]$/.test(e.code) && st.mode === 'map' && !st.masked && primaryNode()) {
        // Alt 1–5 : Chapitre, Section, Sous-section, Paragraphe, Leçon (les chiffres seuls restent aux 9 types historiques)
        e.preventDefault();
        setType(st.sel.size ? [...st.sel] : [primaryNode().id], S.STRUCT_ORDER[+e.code.slice(5) - 1]);
        return;
      }
      if (mod || e.altKey) return;
      const a = document.activeElement;
      const inCanvas = !a || a === document.body || a.id === 'view' || a === canvas || canvas.contains(a);
      if (!inCanvas && (k === 'Tab' || k === 'Enter' || k === ' ' || k.startsWith('Arrow'))) return;
      if (k === 'p' || k === 'P') { e.preventDefault(); setMode(st.mode === 'map' ? 'plan' : 'map'); return; }
      if (st.mode !== 'map') return;
      if (st.linking && k === 'Enter') { e.preventDefault(); finishLinking(); return; }
      if (k === 'Escape') {
        if (st.linking) stopLinking();
        else if (st.steps) toggleSteps();
        else if (st.rb) toggleRebuild();
        else if (st.masked) toggleMask();
        else if (isPaneShown() && paneMode() !== 'docked') closePane();
        else select(null);
        return;
      }
      if (st.rb) { if (k === 'f' || k === 'F') { e.preventDefault(); fit(); } return; }
      if (k === 'v' || k === 'V') { e.preventDefault(); toggleSteps(); return; }
      if (st.steps) {
        if (k === 'ArrowRight' || k === ' ' || k === 'Enter' || k === 'n' || k === 'N') { e.preventDefault(); stepBy(1); return; }
        if (k === 'ArrowLeft' || k === 'Backspace') { e.preventDefault(); stepBy(-1); return; }
        if (k === 'a' || k === 'A') { e.preventDefault(); stepAuto(); return; }
        if (k === 'f' || k === 'F') { e.preventDefault(); fit(); return; }
        if (k === '+' || k === '=') { e.preventDefault(); zoomTo(st.view.k * 1.25); return; }
        if (k === '-' || k === '_') { e.preventDefault(); zoomTo(st.view.k / 1.25); return; }
        return;
      }
      if (k === 'h' || k === 'H') { e.preventDefault(); toggleMask(); return; }
      if (st.masked && st.holes) {
        const H = st.holes;
        if (H.pending && (k === '1' || k === '2')) { e.preventDefault(); gradeHole(k === '1' ? 'ko' : 'ok'); return; }
        if (!H.pending && (k === ' ' || k === 'Enter') && H.cur && !st.revealed.has(H.cur)) { e.preventDefault(); reveal(H.cur); return; }
        if (k === 'n' || k === 'N' || k === 'ArrowRight') { e.preventDefault(); nextHole(); return; }
      }
      if (k === 'f' || k === 'F') { e.preventDefault(); fit(); return; }
      if (k === 'r' || k === 'R') { e.preventDefault(); tidy(); return; }
      if (k === '+' || k === '=') { e.preventDefault(); zoomTo(st.view.k * 1.25); return; }
      if (k === '-' || k === '_') { e.preventDefault(); zoomTo(st.view.k / 1.25); return; }
      if (k === '0') { e.preventDefault(); zoomTo(1); return; }
      if (st.masked) return;
      const n = primaryNode();
      if (st.selEdge && (k === 'Delete' || k === 'Backspace')) { e.preventDefault(); deleteEdge(st.selEdge); return; }
      if (!n) {
        if (k === 'Tab' || k === 'Enter' || k.startsWith('Arrow')) {
          e.preventDefault();
          const r = S.roots(map)[0];
          if (r) { select(r.id); ensureVisible(r.id); }
        }
        return;
      }
      // lecture seule : Entrée / Espace lisent la note ; les touches d'édition sont refusées (gardes)
      if (ro() && (k === 'Enter' || k === ' ')) { e.preventDefault(); openPane(false); return; }
      if (k === 'Tab') { e.preventDefault(); if (e.shiftKey) { const p = S.parentOf(map, n.id); if (p) addSibling(p.id); } else addChild(n.id); return; }
      if (k === 'Enter') { e.preventDefault(); addSibling(n.id); return; }
      if (k === 'F2') { e.preventDefault(); startEdit(n.id); return; }
      if (k === ' ') { e.preventDefault(); openPane(true); return; }
      if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteNodes(st.sel.size ? st.sel : [n.id]); return; }
      if (k === 'l' || k === 'L') { e.preventDefault(); startLinking(n.id); return; }
      if (k === 'a' || k === 'A') { e.preventDefault(); styleSheet(st.sel.size ? [...st.sel] : [n.id]); return; }
      if (k === '.') { e.preventDefault(); toggleCollapse(n.id); return; }
      if (/^[1-9]$/.test(k)) { e.preventDefault(); setType(st.sel.size ? [...st.sel] : [n.id], S.TYPE_ORDER[+k - 1]); return; }
      if (k.startsWith('Arrow')) { e.preventDefault(); navigate(n, k); return; }
    }
    document.addEventListener('keydown', onKey);

    function navigate(n, key) {
      const s = size(n);
      const cx = n.x + s.w / 2, cy = n.y + s.h / 2;
      // hiérarchique d'abord (←/→), spatial ensuite
      if (key === 'ArrowLeft') { const p = S.parentOf(map, n.id); if (p && p.x < n.x) { select(p.id); ensureVisible(p.id); return; } }
      if (key === 'ArrowRight' && !n.collapsed) {
        const ch = S.childrenOf(map, n.id);
        if (ch.length && ch[0].x > n.x) {
          const best = ch.reduce((a, b) => (Math.abs(b.y - n.y) < Math.abs(a.y - n.y) ? b : a));
          select(best.id); ensureVisible(best.id); return;
        }
      }
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
      let best = null, bestScore = Infinity;
      for (const o of map.nodes) {
        if (o.id === n.id || !st.els.has(o.id)) continue;
        const os = size(o);
        const dx = o.x + os.w / 2 - cx, dy = o.y + os.h / 2 - cy;
        const along = dx * dir[0] + dy * dir[1];
        if (along <= 4) continue;
        const across = Math.abs(dx * dir[1] + dy * dir[0]);
        const score = along + across * 2.5;
        if (score < bestScore) { bestScore = score; best = o; }
      }
      if (best) { select(best.id); ensureVisible(best.id); }
    }

    /* ------------------------------------------------------------------ */
    /* Panneau de note (inspecteur)                                       */
    /* ------------------------------------------------------------------ */
    function paneMode() {
      const w = window.innerWidth;
      return w >= 1200 ? 'docked' : w >= 600 ? 'side' : 'bottom';
    }
    function isPaneShown() {
      const m = paneMode();
      return m === 'docked' ? S.data.settings.paneOpen : st.paneOpen;
    }
    function applyPaneState(animate = true) {
      const m = paneMode();
      page.dataset.pane = m;
      const shown = isPaneShown() && st.mode === 'map';
      pane.classList.toggle('open', shown);
      page.classList.toggle('pane-open', shown);
      paneBtn.setAttribute('aria-pressed', String(shown));
      if (m === 'bottom') {
        pane.dataset.sheet = shown ? (st.sheet === 'closed' ? 'full' : st.sheet) : 'closed';
      } else pane.dataset.sheet = '';
      pane.style.transform = '';
      if (!animate) { pane.classList.add('no-anim'); requestAnimationFrame(() => pane.classList.remove('no-anim')); }
      positionCtx();
    }
    function openPane(focusNote) {
      const m = paneMode();
      const wasShown = isPaneShown();
      if (m === 'docked') { S.data.settings.paneOpen = true; S.save(); }
      else { st.paneOpen = true; if (m === 'bottom' && (st.sheet === 'closed' || st.steps)) st.sheet = st.steps ? 'half' : 'full'; } // la note s'ouvre en entier ; en pas à pas, à mi-hauteur (la carte reste visible au-dessus)
      if (m === 'docked' && closeAnim) {
        // interruption : la fermeture repart en arrière depuis sa position actuelle (aucun saut)
        closeAnim.reverse();
        closeAnim.reversing = true;
      }
      applyPaneState();
      if (m === 'docked' && !wasShown && !closeAnim && !motion.reduced()) {
        // la colonne s'ouvre d'un coup (layout), son contenu glisse : 240 ms ease-out
        paneInner.animate([{ translate: '24px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: motion.dur.md, easing: motion.css.out });
      }
      renderPane(true);
      const n = primaryNode();
      if (n) setTimeout(() => (st.steps ? focusHole(n.id) : ensureVisible(n.id)), 320);
      if (focusNote && !ro()) {
        st.noteTab = 'write';
        renderPane(true);
        // feuille du bas : pas de clavier d'office (il ferait défiler la feuille jusqu'à la note)
        if (m !== 'bottom') setTimeout(() => { const ta = pane.querySelector('.note-input'); if (ta) { ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); } }, 50);
      }
    }
    /** Ouvrir la note d'un nœud : Aperçu si elle existe (sans clavier), Écrire si elle est vide */
    function openNote(id) {
      const n = S.node(map, id);
      if (!n) return;
      if (!(st.sel.size === 1 && st.sel.has(id))) select(id);
      const empty = !n.note.trim();
      st.noteTab = empty && !ro() ? 'write' : 'read';
      openPane(empty && !ro() && paneMode() !== 'bottom');
      // la feuille s'ouvre en haut : type, titre, puis la note (jamais calée sur la note)
      paneInner.scrollTop = 0;
    }
    let closeAnim = null;
    function closePane() {
      const m = paneMode();
      if (document.activeElement && pane.contains(document.activeElement)) canvas.focus({ preventScroll: true });
      if (m === 'docked') {
        const apply = () => { S.data.settings.paneOpen = false; S.save(); applyPaneState(); };
        if (closeAnim) { if (closeAnim.reversing) { closeAnim.reverse(); closeAnim.reversing = false; } return; }
        if (motion.reduced() || !isPaneShown()) { apply(); return; }
        // sortie : 160 ms ease-in, puis la colonne se referme
        const a = paneInner.animate([{ translate: '0 0', opacity: 1 }, { translate: '32px 0', opacity: 0 }], { duration: motion.dur.sm, easing: motion.css.in });
        closeAnim = a;
        a.onfinish = () => { const reopened = a.reversing; closeAnim = null; if (!reopened) apply(); };
        return;
      }
      st.paneOpen = false; st.sheet = 'closed';
      applyPaneState();
    }
    function closePaneIfOverlay() { if (paneMode() !== 'docked' && st.paneOpen) closePane(); }
    function togglePane() {
      if (closeAnim) { closeAnim.reversing ? closePane() : openPane(false); return; }
      isPaneShown() ? closePane() : openPane(false);
    }

    function renderPane(force) {
      const n = primaryNode();
      const key = n ? n.id : st.selEdge ? 'e:' + st.selEdge : st.sel.size > 1 ? 'multi' : null;
      if (!force && key === st.paneFor) return;
      const changed = st.paneFor !== key;
      if (changed) st.noteTab = null;
      st.paneFor = key;
      const active = document.activeElement;
      if (active && pane.contains(active) && !force) return;
      const scroll = paneInner.scrollTop;
      U.clear(paneInner);
      // la cascade ne se joue qu'en changeant de nœud ; une mise à jour sur place reste immobile
      paneInner.classList.remove('swap');
      if (changed) { void paneInner.offsetWidth; paneInner.classList.add('swap'); }
      else requestAnimationFrame(() => { paneInner.scrollTop = scroll; });
      if (!n) { paneInner.appendChild(paneSummary()); return; }
      paneInner.appendChild(paneNode(n));
    }

    /** Légende des couleurs : seulement les types présents dans la carte (option Couleurs) */
    function paneLegend() {
      if (R.colors.settings().mode === 'off') return null;
      const present = S.TYPE_ORDER.filter((t) => map.nodes.some((n) => n.type === t));
      const rows = present.map((t) => ({ t, sw: R.colors.swatch(t), n: map.nodes.filter((x) => x.type === t).length })).filter((r) => r.sw);
      if (!rows.length) return null;
      return h('section.pane-legend',
        h('div.pane-legend-head', h('p.overline', 'Légende'),
          ui.btn('Modifier', { icon: 'palette', variant: 'text', cls: 'btn-sm', onClick: () => R.colors.openDialog() })),
        h('ul.legend-list', rows.map((r) => h('li.legend-item',
          h('span.legend-dot', { style: { background: r.sw.bg, borderColor: r.sw.line } }),
          h('span.legend-l', S.TYPES[r.t].label), h('span.legend-n', String(r.n))))));
    }

    /** Sommaire : les chapitres, leçons et sections de la carte, dans l'ordre du plan */
    function paneToc() {
      if (!map.nodes.some((n) => S.isStruct(n.type))) return null;
      const nums = S.structNumbers(map);
      const rows = [];
      const seen = new Set();
      const walk = (n, depth) => {
        if (seen.has(n.id)) return;
        seen.add(n.id);
        const struct = S.isStruct(n.type);
        if (struct) {
          const bs = S.branchStats(map, n.id);
          rows.push(h('li', { style: { '--d': depth } },
            h('button.toc-item', { type: 'button', class: 'rank-' + S.TYPES[n.type].rank, onclick: () => {
              if (S.hiddenSet(map).has(n.id)) isolate(n); else { select(n.id); centerOn(n.id); }
            } },
              h('span.toc-k', S.kickerOf(map, n, nums)),
              h('span.toc-t', n.title || 'Sans titre'),
              bs.reviewable ? h('span.toc-p', { title: 'Maîtrise de la branche' }, Math.round(bs.progress * 100) + ' %') : null)));
        }
        for (const c of S.childrenOf(map, n.id)) walk(c, depth + (struct ? 1 : 0));
      };
      for (const r of S.roots(map)) walk(r, 0);
      return rows.length ? h('section.pane-toc', h('p.overline', 'Sommaire'), h('ol.toc-list', rows)) : null;
    }

    function paneHeader(titleText, extra) {
      return h('div.pane-head',
        typeof titleText === 'string' ? h('span.pane-overline', titleText) : titleText,
        h('div.pane-head-actions', extra || null, ui.iconBtn('close', { title: 'Fermer le panneau', onClick: closePane })));
    }

    function paneSummary() {
      const ms = S.mapStats(map);
      const c = course();
      return h('div.pane-body',
        paneHeader('Carte'),
        h('h2.pane-map-title', map.title),
        c ? h('a.pane-course', { href: '#/cours/' + c.id }, R.icon('folder', 16), c.title) : null,
        h('div.pane-stats',
          h('div.stat', h('span.stat-n', String(ms.nodes)), h('span.stat-l', ms.nodes > 1 ? 'nœuds' : 'nœud')),
          h('div.stat', h('span.stat-n', String(ms.reviewable)), h('span.stat-l', 'à réviser')),
          h('div.stat', h('span.stat-n', Math.round(ms.progress * 100) + ' %'), h('span.stat-l', 'maîtrise'))),
        ui.progress(ms.progress),
        ms.reviewable ? ui.btn('Réviser cette carte', { icon: 'cards', variant: 'tonal', cls: 'pane-cta', onClick: () => R.app.go('#/reviser/carte/' + map.id) }) : null,
        paneToc(),
        paneLegend(),
        h('div.pane-help',
          h('p.overline', 'Pour bien démarrer'),
          h('ul.help-list',
            h('li', h('b', 'Sélectionne'), ' un nœud pour écrire sa note.'),
            h('li', h('kbd', 'Tab'), ' ou ', h('b', '+'), ' pour décomposer, ', h('kbd', 'Entrée'), ' pour un frère.'),
            h('li', h('b', 'Glisse la poignée +'), ' vers un autre nœud pour les relier : un renvoi en pointillé (touche le lien pour en faire un lien hiérarchique).'),
            h('li', h('b', 'Double-clic'), ' dans le vide : nouveau nœud libre.'),
            h('li', h('kbd', 'H'), ' : carte à trous pour te tester.'))));
    }

    function paneNode(n) {
      const T = S.TYPES[n.type];
      const anc = S.ancestors(map, n.id);
      const kids = S.childrenOf(map, n.id);

      // titre
      const locked = ro();
      const titleIn = h('textarea.pane-title-input', { rows: 1, placeholder: placeholderFor(n), 'aria-label': 'Titre du nœud', spellcheck: 'true', readOnly: locked });
      titleIn.value = n.title;
      const autosize = () => { titleIn.style.height = 'auto'; titleIn.style.height = titleIn.scrollHeight + 'px'; };
      titleIn.addEventListener('input', () => {
        const v = titleIn.value.replace(/\n/g, ' ');
        if (v !== titleIn.value) titleIn.value = v;
        autosize();
        mutate(() => { n.title = v; }, { coalesce: 'title:' + n.id, pane: false });
      });
      titleIn.addEventListener('blur', () => { if (n.title !== n.title.trim()) { n.title = n.title.trim(); S.touchMap(map, 'edit'); render(); } });
      titleIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); noteIn.focus(); } if (e.key === 'Escape') { e.stopPropagation(); titleIn.blur(); canvas.focus(); } });
      requestAnimationFrame(autosize);

      // fil d'ariane
      const crumbs = anc.length ? h('nav.pane-crumbs', { 'aria-label': 'Ascendance' }, anc.map((a, i) => [
        i ? R.icon('chevronRight', 14) : null,
        h('button.pane-crumb', { type: 'button', onclick: () => { select(a.id); ensureVisible(a.id); } }, a.title || 'Sans titre'),
      ])) : null;

      // type & logique
      // pastille : couleur réelle du nœud (teinte choisie, sinon couleur du type)
      const hue = S.styleOf(n, map).color;
      const sw = R.colors.swatch(n.type);
      const dot = hue && S.HUES[hue] ? hueCss(hue) : sw ? sw.line || sw.bg : 'var(--on-surface-variant)';
      const typeChip = h('button.chip.type-chip', { type: 'button', 'aria-label': 'Type : ' + T.label + (locked ? '' : ' — changer'), disabled: locked },
        h('span.type-dot', { style: { background: dot } }), h('span', T.label), locked ? null : R.icon('chevronDown', 18));
      typeChip.addEventListener('click', () => typeMenu(typeChip, [n.id]));
      const logicSeg = h('div.segmented.seg-xs', { role: 'radiogroup', 'aria-label': 'Logique des éléments rattachés' },
        [[null, '—', 'Sans précision'], ['et', 'ET', 'Cumulatifs'], ['ou', 'OU', 'Alternatifs']].map(([v, l, t]) => {
          const b = h('button.seg-btn', { type: 'button', role: 'radio', 'aria-checked': String(n.logic === v), 'data-tip': t, disabled: locked }, l);
          b.addEventListener('click', () => setLogic(n.id, v));
          return b;
        }));
      ui.segIndicator(logicSeg, 'logic:' + n.id);

      // note
      const hasNote = !!n.note.trim();
      const tab = locked ? 'read' : st.noteTab || (hasNote ? 'read' : 'write');
      const noteIn = h('textarea.note-input', {
        placeholder: 'Écris ta note… (Markdown : **gras**, *italique*, ==surligné==, - liste, > citation, [[autre nœud]])',
        'aria-label': 'Note', spellcheck: 'true',
      });
      noteIn.value = n.note;
      // la rubrique « Sources » suit la note pendant l'écriture (sans reconstruire le panneau)
      const srcSlot = h('div.src-slot', sourcesSec(n, noteIn));
      const refreshSources = U.debounce(() => { if (srcSlot.isConnected) { U.clear(srcSlot); const sec = sourcesSec(n, noteIn); if (sec) srcSlot.appendChild(sec); } }, 300);
      noteIn.addEventListener('input', () => {
        mutate(() => { n.note = noteIn.value; }, { coalesce: 'note:' + n.id, pane: false });
        refreshSources();
      });
      noteIn.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); noteIn.blur(); canvas.focus({ preventScroll: true }); }
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); wrapSel(noteIn, '**', '**'); }
        if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); wrapSel(noteIn, '*', '*'); }
        if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); wrapSel(noteIn, '==', '=='); }
        if (e.key === 'Enter' && !e.shiftKey) continueList(e, noteIn);
        if (e.key === 'Tab') { e.preventDefault(); indentLine(noteIn, e.shiftKey); }
      });
      /* Aperçu : une page de lecture — repère de durée en tête, corps typographié (css/editor.css « Aperçu ») */
      const preview = h('div.note-preview');
      const paintPreview = () => {
        U.clear(preview);
        if (!n.note.trim()) {
          preview.appendChild(h('div.np-empty',
            h('span.np-empty-ic', R.icon('note', 24)),
            h('p.np-empty-t', locked ? 'Aucune note' : 'Pas encore de note'),
            locked ? null : h('p.np-empty-s', 'Définition, article, exemple : tout ce qui t’aide à retenir ce nœud.'),
            locked ? null : h('button.btn.btn-tonal.np-empty-cta', { type: 'button', onclick: () => switchTab('write', true) }, R.icon('edit', 18), h('span', 'Écrire la note'))));
          return;
        }
        const words = R.md.plain(n.note).split(/\s+/).filter(Boolean).length;
        const min = Math.max(1, Math.round(words / 200));
        const body = h('div.np-body.md');
        body.innerHTML = R.md.render(n.note);
        preview.append(h('div.np-meta', R.icon('clock', 14), h('span', `${min} min de lecture`), h('span.np-dot', '·'), h('span', `${words} mot${words > 1 ? 's' : ''}`)), body);
        // toucher un tableau le rouvre dans la grille (les liens qu'il contient restent cliquables)
        if (!locked) for (const t of U.$$('.md-table[data-table]', preview)) {
          t.title = 'Toucher pour modifier le tableau';
          t.addEventListener('click', (ev) => { if (!ev.target.closest('a')) editTable(n, noteIn, +t.dataset.table); });
        }
        for (const a of U.$$('.md-wiki', preview)) {
          const target = map.nodes.find((x) => U.norm(x.title) === U.norm(a.dataset.wiki));
          if (!target) { a.classList.add('missing'); a.title = 'Aucun nœud de ce nom dans la carte'; }
          a.addEventListener('click', (ev) => { ev.preventDefault(); if (target) { select(target.id); centerOn(target.id); } });
        }
      };
      const fmt = h('div.note-fmt', { role: 'toolbar', 'aria-label': 'Mise en forme' },
        fmtBtn('bold', 'Gras (Ctrl B)', () => wrapSel(noteIn, '**', '**')),
        fmtBtn('italic', 'Italique (Ctrl I)', () => wrapSel(noteIn, '*', '*')),
        fmtBtn('highlight', 'Surligner (Ctrl E)', () => wrapSel(noteIn, '==', '==')),
        fmtBtn('heading', 'Intertitre', () => prefixLine(noteIn, '## ')),
        fmtBtn('bullet', 'Liste', () => prefixLine(noteIn, '- ')),
        fmtBtn('quote', 'Citation (texte de loi)', () => prefixLine(noteIn, '> ')),
        fmtBtn('link', 'Lien vers un nœud [[…]]', () => wrapSel(noteIn, '[[', ']]')),
        fmtBtn('table', 'Tableau', () => tableAtCaret(n, noteIn)),
        fmtBtn('globe', 'Source (lien web)', () => addSource(n, noteIn, true)));
      const noteTabs = h('div.segmented.seg-sm', { role: 'tablist' },
        noteTabBtn('write', 'Écrire', 'edit'), noteTabBtn('read', 'Aperçu', 'eye'));
      ui.segIndicator(noteTabs, 'note-tab');
      const writeBody = h('div.note-write', fmt, noteIn);
      /* Écrire ↔ Aperçu : bascule sur place (fondu 160 ms), l'indicateur glisse */
      const switchTab = (v, focus) => {
        if (st.noteTab === v && noteBody.isConnected) return;
        st.noteTab = v;
        U.$$('.seg-btn', noteTabs).forEach((x) => x.setAttribute('aria-selected', String(x.dataset.tab === v)));
        noteTabs._place();
        if (v === 'read') paintPreview();
        const next = v === 'read' ? preview : writeBody;
        noteBody.replaceWith(next);
        noteBody = next;
        next.classList.remove('note-swap'); void next.offsetWidth; next.classList.add('note-swap');
        if (focus && v === 'write') noteIn.focus();
      };
      function noteTabBtn(v, l, ic) {
        const b = h('button.seg-btn', { type: 'button', role: 'tab', 'aria-selected': String(tab === v), dataset: { tab: v } }, R.icon(ic, 16), h('span', l));
        b.addEventListener('click', () => switchTab(v, true));
        return b;
      }
      let noteBody;
      if (!locked) preview.addEventListener('dblclick', () => switchTab('write', true));
      if (tab === 'read') { paintPreview(); noteBody = preview; }
      else noteBody = writeBody;

      // décomposition
      const addIn = h('input.decomp-input', { type: 'text', placeholder: kids.length ? 'Ajouter un élément…' : 'Décomposer : ajouter un élément…', 'aria-label': 'Ajouter un élément rattaché' });
      addIn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && addIn.value.trim()) {
          e.preventDefault();
          const t = addIn.value.trim();
          addChild(n.id, { title: t, edit: false });
          select(n.id);
          st.noteTab = tab;
          renderPane(true);
          setTimeout(() => { const i = pane.querySelector('.decomp-input'); if (i) i.focus(); }, 20);
        }
        if (e.key === 'Escape') { e.stopPropagation(); addIn.blur(); }
      });
      const struct = S.isStruct(n.type);
      const nums = S.structNumbers(map);
      const decomp = h('section.pane-sec',
        h('div.pane-sec-head', h('h3.pane-sec-title', struct ? 'Plan' : 'Décomposition'), kids.length > 1 && !struct ? logicSeg : null),
        kids.length ? h('ol.decomp-list', kids.map((c) => h('li',
          h('button.decomp-item', { type: 'button', onclick: () => { select(c.id); ensureVisible(c.id); } },
            n.logic ? h('span.decomp-logic', n.logic === 'et' ? 'ET' : 'OU') : null,
            S.TYPES[c.type].kicker ? h('span.decomp-kicker', S.kickerOf(map, c, nums)) : null,
            h('span.decomp-t', c.title || 'Sans titre'),
            c.note.trim() ? R.icon('note', 14) : null)))) : null,
        locked ? null : h('label.decomp-add', { class: kids.length ? 'joined' : null }, R.icon('plus', 20), addIn));

      // liens
      // renvois transversaux : ceux qui portent la hiérarchie dérivée sont déjà l'ascendance et la décomposition
      const links = map.edges.filter((e) => e.kind === 'link' && (e.from === n.id || e.to === n.id) && !S.isHierEdge(map, e));
      const linksSec = links.length ? h('section.pane-sec',
        h('h3.pane-sec-title', 'Renvois'),
        h('ul.link-list', links.map((e) => {
          const other = S.node(map, e.from === n.id ? e.to : e.from);
          return h('li', h('button.link-item', { type: 'button', onclick: () => { select(other.id); centerOn(other.id); } },
            h('span.link-dir', e.from === n.id ? '→' : '←'),
            e.label ? h('span.link-label', e.label) : null,
            h('span', other.title || 'Sans titre')),
          locked ? null : ui.iconBtn('close', { title: 'Supprimer le renvoi', cls: 'icon-btn-sm', onClick: () => deleteEdge(e.id) }));
        }))) : null;

      // révision
      const r = n.review;
      // carte avec exercices : le nœud se révise par les questions qui le couvrent
      const exs = map.exercises && map.exercises.length ? S.exercisesFor(map, n.id) : null;
      const reviewable = exs ? exs.length > 0 : S.isReviewable(map, n);
      const exLine = exs && exs.length ? `${U.plural(exs.length, 'exercice')} · ` : '';
      const revSec = h('section.pane-sec.pane-review',
        h('h3.pane-sec-title', 'Révision'),
        h('p.pane-review-line', ui.mastery(r.rating, 12),
          reviewable
            ? exLine + (r.rating ? `${S.RATINGS[r.rating].label} · ${r.due > Date.now() ? 'prochaine révision ' + dueLabel(r.due) : 'à réviser maintenant'}` : (exs ? 'jamais faits' : 'Jamais révisé — sera proposé en révision'))
            : exs ? 'Aucun exercice ne porte sur ce nœud.' : 'Ajoute une note ou des éléments rattachés pour en faire une carte de révision.'));

      const hint = kids.length <= 1 && !struct && n.logic ? h('span.pane-hint', n.logic === 'et' ? 'Cumulatifs (ET)' : 'Alternatifs (OU)') : null;

      // structure : bilan de toute la branche + raccourcis (réviser, isoler)
      let branchSec = null;
      if (struct) {
        const bs = S.branchStats(map, n.id);
        const acts = structMenuItems(n);
        branchSec = h('section.pane-sec.pane-branch',
          h('div.pane-stats',
            h('div.stat', h('span.stat-n', String(bs.nodes)), h('span.stat-l', bs.nodes > 1 ? 'éléments' : 'élément')),
            h('div.stat', h('span.stat-n', String(bs.due)), h('span.stat-l', 'à réviser')),
            h('div.stat', h('span.stat-n', Math.round(bs.progress * 100) + ' %'), h('span.stat-l', 'maîtrise'))),
          ui.progress(bs.progress),
          acts.length ? h('div.pane-branch-actions', acts.map((a, i) => ui.btn(a.label, { icon: a.icon, variant: i ? 'text' : 'tonal', onClick: a.onClick }))) : null);
      }

      const ref = refTarget(n);
      return h('div.pane-body',
        paneHeader(h('div.pane-head-lead', typeChip, struct ? h('span.pane-kicker', S.kickerOf(map, n, nums)) : null, hint),
          st.steps ? stepNav() : ui.iconBtn('target', { title: 'Centrer sur la carte', onClick: () => centerOn(n.id) })),
        h('div.pane-title-block', crumbs, titleIn),
        ref ? ui.btn(ref.label, { icon: 'chevronRight', variant: 'tonal', cls: 'pane-cta pane-ref', onClick: () => { flushEdit(); R.app.go(ref.href); } }) : null,
        branchSec,
        h('section.pane-sec.pane-note',
          h('div.pane-sec-head', h('h3.pane-sec-title', 'Note'), locked ? h('span.pane-ro', R.icon('lock', 14), 'Lecture seule') : noteTabs),
          h('div.note-card', noteBody)),
        srcSlot,
        decomp,
        linksSec,
        revSec);
    }
    function fmtBtn(icon, tip, act) {
      const b = h('button.fmt-btn', { type: 'button', 'aria-label': tip, 'data-tip': tip }, R.icon(icon, 18));
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.addEventListener('click', act);
      return b;
    }
    function dueLabel(t) {
      const d = Math.round((U.startOfDay(t) - U.startOfDay()) / U.DAY);
      return d <= 0 ? "aujourd'hui" : d === 1 ? 'demain' : `dans ${d} j`;
    }
    function fireInput(ta) { ta.dispatchEvent(new Event('input')); }

    /* ---- Tableaux & sources : on écrit dans la note (Markdown), via le champ de note
       pour garder un seul chemin d'écriture (annuler, sauvegarde, aperçu). ---- */
    /** Remplace la note et rafraîchit le panneau (aperçu compris) */
    function setNote(n, ta, value, caret) {
      ta.value = value;
      fireInput(ta);
      if (st.noteTab === 'write' && ta.isConnected) {
        ta.focus({ preventScroll: true });
        if (caret != null) ta.setSelectionRange(caret, caret);
      } else renderPane(true);
    }
    /** Le curseur est-il dans un tableau ? → le modifier ; sinon en créer un au curseur */
    function tableAtCaret(n, ta) {
      const line = ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
      const i = R.md.tables(ta.value).findIndex((t) => line >= t.start && line < t.end);
      editTable(n, ta, i >= 0 ? i : null);
    }
    async function editTable(n, ta, idx) {
      const list = R.md.tables(n.note);
      const t = idx != null ? list[idx] : null;
      const caret = ta.isConnected && st.noteTab === 'write' ? ta.selectionStart : n.note.length;
      const res = await ui.tableEditor(t ? { rows: t.rows, align: t.align, isNew: false } : {});
      if (!res || !S.node(map, n.id)) return;
      const v = n.note;
      if (t) {
        const lines = v.replace(/\r\n?/g, '\n').split('\n');
        const md = res.remove ? [] : R.md.tableToMd(res.rows, res.align).split('\n');
        lines.splice(t.start, t.end - t.start, ...md);
        setNote(n, ta, lines.join('\n').replace(/\n{3,}/g, '\n\n'));
        ui.snack(res.remove ? 'Tableau supprimé' : 'Tableau mis à jour', { duration: 1600 });
        return;
      }
      // nouveau tableau : sur ses propres lignes, séparé du texte par une ligne vide
      const before = v.slice(0, caret), after = v.slice(caret);
      const pre = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      const post = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
      const block = pre + R.md.tableToMd(res.rows, res.align) + post;
      setNote(n, ta, before + block + after, before.length + block.length);
    }
    /** Ajoute une source : titre + adresse → [titre](adresse) */
    async function addSource(n, ta, atCaret) {
      const inWrite = atCaret && ta.isConnected && st.noteTab === 'write';
      const s0 = inWrite ? ta.selectionStart : n.note.length, e0 = inWrite ? ta.selectionEnd : n.note.length;
      const picked = n.note.slice(s0, e0).trim();
      const v = await ui.form({
        title: 'Ajouter une source', icon: 'globe', ok: 'Ajouter', cls: 'm3-form', outlined: true,
        fields: [
          { key: 'url', label: 'Adresse', placeholder: 'https://www.legifrance.gouv.fr/…', icon: 'globe', required: true },
          { key: 'title', label: 'Titre', value: picked, placeholder: 'Ex. Cass. civ. 1re, 3 mai 2000', icon: 'type', support: 'Facultatif' },
        ],
      });
      if (!v || !S.node(map, n.id)) return;
      let url = v.url.trim();
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
      let host;
      try { host = new URL(url).hostname; if (!host.includes('.')) throw new Error(); } catch (_) { ui.snack('Adresse invalide — vérifie le lien.'); return; }
      const title = (v.title.trim() || host.replace(/^www\./, '')).replace(/[[\]]/g, '');
      const link = `[${title}](${url.replace(/\)/g, '%29').replace(/\s/g, '%20')})`;
      const val = n.note;
      if (inWrite) {
        setNote(n, ta, val.slice(0, s0) + link + val.slice(e0), s0 + link.length);
      } else {
        const sep = !val.trim() ? '' : val.endsWith('\n') ? '' : '\n';
        setNote(n, ta, (val.trim() ? val : '') + sep + link);
      }
      ui.snack('Source ajoutée', { duration: 1600 });
    }
    /** Rubrique « Sources » : tous les liens web de la note, au même endroit */
    function sourcesSec(n, ta) {
      const list = R.md.links(n.note);
      if (!list.length) return null;
      return h('section.pane-sec.pane-sources',
        h('div.pane-sec-head', h('h3.pane-sec-title', 'Sources'),
          ui.btn('Ajouter', { icon: 'plus', variant: 'text', cls: 'btn-sm', onClick: () => addSource(n, ta, false) })),
        h('ul.src-list', list.map((l) => h('li', h('a.src-item', { href: l.url, target: '_blank', rel: 'noopener' },
          R.icon('globe', 18),
          h('span.src-body', h('span.src-t', l.title), h('span.src-h', l.host)),
          R.icon('external', 16))))));
    }
    function wrapSel(ta, a, b) {
      const s = ta.selectionStart, e = ta.selectionEnd;
      const v = ta.value;
      const sel = v.slice(s, e) || '';
      ta.value = v.slice(0, s) + a + sel + b + v.slice(e);
      ta.focus();
      ta.setSelectionRange(s + a.length, s + a.length + sel.length);
      fireInput(ta);
    }
    function prefixLine(ta, p) {
      const s = ta.selectionStart;
      const v = ta.value;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      if (v.slice(ls, ls + p.length) === p) ta.value = v.slice(0, ls) + v.slice(ls + p.length);
      else ta.value = v.slice(0, ls) + p + v.slice(ls);
      ta.focus();
      const np = s + (ta.value.length - v.length);
      ta.setSelectionRange(np, np);
      fireInput(ta);
    }
    function continueList(e, ta) {
      const s = ta.selectionStart;
      const v = ta.value;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      const line = v.slice(ls, s);
      const m = line.match(/^(\s*)([-*•]|\d+[.)]|>)\s+(\[[ xX]\]\s+)?/);
      if (!m) return;
      e.preventDefault();
      if (line.trim() === m[0].trim()) { // ligne vide → fin de liste
        ta.value = v.slice(0, ls) + v.slice(s);
        ta.setSelectionRange(ls, ls);
      } else {
        let bullet = m[2];
        if (/\d/.test(bullet)) bullet = (parseInt(bullet, 10) + 1) + bullet.slice(-1);
        const ins = '\n' + m[1] + bullet + ' ' + (m[3] ? '[ ] ' : '');
        ta.value = v.slice(0, s) + ins + v.slice(ta.selectionEnd);
        ta.setSelectionRange(s + ins.length, s + ins.length);
      }
      fireInput(ta);
    }
    function indentLine(ta, out) {
      const s = ta.selectionStart;
      const v = ta.value;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      if (out) {
        const m = v.slice(ls).match(/^ {1,2}/);
        if (!m) return;
        ta.value = v.slice(0, ls) + v.slice(ls + m[0].length);
        ta.setSelectionRange(s - m[0].length, s - m[0].length);
      } else {
        ta.value = v.slice(0, ls) + '  ' + v.slice(ls);
        ta.setSelectionRange(s + 2, s + 2);
      }
      fireInput(ta);
    }

    /* Bottom sheet : glisser la poignée (mobile) */
    /* Bottom sheet : manipulation directe (Apple Fluid Interfaces)
       — suivi 1:1, butée nette au plein écran (ne décolle jamais du bas),
       — au relâchement, projection de la position avec la vitesse du doigt,
       — ressort vers le cran le plus proche (plein / mi-hauteur / fermé). */
    (function sheetDrag() {
      let startY = 0, y0 = 0, y = 0, dragging = false, moved = false, springStop = null;
      const vt = motion.velocity();
      const snaps = () => {
        const H = pane.offsetHeight;
        return { full: 0, half: Math.max(0, H - window.innerHeight * 0.52), closed: H };
      };
      const currentY = () => pane.getBoundingClientRect().top - (window.innerHeight - pane.offsetHeight);
      const begin = (cy) => {
        if (springStop) { springStop(); springStop = null; }
        dragging = true; moved = false;
        startY = cy;
        y0 = y = currentY();
        vt.reset(); vt.add(0, cy);
        pane.classList.add('no-anim');
        pane.style.transform = `translateY(${y}px)`;
      };
      const onDownH = (e) => {
        if (paneMode() !== 'bottom') return;
        begin(e.clientY);
        paneHandle.setPointerCapture(e.pointerId);
      };
      const onMoveH = (e) => drag(e.clientY);
      const drag = (cy) => {
        if (!dragging) return;
        const raw = y0 + cy - startY;
        if (Math.abs(cy - startY) > 4) moved = true;
        y = Math.max(0, raw); // butée nette en plein écran
        vt.add(0, cy);
        pane.style.transform = `translateY(${y}px)`;
      };
      const onUpH = () => {
        if (!dragging) return;
        dragging = false;
        if (!moved) {
          // simple toucher : bascule mi-hauteur ↔ plein écran (transition CSS)
          pane.classList.remove('no-anim');
          pane.style.transform = '';
          st.sheet = st.sheet === 'full' ? 'half' : 'full';
          applyPaneState();
          return;
        }
        const v = vt.get().y; // px/ms
        const S2 = snaps();
        const projected = y + v * 99; // decelerationRate 0.99
        const v0 = y <= 0 && v < 0 ? 0 : v; // déjà en butée : pas d'élan vers le haut
        let target = 'full', best = Infinity;
        for (const [k, val] of Object.entries(S2)) { const d = Math.abs(projected - val); if (d < best) { best = d; target = k; } }
        springStop = motion.spring({
          from: y, to: S2[target], velocity: v0, ...motion.springs.drawer,
          onUpdate: (val) => { pane.style.transform = `translateY(${Math.max(0, val)}px)`; },
          onDone: () => {
            springStop = null;
            if (target === 'closed') { st.paneOpen = false; st.sheet = 'closed'; if (pane.contains(document.activeElement)) canvas.focus({ preventScroll: true }); }
            else st.sheet = target;
            applyPaneState(false);
            pane.classList.remove('no-anim');
          },
        });
      };
      paneHandle.addEventListener('pointerdown', onDownH);
      paneHandle.addEventListener('pointermove', onMoveH);
      paneHandle.addEventListener('pointerup', onUpH);
      paneHandle.addEventListener('pointercancel', onUpH);
      // tirer la note vers le bas depuis son contenu (hors texte éditable), quand elle est défilée en haut
      ui.sheetPull(pane, {
        begin: (cy) => { if (paneMode() === 'bottom') begin(cy); },
        drag, release: onUpH, skip: '.sheet-handle',
      });
    })();

    /* ------------------------------------------------------------------ */
    /* Mode Carte / Plan                                                  */
    /* ------------------------------------------------------------------ */
    /* Indice « l'autre vue » : un cercle se dessine autour de l'autre bouton, avec une bulle.
       Apprendre : quand la fiche est lue jusqu'au bout. Réviser : une fois par cours, à l'ouverture. */
    let hint = null;
    function dropHint() {
      if (!hint) return;
      const { ring, tip, off } = hint;
      hint = null;
      off();
      topbar.classList.remove('has-hint');
      for (const el of [ring, tip]) {
        if (motion.reduced()) el.remove();
        else el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: motion.css.in }).finished.then(() => el.remove(), () => el.remove());
      }
    }
    function showHint(target, text) {
      const btn = modeSeg.querySelector(`.seg-btn[data-mode="${target}"]`);
      if (!btn || hint || st.destroyed || st.mode === target) return;
      const ring = h('span.mode-ring', { 'aria-hidden': 'true', html:
        '<svg viewBox="0 0 120 52" preserveAspectRatio="none"><path pathLength="1" d="M70 6C98 4 116 14 114 26C112 41 84 48 56 47C26 46 5 39 6 25C7 12 30 5 60 5C76 5 88 8 96 12"/></svg>' });
      const tip = h('button.mode-tip', { type: 'button', role: 'status' }, text, R.icon('chevronRight', 16));
      tip.addEventListener('click', (e) => { e.stopPropagation(); setMode(target); });
      topbar.append(ring, tip);
      const r = btn.getBoundingClientRect(), tr = topbar.getBoundingClientRect();
      Object.assign(ring.style, { left: (r.left - tr.left - 9) + 'px', top: (r.top - tr.top - 7) + 'px', width: (r.width + 18) + 'px', height: (r.height + 14) + 'px' });
      tip.style.top = (r.bottom - tr.top + 10) + 'px';
      const cx = r.left + r.width / 2 - tr.left;
      tip.style.left = Math.max(8, Math.min(tr.width - 8, cx)) + 'px';
      tip.style.setProperty('--arrow-x', '0px');
      topbar.classList.add('has-hint');
      const later = setTimeout(dropHint, 6000); // indice éphémère : il s'efface seul
      hint = { ring, tip, off: () => clearTimeout(later) };
      requestAnimationFrame(() => {
        // la bulle reste dans l'écran : décalée vers l'intérieur si le bouton est au bord
        const b = tip.getBoundingClientRect();
        const shift = Math.min(0, innerWidth - 8 - b.right) + Math.max(0, 8 - b.left);
        if (shift) { tip.style.left = (parseFloat(tip.style.left) + shift) + 'px'; tip.style.setProperty('--arrow-x', -shift + 'px'); }
      });
    }
    function watchPlanEnd() {
      if (S.studyOf(map.courseId) !== 'learn' || hinted.has('end:' + map.id)) return;
      const key = 'end:' + map.id;
      let short = null;
      const check = () => {
        if (st.mode !== 'plan' || st.destroyed) return done();
        if (planHost.scrollHeight - planHost.scrollTop - planHost.clientHeight < 120) {
          hinted.add(key); done(); showHint('map', 'Fiche lue ? Passe à la carte');
        }
      };
      const done = () => { planHost.removeEventListener('scroll', onScroll); clearTimeout(short); };
      const onScroll = U.debounce(check, 120);
      planHost.addEventListener('scroll', onScroll, { passive: true });
      // fiche courte, sans défilement : l'indice vient après un temps de lecture
      setTimeout(() => {
        if (planHost.scrollHeight - planHost.clientHeight < 120) short = setTimeout(check, 6000);
      }, 300);
    }
    function reviewHint() {
      const key = 'rev:' + map.courseId;
      if (S.studyOf(map.courseId) !== 'review' || hinted.has(key) || st.mode !== 'map' || (R.lesson && R.lesson.active())) return;
      hinted.add(key);
      setTimeout(() => showHint('plan', 'La fiche rédigée est ici'), 2200);
    }
    function setMode(mode, replace) {
      if (mode === st.mode && !replace) return;
      flushEdit();
      if (!replace) chosenMode.set(map.id, mode);
      dropHint();
      st.mode = mode;
      const hash = '#/carte/' + map.id + (mode === 'plan' ? '/plan' : '');
      if (location.hash.split('?')[0] !== hash) history.replaceState(null, '', hash);
      R.app.route = { ...R.app.route, mode };
      page.dataset.mode = mode;
      for (const b of U.$$('.mode-seg .seg-btn', page)) b.setAttribute('aria-selected', String(b.dataset.mode === mode));
      if (modeSeg._place) modeSeg._place();
      if (mode === 'plan') planHost.hidden = false;
      if (mode === 'plan') {
        R.outline.render(planHost, map, {
          onOpen: (id) => { setMode('map'); select(id); setTimeout(() => { centerOn(id); openPane(false); }, 60); },
        });
        planHost.scrollTop = 0;
        watchPlanEnd();
      } else {
        // retour à la carte : le plan sort (120 ms ease-in) au lieu de disparaître d'un coup
        const done = () => { if (st.mode !== 'plan') { planHost.hidden = true; U.clear(planHost); } };
        if (!planHost.hidden && !replace && !motion.reduced()) {
          planHost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(8px)' }], { duration: 120, easing: motion.css.in })
            .finished.then(done, done);
        } else done();
        canvas.focus({ preventScroll: true });
        if (!replace) maybeTour();
      }
      applyPaneState();
      render();
    }

    /* ------------------------------------------------------------------ */
    /* Coach (nouvelle carte)                                             */
    /* ------------------------------------------------------------------ */
    function showCoach() {
      const r0 = S.roots(map)[0];
      if (!r0) return;
      U.clear(coach);
      coach.append(
        h('p.coach-t', 'Décompose cette notion'),
        h('p.coach-d', U.isCompact() ? 'Touche « Enfant » pour ajouter une définition, une condition…' : 'Appuie sur Tab (ou la poignée +) pour ajouter une définition, une condition… Entrée ajoute un frère.'),
        ui.btn('Compris', { variant: 'text', onClick: hideCoach }));
      coach.hidden = false;
      requestAnimationFrame(() => coach.classList.add('in'));
      setTimeout(hideCoach, 9000);
    }

    /* ------------------------------------------------------------------ */
    /* Première visite d'une carte en lecture seule : visite en 3 bulles   */
    /* ------------------------------------------------------------------ */
    /* Bulles non modales (rich tooltip M3) ancrées à leur bouton, avec un anneau.
       La carte reste utilisable ; toucher le bouton montré fait l'action et clôt la visite.
       Vue une fois (S.markTip('ro')), quelle que soit la façon d'en sortir. */
    let tour = null;
    function tourSteps() {
      const stepsBtn = () => (U.isCompact()
        ? U.$$('.ctx-btn', bottomBar).find((b) => b.getAttribute('aria-label') === 'Pas à pas')
        : ed._stepsBtn);
      return [
        { el: stepsBtn, t: 'Réviser pas à pas', d: 'La carte se construit nœud par nœud, dans l’ordre du cours. Touche ici pour commencer.' },
        { el: () => lockBtn, t: 'Lecture seule', d: 'Rien ne bouge par erreur. Pour modifier la carte, touche le cadenas.' },
        { el: () => moreBtn, t: 'Fiche ou carte d’abord ?', d: 'Choisis ici ce qui s’ouvre en premier dans ce cours, et d’autres options.' },
        { el: noteNodeEl, t: 'Lire la note', d: 'Touche deux fois un nœud : sa note s’ouvre, avec le détail du cours.' },
      ];
    }
    /* nœud montré par la bulle « Lire la note » : un nœud visible (avec note de préférence), le plus près du centre (gardé tant qu'il reste visible) */
    let tourNode = null;
    function noteNodeEl() {
      const pr = page.getBoundingClientRect();
      const inView = (el) => { if (!el || !el.isConnected || el.classList.contains('dying')) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.right > pr.left + 24 && r.left < pr.right - 24 && r.bottom > pr.top + 72 && r.top < pr.bottom - 72; };
      if (inView(tourNode)) return tourNode;
      const cx = pr.left + pr.width / 2, cy = pr.top + pr.height / 2;
      let best = null, bd = Infinity;
      for (const [id, el] of st.els) {
        const n = S.node(map, id);
        if (!n || !inView(el)) continue;
        const r = el.getBoundingClientRect();
        const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy) + (n.note.trim() ? 0 : 1e5); // un nœud sans note seulement à défaut
        if (d < bd) { bd = d; best = el; }
      }
      return (tourNode = best);
    }
    const tourOk = () => !(R.lesson && R.lesson.active()) && !tour && !st.destroyed && !S.tipSeen('ro') && ro() && st.mode === 'map' && !st.steps && !st.masked && !st.rb && !st.linking;
    function maybeTour() {
      if (!tourOk()) return;
      setTimeout(() => { if (tourOk()) startTour(); }, 900);
    }
    function startTour() {
      dropHint();
      const steps = tourSteps();
      const ring = h('span.tour-ring', { 'aria-hidden': 'true' });
      const box = h('div.tour-tip', { role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tour-t' });
      page.append(ring, box);
      let i = 0, raf = 0, target = null, last = '';
      const onTarget = () => end(); // le bouton fait son action ; la visite s'arrête là
      const show = () => {
        const S0 = steps[i];
        U.clear(box);
        const isLast = i === steps.length - 1;
        box.append(
          h('p.tour-t#tour-t', S0.t),
          h('p.tour-d', S0.d),
          h('div.tour-foot',
            h('span.tour-n', `${i + 1} sur ${steps.length}`),
            isLast ? null : ui.btn('Passer', { variant: 'text', onClick: end }),
            ui.btn(isLast ? 'Compris' : 'Suivant', { variant: 'text', cls: 'tour-next', onClick: () => (isLast ? end() : (i++, show())) })));
        last = '';
        box.classList.remove('in'); void box.offsetWidth; box.classList.add('in');
      };
      const place = () => {
        if (!tour) return;
        raf = requestAnimationFrame(place);
        const el = steps[i].el();
        if (el !== target) { if (target) target.removeEventListener('click', onTarget, true); target = el; if (el) el.addEventListener('click', onTarget, true); }
        const r = el && el.isConnected ? el.getBoundingClientRect() : null;
        const ok = r && r.width > 0 && r.height > 0;
        const pr = page.getBoundingClientRect();
        const key = ok ? [r.left, r.top, r.width, r.height, pr.width, pr.height, box.offsetHeight].map(Math.round).join() : 'none';
        if (key === last) return;
        last = key;
        box.hidden = ring.hidden = !ok;
        if (!ok) return;
        const pad = 6;
        Object.assign(ring.style, { left: (r.left - pr.left - pad) + 'px', top: (r.top - pr.top - pad) + 'px', width: (r.width + pad * 2) + 'px', height: (r.height + pad * 2) + 'px' });
        const bw = box.offsetWidth, bh = box.offsetHeight, gap = 14, m = 12;
        const cx = r.left + r.width / 2 - pr.left;
        let left, top, side;
        if (r.left - pr.left < 80 && r.height > r.width * 0.8 && !U.isCompact()) { // barre verticale à gauche : à droite du bouton
          left = r.right - pr.left + gap; top = r.top - pr.top + r.height / 2 - bh / 2; side = 'left';
        } else if (r.top - pr.top > pr.height / 2) { left = cx - bw / 2; top = r.top - pr.top - gap - bh; side = 'bottom'; }
        else { left = cx - bw / 2; top = r.bottom - pr.top + gap; side = 'top'; }
        left = Math.max(m, Math.min(pr.width - m - bw, left));
        top = Math.max(m, Math.min(pr.height - m - bh, top));
        box.dataset.side = side;
        box.style.left = left + 'px'; box.style.top = top + 'px';
        box.style.setProperty('--ax', (side === 'left' ? 0 : cx - left) + 'px');
        box.style.setProperty('--ay', (side === 'left' ? r.top - pr.top + r.height / 2 - top : 0) + 'px');
      };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(); } };
      // toucher l'un des boutons présentés (même plus loin dans la visite) : l'utilisateur a compris, la bulle s'efface
      const onDown = (e) => { if (steps.some((S1) => { const el = S1.el(); return el && el.contains(e.target); })) end(); };
      function end() {
        if (!tour) return;
        tour = null;
        S.markTip('ro');
        cancelAnimationFrame(raf);
        if (target) target.removeEventListener('click', onTarget, true);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerdown', onDown, true);
        for (const el of [ring, box]) {
          const gone = () => el.remove();
          if (motion.reduced()) gone();
          else el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: motion.css.in }).finished.then(gone, gone);
        }
      }
      tour = { end };
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('pointerdown', onDown, true);
      show();
      place();
    }

    /* Préférence « fiche ou carte d'abord », changée depuis le menu ⋮ de la carte */
    const onStudyPick = (mode) => {
      const first = mode === 'learn' ? 'plan' : 'map';
      const btn = modeSeg.querySelector(`.seg-btn[data-mode="${first}"]`);
      const head = modeSeg.querySelector('.seg-btn');
      if (btn && head && btn !== head) { modeSeg.insertBefore(btn, head); if (modeSeg._place) modeSeg._place(); }
      ui.snack(mode === 'learn' ? 'Dans ce cours, la fiche s’ouvrira d’abord' : 'Dans ce cours, la carte s’ouvrira d’abord',
        st.mode !== first ? { action: mode === 'learn' ? 'Voir la fiche' : 'Voir la carte', onAction: () => setMode(first) } : {});
    };
    R.actions.onStudyPick = onStudyPick;

    /* ------------------------------------------------------------------ */
    /* Initialisation                                                     */
    /* ------------------------------------------------------------------ */
    applyReadOnly(true);
    const updateHeader = () => {
      titleBtn.textContent = map.title;
      const c = course();
      crumbCourse.textContent = c ? c.title : 'Cours';
      crumbCourse.href = '#/cours/' + map.courseId;
      U.clear(crumbPath);
      for (const f of S.locate(map)) crumbPath.append(h('span.crumb-sep', R.icon('chevronRight', 16)), h('a.crumb', { href: '#/dossier/' + f.id, title: f.title }, f.label || f.title));
    };
    updateHeader();

    // une police arrive après coup : on remesure les nœuds (les liens suivent leurs bords)
    const offFonts = R.fonts.onLoad(() => {
      if (st.destroyed) return;
      for (const el of st.els.values()) el.dataset.sized = '';
      render();
    });
    let pendingTimer = null;
    const offStore = S.on((type) => {
      if (type === 'saved') {
        // un indicateur d'attente n'apparaît pas pour une sauvegarde < 400 ms (pas de clignotement)
        clearTimeout(pendingTimer);
        saveState.classList.toggle('error', !!S.saveError);
        saveState.querySelector('span:last-child').textContent = S.saveError ? 'Non enregistré' : 'Enregistré';
        saveState.classList.remove('pending');
        return;
      }
      if (type === 'settings' || type === 'look') { render(); if (!st.sel.size && !st.selEdge) renderPane(true); return; } // typographie, légende des couleurs
      if (type === 'readonly') { applyReadOnly(); return; }
      if (type === 'edit') {
        clearTimeout(pendingTimer);
        pendingTimer = setTimeout(() => { saveState.classList.add('pending'); saveState.querySelector('span:last-child').textContent = 'Enregistrement…'; }, 400);
        return;
      }
      if (type === 'change' || type === 'import') {
        if (!S.map(map.id)) { st.destroyed = true; return; }
        updateHeader();
      }
    });

    const onResize = U.debounce(() => { applyPaneState(false); bbKey = ''; render(); }, 120);
    window.addEventListener('resize', onResize);

    page.dataset.mode = st.mode;
    applyPaneState(false);
    render();
    st.ready = true;
    renderPane(true);
    // Mode agent (tools/agent) : accès direct à la carte ouverte, sans effet pour l'utilisateur.
    R.agentHook = { map, st, mutate, render, renderEdges, fit, centerOn, size, applyView, tidy, setMode, select, undo, canvas, world, handMade, toggleSteps, stepBy, guideNext };
    // mesure et cadrage synchrones : la transition de page (View Transitions)
    // capture ainsi la carte déjà cadrée, sans saut à la frame suivante
    (() => {
      if (st.destroyed) return;
      if (!U.$('.dialog') && st.mode === 'map') canvas.focus({ preventScroll: true });
      measure();
      let laidOut = false;
      if (map.needsLayout) {
        // première ouverture d'une carte importée : rangement avec les tailles réelles
        const res = R.layout.arrange(map, sizeFn, { mode: R.layout.pickOf(map), viewport: viewportSize() });
        for (const n of map.nodes) if (res.pos[n.id]) Object.assign(n, res.pos[n.id]);
        map.layout = res.mode;
        map.layoutVer = R.layout.ENGINE;
        delete map.needsLayout;
        laidOut = true;
        S.save();
        render();
      }
      // distance de sécurité avec les tailles réelles : une carte rangée ailleurs (autre écran,
      // autre police, ancienne version) peut avoir des nœuds collés — on les écarte sans tout ranger
      const keepApart = () => {
        if (st.destroyed || st.mode !== 'map' || map.readOnly) return false;
        const pos = {};
        for (const n of map.nodes) pos[n.id] = { x: n.x, y: n.y };
        // tolérance : on ne touche à rien tant que tout est à plus de 8 px
        const probe = {}; for (const id in pos) probe[id] = { ...pos[id] };
        if (!R.layout.separate(map, probe, sizeFn, map.layout, 8)) return false;
        R.layout.separate(map, pos, sizeFn, map.layout);
        for (const n of map.nodes) Object.assign(n, pos[n.id]);
        S.save();
        render();
        return true;
      };
      // disposition faite main (et partagée telle quelle) : rien ne bouge à l'ouverture
      if (!laidOut && !map.arranged) keepApart();
      // carte rangée à nouveau après une mise à jour du moteur : on le dit, on propose d'annuler
      if (map.relaid) {
        const prev = map.relaid;
        delete map.relaid;
        S.save();
        if (!map.readOnly) setTimeout(() => {
          if (st.destroyed) return;
          ui.snack(prev.why === 'links' ? 'Carte passée en disposition Libre, liens en renvois' : 'Carte rangée avec le nouveau moteur de disposition', { duration: 7000, action: 'Annuler', onAction: () => {
            if (st.destroyed) return;
            st.undo.push(snapshot()); st.redo = []; st.coalesce = null;
            for (const n of map.nodes) if (prev.pos[n.id]) { n.x = prev.pos[n.id][0]; n.y = prev.pos[n.id][1]; }
            if (prev.layout) map.layout = prev.layout;
            if (prev.layoutPick) map.layoutPick = prev.layoutPick; else delete map.layoutPick;
            S.touchMap(map, 'edit');
            render(); fit(); updateHistoryBtns();
          } });
        }, 600);
      }
      // polices pas encore chargées : les tailles mesurées sont provisoires — on remesure
      // (et on range à nouveau, dans la même disposition, si la carte vient d'être rangée)
      if (document.fonts && document.fonts.status !== 'loaded') {
        document.fonts.ready.then(() => {
          if (st.destroyed) return;
          for (const el of st.els.values()) el.dataset.sized = '';
          st.sizes.clear();
          measure();
          if (laidOut) {
            const res = R.layout.arrange(map, sizeFn, { mode: map.layout, viewport: viewportSize() });
            for (const n of map.nodes) if (res.pos[n.id]) Object.assign(n, res.pos[n.id]);
            S.save();
            render();
            initialView();
          } else if (map.arranged || !keepApart()) renderEdges();
        });
      }
      renderEdges();
      if (map.viewport && !route.q.n) { Object.assign(st.view, map.viewport); applyView(); }
      else initialView();
      // vérification automatique du rangement sur le rendu réel (une fois par version du moteur et
      // par disposition) — après le chargement des polices : les tailles doivent être les vraies
      {
        const go = () => { if (!st.destroyed) selfCheck().then((d) => { if (d && !route.q.n) { map.viewport = null; initialView(); } }); };
        if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => setTimeout(go, 0)); else setTimeout(go, 0);
      }
      if (route.q.n && S.node(map, route.q.n)) {
        select(route.q.n);
        centerOn(route.q.n, { animate: false, minK: 0.9 });
        openPane(false);
        // héros de la transition : la ligne de recherche choisie devient ce nœud. Le routeur le
        // nomme dans la foulée ; l'attribut est retiré ensuite pour ne pas servir au retour.
        const el = st.els.get(route.q.n);
        if (el) { el.dataset.hero = 'map:' + map.id + ':node'; requestAnimationFrame(() => { delete el.dataset.hero; }); }
      }
      if (route.q.new) {
        const r0 = S.roots(map)[0];
        if (r0) { select(r0.id); centerOn(r0.id, { animate: false, minK: 1 }); }
        showCoach();
      }
      if (route.q.print && st.mode === 'plan') setTimeout(() => window.print(), 300);
      if (route.q.refaire && st.mode === 'map') setTimeout(toggleRebuild, 350);
      if (route.q.n || route.q.new || route.q.print || route.q.refaire) history.replaceState(null, '', '#/carte/' + map.id + (st.mode === 'plan' ? '/plan' : ''));
    })();
    setMode(st.mode, true);
    if (!route.q.new && !route.q.n && !route.q.refaire && !S.tipSeen('ro') && ro()) maybeTour();
    else reviewHint();
    updateHistoryBtns();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (st.destroyed) return; for (const el of st.els.values()) el.dataset.sized = ''; measure(); renderEdges(); positionCtx(); });

    /* API pour le routeur */
    this.update = (r) => {
      if (r.mode !== st.mode) setMode(r.mode);
      if (r.q && r.q.n && S.node(map, r.q.n)) { if (st.mode !== 'map') setMode('map'); select(r.q.n); centerOn(r.q.n, { minK: 0.9 }); openPane(false); }
      if (r.q && r.q.print) setTimeout(() => window.print(), 300);
    };
    this.unmount = () => {
      if (R.agentHook && R.agentHook.map === map) R.agentHook = null;
      flushEdit();
      dropHint();
      if (tour) tour.end();
      if (R.actions.onStudyPick === onStudyPick) R.actions.onStudyPick = null;
      st.destroyed = true;
      if (st.steps) clearInterval(st.steps.timer);
      releaseLook();
      if (sizeWatch) sizeWatch.disconnect();
      if (R.actions.chooseLayout === chooseLayout) R.actions.chooseLayout = null;
      if (R.actions.organize === openOrganize) R.actions.organize = null;
      offStore();
      offFonts();
      saveViewport.flush();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      if (camStop) camStop();
      if (tidyStop) tidyStop();
      if (flingStop) flingStop();
    };
  }
})(window.R);
