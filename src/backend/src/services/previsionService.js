const { cassandra, cassandraClient, getMongoDb } = require('../config/db');

const DEFAULT_HORIZON_SEMAINES = 104;
const DEFAULT_MIN_POINTS = Number.parseInt(process.env.PREVISION_MIN_POINTS || '12', 10);
const DEFAULT_WINDOW_SEMAINES = Number.parseInt(process.env.PREVISION_FENETRE_SEMAINES || '52', 10);
const SEASONALITY_MIN_POINTS = 104; // 2 ans d'historique hebdomadaire
const DEFAULT_STALE_DAYS = Number.parseInt(process.env.PREVISION_STALE_DAYS || '7', 10);
const DEFAULT_REFRESH_INTERVAL_MS = Number.parseInt(
  process.env.PREVISION_REFRESH_INTERVAL_MS || String(24 * 60 * 60 * 1000),
  10
);

// État en mémoire pour le suivi des recalculs asynchrones (F2 / monitoring)
const asyncState = {
  pendingKeys: new Set(),
  lastTriggeredAt: null,
  lastCompletedAt: null,
  lastError: null,
  totalAsyncRuns: 0,
  totalAsyncErrors: 0
};

/**
 * Calcule la semaine ISO (ex. "2027-W01") à partir d'une date "YYYY-MM-DD".
 */
function getIsoWeekInfo(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const isoWeek = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return {
    isoYear,
    isoWeek,
    label: `${isoYear}-W${String(isoWeek).padStart(2, '0')}`
  };
}

/**
 * Ajoute un nombre de semaines à une date "YYYY-MM-DD" en UTC.
 */
function addWeeksIso(dateStr, weeks) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day + weeks * 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Régression linéaire simple par les moindres carrés (y = slope * x + intercept).
 */
function computeLinearRegression(xs, ys) {
  const n = xs.length;
  if (n < 2) {
    const val = n === 1 ? ys[0] : 0;
    return { slope: 0, intercept: val, r2: 0, residualStdDev: 0 };
  }

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = meanY - slope * meanX;

  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i];
    const err = ys[i] - pred;
    ssRes += err * err;
  }

  const r2 = syy === 0 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / syy));
  const dof = Math.max(1, n - 2);
  const residualStdDev = Math.sqrt(ssRes / dof);

  return { slope, intercept, r2, residualStdDev };
}

/**
 * Calcule une prévision évolutive sur un horizon donné (défaut : 104 semaines).
 * Fonction pure et idempotente : mêmes entrées → même sortie.
 */
