// 펴서 찍은 도안(또는 빈 도안) → 3D 차에 입힐 그림 두 장 (① 겉모습, ② 앞·뒤와 실내)
//  - 지붕 띠(인쇄된 남색)와 앞·뒤 모습의 지붕 띠 → 고른 지붕 색 (② 쪽 색 칸에 ✓한 것, 없으면 차마다 기본색)
//  - 창문(칠하지 않는 곳) → 어두운 유리색, 기둥은 그대로
//  - '내 차 이름' 칸에 쓴 글씨 → 양옆의 '차 이름이 들어갈 자리'에
//  - '여기에 자유롭게 그려요' 같은 연한 안내 글씨는 주변 색으로 지움
import { CAR_TEMPLATES, PAPER } from './car-templates.js';

export const SCALE = 4; // px/mm (스캔·빈 도안 모두)
export const GLASS = '#a9d4ee';
// 재질 지도 (three.js: 초록 = 거칠기, 파랑 = 금속성). 차체는 반들한 도장, 유리는 매끈하게 비춤
const MAT_BODY = 'rgb(0,115,13)', MAT_GLASS = 'rgb(0,18,70)';
const GLASS_STOPS = [[0, '#e4f4fd'], [0.45, '#b2dbf2'], [1, '#86bfe2']];
// 유리 칠: 위가 밝고 아래가 어두운 그라데이션 + 비스듬한 빛 줄기 (가벼운 모드처럼 반사가 없어도 유리처럼 보이게)
function paintGlass(ctx, path, rects) {
  if (!rects.length) return;
  const y0 = Math.min(...rects.map((r) => r[1])) * K, y1 = Math.max(...rects.map((r) => r[3])) * K;
  const x0 = Math.min(...rects.map((r) => r[0])) * K, x1 = Math.max(...rects.map((r) => r[2])) * K;
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  GLASS_STOPS.forEach(([p, col]) => g.addColorStop(p, col));
  ctx.save();
  ctx.clip(path, 'evenodd');
  ctx.fillStyle = g;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const h = y1 - y0;
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  for (let x = x0 + h * 0.6; x < x1; x += h * 3.2) {
    ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x + h * 0.45, y0); ctx.lineTo(x - h * 0.35, y1); ctx.lineTo(x - h * 0.8, y1); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function matCanvas() {
  const cv = newCanvas(), c = cv.getContext('2d');
  c.fillStyle = MAT_BODY; c.fillRect(0, 0, cv.width, cv.height);
  return cv;
}
const K = SCALE;

// 퍼레이드는 칠하기를 작업자(paint-worker.js)에서 함. 작업자에는 document·Image가 없어 그림판과 그림 받기만 다른 것을 씀
const IN_PAGE = typeof document !== 'undefined';
let assetBase = ''; // 작업자는 페이지 주소를 모름 → 받아서 씀
export function setAssetBase(url) { assetBase = url; }
export function makeCanvas(w, h) {
  if (!IN_PAGE) { const cv = new OffscreenCanvas(w, h); cv.getContext('2d', { willReadFrequently: true }); return cv; }
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return cv;
}
// → 그림 (width·height = 원본 크기)
export async function loadPicture(url) {
  if (!IN_PAGE) {
    const r = await fetch(new URL(url, assetBase).href);
    if (!r.ok) throw new Error(`사진을 못 불러옴 (${r.status})`);
    return createImageBitmap(await r.blob());
  }
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

export function blankUrl(vehicle, page) { return `assets/car-${vehicle}-${page}.png`; }
// 빈 도안 그림 (스캔하지 않은 쪽)
export async function loadBlank(vehicle, page) {
  const img = await loadPicture(blankUrl(vehicle, page));
  const cv = newCanvas();
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}
export function newCanvas() {
  const cv = makeCanvas(Math.round(PAPER.w * K), Math.round(PAPER.h * K));
  cv.getContext('2d', { willReadFrequently: true });
  return cv;
}
// 3D 지붕 윗면에 쓰는 지붕 색 조각: 종이 왼쪽 가장자리(그림이 없는 곳)에 칠해 둠
export const ROOF_PATCH = [1, 140, 4, 150];
// 3D 윗면(보닛·앞유리·짐칸 지붕 등)에 쓰는 세로 띠: 옆면 그림과 높이(Y)가 같은 자리에 지붕 색·유리·차체 색을 고르게 칠해 둠.
// 옆 그림의 가장자리 점을 차 폭만큼 늘리면 선 하나하나가 줄무늬가 되므로. 종이 양옆 여백(그림이 없는 곳): 앞쪽 띠 = 왼쪽, 뒤쪽 띠 = 오른쪽
export const TOP_STRIP = { front: [0, 5], rear: [204, PAPER.w] };
// 앞·뒤 띠를 나누는 자리 (오른쪽 옆면 종이 좌표): 트럭은 운전칸/짐칸 경계, 나머지는 가운데
export const topSplit = (side) => side.divider ?? (side.bbox[0] + side.bbox[2]) / 2;
function copyCanvas(src) {
  const cv = newCanvas();
  cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const chroma = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
const px = (b, pad = 0) => [Math.max(0, Math.floor((b[0] - pad) * K)), Math.max(0, Math.floor((b[1] - pad) * K)), Math.ceil((b[2] + pad) * K), Math.ceil((b[3] + pad) * K)];
function median(data, skip) {
  const ch = [[], [], []];
  for (let i = 0; i < data.length; i += 4) { if (skip && skip(data[i], data[i + 1], data[i + 2])) continue; for (let k = 0; k < 3; k++) ch[k].push(data[i + k]); }
  if (!ch[0].length) return [255, 255, 255];
  return ch.map((a) => { a.sort((x, y) => x - y); return a[a.length >> 1]; });
}
const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
const silPath = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x * K, y * K) : p.moveTo(x * K, y * K))); p.closePath(); return p; };

// 연한 회색 안내 글씨 지우기: 상자 안에서 무채색·밝은 점 → 상자 주변 색(중앙값)
function eraseHint(ctx, box) {
  const [x0, y0, x1, y1] = px(box, 0.8);
  const im = ctx.getImageData(x0, y0, x1 - x0, y1 - y0), d = im.data;
  const bg = median(d);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], l = lum(r, g, b);
    if (chroma(r, g, b) < 34 && l > 110 && l < 246 && Math.abs(l - lum(...bg)) > 12) { d[i] = bg[0]; d[i + 1] = bg[1]; d[i + 2] = bg[2]; }
  }
  ctx.putImageData(im, x0, y0);
}

