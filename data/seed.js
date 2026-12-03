require('dotenv').config();
const dns = require('node:dns').promises;
const cassandra = require('cassandra-driver');
const { MongoClient } = require('mongodb');

// Graine fixe déterministe (DOM-04 / E7)
const FIXED_SEED = 20260533;
const NB_MARCHES = 60;
const NB_PRODUITS = 80;
const NB_ANNEES = 5;
const SEMAINES_PAR_AN = 52;
const TOTAL_SEMAINES = NB_ANNEES * SEMAINES_PAR_AN; // 260 semaines -> 1 248 000 relevés

// Générateur pseudo-aléatoire déterministe (Mulberry32)
function createRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Résolution automatique hôte Linux vs réseau interne Docker
async function resolveEndpoints() {
  let contactPoints = (process.env.CASSANDRA_CONTACT_POINTS || '127.0.0.1')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let mongoUri =
    process.env.MONGO_URI ||
    'mongodb://admin:observatoire2026@127.0.0.1:27017/observatoire?authSource=admin';

  try {
    await dns.lookup(contactPoints[0]);
  } catch {
    contactPoints = ['127.0.0.1'];
    mongoUri = mongoUri.replace('@mongodb:', '@127.0.0.1:');
  }

  return { contactPoints, mongoUri };
}

