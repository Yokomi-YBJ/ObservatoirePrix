# Cahier des charges
## ObservatoirePrix — Version 2.0

**Système d’observation et de prévision évolutive des prix des marchés vivriers**

| Élément | Détail |
|---------|--------|
| **Projet** | ObservatoirePrix (suite de P24 — IFT533) |
| **Version** | 2.0 |
| **Date** | Décembre 2026 |
| **Auteur** | YOKOMI BEYEA JOSAPHAT |
| **Base** | ObservatoirePrix v1.0 (https://github.com/Yokomi-YBJ/ObservatoirePrix) |

---

## 1. Contexte et objectifs

### 1.1 Contexte

La version 1.0 d’ObservatoirePrix permet de :
- collecter et stocker les relevés hebdomadaires de 80 produits sur 60 marchés (Adamaoua, Nord, Extrême-Nord) ;
- consulter l’évolution temporelle des prix ;
- comparer les marchés ;
- contrôler la complétude des collectes ;
- produire des rapports mensuels agrégés.

Elle ne propose **aucune fonction de prévision**.

### 1.2 Objectif de la v2

Ajouter un **module de prévision dynamique et évolutif** des prix, capable de :
1. Estimer les prix futurs sur un horizon de **2 ans (104 semaines)** ;
2. **S’actualiser automatiquement** à chaque nouveau relevé (ou de façon planifiée) ;
3. Exposer les prévisions via l’API et le tableau de bord existants ;
4. Conserver les performances et l’architecture NoSQL de la v1.

### 1.3 Bénéfices attendus

- Anticipation des tendances de prix pour les acteurs (collecteurs, décideurs, chercheurs).
- Détection précoce de dérives ou d’anomalies.
- Valorisation du projet académique et du portfolio (compétences data / prévision).

---

## 2. Périmètre fonctionnel

### 2.1 Fonctionnalités à livrer (Must have)

| ID | Fonctionnalité | Description |
|----|----------------|-------------|
| F1 | Calcul de prévision | Pour un couple (produit, marché), produire une série de prix estimés sur 104 semaines à partir de l’historique disponible |
| F2 | Actualisation évolutive | Lorsqu’un nouveau relevé est saisi (POST /releves), déclencher ou planifier le recalcul des prévisions concernées |
| F3 | Consultation des prévisions | Endpoint API permettant de récupérer historique + prévisions pour un produit/marché |
| F4 | Visualisation | Affichage sur le frontend : courbe historique + courbe de prévision (avec distinction visuelle) |
| F5 | Indicateurs de qualité | Pour chaque prévision : intervalle de confiance simple, nombre de points d’historique utilisés, date de dernier calcul |
| F6 | Recalcul manuel / batch | Possibilité de forcer le recalcul pour un produit, un marché ou l’ensemble |

### 2.2 Fonctionnalités souhaitables (Should have)

| ID | Fonctionnalité | Description |
|----|----------------|-------------|
| F7 | Comparaison multi-marchés | Prévisions côte à côte pour plusieurs marchés d’un même produit |
| F8 | Alertes de tendance | Signalement simple (hausse / baisse significative prévue) |
| F9 | Export | Export CSV/JSON des prévisions |

### 2.3 Hors périmètre (v2)

- Modèles de machine learning complexes (deep learning, ensembles lourds).
- Prévision multi-produits corrélés (modèles vectoriels).
- Interface mobile native.
- Authentification utilisateurs avancée (reste celle de la v1).

---

## 3. Exigences techniques

### 3.1 Architecture cible (extension de la v1)

```
┌─────────────────┐     ┌──────────────────────┐     ┌─────────────────────┐
│  Frontend React │────▶│  API Express (v1+)   │────▶│  Cassandra (relevés) │
│  + Chart.js     │     │  + module prévision  │     │  releves_par_marche  │
└─────────────────┘     └──────────┬───────────┘     └─────────────────────┘
                                   │
                                   ▼
                        ┌─────────────────────┐
                        │  MongoDB            │
                        │  - rapports_mensuels│
                        │  - previsions (NEW) │
                        └─────────────────────┘
```

### 3.2 Modèle de prévision (choix v2)

**Approche retenue pour la v2 (pragmatique et explicable) :**

1. **Moyenne mobile pondérée / régression linéaire simple** sur la série historique (fenêtre configurable, ex. 26 ou 52 dernières semaines).
2. Option d’ajout d’une **composante saisonnière** basique (moyenne des écarts par semaine de l’année si ≥ 2 ans d’historique).
3. Horizon fixe : **104 semaines**.
4. Les estimations sont **recalculées** (pas figées) dès que de nouveaux points arrivent → caractère **évolutif**.

Justification :  
- Compatible Node.js sans dépendance lourde.  
- Interprétable (utile en contexte académique et pour la confiance des utilisateurs).  
- Suffisant pour démontrer le principe d’actualisation dynamique.

Évolution possible ultérieure (v2.1+) : intégration d’une librairie type `prophet` (via Python microservice) ou d’un modèle ARIMA léger.

### 3.3 Stockage des prévisions (MongoDB)

Nouvelle collection `previsions` :

```js
{
  _id: ObjectId,
  produit_id: "PRD-001",
  marche_id: "MRC-001",
  horizon_semaines: 104,
  date_calcul: ISODate("2026-12-22T..."),
  points_historique_utilises: 120,
  methode: "regression_lineaire_saisonniere",
  serie: [
    { semaine: "2027-W01", date: "2027-01-04", prix_estime: 1250, intervalle_bas: 1180, intervalle_haut: 1320 },
    // ... 104 points
  ],
  metadonnees: {
    pente: 2.15,
    r2: 0.72,
    // ...
  }
}
```

Index recommandés : `(produit_id, marche_id)` unique.

### 3.4 API — Nouveaux endpoints

| Méthode | Endpoint | Description |
|---------|----------|-------------|
| GET | `/api/v1/previsions/:produit_id/:marche_id` | Historique + prévisions (paramètre optionnel `horizon`) |
| POST | `/api/v1/previsions/recalcul` | Forcer le recalcul (body : produit_id, marche_id ou "all") |
| GET | `/api/v1/previsions/status` | État des derniers calculs (pour monitoring) |

Comportement évolutif :
- Après un `POST /api/v1/releves` réussi, envoi d’un événement (ou appel asynchrone) pour mettre à jour la prévision du couple concerné.
- Ou job périodique (cron / setInterval) qui recalcule les prévisions « périmées » (ex. > 7 jours).

### 3.5 Frontend

- Sur la page d’évolution d’un produit/marché :  
  - courbe continue pour l’historique ;  
  - courbe en pointillés (ou autre style) pour la prévision ;  
  - légende claire + date de dernier calcul.
- Option d’afficher/masquer l’intervalle de confiance.

### 3.6 Contraintes non fonctionnelles

| Critère | Exigence |
|---------|----------|
| Performance | Calcul d’une prévision (1 produit × 1 marché) < 500 ms (p95) sur historique de 5 ans |
| Volume | Support des 80 × 60 = 4 800 séries potentielles |
| Idempotence | Recalculs multiples → même résultat pour les mêmes données d’entrée |
| Compatibilité | Ne pas casser les endpoints et le comportement de la v1 |
| Déploiement | Toujours via Docker Compose ; pas de nouvelle base obligatoire |

---

## 4. Exigences de données

- Utiliser exclusivement les relevés déjà présents dans Cassandra (`releves_par_marche`).
- Minimum de points d’historique pour lancer une prévision : **12 semaines** (configurable).
- En deçà : retourner un message explicite (« historique insuffisant ») plutôt qu’une prévision de mauvaise qualité.

---

## 5. Plan de réalisation proposé

| Phase | Contenu | Durée indicative |
|-------|---------|------------------|
| **P1** | Modèle de données MongoDB + service de calcul (régression + saisonnalité simple) | 1–2 semaines |
| **P2** | Endpoints API + déclenchement après saisie de relevé | 1 semaine |
| **P3** | Intégration frontend (graphique dual) | 1 semaine |
| **P4** | Tests (unitaires + intégration), documentation, démo | 1 semaine |
| **Total** | | ≈ 4–5 semaines |

---

## 6. Critères d’acceptation (recette)

1. Pour un produit/marché ayant ≥ 52 semaines d’historique, l’API retourne 104 points de prévision.
2. Après insertion d’un nouveau relevé, la prévision du couple est mise à jour (ou marquée à recalculer) dans un délai acceptable (< 1 min en mode asynchrone).
3. Le frontend affiche clairement historique + prévision.
4. Les performances de la v1 (Q1/Q2 < 200 ms p95) restent respectées.
5. Les tests automatisés couvrent au minimum le calcul et l’endpoint de consultation.
6. Le README et la documentation OpenAPI sont mis à jour.

---

## 7. Risques et points d’attention

| Risque | Mitigation |
|--------|------------|
| Qualité des prévisions limitée (modèle simple) | Documenter clairement les limites ; prévoir une évolution vers un modèle plus riche |
| Charge de recalcul (4 800 séries) | Recalcul à la demande + cache ; batch nocturne possible |
| Divergence historique / prévision | Afficher toujours la date de calcul et le nombre de points utilisés |
| Complexité additionnelle | Garder le module de prévision isolé (service dédié) pour ne pas alourdir le cœur v1 |

---

## 8. Livrables attendus

- Code source (branche `v2` ou tag `v2.0.0`)
- Documentation technique (modèle de prévision, endpoints, schéma MongoDB)
- Mise à jour du README
- Jeu de tests
- Démo scriptée (extension de `scripts/demo.sh`)

---

## 9. Références

- Dépôt v1 : https://github.com/Yokomi-YBJ/ObservatoirePrix  
- Architecture v1 : Cassandra (relevés) + MongoDB (référentiel & rapports) + React/Chart.js  
- Cours IFT533 — Bases de données non structurées (Université de Ngaoundéré)

---

**Document préparé pour servir de base de discussion et de planification de la v2.**
