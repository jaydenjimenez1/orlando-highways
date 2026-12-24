#!/bin/sh
# Downloads the raw inputs into ./raw (about 50 MB, not committed).
set -e
cd "$(dirname "$0")/.."; mkdir -p raw
BB="28.28,-81.68,28.82,-81.15"
OP=https://overpass-api.de/api/interpreter
get() { curl -fsS -m 240 -A "road-map-script/1.0" --data-urlencode "data=[out:json][timeout:170];$2" "$OP" -o "raw/$1.json"; sleep 5; }
get raw  "way[\"highway\"~\"^(motorway|motorway_link|trunk|trunk_link)\$\"]($BB);out body geom;node[\"highway\"=\"motorway_junction\"]($BB);out body;"
get raw2 "way[\"highway\"~\"^(primary|primary_link|secondary|secondary_link|tertiary|tertiary_link)\$\"]($BB);out body geom;"
get raw3 "(way[\"natural\"=\"water\"]($BB);relation[\"natural\"=\"water\"]($BB););out tags geom;"
FD=https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Annual_Average_Daily_Traffic_TDA/FeatureServer/0/query
for o in 0 2000; do
  curl -fsS -m 120 -G "$FD" --data-urlencode "geometry=-81.68,28.28,-81.15,28.82" -d geometryType=esriGeometryEnvelope -d inSR=4326 -d outSR=4326 \
    --data-urlencode "where=1=1" --data-urlencode "outFields=*" -d f=geojson -d resultRecordCount=2000 -d resultOffset=$o -o "raw/aadt.$o.json"
done
