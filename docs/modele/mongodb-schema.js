// ============================================================================
// P24 — ObservatoirePrix (IFT533)
// Schéma et index MongoDB 8.0 (Référentiel F2 & Rapports mensuels F3/Q5)
// ============================================================================

db = db.getSiblingDB('observatoire');

// 1. Collection : marches (60 marchés du Grand Nord)
db.createCollection('marches', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'nom', 'region', 'ville', 'actif'],
      properties: {
        _id: { bsonType: 'string', description: 'Identifiant métier ex: MRC-001' },
        nom: { bsonType: 'string' },
        region: { bsonType: 'string', enum: ['Adamaoua', 'Nord', 'Extrême-Nord'] },
        ville: { bsonType: 'string' },
        actif: { bsonType: 'bool' }
      }
    }
  }
});
db.marches.createIndex({ region: 1, actif: 1 });

// 2. Collection : produits (80 produits vivriers)
db.createCollection('produits', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'nom', 'categorie', 'unite'],
      properties: {
        _id: { bsonType: 'string', description: 'Identifiant métier ex: PRD-001' },
        nom: { bsonType: 'string' },
        categorie: { bsonType: 'string' },
        unite: { bsonType: 'string' }
      }
    }
  }
});
db.produits.createIndex({ categorie: 1 });

// 3. Collection : enqueteurs
db.createCollection('enqueteurs', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'nom', 'telephone', 'marches_assignes'],
      properties: {
        _id: { bsonType: 'string', description: 'Identifiant métier ex: ENQ-001' },
        nom: { bsonType: 'string' },
        telephone: { bsonType: 'string' },
        marches_assignes: { bsonType: 'array', items: { bsonType: 'string' } }
      }
    }
  }
});

// 4. Collection : rapports_mensuels (Agrégations Q5 / E6)
db.createCollection('rapports_mensuels', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['annee', 'mois', 'indice_global', 'variations', 'ecarts_marches'],
      properties: {
        annee: { bsonType: 'int' },
        mois: { bsonType: 'int', minimum: 1, maximum: 12 },
        indice_global: { bsonType: ['double', 'int'] },
        variations: { bsonType: 'array' },
        ecarts_marches: { bsonType: 'array' },
        top_marches_chers: { bsonType: 'array' },
        genere_at: { bsonType: 'date' }
      }
    }
  }
});
// Unicité d'un rapport par couple (annee, mois) pour rendre la génération idempotente
db.rapports_mensuels.createIndex({ annee: 1, mois: 1 }, { unique: true });

// 5. Collection : previsions (v2 — Prévisions évolutives à 104 semaines)
db.createCollection('previsions', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'produit_id',
        'marche_id',
        'horizon_semaines',
        'date_calcul',
        'points_historique_utilises',
        'methode',
        'serie'
      ],
      properties: {
        produit_id: { bsonType: 'string', description: 'Identifiant métier ex: PRD-001' },
        marche_id: { bsonType: 'string', description: 'Identifiant métier ex: MRC-001' },
        horizon_semaines: { bsonType: 'int', minimum: 1 },
        date_calcul: { bsonType: 'date' },
        points_historique_utilises: { bsonType: 'int', minimum: 1 },
        methode: { bsonType: 'string' },
        serie: {
          bsonType: 'array',
          items: {
            bsonType: 'object',
            required: ['semaine', 'date', 'prix_estime', 'intervalle_bas', 'intervalle_haut'],
            properties: {
              semaine: { bsonType: 'string' },
              date: { bsonType: 'string' },
              prix_estime: { bsonType: ['double', 'int'] },
              intervalle_bas: { bsonType: ['double', 'int'] },
              intervalle_haut: { bsonType: ['double', 'int'] }
            }
          }
        },
        metadonnees: { bsonType: 'object' }
      }
    }
  }
});
// Index unique pour garantir une seule prévision à jour par couple (produit_id, marche_id)
db.previsions.createIndex({ produit_id: 1, marche_id: 1 }, { unique: true });
db.previsions.createIndex({ date_calcul: 1 });
