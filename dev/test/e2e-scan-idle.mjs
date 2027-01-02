// 스캔·미리보기 방치 시험: 아무도 누르지 않으면 처음 화면으로 (시험 서버 tools/serve.mjs, 가짜 ARCore·카메라)
//  - 도안 스캔 화면을 그대로 두면 처음 화면으로, 카메라도 꺼지고 영어였으면 한국어로
//  - 누르고 있는 동안은 그대로
//  - 미리보기, 미리보기 위 '가로로 돌려 주세요'도 같음
// 시험에서는 방치 시간을 1.5초로 (window.__raimScanIdleMs, 실제는 3분)
// 먼저: node build.mjs && cp -r test/xr-mock dist/
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
let fails = 0;
const ok = (c, msg) => { console.log(`  ${c ? '통과' : '실패'} ${msg}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const IDLE = 1500;

const PORT = 8768;
const srv = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  for (const [vw, vh] of [[1280, 800], [800, 1280]]) {
    const portrait = vh > vw;
    const tab = await browser.newPage({ viewport: { width: vw, height: vh } });
    const errs = []; tab.on('pageerror', (e) => errs.push(e.message));
    await tab.addInitScript(`window.__mockScene = 'dio'; window.__raimSkipScan = false; window.__raimScanIdleMs = ${IDLE};\n${mock}`);
    await tab.goto(`http://localhost:${PORT}/index.html?lite=0`);
    await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
    const vis = (id) => tab.evaluate((i) => !document.getElementById(i).hidden, id);
    const lang = () => tab.evaluate(() => document.documentElement.lang);

    if (!portrait) {
      console.log('[도안 스캔 방치]');
      await tab.click('[data-set-lang="en"]');
      await tab.click('#btnStart');
      await tab.waitForFunction(() => !document.getElementById('scan').hidden && !!document.getElementById('scanVideo').srcObject, null, { timeout: 8000 });
      ok(await lang() === 'en', '영어로 스캔 화면');
      await wait(IDLE + 700);
      ok(await vis('start') && !(await vis('scan')), '그대로 두면 처음 화면으로');
      ok(await tab.evaluate(() => !document.getElementById('scanVideo').srcObject), '카메라 꺼짐');
      ok(await lang() === 'ko', '다음 관람객을 위해 한국어로');

      console.log('[누르는 동안은 그대로]');
      await tab.click('#btnStart');
      await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 8000 });
      for (let i = 0; i < 4; i++) { await wait(IDLE * 0.6); await tab.mouse.click(vw / 2, vh / 2); }
      ok(await vis('scan'), `${(IDLE * 2.4 / 1000).toFixed(1)}초 동안 눌렀더니 스캔 화면 그대로`);
      await wait(IDLE + 700);
      ok(await vis('start') && !(await vis('scan')), '누르지 않자 처음 화면으로');

      console.log('[스캔 화면 [처음 화면]은 언어 그대로]');
      await tab.click('[data-set-lang="en"]');
      await tab.click('#btnStart');
      await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 8000 });
      await tab.click('#scanBack');
      ok(await lang() === 'en', '[처음 화면]을 누르면 영어 그대로 (같은 관람객)');
      await wait(IDLE + 700);
      ok(await vis('start'), '처음 화면에서는 시간 초과로 아무 일 없음');
      await tab.click('[data-set-lang="ko"]');
    }

    console.log(`[미리보기 방치${portrait ? ': 세로, 가로로 돌려 주세요 안내' : ''}]`);
    await tab.click('#btnStart');
    await tab.waitForFunction(() => !document.getElementById('scan').hidden, null, { timeout: 8000 });
    await tab.click('#scanSkip');
    await tab.waitForFunction(() => !document.getElementById('preview').hidden, null, { timeout: 15000 });
    ok(true, '도안 없이 기본 차 → 미리보기');
    if (portrait) {
      await tab.click('#btnGo');
      await tab.waitForFunction(() => !document.getElementById('rotate').hidden, null, { timeout: 3000 });
      ok(true, '세로에서 [이 차로 달리기] → 가로로 돌려 주세요');
    }
    await wait(IDLE + 700);
    ok(await vis('start') && !(await vis('preview')) && !(await vis('rotate')), '그대로 두면 처음 화면으로 (떠 있던 안내도 닫힘)');
    ok(!errs.length, `페이지 오류 없음${errs.length ? ': ' + errs.join(' / ') : ''}`);
    await tab.close();
  }
} finally {
  await browser.close();
  srv.kill();
}
console.log(fails ? `실패 ${fails}개` : '모두 통과');
process.exit(fails ? 1 : 0);
