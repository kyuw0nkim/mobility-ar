// 경로 기록 시뮬레이션: 테이블(480×190cm) 둘레를 걸으며 조준점으로 도로를 탭할 때 저장되는 도로 좌표의 오차.
// ARCore 밀림(걸은 거리 비례 위치 + 방향), 순간 튐(재인식), 테이블 기울기, 마커가 오래 안 보이는 경우를 본다.
// '바로잡은 뒤' = 마커를 다시 본 뒤 DriftCorrector가 고친 값 (실제로 저장되는 값)
import { project, markerCorners, transformPoint, rodrigues, mul3 } from '../src/geometry.js';
import { RoadPoseTracker } from '../src/tracking.js';
import { roadToWorld, roadToCv, levelEstimate, AlignmentFuser, rayToRoad, DriftCorrector, CM } from '../src/xr-align.js';
import { gauss, reseed } from './pose-sim.mjs';
import { SimAnchors } from './xr-walk.mjs';
const PW = 693, PH = 433, K = [540, 0, PW / 2, 0, 540, PH / 2, 0, 0, 1];
const TRUE = { p: [0.4, -0.8, -1.0], yaw: 0.7 };
const TW = 480, TH = 190;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const L = Math.hypot(...a); return a.map((v) => v / L); };
const lookAtW = (pos, tgt) => { const z = norm(sub(tgt, pos)), x = norm(cross(z, [0, 1, 0])), y = cross(z, x); return { R: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: pos }; };
function layout() {
  const ids = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24];
  const pos = [];
  for (let i = 0; i < 8; i++) pos.push([30 + i * 60, 6], [30 + i * 60, TH - 6]);
  for (let i = 0; i < 3; i++) pos.push([6, 35 + i * 60], [TW - 6, 35 + i * 60]);
  return pos.map(([x, y], k) => ({ id: ids[k], x, y, size: 8, rot: (k * 47) % 360, tilt: [gauss(), gauss()] }));
}
let TILT = 0;
const zAt = (x, y) => x * Math.tan(TILT * Math.PI / 180) + y * Math.tan(TILT * 0.4 * Math.PI / 180);
const trueCorners = (q) => markerCorners(q).map(([x, y]) => [x, y, (q.dz || 0) + zAt(x, y) + (x - q.x) * Math.tan(q.tilt[0] * Math.PI / 180) + (y - q.y) * Math.tan(q.tilt[1] * Math.PI / 180)]);
function observe(truth, wcTrue) {
  const pose = roadToCv(TRUE, wcTrue); const obs = [];
  for (const q of truth) {
    const cs = trueCorners(q);
    if (!cs.every((X) => transformPoint(pose, X)[2] > 5)) continue;
    const uv = cs.map((X) => project(K, pose.R, pose.t, X));
    if (!uv.every(([u, v]) => u > 3 && v > 3 && u < PW - 3 && v < PH - 3)) continue;
    obs.push({ id: q.id, c: uv.map(([u, v]) => [u + gauss() * 0.8, v + gauss() * 0.8]) });
  }
  return obs;
}
function rim(s) {
  const P = 2 * (TW + TH); let d = ((s % 1) + 1) % 1 * P;
  if (d < TW) return [[d, 0], [0, -1]]; d -= TW;
  if (d < TH) return [[TW, d], [1, 0]]; d -= TH;
  if (d < TW) return [[TW - d, TH], [0, 1]]; d -= TW;
  return [[0, TH - d], [-1, 0]];
}
export function run({ dr = 0.01, dyawLap = 1, tilt = 0, dz = 0, jumpCm = 0, jumpDeg = 0, lookEvery = 40, lookLen = 10, seed = 5, fuserOpts = {}, detEvery = 2, inset = 30, close = false, kappa = null } = {}) {
  reseed(seed); TILT = tilt;
  const truth = layout();
  for (const q of truth) q.dz = gauss() * dz;
  const map = truth.map((q) => ({ id: q.id, x: q.x + gauss() * 0.4, y: q.y + gauss() * 0.4, size: 8, rot: q.rot + gauss() * 0.4 }));
  const fuser = new AlignmentFuser({ minSpan: 24, ...fuserOpts }), tracker = new RoadPoseTracker();
  let dp = [0, 0, 0], dyaw = 0, dDir = 1;
  const errs = [], taps = [];
  const corr = new DriftCorrector();
  const field = kappa === null ? null : new SimAnchors(kappa);
  fuser.field = field; corr.field = field;
  const steps = 900;
  for (let i = 0; i < steps; i++) {
    const s = i / steps, step = 2 * (TW + TH) / steps * CM;
    dDir += gauss() * 0.05; dp = [dp[0] + Math.cos(dDir) * dr * step, 0, dp[2] + Math.sin(dDir) * dr * step]; dyaw += dyawLap * Math.PI / 180 / steps;
    if (jumpCm && i === 450) dp = [dp[0] + jumpCm * CM, dp[1], dp[2]];
    if (jumpDeg && i === 450) dyaw += jumpDeg * Math.PI / 180;
    const [e, out] = rim(s);
    const lookMarker = (i % lookEvery) < lookLen;
    const far = !close || i < 40;
    const camR = far ? [e[0] + out[0] * 35, e[1] + out[1] * 35, 40] : [e[0] + out[0] * 5, e[1] + out[1] * 5, 28];
    const Xr = [e[0] - out[0] * inset, e[1] - out[1] * inset];
    const X = [Xr[0], Xr[1], zAt(Xr[0], Xr[1])];
    const tgtR = lookMarker ? (far ? [e[0] + (out[1] ? 25 : 0), e[1] + (out[0] ? 25 : 0), 0] : [e[0] - out[0] * 6, e[1] - out[1] * 6, 0]) : X;
    const wcTrue = lookAtW(roadToWorld(TRUE, camR), roadToWorld(TRUE, tgtR));
    const c = Math.cos(dyaw), sn = Math.sin(dyaw);
    const rot = (v) => [c * v[0] + sn * v[2], v[1], -sn * v[0] + c * v[2]];
    const Rm = mul3(mul3(rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]), [c, 0, sn, 0, 1, 0, -sn, 0, c]), wcTrue.R);
    const wcMeas = { R: Rm, t: rot(wcTrue.t).map((v, k) => v + dp[k] + gauss() * 0.002) };
    corr.move(wcMeas.t, i * 0.1);
    if (field) { field.D = { dp, dyaw }; field.update(); if (fuser.list.length) fuser.refresh(); }
    const obs = observe(truth, wcTrue);
    if (i % detEvery === 0 && obs.length) {
      const r = tracker.update(obs, map, K, i * 100 * detEvery);
      if (r.pose) {
        const vis = map.filter((m) => obs.some((o) => o.id === m.id));
        let span = 0;
        for (const a of vis) for (const b of vis) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
        const anchor = [vis.reduce((a, m) => a + m.x, 0) / vis.length, vis.reduce((a, m) => a + m.y, 0) / vis.length, 0];
        if (fuser.add(levelEstimate(r.pose, wcMeas, anchor, span), r.count) && fuser.ready) corr.sighted(fuser.result, fuser.lastItem);
      }
    }
    if (!fuser.ready || lookMarker) continue;
    // 조준점 탭: 화면 가운데(=X를 보는 방향)로 ARCore가 알려 준 자세의 광선
    const o = wcMeas.t, d = [Rm[2], Rm[5], Rm[8]];
    const q = rayToRoad(fuser.result, o, d, 0);
    if (!q) continue;
    if (i % 3 === 0) { const pt = [q[0], q[1]]; corr.track(pt, fuser.result, 0); taps.push({ pt, Xr }); }
    errs.push({ i, e: Math.hypot(q[0] - Xr[0], q[1] - Xr[1]), multi: fuser.result.multi });
  }
  const v = errs.map((x) => x.e).sort((a, b) => a - b);
  const fin = taps.map((q) => Math.hypot(q.pt[0] - q.Xr[0], q.pt[1] - q.Xr[1])).sort((a, b) => a - b);
  return { mean: v.reduce((a, b) => a + b, 0) / v.length, p90: v[Math.floor(v.length * 0.9)], max: v.at(-1), errs,
    fin: { mean: fin.reduce((a, b) => a + b, 0) / fin.length, p90: fin[Math.floor(fin.length * 0.9)], max: fin.at(-1) } };
}
const f = (r) => `평균 ${r.mean.toFixed(2)} · 90% ${r.p90.toFixed(2)} · 최대 ${r.max.toFixed(2)}cm`;
if ((process.argv[1] || '').endsWith('xr-record.mjs')) {
  let fail = false;
  console.log('경로 기록(조준점 탭) 시뮬레이션: 탭한 순간 오차 → 마커를 다시 본 뒤 바로잡은 오차');
  for (const [name, o, lim] of [
    ['수평, 밀림 0', { dr: 0, dyawLap: 0 }, 1.0],
    ['수평, 밀림 1%·방향 1°/바퀴', {}, 1.0],
    ['수평, 밀림 2%·방향 3°/바퀴', { dr: 0.02, dyawLap: 3 }, 1.1],
    ['테이블 0.5° 기울기', { tilt: 0.5 }, 1.4],
    ['기울기 + 마커 높이 ±0.3cm', { tilt: 0.5, dz: 0.3 }, 1.4],
    ['ARCore 위치 5cm 튐', { jumpCm: 5 }, 1.1],
    ['ARCore 방향 3° 튐', { jumpDeg: 3 }, 1.4],
    ['마커 드물게 봄', { lookEvery: 80 }, 1.1],
    ['안쪽 60cm 조준', { inset: 60 }, 1.6],
    ['가까이(마커 1개씩, 오래 안 보임)', { close: true, inset: 25 }, 1.3],
    ['가까이 + 밀림 1%·방향 2°', { close: true, inset: 25, dyawLap: 2 }, 2.0],
    ['가까이 + 밀림 1%·방향 2° + 앵커(안 고침)', { close: true, inset: 25, dyawLap: 2, kappa: 0 }, 2.0],
    ['가까이 + 밀림 1%·방향 2° + 앵커(절반 고침)', { close: true, inset: 25, dyawLap: 2, kappa: 0.5 }, 1.6],
    ['가까이 + 밀림 1%·방향 2° + 앵커(다 고침)', { close: true, inset: 25, dyawLap: 2, kappa: 1 }, 1.3],
    ['밀림 2%·방향 3°/바퀴 + 앵커(다 고침)', { dr: 0.02, dyawLap: 3, kappa: 1 }, 1.1],
  ]) {
    const r = run(o);
    console.log(`  ${name}: ${f(r)} → ${f(r.fin)}`);
    if (r.fin.mean > lim) fail = true;
    if (o.jumpCm || o.jumpDeg) {
      // 튄 뒤 맞춘 위치가 새 값으로 자리 잡을 때까지 (예전: 창의 절반이 바뀔 때까지 수 초 동안 4~6cm)
      const late = r.errs.filter((x) => x.i >= 470 && x.i < 560).map((x) => x.e);
      const mx = Math.max(...late);
      console.log(`    튄 뒤 20걸음~: 최대 ${mx.toFixed(2)}cm`);
      if (mx > 3) fail = true;
    }
    if (o.close && !o.kappa && !(r.fin.mean < r.mean * 0.8)) fail = true;
  }
  if (fail) { console.log('실패'); process.exit(1); }
  console.log('통과');
}
