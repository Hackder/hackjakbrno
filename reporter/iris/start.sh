#!/bin/sh
# Starts InterSystems IRIS for the similar-report search: builds the image
# (once; later runs reuse Docker's cache), then starts the container, or
# creates it when there is none or the image changed (a new setup.sql: the
# index is empty then). Afterwards turn it on in Nastavení → Podobná hlášení.
set -e
cd "$(dirname "$0")"
# No provenance attestation: it is new on every build, so the image id
# would change with nothing changed.
docker build --provenance=false -t reporter-iris .
image=$(docker image inspect -f '{{.Id}}' reporter-iris)
if [ "$(docker container inspect -f '{{.Image}}' reporter-iris 2>/dev/null)" = "$image" ]; then
  docker start reporter-iris
else
  docker rm -f reporter-iris >/dev/null 2>&1 || true
  docker run -d --name reporter-iris -p 127.0.0.1:52790:52773 reporter-iris
  echo "New IRIS container, empty index: run UPDATE reports SET similarity_indexed = 0; UPDATE documents SET iris_indexed = 0; on the reporter's database."
fi
until curl -sf -o /dev/null -u _SYSTEM:SYS http://127.0.0.1:52790/api/atelier/; do
  sleep 1
done
echo "IRIS: http://127.0.0.1:52790 (portal /csp/sys/UtilHome.csp, _SYSTEM / SYS)"
