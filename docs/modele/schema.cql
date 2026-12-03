-- ============================================================================
-- P24 — ObservatoirePrix (IFT533)
-- Schéma Apache Cassandra 5.0 — Dénormalisation par requête (RF=3)
-- ============================================================================

CREATE KEYSPACE IF NOT EXISTS observatoire
WITH replication = {
  'class': 'NetworkTopologyStrategy',
  'dc1': 3
}
AND durable_writes = true;

USE observatoire;

-- ----------------------------------------------------------------------------
-- Table 1 : releves_par_marche
-- Sert la requête Q1 : évolution du prix d'un produit sur un marché donné.
-- Clé de partition : (produit_id, marche_id) -> toutes les semaines d'un couple
-- sont stockées ensemble et triées chronologiquement (date ASC).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS releves_par_marche (
  produit_id   text,
  marche_id    text,
  date         date,
  prix         int,        -- Prix en XAF sans centimes (DOM-01)
  enqueteur_id text,       -- Traçabilité enquêteur (EF-05)
  saisi_at     timestamp,  -- Horodatage de saisie (EF-05)
  PRIMARY KEY ((produit_id, marche_id), date)
) WITH CLUSTERING ORDER BY (date ASC)
  AND comment = 'Série temporelle des prix par produit et par marché (Q1)';

-- ----------------------------------------------------------------------------
-- Table 2 : releves_par_date
-- Sert les requêtes Q2 et Q3 : prix d'un produit sur tous les marchés à une
-- date donnée, et identification du marché le moins cher.
-- Clé de partition : (produit_id, date) -> lecture en une seule partition.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS releves_par_date (
  produit_id   text,
  date         date,
  marche_id    text,
  prix         int,        -- Prix en XAF sans centimes (DOM-01)
  enqueteur_id text,       -- Traçabilité enquêteur (EF-05)
  saisi_at     timestamp,  -- Horodatage de saisie (EF-05)
  PRIMARY KEY ((produit_id, date), marche_id)
) WITH CLUSTERING ORDER BY (marche_id ASC)
  AND comment = 'Comparaison inter-marchés d un produit à une date donnée (Q2, Q3)';
