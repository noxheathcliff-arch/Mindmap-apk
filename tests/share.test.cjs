/* Tests du partage d'un cours : le destinataire le voit exactement comme l'auteur
 * (positions, tracés retouchés, stabilisateur, disposition, styles, apparence course.look),
 * et une disposition faite main (arranged) n'est jamais rangée d'office.
 * Lancement : node tests/share.test.cjs   (aucune dépendance)
 */
'use strict';
const { S, win } = require('./harness.cjs');
const vm = require('vm'), fs = require('fs'), path = require('path');
Object.assign(win, { setTimeout, clearTimeout, innerWidth: 1280, innerHeight: 800 });
// moteur de rangement (non chargé par le harnais commun)
for (const f of ['js/fan-net.js', 'js/layout.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), vm.createContext(win), { filename: f });
S.save = Object.assign(() => {}, { flush() {} });
const R = win.R;

let failed = 0, passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + '\n    ' + e.message); }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), msg + '\n      attendu ' + JSON.stringify(b) + '\n      obtenu  ' + JSON.stringify(a));

const n = (id, title, x, y, extra = {}) => ({ id, type: 'notion', title, note: '', x, y, ...extra });
const authorMap = () => ({
  id: 'm1', courseId: 'c1', title: 'Contrat', layout: 'right', layoutPick: 'right', layoutVer: 1, linkVer: 1,
  calm: 1, arranged: true, viewport: { x: 12, y: -40, k: 0.8 }, typeColors: { notion: 'teal' },
  nodes: [n('r', 'Racine', 0, 0, { color: 'rose', w: 240, fs: 18, font: 'serif4', bold: true }), n('a', 'Enfant A', 320, 140), n('b', 'Enfant B', 333, 287, { r: 4 })],
  edges: [
    { id: 'e1', from: 'r', to: 'a', kind: 'link', wasTree: true, label: 'commence par',
      a1: { s: 'r', t: 0.25 }, a2: { s: 'l', t: 0.5 }, via: [{ u: 0.3, v: -0.2 }, { u: 0.7, v: 0.1 }], style: { shape: 'elbow', c: 'teal', w: 2.5, dash: 'dash', arrow: 'both' } },
    { id: 'e2', from: 'r', to: 'b', kind: 'link', wasTree: true, label: 'puis', bend: { x: 30, y: -12 }, style: { shape: 'curve' } },
  ],
});
const authorSettings = () => ({
  theme: 'system', readingAids: false,
  colors: { mode: 'perso', intensity: 'vif', custom: { notion: '#aa3355' } },
  typo: { chapitre: { font: 'serif4', size: 22, bold: true }, note: { size: 17 } },
});
function setup(settings = authorSettings()) {
  S.data = S.sanitize(JSON.parse(JSON.stringify({ courses: [{ id: 'c1', title: 'Droit des contrats' }], maps: [authorMap()], settings })));
}
// apparence d'un fichier valide hors champs volatils
const strip = (m) => { const o = { ...m }; delete o.updatedAt; delete o.createdAt; return o; };

test('cours partagé : export → parseImport → commit, tout est identique', () => {
  setup();
  const before = strip(JSON.parse(JSON.stringify(S.map('m1'))));
  const text = S.exportCourse('c1');
  // destinataire : autres réglages, app vide
  S.data = S.sanitize({ courses: [], maps: [], settings: { typo: { chapitre: { size: 12 } }, colors: { mode: 'familles' }, readingAids: true } });
  const parsed = S.parseImport(text);
  ok(!parsed.issues.length, 'corrections inattendues : ' + parsed.issues.join(', '));
  S.applyImport(parsed, 'add');
  const m = S.data.maps.find((x) => x.title === 'Contrat');
  ok(!m.needsLayout, 'carte avec positions marquée needsLayout');
  ok(m.readOnly === true, 'carte importée : doit arriver en lecture seule');
  const { readOnly: _ro, ...mm } = strip(m);
  same(mm, before, 'carte différente après le partage');
  const c = S.course(m.courseId);
  ok(c.look, 'apparence de l’auteur absente');
  same(c.look.typo, authorSettings().typo, 'typo de l’auteur perdue');
  same(c.look.colors, authorSettings().colors, 'couleurs de l’auteur perdues');
  ok(c.look.readingAids === false, 'aides à la lecture de l’auteur perdues');
  // rendu : l'apparence du cours prime sur les réglages du destinataire
  ok(S.typoOf('chapitre', c.id).size === 22, 'typo du destinataire utilisée');
  ok(S.typoOf('chapitre', null).size === 12, 'réglages globaux du destinataire modifiés');
  const release = S.useLook(c.id);
  ok(S.lookOf().colors.mode === 'perso' && S.lookOf().readingAids === false, 'apparence du cours non appliquée');
  ok(S.styleOf(m.nodes[1], m).fs === S.typoOf('notion', c.id).size, 'styleOf ignore le cours');
  release();
  ok(S.lookOf().colors.mode === 'familles', 'apparence non rendue en quittant le cours');
  // « Utiliser mes réglages d'apparence »
  ok(S.dropLook(c.id) && !S.course(c.id).look, 'look non retiré');
  ok(S.typoOf('chapitre', c.id).size === 12, 'réglages globaux non repris');
});

test('auteur sans réglages : le look joint impose les défauts (pas ceux du destinataire)', () => {
  S.data = S.sanitize({ courses: [{ id: 'c1', title: 'Droit' }], maps: [authorMap()], settings: {} });
  const text = S.exportCourse('c1');
  S.data = S.sanitize({ courses: [], maps: [], settings: { typo: { chapitre: { size: 30 } }, colors: { mode: 'familles' } } });
  S.applyImport(S.parseImport(text), 'add');
  const c = S.data.courses[0];
  ok(S.typoOf('chapitre', c.id).size === S.TYPO_LEVELS.chapitre.size, 'typo du destinataire utilisée');
  ok(S.lookOf(c.id).colors.mode === 'off', 'couleurs du destinataire utilisées');
});

