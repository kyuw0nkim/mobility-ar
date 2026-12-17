#!/usr/bin/env python3
# 집에서 보기 폴라로이드의 날짜 글꼴(LAB디지털)에서 숫자와 '/'만 남겨 작은 woff2로 만들어요.
#   준비: pip install fonttools brotli
#   실행: cd dev && python3 tools/make-date-font.py "LAB디지털.ttf"  → assets/date-font.woff2
# 날짜 모양(월/일/년)을 바꿔 새 글자를 쓰면 TEXT에 넣고 다시 만들어요. 원본 ttf는 저장소에 넣지 않아요.
import os, sys
from fontTools import subset
TEXT = '0123456789/'
dev = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if len(sys.argv) < 2: sys.exit('사용법: python3 tools/make-date-font.py "LAB디지털.ttf"')
out = os.path.join(dev, 'assets/date-font.woff2')
opts = subset.Options(); opts.flavor = 'woff2'; opts.layout_features = ['*']; opts.name_IDs = ['*']; opts.notdef_outline = True
font = subset.load_font(sys.argv[1], opts)
missing = [c for c in TEXT if ord(c) not in font.getBestCmap()]
s = subset.Subsetter(opts); s.populate(text=TEXT); s.subset(font); subset.save_font(font, out, opts)
print(f'{out}: {os.path.getsize(out) / 1024:.1f} KB', '없는 글자: ' + ''.join(missing) if missing else '')
