require('dotenv').config({ path: '../../.env' });
const app = require('./app');
const { initSchemas, closeConnections } = require('./config/db');
const { lancerJobPeriodique } = require('./services/previsionService');

const PORT = Number.parseInt(process.env.PORT || '3000', 10);

async function startWithRetry(maxRetries = 15, delayMs = 4000) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[Init] Connexion aux bases NoSQL (tentative ${attempt}/${maxRetries})...`);
      await initSchemas();
      console.log('[Init] Cassandra (RF=3) et MongoDB initialisés avec succès.');
      break;
    } catch (err) {
      console.warn(`[Init] Bases pas encore prêtes : ${err.message}`);
      if (attempt === maxRetries) {
        console.error('[Init] Échec de connexion après plusieurs tentatives.');
        process.exit(1);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const stopPrevisionJob = lancerJobPeriodique();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[API] Serveur ObservatoirePrix v2.0 prêt sur http://localhost:${PORT}`);
  });

  process.on('SIGTERM', async () => {
    stopPrevisionJob();
    server.close();
    await closeConnections();
    process.exit(0);
  });
}

startWithRetry();
