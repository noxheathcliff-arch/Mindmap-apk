# Mode agent : Claude manipule l'app en direct

## Objectif (demande de l'utilisateur)

Claude entre lui-même dans l'app (version **mobile**, 100 %) et travaille comme un humain :
- prend une carte existante (ou en construit une) et suit une **liste d'instructions** écrite à l'avance ;
- bouge en temps réel cartes, nœuds, liens ; règle longueur, largeur, forme, position des liens et des nœuds, polices, tailles ;
- **voit** son travail (captures, vidéo possible) et vérifie lui-même : libellé qui déborde, carte embrouillée, liens emmêlés ;
- renomme ou améliore les libellés pour qu'ils disent exactement la relation et se lisent bien (règles L15 du CLAUDE.md) ;
- dispose d'une **souris** précise (glisser, cliquer, molette) comme un pro ;
- sauvegarde le résultat à la fin.

But : l'utilisateur n'a plus à corriger à la main les cartes générées. Le rendu doit sembler **placé par un humain**, plus propre que du JSON écrit à l'aveugle. On peut écrire le JSON d'abord puis retoucher en direct, mais l'utilisateur préfère que la carte soit **construite à la main**.

## Règles de construction voulues

1. **Corriger en posant.** Pendant qu'on pose un libellé : s'il manque de place (libellé décalé sur le côté, lien trop court pour le contenir), allonger légèrement le lien ou déplacer légèrement le nœud, **seulement si nécessaire**, jusqu'à ce que ça passe.
2. **Organisation moléculaire, libre.** Titre principal au centre. Pas de carte où tout part dans le même sens et descend d'un bloc. Chaque partie forme un groupe autour de son nœud : on voit au premier coup d'œil tous les sous-liens d'une partie.
3. **Lisible et pas emmêlé** : pas de croisements inutiles, pas de chevauchement, liens courts et clairs.
4. **Libellés justes** : parent + libellé + enfant se lit comme une phrase (CLAUDE.md, L15 ; jamais de libellé générique).

## Contrainte : économiser les tokens

Un cours entier peut y passer, sans griller le quota de la semaine.
- **Commandes directes** plutôt que des clics d'interface : renommer un libellé = une commande, pas « clic, ouvrir, sélectionner, taper, valider, fermer ».
- **Diagnostic en texte** (liste courte des problèmes) d'abord ; la capture d'écran seulement quand il faut juger à l'œil, en JPEG réduit ou recadrée.
- **Plusieurs commandes par appel** (séparées par `;` ou retour ligne).
- Navigateur **persistant** : on ne relance pas l'app à chaque commande.

## Ce qui est implémenté (v1)

- `js/views/editor.js` : crochet `R.agentHook` (carte ouverte, `mutate` avec Annuler, rendu, vue). Aucun effet pour l'utilisateur.
- `tools/agent/server.cjs` : sert l'app, ouvre Chromium en Pixel 7, garde la page ouverte, reçoit les commandes.
- `tools/agent/a` : client en ligne de commande. Voir `tools/agent/README.md` pour la liste des commandes.

## Pistes suivantes

- Gestes multi-doigts (pincer pour zoomer).
- Score de lisibilité global (croisements, densité, équilibre autour du centre).
- Passage sur un cours entier, carte par carte, avec rapport.
