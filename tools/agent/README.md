# Mode agent — Claude pilote l'app (mobile)

Objectif et règles : `docs/mode-agent.md`.

## Lancer
```sh
AGENT_OUT=/chemin/sortie node tools/agent/server.cjs [--video DIR] &
tools/agent/a 'open m-a-p1-s1-p1a; st; chk'
tools/agent/a < recette.agent        # une commande par ligne
tools/agent/a quit
```
Chromium Pixel 7, app servie sur :8123, commandes sur :7777. `;` ou saut de ligne sépare.
Une ligne `js …` est exécutée telle quelle dans la page.

## Lire (texte d'abord, image ensuite)
- `ls [filtre]` cartes · `open id [plan]` · `st [full]` nœuds/arêtes compacts
- `chk` diagnostic : C clash, N libellé sur nœud, L libellé sur libellé, S lien trop court
  pour son libellé, T titre qui déborde, O nœuds superposés, X croisements → `ok` ou `= N pb`
- `box id` · `shot [nom] [échelle] [ids…]` (jpeg)

## Modifier (direct, annulable, marque la carte `arranged`)
- `mv id x y` (ou `+dx -dy`) · `mvt id dx dy` (sous-arbre) · `at id cx cy`
- `ttl id texte` · `note id texte` · `lbl eid texte` · `w id px` · `sty id k=v…`
- `anc eid a1|a2 t|r|b|l [0..1]` ancre un bout (`x` = auto) · `bend eid x y` (`x` = supprimer) · `flip eid` · `add parent titre libellé [x y type]` · `link a b libellé` · `del id`
- Disposition : `mol [rx ry départ racine]` (moléculaire, titre au centre), `fan id r ouverture [rot]`,
  `orbit parent r a0 a1 [ids]`, `relax [écart]`, `grow [eid]` (allonge si libellé à l'étroit), `fitw`
- `fit` · `zoom k [id|x y]` · `undo` · `tidy`

## Souris (préférée : manipuler comme un humain)
`ebox eid` position écran d'un lien (`ebox a1|a2` = poignées du lien sélectionné ; tap sur le libellé ou le trait pour sélectionner) ·
`tap x y` · `dbl x y` · `drag x1 y1 x2 y2 [pas]` · `dragn id dx dy` · `wheel` · `key` · `type` · `click sel` · `wait ms`

## Sauver
`save` écrit la carte ouverte dans `cours/cours-droit-consommation.json` (indentation 1),
pose `arranged:true` et incrémente le `rev` de `BUNDLED` (`js/app.js`) → mise à jour chez tous.
Les liens sont écrits tels que l'agent les voit (`kind`, `wasTree`, `linkVer`) : une carte `arranged`
n'est plus migrée chez l'utilisateur, donc tout écart changerait le tracé chez lui.
Puis `save` lance `verif` : un navigateur neuf recharge le cours livré et compare positions, tailles,
liens et diagnostic → `IDENTIQUE` attendu. `verif` existe aussi seul.
`lib` recharge `inpage.js` sans redémarrer.

## Recette type
```
open m-a-p1-s1-p1a
mol 330 200 -150
fitw
grow; grow; grow
relax
chk
save
```