function computePrevisionSerie(historique, options = {}) {
  const horizon = Number.parseInt(options.horizon ?? DEFAULT_HORIZON_SEMAINES, 10);
  const minPoints = Number.parseInt(options.minPoints ?? DEFAULT_MIN_POINTS, 10);
  const windowSize = Number.parseInt(options.windowSize ?? DEFAULT_WINDOW_SEMAINES, 10);
  const enableSeasonality = options.seasonality !== false;

  if (!Array.isArray(historique) || historique.length < minPoints) {
    const count = Array.isArray(historique) ? historique.length : 0;
    const err = new Error(
      `Historique insuffisant (${count} relevés disponibles, minimum requis : ${minPoints} semaines)`
    );
    err.status = 422;
    err.code = 'HISTORIQUE_INSUFFISANT';
    err.points_disponibles = count;
    err.minimum_requis = minPoints;
    throw err;
  }

  // Tri chronologique sans muter l'entrée
  const sorted = [...historique].sort((a, b) => a.date.localeCompare(b.date));
  const totalPoints = sorted.length;

  // 1. Fenêtre pour la tendance linéaire récente
  const effWindow = Math.max(minPoints, Math.min(windowSize, totalPoints));
  const regSlice = sorted.slice(-effWindow);
  const xsReg = regSlice.map((_, idx) => idx);
  const ysReg = regSlice.map((p) => Number(p.prix));
  const reg = computeLinearRegression(xsReg, ysReg);

  // 2. Composante saisonnière basique (écarts moyens par semaine ISO si ≥ 2 ans d'historique)
  const useSeasonality = enableSeasonality && totalPoints >= SEASONALITY_MIN_POINTS;
  const seasonalOffsets = {};
  let residualStdDev = reg.residualStdDev;

  if (useSeasonality) {
    const xsFull = sorted.map((_, idx) => idx);
    const ysFull = sorted.map((p) => Number(p.prix));
    const fullReg = computeLinearRegression(xsFull, ysFull);

    const buckets = new Map();
    for (let i = 0; i < totalPoints; i++) {
      const { isoWeek } = getIsoWeekInfo(sorted[i].date);
      const dev = ysFull[i] - (fullReg.intercept + fullReg.slope * i);
      if (!buckets.has(isoWeek)) {
        buckets.set(isoWeek, []);
      }
      buckets.get(isoWeek).push(dev);
    }

    // Moyenne par semaine ISO, centrée autour de 0 pour préserver la pente
    let sumMeans = 0;
    let countBuckets = 0;
    for (const [week, devs] of buckets.entries()) {
      const avg = devs.reduce((a, b) => a + b, 0) / devs.length;
      seasonalOffsets[week] = avg;
      sumMeans += avg;
      countBuckets++;
    }
    const globalOffset = countBuckets > 0 ? sumMeans / countBuckets : 0;
    for (const week of Object.keys(seasonalOffsets)) {
      seasonalOffsets[week] -= globalOffset;
    }

    // Recalcul de l'écart-type résiduel après désaisonnalisation sur la fenêtre
    let ssRes = 0;
    for (let i = 0; i < effWindow; i++) {
      const { isoWeek } = getIsoWeekInfo(regSlice[i].date);
      const seas = seasonalOffsets[isoWeek] || 0;
      const pred = reg.intercept + reg.slope * i + seas;
      const err = ysReg[i] - pred;
      ssRes += err * err;
    }
    residualStdDev = Math.sqrt(ssRes / Math.max(1, effWindow - 2));
  }

  // 3. Projection sur l'horizon demandé
  const lastDate = sorted[totalPoints - 1].date;
  const lastPrix = Number(sorted[totalPoints - 1].prix);
  const z95 = 1.96;
  const serie = [];

  for (let h = 1; h <= horizon; h++) {
    const date = addWeeksIso(lastDate, h);
    const { label: semaine, isoWeek } = getIsoWeekInfo(date);
    const seas = useSeasonality ? seasonalOffsets[isoWeek] || 0 : 0;
    const rawPred = reg.intercept + reg.slope * (effWindow - 1 + h) + seas;
    const prixEstime = Math.max(1, Math.round(rawPred));

    // Élargissement progressif et modéré de l'intervalle avec l'horizon
    const margin = Math.max(0, Math.round(z95 * residualStdDev * (1 + 0.005 * h)));
    const intervalleBas = Math.max(0, prixEstime - margin);
    const intervalleHaut = prixEstime + margin;

    serie.push({
      semaine,
      date,
      prix_estime: prixEstime,
      intervalle_bas: intervalleBas,
      intervalle_haut: intervalleHaut
    });
  }

  // 4. Alerte de tendance (F8)
  const endPrix = serie.length > 0 ? serie[serie.length - 1].prix_estime : lastPrix;
  const variationPrevuePct =
    lastPrix > 0 ? Number((((endPrix - lastPrix) / lastPrix) * 100).toFixed(2)) : 0;
  let tendance = 'stable';
  if (variationPrevuePct >= 10) {
    tendance = 'hausse';
  } else if (variationPrevuePct <= -10) {
    tendance = 'baisse';
  }

  return {
    horizon_semaines: horizon,
    points_historique_utilises: totalPoints,
    methode: useSeasonality ? 'regression_lineaire_saisonniere' : 'regression_lineaire_simple',
    serie,
    metadonnees: {
      pente: Number(reg.slope.toFixed(4)),
      ordonnee_origine: Number(reg.intercept.toFixed(2)),
      r2: Number(reg.r2.toFixed(4)),
      ecart_type_residuel: Number(residualStdDev.toFixed(2)),
      fenetre_semaines: effWindow,
      saisonnalite_active: useSeasonality,
      derniere_date_historique: lastDate,
      dernier_prix_historique: lastPrix,
      tendance,
      variation_prevue_pct: variationPrevuePct
    }
  };
}

/**
 * Convertit une série de prévisions au format CSV (F9).
 */