// ── 대충 칠해 남은 흰 틈 메우기 ──
// 빗금 사이, 테두리·바퀴 덮개를 따라 남은 좁은 흰 띠처럼 '칠하다 만' 종이를 둘레의 칠한 색으로 채운다.
//  - 칠할 자리 = 빈 도안에서 흰 곳(인쇄된 테두리·회색 바퀴 덮개·창문은 빼고), 이어진 칸마다 따로(트럭 운전칸·짐칸)
//  - 그중 종이색으로 남은 곳에서 폭이 GAP_W보다 좁은 곳만 메움 (지름 GAP_W 원이 들어가는 넓은 흰 곳은
//    일부러 남긴 흰 바탕·눈 흰자위·글자 속일 수 있어 그대로)
//  - 칸을 거의 안 칠했으면(흰 차에 작은 그림) 건드리지 않음
//  - 칠한 정도·좁은 틈은 '빽빽이 칠한 곳'(denseMask)만 셈: 흰 바탕의 가는 선 사이 흰 곳은 틈이 아니라 바탕
export const GAP_W = 7; // mm
const GAP_MIN_COVER = 0.15, FULL_COVER = 0.6;
const DENSE_R = 3.5, DENSE = 0.5; // mm, 칠한 몫
// region 안에서 둘레 r px 네모 안 칠한 점(region이면서 종이가 아닌 점)이 DENSE 넘는 곳
function denseMask(region, paperM, w, h, r) {
  const W = w + 1, A = new Int32Array(W * (h + 1)), P = new Int32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let a = 0, q = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (region[i]) { a++; if (!paperM[i]) q++; }
      A[(y + 1) * W + x + 1] = A[y * W + x + 1] + a; P[(y + 1) * W + x + 1] = P[y * W + x + 1] + q;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!region[i]) continue;
      const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
      const n = A[yb * W + xb] - A[ya * W + xb] - A[yb * W + xa] + A[ya * W + xa];
      const m = P[yb * W + xb] - P[ya * W + xb] - P[yb * W + xa] + P[ya * W + xa];
      out[i] = m > DENSE * n ? 1 : 0;
    }
  }
  return out;
}
// 제곱 거리 변환 (Felzenszwalb): feat[i]인 점까지의 거리²
function edt(feat, w, h) {
  const INF = 1e12, d = new Float64Array(w * h), n = Math.max(w, h);
  const f = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n), g = new Float64Array(n);
  const pass = (len, get, set) => {
    for (let q = 0; q < len; q++) f[q] = get(q);
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s;
      while (true) { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); if (s <= z[k] && k > 0) k--; else break; }
      if (s <= z[k]) { v[0] = q; z[0] = -INF; z[1] = INF; k = 0; continue; }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; g[q] = (q - p) * (q - p) + f[p]; }
    for (let q = 0; q < len; q++) set(q, g[q]);
  };
  for (let i = 0; i < w * h; i++) d[i] = feat[i] ? 0 : INF;
  for (let x = 0; x < w; x++) pass(h, (y) => d[y * w + x], (y, val) => { d[y * w + x] = val; });
  for (let y = 0; y < h; y++) pass(w, (x) => d[y * w + x], (x, val) => { d[y * w + x] = val; });
  return d;
}
// 칠한 점(무게 wt)의 색을 빈 곳까지 부드럽게 번지게 (push-pull)
function pushPull(col, wt, w, h) {
  const lv = [{ c: col, a: wt, w, h }];
  while (lv[lv.length - 1].w > 1 || lv[lv.length - 1].h > 1) {
    const p = lv[lv.length - 1], W = Math.ceil(p.w / 2), H = Math.ceil(p.h / 2);
    const c = new Float32Array(W * H * 3), a = new Float32Array(W * H);
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const i = y * p.w + x, j = (y >> 1) * W + (x >> 1);
      a[j] += p.a[i]; c[j * 3] += p.c[i * 3]; c[j * 3 + 1] += p.c[i * 3 + 1]; c[j * 3 + 2] += p.c[i * 3 + 2];
    }
    for (let j = 0; j < W * H; j++) if (a[j] > 1) { const s = 1 / a[j]; a[j] = 1; c[j * 3] *= s; c[j * 3 + 1] *= s; c[j * 3 + 2] *= s; }
    lv.push({ c, a, w: W, h: H });
  }
  for (let l = lv.length - 2; l >= 0; l--) {
    const p = lv[l], q = lv[l + 1];
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const i = y * p.w + x, r = 1 - Math.min(1, p.a[i]);
      if (r <= 0) continue;
      // 거친 층을 겹선형으로 (네모 무늬가 안 보이게)
      const fx = Math.min(Math.max((x + 0.5) / 2 - 0.5, 0), q.w - 1), fy = Math.min(Math.max((y + 0.5) / 2 - 0.5, 0), q.h - 1);
      const qx = Math.floor(fx), qy = Math.floor(fy), tx = fx - qx, ty = fy - qy;
      const qx1 = Math.min(qx + 1, q.w - 1), qy1 = Math.min(qy + 1, q.h - 1);
      const ws = [[qy * q.w + qx, (1 - tx) * (1 - ty)], [qy * q.w + qx1, tx * (1 - ty)], [qy1 * q.w + qx, (1 - tx) * ty], [qy1 * q.w + qx1, tx * ty]];
      for (const [j, f] of ws) {
        const k = r * f;
        p.c[i * 3] += k * q.c[j * 3]; p.c[i * 3 + 1] += k * q.c[j * 3 + 1]; p.c[i * 3 + 2] += k * q.c[j * 3 + 2]; p.a[i] += k * q.a[j];
      }
    }
  }
  return lv[0];
}
// 종이 색: 왼쪽 여백(그림이 없는 곳)의 중앙값
function paperColor(ctx) {
  const [x0, y0, x1, y1] = px([5, 25, 16, 270]);
  return median(ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data);
}
// ctx: 찍어 편 쪽, blank: 같은 쪽의 빈 도안(같은 크기 캔버스), box(mm): 볼 범위, clip: 이 안만 (Path2D, 없으면 box 전체)
export function fillGaps(ctx, blank, box, clip, paper = paperColor(ctx)) {
  const [x0, y0, x1, y1] = px(box, 1), w = x1 - x0, h = y1 - y0, N = w * h;
  if (w <= 2 || h <= 2) return 0;
  const B = blank.getContext('2d').getImageData(x0, y0, w, h).data;
  const im = ctx.getImageData(x0, y0, w, h), S = im.data;
  let inClip = null;
  if (clip) {
    const cc = makeCanvas(w, h);
    const c2 = cc.getContext('2d'); c2.translate(-x0, -y0); c2.fill(clip);
    inClip = c2.getImageData(0, 0, w, h).data;
  }
  // 칠할 자리. 색을 가져올 곳은 테두리 오차(회색 덮개·선이 조금 밀려 찍힘)만큼 안쪽만
  const blankWhite = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    blankWhite[i] = (!inClip || inClip[o + 3] > 128) && lum(B[o], B[o + 1], B[o + 2]) > 232 && chroma(B[o], B[o + 1], B[o + 2]) < 14 ? 1 : 0;
  }
  const dEdge = edt(blankWhite.map((v) => 1 - v), w, h), m = (0.6 * K) ** 2;
  const src = new Uint8Array(N);
  for (let i = 0; i < N; i++) src[i] = blankWhite[i] && dEdge[i] > m ? 1 : 0;
  const region = blankWhite;
  // 칸 나누기 (이어진 칠할 자리마다)
  const part = new Int32Array(N).fill(-1), parts = [];
  for (let s = 0; s < N; s++) {
    if (!region[s] || part[s] >= 0) continue;
    const id = parts.length, list = [s]; part[s] = id;
    for (let k = 0; k < list.length; k++) {
      const i = list[k], x = i % w;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= N || (j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue;
        if (region[j] && part[j] < 0) { part[j] = id; list.push(j); }
      }
    }
    parts.push(list);
  }
  // 종이로 남은 점: 종이와 밝기·색 띠가 비슷한 점 (조명 그늘은 봐줌)
  const Lp = lum(...paper), sp = paper[0] + paper[1] + paper[2] || 1;
  const isPaper = (r, g, b) => {
    if (lum(r, g, b) < 0.72 * Lp) return false;
    // 연하게 칠한 색(연하늘·연분홍)은 종이보다 채도가 뚜렷이 높아 칠한 것으로 봄
    if (chroma(r, g, b) - chroma(...paper) > 18) return false;
    const s = r + g + b || 1;
    return Math.max(Math.abs(r / s - paper[0] / sp), Math.abs(g / s - paper[1] / sp), Math.abs(b / s - paper[2] / sp)) < 0.045;
  };
  const paperM = new Uint8Array(N), use = new Uint8Array(parts.length), cover = new Float32Array(parts.length);
  for (let p = 0; p < parts.length; p++) for (const i of parts[p]) { const o = i * 4; if (isPaper(S[o], S[o + 1], S[o + 2])) paperM[i] = 1; }
  // 빽빽이 칠한 곳: 둘레 DENSE_R mm 안 칠할 자리의 DENSE 넘게 칠함. 흰 바탕에 가는 선·작은 그림만 있는 곳은 빽빽하지 않음
  //  → 칠한 정도(cover)도 빽빽한 곳의 몫으로 셈 (가는 선이 많다고 흰 차를 '다 칠한 차'로 보지 않게)
  const dense = denseMask(region, paperM, w, h, Math.round(DENSE_R * K));
  for (let p = 0; p < parts.length; p++) {
    const list = parts[p]; let n = 0;
    for (const i of list) if (dense[i]) n++;
    cover[p] = n / list.length;
    use[p] = list.length > 40 && cover[p] >= GAP_MIN_COVER ? 1 : 0;
  }
  // 좁은 흰 곳 = 종이 − (지름 GAP_W 원으로 연 것)
  const r2 = (GAP_W / 2 * K) ** 2;
  const d1 = edt(paperM.map((v) => 1 - v), w, h);
  const core = new Uint8Array(N);
  for (let i = 0; i < N; i++) core[i] = paperM[i] && d1[i] > r2 ? 1 : 0;
  const d2 = edt(core, w, h);
  // 이어진 흰 곳마다: 둘레가 대부분 진한 선이면(눈 흰자위·테두리 그린 흰 모양) 일부러 남긴 흰색이라 그대로
  // 진한 선 = 어둡고 채도가 낮은 점(검정·진회색 펜). 진한 빨강·파랑으로 칠한 차체는 선이 아님
  const dark = (i) => { const o = i * 4, l = lum(S[o], S[o + 1], S[o + 2]); return l < 0.4 * Lp && chroma(S[o], S[o + 1], S[o + 2]) < 70; };
  // 선 둘레: 진하거나, 무채색으로 어두워진 점(선 가장자리가 흐리게 찍힌 것)
  const inky = (i) => { const o = i * 4, l = lum(S[o], S[o + 1], S[o + 2]); return dark(i) || (l < 0.85 * Lp && chroma(S[o], S[o + 1], S[o + 2]) < 40); };
  const hole = new Int32Array(N).fill(-1), keep = [];
  for (let s0 = 0; s0 < N; s0++) {
    if (!paperM[s0] || hole[s0] >= 0) continue;
    const id = keep.length, list = [s0]; hole[s0] = id;
    let edge = 0, nd = 0;
    for (let k = 0; k < list.length; k++) {
      const i = list[k], x = i % w;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= N || (j === i - 1 && x === 0) || (j === i + 1 && x === w - 1) || !region[j]) continue;
        if (paperM[j]) { if (hole[j] < 0) { hole[j] = id; list.push(j); } } else { edge++; if (inky(j)) nd++; }
      }
    }
    keep.push(edge > 0 && nd / edge > 0.5);
  }
  // 칸마다 칠한 색을 번지게 해서 채움 (진한 선·글씨는 거의 섞지 않음)
  //  - 칸을 FULL_COVER 넘게 칠했으면: 남은 흰 곳 모두 / 덜 칠했으면: 폭이 GAP_W보다 좁은 곳만
  let filled = 0;
  for (let p = 0; p < parts.length; p++) {
    if (!use[p]) continue;
    const list = parts[p], full = cover[p] >= FULL_COVER;
    let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
    for (const i of list) { const x = i % w, y = (i / w) | 0; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    const pw = bx1 - bx0 + 1, ph = by1 - by0 + 1;
    const col = new Float32Array(pw * ph * 3), wt = new Float32Array(pw * ph);
    const todo = [];
    for (const i of list) {
      const x = i % w - bx0, y = ((i / w) | 0) - by0, j = y * pw + x, o = i * 4;
      if (paperM[i]) { if (!keep[hole[i]] && (full || (d2[i] > r2 && dense[i]))) todo.push([i, j]); continue; }
      if (!src[i]) continue;
      const a = dark(i) ? 0.02 : 1;
      wt[j] = a; col[j * 3] = S[o] * a; col[j * 3 + 1] = S[o + 1] * a; col[j * 3 + 2] = S[o + 2] * a;
    }
    if (!todo.length) continue;
    const pp = pushPull(col, wt, pw, ph);
    for (const [i, j] of todo) {
      const a = pp.a[j]; if (a <= 0) continue;
      const o = i * 4;
      S[o] = pp.c[j * 3] / a; S[o + 1] = pp.c[j * 3 + 1] / a; S[o + 2] = pp.c[j * 3 + 2] / a;
      filled++;
    }
  }
  if (filled) ctx.putImageData(im, x0, y0);
  return filled;
}

