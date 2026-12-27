// 집에서 보기 (car.html?id=…): 전시장 모니터·태블릿의 QR로 열림. 아이가 만든 차를 3D로 돌려 보고, 안쪽 보기, 사진 저장
import * as THREE from 'three';
import { makeDrawnCar, carEnvironment } from './car-model.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { carInfo, paintFromServer } from './show-client.js';
import { carPolaroid } from './car-polaroid.js';
import { postLog, randomId } from './research.js';
import { t, setLang, vehicleName as vName } from './i18n.js';

const $ = (id) => document.getElementById(id);
const page = $('page');
const qs = new URLSearchParams(location.search);
const id = qs.get('id') || '';
// 태블릿에서 영어로 본 관람객의 QR에는 &lang=en이 붙음
setLang(qs.get('lang') === 'en' ? 'en' : 'ko');
// 맨 위 왼쪽: 서울로봇인공지능과학관 로고 (사진 저장 오른쪽 아래와 같은 그림, 한글·영어가 함께 있어 언어와 상관없이 같음)
const KICK = () => `<p class="kick"><img src="assets/museum-logo.png" alt="${t('서울로봇인공지능과학관')}" width="378" height="65"></p>`;
page.innerHTML = `${KICK()}<p class="card glass" id="loading">${t('차를 불러오는 중이에요…')}</p>`;
document.title = t('나만의 차');
// 연구용 기록 (서버에서 켰을 때만): 이 페이지를 연 한 번(hid) = 한 줄. 휴대폰을 알아보는 번호는 남기지 않음
// 다른 앱으로 갔다 돌아올 수 있어서, 화면이 가려질 때마다 그때까지 쌓인 값(part 0, 1, …)을 보내고
// 내려받기(research-export.mjs)가 hid마다 마지막 part만 씀
const homeLog = { k: 'home', hid: randomId(), car: id, at: Date.now(), n: {}, dur: 0, part: 0 };
let shownAt = performance.now(), dirty = true;
const countHome = (k) => { homeLog.n[k] = (homeLog.n[k] || 0) + 1; dirty = true; };
function sendHome() {
  if (shownAt !== null) { homeLog.dur = Math.round((homeLog.dur + (performance.now() - shownAt) / 1000) * 10) / 10; shownAt = null; }
  if (!dirty) return;
  dirty = false;
  postLog({ ...homeLog, n: { ...homeLog.n } }, { beacon: true });
  homeLog.part++;
}
addEventListener('pagehide', sendHome);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') sendHome();
  else if (shownAt === null) { shownAt = performance.now(); dirty = true; } // 돌아옴: 보이는 시간을 다시 셈
});
// 이 페이지에서는 괄호 설명((셔틀형)·(Shuttle) 등) 없이 짧은 이름만: PBV·택시·트럭
const vehicleName = (v) => (CAR_TEMPLATES[v] ? vName(v).replace(/\s*\(.*\)\s*$/, '') : t('차'));

function gone(title, msg, vars) {
  page.innerHTML = `${KICK()}<section class="card glass gone"><h1></h1><p></p></section>`;
  page.querySelector('h1').textContent = t(title);
  page.querySelector('p:last-child').textContent = t(msg, vars);
}

