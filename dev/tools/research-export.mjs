// 연구용 기록 내려받기: 서버의 관람 기록·보관한 도안을 받아 분석용 CSV와 사진으로 저장
//   RESEARCH_TOKEN=<Vercel에 넣은 열쇠> node tools/research-export.mjs [--prune] [--url https://mobility-ar.vercel.app] [--out research-data] [--center x,y] [--no-images]
//   받은 것은 out 폴더의 raw/*.jsonl 뒤에 덧붙이고(같은 줄은 한 번만), CSV는 지금까지 모은 전체로 다시 만든다.
//   --prune: 다 저장한 뒤 받은 만큼 서버에서 비움 (무료 저장소 250MB를 퍼레이드와 나눠 쓰므로 정기적으로. README '연구용 기록')
//   --center: 둘러본 각도·따라가기 지수의 기준점(도로 cm). 없으면 diorama.json 경로의 가운데
// 보관한 차 지우기 (보호자 요청·보관 기간 끝): --delete <차id>[,<차id>…] (보관 번호나 QR 차 번호)  또는  --delete-all (관람 기록은 이름이 없어 그대로 둠)
// 결과 (out 폴더):
//   visits.csv  관람 한 번 = 한 줄 (단계별 시각, 횟수, 동선 지표, 집에서 다시 본 횟수)
//   pose.csv    동선 한 점 = 한 줄 (sid, t, x, y, z, gx, gy, car_x, car_y, peek, seg: 구간 번호)
//   stays.csv   머문 자리 (sid, t0, dur, x, y)
//   events.csv  사건 하나 = 한 줄 (sid, name, t, data)
//   home.csv · show.csv · cars.csv, images/<차id>-ext.jpg·-int.jpg·-name.png (보관한 차만), raw/*.jsonl (받은 그대로), diorama.json
// 열 설명: README '연구용 기록'. 그림은 python3 tools/research-plots.py <out>
// 이 폴더에는 아이 그림이 들어 있으니 연구 계획(IRB)에 적은 곳에만 두기. 저장소에 올리지 않기(.gitignore)
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { poseMetrics, poseRows, segments, dioramaCenter } from './research-metrics.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const BASE = (arg('--url', 'https://mobility-ar.vercel.app')).replace(/\/$/, '');
const OUT = arg('--out', 'research-data');
const TOKEN = process.env.RESEARCH_TOKEN || '';
const NO_IMAGES = process.argv.includes('--no-images');
const H = { Authorization: `Bearer ${TOKEN}` };

