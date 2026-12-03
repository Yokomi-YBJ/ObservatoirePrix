require('dotenv').config();
const dns = require('node:dns').promises;
const cassandra = require('cassandra-driver');

const API_URL = process.env.API_URL || 'http://localhost:3000';

async function resolveCassandra() {
  let contactPoints = (process.env.CASSANDRA_CONTACT_POINTS || '127.0.0.1')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    await dns.lookup(contactPoints[0]);
  } catch {
    contactPoints = ['127.0.0.1'];
  }
  const client = new cassandra.Client({
    contactPoints,
    localDataCenter: process.env.CASSANDRA_LOCAL_DC || 'dc1',
    keyspace: process.env.CASSANDRA_KEYSPACE || 'observatoire',
    authProvider: new cassandra.auth.PlainTextAuthProvider(
      process.env.CASSANDRA_USER || 'cassandra',
      process.env.CASSANDRA_PASSWORD || 'cassandra'
    )
  });
  await client.connect();
  return client;
}

describe('P24 ObservatoirePrix — Tests d’intégration API & Bases NoSQL', () => {
  let cassandraClient;

  beforeAll(async () => {
    cassandraClient = await resolveCassandra();
  });

  afterAll(async () => {
    if (cassandraClient) {
      await cassandraClient.shutdown();
    }
  });

  test('Health & OpenAPI /api/v1/docs répondent correctement', async () => {
    const [hRes, dRes] = await Promise.all([
      fetch(`${API_URL}/api/v1/health`),
      fetch(`${API_URL}/api/v1/docs`)
    ]);
    expect(hRes.status).toBe(200);
    expect(dRes.status).toBe(200);
    const docs = await dRes.json();
    expect(docs.openapi).toBe('3.0.3');
    expect(docs.paths['/api/v1/releves']).toBeDefined();
  });

  test('Référentiel MongoDB contient 60 marchés, 80 produits et les enquêteurs', async () => {
    const [mRes, pRes, eRes] = await Promise.all([
      fetch(`${API_URL}/api/v1/marches`),
      fetch(`${API_URL}/api/v1/produits`),
      fetch(`${API_URL}/api/v1/enqueteurs`)
    ]);
    const [mJson, pJson, eJson] = await Promise.all([mRes.json(), pRes.json(), eRes.json()]);
    expect(mJson.count).toBeGreaterThanOrEqual(60);
    expect(pJson.count).toBeGreaterThanOrEqual(80);
    expect(eJson.count).toBeGreaterThanOrEqual(1);
  });

  test('EF-04 : rejette un produit ou marché inexistant dans MongoDB (404)', async () => {
    const res = await fetch(`${API_URL}/api/v1/releves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        produit_id: 'PRD-INCONNU',
        marche_id: 'MRC-001',
        date: '2026-12-28',
        prix: 15000,
        enqueteur_id: 'ENQ-001'
      })
    });
    expect(res.status).toBe(404);
  });

  test('EF-02 / EF-03 / EF-05 : écriture duale LOGGED BATCH et upsert idempotent sans doublon', async () => {
    const testDate = '2026-12-28';
    const localDate = cassandra.types.LocalDate.fromString(testDate);

    // Premier POST
    const r1 = await fetch(`${API_URL}/api/v1/releves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        produit_id: 'PRD-005',
        marche_id: 'MRC-005',
        date: testDate,
        prix: 21000,
        enqueteur_id: 'ENQ-002'
      })
    });
    expect(r1.status).toBe(201);
    const j1 = await r1.json();
    expect(j1.releve.enqueteur_id).toBe('ENQ-002');
    expect(j1.releve.saisi_at).toBeDefined();

    // Second POST sur la même clé (mise à jour du prix)
    const r2 = await fetch(`${API_URL}/api/v1/releves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        produit_id: 'PRD-005',
        marche_id: 'MRC-005',
        date: testDate,
        prix: 22500,
        enqueteur_id: 'ENQ-002'
      })
    });
    expect(r2.status).toBe(201);

    const [resMarche, resDate] = await Promise.all([
      cassandraClient.execute(
        'SELECT prix, enqueteur_id FROM releves_par_marche WHERE produit_id = ? AND marche_id = ? AND date = ?',
        ['PRD-005', 'MRC-005', localDate],
        { prepare: true, consistency: cassandra.types.consistencies.quorum }
      ),
      cassandraClient.execute(
        'SELECT prix, enqueteur_id FROM releves_par_date WHERE produit_id = ? AND date = ? AND marche_id = ?',
        ['PRD-005', localDate, 'MRC-005'],
        { prepare: true, consistency: cassandra.types.consistencies.quorum }
      )
    ]);

    expect(resMarche.rows.length).toBe(1);
    expect(resDate.rows.length).toBe(1);
    expect(resMarche.rows[0].prix).toBe(22500);
    expect(resDate.rows[0].prix).toBe(22500);
  });

  test('E5 : concurrence — 2 POST simultanés créent exactement 1 seul enregistrement', async () => {
    const testDate = '2026-12-28';
    const localDate = cassandra.types.LocalDate.fromString(testDate);
    const payload = {
      produit_id: 'PRD-006',
      marche_id: 'MRC-006',
      date: testDate,
      prix: 24900,
      enqueteur_id: 'ENQ-003'
    };

    const [r1, r2] = await Promise.all([
      fetch(`${API_URL}/api/v1/releves`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }),
      fetch(`${API_URL}/api/v1/releves`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);

    const [resMarche, resDate] = await Promise.all([
      cassandraClient.execute(
        'SELECT count(*) AS cnt FROM releves_par_marche WHERE produit_id = ? AND marche_id = ? AND date = ?',
        ['PRD-006', 'MRC-006', localDate],
        { prepare: true, consistency: cassandra.types.consistencies.quorum }
      ),
      cassandraClient.execute(
        'SELECT count(*) AS cnt FROM releves_par_date WHERE produit_id = ? AND date = ? AND marche_id = ?',
        ['PRD-006', localDate, 'MRC-006'],
        { prepare: true, consistency: cassandra.types.consistencies.quorum }
      )
    ]);

    expect(Number(resMarche.rows[0].cnt.toString())).toBe(1);
    expect(Number(resDate.rows[0].cnt.toString())).toBe(1);
  });

  test('Q1 : évolution temporelle d’un produit sur un marché (~260 semaines, p95 < 200 ms)', async () => {
    // Warmup (préparation statement & cache Cassandra)
    await fetch(`${API_URL}/api/v1/releves/evolution?produit_id=PRD-001&marche_id=MRC-001`);

    const latencies = [];
    let lastJson = null;
    for (let i = 0; i < 20; i++) {
      const res = await fetch(
        `${API_URL}/api/v1/releves/evolution?produit_id=PRD-001&marche_id=MRC-001`
      );
      expect(res.status).toBe(200);
      lastJson = await res.json();
      latencies.push(lastJson.latency_ms);
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(0.95 * latencies.length) - 1];

    expect(lastJson.requete).toBe('Q1');
    expect(lastJson.count).toBeGreaterThanOrEqual(260);
    expect(p95).toBeLessThan(200);
  });

  test('Q2 & Q3 : comparaison des 60 marchés à une date et marché le moins cher cohérent (p95 < 200 ms)', async () => {
    // Warmup
    await fetch(`${API_URL}/api/v1/releves/par-date?produit_id=PRD-001&date=2026-10-05`);

    const latencies = [];
    let lastQ2 = null;
    for (let i = 0; i < 10; i++) {
      const q2Res = await fetch(
        `${API_URL}/api/v1/releves/par-date?produit_id=PRD-001&date=2026-10-05`
      );
      expect(q2Res.status).toBe(200);
      lastQ2 = await q2Res.json();
      latencies.push(lastQ2.latency_ms);
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(0.95 * latencies.length) - 1];

    const q3Res = await fetch(
      `${API_URL}/api/v1/releves/moins-cher?produit_id=PRD-001&date=2026-10-05`
    );
    expect(q3Res.status).toBe(200);
    const q3Json = await q3Res.json();

    expect(lastQ2.count).toBe(60);
    expect(p95).toBeLessThan(200);
    const minPrix = Math.min(...lastQ2.releves.map((r) => r.prix));
    expect(q3Json.marche_moins_cher.prix).toBe(minPrix);
  });

  test('Q4 : détection des relevés manquants pour une date du seed (complétude 100 %)', async () => {
    const res = await fetch(`${API_URL}/api/v1/releves/manquants?date=2026-10-05`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.requete).toBe('Q4');
    expect(json.total_attendu).toBe(4800);
    expect(json.total_recu).toBe(4800);
    expect(json.total_manquant).toBe(0);
  });

  test('Q5 & E6 : génération et consultation du rapport mensuel (4 traitements analytiques)', async () => {
    const postRes = await fetch(`${API_URL}/api/v1/rapports/mensuel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ annee: 2026, mois: 10 })
    });
    expect(postRes.status).toBe(201);
    const postJson = await postRes.json();
    const r = postJson.rapport;

    expect(r.indice_global).toBeGreaterThan(0);
    expect(r.variations.length).toBeGreaterThan(0);
    expect(r.ecarts_marches.length).toBeGreaterThan(0);
    expect(r.top_marches_chers.length).toBe(10);

    const getRes = await fetch(`${API_URL}/api/v1/rapports/2026/10`);
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.rapport.indice_global).toBe(r.indice_global);
  });
});
