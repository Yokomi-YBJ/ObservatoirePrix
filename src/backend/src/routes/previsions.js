const express = require('express');
const { getMongoDb } = require('../config/db');
const {
  obtenirPrevisionAvecHistorique,
  evaluerPrevision,
  recalculerBatch,
  getPrevisionsStatus,
  formatPrevisionCsv
} = require('../services/previsionService');

const router = express.Router();

// GET /api/v1/previsions/status — État des derniers calculs (monitoring)
router.get('/status', async (req, res) => {
  const status = await getPrevisionsStatus();
  res.json(status);
});

// POST /api/v1/previsions/recalcul — Forcer le recalcul (couple, produit, marché ou "all")
router.post('/recalcul', async (req, res) => {
  const {
    produit_id,
    marche_id,
    all,
    only_stale: onlyStale,
    stale_days: staleDays
  } = req.body || {};

  if (!produit_id && !marche_id && all !== true) {
    return res.status(400).json({
      error: 'Précisez produit_id, marche_id, ou { "all": true } (ou "all" comme valeur)'
    });
  }

  const resultat = await recalculerBatch({
    produit_id,
    marche_id,
    all,
    onlyStale: Boolean(onlyStale),
    staleDays
  });

  res.status(200).json({
    status: 'ok',
    ...resultat
  });
});

// GET /api/v1/previsions/:produit_id/:marche_id/evaluation — Backtesting (Réel vs Prévision / marge d'erreur)
router.get('/:produit_id/:marche_id/evaluation', async (req, res) => {
  const { produit_id, marche_id } = req.params;
  const { horizon, fenetre, saisonnalite } = req.query;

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

  try {
    const data = await evaluerPrevision(produit_id, marche_id, {
      horizon: horizon ? Number.parseInt(horizon, 10) : 12,
      windowSize: fenetre ? Number.parseInt(fenetre, 10) : undefined,
      seasonality: saisonnalite === 'false' || saisonnalite === '0' ? false : true
    });
    res.json(data);
  } catch (err) {
    if (err.code === 'HISTORIQUE_INSUFFISANT') {
      return res.status(422).json({
        error: err.message,
        code: err.code,
        produit_id,
        marche_id,
        points_disponibles: err.points_disponibles,
        minimum_requis: err.minimum_requis
      });
    }
    throw err;
  }
});

// GET /api/v1/previsions/:produit_id/:marche_id — Historique + prévisions (+ export CSV optionnel)
router.get('/:produit_id/:marche_id', async (req, res) => {
  const { produit_id, marche_id } = req.params;
  const { horizon, force, format } = req.query;

  // Vérification de l'existence dans le référentiel MongoDB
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

  try {
    const data = await obtenirPrevisionAvecHistorique(produit_id, marche_id, {
      horizon,
      force: force === 'true' || force === '1'
    });

    if (String(format || '').toLowerCase() === 'csv') {
      const csv = formatPrevisionCsv(produit_id, marche_id, data.serie);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="prevision_${produit_id}_${marche_id}.csv"`
      );
      return res.send(csv);
    }

    res.json(data);
  } catch (err) {
    if (err.code === 'HISTORIQUE_INSUFFISANT') {
      return res.status(422).json({
        error: err.message,
        code: err.code,
        produit_id,
        marche_id,
        points_disponibles: err.points_disponibles,
        minimum_requis: err.minimum_requis
      });
    }
    throw err;
  }
});

module.exports = router;
