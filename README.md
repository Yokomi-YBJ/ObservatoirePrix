# P24 — ObservatoirePrix

**Suivi des prix sur les marchés vivriers du Grand Nord (Cameroun)**

Projet IFT533 — Bases de données non structurées (NoSQL)  
Université de Ngaoundéré — IUT — Licence 3 Génie Logiciel — 2026-2027

---

## Objectif

L’application suit chaque semaine le prix de **80 produits vivriers** sur **60 marchés** de l’Adamaoua, du Nord et de l’Extrême-Nord.  
Le jeu de données couvre 5 années (260 semaines), soit **1 248 000 relevés** générés de manière reproductible.

Elle permet notamment de :
- suivre l’évolution des prix et l’inflation dans le temps,
- comparer les tarifs pratiqués entre les 60 marchés et repérer les plus avantageux,
- contrôler la complétude des collectes hebdomadaires et produire des bilans mensuels agrégés.

## Architecture technique

| Couche | Technologie | Rôle |
| :--- | :--- | :--- |
| Interface web | React 18 + Vite + Chart.js | Tableau de bord, saisie terrain, comparatifs et bilans |
| API REST | Node.js ≥ 20 + Express 5 | Validation métier, écritures duales, agrégations |
| Relevés de prix | Apache Cassandra 5.0 (3 nœuds, RF=3) | Stockage dénormalisé par requête (2 tables) |
| Référentiel & bilans | MongoDB | Marchés, produits, enquêteurs et rapports mensuels |
| Orchestration | Docker Compose | Cluster Cassandra ×3 + MongoDB + API / Frontend |
| Jeu de données | Script Node.js (`data/seed.js`) | Génération déterministe de 1 248 000 relevés |

La modélisation repose sur deux principes clés : la **dénormalisation par requête** côté Cassandra et l’**upsert idempotent** sur chaque saisie.

---

## Prérequis

- Git
- Docker + Docker Compose
- Node.js ≥ 20 (pour le frontend et les scripts hors Docker si besoin)
- `cp`, `bash`

---

## Démarrage rapide (≤ 5 commandes)

```bash
# 1. Cloner (ou déjà dans le dépôt)
git clone <url-du-depot> && cd ObservatoirePrix

# 2. Variables d'environnement
cp .env.example .env

# 3. Lancer tout le stack
docker compose up -d

# 4. Générer / charger les données (1,25 M de relevés – graine fixe)
npm run seed

# 5. Lancer la démo complète
./scripts/demo.sh
```

L’API est alors disponible sur `http://localhost:3000`  
Le frontend React compilé est servi directement en statique sur `http://localhost:3000` (et en dev sur `http://localhost:5173`).

---

## Structure du projet

```
.
├── README.md
├── docker-compose.yml          # Cassandra (3 nœuds) + MongoDB + API
├── .env.example
├── data/                       # Générateur de données (graine fixe)
├── src/
│   ├── backend/                # Express (API)
│   └── frontend/               # React + Vite
├── scripts/
│   ├── demo.sh                 # Démo complète
│   ├── panne.sh                # Arrêt d’un nœud Cassandra + charge
│   ├── seed.js                 # Chargement des données
│   └── bench.js                # Mesures de performance
├── tests/                      # Jest (unitaires + intégration)
├── docs/
│   ├── modele/                 # Schémas CQL + MongoDB
│   ├── rapport/                # Rapport PDF (20–35 p.)
│   └── presentation/           # PowerPoint
└── package.json
```

---

## Modèle de données

### Cassandra (dénormalisation par requête)

Deux tables stockent **la même information** sous deux clés de partition différentes :

| Table               | Clé de partition / clustering          | Sert aux requêtes |
|---------------------|----------------------------------------|-------------------|
| `releves_par_marche`| `(produit_id, marche_id) → date ASC`   | Q1 (série temporelle) |
| `releves_par_date`  | `(produit_id, date) → marche_id ASC`   | Q2, Q3            |

- Écriture : **BATCH journalisé (LOGGED)** pour les deux tables.
- Upsert idempotent sur la clé naturelle `(produit_id, marche_id, date)`.

