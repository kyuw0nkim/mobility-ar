// AR 버전: 마커 2개 같이 비추기 시험 (가상 디오라마, 가짜 ARCore)
//  1) 지도 만들기: 마커 하나씩(XRMarkerMapper, 이전 방식) ↔ 이웃 2개 같이(XRPairMapper)
//     테이블 둘레를 한 바퀴 걸으며 비춤. 모서리 잡음 0.8px, 마커 들뜸 ±1°, ARCore 잡음 0.3cm·0.2°,
//     ARCore 밀림: 걸은 거리의 0~3%만큼 한쪽으로 쌓임(방향은 천천히 바뀜, 위아래는 그 1/5)
//     지도 오차 = 만든 지도를 실제 배치에 가장 잘 겹쳤을 때 남는 마커 위치 차이 (지도 좌표계는 마음대로라서)
//     테이블 기울기 0.5°, 마커 높이 ±0.3cm 경우도 (도로 면을 기울어진 평면으로 풀어야 맞음)
//  2) 위치 맞추기: 맞는 지도(오차 0.3cm·0.4°)로, 마커 1개만 보이게 vs 2개 같이 보이게 비출 때 디오라마 곳곳의 위치 오차
import { project, markerCorners, transformPoint, rodrigues, mul3 } from '../src/geometry.js';
import { RoadPoseTracker } from '../src/tracking.js';
import { roadToWorld, roadToCv, levelEstimate, AlignmentFuser, CM } from '../src/xr-align.js';
import { XRMarkerMapper, XRPairMapper } from '../src/xr-mapper.js';
import { gauss, reseed } from './pose-sim.mjs';

const PW = 693, PH = 433, K = [540, 0, PW / 2, 0, 540, PH / 2, 0, 0, 1];
const TRUE = { p: [0.4, -0.8, -1.0], yaw: 0.7 };
const TW = 480, TH = 190; // 전시 테이블 (cm)
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const L = Math.hypot(...a); return a.map((v) => v / L); };
const lookAtW = (pos, tgt) => {
  const z = norm(sub(tgt, pos)), x = norm(cross(z, [0, 1, 0])), y = cross(z, x);
  return { R: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: pos };
};

// 테두리 마커: 긴 변 8개(60cm 간격), 짧은 변 3개 → 22개. 테이블 가장자리 바로 안쪽, 방향 제각각
function layout() {
  const ids = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24];
  const pos = [];
  for (let i = 0; i < 8; i++) pos.push([30 + i * 60, 6], [30 + i * 60, TH - 6]);
  for (let i = 0; i < 3; i++) pos.push([6, 35 + i * 60], [TW - 6, 35 + i * 60]);
  return pos.map(([x, y], k) => ({ id: ids[k], x, y, size: 8, rot: (k * 47) % 360, tilt: [gauss(), gauss()] }));
}
let TABLE_TILT = 0; // 테이블 기울기(°, x 방향)
const trueCorners = (q) => markerCorners(q).map(([x, y]) => [x, y, (q.dz || 0) + x * Math.tan(TABLE_TILT * Math.PI / 180) + (x - q.x) * Math.tan(q.tilt[0] * Math.PI / 180) + (y - q.y) * Math.tan(q.tilt[1] * Math.PI / 180)]);
// 참 카메라(세계 ← cv)에서 보이는 마커
function observe(truth, wcTrue) {
  const pose = roadToCv(TRUE, wcTrue);
  const obs = [];
  for (const q of truth) {
    const cs = trueCorners(q);
    if (!cs.every((X) => transformPoint(pose, X)[2] > 5)) continue;
    const uv = cs.map((X) => project(K, pose.R, pose.t, X));
    if (!uv.every(([u, v]) => u > 3 && v > 3 && u < PW - 3 && v < PH - 3)) continue;
    obs.push({ id: q.id, c: uv.map(([u, v]) => [u + gauss() * 0.8, v + gauss() * 0.8]) });
  }
  return obs;
}
// 둘레(테이블 가장자리에서 out cm 바깥) 위의 점: s는 0~1 한 바퀴. 반환 [가장자리 점, 바깥 방향]
function rim(s) {
  const P = 2 * (TW + TH);
  let d = ((s % 1) + 1) % 1 * P;
  if (d < TW) return [[d, 0], [0, -1]]; d -= TW;
  if (d < TH) return [[TW, d], [1, 0]]; d -= TH;
  if (d < TW) return [[TW - d, TH], [0, 1]]; d -= TW;
  return [[0, TH - d], [-1, 0]];
}
// 지도(id→{x,y})를 실제 배치에 가장 잘 겹친 뒤 남는 위치 차이 (cm)
function mapError(est, truth) {
  const A = truth.filter((q) => est.has(q.id));
  const a = A.map((q) => [q.x, q.y]), b = A.map((q) => [est.get(q.id).x, est.get(q.id).y]);
  const ma = [0, 1].map((k) => a.reduce((s, p) => s + p[k], 0) / a.length), mb = [0, 1].map((k) => b.reduce((s, p) => s + p[k], 0) / b.length);
  let c = 0, s = 0;
  a.forEach((p, i) => { const x = p[0] - ma[0], y = p[1] - ma[1], u = b[i][0] - mb[0], v = b[i][1] - mb[1]; c += u * x + v * y; s += u * y - v * x; });
  // b ≈ R(th)·a → b를 -th만큼 돌려 a에 겹침
  const th = Math.atan2(-s, c), cc = Math.cos(th), ss = Math.sin(th);
  const errs = b.map((p, i) => {
    const u = p[0] - mb[0], v = p[1] - mb[1];
    return Math.hypot(cc * u + ss * v + ma[0] - a[i][0], -ss * u + cc * v + ma[1] - a[i][1]);
  });
  return { mean: errs.reduce((x, y) => x + y, 0) / errs.length, max: Math.max(...errs), n: errs.length };
}

