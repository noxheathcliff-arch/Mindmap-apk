/* Tests « liens = renvois par défaut » : migration des cartes (liens hiérarchiques → renvois wasTree,
 * disposition « Libre »), hiérarchie dérivée (S.hierarchy) et place libre des nouveaux nœuds.
 * Lancement : node tests/links.test.cjs   (aucune dépendance)
 */
'use strict';
const { S, win } = require('./harness.cjs');
const vm = require('vm'), fs = require('fs'), path = require('path');
Object.assign(win, { innerWidth: 1280, innerHeight: 800 });
for (const f of ['js/fan-net.js', 'js/layout.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), vm.createContext(win), { filename: f });
S.save = Object.assign(() => {}, { flush() {} });
const R = win.R;
const E = R.layout.ENGINE;

let failed = 0, passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + '\n    ' + e.message); }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }

const n = (id, title, x, y) => ({ id, type: 'notion', title, note: '', x, y });
/* r → a, b ; a → c ; renvoi b → c */
const map = (id, extra = {}) => ({ id, courseId: 'c1', title: id, layoutVer: E - 1,
  nodes: [n('r', 'Racine', 0, 0), n('a', 'A', 300, -60), n('b', 'B', 300, 60), n('c', 'C', 600, -60)],
  edges: [{ id: 'e1', from: 'r', to: 'a', kind: 'tree', label: 'mène à' }, { id: 'e2', from: 'r', to: 'b', kind: 'tree' },
    { id: 'e3', from: 'a', to: 'c', kind: 'tree' }, { id: 'l1', from: 'b', to: 'c', kind: 'link', label: 'voir' }], ...extra });
function load(maps, courses = [{ id: 'c1', title: 'Droit' }, { id: 'c2', title: 'Atelier rangement' }]) {
  S.data = S.sanitize(JSON.parse(JSON.stringify({ format: 'pioneer', version: 2, courses, maps })));
}
const pos = (m) => JSON.stringify(m.nodes.map((x) => [x.id, x.x, x.y]));
const kinds = (m) => m.edges.map((e) => e.kind + (e.wasTree ? '*' : '')).join();

test('migration : liens hiérarchiques → renvois wasTree, positions intactes, linkVer posé', () => {
  load([map('m', { layout: 'organic' })]);
  const before = pos(S.map('m'));
  ok(S.migrateLinks(), 'rien migré');
  const m = S.map('m');
  ok(kinds(m) === 'link*,link*,link*,link', 'liens : ' + kinds(m));
  ok(pos(m) === before, 'positions changées');
  ok(m.linkVer === 1 && !m.relaid && !m.needsLayout, 'drapeaux : ' + JSON.stringify({ lv: m.linkVer, relaid: !!m.relaid }));
  ok(m.layoutVer === E, 'carte libre à jour avec le moteur précédent : marquée à jour sans bouger');
  // la hiérarchie dérivée retrouve l'arbre d'origine
  ok(S.parentOf(m, 'c').id === 'a' && S.childrenOf(m, 'r').map((x) => x.id).join() === 'a,b', 'hiérarchie perdue');
  ok(S.roots(m).length === 1 && S.roots(m)[0].id === 'r', 'racines : ' + S.roots(m).map((x) => x.id));
});

test('migration idempotente ; les champs survivent à la sauvegarde (sanitize ne reconvertit rien)', () => {
  load([map('m', { layout: 'organic' })]);
  S.migrateLinks();
  const snap = JSON.stringify(S.data.maps);
  ok(!S.migrateLinks(), 'deuxième passage actif');
  ok(JSON.stringify(S.data.maps) === snap, 'deuxième passage a modifié la carte');
  const again = S.sanitize(JSON.parse(JSON.stringify(S.data))).maps[0];
  ok(again.linkVer === 1 && kinds(again) === 'link*,link*,link*,link', 'wasTree / linkVer perdus');
  // une carte arborescente reste arborescente à la sauvegarde (tests, atelier)
  load([map('t')]);
  ok(kinds(S.sanitize(JSON.parse(JSON.stringify(S.data))).maps[0]) === 'tree,tree,tree,link', 'sanitize a converti');
});

