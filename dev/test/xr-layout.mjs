// 마커 배치 비교: 실제 전시 디오라마(루트 diorama.json의 마커 자리, 약 225×520cm, 8cm 마커 12개, 간격 1~1.6m)로
//  1) 지도 만들기(마커 2개 같이 비추며 한 바퀴) → 지도 오차
//  2) 그 지도로 걸어다니며 볼 때 화면에 보이는 마커 테두리·도로 점이 실제 자리에서 어긋나는 정도
// 를 재고, 마커를 더 붙이거나(변 가운데, 디오라마 한가운데) 크게 하거나 모서리를 더 정확히 찾을 때와 비교한다.
// 실행: node test/xr-layout.mjs   (몇 초~수십 초)
import { readFileSync } from 'node:fs';
import { project, markerCorners, transformPoint, rodrigues, mul3 } from '../src/geometry.js';
import { RoadPoseTracker } from '../src/tracking.js';
import { roadToWorld, roadToCv, levelEstimate, AlignmentFuser, CM } from '../src/xr-align.js';
import { XRPairMapper } from '../src/xr-mapper.js';
import { gauss, rnd, reseed } from './pose-sim.mjs';

const PW = 693, PH = 433, K = [540, 0, PW / 2, 0, 540, PH / 2, 0, 0, 1];
const TRUE = { p: [0.4, -0.8, -1.0], yaw: 0.7 };
const dio = JSON.parse(readFileSync(new URL('../../diorama.json', import.meta.url)));
const BASE = dio.roadMarkers.map((m) => ({ id: m.id, x: m.x, y: m.y, rot: m.rot }));
const PATH = dio.path;
const xs = BASE.map((m) => m.x), ys = BASE.map((m) => m.y);
const X0 = Math.min(...xs) - 4, X1 = Math.max(...xs) + 4, Y0 = Math.min(...ys) - 4, Y1 = Math.max(...ys) + 4;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const L = Math.hypot(...a); return a.map((v) => v / L); };
const lookAtW = (pos, tgt) => { const z = norm(sub(tgt, pos)), x = norm(cross(z, [0, 1, 0])), y = cross(z, x); return { R: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: pos }; };
const mv = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const mtv = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];

