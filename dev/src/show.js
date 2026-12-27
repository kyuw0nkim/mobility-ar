// 모니터용 '우리가 만든 차 퍼레이드' (show.html): 태블릿에서 [내 차 자랑하기]로 보낸 차들이 도시 길을 줄지어 달린다.
//  - 길 하나를 앞 차로(→)와 뒤 차로(←)가 화면 밖에서 이어진 고리로 보고, 차마다 고리 위 위치 s를 가진다.
//    앞차와의 간격이 '고르게 나눈 간격'보다 좁으면 늦추고 넓으면 조금 서둘러서, 몇 대든 저절로 고르게 퍼진다.
//  - 새 차는 앞 차로 왼쪽 화면 밖에서 들어오고, 그동안 위에 '새 차가 도착했어요!' + 집에서 보기 QR
//  - 최대 MAX_CARS대. 넘치면 가장 오래된 차가 화면 밖으로 나갈 때 빠진다. 올라온 차가 적으면 예시 차(빈 도안)로 채움
//  - 관리자(⚙ → 암호): 올라온 차 목록에서 지우기 / 모두 지우기 (서버에서 지우면 화면에서도 바로 빠짐)
// 좌표: z 위, x 화면 오른쪽, y 화면 안쪽 (car-model.js와 같은 차 좌표: x 앞, z 위)
import * as THREE from 'three';
import { makeDrawnCar, carEnvironment } from './car-model.js';
import { paintForParade, paintMode } from './paint-client.js';
import { disposeObject } from './scene.js';
import { listCars, carPageUrl, qrCanvas, adminCall, API } from './show-client.js';
import { makeBackdrop, makeClock, CAM, LIT_LAMP_X } from './show-backdrop.js';
import { makeEgg } from './show-egg.js';
import { postLog } from './research.js';
import { makeDecor, DECORS } from './show-decor.js';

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
const scene = new THREE.Scene();
// 카메라: 배경 그림을 렌더한 Blender 카메라와 똑같이 (화각은 화면 비율에 따라 backdrop.resize가 정함)
const camera = new THREE.PerspectiveCamera(CAM.fov, 16 / 9, 1, 900);
camera.up.set(0, 0, 1);
camera.position.set(...CAM.pos);
camera.lookAt(...CAM.at);
const envMap = carEnvironment(renderer);
const SKY_MODE = params.get('sky') || 'cycle';
const skyClock = makeClock(SKY_MODE, +(params.get('cycle') || 0));
const backdrop = makeBackdrop({ scene, renderer, camera });

// 구름 (HTML)
const clouds = [];
for (let i = 0; i < 6; i++) {
  const c = document.createElement('div'); c.className = 'cloud';
  const w = 120 + Math.random() * 160;
  c.style.width = `${w}px`; c.style.top = `${4 + Math.random() * 26}vh`; c.style.opacity = String(0.7 + Math.random() * 0.3);
  // 움직임은 CSS 애니메이션이 아니라 그리기 주기(초당 FPS장)에 맞춰 moveClouds가 옮김: CSS로 두면 구름 때문에 화면 겹 전체를 초당 60번 다시 합침
  clouds.push({ el: c, dur: (110 + Math.random() * 90) * 1000, ph: Math.random() });
  $('clouds').appendChild(c);
}
function moveClouds(now) {
  const w = window.innerWidth;
  for (const k of clouds) {
    const u = (now / k.dur + k.ph) % 1; // 왼쪽 화면 밖 → 오른쪽 화면 밖 (예전 CSS: -30vw → 130vw)
    k.el.style.transform = `translate3d(${Math.round((-0.3 + 1.6 * u) * w)}px,0,0)`;
  }
}

// ---------- 고리 (앞 차로 → 화면 밖에서 돌아 → 뒤 차로 → 화면 밖에서 돌아 → 앞 차로) ----------
let L = 100, R = 200, viewHalf = 40;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  backdrop.resize(w, h); // 화각도 여기서 맞춤
  if (egg) egg.resize();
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
const cars = []; // {id, t, sample, deco, painted, obj, tag, ring, s, v, leaving, newUntil} (deco: 차 사이를 걷는 장식 — 크리스마스 루돌프)
// 퍼레이드에서는 어떤 차든 이름표를 'PBV'로 통일
const vehicleName = () => 'PBV';

