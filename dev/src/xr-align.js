// AR(WebXR·ARCore) 버전: 카메라 영상의 마커로 디오라마(도로 좌표)를 ARCore 세계 좌표에 맞추는 계산.
//
// 좌표계
//  - 도로: x·y는 디오라마 바닥, z는 위 (cm). 마커 지도(cfg.roadMarkers)의 좌표
//  - 세계: ARCore 'local' 공간. y가 위(중력 반대), 단위 m
//  - 카메라(cv): x 오른쪽, y 아래, z 앞 (OpenCV 규칙, 기존 코드와 같음)
//
// 디오라마는 수평이라고 보고 "수평 위치 2 + 높이 1 + 방향 1" 네 값만 구한다.
// 마커가 1개만 보여서 기울기가 애매해도 ARCore가 아는 중력 방향을 쓰니 바닥이 들리지 않는다.

export const CM = 0.01; // 도로 1cm = 세계 0.01m

// XR 투영 행렬(열 우선 4x4) → 영상(w×h, 위가 0행) 기준 카메라 행렬 K
export function intrinsicsFromProjection(P, w, h) {
  return [P[0] * w / 2, 0, (1 - P[8]) * w / 2, 0, P[5] * h / 2, (1 + P[9]) * h / 2, 0, 0, 1];
}

// XR view.transform.matrix(열 우선, 세계 ← 뷰) → 세계 ← 카메라(cv) {R(행 우선 3x3), t(m)}
// 뷰 공간은 y 위·z 뒤, cv는 y 아래·z 앞이므로 둘째·셋째 축을 뒤집는다
export function worldFromCv(M) {
  return {
    R: [M[0], -M[4], -M[8], M[1], -M[5], -M[9], M[2], -M[6], -M[10]],
    t: [M[12], M[13], M[14]],
  };
}

const mv = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];

// 수평 디오라마 자세: 도로 → 세계. yaw ψ: 도로 x축 = (cosψ, 0, -sinψ), y축 = (-sinψ, 0, -cosψ), z축 = 세계 위(0,1,0)
export function levelRotation(yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // 열: ex, ey, ez (행 우선 3x3)
  return [c, -s, 0, 0, 0, 1, -s, -c, 0];
}
// 도로 점(cm) → 세계(m)
export function roadToWorld(A, X) {
  const R = levelRotation(A.yaw);
  const v = mv(R, X);
  return [A.p[0] + v[0] * CM, A.p[1] + v[1] * CM, A.p[2] + v[2] * CM];
}
// 세계(m) → 도로(cm)
export function worldToRoad(A, W) {
  const R = levelRotation(A.yaw);
  const d = [(W[0] - A.p[0]) / CM, (W[1] - A.p[1]) / CM, (W[2] - A.p[2]) / CM];
  return [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]];
}
// three.js Matrix4.set 순서(행 우선 16개): 도로(cm) → 세계(m)
export function roadToWorldMatrix(A) {
  const R = levelRotation(A.yaw);
  return [
    R[0] * CM, R[1] * CM, R[2] * CM, A.p[0],
    R[3] * CM, R[4] * CM, R[5] * CM, A.p[1],
    R[6] * CM, R[7] * CM, R[8] * CM, A.p[2],
    0, 0, 0, 1,
  ];
}
// 도로 → 카메라(cv) 자세 {R, t(cm)}: 차선 맞추기 영상 모으기 등 기존 함수에 넘기기 위함
export function roadToCv(A, wc) {
  const L = levelRotation(A.yaw);
  // X_cv = Rwcᵀ (p + L X·CM - twc) → 도로 cm 기준으로는 R = Rwcᵀ L, t = Rwcᵀ (p - twc) / CM
  const RwT = [wc.R[0], wc.R[3], wc.R[6], wc.R[1], wc.R[4], wc.R[7], wc.R[2], wc.R[5], wc.R[8]];
  const R = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R.push(RwT[i * 3] * L[j] + RwT[i * 3 + 1] * L[3 + j] + RwT[i * 3 + 2] * L[6 + j]);
  const t = mv(RwT, [(A.p[0] - wc.t[0]) / CM, (A.p[1] - wc.t[1]) / CM, (A.p[2] - wc.t[2]) / CM]);
  return { R, t };
}