// 배치 만들기: base + 이웃 사이 가운데(between) + 한가운데(center)
function makeLayout({ between = false, center = false, size = 8 }) {
  // 둘레 순서(지도 저장 순서가 둘레를 따라감)를 지킴: between이면 a, (a+b)/2, b, ...
  const out = [];
  let nid = 25;
  for (let i = 0; i < BASE.length; i++) {
    const a = BASE[i], b = BASE[(i + 1) % BASE.length];
    out.push({ ...a });
    if (between) out.push({ id: nid++, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, rot: a.rot });
  }
  if (center) out.push({ id: nid++, x: (X0 + X1) / 2, y: (Y0 + Y1) / 2, rot: 0 });
  return out.map((m) => ({ ...m, size, tilt: [gauss() * 0.7, gauss() * 0.7], dz: gauss() * 0.1 }));
}
const trueCorners = (q) => markerCorners(q).map(([x, y]) => [x, y, q.dz + (x - q.x) * Math.tan(q.tilt[0] * Math.PI / 180) + (y - q.y) * Math.tan(q.tilt[1] * Math.PI / 180)]);
// 검출: 화면 안, 한 변 12px·짧은 변 7px 넘게 보일 때만. px: 모서리 잡음
function observe(truth, wcTrue, px) {
  const pose = roadToCv(TRUE, wcTrue); const obs = [];
  for (const q of truth) {
    const cs = trueCorners(q);
    if (!cs.every((X) => transformPoint(pose, X)[2] > 5)) continue;
    const uv = cs.map((X) => project(K, pose.R, pose.t, X));
    if (!uv.every(([u, v]) => u > 3 && v > 3 && u < PW - 3 && v < PH - 3)) continue;
    const sides = uv.map((a, i) => Math.hypot(a[0] - uv[(i + 1) % 4][0], a[1] - uv[(i + 1) % 4][1]));
    if (Math.max(...sides) < 12 || Math.min(...sides) < 7) continue;
    obs.push({ id: q.id, c: uv.map(([u, v]) => [u + gauss() * px, v + gauss() * px]) });
  }
  return obs;
}
// 테이블 둘레(바깥으로 out cm): s 0~1
function rim(s) {
  const W = X1 - X0, H = Y1 - Y0, P = 2 * (W + H); let d = ((s % 1) + 1) % 1 * P;
  if (d < W) return [[X0 + d, Y0], [0, -1]]; d -= W;
  if (d < H) return [[X1, Y0 + d], [1, 0]]; d -= H;
  if (d < W) return [[X1 - d, Y1], [0, 1]]; d -= W;
  return [[X0, Y1 - d], [-1, 0]];
}
// 지도 → 실제로 가장 잘 겹치는 2D 변환 (지도 좌표는 마음대로라서)
function fit(map, truth) {
  const A = truth.filter((q) => map.has(q.id));
  const a = A.map((q) => [q.x, q.y]), b = A.map((q) => [map.get(q.id).x, map.get(q.id).y]);
  const ma = [0, 1].map((k) => a.reduce((s, p) => s + p[k], 0) / a.length), mb = [0, 1].map((k) => b.reduce((s, p) => s + p[k], 0) / b.length);
  let c = 0, s = 0;
  a.forEach((p, i) => { const x = p[0] - ma[0], y = p[1] - ma[1], u = b[i][0] - mb[0], v = b[i][1] - mb[1]; c += x * u + y * v; s += x * v - y * u; });
  const th = Math.atan2(s, c), cc = Math.cos(th), ss = Math.sin(th);
  const toMap = ([x, y]) => [cc * (x - ma[0]) - ss * (y - ma[1]) + mb[0], ss * (x - ma[0]) + cc * (y - ma[1]) + mb[1]];
  const errs = A.map((q, i) => { const p = toMap(a[i]); return Math.hypot(p[0] - b[i][0], p[1] - b[i][1]); });
  return { toMap, mean: errs.reduce((x, y) => x + y, 0) / errs.length, max: Math.max(...errs), n: A.length };
}

function mapRun(truth, { px, drift = 0.01, minSize = 20 }) {
  const mapper = new XRPairMapper({ size: truth[0].size, minSize });
  let dp = [0, 0, 0], dDir = gauss() * 3, prev = null;
  const ring = truth.filter((q) => BASE.some((b) => b.id === q.id) || q.id < 40 && !(q.x === (X0 + X1) / 2 && q.y === (Y0 + Y1) / 2));
  const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
  for (let k = 0; k <= ring.length; k++) { // 처음 쌍까지 다시 (고리 닫기)
    const a = ring[k % ring.length], b = ring[(k + 1) % ring.length];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, gap = Math.hypot(a.x - b.x, a.y - b.y);
    // 바깥 방향: 테이블 가운데에서 멀어지는 쪽
    let ox = mx - cx, oy = my - cy; const L = Math.hypot(ox, oy); ox /= L; oy /= L;
    const back = Math.max(55, 0.9 * gap); // 둘 다 화면에 들어오게 물러섬
    for (let f = 0; f < 30; f++) {
      const j = (f / 29 - 0.5) * 0.4 * gap; // 옆으로 조금씩 움직이며
      const camR = [mx + ox * (back + gauss() * 6) + -oy * j, my + oy * (back + gauss() * 6) + ox * j, 50 + rnd() * 20];
      const tgtR = [mx - ox * 10 + gauss() * 3, my - oy * 10 + gauss() * 3, 0];
      const camW = roadToWorld(TRUE, camR), wcTrue = lookAtW(camW, roadToWorld(TRUE, tgtR));
      if (prev) { const step = Math.hypot(...sub(camW, prev)); dDir += gauss() * 0.05; dp = [dp[0] + Math.cos(dDir) * drift * step, dp[1] + gauss() * 0.2 * drift * step, dp[2] + Math.sin(dDir) * drift * step]; }
      prev = camW;
      const wcMeas = { R: mul3(rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]), wcTrue.R), t: wcTrue.t.map((v, k2) => v + gauss() * 0.003 + dp[k2]) };
      mapper.addFrame(observe(truth, wcTrue, px), K, wcMeas);
    }
  }
  const r = mapper.solve();
  return { markers: r.markers, arcoreOnly: r.arcoreOnly.length, ...fit(new Map(r.markers.map((m) => [m.id, m])), truth) };
}

