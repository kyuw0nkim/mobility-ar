// AR 버전 마커 지도 만들기 — 마커 하나씩 (한 바퀴 설치용. 지도 만들기는 아래 XRPairMapper)
// ARCore가 휴대폰 위치·방향을 하나의 고정된 '세계 좌표'로 계속 알려 주므로, 마커를 하나씩 따로 비춰도
// 각 마커의 세계 위치를 바로 계산할 수 있다 (마커 버전처럼 이웃 마커가 한 화면에 같이 보일 필요가 없음).
//  1) 마커 하나의 네 모서리 → 카메라 기준 마커 자세 (거울 해 중 '마커 면이 수평'에 가까운 쪽 = 중력 이용)
//  2) 카메라 기준 → 세계 기준 (ARCore가 준 그 순간의 휴대폰 자세)
//  3) 마커마다 여러 번 본 값의 중앙값 → 튀는 값에 강함
//  4) 처음 등록된 마커를 원점, 그 마커의 오른쪽을 x축으로 하는 수평 도로 좌표계를 만들어 지도(id, x, y, rot)로 저장
import { homography, poseFromHomography, refinePose, flipPose, markerCorners, mul3, solveLinear } from './geometry.js';
import { CM, worldToRoad, roadToWorld, fitLevel } from './xr-align.js';

export class XRMarkerMapper {
  // minSize: 화면에서 마커 크기(넓이의 제곱근)가 이 픽셀보다 작으면 부정확해서 버림 (8cm 마커 정면이면 약 2m 안)
  constructor({ size = 8, excludeIds = [], maxId = 49, minSamples = 6, keep = 60, maxTilt = 15, minSize = 20 } = {}) {
    this.size = size; this.exclude = new Set(excludeIds); this.maxId = maxId; this.minSize = minSize;
    this.minSamples = minSamples; this.keep = keep; this.maxTilt = maxTilt;
    this.samples = new Map(); // id → [{p:[x,y,z](m), yaw(rad), tilt(°), dist(cm)}]
    this.order = []; // 처음 본 순서
    this.local = markerCorners({ x: 0, y: 0, size, rot: 0 });
  }

  // markers: [{id, c:[[u,v]x4]}] (영상 px), K: 영상 카메라 행렬, wc: 세계 ← 카메라(cv) {R, t(m)}
  addFrame(markers, K, wc) {
    const added = [];
    for (const m of markers) {
      if (this.exclude.has(m.id) || m.id < 0 || m.id > this.maxId) continue;
      const side = Math.min(...m.c.map((p, i) => Math.hypot(p[0] - m.c[(i + 1) % 4][0], p[1] - m.c[(i + 1) % 4][1])));
      const c4 = m.c;
      const area = Math.abs((c4[2][0] - c4[0][0]) * (c4[3][1] - c4[1][1]) - (c4[3][0] - c4[1][0]) * (c4[2][1] - c4[0][1])) / 2;
      if (side < 12 || Math.sqrt(area) < this.minSize) continue; // 너무 작게 보이면 부정확
      const H = homography(this.local.map((p) => [p[0], p[1]]), m.c);
      if (!H) continue;
      const init = poseFromHomography(H, K);
      const cands = [init, flipPose(init, this.local)].filter(Boolean)
        .map((s) => refinePose(K, s, this.local, m.c, 8)).filter((c) => c.t[2] > 0 && c.rms < 3);
      if (!cands.length) continue;
      const minRms = Math.min(...cands.map((c) => c.rms));
      // 세계에서 본 마커 면의 기울기: 마커 법선(자세의 셋째 열)이 세계 위(y)와 이루는 각
      let best = null;
      for (const c of cands) {
        if (c.rms > minRms * 1.5 + 0.5) continue;
        const Rw = mul3(wc.R, c.R);
        const tilt = Math.acos(Math.max(-1, Math.min(1, Rw[5]))) * 180 / Math.PI;
        if (!best || tilt < best.tilt) best = { c, Rw, tilt };
      }
      if (!best || best.tilt > this.maxTilt) continue; // 바닥에 평평히 붙은 마커만
      const { c, Rw } = best;
      const tc = c.t.map((v) => v * CM);
      const p = [0, 1, 2].map((k) => wc.R[k * 3] * tc[0] + wc.R[k * 3 + 1] * tc[1] + wc.R[k * 3 + 2] * tc[2] + wc.t[k]);
      // 마커 오른쪽(x축)의 수평 방향 → yaw (xr-align의 levelRotation과 같은 규칙: x축 = (cosψ, 0, -sinψ))
      const yaw = Math.atan2(-Rw[6], Rw[0]);
      const list = this.samples.get(m.id) || [];
      if (!this.samples.has(m.id)) { this.samples.set(m.id, list); this.order.push(m.id); }
      list.push({ p, yaw, tilt: best.tilt, dist: Math.hypot(...c.t) });
      if (list.length > this.keep) list.shift();
      added.push(m.id);
    }
    return added;
  }