// 한 프레임의 관측: 마커로 구한 도로 → 카메라 자세 + 그때의 세계 ← 카메라 → 수평 디오라마 추정 {p, yaw}
// anchor: 이번에 보인 마커들의 중심(도로 좌표). 기울기 오차가 멀리 있는 원점을 크게 흔들지 않도록 이 점을 기준으로 위치를 정한다
// span: 보인 마커 중심끼리 가장 먼 거리(cm). 마커 2개 이상이 떨어져 보이면 방향이 그 긴 선으로 정해져 훨씬 정확함 (AlignmentFuser가 씀)
export function levelEstimate(roadPose, wc, anchor, span = 0) {
  // 도로 → 세계 회전 = Rwc · R
  const R = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R.push(wc.R[i * 3] * roadPose.R[j] + wc.R[i * 3 + 1] * roadPose.R[3 + j] + wc.R[i * 3 + 2] * roadPose.R[6 + j]);
  const ex = [R[0], R[3], R[6]], ey = [R[1], R[4], R[7]];
  // ex ≈ (cosψ, *, -sinψ), ey ≈ (-sinψ, *, -cosψ): 두 축의 수평 성분을 합쳐 ψ
  const c = ex[0] - ey[2], s = -ex[2] - ey[0];
  const yaw = Math.atan2(s, c);
  // 기울기: 도로 z축이 세계 위에서 얼마나 기울었나 (품질 판단용)
  const tilt = Math.acos(Math.max(-1, Math.min(1, R[5]))) * 180 / Math.PI;
  // 앵커 점의 세계 위치 (마커 관측 그대로)
  const ac = mv(roadPose.R, anchor);
  const acv = [ac[0] + roadPose.t[0], ac[1] + roadPose.t[1], ac[2] + roadPose.t[2]];
  const aw = mv(wc.R, acv.map((v) => v * CM));
  const Aw = [aw[0] + wc.t[0], aw[1] + wc.t[1], aw[2] + wc.t[2]];
  // 수평 자세로 앵커를 맞추는 원점
  const L = levelRotation(yaw);
  const la = mv(L, anchor);
  const p = [Aw[0] - la[0] * CM, Aw[1] - la[1] * CM, Aw[2] - la[2] * CM];
  return { p, yaw, tilt, anchor: [anchor[0], anchor[1]], Aw, span };
}

// 도로 점(x, y; cm) ↔ 세계 점(m)을 수평 디오라마 자세 하나로 맞춤 (가중 최소제곱, 수평면에서만).
// levelRotation 규칙으로 세계 (X, -Z) = 회전(yaw)·(x, y) + 이동 이라서 2차원 회전 맞추기와 같다. 높이는 세계 y의 가중 평균.
// 반환 {p, yaw, rmsCm(맞춘 뒤 남는 차이)}
export function fitLevel(road, world, w = null) {
  const n = road.length;
  const ww = w || road.map(() => 1);
  let sw = 0, mx = 0, my = 0, mu = 0, mv = 0, mh = 0;
  for (let i = 0; i < n; i++) {
    sw += ww[i]; mx += ww[i] * road[i][0]; my += ww[i] * road[i][1];
    mu += ww[i] * world[i][0] / CM; mv += ww[i] * -world[i][2] / CM; mh += ww[i] * world[i][1];
  }
  mx /= sw; my /= sw; mu /= sw; mv /= sw; mh /= sw;
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const x = road[i][0] - mx, y = road[i][1] - my, u = world[i][0] / CM - mu, v = -world[i][2] / CM - mv;
    a += ww[i] * (x * u + y * v); b += ww[i] * (x * v - y * u);
  }
  const yaw = Math.atan2(b, a);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const u0 = mu - (c * mx - s * my), v0 = mv - (s * mx + c * my);
  let e = 0;
  for (let i = 0; i < n; i++) {
    const du = c * road[i][0] - s * road[i][1] + u0 - world[i][0] / CM, dv = s * road[i][0] + c * road[i][1] + v0 + world[i][2] / CM;
    e += ww[i] * (du * du + dv * dv);
  }
  return { p: [u0 * CM, mh, -v0 * CM], yaw, rmsCm: Math.sqrt(e / sw) };
}