async function getAll(what) {
  const items = [];
  for (let start = 0; ; start += 1000) {
    const r = await fetch(`${BASE}/api/show?a=rlist&what=${what}&start=${start}&n=1000`, { headers: H });
    if (r.status === 403) throw new Error('열쇠가 맞지 않아요 (RESEARCH_TOKEN)');
    if (!r.ok) throw new Error(`${what} 받기 실패: HTTP ${r.status}`);
    const j = await r.json();
    items.push(...j.items);
    if (start + 1000 >= j.total) return items;
  }
}
const kst = (ms) => (ms ? new Date(ms + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 19) : '');
function csv(rows, cols) {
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

async function del() {
  const all = process.argv.includes('--delete-all');
  const body = all ? { all: true } : { ids: arg('--delete', '').split(',').map((x) => x.trim()).filter(Boolean) };
  const r = await fetch(`${BASE}/api/show?a=rdel`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 403 ? '열쇠가 맞지 않아요 (RESEARCH_TOKEN)' : `지우기 실패: ${j.error || r.status}`);
  // 내 컴퓨터에 받아 둔 것도 지움 (도안 사진, raw/cars.jsonl의 그 차 줄). 다음 내려받기 때 CSV에서도 빠짐
  const f = join(OUT, 'raw', 'cars.jsonl');
  const gone = new Set(all ? [] : [...body.ids, ...(j.ids || [])]); // 보관 번호들 (QR 번호로 불렀으면 아래에서 찾아 더함)
  let local = 0;
  if (existsSync(f)) {
    const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const hit = (c) => all || gone.has(c.id) || (c.car && body.ids.includes(c.car));
    for (const l of lines) { const c = JSON.parse(l); if (hit(c)) gone.add(c.id); }
    const keep = lines.filter((l) => !hit(JSON.parse(l)));
    local = new Set(lines.filter((l) => !keep.includes(l)).map((l) => JSON.parse(l).id)).size;
    writeFileSync(f, keep.join('\n') + (keep.length ? '\n' : ''));
  }
  for (const id of gone) for (const k of ['ext-jpg', 'int-jpg', 'name-png']) { const p = join(OUT, 'images', `${id}-${k.replace('-', '.')}`); if (existsSync(p)) rmSync(p); }
  if (all && existsSync(join(OUT, 'images'))) rmSync(join(OUT, 'images'), { recursive: true, force: true });
  console.log(`보관한 차를 지웠어요: 서버 ${j.n}대, ${OUT}에서 ${local}대 (cars.csv는 다음 내려받기 때 다시 만들어짐)`);
}

async function main() {
  if (!TOKEN) throw new Error('RESEARCH_TOKEN 환경 변수에 연구용 열쇠를 넣어 주세요');
  if (process.argv.includes('--delete') || process.argv.includes('--delete-all')) return del();
  mkdirSync(join(OUT, 'raw'), { recursive: true });
  console.log(`${BASE} 에서 받는 중 → ${OUT}`);
  const st = await (await fetch(`${BASE}/api/show?a=rstat`, { headers: H })).json().catch(() => null);
  if (st && st.max) console.log(`서버에 쌓인 양: 보관한 차 ${st.cars}/${st.max.cars}대, 관람 기록 ${st.logs.visit}/${st.max.visit}줄, 집에서 보기 ${st.logs.home}줄, 퍼레이드 ${st.logs.show}줄${st.on ? '' : ' (연구 기록 꺼져 있음)'}`);
  const fresh = { visit: await getAll('visit'), home: await getAll('home'), show: await getAll('show'), cars: await getAll('cars') };
  // 이미 모아 둔 것 + 새로 받은 것 (같은 줄은 한 번만). 서버를 비워도(--prune) 여기에는 계속 남음
  const merged = {};
  for (const [n, list] of Object.entries(fresh)) {
    const f = join(OUT, 'raw', `${n}.jsonl`);
    const old = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
    const seen = new Set(old);
    const add = list.map((x) => JSON.stringify(x)).filter((l) => !seen.has(l) && seen.add(l));
    merged[n] = [...old, ...add].map((l) => JSON.parse(l));
    writeFileSync(f, [...old, ...add].join('\n') + '\n');
    console.log(`  ${n}: 새로 ${add.length}줄, 모두 ${merged[n].length}줄`);
  }
  const { visit: visits, home: homeParts, show } = merged;
  // 보관한 차: 자랑하기를 하면 같은 id 줄에 퍼레이드 번호(car)가 덧붙어 다시 옴 → id마다 마지막 줄만
  const cars = [...new Map(merged.cars.map((c) => [c.id, c])).values()];
  // 집에서 보기: 다른 앱에 다녀오면 같은 hid로 여러 번 옴 → hid마다 마지막 part만 (hid 없는 줄은 그대로)
  const lastPart = new Map();
  for (const h of homeParts) { const k = h.hid || Symbol(); const p = lastPart.get(k); if (!p || (h.part || 0) >= (p.part || 0)) lastPart.set(k, h); }
  const home = [...lastPart.values()];
  // 전시 설정(마커 지도·경로·건물): 그림 바탕과 각도 기준
  let diorama = null;
  try { const r = await fetch(`${BASE}/diorama.json`); if (r.ok) diorama = await r.json(); } catch (e) { /* 없으면 동선 평균 */ }
  if (!diorama && existsSync(new URL('../../diorama.json', import.meta.url))) diorama = JSON.parse(readFileSync(new URL('../../diorama.json', import.meta.url), 'utf8'));
  if (diorama) writeFileSync(join(OUT, 'diorama.json'), JSON.stringify(diorama, null, 1));
  const cArg = arg('--center', null);
  const center = cArg ? cArg.split(',').map(Number) : dioramaCenter(diorama, visits);
  console.log(`각도 기준점 (${center.map((x) => Math.round(x)).join(', ')}) cm`);
  const homeBy = new Map();
  for (const h of home) if (h.car) { if (!homeBy.has(h.car)) homeBy.set(h.car, []); homeBy.get(h.car).push(h); }
  const showBy = new Map();
  for (const s of show) if (s.car) showBy.set(s.car, (showBy.get(s.car) || 0) + 1);

  const rows = [], stayRows = [], poseOut = [], evOut = [];
  for (const v of visits) {
    const { row, stays } = visitRow(v, center, homeBy, showBy);
    rows.push(row); stayRows.push(...stays);
    segments(poseRows(v)).forEach((seg, si) => { for (const p of seg) poseOut.push({ sid: v.sid, t: p.t, x: p.x, y: p.y, z: p.z, gx: p.gx, gy: p.gy, car_x: p.cx, car_y: p.cy, peek: p.peek, seg: si }); });
    for (const e of v.ev || []) evOut.push({ sid: v.sid, name: e[0], t: e[1], data: e[2] ?? '' });
  }
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  writeFileSync(join(OUT, 'visits.csv'), csv(rows, cols));
  writeFileSync(join(OUT, 'pose.csv'), csv(poseOut, ['sid', 't', 'x', 'y', 'z', 'gx', 'gy', 'car_x', 'car_y', 'peek', 'seg']));
  writeFileSync(join(OUT, 'stays.csv'), csv(stayRows.map((s) => ({ ...s, dur: Math.round(s.dur * 10) / 10, x: Math.round(s.x), y: Math.round(s.y) })), ['sid', 't0', 'dur', 'x', 'y']));
  writeFileSync(join(OUT, 'events.csv'), csv(evOut, ['sid', 'name', 't', 'data']));
  writeFileSync(join(OUT, 'home.csv'), csv(home.map((h) => ({ ...h, time_kst: kst(h.ts), save: (h.n || {}).save || 0, inside: (h.n || {}).inside || 0, rotate: (h.n || {}).rotate || 0 })), ['hid', 'car', 'time_kst', 'days', 'dur', 'part', 'gone', 'rotate', 'inside', 'save']));
  writeFileSync(join(OUT, 'show.csv'), csv(show.map((s) => ({ ...s, time_kst: kst(s.ts) })), ['time_kst', 'ev', 'car']));
  writeFileSync(join(OUT, 'cars.csv'), csv(cars.map((c) => ({ ...c, made_kst: kst(c.t) })), ['id', 'sid', 'car', 'vehicle', 'made_kst', 'ext', 'int', 'name']));
  const savedCars = []; // 사진을 모두 저장한 차 (--prune은 이 차들만 서버에서 지움)
  if (!NO_IMAGES && fresh.cars.length) {
    mkdirSync(join(OUT, 'images'), { recursive: true });
    for (const c of fresh.cars) {
      let all = true;
      for (const k of ['ext', 'int', 'name']) {
        if (!c[k]) continue;
        const f = join(OUT, 'images', `${c.id}-${k}.${k === 'name' ? 'png' : 'jpg'}`);
        if (existsSync(f)) continue;
        const r = await fetch(`${BASE}/api/show?a=rimg&id=${c.id}&k=${k}`, { headers: H });
        if (r.ok) writeFileSync(f, Buffer.from(await r.arrayBuffer())); else all = false;
      }
      if (all) savedCars.push(c.id);
    }
  }
  if (process.argv.includes('--prune')) {
    const body = { logs: { visit: fresh.visit.length, home: fresh.home.length, show: fresh.show.length }, cars: savedCars };
    const r = await fetch(`${BASE}/api/show?a=rprune`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`서버 비우기 실패: HTTP ${r.status} (받은 것은 ${OUT}에 저장됨)`);
    console.log(`서버에서 비움: 관람 ${body.logs.visit}줄, 집에서 보기 ${body.logs.home}줄, 퍼레이드 ${body.logs.show}줄, 보관한 차 ${savedCars.length}대${NO_IMAGES ? ' (--no-images라 차는 안 지움)' : ''}`);
  }
  console.log(`관람 ${visits.length}번 (동선 ${poseOut.length}점), 집에서 보기 ${home.length}번, 퍼레이드 ${show.length}번, 보관한 차 ${cars.length}대`);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message || e); process.exit(1); });