// 차 이름표는 캔버스에 그려서 나눠 받는 글꼴이 저절로 안 받아짐 → 이름표 글자를 미리 받아 둠 (못 받아도 3초 뒤엔 그냥 진행)
const TAG_TEXT = '멋진 NEW 차 PBV';
const tagFont = Promise.race([
  Promise.all(['700 54px', '800 34px'].map((f) => document.fonts.load(`${f} "Pretendard Variable"`, TAG_TEXT))).catch(() => {}),
  new Promise((r) => setTimeout(r, 3000)),
]);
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
// 차에 입히는 도안 그림은 반 크기로 (A4 원본 4px/mm 그대로면 차 한 대에 그림 4장, 그래픽 메모리 약 21MB.
// 화면 속 차는 가로 200px 남짓이라 반으로 줄여도 티가 안 남). ?tex=1이면 원본 크기
const TEX_SCALE = +(params.get('tex') || 0.5);
// 칠하기는 작업자(다른 스레드)에서: 1초 넘게 걸리는 계산이라 여기서 하면 그동안 퍼레이드가 멈춤
const paint = (meta) => paintForParade(meta, TEX_SCALE);
function makeCarObj(painted) {
  return makeDrawnCar({ length: CAR_LEN }, painted, { envMap, glass: false }); // 그림자는 차 밑 바닥 그림자 (진짜 그림자는 무거워서 안 씀)
}
// 차를 만들기만 함 (아직 길에는 없음) → enterCar로 길에 넣음
function makeCar({ id = null, t = 0, sample = false, painted, s, isNew = false }) {
  const c = { id, t, sample, painted, obj: makeCarObj(painted), tag: null, ring: null, s, v: V0, leaving: false, newUntil: 0 };
  setTag(c, isNew);
  if (isNew) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(6.2, 7.4, 48), new THREE.MeshBasicMaterial({ color: 0xff7a93, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.position.z = 0.05; ring.scale.set(1, 0.55, 1);
    c.obj.add(ring); c.ring = ring;
  }
  return c;
}
function enterCar(c) {
  if (c.ring) c.newUntil = performance.now() + NEW_MS;
  place(c);
  scene.add(c.obj);
  cars.push(c);
  if (!c.sample) cardQueue.push(c);
  return c;
}
const addCar = (o) => enterCar(makeCar(o));
// 다음 화면이 그려질 때까지 (화면이 꺼져 있어도 멈추지 않게 0.1초 뒤에는 진행)
const nextFrame = () => new Promise((r) => { const t = setTimeout(r, 100); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });
// 차 그림을 그래픽 장치에 한 장면에 한 장씩 올려 둠. 길에 들어온 순간 한꺼번에 올리면 화면이 멈칫함
async function warmUp(c) {
  const maps = new Set();
  c.obj.traverse((o) => { for (const m of [].concat(o.material || [])) for (const t of [m.map, m.roughnessMap]) if (t) maps.add(t); });
  for (const t of maps) { await nextFrame(); await nextFrame(); renderer.initTexture(t); }
}
function removeCar(c) {
  const i = cars.indexOf(c);
  if (i >= 0) cars.splice(i, 1);
  if (c.deco) { scene.remove(c.obj); return; } // 장식 모델은 다시 쓰므로 지우지 않음
  if (c.tag) { c.tag.material.map.dispose(); c.tag.material.dispose(); }
  disposeObject(c.obj);
}
const realCars = () => cars.filter((c) => !c.sample && !c.deco);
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
  if (!samplesPainted) samplesPainted = await Promise.all(SAMPLE_VEHICLES.map((v) => paint({ vehicle: v }).catch(() => null)));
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
const decoWaiting = []; // 화면 밖 들어오는 자리가 비면 넣을 장식
function step(dt) {
  if (decoWaiting.length && entranceClear()) { const c = decoWaiting.shift(); c.s = 0; place(c); scene.add(c.obj); cars.push(c); }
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
    // 처음 켤 때: 차 사진을 한꺼번에 받고 (하나씩 받으면 차가 많을 때 오래 걸림), 다 받은 순서와 상관없이 오래된 것부터 올림
    const [painted] = await Promise.all([Promise.all(recent.map((m) => paint(m).catch(() => null))), tagFont]);
    recent.forEach((m, i) => { if (painted[i] && ids.has(m.id)) addCar({ id: m.id, t: m.t, painted: painted[i], s: freeSpot() }); });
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
  let car = null, entered = false;
  try {
    // 화면 밖에서 다 만들어 두고(칠하기 → 3D 차 → 그림 올리기 → 사진·카드) 마지막에 길에 넣음. 한 번에 하나씩 해서 달리는 차들이 멈추지 않게
    const [painted] = await Promise.all([paint(m), tagFont]);
    await nextFrame();
    car = makeCar({ id: m.id, t: m.t, painted, s: 0, isNew: true });
    await warmUp(car);
    await nextFrame();
    makeQr(car);
    await nextFrame();
    await Promise.race([cardOf(car).ready, new Promise((r) => setTimeout(r, 2000))]);
    await nextFrame();
    fillArrival(car);
    // 앞 차로 왼쪽 화면 밖으로 넣음: 들어오는 자리 앞(GAP_MIN)·뒤(4)가 빌 때까지 기다림 (화면 밖)
    for (let t0 = performance.now(); !entranceClear() && performance.now() - t0 < 20000;) await new Promise((r) => setTimeout(r, 100));
    while (egg.active()) await new Promise((r) => setTimeout(r, 300)); // 크레딧 보는 동안은 도착 알림을 미룸
    if (!lastList || !lastList.cars.some((c) => c.id === m.id)) throw new Error('지워짐');
    enterCar(car); entered = true;
    trim();
    await nextFrame();
    showArrival(car);
    await new Promise((r) => setTimeout(r, ARRIVE_MS));
    hideArrival();
    await new Promise((r) => setTimeout(r, 900 / SPEED));
  } catch (e) { if (car && !entered) removeCar(car); /* 못 받은 차·그사이 지워진 차는 건너뜀 */ }
  arriving = false;
  nextArrival();
}
function entranceClear() {
  return !cars.some((c) => { const s = ((c.s % R) + R) % R; return s < GAP_MIN || s > R - 4; });
}
// 차 카드(차 사진·QR)는 차가 들어올 때 미리 만들어 둠. 눌렀을 때 그리면 그래픽 장치가 일을 끝낼 때까지 화면이 멈춤 (저사양 기기에서 특히 김)
//  - 사진: 이미 떠 있는 차를 같은 렌더러로 화면 밖 그림판에 한 번 더 그림 (새 GPU 연결·셰이더 없음)
//  - 그린 것은 다 될 때까지 기다리지 않고 나중에 받아 옴 (readRenderTargetPixelsAsync)
const SHOT_W = 640, SHOT_H = 450;
const photoScene = new THREE.Scene(), photoCam = new THREE.PerspectiveCamera(28, SHOT_W / SHOT_H, 0.1, 100);
const photoTarget = new THREE.WebGLRenderTarget(SHOT_W, SHOT_H, { samples: 4, colorSpace: THREE.SRGBColorSpace });
photoTarget.texture.internalFormat = 'RGBA8'; // 모서리 다듬기(samples)용 그림판과 형식을 맞춤 (안 맞으면 빈 그림이 됨)
photoTarget.isXRRenderTarget = true; // 화면에 그릴 때와 같은 색 변환(sRGB)을 쓰게 함 → 화면용 셰이더를 그대로 씀 (three 0.170)
{
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-2, -3, 6);
  photoScene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 1.8), sun);
  // 꺼진 가로등: 퍼레이드 장면과 불빛 수가 같아야 셰이더를 새로 만들지 않음
  for (let i = 0; i < LIT_LAMP_X.length; i++) photoScene.add(new THREE.PointLight(0xffffff, 0, 42, 2));
  photoCam.up.set(0, 0, 1);
}
async function takePhoto(c) {
  const g = c.obj, home = g.parent, H = g.userData.shape.H;
  const hidden = [], envs = [], shadows = [];
  g.traverse((o) => {
    if ((o === c.tag || o === c.ring) && o.visible) { o.visible = false; hidden.push(o); }
    if (o.name === 'groundShadow') { shadows.push([o.material, o.material.opacity]); o.material.opacity = 1; }
    if (o.material) for (const m of [].concat(o.material)) if (m.envMap) { envs.push([m, m.envMapIntensity]); m.envMapIntensity = 0.4; } // 밤에도 사진은 밝게
  });
  const buf = new Uint8Array(SHOT_W * SHOT_H * 4);
  let reading;
  try {
    photoScene.add(g); g.position.set(0, 0, 0); g.rotation.z = 0;
    photoCam.position.set(Math.cos(-2.2) * 25, Math.sin(-2.2) * 25, 8); photoCam.lookAt(0, 0, H * 0.42);
    renderer.setRenderTarget(photoTarget);
    renderer.render(photoScene, photoCam);
    reading = renderer.readRenderTargetPixelsAsync(photoTarget, 0, 0, SHOT_W, SHOT_H, buf);
  } finally {
    renderer.setRenderTarget(null);
    for (const o of hidden) o.visible = true;
    for (const [m, v] of envs) m.envMapIntensity = v;
    for (const [m, v] of shadows) m.opacity = v;
    if (home) home.add(g); else photoScene.remove(g);
    place(c);
  }
  await reading;
  const cv = document.createElement('canvas'); cv.width = SHOT_W; cv.height = SHOT_H;
  const x = cv.getContext('2d'), img = x.createImageData(SHOT_W, SHOT_H), d = img.data;
  for (let y = 0; y < SHOT_H; y++) d.set(buf.subarray((SHOT_H - 1 - y) * SHOT_W * 4, (SHOT_H - y) * SHOT_W * 4), y * SHOT_W * 4); // WebGL은 아래 줄부터
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a > 0 && a < 255) for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, d[i + k] * 255 / a); } // 투명도가 곱해진 색을 되돌림
  x.putImageData(img, 0, 0);
  return cv;
}
// 한 번에 한 대씩, 사이를 두고 만듦 (처음 켤 때 한꺼번에 몰리지 않게). 급하면(도착 안내·누름) 바로
function makeQr(c) { if (!c.card) c.card = { qr: qrCanvas(carPageUrl(c.id)), shot: null, ready: null }; }
function cardOf(c) {
  makeQr(c);
  if (!c.card.ready) c.card.ready = takePhoto(c).then((cv) => { c.card.shot = cv; }, () => { /* 사진 없이 QR만 */ });
  return c.card;
}
const cardQueue = [];
setInterval(() => {
  if (pickOpen || !cardQueue.length) return;
  const c = cardQueue.shift();
  if (cars.includes(c)) cardOf(c);
}, 400);
function putShot(out, shot) {
  const x = out.getContext('2d');
  x.clearRect(0, 0, out.width, out.height);
  if (shot) x.drawImage(shot, 0, 0);
}
// 손글씨 차 이름 (PNG로 바꾸지 않고 그대로 옮겨 그림)
function nameCopy(src) {
  const cv = document.createElement('canvas'); cv.width = src.width; cv.height = src.height;
  cv.getContext('2d').drawImage(src, 0, 0);
  cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', '차 이름');
  return cv;
}
let arriveNow = null;
// 도착 카드 내용은 카드가 화면 밖에 있을 때 미리 채워 둠 → showArrival은 내려오게만 함
function fillArrival(c) {
  const { painted } = c;
  putShot($('arriveShot'), cardOf(c).shot);
  const who = $('arriveWho');
  who.innerHTML = '';
  if (painted.nameCanvas) who.appendChild(nameCopy(painted.nameCanvas));
  const sp = document.createElement('span'); sp.textContent = painted.nameCanvas ? vehicleName(painted.vehicle) : `멋진 ${vehicleName(painted.vehicle)}`; who.appendChild(sp);
  const qr = document.createElement('canvas'); qr.width = cardOf(c).qr.width; qr.height = cardOf(c).qr.height;
  qr.getContext('2d').drawImage(cardOf(c).qr, 0, 0);
  $('arriveQr').replaceChildren(qr);
}
function showArrival(c) {
  $('arrive').classList.add('on');
  arriveNow = c.id;
  confetti();
}
// 달리는 차(관람객이 만든 차)를 누르면: 큰 QR로 '내 차 가져가기' (예시 차는 안 열림). 화면을 누르거나 20초 지나면 닫힘
const PICK_MS = 20000;
let pickTimer = 0, pickedAt = 0;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hitBox = new THREE.Box3(), hitAt = new THREE.Vector3();
function carAt(ev) {
  ndc.set((ev.clientX / window.innerWidth) * 2 - 1, -(ev.clientY / window.innerHeight) * 2 + 1); // 캔버스는 늘 화면 전체
  ray.setFromCamera(ndc, camera);
  // 차를 둘러싼 상자로 판정 (삼각형마다 따지면 저사양 기기에서 느리고, 상자가 손가락으로 누르기도 쉬움)
  let best = null, near = Infinity;
  for (const c of realCars()) {
    const { x, y } = c.obj.position, { L: len, W, H } = c.obj.userData.shape;
    hitBox.min.set(x - len / 2, y - W / 2, 0); hitBox.max.set(x + len / 2, y + W / 2, H);
    const p = ray.ray.intersectBox(hitBox, hitAt);
    if (p && p.distanceTo(camera.position) < near) { near = p.distanceTo(camera.position); best = c; }
  }
  return best;
}
let pickOpen = false, pickCar = null, holdUntil = 0;
function showPick(c) {
  pickOpen = true; pickCar = c; pickedAt = performance.now();
  holdUntil = pickedAt + 350; // 카드가 뜨는 동안은 3D를 쉬어 카드가 먼저 그려지게
  const card = cardOf(c);
  putShot($('pickShot'), card.shot);
  if (!card.shot) card.ready.then(() => { if (pickOpen && pickCar === c) putShot($('pickShot'), card.shot); });
  const who = $('pickWho'); who.innerHTML = '';
  if (c.painted.nameCanvas) who.appendChild(nameCopy(c.painted.nameCanvas));
  const sp = document.createElement('span'); sp.textContent = c.painted.nameCanvas ? vehicleName(c.painted.vehicle) : `멋진 ${vehicleName(c.painted.vehicle)}`; who.appendChild(sp);
  $('pickQr').replaceChildren(card.qr);
  $('pick').classList.add('on'); $('pick').setAttribute('aria-hidden', 'false');
  clearTimeout(pickTimer); pickTimer = setTimeout(hidePick, PICK_MS);
  setTimeout(() => postLog({ k: 'show', ev: 'pick', car: c.id }), 300); // 연구용 기록 (켰을 때만): 퍼레이드에서 이 차를 눌렀음
}
function hidePick() {
  clearTimeout(pickTimer);
  pickOpen = false; pickCar = null;
  $('pick').classList.remove('on'); $('pick').setAttribute('aria-hidden', 'true');
}
$('pick').addEventListener('pointerdown', () => { if (performance.now() - pickedAt > 400) hidePick(); });
canvas.addEventListener('pointerdown', (ev) => {
  if (pickOpen || egg.active() || !$('adminModal').hidden || !$('pinModal').hidden) return;
  const c = carAt(ev);
  if (c) showPick(c);
});
function hideArrival() { $('arrive').classList.remove('on'); arriveNow = null; }
// 색종이: 조각마다 HTML 요소로 두면 겹 60장이 초당 60번 따로 움직여 무거움 → 그림판 한 장에 그리기 주기(초당 FPS장)로 그림. 다 떨어지면 숨김
const CONF_COLS = ['#e0526b', '#f3c623', '#1fbdc6', '#276fb7', '#76c26a', '#f59a3c'];
let paper = [];
function confetti() {
  const cv = $('confetti'), now = performance.now();
  cv.width = window.innerWidth; cv.height = window.innerHeight; cv.hidden = false;
  paper = Array.from({ length: 60 }, (_, i) => ({ x: Math.random(), col: CONF_COLS[i % CONF_COLS.length], t0: now + Math.random() * 800, dur: 2400 + Math.random() * 2000 }));
}
function drawConfetti(now) {
  if (!paper.length) return;
  const cv = $('confetti'), c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height);
  paper = paper.filter((p) => now < p.t0 + p.dur);
  if (!paper.length) { cv.hidden = true; return; }
  for (const p of paper) {
    const u = (now - p.t0) / p.dur;
    if (u < 0) continue;
    const a = u * Math.PI * 4, cos = Math.cos(a), sin = Math.sin(a); // 떨어지는 동안 두 바퀴
    c.setTransform(cos, sin, -sin, cos, p.x * cv.width + 6, -11 + u * 1.1 * cv.height);
    c.fillStyle = p.col;
    c.beginPath(); c.roundRect(-6, -9, 12, 18, 3); c.fill();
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
      if (!confirm('이 차를 퍼레이드에서 지울까요? 집에서 보기 링크는 7일 동안 그대로 보여요.')) return;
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
  if (!confirm('올라온 차를 모두 퍼레이드에서 지울까요? 되돌릴 수 없어요. 집에서 보기 링크는 7일 동안 그대로 보여요.')) return;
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
// 차를 누른 것이면 전체 화면으로 바꾸지 않음 (카드가 뜨는 순간 화면 크기까지 바뀌면 크게 멈춤)
canvas.addEventListener('click', () => { if (!pickOpen && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); });

// 날씨·장식 (관리자에서 켜고 끔): 눈·비·크리스마스. 루돌프는 차 고리에 끼어 함께 걷는다
function addWalker(obj, { initial }) {
  const c = { id: null, t: 0, sample: false, deco: true, painted: null, obj, tag: null, ring: null, s: 0, v: V0 * 0.6, leaving: false, newUntil: 0 };
  if (initial) { c.s = freeSpot(); place(c); scene.add(obj); cars.push(c); } else decoWaiting.push(c);
  return c;
}
function removeWalker(c) {
  const i = decoWaiting.indexOf(c);
  if (i >= 0) { decoWaiting.splice(i, 1); return; }
  c.leaving = true;
}
const decor = makeDecor({ scene, backdrop, params, addWalker, removeWalker });
function renderDecor() {
  const box = $('decorBtns');
  box.innerHTML = '';
  for (const d of DECORS) {
    const b = document.createElement('button');
    const isOn = decor.isOn(d.id);
    b.className = `btn toggle${isOn ? ' on' : ''}`; b.setAttribute('aria-pressed', String(isOn));
    b.textContent = `${d.icon} ${d.label} ${isOn ? '켜짐' : '꺼짐'}`;
    b.onclick = () => { decor.set(d.id, !decor.isOn(d.id)); bumpAdmin(); };
    box.appendChild(b);
  }
}
decor.onChange(renderDecor);
renderDecor();

// 숨은 기능: 오른쪽 아파트 3번 터치 → 직원이 나와 손 흔들고 크레딧
const egg = makeEgg({ scene, camera, canvas, shadowLevel: backdrop.shadowLevel, viewHalf: () => viewHalf, busy: () => !!arriveNow || pickOpen || arriving || !$('adminModal').hidden || !$('pinModal').hidden });
window.addEventListener('resize', resize);
resize();
let last = performance.now(), lastSky = -1e9, skyNow = {}, lastEgg = performance.now(), last0 = performance.now();
// ?stats=1: 기기에서 재 보기용 숫자 (초당 장수·그리기 호출·삼각형·그래픽 자원·JS 메모리), 1초마다 갱신
const stats = params.get('stats') ? (() => {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:8px;top:8px;z-index:20;background:rgba(0,0,0,.65);color:#fff;font:600 14px/1.45 monospace;padding:6px 10px;border-radius:8px;white-space:pre;pointer-events:none';
  document.body.appendChild(el);
  let n = 0, t0 = performance.now(), worst = 0, prev = 0, mode = '확인 중';
  paintMode().then((m) => { mode = m === 'worker' ? '뒤에서 (작업자)' : '화면과 같이 (작업자 못 씀)'; });
  return {
    frame(now) {
      n++; if (prev) worst = Math.max(worst, now - prev); prev = now;
      if (now - t0 < 1000) return;
      const i = renderer.info, mem = performance.memory;
      el.textContent = [`fps ${(n * 1000 / (now - t0)).toFixed(1)}  (가장 긴 간격 ${worst.toFixed(0)}ms)`,
        `그리기 ${i.render.calls}  삼각형 ${(i.render.triangles / 1000).toFixed(1)}k`,
        `텍스처 ${i.memory.textures}  모양 ${i.memory.geometries}  차 ${cars.length}대`,
        mem ? `JS 메모리 ${(mem.usedJSHeapSize / 1048576).toFixed(0)} / ${(mem.jsHeapSizeLimit / 1048576).toFixed(0)}MB` : 'JS 메모리 (이 브라우저는 안 알려 줌)',
        `차 칠하기 ${mode}`,
        `화면 ${innerWidth}×${innerHeight} ×${devicePixelRatio}`].join('\n');
      n = 0; t0 = now; worst = 0;
    },
  };
})() : null;
// 초당 FPS장만 그림 (기본 30: 60Hz 화면에서 한 번 걸러 그림. 차가 천천히 달려 차이가 거의 안 보이고 일은 절반). ?fps=60이면 매번
const FPS = +(params.get('fps') || 30), FRAME_MS = 1000 / FPS;
let lastDraw = -1e9, countText = '';
renderer.setAnimationLoop(() => {
  const now = performance.now();
  if (now < holdUntil) return;
  if (now - lastDraw < FRAME_MS - 4) return; // 화면 주기(16.7ms) 흔들림 여유 4ms
  lastDraw = now;
  const dt = Math.min(0.1, (now - last) / 1000) * SPEED;
  last = now;
  step(dt);
  egg.update(Math.min(0.1, (now - lastEgg) / 1000)); lastEgg = now;
  if (now - lastSky > 200) { lastSky = now; skyNow = skyClock(); backdrop.apply(skyNow, cars); backdrop.sun.intensity *= decor.sunFactor(); }
  decor.update(Math.min(0.1, (now - last0) / 1000), skyNow); last0 = now;
  moveClouds(now);
  drawConfetti(now);
  if (stats) stats.frame(now);
  const ct = `지금 달리는 차 ${realCars().length}대`;
  if (ct !== countText) { countText = ct; $('count').textContent = ct; }
  renderer.render(scene, camera);
});
fillSamples();
poll();
setInterval(() => { poll(); }, POLL_MS);

window.__raimShow = {
  state: () => ({
    cars: cars.map((c) => ({ id: c.id, sample: c.sample, s: c.s, x: c.obj.position.x, y: c.obj.position.y, v: c.v, leaving: c.leaving, isNew: !!c.newUntil, name: !!(c.painted && c.painted.nameCanvas), deco: !!c.deco })),
    queue: queue.map((m) => m.id), arriving: arriveNow, busy: arriving, note: $('note').hidden ? '' : $('note').textContent, viewHalf, L, sky: skyNow, egg: egg.state(), decor: decor.state(),
  }),
  poll,
  paintMode, // 'worker' | 'main' (시험용)
  egg: () => egg.start(),
  decor: (id, v) => decor.set(id, v),
};
