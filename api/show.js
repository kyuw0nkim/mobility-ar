// 내 차 자랑하기 서버 (Vercel 함수: 사이트에는 /api/show 로 올라감. build.mjs --publish가 ../api/show.js로 복사)
//
// 저장소: Upstash Redis (Vercel → Storage → Upstash for Redis 연결 시 KV_REST_API_URL·KV_REST_API_TOKEN이 생김).
// 연결이 안 돼 있으면 모든 요청이 503 → 태블릿은 [내 차 자랑하기]를 숨기고, 모니터는 '서버 연결 전' 안내.
//
//  GET  ?a=list[&since=ver] 최근 차 목록 (since가 지금 ver와 같으면 {same: true}만) [{id, vehicle, t}] (새 것부터, 최대 LIST_N대) + ver(바뀔 때마다 +1)
//  GET  ?a=car&id=         차 하나의 정보 (집에서 보기)
//  GET  ?a=img&id=&k=ext|int|name  도안 사진 (JPEG) · 차 이름 그림 (투명 PNG). 한 번 올라가면 안 바뀌므로 오래 캐시
//  POST ?a=add  {vehicle, ext, int, name?, dev}   (ext·int: JPEG base64 또는 data URL, 하나는 있어야 함. name: 오려 낸 손글씨 이름 PNG data URL, 없어도 됨) → {id}
//  POST ?a=del  {id, pin}    관리자: 차 하나를 퍼레이드에서 빼기 (집에서 보기 링크는 7일이 될 때까지 그대로)
//  POST ?a=clear {pin}       관리자: 모두 퍼레이드에서 빼기 (집에서 보기 링크는 그대로)
//
// 보관: 차마다 KEEP_DAYS일 뒤 저절로 사라짐. 저장하는 것은 도안 사진 두 장, 그 사진에서 오려 낸 손글씨 이름 그림, 차 종류뿐.
//
// 연구용 기록 (환경 변수 RESEARCH_KEEP=1 일 때만. 꺼져 있으면 아래는 아무것도 저장하지 않음):
//  · 목록·차 정보에 research: true → 태블릿은 관람 기록, 집에서 보기·모니터는 기록을 보냄
//  · 도안을 찍은 차는 [자랑하기]와 상관없이 모두 만료 없는 보관함(rarch:*)에 씀 (비식별 자료라 따로 동의를 받지 않음, 2026-12-17 결정). 퍼레이드·QR은 그대로 7일 (보관함은 읽지 않음)
//  POST ?a=keep {vehicle, ext, int, name?, sid?, dev}   찍은 차를 보관함에만 (미리보기가 뜰 때 태블릿이 보냄) → {rid}
//  POST ?a=add 에 rid가 있으면 그 보관함 항목에 퍼레이드 차 번호(car)만 덧붙임. 없으면(보관이 실패했거나 예전 태블릿) 그 차를 새로 보관
//  POST ?a=log {k: visit|home|show, ...}   관람 기록 한 줄 (이름·IP는 저장하지 않음) → rlog:<k> 목록 끝에
//  연구용 읽기·지우기 (머리글 Authorization: Bearer <RESEARCH_TOKEN>, 4자 이상. 관리자 암호 4300으로는 안 열림. 한 시간에 20번 틀리면 잠김):
//  GET  ?a=rlist&what=visit|home|show|cars&start=0&n=500   기록 또는 보관한 차 목록 (오래된 것부터)
//  GET  ?a=rimg&id=&k=ext|int|name                         보관한 도안 사진
//  POST ?a=rdel {ids: [...]} 또는 {all: true}              보관한 차 지우기 (보호자 요청·보관 기간 끝). id는 보관 번호나 퍼레이드·QR 차 번호 → {n, ids: 지운 보관 번호}
//  GET  ?a=rstat                                           쌓인 양과 상한
//  POST ?a=rprune {logs: {visit: n, home: n, show: n}, cars: [...]}  내려받은 만큼 서버에서 비우기 (앞에서 n줄, 그 차들)
// 무료 저장소(250MB)를 퍼레이드와 나눠 쓰므로 상한을 둠: 넘으면 더 모으지 않고(퍼레이드는 그대로) 내려받기 --prune으로 비우면 다시 모음.
//  RESEARCH_MAX_CARS (기본 300대, 한 대 약 0.3MB → 약 90MB), RESEARCH_MAX_VISITS (기본 3000줄, 한 줄 약 15KB → 약 45MB)
'use strict';

