#!/bin/sh
# 퍼레이드 배경 네 때(아침·낮·노을·밤)를 렌더해 dev/assets-parade/ 에 넣는다 (한 때에 2~3분, CPU 4코어)
#   pip install bpy pillow numpy   (Blender 파이썬 모듈)
set -e
cd "$(dirname "$0")/../.."
OUT=${1:-assets-parade}
for t in morning day sunset night; do python3 tools/blender/parade_bg.py "$OUT" 4 --final --time=$t; done
rm -f "$OUT/parade_bg.blend"
ls -la "$OUT"
