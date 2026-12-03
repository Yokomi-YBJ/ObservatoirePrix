require('dotenv').config();
const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const cassandra = require('cassandra-driver');

const API_URL = process.env.API_URL || 'http://localhost:3000';

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.ceil((p / 100) * sortedArr.length) - 1;
  return Number(sortedArr[Math.max(0, Math.min(idx, sortedArr.length - 1))].toFixed(2));
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min_ms: Number(sorted[0].toFixed(2)),
    avg_ms: Number((sum / sorted.length).toFixed(2)),
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    max_ms: Number(sorted[sorted.length - 1].toFixed(2))
  };
}

async function resolveCassandraContactPoints() {
  let contactPoints = (process.env.CASSANDRA_CONTACT_POINTS || '127.0.0.1')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    await dns.lookup(contactPoints[0]);
  } catch {
    contactPoints = ['127.0.0.1'];
  }
  return contactPoints;
}

async function measureApiEndpoint(url, iterations = 30) {
  // Warmup
  await fetch(url);
  const latencies = [];
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} sur ${url}`);
    }
    await res.json();
    latencies.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  return stats(latencies);
}

async function main() {
  const saveResults = process.argv.includes('--save');
  const contactPoints = await resolveCassandraContactPoints();

  const client = new cassandra.Client({
    contactPoints,
    localDataCenter: process.env.CASSANDRA_LOCAL_DC || 'dc1',
    keyspace: process.env.CASSANDRA_KEYSPACE || 'observatoire',
    authProvider: new cassandra.auth.PlainTextAuthProvider(
      process.env.CASSANDRA_USER || 'cassandra',
      process.env.CASSANDRA_PASSWORD || 'cassandra'
    ),
    socketOptions: { connectTimeout: 10000, readTimeout: 20000 }
  });

  await client.connect();
  console.log('=== ObservatoirePrix — Benchmark & Expériences NoSQL ===\n');

  // 1. Latences Q1 et Q2 via API REST (objectif p95 < 200 ms)
  console.log('1. Mesure des latences Q1 et Q2 (30 requêtes chacune)...');
  const q1Stats = await measureApiEndpoint(
    `${API_URL}/api/v1/releves/evolution?produit_id=PRD-001&marche_id=MRC-001`,
    30
  );
  const q2Stats = await measureApiEndpoint(
    `${API_URL}/api/v1/releves/par-date?produit_id=PRD-001&date=2026-10-05`,
    30
  );
  console.log('   Q1 (releves_par_marche) :', q1Stats);
  console.log('   Q2 (releves_par_date)   :', q2Stats);

  // 2. Coût du LOGGED BATCH vs écriture simple (E3)
  console.log('\n2. Mesure du coût LOGGED BATCH (2 tables) vs écriture simple (25 itérations)...');
  const testDate = cassandra.types.LocalDate.fromString('2026-12-28');
  const now = new Date();
  const sqlMarche =
    'INSERT INTO releves_par_marche (produit_id, marche_id, date, prix, enqueteur_id, saisi_at) VALUES (?, ?, ?, ?, ?, ?)';
  const sqlDate =
    'INSERT INTO releves_par_date (produit_id, date, marche_id, prix, enqueteur_id, saisi_at) VALUES (?, ?, ?, ?, ?, ?)';

  const simpleLatencies = [];
  const batchLatencies = [];

  for (let i = 0; i < 25; i++) {
    const marcheId = `MRC-${String((i % 10) + 1).padStart(3, '0')}`;
    const startSimple = process.hrtime.bigint();
    await client.execute(
      sqlMarche,
      ['PRD-001', marcheId, testDate, 25000 + i * 50, 'ENQ-001', now],
      { prepare: true, consistency: cassandra.types.consistencies.quorum }
    );
    simpleLatencies.push(Number(process.hrtime.bigint() - startSimple) / 1e6);

    const startBatch = process.hrtime.bigint();
    await client.batch(
      [
        {
          query: sqlMarche,
          params: ['PRD-002', marcheId, testDate, 26000 + i * 50, 'ENQ-001', now]
        },
        {
          query: sqlDate,
          params: ['PRD-002', testDate, marcheId, 26000 + i * 50, 'ENQ-001', now]
        }
      ],
      { prepare: true, logged: true, consistency: cassandra.types.consistencies.quorum }
    );
    batchLatencies.push(Number(process.hrtime.bigint() - startBatch) / 1e6);
  }

  const simpleStats = stats(simpleLatencies);
  const batchStats = stats(batchLatencies);
  const batchOverheadPct = Number(
    (((batchStats.avg_ms - simpleStats.avg_ms) / simpleStats.avg_ms) * 100).toFixed(1)
  );
  console.log('   Écriture simple (1 table)     :', simpleStats);
  console.log('   LOGGED BATCH (2 tables)       :', batchStats);
  console.log(`   Surcoût moyen LOGGED BATCH    : +${batchOverheadPct}%`);

  // 3. Concurrence & upsert idempotent (E5)
  console.log('\n3. Test de concurrence (2 POST simultanés même clé naturelle)...');
  const concPayload = {
    produit_id: 'PRD-001',
    marche_id: 'MRC-001',
    date: '2026-12-28',
    prix: 27750,
    enqueteur_id: 'ENQ-001'
  };
  const [c1, c2] = await Promise.all([
    fetch(`${API_URL}/api/v1/releves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(concPayload)
    }),
    fetch(`${API_URL}/api/v1/releves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(concPayload)
    })
  ]);
  const [j1, j2] = await Promise.all([c1.json(), c2.json()]);

  const checkMarche = await client.execute(
    'SELECT count(*) AS cnt FROM releves_par_marche WHERE produit_id = ? AND marche_id = ? AND date = ?',
    ['PRD-001', 'MRC-001', testDate],
    { prepare: true, consistency: cassandra.types.consistencies.quorum }
  );
  const checkDate = await client.execute(
    'SELECT count(*) AS cnt FROM releves_par_date WHERE produit_id = ? AND date = ? AND marche_id = ?',
    ['PRD-001', testDate, 'MRC-001'],
    { prepare: true, consistency: cassandra.types.consistencies.quorum }
  );
  const countMarche = Number(checkMarche.rows[0].cnt.toString());
  const countDate = Number(checkDate.rows[0].cnt.toString());
  console.log(`   POST #1: ${c1.status} (${j1.latency_ms} ms) | POST #2: ${c2.status} (${j2.latency_ms} ms)`);
  console.log(`   Lignes finales -> releves_par_marche: ${countMarche}, releves_par_date: ${countDate}`);

  // 4. Profiling / TRACING Cassandra avant/après (E8 : non-préparée vs préparée)
  console.log('\n4. Profiling / TRACING Cassandra (avant = non préparée, après = préparée)...');
  const q1Sql =
    'SELECT produit_id, marche_id, date, prix FROM releves_par_marche WHERE produit_id = ? AND marche_id = ?';
  const q2Sql =
    'SELECT produit_id, date, marche_id, prix FROM releves_par_date WHERE produit_id = ? AND date = ?';

  const tQ1Before = await client.execute(q1Sql, ['PRD-003', 'MRC-003'], {
    prepare: false,
    traceQuery: true,
    consistency: cassandra.types.consistencies.quorum
  });
  const tQ1After = await client.execute(q1Sql, ['PRD-003', 'MRC-003'], {
    prepare: true,
    traceQuery: true,
    consistency: cassandra.types.consistencies.quorum
  });

  const tQ2Before = await client.execute(
    q2Sql,
    ['PRD-003', cassandra.types.LocalDate.fromString('2026-10-05')],
    {
      prepare: false,
      traceQuery: true,
      consistency: cassandra.types.consistencies.quorum
    }
  );
  const tQ2After = await client.execute(
    q2Sql,
    ['PRD-003', cassandra.types.LocalDate.fromString('2026-10-05')],
    {
      prepare: true,
      traceQuery: true,
      consistency: cassandra.types.consistencies.quorum
    }
  );

  // Attendre brièvement que les traces soient flushées dans system_traces
  await new Promise((r) => setTimeout(r, 800));

  async function readTrace(traceId) {
    if (!traceId) return null;
    try {
      const trace = await client.metadata.getTrace(traceId);
      return {
        trace_id: traceId.toString(),
        coordinator: trace.coordinator?.toString(),
        duration_us: trace.duration,
        duration_ms: trace.duration ? Number((trace.duration / 1000).toFixed(2)) : null,
        events_count: trace.events?.length || 0
      };
    } catch {
      return { trace_id: traceId.toString(), duration_ms: null, events_count: 0 };
    }
  }

  const tracing = {
    q1_avant_prepare: await readTrace(tQ1Before.info.traceId),
    q1_apres_prepare: await readTrace(tQ1After.info.traceId),
    q2_avant_prepare: await readTrace(tQ2Before.info.traceId),
    q2_apres_prepare: await readTrace(tQ2After.info.traceId)
  };
  console.log('   Traces Cassandra (E8) :', tracing);

  const summary = {
    timestamp: new Date().toISOString(),
    q1_latency: q1Stats,
    q2_latency: q2Stats,
    batch_vs_simple: {
      simple: simpleStats,
      logged_batch: batchStats,
      overhead_pct: batchOverheadPct
    },
    concurrence_e5: {
      status_1: c1.status,
      status_2: c2.status,
      count_releves_par_marche: countMarche,
      count_releves_par_date: countDate,
      idempotent_ok: countMarche === 1 && countDate === 1
    },
    tracing_e8: tracing
  };

  if (saveResults) {
    const outPath = path.resolve(__dirname, '../docs/rapport/bench-results.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
    console.log(`\nRésultats sauvegardés dans ${outPath}`);
  }

  await client.shutdown();
}

main().catch((err) => {
  console.error('[Bench Error]', err);
  process.exit(1);
});
