/* Pioneer — Vue Plan : la carte devient une fiche de cours rédigée, qui se lit comme la carte.
   Chaque idée est introduite par la phrase de la carte : parent + libellé du lien → enfant.
   Pas de numérotation I. A. 1. dans le corps : le fil logique (libellés) porte le plan ;
   le sommaire numérote les grandes idées pour se repérer. Mode « Se tester » : on cache les
   explications, il reste le squelette du raisonnement à restituer (rappel actif). */
(function (R) {
  'use strict';
  const { U, ui, store: S } = R;
  const { h } = U;

  /** Construit l'arbre ordonné de la carte (ignore les cycles) */
  function tree(map) {
    const seen = new Set();
    const build = (n) => {
      seen.add(n.id);
      return { node: n, children: S.childrenOf(map, n.id).filter((c) => !seen.has(c.id)).map(build) };
    };
    return S.roots(map).map(build);
  }

  /** Relations sortantes d'un nœud, une fourche = une seule relation vers plusieurs éléments.
      kind 'link' → renvois ; kind 'tree' → seulement les fourches de décomposition qui ont un libellé. */
  function relations(map, id, kind) {
    const out = [];
    const seen = new Map();
    for (const e of map.edges) {
      // nature effective : un renvoi qui porte la hiérarchie dérivée (S.hierarchy) compte comme hiérarchique
      if (e.from !== id || (S.isHierEdge(map, e) ? 'tree' : 'link') !== kind) continue;
      if (kind === 'tree' && !(e.group && e.label)) continue;
      const to = S.node(map, e.to);
      if (!to) continue;
      if (e.group && seen.has(e.group)) { seen.get(e.group).targets.push(to); continue; }
      const r = { label: e.label, targets: [to] };
      if (e.group) seen.set(e.group, r);
      out.push(r);
    }
    if (kind === 'tree') {
      // même ordre que la lecture des enfants
      const order = new Map(S.childrenOf(map, id).map((c, i) => [c.id, i]));
      for (const r of out) r.targets.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
    } else for (const r of out) r.targets.sort(map.layout === 'down' ? (a, b) => a.x - b.x || a.y - b.y : (a, b) => a.y - b.y || a.x - b.x);
    return out;
  }
  const titleOf = (n) => (n && n.title) || 'Sans titre';
  const names = (ts) => ts.map(titleOf);
  /** Titre raccourci au mot près (rappel du parent dans la phrase de liaison) */
  const short = (t, max = 70) => {
    t = String(t || 'Sans titre').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max - 1).replace(/[\s,;:.–-]+\S*$/, '');
    return (cut || t.slice(0, max - 1)) + '…';
  };
  /** « est donnée par l' » + « Art. 1er » → pas d'espace après l'apostrophe */
  const glue = (a, b) => (/['’]$/.test(a) ? a + b : a + ' ' + b);
  const edgeLabel = (map, id) => ((S.parentEdge(map, id) || {}).label || '').trim();

  /** Mot d'amorce de la note, selon la nature du nœud (la nature ne s'affiche plus devant le titre) */
  const LEAD = {
    definition: 'Définition', texte: 'Ce que dit le texte', juris: 'Ce que retient la décision', doctrine: 'La position',
    citation: 'Explications', date: 'Le contexte', personne: 'Son apport', chiffre: 'Ce que montre ce chiffre',
    formule: 'Les termes', methode: 'La méthode', etape: 'Concrètement', conseil: 'Le conseil', exercice: 'La consigne',
    etude: 'Ce que montre l’étude',
  };
  const LOGIC = { et: { word: 'ET', adv: 'cumulativement', join: 'et' }, ou: { word: 'OU', adv: 'au choix', join: 'ou' } };

  /** Note rendue, avec son mot d'amorce glissé au début du premier paragraphe */
  function noteEl(n, lead, cls = 'pl-note') {
    let src = n.note.trim();
    // cartes du plan : « **En bref :** … » devient l'amorce elle-même (pas de redite)
    const brief = src.match(/^\*\*\s*En bref\s*:?\s*\*\*\s*:?\s*/i);
    if (brief) { src = src.slice(brief[0].length); lead = 'En bref'; }
    const el = h('div.md.' + cls, { html: R.md.render(src) });
    if (lead) {
      const lab = h('strong.pl-lead', lead + ' : ');
      const first = el.firstElementChild;
      if (first && first.tagName === 'P') first.prepend(lab);
      else el.prepend(h('p.pl-lead-p', lab));
    }
    return el;
  }

  const minutes = (map) => {
    const words = map.nodes.reduce((s, n) => s + (n.title + ' ' + n.note).split(/\s+/).filter(Boolean).length, 0);
    return Math.max(1, Math.round(words / 200));
  };

  /** Fiche voisine dans l'ordre du cours (plan d'abord, puis les unités) */
  function neighbours(map) {
    const c = map.courseId && S.course(map.courseId);
    if (!c) return {};
    const maps = S.mapsOf(c.id);
    const seq = S.planSequence(maps);
    const list = seq.size ? maps.filter((m) => seq.has(m.id)).sort((a, b) => seq.get(a.id) - seq.get(b.id))
      : maps.filter((m) => m.role !== 'plan').sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.createdAt - b.createdAt);
    const i = list.findIndex((m) => m.id === map.id);
    return i < 0 ? {} : { prev: list[i - 1], next: list[i + 1] };
  }
  /** Carte vers laquelle renvoie un nœud de la carte du plan (unité = carte, ou dossier = son plan) */
  function refMap(n) {
    if (!n.ref) return null;
    const m = S.map(n.ref);
    if (m) return m;
    const f = S.folder(n.ref);
    if (!f) return null;
    const u = S.unitsIn(f.courseId, f.id);
    return u.plan || (u.items.find((x) => x.map) || {}).map || null;
  }
  const planHref = (m) => '#/carte/' + m.id + '/plan';

  let quiz = false; // mode « Se tester », gardé d'une fiche à l'autre pendant la session

  function render(host, map, { onOpen } = {}) {
    U.clear(host);
    const c = S.course(map.courseId);
    const roots = tree(map);
    const single = roots.length === 1;
    const r0 = single ? roots[0] : null;
    const nums = S.structNumbers(map);
    const isStruct = (n) => S.isStruct(n.type) || !!n.ref || (map.role === 'plan' && !!r0 && n !== r0.node);

    // titre de la fiche : la racine quand elle nomme mieux le sujet (« Introduction au droit de… » plutôt que « Introduction »)
    const rootTitle = r0 && r0.node.title && U.norm(r0.node.title) !== U.norm(map.title) && !S.isStruct(r0.node.type) ? r0.node.title : null;
    const docTitle = rootTitle || map.title;
    const subject = r0 ? titleOf(r0.node) : docTitle;

    const wrap = h('div.pl-wrap' + (quiz ? '.quiz' : ''));
    const doc = h('article.plan');
    const rail = h('aside.pl-rail.no-print');

    // ---- en-tête --------------------------------------------------------
    const path = [c ? c.title : null, ...S.locate(map).map((f) => f.title || f.label).filter(Boolean)];
    if (rootTitle) path.push(map.title);
    const fullPath = path.filter(Boolean);
    const shownPath = fullPath.length > 3 ? [fullPath[0], '…', fullPath[fullPath.length - 1]] : fullPath;
    const quizBtn = ui.btn(quiz ? 'Tout afficher' : 'Se tester', {
      icon: quiz ? 'eye' : 'cards', variant: 'tonal',
      onClick: () => { quiz = !quiz; render(host, map, { onOpen }); },
    });
    quizBtn.setAttribute('aria-pressed', String(quiz));
    const printBtn = ui.btn('Imprimer', { icon: 'print', variant: 'text', onClick: () => window.print() });
    const mdBtn = ui.btn('Markdown', { icon: 'export', variant: 'text', onClick: () => U.download(`${U.slug(map.title)}.md`, markdown(map), 'text/markdown') });
    const kidsTop = r0 ? r0.children : roots;
    const ideas = kidsTop.filter((x) => x.node.type !== 'retenir').length;
    doc.appendChild(h('header.plan-head',
      h('p.pl-path', { title: fullPath.join(' › ') }, shownPath.map((p, i) => [i ? h('span.pl-path-sep', { 'aria-hidden': 'true' }, '›') : null, h('span', p)])),
      h('h1.plan-title', docTitle),
      h('p.plan-meta', [
        map.nodes.length ? `${U.plural(ideas, 'grande idée', 'grandes idées')} · ≈ ${minutes(map)} min de lecture` : 'Fiche vide',
      ]),
      map.nodes.some((n) => n.review.rating) ? h('p.plan-legend.no-print', ['maitrise', 'compris', 'revoir'].map((k) => h('span', ui.mastery(k, 10), S.RATINGS[k].label))) : null,
      h('div.plan-actions.no-print', quizBtn, printBtn, mdBtn),
      quiz ? h('p.pl-quiz-hint.no-print', 'Les explications sont cachées : lis chaque phrase de liaison, redis l’explication à voix haute, puis touche « Vérifier ».') : null));

    if (!map.nodes.length) {
      doc.appendChild(ui.emptyState({ icon: 'outline', title: 'Carte vide', text: 'Ajoute des nœuds pour générer la fiche.' }));
      wrap.appendChild(doc);
      host.appendChild(wrap);
      return;
    }

    const heads = []; // { el, label, trail, sec } — fil d'Ariane collant, sommaire, défilement
    const byNode = new Map(); // id → section (renvois cliquables)
    const goTo = (el) => host.scrollTo({ top: el.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop - 56, behavior: R.motion.reduced() ? 'auto' : 'smooth' });
    const jump = (id) => {
      const sec = byNode.get(id);
      if (!sec) { if (onOpen) onOpen(id); return; }
      goTo(sec);
      sec.classList.remove('flash'); void sec.offsetWidth; sec.classList.add('flash');
    };
    const target = (t) => h('button.pl-target', { type: 'button', onclick: () => jump(t.id) }, titleOf(t));

    /** Annonce du plan : la fourche libellée ou les éléments ET/OU, en phrase + liste */
    const forkBox = (r, from, lg) => h('div.pl-announce',
      // l'adverbe ET/OU va avant le verbe : « 3 effets, au choix, reviennent à : » (pas « reviennent à au choix »)
      h('p', h('span.pl-from', short(from, 60)), lg ? `, ${lg.adv}, ` : ' ', h('span.pl-verb', r.label.replace(/\s*:\s*$/, '')), ' :'),
      h('ul', r.targets.map((t) => h('li', target(t)))));
    const announce = (item, from) => {
      const n = item.node;
      const out = [];
      const lg = n.logic && item.children.length > 1 ? LOGIC[n.logic] : null;
      const inFork = new Set();
      for (const r of relations(map, n.id, 'tree')) if (r.targets.length > 1) r.targets.forEach((t) => inFork.add(t.id));
      if (lg && !item.children.every((k) => inFork.has(k.node.id))) {
        const ks = item.children.filter((k) => k.node.type !== 'retenir');
        out.push(h('div.pl-announce',
          h('p', `${ks.length} éléments à réunir `, h('span.pl-verb', lg.adv), ` (${lg.word}) :`),
          h('ul', ks.map((k) => h('li', target(k.node))))));
      }
      return out;
    };
    /** Renvois : une phrase complète, la cible est cliquable ; vers la sœur suivante = transition */
    const linksEl = (n, nextId) => {
      const out = [];
      for (const r of relations(map, n.id, 'link')) {
        const trans = r.targets.length === 1 && r.targets[0].id === nextId;
        const verb = r.label || (trans ? 'conduit à' : 'renvoie à');
        out.push(h('p.' + (trans ? 'pl-trans' : 'pl-see'),
          h('span.pl-tag', trans ? 'Transition' : 'À relier'),
          h('span.pl-sentence', h('span.pl-from', short(titleOf(n), 60)), ' ', h('span.pl-verb', verb), /['’]$/.test(verb) ? '' : ' ',
            r.targets.map((t, k) => [k ? ', ' : '', target(t)]))));
      }
      return out;
    };
    const openBtn = (n, ...inner) => h('button.plan-link', { type: 'button', onclick: () => onOpen && onOpen(n.id), title: 'Ouvrir dans la carte' }, ...inner);

    /** Une idée (ou une unité de structure) : phrase de liaison, titre, explications, puis ses sous-idées */
    const section = (item, depth, from, trail, nextId) => {
      const n = item.node;
      const struct = isStruct(n);
      if (n.type === 'retenir') return retenir(item, trail);
      const label = edgeLabel(map, n.id);
      const tag = 'h' + Math.min(6, depth + 2);
      const sec = h('section.pl-sec', { class: `d-${Math.min(depth, 3)} t-${n.type}${struct ? ' struct' : ''}` });
      byNode.set(n.id, sec);
      // la phrase de la carte : « parent » + « libellé » ↓ titre
      if (label && from) {
        sec.appendChild(h('p.pl-bridge',
          h('span.pl-from', short(from, depth ? 64 : 90)), ' ',
          h('span.pl-verb', label), h('span.pl-arrow', { 'aria-hidden': 'true' }, ' ↓')));
      }
      const kicker = struct ? S.kickerOf(map, n, nums) : '';
      const head = h(tag + '.pl-h',
        kicker ? h('span.pl-kicker', kicker) : null,
        openBtn(n, h('span.plan-t', titleOf(n)),
          n.review.rating ? h('span.plan-m', { title: S.RATINGS[n.review.rating].label }, ui.mastery(n.review.rating, 10)) : null));
      sec.appendChild(head);
      const me = { el: head, sec, label: short(titleOf(n), 48), top: !trail.length, n };
      me.trail = [...trail, me];
      if (depth <= 2) heads.push(me);

      const body = h('div.pl-body');
      if (n.note.trim()) body.appendChild(noteEl(n, depth <= 1 || LEAD[n.type] ? (LEAD[n.type] || 'Explications') : null));
      const rm = refMap(n);
      if (rm && rm.id !== map.id) {
        body.appendChild(h('p.pl-open-unit.no-print', h('a.pl-unit-a', { href: planHref(rm) }, 'Lire la fiche', R.icon('chevronRight', 16))));
      }
      for (const a of announce(item, titleOf(n))) body.appendChild(a);
      for (const l of linksEl(n, nextId)) body.appendChild(l);
      if (body.childNodes.length) {
        if (n.note.trim()) {
          sec.appendChild(h('button.pl-reveal.no-print', { type: 'button', onclick: () => sec.classList.add('shown') }, 'Vérifier'));
        }
        sec.appendChild(body);
      }
      if (item.children.length) {
        const sub = h('div.pl-kids');
        kids(sub, item, depth + 1, titleOf(n), me.trail);
        sec.appendChild(sub);
      }
      return sec;
    };
    const retenir = (item, trail) => {
      const n = item.node;
      const box = h('aside.pl-retenir', { 'aria-label': 'À retenir' },
        h('p.pl-retenir-k', 'À retenir'),
        h('h3.pl-retenir-t', openBtn(n, h('span.plan-t', titleOf(n)))));
      byNode.set(n.id, box);
      if (n.note.trim()) {
        box.appendChild(h('button.pl-reveal.no-print', { type: 'button', onclick: () => box.classList.add('shown') }, 'Vérifier'));
        box.appendChild(h('div.pl-body', noteEl(n, null, 'pl-note')));
      }
      if (item.children.length) { const sub = h('div.pl-kids'); kids(sub, item, 1, titleOf(n), trail); box.appendChild(sub); }
      const me = { el: box, sec: box, label: 'À retenir', top: !trail.length, n, retenir: true };
      me.trail = [...trail, me];
      heads.push(me);
      return box;
    };
    /** Les enfants, dans l'ordre de la carte ; éléments ET / OU : le mot de liaison entre chacun */
    const kids = (host, item, depth, from, trail) => {
      const lg = item.node && item.node.logic && item.children.length > 1 ? LOGIC[item.node.logic] : null;
      let prev = false;
      // fourche libellée : on l'annonce juste avant sa première branche (l'ordre de lecture reste celui de la carte)
      const forks = item.node ? relations(map, item.node.id, 'tree').filter((r) => r.targets.length > 1) : [];
      item.children.forEach((ch, i) => {
        const plain = ch.node.type !== 'retenir';
        const f = forks.find((r) => r.targets[0] && r.targets.some((t) => t.id === ch.node.id) && !r.done);
        if (f) { f.done = true; host.appendChild(forkBox(f, from, lg)); }
        if (lg && prev && plain) host.appendChild(h('p.pl-join', { 'aria-hidden': 'true' }, h('span', lg.join)));
        const next = item.children[i + 1];
        host.appendChild(section(ch, depth, from, trail, next && next.node.id));
        prev = plain;
      });
    };

    if (r0) {
      if (r0.node.note.trim()) doc.appendChild(noteEl(r0.node, null, 'plan-intro'));
      for (const a of announce(r0, subject)) doc.appendChild(a);
      for (const l of linksEl(r0.node, null)) doc.appendChild(l);
      byNode.set(r0.node.id, doc);
      const body = h('div.pl-ideas');
      kids(body, r0, 0, subject, []);
      doc.appendChild(body);
    } else {
      const body = h('div.pl-ideas');
      kids(body, { node: null, children: roots }, 0, null, []);
      doc.appendChild(body);
    }

    // ---- fiches voisines + carte ------------------------------------------
    const nb = neighbours(map);
    const navA = (m, dir) => h('a.pl-nav-a.' + dir, { href: planHref(m) },
      h('span.pl-nav-k', dir === 'prev' ? '← Fiche précédente' : 'Fiche suivante →'), h('span.pl-nav-t', m.title));
    doc.appendChild(h('footer.pl-foot.no-print',
      h('div.pl-nav', nb.prev ? navA(nb.prev, 'prev') : h('span'), nb.next ? navA(nb.next, 'next') : h('span')),
      h('p.pl-foot-map', 'Pour approfondir les liens entre les idées : ',
        h('button.pl-target', { type: 'button', onclick: () => onOpen && onOpen((r0 || roots[0]).node.id) }, 'ouvrir la carte mentale'), '.')));

    // ---- sommaire : les grandes idées, introduites par leur phrase de liaison ----
    const tops = heads.filter((x) => x.top);
    if (tops.length >= 2) {
      let k = 0;
      const item = (x) => {
        const lab = x.retenir ? '' : edgeLabel(map, x.n.id);
        const subs = heads.filter((y) => y.trail.length === 2 && y.trail[0] === x && !y.retenir);
        return h('li', { class: x.retenir ? 'is-ret' : '' },
          h('button.pl-toc-a', { type: 'button', onclick: () => goTo(x.sec) },
            h('span.pl-toc-n', x.retenir ? '★' : String(++k)),
            h('span.pl-toc-txt', lab ? h('span.pl-toc-verb', lab) : null, h('span.pl-toc-t', x.retenir ? 'À retenir' : titleOf(x.n)))),
          subs.length ? h('ol.pl-toc-sub', subs.map((y) => h('li', h('button.pl-toc-a.sub', { type: 'button', onclick: () => goTo(y.sec) }, h('span.pl-toc-t', short(titleOf(y.n), 80)))))) : null);
      };
      const list = h('ol.pl-toc-list', tops.map(item));
      const toc = h('details.plan-toc', { open: true },
        h('summary', h('span', 'Le plan de la fiche'), h('span.plan-toc-n', U.plural(tops.filter((x) => !x.retenir).length, 'idée'))),
        h('p.pl-toc-lead', h('b', short(subject, 80)), ' :'), list);
      doc.querySelector('.plan-head').after(toc);
      // grand écran : le sommaire suit la lecture dans une colonne à gauche
      const railList = list.cloneNode(true);
      const railBtns = U.$$('.pl-toc-a', railList);
      const srcBtns = U.$$('.pl-toc-a', list);
      railBtns.forEach((b, i) => { b.onclick = srcBtns[i].onclick; });
      rail.appendChild(h('p.pl-rail-k', 'Le plan'));
      rail.appendChild(railList);
      rail._btns = railBtns;
      rail._targets = heads.filter((x) => x.top || (x.trail.length === 2 && !x.retenir));
    }

    // ---- fil d'Ariane collant : où suis-je dans la fiche ----------------
    const ctx = h('nav.plan-ctx.no-print', { 'aria-label': 'Position dans la fiche' });
    doc.prepend(ctx);
    let shown = null;
    const update = () => {
      const limit = host.getBoundingClientRect().top + 72;
      let cur = null;
      for (const x of heads) { if (x.el.getBoundingClientRect().top <= limit) cur = x; else break; }
      if (rail._btns) {
        let ai = -1;
        rail._targets.forEach((x, i) => { if (x.el.getBoundingClientRect().top <= limit) ai = i; });
        rail._btns.forEach((b, i) => b.classList.toggle('on', i === ai));
      }
      if (cur === shown) return;
      shown = cur;
      ctx.classList.toggle('on', !!cur);
      if (!cur) return;
      U.clear(ctx);
      const idx = tops.indexOf(cur.trail[0]);
      if (idx >= 0 && !cur.trail[0].retenir) ctx.appendChild(h('span.plan-ctx-n', `${idx + 1}/${tops.filter((x) => !x.retenir).length}`));
      cur.trail.forEach((x, i) => {
        if (i) ctx.appendChild(R.icon('chevronRight', 14));
        ctx.appendChild(h('button.plan-ctx-a', { type: 'button', onclick: () => goTo(x.sec) }, x.label));
      });
      ctx.scrollLeft = ctx.scrollWidth;
      ctx.classList.toggle('cut', ctx.scrollWidth > ctx.clientWidth + 1);
    };
    if (host._planScroll) host.removeEventListener('scroll', host._planScroll);
    let raf = 0;
    host._planScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    host.addEventListener('scroll', host._planScroll, { passive: true });

    if (rail.childNodes.length) wrap.appendChild(rail); else wrap.classList.add('no-rail');
    wrap.appendChild(doc);
    host.appendChild(wrap);
    if (R.motion.first('plan:' + map.id)) R.motion.stagger(U.$$('.pl-ideas > .pl-sec', doc));
    for (const a of U.$$('.md-wiki', doc)) {
      const t = map.nodes.find((x) => U.norm(x.title) === U.norm(a.dataset.wiki));
      a.addEventListener('click', (ev) => { ev.preventDefault(); if (t) jump(t.id); });
    }
  }

  /** Export Markdown : même lecture en phrases (parent + libellé → titre) */
  function markdown(map) {
    const c = S.course(map.courseId);
    const roots = tree(map);
    const r0 = roots.length === 1 ? roots[0] : null;
    const nums = S.structNumbers(map);
    const rootTitle = r0 && r0.node.title && U.norm(r0.node.title) !== U.norm(map.title) && !S.isStruct(r0.node.type) ? r0.node.title : null;
    const out = [`# ${rootTitle || map.title}`, ''];
    if (c) out.push(`*${c.title}${rootTitle ? ' › ' + map.title : ''}*`, '');
    const note = (n, lead) => {
      let src = n.note.trim();
      if (!src) return;
      const brief = src.match(/^\*\*\s*En bref\s*:?\s*\*\*\s*:?\s*/i);
      if (brief) { src = src.slice(brief[0].length); lead = 'En bref'; }
      out.push(lead ? `**${lead} :** ${src}` : src, '');
    };
    const extras = (item) => {
      const n = item.node;
      const lg = n.logic && item.children.length > 1 ? LOGIC[n.logic] : null;
      for (const r of relations(map, n.id, 'tree')) if (r.targets.length > 1) out.push(`*${short(titleOf(n), 60)} ${r.label.replace(/\s*:\s*$/, '')}${lg ? ' ' + lg.adv : ''} :*`, '', ...names(r.targets).map((t) => `- ${t}`), '');
      for (const r of relations(map, n.id, 'link')) out.push(`> ↗ ${glue(`${short(titleOf(n), 60)} ${r.label || 'renvoie à'}`, `**${names(r.targets).join(', ')}**`)}`, '');
    };
    const walk = (item, depth, from) => {
      const n = item.node;
      if (n.type === 'retenir') {
        out.push(`> **À retenir — ${titleOf(n)}**`, '>');
        if (n.note.trim()) out.push(...n.note.trim().split('\n').map((l) => '> ' + l), '');
        item.children.forEach((k) => walk(k, depth + 1, titleOf(n)));
        return;
      }
      const label = edgeLabel(map, n.id);
      if (label && from) out.push(`*${short(from, 80)} ${label} ↓*`, '');
      const k = S.isStruct(n.type) || n.ref ? S.kickerOf(map, n, nums) + ' — ' : '';
      const hb = depth + 2;
      out.push(hb <= 6 ? `${'#'.repeat(hb)} ${k}${titleOf(n)}` : `**${k}${titleOf(n)}**`, '');
      note(n, depth <= 1 || LEAD[n.type] ? (LEAD[n.type] || 'Explications') : null);
      extras(item);
      item.children.forEach((ch) => walk(ch, depth + 1, titleOf(n)));
    };
    if (r0) {
      note(r0.node, null);
      extras(r0);
      r0.children.forEach((ch) => walk(ch, 0, titleOf(r0.node)));
    } else roots.forEach((ch) => walk(ch, 0, null));
    return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
  }

  R.outline = { render, markdown, tree };
})(window.R);