function formatPrevisionCsv(produitId, marcheId, serie) {
  const header = 'produit_id,marche_id,semaine,date,prix_estime,intervalle_bas,intervalle_haut';
  const rows = serie.map(
    (pt) =>
      `${produitId},${marcheId},${pt.semaine},${pt.date},${pt.prix_estime},${pt.intervalle_bas},${pt.intervalle_haut}`
  );
  return [header, ...rows].join('\n');
}

/**
 * Évalue la précision du modèle (backtesting) en comparant les prix réels
 * d'une période passée à la prévision qu'aurait calculée le système avant cette période.
 */
function computeBacktest(historique, options = {}) {
  const minPoints = Number.parseInt(options.minPoints ?? DEFAULT_MIN_POINTS, 10);
  const windowSize = Number.parseInt(options.windowSize ?? DEFAULT_WINDOW_SEMAINES, 10);
  const enableSeasonality = options.seasonality !== false;
  const requestedHorizon = Number.parseInt(options.horizon ?? '12', 10);
  const horizon = Math.max(1, Math.min(104, Number.isFinite(requestedHorizon) ? requestedHorizon : 12));

  if (!Array.isArray(historique) || historique.length < minPoints + 1) {
    const count = Array.isArray(historique) ? historique.length : 0;
    const err = new Error(
      `Historique insuffisant pour le backtesting (${count} relevés, minimum requis : ${minPoints + 1})`
    );
    err.status = 422;
    err.code = 'HISTORIQUE_INSUFFISANT';
    err.points_disponibles = count;
    err.minimum_requis = minPoints + 1;
    throw err;
  }

  const sorted = [...historique].sort((a, b) => a.date.localeCompare(b.date));
  const maxTestLen = Math.max(1, sorted.length - minPoints);
  const testLen = Math.min(horizon, maxTestLen);
  const splitIndex = sorted.length - testLen;

  const train = sorted.slice(0, splitIndex);
  const actual = sorted.slice(splitIndex);

  const forecast = computePrevisionSerie(train, {
    horizon: testLen,
    minPoints,
    windowSize,
    seasonality: enableSeasonality
  });

  let sumAbsErr = 0;
  let sumSqErr = 0;
  let sumAbsPctErr = 0;
  let sumErr = 0;
  let insideIc = 0;

  const comparaison = actual.map((pt, idx) => {
    const pred = forecast.serie[idx];
    const prixReel = Number(pt.prix);
    const prixEstime = pred.prix_estime;
    const erreurFcfa = prixReel - prixEstime;
    const erreurAbs = Math.abs(erreurFcfa);
    const erreurPct = prixReel > 0 ? Number(((erreurFcfa / prixReel) * 100).toFixed(2)) : 0;
    const dansIntervalle = prixReel >= pred.intervalle_bas && prixReel <= pred.intervalle_haut;

    sumAbsErr += erreurAbs;
    sumSqErr += erreurFcfa * erreurFcfa;
    sumAbsPctErr += Math.abs(erreurPct);
    sumErr += erreurFcfa;
    if (dansIntervalle) insideIc++;

    return {
      semaine: pred.semaine,
      date: pt.date,
      prix_reel: prixReel,
      prix_estime: prixEstime,
      intervalle_bas: pred.intervalle_bas,
      intervalle_haut: pred.intervalle_haut,
      erreur_fcfa: erreurFcfa,
      erreur_pct: erreurPct,
      dans_intervalle: dansIntervalle
    };
  });

  const n = comparaison.length;
  const mae = Number((sumAbsErr / n).toFixed(2));
  const rmse = Number(Math.sqrt(sumSqErr / n).toFixed(2));
  const mapePct = Number((sumAbsPctErr / n).toFixed(2));
  const biaisFcfa = Number((sumErr / n).toFixed(2));
  const tauxCouvertureIcPct = Number(((insideIc / n) * 100).toFixed(1));

  let recommandation =
    'Le modèle est bien calibré sur cette période (marge d’erreur faible et cohérente).';
  if (mapePct > 15) {
    recommandation =
      'Erreur élevée (MAPE > 15 %) : essayez de réduire la fenêtre (26 sem.) pour suivre plus vite la tendance récente, ou d’activer/désactiver la saisonnalité.';
  } else if (Math.abs(biaisFcfa) > mae * 0.6 && mae > 0) {
    recommandation =
      biaisFcfa > 0
        ? 'Le modèle a tendance à sous-estimer les prix réels : une fenêtre plus courte (26 sem.) peut mieux capter une hausse récente.'
        : 'Le modèle a tendance à surestimer les prix réels : essayez une fenêtre plus longue (104 sem.) ou vérifiez la saisonnalité.';
  } else if (tauxCouvertureIcPct < 70) {
    recommandation =
      'Beaucoup de prix réels sortent de l’intervalle de confiance : la volatilité récente est forte, privilégiez la prudence sur les horizons longs.';
  }

  return {
    periode_test: {
      date_debut: actual[0].date,
      date_fin: actual[n - 1].date,
      nb_semaines: n
    },
    parametres: {
      fenetre_semaines: forecast.metadonnees.fenetre_semaines,
      saisonnalite_active: forecast.metadonnees.saisonnalite_active,
      methode: forecast.methode,
      points_entrainement: train.length
    },
    metriques: {
      mae_fcfa: mae,
      rmse_fcfa: rmse,
      mape_pct: mapePct,
      biais_fcfa: biaisFcfa,
      taux_couverture_ic_pct: tauxCouvertureIcPct,
      points_dans_ic: insideIc
    },
    recommandation,
    comparaison
  };
}

