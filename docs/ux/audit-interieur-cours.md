# Intérieur d'un cours : diagnostic et pistes UX

Étape 1 : rien n'est codé. On valide ce document, puis on code.

Base : le cours « Droit de la consommation », vu sur un téléphone de 390 px de large. On regarde trois pages : la page du cours, la page d'une partie (« Partie I, Chapitre I ») et la page d'une section (« Section 1 »).

Les retours des testeurs : l'appli est confuse, éparpillée, parfois incompréhensible, et **ils ne retrouvent pas la structure du cours**.

---

## 1. Ce qu'on voit vraiment (captures)

Sur la page du cours, voici ce qui s'affiche avant d'atteindre le sommaire, dans l'ordre :

1. un fil d'Ariane : « Cours · 2 parties · 1 carte » ;
2. le titre et la description ;
3. **3 cases de chiffres** : 25 cartes, 676 nœuds, 290 à réviser ;
4. une barre « 0 % maîtrise » ;
5. un bloc **« Plan du cours »**, qui défile à l'horizontale avec des cases coupées (« Les acteu… consomm… ») ;
6. un bloc **« Reprendre · prochaine question »** qui affiche une question de révision en gros ;
7. le bouton Réviser, puis « Remettre le plan en ordre » et son texte d'aide ;
8. **et seulement ensuite** le « Sommaire ».

**Le sommaire, c'est-à-dire la structure, commence environ 1,3 écran plus bas.** C'est pourtant exactement ce que les étudiants cherchent.

### Les problèmes, du plus grave au moins grave

| # | Problème | Principe UX touché |
|---|---|---|
| P1 | **La structure apparaît trois fois, sous trois formes** : le bloc « Plan » horizontal, le Sommaire et la carte du plan. L'étudiant ne sait pas laquelle est « le cours ». | Cohérence, modèle mental unique (Norman) |
| P2 | **La structure est sous la ligne de flottaison**, cachée par des chiffres et la révision. | Hiérarchie visuelle : le but principal doit être le premier élément visible |
| P3 | **Une numérotation en double ou en triple.** On voit un onglet « I » au-dessus du bloc, puis « PARTIE I, CHAPITRE I », puis un rond « 1 » devant la section. Et « Intro. » à côté de « Introduction ». | Cohérence, reconnaissance plutôt que rappel |
| P4 | **Des blocs dans des blocs dans des blocs**, avec des couleurs qui changent (rose, orange, vert) sans signification. L'œil cherche un sens qui n'existe pas. | Gestalt (une couleur doit coder quelque chose), bruit visuel |
| P5 | **Trop d'informations par ligne**, souvent 6 ou 7 : type, titre, résumé, %, ⋮, « 2 sections », pastille « 62 », « x cartes », horloge « à réviser »… | Charge cognitive inutile ; loi de Hick |
| P6 | **Des chiffres d'auteur** (cartes, nœuds) montrés à un lecteur. « 676 nœuds », ça n'aide à aucune décision. | Mesures de vanité : un chiffre doit servir à une décision |
| P7 | **« À réviser » répété partout** (en haut, sur chaque ligne, dans le bouton Réviser 290). Ça crée une pression et du bruit, et le chiffre fait peur. | Redondance, émotion négative |
| P8 | **Le bloc « Reprendre » montre une question isolée**, hors de son contexte. Ça ressemble à du contenu du cours, et ça fait doublon avec Réviser. | Odeur d'information : le libellé ne dit pas ce qui va se passer |
| P9 | **Les boutons d'auteur sont mélangés à la lecture** : « Nouvelle partie », « Nouvelle carte », « Sous-dossier ». Un étudiant qui reçoit un cours tout prêt n'en a pas besoin. | Dévoilement progressif |
| P10 | **Le titre de la barre du haut** (« Partie I, Chapitre I ») n'est pas le titre de la page (« Les acteurs du droit… »). Et le fil d'Ariane répète les deux. | Orientation, « où suis-je ? » |
| P11 | **Les cartes et les dossiers ont presque le même air.** Seule une miniature illisible les distingue. On ne sait pas ce qu'un toucher va ouvrir. | Affordance, prévisibilité |

