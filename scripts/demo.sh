#!/usr/bin/env bash
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"

echo "=================================================================="
echo " P24 — ObservatoirePrix : Démonstration complète (IFT533)"
echo "=================================================================="

echo ""
echo "[1/6] Vérification de la stack Docker..."
docker compose ps

echo ""
echo "[2/6] Vérification de l'API Express..."
curl -sf "${API_URL}/api/v1/health"
echo ""

echo ""
echo "[3/6] Vérification du jeu de données (1,248 M relevés)..."
MAR_COUNT=$(curl -sf "${API_URL}/api/v1/marches" | node -e "const fs=require('fs');const d=JSON.parse(fs.readFileSync(0,'utf8'));console.log(d.count||0);")
Q1_COUNT=$(curl -sf "${API_URL}/api/v1/releves/evolution?produit_id=PRD-001&marche_id=MRC-001" | node -e "const fs=require('fs');const d=JSON.parse(fs.readFileSync(0,'utf8'));console.log(d.count||0);")

if [ "${MAR_COUNT}" -ge 60 ] && [ "${Q1_COUNT}" -ge 250 ]; then
  echo "Données déjà chargées (${MAR_COUNT} marchés, ${Q1_COUNT} semaines pour PRD-001/MRC-001) — seed ignoré."
else
  echo "Données absentes ou incomplètes -> lancement de npm run seed..."
  npm run seed
fi

echo ""
echo "[4/6] Démonstration des requêtes métier F4 & Q1–Q5 :"

echo "-> F4 : Saisie d'un relevé (LOGGED BATCH + upsert idempotent)"
curl -sf -X POST "${API_URL}/api/v1/releves" \
  -H "Content-Type: application/json" \
  -d '{"produit_id":"PRD-001","marche_id":"MRC-001","date":"2026-10-05","prix":26500,"enqueteur_id":"ENQ-001"}'
echo ""

echo "-> Q1 : Évolution PRD-001 sur MRC-001"
Q1_RES=$(curl -sf "${API_URL}/api/v1/releves/evolution?produit_id=PRD-001&marche_id=MRC-001")
echo "${Q1_RES:0:350}..."

echo "-> Q2 : Prix PRD-001 sur les 60 marchés le 2026-10-05"
Q2_RES=$(curl -sf "${API_URL}/api/v1/releves/par-date?produit_id=PRD-001&date=2026-10-05")
echo "${Q2_RES:0:350}..."

echo "-> Q3 : Marché le moins cher pour PRD-001 le 2026-10-05"
curl -sf "${API_URL}/api/v1/releves/moins-cher?produit_id=PRD-001&date=2026-10-05"
echo ""

echo "-> Q4 : Relevés manquants le 2026-10-05"
Q4_RES=$(curl -sf "${API_URL}/api/v1/releves/manquants?date=2026-10-05")
echo "${Q4_RES:0:350}..."

echo "-> Q5 : Génération + consultation du rapport mensuel 2026-10 (4 pipelines MongoDB)"
Q5_RES=$(curl -sf -X POST "${API_URL}/api/v1/rapports/mensuel" \
  -H "Content-Type: application/json" \
  -d '{"annee":2026,"mois":10}')
echo "${Q5_RES:0:400}..."

echo "-> v2 (F1/F3) : Prévision évolutive à 104 semaines pour PRD-001 / MRC-001"
PREV_RES=$(curl -sf "${API_URL}/api/v1/previsions/PRD-001/MRC-001")
echo "${PREV_RES:0:400}..."

echo "-> v2 (F6) : Statut du module de prévision"
curl -sf "${API_URL}/api/v1/previsions/status"
echo ""

echo ""
echo "[5/6] Benchmark latences p50/p95, coût LOGGED BATCH, concurrence E5 et TRACING E8..."
node scripts/bench.js --save

echo ""
echo "[6/6] Expérience de panne Cassandra (CAP / PACELC)..."
./scripts/panne.sh

echo ""
echo "=================================================================="
echo " Démonstration terminée avec succès !"
echo "=================================================================="
