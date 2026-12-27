// 연구용 기록 전체 흐름 (시험 서버 --research, 가짜 ARCore). 꺼진 상태는 e2e-show.mjs가 확인 (기록 없음)
//  1) 태블릿: [시작하기] → 도안 두 장 → 미리보기 [안쪽 보기] → AR 주행(동선이 쌓임) → [끝내기] → [내 차 자랑하기] → [처음으로]
//  2) 서버: 관람 기록 한 줄(사건·동선·차 번호), 보관함에 그 차 (미리보기 때 보관, 자랑하기하면 퍼레이드 번호가 붙음)
//  3) 두 번째 관람: 그 차도 보관함에 (비식별 자료라 따로 동의를 받지 않음)
//  4) 세 번째 관람: 찍고 미리보기에서 돌아감 → 자랑하기를 안 해도 찍은 차는 보관함에
//  4) 집에서 보기: [안쪽 보기] 뒤 페이지를 닫으면 기록 한 줄
// 먼저: node build.mjs && node tools/make-sheet.mjs && (cd test/xr-mock && node make-frames.mjs) && cp -r test/xr-mock dist/
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { CAR_TEMPLATES } from '../src/car-templates.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
let fails = 0;
const ok = (c, msg) => { console.log(`  ${c ? '통과' : '실패'} ${msg}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 8772, BASE = `http://localhost:${PORT}`;
const H = { Authorization: 'Bearer test-research-token-0123' };
const rlist = async (what) => (await (await fetch(`${BASE}/api/show?a=rlist&what=${what}`, { headers: H })).json()).items;
const srv = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(PORT), '--research'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errsOf = (page) => { const e = []; page.on('pageerror', (x) => e.push(x.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|getUserMedia|Requested device not found|NotFoundError/.test(m.text())) e.push(m.text()); }); return e; };
const decorate = async (page, vehicle, color) => page.evaluate(async ({ T, vehicle, color }) => {
  const load = (src) => new Promise((r, j) => { const im = new Image(); im.onload = () => r(im); im.onerror = j; im.src = src; });
  const out = {};
  for (const k of ['ext', 'int']) {
    const im = await load(`assets/car-${vehicle}-${k}.png`);
    const cv = document.createElement('canvas'); cv.width = 840; cv.height = 1188;
    const c = cv.getContext('2d'); c.drawImage(im, 0, 0, 840, 1188); c.scale(4, 4);
    c.globalAlpha = 0.55; c.fillStyle = color;
    if (k === 'ext') for (const s of T[vehicle].ext.sides) c.fillRect(s.bbox[0], (s.bbox[1] + s.bbox[3]) / 2, s.bbox[2] - s.bbox[0], (s.bbox[3] - s.bbox[1]) / 2);
    else c.fillRect(20, 160, 170, 60);
    out[k] = cv;
  }
  window.__testPages = out;
}, { T: CAR_TEMPLATES, vehicle, color });

async function oneVisit(tab, { color }) {
  await tab.click('#btnStart');
  await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 5000 });
  await decorate(tab, 'taxi', color);
  await tab.evaluate(async () => { await window.__raimAR.carFlow().testPages('taxi', window.__testPages); });
  await tab.waitForFunction(() => !document.getElementById('preview').hidden && !document.getElementById('btnGo').disabled, null, { timeout: 8000 });
  await tab.click('#btnInside');
  await tab.click('#btnGo');
  await tab.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 }).catch(() => {});
  await wait(3500); // 동선 0.5초마다
  const during = await tab.evaluate(() => window.__raimAR.visit());
  await tab.click('#btnExit');
  await tab.waitForFunction(() => !document.getElementById('brag').hidden, null, { timeout: 5000 }).catch(() => {});
  await tab.click('#btnBrag');
  await tab.waitForFunction(() => !document.getElementById('bragDone').hidden, null, { timeout: 10000 }).catch(() => {});
  const id = await tab.evaluate(() => window.__raimAR.brag() && window.__raimAR.brag().id);
  await tab.click('#btnBragDone');
  await wait(500);
  return { during, id };
}

