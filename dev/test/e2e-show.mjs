// 내 차 자랑하기 전체 흐름 (시험 서버 tools/serve.mjs: dist/ + 메모리 저장소, 가짜 ARCore):
//  1) 모니터(show.html)를 먼저 띄움: 올라온 차가 없으면 예시 차 3대
//  2) 태블릿: 꾸민 도안(이름 '하늘 택시') → 미리보기 → AR 주행 → [끝내기] → 자랑하기 화면 → [내 차 자랑하기] → QR
//  3) 모니터: 새 차 도착 안내(QR) + NEW 차가 앞 차로로 들어옴, 예시 차는 빠짐
//  4) 차를 14대 더 올림 → 모니터에는 최대 12대, 차끼리 겹치지 않음
//  5) 집에서 보기(car.html): 3D 차, 이름. 없는 id는 '볼 수 없어요'
//  6) 관리자: 틀린 암호 거절, 맞는 암호 → 목록에서 지우기 → 모니터에서만 빠지고 집에서 보기는 남음
//  7) 저장소 연결 전(--no-store): 태블릿은 자랑하기 화면 없이 바로 처음 화면, 모니터는 안내
// 먼저: node build.mjs && cp -r test/xr-mock dist/   (화면 사진: test/show-*.png)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { CAR_TEMPLATES } from '../src/car-templates.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
const shot = (n) => new URL(`./show-${n}.png`, import.meta.url).pathname;
let fails = 0;
const ok = (c, msg) => { console.log(`  ${c ? '통과' : '실패'} ${msg}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function server(port, extra = []) {
  const p = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(port), ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res) => p.stdout.once('data', () => res(p)));
}
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errsOf = (page) => { const e = []; page.on('pageerror', (x) => e.push(x.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) e.push(m.text()); }); return e; };

// 꾸민 도안: 빈 도안 그림 위에 색칠 + 이름 (브라우저 안에서)
const decorate = async (page, vehicle, name, color) => page.evaluate(async ({ T, vehicle, name, color }) => {
  const load = (src) => new Promise((r, j) => { const im = new Image(); im.onload = () => r(im); im.onerror = j; im.src = src; });
  const out = {};
  for (const k of ['ext', 'int']) {
    const im = await load(`assets/car-${vehicle}-${k}.png`);
    const cv = document.createElement('canvas'); cv.width = 840; cv.height = 1188;
    const c = cv.getContext('2d'); c.drawImage(im, 0, 0, 840, 1188); c.scale(4, 4);
    c.globalAlpha = 0.55; c.fillStyle = color;
    if (k === 'ext') for (const s of T[vehicle].ext.sides) c.fillRect(s.bbox[0], (s.bbox[1] + s.bbox[3]) / 2, s.bbox[2] - s.bbox[0], (s.bbox[3] - s.bbox[1]) / 2);
    else c.fillRect(20, 160, 170, 60);
    c.globalAlpha = 1;
    if (k === 'ext' && name) {
      const nb = T[vehicle].ext.nameBox;
      c.fillStyle = '#123'; c.font = 'bold 12px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(name, (nb[0] + nb[2]) / 2, (nb[1] + 7 + nb[3] - 1.6) / 2);
    }
    out[k] = cv;
  }
  window.__testPages = out;
  return true;
}, { T: CAR_TEMPLATES, vehicle, name, color });
// 시험 서버에 차 한 대 바로 올리기 (모니터 페이지 안에서)
const upload = (page, vehicle, color, dev) => page.evaluate(async ({ vehicle, color, dev }) => {
  const im = await new Promise((r) => { const x = new Image(); x.onload = () => r(x); x.src = `assets/car-${vehicle}-ext.png`; });
  const cv = document.createElement('canvas'); cv.width = 630; cv.height = 891;
  const c = cv.getContext('2d'); c.drawImage(im, 0, 0, 630, 891); c.globalAlpha = 0.4; c.fillStyle = color; c.fillRect(40, 300, 550, 300);
  const r = await fetch('api/show?a=add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vehicle, ext: cv.toDataURL('image/jpeg', 0.8), int: null, dev }) });
  return (await r.json()).id;
}, { vehicle, color, dev });

const srv = await server(8766);
try {
  // 1) 모니터
  const mon = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const monErr = errsOf(mon);
  await mon.goto('http://localhost:8766/show.html?speed=3&poll=700');
  await mon.waitForFunction(() => window.__raimShow && window.__raimShow.state().cars.length >= 3, null, { timeout: 20000 });
  let ms = await mon.evaluate(() => window.__raimShow.state());
  ok(ms.cars.length === 3 && ms.cars.every((c) => c.sample) && !ms.note, `처음: 예시 차 ${ms.cars.length}대, 안내 없음`);
  await wait(1500);
  await mon.screenshot({ path: shot('monitor-empty') });
  // 숨은 기능: 오른쪽 아파트 3번 터치 → 직원 → 말풍선 → 크레딧 → 화면 누르면 닫히고 돌아감
  await mon.waitForFunction(() => window.__raimShow.state().egg.loaded, null, { timeout: 10000 });
  const er = (await mon.evaluate(() => window.__raimShow.state().egg)).rect;
  for (let i = 0; i < 3; i++) { await mon.mouse.click((er.x0 + er.x1) / 2, (er.y0 + er.y1) / 2); await wait(120); }
  ok(await mon.evaluate(() => window.__raimShow.state().egg.state === 'walkIn'), '아파트 3번 터치 → 직원이 걸어 나옴');
  await mon.waitForFunction(() => window.__raimShow.state().egg.state === 'bubble', null, { timeout: 10000 });
  ok(await mon.evaluate(() => !document.getElementById('eggBubble').hidden), '말풍선 "만든 사람들을 만나보세요!"');
  await mon.waitForFunction(() => window.__raimShow.state().egg.state === 'credits', null, { timeout: 10000 });
  await wait(2000);
  ok(await mon.evaluate(() => document.querySelectorAll('#creditsRoll h2, #creditsRoll h3, #creditsRoll p').length >= 4 && !!document.querySelector('#creditsRoll h3')), '크레딧: credits.txt에서 제목·역할·이름');
  await mon.screenshot({ path: shot('monitor-credits') });
  await mon.mouse.click(800, 450);
  await mon.waitForFunction(() => window.__raimShow.state().egg.state === 'idle', null, { timeout: 15000 });
  ok(await mon.evaluate(() => document.getElementById('credits').hidden), '화면 누르면 크레딧 닫히고 직원이 돌아감');

  // 2) 태블릿
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const tabErr = errsOf(tab);
  await tab.addInitScript(mock);
  await tab.goto('http://localhost:8766/index.html?lite=0');
  await tab.evaluate(() => localStorage.clear());
  await tab.reload();
  await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800); // 서버 확인 (자랑하기 가능?)
  await decorate(tab, 'taxi', '하늘 택시', '#d62828');
  await tab.evaluate(async () => { await window.__raimAR.carFlow().testPages('taxi', window.__testPages); });
  await tab.waitForFunction(() => !document.getElementById('preview').hidden && !document.getElementById('btnGo').disabled, null, { timeout: 8000 });
  ok(await tab.evaluate(() => !!window.__raimAR.carFlow().painted.nameCanvas), '태블릿: 도안에서 이름을 오려 냄');
  await tab.click('#btnGo');
  await tab.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 }).catch(() => {});
  await wait(1500);
  await tab.click('#btnExit');
  await tab.waitForFunction(() => !document.getElementById('brag').hidden, null, { timeout: 5000 }).catch(() => {});
  ok(await tab.evaluate(() => !document.getElementById('brag').hidden && document.getElementById('start').hidden), 'AR 끝 → 자랑하기 화면');
  ok(await tab.evaluate(() => (document.getElementById('bragShot').getAttribute('src') || '').startsWith('data:image/png') && !document.getElementById('bragName').hidden), '자랑하기 화면: 차 사진·이름');
  ok(await tab.evaluate(() => window.__raimAR.visit() === null), '연구용 기록이 꺼져 있으면 관람 기록 안 모음');
  await tab.screenshot({ path: shot('tablet-ask') });
  await tab.click('#btnBrag');
  await tab.waitForFunction(() => !document.getElementById('bragDone').hidden, null, { timeout: 10000 }).catch(() => {});
  const id = await tab.evaluate(() => window.__raimAR.brag() && window.__raimAR.brag().id);
  ok(/^[a-z0-9]{10}$/.test(id || '') && await tab.evaluate(() => !!document.querySelector('#bragQr svg path')), `보냄 → QR (id ${id})`);
  await tab.screenshot({ path: shot('tablet-done') });
  await tab.click('#btnBragDone');
  ok(await tab.evaluate(() => document.getElementById('brag').hidden && !document.getElementById('start').hidden && !window.__raimAR.carFlow().painted), '[처음으로] → 처음 화면, 다음 관람객은 새 도안');
  ok(tabErr.length === 0, `태블릿 오류 없음 ${JSON.stringify(tabErr)}`);

  // 3) 모니터에 도착
  await mon.waitForFunction((id) => window.__raimShow.state().arriving === id, id, { timeout: 10000 }).catch(() => {});
  ms = await mon.evaluate(() => window.__raimShow.state());
  const mine = ms.cars.find((c) => c.id === id);
  ok(ms.arriving === id && mine && mine.isNew && mine.name && mine.y < 0, '모니터: 새 차 도착 안내 + NEW 차가 앞 차로에');
  ok(await mon.evaluate(() => document.getElementById('arrive').classList.contains('on') && !!document.querySelector('#arriveQr canvas') && !!document.querySelector('#arriveWho canvas')), '도착 안내: 이름 손글씨·QR');
  await wait(2500);
  await mon.screenshot({ path: shot('monitor-arrive') });
  await wait(3000);
  ms = await mon.evaluate(() => window.__raimShow.state());
  ok(ms.cars.filter((c) => c.sample && !c.leaving).length === 2, `진짜 차 1대 → 예시 차 2대만 남김 (지금 ${ms.cars.filter((c) => c.sample && !c.leaving).length})`);

  // 4) 14대 더
  const ids = [id];
  for (let i = 0; i < 14; i++) ids.push(await upload(mon, ['pbv', 'taxi', 'truck'][i % 3], `hsl(${i * 25},70%,50%)`, `seed${i}`));
  // 도착 안내가 차례로 나오므로 시간을 빠르게: 줄을 기다리지 않고 상태만 확인 (speed=3이면 한 대 약 4초)
  // 도착하는 동안 화면 안(같은 차로)의 차 간격을 계속 잼
  let seenGap = Infinity;
  for (let t0 = Date.now(); Date.now() - t0 < 150000;) {
    const s = await mon.evaluate(() => window.__raimShow.state());
    const vis = s.cars.filter((c) => Math.abs(c.x) < s.viewHalf + 5);
    for (const a of vis) for (const b of vis) if (a !== b && a.y === b.y) seenGap = Math.min(seenGap, Math.abs(a.x - b.x));
    if (s.queue.length === 0 && !s.busy && s.cars.filter((c) => !c.sample).length <= 12 && !s.cars.some((c) => c.leaving || c.sample)) break;
    await wait(300);
  }
  ok(seenGap > 10.5, `도착하는 동안 화면 안의 차끼리 겹친 적 없음 (가장 가까운 간격 ${seenGap.toFixed(1)})`);
  ms = await mon.evaluate(() => window.__raimShow.state());
  const real = ms.cars.filter((c) => !c.sample);
  ok(real.length === 12 && !ms.cars.some((c) => c.sample), `15대 올림 → 모니터에는 ${real.length}대 (최대 12), 예시 차 없음`);
  ok(!real.some((c) => c.id === ids[0] || c.id === ids[1] || c.id === ids[2]), '가장 오래된 차들이 빠짐');
  const L = ms.L;
  const ss = ms.cars.map((c) => ((c.s % (2 * L)) + 2 * L) % (2 * L)).sort((a, b) => a - b);
  const minGap = Math.min(...ss.map((s, i) => (i + 1 < ss.length ? ss[i + 1] : ss[0] + 2 * L) - s));
  ok(minGap > 10.5, `차끼리 겹치지 않음 (가장 가까운 간격 ${minGap.toFixed(1)}, 차 길이 10)`);
  await wait(1500);
  await mon.screenshot({ path: shot('monitor-full') });

  // 5) 집에서 보기
  const home = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const homeErr = errsOf(home);
  await home.goto(`http://localhost:8766/car.html?id=${id}`);
  await home.waitForFunction(() => window.__raimCar, null, { timeout: 15000 }).catch(() => {});
  const hc = await home.evaluate(() => window.__raimCar);
  ok(hc && hc.ok && hc.vehicle === 'taxi' && hc.name, '집에서 보기: 택시, 이름');
  await wait(800);
  await home.screenshot({ path: shot('home') });
  ok(homeErr.length === 0, `집에서 보기 오류 없음 ${JSON.stringify(homeErr)}`);

  // 6) 관리자
  await mon.click('#gear');
  await mon.fill('#pinInput', '1111');
  await mon.click('#pinOk');
  await mon.waitForFunction(() => document.getElementById('pinErr').textContent, null, { timeout: 5000 });
  ok(/틀려요/.test(await mon.textContent('#pinErr')), '틀린 암호 거절');
  await mon.fill('#pinInput', '4300');
  await mon.click('#pinOk');
  await mon.waitForFunction(() => !document.getElementById('adminModal').hidden && document.querySelectorAll('#adminCars figure').length > 0, null, { timeout: 5000 }).catch(() => {});
  const n0 = await mon.evaluate(() => document.querySelectorAll('#adminCars figure').length);
  ok(n0 === 15, `관리자 목록 ${n0}대`);
  await mon.screenshot({ path: shot('monitor-admin') });
  const victim = ids[ids.length - 1]; // 가장 새 차 (목록 맨 앞, 화면에서 달리는 중)
  mon.once('dialog', (d) => d.accept());
  await mon.click('#adminCars figure:first-child button');
  await mon.waitForFunction((v) => !window.__raimShow.state().cars.some((c) => c.id === v), victim, { timeout: 5000 }).catch(() => {});
  ok(!(await mon.evaluate(() => window.__raimShow.state())).cars.some((c) => c.id === victim), '지운 차가 모니터에서 바로 빠짐');
  await home.goto(`http://localhost:8766/car.html?id=${victim}`);
  await home.waitForFunction(() => document.querySelector('canvas'), null, { timeout: 8000 }).catch(() => {});
  await home.waitForTimeout(800);
  ok(!(await home.$('.gone')) && !/볼 수 없어요/.test(await home.textContent('body')), '퍼레이드에서 지운 차도 집에서 보기는 그대로 보임');
  await mon.click('#adminClose');
  ok(monErr.length === 0, `모니터 오류 없음 ${JSON.stringify(monErr)}`);
  await mon.close(); await tab.close(); await home.close();
} finally { srv.kill(); }

// 7) 저장소 연결 전
const srv2 = await server(8767, ['--no-store']);
try {
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await tab.addInitScript(mock);
  await tab.goto('http://localhost:8767/index.html?lite=0');
  await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800);
  await decorate(tab, 'pbv', '번개', '#2a9d8f');
  await tab.evaluate(async () => { await window.__raimAR.carFlow().testPages('pbv', window.__testPages); });
  await tab.waitForFunction(() => !document.getElementById('btnGo').disabled, null, { timeout: 8000 });
  await tab.click('#btnGo');
  await tab.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 }).catch(() => {});
  await tab.click('#btnExit');
  await wait(500);
  ok(await tab.evaluate(() => document.getElementById('brag').hidden && !document.getElementById('start').hidden), '저장소 연결 전: 자랑하기 없이 처음 화면');
  const mon = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await mon.goto('http://localhost:8767/show.html?poll=700');
  await mon.waitForFunction(() => window.__raimShow && window.__raimShow.state().note, null, { timeout: 8000 }).catch(() => {});
  const s = await mon.evaluate(() => window.__raimShow.state());
  ok(/연결되지 않았어요/.test(s.note) && s.cars.length === 3, '모니터: 연결 안내 + 예시 차');
} finally { srv2.kill(); }
await browser.close();
console.log(fails ? `실패 ${fails}개` : '모두 통과');
if (fails) process.exit(1);