console.log('1) 지도 만들기: 테이블 480×190cm, 8cm 마커 22개(약 60cm 간격), 둘레를 한 바퀴 + 처음 마커까지');
let fail = false;
for (const [driftPerM, tilt, dz] of [[0, 0, 0], [0.01, 0, 0], [0.02, 0, 0], [0.03, 0, 0], [0.01, 0.5, 0.3]]) {
  reseed(7);
  TABLE_TILT = tilt;
  const truth = layout();
  for (const q of truth) q.dz = gauss() * dz;
  const oldM = new XRMarkerMapper({ size: 8 }), newM = new XRPairMapper({ size: 8 });
  let drift = [0, 0, 0], prev = null, walked = 0, pairFrames = 0, dDir = gauss() * 3;
  const steps = 420; // 13.4m 둘레를 약 3.3cm씩 (+ 처음 마커가 다시 보이게 조금 더)
  for (let i = 0; i <= steps * 1.06; i++) {
    const s = i / steps;
    const [e, out] = rim(s), [ahead] = rim(s + 0.01);
    const camR = [e[0] + out[0] * (50 + gauss() * 3), e[1] + out[1] * (50 + gauss() * 3), 45 + gauss() * 3];
    const tgtR = [ahead[0] - out[0] * 8, ahead[1] - out[1] * 8, 0];
    const camW = roadToWorld(TRUE, camR), wcTrue = lookAtW(camW, roadToWorld(TRUE, tgtR));
    if (prev) { const step = 2 * (TW + TH) / steps * CM; walked += step; dDir += gauss() * 0.05; drift = [drift[0] + Math.cos(dDir) * driftPerM * step, drift[1] + gauss() * 0.2 * driftPerM * step, drift[2] + Math.sin(dDir) * driftPerM * step]; }
    prev = camW;
    const dR = rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]);
    const wcMeas = { R: mul3(dR, wcTrue.R), t: wcTrue.t.map((v, k) => v + gauss() * 0.003 + drift[k]) };
    const obs = observe(truth, wcTrue);
    if (obs.length >= 2) pairFrames++;
    oldM.addFrame(obs, K, wcMeas);
    newM.addFrame(obs, K, wcMeas);
  }
  const ro = oldM.solve();
  const tStart = performance.now();
  const rn = newM.solve();
  const eo = mapError(new Map(ro.markers.map((m) => [m.id, m])), truth), en = mapError(new Map(rn.markers.map((m) => [m.id, m])), truth);
  console.log(`  ARCore 밀림 ${(driftPerM * 100).toFixed(0)}%${tilt ? `, 테이블 ${tilt}° 기울기·마커 높이 ±${dz}cm` : ''} (${walked.toFixed(1)}m, 2개 이상 보인 프레임 ${pairFrames}): ` +
    `하나씩 ${eo.n}개 평균 ${eo.mean.toFixed(2)}·최대 ${eo.max.toFixed(2)}cm → 2개 같이 ${en.n}개 평균 ${en.mean.toFixed(2)}·최대 ${en.max.toFixed(2)}cm ` +
    `(모서리 ${rn.errorCm.toFixed(2)}cm, 찾은 기울기 ${rn.tiltDeg.toFixed(2)}°, ARCore와 차이 ${rn.driftCm.toFixed(2)}cm, ARCore로만 ${rn.arcoreOnly.length}개, ${((performance.now() - tStart) / 1000).toFixed(1)}초)`);
  if (en.n !== truth.length || en.mean > 0.9 || en.max > 2) fail = true;
  if (driftPerM >= 0.01 && en.mean > eo.mean * 0.5) fail = true;
  // 바로 위치 맞춤(align)도 쓸 만한지: 지도 원점 근처가 실제와 몇 cm
  const a = roadToWorld(rn.align, [rn.markers[0].x, rn.markers[0].y, 0]);
  const t0 = truth.find((q) => q.id === rn.markers[0].id), b = roadToWorld(TRUE, [t0.x, t0.y, 0]);
  const d = Math.hypot(a[0] - b[0], a[2] - b[2]) / CM;
  if (driftPerM === 0 && d > 2) { console.log(`  지도 직후 위치 맞춤 오차 ${d.toFixed(2)}cm`); fail = true; }
}

