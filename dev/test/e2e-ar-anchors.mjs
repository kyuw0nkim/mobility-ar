// AR 앵커 시험 (가짜 ARCore): ARCore가 공간을 고쳐 앵커가 옮겨지면 맞춘 위치(차·디오라마)도 바로 같이 옮겨지는지,
// 그 뒤 마커가 계속 보이면 마커 쪽으로 돌아오는지, 앵커를 못 쓰는 기기에서도 예전처럼 맞춰지는지.
// 먼저: node build.mjs, dist/를 8765 포트로 띄우고 test/xr-mock을 dist/xr-mock으로 복사
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
let fail = false;

async function open(anchorsOn, admin = true) {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 412, height: 860 } });
  if (admin) await page.addInitScript("window.__raimAutoAdmin = '4300';");
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errs.push(m.text()); });
  await page.addInitScript(`window.__mockAnchors = ${anchorsOn};\n${mock}`);
  await page.goto('http://localhost:8765/index.html?lite=0');
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 5000 });
  await page.click('#btnStart');
  await page.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 }).catch(() => {});
  return { browser, page, errs };
}
const st = (page) => page.evaluate(() => window.__raimAR.state);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 100;

{
  const { browser, page, errs } = await open(true);
  const s0 = await st(page);
  console.log(`[앵커 있음] 맞춤 완료: ${s0.ready} · 앵커 ${s0.anchors.n}개 · 상단 글: ${await page.textContent('#debug')}`);
  if (!s0.ready || s0.anchors.n < 1) fail = true;
  await page.waitForTimeout(1500);
  const A0 = (await st(page)).align;
  // ARCore가 공간을 3cm 고침 → 모든 앵커가 x로 3cm
  await page.evaluate(() => { window.__mockAnchorShift = [0.03, 0, 0]; });
  await page.waitForTimeout(60);
  const A1 = (await st(page)).align;
  const moved = [A1.p[0] - A0.p[0], A1.p[1] - A0.p[1], A1.p[2] - A0.p[2]].map((v) => v * 100);
  console.log(`앵커 3cm 옮김 직후 맞춘 위치 이동: (${moved.map((v) => v.toFixed(2)).join(', ')}) cm`);
  if (Math.abs(moved[0] - 3) > 0.8 || Math.abs(moved[1]) > 0.5 || Math.abs(moved[2]) > 0.5) fail = true;
  // 마커는 그대로 보이므로(가짜 영상의 마커는 안 옮겨짐) 새 관측이 쌓이면 마커 자리로 돌아와야 함
  await page.waitForTimeout(6000);
  const A2 = (await st(page)).align;
  console.log(`마커를 계속 본 뒤 처음 자리와 차이: ${dist(A2.p, A0.p).toFixed(2)} cm · 상단 글: ${await page.textContent('#debug')}`);
  if (dist(A2.p, A0.p) > 0.8) fail = true;
  console.log('errors:', errs);
  if (errs.length) fail = true;
  await browser.close();
}
{
  const { browser, page, errs } = await open(false);
  const s = await st(page);
  console.log(`[앵커 미지원 기기] 맞춤 완료: ${s.ready} · 상단 글: ${await page.textContent('#debug')} · errors: ${JSON.stringify(errs)}`);
  if (!s.ready || errs.length) fail = true;
  await browser.close();
}
{
  // 관람객: ARCore가 공간을 크게 고쳤는데 마커가 안 보이면 '표식을 잠깐 비춰 주세요', 마커를 보면 사라짐
  const { browser, page, errs } = await open(true, false);
  await page.waitForTimeout(1000);
  const before = await page.textContent('#status');
  await page.evaluate(() => { window.__mockBlank = true; });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__mockAnchorShift = [0.04, 0, 0]; });
  await page.waitForTimeout(400);
  const during = await page.textContent('#status');
  await page.evaluate(() => { window.__mockBlank = false; });
  await page.waitForTimeout(1500);
  const after = await page.textContent('#status');
  console.log(`[관람객 안내] 평소: "${before}" → 앵커 크게 고침·마커 안 보임: "${during}" → 마커 다시 봄: "${after}"`);
  if (/표식을 잠깐/.test(before) || !/표식을 잠깐/.test(during) || /표식을 잠깐/.test(after) || errs.length) fail = true;
  await browser.close();
}
console.log(fail ? '실패' : '통과');
if (fail) process.exit(1);