test('sauvegarde complète : look et arranged survivent', () => {
  setup();
  S.data.courses[0].look = S.ownLook();
  const back = S.parseImport(S.exportAll());
  ok(back.kind === 'backup', 'type ' + back.kind);
  same(back.data.courses[0].look, S.data.courses[0].look, 'look perdu');
  ok(back.data.maps[0].arranged, 'arranged perdu');
  // look invalide : nettoyé avec les règles des réglages
  const bad = S.sanitize({ courses: [{ id: 'x', look: { typo: { chapitre: { size: 999, font: 'nope', bold: true } }, colors: { mode: 'rouge', custom: { notion: 'red' } } } }] });
  same(bad.courses[0].look, { typo: { chapitre: { bold: true } }, colors: { mode: 'off', intensity: 'doux', custom: {} }, readingAids: true }, 'look mal validé');
  const typoOnly = S.sanitize({ courses: [{ id: 'y', look: { typo: { section: { bold: true, size: 23 } } } }] });
  ok(!('colors' in typoOnly.courses[0].look), 'apparence typo seule : couleurs du lecteur écrasées');
});

test('carte arranged : ignorée par relayoutOutdated et la migration des liens, même moteur différent', () => {
  setup();
  const m = S.map('m1');
  m.layoutVer = R.layout.ENGINE - 1;
  const pos = JSON.stringify(m.nodes.map((x) => [x.x, x.y]));
  ok(!S.relayoutOutdated(), 'carte faite main rangée');
  ok(JSON.stringify(m.nodes.map((x) => [x.x, x.y])) === pos && !m.relaid, 'positions changées');
  delete m.linkVer;
  S.migrateLinks();
  ok(JSON.stringify(m.nodes.map((x) => [x.x, x.y])) === pos && m.layout === 'right', 'migration des liens a rangé la carte');
  // sans le drapeau, la même carte est rangée à nouveau
  delete m.arranged; m.linkVer = 1;
  ok(S.relayoutOutdated(), 'carte non faite main non rangée');
});

test('import : arranged ne garde pas needsLayout, positions absentes si', () => {
  const d = S.sanitize({ courses: [{ id: 'c1' }], maps: [{ ...authorMap(), needsLayout: true }] }, {});
  ok(!d.maps[0].needsLayout, 'carte faite main marquée needsLayout');
  const stacked = authorMap(); for (const x of stacked.nodes) { delete x.x; delete x.y; }
  ok(S.sanitize({ courses: [{ id: 'c1' }], maps: [stacked] }, {}).maps[0].needsLayout, 'positions absentes : rangement attendu');
});

test('cours partagé SANS arranged (positions de l’auteur) : figé à l’import, jamais rangé ensuite', () => {
  const src = authorMap(); delete src.arranged; src.layoutVer = 1; delete src.linkVer;
  S.data = S.sanitize({ courses: [{ id: 'c1', title: 'Droit' }], maps: [src], settings: {} });
  const pos = JSON.stringify(S.map('m1').nodes.map((x) => [x.x, x.y]));
  const text = S.exportCourse('c1');
  S.data = S.sanitize({ courses: [], maps: [], settings: {} });
  S.applyImport(S.parseImport(text), 'add');
  const m = S.data.maps[0];
  ok(m.arranged && !m.needsLayout, 'carte partagée non figée');
  ok(!S.relayoutOutdated(), 'carte partagée rangée par le moteur');
  ok(JSON.stringify(m.nodes.map((x) => [x.x, x.y])) === pos, 'positions de l’auteur perdues');
});

test('cours d’IA sans positions : rangé automatiquement, pas figé', () => {
  const ai = authorMap(); delete ai.arranged; for (const x of ai.nodes) { delete x.x; delete x.y; }
  S.data = S.sanitize({ courses: [], maps: [], settings: {} });
  S.applyImport(S.parseImport(JSON.stringify({ format: 'pioneer', version: 2, kind: 'course', courses: [{ id: 'c9', title: 'IA' }], maps: [{ ...ai, courseId: 'c9', needsLayout: true }] })), 'add');
  const m = S.data.maps[0];
  ok(m.needsLayout && !m.arranged, 'carte d’IA figée : ' + JSON.stringify({ nl: m.needsLayout, ar: m.arranged }));
  ok(new Set(m.nodes.map((x) => x.x + ',' + x.y)).size > 1, 'carte d’IA non rangée');
});

test('carte créée à la main : figée dès sa naissance', () => {
  S.data = S.sanitize({ courses: [{ id: 'c1', title: 'Droit' }], maps: [], settings: {} });
  const m = S.addMap('c1', 'Ma carte');
  ok(m.arranged, 'carte faite main non figée');
  m.layoutVer = R.layout.ENGINE - 1;
  ok(!S.relayoutOutdated(), 'carte faite main rangée');
});

test('données d’avant : toutes les cartes en place figées une fois', () => {
  const d = S.sanitize({ courses: [{ id: 'c1' }], maps: [{ ...authorMap(), arranged: false }], settings: {} });
  ok(!d.settings.layoutFreeze, 'drapeau déjà posé');
  S.freezeLayouts(d.maps);
  ok(d.maps[0].arranged, 'carte existante non figée');
});

console.log(`\n${passed} réussi(s), ${failed} échoué(s)`);
process.exit(failed ? 1 : 0);