// ── 바퀴 자리 맞추기 ──
// 종이가 휘거나 비스듬히 찍혀 네 귀퉁이 표식만으로 편 그림이 옆면 쪽에서 몇 mm 어긋나면, 인쇄된 바퀴·덮개가
// 3D 바퀴에서 비켜나 보이고 가장자리에 흰 종이가 잡힘. 찍은 그림에서 인쇄된 바퀴(진회색 고리 + 밝은 휠)를 직접 찾아
// 옆면마다 두 바퀴가 도안 자리에 오도록 옮김(이동·아주 조금의 회전·크기)
export const WHEEL_SEARCH = 6; // mm: 이만큼까지 어긋난 것을 찾음
function findWheel(ctx, tire, hub) {
  const R = Math.ceil((WHEEL_SEARCH + tire.r + 4) * K);
  const cx = Math.round(tire.cx * K), cy = Math.round(tire.cy * K);
  const x0 = cx - R, y0 = cy - R, w = 2 * R + 1;
  const d = ctx.getImageData(x0, y0, w, w).data;
  const L = (x, y) => { const xi = Math.round(x) - x0, yi = Math.round(y) - y0; if (xi < 0 || yi < 0 || xi >= w || yi >= w) return 255; const o = (yi * w + xi) * 4; return lum(d[o], d[o + 1], d[o + 2]); };
  // 본보기 점: 휠(밝음), 고리(어두움), 고리 바깥 덮개(중간)
  const pts = [];
  for (let a = 0; a < 32; a++) {
    const c = Math.cos((a / 32) * Math.PI * 2), sn = Math.sin((a / 32) * Math.PI * 2);
    for (const [rr, kind] of [[hub.r * 0.45, 0], [hub.r * 0.8, 0], [hub.r + 0.3 * (tire.r - hub.r), 1], [hub.r + 0.7 * (tire.r - hub.r), 1], [tire.r + 2, 2]]) pts.push([c * rr * K, sn * rr * K, kind]);
  }
  const score = (ox, oy) => {
    const m = [0, 0, 0], n = [0, 0, 0];
    for (const [px_, py_, k] of pts) { m[k] += L(cx + ox + px_, cy + oy + py_); n[k]++; }
    const hubL = m[0] / n[0], ring = m[1] / n[1], arch = m[2] / n[2];
    return hubL - ring + 0.5 * (arch - ring);
  };
  let best = { s: -1e9, x: 0, y: 0 };
  const S = Math.round(WHEEL_SEARCH * K);
  for (let oy = -S; oy <= S; oy += 2) for (let ox = -S; ox <= S; ox += 2) { const v = score(ox, oy); if (v > best.s) best = { s: v, x: ox, y: oy }; }
  for (let oy = best.y - 2; oy <= best.y + 2; oy++) for (let ox = best.x - 2; ox <= best.x + 2; ox++) { const v = score(ox, oy); if (v > best.s) best = { s: v, x: ox, y: oy }; }
  return { dx: best.x / K, dy: best.y / K, score: best.s, here: score(0, 0) };
}
// 옆면 s를 맞춰 다시 그림. src: 찍어 편 원본, ctx: 고칠 캔버스. 돌려줌: 쓴 어긋남(mm) 또는 null
export function alignSide(ctx, src, s) {
  if (!s.tires || s.tires.length < 2) return null;
  const sc = src.getContext('2d');
  const f = s.tires.map((t, i) => findWheel(sc, t, s.hubs[i]));
  const ok = f.map((r) => r.score > 70);
  if (!ok.some(Boolean)) return null;
  const T = s.tires.map((t) => [t.cx, t.cy]);
  const D = s.tires.map((t, i) => [t.cx + f[i].dx, t.cy + f[i].dy]);
  let a = 1, b = 0, tx, ty; // 찍은 자리 → 도안 자리: [a −b; b a]·p + t
  if (ok[0] && ok[1]) {
    const vx = T[1][0] - T[0][0], vy = T[1][1] - T[0][1], ux = D[1][0] - D[0][0], uy = D[1][1] - D[0][1];
    const uu = ux * ux + uy * uy;
    a = (vx * ux + vy * uy) / uu; b = (vy * ux - vx * uy) / uu;
    const sc_ = Math.hypot(a, b), rot = Math.abs(Math.atan2(b, a));
    if (Math.abs(sc_ - 1) > 0.04 || rot > 0.04) { a = 1; b = 0; } // 이상하면 이동만
  }
  const use = ok.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  tx = 0; ty = 0;
  for (const i of use) { tx += T[i][0] - (a * D[i][0] - b * D[i][1]); ty += T[i][1] - (b * D[i][0] + a * D[i][1]); }
  tx /= use.length; ty /= use.length;
  const moved = Math.max(...use.map((i) => Math.hypot(f[i].dx, f[i].dy)));
  if (moved < 0.4) return { moved: 0, f };
  // 옆면 둘레(위·아래 여유)만 옮겨 그림
  const [x0, y0, x1, y1] = px(s.bbox, 9);
  ctx.save();
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  ctx.setTransform(a, b, -b, a, tx * K, ty * K);
  ctx.drawImage(src, 0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
  return { moved, f };
}

// feat인 점 가운데 가장 가까운 점의 번호 (없으면 -1). 앞뒤로 두 번 훑는 근사
function nearestOf(feat, w, h) {
  const n = new Int32Array(w * h).fill(-1), d = new Float32Array(w * h).fill(1e12);
  for (let i = 0; i < w * h; i++) if (feat[i]) { n[i] = i; d[i] = 0; }
  const look = (x, y, dx, dy) => {
    const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) return;
    const j = n[Y * w + X]; if (j < 0) return;
    const i = y * w + x, a = j % w - x, b = Math.floor(j / w) - y, q = a * a + b * b;
    if (q < d[i]) { d[i] = q; n[i] = j; }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) { look(x, y, -1, 0); look(x, y, 0, -1); look(x, y, -1, -1); look(x, y, 1, -1); }
    for (let x = w - 1; x >= 0; x--) look(x, y, 1, 0);
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) { look(x, y, 1, 0); look(x, y, 0, 1); look(x, y, 1, 1); look(x, y, -1, 1); }
    for (let x = 0; x < w; x++) look(x, y, -1, 0);
  }
  return n;
}
function silMask(sil, x0, y0, w, h) {
  const c = makeCanvas(w, h).getContext('2d'); c.translate(-x0, -y0); c.fill(sil);
  const A = c.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = A[i * 4 + 3] > 128 ? 1 : 0;
  return m;
}

