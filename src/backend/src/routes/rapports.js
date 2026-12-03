const express = require('express');
const { cassandra, cassandraClient, getMongoDb } = require('../config/db');

const router = express.Router();

function getDatesOfMonth(annee, mois) {
  const dates = [];
  const daysInMonth = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
  for (let d = 1; d <= daysInMonth; d++) {
    const mm = String(mois).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    dates.push(`${annee}-${mm}-${dd}`);
  }
  return dates;
}

// POST /api/v1/rapports/mensuel — Q5 + E6 (4 pipelines analytiques MongoDB)
router.post('/mensuel', async (req, res) => {
  const annee = Number.parseInt(req.body.annee, 10);
  const mois = Number.parseInt(req.body.mois, 10);

  if (!Number.isInteger(annee) || !Number.isInteger(mois) || mois < 1 || mois > 12) {
    return res.status(400).json({ error: 'Paramètres requis : annee (ex: 2026), mois (1..12)' });
  }

  const db = getMongoDb();
  const [produits, marches] = await Promise.all([
    db.collection('produits').find({}).toArray(),
    db.collection('marches').find({}).toArray()
  ]);

  const prodMap = Object.fromEntries(produits.map((p) => [p._id, p.nom]));
  const marcheMap = Object.fromEntries(marches.map((m) => [m._id, m]));

  const datesMois = getDatesOfMonth(annee, mois);
  const relevesMois = [];

  // Lecture des partitions (produit_id, date) sur le mois demandé
  for (const prod of produits) {
    const batches = await Promise.all(
      datesMois.map((d) =>
        cassandraClient.execute(
          'SELECT produit_id, date, marche_id, prix FROM releves_par_date WHERE produit_id = ? AND date = ?',
          [prod._id, cassandra.types.LocalDate.fromString(d)],
          { prepare: true, consistency: cassandra.types.consistencies.one }
        )
      )
    );
    for (const r of batches) {
      for (const row of r.rows) {
        relevesMois.push({
          batch_id: `${annee}-${mois}`,
          produit_id: row.produit_id,
          marche_id: row.marche_id,
          date: row.date.toString(),
          prix: row.prix
        });
      }
    }
  }

  if (relevesMois.length === 0) {
    return res.status(404).json({
      error: `Aucun relevé disponible pour ${annee}-${String(mois).padStart(2, '0')}`
    });
  }

  // Injection dans une collection tampon pour exécuter le pipeline d'agrégation MongoDB (E6)
  const tmpCol = db.collection('releves_analytics_tmp');
  const batchId = `${annee}-${mois}`;
  await tmpCol.deleteMany({ batch_id: batchId });
  await tmpCol.insertMany(relevesMois);

  const [aggResult] = await tmpCol
    .aggregate([
      { $match: { batch_id: batchId } },
      {
        $facet: {
          // Traitement 1 : Indice global des prix du mois
          indice: [
            {
              $group: {
                _id: null,
                prix_moyen_global: { $avg: '$prix' },
                total_releves: { $sum: 1 }
              }
            }
          ],
          // Traitement 2 : Variations et amplitude par produit
          variations_produits: [
            {
              $group: {
                _id: '$produit_id',
                prix_moyen: { $avg: '$prix' },
                prix_min: { $min: '$prix' },
                prix_max: { $max: '$prix' }
              }
            },
            {
              $project: {
                produit_id: '$_id',
                prix_moyen: { $round: ['$prix_moyen', 0] },
                prix_min: 1,
                prix_max: 1,
                variation_pct: {
                  $round: [
                    {
                      $multiply: [
                        { $divide: [{ $subtract: ['$prix_max', '$prix_min'] }, '$prix_min'] },
                        100
                      ]
                    },
                    2
                  ]
                }
              }
            },
            { $sort: { variation_pct: -1 } }
          ],
          // Traitement 3 : Écart-type inter-marchés par produit
          ecarts_marches: [
            {
              $group: {
                _id: '$produit_id',
                ecart_type: { $stdDevPop: '$prix' },
                moyenne: { $avg: '$prix' }
              }
            },
            {
              $project: {
                produit_id: '$_id',
                ecart_type: { $round: ['$ecart_type', 2] },
                moyenne: { $round: ['$moyenne', 0] }
              }
            },
            { $sort: { ecart_type: -1 } },
            { $limit: 15 }
          ],
          // Traitement 4 : Top 10 des marchés les plus chers
          top_marches_chers: [
            {
              $group: {
                _id: '$marche_id',
                prix_moyen_panier: { $avg: '$prix' },
                nb_releves: { $sum: 1 }
              }
            },
            {
              $project: {
                marche_id: '$_id',
                prix_moyen_panier: { $round: ['$prix_moyen_panier', 0] },
                nb_releves: 1
              }
            },
            { $sort: { prix_moyen_panier: -1 } },
            { $limit: 10 }
          ]
        }
      }
    ])
    .toArray();

  await tmpCol.deleteMany({ batch_id: batchId });

  const rapportDoc = {
    annee,
    mois,
    indice_global: Math.round(aggResult.indice[0].prix_moyen_global),
    total_releves: aggResult.indice[0].total_releves,
    variations: aggResult.variations_produits.map((v) => ({
      ...v,
      nom: prodMap[v.produit_id] || v.produit_id
    })),
    ecarts_marches: aggResult.ecarts_marches.map((e) => ({
      ...e,
      nom: prodMap[e.produit_id] || e.produit_id
    })),
    top_marches_chers: aggResult.top_marches_chers.map((m) => ({
      ...m,
      nom: marcheMap[m.marche_id]?.nom || m.marche_id,
      region: marcheMap[m.marche_id]?.region || null
    })),
    genere_at: new Date()
  };

  await db
    .collection('rapports_mensuels')
    .updateOne({ annee, mois }, { $set: rapportDoc }, { upsert: true });

  res.status(201).json({ requete: 'Q5', rapport: rapportDoc });
});

// GET /api/v1/rapports/:annee/:mois — Consultation d'un rapport déjà généré
router.get('/:annee/:mois', async (req, res) => {
  const annee = Number.parseInt(req.params.annee, 10);
  const mois = Number.parseInt(req.params.mois, 10);

  const db = getMongoDb();
  const rapport = await db.collection('rapports_mensuels').findOne({ annee, mois });

  if (!rapport) {
    return res.status(404).json({
      error: `Rapport introuvable pour ${annee}-${String(mois).padStart(2, '0')}. Générez-le via POST /api/v1/rapports/mensuel`
    });
  }

  res.json({ requete: 'Q5', rapport });
});

module.exports = router;
