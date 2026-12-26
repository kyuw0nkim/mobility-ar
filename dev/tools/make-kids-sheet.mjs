// 유아용 한 장 도안: 차마다 A4 한 장(PBV·택시·트럭 = 3쪽) → ../RAIM-AR-차도안-유아용.pdf
//  - 인쇄용 두 장 도안(../RAIM-AR-차도안.pdf, edit-car-sheet.mjs가 만듦)에서 조각을 그대로(벡터) 옮겨 붙임:
//    ① 쪽의 이름 칸·오른쪽 옆면(같은 크기), ② 쪽의 실내 칸(제목·설명 포함, KIDS_INT_SCALE배)
//  - 빼는 것: 왼쪽 옆면, 뒷모습, 지붕 색 고르기, 실내 칸의 파란 문 점선. '누구를 위한 차인가요?'는 맨 아래 한 줄로 작게
//  - 실내 칸은 세 도안 모두 같은 높이(가장 큰 트럭 옆면에 맞춤), 남는 높이는 이름–옆모습–실내 사이 여백으로
//  - 네 귀퉁이 표식은 새 번호(PBV 232~235, 택시 236~239, 트럭 240~243, 자리는 두 장 도안과 같음)라 앱이 한 장 도안인 걸 알아봄
//  - 앱이 찍은 한 장을 두 장 도안 배치로 되돌릴 때 쓰는 조각 자리 → ../src/car-kids-layout.js
//    (옆면 하나를 반대쪽에도: PBV는 그대로, 택시·트럭은 좌우를 뒤집어서. car-kids.js 참고)
// 사용: node tools/make-kids-sheet.mjs   (도안을 바꾸면 edit-car-sheet.mjs 다음에 다시)
//  글꼴은 Noto Sans CJK KR (설치 필요: fonts-noto-cjk)
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from 'pdf-lib';
import { CAR_TEMPLATES } from '../src/car-templates.js';
import { TITLE, INT_DESC } from './car-sheet-edits.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { AR } = require('js-aruco2');
const dict = new AR.Dictionary('ARUCO_MIP_36h12');
const SRC = process.argv[2] || '../RAIM-AR-차도안.pdf';
const OUT = process.argv[3] || '../RAIM-AR-차도안-유아용.pdf';
const LAYOUT_OUT = new URL('../src/car-kids-layout.js', import.meta.url);
const VEH = ['pbv', 'taxi', 'truck'];
const SRC_PAGE = { pbv: { ext: 0, int: 1 }, taxi: { ext: 2, int: 3 }, truck: { ext: 4, int: 5 } }; // 인쇄용 도안의 쪽 (0부터)
export const KIDS_BASE = { pbv: 232, taxi: 236, truck: 240 };
const KIDS_INT_SCALE = 0.85;
// 글씨 크기(mm): 아이들이 읽기 쉽게 두 장 도안보다 크게. 실내 제목·설명은 조각에서 빼고 새로 씀
const HEAD = 5.6, DESC = 3.9, DESC_LH = 5.3;
const INT_HEAD_H = 18; // 실내 칸 조각 위에 제목 + 설명 두 줄이 들어가는 높이
const FONT = '"Noto Sans CJK KR", "Noto Sans KR", sans-serif';
const PT = 72 / 25.4, PH = 297;
const r2 = (v) => Math.round(v * 100) / 100;
// 앱이 4px/mm 그림에 조각을 딱 맞게 붙이도록 0.25mm 격자로 (바깥쪽으로)
const snap = (b) => [Math.floor(b[0] * 4) / 4, Math.floor(b[1] * 4) / 4, Math.ceil(b[2] * 4) / 4, Math.ceil(b[3] * 4) / 4];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// 차마다 배치(종이 mm, 위가 0): 조각 = { page, box(원래 쪽 mm), s(배율), dx, dy } → 새 자리 = 원래 × s + (dx, dy)
function layoutFor(vehicle) {
  const t = CAR_TEMPLATES[vehicle], R = t.ext.sides[0], L = t.ext.sides[1];
  const nb = t.ext.nameBox;
  const name = { page: 'ext', box: [nb[0] - 0.9, nb[1] - 1.5, nb[2] + 0.9, nb[3] + 1.5], s: 1 };
  name.dx = 0; name.dy = 36 - name.box[1];
  // 옆면: 실루엣 + 바퀴 아래 땅 + 택시 지붕 센서, 가장자리 여유(앱의 바퀴 맞추기 6mm·가장자리 번지기 5mm보다 넉넉히)
  const top = Math.min(R.bbox[1] - 4, R.sensor ? R.sensor[1] - 1.5 : Infinity);
  const side = { page: 'ext', box: [R.bbox[0] - 8, top, R.bbox[2] + 8, R.ground + 2], s: 1, dx: 0 };
  side.dy = 72 - side.box[1];
  // 실내: 칸·칸 옆 화살표·택시 '문' 자리까지 (제목·설명은 overlay에서 크게 새로)
  const ib = [12, 118, 207, 217], s = KIDS_INT_SCALE;
  const int = { page: 'int', box: ib, s, dx: 105 - ((ib[0] + ib[2]) / 2) * s };
  int.dy = side.box[3] + side.dy + 1 + INT_HEAD_H - ib[1] * s;
  const sideBottom = side.box[3] + side.dy, intBottom = ib[3] * s + int.dy;
  if (intBottom > 275) throw new Error(`${vehicle}: 실내 칸이 아래 표식에 닿아요 (${intBottom.toFixed(1)}mm)`);
  // 옮긴 옆면 조각 안에 걸친 원래 '오른쪽 옆면'·'앞 →' 글씨 (택시는 지붕 센서 때문에 조각이 위로 길어서) → 흰색으로 덮음
  const erase = vehicle === 'taxi' ? [[28, top - 0.5, 53, R.bbox[1] - 5], [166, top - 0.5, 182, R.bbox[1] - 5]] : [];
  return { name, side, int, erase, sideBottom, intBottom };
}
// 실내 칸을 세 도안 모두 같은 높이에: 가장 아래인 것(트럭)에 맞추고, 남는 높이는 이름–옆모습, 옆모습–실내 사이에 반씩
function alignInterior(layouts) {
  const intTop = (L) => L.int.box[1] * L.int.s + L.int.dy;
  const target = Math.max(...Object.values(layouts).map(intTop));
  for (const L of Object.values(layouts)) {
    const extra = target - intTop(L);
    L.side.dy += extra / 2; L.sideBottom += extra / 2;
    L.int.dy += extra; L.intBottom += extra;
    if (L.intBottom > 275) throw new Error(`실내 칸이 아래 표식에 닿아요 (${L.intBottom.toFixed(1)}mm)`);
  }
}
// 실내 칸의 파란 점선과 글씨(택시 '문 (타고 내리는 곳)', 트럭 짐 싣는 문)를 빼고 칸 테두리를 이어 그림. 원래 쪽 mm
//  테두리: #222, 두께 0.66mm. fix = [흰색으로 덮을 네모들], line = [x0, y0, x1, y1] (이어 그릴 테두리)
const INT_FIX = {
  taxi: { white: [[69.6, 207.5, 126.4, 209], [83, 210.8, 113, 216.2]], line: [69, 208.25, 127, 208.25] },
  truck: { white: [[17.2, 137.6, 18.8, 193.8]], line: [17.98, 137, 17.98, 194.4] },
};