// 걸어다니며 보기: 둘레 50~150cm 밖, 눈높이 45~75cm, 가까운 도로 점(경로)을 봄. 화면 가운데 도로 점과 보이는 마커 테두리의 어긋남
function viewRun(truth, map, toMap, { px, drift = 0.015, steps = 1500 }) {
  const fuser = new AlignmentFuser({ minSpan: 3 * truth[0].size }), tracker = new RoadPoseTracker();
  let dp = [0, 0, 0], dyaw = 0, dDir = 1, tgt = null, out = 80, hgt = 55;
  const road = [], mk = [];
  let multi = 0, frames = 0;
  for (let i = 0; i < steps; i++) {
    const s = 1.5 * i / steps;
    dDir += gauss() * 0.05;
    const step = 1.5 * 2 * ((X1 - X0) + (Y1 - Y0)) / steps * CM;
    dp = [dp[0] + Math.cos(dDir) * drift * step, dp[1] + gauss() * drift * step * 0.2, dp[2] + Math.sin(dDir) * drift * step];
    dyaw += 1.5 * 1.5 * Math.PI / 180 / steps;
    const [e, o] = rim(s);
    if (i % 25 === 0) {
      out = 50 + rnd() * 100; hgt = 45 + rnd() * 30;
      // 가까운 경로 점 하나 (보통 1m 안쪽)
      const cands = PATH.filter((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) < 140);
      tgt = cands.length ? cands[Math.floor(rnd() * cands.length)] : PATH[Math.floor(rnd() * PATH.length)];
    }
    const X = [tgt[0], tgt[1], 0];
    const camR = [e[0] + o[0] * out, e[1] + o[1] * out, hgt];
    const wcTrue = lookAtW(roadToWorld(TRUE, camR), roadToWorld(TRUE, X));
    const c = Math.cos(dyaw), sn = Math.sin(dyaw);
    const rot = (v) => [c * v[0] + sn * v[2], v[1], -sn * v[0] + c * v[2]];
    const Rm = mul3(mul3(rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]), [c, 0, sn, 0, 1, 0, -sn, 0, c]), wcTrue.R);
    const wcMeas = { R: Rm, t: rot(wcTrue.t).map((v, k) => v + dp[k] + gauss() * 0.002) };
    const obs = i % 2 === 0 ? observe(truth, wcTrue, px) : [];
    if (obs.length) {
      const r = tracker.update(obs, map, K, i * 100);
      if (r.pose) {
        const vis = map.filter((m) => obs.some((q) => q.id === m.id));
        const anchor = [vis.reduce((a, m) => a + m.x, 0) / vis.length, vis.reduce((a, m) => a + m.y, 0) / vis.length, 0];
        let span = 0;
        for (const a of vis) for (const b of vis) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
        fuser.add(levelEstimate(r.pose, wcMeas, anchor, span), r.count);
        frames++; if (span >= fuser.minSpan) multi++;
      }
    }
    if (!fuser.ready || i < 60) continue;
    // 실제 점 Xt(도로 실제 좌표)를 앱이 그리는 자리: 지도 좌표 toMap(Xt)를 맞춘 위치로 → 측정 세계 → 실제 카메라 기준으로 옮겨 실제 자리와 비교
    const err = (Xt) => {
      const Xm = toMap(Xt);
      const Wd = roadToWorld(fuser.result, [Xm[0], Xm[1], 0]);
      const Wseen = mv(wcTrue.R, mtv(Rm, sub(Wd, wcMeas.t))).map((v, k) => v + wcTrue.t[k]);
      return Math.hypot(...sub(Wseen, roadToWorld(TRUE, [Xt[0], Xt[1], 0]))) / CM;
    };
    road.push(err(tgt));
    const pose = roadToCv(TRUE, wcTrue);
    for (const q of truth) {
      const pc = transformPoint(pose, [q.x, q.y, 0]);
      if (pc[2] < 5) continue;
      const u = project(K, pose.R, pose.t, [q.x, q.y, 0]);
      if (u[0] > 0 && u[1] > 0 && u[0] < PW && u[1] < PH) mk.push(err([q.x, q.y]));
    }
  }
  const st = (v) => { v = v.slice().sort((a, b) => a - b); return { mean: v.reduce((a, b) => a + b, 0) / v.length, p90: v[Math.floor(v.length * 0.9)] }; };
  return { road: st(road), mk: st(mk), multiPct: frames ? 100 * multi / frames : 0 };
}

