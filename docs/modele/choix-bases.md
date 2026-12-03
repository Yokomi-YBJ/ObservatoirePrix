# Justification du choix des bases de données (Exigence E1)

## 1. Architecture polyglotte retenue
Le système **ObservatoirePrix** gère deux natures de données aux contraintes opposées :
- **1,25 million de relevés hebdomadaires** (60 marchés × 80 produits × 5 ans × 52 semaines), caractérisés par un flux d'écriture soutenu et deux accès en lecture ultra-ciblés (`Q1` et `Q2`/`Q3`).
- **Un référentiel métier et des rapports agrégés** (marchés, produits, enquêteurs, synthèses mensuelles) peu volumineux mais riches structurellement.

## 2. Pourquoi Apache Cassandra 5.0 pour les relevés ?
1. **Écriture intensive et upsert natif :** Le moteur LSM-Tree de Cassandra absorbe des écritures séquentielles à très faible latence. Chaque `INSERT` / `UPDATE` étant un upsert basé sur la clé primaire `(produit_id, marche_id, date)`, l'idempotence (EF-03 / E5) est garantie nativement sans verrouillage distribué.
2. **Modélisation guidée par les requêtes (Query-Driven) :** En dupliquant chaque relevé via un `LOGGED BATCH` dans `releves_par_marche` et `releves_par_date`, les requêtes `Q1` et `Q2` lisent une **partition unique contiguë sur disque** (< 200 ms p95), éliminant tout `JOIN` ou `ALLOW FILTERING`.
3. **Haute disponibilité (CAP / PACELC) :** Avec un cluster de 3 nœuds et `RF=3`, la perte d'un nœud n'interrompt ni les saisies ni les consultations au niveau de cohérence `QUORUM` ou `ONE`.

## 3. Pourquoi MongoDB 8.0 pour le référentiel et les rapports ?
1. **Documents structurés imbriqués :** Un rapport mensuel (`Q5`) regroupe l'indice global, le tableau des variations par produit et les écarts inter-marchés dans un seul document JSON lu en une requête.
2. **Pipelines d'agrégation analytiques (E6) :** Le framework `$group`, `$stdDevPop`, `$sort` et `$project` calcule directement les indices de prix, variations saisonnières et écarts-types.

## 4. Comparaison avec une solution relationnelle (PostgreSQL)
| Critère | PostgreSQL (Relationnel) | Cassandra + MongoDB (Polyglotte) |
| :--- | :--- | :--- |
| **Intégrité référentielle** | Native (`FOREIGN KEY` stricte) | Applicative (vérification dans MongoDB avant écriture Cassandra) |
| **Lectures Q1 & Q2 à 1,25 M lignes** | Nécessite deux index B-Tree composites coûteux en écriture | Lecture directe O(1) par clé de partition sur deux tables dédiées |
| **Scalabilité & tolérance aux pannes** | Architecture maître-esclave (basculer en écriture demande un failover) | Architecture maître-maître sans point unique de défaillance (`RF=3`) |
| **Rapports mensuels complexes** | Requêtes multi-jointures ou colonnes `JSONB` | Documents natifs BSON et pipelines d'agrégation dédiés |
