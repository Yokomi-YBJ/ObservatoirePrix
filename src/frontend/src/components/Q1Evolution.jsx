import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Title,
  Tooltip,
  Legend
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { API_BASE, formatXaf, groupBy } from '../utils/format';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Title,
  Tooltip,
  Legend
);

function formatDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  } catch {
    return iso;
  }
}

function formatPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0.0 %';
  return `${num > 0 ? '+' : ''}${num.toFixed(1)} %`;
}

export default function Q1Evolution({ produits, marches, produitMap, marcheMap }) {
  const [form, setForm] = useState({
    produit_id: 'PRD-001',
    marche_id: 'MRC-001',
    date_debut: '2025-01-01',
    date_fin: '2026-12-31'
  });
  const [data, setData] = useState(null);
  const [semaineData, setSemaineData] = useState(null);
  const [prevision, setPrevision] = useState(null);
  const [previsionNotice, setPrevisionNotice] = useState('');
  const [backtest, setBacktest] = useState(null);
  const [btParams, setBtParams] = useState({ horizon: 12, fenetre: 52, saisonnalite: true });
  const [btLoading, setBtLoading] = useState(false);
  const [btErr, setBtErr] = useState('');
  const [showPrevision, setShowPrevision] = useState(true);
  const [showConfidence, setShowConfidence] = useState(true);
  const [horizon, setHorizon] = useState(104);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [recomputing, setRecomputing] = useState(false);

  const marchesParRegion = useMemo(() => groupBy(marches, 'region'), [marches]);
  const produitsParCategorie = useMemo(() => groupBy(produits, 'categorie'), [produits]);

  const fetchPrevision = useCallback(async (produitId, marcheId, selectedHorizon, force = false) => {
    setPrevisionNotice('');
    try {
      const qs = new URLSearchParams({ horizon: String(selectedHorizon) });
      if (force) qs.set('force', 'true');
      const res = await fetch(
        `${API_BASE}/previsions/${encodeURIComponent(produitId)}/${encodeURIComponent(marcheId)}?${qs.toString()}`
      );
      const json = await res.json();
      if (res.status === 422) {
        setPrevision(null);
        setPrevisionNotice(json.error || 'Historique insuffisant pour calculer une prévision.');
        return;
      }
      if (!res.ok) {
        throw new Error(json.error || 'Erreur lors du calcul de prévision');
      }
      setPrevision(json);
    } catch (error) {
      setPrevision(null);
      setPrevisionNotice(`Prévision indisponible : ${error.message}`);
    }
  }, []);

  const fetchPrixSemaine = useCallback(async (produitId, date) => {
    if (!date) {
      setSemaineData(null);
      return;
    }
    try {
      const res = await fetch(
        `${API_BASE}/releves/par-date?produit_id=${encodeURIComponent(produitId)}&date=${encodeURIComponent(date)}`
      );
      if (res.ok) {
        const json = await res.json();
        setSemaineData(json);
      } else {
        setSemaineData(null);
      }
    } catch {
      setSemaineData(null);
    }
  }, []);

  const fetchBacktest = useCallback(async (produitId, marcheId, params) => {
    setBtLoading(true);
    setBtErr('');
    try {
      const qs = new URLSearchParams({
        horizon: String(params.horizon),
        fenetre: String(params.fenetre),
        saisonnalite: String(params.saisonnalite)
      });
      const res = await fetch(
        `${API_BASE}/previsions/${encodeURIComponent(produitId)}/${encodeURIComponent(marcheId)}/evaluation?${qs.toString()}`
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Erreur lors de l’évaluation du modèle');
      }
      setBacktest(json);
    } catch (error) {
      setBacktest(null);
      setBtErr(error.message);
    } finally {
      setBtLoading(false);
    }
  }, []);

  const loadEvolution = useCallback(
    async (criteria, selectedHorizon, withPrevision) => {
      setLoading(true);
      setErr('');
      setPrevisionNotice('');
      try {
        const params = new URLSearchParams({
          produit_id: criteria.produit_id,
          marche_id: criteria.marche_id
        });
        if (criteria.date_debut) params.set('date_debut', criteria.date_debut);
        if (criteria.date_fin) params.set('date_fin', criteria.date_fin);

        const res = await fetch(`${API_BASE}/releves/evolution?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erreur lors de la consultation');
        setData(json);

        const latestDate = json.serie?.length ? json.serie[json.serie.length - 1].date : null;
        const tasks = [
          fetchPrixSemaine(criteria.produit_id, latestDate),
          fetchBacktest(criteria.produit_id, criteria.marche_id, btParams)
        ];
        if (withPrevision) {
          tasks.push(fetchPrevision(criteria.produit_id, criteria.marche_id, selectedHorizon, false));
        } else {
          setPrevision(null);
        }
        await Promise.all(tasks);
      } catch (error) {
        setErr(error.message);
      } finally {
        setLoading(false);
      }
    },
    [fetchPrevision, fetchPrixSemaine, fetchBacktest, btParams]
  );

  useEffect(() => {
    loadEvolution(form, horizon, showPrevision);
    // Chargement initial pour afficher immédiatement l'évolution, le prix de la semaine et les prévisions du mois
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSearch(e) {
    if (e) e.preventDefault();
    await loadEvolution(form, horizon, showPrevision);
  }

  async function handleRecalcul() {
    if (!data) return;
    setRecomputing(true);
    setErr('');
    try {
      await fetchPrevision(data.produit_id, data.marche_id, horizon, true);
    } finally {
      setRecomputing(false);
    }
  }

  function handleExportJson() {
    if (!prevision) return;
    const blob = new Blob([JSON.stringify(prevision, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prevision_${prevision.produit_id}_${prevision.marche_id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const stats = useMemo(() => {
    if (!data?.serie?.length) return null;
    const prixList = data.serie.map((s) => s.prix);
    const min = Math.min(...prixList);
    const max = Math.max(...prixList);
    const first = prixList[0];
    const current = prixList[prixList.length - 1];
    const currentDate = data.serie[data.serie.length - 1].date;
    const previous = prixList.length >= 2 ? prixList[prixList.length - 2] : current;
    const previousDate = prixList.length >= 2 ? data.serie[data.serie.length - 2].date : currentDate;
    const wowDiff = current - previous;
    const wowPct = previous > 0 ? ((current - previous) / previous) * 100 : 0;
    const variationPct = first > 0 ? ((current - first) / first) * 100 : 0;
    return { min, max, current, currentDate, previous, previousDate, wowDiff, wowPct, variationPct };
  }, [data]);

  const weekSummary = useMemo(() => {
    if (!semaineData?.releves?.length || !data) return null;
    const sorted = [...semaineData.releves].sort((a, b) => a.prix - b.prix);
    const avg = Math.round(sorted.reduce((sum, r) => sum + r.prix, 0) / sorted.length);
    const cheapest = sorted[0];
    const mostExpensive = sorted[sorted.length - 1];
    const selectedIndex = sorted.findIndex((r) => r.marche_id === data.marche_id);
    return {
      date: semaineData.date,
      count: sorted.length,
      avg,
      cheapest,
      mostExpensive,
      rank: selectedIndex >= 0 ? selectedIndex + 1 : null,
      preview: sorted.slice(0, 6)
    };
  }, [semaineData, data]);

  const monthForecast = useMemo(() => {
    if (!prevision?.serie?.length || !stats) return null;
    const weeks = prevision.serie.slice(0, 4);
    const avgPrix = Math.round(weeks.reduce((sum, w) => sum + w.prix_estime, 0) / weeks.length);
    const minLow = Math.min(...weeks.map((w) => w.intervalle_bas));
    const maxHigh = Math.max(...weeks.map((w) => w.intervalle_haut));
    const varPct = stats.current > 0 ? ((avgPrix - stats.current) / stats.current) * 100 : 0;
    return {
      weeks,
      avgPrix,
      minLow,
      maxHigh,
      varPct,
      debut: weeks[0].date,
      fin: weeks[weeks.length - 1].date
    };
  }, [prevision, stats]);

  const chartConfig = useMemo(() => {
    if (!data?.serie?.length) return null;
    const prodName = produitMap[data.produit_id]?.nom || data.produit_id;
    const marcheName = marcheMap[data.marche_id]?.nom || data.marche_id;

    const histDates = data.serie.map((s) => s.date);
    const histPrices = data.serie.map((s) => s.prix);

    const hasPrev = showPrevision && prevision?.serie?.length > 0;
    const prevDates = hasPrev ? prevision.serie.map((s) => s.date) : [];
    const labels = hasPrev ? [...histDates, ...prevDates] : histDates;

    const datasets = [
      {
        label: `Historique — ${prodName} (${marcheName})`,
        data: hasPrev ? [...histPrices, ...prevDates.map(() => null)] : histPrices,
        borderColor: '#14532d',
        backgroundColor: 'rgba(20, 83, 45, 0.10)',
        borderWidth: 2,
        pointRadius: 1.5,
        tension: 0.2,
        spanGaps: false
      }
    ];

    if (hasPrev) {
      const lastHistPrice = histPrices[histPrices.length - 1];
      const padNulls = histDates.slice(0, -1).map(() => null);
      const prevValues = prevision.serie.map((s) => s.prix_estime);
      const upperValues = prevision.serie.map((s) => s.intervalle_haut);
      const lowerValues = prevision.serie.map((s) => s.intervalle_bas);

      if (showConfidence) {
        datasets.push({
          label: 'Intervalle haut (95 %)',
          data: [...padNulls, lastHistPrice, ...upperValues],
          borderColor: 'rgba(37, 99, 235, 0.25)',
          backgroundColor: 'rgba(37, 99, 235, 0.12)',
          borderWidth: 1,
          borderDash: [2, 2],
          pointRadius: 0,
          tension: 0.2,
          fill: '+1'
        });
        datasets.push({
          label: 'Intervalle bas (95 %)',
          data: [...padNulls, lastHistPrice, ...lowerValues],
          borderColor: 'rgba(37, 99, 235, 0.25)',
          backgroundColor: 'rgba(37, 99, 235, 0.0)',
          borderWidth: 1,
          borderDash: [2, 2],
          pointRadius: 0,
          tension: 0.2,
          fill: false
        });
      }

      datasets.push({
        label: `Prévision (${prevision.serie.length} sem.)`,
        data: [...padNulls, lastHistPrice, ...prevValues],
        borderColor: '#1d4ed8',
        backgroundColor: 'rgba(29, 78, 216, 0.10)',
        borderWidth: 2.2,
        borderDash: [6, 4],
        pointRadius: 0,
        tension: 0.2
      });
    }

    return { labels, datasets };
  }, [data, prevision, showPrevision, showConfidence, produitMap, marcheMap]);

  const tendance = prevision?.metadonnees?.tendance;
  const variationPrevue = prevision?.metadonnees?.variation_prevue_pct;

  return (
    <section className="card">
      <h2>Évolution, prix de la semaine &amp; prévisions du mois</h2>
      <p className="card-subtitle">
        Suivez la courbe hebdomadaire d’un produit, son prix de la semaine sur les marchés et les
        prévisions évolutives du mois à venir (jusqu’à 104 semaines).
      </p>

      <form onSubmit={handleSearch}>
        <div className="form-grid">
          <div className="field">
            <label>Produit vivrier</label>
            <select
              value={form.produit_id}
              onChange={(e) => setForm({ ...form, produit_id: e.target.value })}
            >
              {Object.entries(produitsParCategorie).map(([cat, items]) => (
                <optgroup key={cat} label={cat}>
                  {items.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.nom} ({p.unite})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Marché</label>
            <select
              value={form.marche_id}
              onChange={(e) => setForm({ ...form, marche_id: e.target.value })}
            >
              {Object.entries(marchesParRegion).map(([region, items]) => (
                <optgroup key={region} label={region}>
                  {items.map((m) => (
                    <option key={m._id} value={m._id}>
                      {m.nom}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Du</label>
            <input
              type="date"
              value={form.date_debut}
              onChange={(e) => setForm({ ...form, date_debut: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Au</label>
            <input
              type="date"
              value={form.date_fin}
              onChange={(e) => setForm({ ...form, date_fin: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Horizon prévision</label>
            <select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
              <option value={4}>4 semaines (1 mois)</option>
              <option value={26}>26 semaines (6 mois)</option>
              <option value={52}>52 semaines (1 an)</option>
              <option value={104}>104 semaines (2 ans)</option>
            </select>
          </div>
        </div>

        <div className="forecast-controls">
          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={showPrevision}
              onChange={(e) => setShowPrevision(e.target.checked)}
            />
            <span>Afficher la prévision</span>
          </label>
          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={showConfidence}
              disabled={!showPrevision}
              onChange={(e) => setShowConfidence(e.target.checked)}
            />
            <span>Intervalle de confiance (95 %)</span>
          </label>
        </div>

        <div className="actions-row">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Chargement...' : 'Actualiser l’analyse'}
          </button>
          {data && showPrevision && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={recomputing}
              onClick={handleRecalcul}
            >
              {recomputing ? 'Recalcul...' : 'Recalculer la prévision'}
            </button>
          )}
          {prevision && (
            <>
              <a
                className="btn btn-secondary btn-link"
                href={`${API_BASE}/previsions/${encodeURIComponent(prevision.produit_id)}/${encodeURIComponent(prevision.marche_id)}?horizon=${horizon}&format=csv`}
                download={`prevision_${prevision.produit_id}_${prevision.marche_id}.csv`}
              >
                Exporter CSV
              </a>
              <button type="button" className="btn btn-secondary" onClick={handleExportJson}>
                Exporter JSON
              </button>
            </>
          )}
        </div>
      </form>

      {err && <div className="banner-error">{err}</div>}
      {previsionNotice && <div className="banner-info">{previsionNotice}</div>}

      {data && stats && (
        <>
          <div className="metrics-grid">
            <div className="metric-box highlight-box">
              <div className="metric-label">Prix de la semaine ({stats.currentDate})</div>
              <div className="metric-value">{formatXaf(stats.current)}</div>
              <div className="metric-sub">
                {stats.wowDiff === 0
                  ? 'Stable vs sem. précédente'
                  : `${stats.wowDiff > 0 ? '+' : ''}${stats.wowDiff} FCFA (${formatPct(stats.wowPct)}) vs ${stats.previousDate}`}
              </div>
            </div>
            {monthForecast && (
              <div className="metric-box forecast-highlight-box">
                <div className="metric-label">Prévision moyenne du mois (4 sem.)</div>
                <div className="metric-value">{formatXaf(monthForecast.avgPrix)}</div>
                <div className="metric-sub">
                  {formatPct(monthForecast.varPct)} vs cette semaine · [{formatXaf(monthForecast.minLow)} –{' '}
                  {formatXaf(monthForecast.maxHigh)}]
                </div>
              </div>
            )}
            <div className="metric-box">
              <div className="metric-label">Min / Max sur la période</div>
              <div className="metric-value">{formatXaf(stats.min)}</div>
              <div className="metric-sub">
                Max : {formatXaf(stats.max)} ({formatPct(stats.variationPct)} sur {data.count} sem.)
              </div>
            </div>
            {prevision && (
              <div className={`metric-box trend-box trend-${tendance || 'stable'}`}>
                <div className="metric-label">
                  Tendance prévue ({prevision.horizon_semaines} sem.)
                </div>
                <div className="metric-value">
                  {tendance === 'hausse'
                    ? 'Hausse prévue'
                    : tendance === 'baisse'
                      ? 'Baisse prévue'
                      : 'Tendance stable'}
                </div>
                <div className="metric-sub">{formatPct(variationPrevue)} estimé</div>
              </div>
            )}
          </div>

          {prevision && (
            <div className="tech-note">
              <strong>Prévision v2</strong> — Calculée le{' '}
              <strong>{formatDateTime(prevision.date_calcul)}</strong> à partir de{' '}
              <strong>{prevision.points_historique_utilises}</strong> points d’historique.
              <div className="tech-sub">
                Méthode : <code>{prevision.methode}</code> · Pente :{' '}
                {prevision.metadonnees?.pente} FCFA/sem · R² : {prevision.metadonnees?.r2} ·
                Fenêtre : {prevision.metadonnees?.fenetre_semaines} sem. ·{' '}
                {prevision.cache ? 'Servie depuis MongoDB' : 'Recalculée et sauvegardée'}
              </div>
            </div>
          )}

          {chartConfig && (
            <div className="chart-wrapper">
              <Line
                data={chartConfig}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  interaction: { mode: 'index', intersect: false },
                  plugins: {
                    legend: { display: true, position: 'top' }
                  }
                }}
              />
            </div>
          )}

          <div className="two-col">
            <div className="panel-box">
              <h3>Prix de la semaine ({weekSummary?.date || stats.currentDate})</h3>
              {weekSummary ? (
                <>
                  <p className="panel-meta">
                    Moyenne réseau ({weekSummary.count} marchés) :{' '}
                    <strong>{formatXaf(weekSummary.avg)}</strong> · Min :{' '}
                    <strong>{formatXaf(weekSummary.cheapest.prix)}</strong> · Max :{' '}
                    <strong>{formatXaf(weekSummary.mostExpensive.prix)}</strong>
                    {weekSummary.rank && (
                      <>
                        {' '}
                        · Rang de ce marché : <strong>{weekSummary.rank}e / {weekSummary.count}</strong>
                      </>
                    )}
                  </p>
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>Marché</th>
                          <th className="num">Prix</th>
                          <th className="num">Écart moy.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {weekSummary.preview.map((row) => {
                          const isSelected = row.marche_id === data.marche_id;
                          const diff = row.prix - weekSummary.avg;
                          return (
                            <tr
                              key={row.marche_id}
                              className={isSelected ? 'best-row' : undefined}
                            >
                              <td>
                                {marcheMap[row.marche_id]?.nom || row.marche_id}
                                {isSelected ? ' (sélectionné)' : ''}
                              </td>
                              <td className="num">{formatXaf(row.prix)}</td>
                              <td className="num">
                                {diff === 0 ? '0' : `${diff > 0 ? '+' : ''}${diff}`} FCFA
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="panel-meta">
                  Relevé de la semaine pour ce marché : <strong>{formatXaf(stats.current)}</strong>.
                </p>
              )}
            </div>

            <div className="panel-box">
              <h3>Prévisions du mois (4 prochaines semaines)</h3>
              {monthForecast ? (
                <>
                  <p className="panel-meta">
                    Du <strong>{monthForecast.debut}</strong> au <strong>{monthForecast.fin}</strong>{' '}
                    · Moyenne prévue : <strong>{formatXaf(monthForecast.avgPrix)}</strong> (
                    {formatPct(monthForecast.varPct)} vs semaine actuelle)
                  </p>
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>Semaine</th>
                          <th>Date</th>
                          <th className="num">Estimé</th>
                          <th className="num">Var.</th>
                          <th className="num">IC 95 %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {monthForecast.weeks.map((row) => {
                          const pct =
                            stats.current > 0
                              ? ((row.prix_estime - stats.current) / stats.current) * 100
                              : 0;
                          return (
                            <tr key={row.semaine}>
                              <td>{row.semaine}</td>
                              <td>{row.date}</td>
                              <td className="num">
                                <strong>{formatXaf(row.prix_estime)}</strong>
                              </td>
                              <td className="num">{formatPct(pct)}</td>
                              <td className="num">
                                {row.intervalle_bas.toLocaleString('fr-FR')} –{' '}
                                {row.intervalle_haut.toLocaleString('fr-FR')}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="panel-meta">
                  Activez l’option « Afficher la prévision » pour voir les estimations du mois.
                </p>
              )}
            </div>
          </div>

          <div className="panel-box">
            <h3>Précision du modèle : Réel vs Prévision (marge d’erreur)</h3>
            <p className="panel-meta">
              Comparez les prix réels observés sur une période passée avec la prévision qu’aurait
              calculée le système avant cette période, et ajustez les paramètres pour réduire l’erreur.
            </p>
            <div className="form-grid">
              <div className="field">
                <label>Période évaluée</label>
                <select
                  value={btParams.horizon}
                  onChange={(e) => setBtParams({ ...btParams, horizon: Number(e.target.value) })}
                >
                  <option value={4}>4 dernières semaines (1 mois)</option>
                  <option value={12}>12 dernières semaines (3 mois)</option>
                  <option value={26}>26 dernières semaines (6 mois)</option>
                  <option value={52}>52 dernières semaines (1 an)</option>
                </select>
              </div>
              <div className="field">
                <label>Fenêtre de régression</label>
                <select
                  value={btParams.fenetre}
                  onChange={(e) => setBtParams({ ...btParams, fenetre: Number(e.target.value) })}
                >
                  <option value={26}>26 semaines (réactif)</option>
                  <option value={52}>52 semaines (défaut)</option>
                  <option value={104}>104 semaines (lissé)</option>
                </select>
              </div>
              <div className="field">
                <label>Saisonnalité</label>
                <select
                  value={btParams.saisonnalite ? 'true' : 'false'}
                  onChange={(e) =>
                    setBtParams({ ...btParams, saisonnalite: e.target.value === 'true' })
                  }
                >
                  <option value="true">Activée (si ≥ 2 ans)</option>
                  <option value="false">Désactivée (linéaire simple)</option>
                </select>
              </div>
              <div className="field">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={btLoading}
                  onClick={() => fetchBacktest(data.produit_id, data.marche_id, btParams)}
                >
                  {btLoading ? 'Évaluation...' : 'Évaluer / Réajuster'}
                </button>
              </div>
            </div>

            {btErr && <div className="banner-error">{btErr}</div>}

            {backtest && (
              <>
                <div className="metrics-grid">
                  <div className="metric-box">
                    <div className="metric-label">Erreur moyenne (MAE)</div>
                    <div className="metric-value">{formatXaf(Math.round(backtest.metriques.mae_fcfa))}</div>
                    <div className="metric-sub">RMSE : {formatXaf(Math.round(backtest.metriques.rmse_fcfa))}</div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Marge d’erreur (MAPE)</div>
                    <div className="metric-value">{backtest.metriques.mape_pct} %</div>
                    <div className="metric-sub">
                      Biais : {backtest.metriques.biais_fcfa > 0 ? '+' : ''}
                      {Math.round(backtest.metriques.biais_fcfa)} FCFA
                    </div>
                  </div>
                  <div className="metric-box highlight-box">
                    <div className="metric-label">Couverture IC 95 %</div>
                    <div className="metric-value">{backtest.metriques.taux_couverture_ic_pct} %</div>
                    <div className="metric-sub">
                      {backtest.metriques.points_dans_ic} / {backtest.periode_test.nb_semaines} sem.
                    </div>
                  </div>
                </div>

                <div className="tech-note">
                  <strong>Diagnostic :</strong> {backtest.recommandation}
                  <div className="tech-sub">
                    Période testée : {backtest.periode_test.date_debut} →{' '}
                    {backtest.periode_test.date_fin} · Entraînement :{' '}
                    {backtest.parametres.points_entrainement} sem. · Méthode :{' '}
                    <code>{backtest.parametres.methode}</code>
                  </div>
                </div>

                <div className="table-wrapper">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th className="num">Prix réel</th>
                        <th className="num">Prévision</th>
                        <th className="num">Erreur</th>
                        <th className="num">Dans IC 95 %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {backtest.comparaison.slice(-12).reverse().map((row) => (
                        <tr key={row.date}>
                          <td>{row.date}</td>
                          <td className="num">{formatXaf(row.prix_reel)}</td>
                          <td className="num">{formatXaf(row.prix_estime)}</td>
                          <td className="num">
                            <span
                              className={`var-badge ${
                                Math.abs(row.erreur_pct) <= 5
                                  ? 'var-down'
                                  : Math.abs(row.erreur_pct) <= 15
                                    ? 'var-flat'
                                    : 'var-up'
                              }`}
                            >
                              {row.erreur_fcfa > 0 ? '+' : ''}
                              {row.erreur_fcfa} FCFA ({formatPct(row.erreur_pct)})
                            </span>
                          </td>
                          <td className="num">{row.dans_intervalle ? 'Oui' : 'Non'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <div className="table-wrapper">
            <h3>Derniers relevés enregistrés</h3>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Prix</th>
                  <th>Enquêteur</th>
                </tr>
              </thead>
              <tbody>
                {data.serie
                  .slice(-15)
                  .reverse()
                  .map((row) => (
                    <tr key={row.date}>
                      <td>{row.date}</td>
                      <td className="num">{formatXaf(row.prix)}</td>
                      <td>{row.enqueteur_id}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
