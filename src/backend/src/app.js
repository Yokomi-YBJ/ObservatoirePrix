const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const cors = require('cors');

const referentielRoutes = require('./routes/referentiel');
const relevesRoutes = require('./routes/releves');
const rapportsRoutes = require('./routes/rapports');
const previsionsRoutes = require('./routes/previsions');

const app = express();

app.use(cors());
app.use(express.json());

// Santé de l'API
app.get('/api/v1/health', (req, res) => {
  res.json({ status: 'ok', service: 'ObservatoirePrix API v2.0' });
});

// Spécification OpenAPI minimale (EF-21 / E9 / v2)
app.get('/api/v1/docs', (req, res) => {
  res.json({
    openapi: '3.0.3',
    info: {
      title: 'P24 — ObservatoirePrix API REST',
      version: '2.0.0',
      description:
        'API REST NoSQL (Cassandra 5.0 + MongoDB 8.0) avec module de prévision évolutive à 104 semaines — IFT533 Université de Ngaoundéré'
    },
    paths: {
      '/api/v1/releves': {
        post: {
          summary: 'Saisie idempotente (BATCH dual Cassandra) + déclenchement asynchrone de prévision'
        }
      },
      '/api/v1/releves/semaines': { get: { summary: 'Liste des semaines de collecte disponibles' } },
      '/api/v1/releves/evolution': { get: { summary: 'Q1 — Évolution prix produit/marché' } },
      '/api/v1/releves/par-date': { get: { summary: 'Q2 — Prix sur tous les marchés à une date' } },
      '/api/v1/releves/moins-cher': { get: { summary: 'Q3 — Marché le moins cher à une date' } },
      '/api/v1/releves/manquants': { get: { summary: 'Q4 — Relevés manquants' } },
      '/api/v1/previsions/status': {
        get: { summary: 'v2 — État des calculs de prévisions et de la file asynchrone' }
      },
      '/api/v1/previsions/recalcul': {
        post: { summary: 'v2 — Forcer le recalcul (couple, produit, marché ou "all")' }
      },
      '/api/v1/previsions/{produit_id}/{marche_id}': {
        get: {
          summary:
            'v2 — Historique + prévisions à 104 semaines (params optionnels : horizon, force, format=csv)'
        }
      },
      '/api/v1/rapports/mensuel': { post: { summary: 'Q5 — Générer rapport mensuel (pipelines E6)' } },
      '/api/v1/rapports/{annee}/{mois}': { get: { summary: 'Consulter un rapport mensuel' } },
      '/api/v1/marches': { get: { summary: 'Lister les marchés' }, post: { summary: 'Ajouter un marché' } },
      '/api/v1/produits': { get: { summary: 'Lister les produits' }, post: { summary: 'Ajouter un produit' } },
      '/api/v1/enqueteurs': { get: { summary: 'Lister les enquêteurs' }, post: { summary: 'Ajouter un enquêteur' } }
    }
  });
});

app.use('/api/v1', referentielRoutes);
app.use('/api/v1/releves', relevesRoutes);
app.use('/api/v1/rapports', rapportsRoutes);
app.use('/api/v1/previsions', previsionsRoutes);

// Service du frontend React compilé (src/frontend/dist ou public/)
const frontendDistCandidates = [
  path.resolve(__dirname, '../../frontend/dist'),
  path.resolve(__dirname, '../public')
];
const frontendDist = frontendDistCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

if (frontendDist) {
  app.use(express.static(frontendDist));
  app.get(/^(?!\/api\/).*/, (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

// Gestionnaire global d'erreurs (Express 5)
app.use((err, req, res, next) => {
  console.error('[API Error]', err);
  res.status(err.status || 500).json({
    error: err.message || 'Erreur interne du serveur'
  });
});

module.exports = app;