  confirmed(id) { return (this.samples.get(id) || []).length >= this.minSamples; }
  status() {
    const confirmed = this.order.filter((id) => this.confirmed(id));
    const pending = this.order.filter((id) => !this.confirmed(id)).map((id) => ({ id, n: this.samples.get(id).length }));
    return { confirmed, pending, refId: confirmed[0] ?? null };
  }

  // 반환: {markers:[{id,x,y,size,rot}], align:{p,yaw}(도로 → 세계), spreadCm, heightSpreadCm} 또는 null
  // align을 주면 그 도로 좌표계로 마커 위치를 냄 (한 바퀴 설치: 처음 마커를 본 순간 정한 좌표계를 끝까지 씀)
  solve({ align: fixed = null } = {}) {
    const ids = this.order.filter((id) => this.confirmed(id));
    if (ids.length < 1) return null;
    const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
    const est = ids.map((id) => {
      // 가까이서 본 절반만 사용 (멀수록 모서리 잡음이 위치 오차로 크게 번짐)
      const all = this.samples.get(id).slice().sort((a, b) => a.dist - b.dist);
      const L = all.slice(0, Math.max(3, Math.ceil(all.length / 2)));
      const y0 = L[0].yaw;
      const yaws = L.map((s) => y0 + Math.atan2(Math.sin(s.yaw - y0), Math.cos(s.yaw - y0)));
      const p = [0, 1, 2].map((k) => med(L.map((s) => s.p[k])));
      const spread = med(L.map((s) => Math.hypot(s.p[0] - p[0], s.p[2] - p[2]))) / CM;
      return { id, p, yaw: med(yaws), spread, estErr: (spread * 1.25) / Math.sqrt(L.length) };
    });
    const ref = est[0];
    const h = med(est.map((e) => e.p[1])); // 모든 마커가 같은 높이(도로 면)라고 보고 높이는 중앙값
    const align = fixed || { p: [ref.p[0], h, ref.p[2]], yaw: ref.yaw };
    const markers = est.map((e) => {
      const r = worldToRoad(align, e.p);
      let rot = ((e.yaw - align.yaw) * 180) / Math.PI;
      rot = ((rot + 540) % 360) - 180;
      return { id: e.id, x: +r[0].toFixed(2), y: +r[1].toFixed(2), size: this.size, rot: +rot.toFixed(2) };
    });
    const heightSpreadCm = (Math.max(...est.map((e) => e.p[1])) - Math.min(...est.map((e) => e.p[1]))) / CM;
    // estErrCm: 표본 잡음으로 본 위치 추정 오차(마커별 최대). ARCore 밀림은 여기 안 잡히니 화면에서 초록 사각형이 실제 마커에 겹치는지 확인
    return { markers, align, spreadCm: Math.max(...est.map((e) => e.spread)), estErrCm: Math.max(...est.map((e) => e.estErr)), heightSpreadCm };
  }
}

