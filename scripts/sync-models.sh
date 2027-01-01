#!/usr/bin/env bash
# blender-worksの検査済みGLBを取り込み、meshopt圧縮して public/models へ置く。
# 名前（Object名・Material名）はゲーム側から参照するため、join/flatten系の最適化は使わない。
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BLENDER_WORKS="${BLENDER_WORKS:-$(cd "$HERE/../../blender-works" && pwd)}"
DESTINATION="$(cd "$HERE/.." && pwd)/public/models"

mkdir -p "$DESTINATION"
import_model() {
  local source_path="$BLENDER_WORKS/output/$1/exports/$1.glb"
  if [[ ! -f "$source_path" ]]; then
    echo "missing $source_path (run the Blender build first)" >&2
    exit 1
  fi
  npx gltf-transform meshopt "$source_path" "$DESTINATION/$2.glb" --level medium
}

# 自機はモデル側の名前のままだと世界観と合わないので、取り込むときにゲームの名前へ替える。
import_model one_pour_ship last_seed_ship
node "$HERE/rename-nodes.mjs" "$DESTINATION/last_seed_ship.glb" last_seed_ship OnePour.Bead=LastSeed.Dewdrop OnePour=LastSeed
import_model trace_pickups trace_pickups
ls -la "$DESTINATION"
