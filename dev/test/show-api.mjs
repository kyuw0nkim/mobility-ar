// 내 차 자랑하기 서버(api/show.cjs): 올리기·목록·사진·지우기·암호·잘못된 입력, 저장소 없을 때 503
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
const { makeHandler, memoryRedis } = createRequire(import.meta.url)('../api/show.cjs');
let fail = false;
const check = (ok, msg) => { console.log(ok ? '  ok ' : '  틀림', msg); if (!ok) fail = true; };
const redis = memoryRedis();
const api = makeHandler(() => redis, { pin: () => '4300' });
let ipN = 0;
async function call(method, url, body, ip) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url, headers: { 'x-forwarded-for': ip || `10.0.0.${++ipN}` }, socket: {} });
  const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
  await api(req, res);
  const ct = res.h['content-type'] || '';
  return { code: res.statusCode, h: res.h, json: ct.startsWith('application/json') ? JSON.parse(res.body) : null, raw: res.body };
}
const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/' + 'A'.repeat(200);
const r1 = await call('POST', '/api/show?a=add', { vehicle: 'taxi', ext: 'data:image/jpeg;base64,' + JPG, int: null });
check(r1.code === 200 && /^[a-z0-9]{10}$/.test(r1.json.id), `올리기 → id ${r1.json && r1.json.id}`);
const r2 = await call('POST', '/api/show?a=add', { vehicle: 'truck', ext: JPG, int: JPG });
const l = await call('GET', '/api/show?a=list');
check(l.code === 200 && l.json.cars.length === 2 && l.json.cars[0].id === r2.json.id && l.json.ver === 2, `목록: 새 것부터 2대, ver ${l.json.ver}`);
const same = await call('GET', `/api/show?a=list&since=${l.json.ver}`);
check(same.json.same === true && !same.json.cars, '바뀐 것 없으면 same만 (저장소 명령 1개)');
check(Array.isArray((await call('GET', `/api/show?a=list&since=${l.json.ver - 1}`)).json.cars), '바뀌었으면 목록 전체');
const img = await call('GET', `/api/show?a=img&id=${r1.json.id}&k=ext`);
check(img.code === 200 && img.h['content-type'] === 'image/jpeg' && img.raw.length > 100, '사진 받기 (JPEG)');
check((await call('GET', `/api/show?a=img&id=${r1.json.id}&k=int`)).code === 404, '없는 쪽 사진 → 404');
const car = await call('GET', `/api/show?a=car&id=${r2.json.id}`);
check(car.code === 200 && car.json.vehicle === 'truck' && car.json.keepDays === 7, '차 정보 (집에서 보기)');
check((await call('POST', '/api/show?a=add', { vehicle: 'ufo', ext: JPG })).code === 400, '모르는 차 종류 → 400');
check((await call('POST', '/api/show?a=add', { vehicle: 'taxi', ext: 'iVBORw0KGgo=' })).code === 400, 'JPEG 아님 → 400');
check((await call('POST', '/api/show?a=add', { vehicle: 'taxi' })).code === 400, '사진 없음 → 400');
{ // 손글씨 이름 그림(PNG)도 같이
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const rn = await call('POST', '/api/show?a=add', { vehicle: 'pbv', ext: JPG, name: PNG, dev: 'tabN' }, '7.7.7.7');
  const cn = await call('GET', `/api/show?a=car&id=${rn.json.id}`);
  const im = await call('GET', `/api/show?a=img&id=${rn.json.id}&k=name`);
  check(rn.code === 200 && cn.json.name === true && im.code === 200 && im.h['content-type'] === 'image/png', '이름 그림(PNG)을 저장하고 돌려줌');
  check((await call('POST', '/api/show?a=add', { vehicle: 'pbv', ext: JPG, name: 'data:image/png;base64,/9j/xx', dev: 'tabM' }, '7.7.7.8')).code === 400, '이름이 PNG 아님 → 400');
}
check((await call('POST', '/api/show?a=add', { vehicle: 'taxi', ext: JPG, dev: 'tabA' }, '9.9.9.9')).code === 200 && (await call('POST', '/api/show?a=add', { vehicle: 'taxi', ext: JPG, dev: 'tabA' }, '9.9.9.9')).code === 429, '같은 기기에서 연달아 → 429');
check((await call('POST', '/api/show?a=add', { vehicle: 'taxi', ext: JPG, dev: 'tabB' }, '9.9.9.9')).code === 200, '같은 전시장(같은 ip)의 다른 태블릿은 바로 보내도 됨');
check((await call('POST', '/api/show?a=del', { id: r1.json.id, pin: '1111' })).code === 403, '틀린 암호로 지우기 → 403');
check((await call('POST', '/api/show?a=del', { id: r1.json.id, pin: '4300' })).code === 200, '지우기');
check((await call('GET', `/api/show?a=car&id=${r1.json.id}`)).code === 404 && !(await call('GET', '/api/show?a=list')).json.cars.some((c) => c.id === r1.json.id), '지운 차: 목록·집에서 보기 모두 없음');
check((await call('GET', '/api/show?a=car&id=../../x')).code === 400, '이상한 id → 400');
const c = await call('POST', '/api/show?a=clear', { pin: '4300' });
check(c.code === 200 && (await call('GET', '/api/show?a=list')).json.cars.length === 0, `모두 지우기 (${c.json.n}대)`);
const none = makeHandler(() => null);
const res = { setHeader() {}, end(b) { this.b = b; } };
await none(Object.assign(Readable.from([]), { method: 'GET', url: '/api/show?a=list', headers: {} }), res);
check(res.statusCode === 503, '저장소 연결 전 → 503');
console.log(fail ? '실패' : '통과');
if (fail) process.exit(1);