TABLE_TILT = 0;
console.log('2) 위치 맞추기: 맞는 지도로 테두리를 비출 때, 디오라마 곳곳(도로 위 점)의 위치 오차');
const res = {};
for (const mode of ['1개', '2개']) {
  const all = [];
  for (let ws = 1; ws <= 6; ws++) {
    reseed(ws * 101);
    const truth = layout();
    const map = truth.map((q) => ({ id: q.id, x: q.x + gauss() * 0.3, y: q.y + gauss() * 0.3, size: 8, rot: q.rot + gauss() * 0.4 }));
    const fuser = new AlignmentFuser(), tracker = new RoadPoseTracker();
    // 앞쪽 긴 변(y=6)의 마커 하나(1개) 또는 이웃 두 마커 사이(2개)를 40~70cm에서 4초 동안 비춤
    const i0 = 2 + (ws % 3);
    const m0 = truth.find((q) => q.x === 30 + i0 * 60 && q.y === 6);
    const look = mode === '1개' ? [m0.x, m0.y] : [m0.x + 30, m0.y];
    for (let f = 0; f < 24; f++) {
      const dist = mode === '1개' ? 32 : 55;
      const camR = [look[0] + 4 * Math.sin(f * 0.4) + gauss(), -dist + 3 * Math.sin(f * 0.3), 35 + 3 * Math.sin(f * 0.5)];
      const wcTrue = lookAtW(roadToWorld(TRUE, camR), roadToWorld(TRUE, [look[0], look[1] + 4, 0]));
      const dR = rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]);
      const wcMeas = { R: mul3(dR, wcTrue.R), t: wcTrue.t.map((v) => v + gauss() * 0.003) };
      let obs = observe(truth, wcTrue);
      if (mode === '1개') obs = obs.filter((o) => o.id === m0.id);
      const r = tracker.update(obs, map, K, f * 250);
      if (!r.pose) continue;
      const vis = map.filter((m) => obs.some((o) => o.id === m.id));
      let span = 0;
      for (const a of vis) for (const b of vis) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
      const anchor = [vis.reduce((s, m) => s + m.x, 0) / vis.length, vis.reduce((s, m) => s + m.y, 0) / vis.length, 0];
      fuser.add(levelEstimate(r.pose, wcMeas, anchor, span), r.count);
    }
    if (!fuser.ready) { console.log(`  ${mode} 디오라마 ${ws}: 맞추지 못함`); fail = true; continue; }
    const A = fuser.result;
    for (let x = 30; x <= TW - 30; x += 60) for (const y of [40, 95, 150]) {
      const a = roadToWorld(A, [x, y, 0]), b = roadToWorld(TRUE, [x, y, 0]);
      all.push(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / CM);
    }
  }
  res[mode] = { mean: all.reduce((a, b) => a + b, 0) / all.length, max: Math.max(...all) };
  console.log(`  마커 ${mode} 보이게: 평균 ${res[mode].mean.toFixed(2)}cm, 최대 ${res[mode].max.toFixed(2)}cm`);
}
if (!(res['2개'].mean < res['1개'].mean * 0.6)) fail = true;