// ── 가장자리 번지기 ──
// 도안을 찍어 펼 때 종이가 휘거나 살짝 어긋나면(1~3mm) 실루엣 가장자리에서 그림 바깥 흰 종이가 잡혀
// 3D 차의 아래(바퀴 덮개 밑)·위·앞뒤 모서리가 흰 띠로 보임. 가장자리 EDGE_IN mm 안쪽의 종이색 점은 bleedEdges가,
// 실루엣 바깥 EDGE_OUT mm는 지붕·창문까지 칠한 뒤 extendOut이 채움. 둘 다 색을 섞지 않고 바로 안쪽 색을 그대로 이어 감
// (예전에는 둘레 색을 모두 섞어서 창문·덮개·테두리 선이 어중간한 회색 띠가 됐음)
export const EDGE_IN = 4, EDGE_OUT = 5, EDGE_LINE = 1; // mm (EDGE_LINE: 인쇄된 테두리 선이 있는 폭)
export function extendOut(ctx, box, sil) {
  const [x0, y0, x1, y1] = px(box, EDGE_OUT + 1), w = x1 - x0, h = y1 - y0, N = w * h;
  const im = ctx.getImageData(x0, y0, w, h), S = im.data;
  const inside = silMask(sil, x0, y0, w, h);
  const dIn = edt(inside.map((v) => 1 - v), w, h), dOut = edt(inside, w, h);
  const rl = (EDGE_LINE * K) ** 2, ro = (EDGE_OUT * K) ** 2;
  const n = nearestOf(dIn.map((v) => (v > rl ? 1 : 0)), w, h);
  // 테두리 선 자리(안쪽 EDGE_LINE mm)까지 덮어 3D 모서리에 검은 선·회색이 남지 않게
  for (let i = 0; i < N; i++) {
    if (dIn[i] > rl || dOut[i] > ro || n[i] < 0) continue;
    const o = i * 4, j = n[i] * 4; S[o] = S[j]; S[o + 1] = S[j + 1]; S[o + 2] = S[j + 2];
  }
  ctx.putImageData(im, x0, y0);
}
export function bleedEdges(ctx, box, sil, blank = null, paper = paperColor(ctx)) {
  const [x0, y0, x1, y1] = px(box, EDGE_OUT + 1), w = x1 - x0, h = y1 - y0, N = w * h;
  const im = ctx.getImageData(x0, y0, w, h), S = im.data;
  const inside = silMask(sil, x0, y0, w, h);
  const dIn = edt(inside.map((v) => 1 - v), w, h);
  const ri = (EDGE_IN * K) ** 2, rl = (EDGE_LINE * K) ** 2;
  const Lp = lum(...paper), sp = paper[0] + paper[1] + paper[2] || 1;
  const isPaper = (o) => {
    const r = S[o], g = S[o + 1], b = S[o + 2];
    if (lum(r, g, b) < 0.72 * Lp || chroma(r, g, b) - chroma(...paper) > 18) return false;
    const t = r + g + b || 1;
    return Math.max(Math.abs(r / t - paper[0] / sp), Math.abs(g / t - paper[1] / sp), Math.abs(b / t - paper[2] / sp)) < 0.045;
  };
  // 빈 도안에 인쇄된 것(창문 띠·바퀴 덮개·테두리)이 찍힌 그대로 남은 점은 차체 색으로 쓰지 않음: 흰 차의 앞뒤 가장자리가 그 회색으로 덮이지 않게
  const B = blank ? blank.getContext('2d').getImageData(x0, y0, w, h).data : null;
  //  (인쇄된 곳에서 1mm 안: 찍을 때 조금 밀리고 선 가장자리가 흐려 회색으로 찍힌 점까지. 색연필로 덧칠한 점(채도 높음)은 그대로 씀)
  let nearPrint = null, printed = null;
  if (B) {
    const pr = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const o = i * 4; pr[i] = lum(B[o], B[o + 1], B[o + 2]) > 232 && chroma(B[o], B[o + 1], B[o + 2]) < 14 ? 0 : 1; }
    printed = pr;
    const dp = edt(pr, w, h), r1 = K * K;
    nearPrint = new Uint8Array(N);
    for (let i = 0; i < N; i++) nearPrint[i] = dp[i] <= r1 ? 1 : 0;
  }
  // 색을 가져올 점: 안쪽에 실제로 칠한(또는 인쇄된) 점만. 가장자리의 검은 테두리 선은 뺌(더 안쪽의 검정은 아이가 칠한 것)
  //  body = 차체 색으로 써도 되는 점, any = 인쇄된 회색 덮개·창문까지
  const body = new Uint8Array(N), any = new Uint8Array(N), todo = [];
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    if (!inside[i]) continue;
    if (dIn[i] <= ri) {
      // 인쇄된 밝은 회색(휠)은 종이색과 비슷해도 메울 틈이 아님
      if (isPaper(o)) { if (!printed || !printed[i] || lum(B[o], B[o + 1], B[o + 2]) < 170) todo.push(i); continue; }
      if (dIn[i] <= rl || (lum(S[o], S[o + 1], S[o + 2]) < 0.4 * Lp && chroma(S[o], S[o + 1], S[o + 2]) < 70)) continue;
    }
    any[i] = 1;
    // 인쇄된 곳 1mm 안의 옅은 회색은 덮개가 밀려 찍힌 것이라 차체 색으로 쓰지 않음
    if (!nearPrint || !nearPrint[i] || chroma(S[o], S[o + 1], S[o + 2]) >= 40) body[i] = 1;
  }
  if (!todo.length) return 0;
  // 섞지 않고 가장 가까운 점의 색을 그대로 이어 감: 차체 자리는 차체 색에서, 인쇄된 덮개 자리는 아무 데서나
  const nb = nearestOf(body, w, h), na = nearestOf(any, w, h), D = new Uint8ClampedArray(S);
  for (const i of todo) {
    const j = !printed || !printed[i] ? (nb[i] >= 0 ? nb[i] : na[i]) : na[i];
    if (j >= 0) for (let k = 0; k < 3; k++) D[i * 4 + k] = S[j * 4 + k];
  }
  S.set(D);
  ctx.putImageData(im, x0, y0);
  return todo.length;
}

