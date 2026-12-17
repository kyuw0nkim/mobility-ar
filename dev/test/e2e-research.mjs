// 연구용 기록 전체 흐름 (시험 서버 --research, 가짜 ARCore). 꺼진 상태는 e2e-show.mjs가 확인 (동의 칸 안 보임·기록 없음)
//  1) 태블릿: [시작하기] → 도안 두 장 → 미리보기 [안쪽 보기] → AR 주행(동선이 쌓임) → [끝내기] → 동의 칸 보임 → 체크 → [내 차 자랑하기] → [처음으로]
//  2) 서버: 관람 기록 한 줄(사건·동선·차 번호·동의), 보관함에 그 차 (관람 번호와 이어짐)
//  3) 동의 안 한 두 번째 관람: 보관함에 안 들어감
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

async function oneVisit(tab, { consent, color }) {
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
  const consentShown = await tab.evaluate(() => !document.getElementById('bragConsentWrap').hidden && !document.getElementById('bragConsent').checked);
  if (consent) await tab.check('#bragConsent');
  await tab.click('#btnBrag');
  await tab.waitForFunction(() => !document.getElementById('bragDone').hidden, null, { timeout: 10000 }).catch(() => {});
  const id = await tab.evaluate(() => window.__raimAR.brag() && window.__raimAR.brag().id);
  await tab.click('#btnBragDone');
  await wait(500);
  return { during, consentShown, id };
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
  const a = await oneVisit(tab, { consent: true, color: '#2a9d8f' });
  ok(a.during && a.during.ev.includes('scanOpen') && a.during.ev.includes('preview') && a.during.ev.includes('ar'), `관람 중 사건: ${a.during && a.during.ev.join(' → ')}`);
  ok(a.during && a.during.ev.includes('aligned') && a.during.pose >= 3, `위치가 맞은 뒤 동선 ${a.during && a.during.pose}점`);
  ok(a.consentShown, '자랑하기 화면에 동의 칸 (처음엔 비어 있음)');
  ok(/^[a-z0-9]{10}$/.test(a.id || ''), `보냄 (차 ${a.id})`);
  let visits = await rlist('visit');
  const va = visits[0];
  ok(visits.length === 1 && va.car === a.id && va.consent === true && va.n.previewInside === 1 && va.pose.length >= 3 && va.ev.some((e) => e[0] === 'end' && e[2] === 'done'), `서버: 관람 기록 1줄 (차 번호·동의·안쪽 보기 1·동선 ${va && va.pose.length}점·끝 done)`);
  ok(va && va.pose.every((p) => p.length === 9 && p.slice(1, 3).every((x) => Number.isInteger(x))), `동선 한 점 = 9칸, 좌표는 cm 정수 (예: ${va && JSON.stringify(va.pose[0])})`);
  let cars = await rlist('cars');
  ok(cars.length === 1 && cars[0].id === a.id && cars[0].sid === va.sid, '보관함: 그 차 (관람 번호와 이어짐)');
  const b = await oneVisit(tab, { consent: false, color: '#e76f51' });
  visits = await rlist('visit'); cars = await rlist('cars');
  ok(visits.length === 2 && visits[1].consent === false && cars.length === 1 && b.id && b.id !== a.id, '동의 안 한 관람: 기록은 남고 보관함에는 안 들어감');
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
