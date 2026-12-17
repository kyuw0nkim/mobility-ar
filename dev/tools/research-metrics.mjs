// 연구용 관람 기록 → 관람별 지표 (research-export.mjs가 씀, 시험: test/research-export.mjs)
// 동선 한 점: [초, 태블릿 x, y, z, 화면 가운데가 비춘 도로 x, y, 차 x, y, 지붕 열림 %] (디오라마 도로 좌표 cm, 0.5초마다)
// 기준값은 README '연구용 기록 → 동선 지표'에 같이 적어 둠. 바꾸면 거기도 고치기
export const JUMP_CM = 100; // 0.5초에 이보다 크게 튀면(초속 2m, 태블릿 들고 걷기보다 빠름) 위치를 다시 맞춘 것 → 구간을 끊음
export const GAP_S = 2; // 점 사이가 이보다 비면(위치를 잃음) 구간을 끊음
export const STEP_MIN_CM = 3; // 이동 거리: 0.5초에 이보다 작은 걸음은 흔들림으로 보고 뺌 (천천히 걸어도 0.5초에 5cm쯤)
export const STAY_R_CM = 15; // 머문 자리: 이 반경 안에
export const STAY_MIN_S = 3; // 이 시간 넘게 있으면 1회
export const NEAR_CM = 30; // 차와 가까이: 태블릿–차 거리
export const GAZE_CAR_CM = 15; // 화면 가운데가 차를 비춤: 비춘 점–차 거리
export const FOLLOW_WIN_S = 2; // 따라가기 지수: 이 간격의 각도 변화끼리 상관

const hyp = Math.hypot;
export function poseRows(visit) {
  return (visit.pose || []).filter((p) => Array.isArray(p) && p.length >= 9 && p[1] !== null && p[2] !== null)
    .map(([t, x, y, z, gx, gy, cx, cy, peek]) => ({ t, x, y, z, gx, gy, cx, cy, peek }));
}
// 튐·끊김에서 구간 나누기
export function segments(rows) {
  const out = [];
  let cur = [];
  for (const r of rows) {
    const p = cur[cur.length - 1];
    if (p && (r.t - p.t > GAP_S || hyp(r.x - p.x, r.y - p.y, r.z - p.z) > JUMP_CM * Math.max(1, (r.t - p.t) / 0.5))) { out.push(cur); cur = []; }
    cur.push(r);
  }
  if (cur.length) out.push(cur);
  return out;
}
const med3 = (a, b, c) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
// 3점 이동 중앙값 (x, y, z)
export function smooth(seg) {
  return seg.map((r, i) => {
    if (i === 0 || i === seg.length - 1) return { ...r };
    const a = seg[i - 1], c = seg[i + 1];
    return { ...r, x: med3(a.x, r.x, c.x), y: med3(a.y, r.y, c.y), z: med3(a.z, r.z, c.z) };
  });
}
// 머문 자리: 첫 점에서 STAY_R 안에 머무는 동안 늘리고, STAY_MIN_S 넘으면 1회
export function stays(seg) {
  const out = [];
  let i = 0;
  while (i < seg.length) {
    let j = i;
    while (j + 1 < seg.length && hyp(seg[j + 1].x - seg[i].x, seg[j + 1].y - seg[i].y) <= STAY_R_CM) j++;
    const dur = seg[j].t - seg[i].t;
    if (dur >= STAY_MIN_S) {
      const pts = seg.slice(i, j + 1);
      out.push({ t0: seg[i].t, dur, x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
      i = j + 1;
    } else i++;
  }
  return out;
}
const unwrap = (angles) => {
  const out = [];
  let off = 0;
  for (let i = 0; i < angles.length; i++) {
    if (i) { const d = angles[i] - angles[i - 1]; if (d > Math.PI) off -= 2 * Math.PI; else if (d < -Math.PI) off += 2 * Math.PI; }
    out.push(angles[i] + off);
  }
  return out;
};
function pearson(a, b) {
  const n = a.length;
  if (n < 3) return null;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 1e-9 && sbb > 1e-9 ? sab / Math.sqrt(saa * sbb) : null;
}
const round = (v, d = 1) => (v === null || v === undefined || !isFinite(v) ? '' : Math.round(v * 10 ** d) / 10 ** d);

// 관람 한 번의 동선 지표. center: 디오라마 가운데 [x, y] (각도 계산 기준)
export function poseMetrics(visit, center = [0, 0]) {
  const rows = poseRows(visit);
  const segs = segments(rows).map(smooth);
  const all = segs.flat();
  const m = { pose_n: rows.length, pose_s: rows.length * 0.5, segments: segs.length };
  if (!all.length) return m;
  let path = 0, angleSpan = 0;
  const st = [];
  const tabDA = [], carDA = [];
  for (const seg of segs) {
    for (let i = 1; i < seg.length; i++) { const d = hyp(seg[i].x - seg[i - 1].x, seg[i].y - seg[i - 1].y); if (d > STEP_MIN_CM) path += d; }
    st.push(...stays(seg));
    const ta = unwrap(seg.map((r) => Math.atan2(r.y - center[1], r.x - center[0])));
    if (ta.length) angleSpan = Math.max(angleSpan, Math.max(...ta) - Math.min(...ta));
    // 따라가기: FOLLOW_WIN_S 간격의 태블릿 각도 변화 vs 차 각도 변화
    const ca = unwrap(seg.map((r) => Math.atan2(r.cy - center[1], r.cx - center[0])));
    const k = Math.round(FOLLOW_WIN_S / 0.5);
    for (let i = k; i < seg.length; i += k) { tabDA.push(ta[i] - ta[i - k]); carDA.push(ca[i] - ca[i - k]); }
  }
  const zs = all.map((r) => r.z);
  const zMean = zs.reduce((s, v) => s + v, 0) / zs.length;
  const carDist = all.map((r) => hyp(r.x - r.cx, r.y - r.cy, r.z));
  const gazeOk = all.filter((r) => r.gx !== null && r.gy !== null);
  return {
    ...m,
    path_cm: round(path, 0),
    stay_n: st.length,
    stay_s: round(st.reduce((s, x) => s + x.dur, 0)),
    stay_max_s: round(st.length ? Math.max(...st.map((x) => x.dur)) : 0),
    angle_deg: round(Math.min(360, (angleSpan * 180) / Math.PI), 0),
    z_mean_cm: round(zMean),
    z_sd_cm: round(Math.sqrt(zs.reduce((s, v) => s + (v - zMean) ** 2, 0) / zs.length)),
    car_dist_mean_cm: round(carDist.reduce((s, v) => s + v, 0) / carDist.length),
    near_frac: round(carDist.filter((d) => d < NEAR_CM).length / carDist.length, 3),
    gaze_car_frac: gazeOk.length ? round(gazeOk.filter((r) => hyp(r.gx - r.cx, r.gy - r.cy) < GAZE_CAR_CM).length / gazeOk.length, 3) : '',
    follow_r: round(pearson(tabDA, carDA), 3),
    stays: st, // CSV에는 안 넣음 (stays.csv로 따로)
  };
}

// 경로의 가운데 (diorama.json path 점들의 평균). 없으면 동선 전체 평균
export function dioramaCenter(diorama, visits = []) {
  const P = diorama && Array.isArray(diorama.path) && diorama.path.length ? diorama.path : visits.flatMap((v) => poseRows(v).map((r) => [r.x, r.y]));
  if (!P.length) return [0, 0];
  return [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
}