// 옆면에 예전 '차 이름이 들어갈 자리' 칸이 인쇄돼 있나: 칸 위·아래 테두리 줄에 주황 점선 점이 많으면 (점선이라 절반쯤)
export function printedSlot(ctx, slot) {
  // 주황 점선(가는 선)은 칸 테두리 줄에만 있고 바로 바깥(2mm)에는 없음. 차를 노랑·주황으로 넓게 칠했으면 바깥도 같은 색이라 칸으로 보지 않음
  const frac = (ys) => {
    let n = 0, hit = 0;
    for (const y of ys) {
      const [x0, y0, x1, y1] = px([slot[0] + 3, y - 0.5, slot[2] - 3, y + 0.5]);
      const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      for (let i = 0; i < d.length; i += 4) {
        n++;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (r > 150 && r >= g && g > b + 50 && chroma(r, g, b) > 70) hit++;
      }
    }
    return n ? hit / n : 0;
  };
  const edge = frac([slot[1], slot[3]]), out = frac([slot[1] - 2, slot[3] + 2]);
  return edge > 0.12 && out < edge * 0.5;
}

// '내 차 이름' 칸에서 글씨만 뽑기 → 투명 배경 캔버스 (없으면 null)
// hi: 이름 칸만 촘촘하게 편 것 {canvas, box(mm), scale} (스캔할 때 만듦). 있으면 그걸로 (더 매끈), 없으면 종이 전체(4px/mm)에서
export function extractName(src, t, hi = null) {
  const nb = t.ext.nameBox;
  const box = [nb[0] + 2.2, nb[1] + 2.2, nb[2] - 2.2, nb[3] - 1.6]; // 점선 테두리 빼기 (안내 글은 칸 바깥 위에 있음)
  let x0, y0, x1, y1, ctx = src.getContext('2d'), s = K;
  if (hi) {
    s = hi.scale; ctx = hi.canvas.getContext('2d');
    [x0, y0, x1, y1] = [Math.floor((box[0] - hi.box[0]) * s), Math.floor((box[1] - hi.box[1]) * s), Math.ceil((box[2] - hi.box[0]) * s), Math.ceil((box[3] - hi.box[1]) * s)];
  } else [x0, y0, x1, y1] = px(box);
  const w = x1 - x0, h = y1 - y0, area = (s / K) ** 2; // 점 개수 기준은 4px/mm 기준이라 면적 비율만큼
  const im = ctx.getImageData(x0, y0, w, h), d = im.data;
  const ink = new Uint8Array(w * h);
  let n = 0;
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], l = lum(r, g, b), c = chroma(r, g, b);
    if (l < 175 || (c > 95 && l < 236)) { ink[i] = 1; n++; }
  }
  if (n < 30 * area) return null;
  // 글씨가 있는 범위 (줄·칸마다 2점 넘게)
  const rows = new Uint16Array(h), cols = new Uint16Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink[y * w + x]) { rows[y]++; cols[x]++; }
  const lim = 2 * (s / K);
  const first = (a) => a.findIndex((v) => v > lim), last = (a) => a.length - 1 - [...a].reverse().findIndex((v) => v > lim);
  const bx0 = first(cols), bx1 = last(cols), by0 = first(rows), by1 = last(rows);
  if (bx0 < 0 || by0 < 0 || bx1 - bx0 < 6 * (s / K) || by1 - by0 < 6 * (s / K)) return null;
  const pad = Math.round(s), cw = bx1 - bx0 + 1 + pad * 2, chh = by1 - by0 + 1 + pad * 2;
  const cv = makeCanvas(cw, chh);
  const oc = cv.getContext('2d'), oi = oc.createImageData(cw, chh);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const sx = x + bx0 - pad, sy = y + by0 - pad;
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
    const i = sy * w + sx, o = (y * cw + x) * 4;
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], l = lum(r, g, b), c = chroma(r, g, b);
    const a = Math.max(Math.min(1, (232 - l) / 70), c > 95 && l < 236 ? Math.min(1, (c - 70) / 60) : 0);
    if (a <= 0.05) continue;
    oi.data[o] = r; oi.data[o + 1] = g; oi.data[o + 2] = b; oi.data[o + 3] = Math.round(a * 255);
  }
  oc.putImageData(oi, 0, 0);
  return cv;
}

