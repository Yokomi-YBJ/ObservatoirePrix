import React, { useMemo, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { API_BASE, formatXaf, groupBy } from '../utils/format';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend);

export default function Q1Evolution({ produits, marches, produitMap, marcheMap }) {
  const [form, setForm] = useState({
    produit_id: 'PRD-001',
    marche_id: 'MRC-001',
    date_debut: '2025-01-01',
    date_fin: '2026-12-31'
  });
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const marchesParRegion = useMemo(() => groupBy(marches, 'region'), [marches]);
  const produitsParCategorie = useMemo(() => groupBy(produits, 'categorie'), [produits]);

  async function handleSearch(e) {
    if (e) e.preventDefault();
    setLoading(true);
    setErr('');
    try {
      const params = new URLSearchParams({
        produit_id: form.produit_id,
        marche_id: form.marche_id
      });
      if (form.date_debut) params.set('date_debut', form.date_debut);
      if (form.date_fin) params.set('date_fin', form.date_fin);
      const res = await fetch(`${API_BASE}/releves/evolution?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erreur lors de la consultation');
      setData(json);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  }

  const stats = useMemo(() => {
    if (!data?.serie?.length) return null;
    const prixList = data.serie.map((s) => s.prix);
    const min = Math.min(...prixList);
    const max = Math.max(...prixList);
    const first = prixList[0];
    const current = prixList[prixList.length - 1];
    const variationPct = first > 0 ? (((current - first) / first) * 100).toFixed(1) : '0.0';
    return { min, max, current, variationPct };
  }, [data]);

  const chartConfig = useMemo(() => {
    if (!data?.serie?.length) return null;
    const prodName = produitMap[data.produit_id]?.nom || data.produit_id;
    const marcheName = marcheMap[data.marche_id]?.nom || data.marche_id;
    return {
      labels: data.serie.map((s) => s.date),
      datasets: [
        {
          label: `${prodName} (${marcheName}, FCFA)`,
          data: data.serie.map((s) => s.prix),
          borderColor: '#14532d',
          backgroundColor: 'rgba(20, 83, 45, 0.10)',
          borderWidth: 2,
          pointRadius: 1.5,
          tension: 0.2
        }
      ]
    };
  }, [data, produitMap, marcheMap]);

  return (
    <section className="card">
      <h2>Évolution des prix</h2>
      <p className="card-subtitle">
        Consultez la courbe hebdomadaire d’un produit sur un marché donné et sa variation sur la période.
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
        </div>
        <div className="actions-row">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Chargement...' : 'Afficher l’évolution'}
          </button>
        </div>
      </form>

      {err && <div className="banner-error">{err}</div>}

      {data && stats && (
        <>
          <div className="metrics-grid">
            <div className="metric-box">
              <div className="metric-label">Prix actuel</div>
              <div className="metric-value">{formatXaf(stats.current)}</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Minimum sur la période</div>
              <div className="metric-value">{formatXaf(stats.min)}</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Maximum sur la période</div>
              <div className="metric-value">{formatXaf(stats.max)}</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Variation ({data.count} sem.)</div>
              <div className="metric-value">
                {Number(stats.variationPct) > 0 ? `+${stats.variationPct}` : stats.variationPct} %
              </div>
            </div>
          </div>

          {chartConfig && (
            <div className="chart-wrapper">
              <Line data={chartConfig} options={{ responsive: true, maintainAspectRatio: false }} />
            </div>
          )}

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