// AR 버전 마커 지도 만들기 — 이웃 마커 2개를 한 화면에 같이 비추기
// 마커를 하나씩 비추면 마커 사이 거리를 ARCore 위치로 이어 붙이는데, 테이블을 한 바퀴 도는 동안 ARCore가 몇 cm 밀려서
// 지도가 틀어진다. 대신 한 화면에 같이 보인 마커끼리의 관계만 쓴다.
//  1) 프레임마다 마커 모서리의 화면 광선을 수평 바닥(ARCore가 아는 중력 방향)과 만나게 해서 '그 프레임의 바닥 그림'을 만든다.
//     바닥까지 높이는 몰라도 된다(높이가 다르면 그림 크기만 달라짐). 그래서 ARCore의 위치 밀림이 전혀 안 들어간다.
//  2) 지도 = 마커마다 (x, y, 방향). 프레임마다 '바닥 그림 → 지도' 닮음 변환(회전·크기·이동)을 두고,
//     모든 프레임의 모서리가 8cm 네모 지도에 가장 잘 겹치게 한꺼번에 푼다(최소제곱). 크기는 마커가 8cm라는 것으로 정해진다.
//  3) 한 바퀴 돌아 처음 마커까지 같이 보면, 이어 붙이며 쌓인 오차가 고리 전체에 고르게 나뉜다.
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const medianOf = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// 닮음 변환 맞추기: 지도 ≈ [[a,-b],[b,a]]·바닥 + t
function fitSimilarity(L, M) {
  const n = L.length;
  let lx = 0, ly = 0, mx = 0, my = 0;
  for (let i = 0; i < n; i++) { lx += L[i][0]; ly += L[i][1]; mx += M[i][0]; my += M[i][1]; }
  lx /= n; ly /= n; mx /= n; my /= n;
  let ss = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    const x = L[i][0] - lx, y = L[i][1] - ly, u = M[i][0] - mx, v = M[i][1] - my;
    ss += x * x + y * y; sa += x * u + y * v; sb += x * v - y * u;
  }
  if (ss < 1e-9) return null;
  const a = sa / ss, b = sb / ss;
  return [a, b, mx - (a * lx - b * ly), my - (b * lx + a * ly)];
}
const applySim = (f, p) => [f[0] * p[0] - f[1] * p[1] + f[2], f[1] * p[0] + f[0] * p[1] + f[3]];

export class LevelPairMapper {
  constructor({ size = 8, minSamples = 4, maxFrames = 600 } = {}) {
    this.size = size; this.minSamples = minSamples; this.maxFrames = maxFrames;
    this.local = markerCorners({ x: 0, y: 0, size, rot: 0 }).map((p) => [p[0], p[1]]);
    this.refId = null;
    this.est = new Map(); // id → {x, y, a(rad)}
    this.samples = new Map(); // id → [{x, y, a}]
    this.frames = []; // [{obs:[{id, l:[[x,y]x4]}], camY(m)}] 마커 2개 이상 보인 프레임만
    this.seen = new Set(); this.seenCount = new Map();
    this.lastKey = '';
  }
  confirmed(id) { return id === this.refId || (this.samples.get(id) || []).length >= this.minSamples; }
  // 모서리 화면 좌표 → 바닥 그림 좌표 (카메라 바로 아래를 원점, 바닥까지 높이 1이라고 둔 값; 도로 좌표처럼 x 오른쪽·y 앞이 되게 (X, -Z))
  static floorPoints(c, K, wc) {
    const out = [];
    for (const [u, v] of c) {
      const r = [(u - K[2]) / K[0], (v - K[5]) / K[4], 1];
      const d = [0, 1, 2].map((k) => wc.R[k * 3] * r[0] + wc.R[k * 3 + 1] * r[1] + wc.R[k * 3 + 2] * r[2]);
      if (d[1] > -0.05) return null; // 거의 수평이거나 위를 보는 광선
      out.push([(d[0] / -d[1]) * 100, (-d[2] / -d[1]) * 100]);
    }
    return out;
  }
  // markers: [{id, c}] (영상 px, 이미 쓸 만한 것만), K, wc: 세계 ← 카메라(cv)
  addFrame(markers, K, wc) {
    const obs = [];
    for (const m of markers) {
      const l = LevelPairMapper.floorPoints(m.c, K, wc);
      if (!l) continue;
      obs.push({ id: m.id, l });
      this.seen.add(m.id); this.seenCount.set(m.id, (this.seenCount.get(m.id) || 0) + 1);
    }
    if (!obs.length) return;
    if (this.refId === null) {
      // 가장 크게 보인 마커를 기준(원점, 그 마커의 오른쪽 = x축)으로
      const area = (o) => Math.abs((o.l[2][0] - o.l[0][0]) * (o.l[3][1] - o.l[1][1]) - (o.l[3][0] - o.l[1][0]) * (o.l[2][1] - o.l[0][1]));
      const ref = obs.reduce((a, b) => (area(b) > area(a) ? b : a));
      this.refId = ref.id; this.est.set(ref.id, { x: 0, y: 0, a: 0 });
    }
    if (obs.length < 2) return;
    // 거의 같은 장면이 계속 쌓이지 않게
    const key = markers.map((m) => `${m.id}:${Math.round(m.c[0][0] / 10)},${Math.round(m.c[0][1] / 10)}`).sort().join('|');
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.frames.push({ obs, camY: wc.t[1], f: K[0] });
    if (this.frames.length > this.maxFrames) this.frames.splice(1, 1);
    // 실시간 추정: 이미 확인된 마커로 이 프레임의 '바닥 그림 → 지도'를 구해 나머지 마커 자리를 계산
    const known = obs.filter((o) => this.est.has(o.id) && this.confirmed(o.id));
    if (!known.length) return;
    const f = this._fitFrame(known);
    if (!f) return;
    for (const o of obs) {
      if (o.id === this.refId || known.includes(o) && this.confirmed(o.id) && (this.samples.get(o.id) || []).length >= 40) continue;
      if (known.length === 1 && known[0] === o) continue;
      // 자기 자신은 빼고 구한 변환으로 (확인된 마커끼리 서로 다듬어 가도록)
      const g = known.includes(o) ? this._fitFrame(known.filter((k) => k !== o)) : f;
      if (!g) continue;
      const pose = this._markerPose(o.l.map((p) => applySim(g, p)));
      if (!pose) continue;
      const arr = this.samples.get(o.id) || [];
      arr.push(pose); if (arr.length > 40) arr.shift();
      this.samples.set(o.id, arr);
      this.est.set(o.id, {
        x: medianOf(arr.map((q) => q.x)), y: medianOf(arr.map((q) => q.y)),
        a: Math.atan2(arr.reduce((t, q) => t + Math.sin(q.a), 0), arr.reduce((t, q) => t + Math.cos(q.a), 0)),
      });
    }
  }
  _corners(e) { return markerCorners({ x: e.x, y: e.y, size: this.size, rot: (e.a * 180) / Math.PI }).map((p) => [p[0], p[1]]); }
  _fitFrame(known) {
    const L = [], M = [];
    for (const o of known) { const cs = this._corners(this.est.get(o.id)); for (let k = 0; k < 4; k++) { L.push(o.l[k]); M.push(cs[k]); } }
    return L.length >= 4 ? fitSimilarity(L, M) : null;
  }
  // 지도 위 네 모서리 → {x, y, a}. 크기가 8cm에서 많이 벗어나면 잘못 본 것
  _markerPose(q) {
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    let sa = 0, sb = 0, sq = 0, sl = 0;
    for (let k = 0; k < 4; k++) {
      const x = this.local[k][0], y = this.local[k][1], u = q[k][0] - cx, v = q[k][1] - cy;
      sa += x * u + y * v; sb += x * v - y * u; sq += Math.hypot(u, v); sl += Math.hypot(x, y);
    }
    const r = sq / sl;
    if (!(r > 0.85 && r < 1.18)) return null;
    return { x: cx, y: cy, a: Math.atan2(sb, sa) };
  }
  status() {
    const ids = [...this.seen].filter((id) => this.confirmed(id) || this.seenCount.get(id) >= 3).sort((a, b) => a - b);
    return {
      refId: this.refId,
      confirmed: ids.filter((id) => this.confirmed(id)),
      pending: ids.filter((id) => !this.confirmed(id)).map((id) => ({ id, n: (this.samples.get(id) || []).length })),
      frames: this.frames.length,
    };
  }