// 여러 프레임의 추정을 모아 하나로 (최근 것 위주, 튀는 값 제외)
// 방향(yaw)은 최근 프레임(keep개) 중 마커 2개 이상이 떨어져 보인 프레임(span ≥ minSpan)이 있으면 그것들로만 정한다.
// (오래된 2개 프레임을 계속 쓰면, 걷는 동안 ARCore 방향이 조금씩 돌 때 예전 방향을 고집해 경로가 미끄러져 보임)
// 마커 1개만 보인 프레임은 방향을 바꾸지 못하고, 정한 방향으로 자기 마커 자리(위치)만 보탠다.
// (마커 1개로 정한 방향은 8cm 네모의 모서리로 정한 것이라 1°쯤 틀리기 쉽고, 2m 떨어진 도로에서는 3cm가 됨)
export class AlignmentFuser {
  // minSpan(cm): 이만큼 떨어진 마커들이 같이 보여야 '2개 기준' 프레임 (앱은 마커 한 변의 3배로 정함)
  constructor({ keep = 90, minCount = 8, minSpan = 24, posKeep = 45, posTau = 20 } = {}) {
    this.posKeep = posKeep; this.posTau = posTau;
    this.keep = keep; this.minCount = minCount; this.minSpan = minSpan;
    this.list = [];
    this.result = null;
    this.field = null; // AnchorField (앱에서 붙임)
    this.lastItem = null;
  }
  reset() { this.list = []; this.result = null; this.lastItem = null; }
  // 이미 아는 위치로 바로 맞춘 상태로 시작 (AR 지도 만들기 직후). 지도 전체로 정한 방향이라 2개 기준으로 친다
  seed(A) {
    const e = () => this.pinEntry({ p: A.p.slice(), yaw: A.yaw, tilt: 0, anchor: [0, 0], Aw: A.p.slice(), span: Infinity, w: 1 });
    this.list = Array.from({ length: this.minCount }, e);
    this.result = { p: A.p.slice(), yaw: A.yaw, n: this.minCount, multi: true };
  }
  // est: levelEstimate 결과, w: 신뢰도 (보인 마커 수 등)
  add(est, w = 1) {
    if (!est || est.tilt > 12) return false; // 바닥이 이만큼 기울어 보이면 잘못 잡힌 프레임 (디오라마는 수평)
    const e = { ...est, w };
    if (!e.Aw) { e.anchor = [0, 0]; e.Aw = e.p.slice(); e.span = e.span || 0; }
    this.pinEntry(e);
    this.list.push(e);
    if (this.list.length > this.keep) this.list.shift();
    this.result = this.fuse();
    return true;
  }
  get count() { return this.list.length; }
  get multiCount() { return this.list.filter((e) => e.span >= this.minSpan).length; }
  get ready() { return this.result !== null && this.list.length >= this.minCount; }
  // 앵커(AnchorField)가 있으면 관측을 가까운 앵커 기준으로 기억: ARCore가 공간을 고치면 예전 관측도 같이 옮겨진다
  pinEntry(e) {
    if (!this.field) return e;
    const it = this.field.near(e.Aw);
    if (!it) return e;
    e.pin = this.field.pin(e.Aw, it);
    e.yawRel = e.yaw - it.cur.yaw;
    this.lastItem = it;
    return e;
  }
  // 관측의 지금 값 {yaw, Aw, p} (앵커가 옮겨졌으면 옮긴 자리)
  view(e) {
    if (!e.pin || !e.pin.it) return e;
    const yaw = e.yawRel + e.pin.it.cur.yaw;
    const Aw = this.field.resolve(e.pin);
    const la = mv(levelRotation(yaw), [e.anchor[0], e.anchor[1], 0]);
    return { ...e, yaw, Aw, p: [Aw[0] - la[0] * CM, Aw[1] - la[1] * CM, Aw[2] - la[2] * CM] };
  }
  // 앵커가 움직였을 때 다시 계산
  refresh() { if (this.list.length) this.result = this.fuse(); }
  fuse() {
    const L = this.field ? this.list.map((e) => this.view(e)) : this.list;
    if (!L.length) return null;
    const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
    const Y = L.filter((e) => e.span >= this.minSpan);
    if (!Y.length) return this.fuseSingle(L);
    // 방향: 2개 기준 프레임만. 마지막 값 기준으로 펼친 뒤 '최근 5개의 중앙값'에서 2° 넘게 벗어난 것 빼고 가중 평균
    // (창 전체 중앙값을 기준으로 하면 ARCore 방향이 한 번 툭 돌았을 때 창의 절반이 바뀔 때까지 예전 방향을 붙잡음)
    const y0 = Y[Y.length - 1].yaw;
    const yaws = Y.map((e) => y0 + Math.atan2(Math.sin(e.yaw - y0), Math.cos(e.yaw - y0)));
    const my = med(yaws.slice(-5));
    let sw = 0, sy = 0;
    Y.forEach((e, i) => {
      if (Math.abs(yaws[i] - my) > 2 * Math.PI / 180) return;
      const w = e.w * (0.5 + 0.5 * (i / Y.length)); // 최근 것을 조금 더
      sw += w; sy += yaws[i] * w;
    });
    const yaw = sw ? sy / sw : my;
    // 위치: 프레임마다 '보인 마커들의 중심(anchor)이 세계의 Aw에 오도록' 정한 방향으로 원점을 다시 계산.
    // 최근 posKeep개만, 최근 것일수록 크게. 튀는 값을 거르는 기준은 '최근 몇 개의 중앙값'으로 —
    // 창 전체의 중앙값을 기준으로 하면 ARCore 위치가 한 번 툭 옮겨졌을 때(재인식 등) 창의 절반이 바뀔 때까지(수 초) 예전 위치를 붙잡는다
    const R = levelRotation(yaw);
    const P = L.slice(-this.posKeep);
    const ps = P.map((e) => { const la = mv(R, [e.anchor[0], e.anchor[1], 0]); return [e.Aw[0] - la[0] * CM, e.Aw[1] - la[1] * CM, e.Aw[2] - la[2] * CM]; });
    const recent = ps.slice(-7);
    const mp = [0, 1, 2].map((k) => med(recent.map((p) => p[k])));
    let pw = 0; const sp = [0, 0, 0];
    P.forEach((e, i) => {
      const p = ps[i];
      if (Math.hypot(p[0] - mp[0], p[1] - mp[1], p[2] - mp[2]) > 0.02) return; // 최근 중앙값에서 2cm 넘게 벗어난 것 제외
      const w = e.w * Math.exp(-(P.length - 1 - i) / this.posTau);
      pw += w; for (let k = 0; k < 3; k++) sp[k] += p[k] * w;
    });
    return { p: pw ? sp.map((v) => v / pw) : mp, yaw, n: L.length, multi: true };
  }
  // 마커 1개씩만 보인 프레임뿐일 때 (예전 방식 그대로): 방향·위치 모두 중앙값에서 2cm·2° 넘게 벗어난 것 빼고 가중 평균
  fuseSingle(L = this.list) {
    const y0 = L[L.length - 1].yaw;
    const yaws = L.map((e) => y0 + Math.atan2(Math.sin(e.yaw - y0), Math.cos(e.yaw - y0)));
    const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
    const my = med(yaws), mp = [0, 1, 2].map((k) => med(L.map((e) => e.p[k])));
    let sw = 0, sy = 0; const sp = [0, 0, 0];
    L.forEach((e, i) => {
      const dp = Math.hypot(e.p[0] - mp[0], e.p[1] - mp[1], e.p[2] - mp[2]);
      if (dp > 0.02 || Math.abs(yaws[i] - my) > 2 * Math.PI / 180) return;
      const w = e.w * (0.5 + 0.5 * (i / L.length)); // 최근 것을 조금 더
      sw += w; sy += yaws[i] * w; for (let k = 0; k < 3; k++) sp[k] += e.p[k] * w;
    });
    if (sw === 0) return { p: mp, yaw: my, n: L.length, multi: false };
    return { p: sp.map((v) => v / sw), yaw: sy / sw, n: L.length, multi: false };
  }
}