const inRects = (rects, X, Y) => rects.some((r) => X >= r[0] && X <= r[2] && Y >= r[1] && Y <= r[3]);
// 점들에서 가장 넓게 칠한 색 (평균은 흰 바탕에 빨간 줄이면 분홍이 되므로, 가장 많은 색 무리만 평균)
export function mainColor(px3) {
  const bins = new Map();
  for (const c of px3) {
    const k = c.map((v) => v >> 5).join();
    const b = bins.get(k) || { n: 0, sum: [0, 0, 0] };
    b.n++; for (let i = 0; i < 3; i++) b.sum[i] += c[i];
    bins.set(k, b);
  }
  if (!bins.size) return null;
  const top = [...bins.values()].reduce((p, q) => (q.n > p.n ? q : p)), mid = top.sum.map((v) => v / top.n);
  const near = px3.filter((c) => Math.hypot(c[0] - mid[0], c[1] - mid[1], c[2] - mid[2]) < 48);
  return [0, 1, 2].map((i) => Math.round(near.reduce((a, c) => a + c[i], 0) / near.length));
}
// 차체 색: 창문 아래 옆면 전체의 주 색(body)과, 앞·뒤 윗면 바로 아래(실루엣에서 2.5~9mm 안쪽) 띠의 주 색(front·rear)
function bodyColors(ctx, sides) {
  const im = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height), out = { front: [], rear: [], body: [] };
  const add = (list, X, Y) => { const o = (Math.round(Y * K) * im.width + Math.round(X * K)) * 4; list.push([im.data[o], im.data[o + 1], im.data[o + 2]]); };
  const flip = (s, X) => (s.side === 'left' ? s.bbox[0] + s.bbox[2] - X : X); // 왼쪽 옆면은 앞이 왼쪽
  for (const s of sides) {
    const split = flip(s, s.divider ?? (s.bbox[0] + s.bbox[2]) / 2), P = s.silhouette;
    const skip = [...s.roof, ...s.window], belt = Math.max(...s.window.map((r) => r[3])), low = Math.min(...s.lower.map((r) => r[1]));
    const arch = (X, Y) => s.tires.some((w) => Math.hypot(X - w.cx, Y - w.cy) < w.r * 1.4);
    for (let i = 0; i < P.length; i++) {
      const [ax, ay] = P[i], [bx, by] = P[(i + 1) % P.length], l = Math.hypot(bx - ax, by - ay) || 1;
      let nx = (by - ay) / l, ny = -(bx - ax) / l; // 실루엣에 수직
      const mx = (s.bbox[0] + s.bbox[2]) / 2, my = (s.bbox[1] + s.bbox[3]) / 2;
      if (nx * (ax - mx) + ny * (ay - my) < 0) { nx = -nx; ny = -ny; }
      if (ny > -0.6) continue; // 위를 보는 자리만
      const list = flip(s, ax) > flip(s, split) ? out.front : out.rear;
      for (let d = 2.5; d <= 9; d += 0.5) {
        const X = ax - nx * d, Y = ay - ny * d;
        if (!inRects(skip, X, Y) && Y < low && !arch(X, Y)) add(list, X, Y);
      }
    }
    for (let Y = belt + 1.5; Y < low - 1; Y += 1) for (let X = s.bbox[0] + 4; X < s.bbox[2] - 4; X += 1) if (!arch(X, Y)) add(out.body, X, Y);
  }
  const body = mainColor(out.body) || [255, 255, 255];
  return { body, front: mainColor(out.front) || body, rear: mainColor(out.rear) || body };
}
function paintTopStrips(ec, em, t, roof) {
  const s = t.ext.sides[0], c = bodyColors(ec, t.ext.sides), split = topSplit(s);
  const y0 = s.bbox[1] - 3, y1 = s.bbox[3] + 3;
  for (const end of ['front', 'rear']) {
    const [x0, x1] = TOP_STRIP[end];
    // 그 쪽에 있는 지붕 띠·창문만 (트럭 짐칸에는 없음). 띠의 첫머리는 실루엣 위로도 이어 칠함
    const here = (r) => (end === 'front' ? r[2] > split + 1 : r[0] < split - 1);
    const bar = (cx, fill, a, b) => { cx.fillStyle = fill; cx.fillRect(x0 * K, a * K, (x1 - x0) * K, (b - a) * K); };
    bar(ec, rgb(c[end]), y0, y1); bar(em, MAT_BODY, y0, y1);
    for (const r of s.window.filter(here)) {
      const g = ec.createLinearGradient(0, r[1] * K, 0, r[3] * K);
      GLASS_STOPS.forEach(([p, col]) => g.addColorStop(p, col));
      bar(ec, g, r[1], r[3]); bar(em, MAT_GLASS, r[1], r[3]);
    }
    for (const r of s.roof.filter(here)) bar(ec, roof, Math.min(y0, r[1]), r[3]);
  }
  return c.body;
}

