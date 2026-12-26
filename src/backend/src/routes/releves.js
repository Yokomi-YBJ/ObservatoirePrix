const express = require('express');
const {
  cassandra,
  cassandraClient,
  getMongoDb,
  resolveConsistency
} = require('../config/db');
const { planifierRecalculAsync } = require('../services/previsionService');

const router = express.Router();

let cachedSemaines = null;
let cachedSemainesAt = 0;

// GET /api/v1/releves/semaines — Liste des dates de collecte disponibles (ordre décroissant)
router.get('/semaines', async (req, res) => {
  const now = Date.now();
  if (cachedSemaines && now - cachedSemainesAt < 60_000) {
    return res.json({ count: cachedSemaines.length, semaines: cachedSemaines });
  }

  const result = await cassandraClient.execute(
    'SELECT DISTINCT produit_id, date FROM releves_par_date',
    [],
    { prepare: true, consistency: cassandra.types.consistencies.one }
  );

  const dateSet = new Set();
  for (const row of result.rows) {
    if (row.date) {
      dateSet.add(row.date.toString());
    }
  }

  const semaines = Array.from(dateSet).sort((a, b) => b.localeCompare(a));
  cachedSemaines = semaines;
  cachedSemainesAt = now;

  res.json({ count: semaines.length, semaines });
});

// POST /api/v1/releves — Écriture duale Cassandra (LOGGED BATCH) + upsert idempotent
router.post('/', async (req, res) => {
  const { produit_id, marche_id, date, prix, enqueteur_id = 'ENQ-001' } = req.body;

  if (!produit_id || !marche_id || !date || prix === undefined) {
    return res.status(400).json({
      error: 'Champs requis : produit_id, marche_id, date (YYYY-MM-DD), prix (entier XAF)'
    });
  }

  const prixInt = Number.parseInt(prix, 10);
  if (!Number.isInteger(prixInt) || prixInt <= 0) {
    return res.status(400).json({ error: 'Le prix doit être un entier positif en XAF (DOM-01)' });
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Format de date invalide (attendu : YYYY-MM-DD)' });
  }

  // EF-04 : Vérifier l'existence du produit et du marché dans MongoDB
  const db = getMongoDb();
  const [produit, marche] = await Promise.all([
    db.collection('produits').findOne({ _id: produit_id }),
    db.collection('marches').findOne({ _id: marche_id })
  ]);

  if (!produit) {
    return res.status(404).json({ error: `Produit inconnu dans le référentiel : ${produit_id}` });
  }
  if (!marche) {
    return res.status(404).json({ error: `Marché inconnu dans le référentiel : ${marche_id}` });
  }

  const localDate = cassandra.types.LocalDate.fromString(date);
  const saisiAt = new Date();
  const consistencyLevelName =
    req.headers['x-consistency-level'] || req.query.consistency || 'QUORUM';
  const consistency = resolveConsistency(consistencyLevelName);

  const start = process.hrtime.bigint();

  // EF-02 & EF-03 : BATCH journalisé atomique + upsert idempotent sur clé naturelle
  const queries = [
    {
      query:
        'INSERT INTO releves_par_marche (produit_id, marche_id, date, prix, enqueteur_id, saisi_at) VALUES (?, ?, ?, ?, ?, ?)',
      params: [produit_id, marche_id, localDate, prixInt, enqueteur_id, saisiAt]
    },
    {
      query:
        'INSERT INTO releves_par_date (produit_id, date, marche_id, prix, enqueteur_id, saisi_at) VALUES (?, ?, ?, ?, ?, ?)',
      params: [produit_id, localDate, marche_id, prixInt, enqueteur_id, saisiAt]
    }
  ];

  await cassandraClient.batch(queries, {
    prepare: true,
    logged: true,
    consistency
  });

  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
  cachedSemaines = null;

  // v2 (F2) : actualisation asynchrone non bloquante de la prévision du couple concerné
  const previsionPlanifiee = planifierRecalculAsync(produit_id, marche_id);

  res.status(201).json({
    status: 'ok',
    consistency: String(consistencyLevelName).toUpperCase(),
    latency_ms: Number(latencyMs.toFixed(2)),
    prevision_recalcul_planifie: previsionPlanifiee,
    releve: {
      produit_id,
      marche_id,
      date,
      prix: prixInt,
      enqueteur_id,
      saisi_at: saisiAt.toISOString()
    }
  });
});

// GET /api/v1/releves/evolution — Q1 : Série temporelle d'un produit sur un marché
router.get('/evolution', async (req, res) => {
  const { produit_id, marche_id, date_debut, date_fin } = req.query;
  if (!produit_id || !marche_id) {
    return res.status(400).json({ error: 'Paramètres requis : produit_id, marche_id' });
  }

  let query =
    'SELECT produit_id, marche_id, date, prix, enqueteur_id, saisi_at FROM releves_par_marche WHERE produit_id = ? AND marche_id = ?';
  const params = [produit_id, marche_id];

  if (date_debut) {
    query += ' AND date >= ?';
    params.push(cassandra.types.LocalDate.fromString(date_debut));
  }
  if (date_fin) {
    query += ' AND date <= ?';
    params.push(cassandra.types.LocalDate.fromString(date_fin));
  }

  const consistency = resolveConsistency(
    req.headers['x-consistency-level'] || req.query.consistency || 'QUORUM'
  );

  const start = process.hrtime.bigint();
  const result = await cassandraClient.execute(query, params, { prepare: true, consistency });
  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;

  const serie = result.rows.map((row) => ({
    date: row.date.toString(),
    prix: row.prix,
    enqueteur_id: row.enqueteur_id,
    saisi_at: row.saisi_at
  }));

  res.json({
    requete: 'Q1',
    produit_id,
    marche_id,
    latency_ms: Number(latencyMs.toFixed(2)),
    count: serie.length,
    serie
  });
});

