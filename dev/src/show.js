// 모니터용 '우리가 만든 차 퍼레이드' (show.html): 태블릿에서 [내 차 자랑하기]로 보낸 차들이 도시 길을 줄지어 달린다.
//  - 길 하나를 앞 차로(→)와 뒤 차로(←)가 화면 밖에서 이어진 고리로 보고, 차마다 고리 위 위치 s를 가진다.
//    앞차와의 간격이 '고르게 나눈 간격'보다 좁으면 늦추고 넓으면 조금 서둘러서, 몇 대든 저절로 고르게 퍼진다.
//  - 새 차는 앞 차로 왼쪽 화면 밖에서 들어오고, 그동안 위에 '새 차가 도착했어요!' + 집에서 보기 QR
//  - 최대 MAX_CARS대. 넘치면 가장 오래된 차가 화면 밖으로 나갈 때 빠진다. 올라온 차가 적으면 예시 차(빈 도안)로 채움
//  - 관리자(⚙ → 암호): 올라온 차 목록에서 지우기 / 모두 지우기 (서버에서 지우면 화면에서도 바로 빠짐)
// 좌표: z 위, x 화면 오른쪽, y 화면 안쪽 (car-model.js와 같은 차 좌표: x 앞, z 위)
import * as THREE from 'three';
import { makeDrawnCar, carEnvironment } from './car-model.js';
import { paintCar } from './car-paint.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { disposeObject } from './scene.js';
import { listCars, paintFromServer, carPageUrl, qrSvg, adminCall, API } from './show-client.js';
import { carSnapshot } from './car-snapshot.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SPEED = +(params.get('speed') || 1); // 시험용: 시간 빠르게
export const MAX_CARS = 12, MIN_FILL = 3;
const POLL_MS = +(params.get('poll') || 4000);
const ARRIVE_MS = 11000 / SPEED, NEW_MS = 60000 / SPEED;
const LANE = 4, CAR_LEN = 10, GAP_MIN = 12.5, V0 = 5.5; // 단위: 차 길이 10 기준
const SAMPLE_VEHICLES = ['taxi', 'pbv', 'truck'];

// ---------- 화면 ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(27, 16 / 9, 1, 900);
camera.up.set(0, 0, 1);
camera.position.set(0, -96, 36); // 멀리 조금 위에서: 한 화면에 8대쯤, 뒤 차로의 차도 앞 차로 차에 가리지 않게
camera.lookAt(0, 26, 2);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8fb07a, 1.5));
const sun = new THREE.DirectionalLight(0xfff4e0, 1.9);
sun.position.set(-30, -45, 70);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 30, bottom: -30, near: 10, far: 220 });
scene.add(sun);
const envMap = carEnvironment(renderer);

// 씨앗 있는 난수 (매번 같은 도시)
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

