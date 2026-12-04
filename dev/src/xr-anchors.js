// ARCore 앵커로 '공간 고침' 따라가기.
//
// 걷는 동안 ARCore는 자기가 본 공간을 계속 다듬는다(같은 곳을 다시 보면 앞서 쌓인 밀림을 고침). 그때 'local' 좌표에
// 그냥 놓아 둔 물체는 고침을 못 받아 실제 자리에서 미끄러져 보인다(차가 허공에 뜨거나 옆으로 밀림).
// 앵커는 ARCore가 고칠 때 같이 옮겨 준다. 그래서 마커로 잰 값(마커 자리·방향), 찍은 경로 점, 맞춘 위치를
// 가까운 앵커 기준으로 기억해 두고(pin), 쓸 때마다 지금 앵커 자리로 옮겨서 쓴다(resolve).
//
// 앵커는 마커를 본 자리 근처에 spacing(m) 간격으로 하나씩. 앵커를 못 쓰는 기기(기능 없음)는 앵커가 안 움직이므로
// 예전과 똑같이 동작한다. 세계 좌표: ARCore 'local', y 위. 방향(yaw)은 세계 y축 둘레 회전 (levelRotation과 같은 규칙:
// yaw θ만큼 돌리면 x축이 (cosθ, 0, -sinθ)로).

const rotY = (th, v) => { const c = Math.cos(th), s = Math.sin(th); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };
// 앵커 행렬(열 우선 4x4) → {p, yaw}
export function poseOfMatrix(m) {
  return { p: [m[12], m[13], m[14]], yaw: Math.atan2(-m[2], m[0]) };
}

export class AnchorField {
  constructor({ spacing = 0.4, max = 48 } = {}) {
    this.spacing = spacing; this.max = max;
    this.items = [];
    this.enabled = true; // 기기가 앵커를 못 만들면 false (그래도 pin/resolve는 그대로 동작, 고침만 없음)
    this.version = 0; // 앵커가 움직일 때마다 +1 (맞춘 위치를 다시 계산할지 판단)
    this.bigFix = 0.025; // 한 프레임에 이만큼(m) 넘게 옮겨지면 '크게 고침'
    this.bigFixAt = -Infinity;
  }
  reset() {
    for (const it of this.items) if (it.anchor) { try { it.anchor.delete(); } catch (e) { /* 무시 */ } }
    this.items = [];
    this.enabled = true;
    this.bigFixAt = -Infinity;
    this.version++;
  }
  nearest(w) {
    let best = null, bd = Infinity;
    for (const it of this.items) {
      const d = Math.hypot(it.cur.p[0] - w[0], it.cur.p[1] - w[1], it.cur.p[2] - w[2]);
      if (d < bd) { bd = d; best = it; }
    }
    return { it: best, d: bd };
  }
  // 세계 점 w 근처의 앵커 (없으면 그 자리에 새로 만들 자리를 잡아 둠: 실제 앵커는 다음 프레임에 만든다)
  near(w) {
    const { it, d } = this.nearest(w);
    if (it && (d < this.spacing || this.items.length >= this.max || !this.enabled)) return it;
    if (!this.enabled) return null;
    const n = { cur: { p: w.slice(), yaw: 0 }, anchor: null, state: 'want', moved: 0 };
    this.items.push(n);
    return n;
  }
  // 매 프레임 (XR 프레임 안에서): 앵커 만들기 + 지금 자리 읽기
  update(frame, refSpace) {
    if (!frame) return;
    for (const it of this.items) {
      if (it.state === 'want') {
        if (!this.enabled || typeof frame.createAnchor !== 'function' || typeof XRRigidTransform === 'undefined') { this.enabled = false; it.state = 'none'; continue; }
        it.state = 'pending';
        const [x, y, z] = it.cur.p, c = Math.cos(it.cur.yaw / 2), s = Math.sin(it.cur.yaw / 2);
        let pr;
        try { pr = frame.createAnchor(new XRRigidTransform({ x, y, z }, { x: 0, y: s, z: 0, w: c }), refSpace); } catch (e) { pr = null; }
        if (!pr || typeof pr.then !== 'function') { it.state = 'none'; continue; }
        pr.then((a) => { if (this.items.includes(it)) { it.anchor = a; it.state = 'ok'; } else { try { a.delete(); } catch (e) { /* 무시 */ } } },
          () => { it.state = 'none'; });
        continue;
      }
      if (!it.anchor) continue;
      if (frame.trackedAnchors && !frame.trackedAnchors.has(it.anchor)) continue; // 잠깐 못 따라가는 중: 마지막 자리 유지
      let pose = null;
      try { pose = frame.getPose(it.anchor.anchorSpace, refSpace); } catch (e) { pose = null; }
      if (!pose) continue;
      const q = poseOfMatrix(pose.transform.matrix);
      const dp = Math.hypot(q.p[0] - it.cur.p[0], q.p[1] - it.cur.p[1], q.p[2] - it.cur.p[2]);
      const dy = Math.abs(Math.atan2(Math.sin(q.yaw - it.cur.yaw), Math.cos(q.yaw - it.cur.yaw)));
      if (dp > 2e-4 || dy > 2e-4) { it.moved += dp; it.cur = q; this.version++; }
      if (dp > this.bigFix) this.bigFixAt = performance.now(); // ARCore가 한 번에 크게 고침 (관람객에게 마커를 비춰 달라고 할 때)
    }
  }
  // 점 w(세계)를 앵커 it 기준으로 기억
  pin(w, it = this.near(w)) {
    if (!it) return { w: w.slice() };
    const r = rotY(-it.cur.yaw, [w[0] - it.cur.p[0], w[1] - it.cur.p[1], w[2] - it.cur.p[2]]);
    return { it, r };
  }
  // 기억해 둔 점의 지금 세계 위치
  resolve(h) {
    if (!h.it) return h.w;
    const v = rotY(h.it.cur.yaw, h.r);
    return [h.it.cur.p[0] + v[0], h.it.cur.p[1] + v[1], h.it.cur.p[2] + v[2]];
  }
  // 맞춘 위치 A {p, yaw}를 앵커 it 기준으로 기억 (it 없으면 원점 p 근처 앵커)
  pinAlign(A, it = this.near(A.p)) {
    if (!it) return { A: { p: A.p.slice(), yaw: A.yaw } };
    return { it, r: rotY(-it.cur.yaw, [A.p[0] - it.cur.p[0], A.p[1] - it.cur.p[1], A.p[2] - it.cur.p[2]]), dyaw: A.yaw - it.cur.yaw };
  }
  resolveAlign(h) {
    if (!h.it) return h.A;
    const v = rotY(h.it.cur.yaw, h.r);
    return { p: [h.it.cur.p[0] + v[0], h.it.cur.p[1] + v[1], h.it.cur.p[2] + v[2]], yaw: h.dyaw + h.it.cur.yaw };
  }
  // 진단: 앵커 수, ARCore가 옮긴 거리 중 가장 큰 값(cm)
  stats() {
    const live = this.items.filter((it) => it.anchor);
    return { n: live.length, maxMovedCm: live.reduce((m, it) => Math.max(m, it.moved * 100), 0) };
  }
}
