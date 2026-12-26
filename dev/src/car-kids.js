// 유아용 한 장 도안(RAIM-AR-차도안-유아용.pdf, 표식 232~243) → 두 장 도안(① 겉모습, ② 뒷모습과 실내) 그림으로 바꿔
// 그다음은 두 장 도안과 똑같이 칠한다 (paintCar, 모니터 퍼레이드·집에서 보기도 이 두 그림을 받아 그대로)
//  - 빈 도안 그림 위에 찍은 한 장의 조각을 제자리로: 이름 칸, 오른쪽 옆면, 실내 칸
//  - 왼쪽 옆면 = 오른쪽 옆면 그림. PBV는 앞뒤 모양이 같아 그대로(글씨도 바르게), 택시·트럭은 좌우를 뒤집어서(앞이 왼쪽)
//  - 뒷모습: 빈 뒷모습 그림의 흰 차체를 옆면에서 가장 많이 칠한 색으로. 지붕 색 칸은 비어 있어 지붕은 차마다 기본 색
// 조각 자리는 tools/make-kids-sheet.mjs가 만든 car-kids-layout.js
import { KIDS_LAYOUT } from './car-kids-layout.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { rectify, normalizeColors, scanNameBox } from './car-scan.js';
import { loadBlank, makeCanvas, SCALE as K } from './car-paint.js';

// 종이 H(한 장 도안 mm → 사진 px) × 조각 자리 A(두 장 도안 mm → 한 장 도안 mm)
function withRegion(H, r) {
  const A = [r.ax, 0, r.bx, 0, r.ay, r.by, 0, 0, 1], M = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i * 3 + j] = H[i * 3] * A[j] + H[i * 3 + 1] * A[3 + j] + H[i * 3 + 2] * A[6 + j];
  return M;
}
function paste(ctx, img, H, r, levels) {
  const im = rectify(img, withRegion(H, r), K, r.box);
  normalizeColors(im, { levels });
  ctx.putImageData(new ImageData(im.data, im.width, im.height), Math.round(r.box[0] * K), Math.round(r.box[1] * K));
}

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const chroma = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
function hue(r, g, b) {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
// 옆면(오른쪽)에서 가장 많이 칠한 색: 차체(실루엣 안, 창문·지붕 띠·아래 회색 띠·바퀴 빼고)의 색칠한 점을 색상 12칸으로 나눠 가장 많은 칸의 가운데 값.
// 칠한 점이 차체의 20%가 안 되면(흰 차에 작은 그림) null → 뒷모습은 흰 그대로
export function bodyColor(extCanvas, vehicle) {
  const s = CAR_TEMPLATES[vehicle].ext.sides[0];
  const [x0, y0, x1, y1] = [Math.floor(s.bbox[0] * K), Math.floor(s.bbox[1] * K), Math.ceil(s.bbox[2] * K), Math.ceil(s.bbox[3] * K)];
  const w = x1 - x0, h = y1 - y0;
  const mask = makeCanvas(w, h), mc = mask.getContext('2d', { willReadFrequently: true });
  mc.translate(-x0, -y0); mc.scale(K, K);
  mc.fillStyle = '#fff';
  mc.beginPath(); s.silhouette.forEach(([x, y], i) => (i ? mc.lineTo(x, y) : mc.moveTo(x, y))); mc.closePath(); mc.fill();
  mc.fillStyle = '#000';
  for (const q of [...s.roof, ...s.window, ...s.pillar, ...s.lower]) mc.fillRect(q[0], q[1], q[2] - q[0], q[3] - q[1]);
  for (const c of s.tires) { mc.beginPath(); mc.arc(c.cx, c.cy, c.r + 1.5, 0, Math.PI * 2); mc.fill(); }
  if (s.sensor) mc.fillRect(s.sensor[0], s.sensor[1], s.sensor[2] - s.sensor[0], s.sensor[3] - s.sensor[1]);
  const m = mc.getImageData(0, 0, w, h).data, d = extCanvas.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data;
  const bins = Array.from({ length: 12 }, () => [[], [], []]);
  let body = 0, colored = 0;
  for (let i = 0; i < m.length; i += 8) { // 두 점에 하나씩
    if (m[i] < 128) continue;
    body++;
    const r = d[i], g = d[i + 1], b = d[i + 2], l = lum(r, g, b);
    if (chroma(r, g, b) < 45 || l < 40 || l > 238) continue;
    colored++;
    const bin = bins[Math.floor(hue(r, g, b) / 30) % 12];
    bin[0].push(r); bin[1].push(g); bin[2].push(b);
  }
  if (!body || colored < body * 0.2) return null;
  const best = bins.reduce((a, b) => (b[0].length > a[0].length ? b : a));
  return best.map((a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; });
}
// ② 쪽 뒷모습(지금 도안 배치: 왼쪽 위)의 흰 차체를 color로. 인쇄된 선·창문·등·바퀴는 그대로
function tintBack(intCanvas, vehicle, color) {
  const t = CAR_TEMPLATES[vehicle], b = t.int.views[1].bbox, dx = t.int.moveBack.dx;
  const ctx = intCanvas.getContext('2d', { willReadFrequently: true });
  const [x0, y0, x1, y1] = [Math.floor((b[0] + dx) * K), Math.floor(b[1] * K), Math.ceil((b[2] + dx) * K), Math.ceil(b[3] * K)];
  const im = ctx.getImageData(x0, y0, x1 - x0, y1 - y0), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], bl = d[i + 2];
    if (lum(r, g, bl) > 215 && chroma(r, g, bl) < 22) { d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; }
  }
  // 둥근 모서리 바깥(흰 종이)은 다시 흰색: 모서리 둥글기 2.6mm
  ctx.putImageData(im, x0, y0);
  ctx.save();
  const clip = new Path2D(); clip.rect(x0, y0, x1 - x0, y1 - y0);
  clip.roundRect((b[0] + dx) * K, b[1] * K, (b[2] - b[0]) * K, (b[3] - b[1]) * K, 2.6 * K);
  ctx.clip(clip, 'evenodd'); ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  ctx.restore();
}

// 사진(ImageData) + H(한 장 도안 mm → 사진 px) + 색 보정 값(펴 본 한 장 전체에서) → { ext, int: 캔버스(두 장 도안 배치, 4px/mm), nameHi, body }
export async function kidsToPages(img, H, vehicle, levels) {
  const L = KIDS_LAYOUT[vehicle];
  const [ext, int] = await Promise.all([loadBlank(vehicle, 'ext'), loadBlank(vehicle, 'int')]);
  const ec = ext.getContext('2d', { willReadFrequently: true }), ic = int.getContext('2d', { willReadFrequently: true });
  for (const r of L.ext) paste(ec, img, H, r, levels);
  for (const r of L.int) paste(ic, img, H, r, levels);
  const body = bodyColor(ext, vehicle);
  if (body) tintBack(int, vehicle, body);
  return { ext, int, nameHi: scanNameBox(img, withRegion(H, L.name), levels), body };
}
