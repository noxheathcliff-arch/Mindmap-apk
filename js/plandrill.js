/* Pioneer — « Remettre le plan en ordre » : on retrouve l'ordre des parties d'un plan.
 *
 * Une manche par nœud du plan qui a au moins deux enfants : on reconstruit ce bout de carte.
 * Le parent est en haut, ses branches sont vides (numérotées, avec le libellé de la flèche en
 * indice) ; ses enfants mélangés attendent en bas et se glissent au doigt sur leur branche
 * (un appui simple pose au premier emplacement libre). « Vérifier » donne la correction : bien placé, mal placé (et la
 * bonne place), puis le plan juste avec les liens qui disent pourquoi on passe à la suivante.
 * Portée : une carte du plan (depuis l'éditeur), ou tous les plans d'un cours ou d'un dossier.
 * Rien n'est modifié dans les cartes.
 */
(function (R) {
  'use strict';
  const { U, ui, store: S, motion } = R;
  const { h } = U;

  /* Cartes du plan d'une portée, dans l'ordre du plan (le dossier, puis ses sous-dossiers) */
  function plansOf(courseId, folderId = null) {
    const out = [];
    const walk = (fid, depth) => {
      if (depth > 12) return;
      const { items, plan } = S.unitsIn(courseId, fid);
      if (plan) out.push(plan);
      for (const it of items) if (it.folder) walk(it.folder.id, depth + 1);
    };
    walk(folderId, 0);
    return out;
  }

  /* Manches : un parent et ses enfants dans le bon ordre ; un même groupe vu deux fois
     (la partie dans le plan du cours, puis en racine du plan de la partie) ne compte qu'une fois */
  function roundsOf(maps) {
    const out = [];
    const seen = new Set();
    for (const map of maps) {
      const visit = (n, path) => {
        const kids = S.childrenOf(map, n.id).filter((k) => (k.title || '').trim());
        if (kids.length >= 2) {
          const sig = kids.map((k) => U.norm(k.title).trim()).join('|');
          if (!seen.has(sig)) { seen.add(sig); out.push({ map, parent: n, kids, path }); }
        }
        for (const k of kids) visit(k, path.concat(n.title));
      };
      for (const r of S.roots(map)) visit(r, []);
    }
    return out;
  }

  /* Lien qui explique le passage d'une sœur à la suivante (libellé de la flèche entre elles) */
  function why(map, a, b) {
    const e = map.edges.find((x) => x.label && ((x.from === a.id && x.to === b.id) || (x.from === b.id && x.to === a.id)) && !S.isHierEdge(map, x));
    return e ? e.label.trim() : '';
  }

  function shuffled(list) {
    if (list.length < 2) return list.slice();
    for (let t = 0; t < 8; t++) {
      const a = list.slice();
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      if (a.some((x, i) => x !== list[i])) return a;
    }
    return list.slice().reverse();
  }

  /** Ouvre l'exercice. scope : { map } | { courseId, folderId } ; origin : bouton d'où il part */
  function open(scope, { origin } = {}) {
    const maps = scope.map ? [scope.map] : plansOf(scope.courseId, scope.folderId || null);
    let rounds = roundsOf(maps);
    if (!rounds.length) { ui.snack('Ce plan n’a pas encore de parties à remettre en ordre.'); return; }
    const body = h('div.pd');
    let close = () => {};
    let i = 0, slots = [], deck = [], checked = false;
    let misses = []; // manches ratées (pour « Refaire les erreurs »)
    let clean = 0;

    const start = (list) => { rounds = list; i = 0; misses = []; clean = 0; begin(); };
    const begin = () => { checked = false; deck = shuffled(rounds[i].kids); slots = deck.map(() => null); draw(); };
    const full = () => slots.every(Boolean);
    const isRight = () => slots.every((n, k) => n === rounds[i].kids[k]);
    /* libellé de la flèche parent → enfant : l'indice qui fait lire la branche comme une phrase */
    const branch = (R0, n) => {
      const e = R0.map.edges.find((x) => x.from === R0.parent.id && x.to === n.id);
      return e && e.label ? e.label.trim() : '';
    };

    function check() {
      checked = true;
      const R0 = rounds[i];
      const ok = isRight();
      if (ok) { clean++; motion.haptic(6); } else { misses.push(R0); motion.haptic(14); }
      draw();
      if (ok) {
        const el = body.querySelector('.pd-tree');
        if (el && motion.burst) { const r = el.getBoundingClientRect(); motion.burst(r.left + r.width / 2, r.top + r.height / 3); }
      }
    }
    /* pose n dans l'emplacement k (null = retour au tas) ; l'occupant prend la place que n quitte */
    function place(n, k) {
      if (checked) return;
      const from = slots.indexOf(n);
      if (k == null) { if (from >= 0) slots[from] = null; }
      else {
        const prev = slots[k];
        if (from >= 0) slots[from] = prev || null;
        slots[k] = n;
      }
      motion.haptic(6);
      draw();
    }
    function next() {
      if (i < rounds.length - 1) { i++; begin(); return; }
      i = rounds.length; draw();
    }

    /* Glisser au doigt (souris et clavier passent par l'appui simple) */
    function draggable(el, n) {
      el.addEventListener('pointerdown', (ev) => {
        if (checked || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
        const x0 = ev.clientX, y0 = ev.clientY;
        let ghost = null, over = null, dx = 0, dy = 0, raf = 0, lastY = y0;
        const scroller = el.closest('.dialog-body') || body.parentElement;
        const hit = (x, y) => { const t = document.elementFromPoint(x, y); return t && t.closest('.pd-drop'); };
        const scrollTick = () => {
          if (!ghost || !scroller) return;
          const r = scroller.getBoundingClientRect();
          const v = lastY < r.top + 56 ? -8 : lastY > r.bottom - 56 ? 8 : 0;
          if (v) scroller.scrollTop += v;
          raf = requestAnimationFrame(scrollTick);
        };
        const move = (e) => {
          lastY = e.clientY;
          if (!ghost) {
            if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
            const r = el.getBoundingClientRect();
            dx = x0 - r.left; dy = y0 - r.top;
            ghost = el.cloneNode(true);
            ghost.classList.add('pd-ghost');
            Object.assign(ghost.style, { width: r.width + 'px', height: r.height + 'px' });
            document.body.appendChild(ghost);
            el.classList.add('pd-lifted');
            body.classList.add('pd-dragging');
            motion.haptic(4);
            raf = requestAnimationFrame(scrollTick);
          }
          e.preventDefault();
          ghost.style.transform = `translate(${e.clientX - dx}px, ${e.clientY - dy}px) rotate(-1.5deg)`;
          const t = hit(e.clientX, e.clientY);
          if (t !== over) { over && over.classList.remove('pd-over'); over = t; over && over.classList.add('pd-over'); }
        };
        const up = (e) => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', up);
          cancelAnimationFrame(raf);
          if (!ghost) return; // simple appui : géré par click
          el.dataset.dragged = '1';
          setTimeout(() => { delete el.dataset.dragged; }, 0);
          ghost.remove(); el.classList.remove('pd-lifted'); body.classList.remove('pd-dragging');
          over && over.classList.remove('pd-over');
          if (e.type === 'pointercancel' || !over) { draw(); return; }
          place(n, over.dataset.k != null ? +over.dataset.k : null);
        };
        window.addEventListener('pointermove', move, { passive: false });
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
      });
    }
    function card(n, where) {
      const b = h('button.pd-card', { type: 'button' }, h('span.pd-t', n.title));
      draggable(b, n);
      b.addEventListener('click', () => {
        if (b.dataset.dragged) return;
        if (where === 'tray') { const k = slots.indexOf(null); if (k >= 0) place(n, k); }
        else place(n, null);
      });
      b.setAttribute('aria-label', where === 'tray' ? `${n.title} : poser au premier emplacement libre` : `${n.title} : retirer`);
      return b;
    }

    function draw() {
      U.clear(body);
      // bilan
      if (i >= rounds.length) {
        const total = rounds.length;
        body.appendChild(h('div.pd-end',
          h('div.pd-end-num', `${clean}/${total}`),
          h('p.pd-end-t', clean === total ? 'Sans faute : le plan est en place.' : `${total - clean} plan${total - clean > 1 ? 's' : ''} à revoir.`),
          h('div.pd-actions',
            misses.length ? ui.btn('Refaire les erreurs', { variant: 'filled', icon: 'undo', onClick: () => start(misses.slice()) }) : null,
            ui.btn(misses.length ? 'Terminer' : 'Recommencer', { variant: misses.length ? 'text' : 'tonal', onClick: () => (misses.length ? close() : start(roundsOf(maps))) }),
            misses.length ? null : ui.btn('Terminer', { variant: 'filled', onClick: () => close() }))));
        return;
      }
      const R0 = rounds[i];
      const ok = checked && isRight();
      body.appendChild(h('div.pd-head',
        h('div.pd-progress', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': rounds.length, 'aria-valuenow': i },
          h('span', { style: { width: `${(i / rounds.length) * 100}%` } })),
        h('p.pd-count', `${i + 1} / ${rounds.length}`),
        h('p.pd-ask', checked ? (ok ? 'Bien joué : la carte est reconstruite.' : 'Correction : voici la carte juste.')
          : full() ? 'Tout est posé. Vérifie, ou déplace encore.' : 'Glisse chaque partie sur sa branche. Les flèches donnent un indice.')));

      // la carte à reconstruire : le parent, puis une branche par enfant
      const tree = h('div.pd-tree');
      if (R0.path.length) tree.appendChild(h('p.pd-path', R0.path.join(' › ')));
      tree.appendChild(h('div.pd-root', R.icon('outline', 16), h('span', R0.parent.title)));
      const list = h('ol.pd-branches');
      const order = checked ? R0.kids : slots;
      order.forEach((n, k) => {
        const yours = checked ? slots.indexOf(n) : k;
        const good = checked && yours === k;
        const hint = branch(R0, checked ? n : R0.kids[k]);
        const drop = h('div.pd-drop', { class: [n ? 'filled' : 'empty', checked ? (good ? 'ok' : 'ko') : ''].join(' '), dataset: { k: String(k) } },
          h('span.pd-num', String(k + 1)),
          n ? (checked ? h('span.pd-t', n.title) : card(n, 'slot')) : h('span.pd-empty', 'à placer'),
          checked && !good ? h('span.pd-was', `tu l’avais en ${yours + 1}`) : null,
          good ? R.icon('check', 18) : null);
        list.appendChild(h('li.pd-branch', hint ? h('span.pd-hint', hint) : null, drop));
        if (checked && k < order.length - 1) {
          const w = why(R0.map, n, order[k + 1]);
          if (w) list.appendChild(h('li.pd-why', R.icon('chevronDown', 14), w));
        }
      });
      tree.appendChild(list);
      body.appendChild(tree);

      if (!checked) {
        const left = deck.filter((n) => !slots.includes(n));
        body.appendChild(h('div.pd-tray.pd-drop', { dataset: { tray: '1' } },
          h('p.pd-tray-t', left.length ? `À placer · ${left.length}` : 'Rien à placer'),
          h('div.pd-pool', left.map((n) => card(n, 'tray'))),
          h('div.pd-actions',
            slots.some(Boolean) ? ui.btn('Tout reprendre', { variant: 'text', onClick: () => { slots = slots.map(() => null); draw(); } }) : null,
            ui.btn('Passer', { variant: 'text', onClick: () => { misses.push(R0); next(); } }),
            full() ? ui.btn('Vérifier', { variant: 'filled', icon: 'check', onClick: check }) : null)));
      } else {
        const last = i === rounds.length - 1;
        body.appendChild(h('div.pd-actions',
          ok ? null : ui.btn('Réessayer', { variant: 'text', onClick: () => { misses.pop(); begin(); } }),
          ui.btn(last ? 'Voir le bilan' : 'Suivant', { variant: 'filled', icon: last ? null : 'chevronRight', onClick: next })));
      }
    }

    ui.dialog({
      title: 'Remettre le plan en ordre', cls: 'pd-dialog', sheet: true, autoFocus: false, origin,
      body, actions: [],
      onOpen: (box, c) => { close = c; begin(); },
    });
  }

  R.planDrill = { open, plansOf, roundsOf };
})(window.R);
