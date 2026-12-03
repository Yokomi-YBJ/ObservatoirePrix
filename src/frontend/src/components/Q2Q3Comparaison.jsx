import React, { useMemo, useState } from 'react';
import { API_BASE, formatXaf, getMondayOfSameWeek, groupBy } from '../utils/format';
import SemaineSelector from './SemaineSelector';

export default function Q2Q3Comparaison({ produits, marcheMap, semaines }) {
  const [form, setForm] = useState({
    produit_id: 'PRD-001',
    date: semaines[0] || '2026-10-05'
  });
  const [regionFilter, setRegionFilter] = useState('Toutes');
  const [q2Data, setQ2Data] = useState(null);
  const [q3Data, setQ3Data] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const produitsParCategorie = useMemo(() => groupBy(produits, 'categorie'), [produits]);

  async function runSearch(targetDate) {
    setLoading(true);
    setErr('');
    try {
      const params = new URLSearchParams({ produit_id: form.produit_id, date: targetDate });
      const [resQ2, resQ3] = await Promise.all([
        fetch(`${API_BASE}/releves/par-date?${params.toString()}`),
        fetch(`${API_BASE}/releves/moins-cher?${params.toString()}`)
      ]);
      const [jsonQ2, jsonQ3] = await Promise.all([resQ2.json(), resQ3.json()]);
      if (!resQ2.ok) throw new Error(jsonQ2.error || 'Erreur lors de la comparaison');
      setQ2Data(jsonQ2);
      setQ3Data(resQ3.ok ? jsonQ3 : null);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(e) {
    if (e) e.preventDefault();
    runSearch(form.date);
  }

  const filteredSorted = useMemo(() => {
    if (!q2Data?.releves) return [];
    return [...q2Data.releves]
      .map((r) => {
        const info = marcheMap[r.marche_id];
        return {
          ...r,
          nom: info?.nom || r.marche_id,
          region: info?.region || '-',
          ville: info?.ville || '-'
        };
      })
      .filter((r) => regionFilter === 'Toutes' || r.region === regionFilter)
      .sort((a, b) => a.prix - b.prix);
  }, [q2Data, marcheMap, regionFilter]);

  const summary = useMemo(() => {
    if (!q2Data?.releves?.length) return null;
    const allSorted = [...q2Data.releves].sort((a, b) => a.prix - b.prix);
    const min = allSorted[0];
    const max = allSorted[allSorted.length - 1];
    return {
      minPrix: min.prix,
      minNom: marcheMap[min.marche_id]?.nom || min.marche_id,
      minRegion: marcheMap[min.marche_id]?.region || '',
      maxPrix: max.prix,
      maxNom: marcheMap[max.marche_id]?.nom || max.marche_id,
      ecart: max.prix - min.prix
    };
  }, [q2Data, marcheMap]);

  const mondayFallback = getMondayOfSameWeek(form.date);

  return (
    <section className="card">
      <h2>Comparer les marchés</h2>
      <p className="card-subtitle">
        Comparez les prix pratiqués sur les 60 marchés du Grand Nord pour une semaine de collecte et repérez les meilleurs tarifs.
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

          <SemaineSelector
            semaines={semaines}
            value={form.date}
            onChange={(nextDate) => setForm({ ...form, date: nextDate })}
          />

          <div className="field">
            <label>Filtrer par région</label>
            <select value={regionFilter} onChange={(e) => setRegionFilter(e.target.value)}>
              <option value="Toutes">Toutes les régions (60 marchés)</option>
              <option value="Adamaoua">Adamaoua</option>
              <option value="Nord">Nord</option>
              <option value="Extrême-Nord">Extrême-Nord</option>
            </select>
          </div>
        </div>
        <div className="actions-row">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Comparaison...' : 'Comparer les marchés'}
          </button>
        </div>
      </form>

      {err && <div className="banner-error">{err}</div>}

      {q2Data && q2Data.count === 0 && (
        <div className="banner-info">
          Aucun relevé trouvé pour le <strong>{q2Data.date}</strong>. Les relevés sont hebdomadaires et enregistrés chaque lundi.
          {mondayFallback && mondayFallback !== q2Data.date && (
            <>
              {' '}
              <button
                type="button"
                className="btn-inline"
                onClick={() => {
                  setForm({ ...form, date: mondayFallback });
                  runSearch(mondayFallback);
                }}
              >
                Basculer sur le lundi de cette semaine ({mondayFallback})
              </button>
            </>
          )}
        </div>
      )}

      {q2Data && q2Data.count > 0 && summary && (
        <>
          <div className="metrics-grid">
            <div className="metric-box highlight-box">
              <div className="metric-label">Marché le moins cher</div>
              <div className="metric-value">{formatXaf(summary.minPrix)}</div>
              <div className="metric-sub">{summary.minNom} ({summary.minRegion})</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Marché le plus cher</div>
              <div className="metric-value">{formatXaf(summary.maxPrix)}</div>
              <div className="metric-sub">{summary.maxNom}</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Écart de prix</div>
              <div className="metric-value">{formatXaf(summary.ecart)}</div>
              <div className="metric-sub">{q2Data.count} marchés comparés</div>
            </div>
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Rang</th>
                  <th>Marché</th>
                  <th>Région</th>
                  <th className="num">Prix</th>
                  <th>Enquêteur</th>
                </tr>
              </thead>
              <tbody>
                {filteredSorted.map((r, idx) => (
                  <tr key={r.marche_id} className={idx === 0 ? 'best-row' : ''}>
                    <td>#{idx + 1}</td>
                    <td>{r.nom}</td>
                    <td>{r.region}</td>
                    <td className="num">{formatXaf(r.prix)}</td>
                    <td>{r.enqueteur_id}</td>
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
