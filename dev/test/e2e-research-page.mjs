// 연구 데이터 받기 화면(research.html) 시험: 시험 서버(--research)에 가짜 기록 → 브라우저에서 열쇠 넣고 ZIP 받기 → 서버 비우기
//   → 새 관람 하나 → 지난번 ZIP을 골라 다시 받으면 합쳐짐 → 보호자 요청 지우기로 그 차를 뺀 ZIP
// 먼저 node build.mjs (dist/research.html)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
const { chromium } = createRequire(import.meta.url)('playwright');

let fail = false;
const check = (ok, msg) => { console.log(ok ? '  ok ' : '  틀림', msg); if (!ok) fail = true; };
const PORT = 8772, BASE = `http://localhost:${PORT}`, TOKEN = 'test-research-token-0123';
const srv = spawn('node', [new URL('../tools/serve.mjs', import.meta.url).pathname, String(PORT), '--research'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.once('data', r));
const post = (a, body) => fetch(`${BASE}/api/show?a=${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const stat = () => fetch(`${BASE}/api/show?a=rstat`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json());
const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/' + 'A'.repeat(200);
const visit = (sid, extra = {}) => post('log', { k: 'visit', sid, dev: 'tabX', at: Date.now(), how: 'scan', own: true, dur: 30, ev: [['scanOpen', 0.2], ['end', 30, 'done']], n: {}, sec: {}, pose: [[1, 0, -100, 40, 0, 0, 10, 10, 0], [1.5, 2, -100, 40, 0, 0, 12, 10, 0]], ...extra });
const dir = mkdtempSync(join(tmpdir(), 'rpage-'));
const browser = await chromium.launch();
try {
  const added = await post('add', { vehicle: 'taxi', ext: JPG, int: JPG, sid: 'visitaaaa1', dev: 'tabX' });
  await visit('visitaaaa1', { car: added.id });
  await post('log', { k: 'home', car: added.id, at: Date.now(), days: 0.2, dur: 40, n: { save: 1 } });
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await page.goto(`${BASE}/research.html`);
  await page.fill('#token', 'wrong-token-wrong-token'); await page.click('#open');
  await page.waitForFunction(() => document.getElementById('keyErr').textContent);
  check(await page.isHidden('#dlBox') && /암호가 맞지 않아요/.test(await page.textContent('#keyErr')), '틀린 암호 → 안 열림');
  await page.fill('#token', TOKEN); await page.click('#open');
  await page.waitForSelector('#dlBox:not([hidden])');
  check(/1 \/ 300대/.test(await page.textContent('#meters')), `쌓인 양 보임 (${(await page.textContent('#meters')).replace(/\s+/g, ' ')})`);
  const get = async (btn) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(btn)]); const f = join(dir, d.suggestedFilename()); await d.saveAs(f); return { f, name: d.suggestedFilename(), z: unzipSync(readFileSync(f)) }; };
  const one = await get('#download');
  const p = (z, n) => z[`research-data/${n}`];
  check(/^research-data-\d{4}-\d\d-\d\d-\d{4}\.zip$/.test(one.name), `ZIP 이름 ${one.name}`);
  check(p(one.z, 'visits.csv') && p(one.z, 'pose.csv') && p(one.z, 'raw/visit.jsonl') && p(one.z, `images/${added.id}-ext.jpg`) && p(one.z, `images/${added.id}-int.jpg`), 'ZIP 안: CSV, raw, 도안 사진');
  const vrow = strFromU8(p(one.z, 'visits.csv')).split('\n')[1];
  check(vrow.startsWith('visitaaaa1') && vrow.includes(added.id), '관람 줄에 차 번호');
  await page.waitForSelector('#pruneBox:not([hidden])');
  await page.click('#prune'); await page.click('#prune'); // 두 번 눌러야 비움
  await page.waitForFunction(() => /비웠어요/.test(document.getElementById('pruneMsg').textContent));
  const s1 = await stat();
  check(s1.cars === 0 && s1.logs.visit === 0 && s1.logs.home === 0, '서버 비움');
  // 새 관람 → 새로 고침 → 지난번 ZIP을 골라 받기
  const kp = await post('keep', { vehicle: 'pbv', ext: JPG, sid: 'visitbbbb2', dev: 'tabX' });
  await visit('visitbbbb2');
  await page.reload(); await page.fill('#token', TOKEN); await page.click('#open'); await page.waitForSelector('#dlBox:not([hidden])');
  await page.setInputFiles('#prev', one.f);
  await page.waitForFunction(() => document.getElementById('prevInfo').textContent);
  check(/관람 1줄, 보관한 차 1대/.test(await page.textContent('#prevInfo')), `지난번 ZIP 읽음 (${await page.textContent('#prevInfo')})`);
  const two = await get('#download');
  const visits2 = strFromU8(p(two.z, 'visits.csv')).trim().split('\n').slice(1);
  check(visits2.length === 2 && p(two.z, `images/${added.id}-ext.jpg`) && p(two.z, `images/${kp.rid}-ext.jpg`), '합친 ZIP: 관람 2줄, 두 차의 사진');
  check(/이번에 새로: 관람 1줄/.test(await page.textContent('#log')), '이번에 새로 받은 양 표시');
  // 직원 기록 표시: 둘째 차(보관 번호)를 적음 → 새 ZIP의 staff.txt와 staff 칸 (그 차를 찍은 관람도). 다음에 이 ZIP을 고르면 이어 감
  await page.fill('#staffIds', kp.rid); await page.fill('#staffMemo', '직원 시험');
  const [ds] = await Promise.all([page.waitForEvent('download'), page.click('#staffAdd')]);
  const fs = join(dir, ds.suggestedFilename()); await ds.saveAs(fs);
  const zs = unzipSync(readFileSync(fs));
  const staffTxt = strFromU8(p(zs, 'staff.txt') || new Uint8Array());
  const vs = strFromU8(p(zs, 'visits.csv')).replace('\ufeff', '').trim().split('\n'), vh = vs[0].split(',');
  const stOf = (sid) => (vs.find((r) => r.startsWith(sid)) || '').split(',')[vh.indexOf('staff')];
  const cs = strFromU8(p(zs, 'cars.csv')).replace('\ufeff', '').trim().split('\n');
  check(/-staff\.zip$/.test(ds.suggestedFilename()) && staffTxt.includes(`${kp.rid}  # 직원 시험`) && stOf('visitbbbb2') === '1' && stOf('visitaaaa1') === '0' && cs.find((r) => r.startsWith(kp.rid)).endsWith(',1'), `직원 기록 표시: 그 차와 관람만 staff 1 (${await page.textContent('#staffMsg')})`);
  // 보호자 요청: 첫 차(QR 번호)를 지움 → 서버에는 이미 없지만 ZIP에서 빠짐
  await page.fill('#delIds', added.id);
  const [d3] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click('#del'); await page.click('#del'); })()]);
  const f3 = join(dir, d3.suggestedFilename()); await d3.saveAs(f3);
  const z3 = unzipSync(readFileSync(f3));
  const cars3 = strFromU8(p(z3, 'cars.csv'));
  check(/-deleted\.zip$/.test(d3.suggestedFilename()) && !cars3.includes(added.id) && cars3.includes(kp.rid) && !p(z3, `images/${added.id}-ext.jpg`) && p(z3, `images/${kp.rid}-ext.jpg`), `지운 뒤 ZIP: 그 차만 빠짐 (${await page.textContent('#delMsg')})`);
  await page.screenshot({ path: join(dir, 'research-page.png'), fullPage: true });
  console.log('  화면:', join(dir, 'research-page.png'));
} finally { await browser.close(); srv.kill(); }
console.log(fail ? '실패' : '통과');
process.exit(fail ? 1 : 0);
