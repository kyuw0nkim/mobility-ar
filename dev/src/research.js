// 연구용 관람 기록 (서버에서 RESEARCH_KEEP=1로 켰을 때만. 꺼져 있으면 여기 함수는 모두 아무것도 안 함)
// 이름·얼굴·IP는 모으지 않는다. 관람 한 번마다 무작위 번호(sid)를 붙여 도안 → AR 주행 → 자랑하기 → 집에서 보기를 잇는다.
// 서버: api/show ?a=log (dev/api/show.cjs). 받는 쪽 설명은 README '연구용 기록'.
const API = 'api/show';
const state = { on: false };

// 서버가 목록·차 정보에 research: true를 주면 켬 (show-client.js가 부름)
export function setResearch(on) { state.on = !!on; }
export function researchOn() { return state.on; }

export function randomId(n = 10) {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < n; i++) s += a[b[i] % a.length];
  return s;
}

// 기록 한 줄 보내기. 페이지를 닫는 중(beacon)이면 sendBeacon, 아니면 fetch (작으면 keepalive로 닫혀도 가게)
export function postLog(rec, { beacon = false } = {}) {
  if (!state.on) return;
  let body;
  try { body = JSON.stringify(rec); } catch (e) { return; }
  const url = `${API}?a=log`;
  try {
    if (beacon && navigator.sendBeacon && body.length < 60000 && navigator.sendBeacon(url, body)) return;
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 }).catch(() => {});
  } catch (e) { /* 기록은 실패해도 관람에는 영향 없음 */ }
}

const r1 = (v) => Math.round(v * 10) / 10;

// 태블릿 관람 한 번: [시작하기]부터 처음 화면으로 돌아올 때까지
// ev: [이름, 초, 덧붙임?] (시간 순), n: 횟수 세기, sec: 누적 시간(초), pose: 동선 [초, x, y, z, 보는곳x, 보는곳y, 차x, 차y, 지붕열림%] (도로 좌표 cm)
export class Visit {
  constructor(dev) { this.dev = dev; this.v = null; this.onceSet = new Set(); this.lastPose = -1; }
  get active() { return !!this.v; }
  get sid() { return this.v ? this.v.sid : null; }
  begin(how, extra = {}) {
    if (this.v) this.end('restart');
    if (!state.on) return;
    this.t0 = performance.now();
    this.onceSet = new Set();
    this.lastPose = -1;
    this.v = { k: 'visit', sid: randomId(), dev: this.dev, at: Date.now(), how, ...extra, ev: [], n: {}, sec: {}, pose: [] };
  }
  t() { return r1((performance.now() - this.t0) / 1000); }
  ev(name, data) {
    const v = this.v;
    if (!v || v.ev.length >= 400) return;
    v.ev.push(data === undefined ? [name, this.t()] : [name, this.t(), data]);
  }
  // 처음 한 번만 (예: 위치가 처음 맞은 때)
  once(name, data) { if (!this.v || this.onceSet.has(name)) return; this.onceSet.add(name); this.ev(name, data); }
  count(name) { if (this.v) this.v.n[name] = (this.v.n[name] || 0) + 1; }
  addSec(name, s) { if (this.v && s > 0) this.v.sec[name] = (this.v.sec[name] || 0) + s; }
  set(k, val) { if (this.v) this.v[k] = val; }
  // 동선: 0.5초마다 한 점 (최대 2,400점 = 20분)
  pose(row) {
    const v = this.v;
    if (!v) return;
    const t = this.t();
    if (t - this.lastPose < 0.5 || v.pose.length >= 2400) return;
    this.lastPose = t;
    v.pose.push([t, ...row.map((x) => (x === null || !isFinite(x) ? null : Math.round(x)))]);
  }
  end(reason, { beacon = false } = {}) {
    const v = this.v;
    if (!v) return;
    this.ev('end', reason);
    v.dur = this.t();
    for (const k of Object.keys(v.sec)) v.sec[k] = r1(v.sec[k]);
    this.v = null;
    postLog(v, { beacon });
  }
}

// 태블릿 앱이 함께 쓰는 하나 (ar-app.js가 dev를 채움, car-flow.js도 기록)
export const visit = new Visit('nodev');