// 앱이 쓰는 것: 두 장 도안(가상) 자리 → 한 장 도안 자리. kx = ax·x + bx, ky = ay·y + by (mm)
//  ext: 이름 칸, 오른쪽 옆면, 왼쪽 옆면(= 오른쪽 옆면을 PBV는 그대로·택시/트럭은 좌우 뒤집어 아래로 옮긴 자리)
//  int: 실내 칸
function appRegions(vehicle, L) {
  const t = CAR_TEMPLATES[vehicle], R = t.ext.sides[0], Ls = t.ext.sides[1];
  const map = (g, box) => ({ box: snap(box), ax: g.s, bx: r2(g.dx), ay: g.s, by: r2(g.dy) });
  const sideBox = L.side.box, dyL = Ls.bbox[1] - R.bbox[1]; // 왼쪽 옆면은 오른쪽보다 이만큼 아래
  const leftBox = [sideBox[0], sideBox[1] + dyL, sideBox[2], sideBox[3] + dyL];
  const mirror = !t.both; // 앞뒤가 다른 차는 반대쪽에 좌우를 뒤집어 넣어야 모양(앞이 왼쪽)이 맞음
  const M = R.bbox[0] + R.bbox[2] + (Ls.bbox[0] + Ls.bbox[2] - R.bbox[0] - R.bbox[2]) / 2; // 가상 왼쪽 x → 오른쪽 x = M − x
  const left = mirror
    ? { box: snap(leftBox), ax: -1, bx: r2(M + L.side.dx), ay: 1, by: r2(L.side.dy - dyL) }
    : { box: snap(leftBox), ax: 1, bx: r2(L.side.dx), ay: 1, by: r2(L.side.dy - dyL) };
  const I = t.int.interior;
  return {
    ext: [map(L.name, L.name.box), map(L.side, sideBox), left],
    int: [map(L.int, [I[0] - 1.5, I[1] - 1.5, I[2] + 1.5, I[3] + 1.5])],
    name: map(L.name, L.name.box), mirror,
  };
}

