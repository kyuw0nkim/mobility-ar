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
check(!(await call('GET', '/api/show?a=list')).json.cars.some((c) => c.id === r1.json.id), '지운 차: 퍼레이드 목록에서 빠짐');
check((await call('GET', `/api/show?a=car&id=${r1.json.id}`)).code === 200 && (await call('GET', `/api/show?a=img&id=${r1.json.id}&k=ext`)).code === 200, '지운 차: 집에서 보기(차 정보·사진)는 7일 동안 그대로');
check((await call('GET', '/api/show?a=car&id=../../x')).code === 400, '이상한 id → 400');
const c = await call('POST', '/api/show?a=clear', { pin: '4300' });
check(c.code === 200 && (await call('GET', '/api/show?a=list')).json.cars.length === 0, `모두 지우기 (${c.json.n}대)`);
check((await call('GET', `/api/show?a=car&id=${r2.json.id}`)).code === 200, '모두 지우기 뒤에도 집에서 보기는 그대로');

// 연구용 기록: 꺼져 있으면 아무것도 안 남김, 켜면 올라온 차 모두 보관함에, 기록은 열쇠로만 읽음
{
  const TOKEN = 'research-token-0123456789';
  let on = false;
  const r2 = memoryRedis();
  const api2 = makeHandler(() => r2, { pin: () => '4300', research: () => on, token: () => TOKEN });
  let n2 = 0;
  const call2 = async (method, url, body, { ip, auth } = {}) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { method, url, headers: { 'x-forwarded-for': ip || `10.1.0.${++n2}`, ...(auth ? { authorization: auth } : {}) }, socket: {} });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
    await api2(req, res);
    const ct = res.h['content-type'] || '';
    return { code: res.statusCode, h: res.h, json: ct.startsWith('application/json') ? JSON.parse(res.body) : null, raw: res.body };
  };
  const A = { auth: `Bearer ${TOKEN}` };
  const dump = async () => [...(await r2([['LRANGE', 'rarch:list', 0, -1], ['LRANGE', 'rlog:visit', 0, -1]]))];
  check((await call2('GET', '/api/show?a=list')).json.research === false, '꺼짐: 목록에 research false');
  const off = await call2('POST', '/api/show?a=add', { vehicle: 'taxi', ext: JPG, sid: 'abc123def0' });
  const offLog = await call2('POST', '/api/show?a=log', { k: 'visit', sid: 'abc123def0', ev: [['go', 1]] });
  const [arch0, log0] = await dump();
  check(off.code === 200 && !off.json.archived && offLog.json.off === true && arch0.length === 0 && log0.length === 0, '꺼짐: 보관함·기록 모두 비어 있음');
  check((await call2('POST', '/api/show?a=keep', { vehicle: 'taxi', ext: JPG, sid: 'abc123def0' })).json.off === true && (await dump())[0].length === 0, '꺼짐: 찍은 차 보관(keep)도 안 받음');
  on = true;
  check((await call2('GET', '/api/show?a=list')).json.research === true, '켜짐: 목록에 research true');
  const yes = await call2('POST', '/api/show?a=add', { vehicle: 'pbv', ext: JPG, int: JPG, sid: 'abc123def0', dev: 'r1' });
  const no = await call2('POST', '/api/show?a=add', { vehicle: 'truck', ext: JPG, dev: 'r2' });
  check(yes.json.archived === true && no.json.archived === true, '켜짐: 올라온 차 모두 보관함에');
  check((await call2('GET', `/api/show?a=car&id=${yes.json.id}`)).json.research === true, '집에서 보기 차 정보에도 research');
  check((await call2('POST', '/api/show?a=log', { k: 'visit', sid: 'abc123def0', dur: 95, ev: [['scan', 0], ['go', 40]], pose: [[41, 12, -60, 45]] })).json.ok === true, '관람 기록 받기');
  check((await call2('POST', '/api/show?a=log', { k: 'home', car: yes.json.id, inside: 2 })).json.ok === true, '집에서 보기 기록 받기');
  check((await call2('POST', '/api/show?a=log', { k: 'hack' })).code === 400, '모르는 기록 종류 → 400');
  check((await call2('POST', '/api/show?a=log', { k: 'visit', junk: 'x'.repeat(210 * 1024) })).code === 413, '너무 큰 기록 → 413');
  let last = 0;
  for (let i = 0; i < 125; i++) last = (await call2('POST', '/api/show?a=log', { k: 'show', ev: 'tap' }, { ip: '5.5.5.5' })).code;
  check(last === 429, '같은 곳에서 1분에 너무 많이 → 429');
  check((await call2('GET', '/api/show?a=rlist&what=visit')).code === 403, '열쇠 없이 읽기 → 403');
  check((await call2('GET', '/api/show?a=rlist&what=visit', null, { auth: 'Bearer 4300' })).code === 403, '관리자 암호로는 못 읽음');
  const lv = await call2('GET', '/api/show?a=rlist&what=visit', null, A);
  check(lv.code === 200 && lv.json.total === 1 && lv.json.items[0].dur === 95 && lv.json.items[0].ts > 0 && !JSON.stringify(lv.json).includes('10.1.0'), '열쇠로 관람 기록 읽기 (ip 없음)');
  const lc = await call2('GET', '/api/show?a=rlist&what=cars', null, A);
  check(lc.json.total === 2 && lc.json.items[0].id === yes.json.id && lc.json.items[0].sid === 'abc123def0' && !lc.json.items[1].sid, '보관한 차 목록 (관람 기록 번호와 이어짐)');
  // 찍은 차는 자랑하기를 안 해도 보관 (keep) → 자랑하기하면 그 항목에 퍼레이드 번호(car)만 붙음
  const kp = await call2('POST', '/api/show?a=keep', { vehicle: 'taxi', ext: JPG, sid: 'kk11kk22kk', dev: 'r3' });
  const kp2 = await call2('POST', '/api/show?a=keep', { vehicle: 'pbv', int: JPG, dev: 'r4' });
  check(kp.json.ok && /^[a-z0-9]{10}$/.test(kp.json.rid) && kp2.json.rid && (await call2('POST', '/api/show?a=keep', { vehicle: 'bus', ext: JPG })).code === 400, '찍은 차 보관 (자랑하기 없이), 이상한 차 종류 → 400');
  const kList = (await call2('GET', '/api/show?a=list')).json.cars.map((c) => c.id);
  check(!kList.includes(kp.json.rid) && (await call2('GET', `/api/show?a=car&id=${kp.json.rid}`)).code === 404, '찍기만 한 차는 퍼레이드·QR에 안 올라감');
  const kb = await call2('POST', '/api/show?a=add', { vehicle: 'taxi', ext: JPG, sid: 'kk11kk22kk', rid: kp.json.rid, dev: 'r5' });
  const lk = (await call2('GET', '/api/show?a=rlist&what=cars', null, A)).json;
  const kItem = lk.items.find((c) => c.id === kp.json.rid);
  check(kb.json.archived && lk.total === 4 && kItem && kItem.car === kb.json.id && kItem.sid === 'kk11kk22kk' && !lk.items.some((c) => c.id === kb.json.id), '자랑하기: 보관함에 새로 안 넣고 찍을 때 보관한 그 차에 퍼레이드 번호를 붙임');
  check(lk.items.find((c) => c.id === yes.json.id).car === yes.json.id, 'rid 없이 보낸 차는 그대로 보관 (car = 자기 번호)');
  const rq = await call2('POST', '/api/show?a=rdel', { ids: [kb.json.id] }, A);
  check(rq.json.n === 1 && rq.json.ids[0] === kp.json.rid && (await call2('GET', `/api/show?a=rimg&id=${kp.json.rid}&k=ext`, null, A)).code === 404, '보호자가 아는 QR 번호로 지우기 → 그 보관 항목이 지워짐');
  await call2('POST', '/api/show?a=rdel', { ids: [kp2.json.rid] }, A);
  const ri = await call2('GET', `/api/show?a=rimg&id=${yes.json.id}&k=int`, null, A);
  check(ri.code === 200 && ri.h['content-type'] === 'image/jpeg' && ri.h['cache-control'] === 'no-store', '보관한 도안 사진 받기');
  // 퍼레이드에서 지우거나 7일이 지나도 보관함은 남음
  await call2('POST', '/api/show?a=clear', { pin: '4300' });
  check(!(await call2('GET', '/api/show?a=list')).json.cars.some((c) => c.id === yes.json.id) && (await call2('GET', `/api/show?a=rimg&id=${yes.json.id}&k=ext`, null, A)).code === 200, '퍼레이드 모두 지우기 뒤에도 보관함은 그대로');
  check((await call2('POST', '/api/show?a=rdel', { all: true })).code === 403, '열쇠 없이 보관함 지우기 → 403');
  const rd = await call2('POST', '/api/show?a=rdel', { ids: [yes.json.id] }, A);
  check(rd.json.n === 1 && (await call2('GET', '/api/show?a=rlist&what=cars', null, A)).json.total === 1 && (await call2('GET', `/api/show?a=rimg&id=${yes.json.id}&k=ext`, null, A)).code === 404, '보관한 차 지우기 (보호자 요청)');
  const tryTok = async (tok, sent, r = memoryRedis()) => {
    const h = makeHandler(() => r, { research: () => true, token: () => tok });
    const rs = { h: {}, setHeader() {}, end(b) { this.b = b; } };
    await h(Object.assign(Readable.from([]), { method: 'GET', url: '/api/show?a=rstat', headers: { authorization: `Bearer ${sent}` } }), rs);
    return rs.statusCode;
  };
  check(await tryTok('2512', '2512') === 200, '짧은 연구 암호(4자)도 열림');
  check(await tryTok('abc', 'abc') === 403, '3자 이하 암호는 아예 안 열림');
  check(await tryTok('4300', '4300') === 403, '연구 암호를 관리자 암호 4300으로 두면 안 열림');
  const rl = memoryRedis();
  for (let i = 0; i < 20; i++) await tryTok('2512', String(1000 + i), rl);
  check(await tryTok('2512', '2512', rl) === 429, '한 시간에 20번 틀리면 맞는 암호도 잠김');
}
// 무료 저장소를 지키는 상한·쌓인 양·내려받은 만큼 비우기
{
  const TOKEN = 'research-token-0123456789';
  const r3 = memoryRedis();
  const api3 = makeHandler(() => r3, { research: () => true, token: () => TOKEN, maxCars: () => 2, maxLogs: (k) => (k === 'visit' ? 3 : 100) });
  let n3 = 0;
  const call3 = async (method, url, body, auth) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { method, url, headers: { 'x-forwarded-for': `10.3.0.${++n3}`, ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}) }, socket: {} });
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
    await api3(req, res);
    return { code: res.statusCode, json: JSON.parse(res.body) };
  };
  const adds = [];
  for (let i = 0; i < 3; i++) adds.push((await call3('POST', '/api/show?a=add', { vehicle: 'taxi', ext: JPG, dev: `c${i}` })).json);
  check(adds[0].archived && adds[1].archived && !adds[2].archived && adds[2].archiveFull && adds[2].id, '보관함 상한(2대): 3번째는 퍼레이드에만 올라가고 보관 안 함');
  check((await call3('POST', '/api/show?a=keep', { vehicle: 'pbv', ext: JPG })).json.full === true, '보관함 상한: 찍은 차 보관도 멈춤');
  const logs = [];
  for (let i = 0; i < 4; i++) logs.push((await call3('POST', '/api/show?a=log', { k: 'visit', i })).json);
  check(logs.slice(0, 3).every((x) => x.ok) && logs[3].full === true, '관람 기록 상한(3줄): 4번째는 받지 않음');
  const st = (await call3('GET', '/api/show?a=rstat', null, true)).json;
  check(st.cars === 2 && st.logs.visit === 3 && st.max.cars === 2 && st.max.visit === 3, `쌓인 양 rstat (차 ${st.cars}/${st.max.cars}, 관람 ${st.logs.visit}/${st.max.visit})`);
  check((await call3('GET', '/api/show?a=rstat')).code === 403 && (await call3('POST', '/api/show?a=rprune', { logs: { visit: 2 } })).code === 403, '열쇠 없이 rstat·rprune → 403');
  await call3('POST', '/api/show?a=log', { k: 'visit', i: 9 }); // 꽉 차서 버려짐
  const pr = await call3('POST', '/api/show?a=rprune', { logs: { visit: 2 }, cars: [adds[0].id] }, true);
  const left = (await call3('GET', '/api/show?a=rlist&what=visit', null, true)).json;
  const st2 = (await call3('GET', '/api/show?a=rstat', null, true)).json;
  check(pr.json.ok && left.items.length === 1 && left.items[0].i === 2 && st2.cars === 1, '내려받은 앞쪽 2줄과 그 차만 비움 (뒤 줄은 남음)');
  check((await call3('POST', '/api/show?a=log', { k: 'visit', i: 10 })).json.ok === true && (await call3('POST', '/api/show?a=add', { vehicle: 'pbv', ext: JPG, dev: 'c9' })).json.archived === true, '비운 뒤 다시 모음');
  check((await call3('POST', '/api/show?a=rprune', { logs: { visit: -1 } }, true)).code === 400 && (await call3('POST', '/api/show?a=rprune', { cars: ['../x'] }, true)).code === 400, '이상한 rprune → 400');
}
const none = makeHandler(() => null);
const res = { setHeader() {}, end(b) { this.b = b; } };
await none(Object.assign(Readable.from([]), { method: 'GET', url: '/api/show?a=list', headers: {} }), res);
check(res.statusCode === 503, '저장소 연결 전 → 503');
console.log(fail ? '실패' : '통과');
if (fail) process.exit(1);
