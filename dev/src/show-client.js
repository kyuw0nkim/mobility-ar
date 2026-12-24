// 내 차 자랑하기: 태블릿(올리기)·모니터(퍼레이드)·집에서 보기 페이지가 함께 쓰는 것
// 서버는 api/show (dev/api/show.cjs). 올리는 것은 스캔한 도안 사진(펴진 A4) 두 장과 차 종류뿐이고,
// 받는 쪽이 태블릿과 똑같이 paintCar로 다시 칠한다. 손글씨 이름은 태블릿이 촘촘하게 오린 투명 PNG를 따로 보내 그대로 씀
// (줄인 JPEG에서 다시 오리면 흐릿하고 가장자리가 지저분해서. 예전에 올린 차는 이름 그림이 없어 사진에서 다시 오려 냄).
import qrcode from 'qrcode-generator';
import { paintCar, newCanvas } from './car-paint.js';
import { setResearch } from './research.js';

export const API = 'api/show';
const SEND_SCALE = 0.75; // 도안 사진을 3px/mm로 줄여 보냄 (한 장 약 60~120KB)

async function getJson(url, { timeout = 6000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ac.signal, cache: 'no-store' });
    let j = null;
    try { j = await r.json(); } catch (e) { /* JSON 아님 (예: 정적 서버의 404) */ }
    return { ok: r.ok, status: r.status, json: j };
  } finally { clearTimeout(t); }
}

// 서버가 준비됐는지 (저장소 연결 전이면 503, 정적 서버면 404·JSON 아님)
export async function showAvailable() {
  try {
    const r = await getJson(`${API}?a=list`, { timeout: 4000 });
    const ok = r.ok && !!r.json && Array.isArray(r.json.cars);
    if (ok) setResearch(r.json.research === true); // 연구용 기록을 켰는지 (서버 RESEARCH_KEEP)
    return ok;
  } catch (e) { return false; }
}

export function deviceId() {
  try {
    let d = localStorage.getItem('raim-device');
    if (!d) { d = Math.random().toString(36).slice(2, 12); localStorage.setItem('raim-device', d); }
    return d;
  } catch (e) { return 'nodev'; }
}

function pageJpeg(cv) {
  if (!cv) return null;
  const o = document.createElement('canvas');
  o.width = Math.round(cv.width * SEND_SCALE); o.height = Math.round(cv.height * SEND_SCALE);
  const c = o.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, o.width, o.height);
  c.drawImage(cv, 0, 0, o.width, o.height);
  return o.toDataURL('image/jpeg', 0.86);
}

function carBody(snap, extra) {
  const nm = snap.painted && snap.painted.nameCanvas;
  return JSON.stringify({ vehicle: snap.vehicle, ext: pageJpeg(snap.ext), int: pageJpeg(snap.int), name: nm ? nm.toDataURL('image/png') : null, dev: deviceId(), ...extra });
}

// snap: {vehicle, ext: 캔버스|null, int: 캔버스|null} → {id}
// research: {sid: 관람 기록 번호, rid: 미리보기 때 보관한 번호} (연구용 기록이 켜졌을 때만. 서버가 보관함의 차와 관람 기록·퍼레이드 차를 이음)
export async function sendCar(snap, research = null) {
  const body = carBody(snap, {
    ...(research && research.sid ? { sid: research.sid } : {}),
    ...(research && research.rid ? { rid: research.rid } : {}),
  });
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch(`${API}?a=add`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ac.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status });
    return j;
  } finally { clearTimeout(t); }
}

// 연구용: 찍은 차를 보관함에만 (자랑하기를 안 해도). → 보관 번호 rid, 실패·꺼짐·상한이면 null (관람에는 영향 없음)
export async function keepCar(snap, sid) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch(`${API}?a=keep`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: carBody(snap, sid ? { sid } : {}), signal: ac.signal });
    const j = await r.json().catch(() => ({}));
    return r.ok && j.rid ? j.rid : null;
  } catch (e) { return null; } finally { clearTimeout(t); }
}

export async function listCars(since = null) {
  const r = await getJson(`${API}?a=list${since !== null ? `&since=${since}` : ''}`);
  if (!r.ok || !r.json) throw new Error(r.json && r.json.error || `HTTP ${r.status}`);
  if ('research' in r.json) setResearch(r.json.research === true);
  return r.json;
}
export async function carInfo(id) {
  const r = await getJson(`${API}?a=car&id=${encodeURIComponent(id)}`);
  if (r.json && 'research' in r.json) setResearch(r.json.research === true);
  return r;
}
export async function adminCall(a, body) {
  const r = await fetch(`${API}?a=${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
}

function loadImage(src) {
  return new Promise((res, rej) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => rej(new Error('사진을 못 불러옴')); im.src = src; });
}
// 받은 차 정보 → paintCar 결과 (태블릿에서 본 것과 같은 그림)
export async function paintFromServer(meta) {
  const pages = {};
  // 겉·속 그림을 한꺼번에 받음 (차례로 받으면 느림)
  await Promise.all(['ext', 'int', 'name'].filter((k) => meta[k]).map(async (k) => {
    const im = await loadImage(`${API}?a=img&id=${meta.id}&k=${k}`);
    if (k === 'name') { // 이름 그림: 받은 크기 그대로
      const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
      cv.getContext('2d').drawImage(im, 0, 0); pages.name = cv; return;
    }
    const cv = newCanvas();
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
    pages[k] = cv;
  }));
  return paintCar(meta.vehicle, pages);
}

export function carPageUrl(id) { return new URL(`car.html?id=${id}`, location.href).href; }

// QR 코드 SVG (글자 → 검은 칸)
// 같은 QR을 칸 하나 = 1픽셀 그림으로 (키울 때는 CSS image-rendering: pixelated)
export function qrCanvas(text, { margin = 2, color = '#111' } = {}) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), cv = document.createElement('canvas');
  cv.width = cv.height = n + margin * 2;
  const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = color;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) c.fillRect(x + margin, y + margin, 1, 1);
  return cv;
}
export function qrSvg(text, { margin = 2, color = '#111' } = {}) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), s = n + margin * 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + margin} ${y + margin}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="${color}"/></svg>`;
}