test('cartes de l’atelier et keepPos : intactes (liens, disposition, positions)', () => {
  load([map('at', { courseId: 'c2', layout: 'tree' }), map('k', { keepPos: true, layout: 'right', layoutPick: 'right' })]);
  const b = S.data.maps.map(pos).join();
  ok(!S.migrateLinks(), 'une carte a été migrée');
  for (const m of S.data.maps) ok(kinds(m) === 'tree,tree,tree,link' && !m.linkVer && !m.relaid, m.id + ' touchée');
  ok(S.data.maps.map(pos).join() === b, 'positions changées');
  ok(S.map('k').layoutPick === 'right' && S.map('at').layout === 'tree', 'disposition changée');
});

test('carte rangée autrement qu’en libre : rangée en libre, « Annuler » rend positions et disposition', () => {
  load([map('d', { layout: 'right', layoutPick: 'right' })]);
  S.migrateLinks();
  const m = S.map('d');
  ok(!m.layoutPick && m.layout === 'organic', 'disposition : ' + m.layout + '/' + m.layoutPick);
  ok(m.layoutVer === E && m.needsLayout, 'version / affinage à l’ouverture');
  ok(m.relaid && m.relaid.layout === 'right' && m.relaid.layoutPick === 'right' && m.relaid.pos.a[0] === 300, 'relaid incomplet');
  ok(kinds(m) === 'link*,link*,link*,link', 'liens : ' + kinds(m));
  // une seule remise en page : le moteur ne la range pas une deuxième fois
  const p = pos(m);
  ok(!S.relayoutOutdated() && pos(m) === p, 'rangée deux fois');
  // sans choix explicite mais rangée « vers le bas » : idem
  load([map('t', { layout: 'tree' })]);
  S.migrateLinks();
  ok(S.map('t').layout === 'organic' && S.map('t').relaid.layout === 'tree', 'ancienne disposition « vers le bas »');
});

test('carte d’un moteur plus ancien : migrée sans rangement, puis rangée une fois par relayoutOutdated', () => {
  load([map('o', { layout: 'organic', layoutVer: 1 })]);
  S.migrateLinks();
  const m = S.map('o');
  ok(m.layoutVer === 1, 'version posée trop tôt');
  ok(S.relayoutOutdated() && m.layoutVer === E && m.relaid, 'pas de remise en page');
  ok(S.parentOf(m, 'c').id === 'a', 'hiérarchie perdue au rangement');
});

test('rangement : même résultat avant et après la conversion (hiérarchie dérivée)', () => {
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, 'visual/v8-grande-carte.json'), 'utf8'));
  const a = JSON.parse(JSON.stringify(file)), b = JSON.parse(JSON.stringify(file));
  S.toLinks(b);
  ok(!b.edges.some((e) => e.kind === 'tree'), 'liens hiérarchiques restants');
  const ra = R.layout.arrange(a, undefined, { mode: 'organic', fast: true }), rb = R.layout.arrange(b, undefined, { mode: 'organic', fast: true });
  const diff = Object.keys(ra.pos).filter((id) => Math.abs(ra.pos[id].x - rb.pos[id].x) > 0.5 || Math.abs(ra.pos[id].y - rb.pos[id].y) > 0.5);
  ok(!diff.length && rb.mode === 'organic', diff.length + ' nœuds placés autrement');
  ok(b.edges.every((e) => e.kind === 'link'), 'arrange a modifié la carte');
});