// 세계 광선(원점 o, 방향 d; m) → 도로 좌표의 광선 {O: 원점(cm), D: 단위 방향}
export function rayInRoad(A, o, d) {
  const O = worldToRoad(A, o);
  const R = levelRotation(A.yaw);
  const D = [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]];
  const L = Math.hypot(...D) || 1;
  return { O, D: D.map((v) => v / L) };
}
// 세계 광선(원점 o, 방향 d; m) → 도로 면 z=h(cm)과 만나는 도로 좌표 [x,y] 또는 null
export function rayToRoad(A, o, d, h = 0) {
  const O = worldToRoad(A, o);
  const R = levelRotation(A.yaw);
  const D = [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]];
  if (Math.abs(D[2]) < 1e-6) return null;
  const k = (h - O[2]) / D[2];
  if (k <= 0) return null;
  return [O[0] + D[0] * k, O[1] + D[1] * k];
}

// 마커가 안 보이는 동안 찍은 점 바로잡기.
// 마커가 안 보이면 맞춘 위치(A)는 마지막으로 본 순간 그대로이고, 그동안 ARCore는 걸은 만큼 조금씩 밀린다.
// 그때 찍은 점은 화면에서는 맞아 보여도 도로 좌표가 밀린 만큼 틀리고, 다시 마커를 보면 위치가 바로잡히면서
// 찍어 둔 점들만 어긋나 보인다(경로가 미끄러지듯 틀어짐). 그래서 점을 ARCore 세계 위치로 기억해 두었다가,
// 다시 마커를 보면 '앞서 본 때의 A'와 '다시 본 때의 A' 사이를 걸은 거리 비율로 섞은 A로 도로 좌표를 다시 구한다.
// (ARCore 밀림은 대체로 걸은 거리에 비례해 쌓이므로)
export function blendAlign(A, B, f) {
  const dy = Math.atan2(Math.sin(B.yaw - A.yaw), Math.cos(B.yaw - A.yaw));
  return { p: A.p.map((v, k) => v + (B.p[k] - v) * f), yaw: A.yaw + dy * f };
}
// 앵커가 없을 때: 세계 좌표 그대로 기억
const RAW = {
  near: () => null,
  pin: (w) => ({ w: w.slice() }),
  resolve: (h) => h.w,
  pinAlign: (A) => ({ A: { p: A.p.slice(), yaw: A.yaw } }),
  resolveAlign: (h) => h.A,
};
export class DriftCorrector {
  // settle: 다시 본 뒤 이만큼 더 볼 때까지 고쳐 나감 (맞춘 위치가 새 값으로 자리 잡는 동안)
  constructor({ settle = 10, idlePerSec = 0.03 } = {}) {
    this.settle = settle; this.idlePerSec = idlePerSec;
    this.field = null; // AnchorField: 있으면 찍은 점·그때의 맞춘 위치를 가까운 앵커 기준으로 기억 (ARCore가 공간을 고치면 같이 옮겨짐)
    this.reset();
  }
  get F() { return this.field || RAW; }
  reset() { this.s = 0; this.last = null; this.sight = null; this.nSight = 0; this.open = []; }
  // 매 프레임: 휴대폰 위치(m)와 시각(초). 걸은 거리 + 가만히 있어도 조금씩(시간 비례)
  move(pos, tSec) {
    if (this.last) {
      const d = Math.hypot(pos[0] - this.last.pos[0], pos[1] - this.last.pos[1], pos[2] - this.last.pos[2]);
      const dt = Math.max(0, tSec - this.last.t);
      if (d < 0.5) this.s += d + dt * this.idlePerSec; // 한 프레임에 50cm 넘게 옮겨지면 ARCore가 다시 잡은 것 — 걸은 거리로 치지 않음
    }
    this.last = { pos: pos.slice(), t: tSec };
  }
  // 마지막으로 마커를 본 뒤 움직인 거리(m). 아직 못 봤으면 Infinity
  sinceSight() { return this.sight ? this.s - this.sight.s : Infinity; }
  // 점(pt: [x, y] 배열, 그대로 고쳐 씀)을 지금 맞춘 위치 A로 찍었음. h: 도로 면 높이(cm)
  track(pt, A, h = 0) {
    const F = this.F;
    const W = roadToWorld(A, [pt[0], pt[1], h]);
    const at = F.near(W);
    const item = { pt, W: F.pin(W, at), at, h, At: F.pinAlign(A, at), s: this.s, A0: this.sight ? this.sight.A : F.pinAlign(A, at), s0: this.sight ? this.sight.s : this.s, n: this.nSight, s1: null, cur: null };
    this.open.push(item);
    return item;
  }
  // 점을 다른 자리로 옮김(중앙선에 붙임 등): 같은 때의 A로 세계 위치도 옮긴다
  // (x, y)는 찍은 순간의 맞춘 위치 기준 도로 좌표 (도로 영상도 그 위치로 모은 것)
  moved(pt, x, y) {
    const it = this.open.find((q) => q.pt === pt);
    pt[0] = x; pt[1] = y;
    if (!it) return;
    const F = this.F;
    it.W = F.pin(roadToWorld(F.resolveAlign(it.At), [x, y, it.h]), it.at);
    if (it.cur) { const q = worldToRoad(F.resolveAlign(it.cur), F.resolve(it.W)); pt[0] = +q[0].toFixed(2); pt[1] = +q[1].toFixed(2); }
  }
  // 마커를 보고 맞춘 위치가 새로 정해짐(A). 고친 점이 있으면 true. at: 그 마커 근처 앵커 (없으면 그대로 기억)
  sighted(A, at = null) {
    const F = this.F;
    this.nSight++;
    this.sight = { A: F.pinAlign(A, at), s: this.s };
    let changed = false;
    this.open = this.open.filter((it) => {
      if (it.s1 === null) it.s1 = this.s;
      const span = it.s1 - it.s0;
      const f = span > 1e-6 ? Math.min(1, Math.max(0, (it.s - it.s0) / span)) : 0;
      const B = blendAlign(F.resolveAlign(it.A0), A, f);
      it.cur = F.pinAlign(B, it.at);
      const q = worldToRoad(B, F.resolve(it.W));
      if (Math.hypot(q[0] - it.pt[0], q[1] - it.pt[1]) > 0.01) changed = true;
      it.pt[0] = +q[0].toFixed(2); it.pt[1] = +q[1].toFixed(2);
      return this.nSight - it.n < this.settle;
    });
    return changed;
  }
}
