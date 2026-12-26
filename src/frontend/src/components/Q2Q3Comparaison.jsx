import React, { useMemo, useState } from 'react';
import { API_BASE, formatXaf, getMondayOfSameWeek, groupBy } from '../utils/format';
import SemaineSelector from './SemaineSelector';

function formatPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0.0 %';
  return `${num > 0 ? '+' : ''}${num.toFixed(1)} %`;
}

export default function Q2Q3Comparaison({ produits, marcheMap, semaines }) {
  const defaultDateB = semaines[0] || '2026-10-05';
  const defaultDateA = semaines[4] || semaines[semaines.length - 1] || '2026-09-07';

  const [mode, setMode] = useState('single'); // 'single' | 'compare'
  const [form, setForm] = useState({
    produit_id: 'PRD-001',
    date: defaultDateB,
    date_a: defaultDateA,
    date_b: defaultDateB
  });
  const [regionFilter, setRegionFilter] = useState('Toutes');
  const [q2Data, setQ2Data] = useState(null);
  const [compareData, setCompareData] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const produitsParCategorie = useMemo(() => groupBy(produits, 'categorie'), [produits]);

  async function runSingleSearch(targetDate) {
    setLoading(true);
    setErr('');
    try {
      const params = new URLSearchParams({ produit_id: form.produit_id, date: targetDate });
      const resQ2 = await fetch(`${API_BASE}/releves/par-date?${params.toString()}`);
      const jsonQ2 = await resQ2.json();
      if (!resQ2.ok) throw new Error(jsonQ2.error || 'Erreur lors de la comparaison');
      setQ2Data(jsonQ2);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  }

  async function runPeriodCompare(dateA, dateB) {
    setLoading(true);
    setErr('');
    try {
      const paramsA = new URLSearchParams({ produit_id: form.produit_id, date: dateA });
      const paramsB = new URLSearchParams({ produit_id: form.produit_id, date: dateB });
      const [resA, resB] = await Promise.all([
        fetch(`${API_BASE}/releves/par-date?${paramsA.toString()}`),
        fetch(`${API_BASE}/releves/par-date?${paramsB.toString()}`)
      ]);
      const [jsonA, jsonB] = await Promise.all([resA.json(), resB.json()]);
      if (!resA.ok) throw new Error(jsonA.error || 'Erreur lors de la lecture de la semaine A');
      if (!resB.ok) throw new Error(jsonB.error || 'Erreur lors de la lecture de la semaine B');
      setCompareData({ a: jsonA, b: jsonB, dateA, dateB });
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(e) {
    if (e) e.preventDefault();
    if (mode === 'compare') {
      runPeriodCompare(form.date_a, form.date_b);
    } else {
      runSingleSearch(form.date);
    }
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

  const compareRows = useMemo(() => {
    if (!compareData?.a?.releves || !compareData?.b?.releves) return [];
    const mapA = new Map(compareData.a.releves.map((r) => [r.marche_id, r.prix]));
    const mapB = new Map(compareData.b.releves.map((r) => [r.marche_id, r.prix]));
    const allIds = new Set([...mapA.keys(), ...mapB.keys()]);

    return Array.from(allIds)
      .map((marche_id) => {
        const info = marcheMap[marche_id];
        const prixA = mapA.has(marche_id) ? mapA.get(marche_id) : null;
        const prixB = mapB.has(marche_id) ? mapB.get(marche_id) : null;
        const diff = prixA !== null && prixB !== null ? prixB - prixA : null;
        const pct = prixA !== null && prixB !== null && prixA > 0 ? ((prixB - prixA) / prixA) * 100 : null;
        return {
          marche_id,
          nom: info?.nom || marche_id,
          region: info?.region || '-',
          prixA,
          prixB,
          diff,
          pct
        };
      })
      .filter((r) => regionFilter === 'Toutes' || r.region === regionFilter)
      .sort((a, b) => {
        if (a.pct === null && b.pct === null) return 0;
        if (a.pct === null) return 1;
        if (b.pct === null) return -1;
        return b.pct - a.pct;
      });
  }, [compareData, marcheMap, regionFilter]);

  const compareSummary = useMemo(() => {
    const valid = compareRows.filter((r) => r.prixA !== null && r.prixB !== null);
    if (!valid.length) return null;
    const avgA = Math.round(valid.reduce((s, r) => s + r.prixA, 0) / valid.length);
    const avgB = Math.round(valid.reduce((s, r) => s + r.prixB, 0) / valid.length);
    const avgDiff = avgB - avgA;
    const avgPct = avgA > 0 ? ((avgB - avgA) / avgA) * 100 : 0;
    const hausses = valid.filter((r) => r.diff > 0).length;
    const baisses = valid.filter((r) => r.diff < 0).length;
    const stables = valid.filter((r) => r.diff === 0).length;
    const maxHausse = valid.reduce((best, r) => (r.diff > best.diff ? r : best), valid[0]);
    const maxBaisse = valid.reduce((best, r) => (r.diff < best.diff ? r : best), valid[0]);
    return { count: valid.length, avgA, avgB, avgDiff, avgPct, hausses, baisses, stables, maxHausse, maxBaisse };
  }, [compareRows]);

  const mondayFallback = getMondayOfSameWeek(form.date);

  return (
    <section className="card">
      <h2>Comparer les marchés &amp; les périodes</h2>
      <p className="card-subtitle">
        Comparez les prix pratiqués sur les 60 marchés du Grand Nord pour une semaine donnée, ou
        mesurez l’évolution entre deux semaines / périodes.
      </p>

      <div className="mode-toggle" role="tablist" aria-label="Mode de comparaison">
        <button
          type="button"
          className={`tab-btn ${mode === 'single' ? 'active' : ''}`}
          onClick={() => {
            setMode('single');
            setErr('');
          }}
        >
          Une semaine (60 marchés)
        </button>
        <button
          type="button"
          className={`tab-btn ${mode === 'compare' ? 'active' : ''}`}
          onClick={() => {
            setMode('compare');
            setErr('');
          }}
        >
          Comparer deux semaines / périodes
        </button>
      </div>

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

          {mode === 'single' ? (
            <SemaineSelector
              semaines={semaines}
              value={form.date}
              onChange={(nextDate) => setForm({ ...form, date: nextDate })}
            />
          ) : (
            <>
              <SemaineSelector
                label="Semaine A (référence)"
                semaines={semaines}
                value={form.date_a}
                onChange={(nextDate) => setForm({ ...form, date_a: nextDate })}
              />
              <SemaineSelector
                label="Semaine B (comparée)"
                semaines={semaines}
                value={form.date_b}
                onChange={(nextDate) => setForm({ ...form, date_b: nextDate })}
              />
            </>
          )}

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
            {loading
              ? 'Comparaison...'
              : mode === 'compare'
                ? 'Comparer les deux semaines'
                : 'Comparer les marchés'}
          </button>
          {mode === 'compare' && semaines.length >= 5 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                const dateB = semaines[0];
                const dateA = semaines[4];
                setForm({ ...form, date_a: dateA, date_b: dateB });
                runPeriodCompare(dateA, dateB);
              }}
            >
              Dernier mois (-4 sem.)
            </button>
          )}
          {mode === 'compare' && semaines.length >= 53 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                const dateB = semaines[0];
                const dateA = semaines[52];
                setForm({ ...form, date_a: dateA, date_b: dateB });
                runPeriodCompare(dateA, dateB);
              }}
            >
              Sur 1 an (-52 sem.)
            </button>
          )}
        </div>
      </form>

      {err && <div className="banner-error">{err}</div>}

      {mode === 'single' && q2Data && q2Data.count === 0 && (
        <div className="banner-info">
          Aucun relevé trouvé pour le <strong>{q2Data.date}</strong>. Les relevés sont hebdomadaires
          et enregistrés chaque lundi.
          {mondayFallback && mondayFallback !== q2Data.date && (
            <>
              {' '}
              <button
                type="button"
                className="btn-inline"
                onClick={() => {
                  setForm({ ...form, date: mondayFallback });
                  runSingleSearch(mondayFallback);
                }}
              >
                Basculer sur le lundi de cette semaine ({mondayFallback})
              </button>
            </>
          )}
        </div>
      )}

      {mode === 'single' && q2Data && q2Data.count > 0 && summary && (
        <>
          <div className="metrics-grid">
            <div className="metric-box highlight-box">
              <div className="metric-label">Marché le moins cher</div>
              <div className="metric-value">{formatXaf(summary.minPrix)}</div>
              <div className="metric-sub">
                {summary.minNom} ({summary.minRegion})
              </div>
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

      {mode === 'compare' && compareData && !compareSummary && (
        <div className="banner-info">
          Aucune donnée commune trouvée entre le <strong>{compareData.dateA}</strong> et le{' '}
          <strong>{compareData.dateB}</strong> pour la sélection.
        </div>
      )}

      {mode === 'compare' && compareData && compareSummary && (
        <>
          <div className="metrics-grid">
            <div className="metric-box">
              <div className="metric-label">Moyenne ({compareData.dateA} → {compareData.dateB})</div>
              <div className="metric-value">
                {formatXaf(compareSummary.avgB)}
              </div>
              <div className="metric-sub">
                vs {formatXaf(compareSummary.avgA)} ({compareSummary.avgDiff > 0 ? '+' : ''}
                {compareSummary.avgDiff} FCFA · {formatPct(compareSummary.avgPct)})
              </div>
            </div>
            <div className="metric-box trend-box trend-hausse">
              <div className="metric-label">Plus forte hausse</div>
              <div className="metric-value">
                {compareSummary.maxHausse.diff > 0 ? '+' : ''}
                {formatPct(compareSummary.maxHausse.pct)}
              </div>
              <div className="metric-sub">{compareSummary.maxHausse.nom}</div>
            </div>
            <div className="metric-box trend-box trend-baisse">
              <div className="metric-label">Plus forte baisse</div>
              <div className="metric-value">{formatPct(compareSummary.maxBaisse.pct)}</div>
              <div className="metric-sub">{compareSummary.maxBaisse.nom}</div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Répartition ({compareSummary.count} marchés)</div>
              <div className="metric-value">
                {compareSummary.hausses}↑ · {compareSummary.baisses}↓ · {compareSummary.stables}=
              </div>
              <div className="metric-sub">Hausses · Baisses · Stables</div>
            </div>
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Marché</th>
                  <th>Région</th>
                  <th className="num">Prix {compareData.dateA}</th>
                  <th className="num">Prix {compareData.dateB}</th>
                  <th className="num">Écart</th>
                  <th className="num">Variation</th>
                </tr>
              </thead>
              <tbody>
                {compareRows.map((r) => (
                  <tr key={r.marche_id}>
                    <td>{r.nom}</td>
                    <td>{r.region}</td>
                    <td className="num">{r.prixA !== null ? formatXaf(r.prixA) : '—'}</td>
                    <td className="num">{r.prixB !== null ? formatXaf(r.prixB) : '—'}</td>
                    <td className="num">
                      {r.diff !== null
                        ? `${r.diff > 0 ? '+' : ''}${r.diff.toLocaleString('fr-FR')} FCFA`
                        : '—'}
                    </td>
                    <td className="num">
                      {r.pct !== null ? (
                        <span
                          className={`var-badge ${
                            r.diff > 0 ? 'var-up' : r.diff < 0 ? 'var-down' : 'var-flat'
                          }`}
                        >
                          {formatPct(r.pct)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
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
