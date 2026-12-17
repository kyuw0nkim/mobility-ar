// 연구용 기록 내려받기 시험: 시험 서버(--research)에 가짜 관람 기록을 넣고 tools/research-export.mjs로 받아 지표를 확인
//  - 관람 A: 한 자리에서 10초 → 디오라마 둘레를 반 바퀴 걸음(반지름 80cm, 20초) → 위치 다시 맞추기로 튐, 내 차·집에서 두 번
//  - 관람 B: 기본 차, 동선 없음
// (python3와 matplotlib이 있으면 tools/research-plots.py 그림도 만들어 봄)
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poseMetrics } from '../tools/research-metrics.mjs';

let fail = false;
const check = (ok, msg) => { console.log(ok ? '  ok ' : '  틀림', msg); if (!ok) fail = true; };
const PORT = 8771, BASE = `http://localhost:${PORT}`, TOKEN = 'test-research-token-0123';
const srv = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(PORT), '--research'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const post = (a, body) => fetch(`${BASE}/api/show?a=${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

// 가짜 동선: 0.5초마다 [t, x, y, z, gx, gy, carX, carY, peek]. 차는 반지름 60cm 원을 10초에 한 바퀴
const car = (t) => [60 * Math.cos(t * Math.PI / 5), 60 * Math.sin(t * Math.PI / 5)];
const pose = [];
for (let t = 20; t < 30; t += 0.5) { const c = car(t); pose.push([t, 0 + (t % 1 ? 1 : -1), -110, 45, c[0], c[1], ...c, 0]); } // 한 자리 (±1cm 흔들림)
for (let t = 30; t <= 50; t += 0.5) { const a = -Math.PI / 2 + ((t - 30) / 20) * Math.PI; const c = car(t); pose.push([t, 110 * Math.cos(a), 110 * Math.sin(a), 40, c[0], c[1], ...c, t > 45 ? 80 : 0]); } // 반 바퀴
pose.push([50.5, 400, 400, 40, null, null, 0, 0, 0]); // 위치 다시 맞추기로 튐 → 새 구간
const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/' + 'A'.repeat(200);
try {
  const added = await post('add', { vehicle: 'taxi', ext: JPG, int: JPG, sid: 'visitaaaa1', dev: 'tabX' });
  check(added.archived === true, '올라온 차 → 보관함');
  await post('log', { k: 'visit', sid: 'visitaaaa1', dev: 'tabX', at: Date.UTC(2026, 11, 20, 3, 0), how: 'scan', own: true, vehicle: 'taxi', pages: ['ext', 'int'], dur: 70,
    ev: [['scanOpen', 0.2], ['page', 8, 'taxi-ext'], ['page', 15, 'taxi-int'], ['preview', 16, 1], ['go', 18], ['ar', 19, 'landscape'], ['aligned', 20], ['car', 20.1], ['arEnd', 52], ['brag', 52], ['send', 55, 1], ['sent', 56], ['end', 70, 'done']],
    n: { peek: 1, stop: 2, previewInside: 3 }, sec: { peek: 5 }, pose, car: added.id });
  await post('log', { k: 'visit', sid: 'visitbbbb2', dev: 'tabY', at: Date.UTC(2026, 11, 20, 3, 5), how: 'scan', own: false, vehicle: 'taxi', pages: [], dur: 30,
    ev: [['scanOpen', 0.2], ['default', 3], ['preview', 4, 0], ['go', 5], ['ar', 6, 'landscape'], ['arEnd', 29], ['end', 30, 'defaultCar']], n: {}, sec: {}, pose: [] });
  await post('log', { k: 'home', car: added.id, at: Date.now(), days: 0.2, dur: 40, n: { inside: 1, save: 1, rotate: 3 } });
  await post('log', { k: 'home', hid: 'home2aaaaa', part: 0, car: added.id, at: Date.now(), days: 3.5, dur: 20, n: { rotate: 1 } });
  await post('log', { k: 'home', hid: 'home2aaaaa', part: 1, car: added.id, at: Date.now(), days: 3.5, dur: 35, n: { rotate: 2 } }); // 다른 앱에 다녀온 뒤 (같은 페이지)
  await post('log', { k: 'show', ev: 'pick', car: added.id });

  const out = join(tmpdir(), `research-test-${process.pid}`);
  const exp = (...extra) => spawnSync('node', [new URL('../tools/research-export.mjs', import.meta.url).pathname, '--url', BASE, '--out', out, '--center', '0,0', ...extra], { env: { ...process.env, RESEARCH_TOKEN: TOKEN }, encoding: 'utf8' });
  const r = exp('--prune');
  check(r.status === 0 && /서버에서 비움: 관람 2줄, 집에서 보기 3줄, 퍼레이드 1줄, 보관한 차 1대/.test(r.stdout), `내려받기 + 서버 비우기\n${r.stdout.trim()} ${r.stderr.trim()}`);
  const stat = await (await fetch(`${BASE}/api/show?a=rstat`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
  check(stat.cars === 0 && stat.logs.visit === 0 && stat.logs.home === 0, '비운 뒤 서버에 남은 것 없음');
  // 다음 주: 새 관람 하나 → 다시 받으면 내 폴더에는 지난번 것 + 새 것
  await post('log', { k: 'visit', sid: 'visitcccc3', dev: 'tabX', at: Date.now(), how: 'scan', own: false, dur: 12, ev: [['end', 12, 'back']], n: {}, sec: {}, pose: [] });
  const r2 = exp('--prune');
  check(r2.status === 0 && /visit: 새로 1줄, 모두 3줄/.test(r2.stdout), '두 번째 내려받기: 새로 1줄, 모두 3줄 (지난번 것은 내 폴더에 남아 있음)');
  const r3 = exp();
  check(r3.status === 0 && /visit: 새로 0줄, 모두 3줄/.test(r3.stdout), '같은 것을 또 받아도 겹치지 않음');
  // 찍기만 한 차(keep) → 내려받음 → 그 뒤에 자랑하기(rid로 이음) → 다시 받으면 cars.csv에 한 줄, 퍼레이드 번호(car)가 붙음
  const kp = await post('keep', { vehicle: 'pbv', ext: JPG, sid: 'visitcccc3', dev: 'tabX' });
  exp();
  const kb = await post('add', { vehicle: 'pbv', ext: JPG, sid: 'visitcccc3', rid: kp.rid, dev: 'tabZ' });
  const r4 = exp();
  const kRows = readFileSync(join(out, 'cars.csv'), 'utf8').split('\n').filter((l) => l.startsWith(kp.rid));
  check(r4.status === 0 && kp.rid && kb.archived && kRows.length === 1 && kRows[0].includes(kb.id) && existsSync(join(out, 'images', `${kp.rid}-ext.jpg`)), `찍기만 한 차도 보관, 자랑하기하면 같은 줄에 퍼레이드 번호 (${kRows[0]})`);
  const bad = spawnSync('node', [new URL('../tools/research-export.mjs', import.meta.url).pathname, '--url', BASE, '--out', out + '-x'], { env: { ...process.env, RESEARCH_TOKEN: 'wrong-token-wrong-token' }, encoding: 'utf8' });
  check(bad.status !== 0 && /열쇠/.test(bad.stderr), '틀린 열쇠 → 실패');
  const rd = (f) => readFileSync(join(out, f), 'utf8').replace(/^\ufeff/, '').trim().split('\n');
  const parse = (f) => { const [h, ...rows] = rd(f); const cols = h.split(','); return rows.map((l) => Object.fromEntries(l.split(',').map((v, i) => [cols[i], v]))); };
  const visits = parse('visits.csv');
  const A = visits.find((v) => v.sid === 'visitaaaa1'), B = visits.find((v) => v.sid === 'visitbbbb2');
  check(visits.length === 3 && A && B, '관람 3줄 (두 번 나눠 받은 것을 합침)');
  check(A.scan_s === '15.8' && A.ar_s === '33' && A.to_align_s === '1' && A.t_page2 === '15', `단계별 시간 (스캔 ${A.scan_s}초, AR ${A.ar_s}초, 위치 맞춤까지 ${A.to_align_s}초)`);
  check(A.home_opens === '2' && A.home_after_day1 === '1' && A.home_save === '1' && A.show_picks === '1', '집에서 2번(하루 지나 1번), 사진 저장 1, 퍼레이드에서 눌림 1');
  check(+A.stay_n >= 1 && +A.stay_max_s >= 9, `머문 자리 ${A.stay_n}회, 가장 길게 ${A.stay_max_s}초`);
  const half = Math.PI * 110; // 반 바퀴 길이 (한 자리에 있던 동안의 ±1cm 흔들림은 빠져야 함)
  check(Math.abs(+A.path_cm - half) < 15, `이동 거리 ${A.path_cm}cm (반 바퀴 약 ${Math.round(half)}cm)`);
  check(+A.angle_deg >= 170 && +A.angle_deg <= 200, `둘러본 각도 ${A.angle_deg}°`);
  check(A.segments === '2', '튄 점에서 구간이 나뉨');
  check(A.gaze_car_frac === '1', '화면이 늘 차를 비춤 → 1');
  check(B.default_car === '1' && B.pose_n === '0' && B.path_cm === undefined || B.path_cm === '', '기본 차 관람: 동선 없음');
  check(rd('pose.csv').length - 1 === pose.length, `pose.csv ${rd('pose.csv').length - 1}점`);
  check(rd('stays.csv').length >= 2 && rd('events.csv').length - 1 === 13 + 7 + 1, 'stays.csv·events.csv');
  check(existsSync(join(out, 'images', `${added.id}-int.jpg`)) && rd('cars.csv')[1].includes('visitaaaa1'), '보관한 도안 사진과 관람 번호');
  // 따라가기 지수: 차와 같은 방향으로 도는 태블릿은 양수
  // 차가 빨라졌다 느려졌다 하며 돌 때 (각도 = t·π/10 + 0.3·sin t)
  const ang = (t) => t * Math.PI / 10 + 0.3 * Math.sin(t);
  const ring = (t, r) => [r * Math.cos(ang(t)), r * Math.sin(ang(t))];
  const follow = poseMetrics({ pose: Array.from({ length: 80 }, (_, i) => { const t = i * 0.5; const c = ring(t, 60), me = ring(t - 0.5, 110); return [t, me[0], me[1], 40, c[0], c[1], c[0], c[1], 0]; }) });
  const still = poseMetrics({ pose: Array.from({ length: 80 }, (_, i) => { const t = i * 0.5; const c = ring(t, 60); return [t, 0, -110 + (i % 3) * 4, 40, c[0], c[1], c[0], c[1], 0]; }) });
  check(follow.follow_r > 0.7 && (still.follow_r === '' || Math.abs(still.follow_r) < 0.4), `따라가기 지수: 차를 따라 도는 태블릿 ${follow.follow_r}, 한 자리 태블릿 ${still.follow_r}`);
  const py = spawnSync('python3', ['-c', 'import matplotlib, pandas, numpy'], { encoding: 'utf8' });
  if (py.status === 0) {
    const pr = spawnSync('python3', [new URL('../tools/research-plots.py', import.meta.url).pathname, out], { encoding: 'utf8' });
    check(pr.status === 0 && existsSync(join(out, 'figures', '1_position_heatmap.png')) && existsSync(join(out, 'figures', '5_funnel.png')), `그림 만들기 ${pr.stderr.slice(-300)}`);
  } else console.log('  (python3 matplotlib 없음: 그림은 건너뜀)');
  const dl = exp('--delete', added.id);
  check(dl.status === 0 && !existsSync(join(out, 'images', `${added.id}-int.jpg`)) && !readFileSync(join(out, 'raw', 'cars.jsonl'), 'utf8').includes(added.id), `--delete: 서버와 내 폴더에서 그 차 지우기 (${dl.stdout.trim()})`);
  const dq = exp('--delete', kb.id);
  check(dq.status === 0 && !existsSync(join(out, 'images', `${kp.rid}-ext.jpg`)) && !readFileSync(join(out, 'raw', 'cars.jsonl'), 'utf8').includes(kp.rid), `--delete에 QR 차 번호: 찍을 때 보관한 그 차가 지워짐 (${dq.stdout.trim()})`);
  if (!process.argv.includes('--keep')) rmSync(out, { recursive: true, force: true }); else console.log('  결과:', out);
} finally { srv.kill(); }
console.log(fail ? '실패' : '통과');
if (fail) process.exit(1);