function buildReferentiel() {
  const villesGrandNord = [
    { ville: 'Ngaoundéré', region: 'Adamaoua', quartiers: ['Grand Marché', 'Petit Marché', 'Dang', 'Bamyanga', 'Mbidjoro', 'Onaref', 'Sabongari'] },
    { ville: 'Meiganga', region: 'Adamaoua', quartiers: ['Central', 'Bétail', 'Gare'] },
    { ville: 'Banyo', region: 'Adamaoua', quartiers: ['Central', 'Mbanti', 'Kourouk'] },
    { ville: 'Tibati', region: 'Adamaoua', quartiers: ['Central', 'Lac', 'Mengack'] },
    { ville: 'Tignère', region: 'Adamaoua', quartiers: ['Central', 'Galim', 'Kontcha'] },
    { ville: 'Garoua', region: 'Nord', quartiers: ['Grand Marché', 'Petit Marché', 'Djamboutou', 'Poumpoumré', 'Yelwa', 'Roumdé Adjia', 'Pitoa', 'Lagdo'] },
    { ville: 'Guider', region: 'Nord', quartiers: ['Central', 'Mayo-Oulo', 'Figuil', 'Bidzar'] },
    { ville: 'Poli', region: 'Nord', quartiers: ['Central', 'Faro', 'Wangai'] },
    { ville: 'Touboro', region: 'Nord', quartiers: ['Central', 'Madingring', 'Rey-Bouba'] },
    { ville: 'Maroua', region: 'Extrême-Nord', quartiers: ['Abattoir', 'Comice', 'Doualaré', 'Palar', 'Domayo', 'Makabaye', 'Kongola', 'Bogo'] },
    { ville: 'Mokolo', region: 'Extrême-Nord', quartiers: ['Central', 'Tourou', 'Koza', 'Mogodé'] },
    { ville: 'Mora', region: 'Extrême-Nord', quartiers: ['Central', 'Kolofata', 'Tokombéré'] },
    { ville: 'Kousséri', region: 'Extrême-Nord', quartiers: ['Central', 'Madana', 'Logone-Birni', 'Maltam'] },
    { ville: 'Yagoua', region: 'Extrême-Nord', quartiers: ['Central', 'Rizicole', 'Maga', 'Guéré'] },
    { ville: 'Kaélé', region: 'Extrême-Nord', quartiers: ['Central', 'Mindif', 'Moutourwa', 'Guidiguis'] }
  ];

  const marches = [];
  let idxM = 1;
  for (const loc of villesGrandNord) {
    for (const q of loc.quartiers) {
      if (marches.length >= NB_MARCHES) break;
      marches.push({
        _id: `MRC-${String(idxM).padStart(3, '0')}`,
        nom: `Marché ${q.trim()} (${loc.ville})`,
        region: loc.region,
        ville: loc.ville,
        actif: true
      });
      idxM++;
    }
  }

  const baseProduits = [
    ['Mil rouge', 'Céréales', 'Sac 100kg', 24000],
    ['Mil blanc (Sorgho)', 'Céréales', 'Sac 100kg', 25500],
    ['Maïs blanc grain', 'Céréales', 'Sac 100kg', 22000],
    ['Maïs jaune', 'Céréales', 'Sac 100kg', 21500],
    ['Riz local Yagoua', 'Céréales', 'Sac 50kg', 23000],
    ['Riz importé', 'Céréales', 'Sac 50kg', 24500],
    ['Fonio', 'Céréales', 'Kg', 900],
    ['Niébé blanc (Haricot)', 'Légumineuses', 'Sac 100kg', 42000],
    ['Niébé rouge', 'Légumineuses', 'Sac 100kg', 44000],
    ['Arachide décortiquée', 'Oléagineux', 'Sac 100kg', 58000],
    ['Arachide en coque', 'Oléagineux', 'Sac 50kg', 19000],
    ['Sésame blanc', 'Oléagineux', 'Sac 100kg', 65000],
    ['Soja grain', 'Légumineuses', 'Sac 100kg', 34000],
    ['Voandzou (Pois de terre)', 'Légumineuses', 'Coro (2.5kg)', 1600],
    ['Igname blanche', 'Tubercules', 'Tas (5kg)', 2500],
    ['Igname jaune', 'Tubercules', 'Tas (5kg)', 2800],
    ['Manioc frais', 'Tubercules', 'Cuvette (15kg)', 3200],
    ['Cossettes de manioc', 'Tubercules', 'Sac 50kg', 14500],
    ['Farine de manioc (Gari)', 'Tubercules', 'Coro (2.5kg)', 1100],
    ['Patate douce', 'Tubercules', 'Tas (5kg)', 1500],
    ['Pomme de terre', 'Tubercules', 'Filet 25kg', 9500],
    ['Macabo blanc', 'Tubercules', 'Tas (5kg)', 2200],
    ['Taro', 'Tubercules', 'Tas (5kg)', 2000],
    ['Banane plantain mûre', 'Fruits & Plantains', 'Régime moyen', 3500],
    ['Banane plantain verte', 'Fruits & Plantains', 'Régime moyen', 3200],
    ['Banane douce', 'Fruits & Plantains', 'Régime', 1800],
    ['Oignon rouge de Maroua', 'Maraîchage', 'Sac 100kg', 36000],
    ['Oignon blanc', 'Maraîchage', 'Sac 100kg', 38000],
    ['Tomate fraîche', 'Maraîchage', 'Cagette 20kg', 7500],
    ['Piment jaune', 'Maraîchage', 'Coro (1.5kg)', 2400],
    ['Piment rouge sec', 'Maraîchage', 'Coro (1kg)', 2800],
    ['Ail local', 'Maraîchage', 'Kg', 2200],
    ['Gingembre frais', 'Maraîchage', 'Kg', 1200],
    ['Gombo frais', 'Maraîchage', 'Tas (1kg)', 600],
    ['Gombo sec', 'Maraîchage', 'Coro (1kg)', 1500],
    ['Feuilles de baobab (Kouka)', 'Maraîchage', 'Coro (1kg)', 900],
    ['Feuilles de foléré', 'Maraîchage', 'Botte', 300],
    ['Carotte fraîche', 'Maraîchage', 'Tas (2kg)', 1000],
    ['Chou vert', 'Maraîchage', 'Tête', 500],
    ['Poivron vert', 'Maraîchage', 'Tas (1kg)', 900],
    ['Aubergine locale', 'Maraîchage', 'Tas (2kg)', 700],
    ['Concombre', 'Maraîchage', 'Tas (3 pièces)', 500],
    ['Pastèque', 'Fruits & Plantains', 'Pièce', 1200],
    ['Mangue greffée', 'Fruits & Plantains', 'Tas (5 pièces)', 800],
    ['Papaye solo', 'Fruits & Plantains', 'Pièce', 600],
    ['Orange locale', 'Fruits & Plantains', 'Tas (10 pièces)', 500],
    ['Citron vert', 'Fruits & Plantains', 'Tas (15 pièces)', 500],
    ['Ananas', 'Fruits & Plantains', 'Pièce', 700],
    ['Avocat', 'Fruits & Plantains', 'Tas (4 pièces)', 800],
    ['Goyave', 'Fruits & Plantains', 'Tas (8 pièces)', 400],
    ['Viande de bœuf sans os', 'Protéines animales', 'Kg', 3200],
    ['Viande de bœuf avec os', 'Protéines animales', 'Kg', 2600],
    ['Viande de mouton', 'Protéines animales', 'Kg', 3500],
    ['Viande de chèvre', 'Protéines animales', 'Kg', 3400],
    ['Poulet de chair', 'Protéines animales', 'Pièce', 3800],
    ['Poulet bicyclette (local)', 'Protéines animales', 'Pièce', 4500],
    ['Pintade locale', 'Protéines animales', 'Pièce', 4200],
    ['Œufs de poule', 'Protéines animales', 'Alvéole (30)', 2600],
    ['Poisson silure frais', 'Produits halieutiques', 'Kg', 2400],
    ['Poisson carpe fraîche', 'Produits halieutiques', 'Kg', 2200],
    ['Poisson fumé de Lagdo', 'Produits halieutiques', 'Tas (1kg)', 3600],
    ['Capitaine frais', 'Produits halieutiques', 'Kg', 3500],
    ['Maquereau congelé', 'Produits halieutiques', 'Kg', 1900],
    ['Sardine séchée', 'Produits halieutiques', 'Coro (1kg)', 2100],
    ['Huile de coton raffinée', 'Huiles & Condiments', 'Litre', 1350],
    ['Huile d’arachide artisanale', 'Huiles & Condiments', 'Litre', 1600],
    ['Huile de palme rouge', 'Huiles & Condiments', 'Litre', 1200],
    ['Beurre de karité', 'Huiles & Condiments', 'Kg', 2000],
    ['Miel naturel de l’Adamaoua', 'Produits transformés', 'Litre', 3500],
    ['Sucre raffiné local', 'Épicerie', 'Kg', 950],
    ['Sel de cuisine iodé', 'Épicerie', 'Kg', 350],
    ['Farine de blé', 'Céréales', 'Sac 50kg', 25000],
    ['Farine de maïs', 'Céréales', 'Coro (2.5kg)', 950],
    ['Farine de mil', 'Céréales', 'Coro (2.5kg)', 1050],
    ['Soumbala (Nététou)', 'Huiles & Condiments', 'Kg', 2500],
    ['Poivre blanc de Penja', 'Huiles & Condiments', '100g', 1500],
    ['Lait caillé local (Kossam)', 'Produits laitiers', 'Litre', 700],
    ['Fromage peulh (Wagashi)', 'Produits laitiers', 'Pièce (500g)', 1500],
    ['Noix de cola', 'Produits transformés', 'Tas (10 noix)', 600],
    ['Tamarin sec', 'Fruits & Plantains', 'Kg', 900]
  ];

  const produits = baseProduits.slice(0, NB_PRODUITS).map(([nom, categorie, unite, prixBase], i) => ({
    _id: `PRD-${String(i + 1).padStart(3, '0')}`,
    nom,
    categorie,
    unite,
    prixBase
  }));

  const nomsEnqueteurs = [
    ['Amadou Bello', '+237 690 11 22 01'],
    ['Fadimatou Oumarou', '+237 677 22 33 02'],
    ['Hamadou Moussa', '+237 691 33 44 03'],
    ['Aïssatou Bouba', '+237 655 44 55 04'],
    ['Ibrahim Halilou', '+237 692 55 66 05'],
    ['Zainabou Abbo', '+237 678 66 77 06'],
    ['Ousmanou Dalil', '+237 693 77 88 07'],
    ['Mariama Sadjo', '+237 656 88 99 08'],
    ['Souleymanou Baba', '+237 694 99 10 09'],
    ['Hawaou Issa', '+237 679 10 21 10'],
    ['Mahamat Ali', '+237 695 21 32 11'],
    ['Ramatou Yaya', '+237 657 32 43 12'],
    ['Boubakary Sali', '+237 696 43 54 13'],
    ['Nafissatou Modibo', '+237 670 54 65 14'],
    ['Abdoulaye Djibril', '+237 697 65 76 15']
  ];

  const enqueteurs = nomsEnqueteurs.map(([nom, telephone], i) => {
    const startM = (i * 4) % NB_MARCHES;
    const assigned = [];
    for (let k = 0; k < 4; k++) {
      assigned.push(marches[(startM + k) % NB_MARCHES]._id);
    }
    return {
      _id: `ENQ-${String(i + 1).padStart(3, '0')}`,
      nom,
      telephone,
      marches_assignes: assigned
    };
  });

  return { marches, produits, enqueteurs };
}

