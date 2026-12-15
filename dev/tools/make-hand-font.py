#!/usr/bin/env python3
# 퍼레이드 말풍선·크레딧 손글씨 글꼴(온글잎 박다현체)에서 실제로 쓰는 글자만 남겨 작은 woff2로 만들어요.
#   준비: pip install fonttools brotli
#   실행: cd dev && python3 tools/make-hand-font.py "온글잎 박다현체.ttf"
#   → assets-parade/hand-font.woff2 (빌드하면 parade/hand-font.woff2로 복사)
# 넣는 글자: 말풍선 글(src/show.html #eggBubble), 크레딧 화면 안내 글, ../parade/credits.txt(// 설명 줄 빼고),
#           show-egg.js의 FALLBACK, 그리고 영문·숫자·기호(ASCII). 원본 ttf는 저장소에 넣지 않아요(글꼴 저작권: 보이저엑스).
import os, re, sys
from fontTools import subset

here = os.path.dirname(os.path.abspath(__file__))
dev = os.path.dirname(here)
if len(sys.argv) < 2:
    sys.exit('사용법: python3 tools/make-hand-font.py "온글잎 박다현체.ttf"')
src = sys.argv[1]
read = lambda p: open(os.path.join(dev, p), encoding='utf-8').read()

html = read('src/show.html')
texts = []
m = re.search(r'id="eggBubble"[^>]*>([^<]*)<', html); texts.append(m.group(1))
m = re.search(r'id="credits".*?<span class="hint">([^<]*)<', html); texts.append(m.group(1))
m = re.search(r"const FALLBACK = '([^']*)'", read('src/show-egg.js')); texts.append(m.group(1))
for line in read('../parade/credits.txt').splitlines():
    s = line.strip()
    if s.startswith('//'): continue
    texts.append(re.sub(r'^#+ ', '', s))
chars = set(''.join(texts)) | {chr(c) for c in range(0x20, 0x7f)}
text = ''.join(sorted(chars))

out = os.path.join(dev, 'assets-parade/hand-font.woff2')
opts = subset.Options()
opts.flavor = 'woff2'
opts.layout_features = ['*']
opts.name_IDs = ['*']; opts.name_languages = ['*']; opts.notdef_outline = True
font = subset.load_font(src, opts)
cmap = font.getBestCmap()
missing = sorted(c for c in chars if ord(c) not in cmap and not c.isspace())
s = subset.Subsetter(opts); s.populate(text=text); s.subset(font)
subset.save_font(font, out, opts)
print(f'{out}: 글자 {len(chars)}개, {os.path.getsize(out) / 1024:.1f} KB')
if missing: print('글꼴에 없는 글자(기본 글꼴로 보임):', ''.join(missing))