async function main() {
  if (!/^[a-z0-9]{10}$/.test(id)) return gone('차를 찾을 수 없어요', 'QR 코드를 다시 찍어 주세요.');
  let r;
  try { r = await carInfo(id); } catch (e) { return gone('불러오지 못했어요', '인터넷 연결을 확인하고 다시 열어 주세요.'); }
  if (r.status === 404) { homeLog.gone = true; sendHome(); return gone('이 차는 이제 볼 수 없어요', '전시에서 만든 차는 {n}일 동안만 볼 수 있어요. 또 놀러 와 주세요!', { n: (r.json && r.json.keepDays) || 7 }); }
  if (!r.ok || !r.json) return gone('불러오지 못했어요', '잠시 뒤 다시 열어 주세요.');
  const meta = r.json;
  homeLog.days = Math.round((Date.now() - meta.t) / 864e5 * 10) / 10; // 전시에서 만든 지 며칠 뒤에 열었나
  dirty = true;
  const painted = await paintFromServer(meta);
  const vn = vehicleName(meta.vehicle);
  const left = Math.max(1, Math.ceil((meta.t + meta.keepDays * 86400e3 - Date.now()) / 86400e3));
  const made = new Date(meta.t);
  page.innerHTML = `
    ${KICK()}
    <div class="title" id="title"></div>
    <div class="stage glass"><canvas id="c"></canvas><span class="hint">${t('손가락으로 돌려 보세요')}</span></div>
    <div class="buttons"><button class="btn" id="inside">${t('안쪽 보기')}</button><button class="btn primary" id="save">${t('사진 저장')}</button></div>
    <div class="flats" id="flats"></div>
    <p class="card glass">${t('{y}년 {m}월 {d}일 전시에서 직접 색칠하고 스캔해서 만든 차예요. 자율주행 도로를 멋지게 달렸어요!', { y: made.getFullYear(), m: made.getMonth() + 1, d: made.getDate(), date: made.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) })}<br><span style="color:var(--fg-3)">${t('이 페이지는 {n}일 더 볼 수 있어요. 사진으로 저장해 두세요.', { n: left })}</span></p>`;
  const title = $('title');
  if (painted.nameCanvas) { const im = document.createElement('img'); im.src = painted.nameCanvas.toDataURL('image/png'); im.alt = t('차 이름'); title.appendChild(im); }
  const sp = document.createElement('span'); sp.textContent = painted.nameCanvas ? vn : t('나만의 {car}', { car: vn }); title.appendChild(sp);
  document.title = t('나만의 {car}', { car: vn });
  for (const k of ['ext', 'int']) { const im = document.createElement('img'); im.src = (k === 'int' ? painted.intSheet : painted.extSheet).toDataURL('image/jpeg', 0.85); im.alt = t(k === 'ext' ? '겉모습 도안' : '뒷모습과 실내 도안'); $('flats').appendChild(im); }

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
  canvas.addEventListener('pointerdown', (e) => { countHome('rotate'); drag = { x: e.clientX, a: ang }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (drag) ang = drag.a - (e.clientX - drag.x) * 0.01; });
  const up = () => { drag = null; idleSince = performance.now(); };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  $('inside').onclick = () => { countHome('inside'); target = target > 0.5 ? 0 : 1; $('inside').textContent = t(target ? '지붕 닫기' : '안쪽 보기'); };
  // 사진 저장: 폴라로이드 한 장 (날짜 = 전시에서 차를 만든 날).
  // 미리 만들어 두어 누르자마자 저장/공유 (아이폰 공유 창은 누른 직후에만 열려서, 기다린 뒤 열면 거절됨)
  const shotName = `RAIM-${meta.vehicle || 'car'}-${made.getFullYear()}${String(made.getMonth() + 1).padStart(2, '0')}${String(made.getDate()).padStart(2, '0')}.png`;
  let shot = null;
  const makeShot = () => (shot = shot || carPolaroid(painted, { date: made, label: t('나만의 {car}', { car: vn }) }).then((blob) => { window.__raimPolaroid = blob; return blob; }).catch((e) => { shot = null; throw e; }));
  setTimeout(() => makeShot().catch(() => {}), 1200);
  const download = (blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = shotName; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('save').onclick = async () => {
    const b = $('save'); if (b.disabled) return;
    countHome('save');
    const ready = window.__raimPolaroid;
    if (ready && ios && navigator.canShare) {
      // 이미 만들어 둔 사진: 기다림 없이 바로 공유 창 (→ 사진에 저장)
      const file = new File([ready], shotName, { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') download(ready); }
        return;
      }
    }
    b.disabled = true; b.textContent = t('사진 만드는 중…');
    try { download(await makeShot()); }
    catch (e) { alert(t('사진을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.')); }
    finally { b.disabled = false; b.textContent = t('사진 저장'); }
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
