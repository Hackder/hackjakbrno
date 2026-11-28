#!/bin/sh
# Starts InterSystems IRIS for the similar-report search and the object
# store: builds the image (once; later runs reuse Docker's cache), then
# starts the container, or creates it when there is none or the image
# changed. Its data (the index, Storage.Object) lives in the volume
# reporter-iris, so a new container keeps it. Afterwards turn it on in
# Nastavení → Vyhledávání.
set -e
cd "$(dirname "$0")"
# No provenance attestation: it is new on every build, so the image id
# would change with nothing changed.
docker build --provenance=false -t reporter-iris .
image=$(docker image inspect -f '{{.Id}}' reporter-iris)
if [ "$(docker container inspect -f '{{.Image}}' reporter-iris 2>/dev/null)" = "$image" ]; then
  docker start reporter-iris
else
  # A stop, not rm -f: IRIS loses its latest writes when killed.
  if docker stop reporter-iris >/dev/null 2>&1; then
    docker rm reporter-iris >/dev/null
  fi
  if ! docker volume inspect reporter-iris >/dev/null 2>&1; then
    echo "New IRIS volume, empty index: run UPDATE reports SET similarity_indexed = 0; UPDATE documents SET iris_indexed = 0; on the reporter's database."
  fi
  # The stop timeout gives IRIS time to shut down cleanly on docker stop.
  docker run -d --name reporter-iris --stop-timeout 60 -p 127.0.0.1:52790:52773 \
    -v reporter-iris:/durable reporter-iris
fi
until curl -sf -o /dev/null -u _SYSTEM:SYS http://127.0.0.1:52790/api/atelier/; do
  sleep 1
done
echo "IRIS: http://127.0.0.1:52790 (portal /csp/sys/UtilHome.csp, _SYSTEM / SYS)"