function marker(id, c) {
  const inner = dict.generateSVG(id).replace(/<\/?svg[^>]*>/g, '');
  const size = c[1][0] - c[0][0], unit = size / 8;
  return `<g transform="translate(${c[0][0] - unit} ${c[0][1] - unit}) scale(${unit})">${inner}</g>`;
}
const text = (x, y, s, size, opts = '') => `<text x="${x}" y="${y}" font-family='${FONT}' font-size="${size}" ${opts}>${s}</text>`;

function overlay(vehicle, L, markers) {
  const t = CAR_TEMPLATES[vehicle];
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">`;
  for (const [x0, y0, x1, y1] of L.erase) s += `<rect x="${x0}" y="${y0 + L.side.dy}" width="${x1 - x0}" height="${y1 - y0}" fill="#fff"/>`;
  // 이름 칸 조각 양 끝: 원래 쪽의 연노랑 옛 칸이 잘린 가장자리에서 살짝 비침 → 흰색으로
  { const [x0, y0, x1, y1] = L.name.box, dy = L.name.dy; for (const x of [x0, x1]) s += `<rect x="${x - 0.4}" y="${y0 + dy}" width="0.8" height="${y1 - y0}" fill="#fff"/>`; }
  const fx = INT_FIX[vehicle], g = L.int, P = (x, y) => [x * g.s + g.dx, y * g.s + g.dy];
  if (fx) {
    for (const [x0, y0, x1, y1] of fx.white) { const [a, b] = P(x0, y0), [c, d] = P(x1, y1); s += `<rect x="${a}" y="${b}" width="${c - a}" height="${d - b}" fill="#fff"/>`; }
    const [a, b] = P(fx.line[0], fx.line[1]), [c, d] = P(fx.line[2], fx.line[3]);
    s += `<path d="M ${a} ${b} L ${c} ${d}" stroke="#222" stroke-width="${0.7 * g.s}"/>`;
  }
  for (const m of markers) s += marker(m.id, m.c);
  s += text(105, 18.14, esc(`[유아용] ${TITLE}`), 7, 'text-anchor="middle" font-weight="700" fill="#333"');
  s += text(105, 26, '차를 색칠하고 꾸며요. 네 귀퉁이의 검은 무늬는 가리면 안돼요!', 3.8, 'text-anchor="middle" fill="#666"');
  const nx = L.name.box[0] + 2.3;
  s += text(nx, 34.2, '내 PBV 이름', HEAD, 'font-weight="700" fill="#000"');
  const sy = L.side.box[1] + L.side.dy - 1.5; // 옆면 조각 바로 위
  s += text(30, sy, '옆모습', HEAD, 'font-weight="700" fill="#000"');
  s += text(180, sy, t.both ? '⇄ 앞뒤 구분 없음' : '앞 →', 4.4, 'text-anchor="end" fill="#333"');
  // 실내 제목 + 설명(첫 문장 / 나머지 두 줄)
  const iy = L.int.box[1] * L.int.s + L.int.dy - INT_HEAD_H, ix = 30;
  s += text(ix, iy + 6, '실내 (위에서 내려다본 모습)', HEAD, 'font-weight="700" fill="#333"');
  const d = INT_DESC[vehicle], cut = d.search(/[.?!] /) + 1;
  [d.slice(0, cut), d.slice(cut + 1)].forEach((line, k) => { s += text(ix, iy + 11.6 + k * DESC_LH, esc(line), DESC, 'fill="#555"'); });
  // 맨 아래(아래 두 표식 사이) 한 줄: 누구를 위한 차인가요?
  const qy = 284.3;
  s += text(24, qy, '우리 PBV는 누구를, 무엇을 위한 차인가요?', 3.6, 'font-weight="700" fill="#333"');
  s += `<path d="M 92 ${qy + 0.6} H 186" stroke="#999" stroke-width="0.35"/>`;
  return s + '</svg>';
}

