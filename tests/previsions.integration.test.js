require('dotenv').config();

const API_URL = process.env.API_URL || 'http://localhost:3000';

describe('ObservatoirePrix v2 — Tests d’intégration Prévisions', () => {
  test('OpenAPI /api/v1/docs expose les endpoints de prévision v2', async () => {
    const res = await fetch(`${API_URL}/api/v1/docs`);
    expect(res.status).toBe(200);
    const docs = await res.json();
    expect(docs.info.version).toBe('2.0.0');
    expect(docs.paths['/api/v1/previsions/status']).toBeDefined();
    expect(docs.paths['/api/v1/previsions/recalcul']).toBeDefined();
    expect(docs.paths['/api/v1/previsions/{produit_id}/{marche_id}']).toBeDefined();
  });

  test('GET /api/v1/previsions/:produit_id/:marche_id retourne historique + 104 points', async () => {
    const res = await fetch(`${API_URL}/api/v1/previsions/PRD-001/MRC-001`);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.produit_id).toBe('PRD-001');
    expect(json.marche_id).toBe('MRC-001');
    expect(json.horizon_semaines).toBe(104);
    expect(json.serie).toHaveLength(104);
    expect(json.historique.length).toBeGreaterThanOrEqual(52);
    expect(json.points_historique_utilises).toBeGreaterThanOrEqual(52);
    expect(json.date_calcul).toBeDefined();
    expect(json.metadonnees).toBeDefined();
    expect(typeof json.metadonnees.pente).toBe('number');
    expect(typeof json.metadonnees.r2).toBe('number');
    expect(json.latency_ms).toBeLessThan(500);
  });

  test('GET /api/v1/previsions/:produit_id/:marche_id?format=csv exporte un CSV valide', async () => {
    const res = await fetch(`${API_URL}/api/v1/previsions/PRD-001/MRC-001?horizon=12&format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const text = await res.text();
    const lines = text.trim().split('\n');
    expect(lines[0]).toBe(
      'produit_id,marche_id,semaine,date,prix_estime,intervalle_bas,intervalle_haut'
    );
    expect(lines).toHaveLength(13);
  });

  test('POST /api/v1/previsions/recalcul force le recalcul d’un couple', async () => {
    const res = await fetch(`${API_URL}/api/v1/previsions/recalcul`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ produit_id: 'PRD-001', marche_id: 'MRC-001' })
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('ok');
    expect(json.total_cibles).toBe(1);
    expect(json.recalcules).toBe(1);
  });

  test('GET /api/v1/previsions/status retourne les métriques de monitoring', async () => {
    const res = await fetch(`${API_URL}/api/v1/previsions/status`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.total_previsions).toBeGreaterThanOrEqual(1);
    expect(json.horizon_defaut_semaines).toBe(104);
    expect(json.derniere_date_calcul).toBeDefined();
    expect(json.recalcul_asynchrone).toBeDefined();
  });

  test('POST /api/v1/releves déclenche le recalcul asynchrone de la prévision', async () => {
    const res = await fetch(`${API_URL}/api/v1/releves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        produit_id: 'PRD-001',
        marche_id: 'MRC-001',
        date: '2026-10-05',
        prix: 26500,
        enqueteur_id: 'ENQ-001'
      })
    });
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(typeof json.prevision_recalcul_planifie).toBe('boolean');
  });
});