// GET /api/v1/releves/par-date — Q2 : Prix d'un produit sur tous les marchés à une date
router.get('/par-date', async (req, res) => {
  const { produit_id, date } = req.query;
  if (!produit_id || !date) {
    return res.status(400).json({ error: 'Paramètres requis : produit_id, date' });
  }

  const consistency = resolveConsistency(
    req.headers['x-consistency-level'] || req.query.consistency || 'QUORUM'
  );

  const start = process.hrtime.bigint();
  const result = await cassandraClient.execute(
    'SELECT produit_id, date, marche_id, prix, enqueteur_id, saisi_at FROM releves_par_date WHERE produit_id = ? AND date = ?',
    [produit_id, cassandra.types.LocalDate.fromString(date)],
    { prepare: true, consistency }
  );
  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;

  const releves = result.rows.map((row) => ({
    marche_id: row.marche_id,
    prix: row.prix,
    enqueteur_id: row.enqueteur_id,
    saisi_at: row.saisi_at
  }));

  res.json({
    requete: 'Q2',
    produit_id,
    date,
    latency_ms: Number(latencyMs.toFixed(2)),
    count: releves.length,
    releves
  });
});

// GET /api/v1/releves/moins-cher — Q3 : Marché le moins cher pour un produit à une date
router.get('/moins-cher', async (req, res) => {
  const { produit_id, date } = req.query;
  if (!produit_id || !date) {
    return res.status(400).json({ error: 'Paramètres requis : produit_id, date' });
  }

  const consistency = resolveConsistency(
    req.headers['x-consistency-level'] || req.query.consistency || 'QUORUM'
  );

  const start = process.hrtime.bigint();
  const result = await cassandraClient.execute(
    'SELECT marche_id, prix, enqueteur_id FROM releves_par_date WHERE produit_id = ? AND date = ?',
    [produit_id, cassandra.types.LocalDate.fromString(date)],
    { prepare: true, consistency }
  );
  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;

  if (result.rows.length === 0) {
    return res.status(404).json({
      requete: 'Q3',
      message: 'Aucun relevé trouvé pour ce produit à cette date',
      produit_id,
      date
    });
  }

  let meilleur = result.rows[0];
  for (const row of result.rows) {
    if (row.prix < meilleur.prix) {
      meilleur = row;
    }
  }

  const db = getMongoDb();
  const marcheInfo = await db.collection('marches').findOne({ _id: meilleur.marche_id });

  res.json({
    requete: 'Q3',
    produit_id,
    date,
    latency_ms: Number(latencyMs.toFixed(2)),
    marche_moins_cher: {
      marche_id: meilleur.marche_id,
      nom: marcheInfo ? marcheInfo.nom : meilleur.marche_id,
      region: marcheInfo ? marcheInfo.region : null,
      ville: marcheInfo ? marcheInfo.ville : null,
      prix: meilleur.prix
    },
    nb_marches_compares: result.rows.length
  });
});

// GET /api/v1/releves/manquants — Q4 : Couples (produit, marché) sans relevé pour une date
router.get('/manquants', async (req, res) => {
  const { date } = req.query;
  if (!date) {
    return res.status(400).json({ error: 'Paramètre requis : date (YYYY-MM-DD)' });
  }

  const db = getMongoDb();
  const [produits, marches] = await Promise.all([
    db.collection('produits').find({}, { projection: { _id: 1, nom: 1 } }).toArray(),
    db.collection('marches').find({ actif: true }, { projection: { _id: 1, nom: 1 } }).toArray()
  ]);

  const localDate = cassandra.types.LocalDate.fromString(date);
  const existants = new Set();

  // Interrogation par clé de partition (produit_id, date) pour chaque produit du référentiel
  await Promise.all(
    produits.map(async (prod) => {
      const resCass = await cassandraClient.execute(
        'SELECT marche_id FROM releves_par_date WHERE produit_id = ? AND date = ?',
        [prod._id, localDate],
        { prepare: true, consistency: cassandra.types.consistencies.one }
      );
      for (const row of resCass.rows) {
        existants.add(`${prod._id}::${row.marche_id}`);
      }
    })
  );

  const manquants = [];
  for (const prod of produits) {
    for (const mrc of marches) {
      if (!existants.has(`${prod._id}::${mrc._id}`)) {
        manquants.push({
          produit_id: prod._id,
          produit_nom: prod.nom,
          marche_id: mrc._id,
          marche_nom: mrc.nom
        });
      }
    }
  }

  res.json({
    requete: 'Q4',
    date,
    total_attendu: produits.length * marches.length,
    total_recu: existants.size,
    total_manquant: manquants.length,
    manquants: manquants.slice(0, 500)
  });
});

module.exports = router;
