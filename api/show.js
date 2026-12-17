// 내 차 자랑하기 서버 (Vercel 함수: 사이트에는 /api/show 로 올라감. build.mjs --publish가 ../api/show.js로 복사)
//
// 저장소: Upstash Redis (Vercel → Storage → Upstash for Redis 연결 시 KV_REST_API_URL·KV_REST_API_TOKEN이 생김).
// 연결이 안 돼 있으면 모든 요청이 503 → 태블릿은 [내 차 자랑하기]를 숨기고, 모니터는 '서버 연결 전' 안내.
//
//  GET  ?a=list[&since=ver] 최근 차 목록 (since가 지금 ver와 같으면 {same: true}만) [{id, vehicle, t}] (새 것부터, 최대 LIST_N대) + ver(바뀔 때마다 +1)
//  GET  ?a=car&id=         차 하나의 정보 (집에서 보기)
//  GET  ?a=img&id=&k=ext|int|name  도안 사진 (JPEG) · 차 이름 그림 (투명 PNG). 한 번 올라가면 안 바뀌므로 오래 캐시
//  POST ?a=add  {vehicle, ext, int, name?, dev}   (ext·int: JPEG base64 또는 data URL, 하나는 있어야 함. name: 오려 낸 손글씨 이름 PNG data URL, 없어도 됨) → {id}
//  POST ?a=del  {id, pin}    관리자: 차 하나 지우기
//  POST ?a=clear {pin}       관리자: 모두 지우기
//
// 보관: 차마다 KEEP_DAYS일 뒤 저절로 사라짐. 저장하는 것은 도안 사진 두 장, 그 사진에서 오려 낸 손글씨 이름 그림, 차 종류뿐.
'use strict';

const KEEP_DAYS = 7;
const KEEP_S = KEEP_DAYS * 86400;
const LIST_N = 40; // 목록으로 돌려주는 최근 차 수 (모니터는 그중 최근 12대만 달림)
const MAX_IMG = 700 * 1024; // base64 글자 수 (사진 한 장 약 500KB까지)
const MAX_NAME = 400 * 1024; // 이름 그림 (보통 20~80KB)
const VEHICLES = ['pbv', 'taxi', 'truck'];
const ID_RE = /^[a-z0-9]{10}$/;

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
      case 'INCR': { const v = (+live(a[0]) || 0) + 1; kv.set(a[0], { v: String(v), exp: 0 }); return v; }
      case 'LPUSH': { const l = live(a[0]) || []; l.unshift(...a.slice(1).reverse()); kv.set(a[0], { v: l, exp: 0 }); return l.length; }
      case 'LRANGE': { const l = live(a[0]) || []; const e = +a[2] < 0 ? l.length + +a[2] : +a[2]; return l.slice(+a[1], e + 1); }
      case 'LTRIM': { const l = live(a[0]) || []; const e = +a[2] < 0 ? l.length + +a[2] : +a[2]; kv.set(a[0], { v: l.slice(+a[1], e + 1), exp: 0 }); return 'OK'; }
      case 'LREM': { const l = live(a[0]) || []; const n = l.filter((x) => x === a[2]).length; kv.set(a[0], { v: l.filter((x) => x !== a[2]), exp: 0 }); return n; }
      default: throw new Error('지원 안 함: ' + cmd);
    }
  };
  return async (cmds) => cmds.map(run);
}

function makeHandler(getRedis = upstash, { pin = () => process.env.SHOW_ADMIN_PIN || '4300' } = {}) {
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
    try {
      if (req.method === 'GET') {
        if (a === 'list') {
          // since=마지막으로 받은 ver: 그대로면 명령 1개로 끝 (모니터가 4초마다 물어도 저장소 무료 한도 안에)
          const since = q.get('since');
          if (since !== null) {
            const [v] = await redis([['GET', 'cars:ver']]);
            if (String(+v || 0) === since) return send(200, { ver: +v || 0, same: true, keepDays: KEEP_DAYS }, 'public, max-age=0, s-maxage=2');
          }
          const [ids, ver] = await redis([['LRANGE', 'cars:recent', 0, LIST_N - 1], ['GET', 'cars:ver']]);
          const metas = ids.length ? (await redis([['MGET', ...ids.map((id) => `car:${id}`)]]))[0] : [];
          const cars = metas.map((m) => { try { return m && JSON.parse(m); } catch (e) { return null; } }).filter(Boolean);
          // 여러 모니터가 같이 물어도 저장소에는 2초에 한 번만 (Vercel CDN)
          return send(200, { ver: +ver || 0, cars, keepDays: KEEP_DAYS }, 'public, max-age=0, s-maxage=2');
        }
        const id = q.get('id') || '';
        if (!ID_RE.test(id)) return send(400, { error: 'bad-id' });
        if (a === 'car') {
          const [m] = await redis([['GET', `car:${id}`]]);
          if (!m) return send(404, { error: 'gone', keepDays: KEEP_DAYS });
          return send(200, { ...JSON.parse(m), keepDays: KEEP_DAYS }, 'public, max-age=0, s-maxage=30');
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
        await redis(cmds);
        return send(200, { id, keepDays: KEEP_DAYS });
      }
      if (a === 'del' || a === 'clear') {
        if (String(body.pin || '') !== pin()) return send(403, { error: 'pin' });
        let ids;
        if (a === 'del') {
          if (!ID_RE.test(body.id || '')) return send(400, { error: 'bad-id' });
          ids = [body.id];
          await redis([['LREM', 'cars:recent', 0, body.id]]);
        } else {
          [ids] = await redis([['LRANGE', 'cars:recent', 0, -1]]);
          await redis([['DEL', 'cars:recent']]);
        }
        const keys = ids.flatMap((id) => [`car:${id}`, `car:${id}:ext`, `car:${id}:int`, `car:${id}:name`]);
        await redis([...(keys.length ? [['DEL', ...keys]] : []), ['INCR', 'cars:ver']]);
        return send(200, { ok: true, n: ids.length });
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