function windowTexture(cols, rows, base) {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256;
  const c = cv.getContext('2d');
  c.fillStyle = base; c.fillRect(0, 0, 128, 256);
  const w = 128 / cols, h = 256 / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    c.fillStyle = rnd() < 0.18 ? '#fff6c8' : 'rgba(170,215,240,.95)';
    c.fillRect(i * w + w * 0.22, j * h + h * 0.25, w * 0.56, h * 0.5);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function buildCity() {
  const city = new THREE.Group();
  const flat = (w, h, color, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ color })); m.position.set(x, y, z); m.receiveShadow = true; city.add(m); return m; };
  flat(900, 500, 0x9fd18b, 0, 120, -0.02); // 잔디
  flat(900, 17, 0x4b525c, 0, 0, 0); // 차도
  for (const y of [-7.9, 7.9]) flat(900, 0.35, 0xffffff, 0, y, 0.02); // 가장자리 선
  for (let x = -300; x < 300; x += 7) flat(3.6, 0.35, 0xf3c623, x, 0, 0.02); // 가운데 노란 점선
  for (const y of [-10.2, 10.2]) { // 인도 (살짝 높음)
    const m = new THREE.Mesh(new THREE.BoxGeometry(900, 3.4, 0.5), new THREE.MeshLambertMaterial({ color: 0xe9e3d8 }));
    m.position.set(0, y, 0.25); m.receiveShadow = true; city.add(m);
  }
  // 건물: 뒤쪽 두 줄
  const pal = ['#f4b8a8', '#f7d6a0', '#b8d8f0', '#c9e4c5', '#e2c9f0', '#f0e3c0', '#a8d0d8', '#f5c6d8'];
  for (const [row, y0, hMin, hMax] of [[0, 19, 9, 24], [1, 34, 18, 42]]) {
    let x = -170;
    while (x < 170) {
      const w = 9 + rnd() * 9, d = 8 + rnd() * 6, h = hMin + rnd() * (hMax - hMin);
      const col = pal[Math.floor(rnd() * pal.length)];
      const tex = windowTexture(Math.max(2, Math.round(w / 3.2)), Math.max(3, Math.round(h / 3.4)), col);
      const side = new THREE.MeshLambertMaterial({ color: col });
      const front = new THREE.MeshLambertMaterial({ map: tex });
      const roof = new THREE.MeshLambertMaterial({ color: new THREE.Color(col).multiplyScalar(0.85) });
      // BoxGeometry 면 순서: +x, -x, +y, -y, +z, -z  (화면 쪽 = -y)
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), [side, side, side, front, roof, roof]);
      b.position.set(x + w / 2, y0 + d / 2 + row * 2 * rnd(), h / 2);
      b.castShadow = row === 0; b.receiveShadow = true;
      city.add(b);
      if (rnd() < 0.4) { const t = new THREE.Mesh(new THREE.BoxGeometry(w * 0.3, d * 0.3, 2), roof); t.position.set(b.position.x, b.position.y, h + 1); city.add(t); }
      x += w + 1.5 + rnd() * 3;
    }
  }
  // 나무 (인도 뒤), 가로등, 앞쪽 낮은 덤불
  const trunkM = new THREE.MeshLambertMaterial({ color: 0x8a6240 }), leafM = [0x5fb15a, 0x4fa457, 0x76c26a].map((c) => new THREE.MeshLambertMaterial({ color: c }));
  for (let x = -160; x < 160; x += 11 + rnd() * 6) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 3, 8), trunkM); t.rotation.x = Math.PI / 2; t.position.set(x, 13.6, 1.5); t.castShadow = true; city.add(t);
    const l = new THREE.Mesh(new THREE.IcosahedronGeometry(2.3 + rnd() * 0.8, 1), leafM[Math.floor(rnd() * 3)]); l.position.set(x, 13.6, 4.4); l.castShadow = true; city.add(l);
  }
  const poleM = new THREE.MeshLambertMaterial({ color: 0x6d7a88 }), lampM = new THREE.MeshBasicMaterial({ color: 0xfff1b8 });
  for (let x = -154; x < 160; x += 28) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 7, 8), poleM); p.rotation.x = Math.PI / 2; p.position.set(x, 10.8, 3.5); city.add(p);
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.2, 0.3), poleM); a.position.set(x, 9.9, 7); city.add(a);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), lampM); lamp.position.set(x, 8.9, 6.7); city.add(lamp);
  }
  for (let x = -150; x < 150; x += 9 + rnd() * 8) {
    const bsh = new THREE.Mesh(new THREE.IcosahedronGeometry(1 + rnd() * 0.5, 1), leafM[Math.floor(rnd() * 3)]); bsh.scale.z = 0.6; bsh.position.set(x, -12.8, 0.6); city.add(bsh);
  }
  // 먼 언덕
  const hillM = new THREE.MeshLambertMaterial({ color: 0xa6cfa0 });
  for (let i = 0; i < 7; i++) { const h = new THREE.Mesh(new THREE.SphereGeometry(40 + rnd() * 30, 24, 12), hillM); h.scale.z = 0.35; h.position.set(-260 + i * 90, 140 + rnd() * 30, -4); city.add(h); }
  scene.add(city);
}
buildCity();

// 구름 (HTML)
for (let i = 0; i < 6; i++) {
  const c = document.createElement('div'); c.className = 'cloud';
  const w = 120 + Math.random() * 160;
  c.style.width = `${w}px`; c.style.top = `${4 + Math.random() * 26}vh`; c.style.opacity = String(0.7 + Math.random() * 0.3);
  const dur = 110 + Math.random() * 90;
  c.style.animationDuration = `${dur}s`; c.style.animationDelay = `${-Math.random() * dur}s`;
  $('clouds').appendChild(c);
}

