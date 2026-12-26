const {
  DEFAULT_HORIZON_SEMAINES,
  getIsoWeekInfo,
  addWeeksIso,
  computeLinearRegression,
  computePrevisionSerie,
  computeBacktest,
  formatPrevisionCsv
} = require('../src/backend/src/services/previsionService');

function generateWeeklySeries(startDate, count, generator) {
  const serie = [];
  for (let i = 0; i < count; i++) {
    serie.push({
      date: addWeeksIso(startDate, i),
      prix: Math.round(generator(i))
    });
  }
  return serie;
}

describe('Module de prévision v2 — Tests unitaires', () => {
  test('getIsoWeekInfo et addWeeksIso calculent correctement les semaines ISO', () => {
    expect(getIsoWeekInfo('2027-01-04').label).toBe('2027-W01');
    expect(addWeeksIso('2026-12-28', 1)).toBe('2027-01-04');
    expect(addWeeksIso('2026-01-05', 52)).toBe('2027-01-04');
  });

  test('computeLinearRegression ajuste exactement une droite sans bruit', () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = [100, 110, 120, 130, 140];
    const reg = computeLinearRegression(xs, ys);
    expect(reg.slope).toBeCloseTo(10, 6);
    expect(reg.intercept).toBeCloseTo(100, 6);
    expect(reg.r2).toBeCloseTo(1, 6);
    expect(reg.residualStdDev).toBeCloseTo(0, 6);
  });

  test('rejette un historique insuffisant (< 12 semaines) avec erreur explicite 422', () => {
    const shortSerie = generateWeeklySeries('2026-01-05', 8, (i) => 1000 + i * 5);
    expect(() => computePrevisionSerie(shortSerie)).toThrow(/Historique insuffisant/i);

    try {
      computePrevisionSerie(shortSerie);
    } catch (err) {
      expect(err.status).toBe(422);
      expect(err.code).toBe('HISTORIQUE_INSUFFISANT');
      expect(err.points_disponibles).toBe(8);
      expect(err.minimum_requis).toBe(12);
    }
  });

  test('produit 104 points par défaut en régression linéaire simple (52 semaines)', () => {
    const serie52 = generateWeeklySeries('2025-12-29', 52, (i) => 1000 + i * 10);
    const result = computePrevisionSerie(serie52);

    expect(result.horizon_semaines).toBe(DEFAULT_HORIZON_SEMAINES);
    expect(result.serie).toHaveLength(104);
    expect(result.points_historique_utilises).toBe(52);
    expect(result.methode).toBe('regression_lineaire_simple');
    expect(result.metadonnees.saisonnalite_active).toBe(false);
    expect(result.metadonnees.pente).toBeCloseTo(10, 2);
    expect(result.metadonnees.tendance).toBe('hausse');
    expect(result.serie[0].prix_estime).toBeGreaterThan(result.metadonnees.dernier_prix_historique);
    expect(result.serie[0].intervalle_bas).toBeLessThanOrEqual(result.serie[0].prix_estime);
    expect(result.serie[0].intervalle_haut).toBeGreaterThanOrEqual(result.serie[0].prix_estime);
  });

  test('active la composante saisonnière dès 2 ans (≥ 104 semaines) d’historique', () => {
    const serie156 = generateWeeklySeries(
      '2024-01-01',
      156,
      (i) => 2000 + i * 2 + Math.sin((2 * Math.PI * i) / 52) * 180
    );
    const result = computePrevisionSerie(serie156);

    expect(result.methode).toBe('regression_lineaire_saisonniere');
    expect(result.metadonnees.saisonnalite_active).toBe(true);
    expect(result.serie).toHaveLength(104);
    expect(result.points_historique_utilises).toBe(156);
  });

  test('respecte l’idempotence et le paramètre horizon personnalisé', () => {
    const serie = generateWeeklySeries('2025-01-06', 60, (i) => 1500 + i * 3 + (i % 4) * 15);
    const r1 = computePrevisionSerie(serie, { horizon: 26 });
    const r2 = computePrevisionSerie(serie, { horizon: 26 });

    expect(r1.serie).toHaveLength(26);
    expect(r1).toEqual(r2);
  });

  test('détecte correctement une baisse significative prévue (F8)', () => {
    const serie = generateWeeklySeries('2025-01-06', 52, (i) => 5000 - i * 20);
    const result = computePrevisionSerie(serie);
    expect(result.metadonnees.tendance).toBe('baisse');
    expect(result.metadonnees.variation_prevue_pct).toBeLessThan(-10);
  });

  test('génère un export CSV valide (F9)', () => {
    const serie = generateWeeklySeries('2025-01-06', 20, (i) => 1000 + i * 5);
    const prev = computePrevisionSerie(serie, { horizon: 4 });
    const csv = formatPrevisionCsv('PRD-001', 'MRC-001', prev.serie);
    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'produit_id,marche_id,semaine,date,prix_estime,intervalle_bas,intervalle_haut'
    );
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain('PRD-001,MRC-001,');
  });

  test('performance : calcul sur 5 ans (260 semaines) < 500 ms', () => {
    const serie260 = generateWeeklySeries(
      '2022-01-03',
      260,
      (i) => 1800 + i * 4 + Math.sin((2 * Math.PI * i) / 52) * 120
    );
    const start = process.hrtime.bigint();
    const result = computePrevisionSerie(serie260);
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;

    expect(result.serie).toHaveLength(104);
    expect(durationMs).toBeLessThan(500);
  });

  test('computeBacktest évalue correctement une droite parfaite (erreur ≈ 0)', () => {
    const serie = generateWeeklySeries('2025-01-06', 64, (i) => 1000 + i * 10);
    const bt = computeBacktest(serie, { horizon: 12, windowSize: 52, seasonality: false });

    expect(bt.periode_test.nb_semaines).toBe(12);
    expect(bt.comparaison).toHaveLength(12);
    expect(bt.metriques.mae_fcfa).toBe(0);
    expect(bt.metriques.rmse_fcfa).toBe(0);
    expect(bt.metriques.mape_pct).toBe(0);
    expect(bt.metriques.taux_couverture_ic_pct).toBe(100);
    expect(bt.recommandation).toBeDefined();
  });
});
