// 영어 버전 시험 (시험 서버 tools/serve.mjs: dist/ + 메모리 저장소, 가짜 ARCore, 태블릿 가로 1280x800)
//  - 첫 화면 오른쪽 위 [KOR | ENG]: ENG → 시작 화면 글이 영어, 관리자 화면은 그대로
//  - 영어로: 도안 스캔 안내 → 미리보기 → AR 안내 → 자랑하기 → QR 주소에 lang=en
//  - 집에서 보기(car.html?…&lang=en)도 영어
//  - [처음으로]를 누르면 다음 관람객을 위해 한국어로 돌아감
// 먼저: node build.mjs && cp -r test/xr-mock dist/   (화면 사진: test/lang-*.png 또는 인자로 준 폴더)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
const out = process.argv[2] || new URL('.', import.meta.url).pathname;
const shot = (n) => `${out}/lang-${n}.png`;
let fails = 0;
const ok = (c, msg) => { console.log(`  ${c ? '통과' : '실패'} ${msg}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const hangul = (s) => /[가-힣]/.test(s);

const PORT = 8767;
const srv = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const BASE = `http://localhost:${PORT}`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; tab.on('pageerror', (e) => errs.push(e.message));
  await tab.addInitScript(`window.__mockScene = 'dio'; window.__mockHold = 3; window.__raimSkipScan = false;\n${mock}`);
  await tab.goto(`${BASE}/index.html?lite=0`);
  const { MARKERS, truthLoop } = await import('./diorama-scene.mjs');
  await tab.evaluate(({ markers, path }) => { localStorage.clear(); localStorage.setItem('raim-ar-marker-config-v1', JSON.stringify({ roadMarkers: markers, path, pathStale: false })); }, { markers: MARKERS, path: truthLoop(4) });
  await tab.reload();
  await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(800);
  const text = (sel) => tab.evaluate((s) => document.querySelector(s).innerText, sel);

  console.log('[시작 화면]');
  ok(await tab.isVisible('[data-set-lang="en"]') && await tab.evaluate(() => document.querySelector('[data-set-lang="ko"]').getAttribute('aria-pressed') === 'true'), '오른쪽 위 KOR/ENG, 처음은 KOR');
  await tab.screenshot({ path: shot('1-start-ko') });
  await tab.click('[data-set-lang="en"]');
  const startText = await text('#start .start-main');
  ok(!hangul(startText) && startText.includes('Imagination on the Road') && startText.includes('Start'), `ENG → 시작 화면 영어 ("${startText.slice(0, 40).replace(/\n/g, ' ')}…")`);
  ok(await tab.evaluate(() => document.documentElement.lang === 'en'), '문서 언어 en');
  await tab.screenshot({ path: shot('2-start-en') });

  console.log('[도안 스캔 · 미리보기]');
  await tab.click('#btnStart');
  await tab.waitForFunction(() => !document.getElementById('scan').hidden);
  await wait(800);
  const scanText = await text('#scan');
  ok(!hangul(scanText), `스캔 화면 영어 ("${scanText.slice(0, 60).replace(/\n/g, ' ')}…")`);
  await tab.screenshot({ path: shot('3-scan-en') });
  // 꾸민 도안 두 장을 바로 넣기
  await tab.evaluate(async () => {
    const load = (src) => new Promise((r, j) => { const im = new Image(); im.onload = () => r(im); im.onerror = j; im.src = src; });
    const pages = {};
    for (const k of ['ext', 'int']) {
      const im = await load(`assets/car-taxi-${k}.png`);
      const cv = document.createElement('canvas'); cv.width = 840; cv.height = 1188;
      const c = cv.getContext('2d'); c.drawImage(im, 0, 0, 840, 1188); c.globalAlpha = 0.5; c.fillStyle = '#d62828'; c.fillRect(100, 500, 640, 300);
      pages[k] = cv;
    }
    await window.__raimAR.carFlow().testPages('taxi', pages);
  });
  await tab.waitForFunction(() => !document.getElementById('preview').hidden && !document.getElementById('btnGo').disabled, null, { timeout: 8000 });
  await wait(600);
  const pvText = await text('#preview');
  ok(!hangul(pvText) && pvText.includes('Your Taxi (Passenger) is ready!'), `미리보기 영어 ("${pvText.slice(0, 60).replace(/\n/g, ' ')}…")`);
  await tab.screenshot({ path: shot('4-preview-en') });

  console.log('[AR]');
  await tab.click('#btnGo');
  await tab.waitForFunction(() => !document.getElementById('ui').hidden, null, { timeout: 20000 }).catch(() => {});
  await wait(400);
  const intro = await tab.evaluate(() => !document.getElementById('arIntro').hidden && document.getElementById('arIntro').innerText);
  ok(intro && !hangul(intro), `AR 처음 안내 영어 ("${String(intro).slice(0, 50).replace(/\n/g, ' ')}…")`);
  await tab.screenshot({ path: shot('5-ar-intro-en') });
  await tab.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 }).catch(() => {});
  await wait(2500);
  // 차가 나타난 뒤 안내 2개(달리고 있어요 → 지붕이 열려요)도 영어, 눌러서 닫음
  for (const want of ['is driving on the road', 'its roof opens']) {
    const step = await tab.evaluate(() => !document.getElementById('arIntro').hidden && document.getElementById('arIntro').innerText);
    ok(step && !hangul(step) && step.includes(want), `AR 차례 안내 영어 ("${String(step).slice(0, 50).replace(/\n/g, ' ')}…")`);
    if (step) await tab.click('#btnArIntro');
    await wait(300);
  }
  const status = await text('#status');
  ok(!hangul(status) && status !== '-', `AR 안내 문구 영어 ("${status}")`);
  ok(!hangul(await text('#ui .corner')), 'AR 버튼 영어 (위치 다시 맞추기·끝내기)');
  await tab.screenshot({ path: shot('6-ar-en') });
  await tab.click('#btnExit');

  console.log('[자랑하기]');
  await tab.waitForFunction(() => !document.getElementById('brag').hidden, null, { timeout: 8000 }).catch(() => {});
  const bragText = await text('#bragAsk').catch(() => '');
  ok(bragText && !hangul(bragText) && !hangul(await text('#bragTitle')), `자랑하기 화면 영어 ("${await text('#bragTitle').catch(() => '')}")`);
  await tab.screenshot({ path: shot('7-brag-en') });
  await tab.click('#btnBrag');
  await tab.waitForFunction(() => !document.getElementById('bragDone').hidden, null, { timeout: 10000 }).catch(() => {});
  const id = await tab.evaluate(() => window.__raimAR.brag() && window.__raimAR.brag().id);
  ok(!hangul(await text('#bragDone')), `QR 화면 영어 ("${(await text('#bragDone')).replace(/\n/g, ' ').slice(0, 60)}…")`);
  await tab.screenshot({ path: shot('8-qr-en') });
  await tab.click('#btnBragDone');
  await wait(300);
  ok(await tab.evaluate(() => document.documentElement.lang === 'ko' && document.querySelector('.start-title').textContent === '도로 위의 상상'), '[처음으로] → 다음 관람객은 한국어');
  ok(!errs.length, `태블릿 오류 없음 ${errs.join(' / ')}`);

  console.log('[집에서 보기]');
  const home = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const homeErr = []; home.on('pageerror', (e) => homeErr.push(e.message));
  await home.goto(`${BASE}/car.html?id=${id}&lang=en`);
  await home.waitForFunction(() => window.__raimCar, null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  const homeText = await home.evaluate(() => document.getElementById('page').innerText);
  ok(id && !hangul(homeText) && homeText.includes('Save photo'), `집에서 보기 영어 ("${homeText.replace(/\n/g, ' ').slice(0, 70)}…")`);
  await home.screenshot({ path: shot('9-home-en') });
  await home.goto(`${BASE}/car.html?id=${id}`);
  await home.waitForFunction(() => window.__raimCar, null, { timeout: 15000 }).catch(() => {});
  ok(await home.evaluate(() => document.getElementById('page').innerText.includes('사진 저장')), 'lang 없으면 집에서 보기 한국어');
  ok(!homeErr.length, `집에서 보기 오류 없음 ${homeErr.join(' / ')}`);
} finally {
  await browser.close();
  srv.kill();
}
console.log(fails ? `실패 ${fails}개` : '모두 통과');
process.exit(fails ? 1 : 0);
