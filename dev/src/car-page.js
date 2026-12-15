// 집에서 보기 (car.html?id=…): 전시장 모니터·태블릿의 QR로 열림. 나만의 차 카드(저장) + 아이가 만든 차를 3D로 돌려 보고, 안쪽 보기, 사진 저장
import * as THREE from 'three';
import { makeDrawnCar, carEnvironment } from './car-model.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { carInfo, paintFromServer } from './show-client.js';
import { carSnapshot } from './car-snapshot.js';
import { drawCard } from './car-card.js';

const $ = (id) => document.getElementById(id);
const page = $('page');
const id = new URLSearchParams(location.search).get('id') || '';
const vehicleName = (v) => (CAR_TEMPLATES[v] ? CAR_TEMPLATES[v].name : '차');

function gone(title, msg) {
  page.innerHTML = `<p class="kick">도로 위의 상상 · 나만의 차</p><section class="card glass gone"><h1></h1><p></p></section>`;
  page.querySelector('h1').textContent = title;
  page.querySelector('p:last-child').textContent = msg;
}

async function main() {
  if (!/^[a-z0-9]{10}$/.test(id)) return gone('차를 찾을 수 없어요', 'QR 코드를 다시 찍어 주세요.');
  let r;
  try { r = await carInfo(id); } catch (e) { return gone('불러오지 못했어요', '인터넷 연결을 확인하고 다시 열어 주세요.'); }
  if (r.status === 404) return gone('이 차는 이제 볼 수 없어요', `전시에서 만든 차는 ${(r.json && r.json.keepDays) || 7}일 동안만 볼 수 있어요. 또 놀러 와 주세요!`);
  if (!r.ok || !r.json) return gone('불러오지 못했어요', '잠시 뒤 다시 열어 주세요.');
  const meta = r.json;
  const painted = await paintFromServer(meta);
  const vn = vehicleName(meta.vehicle);
  const left = Math.max(1, Math.ceil((meta.t + meta.keepDays * 86400e3 - Date.now()) / 86400e3));
  const made = new Date(meta.t);
  page.innerHTML = `
    <p class="kick">도로 위의 상상 · 나만의 차</p>
    <div class="holo"><div class="tilt" id="tilt"><span class="wait">카드를 만드는 중이에요…</span><i class="shine"></i><i class="glare"></i></div></div>
    <div class="buttons"><button class="btn primary" id="saveCard" disabled>카드 저장</button></div>
    <div class="title" id="title"></div>
    <div class="stage glass"><canvas id="c"></canvas><span class="hint">손가락으로 돌려 보세요</span></div>
    <div class="buttons"><button class="btn" id="inside">안쪽 보기</button><button class="btn primary" id="save">사진 저장</button></div>
    <div class="flats" id="flats"></div>
    <p class="card glass">${made.getFullYear()}년 ${made.getMonth() + 1}월 ${made.getDate()}일 전시에서 직접 색칠하고 스캔해서 만든 차예요. 자율주행 도로를 멋지게 달렸어요!<br><span style="color:var(--fg-3)">이 페이지는 ${left}일 더 볼 수 있어요. 사진으로 저장해 두세요.</span></p>`;
  const title = $('title');
  if (painted.nameCanvas) { const im = document.createElement('img'); im.src = painted.nameCanvas.toDataURL('image/png'); im.alt = '차 이름'; title.appendChild(im); }
  const sp = document.createElement('span'); sp.textContent = painted.nameCanvas ? vn : `나만의 ${vn}`; title.appendChild(sp);
  document.title = `나만의 ${vn}`;
  for (const k of ['ext', 'int']) { const im = document.createElement('img'); im.src = painted[k].toDataURL('image/jpeg', 0.85); im.alt = k === 'ext' ? '겉모습 도안' : '앞뒤와 실내 도안'; $('flats').appendChild(im); }

  setupCard(painted, meta, vn);

  // 3D: 천천히 돌고, 끌면 돌림
  const canvas = $('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.localClippingEnabled = true;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-2, -3, 6); scene.add(sun);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.up.set(0, 0, 1);
  const car = makeDrawnCar({ length: 10 }, painted, { envMap: carEnvironment(renderer) });
  scene.add(car);
  scene.add(new THREE.Mesh(new THREE.CircleGeometry(8, 48), new THREE.MeshBasicMaterial({ color: 0x00448b, transparent: true, opacity: 0.08 })));
  const H = car.userData.shape.H;
  let ang = -2.1, drag = null, open = 0, target = 0, last = performance.now(), idleSince = 0;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, a: ang }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (drag) ang = drag.a - (e.clientX - drag.x) * 0.01; });
  const up = () => { drag = null; idleSince = performance.now(); };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  $('inside').onclick = () => { target = target > 0.5 ? 0 : 1; $('inside').textContent = target ? '지붕 닫기' : '안쪽 보기'; };
  $('save').onclick = () => {
    const a = document.createElement('a');
    a.href = carSnapshot(painted, { w: 1200, h: 860 });
    a.download = `나만의-${vn}.png`;
    a.click();
  };
  renderer.setAnimationLoop(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    if (!drag && now - idleSince > 1500) ang += dt * 0.35;
    open += (target - open) * Math.min(1, dt * 4);
    const r = (24 - open * 8) * Math.max(1, 0.85 / camera.aspect), z = 7 + open * 8;
    camera.position.set(Math.cos(ang) * r, Math.sin(ang) * r, z);
    camera.lookAt(0, 0, H * 0.45);
    car.userData.setOpen(open);
    renderer.render(scene, camera);
  });
  window.__raimCar = { ok: true, vehicle: meta.vehicle, name: !!painted.nameCanvas };
}
// 카드: 그려서 보여 주고 [카드 저장]. 휴대폰을 기울이거나 카드 위에서 손가락을 움직이면 살짝 돌며 반짝임
async function setupCard(painted, meta, vn) {
  const tilt = $('tilt');
  let card;
  try { card = await drawCard(painted, meta); } catch (e) { tilt.querySelector('.wait').textContent = '카드를 만들지 못했어요'; return; }
  tilt.querySelector('.wait').remove();
  tilt.prepend(card);
  const btn = $('saveCard');
  btn.disabled = false;
  btn.onclick = () => card.toBlob(async (blob) => {
    const name = `나만의-${vn}-카드.png`;
    const file = new File([blob], name, { type: 'image/png' });
    // 휴대폰: 공유 창(사진 저장)이 되면 그걸로, 아니면 내려받기
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');

  // 기울기 (-1~1): 손가락·마우스 > 휴대폰 기울기 > 저절로 천천히 흔들림
  let tx = 0, ty = 0, x = 0, y = 0, lastInput = 0, gyro = null;
  const fromPointer = (e) => { const r = tilt.getBoundingClientRect(); tx = ((e.clientX - r.left) / r.width) * 2 - 1; ty = ((e.clientY - r.top) / r.height) * 2 - 1; lastInput = performance.now(); };
  tilt.addEventListener('pointermove', fromPointer);
  tilt.addEventListener('pointerdown', (e) => {
    fromPointer(e);
    // iPhone은 기울기를 쓰려면 한 번 허락이 필요
    if (!gyro && window.DeviceOrientationEvent && DeviceOrientationEvent.requestPermission) DeviceOrientationEvent.requestPermission().catch(() => {});
  });
  window.addEventListener('deviceorientation', (e) => {
    if (e.gamma == null) return;
    if (!gyro) gyro = { b: e.beta, g: e.gamma };
    gyro.b += (e.beta - gyro.b) * 0.01; gyro.g += (e.gamma - gyro.g) * 0.01; // 처음 잡은 자세를 기준으로 (천천히 따라감)
    if (performance.now() - lastInput < 1500) return;
    tx = Math.max(-1, Math.min(1, (e.gamma - gyro.g) / 18)); ty = Math.max(-1, Math.min(1, (e.beta - gyro.b) / 18));
    lastInput = performance.now() - 1000;
  });
  const loop = (now) => {
    if (now - lastInput > 2000) { tx = Math.sin(now / 1400) * 0.55; ty = Math.sin(now / 2100) * 0.3; }
    x += (tx - x) * 0.12; y += (ty - y) * 0.12;
    const st = tilt.style;
    st.setProperty('--ry', `${(x * 9).toFixed(2)}deg`); st.setProperty('--rx', `${(-y * 9).toFixed(2)}deg`);
    st.setProperty('--sx', `${(50 + x * 45).toFixed(1)}%`); st.setProperty('--sy', `${(50 + y * 45).toFixed(1)}%`);
    st.setProperty('--gx', `${(50 + x * 40).toFixed(1)}%`); st.setProperty('--gy', `${(30 + y * 40).toFixed(1)}%`);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  window.__raimCard = { ok: true, purpose: !!painted.purposeCanvas, name: !!painted.nameCanvas };
}
main().catch((e) => { gone('불러오지 못했어요', '잠시 뒤 다시 열어 주세요.'); window.__raimCar = { ok: false, err: String(e) }; });
