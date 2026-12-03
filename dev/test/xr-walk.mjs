// 걸어다니며 볼 때 차(디오라마)가 제자리에 붙어 보이는지: 테이블(480×190cm) 둘레를 서서 걸으며
// 가까운 도로·건너편 도로를 번갈아 볼 때, 화면 가운데 도로 점이 실제 자리에서 얼마나 떠 보이는지(3D 오차, 위아래 오차).
// 서 있는 사람 눈높이(테이블 위 45~70cm), 테이블에서 50~120cm 떨어져 걸음, 멀리 비스듬히 보이는 마커도 인식.
// ARCore 밀림(걸은 거리 비례)과 잡음 포함. 실제 앱처럼 화면 크기 693×433, 초점 540px, 마커 8cm.
import { project, markerCorners, transformPoint, rodrigues, mul3 } from '../src/geometry.js';
import { RoadPoseTracker } from '../src/tracking.js';
import { roadToWorld, roadToCv, levelEstimate, AlignmentFuser, CM } from '../src/xr-align.js';
import { AnchorField } from '../src/xr-anchors.js';
import { gauss, rnd, reseed } from './pose-sim.mjs';

const PW = 693, PH = 433, K = [540, 0, PW / 2, 0, 540, PH / 2, 0, 0, 1];
const TRUE = { p: [0.4, -0.8, -1.0], yaw: 0.7 };
const TW = 480, TH = 190;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const L = Math.hypot(...a); return a.map((v) => v / L); };
const lookAtW = (pos, tgt) => { const z = norm(sub(tgt, pos)), x = norm(cross(z, [0, 1, 0])), y = cross(z, x); return { R: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], t: pos }; };
const mv = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const mtv = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];

function layout() {
  const ids = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24];
  const pos = [];
  for (let i = 0; i < 8; i++) pos.push([30 + i * 60, 6], [30 + i * 60, TH - 6]);
  for (let i = 0; i < 3; i++) pos.push([6, 35 + i * 60], [TW - 6, 35 + i * 60]);
  return pos.map(([x, y], k) => ({ id: ids[k], x, y, size: 8, rot: (k * 47) % 360, tilt: [gauss(), gauss()] }));
}
let TILT = 0;
const zAt = (x, y) => x * Math.tan(TILT * Math.PI / 180);
const trueCorners = (q) => markerCorners(q).map(([x, y]) => [x, y, (q.dz || 0) + zAt(x, y) + (x - q.x) * Math.tan(q.tilt[0] * Math.PI / 180) + (y - q.y) * Math.tan(q.tilt[1] * Math.PI / 180)]);
// 검출기 한계: 마커가 화면에서 너무 작거나(한 변 12px 미만) 납작하면(짧은 변 7px 미만) 못 찾음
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

// 둘레 걷기: s(0~1)에서 테이블 가장자리 점과 바깥 방향
function rim(s) {
  const P = 2 * (TW + TH); let d = ((s % 1) + 1) % 1 * P;
  if (d < TW) return [[d, 0], [0, -1]]; d -= TW;
  if (d < TH) return [[TW, d], [1, 0]]; d -= TH;
  if (d < TW) return [[TW - d, TH], [0, 1]]; d -= TW;
  return [[0, TH - d], [-1, 0]];
}