  // 모든 프레임을 한꺼번에 최소제곱으로: 마커 (x, y, 방향) + 도로 면 높이 h(세계, m) + 프레임마다 '지도 → 바닥' 회전·이동.
  //  - 프레임의 실제 크기(cm)는 '바닥 그림 × (카메라 높이 - h)'. 카메라 높이는 ARCore가 프레임마다 알려 준다(위아래 밀림은 수평 밀림보다 훨씬 작음).
  //    마커 크기로 프레임마다 크기를 정하면, 1°만 들뜬 마커도 비스듬히 보면 1~2% 크거나 작게 보여 이어 붙일수록 지도 크기가 틀어진다.
  //    h 하나를 모든 마커·프레임으로 정하면 그런 들뜸이 서로 상쇄된다.
  //  - 잡음은 본 모서리(바닥 그림) 쪽에 있으므로 '지도를 바닥으로 옮긴 것 - 본 모서리'를 줄인다 (반대로 하면 크기가 작게 나옴)
  //  - 기준 마커는 고정 (원점, 방향 0)
  // 반환 {markers:[{id,x,y,size,rot}], errorCm(모서리가 지도와 어긋나는 정도, 중앙값), unconnected:[id], h}
  solve({ iters = 25 } = {}) {
    const ids = [...this.est.keys()].filter((id) => this.confirmed(id));
    const mids = ids.filter((id) => id !== this.refId).sort((a, b) => a - b);
    const mi = new Map(mids.map((id, i) => [id, i]));
    const est = new Map(ids.map((id) => [id, { ...this.est.get(id) }]));
    // 마지막 세 변수 = 도로 면: 높이 h(기준 마커 자리, 세계 m)와 기울기 gx·gy(지도 1m당 m). 테이블이 0.3°만 기울어도
    // 한 높이로 풀면 프레임 크기가 자리마다 어긋나 지도가 평균 2cm 틀어져서 기울기도 같이 푼다
    const N = 3 * mids.length + 3, H = N - 3;
    const frames = [];
    const hs = [];
    for (const fr of this.frames) {
      const obs = fr.obs.filter((o) => est.has(o.id));
      if (obs.length < 2) continue;
      const L = [], M = [];
      for (const o of obs) { const cs = this._corners(est.get(o.id)); for (let k = 0; k < 4; k++) { L.push(o.l[k]); M.push(cs[k]); } }
      const f = fitSimilarity(M, L); // 지도 → 바닥 그림: 배율 = 1 / (카메라 높이 - h)
      if (!f) continue;
      const sc = Math.hypot(f[0], f[1]);
      hs.push(fr.camY - 1 / sc);
      frames.push({ obs, camY: fr.camY, fpx: fr.f || 500, f: [Math.atan2(f[1], f[0]), f[2] / sc, f[3] / sc] }); // 회전, 이동(cm)은 아래에서 h로 다시 맞춤
    }
    if (!frames.length) return { markers: [...est.entries()].map(([id, e]) => this._out(id, e)), errorCm: null, unconnected: [], h: null };
    let h = medianOf(hs), gx = 0, gy = 0;
    const hAt = (C) => h + gx * C[0] / 100 + gy * C[1] / 100;
    // h를 정한 뒤 프레임 회전·이동을 실제 크기 기준으로 다시 맞춤
    const refit = (fr) => {
      const L = [], M = [];
      const d = (fr.camY - h);
      for (const o of fr.obs) { const cs = this._corners(est.get(o.id)); for (let k = 0; k < 4; k++) { L.push([o.l[k][0] * d, o.l[k][1] * d]); M.push(cs[k]); } }
      const f = fitRigid(M, L);
      if (f) fr.f = f;
    };
    frames.forEach(refit);
    const DELTA = 3; // 잡음의 3배 넘게 어긋난 모서리는 덜 믿음 (Huber)
    // 잔차(cm): 지도 모서리로 예상한 바닥 그림 (R·C + t) / d 와 본 모서리의 차이에 d0(이번 반복 시작 때의 d)를 곱한 것.
    // (R·C + t - 본 모서리 × d 로 쓰면 h가 잡음 섞인 관측에 곱해져 h가 2mm쯤 치우치고 지도 크기가 0.5% 작아짐)
    let ref = [h, gx, gy];
    const hRefAt = (C) => ref[0] + ref[1] * C[0] / 100 + ref[2] * C[1] / 100;
    const resid = (fr, o, k, cs) => {
      const [th, tx, ty] = fr.f, c = Math.cos(th), s = Math.sin(th), d = fr.camY - hAt(cs[k]), d0 = fr.camY - hRefAt(cs[k]);
      return [(c * cs[k][0] - s * cs[k][1] + tx) * d0 / d - o.l[k][0] * d0, (s * cs[k][0] + c * cs[k][1] + ty) * d0 / d - o.l[k][1] * d0];
    };
    // 모서리마다 잡음 크기를 방향별로: 옆(카메라에서 본 방향의 수직)은 화면 잡음만, 앞뒤(카메라 쪽 방향)는
    // 비스듬히 보는 만큼 늘어난 화면 잡음 + 마커 들뜸(모서리 높이 ±1mm가 바닥에서는 앞뒤로 밀림). → 표준화한 2칸 잔차로 다룸
    const PIX = 0.8, LIFT = 0.1; // 모서리 검출 잡음(px), 마커 들뜸으로 인한 모서리 높이 차(cm)
    const whiten = (fr, l, C) => {
      const d = (fr.camY - hRefAt(C)) * 100, rx = l[0] * d / 100, ry = l[1] * d / 100; // 카메라 발밑에서 모서리까지 (cm)
      const hor = Math.hypot(rx, ry) || 1e-6, range = Math.hypot(hor, d);
      const sl = PIX / fr.fpx * range, sr = Math.hypot(sl * range / d, LIFT * hor / d);
      const ux = rx / hor, uy = ry / hor;
      return (v) => [(ux * v[0] + uy * v[1]) / sr, (-uy * v[0] + ux * v[1]) / sl];
    };
    const cost = () => {
      let c = 0;
      for (const fr of frames) for (const o of fr.obs) {
        const cs = this._corners(est.get(o.id));
        for (let k = 0; k < 4; k++) { const n = Math.hypot(...whiten(fr, o.l[k], cs[k])(resid(fr, o, k, cs))); c += n <= DELTA ? n * n : 2 * DELTA * n - DELTA * DELTA; }
      }
      return c;
    };
    let c0 = cost();
    for (let it = 0; it < iters; it++) {
      ref = [h, gx, gy]; c0 = cost();
      const U = Array.from({ length: N }, () => new Array(N).fill(0)), bm = new Array(N).fill(0);
      const per = [];
      for (const fr of frames) {
        const V = [0, 1, 2].map(() => [0, 0, 0]), bf = [0, 0, 0];
        const W = new Map(); // 전체 변수 인덱스(마커 첫 칸 또는 H) → [행들] x3
        const [th] = fr.f, ct = Math.cos(th), st = Math.sin(th);
        for (const o of fr.obs) {
          const e = est.get(o.id), cs = this._corners(e);
          const j = mi.has(o.id) ? 3 * mi.get(o.id) : -1;
          const ca = Math.cos(e.a), sa = Math.sin(e.a);
          for (let k = 0; k < 4; k++) {
            const wh = whiten(fr, o.l[k], cs[k]);
            const r = wh(resid(fr, o, k, cs));
            const n = Math.hypot(r[0], r[1]), w = n <= DELTA ? 1 : DELTA / n;
            const [mx, my] = cs[k];
            const jf = [wh([-st * mx - ct * my, ct * mx - st * my]), wh([1, 0]), wh([0, 1])];
            const Jf = [[jf[0][0], jf[1][0], jf[2][0]], [jf[0][1], jf[1][1], jf[2][1]]];
            const cx = this.local[k][0], cy = this.local[k][1];
            const dA = [-sa * cx - ca * cy, ca * cx - sa * cy];
            // 전역 변수의 야코비안 열: 마커 x, y, 방향(지도 → 바닥 회전 곱), h(= +본 모서리)
            const cols = [];
            if (j >= 0) {
              cols.push([j, wh([ct, st])], [j + 1, wh([-st, ct])], [j + 2, wh([ct * dA[0] - st * dA[1], st * dA[0] + ct * dA[1]])]);
            }
            const d = fr.camY - hAt(cs[k]); // 이번 반복에서 d0 = d
            const jh = wh([(ct * mx - st * my + fr.f[1]) / d, (st * mx + ct * my + fr.f[2]) / d]);
            cols.push([H, jh], [H + 1, [jh[0] * mx / 100, jh[1] * mx / 100]], [H + 2, [jh[0] * my / 100, jh[1] * my / 100]]);
            for (let p = 0; p < 3; p++) { for (let q = 0; q < 3; q++) V[p][q] += w * (Jf[0][p] * Jf[0][q] + Jf[1][p] * Jf[1][q]); bf[p] -= w * (Jf[0][p] * r[0] + Jf[1][p] * r[1]); }
            for (const [ga, Ja] of cols) {
              for (const [gb, Jb] of cols) U[ga][gb] += w * (Ja[0] * Jb[0] + Ja[1] * Jb[1]);
              bm[ga] -= w * (Ja[0] * r[0] + Ja[1] * r[1]);
              let Wr = W.get(ga); if (!Wr) { Wr = [0, 0, 0]; W.set(ga, Wr); }
              for (let q = 0; q < 3; q++) Wr[q] += w * (Ja[0] * Jf[0][q] + Ja[1] * Jf[1][q]);
            }
          }
        }
        per.push({ V, bf, W });
      }
      // 프레임 변수를 소거(Schur) → 마커·h 변수만의 식
      const S = U.map((row) => row.slice()), g = bm.slice();
      const Vinv = per.map(({ V }) => inv3x3(V.map((row, i) => row.map((v, k) => (i === k ? v * 1.0001 + 1e-12 : v)))));
      per.forEach(({ bf, W }, fi) => {
        const Vi = Vinv[fi]; if (!Vi) return;
        const ent = [...W.entries()];
        const WVi = ent.map(([, Wr]) => [0, 1, 2].map((q) => Wr[0] * Vi[0][q] + Wr[1] * Vi[1][q] + Wr[2] * Vi[2][q]));
        ent.forEach(([ga], A) => {
          g[ga] -= WVi[A][0] * bf[0] + WVi[A][1] * bf[1] + WVi[A][2] * bf[2];
          ent.forEach(([gb, Wb]) => { S[ga][gb] -= WVi[A][0] * Wb[0] + WVi[A][1] * Wb[1] + WVi[A][2] * Wb[2]; });
        });
      });
      for (let i = 0; i < N; i++) S[i][i] = S[i][i] * 1.0001 + 1e-12;
      const dm = solveLinear(S, g);
      if (!dm) break;
      const old = new Map([...est].map(([id, e]) => [id, { ...e }])), oldF = frames.map((fr) => fr.f), oldH = [h, gx, gy];
      for (const id of mids) { const j = 3 * mi.get(id), e = est.get(id); e.x += dm[j]; e.y += dm[j + 1]; e.a = wrapA(e.a + dm[j + 2]); }
      h += dm[H]; gx += dm[H + 1]; gy += dm[H + 2];
      per.forEach(({ bf, W }, fi) => {
        const Vi = Vinv[fi]; if (!Vi) return;
        const rhs = bf.slice();
        for (const [ga, Wr] of W) for (let q = 0; q < 3; q++) rhs[q] -= Wr[q] * dm[ga];
        frames[fi].f = frames[fi].f.map((v, q) => v + Vi[q][0] * rhs[0] + Vi[q][1] * rhs[1] + Vi[q][2] * rhs[2]);
      });
      const c1 = cost();
      if (!(c1 <= c0)) { for (const [id, e] of old) est.set(id, e); frames.forEach((fr, i) => { fr.f = oldF[i]; }); [h, gx, gy] = oldH; break; }
      const done = c0 - c1 < 1e-8 * c0;
      c0 = c1;
      if (done) break;
    }
    const errs = [];
    for (const fr of frames) for (const o of fr.obs) { const cs = this._corners(est.get(o.id)); for (let k = 0; k < 4; k++) errs.push(Math.hypot(...resid(fr, o, k, cs))); }
    const markers = [...est.entries()].sort((a, b) => a[0] - b[0]).map(([id, e]) => this._out(id, e));
    const unconnected = [...this.seen].filter((id) => !est.has(id) && this.seenCount.get(id) >= 5).sort((a, b) => a - b);
    return { markers, errorCm: errs.length ? medianOf(errs) : null, unconnected, h, tiltDeg: (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI };
  }
  _out(id, e) { return { id, x: +e.x.toFixed(2), y: +e.y.toFixed(2), size: this.size, rot: +((wrapA(e.a) * 180) / Math.PI).toFixed(2) }; }
}
// 회전·이동만 맞추기: 바닥 ≈ R(th)·지도 + t → [th, tx, ty]
function fitRigid(M, L) {
  const n = M.length;
  let mx = 0, my = 0, lx = 0, ly = 0;
  for (let i = 0; i < n; i++) { mx += M[i][0]; my += M[i][1]; lx += L[i][0]; ly += L[i][1]; }
  mx /= n; my /= n; lx /= n; ly /= n;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { const x = M[i][0] - mx, y = M[i][1] - my, u = L[i][0] - lx, v = L[i][1] - ly; sa += x * u + y * v; sb += x * v - y * u; }
  if (!sa && !sb) return null;
  const th = Math.atan2(sb, sa), c = Math.cos(th), s = Math.sin(th);
  return [th, lx - (c * mx - s * my), ly - (s * mx + c * my)];
}
function inv3x3(A) {
  const cols = [];
  for (let j = 0; j < 3; j++) { const e = [0, 0, 0]; e[j] = 1; const x = solveLinear(A.map((r) => r.slice()), e); if (!x) return null; cols.push(x); }
  return [0, 1, 2].map((i) => cols.map((c) => c[i]));
}

// 지도 만들기 (AR 안에서): 위의 2개 같이 방식 + 마커 하나씩 방식(XRMarkerMapper)을 함께 돌린다.
// 하나씩 방식은 완료 순간 지도를 세계에 놓는 데(바로 위치 맞춤) 쓰고, 이웃과 한 번도 같이 안 보인 마커는 이걸로라도 자리를 정한다(덜 정확하다고 알려 줌).
export class XRPairMapper {
  // minSize: 화면에서 마커 크기(넓이의 제곱근, px)가 이보다 작으면 안 씀. 20이었는데, 마커 간격이 1m를 넘는 전시 디오라마에서는
  // 이웃 2개를 같이 담으려고 물러서면 둘 다 20px 아래로 보여 이웃과 연결이 거의 안 됐다(test/xr-layout.mjs: 12개 중 10개가 ARCore로만).
  // 14로 낮추면 연결되는 마커가 늘고(10개 → 4개) 지도 오차도 줄어든다(11 → 8cm). 작게 보인 장면이 섞이는 대신
  constructor({ size = 8, excludeIds = [], maxId = 49, minSize = 14 } = {}) {
    this.size = size; this.minSize = minSize;
    this.exclude = new Set(excludeIds); this.maxId = maxId;
    this.pair = new LevelPairMapper({ size });
    this.xr = new XRMarkerMapper({ size, excludeIds, maxId, minSize });
    this.lastCount = 0; // 방금 프레임에서 쓸 만하게 보인 마커 수
  }
  get minSamples() { return this.pair.minSamples; }
  usable(markers) {
    return markers.filter((m) => {
      if (this.exclude.has(m.id) || m.id < 0 || m.id > this.maxId) return false;
      const c = m.c;
      const side = Math.min(...c.map((p, i) => Math.hypot(p[0] - c[(i + 1) % 4][0], p[1] - c[(i + 1) % 4][1])));
      const area = Math.abs((c[2][0] - c[0][0]) * (c[3][1] - c[1][1]) - (c[3][0] - c[1][0]) * (c[2][1] - c[0][1])) / 2;
      return side >= 12 && Math.sqrt(area) >= this.minSize; // 너무 작게 보이면 모서리가 부정확
    });
  }
  // markers: [{id, c}] (영상 px), K: 영상 카메라 행렬, wc: 세계 ← 카메라(cv)
  addFrame(markers, K, wc) {
    const ms = this.usable(markers);
    this.lastCount = ms.length;
    this.xr.addFrame(ms, K, wc);
    this.pair.addFrame(ms, K, wc);
    return ms.map((m) => m.id);
  }
  confirmed(id) { return this.pair.confirmed(id); }
  progress(id) { return (this.pair.samples.get(id) || []).length; }
  status() { return this.pair.status(); }