const cases = [
  ['지금 (8cm 12개)', {}, 0.8],
  ['지도 만들기 크기 기준 20→14px', { minSize: 14 }, 0.8],
  ['지도 만들기 크기 기준 20→10px', { minSize: 10 }, 0.8],
  ['모서리 더 정확히 찾기 (잡음 0.8→0.3px)', {}, 0.3],
  ['한가운데 1개 추가 (13개)', { center: true }, 0.8],
  ['변마다 사이에 1개씩 추가 (24개, 간격 50~80cm)', { between: true }, 0.8],
  ['마커 12cm로 크게 (12개)', { size: 12 }, 0.8],
  ['사이 추가 + 모서리 정확히', { between: true }, 0.3],
  ['12cm + 사이 추가 + 모서리 정확히', { between: true, size: 12 }, 0.3],
];
console.log(`실제 디오라마(${(X1 - X0).toFixed(0)}×${(Y1 - Y0).toFixed(0)}cm, 마커 ${BASE.length}개) · ARCore 밀림 1~1.5% · 시드 3개 평균`);
console.log('배치 | 지도 오차 평균/최대 | 걸으며 볼 때: 화면 가운데 도로 점 평균/90% | 보이는 마커 테두리 평균/90% | 마커 2개 같이 보인 비율');
for (const [name, o, px] of cases) {
  const acc = { ao: 0, mm: 0, mx: 0, r: 0, r9: 0, m: 0, m9: 0, mp: 0 };
  const seeds = [3, 5, 9];
  for (const sd of seeds) {
    reseed(sd);
    const truth = makeLayout(o);
    const m = mapRun(truth, { px, minSize: o.minSize || 20 });
    reseed(sd + 100);
    const v = viewRun(truth, m.markers, m.toMap, { px });
    acc.ao += m.arcoreOnly; acc.mm += m.mean; acc.mx = Math.max(acc.mx, m.max); acc.r += v.road.mean; acc.r9 += v.road.p90; acc.m += v.mk.mean; acc.m9 += v.mk.p90; acc.mp += v.multiPct;
  }
  const n = seeds.length;
  console.log(`${name} | ARCore로만 ${(acc.ao / n).toFixed(1)}개 · ${(acc.mm / n).toFixed(2)} / ${acc.mx.toFixed(2)}cm | ${(acc.r / n).toFixed(2)} / ${(acc.r9 / n).toFixed(2)}cm | ${(acc.m / n).toFixed(2)} / ${(acc.m9 / n).toFixed(2)}cm | ${(acc.mp / n).toFixed(0)}%`);
}
