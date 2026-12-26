import React from 'react';

export default function Dashboard({
  marchesCount,
  produitsCount,
  enqueteursCount,
  semainesCount,
  onNavigate
}) {
  return (
    <div className="stack">
      <section className="card">
        <h2>Vue d’ensemble du réseau d’observation</h2>
        <p className="card-subtitle">
          Suivi hebdomadaire des prix des produits vivriers sur les marchés de l’Adamaoua, du Nord et de l’Extrême-Nord.
        </p>

        <div className="metrics-grid">
          <div className="metric-box">
            <div className="metric-label">Marchés suivis</div>
            <div className="metric-value">{marchesCount || 60}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Produits vivriers</div>
            <div className="metric-value">{produitsCount || 80}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Enquêteurs actifs</div>
            <div className="metric-value">{enqueteursCount || 15}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Historique disponible</div>
            <div className="metric-value">
              5 ans ({semainesCount ? `${semainesCount} sem.` : '260 sem.'})
            </div>
          </div>
        </div>
      </section>

      <section className="quick-grid">
        <button type="button" className="quick-card" onClick={() => onNavigate('saisie')}>
          <h3>Saisir un relevé</h3>
          <p>Enregistrer le prix constaté sur un marché pour une semaine de collecte.</p>
        </button>
        <button type="button" className="quick-card" onClick={() => onNavigate('q1')}>
          <h3>Évolution &amp; prévisions</h3>
          <p>Tendances, prix de la semaine sur les marchés et prévisions du mois (jusqu’à 2 ans).</p>
        </button>
        <button type="button" className="quick-card" onClick={() => onNavigate('q2')}>
          <h3>Comparer les marchés</h3>
          <p>Identifier le marché le moins cher, le plus cher et filtrer par région.</p>
        </button>
        <button type="button" className="quick-card" onClick={() => onNavigate('q4q5')}>
          <h3>Complétude &amp; Bilan mensuel</h3>
          <p>Contrôler les relevés manquants et consulter les synthèses mensuelles.</p>
        </button>
      </section>
    </div>
  );
}