const KEEP_DAYS = 7;
const KEEP_S = KEEP_DAYS * 86400;
const LIST_N = 40; // 목록으로 돌려주는 최근 차 수 (모니터는 그중 최근 12대만 달림)
const MAX_IMG = 700 * 1024; // base64 글자 수 (사진 한 장 약 500KB까지)
const MAX_NAME = 400 * 1024; // 이름 그림 (보통 20~80KB)
const VEHICLES = ['pbv', 'taxi', 'truck'];
const ID_RE = /^[a-z0-9]{10}$/;
const LOG_KINDS = ['visit', 'home', 'show'];
const MAX_LOG = 200 * 1024; // 기록 한 줄 (태블릿 동선 20분이 약 100KB)
const LOG_PER_MIN = 120; // 같은 곳에서 1분에 보낼 수 있는 기록 수 (장난 막기)
const SID_RE = /^[a-z0-9]{6,16}$/;
const LOG_MAX = { visit: 3000, home: 20000, show: 20000 }; // 줄 수 상한 (visit은 RESEARCH_MAX_VISITS로 바꿈)
const ARCH_MAX = 300; // 보관함 차 수 상한 (RESEARCH_MAX_CARS)

function makeId() {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = require('crypto').randomBytes(10);
  let s = '';
  for (let i = 0; i < 10; i++) s += a[b[i] % a.length];
  return s;
}
const b64 = (s) => {
  if (typeof s !== 'string' || !s) return null;
  const m = /^data:image\/jpeg;base64,(.*)$/.exec(s);
  const v = m ? m[1] : s;
  if (v.length > MAX_IMG || !/^\/9j\/[A-Za-z0-9+/=]+$/.test(v)) return undefined; // JPEG 아니거나 너무 큼
  return v;
};
const png64 = (s) => { // 손글씨 이름 그림 (없으면 null, 이상하면 undefined)
  if (s === undefined || s === null || s === '') return null;
  const m = typeof s === 'string' && /^data:image\/png;base64,(.*)$/.exec(s);
  if (!m || m[1].length > MAX_NAME || !/^iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(m[1])) return undefined;
  return m[1];
};

// Upstash REST: 명령 여러 개를 한 번에 (pipeline)
function upstash() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return async (cmds) => {
    const r = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds),
    });
    if (!r.ok) throw new Error(`저장소 오류 ${r.status}`);
    const out = await r.json();
    return out.map((x) => { if (x.error) throw new Error(x.error); return x.result; });
  };
}

// 시험용: 메모리 안의 작은 Redis (필요한 명령만)
function memoryRedis() {
  const kv = new Map(); // key → {v, exp}
  const live = (k) => { const e = kv.get(k); if (!e) return undefined; if (e.exp && e.exp < Date.now()) { kv.delete(k); return undefined; } return e.v; };
  const run = ([cmd, ...a]) => {
    switch (cmd.toUpperCase()) {
      case 'GET': { const v = live(a[0]); return v === undefined ? null : v; }
      case 'MGET': return a.map((k) => { const v = live(k); return v === undefined ? null : v; });
      case 'SET': {
        const opts = a.slice(2).map(String);
        if (opts.includes('NX') && live(a[0]) !== undefined) return null;
        const ex = opts.indexOf('EX');
        kv.set(a[0], { v: String(a[1]), exp: ex >= 0 ? Date.now() + +opts[ex + 1] * 1000 : 0 });
        return 'OK';
      }
      case 'DEL': { let n = 0; for (const k of a) if (kv.delete(k)) n++; return n; }
      case 'INCR': { const v = (+live(a[0]) || 0) + 1; const e = kv.get(a[0]); kv.set(a[0], { v: String(v), exp: e ? e.exp : 0 }); return v; }
      case 'EXPIRE': { const e = kv.get(a[0]); if (!e || live(a[0]) === undefined) return 0; e.exp = Date.now() + +a[1] * 1000; return 1; }
      case 'RPUSH': { const l = live(a[0]) || []; l.push(...a.slice(1)); kv.set(a[0], { v: l, exp: 0 }); return l.length; }
      case 'LLEN': { const l = live(a[0]) || []; return l.length; }
      case 'LPUSH': { const l = live(a[0]) || []; l.unshift(...a.slice(1).reverse()); kv.set(a[0], { v: l, exp: 0 }); return l.length; }
      case 'LRANGE': { const l = live(a[0]) || []; const e = +a[2] < 0 ? l.length + +a[2] : +a[2]; return l.slice(+a[1], e + 1); }
      case 'LTRIM': { const l = live(a[0]) || []; const e = +a[2] < 0 ? l.length + +a[2] : +a[2]; kv.set(a[0], { v: l.slice(+a[1], e + 1), exp: 0 }); return 'OK'; }
      case 'LREM': { const l = live(a[0]) || []; const n = l.filter((x) => x === a[2]).length; kv.set(a[0], { v: l.filter((x) => x !== a[2]), exp: 0 }); return n; }
      default: throw new Error('지원 안 함: ' + cmd);
    }
  };
  return async (cmds) => cmds.map(run);
}