// 가짜 ARCore 앵커: ARCore가 밀림을 고치는 만큼(kappa: 0이면 안 고침, 1이면 다 고침) 앵커 자리가 따라 움직임
export class SimAnchors extends AnchorField {
  constructor(kappa) { super(); this.kappa = kappa; this.D = null; }
  update() {
    const { dp, dyaw } = this.D;
    const rot = (th, v) => { const c = Math.cos(th), s = Math.sin(th); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };
    for (const it of this.items) {
      if (it.state === 'want') { it.state = 'ok'; it.anchor = {}; it.c0 = { p: it.cur.p.slice(), yaw: it.cur.yaw }; it.trueW = rot(-dyaw, it.cur.p.map((v, k) => v - dp[k])); it.y0 = dyaw; }
      const full = rot(dyaw, it.trueW).map((v, k) => v + dp[k]);
      it.cur = { p: it.c0.p.map((v, k) => v + this.kappa * (full[k] - v)), yaw: it.c0.yaw + this.kappa * (dyaw - it.y0) };
    }
  }
}
export function run({ makeFuser, observeFn, dr = 0.015, dyawLap = 1.5, tilt = 0, px = 0.8, seed = 7, steps = 1500, laps = 1.5, detEvery = 2, kappa = null, blind = 0 } = {}) {
  reseed(seed); TILT = tilt;
  const truth = layout();
  const map = truth.map((q) => ({ id: q.id, x: q.x + gauss() * 0.4, y: q.y + gauss() * 0.4, size: 8, rot: q.rot + gauss() * 0.4 }));
  const fuser = makeFuser(), tracker = new RoadPoseTracker();
  let dp = [0, 0, 0], dyaw = 0, dDir = 1;
  const errs = [];
  const field = kappa === null ? null : new SimAnchors(kappa);
  fuser.field = field;
  // 보는 곳: 몇 걸음마다 바꿈 (가까운 도로, 가운데, 건너편, 마커 쪽)
  let tgt = null, out = 80, hgt = 55;
  for (let i = 0; i < steps; i++) {
    const s = laps * i / steps, step = laps * 2 * (TW + TH) / steps * CM;
    dDir += gauss() * 0.05;
    dp = [dp[0] + Math.cos(dDir) * dr * step, dp[1] + gauss() * dr * step * 0.2, dp[2] + Math.sin(dDir) * dr * step];
    dyaw += dyawLap * laps * Math.PI / 180 / steps;
    const [e, o] = rim(s);
    if (i % 25 === 0) {
      out = 50 + rnd() * 70; hgt = 45 + rnd() * 25;
      const r = rnd(), inset = r < 0.3 ? 15 + rnd() * 30 : r < 0.65 ? 60 + rnd() * 60 : r < 0.85 ? 130 + rnd() * 50 : 5;
      tgt = [inset, (rnd() - 0.5) * 120];
    }
    // 보는 도로 점 (테이블 안쪽으로 inset, 옆으로 조금)
    const side = [-o[1], o[0]];
    const Xr = [e[0] - o[0] * tgt[0] + side[0] * tgt[1], e[1] - o[1] * tgt[0] + side[1] * tgt[1]];
    Xr[0] = Math.max(5, Math.min(TW - 5, Xr[0])); Xr[1] = Math.max(5, Math.min(TH - 5, Xr[1]));
    const X = [Xr[0], Xr[1], zAt(Xr[0], Xr[1])];
    const camR = [e[0] + o[0] * out, e[1] + o[1] * out, hgt];
    const wcTrue = lookAtW(roadToWorld(TRUE, camR), roadToWorld(TRUE, X));
    const c = Math.cos(dyaw), sn = Math.sin(dyaw);
    const rot = (v) => [c * v[0] + sn * v[2], v[1], -sn * v[0] + c * v[2]];
    const Rm = mul3(mul3(rodrigues([gauss() * 0.0035, gauss() * 0.0035, gauss() * 0.0035]), [c, 0, sn, 0, 1, 0, -sn, 0, c]), wcTrue.R);
    const wcMeas = { R: Rm, t: rot(wcTrue.t).map((v, k) => v + dp[k] + gauss() * 0.002) };
    if (field) { field.D = { dp, dyaw }; field.update(); if (fuser.list.length) fuser.refresh(); }
    // blind: 한 주기(300걸음) 중 앞부분만 마커 인식 (나머지는 마커가 안 보이는 곳을 걸음)
    if (i % detEvery === 0 && (!blind || i < 100 || (i % 300) < 300 * (1 - blind))) {
      const obs = observe(truth, wcTrue, px);
      if (obs.length) {
        const r = tracker.update(obs, map, K, i * 100);
        if (r.pose) fuser.add(observeFn(r, obs, map, wcMeas), r.count);
      }
    }
    if (!fuser.ready || i < 60) continue;
    // 화면 가운데 도로 점이 그려지는 자리(측정 세계) → 측정 카메라 기준 → 실제 카메라로 옮겨 실제 점과 비교
    const Wd = roadToWorld(fuser.result, [Xr[0], Xr[1], 0]);
    const inCam = mtv(Rm, sub(Wd, wcMeas.t));
    const Wseen = mv(wcTrue.R, inCam).map((v, k) => v + wcTrue.t[k]);
    const Wtrue = roadToWorld(TRUE, X);
    const d = sub(Wseen, Wtrue).map((v) => v / CM);
    errs.push({ e: Math.hypot(...d), v: Math.abs(d[1]), h: Math.hypot(d[0], d[2]) });
  }
  const st = (k) => { const v = errs.map((x) => x[k]).sort((a, b) => a - b); return { mean: v.reduce((a, b) => a + b, 0) / v.length, p90: v[Math.floor(v.length * 0.9)], max: v.at(-1) }; };
  return { all: st('e'), vert: st('v'), horiz: st('h'), n: errs.length };
}

// 지금 앱과 같은 관측
export function observeNow(r, obs, map, wc) {
  const vis = map.filter((m) => obs.some((q) => q.id === m.id));
  const anchor = [vis.reduce((s, m) => s + m.x, 0) / vis.length, vis.reduce((s, m) => s + m.y, 0) / vis.length, 0];
  let span = 0;
  for (const a of vis) for (const b of vis) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
  return levelEstimate(r.pose, wc, anchor, span);
}

if ((process.argv[1] || '').endsWith('xr-walk.mjs')) {
  const f = (r) => `3D 평균 ${r.all.mean.toFixed(2)} · 90% ${r.all.p90.toFixed(2)} · 최대 ${r.all.max.toFixed(1)} | 위아래 평균 ${r.vert.mean.toFixed(2)} · 90% ${r.vert.p90.toFixed(2)}cm`;
  for (const [name, o] of [
    ['밀림 1.5%', {}],
    ['밀림 0', { dr: 0, dyawLap: 0 }],
    ['밀림 3%·방향 3°', { dr: 0.03, dyawLap: 3 }],
    ['테이블 0.5° 기울기', { tilt: 0.5 }],
    ['모서리 잡음 1.5px', { px: 1.5 }],
    ['밀림 3%, 마커 70% 동안 안 보임', { dr: 0.03, dyawLap: 3, blind: 0.7 }],
    ['  + 앵커 (ARCore가 밀림 절반 고침)', { dr: 0.03, dyawLap: 3, blind: 0.7, kappa: 0.5 }],
    ['  + 앵커 (ARCore가 밀림 다 고침)', { dr: 0.03, dyawLap: 3, blind: 0.7, kappa: 1 }],
    ['밀림 1.5% + 앵커 (안 고침)', { kappa: 0 }],
    ['밀림 1.5% + 앵커 (다 고침)', { kappa: 1 }],
  ]) {
    const r = run({ makeFuser: () => new AlignmentFuser({ minSpan: 24 }), observeFn: observeNow, ...o });
    console.log(`${name}: ${f(r)}`);
  }
}