// ---------- 고리 (앞 차로 → 화면 밖에서 돌아 → 뒤 차로 → 화면 밖에서 돌아 → 앞 차로) ----------
let L = 100, R = 200, viewHalf = 40;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  // 차도(y≈0)에서 보이는 폭의 절반
  const dist = Math.hypot(camera.position.y - 0, camera.position.z); // 차도 가운데까지 거리 (대략)
  viewHalf = dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
  // 들어오는 자리(s=0) 앞뒤 GAP_MIN까지 화면 밖이 되게 (거기서 기다리는 차가 안 보이게)
  const newL = Math.max(2 * viewHalf + 2 * (CAR_LEN + GAP_MIN + 4), (MAX_CARS * GAP_MIN) / 2 + 12);
  const k = newL / L;
  for (const c of cars) c.s *= k;
  L = newL; R = 2 * L;
}
function place(c) {
  const g = c.obj;
  const s = ((c.s % R) + R) % R;
  if (s < L) { g.position.set(-L / 2 + s, -LANE, 0); g.rotation.z = 0; } else { g.position.set(L / 2 - (s - L), LANE, 0); g.rotation.z = Math.PI; }
}
const offscreen = (c) => Math.abs(c.obj.position.x) > viewHalf + CAR_LEN * 0.6 + 1;

// ---------- 차 ----------
const cars = []; // {id, t, sample, painted, obj, tag, ring, s, v, leaving, newUntil}
const vehicleName = (v) => (CAR_TEMPLATES[v] ? CAR_TEMPLATES[v].name : '차');