// 지붕 색 칸: ✓(또는 색칠)한 칸 = 안쪽이 가장 어두운 칸. swatches: 지금 도안(큰 칸) 또는 예전 도안(t.int.old.swatches)
export function pickRoof(src, t, swatches = t.int.swatches) {
  const ctx = src.getContext('2d');
  const scores = swatches.map((s) => {
    const [x0, y0, x1, y1] = px([s.box[0] + 0.9, s.box[1] + 0.9, s.box[2] - 0.9, s.box[3] - 0.9]);
    const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 255 - lum(d[i], d[i + 1], d[i + 2]);
    return sum / (d.length / 4);
  });
  const order = scores.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
  if (order[0][0] > 22 && order[0][0] > order[1][0] + 10) return { color: swatches[order[0][1]].color, index: order[0][1], scores };
  return { color: null, index: -1, scores };
}

// ② 쪽이 예전 도안인가 (앞모습이 있고 지붕 색 칸이 작은 것): 예전 남색 원 자리가 진하면. 지금 도안에서는 그 자리가 빈 종이
export function oldIntSheet(src, t) {
  const c = t.int.old.swatches[0].circle, w = c[2] - c[0];
  const [x0, y0, x1, y1] = px([c[0] + w * 0.2, c[1] + w * 0.2, c[2] - w * 0.2, c[3] - w * 0.2]);
  const d = src.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data;
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) if (lum(d[i], d[i + 1], d[i + 2]) < 120) dark++;
  return dark > (d.length / 4) * 0.5;
}
// 앞모습 그림(원본, 빈 것): 지금 도안에는 앞모습이 없어 3D 앞면은 이 그림 + 내 차 이름
function loadFront(vehicle) { return loadPicture(`assets/car-${vehicle}-front.png`); }
// ② 쪽 그림을 원본 배치(앞모습·뒷모습 자리 = t.int.views)로: 지금 도안은 뒷모습이 왼쪽으로 옮겨져 있어 제자리로 되돌림
function toOriginalLayout(ic, t) {
  const { dx, box } = t.int.moveBack;
  const [x0, y0, x1, y1] = px(box), sx = Math.round(dx * K);
  const im = ic.getImageData(x0 + sx, y0, x1 - x0, y1 - y0);
  ic.putImageData(im, x0, y0);
}
// 앞면: 원본 앞모습 그림을 깔고, (셔틀형·화물형) 창문 아래 흰 면을 비움 — 내 차 이름은 3D에서 따로 붙임(car-model.js nameDecal)
function paintFront(ic, t, art) {
  const v = t.int.views[0], F = v.bbox;
  ic.drawImage(art, t.int.frontArt[0] * K, t.int.frontArt[1] * K, art.width, art.height);
  if (t.ext.sides[0].sensor) return; // 택시: 이름은 보닛에, 앞면 그림은 그대로
  const top = Math.max(F[1], ...v.roof.map((q) => q[3]), ...v.window.map((q) => q[3])) + 1.2;
  const bot = Math.min(F[3], ...v.lower.map((q) => q[1])) - 1.2;
  const x0 = F[0] + 2.2, x1 = F[2] - 2.2;
  ic.fillStyle = '#fff';
  ic.fillRect(x0 * K, top * K, (x1 - x0) * K, (bot - top) * K);
}