---

## 2. Persona : Aïcha, première visite

**Aïcha Koné, 21 ans, en L3 de droit privé à Abidjan.**

- **Téléphone :** un Android d'entrée de gamme, souvent tenu d'une main (dans le gbaka, entre deux cours), avec un forfait limité.
- **Comment elle a eu l'appli :** un chargé de TD a donné le lien en disant « c'est le cours de droit de la conso en cartes, révisez avec ». Elle ne connaît ni l'appli ni les cartes mentales en tant qu'outil.
- **Son modèle mental du cours, c'est le polycopié.** Une table des matières en *Partie I → Chapitre 1 → Section 1 → § 1 → A / B*. En droit, **le plan est la moitié du savoir** : elle doit pouvoir le réciter à l'examen (« le plan, c'est la note »).

**Ce qu'elle veut, par ordre de fréquence :**
1. **retrouver où se situe une notion** dans le plan (« le consommateur, c'est dans quelle partie ? ») ;
2. **lire une partie précise** avant le TD ;
3. **réviser 10 minutes**, sans se demander quoi faire ;
4. voir grossièrement **où elle en est**.

**Comment elle se comporte, comme une vraie utilisatrice :**
- **Elle survole**, elle ne lit pas : regard en F, uniquement les titres en gras. Elle ne lit **jamais** les textes d'aide gris.
- **Elle se contente du premier truc qui marche** : elle touche le premier élément qui *ressemble* à ce qu'elle cherche.
- **Elle juge en 5 secondes** si elle « comprend » un écran. Sinon, elle se sent bête et referme l'appli.
- **Elle ne connaît pas le jargon** de l'appli (nœud, carte, fiche, liens expliqués, maîtrise). Elle connaît celui du droit (partie, chapitre, section, paragraphe, A/B).
- **Les chiffres sans contexte la stressent.** « 290 à réviser », c'est une montagne.
- **Elle ne fera pas de réglages** et ne créera rien : elle lit et révise.

**Ses critères de jugement :** pour chaque écran, peut-elle répondre en moins de 5 secondes à :
- « où suis-je ? »
- « qu'est-ce qu'il y a dans ce cours ? »
- « où je touche pour lire la Section 2 ? »
- « où je touche pour réviser ? »

### Aïcha sur l'écran actuel

> « J'arrive : 25, 676, 290, 0 %… c'est quoi ces chiffres ? Ensuite un “Plan du cours” avec des cases coupées. Je fais défiler à droite, je ne vois pas tout. En dessous, une question sur le droit de la conso en gros : je dois répondre ? Je descends encore : “Sommaire”. Ah, voilà le plan. Mais pourquoi il y a un plan en haut ET un sommaire ? Les couleurs changent : rose c'est important ? Vert c'est fini ? Et “Partie I, Chapitre I”, c'est la partie ou le chapitre ? »

Verdict : **la structure est trouvée, mais au bout de 15 à 20 secondes**, sans comprendre pourquoi elle est en double. Échec au test des 5 secondes sur 3 des 4 questions.

---

## 3. Les besoins, sans parler de forme

Importance notée de ★ à ★★★★★. ★★★★★ veut dire : sans ça, le cours n'est plus un cours. **Les étoiles ne fixent pas l'ordre d'affichage.**

| Besoin | ★ | Source |
|---|---|---|
| Voir **toute la structure du cours** (intitulés exacts, numérotation du poly) d'un seul coup d'œil | ★★★★★ | Plainte des testeurs, modèle mental du poly |
| Savoir **où on est** dans cette structure (titre de la page, chemin parent) | ★★★★★ | Questions « où suis-je ? » |
| **Ouvrir le contenu** d'une unité en un toucher | ★★★★★ | Activité 2 |
| **Lancer une révision** du cours ou d'une partie, sans réfléchir | ★★★★☆ | Activité 3 |
| Déplier ou replier les niveaux, pour passer de la vue d'ensemble au détail | ★★★★☆ | Hiérarchie profonde du droit (jusqu'à 6 niveaux) |
| Savoir à l'avance **ce qu'un toucher va ouvrir** (une suite du plan ou une carte de contenu) | ★★★★☆ | P11 |
| Lire **de quoi parle** le cours ou la partie (le résumé « En bref ») | ★★★☆☆ | Le contexte avant d'entrer |
| Un **seul signal d'avancement**, simple et non stressant | ★★★☆☆ | Activité 4 |
| Savoir quelles unités demandent du travail, avec un signal discret plutôt qu'un chiffre partout | ★★☆☆☆ | Activité 4, P7 |
| Voir le plan **en carte** (les liens « pourquoi on passe de A à B ») | ★★★☆☆ | Identité de Pioneer : les liens entre les idées |
| S'entraîner au plan (« Remettre le plan en ordre ») | ★★★☆☆ | « Le plan, c'est la note » |
| Passer à l'unité suivante à la fin d'une unité | ★★☆☆☆ | Lecture dans l'ordre |
| Reprendre une révision interrompue | ★★☆☆☆ | Peut passer par le bouton Réviser |
| Nombre de cartes et de nœuds | ★☆☆☆☆ | Utile à l'auteur seulement |
| Créer une partie, une carte ou un sous-dossier ; renommer ; déplacer | ★☆☆☆☆ pour Aïcha, ★★★★☆ pour l'auteur | Ton ami, qui fabrique les cours |
| Accessibilité : une information jamais portée par la seule couleur, de grandes zones de toucher, un usage à une main | ★★★★☆ | Contexte |

---

## 4. Les structures possibles, jugées par Aïcha

### A. « Le sommaire d'abord », façon table des matières du poly ✅ recommandée

- **En haut, le minimum** : le titre, une ligne « En bref », une seule ligne d'avancement et **un seul** bouton Réviser.
- **Juste en dessous, le sommaire**, qui commence dans le premier écran :
  - une ligne par unité, avec la numérotation du poly (« Partie I », « Chapitre 1 », « Section 1 », « § 1 », « A ») suivie de l'intitulé exact ;
  - le décalage vers la droite montre la profondeur, avec un trait fin à gauche, et **pas de couleurs par niveau** ;
  - on déplie un niveau sur place, avec un chevron ;
  - les cartes de contenu sont des feuilles qui se distinguent par une icône « carte » nette.
- **Plus de bloc « Plan » horizontal** : le sommaire *est* le plan. La carte du plan reste accessible par une entrée « Voir le plan en carte » ou par l'icône déjà présente dans la barre du haut.
- **Les pages d'une partie ou d'une section ont exactement la même forme**, appliquée à leur sous-arbre.

> Aïcha : « J'ouvre et je vois le plan comme sur mon poly : Partie I, Chapitre 1, Section 1… Je touche “Section 2”, ça s'ouvre en dessous. Il y a une petite icône “carte” sur les dernières lignes, donc c'est là qu'est le contenu. Réviser, c'est le gros bouton. »

✅ Elle passe les 4 questions en moins de 5 s. Ça suit son modèle mental (loi de Jakob : elle connaît déjà ce format) et ça applique le dévoilement progressif.
⚠️ Le risque, c'est un arbre très long une fois tout déplié. On le limite en n'ouvrant par défaut que le premier niveau et en gardant « Tout déplier ».

### B. « Une page par niveau », comme le gestionnaire de fichiers

Le cours affiche les parties ; un toucher mène aux chapitres, puis aux sections…

> Aïcha : « Pour arriver au § 1 du Chapitre 2, je touche 5 fois. Et une fois dedans, je ne vois plus le reste du cours : je perds le plan. »

❌ C'est la plainte des testeurs (« on ne retrouve pas la structure »), en pire : la vue d'ensemble disparaît. Elle n'est utile qu'en complément de A.

### C. « La carte du plan d'abord »

Le cours s'ouvre sur la carte du plan.

> Aïcha : « C'est joli, mais le texte est petit, je dois zoomer et me déplacer avec deux doigts, dans le bus, d'une main… Je ne trouve pas la Section 2. »

❌ C'est bien pour comprendre les liens, mais mauvais pour *trouver* et *naviguer* sur un téléphone. Elle reste une vue secondaire.

### D. Des onglets « Plan · Réviser · Statistiques »

> Aïcha : « Ça, je connais. Mais Statistiques, je n'y vais jamais. »

⚠️ Ça ajoute un concept et un toucher pour rien. Rejetée : la révision tient dans un seul bouton.

---

## 5. Réponses à tes deux questions

### Les chiffres (cartes, nœuds, à réviser, maîtrise)

- **Cartes et nœuds : retirés de la vue étudiant.** Aucune décision ne dépend de ces chiffres. Ils vont dans le menu ⋮, rubrique « Infos du cours », pour l'auteur.
- **Le reste devient une seule ligne discrète** sous le titre, du genre « 0 % maîtrisé · 12 à revoir aujourd'hui ». Le chiffre **du jour**, pas le total de 290, parce que la révision espacée ne demande que ce qui est dû.
- **Plus de « x à réviser » sur chaque ligne du sommaire.** À la place, un simple point discret quand une unité a des choses à revoir, accompagné d'un texte pour les lecteurs d'écran.

### « Reprendre »

- **Le bloc est retiré.** Il fait doublon avec Réviser et montre une question sortie de son contexte.
- **Le bouton Réviser l'absorbe** : il dit « Reprendre » quand une séance a été interrompue, sinon « Réviser ». Un seul endroit, une seule décision.

### Le reste

- « Remettre le plan en ordre » reste, mais **à côté de Réviser**, comme deuxième façon de s'entraîner, sans texte d'aide en dessous.
- **Les boutons d'auteur** (Nouvelle partie, Nouvelle carte, Sous-dossier) quittent le flux de lecture : ils passent dans le menu ⋮ ou dans un mode « Modifier le cours ».
- **La barre du haut** affiche l'intitulé réel de la page, et le fil d'Ariane devient cliquable et raccourci.

---

## 6. Hors de ce document (à voir plus tard)

- L'accueil (« Récemment modifiées » montre des cartes : c'est aussi un réflexe d'auteur).
- L'intérieur des cartes elles-mêmes (la lisibilité de la carte de plan sur téléphone).

Les étoiles disent l'importance, pas l'ordre d'affichage. La forme exacte (taille, place, composants) se décide à l'étape suivante, celle de la maquette.

## Après (v4.4.0) — ce qui a été livré

Structure A « sommaire d'abord », appliquée au cours et à chaque dossier :

- **En-tête minimal** : fil d'Ariane cliquable (dossiers), repère (« Partie I, Chapitre I »), titre, « En bref » (note de la racine du plan), une seule ligne de progression (« X % maîtrisé · N à revoir aujourd'hui »), « Remettre le plan en ordre ».
- **Sommaire en arbre, comme un poly** : la carte du plan en premier (« Plan du cours / de la partie… — vue d'ensemble en une carte »), puis les divisions dépliables sur place (chevron), puis les cartes (icône carte). Une seule numérotation (les repères du cours), plus de couleurs par niveau. « Tout déplier / replier ». L'état ouvert est retenu.
- **À revoir** : un point discret par ligne (+ texte pour lecteur d'écran) au lieu d'anneaux et de chiffres partout.
- **Retiré de la page** : rangée de statistiques, carte « Plan », carte « Reprendre », anneaux par ligne, bouton flottant. Les chiffres vont dans ⋮ › « Infos ».
- **Outils d'auteur** derrière ⋮ › « Modifier le plan » : un bandeau (Nouvelle partie / Sous-dossier, Nouvelle carte, Terminer) et les ⋮ par ligne n'apparaissent qu'en mode modification.
- **Action principale unique** en bas : « Réviser (N) », ou « Tout revoir » quand rien n'est dû.

Aïcha (persona) : en arrivant dans un cours, elle voit d'abord de quoi il parle, où elle en est, puis le plan qu'elle connaît du poly. Elle ne tombe plus sur des boutons d'édition ni sur des chiffres qu'elle ne sait pas lire.
