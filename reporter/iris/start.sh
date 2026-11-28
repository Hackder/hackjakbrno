#!/bin/sh
# Starts InterSystems IRIS for the similar-report search: builds the image
# (once; later runs reuse Docker's cache), then creates or starts the
# container. Afterwards turn it on in Nastavení → Podobná hlášení.
set -e
cd "$(dirname "$0")"
docker build -t reporter-iris .
if docker container inspect reporter-iris >/dev/null 2>&1; then
  docker start reporter-iris
else
  docker run -d --name reporter-iris -p 127.0.0.1:52790:52773 reporter-iris
fi
until curl -sf -o /dev/null -u _SYSTEM:SYS http://127.0.0.1:52790/api/atelier/; do
  sleep 1
done
echo "IRIS: http://127.0.0.1:52790 (portal /csp/sys/UtilHome.csp, _SYSTEM / SYS)"
