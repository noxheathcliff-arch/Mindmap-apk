/* Pioneer — Leçons guidées du cours « Bien démarrer »
   On apprend en faisant : chaque étape montre UNE chose à toucher (trou dans le voile),
   le reste est bloqué. « Quitter » toujours là. Fin de leçon : la suivante tout de suite. */
(function (R) {
  'use strict';
  const { U, ui, store: S } = R;
  const { h } = U;

  const CID = 'c-bien-demarrer';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const hash = () => location.hash || '#/';
  const onMap = (id) => hash().startsWith('#/carte/' + id);
  const mode = () => { const p = $('.page[data-mode]'); return p ? p.dataset.mode : null; };
  const paneOpen = () => { const p = $('.pane'); return !!p && !!p.dataset.sheet && p.dataset.sheet !== 'closed'; };
  // visible à l'écran (pas caché, pas transparent, dans la fenêtre)
  function seen(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null;
    for (let a = el, k = 0; a && a !== document.body && k < 8; a = a.parentElement, k++) {
      const cs = getComputedStyle(a);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.2) return null;
    }
    return el;
  }
  const ctxBtn = (label) => seen($$('.ctx-btn').find((b) => b.getAttribute('aria-label') === label));
  const seg = (m) => seen($(`.mode-seg .seg-btn[data-mode="${m}"]`));
  const selected = () => { const n = $('.node.selected'); return n ? n.dataset.id : null; };
  const stepCount = () => { const b = $('.ed-banner'); if (!b || b.hidden || !seen(b)) return 0; const m = b && /(\d+)\s*\/\s*(\d+)/.exec(b.textContent); return m ? +m[1] : 0; };
  const inSteps = () => !!ctxBtn('Suivant') || stepCount() > 0;
  const menuWith = (re) => $$('.menu.in').find((m) => re.test(m.textContent));
  const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  /* ---------------- Étapes communes ---------------- */
  const openCourse = () => ({
    target: () => seen($(`#cc-${CID} a.fiche-link`)),
    text: 'Les leçons sont rangées dans un cours, comme tes cours de droit. Touche « Bien démarrer ».',
    done: () => hash().startsWith('#/cours/' + CID) || hash().startsWith('#/carte/m-bd-'),
  });
  const openSheet = (id, n, text) => ({
    target: () => seen($(`a.bd-sheet[href="#/carte/${id}"]`)),
    text,
    done: () => onMap(id),
  });
  const toMap = (id) => ({
    target: () => seg('map'),
    text: 'Elle s’est ouverte en fiche. Touche « Carte » pour voir la carte.',
    done: () => onMap(id) && mode() === 'map',
  });

  /* ---------------- Les leçons ---------------- */
  const LESSONS = [
    {
      key: 'lec-ordre', map: 'm-bd-ordre', title: 'Fiche ou carte',
      sum: 'Tu sais passer de la carte à la fiche, et choisir ce qui s’ouvre d’abord.',
      steps: () => [
        openCourse(),
        openSheet('m-bd-ordre', 1, 'Chaque carte du cours est une leçon. Ouvre la leçon 1.'),
        { target: () => seg('plan'), text: 'Une carte existe aussi en fiche : le même cours, rédigé de haut en bas. Touche « Fiche ».',
          done: () => onMap('m-bd-ordre') && mode() === 'plan' },
        { target: () => seg('map'), text: 'Voilà la fiche. Reviens à la carte : touche « Carte ».',
          done: () => onMap('m-bd-ordre') && mode() === 'map' },
        { target: () => seen($$('.icon-btn').find((b) => b.getAttribute('aria-label') === 'Options de la carte')),
          text: 'Tu peux choisir ce qui s’ouvre en premier. Ouvre le menu ⋮.',
          done: () => !!menuWith(/abord/) },
        { target: () => { const m = menuWith(/abord/); return m && seen($$('.menu-item', m).find((b) => /abord/.test(b.textContent))); },
          text: 'Touche « Fiche ou carte d’abord ? ».',
          done: () => !!menuWith(/En entrant dans ce cours/) },
        { target: () => seen(menuWith(/En entrant dans ce cours/)),
          text: 'Pour apprendre, la fiche d’abord. Pour réviser, la carte d’abord. Choisis : tu pourras changer ici quand tu veux.',
          done: () => !menuWith(/En entrant dans ce cours/) && !menuWith(/abord/) },
      ],
    },
    {
      key: 'lec-lire', map: 'm-bd-lire', title: 'Lire une carte',
      sum: 'Tu sais toucher un nœud, lire sa note et suivre l’ordre du cours avec « Ensuite ».',
      steps: () => [
        openCourse(),
        openSheet('m-bd-lire', 2, 'Ouvre la leçon 2.'),
        toMap('m-bd-lire'),
        { enter: () => { if (paneOpen() || selected()) esc(); },
          target: () => seen($('.node[data-id="n1"]')),
          text: 'Chaque nœud porte une idée. Touche « Une carte de cours ».',
          done: () => selected() === 'n1' },
        { target: () => ctxBtn('Note'), text: 'Le détail est caché dans la note. Touche « Note ».', done: () => paneOpen() },
        { area: () => seen($('.pane')), target: () => seen($('.pane button[aria-label="Fermer le panneau"], .pane button[title="Fermer le panneau"]')),
          text: 'Lis la note, puis ferme-la avec ✕.', dock: 'bottom', done: () => !paneOpen() },
        { enter: () => selected(), target: () => ctxBtn('Ensuite'),
          text: '« Ensuite » passe à l’idée suivante, dans l’ordre du cours. Touche-le.',
          done: (was) => !!selected() && selected() !== was },
        { target: () => ctxBtn('Note'), text: 'Lis la phrase sur le lien : parent, libellé, enfant. Puis ouvre la note de ce nœud.', done: () => paneOpen() },
        { area: () => seen($('.pane')), target: () => seen($('.pane button[aria-label="Fermer le panneau"], .pane button[title="Fermer le panneau"]')),
          text: 'Ferme la note quand tu as lu.', dock: 'bottom', done: () => !paneOpen() },
      ],
    },
    {
      key: 'lec-pas', map: 'm-bd-pas', title: 'Le pas à pas', last: true,
      sum: 'Tu sais réviser une carte nœud par nœud, en devinant la suite avant de la voir.',
      steps: () => [
        openCourse(),
        openSheet('m-bd-pas', 3, 'Ouvre la leçon 3.'),
        toMap('m-bd-pas'),
        { enter: () => { if (paneOpen() || selected()) esc(); },
          target: () => ctxBtn('Pas à pas'),
          text: 'Pour réviser, la carte peut se construire nœud par nœud. Touche « Pas à pas ».',
          done: () => inSteps() },
        { target: () => ctxBtn('Suivant'), text: 'Tout est caché, sauf le départ. Touche « Suivant » : un nœud apparaît.', done: () => stepCount() >= 2 },
        { target: () => ctxBtn('Suivant'), text: 'Avant de toucher, devine ce qui vient. Puis vérifie : « Suivant ».', done: () => stepCount() >= 3 },
        { target: () => ctxBtn('Quitter'), text: 'Tu peux aller au bout, ou tout montrer. Pour finir, touche « Quitter ».', done: () => !inSteps() },
      ],
    },
  ];

  /* ---------------- Moteur ---------------- */
  let run = null; // { n, steps, i, snap, miss, root, ... }

  const isDone = (n) => S.tipSeen(LESSONS[n].key);
  const doneCount = () => LESSONS.filter((L, n) => isDone(n)).length;
  const nextIdx = () => { const k = LESSONS.findIndex((L, n) => !isDone(n)); return k < 0 ? null : k; };
  const course = () => S.course && S.course(CID);

  function build() {
    const root = h('div.lesson', { 'aria-live': 'polite' });
    const veils = [0, 1, 2, 3].map(() => h('div.lesson-veil'));
    const ring = h('div.lesson-ring', { 'aria-hidden': 'true' });
    const over = h('p.lesson-over');
    const text = h('p.lesson-text');
    const quit = ui.btn('Arrêter la leçon', { variant: 'text', cls: 'lesson-quit', onClick: () => stop(true) });
    const tip = h('div.lesson-tip', { role: 'dialog', 'aria-label': 'Leçon guidée' }, over, text, h('div.lesson-foot', quit));
    root.append(...veils, ring, tip);
    document.body.appendChild(root);
    return { root, veils, ring, tip, over, text };
  }

  // bloque ce qui tombe sur le voile (avant les menus, qui écoutent au niveau du document)
  function guard(e) {
    if (!run || !e.target.closest) return;
    if (e.target.closest('.lesson-veil')) {
      e.stopImmediatePropagation(); e.preventDefault();
      if (e.type === 'pointerdown' && run.ui) { run.ui.tip.classList.remove('nudge'); void run.ui.tip.offsetWidth; run.ui.tip.classList.add('nudge'); }
    } else if (e.target.closest('.lesson-tip, .lesson-card')) {
      if (e.type === 'pointerdown') e.stopImmediatePropagation(); // ne referme pas un menu ouvert
    }
  }
  const EVTS = ['pointerdown', 'mousedown', 'touchstart', 'click', 'contextmenu', 'wheel'];

  function start(n = nextIdx() ?? 0) {
    if (!course()) return reinstall(() => start(n));
    stop(false);
    const L = LESSONS[n];
    run = { n, L, steps: L.steps(), i: 0, snap: undefined, miss: 0, lost: 0, ui: build(), last: '', raf: 0, tick: 0, card: null };
    for (const t of EVTS) window.addEventListener(t, guard, { capture: true, passive: false });
    document.documentElement.classList.add('in-lesson');
    // point de départ : le cours s'il est déjà ouvert, sinon l'accueil
    const h0 = hash();
    if (h0.startsWith('#/cours/' + CID) || h0.startsWith('#/carte/m-bd-')) R.app.go('#/cours/' + CID);
    else if (h0 !== '#/' && h0 !== '#') R.app.go('#/');
    enter(0);
    loop();
  }

  function enter(i) {
    run.i = i; run.miss = 0; run.scrolled = false;
    const s = run.steps[i];
    run.snap = s && s.enter ? s.enter() : undefined;
  }

  function loop() {
    if (!run) return;
    run.raf = requestAnimationFrame(loop);
    if (run.card) return;
    const now = performance.now();
    if (now - run.tick > 160) { run.tick = now; logic(); }
    if (run && !run.card) paint();
  }

  function logic() {
    let s = run.steps[run.i];
    // étapes déjà faites (ou faites d'avance) : on avance
    let guardN = 0;
    while (s && s.done(run.snap) && guardN++ < 12) {
      if (run.i + 1 >= run.steps.length) return finish();
      enter(run.i + 1);
      s = run.steps[run.i];
    }
    if (s.target()) { run.miss = 0; run.ui.root.classList.remove('lost'); return; }
    if (++run.miss < 12) return; // ~2 s : le temps d'une animation
    // cible perdue (retour arrière, menu fermé…) : on reprend à la dernière étape encore possible
    for (let j = run.i - 1; j >= 0; j--) {
      const p = run.steps[j];
      if (p.target() && !p.done(undefined)) { enter(j); return; }
    }
    lostCard();
  }

  function paint() {
    const s = run.steps[run.i];
    const t = s && s.target();
    const U0 = run.ui;
    if (!t) { U0.root.classList.add('wait'); setHole(null); return; }
    U0.root.classList.remove('wait');
    if (!run.scrolled) {
      run.scrolled = true;
      const r = t.getBoundingClientRect();
      if (r.top < 64 || r.bottom > innerHeight - 96) t.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    const a = (s.area && s.area()) || t;
    setHole(a.getBoundingClientRect());
    // anneau sur la cible
    const r = t.getBoundingClientRect(), pad = 4;
    const br = parseFloat(getComputedStyle(t).borderTopLeftRadius) || 8;
    Object.assign(U0.ring.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px', borderRadius: br + pad + 'px' });
    // bulle
    const key = run.n + ':' + run.i;
    if (run.last !== key) {
      run.last = key;
      U0.over.textContent = `Leçon ${run.n + 1} · ${LESSONS[run.n].title} — ${run.i + 1}/${run.steps.length}`;
      U0.text.textContent = s.text;
      U0.tip.classList.remove('in'); void U0.tip.offsetWidth; U0.tip.classList.add('in');
    }
    placeTip(U0.tip, r, s.dock);
  }

  function setHole(r) {
    const [top, bottom, left, right] = run.ui.veils;
    if (!r) { Object.assign(top.style, { left: 0, top: 0, width: '100%', height: '100%' }); for (const v of [bottom, left, right]) v.style.height = '0'; return; }
    const p = 4, W = innerWidth, H = innerHeight;
    const x0 = Math.max(0, r.left - p), y0 = Math.max(0, r.top - p), x1 = Math.min(W, r.right + p), y1 = Math.min(H, r.bottom + p);
    Object.assign(top.style, { left: 0, top: 0, width: W + 'px', height: y0 + 'px' });
    Object.assign(bottom.style, { left: 0, top: y1 + 'px', width: W + 'px', height: Math.max(0, H - y1) + 'px' });
    Object.assign(left.style, { left: 0, top: y0 + 'px', width: x0 + 'px', height: Math.max(0, y1 - y0) + 'px' });
    Object.assign(right.style, { left: x1 + 'px', top: y0 + 'px', width: Math.max(0, W - x1) + 'px', height: Math.max(0, y1 - y0) + 'px' });
  }

  function placeTip(tip, r, dock) {
    const W = innerWidth, H = innerHeight, m = 12;
    const tw = Math.min(340, W - 2 * m), th = tip.offsetHeight || 120;
    tip.style.width = tw + 'px';
    let top;
    if (dock === 'bottom') top = H - th - m - 72;
    else if (H - r.bottom - 14 >= th + m) top = r.bottom + 14;
    else if (r.top - 14 >= th + m) top = r.top - 14 - th;
    else top = H - th - m;
    let left = dock === 'bottom' ? (W - tw) / 2 : r.left + r.width / 2 - tw / 2;
    left = Math.max(m, Math.min(W - tw - m, left));
    tip.style.left = left + 'px';
    tip.style.top = Math.max(m, top) + 'px';
  }

  function card({ title, text, actions }) {
    run.card = true;
    cancelAnimationFrame(run.raf);
    setHole(null);
    const U0 = run.ui;
    U0.tip.hidden = true; U0.ring.hidden = true;
    const box = h('div.lesson-card', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lesson-ct' },
      h('span.lesson-badge', { 'aria-hidden': 'true' }, R.icon('check', 24)),
      h('h2.lesson-ct#lesson-ct', title),
      h('p.lesson-cd', text),
      h('div.lesson-acts', actions.map((a) => ui.btn(a.label, { variant: a.variant || 'text', icon: a.icon, onClick: a.onClick }))));
    U0.root.appendChild(box);
    U0.root.classList.add('carded');
    requestAnimationFrame(() => box.classList.add('in'));
    const main = box.querySelector('.btn-filled') || box.querySelector('.btn');
    if (main) main.focus({ preventScroll: true });
  }

  function finish() {
    const { n, L } = run;
    S.markTip(L.key);
    if (L.last) S.markTip('ro'); // la visite des boutons ne sert plus : il les a touchés
    const nx = nextIdx();
    if (nx == null) {
      card({
        title: 'Premiers pas terminés',
        text: 'Tu connais l’essentiel pour lire et réviser un cours. D’autres leçons arriveront ici : le cadenas pour modifier une carte, puis créer ton propre cours.',
        actions: [{ label: 'Terminer', variant: 'filled', onClick: () => { stop(false); R.app.go('#/'); } }],
      });
      return;
    }
    card({
      title: `Leçon ${n + 1} terminée`,
      text: L.sum + ` Suivante : « ${LESSONS[nx].title} ».`,
      actions: [
        { label: 'Plus tard', onClick: () => stop(false) },
        { label: 'Leçon suivante', variant: 'filled', onClick: () => start(nx) },
      ],
    });
  }

  function lostCard() {
    const n = run.n;
    run.ui.tip.hidden = true;
    card({
      title: 'On s’est perdus de vue',
      text: 'L’écran a changé en cours de route. Reprends la leçon depuis le début : elle est courte.',
      actions: [
        { label: 'Arrêter la leçon', onClick: () => stop(true) },
        { label: 'Reprendre', variant: 'filled', onClick: () => start(n) },
      ],
    });
    const b = run.ui.root.querySelector('.lesson-badge');
    if (b) U.clear(b).appendChild(R.icon('undo', 24));
  }

  function stop(user) {
    if (!run) return;
    cancelAnimationFrame(run.raf);
    for (const t of EVTS) window.removeEventListener(t, guard, { capture: true });
    run.ui.root.remove();
    document.documentElement.classList.remove('in-lesson');
    run = null;
    if (user) ui.snack('Leçon en pause. Tu la reprends depuis l’accueil ou les Réglages.');
  }

  // cours supprimé : on le recharge depuis l'app
  function reinstall(then) {
    const st = S.data.settings;
    if (st.bundled) st.bundled.demarrer = 0;
    S.changed('settings');
    const p = R.app.loadBundled ? R.app.loadBundled() : Promise.resolve();
    p.then(() => { if (course()) then(); else ui.snack('Cours « Bien démarrer » introuvable. Réessaie avec une connexion.'); });
  }

  /* ---------------- Accès : carte d'accueil et Réglages ---------------- */
  function libCard(redraw) {
    if (S.tipSeen('lec-off') || !course()) return null;
    const k = doneCount(), nx = nextIdx();
    if (nx == null) return null;
    const dots = h('div.pp-dots', { 'aria-hidden': 'true' }, LESSONS.map((L, n) => h('span.pp-dot', { class: isDone(n) ? 'on' : '' })));
    return h('section.pp-card', { 'aria-labelledby': 'pp-t' },
      h('div.pp-txt',
        h('p.pp-over', k ? `${k} sur ${LESSONS.length} leçons` : `${LESSONS.length} leçons · 2 minutes chacune`),
        h('h2.pp-title#pp-t', 'Premiers pas'),
        h('p.pp-text', k ? `Prochaine : « ${LESSONS[nx].title} ».` : 'Apprends à lire une carte et à réviser, en faisant chaque geste toi-même.'),
        dots),
      h('div.pp-acts',
        ui.btn(k ? 'Continuer' : 'Commencer', { variant: 'filled', icon: 'play', onClick: () => start(nx) }),
        ui.iconBtn('close', { title: 'Masquer les premiers pas', onClick: () => { S.markTip('lec-off'); ui.snack('Masqué. Les leçons restent dans Réglages › Premiers pas.'); redraw && redraw(); } })));
  }

  function openHub() {
    const go = (n) => { if (!course()) reinstall(() => start(n)); else start(n); };
    let pick = null;
    const list = h('div.pp-hub', LESSONS.map((L, n) => {
      const b = h('button.pp-row', { type: 'button' },
        h('span.pp-num', { class: isDone(n) ? 'on' : '' }, isDone(n) ? R.icon('check', 18) : String(n + 1)),
        h('span.pp-row-t', L.title),
        h('span.pp-row-s', isDone(n) ? 'Revoir' : 'Commencer'));
      b.addEventListener('click', () => { pick = n; const c = b.closest('.dialog').querySelector('.dialog-actions .btn'); c && c.click(); });
      return b;
    }), h('p.pp-soon', 'Bientôt : le cadenas pour modifier, créer ton propre cours.'));
    if (S.tipSeen('lec-off')) S.data.settings.tips['lec-off'] = 0; // rouvert depuis les Réglages : la carte d'accueil revient
    ui.dialog({ title: 'Premiers pas', icon: 'sparkle', body: list, actions: [{ label: 'Fermer', value: null }] })
      .then(() => { if (pick != null) setTimeout(() => go(pick), 200); });
  }

  const cur = () => (run && !run.card && run.steps[run.i] ? run.steps[run.i].target() : null); // pour les tests
  R.lesson = { start, stop, cur, step: () => (run ? run.i : -1), active: () => !!run, libCard, openHub, firstRun: () => (course() ? start(0) : reinstall(() => start(0))) };
})(window.R);
