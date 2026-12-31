#!/bin/sh
# 퍼레이드 배경 네 때(아침·낮·노을·밤)를 렌더해 dev/assets-parade/ 에 넣는다 (한 때에 2~3분, CPU 4코어)
#   pip install bpy pillow numpy   (Blender 파이썬 모듈)
set -e
cd "$(dirname "$0")/../.."
OUT=${1:-assets-parade}
for t in morning day sunset night; do python3 tools/blender/parade_bg.py "$OUT" 4 --final --time=$t; done
rm -f "$OUT/parade_bg.blend"
ls -la "$OUT"
# 날씨·장식 겹(눈·비·크리스마스·새해, 관리자에서 켜고 끔)과 루돌프·양: 한 때에 1~2분
for t in morning day sunset night; do python3 tools/blender/decor_bg.py "$OUT" --time=$t; done
python3 tools/blender/reindeer.py "$OUT"
python3 tools/blender/sheep.py "$OUT"
python3 tools/blender/staff.py "$OUT"   # 크레딧에서 손 흔드는 캐릭터 (meshopt 압축에 npx 필요)
