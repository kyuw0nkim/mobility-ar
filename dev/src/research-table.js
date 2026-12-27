// 연구용 기록 → 분석용 CSV (내려받기 명령 tools/research-export.mjs와 브라우저 내려받기 화면 research.html이 같이 씀)
// 여기는 node:fs 같은 것을 쓰지 않음 (브라우저에서도 돌아야 함)
import { poseMetrics, poseRows, segments, dioramaCenter } from '../tools/research-metrics.mjs';

export const RAW_KINDS = ['visit', 'home', 'show', 'cars'];
export const kst = (ms) => (ms ? new Date(ms + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 19) : '');
export function csv(rows, cols) {
  const cell = (v) => {
    if (v === undefined || v === null) return '';
    const s = Array.isArray(v) ? v.join('|') : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n'; // 엑셀이 한글을 읽게 BOM
}

// 관람 기록에서 단계별 처음 시각
const FIRST = ['scanOpen', 'page', 'preview', 'go', 'rotateAsk', 'ar', 'aligned', 'car', 'introOk', 'arEnd', 'brag', 'send', 'sent'];
export function visitRow(v, center, homeBy, showBy) {
  const ev = v.ev || [];
  const first = (n) => { const e = ev.find((x) => x[0] === n); return e ? e[1] : ''; };
  const pages = ev.filter((e) => e[0] === 'page');
  const end = ev.filter((e) => e[0] === 'end').pop();
  const pm = poseMetrics(v, center);
  const home = (v.car && homeBy.get(v.car)) || [];
  const row = {
    sid: v.sid, start_kst: kst(v.at), dev: v.dev, how: v.how, lite: v.lite, lang: v.lang || 'ko', own: v.own, vehicle: v.vehicle, pages: v.pages,
    dur_s: v.dur, end_reason: end ? end[2] : '',
    ...Object.fromEntries(FIRST.map((n) => [`t_${n}`, first(n)])),
    t_page2: pages[1] ? pages[1][1] : '',
    scan_s: first('preview') !== '' && first('scanOpen') !== '' ? Math.round((first('preview') - first('scanOpen')) * 10) / 10 : '',
    ar_s: first('arEnd') !== '' && first('ar') !== '' ? Math.round((first('arEnd') - first('ar')) * 10) / 10 : '',
    to_align_s: first('aligned') !== '' && first('ar') !== '' ? Math.round((first('aligned') - first('ar')) * 10) / 10 : '',
    default_car: ev.some((e) => e[0] === 'default') ? 1 : 0, one_page: ev.some((e) => e[0] === 'onePage') ? 1 : 0,
    rescan: ev.filter((e) => e[0] === 'rescan').length, switch: ev.filter((e) => e[0] === 'switch').length,
    cam_fail: ev.some((e) => e[0] === 'camFail') ? 1 : 0, ar_fail: ev.filter((e) => e[0] === 'arFail').length,
    rotate: (ev.find((e) => e[0] === 'rotateGo' || e[0] === 'rotateStay') || [''])[0],
    ...Object.fromEntries(['peek', 'stop', 'realign', 'previewInside', 'shotBtn', 'sendFail'].map((k) => [`n_${k}`, (v.n || {})[k] || 0])),
    peek_s: (v.sec || {}).peek || 0,
    car: v.car || '',
    home_opens: home.length,
    home_first_days: home.length ? Math.min(...home.map((h) => h.days ?? Infinity).filter(isFinite)) : '',
    home_last_days: home.length ? Math.max(...home.map((h) => h.days ?? -1)) : '',
    home_after_day1: home.filter((h) => (h.days ?? 0) >= 1).length,
    home_save: home.reduce((s, h) => s + ((h.n || {}).save || 0), 0),
    home_inside: home.reduce((s, h) => s + ((h.n || {}).inside || 0), 0),
    show_picks: (v.car && (showBy.get(v.car) || 0)) || 0,
  };
  for (const [k, val] of Object.entries(pm)) if (k !== 'stays') row[k] = val;
  return { row, stays: (pm.stays || []).map((s) => ({ sid: v.sid, ...s })) };
}


// 이미 모아 둔 줄(JSON 글) + 새로 받은 것 → 겹치는 줄은 한 번만. { lines: 합친 줄들, added: 새로 더한 줄 수 }
export function mergeLines(oldLines, fresh) {
  const seen = new Set(oldLines);
  const add = fresh.map((x) => JSON.stringify(x)).filter((l) => !seen.has(l) && seen.add(l));
  return { lines: [...oldLines, ...add], added: add.length };
}

// 직원 기록 목록 staff.txt: 한 줄에 번호 하나 (보관 번호·QR 차 번호·관람 sid 아무거나), # 뒤는 메모
// (research.html의 '직원 기록 표시'나 손으로 적음. ZIP·research-data/ 폴더 맨 위에 둠)
export function parseStaff(text) {
  return [...new Set(String(text || '').split('\n').map((l) => l.replace(/#.*/, '').trim().split(/[\s,]+/)[0]).filter((x) => /^[a-z0-9]{6,20}$/.test(x)))];
}
// 직원 기록인 관람 sid·보관 차 id: 태블릿에서 '직원 시험'을 켠 동안 남은 것(staff: true) + 목록에 적은 번호.
// 차 번호를 적으면 그 차를 찍은 관람도, 관람 sid를 적으면 그 관람에서 찍은 차도 직원 기록
export function staffSets(visits, cars, list = []) {
  const ids = new Set(list), sids = new Set(), carIds = new Set();
  for (const v of visits) if (v.staff === true || ids.has(v.sid) || (v.car && ids.has(v.car))) sids.add(v.sid);
  for (const c of cars) if (c.staff === true || ids.has(c.id) || (c.car && ids.has(c.car)) || (c.sid && ids.has(c.sid))) { carIds.add(c.id); if (c.sid) sids.add(c.sid); }
  for (const c of cars) if (c.sid && sids.has(c.sid)) carIds.add(c.id);
  return { sids, carIds };
}

// 관람: 화면이 꺼질 때 중간 저장한 줄(end 'hidden')과 끝난 뒤 보낸 줄이 같은 sid로 옴 → sid마다 part가 가장 큰 줄만
// (part가 같으면 나중에 받은 줄. part 없는 예전 줄은 sid마다 한 줄뿐이라 그대로)
export function lastVisits(lines) {
  const by = new Map();
  for (const v of lines) {
    const k = v.sid || Symbol();
    const p = by.get(k);
    if (!p || (v.part || 0) > (p.part || 0) || ((v.part || 0) === (p.part || 0) && (v.ts || 0) >= (p.ts || 0))) by.set(k, v);
  }
  return [...by.values()];
}

// 합친 원자료(merged: { visit, home, show, cars } 객체 배열) → { 'visits.csv': 글, … }
export function buildTables(merged, diorama, centerArg, staffList = []) {
  const { home: homeParts, show } = merged;
  const visits = lastVisits(merged.visit);
  // 보관한 차: 자랑하기를 하면 같은 id 줄에 퍼레이드 번호(car)가 덧붙어 다시 옴 → id마다 마지막 줄만
  const cars = [...new Map(merged.cars.map((c) => [c.id, c])).values()];
  // 집에서 보기: 다른 앱에 다녀오면 같은 hid로 여러 번 옴 → hid마다 마지막 part만 (hid 없는 줄은 그대로)
  const lastPart = new Map();
  for (const h of homeParts) { const k = h.hid || Symbol(); const p = lastPart.get(k); if (!p || (h.part || 0) >= (p.part || 0)) lastPart.set(k, h); }
  const home = [...lastPart.values()];
  const center = centerArg || dioramaCenter(diorama, visits);
  const staff = staffSets(visits, cars, staffList);
  const files = {};
  const homeBy = new Map();
  for (const h of home) if (h.car) { if (!homeBy.has(h.car)) homeBy.set(h.car, []); homeBy.get(h.car).push(h); }
  const showBy = new Map();
  for (const s of show) if (s.car) showBy.set(s.car, (showBy.get(s.car) || 0) + 1);

  const rows = [], stayRows = [], poseOut = [], evOut = [];
  for (const v of visits) {
    const { row, stays } = visitRow(v, center, homeBy, showBy);
    row.staff = staff.sids.has(v.sid) ? 1 : 0;
    rows.push(row); stayRows.push(...stays);
    segments(poseRows(v)).forEach((seg, si) => { for (const p of seg) poseOut.push({ sid: v.sid, t: p.t, x: p.x, y: p.y, z: p.z, gx: p.gx, gy: p.gy, car_x: p.cx, car_y: p.cy, peek: p.peek, seg: si }); });
    for (const e of v.ev || []) evOut.push({ sid: v.sid, name: e[0], t: e[1], data: e[2] ?? '' });
  }
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  files['visits.csv'] = csv(rows, cols);
  files['pose.csv'] = csv(poseOut, ['sid', 't', 'x', 'y', 'z', 'gx', 'gy', 'car_x', 'car_y', 'peek', 'seg']);
  files['stays.csv'] = csv(stayRows.map((s) => ({ ...s, dur: Math.round(s.dur * 10) / 10, x: Math.round(s.x), y: Math.round(s.y) })), ['sid', 't0', 'dur', 'x', 'y']);
  files['events.csv'] = csv(evOut, ['sid', 'name', 't', 'data']);
  files['home.csv'] = csv(home.map((h) => ({ ...h, time_kst: kst(h.ts), save: (h.n || {}).save || 0, inside: (h.n || {}).inside || 0, rotate: (h.n || {}).rotate || 0 })), ['hid', 'car', 'time_kst', 'days', 'dur', 'part', 'gone', 'rotate', 'inside', 'save']);
  files['show.csv'] = csv(show.map((s) => ({ ...s, time_kst: kst(s.ts) })), ['time_kst', 'ev', 'car']);
  files['cars.csv'] = csv(cars.map((c) => ({ ...c, made_kst: kst(c.t), staff: staff.carIds.has(c.id) ? 1 : 0 })), ['id', 'sid', 'car', 'vehicle', 'made_kst', 'ext', 'int', 'name', 'staff']);
  return { files, center, counts: { staffVisits: staff.sids.size, staffCars: staff.carIds.size, visits: visits.length, pose: poseOut.length, home: home.length, show: show.length, cars: cars.length } };
}
