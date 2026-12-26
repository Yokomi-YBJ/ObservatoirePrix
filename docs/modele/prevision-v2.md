# Documentation technique — Module de prévision v2.0

## 1. Objectif

Le module de prévision évolutive d’**ObservatoirePrix v2.0** estime l’évolution future des prix vivriers sur un horizon par défaut de **104 semaines (2 ans)** à partir de l’historique stocké dans Cassandra (`releves_par_marche`). Les prévisions sont stockées et mises en cache dans MongoDB (`previsions`), puis actualisées automatiquement à chaque nouveau relevé.

## 2. Modèle mathématique retenu

Implémenté dans [previsionService.js](../../src/backend/src/services/previsionService.js), sans dépendance externe lourde :

1. **Régression linéaire simple** par les moindres carrés sur une fenêtre glissante récente (défaut : `52` dernières semaines, configurable via `PREVISION_FENETRE_SEMAINES`).
2. **Composante saisonnière basique** activée automatiquement lorsque la série historique dispose d’au moins **104 semaines (2 ans)** : écarts moyens centrés par numéro de semaine ISO (`1..53`) calculés par rapport à la tendance linéaire globale.
3. **Intervalle de confiance à 95 %** : `prix_estime ± round(1.96 * σ_résiduel * (1 + 0.005 * h))`, avec plancher à `0` pour la borne inférieure.
4. **Seuil minimal d’historique** : `12` semaines (configurable via `PREVISION_MIN_POINTS`). En deçà, l’API retourne HTTP `422` avec le code `HISTORIQUE_INSUFFISANT`.
5. **Alerte de tendance (F8)** :
   - `hausse` si la variation estimée sur l’horizon est `>= +10 %`
   - `baisse` si la variation estimée sur l’horizon est `<= -10 %`
   - `stable` sinon

## 3. Schéma MongoDB (`previsions`)

Index :
- `{ produit_id: 1, marche_id: 1 }` (**unique**) — garantit une seule prévision à jour par couple.
- `{ date_calcul: 1 }` — accélère le repérage des prévisions périmées (> 7 jours).

```json
{
  "produit_id": "PRD-001",
  "marche_id": "MRC-001",
  "horizon_semaines": 104,
  "date_calcul": "2026-12-26T18:00:00.000Z",
  "points_historique_utilises": 260,
  "methode": "regression_lineaire_saisonniere",
  "serie": [
    {
      "semaine": "2027-W01",
      "date": "2027-01-04",
      "prix_estime": 26750,
      "intervalle_bas": 25410,
      "intervalle_haut": 28090
    }
  ],
  "metadonnees": {
    "pente": 12.3456,
    "ordonnee_origine": 24100.5,
    "r2": 0.7241,
    "ecart_type_residuel": 680.12,
    "fenetre_semaines": 52,
    "saisonnalite_active": true,
    "derniere_date_historique": "2026-12-28",
    "dernier_prix_historique": 26500,
    "tendance": "hausse",
    "variation_prevue_pct": 11.42
  }
}
```

## 4. Endpoints API v2

| Méthode | Endpoint | Description |
|---------|----------|-------------|
| `GET` | `/api/v1/previsions/:produit_id/:marche_id` | Retourne historique + prévisions. Params optionnels : `horizon` (1..208), `force=true`, `format=csv`. |
| `POST` | `/api/v1/previsions/recalcul` | Force le recalcul (body : `{ produit_id, marche_id }`, `{ produit_id }`, `{ marche_id }`, `{ all: true }`, option `only_stale`). |
| `GET` | `/api/v1/previsions/status` | Retourne les statistiques de cache, péremption et file asynchrone. |

## 5. Actualisation évolutive

- **Déclenchement temps réel (asynchrone)** : chaque `POST /api/v1/releves` réussi planifie un recalcul non bloquant (`setImmediate`) avec déduplication par couple `(produit_id, marche_id)`. La réponse de saisie n’est pas ralentie et expose `prevision_recalcul_planifie`.
- **Job périodique** : un `setInterval` (défaut : 24 h, configurable via `PREVISION_REFRESH_INTERVAL_MS`) recalcule les prévisions dont `date_calcul` dépasse `PREVISION_STALE_DAYS` (défaut : 7 jours).

## 6. Limites connues et évolutions futures

- Le modèle linéaire + saisonnalité simple est **explicable et rapide** (< 30 ms sur 260 points), mais ne capture pas les ruptures brutales, chocs climatiques ou corrélations inter-produits.
- Évolution possible (v2.1+) : microservice Python léger avec `Prophet` ou `SARIMAX` pour comparer la qualité prédictive (MAE / RMSE) avec le modèle de référence Node.js.