### MongoDB

| Collection          | Usage                                      |
|---------------------|--------------------------------------------|
| `marches`           | Référentiel + Q4                           |
| `produits`          | Référentiel                                |
| `enqueteurs`        | Référentiel + traçabilité                  |
| `rapports_mensuels` | Rapports agrégés (F3 / Q5)                 |
| `previsions`        | Prévisions évolutives à 104 semaines (v2)  |

---

## API REST (aperçu)

| Méthode | Endpoint                          | Description                          |
|---------|-----------------------------------|--------------------------------------|
| POST    | `/api/v1/releves`                 | Saisie d’un relevé (écriture duale)  |
| GET     | `/api/v1/releves/evolution`       | Q1 — série temporelle                |
| GET     | `/api/v1/releves/par-date`        | Q2 — prix sur tous les marchés       |
| GET     | `/api/v1/releves/moins-cher`      | Q3 — marché le moins cher            |
| GET     | `/api/v1/releves/manquants`       | Q4 — relevés manquants d’une semaine |
| POST    | `/api/v1/rapports/mensuel`        | Générer + stocker le rapport mensuel |
| GET     | `/api/v1/rapports/:annee/:mois`   | Consulter un rapport                 |
| GET     | `/api/v1/previsions/:produit_id/:marche_id` | v2 — Historique + prévisions à 104 semaines (`horizon`, `force`, `format=csv`) |
| POST    | `/api/v1/previsions/recalcul`     | v2 — Recalcul manuel ou batch (`produit_id`, `marche_id`, `all`) |
| GET     | `/api/v1/previsions/status`       | v2 — Monitoring des prévisions et recalculs asynchrones |
| GET     | `/api/v1/marches` / `/produits`   | Référentiel                          |

La spécification OpenAPI 3.0.3 (v2.0.0) est exposée directement sur `GET /api/v1/docs`.

---

## Module de prévision évolutive (v2.0)

La version 2.0 ajoute un service isolé (`src/backend/src/services/previsionService.js`) permettant :
- le calcul de prévisions sur **104 semaines (2 ans)** par régression linéaire + composante saisonnière basique (activée dès 2 ans d’historique) ;
- le stockage et le cache dans la collection MongoDB `previsions` (index unique `(produit_id, marche_id)`) ;
- l’**actualisation asynchrone automatique** après chaque `POST /api/v1/releves` ainsi qu’un job périodique pour les prévisions périmées (> 7 jours) ;
- la visualisation sur le frontend (courbe continue historique + courbe en pointillés prévision + intervalle de confiance 95 % affichable/masquable + badge de tendance + export CSV/JSON).

Documentation détaillée : [`docs/modele/prevision-v2.md`](docs/modele/prevision-v2.md).

---

## Requêtes métier minimales

| ID  | Requête                                      | Base cible                  |
|-----|----------------------------------------------|-----------------------------|
| Q1  | Évolution du prix d’un produit sur un marché | Cassandra (`releves_par_marche`) |
| Q2  | Prix d’un produit sur tous les marchés à une date | Cassandra (`releves_par_date`) |
| Q3  | Marché le moins cher pour un produit à une date | Cassandra (`releves_par_date`) |
| Q4  | Relevés manquants d’une semaine              | Cassandra + MongoDB         |
| Q5  | Rapport mensuel agrégé                       | MongoDB                    |

---

## Exigences non fonctionnelles clés

- **Volume** : 1,25 M de relevés (générateur à graine fixe)
- **Latence** : Q1 / Q2 < 200 ms (p95)
- **Idempotence** : deux POST identiques → un seul enregistrement
- **Disponibilité** : arrêt d’un nœud Cassandra → lectures/écritures restent possibles (documenter selon consistency level)
- **Reproductibilité** : de `git clone` à la démo en ≤ 5 commandes
- **Sécurité** : authentification activée sur Cassandra et MongoDB, secrets dans `.env` (non versionné)

---

## Scripts utiles

