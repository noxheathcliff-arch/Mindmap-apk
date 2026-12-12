# Mindmap-apk

## Graphify
Un graphe du code est dans `graphify-out/` (`GRAPH_REPORT.md`, `graph.json`).
Avant de chercher dans les fichiers, interroger le graphe :
- `graphify query "<question>"`, `graphify path "A" "B"`, `graphify explain "X"`
- lire `graphify-out/GRAPH_REPORT.md` pour repérer les modules et les nœuds centraux
- après des modifications de code : `graphify update .` (local, sans LLM), puis recommiter `graphify-out/`

## Quota
Skill `quota-router` actif à chaque requête (hook `UserPromptSubmit`) : caveman, graphify d'abord, routage Haiku/Opus (low→max).

## Rangement : version du moteur
Tout changement de disposition/rangement (`js/layout.js`, tailles, libellés, ordre) → incrémenter `ENGINE` dans `js/layout.js`.
Au chargement, les cartes rangées par une version antérieure sont rangées à nouveau (`S.relayoutOutdated`), avec « Annuler » à l'ouverture. Cartes `keepPos` / `arranged` : jamais touchées.

## Cours livrés avec l'app
`BUNDLED` dans `js/app.js` : chargé chez tous au démarrage, remplace le cours du même titre ou id. Nouvelle version du fichier (`cours/cours-droit-consommation.json`) → incrémenter son `rev`.

## Cartes du plan (règle durable, compilateur v4.7)
À appliquer à chaque cours, nouveau ou amélioré :
- Une carte du plan à **chaque** niveau d'au moins 2 unités (cours, introduction découpée, partie, chapitre, section, paragraphe), titrée par l'intitulé exact.
- Un nœud par **unité réelle** (A, B, C…), même si plusieurs partagent une carte : `ref` = carte + `refNode` = nœud-titre (le clic ouvre la carte sur ce nœud).
- Racine : note qui dit ce que couvre la division. Unité : note « **En bref :** » + vrai résumé (2–5 phrases).
- Arêtes d'arbre libellées en phrase (Introduction —« commence par donner »→ Les définitions…), distinctes entre sœurs ; un lien entre sœurs consécutives qui dit **pourquoi** on passe à la suivante.
- Jamais de libellé générique (prépare, fonde, complète, prolonge, applique, comprend, concerne…). Le validateur du compilateur les refuse.

## Lecture en phrase (règle durable, compilateur v4.7, L15)
Sur chaque carte de contenu, « parent + libellé + enfant » se lit comme une phrase, sans ouvrir les notes :
- Racine qui nomme le sujet (« Introduction au droit de la consommation »), jamais « Introduction » seul.
- Libellé = verbe ou groupe verbal (« se définit par sa fonction : », « vise à »), jamais un nom nu (fonction, notion, sources, objectif, essor, piste…). Fourches comprises.
- Titre d'enfant autonome : pas de pronom en tête (« Il… »), pas de redite du parent.
- Le validateur (avertissements L15) doit finir à 0.
- La vue Plan (`js/views/outline.js`) lit ces phrases telles quelles : parent + libellé ↓ enfant, puis la note. Toute arête d'arbre sans libellé y laisse un trou.