const src = await PDFDocument.load(readFileSync(SRC));
const doc = await PDFDocument.create();
const layouts = {}, out = {};
const b = await chromium.launch();
const pg = await b.newPage();
const overlays = [];
for (const v of VEH) layouts[v] = layoutFor(v);
alignInterior(layouts);
for (const v of VEH) {
  const L = layouts[v];
  const base = KIDS_BASE[v];
  const markers = CAR_TEMPLATES[v].ext.markers.map((m, i) => ({ id: base + i, c: m.c }));
  out[v] = { markers, ...appRegions(v, L) };
  overlays.push(overlay(v, L, markers));
  console.log(`${v}: 이름 칸 ${L.name.box[1] + L.name.dy}mm, 옆면 ~${L.sideBottom.toFixed(1)}mm, 실내 ~${L.intBottom.toFixed(1)}mm, 표식 ${base}~${base + 3}${out[v].mirror ? ', 반대쪽 옆면은 좌우 뒤집기' : ''}`);
}
const html = `<!doctype html><meta charset="utf-8"><style>@page{size:210mm 297mm;margin:0}html,body{margin:0}.pg{width:210mm;height:297mm;break-after:page;overflow:hidden}.pg svg{display:block}</style>` +
  overlays.map((o) => `<div class="pg">${o}</div>`).join('');
await pg.setContent(html, { waitUntil: 'load' });
await pg.evaluate(() => document.fonts.ready);
const ov = await PDFDocument.load(await pg.pdf({ preferCSSPageSize: true, printBackground: true }));
await b.close();
const ovPages = await doc.embedPdf(ov, VEH.map((_, i) => i));
const srcPages = src.getPages();
for (const [i, v] of VEH.entries()) {
  const L = layouts[v];
  const page = doc.addPage([210 * PT, PH * PT]);
  // 원래 쪽을 한 번씩만 넣고(글꼴이 조각마다 겹쳐 들어가지 않게) 조각마다 새 자리 네모로 잘라 그림
  const emb = {};
  for (const k of ['ext', 'int']) emb[k] = await doc.embedPage(srcPages[SRC_PAGE[v][k]]);
  for (const g of [L.name, L.side, L.int]) {
    const [x0, y0, x1, y1] = g.box;
    const X0 = x0 * g.s + g.dx, Y1 = y1 * g.s + g.dy; // 새 자리 (mm, 위가 0)
    page.pushOperators(pushGraphicsState(), rectangle(X0 * PT, (PH - Y1) * PT, (x1 - x0) * g.s * PT, (y1 - y0) * g.s * PT), clip(), endPath());
    // 원래 쪽 점 (x, y) → (x·s + dx, y·s + dy): PDF 좌표(아래가 0)로는 x' = x·s + dx, y' = y·s + PH(1 − s) − dy
    page.drawPage(emb[g.page], { x: g.dx * PT, y: (PH * (1 - g.s) - g.dy) * PT, xScale: g.s, yScale: g.s });
    page.pushOperators(popGraphicsState());
  }
  page.drawPage(ovPages[i], { x: 0, y: 0, width: 210 * PT, height: PH * PT });
}
doc.setTitle(`[유아용] ${TITLE}`);
writeFileSync(OUT, await doc.save());
writeFileSync(LAYOUT_OUT, `// make-kids-sheet.mjs가 만듦 (고치지 말고 도구를 다시 돌려요)\n// 유아용 한 장 도안: 표식 + 두 장 도안(가상) 자리 → 한 장 도안 자리. kx = ax·x + bx, ky = ay·y + by (mm)\nexport const KIDS_LAYOUT = ${JSON.stringify(out)};\n`);
console.log(OUT, VEH.length, '쪽');