// vehicle: 'pbv' | 'taxi' | 'truck'. pages: { ext: 펴진 캔버스|null, int: 캔버스|null } (없으면 빈 도안)
export async function paintCar(vehicle, pages = {}) {
  const t = CAR_TEMPLATES[vehicle];
  const extSrc = pages.ext || await loadBlank(vehicle, 'ext');
  const intSrc = pages.int || await loadBlank(vehicle, 'int');
  const oldInt = oldIntSheet(intSrc, t); // 빈 도안 그림은 지금 도안이라 false
  const pick = pages.int ? pickRoof(intSrc, t, oldInt ? t.int.old.swatches : t.int.swatches) : { color: null, index: -1 };
  const roof = pick.color || t.roof;
  // 이름: 받은 이름 그림(pages.name: 태블릿이 촘촘하게 오려 보낸 것) > 이름 칸을 촘촘하게 편 것 > 종이 전체에서
  const name = pages.name || (pages.ext ? extractName(extSrc, t, pages.ext.nameHi) : null);

  // ① 겉모습: 양옆
  const ext = copyCanvas(extSrc), ec = ext.getContext('2d');
  const blankExt = pages.ext ? await loadBlank(vehicle, 'ext') : null;
  const extK = pages.ext ? copyCanvas(extSrc) : null; // 바퀴 맞추기용 원본 (같은 크기)
  const extMat = matCanvas(), em = extMat.getContext('2d');
  for (const s of t.ext.sides) {
    const sil = silPath(s.silhouette);
    if (extK) alignSide(ec, extK, s);
    for (const h of s.hint) eraseHint(ec, h);
    if (blankExt) fillGaps(ec, blankExt, s.bbox, sil);
    if (pages.ext) bleedEdges(ec, s.bbox, sil, blankExt);
    ec.save(); ec.clip(sil);
    ec.fillStyle = roof;
    for (const r of s.roof) ec.fillRect(r[0] * K, r[1] * K, (r[2] - r[0]) * K, (r[3] - r[1]) * K);
    const glass = new Path2D();
    for (const r of s.window) glass.rect(r[0] * K, r[1] * K, (r[2] - r[0]) * K, (r[3] - r[1]) * K);
    for (const r of s.pillar) glass.rect(r[0] * K, r[1] * K, (r[2] - r[0]) * K, (r[3] - r[1]) * K);
    paintGlass(ec, glass, s.window);
    ec.restore();
    em.save(); em.clip(sil); em.fillStyle = MAT_GLASS; em.fill(glass, 'evenodd'); em.restore();
    // 옆면 이름 자리: 이름은 이제 앞면에 넣음. 지금 도안에는 칸이 없어 그대로(아이 그림).
    // 예전 도안(칸이 인쇄된 것: 연노랑 바탕·주황 점선·안내 글씨)이면 칸을 칸 바깥 차체 색으로 덮음:
    // 칸 왼쪽·오른쪽 바깥 띠의 색(중앙값: 가는 선·낙서는 적어서 무시됨. 진하게 칠한 차체도 그 색 그대로)을 읽어 그사이를 이어 칠함
    const [x0, y0, x1, y1] = px(s.nameSlot, 0.9);
    if (printedSlot(ec, s.nameSlot)) {
      const gap = Math.round(0.5 * K), band = Math.round(2.5 * K);
      const L = median(ec.getImageData(x0 - gap - band, y0, band, y1 - y0).data);
      const R = median(ec.getImageData(x1 + gap, y0, band, y1 - y0).data);
      const fill = ec.createImageData(x1 - x0, y1 - y0), fd = fill.data, fw = x1 - x0;
      for (let x = 0; x < fw; x++) {
        const f = fw > 1 ? x / (fw - 1) : 0.5;
        const c = [0, 1, 2].map((k) => Math.round(L[k] + (R[k] - L[k]) * f));
        for (let y = 0; y < y1 - y0; y++) { const o = (y * fw + x) * 4; fd[o] = c[0]; fd[o + 1] = c[1]; fd[o + 2] = c[2]; fd[o + 3] = 255; }
      }
      ec.putImageData(fill, x0, y0);
    }
  }
  const extSheet = copyCanvas(ext); // 화면에 '찍은 도안'으로 보여 줄 것 (아래 3D용 색 띠·번지기가 없는 것)
  if (pages.ext) for (const s of t.ext.sides) extendOut(ec, s.bbox, silPath(s.silhouette));
  const bodyColor = paintTopStrips(ec, em, t, roof);
  ec.fillStyle = roof;
  ec.fillRect(ROOF_PATCH[0] * K, ROOF_PATCH[1] * K, (ROOF_PATCH[2] - ROOF_PATCH[0]) * K, (ROOF_PATCH[3] - ROOF_PATCH[1]) * K);
  // ② 앞·뒤: 지붕 띠·창문
  const int = copyCanvas(intSrc), ic = int.getContext('2d');
  const intMat = matCanvas(), im2 = intMat.getContext('2d');
  if (!oldInt && pages.int) {
    // 뒷모습(지금 도안에서는 왼쪽 위)의 흰 틈 메우기
    const b = t.int.views[1].bbox, dx = t.int.moveBack.dx, box = [b[0] + dx, b[1], b[2] + dx, b[3]];
    const clip = new Path2D(); clip.roundRect(box[0] * K, box[1] * K, (box[2] - box[0]) * K, (box[3] - box[1]) * K, 2.6 * K);
    fillGaps(ic, await loadBlank(vehicle, 'int'), box, clip);
  }
  if (!oldInt) toOriginalLayout(ic, t);
  paintFront(ic, t, await loadFront(vehicle)); // 예전 도안의 앞모습 그림도 덮음 (앞면은 이름 자리)
  for (const h of t.int.hints || []) eraseHint(ic, h);
  for (const v of t.int.views) {
    ic.save();
    const b = v.bbox, r = 2.6 * K;
    const clip = new Path2D();
    clip.roundRect(b[0] * K, b[1] * K, (b[2] - b[0]) * K, (b[3] - b[1]) * K, r);
    ic.clip(clip);
    ic.fillStyle = roof;
    for (const q of v.roof) ic.fillRect(q[0] * K, q[1] * K, (q[2] - q[0]) * K, (q[3] - q[1]) * K);
    const glass = new Path2D();
    for (const q of v.window) glass.rect(q[0] * K, q[1] * K, (q[2] - q[0]) * K, (q[3] - q[1]) * K);
    paintGlass(ic, glass, v.window);
    ic.restore();
    im2.save(); im2.clip(clip); im2.fillStyle = MAT_GLASS; im2.fill(glass); im2.restore();
  }
  // intSheet: ② 쪽을 찍은 그대로(지금 도안 배치) — 화면에 '찍은 도안'으로 보여 줄 때. int는 3D용(원본 배치로 되돌림)
  return { vehicle, ext, extSheet, bodyColor, int, intSheet: copyCanvas(intSrc), extMat, intMat, roof, roofPicked: !!pick.color, roofIndex: pick.index, name: !!name, nameCanvas: name };
}