/**
 * Évalue la précision prédictive d'un couple (produit_id, marche_id) à partir de Cassandra.
 */
async function evaluerPrevision(produitId, marcheId, options = {}) {
  const start = process.hrtime.bigint();
  const historique = await fetchHistorique(produitId, marcheId);
  const backtest = computeBacktest(historique, options);
  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;

  return {
    produit_id: produitId,
    marche_id: marcheId,
    latency_ms: Number(latencyMs.toFixed(2)),
    ...backtest
  };
}

/**
 * Lit l'historique d'un couple (produit_id, marche_id) dans Cassandra (releves_par_marche).
 */
async function fetchHistorique(produitId, marcheId) {
  const result = await cassandraClient.execute(
    'SELECT date, prix FROM releves_par_marche WHERE produit_id = ? AND marche_id = ?',
    [produitId, marcheId],
    { prepare: true, consistency: cassandra.types.consistencies.quorum }
  );

  return result.rows.map((row) => ({
    date: row.date.toString(),
    prix: row.prix
  }));
}

/**
 * Calcule et sauvegarde la prévision dans MongoDB (upsert idempotent).
 */
async function calculerEtSauvegarderPrevision(produitId, marcheId, options = {}) {
  const start = process.hrtime.bigint();
  const historique = await fetchHistorique(produitId, marcheId);
  const computed = computePrevisionSerie(historique, {
    ...options,
    horizon: options.horizon || DEFAULT_HORIZON_SEMAINES
  });
  const dateCalcul = new Date();
  const doc = {
    produit_id: produitId,
    marche_id: marcheId,
    horizon_semaines: computed.horizon_semaines,
    date_calcul: dateCalcul,
    points_historique_utilises: computed.points_historique_utilises,
    methode: computed.methode,
    serie: computed.serie,
    metadonnees: computed.metadonnees
  };

  const db = getMongoDb();
  await db.collection('previsions').replaceOne(
    { produit_id: produitId, marche_id: marcheId },
    doc,
    { upsert: true }
  );

  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
  return {
    prevision: doc,
    historique,
    latency_ms: Number(latencyMs.toFixed(2))
  };
}

/**
 * Consulte l'historique et la prévision d'un couple (produit_id, marche_id).
 * Calcule et persiste la prévision si elle est absente de MongoDB.
 */
