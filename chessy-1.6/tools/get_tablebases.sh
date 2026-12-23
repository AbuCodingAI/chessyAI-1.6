#!/bin/bash
# Downloads the Syzygy endgame tablebases for 3, 4 and 5 pieces (about 1 GB) from Lichess into
# ../tablebases, where the engine looks for them (or point the SyzygyPath option elsewhere).
# Run it again to finish an interrupted download.
set -e
cd "$(dirname "$0")/.."
mkdir -p tablebases
cd tablebases
for kind in wdl dtz; do
  curl -sf https://tablebase.lichess.ovh/tables/standard/3-4-5-$kind/ | grep -o 'href="[^"]*\.rtb[wz]"' | sed 's/href="//;s/"//' |
    while read -r file; do
      [ -s "$file" ] || echo "https://tablebase.lichess.ovh/tables/standard/3-4-5-$kind/$file"
    done
done | xargs -r -n1 -P4 curl -sf --retry 3 -O
echo "Tablebases for up to 5 pieces are in $(pwd) ($(ls | wc -l) files)"