try {
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const tabErr = errsOf(tab);
  await tab.addInitScript(`window.__raimSkipScan = false;\n${mock}`); // 진짜 관람처럼 [시작하기] → 도안 스캔 화면
  await tab.goto(`${BASE}/index.html?lite=0`);
  await tab.evaluate(() => localStorage.clear());
  await tab.reload();
  await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800);
  const a = await oneVisit(tab, { color: '#2a9d8f' });
  ok(a.during && a.during.ev.includes('scanOpen') && a.during.ev.includes('preview') && a.during.ev.includes('ar'), `관람 중 사건: ${a.during && a.during.ev.join(' → ')}`);
  ok(a.during && a.during.ev.includes('aligned') && a.during.pose >= 3, `위치가 맞은 뒤 동선 ${a.during && a.during.pose}점`);
  ok(/^[a-z0-9]{10}$/.test(a.id || ''), `보냄 (차 ${a.id})`);
  let visits = await rlist('visit');
  const va = visits[0];
  ok(visits.length === 1 && va.car === a.id && !('consent' in va) && va.n.previewInside === 1 && va.pose.length >= 3 && va.ev.some((e) => e[0] === 'end' && e[2] === 'done'), `서버: 관람 기록 1줄 (차 번호·안쪽 보기 1·동선 ${va && va.pose.length}점·끝 done)`);
  ok(va && va.pose.every((p) => p.length === 9 && p.slice(1, 3).every((x) => Number.isInteger(x))), `동선 한 점 = 9칸, 좌표는 cm 정수 (예: ${va && JSON.stringify(va.pose[0])})`);
  let cars = await rlist('cars');
  ok(cars.length === 1 && cars[0].car === a.id && cars[0].sid === va.sid && va.ev.some((e) => e[0] === 'kept' && e[2] === cars[0].id), `보관함: 미리보기 때 보관한 그 차 한 대에 퍼레이드 번호가 붙음 (${cars[0] && cars[0].id} → ${a.id})`);
  const b = await oneVisit(tab, { color: '#e76f51' });
  visits = await rlist('visit'); cars = await rlist('cars');
  ok(visits.length === 2 && b.id && b.id !== a.id && cars.length === 2 && cars.some((c) => c.car === b.id && c.sid === visits[1].sid), '두 번째 관람: 그 차도 보관함에 (관람 번호와 이어짐)');
  // 세 번째: 찍고 미리보기에서 [처음으로] (자랑하기 안 함) → 그래도 보관함에, 퍼레이드 번호 없음
  await tab.click('#btnStart');
  await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 5000 });
  await decorate(tab, 'taxi', '#264653');
  await tab.evaluate(async () => { await window.__raimAR.carFlow().testPages('taxi', window.__testPages); });
  await tab.waitForFunction(() => !document.getElementById('preview').hidden, null, { timeout: 8000 });
  await wait(1500); // 보관 요청
  await tab.click('#previewBack');
  await wait(800);
  visits = await rlist('visit'); cars = await rlist('cars');
  const vc = visits[2];
  ok(visits.length === 3 && cars.length === 3 && vc && !vc.car && cars.some((c) => !c.car && c.sid === vc.sid && c.ext), '자랑하기 안 한 관람: 찍은 차도 보관함에 (퍼레이드 번호 없음)');
  // 네 번째: 관람 중에 화면이 꺼짐(hidden) → 그때까지를 한 줄 보내고 기기에도 남김. 그대로 탭이 죽어도 다음에 앱을 열면 남긴 걸 보냄.
  // 다시 켜져서 관람을 끝내면 더 큰 part로 한 줄 더 → 표에는 sid마다 마지막 줄만 (예전엔 하루 마지막 관람이 통째로 사라졌음)
  const vis = (h) => tab.evaluate((h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  await tab.click('#btnStart');
  await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 5000 });
  await vis(true); await wait(600);
  visits = await rlist('visit');
  const vh = visits[3];
  const stashed = await tab.evaluate(() => JSON.parse(localStorage.getItem('raim.research.visit') || 'null'));
  ok(visits.length === 4 && vh && vh.part === 1 && vh.ev.some((e) => e[0] === 'end' && e[2] === 'hidden') && stashed && stashed.sid === vh.sid, `화면이 꺼지면 중간 저장 (part ${vh && vh.part}, 끝 hidden, 기기에도 남김)`);
  const tab2 = await browser.newPage({ viewport: { width: 1280, height: 800 } }); // 새 창은 저장소가 따로라 남긴 것을 옮겨 줌 // 같은 기기에서 앱을 다시 연 것처럼 (탭이 죽은 뒤)
  await tab2.addInitScript(`window.__raimSkipScan = false;\n${mock}`);
  await tab2.goto(`${BASE}/index.html?lite=0`);
  await tab2.evaluate((s) => localStorage.setItem('raim.research.visit', JSON.stringify(s)), stashed);
  await tab2.route('**/api/show?a=log', (r) => r.abort()); // 먼저 보내기가 실패하면 → 지우지 않고 남겨 둠
  await tab2.reload();
  await tab2.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800);
  ok((await rlist('visit')).length === 4 && !!(await tab2.evaluate(() => localStorage.getItem('raim.research.visit'))), '다시 보내기가 실패하면 기기에 남긴 관람을 지우지 않음');
  await tab2.unroute('**/api/show?a=log');
  await tab2.reload();
  await tab2.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800);
  visits = await rlist('visit');
  ok(visits.length === 5 && visits[4].sid === vh.sid && !(await tab2.evaluate(() => localStorage.getItem('raim.research.visit'))), '다음에 앱을 열면 남겨 둔 관람을 보내고 지움');
  await tab2.close();
  await vis(false);
  await tab.click('#scanBack');
  await wait(800);
  visits = await rlist('visit');
  const { lastVisits } = await import('../src/research-table.js');
  const mine = lastVisits(visits).filter((v) => v.sid === vh.sid);
  ok(visits.length === 6 && mine.length === 1 && mine[0].part === 2 && mine[0].ev.filter((e) => e[0] === 'end').pop()[2] !== 'hidden', `다시 켜져 끝내면 마지막 줄 (part ${mine[0] && mine[0].part}, 끝 ${mine[0] && mine[0].ev.filter((e) => e[0] === 'end').pop()[2]}), 표에는 그 한 줄만`);
  // 다섯 번째: 관리자 화면에서 [직원 시험]을 켬 → 처음 화면에 '직원 시험 중', 관람·찍은 차에 staff 표시. 목록(staff.txt)에 적은 번호도 표에서 staff 1
  await tab.evaluate(() => localStorage.setItem('raim.staffTest', String(Date.now() + 3600e3)));
  await tab.reload();
  await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800);
  ok(await tab.evaluate(() => !document.getElementById('staffTag').hidden), "직원 시험을 켜면 처음 화면에 '직원 시험 중'");
  await tab.click('#btnStart');
  await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 5000 });
  await decorate(tab, 'taxi', '#8338ec');
  await tab.evaluate(async () => { await window.__raimAR.carFlow().testPages('taxi', window.__testPages); });
  await tab.waitForFunction(() => !document.getElementById('preview').hidden, null, { timeout: 8000 });
  await wait(1500);
  await tab.click('#previewBack');
  await wait(800);
  visits = await rlist('visit'); cars = await rlist('cars');
  const vs = visits[visits.length - 1], cs = cars.find((c) => c.sid === vs.sid);
  ok(vs.staff === true && cs && cs.staff === true && !visits[0].staff && !cars[0].staff, '직원 시험 중 관람·찍은 차에만 staff 표시');
  {
    const { buildTables } = await import('../src/research-table.js');
    const { files, counts } = buildTables({ visit: visits, home: [], show: [], cars }, null, [0, 0], [cars[1].car]); // 두 번째 관람의 QR 차 번호를 목록에
    const col = (csvText, name) => { const [h, ...rows] = csvText.replace('\ufeff', '').trim().split('\n'); const i = h.split(',').indexOf(name); return rows.map((r) => r.split(',')[i]); };
    const vsid = col(files['visits.csv'], 'sid'), vst = col(files['visits.csv'], 'staff');
    const staffSids = vsid.filter((_, i) => vst[i] === '1');
    ok(counts.staffVisits === 2 && counts.staffCars === 2 && staffSids.includes(vs.sid) && staffSids.includes(cars[1].sid), `표: 직원 시험 관람 + 목록에 적은 차의 관람이 staff 1 (관람 ${counts.staffVisits}, 차 ${counts.staffCars})`);
  }
  await tab.evaluate(() => localStorage.removeItem('raim.staffTest'));
  ok(tabErr.length === 0, `태블릿 오류 없음 ${JSON.stringify(tabErr)}`);

  const home = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await home.goto(`${BASE}/car.html?id=${a.id}`);
  await home.waitForFunction(() => window.__raimCar && window.__raimCar.ok, null, { timeout: 15000 });
  // 다른 앱에 다녀옴 → 돌아와서 [안쪽 보기] → 떠남: 같은 hid로 두 번 (뒤엣것에 안쪽 보기가 들어 있어야 함)
  const hide = (h) => home.evaluate((h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  await hide(true); await wait(200); await hide(false);
  await home.click('#inside');
  await wait(300);
  await home.goto('about:blank'); // 페이지를 떠남 → pagehide에서 기록을 보냄
  await wait(800);
  const hl = await rlist('home');
  const lastH = hl[hl.length - 1];
  ok(hl.length === 2 && hl[0].hid === lastH.hid && lastH.part === 1 && lastH.car === a.id && lastH.n.inside === 1 && !hl[0].n.inside && lastH.days >= 0 && !('ip' in lastH), `집에서 보기 기록: 다른 앱에 다녀와도 이어서 (part ${hl.map((h) => h.part).join(',')}, 안쪽 보기 ${lastH && lastH.n.inside}, ${lastH && lastH.dur}초)`);
} finally {
  await browser.close();
  srv.kill();
}
console.log(fails ? `실패 ${fails}` : '모두 통과');
process.exit(fails ? 1 : 0);