async function obtenirPrevisionAvecHistorique(produitId, marcheId, options = {}) {
  const start = process.hrtime.bigint();
  const requestedHorizon = options.horizon
    ? Math.max(1, Math.min(208, Number.parseInt(options.horizon, 10) || DEFAULT_HORIZON_SEMAINES))
    : DEFAULT_HORIZON_SEMAINES;

  const db = getMongoDb();
  const [historique, existing] = await Promise.all([
    fetchHistorique(produitId, marcheId),
    db.collection('previsions').findOne({ produit_id: produitId, marche_id: marcheId })
  ]);

  let prevision = existing;
  let calculee = false;

  if (!prevision || options.force || (prevision.horizon_semaines || 0) < requestedHorizon) {
    const computed = computePrevisionSerie(historique, {
      ...options,
      horizon: Math.max(DEFAULT_HORIZON_SEMAINES, requestedHorizon)
    });
    prevision = {
      produit_id: produitId,
      marche_id: marcheId,
      horizon_semaines: computed.horizon_semaines,
      date_calcul: new Date(),
      points_historique_utilises: computed.points_historique_utilises,
      methode: computed.methode,
      serie: computed.serie,
      metadonnees: computed.metadonnees
    };
    await db.collection('previsions').replaceOne(
      { produit_id: produitId, marche_id: marcheId },
      prevision,
      { upsert: true }
    );
    calculee = true;
  }

  const serieSlice = prevision.serie.slice(0, requestedHorizon);
  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;

  return {
    produit_id: produitId,
    marche_id: marcheId,
    horizon_semaines: serieSlice.length,
    date_calcul: prevision.date_calcul,
    points_historique_utilises: prevision.points_historique_utilises,
    methode: prevision.methode,
    metadonnees: prevision.metadonnees,
    cache: !calculee,
    latency_ms: Number(latencyMs.toFixed(2)),
    historique,
    serie: serieSlice
  };
}

/**
 * Recalcul manuel ou par lot (un couple, un produit, un marché, ou tous).
 */
async function recalculerBatch({ produit_id, marche_id, all, onlyStale, staleDays } = {}) {
  const start = process.hrtime.bigint();
  const db = getMongoDb();

  let pairs = [];
  const isAll = all === true || produit_id === 'all' || marche_id === 'all';

  if (isAll || (!produit_id && !marche_id)) {
    const [produits, marches] = await Promise.all([
      db.collection('produits').find({}, { projection: { _id: 1 } }).toArray(),
      db.collection('marches').find({}, { projection: { _id: 1 } }).toArray()
    ]);
    for (const p of produits) {
      for (const m of marches) {
        pairs.push([p._id, m._id]);
      }
    }
  } else if (produit_id && !marche_id) {
    const marches = await db.collection('marches').find({}, { projection: { _id: 1 } }).toArray();
    pairs = marches.map((m) => [produit_id, m._id]);
  } else if (!produit_id && marche_id) {
    const produits = await db.collection('produits').find({}, { projection: { _id: 1 } }).toArray();
    pairs = produits.map((p) => [p._id, marche_id]);
  } else {
    pairs = [[produit_id, marche_id]];
  }

  if (onlyStale) {
    const cutoff = new Date(Date.now() - (staleDays || DEFAULT_STALE_DAYS) * 86400000);
    const freshDocs = await db
      .collection('previsions')
      .find({ date_calcul: { $gte: cutoff } }, { projection: { produit_id: 1, marche_id: 1 } })
      .toArray();
    const freshSet = new Set(freshDocs.map((d) => `${d.produit_id}::${d.marche_id}`));
    pairs = pairs.filter(([p, m]) => !freshSet.has(`${p}::${m}`));
  }

  let succes = 0;
  let ignores = 0;
  let erreurs = 0;
  const detailsErreurs = [];

  // Concurrence bornée pour préserver les performances de la v1
  const CONCURRENCY = 8;
  for (let i = 0; i < pairs.length; i += CONCURRENCY) {
    const chunk = pairs.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async ([pId, mId]) => {
        try {
          await calculerEtSauvegarderPrevision(pId, mId);
          succes++;
        } catch (err) {
          if (err.code === 'HISTORIQUE_INSUFFISANT') {
            ignores++;
          } else {
            erreurs++;
            if (detailsErreurs.length < 10) {
              detailsErreurs.push({ produit_id: pId, marche_id: mId, error: err.message });
            }
          }
        }
      })
    );
  }

  const latencyMs = Number(process.hrtime.bigint() - start) / 1e6;
  return {
    total_cibles: pairs.length,
    recalcules: succes,
    ignores_historique_insuffisant: ignores,
    erreurs,
    latency_ms: Number(latencyMs.toFixed(2)),
    details_erreurs: detailsErreurs
  };
}

/**
 * État de monitoring des prévisions (GET /api/v1/previsions/status).
 */