test('hiérarchie dérivée : forêt, boucles, priorité wasTree, racine préférée', () => {
  const m = { id: 'x', linkVer: 1, nodes: ['r', 'a', 'b', 'c', 'd', 'z'].map((id, i) => n(id, id, i * 10, 0)), edges: [
    { id: '1', from: 'a', to: 'b', kind: 'link' },              // d'abord dans l'ordre, mais pas wasTree
    { id: '2', from: 'r', to: 'b', kind: 'link', wasTree: true }, // b : parent r (wasTree prioritaire)
    { id: '3', from: 'r', to: 'a', kind: 'link' },
    { id: '4', from: 'b', to: 'r', kind: 'link' },              // vers la racine préférée : ignoré
    { id: '5', from: 'c', to: 'd', kind: 'link' }, { id: '6', from: 'd', to: 'c', kind: 'link' }, // boucle : c → d gardé
  ] };
  const H = S.hierarchy(m);
  ok(H.derived, 'non dérivée');
  ok(S.parentOf(m, 'b').id === 'r' && S.parentOf(m, 'a').id === 'r' && !S.parentOf(m, 'r'), 'parents : ' + [...H.parent].map(([k, e]) => e.from + '>' + k));
  ok(S.parentOf(m, 'd').id === 'c' && !S.parentOf(m, 'c'), 'boucle mal coupée');
  ok(S.roots(m).map((x) => x.id).sort().join() === 'c,r,z', 'racines : ' + S.roots(m).map((x) => x.id));
  ok(S.descendants(m, 'r').sort().join() === 'a,b' && S.descendants(m, 'r', true).length === 0, 'descendance');
  ok(S.isHierEdge(m, m.edges[1]) && !S.isHierEdge(m, m.edges[0]), 'isHierEdge');
  // cache : un lien modifié sur place est vu
  m.edges[1].from = 'a';
  ok(S.parentOf(m, 'b').id === 'a', 'cache périmé');
  // lien hiérarchique explicite sur une carte de renvois : prioritaire, le reste suit
  m.edges.push({ id: '7', from: 'z', to: 'c', kind: 'tree' });
  ok(S.parentOf(m, 'c').id === 'z' && S.parentOf(m, 'd').id === 'c' && S.parentOf(m, 'a').id === 'r', 'mélange hiérarchie / renvois');
  ok(S.canTree(m, 'r', 'd') && !S.canTree(m, 'r', 'c') && !S.canTree(m, 'c', 'z'), 'canTree : règle des liens explicites');
  // ancienne carte arborescente (sans linkVer) : seuls les liens 'tree' comptent
  const t = map('t');
  ok(!S.hierarchy(t).derived && S.parentOf(t, 'c').id === 'a' && !S.isHierEdge(t, t.edges[3]), 'carte arborescente');
});

test('révision, plan et ordre de lecture identiques après la conversion', () => {
  load([map('m', { layout: 'organic' })]);
  const m = S.map('m');
  const before = { prompt: S.promptFor(m, S.node(m, 'r')), order: [...S.readingOrder(m)].join(), items: S.reviewItems(m).length, centre: S.isCentre(m, 'r') };
  S.migrateLinks();
  const after = { prompt: S.promptFor(m, S.node(m, 'r')), order: [...S.readingOrder(m)].join(), items: S.reviewItems(m).length, centre: S.isCentre(m, 'r') };
  ok(JSON.stringify(before) === JSON.stringify(after), JSON.stringify(before) + ' ≠ ' + JSON.stringify(after));
  ok(after.items > 0, 'aucune fiche');
});

test('import : le cours importé est converti (rangé avec son arbre, puis en renvois)', () => {
  load([]);
  const file = JSON.stringify({ format: 'pioneer', version: 2, courses: [{ id: 'ci', title: 'Importé' }],
    maps: [{ id: 'mi', courseId: 'ci', title: 'Imp', nodes: [{ id: 'r', type: 'notion', title: 'R' }, { id: 'a', type: 'idee', title: 'A' }, { id: 'b', type: 'idee', title: 'B' }],
      edges: [{ from: 'r', to: 'a', kind: 'tree' }, { from: 'r', to: 'b', kind: 'tree' }] }] });
  S.applyImport(S.parseImport(file), 'add');
  const m = S.data.maps.find((x) => x.title === 'Imp');
  ok(m.linkVer === 1 && m.edges.every((e) => e.kind === 'link' && e.wasTree), 'non converti : ' + kinds(m));
  ok(m.nodes.some((x) => x.x !== m.nodes[0].x || x.y !== m.nodes[0].y), 'non rangé');
  ok(S.childrenOf(m, 'r').length === 2 || S.childrenOf(m, m.nodes[0].id).length === 2, 'hiérarchie perdue');
});

test('nouvelle carte : déjà en renvois (linkVer), à la version courante du moteur', () => {
  load([]);
  const m = S.addMap('c1', 'Neuve');
  ok(m.linkVer === 1 && m.layoutVer === E, 'drapeaux absents');
});

test('place libre : jamais sur un nœud existant', () => {
  const m = map('f', { layout: 'organic' });
  const size = () => ({ w: 120, h: 40 });
  const at = R.layout.freeSlot(m, { x: 300, y: -60 }, 120, 40, size, { down: true });
  ok(at.y >= -60, 'monte alors que down');
  for (const o of m.nodes) ok(at.x + 120 <= o.x || o.x + 120 <= at.x || at.y + 40 <= o.y || o.y + 40 <= at.y, 'chevauche ' + o.id);
  const free = R.layout.freeSlot(m, { x: 900, y: 0 }, 120, 40, size);
  ok(free.x === 900 && free.y === 0, 'place libre déplacée');
});

console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
