import React, { useMemo, useState } from 'react';
import { API_BASE, formatXaf, getMondayOfSameWeek, groupBy } from '../utils/format';

export default function SaisieForm({ produits, marches, enqueteurs, onReleveSaved }) {
  const [form, setForm] = useState({
    produit_id: 'PRD-001',
    marche_id: 'MRC-001',
    date: '2026-10-05',
    prix: '26500',
    enqueteur_id: 'ENQ-001',
    consistency: 'QUORUM'
  });
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const marchesParRegion = useMemo(() => groupBy(marches, 'region'), [marches]);
  const produitsParCategorie = useMemo(() => groupBy(produits, 'categorie'), [produits]);

  const lundiSemaine = getMondayOfSameWeek(form.date);
  const isNotMonday = lundiSemaine && lundiSemaine !== form.date;

  async function handleSubmit(e, doubleTest = false) {
    if (e) e.preventDefault();
    setLoading(true);
    setErr('');
    setRes(null);
    try {
      const payload = {
        produit_id: form.produit_id,
        marche_id: form.marche_id,
        date: form.date,
        prix: Number.parseInt(form.prix, 10),
        enqueteur_id: form.enqueteur_id
      };
      const headers = {
        'Content-Type': 'application/json',
        'x-consistency-level': form.consistency
      };

      if (doubleTest) {
        const [r1, r2] = await Promise.all([
          fetch(`${API_BASE}/releves`, { method: 'POST', headers, body: JSON.stringify(payload) }),
          fetch(`${API_BASE}/releves`, { method: 'POST', headers, body: JSON.stringify(payload) })
        ]);
        const [j1, j2] = await Promise.all([r1.json(), r2.json()]);
        if (!r1.ok || !r2.ok) throw new Error(j1.error || j2.error || 'Erreur lors du test concurrent');
        setRes({
          ...j2,
          message: `Double saisie simultanée traitée sans doublon (${j1.latency_ms} ms / ${j2.latency_ms} ms).`,
          tech: `LOGGED BATCH idempotent (${j2.consistency}) sur releves_par_marche et releves_par_date`
        });
      } else {
        const response = await fetch(`${API_BASE}/releves`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || 'Impossible d’enregistrer le relevé');
        setRes({
          ...json,
          message: `Relevé enregistré : ${formatXaf(json.releve.prix)} le ${json.releve.date}.`,
          tech: `LOGGED BATCH (${json.consistency}) exécuté en ${json.latency_ms} ms vers releves_par_marche et releves_par_date`
        });
      }
      if (onReleveSaved) onReleveSaved();
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card">
      <h2>Saisir un relevé de prix</h2>
      <p className="card-subtitle">
        Enregistrement d’un prix constaté sur le terrain. Si un relevé existe déjà pour le même produit, le même marché et la même date, il est simplement mis à jour.
      </p>

      <form onSubmit={(e) => handleSubmit(e, false)}>
        <div className="form-grid">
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
            <label>Date de collecte</label>
            <input
              type="date"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label>Prix constaté (FCFA)</label>
            <input
              type="number"
              min="1"
              step="1"
              value={form.prix}
              onChange={(e) => setForm({ ...form, prix: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label>Enquêteur</label>
            <select
              value={form.enqueteur_id}
              onChange={(e) => setForm({ ...form, enqueteur_id: e.target.value })}
            >
              {enqueteurs.map((enq) => (
                <option key={enq._id} value={enq._id}>
                  {enq.nom} ({enq._id})
                </option>
              ))}
            </select>
          </div>

        </div>

        {isNotMonday && (
          <div className="banner-info">
            Les collectes habituelles ont lieu le lundi.{' '}
            <button
              type="button"
              className="btn-inline"
              onClick={() => setForm({ ...form, date: lundiSemaine })}
            >
              Utiliser le lundi de cette semaine ({lundiSemaine})
            </button>
          </div>
        )}

        <div className="actions-row">
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Enregistrement...' : 'Enregistrer le relevé'}
          </button>
        </div>
      </form>

      {res && (
        <div className="banner-success">
          <div>{res.message}</div>
        </div>
      )}
      {err && <div className="banner-error">{err}</div>}
    </section>
  );
}