console.log('3) 경로 기록처럼 걸으며(지도 원점이 태블릿 뒤에 있는 때가 많음): 지금 보는 도로 지점이 실제와 어긋나는 정도');
{
  const rimPt = rim;
  for (const [dr, dyawLap] of [[0, 0], [0.01, 1], [0.02, 3]]) {
    reseed(5);
    TABLE_TILT = 0;
    const truth = layout();
    const map = truth.map((q) => ({ id: q.id, x: q.x + gauss() * 0.4, y: q.y + gauss() * 0.4, size: 8, rot: q.rot + gauss() * 0.4 }));
    const fuser = new AlignmentFuser({ minSpan: 24 }), tracker = new RoadPoseTracker();
    let dp = [0, 0, 0], dyaw = 0, dDir = 1;
    const errs = [];
    const steps = 900;
    for (let i = 0; i < steps; i++) {
      const s = i / steps, step = 2 * (TW + TH) / steps * CM;
      dDir += gauss() * 0.05; dp = [dp[0] + Math.cos(dDir) * dr * step, 0, dp[2] + Math.sin(dDir) * dr * step]; dyaw += dyawLap * Math.PI / 180 / steps;
      const [e, out] = rimPt(s);
      const lookMarker = (i % 40) < 10; // 대부분은 도로를, 가끔 마커 쪽을 봄
      const camR = [e[0] + out[0] * 35, e[1] + out[1] * 35, 40];
      const tgtR = lookMarker ? [e[0] + (out[1] ? 25 : 0), e[1] + (out[0] ? 25 : 0), 0] : [e[0] - out[0] * 30, e[1] - out[1] * 30, 0];
      const wcTrue = lookAtW(roadToWorld(TRUE, camR), roadToWorld(TRUE, tgtR));
      // ARCore가 알려 주는 자세: 세계가 dyaw만큼 돌고 dp만큼 밀린 것
      const c = Math.cos(dyaw), sn = Math.sin(dyaw);
      const rot = (v) => [c * v[0] + sn * v[2], v[1], -sn * v[0] + c * v[2]];
      const wcMeas = { R: mul3(mul3(rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]), [c, 0, sn, 0, 1, 0, -sn, 0, c]), wcTrue.R), t: rot(wcTrue.t).map((v, k) => v + dp[k] + gauss() * 0.002) };
      const obs = observe(truth, wcTrue);
      if (i % 2 === 0 && obs.length) {
        const r = tracker.update(obs, map, K, i * 200);
        if (r.pose) {
          const vis = map.filter((m) => obs.some((o) => o.id === m.id));
          let span = 0;
          for (const a of vis) for (const b of vis) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
          const anchor = [vis.reduce((a, m) => a + m.x, 0) / vis.length, vis.reduce((a, m) => a + m.y, 0) / vis.length, 0];
          fuser.add(levelEstimate(r.pose, wcMeas, anchor, span), r.count);
        }
      }
      if (!fuser.ready) continue;
      const X = [e[0] - out[0] * 30, e[1] - out[1] * 30, 0];
      const real = rot(roadToWorld(TRUE, X)).map((v, k) => v + dp[k]);
      const shown = roadToWorld(fuser.result, X);
      errs.push(Math.hypot(shown[0] - real[0], shown[2] - real[2]) / CM);
    }
    errs.sort((a, b) => a - b);
    const mx = errs.at(-1);
    console.log(`  ARCore 밀림 ${(dr * 100).toFixed(0)}%·방향 ${dyawLap}°/바퀴: 평균 ${(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(2)}cm, 90% ${errs[Math.floor(errs.length * 0.9)].toFixed(2)}cm, 최대 ${mx.toFixed(2)}cm`);
    if (mx > 5) fail = true; // 예전에는 원점이 뒤에 있을 때 거울 해(180° 뒤집힘)를 골라 수 m씩 튐
  }
}
if (fail) { console.log('실패'); process.exit(1); }
console.log('통과');
