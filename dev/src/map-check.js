// 지도 점검: AR을 쓰는 동안 마커 2개 이상이 같이 보일 때마다, 화면에서 본 마커끼리의 거리·방향을 지도와 비교해
// 마커마다 '지도 자리가 몇 cm 어긋나 있나'를 추정한다 (관리자 화면에 색과 숫자로 보여 줌).
//
// 한 프레임에서 본 마커 a, b의 세계 수평 위치(화면 광선을 도로 면에 내린 자리, cm; (X, -Z))를 Wa, Wb, 지도 자리를 Ma, Mb라 하면
//   Wb - Wa  ≈  k · R(ψ) · ((Mb + ob) - (Ma + oa))      (o: 마커마다 '실제 - 지도', ψ: 도로 → 세계 방향, k: 크기 비율)
// 빼기라서 위치 맞춤의 평행이동은 사라진다. 방향 ψ는 프레임마다 맞추지 않고 모든 쌍이 '하나'를 같이 쓴다(ARCore 방향은 잘 안 변함):
// 프레임마다 보인 마커로 방향을 맞추면, 마커 2개만 보일 때 한 마커가 옆으로 어긋난 것이 방향으로 흡수돼 안 보이기 때문.
// 쌍마다 최근 값들의 중앙값을 모아, ψ·k는 쌍들의 각 차이·거리 비율의 중앙값으로, o는 최소제곱으로 푼다 (이어진 묶음마다 중앙값을 기준으로).
// 어긋남이 큰 마커는 지도가 틀린 것이다: 그 근처를 이웃과 같이 비추며 [지도 만들기]를 다시 하면 된다.

const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };

export class MapCheck {
  // keep: 쌍마다 기억할 최근 값 수, minSamples: 이만큼 모여야 그 쌍을 씀
  constructor({ keep = 30, minSamples = 4 } = {}) {
    this.keep = keep; this.minSamples = minSamples;
    this.reset();
  }
  reset() { this.pairs = new Map(); this.cache = null; }
  // obs: [{id, u, v}] 이번 프레임에서 본 마커들의 세계 수평 위치(cm, (X, -Z)), map: Map(id → {x, y})
  add(obs, map) {
    const ok = obs.filter((o) => map.has(o.id) && Number.isFinite(o.u) && Number.isFinite(o.v));
    if (ok.length < 2) return;
    for (let i = 0; i < ok.length; i++) {
      for (let j = i + 1; j < ok.length; j++) {
        let a = ok[i], b = ok[j];
        if (a.id > b.id) [a, b] = [b, a];
        const ma = map.get(a.id), mb = map.get(b.id);
        const du = b.u - a.u, dv = b.v - a.v;
        if (Math.abs(Math.hypot(du, dv) - Math.hypot(mb.x - ma.x, mb.y - ma.y)) > 30) continue; // 엉뚱하게 잡힌 프레임
        const k = `${a.id}:${b.id}`;
        let p = this.pairs.get(k);
        if (!p) { p = { a: a.id, b: b.id, us: [], vs: [] }; this.pairs.set(k, p); }
        p.us.push(du); p.vs.push(dv);
        if (p.us.length > this.keep) { p.us.shift(); p.vs.shift(); }
      }
    }
    this.cache = null;
  }
  // 마커마다 지도 어긋남 Map(id → {dx, dy: 실제 - 지도(cm, 도로 좌표), d: 크기, n: 같이 본 쌍 수}). 지도에 (dx, dy)를 더하면 실제 자리
  offsets(map) {
    if (this.cache) return this.cache;
    const edges = [];
    for (const p of this.pairs.values()) {
      if (p.us.length < this.minSamples || !map.has(p.a) || !map.has(p.b)) continue;
      const ma = map.get(p.a), mb = map.get(p.b);
      edges.push({ a: p.a, b: p.b, du: median(p.us), dv: median(p.vs), mx: mb.x - ma.x, my: mb.y - ma.y, w: Math.min(p.us.length, 10) });
    }
    const ids = [...new Set(edges.flatMap((e) => [e.a, e.b]))];
    const o = new Map(ids.map((id) => [id, [0, 0]]));
    // 방향 ψ: 쌍마다 '본 벡터 각 - 지도 벡터 각'의 가중 중앙값 (긴 쌍일수록 크게).
    // 최소제곱으로 풀면 어긋난 마커 하나의 오차가 '지도 전체가 조금 돈 것'으로 퍼져 작아 보이므로, 대부분의 쌍이 맞다고 보고 중앙값으로
    const ang = edges.map((e) => ({ a: Math.atan2(e.mx * e.dv - e.my * e.du, e.mx * e.du + e.my * e.dv), w: e.w * Math.hypot(e.mx, e.my) })).sort((x, y) => x.a - y.a);
    let acc = 0, psi = 0;
    const tot = ang.reduce((t, q) => t + q.w, 0);
    for (const q of ang) { acc += q.w; if (acc >= tot / 2) { psi = q.a; break; } }
    // 크기 k: 쌍마다 '본 거리 / 지도 거리'의 가중 중앙값. 도로 면 높이가 1~2cm 틀리거나 ARCore 크기가 몇 % 틀리면
    // 본 거리가 모두 같은 비율로 늘거나 줄어, 넓게 떨어진 마커일수록 어긋나 보이므로 (마커 하나의 어긋남과 구분)
    const kq = edges.map((e) => ({ a: Math.hypot(e.du, e.dv) / Math.max(1e-6, Math.hypot(e.mx, e.my)), w: e.w * Math.hypot(e.mx, e.my) })).sort((x, y) => x.a - y.a);
    let k = 1;
    acc = 0;
    for (const q of kq) { acc += q.w; if (acc >= tot / 2) { k = q.a; break; } }
    if (!(k > 0.8 && k < 1.25)) k = 1; // 이상하게 크면 쓰지 않음
    const c = Math.cos(psi) / k, s2 = Math.sin(psi) / k;
    this.scale = k; this.yaw = psi;
    // ψ로 되돌리고 k로 나눈 본 벡터 - 지도 벡터 = ob - oa → 마커마다 o (0 쪽으로 살짝 당김: 쌍끼리만 비교하므로 전체 이동은 안 정해짐)
    for (const e of edges) { e.ex = c * e.du + s2 * e.dv - e.mx; e.ey = -s2 * e.du + c * e.dv - e.my; }
    const lam = 0.05;
    for (let it = 0; it < 60; it++) {
      for (const id of ids) {
        let sx = 0, sy = 0, sw = lam;
        for (const e of edges) {
          if (e.b === id) { const q = o.get(e.a); sx += e.w * (q[0] + e.ex); sy += e.w * (q[1] + e.ey); sw += e.w; }
          else if (e.a === id) { const q = o.get(e.b); sx += e.w * (q[0] - e.ex); sy += e.w * (q[1] - e.ey); sw += e.w; }
        }
        o.set(id, [sx / sw, sy / sw]);
      }
    }
    // 이어진 묶음마다 중앙값을 빼서 '대부분은 맞다'를 기준으로 (어긋난 마커 하나가 평균을 끌지 않게)
    const out = new Map();
    const seen = new Set();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const comp = []; const st = [id]; seen.add(id);
      while (st.length) { const cur = st.pop(); comp.push(cur); for (const e of edges) { const n = e.a === cur ? e.b : e.b === cur ? e.a : null; if (n !== null && !seen.has(n)) { seen.add(n); st.push(n); } } }
      const mx = median(comp.map((q) => o.get(q)[0])), my = median(comp.map((q) => o.get(q)[1]));
      for (const q of comp) {
        const [x, y] = o.get(q);
        const n = edges.filter((e) => e.a === q || e.b === q).length;
        out.set(q, { dx: x - mx, dy: y - my, d: Math.hypot(x - mx, y - my), n });
      }
    }
    this.cache = out;
    return out;
  }
}

// 지도 점검 등급: 'arcore'(이웃과 같이 안 보여 ARCore로만 정한 마커) > 'bad'(3cm 넘게 어긋남) > 'warn'(1.5cm 넘게) > 'ok' > null(아직 모름)
export function markerGrade(m, off) {
  if (off && off.d > 3) return 'bad';
  if (m && m.q === 'arcore') return 'arcore';
  if (off && off.d > 1.5) return 'warn';
  return off ? 'ok' : null;
}
