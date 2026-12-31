// 유아용 한 장 도안: 차마다 한 장을 꾸며 비스듬히 찍은 사진 → 앱이 한 장으로 바로 미리보기
//  - 옆면 칠(빨강 점, 가운데에서 비켜 칠함)이 양쪽 옆면에 같은 자리로 들어가는지(뒤집지 않아 글씨가 바르게).
//    택시·트럭은 차 모양만 뒤집혀서 왼쪽 옆면의 인쇄된 바퀴는 왼쪽 옆면 자리, 차체 칠(연두)도 채워짐
//  - 뒷모습 흰 차체가 옆면 주 색(차체 전체를 연두로 칠함)으로, 지붕은 차마다 기본 색, 실내(파란 상자)·이름이 들어가는지
//  - 진행 단계는 '유아용 도안 > 나만의 차 확인' 두 단계, 찍은 도안은 한 장만 보임
// 화면 사진: test/kids-*.png (또는 인자로 준 폴더)
// 먼저: node build.mjs, test/xr-mock을 dist/xr-mock으로 복사, dist/를 8765 포트로 (pdftoppm 필요)
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAR_TEMPLATES } from '../src/car-templates.js';
import { KIDS_LAYOUT } from '../src/car-kids-layout.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const mock = readFileSync(new URL('./xr-mock/mock-webxr.js', import.meta.url), 'utf8');
const out = process.argv[2] || new URL('.', import.meta.url).pathname;
const PDF = fileURLToPath(new URL('../../RAIM-AR-차도안-유아용.pdf', import.meta.url));
let fails = 0;
const ok = (c, msg) => { console.log(`  ${c ? '통과' : '실패'} ${msg}`); if (!c) fails++; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const tmp = mkdtempSync(join(tmpdir(), 'carkids-'));
const pagePng = (n) => { execFileSync('pdftoppm', ['-r', '200', '-f', String(n), '-l', String(n), '-png', '-singlefile', PDF, join(tmp, `k${n}`)]); return readFileSync(join(tmp, `k${n}.png`)).toString('base64'); };

const GREEN = [120, 200, 60], RED = [214, 40, 40], BLUE = [40, 90, 220];
// 두 장 도안(가상) 자리 → 한 장 도안 자리
const toKid = (r, x, y) => [r.ax * x + r.bx, r.ay * y + r.by];
async function photo(vehicle, b64, file) {
  const t = CAR_TEMPLATES[vehicle], L = KIDS_LAYOUT[vehicle], R = t.ext.sides[0];
  const sideR = L.ext[1], intR = L.int[0];
  // 옆면: 차체(창문 아래~회색 띠 위)를 연두로 칠하고(곱하기라 인쇄 선은 남음) 빨강 점 하나(가운데에서 30mm 앞쪽), 이름, 실내 파란 상자
  const [ex, ey] = toKid(sideR, (R.bbox[0] + R.bbox[2]) / 2 + 30, R.window[0][3] + 13);
  const body = [toKid(sideR, R.bbox[0] + 6, R.window[0][3] + 2), toKid(sideR, R.bbox[2] - 6, R.lower[0][1] - 1)];
  const I = t.int.interior, [bx, by] = toKid(intR, I[0] + 40, I[1] + 20);
  const nb = toKid(L.name, (t.ext.nameBox[0] + t.ext.nameBox[2]) / 2, (t.ext.nameBox[1] + t.ext.nameBox[3]) / 2);
  const p = await browser.newPage({ viewport: { width: 1200, height: 1500 } });
  await p.setContent('<body style="margin:0;background:#7b6a55"></body>');
  const url = await p.evaluate(async ({ b64, GREEN, RED, BLUE, ex, ey, body, bx, by, nb, s }) => {
    const bm = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const cv = document.createElement('canvas'); cv.width = bm.width; cv.height = bm.height;
    const ctx = cv.getContext('2d'); ctx.drawImage(bm, 0, 0);
    ctx.scale(bm.width / 210, bm.width / 210);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = `rgb(${GREEN})`; ctx.fillRect(body[0][0], body[0][1], body[1][0] - body[0][0], body[1][1] - body[0][1]);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgb(${RED})`; ctx.beginPath(); ctx.ellipse(ex, ey, 10, 4.5, 0, 0, 7); ctx.fill();
    ctx.fillStyle = `rgb(${BLUE})`; ctx.fillRect(bx, by, 50 * s, 30 * s);
    ctx.fillStyle = '#111'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('하늘 차', nb[0], nb[1]);
    ctx.font = 'bold 9px sans-serif'; ctx.fillText('ABC 123', (body[0][0] + body[1][0]) / 2 - 15, (body[0][1] + body[1][1]) / 2 - 1); // 옆면 글씨 (반대쪽에서도 바르게)
    return cv.toDataURL('image/png');
  }, { b64, GREEN, RED, BLUE, ex, ey, body, bx, by, nb, s: intR.ax });
  await p.setContent(`<style>body{margin:0;background:#7b6a55;width:1200px;height:1500px;overflow:hidden;perspective:1600px}
    img{position:absolute;left:190px;top:170px;width:820px;transform:rotateX(18deg) rotateZ(5deg) rotateY(8deg);box-shadow:0 20px 60px rgba(0,0,0,.4)}
    .tint{position:absolute;inset:0;background:radial-gradient(ellipse at 30% 20%,rgba(255,200,120,.25),rgba(80,60,20,.22));mix-blend-mode:multiply}</style>
    <img src="${url}"><div class="tint"></div>`);
  await p.waitForTimeout(300);
  const buf = await p.screenshot({ type: 'png' });
  await p.screenshot({ path: `${out}/${file}` });
  await p.close();
  return buf.toString('base64');
}

const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.addInitScript(`window.__mockScene = 'dio'; window.__mockHold = 3; window.__raimSkipScan = false;\n${mock}`);
await page.goto('http://localhost:8765/?lite=0');
await page.waitForFunction(() => !document.getElementById('btnStart').disabled);
const scanPhoto = (b64) => page.evaluate(async (b64) => {
  const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
  const ctx = cv.getContext('2d'); ctx.drawImage(bmp, 0, 0);
  return window.__raimAR.carFlow().scanImageData(ctx.getImageData(0, 0, cv.width, cv.height));
}, b64);
const near = (a, b, tl) => Math.hypot(...a.map((v, i) => v - b[i])) < tl;

for (const [n, vehicle] of ['pbv', 'taxi', 'truck'].entries()) {
  console.log(`[${vehicle}]`);
  const t = CAR_TEMPLATES[vehicle], R = t.ext.sides[0], Ls = t.ext.sides[1];
  const shot = await photo(vehicle, pagePng(n + 1), `kids-0-photo-${vehicle}.png`);
  await page.evaluate(() => { for (const id of ['preview', 'scan']) document.getElementById(id).hidden = true; });
  await page.click('#btnStart').catch(() => {});
  await page.evaluate(() => window.__raimAR.carFlow().open());
  await page.waitForFunction(() => !document.getElementById('scan').hidden);
  const r = await scanPhoto(shot);
  ok(r.ok && r.vehicle === vehicle && r.page === 'kid', `${vehicle} 유아용 도안 찾음 (표식 ${r.found}, 귀퉁이 오차 ${r.err && r.err.toFixed(2)}px)`);
  await page.waitForFunction(() => !document.getElementById('preview').hidden, null, { timeout: 15000 });
  // 왼쪽 옆면에서 빨강 점이 있어야 할 자리: PBV는 같은 x, 택시·트럭은 좌우 뒤집힌 x
  const xR = (R.bbox[0] + R.bbox[2]) / 2 + 30, yR = R.window[0][3] + 13, dyL = Ls.bbox[1] - R.bbox[1];
  const xL = xR, xLwrong = (Ls.bbox[0] + Ls.bbox[2]) - xR; // 아이 그림은 뒤집지 않음
  // 바퀴 덮개(회색 띠): 타이어 위 꼭대기에서 1.2mm 위 (연두 칠 상자가 덮는 높이)
  //  트럭은 양쪽 바퀴 자리가 달라, 오른쪽에서는 흰 종이(칠한 곳)인 (37, 142)mm가 왼쪽에서는 덮개 자리
  const archL = [...Ls.tires.map((c) => [c.cx, c.cy - c.r - 1.2]), ...(vehicle === 'truck' ? [[37, 142 + (Ls.bbox[1] - R.bbox[1])]] : [])];
  const hubL = Ls.hubs.map((c) => [c.cx, c.cy]), bodyL = [(Ls.bbox[0] + Ls.bbox[2]) / 2 - 20, Ls.window[0][3] + 6];
  const info = await page.evaluate(({ xR, yR, xL, xLwrong, yL, back, I, hubL, bodyL, archL }) => {
    const p = window.__raimAR.carFlow().painted;
    const at = (cv, x, y) => { const d = cv.getContext('2d').getImageData(Math.round(x * 4) - 2, Math.round(y * 4) - 2, 5, 5).data; const s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) s[j] += d[i + j]; return s.map((v) => Math.round(v / 25)); };
    const nc = p.nameCanvas;
    let dark = 0;
    if (nc) { const d = nc.getContext('2d').getImageData(0, 0, nc.width, nc.height).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] < 250) dark++; }
    const steps = [...document.querySelectorAll('#previewSteps .st')].map((li) => `${li.className.replace('st ', '')}:${li.querySelector('.st-label').lastChild.textContent}`).join(' > ');
    return {
      right: at(p.ext, xR, yR), left: at(p.ext, xL, yL), leftWrong: at(p.ext, xLwrong, yL),
      back: at(p.int, back[0], back[1]), blue: at(p.int, I[0] + 65, I[1] + 35), roof: p.roof, roofPicked: p.roofPicked,
      dark, steps, flat2: document.getElementById('previewFlat2').hidden,
      hubs: hubL.map(([x, y]) => at(p.ext, x, y)), bodyL: at(p.ext, bodyL[0], bodyL[1]), arch: archL.map(([x, y]) => at(p.ext, x, y)),
    };
  }, { xR, yR, xL, xLwrong, yL: yR + dyL, hubL, bodyL, archL, back: [(t.int.views[1].bbox[0] + t.int.views[1].bbox[2]) / 2, t.int.views[1].lower[0][1] - 4], I: t.int.interior });
  ok(near(info.right, RED, 95), `오른쪽 옆면 빨강 rgb(${info.right})`);
  ok(near(info.left, RED, 95) && !near(info.leftWrong, RED, 95), `왼쪽 옆면 빨강이 같은 자리(뒤집지 않음) rgb(${info.left}) (뒤집힌 자리 rgb(${info.leftWrong}))`);
  ok(info.hubs.every((c) => near(c, [204, 204, 204], 40)), `왼쪽 옆면 바퀴 휠은 왼쪽 옆면 자리 ${info.hubs.map((c) => `rgb(${c})`).join(' ')}`);
  ok(near(info.bodyL, GREEN, 90), `왼쪽 옆면 차체 칠(연두) rgb(${info.bodyL})`);
  if (!t.both) ok(info.arch.every((c) => near(c, [138, 145, 155], 30)), `왼쪽 옆면 인쇄된 바퀴 덮개는 그대로 ${info.arch.map((c) => `rgb(${c})`).join(' ')}`);
  ok(near(info.back, GREEN, 90), `뒷모습 차체가 옆면 주 색(연두) rgb(${info.back})`);
  ok(!info.roofPicked && info.roof === t.roof, `지붕은 기본 색 ${info.roof}`);
  ok(near(info.blue, BLUE, 95), `실내 파란 상자 rgb(${info.blue})`);
  ok(info.dark > 200, `이름 글씨 그림 (어두운 점 ${info.dark})`);
  ok(info.steps === 'done:유아용 도안 > current:나만의 차 확인' && info.flat2, `진행 단계 ${info.steps}, 찍은 도안 한 장만`);
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__raimAR.carFlow().setPreviewAngle(-2.1));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/kids-1-preview-${vehicle}.png` });
  await page.evaluate(() => window.__raimAR.carFlow().setPreviewAngle(2.6)); // 반대쪽 옆면과 뒷모습
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/kids-2-other-side-${vehicle}.png` });
}
ok(!errs.length, `페이지 오류 없음 ${errs.join(' / ')}`);
await browser.close();
console.log(fails ? `실패 ${fails}개` : '모두 통과');
process.exit(fails ? 1 : 0);