function tagTexture(painted, isNew) {
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 180;
  const c = cv.getContext('2d');
  const name = painted.nameCanvas;
  c.font = '700 54px "Pretendard Variable", sans-serif';
  const label = name ? vehicleName(painted.vehicle) : `멋진 ${vehicleName(painted.vehicle)}`;
  const nameH = 118, nameW = name ? Math.min(360, name.width * (nameH / name.height)) : 0;
  const tw = c.measureText(label).width;
  const W = Math.min(620, (name ? nameW + 26 : 0) + tw + 60), x0 = (640 - W) / 2;
  c.fillStyle = 'rgba(255,255,255,.95)';
  c.beginPath(); c.roundRect(x0, 22, W, 140, 40); c.fill();
  c.strokeStyle = isNew ? '#e0526b' : 'rgba(0,68,139,.25)'; c.lineWidth = isNew ? 8 : 4; c.stroke();
  let x = x0 + 30;
  if (name) { const h = Math.min(nameH, name.height * (nameW / name.width)); c.drawImage(name, x, 92 - h / 2, nameW, h); x += nameW + 26; }
  c.fillStyle = name ? '#5a6a7a' : '#0b3a6e'; c.textBaseline = 'middle';
  c.fillText(label, x, 94);
  if (isNew) {
    c.fillStyle = '#e0526b'; c.beginPath(); c.roundRect(x0 - 6, 0, 120, 52, 26); c.fill();
    c.fillStyle = '#fff'; c.font = '800 34px "Pretendard Variable", sans-serif'; c.fillText('NEW', x0 + 19, 27);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function setTag(c, isNew) {
  if (c.sample) return;
  if (c.tag) { c.tag.material.map.dispose(); c.tag.material.dispose(); c.obj.remove(c.tag); }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTexture(c.painted, isNew), depthWrite: false }));
  sp.scale.set(10.5, 2.95, 1);
  sp.position.set(0, 0, c.obj.userData.shape.H + 2.6);
  sp.renderOrder = 2;
  c.obj.add(sp);
  c.tag = sp; c.tagNew = isNew;
}
function makeCarObj(painted) {
  const g = makeDrawnCar({ length: CAR_LEN }, painted, { envMap });
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  scene.add(g);
  return g;
}
function addCar({ id = null, t = 0, sample = false, painted, s, isNew = false }) {
  const c = { id, t, sample, painted, obj: makeCarObj(painted), tag: null, ring: null, s, v: V0, leaving: false, newUntil: isNew ? performance.now() + NEW_MS : 0 };
  setTag(c, isNew);
  if (isNew) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(6.2, 7.4, 48), new THREE.MeshBasicMaterial({ color: 0xff7a93, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.position.z = 0.05; ring.scale.set(1, 0.55, 1);
    c.obj.add(ring); c.ring = ring;
  }
  place(c);
  cars.push(c);
  return c;
}
function removeCar(c) {
  const i = cars.indexOf(c);
  if (i >= 0) cars.splice(i, 1);
  if (c.tag) { c.tag.material.map.dispose(); c.tag.material.dispose(); }
  disposeObject(c.obj);
}
const realCars = () => cars.filter((c) => !c.sample);
// 많으면 가장 오래된 차를, 진짜 차가 있으면 예시 차를 내보냄 (화면 밖에 나갈 때 빠짐)
function trim() {
  const real = realCars().filter((c) => !c.leaving).sort((a, b) => a.t - b.t);
  for (let i = 0; i < real.length - MAX_CARS; i++) real[i].leaving = true;
  const samples = cars.filter((c) => c.sample && !c.leaving);
  const keep = Math.max(0, MIN_FILL - Math.min(MAX_CARS, real.length));
  for (let i = keep; i < samples.length; i++) samples[i].leaving = true;
}
let samplesPainted = null;
async function fillSamples() {
  if (!samplesPainted) samplesPainted = await Promise.all(SAMPLE_VEHICLES.map((v) => paintCar(v).catch(() => null)));
  const need = MIN_FILL - realCars().filter((c) => !c.leaving).length - cars.filter((c) => c.sample && !c.leaving).length;
  for (let i = 0; i < need; i++) {
    const p = samplesPainted[i % samplesPainted.length];
    if (p) addCar({ sample: true, painted: p, s: freeSpot() });
  }
}
// 가장 넓은 빈틈의 가운데 (처음 채울 때)
function freeSpot() {
  if (!cars.length) return L * 0.35;
  const ss = cars.map((c) => ((c.s % R) + R) % R).sort((a, b) => a - b);
  let best = 0, at = 0;
  for (let i = 0; i < ss.length; i++) {
    const a = ss[i], b = i + 1 < ss.length ? ss[i + 1] : ss[0] + R;
    if (b - a > best) { best = b - a; at = a + (b - a) / 2; }
  }
  return at % R;
}

// ---------- 움직임 ----------
function step(dt) {
  const n = cars.length;
  if (!n) return;
  const order = cars.slice().sort((a, b) => ((a.s % R) + R) % R - (((b.s % R) + R) % R));
  const D = R / n;
  for (let i = 0; i < n; i++) {
    const c = order[i], lead = order[(i + 1) % n];
    const gap = n === 1 ? R : (((lead.s - c.s) % R) + R) % R; // 같은 자리면 0 (뒤차가 멈춤)
    const target = gap <= GAP_MIN ? 0 : V0 * Math.min(1.5, D > GAP_MIN ? (gap - GAP_MIN) / (D - GAP_MIN) * 0.6 + 0.4 : 1);
    c.v += Math.max(-10 * dt, Math.min(4 * dt, target - c.v));
  }
  for (const c of cars) c.s = (c.s + c.v * dt) % R;
  const now = performance.now();
  for (const c of cars.slice()) {
    place(c);
    if (c.ring) { c.ring.material.opacity = 0.45 + 0.35 * Math.sin(now / 220); }
    if (c.newUntil && now > c.newUntil) { c.newUntil = 0; setTag(c, false); if (c.ring) { disposeObject(c.ring); c.ring = null; } }
    if (c.leaving && offscreen(c)) removeCar(c);
  }
}

// ---------- 서버에서 받기 ----------
const known = new Set();
let first = true, lastList = null, fails = 0, lastVer = -1, lastFull = 0;
const queue = []; // 도착 차례를 기다리는 차 정보 (오래된 것부터)
let arriving = false;
function note(msg) { $('note').hidden = !msg; $('note').textContent = msg || ''; }
let polling = null;
function poll() { if (!polling) polling = pollOnce().finally(() => { polling = null; }); return polling; }
async function pollOnce() {
  let list;
  // 평소엔 '바뀌었나'만 묻고(저장소 명령 1개), 1분마다 한 번은 목록 전체 (기간이 지나 사라진 차 정리)
  const full = first || !lastList || performance.now() - lastFull > 60000;
  try { list = await listCars(full ? null : lastVer); fails = 0; } catch (e) {
    fails++;
    if (/no-store/.test(e.message)) note('자랑하기 저장소가 아직 연결되지 않았어요 (README의 \'내 차 자랑하기\' 설정 참고). 지금은 예시 차만 달려요.');
    else if (fails >= 3) note('서버에 연결하지 못하고 있어요. 인터넷 연결을 확인해 주세요.');
    return;
  }
  note('');
  if (list.same) return;
  if (full) lastFull = performance.now();
  lastList = list;
  const ids = new Set(list.cars.map((c) => c.id));
  // 지워진 차(관리자·기간 지남)는 바로 뺌
  for (const c of realCars()) if (!ids.has(c.id)) removeCar(c);
  for (let i = queue.length - 1; i >= 0; i--) if (!ids.has(queue[i].id)) queue.splice(i, 1);
  if (list.ver === lastVer && !first) return;
  lastVer = list.ver;
  if (first) {
    first = false;
    const recent = list.cars.slice(0, MAX_CARS).reverse(); // 오래된 것부터
    for (const m of list.cars) known.add(m.id);
    for (const m of recent) {
      try { const p = await paintFromServer(m); if (ids.has(m.id)) addCar({ id: m.id, t: m.t, painted: p, s: freeSpot() }); } catch (e) { /* 사진 못 받음: 건너뜀 */ }
    }
    trim();
    fillSamples();
    renderAdmin();
    return;
  }
  for (const m of list.cars.slice().reverse()) if (!known.has(m.id)) { known.add(m.id); queue.push(m); }
  renderAdmin();
  nextArrival();
}
async function nextArrival() {
  if (arriving || !queue.length) return;
  arriving = true;
  const m = queue.shift();
  try {
    const painted = await paintFromServer(m);
    // 앞 차로 왼쪽 화면 밖으로 넣음: 들어오는 자리 앞(GAP_MIN)·뒤(4)가 빌 때까지 기다림 (화면 밖)
    for (let t0 = performance.now(); !entranceClear() && performance.now() - t0 < 20000;) await new Promise((r) => setTimeout(r, 100));
    if (!lastList || !lastList.cars.some((c) => c.id === m.id)) throw new Error('지워짐');
    addCar({ id: m.id, t: m.t, painted, s: 0, isNew: true });
    trim();
    showArrival(m, painted);
    await new Promise((r) => setTimeout(r, ARRIVE_MS));
    hideArrival();
    await new Promise((r) => setTimeout(r, 900 / SPEED));
  } catch (e) { /* 못 받은 차는 건너뜀 */ }
  arriving = false;
  nextArrival();
}
function entranceClear() {
  return !cars.some((c) => { const s = ((c.s % R) + R) % R; return s < GAP_MIN || s > R - 4; });
}
let arriveNow = null;
function showArrival(m, painted) {
  try { $('arriveShot').src = carSnapshot(painted, { w: 640, h: 450 }); } catch (e) { $('arriveShot').removeAttribute('src'); }
  const who = $('arriveWho');
  who.innerHTML = '';
  if (painted.nameCanvas) { const im = document.createElement('img'); im.src = painted.nameCanvas.toDataURL('image/png'); im.alt = '차 이름'; who.appendChild(im); }
  const sp = document.createElement('span'); sp.textContent = painted.nameCanvas ? vehicleName(painted.vehicle) : `멋진 ${vehicleName(painted.vehicle)}`; who.appendChild(sp);
  $('arriveQr').innerHTML = qrSvg(carPageUrl(m.id));
  $('arrive').classList.add('on');
  arriveNow = m.id;
  confetti();
}
function hideArrival() { $('arrive').classList.remove('on'); arriveNow = null; }
function confetti() {
  const cols = ['#e0526b', '#f3c623', '#1fbdc6', '#276fb7', '#76c26a', '#f59a3c'];
  for (let i = 0; i < 60; i++) {
    const d = document.createElement('div'); d.className = 'confetti';
    d.style.left = `${Math.random() * 100}vw`; d.style.background = cols[i % cols.length];
    d.style.animationDuration = `${2.4 + Math.random() * 2}s`; d.style.animationDelay = `${Math.random() * 0.8}s`;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 5500);
  }
}