async function getPrevisionsStatus() {
  const db = getMongoDb();
  const col = db.collection('previsions');
  const staleCutoff = new Date(Date.now() - DEFAULT_STALE_DAYS * 86400000);

  const [total, perimees, lastDoc, oldestDoc, totalProduits, totalMarches] = await Promise.all([
    col.countDocuments(),
    col.countDocuments({ date_calcul: { $lt: staleCutoff } }),
    col.findOne({}, { sort: { date_calcul: -1 }, projection: { date_calcul: 1, produit_id: 1, marche_id: 1 } }),
    col.findOne({}, { sort: { date_calcul: 1 }, projection: { date_calcul: 1, produit_id: 1, marche_id: 1 } }),
    db.collection('produits').countDocuments(),
    db.collection('marches').countDocuments()
  ]);

  return {
    total_previsions: total,
    total_series_potentielles: totalProduits * totalMarches,
    previsions_perimees: perimees,
    seuil_peremption_jours: DEFAULT_STALE_DAYS,
    horizon_defaut_semaines: DEFAULT_HORIZON_SEMAINES,
    minimum_points_historique: DEFAULT_MIN_POINTS,
    derniere_date_calcul: lastDoc ? lastDoc.date_calcul : null,
    dernier_couple: lastDoc ? { produit_id: lastDoc.produit_id, marche_id: lastDoc.marche_id } : null,
    plus_ancienne_date_calcul: oldestDoc ? oldestDoc.date_calcul : null,
    recalcul_asynchrone: {
      en_cours: asyncState.pendingKeys.size,
      total_executions: asyncState.totalAsyncRuns,
      total_erreurs: asyncState.totalAsyncErrors,
      dernier_declenchement: asyncState.lastTriggeredAt,
      derniere_completion: asyncState.lastCompletedAt,
      derniere_erreur: asyncState.lastError
    }
  };
}

/**
 * Déclenche un recalcul asynchrone non bloquant après un POST /api/v1/releves.
 * Coalesce les demandes simultanées sur le même couple (produit_id, marche_id).
 */
function planifierRecalculAsync(produitId, marcheId) {
  const key = `${produitId}::${marcheId}`;
  asyncState.lastTriggeredAt = new Date().toISOString();

  if (asyncState.pendingKeys.has(key)) {
    return false;
  }

  asyncState.pendingKeys.add(key);
  setImmediate(async () => {
    try {
      await calculerEtSauvegarderPrevision(produitId, marcheId);
      asyncState.totalAsyncRuns++;
      asyncState.lastCompletedAt = new Date().toISOString();
    } catch (err) {
      if (err.code !== 'HISTORIQUE_INSUFFISANT') {
        asyncState.totalAsyncErrors++;
        asyncState.lastError = `${key}: ${err.message}`;
        console.warn(`[Previsions] Échec recalcul asynchrone pour ${key}:`, err.message);
      }
    } finally {
      asyncState.pendingKeys.delete(key);
    }
  });
  return true;
}

/**
 * Démarre le job périodique de rafraîchissement des prévisions périmées (> 7 jours).
 */
function lancerJobPeriodique(intervalMs = DEFAULT_REFRESH_INTERVAL_MS) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    return () => {};
  }
  const timer = setInterval(async () => {
    try {
      const res = await recalculerBatch({ all: true, onlyStale: true });
      if (res.recalcules > 0) {
        console.log(
          `[Previsions] Job périodique : ${res.recalcules} prévisions actualisées (${res.latency_ms} ms).`
        );
      }
    } catch (err) {
      console.warn('[Previsions] Erreur job périodique:', err.message);
    }
  }, intervalMs);

  // Ne pas empêcher l'arrêt propre de Node.js
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return () => clearInterval(timer);
}

module.exports = {
  DEFAULT_HORIZON_SEMAINES,
  DEFAULT_MIN_POINTS,
  DEFAULT_WINDOW_SEMAINES,
  SEASONALITY_MIN_POINTS,
  getIsoWeekInfo,
  addWeeksIso,
  computeLinearRegression,
  computePrevisionSerie,
  computeBacktest,
  formatPrevisionCsv,
  fetchHistorique,
  calculerEtSauvegarderPrevision,
  obtenirPrevisionAvecHistorique,
  evaluerPrevision,
  recalculerBatch,
  getPrevisionsStatus,
  planifierRecalculAsync,
  lancerJobPeriodique
};
