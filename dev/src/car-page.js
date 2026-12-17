// 집에서 보기 (car.html?id=…): 전시장 모니터·태블릿의 QR로 열림. 아이가 만든 차를 3D로 돌려 보고, 안쪽 보기, 사진 저장
import * as THREE from 'three';
import { makeDrawnCar, carEnvironment } from './car-model.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { carInfo, paintFromServer } from './show-client.js';
import { carPolaroid } from './car-polaroid.js';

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
    <div class="title" id="title"></div>
    <div class="stage glass"><canvas id="c"></canvas><span class="hint">손가락으로 돌려 보세요</span></div>
    <div class="buttons"><button class="btn" id="inside">안쪽 보기</button><button class="btn primary" id="save">사진 저장</button></div>
    <div class="flats" id="flats"></div>
    <p class="card glass">${made.getFullYear()}년 ${made.getMonth() + 1}월 ${made.getDate()}일 전시에서 직접 색칠하고 스캔해서 만든 차예요. 자율주행 도로를 멋지게 달렸어요!<br><span style="color:var(--fg-3)">이 페이지는 ${left}일 더 볼 수 있어요. 사진으로 저장해 두세요.</span></p>`;
  const title = $('title');
  if (painted.nameCanvas) { const im = document.createElement('img'); im.src = painted.nameCanvas.toDataURL('image/png'); im.alt = '차 이름'; title.appendChild(im); }
  const sp = document.createElement('span'); sp.textContent = painted.nameCanvas ? vn : `나만의 ${vn}`; title.appendChild(sp);
  document.title = `나만의 ${vn}`;
  for (const k of ['ext', 'int']) { const im = document.createElement('img'); im.src = (k === 'int' ? painted.intSheet : painted[k]).toDataURL('image/jpeg', 0.85); im.alt = k === 'ext' ? '겉모습 도안' : '뒷모습과 실내 도안'; $('flats').appendChild(im); }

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
  // 사진 저장: 폴라로이드 한 장 (날짜 = 전시에서 차를 만든 날)
  $('save').onclick = async () => {
    const b = $('save'); if (b.disabled) return;
    b.disabled = true; b.textContent = '사진 만드는 중…';
    try {
      const blob = await carPolaroid(painted, { date: made, label: `나만의 ${vn}` });
      const name = `RAIM-${meta.vehicle || 'car'}-${made.getFullYear()}${String(made.getMonth() + 1).padStart(2, '0')}${String(made.getDate()).padStart(2, '0')}.png`;
      const file = new File([blob], name, { type: 'image/png' });
      // 아이폰 등 내려받기가 어려운 곳은 공유 창(사진에 저장), 나머지는 바로 내려받기
      const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (ios && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] }).catch(() => {});
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      window.__raimPolaroid = blob;
    } finally { b.disabled = false; b.textContent = '사진 저장'; }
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
main().catch((e) => { gone('불러오지 못했어요', '잠시 뒤 다시 열어 주세요.'); window.__raimCar = { ok: false, err: String(e) }; });