// ---------- 관리자 ----------
let pin = null, adminIdle = 0;
$('gear').onclick = () => { if (pin) openAdmin(); else { $('pinModal').hidden = false; $('pinErr').textContent = ''; $('pinInput').value = ''; $('pinInput').focus(); } };
$('pinCancel').onclick = () => { $('pinModal').hidden = true; };
async function tryPin() {
  const p = $('pinInput').value.trim();
  if (!p) return;
  // 암호 확인: 빈 id로 지우기 → 암호가 맞으면 400(id 잘못), 틀리면 403
  const r = await adminCall('del', { pin: p, id: '' }).catch(() => ({ status: 0 }));
  if (r.status === 403) { $('pinErr').textContent = '암호가 틀려요'; return; }
  if (r.status !== 400) { $('pinErr').textContent = '서버에 연결하지 못했어요'; return; }
  pin = p;
  $('pinModal').hidden = true;
  openAdmin();
}
$('pinOk').onclick = tryPin;
$('pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryPin(); });
function openAdmin() { $('adminModal').hidden = false; $('adminErr').textContent = ''; renderAdmin(); bumpAdmin(); }
function closeAdmin() { $('adminModal').hidden = true; clearTimeout(adminIdle); }
function bumpAdmin() { clearTimeout(adminIdle); adminIdle = setTimeout(() => { closeAdmin(); pin = null; }, 120000); }
$('adminClose').onclick = closeAdmin;
$('adminModal').addEventListener('pointerdown', bumpAdmin);
function timeText(t) {
  const d = new Date(t), now = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
function renderAdmin() {
  if ($('adminModal').hidden || !lastList) return;
  const box = $('adminCars');
  box.innerHTML = '';
  $('adminN').textContent = String(lastList.cars.length);
  const onScreen = new Set(realCars().map((c) => c.id));
  for (const m of lastList.cars) {
    const f = document.createElement('figure');
    const im = document.createElement('img'); im.loading = 'lazy'; im.alt = '도안'; im.src = `${API}?a=img&id=${m.id}&k=${m.ext ? 'ext' : 'int'}`;
    const cap = document.createElement('figcaption');
    const info = document.createElement('span'); info.textContent = `${vehicleName(m.vehicle)} · ${timeText(m.t)}${onScreen.has(m.id) ? ' · 달리는 중' : ''}`;
    const del = document.createElement('button'); del.className = 'btn danger small'; del.textContent = '지우기';
    del.onclick = async () => {
      if (!confirm('이 차를 지울까요? 모니터와 집에서 보기에서 모두 사라져요.')) return;
      const r = await adminCall('del', { pin, id: m.id }).catch(() => ({ ok: false }));
      if (!r.ok) { $('adminErr').textContent = '지우지 못했어요. 다시 해 주세요.'; return; }
      for (const c of realCars()) if (c.id === m.id) removeCar(c);
      if (arriveNow === m.id) hideArrival();
      await poll();
      fillSamples();
      renderAdmin();
    };
    cap.append(info, del);
    f.append(im, cap);
    box.appendChild(f);
  }
}
$('adminClear').onclick = async () => {
  if (!confirm('올라온 차를 모두 지울까요? 되돌릴 수 없어요.')) return;
  const r = await adminCall('clear', { pin }).catch(() => ({ ok: false }));
  if (!r.ok) { $('adminErr').textContent = '지우지 못했어요. 다시 해 주세요.'; return; }
  for (const c of realCars()) removeCar(c);
  queue.length = 0; hideArrival();
  await poll();
  fillSamples();
  renderAdmin();
};

// ---------- 시작 ----------
// 모니터용: 화면 꺼짐 막기, 아무 데나 누르면 전체 화면
async function keepAwake() { try { if (navigator.wakeLock && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch (e) { /* 무시 */ } }
keepAwake();
document.addEventListener('visibilitychange', keepAwake);
canvas.addEventListener('click', () => { if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); });

window.addEventListener('resize', resize);
resize();
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000) * SPEED;
  last = now;
  step(dt);
  $('count').textContent = `지금 달리는 차 ${realCars().length}대`;
  renderer.render(scene, camera);
});
fillSamples();
poll();
setInterval(() => { poll(); }, POLL_MS);

window.__raimShow = {
  state: () => ({
    cars: cars.map((c) => ({ id: c.id, sample: c.sample, s: c.s, x: c.obj.position.x, y: c.obj.position.y, v: c.v, leaving: c.leaving, isNew: !!c.newUntil, name: !!c.painted.nameCanvas })),
    queue: queue.map((m) => m.id), arriving: arriveNow, busy: arriving, note: $('note').hidden ? '' : $('note').textContent, viewHalf, L,
  }),
  poll,
};
