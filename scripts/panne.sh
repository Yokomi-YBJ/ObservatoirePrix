#!/usr/bin/env bash
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"
NODE_TO_STOP="observatoire-cassandra3"

echo "=== ObservatoirePrix — Expérience de panne Cassandra (E4 : CAP / PACELC) ==="

echo ""
echo "[1/5] État initial du cluster Cassandra (nodetool status) :"
docker exec observatoire-cassandra1 nodetool status

echo ""
echo "[2/5] Lecture de référence avant panne (QUORUM) :"
curl -s -w "\nHTTP %{http_code} | Temps: %{time_total}s\n" \
  -H "x-consistency-level: QUORUM" \
  "${API_URL}/api/v1/releves/moins-cher?produit_id=PRD-001&date=2026-10-05"

echo ""
echo "[3/5] Simulation de panne : arrêt du nœud ${NODE_TO_STOP}..."
docker stop "${NODE_TO_STOP}" >/dev/null
sleep 8
docker exec observatoire-cassandra1 nodetool status || true

echo ""
echo "[4/5] Tests des niveaux de cohérence avec 2/3 nœuds actifs (RF=3) :"

for CL in ONE QUORUM ALL; do
  echo ""
  echo "--- Test Écriture (POST /api/v1/releves) avec consistency=${CL} ---"
  curl -s -w "\nHTTP %{http_code} | Temps: %{time_total}s\n" \
    -X POST "${API_URL}/api/v1/releves" \
    -H "Content-Type: application/json" \
    -H "x-consistency-level: ${CL}" \
    -d '{"produit_id":"PRD-001","marche_id":"MRC-001","date":"2026-12-28","prix":27500,"enqueteur_id":"ENQ-001"}'

  echo "--- Test Lecture (GET /api/v1/releves/par-date) avec consistency=${CL} ---"
  curl -s -o /dev/null -w "HTTP %{http_code} | Temps: %{time_total}s\n" \
    -H "x-consistency-level: ${CL}" \
    "${API_URL}/api/v1/releves/par-date?produit_id=PRD-001&date=2026-10-05"
done

echo ""
echo "[5/5] Redémarrage de ${NODE_TO_STOP} et attente de réintégration au cluster..."
docker start "${NODE_TO_STOP}" >/dev/null
for i in $(seq 1 24); do
  if docker exec "${NODE_TO_STOP}" cqlsh -u cassandra -p cassandra -e "DESCRIBE KEYSPACES" >/dev/null 2>&1; then
    echo "Nœud ${NODE_TO_STOP} de nouveau opérationnel (${i}x5s)."
    break
  fi
  sleep 5
done

docker exec observatoire-cassandra1 nodetool status
echo ""
echo "=== Fin de l'expérience de panne : ONE & QUORUM disponibles, ALL indisponible (PA/EL tunable) ==="
