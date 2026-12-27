// AR 처음 안내 팝업 3개가 차례로 뜨는지 (시험 서버 tools/serve.mjs, 가짜 ARCore, 태블릿 가로 1280x800)
//  1 표식 2개를 비춰 주세요 → [알겠어요]는 닫기만 → 표식을 알아봐 차가 나타나면 → 2 내 PBV가 도로를 달리고 있어요 → [다음] → 3 PBV에 다가가면 지붕이 열려요 → [알겠어요]
//  - 택시로 달려도 이름은 PBV, 2·3은 하나씩 따로, 차가 보이게 화면을 어둡게 하지 않음, 그림 없음
// 먼저: node build.mjs && cp -r test/xr-mock dist/   (화면 사진: test/intro-*.png 또는 인자로 준 폴더)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
const out = process.argv[2] || new URL('.', import.meta.url).pathname;
const shot = (n) => `${out}/intro-${n}.png`;
let fails = 0;
const ok = (c, msg) => { console.log(`  ${c ? '통과' : '실패'} ${msg}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PORT = 8768;
const srv = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const BASE = `http://localhost:${PORT}`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; tab.on('pageerror', (e) => errs.push(e.message)); tab.on('console', (m) => { if (process.env.DBG) console.log('[console]', m.type(), m.text().slice(0, 200)); });
  await tab.addInitScript(`window.__mockScene = 'dio'; window.__mockHold = 3; window.__raimSkipScan = false;\n${mock}`);
  await tab.goto(`${BASE}/index.html?lite=0`);
  const { MARKERS, truthLoop } = await import('./diorama-scene.mjs');
  await tab.evaluate(({ markers, path }) => { localStorage.clear(); localStorage.setItem('raim-ar-marker-config-v1', JSON.stringify({ roadMarkers: markers, path, pathStale: false })); }, { markers: MARKERS, path: truthLoop(4) });
  await tab.reload();
  await tab.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 8000 });
  await wait(500);
  const intro = () => tab.evaluate(() => { const el = document.getElementById('arIntro'); return el.hidden ? null : { step: el.dataset.step, title: document.getElementById('arIntroTitle').innerText, sub: document.getElementById('arIntroSub').innerText, btn: document.getElementById('btnArIntro').innerText, dim: getComputedStyle(el).backgroundColor }; });

  // 빈 택시 도안으로 미리보기 → [이 차로 달리기] (어느 차든 안내는 PBV)
  await tab.evaluate(() => window.__raimAR.carFlow().previewBlank('taxi'));
  await tab.waitForFunction(() => !document.getElementById('preview').hidden && !document.getElementById('btnGo').disabled, null, { timeout: 8000 });
  await tab.click('#btnGo');
  await tab.waitForFunction(() => !document.getElementById('ui').hidden, null, { timeout: 20000 });
  await wait(300);
  let s = await intro();
  ok(s && s.step === 'markers' && s.title.includes('표식'), `1 표식 안내 ("${s && s.title}")`);
  await tab.screenshot({ path: shot('1-markers') });

  await tab.click('#btnArIntro');
  await wait(300);
  ok(!(await intro()), '[알겠어요] → 표식 안내만 닫히고 다음 안내는 아직 (인식 전)');
  await tab.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 });
  await tab.waitForFunction(() => !document.getElementById('arIntro').hidden, null, { timeout: 8000 }).catch(() => {});
  s = await intro();
  ok(s && s.step === 'drive' && s.title === '내 PBV가 도로를 달리고 있어요' && s.btn === '다음', `인식 후 2 달리는 안내만 ("${s && s.title}" / [${s && s.btn}])`);
  ok(s && s.sub === '도로에 태블릿을 비춰보며 내 PBV를 찾아봐요', `2번 설명 ("${s && s.sub}")`);
  ok(s && s.dim === 'rgba(0, 0, 0, 0)', '2번은 화면을 어둡게 하지 않음');
  ok(await tab.evaluate(() => !document.querySelector('#arIntro svg') && getComputedStyle(document.querySelector('.ar-intro-pic')).display === 'none'), '2번에 그림 없음');
  await tab.screenshot({ path: shot('2-drive') });
  await tab.click('#btnArIntro');
  await wait(300);
  s = await intro();
  ok(s && s.step === 'peek' && s.title === 'PBV에 다가가면 지붕이 열려요' && s.btn === '알겠어요', `[다음] → 3 지붕 안내 ("${s && s.title}" / [${s && s.btn}])`);
  ok(s && s.sub === '도로를 달리는 PBV를 따라가보세요.\n내 PBV의 실내는 어떨까요?', `3번 설명 ("${s && s.sub.replace(/\n/g, ' / ')}")`);
  await tab.screenshot({ path: shot('3-peek') });
  await tab.click('#btnArIntro');
  await wait(1500);
  ok(!(await intro()), '[알겠어요] → 닫히고 다시 안 뜸');
  ok(errs.length === 0, `페이지 오류 없음 ${errs.join(' / ')}`);
} finally {
  await browser.close();
  srv.kill();
}
console.log(fails ? `실패 ${fails}개` : '모두 통과');
process.exit(fails ? 1 : 0);