  // 반환: {markers, align(도로 → 세계, 없으면 null), errorCm, arcoreOnly:[id], unconnected:[id], driftCm(ARCore로 본 위치와의 차이), tiltDeg(찾은 테이블 기울기)}
  solve() {
    const r = this.pair.solve();
    const placed = new Map(r.markers.map((m) => [m.id, m]));
    // ARCore로 본 마커 세계 위치
    const xs = this.xr.solve();
    const world = new Map();
    if (xs) for (const m of xs.markers) world.set(m.id, { p: roadToWorld(xs.align, [m.x, m.y, 0]), yaw: xs.align.yaw + (m.rot * Math.PI) / 180 });
    const common = [...placed.keys()].filter((id) => world.has(id));
    let align = null, driftCm = null;
    if (common.length >= 2) {
      const fit = fitLevel(common.map((id) => [placed.get(id).x, placed.get(id).y]), common.map((id) => world.get(id).p));
      align = { p: fit.p, yaw: fit.yaw };
      driftCm = fit.rmsCm;
    } else if (common.length === 1) {
      const id = common[0], m = placed.get(id), w = world.get(id);
      const yaw = w.yaw - (m.rot * Math.PI) / 180;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      // levelRotation: 도로 (x, y) → 세계 (c x - s y, 0, -s x - c y)
      align = { p: [w.p[0] - (c * m.x - s * m.y) * CM, w.p[1], w.p[2] - (-s * m.x - c * m.y) * CM], yaw };
    }
    // 이웃과 같이 안 보인 마커: ARCore 위치로 (지도를 세계에 놓을 수 있을 때만)
    const arcoreOnly = [];
    const markers = r.markers.slice();
    if (align) {
      for (const [id, w] of world) {
        if (placed.has(id)) continue;
        const q = worldToRoad(align, w.p);
        let rot = ((w.yaw - align.yaw) * 180) / Math.PI;
        rot = ((rot + 540) % 360) - 180;
        markers.push({ id, x: +q[0].toFixed(2), y: +q[1].toFixed(2), size: this.size, rot: +rot.toFixed(2) });
        arcoreOnly.push(id);
      }
    }
    markers.sort((a, b) => a.id - b.id);
    const have = new Set(markers.map((m) => m.id));
    const unconnected = r.unconnected.filter((id) => !have.has(id));
    return { markers, align, errorCm: r.errorCm, arcoreOnly, unconnected, driftCm, tiltDeg: r.tiltDeg ?? null };
  }
}
