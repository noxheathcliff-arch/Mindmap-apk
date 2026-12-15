/* Pioneer — Cours et dossiers : le plan du cours devient une arborescence qu'on parcourt.
   Un cours rangé en dossiers (parties, titres, chapitres, sections) s'ouvre sur sa carte du plan
   et son sommaire ; chaque dossier a sa page, son plan, sa révision. Un cours à plat garde sa grille. */
(function (R) {
  'use strict';
  const { U, ui, store: S } = R;
  const { h } = U;
  R.views = R.views || {};

  const KIND_ORDER = ['partie', 'titre', 'soustitre', 'chapitre', 'section', 'soussection', 'paragraphe'];
  const KIND_PLURAL = { partie: 'parties', titre: 'titres', soustitre: 'sous-titres', chapitre: 'chapitres', section: 'sections', soussection: 'sous-sections', paragraphe: 'paragraphes', autre: 'dossiers' };
  const KIND_OF = { partie: 'de la partie', titre: 'du titre', soustitre: 'du sous-titre', chapitre: 'du chapitre', section: 'de la section', soussection: 'de la sous-section', paragraphe: 'du paragraphe', autre: 'du dossier' };

  /** Numéro d'affichage : le dernier mot du numéro s'il en est un (« Partie II » → II), sinon le rang */
  function numeral(label, i) {
    const t = String(label || '').trim().split(/\s+/).pop().replace(/[.)]$/, '');
    const m = t.match(/^([IVXLCDM]+|\d+|[A-Z])(?:er|re)?$/);
    return m ? m[1] : String(i + 1);
  }
  const kindLabel = (f) => f.label || S.FOLDER_LABELS[f.kind];
  R.numeral = numeral;
  const plain = (s) => (R.md ? R.md.plain(s) : String(s || ''));
  const pct = (p) => Math.round(p * 100) + ' %';

  /* ---- Mémoire du sommaire : parties dépliées (par cours, dans ce navigateur) ---- */
  const openKey = (cid) => 'ratio.sommaire.' + cid;
  function readOpen(cid) {
    try { const v = localStorage.getItem(openKey(cid)); return v == null ? null : new Set(JSON.parse(v)); } catch { return null; }
  }
  function writeOpen(cid, set) { try { localStorage.setItem(openKey(cid), JSON.stringify([...set])); } catch { /* stockage indisponible */ } }

  /* ------------------------------------------------------------------ */
  /* Actions sur les cartes                                             */
  /* ------------------------------------------------------------------ */
  R.actions.renameMap = async function (m) {
    const v = await ui.form({
      title: 'Renommer la carte', icon: 'edit', ok: 'Enregistrer', cls: 'm3-form', outlined: true,
      fields: [{ key: 'title', label: 'Titre de la carte', value: m.title, icon: 'map', required: true }],
    });
    if (v) S.updateMap(m.id, { title: v.title.trim() });
  };

  /** Ranger une carte : un cours ou l'un de ses dossiers, dans l'arbre du plan */
  R.actions.moveMap = async function (m) {
    const opts = [];
    for (const c of S.coursesSorted()) {
      opts.push({ courseId: c.id, folderId: null, depth: 0, c });
      const walk = (fid, d) => {
        for (const x of S.unitsIn(c.id, fid).items) if (x.folder) { opts.push({ courseId: c.id, folderId: x.folder.id, depth: d, f: x.folder }); if (d < 12) walk(x.folder.id, d + 1); }
      };
      walk(null, 1);
    }
    const here = (o) => o.courseId === m.courseId && o.folderId === (m.folderId || null);
    if (!opts.some((o) => !here(o))) { ui.snack('Crée d’abord un autre cours ou un dossier.'); return; }
    let chosen = opts.find((o) => !here(o));
    const list = h('div.choice-list.move-tree', { role: 'radiogroup' }, opts.map((o) => {
      const cur = here(o);
      const b = h('button.list-item.choice', { type: 'button', role: 'radio', disabled: cur, 'aria-checked': String(o === chosen), style: { '--d': o.depth } },
        o.f ? h('span.move-ic', R.icon('folder', 18)) : R.courseArt.mark(o.c, { size: 'sm' }),
        h('span.choice-l', o.f ? h('span', h('b', kindLabel(o.f)), o.f.label && o.f.title !== o.f.label ? ' · ' + o.f.title : '') : o.c.title,
          cur ? h('span.choice-sub', 'Emplacement actuel') : null),
        h('span.choice-check', R.icon('check', 20)));
      b.addEventListener('click', () => { chosen = o; U.$$('.choice', list).forEach((x) => x.setAttribute('aria-checked', String(x === b))); });
      return b;
    }));
    const ok = await ui.dialog({ title: 'Ranger la carte dans…', icon: 'folder', body: list, actions: [{ label: 'Annuler', value: false }, { label: 'Ranger ici', value: true, variant: 'filled' }] });
    if (!ok) return;
    S.moveMap(m.id, chosen.courseId, chosen.folderId);
    const where = chosen.f ? `${kindLabel(chosen.f)} · ${chosen.f.title}` : S.course(chosen.courseId).title;
    ui.snack(`Carte rangée dans « ${where} »`, { action: 'Ouvrir', onAction: () => R.app.go(chosen.f ? '#/dossier/' + chosen.f.id : '#/cours/' + chosen.courseId) });
  };

  R.actions.deleteMap = async function (m, after) {
    const snap = S.deleteMap(m.id);
    if (after) after();
    ui.snack(`« ${m.title} » supprimée`, { action: 'Annuler', onAction: () => S.restore(snap), duration: 6000 });
  };

  /** Place d'une unité parmi ses voisines (pour Monter / Descendre) */
  function siblingIndex(courseId, folderId, id) {
    const { items } = S.unitsIn(courseId, folderId || null);
    return { i: items.findIndex((x) => (x.folder || x.map).id === id), n: items.length };
  }
  function shiftItems(courseId, parentId, id) {
    if (!S.hasFolders(courseId)) return [];
    const { i, n } = siblingIndex(courseId, parentId, id);
    return [
      i > 0 ? { label: 'Monter', icon: 'arrowUp', onClick: () => S.shiftUnit(courseId, parentId || null, id, -1) } : null,
      i >= 0 && i < n - 1 ? { label: 'Descendre', icon: 'chevronDown', onClick: () => S.shiftUnit(courseId, parentId || null, id, 1) } : null,
    ];
  }

  R.actions.mapMenu = function (anchor, m, after, { inEditor } = {}) {
    ui.menu(anchor, [
      { label: 'Renommer', icon: 'edit', onClick: () => R.actions.renameMap(m) },
      { label: 'Dupliquer', icon: 'copy', onClick: () => { const c = S.duplicateMap(m.id); ui.snack('Carte dupliquée', { action: 'Ouvrir', onAction: () => R.app.go('#/carte/' + c.id) }); } },
      { label: 'Ranger dans…', icon: 'folder', onClick: () => R.actions.moveMap(m) },
      ...(inEditor || m.role === 'plan' ? [] : shiftItems(m.courseId, m.folderId, m.id)),
      { label: 'Réviser cette carte', icon: 'cards', onClick: () => R.app.go('#/reviser/carte/' + m.id) },
      // préférence du cours (fiche ou carte d'abord) : modifiable d'ici, sans repasser par le cours
      inEditor && S.course(m.courseId) && R.actions.courseStudy ? { label: ((c) => { const v = (c && c.study) || (S.data.settings.study !== 'ask' ? S.data.settings.study : null); return v === 'learn' ? 'Ouvrir d’abord : la fiche' : v === 'review' ? 'Ouvrir d’abord : la carte' : 'Fiche ou carte d’abord ?'; })(S.course(m.courseId)), icon: 'outline',
        onClick: () => setTimeout(() => R.actions.courseStudy(S.course(m.courseId), anchor, { onPick: R.actions.onStudyPick }), 0) } : null,
      m.readOnly
        ? { label: 'Autoriser les modifications', icon: 'lockOpen', onClick: () => S.setReadOnly(m.id, false) }
        : { label: 'Lecture seule', icon: 'lock', onClick: () => { S.setReadOnly(m.id, true); ui.snack(`« ${m.title} » en lecture seule`, { action: 'Annuler', onAction: () => S.setReadOnly(m.id, false) }); } },
      { divider: true },
      { label: 'Exporter en Markdown', icon: 'export', onClick: () => U.download(`${U.slug(m.title)}.md`, R.outline.markdown(m), 'text/markdown') },
      { label: 'Exporter (JSON)', icon: 'export', onClick: () => U.download(`${U.slug(m.title)}.json`, JSON.stringify(m, null, 2)) },
      inEditor ? { label: 'Imprimer la fiche', icon: 'print', onClick: () => R.app.go('#/carte/' + m.id + '/plan?print=1') } : null,
      inEditor ? { divider: true } : null,
      inEditor && !m.readOnly && R.actions.chooseLayout ? { label: 'Disposition…', icon: 'tidy', onClick: () => R.actions.chooseLayout() } : null,
      inEditor && !m.readOnly && R.actions.organize ? { label: 'Améliorer l’organisation…', icon: 'tidy', onClick: () => R.actions.organize() } : null,
      inEditor ? { label: 'Couleurs des nœuds…', icon: 'palette', onClick: () => R.colors.openDialog() } : null,
      inEditor && (R.colors.settings().mode !== 'off' || R.colors.settings().last)
        ? { label: R.colors.settings().mode === 'off' ? 'Afficher les couleurs' : 'Masquer les couleurs', icon: R.colors.settings().mode === 'off' ? 'eye' : 'eyeOff', onClick: () => R.colors.toggle() } : null,
      { divider: true },
      { label: 'Supprimer', icon: 'trash', danger: true, onClick: () => R.actions.deleteMap(m, after) },
    ]);
  };

  /* ------------------------------------------------------------------ */
  /* Actions sur les dossiers                                           */
  /* ------------------------------------------------------------------ */
  /** Niveau proposé : celui des voisins, sinon le niveau sous le parent (Partie → Titre → … → Section) */
  function kindDefault(courseId, parentId) {
    const sib = S.unitsIn(courseId, parentId).items.find((x) => x.folder);
    if (sib) return sib.folder.kind;
    const p = S.folder(parentId);
    if (!p) return 'partie';
    const i = KIND_ORDER.indexOf(p.kind);
    return i >= 0 && i < KIND_ORDER.length - 1 ? KIND_ORDER[i + 1] : 'autre';
  }
  function autoLabel(courseId, parentId, kind) {
    if (kind === 'autre') return '';
    const n = S.unitsIn(courseId, parentId).items.filter((x) => x.folder && x.folder.kind === kind).length + 1;
    return S.FOLDER_LABELS[kind] + ' ' + (kind === 'partie' || kind === 'titre' ? U.roman(n) : n);
  }
  const KIND_CHOICES = S.FOLDER_KINDS.map((k) => ({ value: k, label: S.FOLDER_LABELS[k] }));

  R.actions.newFolder = async function (courseId, parentId = null, { from } = {}) {
    const kind = kindDefault(courseId, parentId);
    let auto = autoLabel(courseId, parentId, kind);
    const v = await ui.form({
      title: parentId ? 'Nouveau sous-dossier' : 'Nouvelle partie', icon: 'folder', ok: 'Créer', origin: from,
      cls: 'm3-form', outlined: true,
      fields: [
        { key: 'title', label: 'Intitulé', icon: 'type', placeholder: 'Ex. Les relations individuelles de travail', required: true },
        { key: 'label', label: 'Numéro', icon: 'list', value: auto, placeholder: 'Ex. Partie I, Chapitre 2', support: 'Se remplit selon le niveau choisi' },
        { key: 'kind', label: 'Niveau dans le plan', value: kind, choices: KIND_CHOICES, chips: true,
          onChange: (k, inputs) => { if (inputs.label.value === auto) { auto = autoLabel(courseId, parentId, k); inputs.label.value = auto; inputs.label.dispatchEvent(new Event('input')); } } },
        { key: 'note', label: 'Pourquoi ici ?', icon: 'note', multiline: true, maxlength: 600, counter: true, support: 'Facultatif', placeholder: 'Ce que ce dossier apporte au cours, et pourquoi il vient à ce moment.' },
      ],
    });
    if (!v) return null;
    const f = S.addFolder(courseId, parentId, v);
    ui.snack(`« ${f.label || f.title} » créé`, { action: 'Ouvrir', onAction: () => R.app.go('#/dossier/' + f.id) });
    return f;
  };

  R.actions.editFolder = async function (f) {
    const v = await ui.form({
      title: 'Modifier le dossier', icon: 'edit', ok: 'Enregistrer', cls: 'm3-form', outlined: true,
      fields: [
        { key: 'title', label: 'Intitulé', icon: 'type', value: f.title, required: true },
        { key: 'label', label: 'Numéro', icon: 'list', value: f.label, placeholder: 'Ex. Partie I, Chapitre 2' },
        { key: 'kind', label: 'Niveau dans le plan', value: f.kind, choices: KIND_CHOICES, chips: true },
        { key: 'note', label: 'Pourquoi ici ?', icon: 'note', value: f.note || '', multiline: true, maxlength: 600, counter: true, support: 'Facultatif' },
      ],
    });
    if (v) S.updateFolder(f.id, { title: v.title.trim(), label: v.label.trim(), kind: v.kind, note: v.note.trim() });
  };

  R.actions.folderMenu = function (anchor, f, { onDelete, inFolder, extra = [] } = {}) {
    ui.menu(anchor, [
      ...extra,
      { label: inFolder ? 'Renommer…' : 'Modifier', icon: 'edit', onClick: () => R.actions.editFolder(f) },
      { label: 'Nouvelle carte ici', icon: 'plus', onClick: () => R.actions.newMap(f.courseId, { folderId: f.id }) },
      { label: 'Nouveau sous-dossier', icon: 'folder', onClick: () => R.actions.newFolder(f.courseId, f.id) },
      inFolder ? null : { label: 'Réviser ce dossier', icon: 'cards', onClick: () => R.app.go('#/reviser/dossier/' + f.id) },
      { divider: true },
      ...shiftItems(f.courseId, f.parentId, f.id),
      { divider: true },
      { label: 'Supprimer le dossier', icon: 'trash', danger: true, onClick: () => {
        const snap = S.deleteFolder(f.id);
        if (onDelete) onDelete();
        ui.snack(`« ${f.label || f.title} » supprimé · son contenu remonte d’un niveau`, { action: 'Annuler', onAction: () => S.restore(snap), duration: 6000 });
      } },
    ]);
  };

  /* ------------------------------------------------------------------ */
  /* Sommaire : tout le plan d'un coup d'œil, et la recherche dedans    */
  /* ------------------------------------------------------------------ */
  R.actions.sommaire = function (courseId, { folderId = null, mapId = null, from } = {}) {
    const c = S.course(courseId);
    if (!c) return;
    const onPath = new Set();
    if (mapId) S.locate(S.map(mapId)).forEach((f) => onPath.add(f.id));
    if (folderId) S.folderPath(folderId).forEach((f) => onPath.add(f.id));
    let close = () => {};
    const go = (href) => (e) => { e.preventDefault(); close(); R.app.go(href); };

    const entry = (href, num, label, title, { cur, path, plan, meta } = {}) =>
      h('a.som-item', { href, onclick: go(href), class: (cur ? 'cur ' : '') + (path ? 'path ' : '') + (plan ? 'plan' : ''), 'aria-current': cur ? 'page' : null },
        h('span.som-num', plan ? R.icon('outline', 16) : num),
        h('span.som-txt', label && label !== num ? h('span.som-label', label) : null, h('span.som-title', title)),
        meta || null);
    const walk = (fid, depth) => {
      const { items, plan } = S.unitsIn(courseId, fid);
      const ul = h('ul.som-list', { class: depth ? 'nested' : '' });
      if (plan) {
        // ligne compacte : « Plan de la partie » suffit, le titre générique « Plan » faisait doublon
        const kindName = fid ? 'Plan ' + KIND_OF[(S.folder(fid) || {}).kind || 'autre'] : 'Plan du cours';
        const own = plan.title && !/^plan( du cours)?$/i.test(plan.title.trim()) ? plan.title : null;
        ul.appendChild(h('li', entry('#/carte/' + plan.id, '', own ? kindName : null, own || kindName, { plan: true, cur: mapId === plan.id })));
      }
      let nf = 0, nm = 0;
      for (const x of items) {
        if (x.folder) {
          const f = x.folder, st = S.folderStats(f.id);
          ul.appendChild(h('li.som-f', entry('#/dossier/' + f.id, numeral(f.label, nf++), kindLabel(f), f.title,
            { cur: folderId === f.id, path: onPath.has(f.id), meta: st.due ? h('span.som-due', String(st.due)) : null }), depth < 16 ? walk(f.id, depth + 1) : null));
        } else {
          const m = x.map, st = S.mapStats(m);
          ul.appendChild(h('li', entry('#/carte/' + m.id, numeral(m.label, nm++), m.label || null, m.title,
            { cur: mapId === m.id, meta: st.due && st.reviewable ? h('span.som-due', String(st.due)) : null })));
        }
      }
      return ul;
    };
    const tree = h('nav.som-tree', { 'aria-label': 'Plan du cours' }, walk(null, 0));
    const results = h('div.som-results', { hidden: true, role: 'list' });
    const q = h('input.som-q', { type: 'search', placeholder: 'Une partie, une carte, une notion…', 'aria-label': 'Chercher dans le cours', autocomplete: 'off' });

    const mark = (text, nq) => {
      const i = U.norm(text).indexOf(nq);
      return i < 0 ? text : [text.slice(0, i), h('mark', text.slice(i, i + nq.length)), text.slice(i + nq.length)];
    };
    const chips = (folders, extra) => h('span.som-path', [...folders.map((f) => kindLabel(f)), extra].filter(Boolean).map((t) => h('span.chip-path', t)));
    const search = () => {
      const nq = U.norm(q.value.trim());
      tree.hidden = !!nq;
      results.hidden = !nq;
      if (!nq) return;
      U.clear(results);
      const hits = [];
      for (const f of S.data.folders) if (f.courseId === courseId && U.norm(f.label + ' ' + f.title).includes(nq)) {
        hits.push({ rank: 0, el: h('a.som-hit', { href: '#/dossier/' + f.id, onclick: go('#/dossier/' + f.id), role: 'listitem' },
          h('span.som-hit-k', R.icon('folder', 16), kindLabel(f)), h('span.som-hit-t', mark(f.title, nq)), chips(S.folderPath(f.parentId))) });
      }
      for (const m of S.data.maps) {
        if (m.courseId !== courseId) continue;
        const where = S.locate(m);
        if (U.norm((m.label || '') + ' ' + m.title).includes(nq)) {
          hits.push({ rank: 1, el: h('a.som-hit', { href: '#/carte/' + m.id, onclick: go('#/carte/' + m.id), role: 'listitem' },
            h('span.som-hit-k', R.icon('map', 16), m.role === 'plan' ? 'Plan' : m.label || 'Carte'), h('span.som-hit-t', mark(m.title, nq)), chips(where)) });
        }
        for (const n of m.nodes) {
          if (hits.length > 60) break;
          if (!U.norm(n.title).includes(nq)) continue;
          const href = '#/carte/' + m.id + '?n=' + n.id;
          hits.push({ rank: 2, el: h('a.som-hit', { href, onclick: go(href), role: 'listitem' },
            h('span.som-hit-k', R.icon('dot', 16), S.TYPES[n.type] ? S.TYPES[n.type].label : 'Nœud'), h('span.som-hit-t', mark(n.title, nq)), chips(where, m.label || m.title)) });
        }
      }
      hits.sort((a, b) => a.rank - b.rank);
      if (!hits.length) results.appendChild(h('p.som-empty', 'Rien de tel dans ce cours.'));
      hits.slice(0, 40).forEach((x) => results.appendChild(x.el));
    };
    q.addEventListener('input', U.debounce(search, 80));

    // en-tête fixe (cours + recherche) au-dessus d'une liste qui défile seule (M3 : en-tête fixe, corps défilant)
    const scroller = h('div.som-scroll', tree, results);
    const head = h('div.som-head',
      h('p.som-course', R.courseArt.mark(c, { size: 'sm' }), h('span', c.title)),
      h('label.som-search', R.icon('search', 20), q));
    scroller.addEventListener('scroll', () => head.classList.toggle('lifted', scroller.scrollTop > 2), { passive: true });
    const body = h('div.som', head, scroller);
    ui.dialog({
      title: 'Sommaire', body, cls: 'sommaire', origin: from, sheet: true,
      actions: [{ label: 'Fermer', value: undefined }],
      onOpen: (box, cl) => {
        close = () => cl(undefined);
        R.courseArt.tint(box, c);
        const cur = box.querySelector('.som-item.cur');
        if (cur) requestAnimationFrame(() => cur.scrollIntoView({ block: 'center' }));
      },
    });
  };

  /** Ce que contient un dossier, en mots : « 3 chapitres · 12 cartes » */
  function contentsText(courseId, folderId) {
    const { items } = S.unitsIn(courseId, folderId);
    const kinds = {};
    let maps = 0;
    for (const x of items) { if (x.folder) kinds[x.folder.kind] = (kinds[x.folder.kind] || 0) + 1; else maps++; }
    const parts = Object.entries(kinds).map(([k, n]) => (n > 1 ? `${n} ${KIND_PLURAL[k]}` : `1 ${S.FOLDER_LABELS[k].toLowerCase()}`));
    if (maps) parts.push(U.plural(maps, 'carte'));
    return parts.join(' · ') || 'Vide';
  }

  /* ------------------------------------------------------------------ */
  /* Intérieur d'un cours (v4.4) : en-tête court, puis le sommaire.     */
  /* Comme la table des matières d'un polycopié : un seul arbre, une    */
  /* seule numérotation, les cartes en feuilles. Le reste (chiffres,    */
  /* outils d'auteur) passe dans le menu ⋮.                             */
  /* ------------------------------------------------------------------ */
  /** Étiquette d'un dossier, toujours numérotée : « Partie I », « Chapitre 2 » */
  const folderTag = (f, i) => f.label || `${S.FOLDER_LABELS[f.kind]} ${f.kind === 'partie' || f.kind === 'titre' ? U.roman(i + 1) : i + 1}`;
  const PLAN_OF = { partie: 'Plan de la partie', titre: 'Plan du titre', soustitre: 'Plan du sous-titre', chapitre: 'Plan du chapitre', section: 'Plan de la section', soussection: 'Plan de la sous-section', paragraphe: 'Plan du paragraphe', autre: 'Plan du dossier' };
  const editing = new Set(); // cours en mode « Modifier le plan » (le temps de la session)

  /* ---- Mise en page du sommaire : liste, grille, petite grille, carrousel (retenue dans ce navigateur) ---- */
  const LAYOUTS = [
    { id: 'liste', label: 'Liste', icon: 'list', hint: 'déplier sur place' },
    { id: 'grille', label: 'Grille', icon: 'grid' },
    { id: 'mini', label: 'Petite grille', icon: 'gridSmall', hint: 'tout d’un coup d’œil' },
    { id: 'carrousel', label: 'Carrousel', icon: 'carousel', hint: 'une partie à la fois' },
  ];
  const LAYOUT_KEY = 'ratio.sommaire.layout';
  function readLayout() { try { const v = localStorage.getItem(LAYOUT_KEY); return LAYOUTS.some((l) => l.id === v) ? v : 'liste'; } catch { return 'liste'; } }
  function writeLayout(v) { try { localStorage.setItem(LAYOUT_KEY, v); } catch { /* stockage indisponible */ } }

  /** Couleur de l'onglet d'intercalaire n° i (la même suite que dans le classeur animé, js/binder.js) */
  const TABS = ['#f4c6bf', '#f8d4ad', '#c7e5c2', '#b9e1dc', '#bcdcef', '#c4d4f3', '#d6cdf3', '#efc9e5'];
  const tabTint = (i) => ((window.Binder && window.Binder.TABS) || TABS)[((i % TABS.length) + TABS.length) % TABS.length];

  function dueMark(n) {
    return n ? h('span.bd-due', { title: `${n} à revoir` }, R.icon('clock', 14), h('span', String(n)), h('span.toc-sr', ' à revoir')) : null;
  }
  /** Tous les dossiers d'un sous-arbre (pour « Tout déplier ») */
  function allFolders(courseId, folderId, out = []) {
    for (const x of S.unitsIn(courseId, folderId).items) if (x.folder) { out.push(x.folder.id); allFolders(courseId, x.folder.id, out); }
    return out;
  }
  function moreBtn(ctx, title, onClick) {
    if (!ctx.edit) return null;
    const b = ui.iconBtn('more', { title, cls: 'bd-more' });
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(b); });
    return b;
  }

  /** Feuille blanche perforée : la carte du plan de ce niveau */
  function planSheet(plan, f, ctx) {
    return h('div.bd-item.bd-is-sheet',
      h('a.bd-sheet.bd-plan.ripple', { href: '#/carte/' + plan.id },
        h('span.bd-sheet-ic', R.icon('outline', 20)),
        h('span.bd-txt', h('span.bd-title', f ? PLAN_OF[f.kind] || PLAN_OF.autre : 'Plan du cours'), h('span.bd-sub', 'vue d’ensemble en une carte'))),
      moreBtn(ctx, 'Options de la carte', (b) => R.actions.mapMenu(b, plan, ctx.rerender)));
  }
  /** Feuille blanche perforée : une carte de contenu */
  function mapSheet(m, ctx, thumb) {
    const st = S.mapStats(m);
    return h('div.bd-item.bd-is-sheet',
      h('a.bd-sheet.ripple', { href: '#/carte/' + m.id, class: thumb ? 'has-thumb' : '' },
        thumb ? h('span.bd-thumb', { dataset: { hero: 'map:' + m.id + ':thumb' } }, R.thumb(m)) : h('span.bd-sheet-ic', R.icon('map', 20)),
        h('span.bd-txt',
          h('span.bd-label', m.label || 'Carte', m.readOnly ? R.icon('lock', 12) : null),
          h('span.bd-title', h('span', { dataset: { hero: 'map:' + m.id + ':title' } }, m.title)),
          st.reviewable && st.due ? h('span.bd-meta', dueMark(st.due)) : null)),
      moreBtn(ctx, 'Options de la carte', (b) => R.actions.mapMenu(b, m, ctx.rerender)));
  }

  /** Aperçu du contenu d'un dossier (carrousel) : ses premières divisions */
  function peek(f) {
    const { items } = S.unitsIn(f.courseId, f.id);
    if (!items.length) return null;
    let nf = 0;
    const rows = items.slice(0, 4).map((x) => h('li', x.folder
      ? [h('b', folderTag(x.folder, nf++)), ' ', x.folder.title]
      : [R.icon('map', 14), ' ', x.map.title]));
    if (items.length > 4) rows.push(h('li.bd-peek-more', `et ${items.length - 4} de plus`));
    return h('ul.bd-peek', rows);
  }

  /** Intercalaire : carte teintée, onglet numéroté, perforation. En liste il se déplie sur place ;
   *  dans les autres mises en page, il ouvre sa page. */
  function divider(f, i, ctx, depth, layout) {
    const st = S.folderStats(f.id);
    const inner = S.unitsIn(f.courseId, f.id);
    const has = inner.items.length > 0 || !!inner.plan;
    const fold = layout === 'liste' && has;
    const open = fold && ctx.open.has(f.id);
    const tint = i + depth * 3;
    const card = h('section.bd-card', { class: `bd-${layout} d${Math.min(depth, 2)}` + (open ? ' open' : ''), style: { '--tab': tabTint(tint), '--tab-at': i % 4 } });
    const tag = folderTag(f, i);
    const link = h('a.bd-link.ripple', { href: '#/dossier/' + f.id, dataset: { hero: 'folder:' + f.id + ':band' } },
      h('span.bd-txt',
        layout === 'mini' ? null : h('span.bd-label', tag),
        h('span.bd-title', f.title),
        (layout === 'liste' && depth === 0) || layout === 'carrousel' ? (f.note ? h('span.bd-note', plain(f.note)) : null) : null,
        layout === 'carrousel' ? peek(f) : null,
        h('span.bd-meta', layout === 'mini' ? null : h('span', contentsText(f.courseId, f.id)), dueMark(st.due))));
    let tg = null, body = null;
    if (fold) {
      tg = h('button.bd-tg.icon-btn', { type: 'button', 'aria-expanded': String(open), 'aria-label': (open ? 'Replier ' : 'Déplier ') + tag }, R.icon('chevronDown', 22));
      body = h('div.bd-body', open ? bdList(f.courseId, f.id, ctx, depth + 1) : null);
      tg.addEventListener('click', () => {
        const now = !card.classList.contains('open');
        card.classList.toggle('open', now);
        tg.setAttribute('aria-expanded', String(now));
        tg.setAttribute('aria-label', (now ? 'Replier ' : 'Déplier ') + tag);
        if (now) { ctx.open.add(f.id); if (!body.firstChild) body.appendChild(bdList(f.courseId, f.id, ctx, depth + 1)); } else ctx.open.delete(f.id);
        writeOpen(f.courseId, ctx.open);
        if (ctx.onToggle) ctx.onToggle();
      });
    }
    card.append(
      h('span.bd-tab', { 'aria-hidden': 'true' }, layout === 'mini' ? tag.replace(/^(\S)\S*\s/, '$1. ') : numeral(f.label, i)),
      h('div.bd-head', link, h('div.bd-tools', tg, moreBtn(ctx, 'Options du dossier', (b) => R.actions.folderMenu(b, f)))),
      body || '');
    return card;
  }

  /** Mise en page « liste » : les intercalaires empilés, chacun dépliable, les feuilles rangées derrière */
  function bdList(courseId, folderId, ctx, depth) {
    const { items, plan } = S.unitsIn(courseId, folderId);
    const f = folderId && S.folder(folderId);
    const out = h('div.bd-stack', { class: depth ? 'nested' : 'top' });
    if (plan) out.appendChild(planSheet(plan, f, ctx));
    let nf = 0;
    for (const x of items) out.appendChild(x.folder ? divider(x.folder, nf++, ctx, depth, 'liste') : mapSheet(x.map, ctx, false));
    return out;
  }
  /** Mises en page « grille », « petite grille », « carrousel » : un niveau, chaque intercalaire ouvre sa page */
  function bdGrid(courseId, folderId, ctx, layout) {
    const { items, plan } = S.unitsIn(courseId, folderId);
    const f = folderId && S.folder(folderId);
    const out = h('div.bd-grid-wrap', { class: 'bd-w-' + layout });
    if (plan) out.appendChild(h('div.bd-stack.top', planSheet(plan, f, ctx)));
    // Bento : l'ordre du cours est gardé. Les dossiers qui se suivent forment une grille ;
    // une carte (Introduction, Conclusion…) prend toute la ligne, comme le plan.
    let run = [], nf = 0;
    const flush = () => {
      if (!run.length) return;
      const grid = h('div.bd-grid', { class: 'bd-g-' + layout, role: 'list' }, run.map((x) => h('div.bd-cell', { role: 'listitem' }, divider(x.folder, nf++, ctx, 0, layout))));
      out.appendChild(grid);
      if (layout === 'carrousel' && run.length > 1) {
        const dots = h('div.bd-dots', { 'aria-hidden': 'true' }, run.map((_, i) => h('span', { class: i ? '' : 'on' })));
        grid.addEventListener('scroll', () => {
          const k = Math.round(grid.scrollLeft / Math.max(1, grid.firstChild.offsetWidth));
          dots.querySelectorAll('span').forEach((d, j) => d.classList.toggle('on', j === k));
        }, { passive: true });
        out.appendChild(dots);
      }
      run = [];
    };
    for (const x of items) {
      if (x.folder) { run.push(x); continue; }
      flush();
      out.appendChild(h('div.bd-stack.top.bd-row', mapSheet(x.map, ctx, true)));
    }
    flush();
    return out;
  }

  /** Bloc « Sommaire » d'une page (cours ou dossier) */
  function tocSection(courseId, folderId, ctx, { title = 'Sommaire' } = {}) {
    const layout = readLayout();
    const ids = allFolders(courseId, folderId);
    const nested = ids.some((id) => S.unitsIn(courseId, id).items.length);
    let allBtn = null;
    if (nested && layout === 'liste') {
      allBtn = ui.btn('', { variant: 'text', cls: 'toc-all' });
      const sync = () => {
        const all = ids.every((id) => ctx.open.has(id));
        allBtn.dataset.all = all ? '1' : '';
        const l = allBtn.querySelector('.btn-label');
        if (l) l.textContent = all ? 'Tout replier' : 'Tout déplier'; else allBtn.appendChild(h('span.btn-label', all ? 'Tout replier' : 'Tout déplier'));
      };
      ctx.onToggle = sync;
      allBtn.addEventListener('click', () => {
        if (allBtn.dataset.all === '1') ids.forEach((id) => ctx.open.delete(id)); else ids.forEach((id) => ctx.open.add(id));
        writeOpen(courseId, ctx.open);
        ctx.rerender();
      });
      sync();
    }
    const cur = LAYOUTS.find((l) => l.id === layout);
    const lay = ui.iconBtn(cur.icon, { title: 'Mise en page : ' + cur.label.toLowerCase(), cls: 'toc-layout' });
    lay.setAttribute('aria-haspopup', 'menu');
    lay.addEventListener('click', () => ui.menu(lay, [{ header: 'Afficher le sommaire en' },
      ...LAYOUTS.map((l) => ({ icon: l.icon, label: l.label, hint: l.id === layout ? '✓' : l.hint, checked: l.id === layout,
        onClick: () => { if (l.id !== layout) { writeLayout(l.id); ctx.rerender(); } } }))]));
    const edit = ctx.edit ? h('div.toc-edit',
      h('p.toc-edit-t', R.icon('edit', 18), 'Modification du plan : ⋮ sur chaque élément pour renommer, déplacer ou supprimer.'),
      h('div.toc-edit-row',
        ui.btn(folderId ? 'Sous-dossier' : 'Nouvelle partie', { icon: 'folder', variant: 'tonal', onClick: (e) => R.actions.newFolder(courseId, folderId, { from: e.currentTarget }) }),
        ui.btn('Nouvelle carte', { icon: 'plus', variant: 'tonal', onClick: (e) => R.actions.newMap(courseId, { folderId, from: e.currentTarget }) }),
        h('span.sec-sp'),
        ui.btn('Terminer', { icon: 'check', variant: 'filled', onClick: () => { editing.delete(courseId); ctx.rerender(); } }))) : null;
    return h('section.toc-sec', { 'aria-label': title, class: 'lay-' + layout },
      h('div.toc-sec-head', h('h2.toc-sec-title', title), h('span.sec-sp'), allBtn, lay),
      edit, layout === 'liste' ? bdList(courseId, folderId, ctx, 0) : bdGrid(courseId, folderId, ctx, layout));
  }

  /** Une ligne de progression : « 12 % maîtrisé · 30 à revoir aujourd'hui » */
  function progressLine(st) {
    if (!st.reviewable) return h('p.ci-prog-t.muted', 'Pas encore de fiche à réviser ici.');
    return h('div.ci-prog',
      ui.progress(st.progress, { label: 'Maîtrise' }),
      h('p.ci-prog-t', h('b', pct(st.progress) + ' maîtrisé'), st.due ? ` · ${st.due} à revoir aujourd’hui` : ' · rien à revoir aujourd’hui'));
  }
  /** « En bref » : la note de l'unité, sinon celle de la racine de son plan */
  function briefOf(own, plan) {
    if (own) return plain(own);
    const root = plan && S.roots(plan)[0];
    return root && root.note ? plain(root.note).replace(/^\s*En bref\s*:\s*/i, '') : '';
  }
  function head({ crumbs, kicker, title, brief, st, drill, heroKey }) {
    return h('header.ci-head',
      crumbs || null,
      h('p.ci-kicker', kicker),
      h('h1.ci-title', h('span', { dataset: { hero: heroKey } }, title)),
      brief ? h('div.ci-brief', h('span.ci-brief-k', 'En bref'), h('p.ci-brief-t', brief)) : null,
      progressLine(st),
      drill || null);
  }
  function drillBtn(scope) {
    const b = ui.btn('Reconstruire le plan', { variant: 'tonal', icon: 'swap', cls: 'ci-drill' });
    // l'exercice se fait dans la vraie carte du plan : titres vides, à replacer au doigt
    b.addEventListener('click', () => {
      const m = R.planDrill.plansOf(scope.courseId, scope.folderId || null)[0];
      if (m) R.app.go('#/carte/' + m.id + '?refaire=1'); else ui.snack('Ce plan n’a pas encore de carte.');
    });
    return b;
  }
  /** Infos d'un cours ou d'un dossier : les chiffres, rangés hors de la page */
  function infoDialog(title, courseId, folderId, st) {
    const row = (k, v) => h('div.ci-info-r', h('dt', k), h('dd', v));
    ui.dialog({
      title, icon: 'help',
      body: h('dl.ci-info',
        row('Contenu', contentsText(courseId, folderId)),
        row('Cartes', String(st.maps)),
        row('Nœuds', String(st.nodes)),
        row('Fiches à réviser', String(st.reviewable)),
        row('À revoir aujourd’hui', String(st.due)),
        row('Maîtrise', pct(st.progress))),
      actions: [{ label: 'Fermer', value: undefined }],
    });
  }
  /** Barre haute : retour, titre (il apparaît quand le grand titre sort de l'écran), recherche, ⋮ */
  function topbar(course, { back, backTitle, title, onSearch, onMore }) {
    const more = ui.iconBtn('more', { title: 'Options' });
    more.addEventListener('click', () => onMore(more));
    return R.courseArt.tint(h('header.topbar.course-topbar.ci-top',
      ui.iconBtn('back', { title: backTitle, onClick: () => R.app.go(back) }),
      h('div.topbar-title.ci-top-t', title),
      h('div.topbar-actions', onSearch ? ui.iconBtn('search', { title: 'Chercher dans le cours', onClick: (e) => onSearch(e.currentTarget) }) : null, more)), course);
  }
  function watchTitle(page) {
    const sc = page.querySelector('.page-scroll'), top = page.querySelector('.ci-top'), t = page.querySelector('.ci-title');
    if (!sc || !top || !t) return;
    const f = () => top.classList.toggle('ci-scrolled', sc.scrollTop > t.offsetTop + t.offsetHeight - 8);
    sc.addEventListener('scroll', f, { passive: true });
    f();
  }
  function reviewActions(c, st, href, aria, newMap) {
    const items = [];
    if (st.reviewable) items.push({ icon: 'play', label: st.due ? 'Réviser' : 'Tout revoir', count: st.due || null, aria, primary: true, onClick: () => R.app.go(href + (st.due ? '' : '?all=1')) });
    else items.push({ icon: 'plus', label: 'Nouvelle carte', primary: true, onClick: (e, b) => newMap(b) });
    R.app.setActions({ items, vibrant: true, course: c, replaceNav: true });
  }
  function notFound(el, what) {
    el.appendChild(h('div.page', h('div.page-scroll', ui.emptyState({
      icon: 'folder', title: what + ' introuvable', text: 'Il a peut-être été supprimé.',
      action: ui.btn('Retour aux cours', { variant: 'filled', onClick: () => R.app.go('#/') }),
    }))));
  }

  /* ------------------------------------------------------------------ */
  /* Page d'un cours                                                    */
  /* ------------------------------------------------------------------ */
  R.views.course = {
    mount(el, route) {
      let intro = R.motion.first('course:' + route.id);
      const draw = () => {
        const course = S.course(route.id);
        const keep = el.querySelector('.page-scroll');
        const y = keep ? keep.scrollTop : 0;
        U.clear(el);
        if (!course) { notFound(el, 'Cours'); return; }
        const st = S.courseStats(course.id);
        const { items, plan } = S.unitsIn(course.id, null);
        const planned = S.hasFolders(course.id) || !!plan;
        const roots = items.filter((x) => x.folder).map((x) => x.folder.id);
        const edit = editing.has(course.id);
        const toggleEdit = () => { if (edit) editing.delete(course.id); else editing.add(course.id); draw(); };

        const bar = topbar(course, {
          back: '#/', backTitle: 'Mes cours', title: course.title,
          onSearch: items.length ? (b) => R.actions.sommaire(course.id, { from: b }) : null,
          onMore: (b) => R.actions.courseMenu(b, course, () => R.app.go('#/', { replace: true }), { inCourse: true, extra: [
            { label: 'Infos du cours', icon: 'help', onClick: () => infoDialog('Infos du cours', course.id, null, st) },
            { label: edit ? 'Terminer la modification du plan' : 'Modifier le plan', icon: 'list', onClick: toggleEdit },
            { label: 'Nouvelle partie', icon: 'folder', onClick: () => R.actions.newFolder(course.id, null) },
            { label: 'Nouvelle carte', icon: 'plus', onClick: () => R.actions.newMap(course.id) },
            { divider: true },
          ] }),
        });

        const top = head({
          kicker: planned ? 'Cours · ' + contentsText(course.id, null) : 'Cours',
          title: course.title, heroKey: 'course:' + course.id + ':title',
          brief: briefOf(course.description, plan), st,
          drill: plan ? drillBtn({ courseId: course.id }) : null,
        });

        const ctx = { open: readOpen(course.id) || new Set(roots), rerender: draw, edit };
        const body = items.length || plan || edit
          ? tocSection(course.id, null, ctx)
          : h('section.toc-sec', ui.emptyState({
            icon: 'map', title: 'Ce cours est vide',
            text: 'Une carte = une notion à décomposer : sa définition, ses conditions, ses exceptions… Un long cours se range en parties et en chapitres.',
            action: h('div.empty-actions',
              ui.btn('Créer la première carte', { icon: 'plus', variant: 'filled', onClick: () => R.actions.newMap(course.id) }),
              ui.btn('Ranger en parties', { icon: 'folder', variant: 'text', onClick: () => R.actions.newFolder(course.id, null) })),
          }));

        const wrap = R.courseArt.tint(h('div.ci.course-scope', top, body), course);
        const page = h('div.page.page-course.page-ci', { class: intro ? 'intro' : '' }, bar, h('div.page-scroll', wrap));
        el.appendChild(page);
        if (y) page.querySelector('.page-scroll').scrollTop = y;
        watchTitle(page);
        if (intro) {
          const list = page.querySelector('.bd-stack.top, .bd-grid');
          if (list) R.motion.stagger(Array.from(list.children), 1);
          setTimeout(() => page.classList.remove('intro'), 1400);
        }
        intro = false;
      };
      const actions = () => {
        const c = S.course(route.id);
        if (!c) { R.app.setActions(null); return; }
        const st = S.courseStats(c.id);
        reviewActions(c, st, '#/reviser/cours/' + c.id, st.due ? `Réviser · ${st.due} fiche${st.due > 1 ? 's' : ''} à revoir` : null, (b) => R.actions.newMap(c.id, { from: b }));
      };
      draw();
      actions();
      // apprendre ou réviser : demandé à l'entrée du cours (une fois par ouverture de l'app, sauf choix retenu)
      let asked = null;
      if (S.studyToAsk(route.id) && S.data.settings.onboarded && !(R.lesson && R.lesson.active())) {
        asked = setTimeout(() => { if (R.app.route && R.app.route.id === route.id && !U.$('.dialog') && !(R.lesson && R.lesson.active()) && S.studyToAsk(route.id)) R.actions.askStudy(S.course(route.id)); }, 420);
      }
      const off = S.on((t) => { if (t === 'change' || t === 'import' || t === 'review' || t === 'readonly') { draw(); actions(); } });
      return { unmount: () => { clearTimeout(asked); off(); } };
    },
  };

  /* ------------------------------------------------------------------ */
  /* Page d'un dossier (partie, titre, chapitre, section…)              */
  /* ------------------------------------------------------------------ */
  R.views.folder = {
    mount(el, route) {
      let intro = R.motion.first('folder:' + route.id);
      const upOf = (f) => (f.parentId && S.folder(f.parentId) ? '#/dossier/' + f.parentId : '#/cours/' + f.courseId);
      const draw = () => {
        const f = S.folder(route.id);
        const course = f && S.course(f.courseId);
        const keep = el.querySelector('.page-scroll');
        const y = keep ? keep.scrollTop : 0;
        U.clear(el);
        if (!f || !course) { notFound(el, 'Dossier'); return; }
        const ancestors = S.folderPath(f.id).slice(0, -1);
        const st = S.folderStats(f.id);
        const { items, plan } = S.unitsIn(course.id, f.id);
        const up = upOf(f);
        const siblings = S.unitsIn(course.id, f.parentId).items.filter((x) => x.folder).map((x) => x.folder);
        const at = siblings.indexOf(f);
        const tag = folderTag(f, Math.max(0, at));
        const edit = editing.has(course.id);
        const toggleEdit = () => { if (edit) editing.delete(course.id); else editing.add(course.id); draw(); };

        const bar = topbar(course, {
          back: up, backTitle: 'Remonter', title: tag + ' · ' + f.title,
          onSearch: (b) => R.actions.sommaire(course.id, { folderId: f.id, from: b }),
          onMore: (b) => R.actions.folderMenu(b, f, { inFolder: true, onDelete: () => R.app.go(up, { replace: true }), extra: [
            { label: 'Infos', icon: 'help', onClick: () => infoDialog(tag, course.id, f.id, st) },
            { label: edit ? 'Terminer la modification du plan' : 'Modifier le plan', icon: 'list', onClick: toggleEdit },
            { divider: true },
          ] }),
        });

        // fil d'Ariane cliquable : on sait toujours où l'on est dans le cours
        const crumbs = h('nav.ci-crumbs', { 'aria-label': 'Emplacement dans le cours' },
          h('a', { href: '#/cours/' + course.id }, course.title),
          ancestors.map((a) => [R.icon('chevronRight', 14), h('a', { href: '#/dossier/' + a.id }, kindLabel(a))]));
        const top = head({
          crumbs, kicker: tag, title: f.title, heroKey: 'folder:' + f.id + ':title',
          brief: briefOf(f.note, plan), st,
          drill: plan ? drillBtn({ courseId: course.id, folderId: f.id }) : null,
        });

        const ctx = { open: readOpen(course.id) || new Set(items.filter((x) => x.folder).map((x) => x.folder.id)), rerender: draw, edit };
        const body = items.length || plan || edit
          ? tocSection(course.id, f.id, ctx, { title: 'Sommaire' })
          : h('section.toc-sec', ui.emptyState({ icon: 'folder', title: 'Rien ici pour l’instant', text: 'Une carte par section garde chaque chapitre lisible.',
            action: h('div.empty-actions',
              ui.btn('Nouvelle carte', { icon: 'plus', variant: 'filled', onClick: () => R.actions.newMap(course.id, { folderId: f.id }) }),
              ui.btn('Sous-dossier', { icon: 'folder', variant: 'text', onClick: () => R.actions.newFolder(course.id, f.id) })) }));

        // voisins : on passe d'un chapitre à l'autre sans remonter
        const prev = at > 0 ? siblings[at - 1] : null, next = at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : null;
        const pager = prev || next ? h('nav.pager', { 'aria-label': 'Dossiers voisins' },
          prev ? h('a.pager-l.ripple', { href: '#/dossier/' + prev.id }, R.icon('back', 20), h('span', h('span.pager-k', 'Précédent · ' + folderTag(prev, at - 1)), h('span.pager-t', prev.title))) : h('span'),
          next ? h('a.pager-r.ripple', { href: '#/dossier/' + next.id }, h('span', h('span.pager-k', 'Suivant · ' + folderTag(next, at + 1)), h('span.pager-t', next.title)), R.icon('chevronRight', 20)) : null) : null;

        const wrap = R.courseArt.tint(h('div.ci.course-scope', top, body, pager), course);
        const page = h('div.page.page-course.page-folder.page-ci', { class: intro ? 'intro' : '' }, bar, h('div.page-scroll', wrap));
        el.appendChild(page);
        if (y) page.querySelector('.page-scroll').scrollTop = y;
        watchTitle(page);
        if (intro) {
          const list = page.querySelector('.bd-stack.top, .bd-grid');
          if (list) R.motion.stagger(Array.from(list.children), 1);
          setTimeout(() => page.classList.remove('intro'), 1400);
        }
        intro = false;
      };
      const actions = () => {
        const f = S.folder(route.id);
        const c = f && S.course(f.courseId);
        if (!c) { R.app.setActions(null); return; }
        const st = S.folderStats(f.id);
        reviewActions(c, st, '#/reviser/dossier/' + f.id, `Réviser ${kindLabel(f)}${st.due ? ` · ${st.due} fiche${st.due > 1 ? 's' : ''} à revoir` : ''}`, (b) => R.actions.newMap(c.id, { folderId: f.id, from: b }));
      };
      draw();
      actions();
      const off = S.on((t) => { if (t === 'change' || t === 'import' || t === 'review' || t === 'readonly') { draw(); actions(); } });
      return { unmount: off };
    },
  };
})(window.R);