function buildWeeklyDates() {
  const dates = [];
  const startUtc = Date.UTC(2022, 0, 3);
  for (let w = 0; w < TOTAL_SEMAINES; w++) {
    const dt = new Date(startUtc + w * 7 * 86400000);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const str = `${yyyy}-${mm}-${dd}`;
    dates.push({
      weekIndex: w,
      dateStr: str,
      localDate: cassandra.types.LocalDate.fromString(str),
      month: dt.getUTCMonth() + 1
    });
  }
  return dates;
}

async function withRetry(fn, retries = 5) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
}

async function runPool(tasks, concurrency) {
  let index = 0;
  async function worker() {
    while (index < tasks.length) {
      const current = index++;
      await tasks[current]();
    }
  }
  const workers = Array.from({ length: concurrency }, () => worker());
  await Promise.all(workers);
}

async function main() {
  const startTime = Date.now();
  const rng = createRng(FIXED_SEED);
  const { contactPoints, mongoUri } = await resolveEndpoints();

  console.log(`[Seed] Graine fixe : ${FIXED_SEED}`);
  console.log(
    `[Seed] Cible : ${NB_MARCHES} marchés × ${NB_PRODUITS} produits × ${TOTAL_SEMAINES} semaines = ${NB_MARCHES * NB_PRODUITS * TOTAL_SEMAINES} relevés`
  );

  // 1. Chargement idempotent du référentiel dans MongoDB
  const mongoClient = new MongoClient(mongoUri);
  await mongoClient.connect();
  const db = mongoClient.db('observatoire');

  const { marches, produits, enqueteurs } = buildReferentiel();

  await db.collection('marches').bulkWrite(
    marches.map((m) => ({
      updateOne: { filter: { _id: m._id }, update: { $set: m }, upsert: true }
    }))
  );

  await db.collection('produits').bulkWrite(
    produits.map(({ prixBase, ...p }) => ({
      updateOne: { filter: { _id: p._id }, update: { $set: p }, upsert: true }
    }))
  );

  await db.collection('enqueteurs').bulkWrite(
    enqueteurs.map((e) => ({
      updateOne: { filter: { _id: e._id }, update: { $set: e }, upsert: true }
    }))
  );

  console.log(
    `[Seed] Référentiel MongoDB prêt (${marches.length} marchés, ${produits.length} produits, ${enqueteurs.length} enquêteurs).`
  );

  // 2. Connexion Cassandra & écriture mono-partition parallèle
  const cassandraClient = new cassandra.Client({
    contactPoints,
    localDataCenter: process.env.CASSANDRA_LOCAL_DC || 'dc1',
    keyspace: process.env.CASSANDRA_KEYSPACE || 'observatoire',
    authProvider: new cassandra.auth.PlainTextAuthProvider(
      process.env.CASSANDRA_USER || 'cassandra',
      process.env.CASSANDRA_PASSWORD || 'cassandra'
    ),
    socketOptions: { connectTimeout: 15000, readTimeout: 30000 }
  });
  await cassandraClient.connect();

  const dates = buildWeeklyDates();
  const saisiAt = new Date('2026-11-28T12:00:00.000Z');

  const marcheFactors = marches.map((m) => {
    const baseZone = m.region === 'Extrême-Nord' ? 1.06 : m.region === 'Nord' ? 1.0 : 0.96;
    return baseZone + (rng() - 0.5) * 0.14;
  });

  const insertMarcheSql =
    'INSERT INTO releves_par_marche (produit_id, marche_id, date, prix, enqueteur_id, saisi_at) VALUES (?, ?, ?, ?, ?, ?)';
  const insertDateSql =
    'INSERT INTO releves_par_date (produit_id, date, marche_id, prix, enqueteur_id, saisi_at) VALUES (?, ?, ?, ?, ?, ?)';

  console.log('[Seed] Insertion dans Cassandra (batches mono-partition pour préserver la RAM)...');

  let totalInserted = 0;

  for (let pIdx = 0; pIdx < produits.length; pIdx++) {
    const prod = produits[pIdx];
    const matrix = Array.from({ length: TOTAL_SEMAINES }, () => new Int32Array(NB_MARCHES));

    for (let w = 0; w < TOTAL_SEMAINES; w++) {
      const inflation = 1 + (w / TOTAL_SEMAINES) * 0.18;
      const saison = 1 + 0.12 * Math.sin((2 * Math.PI * dates[w].month) / 12);
      for (let m = 0; m < NB_MARCHES; m++) {
        const alea = 0.94 + rng() * 0.12;
        const brut = prod.prixBase * marcheFactors[m] * inflation * saison * alea;
        matrix[w][m] = Math.max(100, Math.round(brut / 50) * 50);
      }
    }

    // Table 1 : releves_par_date (260 partitions de 60 lignes)
    const dateTasks = dates.map((dInfo, w) => () =>
      withRetry(async () => {
        const batchQueries = [];
        for (let m = 0; m < NB_MARCHES; m++) {
          const enqId = enqueteurs[m % enqueteurs.length]._id;
          batchQueries.push({
            query: insertDateSql,
            params: [prod._id, dInfo.localDate, marches[m]._id, matrix[w][m], enqId, saisiAt]
          });
        }
        await cassandraClient.batch(batchQueries, {
          prepare: true,
          logged: false,
          consistency: cassandra.types.consistencies.localOne
        });
      })
    );

    // Table 2 : releves_par_marche (60 partitions × 5 paquets de 52 semaines)
    const marcheTasks = marches.map((mrc, m) => () =>
      withRetry(async () => {
        const enqId = enqueteurs[m % enqueteurs.length]._id;
        for (let an = 0; an < NB_ANNEES; an++) {
          const batchQueries = [];
          const startW = an * SEMAINES_PAR_AN;
          const endW = startW + SEMAINES_PAR_AN;
          for (let w = startW; w < endW; w++) {
            batchQueries.push({
              query: insertMarcheSql,
              params: [prod._id, mrc._id, dates[w].localDate, matrix[w][m], enqId, saisiAt]
            });
          }
          await cassandraClient.batch(batchQueries, {
            prepare: true,
            logged: false,
            consistency: cassandra.types.consistencies.localOne
          });
        }
      })
    );

    await runPool(dateTasks, 10);
    await runPool(marcheTasks, 8);

    totalInserted += TOTAL_SEMAINES * NB_MARCHES;
    if ((pIdx + 1) % 10 === 0 || pIdx === produits.length - 1) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(
        `[Seed] Produit ${pIdx + 1}/${NB_PRODUITS} — ${totalInserted.toLocaleString('fr-FR')} relevés synchronisés (${elapsed}s)`
      );
    }
  }

  await cassandraClient.shutdown();
  await mongoClient.close();

  const totalSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(
    `[Seed] Terminé avec succès en ${totalSec}s : ${totalInserted.toLocaleString('fr-FR')} relevés dans chacune des 2 tables Cassandra.`
  );
}

main().catch((err) => {
  console.error('[Seed] Erreur fatale :', err);
  process.exit(1);
});
