// 지도 점검 시험 (가짜 ARCore, A4 시트 마커 6개): 지도에서 마커 3을 2cm 틀리게, 마커 5를 'ARCore로만 정한 마커'로 두고
// 관리자 화면이 3번을 '어긋남', 5번을 'ARCore로만'으로 찾아 표시하는지, 나머지는 맞다고 보는지.
// 먼저: node build.mjs, dist/를 8765 포트로 띄우고 test/xr-mock을 dist/xr-mock으로 복사
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG } from '../src/config.js';
import { STORE_KEY } from '../src/store.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
const rm = DEFAULT_CONFIG.roadMarkers.map((m) => (m.id === 3 ? { ...m, x: m.x + 2 } : m.id === 5 ? { ...m, q: 'arcore' } : m));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 412, height: 860 } });
await page.addInitScript("window.__raimAutoAdmin = '4300';");
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errs.push(m.text()); });
await page.addInitScript(mock);
await page.goto('http://localhost:8765/index.html?lite=0');
await page.evaluate(({ k, rm }) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify({ roadMarkers: rm })); }, { k: STORE_KEY, rm });
await page.reload();
await page.waitForFunction(() => !document.getElementById('btnStart').disabled, null, { timeout: 5000 });
await page.click('#btnStart');
await page.waitForFunction(() => window.__raimAR.state.ready, null, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(6000);
const st = await page.evaluate(() => window.__raimAR.state);
const mc = st.mapCheck;
console.log('지도 점검:', Object.entries(mc).map(([id, o]) => `${id}번 ${o.d.toFixed(2)}cm(${o.grade})`).join(' · '));
console.log('안내:', await page.textContent('#status'));
const inked = await page.evaluate(() => { const c = document.getElementById('dbg'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
console.log('화면 표시(마커 테두리·글) 픽셀:', inked, '· errors:', errs);
let fail = !st.ready || errs.length > 0 || inked < 100;
if (!mc[3] || !(mc[3].d > 1.3 && mc[3].d < 3) || !['warn', 'bad'].includes(mc[3].grade)) fail = true;
if (!mc[5] || mc[5].grade !== 'arcore') fail = true;
for (const id of [0, 1, 2, 4]) if (!mc[id] || mc[id].d > 1 || mc[id].grade !== 'ok') fail = true;
if (!/지도 점검/.test(await page.textContent('#status'))) fail = true;
await page.screenshot({ path: new URL('./e2e-ar-mapcheck.png', import.meta.url).pathname });
await browser.close();
console.log(fail ? '실패' : '통과');
if (fail) process.exit(1);