function makeHandler(getRedis = upstash, {
  pin = () => process.env.SHOW_ADMIN_PIN || '4300',
  research = () => process.env.RESEARCH_KEEP === '1',
  token = () => process.env.RESEARCH_TOKEN || '',
  maxCars = () => +process.env.RESEARCH_MAX_CARS || ARCH_MAX,
  maxLogs = (k) => (k === 'visit' && +process.env.RESEARCH_MAX_VISITS) || LOG_MAX[k],
} = {}) {
  // 연구용 암호: 4자 이상이고 관리자 암호(4300)와 다를 때만. 머리글이 같아야 열림
  // 짧은 암호도 쓸 수 있게(2026-12-23 결정) 틀린 시도를 셈: 한 시간에 FAIL_MAX번 틀리면 그 시간 동안은 맞아도 안 열림
  const FAIL_MAX = 20;
  const tokenSame = (req) => {
    const t = token();
    if (!t || t.length < 4 || t === pin() || t === '4300') return false;
    const got = Buffer.from(String(req.headers.authorization || ''));
    const want = Buffer.from(`Bearer ${t}`);
    return got.length === want.length && require('crypto').timingSafeEqual(got, want);
  };
  return async function handler(req, res) {
    const send = (code, obj, cache = 'no-store') => {
      res.statusCode = code;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', cache);
      res.end(JSON.stringify(obj));
    };
    const redis = getRedis();
    if (!redis) return send(503, { error: 'no-store', message: '자랑하기 저장소가 아직 연결되지 않았어요' });
    const q = new URL(req.url, 'http://x').searchParams;
    const a = q.get('a') || 'list';
    const tokenOk = async () => {
      const [fails] = await redis([['GET', 'rfail']]);
      if (+fails >= FAIL_MAX) return 'locked';
      if (tokenSame(req)) return true;
      const [n] = await redis([['INCR', 'rfail']]);
      if (n === 1) await redis([['EXPIRE', 'rfail', 3600]]);
      return false;
    };
    const tokenDeny = async () => {
      const ok = await tokenOk();
      return ok === true ? null : send(ok === 'locked' ? 429 : 403, { error: ok === 'locked' ? 'locked' : 'token' });
    };
    // 보관함에 차 하나 넣는 명령 (상한에 닿으면 ok: false, full: true → 퍼레이드에만)
    // staff: 태블릿에서 '직원 시험'을 켠 동안 찍은 차 (보관은 그대로, 내려받은 표의 staff 칸이 1)
    const archiveCmds = async (id, meta, { ext, int, name, sid, staff }) => {
      const [n] = await redis([['LLEN', 'rarch:list']]);
      if (n >= maxCars()) return { ok: false, full: true, cmds: [] };
      const cmds = [['SET', `rarch:${id}`, JSON.stringify({ ...meta, ...(sid ? { sid } : {}), ...(staff ? { staff: true } : {}) })]];
      if (ext) cmds.push(['SET', `rarch:${id}:ext`, ext]);
      if (int) cmds.push(['SET', `rarch:${id}:int`, int]);
      if (name) cmds.push(['SET', `rarch:${id}:name`, name]);
      cmds.push(['RPUSH', 'rarch:list', id]);
      return { ok: true, full: false, cmds };
    };
    // 연구용 읽기 (열쇠 필요, 캐시 안 함)
    const researchGet = async (a, q) => {
      { const d = await tokenDeny(); if (d !== null) return d; }
      if (a === 'rstat') {
        const [cars, visit, home, show] = await redis([['LLEN', 'rarch:list'], ...LOG_KINDS.map((k) => ['LLEN', `rlog:${k}`])]);
        return send(200, { on: research(), cars, logs: { visit, home, show }, max: { cars: maxCars(), visit: maxLogs('visit'), home: maxLogs('home'), show: maxLogs('show') } });
      }
      if (a === 'rimg') {
        const id = q.get('id') || '', k = q.get('k');
        if (!ID_RE.test(id) || !['ext', 'int', 'name'].includes(k)) return send(400, { error: 'bad' });
        const [v] = await redis([['GET', `rarch:${id}:${k}`]]);
        if (!v) return send(404, { error: 'none' });
        res.statusCode = 200;
        res.setHeader('Content-Type', k === 'name' ? 'image/png' : 'image/jpeg');
        res.setHeader('Cache-Control', 'no-store');
        return res.end(Buffer.from(v, 'base64'));
      }
      const what = q.get('what');
      const start = Math.max(0, Math.floor(+q.get('start') || 0));
      const n = Math.min(1000, Math.max(1, Math.floor(+q.get('n') || 500)));
      if (what === 'cars') {
        const [ids, total] = await redis([['LRANGE', 'rarch:list', start, start + n - 1], ['LLEN', 'rarch:list']]);
        const metas = ids.length ? (await redis([['MGET', ...ids.map((id) => `rarch:${id}`)]]))[0] : [];
        const items = metas.map((m) => { try { return m && JSON.parse(m); } catch (e) { return null; } }).filter(Boolean);
        return send(200, { what, start, total, items });
      }
      if (!LOG_KINDS.includes(what)) return send(400, { error: 'bad-what' });
      const [lines, total] = await redis([['LRANGE', `rlog:${what}`, start, start + n - 1], ['LLEN', `rlog:${what}`]]);
      const items = lines.map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
      return send(200, { what, start, total, items });
    };
    try {
      if (req.method === 'GET') {
        if (a === 'list') {
          // since=마지막으로 받은 ver: 그대로면 명령 1개로 끝 (모니터가 4초마다 물어도 저장소 무료 한도 안에)
          const since = q.get('since');
          if (since !== null) {
            const [v] = await redis([['GET', 'cars:ver']]);
            if (String(+v || 0) === since) return send(200, { ver: +v || 0, same: true, keepDays: KEEP_DAYS, research: research() }, 'public, max-age=0, s-maxage=2');
          }
          const [ids, ver] = await redis([['LRANGE', 'cars:recent', 0, LIST_N - 1], ['GET', 'cars:ver']]);
          const metas = ids.length ? (await redis([['MGET', ...ids.map((id) => `car:${id}`)]]))[0] : [];
          const cars = metas.map((m) => { try { return m && JSON.parse(m); } catch (e) { return null; } }).filter(Boolean);
          // 여러 모니터가 같이 물어도 저장소에는 2초에 한 번만 (Vercel CDN)
          return send(200, { ver: +ver || 0, cars, keepDays: KEEP_DAYS, research: research() }, 'public, max-age=0, s-maxage=2');
        }
        if (a === 'rlist' || a === 'rimg' || a === 'rstat') return await researchGet(a, q);
        const id = q.get('id') || '';
        if (!ID_RE.test(id)) return send(400, { error: 'bad-id' });
        if (a === 'car') {
          const [m] = await redis([['GET', `car:${id}`]]);
          if (!m) return send(404, { error: 'gone', keepDays: KEEP_DAYS, research: research() });
          return send(200, { ...JSON.parse(m), keepDays: KEEP_DAYS, research: research() }, 'public, max-age=0, s-maxage=30');
        }
        if (a === 'img') {
          const k = q.get('k');
          if (k !== 'ext' && k !== 'int' && k !== 'name') return send(400, { error: 'bad-k' });
          const [v] = await redis([['GET', `car:${id}:${k}`]]);
          if (!v) return send(404, { error: 'gone' });
          res.statusCode = 200;
          res.setHeader('Content-Type', k === 'name' ? 'image/png' : 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          return res.end(Buffer.from(v, 'base64'));
        }
        return send(400, { error: 'bad-a' });
      }
      if (req.method !== 'POST') return send(405, { error: 'method' });
      const body = await readBody(req);
      if (a === 'add') {
        const vehicle = body.vehicle;
        if (!VEHICLES.includes(vehicle)) return send(400, { error: 'bad-vehicle' });
        const ext = b64(body.ext), int = b64(body.int);
        if (ext === undefined || int === undefined || (!ext && !int)) return send(400, { error: 'bad-image' });
        const name = ext ? png64(body.name) : null; // 이름은 겉모습 도안이 있을 때만
        if (name === undefined) return send(400, { error: 'bad-name' });
        const sid = typeof body.sid === 'string' && SID_RE.test(body.sid) ? body.sid : null; // 관람 기록 번호 (연구용, 없어도 됨)
        // 같은 곳에서 너무 자주 보내면 거절 (버튼 연타·장난)
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
        // 전시장 태블릿들은 인터넷 주소(ip)가 같으므로 기기 표시(dev)까지 묶어서
        const dev = String(body.dev || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
        const [okRate] = await redis([['SET', `rl:${ip}:${dev}`, '1', 'NX', 'EX', 4]]);
        if (okRate !== 'OK') return send(429, { error: 'too-fast' });
        const id = makeId();
        const meta = { id, vehicle, t: Date.now(), ext: !!ext, int: !!int, ...(name ? { name: true } : {}) };
        const cmds = [['SET', `car:${id}`, JSON.stringify(meta), 'EX', KEEP_S]];
        if (ext) cmds.push(['SET', `car:${id}:ext`, ext, 'EX', KEEP_S]);
        if (int) cmds.push(['SET', `car:${id}:int`, int, 'EX', KEEP_S]);
        if (name) cmds.push(['SET', `car:${id}:name`, name, 'EX', KEEP_S]);
        cmds.push(['LPUSH', 'cars:recent', id], ['LTRIM', 'cars:recent', 0, LIST_N - 1], ['INCR', 'cars:ver']);
        // 연구용 보관함: 연구 기록이 켜져 있으면 올라온 차 모두, 만료 없이 (퍼레이드·QR은 위의 7일짜리만 읽음)
        let archived = false, full = false;
        if (research()) {
          const rid = typeof body.rid === 'string' && ID_RE.test(body.rid) ? body.rid : null; // 미리보기 때 이미 보관한 그 차
          const [old] = rid ? await redis([['GET', `rarch:${rid}`]]) : [null];
          if (old) { cmds.push(['SET', `rarch:${rid}`, JSON.stringify({ ...JSON.parse(old), car: id })]); archived = true; }
          else { const r = await archiveCmds(id, { ...meta, car: id }, { ext, int, name, sid, staff: body.staff === true }); cmds.push(...r.cmds); archived = r.ok; full = r.full; }
        }
        await redis(cmds);
        return send(200, { id, keepDays: KEEP_DAYS, ...(archived ? { archived: true } : {}), ...(full ? { archiveFull: true } : {}) });
      }
      if (a === 'keep') {
        // 찍은 차를 보관함에만 (퍼레이드에는 안 올라감). 연구 기록이 꺼져 있으면 받지 않음
        if (!research()) return send(200, { ok: false, off: true });
        const vehicle = body.vehicle;
        if (!VEHICLES.includes(vehicle)) return send(400, { error: 'bad-vehicle' });
        const ext = b64(body.ext), int = b64(body.int);
        if (ext === undefined || int === undefined || (!ext && !int)) return send(400, { error: 'bad-image' });
        const name = ext ? png64(body.name) : null;
        if (name === undefined) return send(400, { error: 'bad-name' });
        const sid = typeof body.sid === 'string' && SID_RE.test(body.sid) ? body.sid : null;
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
        const rk = `rl:log:${ip}`; // 기록과 같은 1분 상한
        const [, n] = await redis([['SET', rk, '0', 'EX', 60, 'NX'], ['INCR', rk]]);
        if (n > LOG_PER_MIN) return send(429, { error: 'too-fast' });
        const rid = makeId();
        const r = await archiveCmds(rid, { id: rid, vehicle, t: Date.now(), ext: !!ext, int: !!int, ...(name ? { name: true } : {}) }, { ext, int, name, sid, staff: body.staff === true });
        if (!r.ok) return send(200, { ok: false, ...(r.full ? { full: true } : {}) });
        await redis(r.cmds);
        return send(200, { ok: true, rid });
      }
      if (a === 'log') {
        // 연구 기록이 꺼져 있으면 받기만 하고 버림 (태블릿이 예전 설정으로 보내도 오류 없이)
        if (!research()) return send(200, { ok: false, off: true });
        if (!LOG_KINDS.includes(body.k)) return send(400, { error: 'bad-k' });
        const line = JSON.stringify({ ...body, ts: Date.now() });
        if (line.length > MAX_LOG) return send(413, { error: 'too-big' });
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
        const rk = `rl:log:${ip}`; // 1분 동안 몇 번 보냈나 (ip는 1분 뒤 사라지는 이 키에만, 기록에는 안 남김)
        const [, n, len] = await redis([['SET', rk, '0', 'EX', 60, 'NX'], ['INCR', rk], ['LLEN', `rlog:${body.k}`]]);
        if (n > LOG_PER_MIN) return send(429, { error: 'too-fast' });
        if (len >= maxLogs(body.k)) return send(200, { ok: false, full: true }); // 상한: 내려받기 --prune으로 비울 때까지 멈춤
        await redis([['RPUSH', `rlog:${body.k}`, line]]);
        return send(200, { ok: true });
      }
      if (a === 'rprune') {
        { const d = await tokenDeny(); if (d !== null) return d; }
        const logs = body.logs || {}, cars = Array.isArray(body.cars) ? body.cars : [];
        if (!cars.every((x) => ID_RE.test(x)) || !Object.entries(logs).every(([k, n]) => LOG_KINDS.includes(k) && Number.isInteger(n) && n >= 0)) return send(400, { error: 'bad' });
        // 내려받은 앞쪽 n줄만 지움 (그사이 뒤에 붙은 새 줄은 남음)
        const cmds = Object.entries(logs).filter(([, n]) => n > 0).map(([k, n]) => ['LTRIM', `rlog:${k}`, n, -1]);
        for (const id of cars) cmds.push(['LREM', 'rarch:list', 0, id]);
        const keys = cars.flatMap((id) => [`rarch:${id}`, `rarch:${id}:ext`, `rarch:${id}:int`, `rarch:${id}:name`]);
        if (keys.length) cmds.push(['DEL', ...keys]);
        if (cmds.length) await redis(cmds);
        return send(200, { ok: true });
      }
      if (a === 'rdel') {
        { const d = await tokenDeny(); if (d !== null) return d; }
        let ids;
        if (body.all === true) [ids] = await redis([['LRANGE', 'rarch:list', 0, -1]]);
        else if (Array.isArray(body.ids) && body.ids.length && body.ids.every((x) => ID_RE.test(x))) {
          // 보관 번호 또는 퍼레이드·QR 차 번호(car) 어느 쪽으로 불러도 그 차를 찾음 (보호자는 QR 번호만 앎)
          const [all] = await redis([['LRANGE', 'rarch:list', 0, -1]]);
          const metas = all.length ? (await redis([['MGET', ...all.map((id) => `rarch:${id}`)]]))[0] : [];
          ids = all.filter((id, i) => { const m = metas[i] ? JSON.parse(metas[i]) : {}; return body.ids.includes(id) || (m.car && body.ids.includes(m.car)); });
        } else return send(400, { error: 'bad-ids' });
        const keys = ids.flatMap((id) => [`rarch:${id}`, `rarch:${id}:ext`, `rarch:${id}:int`, `rarch:${id}:name`]);
        const cmds = body.all === true ? [['DEL', 'rarch:list']] : ids.map((id) => ['LREM', 'rarch:list', 0, id]);
        if (keys.length) cmds.push(['DEL', ...keys]);
        await redis(cmds);
        return send(200, { ok: true, n: ids.length, ids });
      }
      if (a === 'del' || a === 'clear') {
        // 퍼레이드 목록(cars:recent)에서만 뺌. 차 정보·사진(car:*)은 남겨 두어 QR로 연 집에서 보기는 7일 동안 계속 보임
        if (String(body.pin || '') !== pin()) return send(403, { error: 'pin' });
        let n;
        if (a === 'del') {
          if (!ID_RE.test(body.id || '')) return send(400, { error: 'bad-id' });
          [n] = await redis([['LREM', 'cars:recent', 0, body.id], ['INCR', 'cars:ver']]);
        } else {
          [n] = await redis([['LLEN', 'cars:recent']]);
          await redis([['DEL', 'cars:recent'], ['INCR', 'cars:ver']]);
        }
        return send(200, { ok: true, n });
      }
      return send(400, { error: 'bad-a' });
    } catch (e) {
      return send(500, { error: 'server', message: String(e && e.message || e).slice(0, 200) });
    }
  };
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; // Vercel이 이미 읽음
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > 3e6) throw new Error('too-big'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return {}; }
}

module.exports = makeHandler();
module.exports.makeHandler = makeHandler;
module.exports.memoryRedis = memoryRedis;
module.exports.KEEP_DAYS = KEEP_DAYS;
