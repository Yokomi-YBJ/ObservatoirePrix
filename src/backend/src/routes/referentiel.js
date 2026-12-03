const express = require('express');
const { getMongoDb } = require('../config/db');

const router = express.Router();

// GET /api/v1/marches
router.get('/marches', async (req, res) => {
  const db = getMongoDb();
  const filter = {};
  if (req.query.region) filter.region = req.query.region;
  if (req.query.actif !== undefined) filter.actif = req.query.actif === 'true';

  const marches = await db.collection('marches').find(filter).sort({ _id: 1 }).toArray();
  res.json({ count: marches.length, data: marches });
});

// POST /api/v1/marches
router.post('/marches', async (req, res) => {
  const { _id, nom, region, ville, actif = true } = req.body;
  if (!_id || !nom || !region || !ville) {
    return res.status(400).json({ error: 'Champs requis : _id, nom, region, ville' });
  }
  const db = getMongoDb();
  const doc = { _id, nom, region, ville, actif: Boolean(actif) };
  await db.collection('marches').updateOne({ _id }, { $set: doc }, { upsert: true });
  res.status(201).json(doc);
});

// GET /api/v1/produits
router.get('/produits', async (req, res) => {
  const db = getMongoDb();
  const filter = {};
  if (req.query.categorie) filter.categorie = req.query.categorie;

  const produits = await db.collection('produits').find(filter).sort({ _id: 1 }).toArray();
  res.json({ count: produits.length, data: produits });
});

// POST /api/v1/produits
router.post('/produits', async (req, res) => {
  const { _id, nom, categorie, unite } = req.body;
  if (!_id || !nom || !categorie || !unite) {
    return res.status(400).json({ error: 'Champs requis : _id, nom, categorie, unite' });
  }
  const db = getMongoDb();
  const doc = { _id, nom, categorie, unite };
  await db.collection('produits').updateOne({ _id }, { $set: doc }, { upsert: true });
  res.status(201).json(doc);
});

// GET /api/v1/enqueteurs
router.get('/enqueteurs', async (req, res) => {
  const db = getMongoDb();
  const enqueteurs = await db.collection('enqueteurs').find({}).sort({ _id: 1 }).toArray();
  res.json({ count: enqueteurs.length, data: enqueteurs });
});

// POST /api/v1/enqueteurs
router.post('/enqueteurs', async (req, res) => {
  const { _id, nom, telephone, marches_assignes = [] } = req.body;
  if (!_id || !nom || !telephone) {
    return res.status(400).json({ error: 'Champs requis : _id, nom, telephone' });
  }
  const db = getMongoDb();
  const doc = { _id, nom, telephone, marches_assignes };
  await db.collection('enqueteurs').updateOne({ _id }, { $set: doc }, { upsert: true });
  res.status(201).json(doc);
});

module.exports = router;
