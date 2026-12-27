// 연구용 관람 기록 (서버에서 RESEARCH_KEEP=1로 켰을 때만. 꺼져 있으면 여기 함수는 모두 아무것도 안 함)
// 이름·얼굴·IP는 모으지 않는다. 관람 한 번마다 무작위 번호(sid)를 붙여 도안 → AR 주행 → 자랑하기 → 집에서 보기를 잇는다.
// 서버: api/show ?a=log (dev/api/show.cjs). 받는 쪽 설명은 README '연구용 기록'.
const API = 'api/show';
const state = { on: false };

// 서버가 목록·차 정보에 research: true를 주면 켬 (show-client.js가 부름)
export function setResearch(on) {
  state.on = !!on;
  if (state.on && !state.pendingSent) { // 지난번에 못 끝낸 관람 (아래 checkpoint). 서버가 못 받았으면 다음에 다시 (5분마다 서버 확인 때)
    state.pendingSent = true;
    sendPending().then((ok) => { if (!ok) state.pendingSent = false; });
  }
}
export function researchOn() { return state.on; }

// 직원 시험 표시: 태블릿 관리자 화면에서 켜면 이 기기에 저장(그날 자정까지 또는 끌 때까지).
// 켜진 동안의 관람·찍은 차에 staff: true를 붙임 (모으기는 그대로, 내려받은 표의 staff 칸이 1이라 분석에서 뺄 수 있음)
const STAFF = 'raim.staffTest';
export function staffTest() {
  try { const until = +localStorage.getItem(STAFF); if (until > Date.now()) return true; if (until) localStorage.removeItem(STAFF); } catch (e) { /* 없음 */ }
  return false;
}
export function setStaffTest(on) {
  try {
    if (!on) { localStorage.removeItem(STAFF); return; }
    const k = new Date(Date.now() + 9 * 3600e3); // 한국 시각 오늘 자정까지
    k.setUTCHours(24, 0, 0, 0);
    localStorage.setItem(STAFF, String(k.getTime() - 9 * 3600e3));
  } catch (e) { /* 저장 못 함 */ }
}

export function randomId(n = 10) {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < n; i++) s += a[b[i] % a.length];
  return s;
}

// 기록 한 줄 보내기. 페이지를 닫는 중(beacon)이면 sendBeacon, 아니면 fetch (작으면 keepalive로 닫혀도 가게)
// → Promise<boolean>: 서버가 { ok: true }로 받았다고 답했을 때만 true (sendBeacon은 답을 못 보므로 false)
export function postLog(rec, { beacon = false } = {}) {
  if (!state.on) return Promise.resolve(false);
  let body;
  try { body = JSON.stringify(rec); } catch (e) { return Promise.resolve(false); }
  const url = `${API}?a=log`;
  try {
    if (beacon && navigator.sendBeacon && body.length < 60000 && navigator.sendBeacon(url, body)) return Promise.resolve(false);
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 })
      .then((r) => (r.ok ? r.json() : null)).then((j) => !!(j && j.ok === true)).catch(() => false);
  } catch (e) { return Promise.resolve(false); } // 기록은 실패해도 관람에는 영향 없음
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
    this.v = { k: 'visit', sid: randomId(), dev: this.dev, at: Date.now(), how, ...extra, ...(staffTest() ? { staff: true } : {}), ev: [], n: {}, sec: {}, pose: [], part: 0 };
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
  // 관람 중간 저장: 화면이 꺼지거나 다른 앱으로 가면(visibilitychange hidden) 그때까지를 'hidden'으로 끝난 것처럼 한 번 보내 둠.
  // 그대로 태블릿이 잠들어 탭이 닫히면(밤새 꺼 둠 등) pagehide도 안 오고 기록이 통째로 사라졌음(2026-12-27, 하루 마지막 관람 4번).
  // 관람이 이어지면 나중에 보낸 줄(part가 더 큼)이 이 줄을 대신함 (research-table.js가 sid마다 part가 가장 큰 줄만 씀).
  // 보내지 못했을 때를 위해 기기에도 남겨 두고, 다음에 앱을 열면 보냄(sendPending).
  checkpoint() {
    const v = this.v;
    if (!v) return;
    v.part = (v.part || 0) + 1;
    const snap = this.snapshot(v, 'hidden');
    stash(snap);
    postLog(snap);
  }
  snapshot(v, reason) {
    const t = this.t();
    const sec = Object.fromEntries(Object.entries(v.sec).map(([k, x]) => [k, r1(x)]));
    return { ...v, ev: [...v.ev, ['end', t, reason]], n: { ...v.n }, sec, pose: v.pose.slice(), dur: t };
  }
  end(reason, { beacon = false } = {}) {
    const v = this.v;
    if (!v) return;
    this.ev('end', reason);
    v.dur = this.t();
    v.part = (v.part || 0) + 1;
    for (const k of Object.keys(v.sec)) v.sec[k] = r1(v.sec[k]);
    this.v = null;
    // 서버가 받았다고 답할 때만 기기에 남긴 것을 지움 (못 받았거나 sendBeacon이면 남겨 두고 다음에 앱을 열 때 다시 보냄. 같은 part라 표에는 한 줄)
    stash(v);
    postLog(v, { beacon }).then((ok) => { if (ok) unstash(v); });
  }
}

// 기기에 남겨 둔 중간 저장 (한 관람만, 끝나면 지움)
const PENDING = 'raim.research.visit';
function stash(snap) { try { localStorage.setItem(PENDING, JSON.stringify(snap)); } catch (e) { /* 저장 공간 없음: 보낸 것만 */ } }
// rec을 주면 남아 있는 것이 그 관람의 그 줄일 때만 지움 (그사이 새 관람이 남긴 것은 그대로)
function unstash(rec) {
  try {
    if (rec) { const cur = JSON.parse(localStorage.getItem(PENDING) || 'null'); if (!cur || cur.sid !== rec.sid || cur.part !== rec.part) return; }
    localStorage.removeItem(PENDING);
  } catch (e) { /* 없음 */ }
}
// 앱을 다시 열었을 때: 지난번에 끝나지 못한 관람이 남아 있으면 보내고 지움 (연구 기록이 켜져 있을 때만 부름)
// → Promise<boolean>: 보낼 것이 없거나 서버가 받았으면 true
export async function sendPending() {
  let snap = null;
  try { snap = JSON.parse(localStorage.getItem(PENDING) || 'null'); } catch (e) { snap = null; }
  if (!snap || snap.k !== 'visit' || !snap.sid) { unstash(); return true; }
  const ok = await postLog(snap);
  if (ok) unstash(snap); // 서버가 받았다고 답할 때만 지움
  return ok;
}

// 태블릿 앱이 함께 쓰는 하나 (ar-app.js가 dev를 채움, car-flow.js도 기록)
export const visit = new Visit('nodev');
