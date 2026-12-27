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
//   (visits.csv·cars.csv의 staff 칸: 직원 기록이면 1. 태블릿 '직원 시험'을 켠 동안 + out 폴더의 staff.txt에 적은 번호)
//   home.csv · show.csv · cars.csv, images/<차id>-ext.jpg·-int.jpg·-name.png (보관한 차만), raw/*.jsonl (받은 그대로), diorama.json
// 열 설명: README '연구용 기록'. 그림은 python3 tools/research-plots.py <out>
// 이 폴더에는 아이 그림이 들어 있으니 연구 계획(IRB)에 적은 곳에만 두기. 저장소에 올리지 않기(.gitignore)
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, mergeLines, parseStaff } from '../src/research-table.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const BASE = (arg('--url', 'https://mobility-ar.vercel.app')).replace(/\/$/, '');
const OUT = arg('--out', 'research-data');
const TOKEN = process.env.RESEARCH_TOKEN || '';
const NO_IMAGES = process.argv.includes('--no-images');
const H = { Authorization: `Bearer ${TOKEN}` };

// 한 번에 받는 줄 수: Vercel 응답은 4.5MB까지라 동선이 든 관람 기록(한 줄 약 15KB)은 조금씩 (research.html도 같은 값)
export const PAGE = { visit: 150, home: 1000, show: 1000, cars: 1000 };
async function getAll(what) {
  const items = [];
  for (let start = 0; ; start += PAGE[what]) {
    const r = await fetch(`${BASE}/api/show?a=rlist&what=${what}&start=${start}&n=${PAGE[what]}`, { headers: H });
    if (r.status === 403) throw new Error('열쇠가 맞지 않아요 (RESEARCH_TOKEN)');
    if (r.status === 429) throw new Error('암호를 여러 번 틀려 한 시간 동안 잠겼어요');
    if (!r.ok) throw new Error(`${what} 받기 실패: HTTP ${r.status}`);
    const j = await r.json();
    items.push(...j.items);
    if (start + PAGE[what] >= j.total) return items;
  }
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
    const { lines, added } = mergeLines(old, list);
    merged[n] = lines.map((l) => JSON.parse(l));
    writeFileSync(f, lines.join('\n') + '\n');
    console.log(`  ${n}: 새로 ${added}줄, 모두 ${merged[n].length}줄`);
  }
  // 전시 설정(마커 지도·경로·건물): 그림 바탕과 각도 기준
  let diorama = null;
  try { const r = await fetch(`${BASE}/diorama.json`); if (r.ok) diorama = await r.json(); } catch (e) { /* 없으면 동선 평균 */ }
  if (!diorama && existsSync(new URL('../../diorama.json', import.meta.url))) diorama = JSON.parse(readFileSync(new URL('../../diorama.json', import.meta.url), 'utf8'));
  if (diorama) writeFileSync(join(OUT, 'diorama.json'), JSON.stringify(diorama, null, 1));
  const cArg = arg('--center', null);
  const staffFile = join(OUT, 'staff.txt'); // 직원 기록 목록 (README '연구용 기록'): visits.csv·cars.csv의 staff 칸
  const staffList = existsSync(staffFile) ? parseStaff(readFileSync(staffFile, 'utf8')) : [];
  const { files, center, counts } = buildTables(merged, diorama, cArg ? cArg.split(',').map(Number) : null, staffList);
  console.log(`각도 기준점 (${center.map((x) => Math.round(x)).join(', ')}) cm`);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(OUT, name), text);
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
  console.log(`관람 ${counts.visits}번 (동선 ${counts.pose}점), 집에서 보기 ${counts.home}번, 퍼레이드 ${counts.show}번, 보관한 차 ${counts.cars}대` + (counts.staffVisits || counts.staffCars ? ` · 그중 직원 기록 관람 ${counts.staffVisits}번, 차 ${counts.staffCars}대 (staff 칸 1)` : ''));
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message || e); process.exit(1); });
