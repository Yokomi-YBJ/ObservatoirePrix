import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE } from './utils/format';
import Dashboard from './components/Dashboard';
import SaisieForm from './components/SaisieForm';
import Q1Evolution from './components/Q1Evolution';
import Q2Q3Comparaison from './components/Q2Q3Comparaison';
import CompletudeEtBilan from './components/CompletudeEtBilan';

const TABS = [
  ['dashboard', 'Tableau de bord'],
  ['saisie', 'Saisir un relevé'],
  ['q1', 'Évolution des prix'],
  ['q2', 'Comparer les marchés'],
  ['q4q5', 'Complétude & Bilan mensuel']
];

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [apiOnline, setApiOnline] = useState(false);
  const [produits, setProduits] = useState([]);
  const [marches, setMarches] = useState([]);
  const [enqueteurs, setEnqueteurs] = useState([]);
  const [semaines, setSemaines] = useState([]);

  const loadSemaines = useCallback(async () => {
    try {
      const sRes = await fetch(`${API_BASE}/releves/semaines`);
      if (sRes.ok) {
        const json = await sRes.json();
        setSemaines(json.semaines || []);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    async function loadInitialData() {
      try {
        const [hRes, pRes, mRes, eRes, sRes] = await Promise.all([
          fetch(`${API_BASE}/health`),
          fetch(`${API_BASE}/produits`),
          fetch(`${API_BASE}/marches`),
          fetch(`${API_BASE}/enqueteurs`),
          fetch(`${API_BASE}/releves/semaines`)
        ]);
        setApiOnline(hRes.ok);
        if (pRes.ok) setProduits((await pRes.json()).data || []);
        if (mRes.ok) setMarches((await mRes.json()).data || []);
        if (eRes.ok) setEnqueteurs((await eRes.json()).data || []);
        if (sRes.ok) setSemaines((await sRes.json()).semaines || []);
      } catch {
        setApiOnline(false);
      }
    }
    loadInitialData();
  }, []);

  const marcheMap = useMemo(() => Object.fromEntries(marches.map((m) => [m._id, m])), [marches]);
  const produitMap = useMemo(() => Object.fromEntries(produits.map((p) => [p._id, p])), [produits]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>Observatoire des Prix Vivriers (Grand Nord Cameroun)</h1>
          <p>Suivi hebdomadaire sur 60 marchés (Adamaoua, Nord, Extrême-Nord)</p>
        </div>
        <div className="topbar-controls">
          <div className="status-pill">
            <span className={`status-dot ${apiOnline ? '' : 'offline'}`} />
            <span>{apiOnline ? 'Système connecté' : 'Hors ligne'}</span>
          </div>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Navigation principale">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`tab-btn ${activeTab === id ? 'active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {activeTab === 'dashboard' && (
        <Dashboard
          marchesCount={marches.length}
          produitsCount={produits.length}
          enqueteursCount={enqueteurs.length}
          semainesCount={semaines.length}
          onNavigate={setActiveTab}
        />
      )}
      {activeTab === 'saisie' && (
        <SaisieForm
          produits={produits}
          marches={marches}
          enqueteurs={enqueteurs}
          onReleveSaved={loadSemaines}
        />
      )}
      {activeTab === 'q1' && (
        <Q1Evolution
          produits={produits}
          marches={marches}
          produitMap={produitMap}
          marcheMap={marcheMap}
        />
      )}
      {activeTab === 'q2' && (
        <Q2Q3Comparaison
          produits={produits}
          marcheMap={marcheMap}
          semaines={semaines}
        />
      )}
      {activeTab === 'q4q5' && <CompletudeEtBilan semaines={semaines} />}
    </div>
  );
}