```bash
./scripts/demo.sh      # Démo complète (seed si absent + requêtes + bench + panne)
./scripts/panne.sh     # Arrêt d’un nœud Cassandra + tests ONE / QUORUM / ALL
node scripts/bench.js  # Mesures p50/p95, coût BATCH, concurrence E5, TRACING E8
npm run seed           # Génération / chargement des données (1,248 M relevés)
npm test               # Tests d'intégration Jest (9/9)
```

---

## Résultats expérimentaux mesurés (1 248 000 relevés)

### 1. Latences de lecture Q1 & Q2 (30 requêtes via API REST)
| Requête | Table Cassandra | p50 | p95 | Objectif |
| :--- | :--- | :--- | :--- | :--- |
| **Q1** (`evolution`) | `releves_par_marche` | 88,91 ms | **154,82 ms** | < 200 ms |
| **Q2** (`par-date`) | `releves_par_date` | 25,39 ms | **35,65 ms** | < 200 ms |

### 2. Coût du `LOGGED BATCH` vs écriture simple (E3, 25 itérations)
- **Écriture simple (1 table)** : moyenne `19,79 ms` (p50 `16,38 ms`, p95 `26,21 ms`)
- **LOGGED BATCH (2 tables)** : moyenne `32,34 ms` (p50 `29,67 ms`, p95 `57,76 ms`)
- **Surcoût mesuré** : **+63,4 %** (coût du batchlog distribué garantissant l'atomicité entre les deux tables)

### 3. Concurrence & upsert idempotent (E5)
- 2 `POST /api/v1/releves` simultanés sur `(PRD-001, MRC-001, 2026-12-28)` → HTTP 201 (`38,88 ms` et `40,63 ms`) → **1 seul enregistrement** dans `releves_par_marche` et **1 seul** dans `releves_par_date`.

### 4. Profiling `TRACING` Cassandra avant/après requête préparée (E8)
| Requête | Avant (`prepare: false`) | Après (`prepare: true`) |
| :--- | :--- | :--- |
| **Q1** (`releves_par_marche`) | `209,01 ms` (37 événements) | `175,77 ms` (35 événements) |
| **Q2** (`releves_par_date`) | `152,60 ms` (36 événements) | `132,24 ms` (21 événements) |

### 5. Expérience de panne Cassandra (E4 — CAP / PACELC, RF=3)
Avec le nœud `observatoire-cassandra3` arrêté (`2/3` nœuds actifs) :
| Niveau de cohérence | Écriture (`POST`) | Lecture (`GET`) | Interprétation CAP / PACELC |
| :--- | :--- | :--- | :--- |
| `ONE` | HTTP 201 (62,07 ms) | HTTP 200 (24,52 ms) | **PA/EL** — Disponibilité & latence maximale |
| `QUORUM` | HTTP 201 (67,57 ms) | HTTP 200 (47,59 ms) | Compromis cohérence/disponibilité (2/3 nœuds) |
| `ALL` | HTTP 500 | HTTP 500 | **PC** — Échoue si 1 réplica est indisponible |

---

## Couverture des exigences du cours

| Exigence | Traitement |
|----------|------------|
| E1       | Cassandra (relevés) + MongoDB (référentiel + rapports) + comparaison relationnelle |
| E2       | Deux tables Cassandra guidées par Q1/Q2 + documents MongoDB |
| E3       | Cluster 3 nœuds RF=3 + mesure du BATCH |
| E4       | Expérience de panne + interprétation CAP/PACELC |
| E5       | Concurrence → upsert idempotent + test automatisé |
| E6       | ≥ 4 traitements analytiques (pipelines MongoDB) |
| E7       | Générateur 1,25 M, graine fixe |
| E8       | Mesure avant/après (TRACING / profiling) |
| E9       | API REST documentée + frontend React |
| E10–E12  | Tests, demo.sh, auth bases, 5 commandes |

---

## Auteurs

Binôme : YOKOMI BEYEA JOSAPHAT et YOUSSOUF MADOUM MOUMOUNE
Enseignant : Daouda HASSANA DAOUDA

---

**Version** : 1.0 — Novembre 2026  
**Licence** : Projet académique
