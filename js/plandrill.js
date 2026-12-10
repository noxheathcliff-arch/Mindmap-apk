/* Pioneer — « Remettre le plan en ordre » : on retrouve l'ordre des parties d'un plan.
 *
 * Une manche par nœud du plan qui a au moins deux enfants : ses enfants arrivent mélangés,
 * on les touche dans l'ordre. Quand tout est posé, correction : bien placé, mal placé (et la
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
    let i = 0, picked = [], deck = [], checked = false;
    let misses = []; // manches ratées (pour « Refaire les erreurs »)
    let clean = 0;

    const start = (list) => { rounds = list; i = 0; misses = []; clean = 0; begin(); };
    const begin = () => { picked = []; checked = false; deck = shuffled(rounds[i].kids); draw(); };

    function check() {
      checked = true;
      const R0 = rounds[i];
      const ok = picked.every((n, k) => n === R0.kids[k]);
      if (ok) { clean++; motion.haptic(6); } else { misses.push(R0); motion.haptic(14); }
      draw();
      if (ok) {
        const el = body.querySelector('.pd-slots');
        if (el && motion.burst) { const r = el.getBoundingClientRect(); motion.burst(r.left + r.width / 2, r.top + r.height / 2); }
      }
    }
    function pick(n) {
      if (checked || picked.includes(n)) return;
      picked.push(n);
      motion.haptic(6);
      if (picked.length === deck.length) check(); else draw();
    }
    function unpick(n) {
      if (checked) return;
      const k = picked.indexOf(n);
      if (k >= 0) picked.splice(k, 1);
      draw();
    }
    function next() {
      if (i < rounds.length - 1) { i++; begin(); return; }
      i = rounds.length; draw();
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
      body.appendChild(h('div.pd-head',
        h('div.pd-progress', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': rounds.length, 'aria-valuenow': i },
          h('span', { style: { width: `${(i / rounds.length) * 100}%` } })),
        h('p.pd-count', `${i + 1} / ${rounds.length}`),
        R0.path.length ? h('p.pd-path', R0.path.join(' › ')) : null,
        h('h3.pd-parent', R0.parent.title),
        h('p.pd-ask', checked ? (picked.every((n, k) => n === R0.kids[k]) ? 'Bien joué : tout est à sa place.' : 'Correction : voici le bon ordre.')
          : picked.length ? 'Continue. Touche une partie posée pour la retirer.' : `Touche ses ${R0.kids.length} parties dans l’ordre du plan.`)));

      // emplacements numérotés
      const slots = h('ol.pd-slots');
      const order = checked ? R0.kids : picked;
      order.forEach((n, k) => {
        const yours = checked ? picked.indexOf(n) : k;
        const good = checked && yours === k;
        const li = h('li.pd-slot', { class: checked ? (good ? 'ok' : 'ko') : '' },
          h('span.pd-num', String(k + 1)),
          h('span.pd-t', n.title),
          checked && !good ? h('span.pd-was', { title: 'Ta place' }, `tu l’avais en ${yours + 1}`) : null,
          checked && good ? R.icon('check', 18) : null);
        if (!checked) { li.classList.add('ripple'); li.tabIndex = 0; li.setAttribute('role', 'button'); li.addEventListener('click', () => unpick(n)); }
        slots.appendChild(li);
        // pourquoi on passe à la suivante (une fois corrigé)
        if (checked && k < order.length - 1) {
          const w = why(R0.map, n, order[k + 1]);
          if (w) slots.appendChild(h('li.pd-why', { 'aria-hidden': 'false' }, R.icon('chevronDown', 14), w));
        }
      });
      for (let k = order.length; k < R0.kids.length; k++) slots.appendChild(h('li.pd-slot.pd-hole', h('span.pd-num', String(k + 1))));
      body.appendChild(slots);

      if (!checked) {
        const pool = h('div.pd-pool');
        for (const n of deck) {
          const used = picked.includes(n);
          const b = h('button.pd-chip', { type: 'button', disabled: used, class: used ? 'used' : '' }, n.title);
          b.addEventListener('click', () => pick(n));
          pool.appendChild(b);
        }
        body.appendChild(pool);
        body.appendChild(h('div.pd-actions',
          picked.length ? ui.btn('Effacer', { variant: 'text', onClick: () => { picked = []; draw(); } }) : null,
          ui.btn('Passer', { variant: 'text', onClick: () => { misses.push(R0); next(); } })));
      } else {
        const last = i === rounds.length - 1;
        const ok = picked.every((n, k) => n === R0.kids[k]);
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
