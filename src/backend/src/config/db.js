const cassandra = require('cassandra-driver');
const { MongoClient } = require('mongodb');

const contactPoints = (process.env.CASSANDRA_CONTACT_POINTS || 'cassandra1,cassandra2,cassandra3')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const localDataCenter = process.env.CASSANDRA_LOCAL_DC || 'dc1';
const keyspace = process.env.CASSANDRA_KEYSPACE || 'observatoire';

const authProvider = new cassandra.auth.PlainTextAuthProvider(
  process.env.CASSANDRA_USER || 'cassandra',
  process.env.CASSANDRA_PASSWORD || 'cassandra'
);

// Client initial sans keyspace pour créer l'espace de clés si absent
const bootstrapCassandra = new cassandra.Client({
  contactPoints,
  localDataCenter,
  authProvider,
  socketOptions: { connectTimeout: 10000, readTimeout: 15000 }
});

const cassandraClient = new cassandra.Client({
  contactPoints,
  localDataCenter,
  keyspace,
  authProvider,
  pooling: {
    coreConnectionsPerHost: {
      [cassandra.types.distance.local]: 2,
      [cassandra.types.distance.remote]: 1
    }
  },
  socketOptions: { connectTimeout: 10000, readTimeout: 15000 }
});

const mongoUri =
  process.env.MONGO_URI ||
  'mongodb://admin:observatoire2026@mongodb:27017/observatoire?authSource=admin';

const mongoClient = new MongoClient(mongoUri, {
  maxPoolSize: 20,
  serverSelectionTimeoutMS: 10000
});

let mongoDb = null;

function resolveConsistency(level) {
  const normalized = String(level || 'QUORUM').toUpperCase();
  switch (normalized) {
    case 'ONE':
      return cassandra.types.consistencies.one;
    case 'ALL':
      return cassandra.types.consistencies.all;
    case 'LOCAL_QUORUM':
      return cassandra.types.consistencies.localQuorum;
    case 'QUORUM':
    default:
      return cassandra.types.consistencies.quorum;
  }
}

async function initSchemas() {
  // 1. Keyspace & tables dénormalisées Cassandra (RF=3)
  await bootstrapCassandra.connect();
  await bootstrapCassandra.execute(`
    CREATE KEYSPACE IF NOT EXISTS ${keyspace}
    WITH replication = {'class': 'NetworkTopologyStrategy', '${localDataCenter}': 3}
    AND durable_writes = true
  `);
  await bootstrapCassandra.shutdown();

  await cassandraClient.connect();

  await cassandraClient.execute(`
    CREATE TABLE IF NOT EXISTS releves_par_marche (
      produit_id   text,
      marche_id    text,
      date         date,
      prix         int,
      enqueteur_id text,
      saisi_at     timestamp,
      PRIMARY KEY ((produit_id, marche_id), date)
    ) WITH CLUSTERING ORDER BY (date ASC)
  `);

  await cassandraClient.execute(`
    CREATE TABLE IF NOT EXISTS releves_par_date (
      produit_id   text,
      date         date,
      marche_id    text,
      prix         int,
      enqueteur_id text,
      saisi_at     timestamp,
      PRIMARY KEY ((produit_id, date), marche_id)
    ) WITH CLUSTERING ORDER BY (marche_id ASC)
  `);

  // 2. Connexion & index MongoDB
  await mongoClient.connect();
  mongoDb = mongoClient.db('observatoire');

  await mongoDb.collection('marches').createIndex({ region: 1, actif: 1 });
  await mongoDb.collection('produits').createIndex({ categorie: 1 });
  await mongoDb.collection('rapports_mensuels').createIndex({ annee: 1, mois: 1 }, { unique: true });
  await mongoDb.collection('previsions').createIndex({ produit_id: 1, marche_id: 1 }, { unique: true });
  await mongoDb.collection('previsions').createIndex({ date_calcul: 1 });
}

function getMongoDb() {
  if (!mongoDb) {
    throw new Error('MongoDB non initialisé');
  }
  return mongoDb;
}

async function closeConnections() {
  await Promise.allSettled([cassandraClient.shutdown(), mongoClient.close()]);
}

module.exports = {
  cassandra,
  cassandraClient,
  getMongoDb,
  initSchemas,
  closeConnections,
  resolveConsistency
};
