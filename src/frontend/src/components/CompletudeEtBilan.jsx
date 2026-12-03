import React, { useState } from 'react';
import { API_BASE, formatXaf, getMondayOfSameWeek } from '../utils/format';
import SemaineSelector from './SemaineSelector';

export default function CompletudeEtBilan({ semaines }) {
  const [q4Date, setQ4Date] = useState(semaines[0] || '2026-10-05');
  const [q4Data, setQ4Data] = useState(null);
  const [q4Err, setQ4Err] = useState('');
  const [q4Loading, setQ4Loading] = useState(false);

  const [q5Form, setQ5Form] = useState({ annee: 2026, mois: 10 });
  const [q5Data, setQ5Data] = useState(null);
  const [q5Err, setQ5Err] = useState('');
  const [q5Loading, setQ5Loading] = useState(false);

  async function runQ4(targetDate) {
    setQ4Loading(true);
    setQ4Err('');
    try {
      const res = await fetch(`${API_BASE}/releves/manquants?date=${encodeURIComponent(targetDate)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erreur lors du contrôle');
      setQ4Data(json);
    } catch (error) {
      setQ4Err(error.message);
    } finally {
      setQ4Loading(false);
    }
  }

  function handleQ4Submit(e) {
    if (e) e.preventDefault();
    runQ4(q4Date);
  }

  async function handleQ5Action(mode) {
    setQ5Loading(true);
    setQ5Err('');
    try {
      const url =
        mode === 'generate'
          ? `${API_BASE}/rapports/mensuel`
          : `${API_BASE}/rapports/${q5Form.annee}/${q5Form.mois}`;
      const options =
        mode === 'generate'
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ annee: Number(q5Form.annee), mois: Number(q5Form.mois) })
            }
          : { method: 'GET' };
      const res = await fetch(url, options);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erreur lors du traitement du bilan');
      setQ5Data(json.rapport);
    } catch (error) {
      setQ5Err(error.message);
    } finally {
      setQ5Loading(false);
    }
  }

  const mondayFallback = getMondayOfSameWeek(q4Date);

  return (
    <div className="stack">
      <section className="card">
        <h2>Contrôle de complétude hebdomadaire</h2>
        <p className="card-subtitle">
          Vérifie si tous les marchés actifs ont bien remonté les prix des 80 produits pour une semaine donnée (4 800 relevés attendus).
        </p>

        <form onSubmit={handleQ4Submit}>
          <div className="form-grid">
            <SemaineSelector
              semaines={semaines}
              value={q4Date}
              onChange={setQ4Date}
            />
          </div>
          <div className="actions-row">
            <button type="submit" className="btn btn-primary" disabled={q4Loading}>
              {q4Loading ? 'Vérification...' : 'Vérifier la complétude'}
            </button>
          </div>
        </form>

        {q4Err && <div className="banner-error">{q4Err}</div>}

        {q4Data && (
          <>
            <div className="metrics-grid">
              <div className="metric-box">
                <div className="metric-label">Relevés attendus</div>
                <div className="metric-value">{q4Data.total_attendu.toLocaleString('fr-FR')}</div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Relevés reçus</div>
                <div className="metric-value">{q4Data.total_recu.toLocaleString('fr-FR')}</div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Manquants</div>
                <div className="metric-value">{q4Data.total_manquant.toLocaleString('fr-FR')}</div>
              </div>
            </div>

            {q4Data.total_recu === 0 && (
              <div className="banner-info">
                Aucun relevé enregistré pour le <strong>{q4Data.date}</strong>. Les relevés sont hebdomadaires (le lundi).
                {mondayFallback && mondayFallback !== q4Data.date && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="btn-inline"
                      onClick={() => {
                        setQ4Date(mondayFallback);
                        runQ4(mondayFallback);
                      }}
                    >
                      Basculer sur le lundi de cette semaine ({mondayFallback})
                    </button>
                  </>
                )}
              </div>
            )}

            {q4Data.total_manquant === 0 && q4Data.total_recu > 0 && (
              <div className="banner-success">
                Collecte complète à 100 % : aucun relevé manquant pour la semaine du {q4Data.date}.
              </div>
            )}

            {q4Data.total_manquant > 0 && q4Data.total_recu > 0 && (
              <div className="table-wrapper">
                <table>
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th>Marché</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q4Data.manquants.slice(0, 100).map((m) => (
                      <tr key={`${m.produit_id}-${m.marche_id}`}>
                        <td>{m.produit_nom} ({m.produit_id})</td>
                        <td>{m.marche_nom} ({m.marche_id})</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <section className="card">
        <h2>Bilan mensuel agrégé</h2>
        <p className="card-subtitle">
          Synthèse mensuelle des prix : indice global, panier moyen par marché et variations observées par produit.
        </p>

        <div className="form-grid">
          <div className="field">
            <label>Année</label>
            <input
              type="number"
              min="2022"
              max="2027"
              value={q5Form.annee}
              onChange={(e) => setQ5Form({ ...q5Form, annee: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Mois (1 à 12)</label>
            <input
              type="number"
              min="1"
              max="12"
              value={q5Form.mois}
              onChange={(e) => setQ5Form({ ...q5Form, mois: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="actions-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={q5Loading}
            onClick={() => handleQ5Action('generate')}
          >
            {q5Loading ? 'Calcul en cours...' : 'Générer le bilan mensuel'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={q5Loading}
            onClick={() => handleQ5Action('fetch')}
          >
            Consulter le bilan archivé
          </button>
        </div>

        {q5Err && <div className="banner-error">{q5Err}</div>}

        {q5Data && (
          <>
            <div className="metrics-grid">
              <div className="metric-box">
                <div className="metric-label">Période</div>
                <div className="metric-value">
                  {String(q5Data.mois).padStart(2, '0')}/{q5Data.annee}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Indice moyen global</div>
                <div className="metric-value">{formatXaf(q5Data.indice_global)}</div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Relevés analysés</div>
                <div className="metric-value">{q5Data.total_releves?.toLocaleString('fr-FR')}</div>
              </div>
            </div>

            <div className="two-col">
              <div className="table-wrapper">
                <h3>Panier moyen : Top 10 des marchés les plus chers</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Marché</th>
                      <th>Région</th>
                      <th className="num">Panier moyen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(q5Data.top_marches_chers || []).map((m) => (
                      <tr key={m.marche_id}>
                        <td>{m.nom}</td>
                        <td>{m.region}</td>
                        <td className="num">{formatXaf(m.prix_moyen_panier)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="table-wrapper">
                <h3>Variations de prix par produit (Top 10)</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th className="num">Min</th>
                      <th className="num">Moyen</th>
                      <th className="num">Max</th>
                      <th className="num">Amplitude</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(q5Data.variations || []).slice(0, 10).map((v) => (
                      <tr key={v.produit_id}>
                        <td>{v.nom}</td>
                        <td className="num">{formatXaf(v.prix_min)}</td>
                        <td className="num">{formatXaf(v.prix_moyen)}</td>
                        <td className="num">{formatXaf(v.prix_max)}</td>
                        <td className="num">{v.variation_pct} %</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
