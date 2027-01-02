// 관람객 흐름: [시작하기] → 도안 두 장 스캔(① 겉모습, ② 앞·뒤와 실내, 순서 상관없음) → 3D 미리보기 → [이 차로 달리기] → AR
//  - 화면 위 진행 단계: 1 겉모습 → 2 앞·뒤와 실내 → 3 나만의 차 확인 (찍은 쪽은 ✓, 지금 할 단계는 진하게)
//  - 큰 안내 카드: 제목(무엇을) + 설명(어떻게) + 작은 도안 그림(카메라에서 찾은 모서리 무늬가 초록)
//  - 표식 번호로 어느 차(PBV(셔틀형)·택시(승용형)·트럭(화물형))의 몇 쪽인지 알아서, 아무 장이나 먼저 비춰도 된다
//  - 한 장만 찍고 [이 장만으로 만들기]를 누르면 나머지 쪽은 빈 도안 그림으로
//  - 유아용 한 장 도안(표식 232~243)은 한 장으로 끝: 두 장 도안 그림으로 바꿔(car-kids.js) 바로 미리보기. 진행 단계는 1 유아용 도안 → 2 나만의 차 확인
// 카메라(getUserMedia)는 미리보기로 넘어갈 때 끈다 (AR이 시작될 때 ARCore가 카메라를 써야 해서).
import * as THREE from 'three';
import { sheetMarkers, sheetHomography, rectify, normalizeColors, scanImage, scanNameBox, MARKER_MAP } from './car-scan.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { paintCar } from './car-paint.js';
import { kidsToPages } from './car-kids.js';
import { makeDrawnCar, carEnvironment } from './car-model.js';
import { disposeObject } from './scene.js';
import { visit, researchOn } from './research.js'; // 연구용 관람 기록 (켜졌을 때만)
import { keepCar } from './show-client.js';
import { t, tx, bind, josa, vehicleName } from './i18n.js';

const $ = (id) => document.getElementById(id);
const DET_W = 960; // 찾기용 축소 영상 폭
const AUTO_FRAMES = 4; // 표식이 4개 이만큼 이어서 보이고 흔들림이 작으면 저절로 찍음
// 스캔·미리보기 화면에서 이만큼 아무도 누르지 않으면(스캔 중에는 도안 무늬도 안 보이면) 처음 화면으로.
// 관람객이 그냥 가 버리면 관람이 며칠씩 열려 있었음(2026-12-31). 도안을 찾아 색칠하러 갈 시간은 넉넉히
const IDLE_MS = window.__raimScanIdleMs || 3 * 60000;
const PAGE_NAME = { ext: '① 겉모습', int: '② 뒷모습과 실내', kid: '유아용 도안' }; // 한국어 (화면에는 t()로)
export const DEFAULT_VEHICLE = 'taxi';
const STEPS = ['겉모습', '뒷모습과 실내', '나만의 차 확인'];
const KID_STEPS = ['유아용 도안', '나만의 차 확인'];
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
// 진행 단계 표시. states: 단계마다 'done' | 'current' | 'todo'
export function stepperHtml(states, steps = STEPS) {
  return '<ol class="stepper">' + steps.map((label, i) => {
    const s = states[i];
    return `<li class="st ${s}"${s === 'current' ? ' aria-current="step"' : ''}><span class="st-dot">${s === 'done' ? CHECK : i + 1}</span>` +
      `<span class="st-label"><small>${t('{n}단계', { n: i + 1 })}</small>${t(label)}</span>${s === 'done' ? `<span class="sr-only">${t('(완료)')}</span>` : ''}</li>`;
  }).join('') + '</ol>';
}
// 표식(종이 위 자리) → 작은 도안 그림의 모서리 번호 (0 왼쪽 위, 1 오른쪽 위, 2 오른쪽 아래, 3 왼쪽 아래)
function cornerOf(id) {
  const c = MARKER_MAP.get(id).c[0];
  const left = c[0] < 105, top = c[1] < 148.5;
  return top ? (left ? 0 : 1) : (left ? 3 : 2);
}

export function createCarFlow({ getAR, onRun, onBack }) {
  let stream = null, timer = null, detector = null, busy = false;
  let last = null, steady = 0, prevCenters = null, lastKey = null;
  let scan = { vehicle: null, ext: null, int: null, kid: null }; // 찍은 쪽 (펴진 캔버스). kid: 유아용 한 장(찍은 그대로)
  let painted = null; // 미리보기·AR에 쓰는 그림 (paintCar 결과)
  const small = document.createElement('canvas');
  const sctx = small.getContext('2d', { willReadFrequently: true });
  const video = $('scanVideo'), overlay = $('scanOverlay');
  // 방치 시간: 누르거나(스캔·미리보기 화면, 미리보기 위 '가로로 돌려 주세요' 안내) 도안 무늬가 보이면 다시 셈
  let idleTimer = 0;
  const onScreen = () => !$('scan').hidden || !$('preview').hidden;
  function idleReset() {
    clearTimeout(idleTimer);
    idleTimer = onScreen() ? setTimeout(idleOut, IDLE_MS) : 0;
  }
  function idleOut() {
    idleTimer = 0;
    if (!onScreen()) return;
    const where = $('scan').hidden ? 'preview' : 'scan';
    if (where === 'scan' && busy) { idleReset(); return; } // 찍는 중·차 만드는 중이면 조금 더
    closePreview(); close();
    $('start').hidden = false;
    onBack(where === 'scan' ? 'scanTimeout' : 'previewTimeout');
  }
  for (const id of ['scan', 'preview', 'rotate']) $(id).addEventListener('pointerdown', idleReset, true);

  // 안내 카드: title = 무엇을 할지(크게), sub = 어떻게(작게)
  // 한국어 문장 + vars를 넘기면 언어에 맞게 (언어를 바꾸면 떠 있는 안내도 바로 바뀜)
  const guide = (title, sub = '', ok = false, vars) => {
    tx('scanGuide', title, vars);
    tx('scanSub', sub, vars);
    $('scanGuide').classList.toggle('ok', ok);
  };
  // 찾은 모서리 무늬를 작은 도안 그림·종이 자리에 표시
  let shownCorners = '';
  function showCorners(markers, ready) {
    const on = new Set(markers.map((m) => cornerOf(m.id)));
    const key = [...on].sort().join() + (ready ? '!' : '');
    if (key === shownCorners) return;
    shownCorners = key;
    for (const el of document.querySelectorAll('#scanSheet .mk')) el.classList.toggle('on', on.has(+el.dataset.c));
    $('scanSheet').classList.toggle('hunt', on.size < 4);
    $('scanFrame').classList.toggle('ready', !!ready);
  }
  const ensureDetector = () => {
    const AR = getAR();
    if (AR && !detector) detector = new AR.Detector({ dictionaryName: 'ARUCO_MIP_36h12' });
    return detector;
  };
  const captured = () => ['ext', 'int'].filter((p) => scan[p]);
  function showProgress() {
    const v = scan.vehicle && CAR_TEMPLATES[scan.vehicle];
    // 지금 할 단계: 아직 안 찍은 쪽 중 앞의 것 (순서는 상관없지만 ①부터 권함)
    const next = ['ext', 'int'].find((p) => !scan[p]);
    const states = [...['ext', 'int'].map((p) => (scan[p] ? 'done' : p === next ? 'current' : 'todo')), 'todo'];
    bind('scanSteps', () => stepperHtml(states), true);
    $('scanChip').hidden = !v;
    const vk = scan.vehicle;
    if (v) tx('scanChip', '{car} 도안', { car: () => vehicleName(vk) }); else tx('scanChip', '');
    tx('scanSkip', captured().length ? '이 한 장으로 완성' : '도안 없이 기본 차로');
  }
  const HOW = '네 모서리의 검은 무늬 4개가\n모두 보이게 비춰 주세요';
  function idleGuide() {
    const have = captured();
    if (!have.length) guide('도안 한 장을 비춰 주세요', '{how}\n어느 장부터 해도 괜찮아요', false, { how: () => t(HOW) });
    else guide('좋아요! 이제 {page} 장을 비춰 주세요', HOW, true, { page: () => t(PAGE_NAME[have[0] === 'ext' ? 'int' : 'ext']) });
  }

  // ── 스캔 화면 ──
  async function open() {
    scan = { vehicle: null, ext: null, int: null, kid: null }; painted = null;
    $('start').hidden = true; $('preview').hidden = true; $('scan').hidden = false;
    $('scanShot').disabled = true;
    last = null; steady = 0; prevCenters = null; busy = false; lastKey = null;
    shownCorners = null; showCorners([], false);
    showProgress(); clearOverlay();
    visit.ev('scanOpen');
    idleReset();
    if (!ensureDetector()) { guide('표식을 알아보는 기능을 불러오지 못했어요', '[도안 없이 기본 차로]로 계속할 수 있어요'); return; }
    guide('카메라를 켜는 중이에요…', '잠깐만 기다려 주세요');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    } catch (e) {
      stream = null;
      visit.ev('camFail');
      guide('카메라를 열 수 없어요', '카메라 사용을 허용했는지 확인해 주세요\n[도안 없이 기본 차로]로 계속할 수도 있어요');
      return;
    }
    if ($('scan').hidden) { stopCamera(); return; } // 그사이 나감
    video.srcObject = stream;
    try { await video.play(); } catch (e) { /* 자동 재생 실패해도 프레임은 옴 */ }
    idleGuide();
    loop();
  }
  function stopCamera() {
    clearTimeout(timer); timer = null;
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = null;
    video.srcObject = null;
  }
  function close() { stopCamera(); $('scan').hidden = true; if (!onScreen()) { clearTimeout(idleTimer); idleTimer = 0; } }

  function loop() {
    timer = setTimeout(loop, 120);
    if (busy || !stream || video.readyState < 2 || !video.videoWidth) return;
    const vw = video.videoWidth, vh = video.videoHeight, sc = Math.max(1, vw / DET_W);
    small.width = Math.round(vw / sc); small.height = Math.round(vh / sc);
    sctx.drawImage(video, 0, 0, small.width, small.height);
    const found = sheetMarkers(detector.detect(sctx.getImageData(0, 0, small.width, small.height)), sc);
    const hm = sheetHomography(found.markers);
    drawOverlay(found.markers, vw, vh);
    const key = found.vehicle ? `${found.vehicle}/${found.page}` : null;
    const centers = found.markers.map((m) => [m.id, (m.c[0][0] + m.c[2][0]) / 2, (m.c[0][1] + m.c[2][1]) / 2]);
    const moved = prevCenters && key === lastKey && centers.length === prevCenters.length
      ? Math.max(...centers.map(([id, x, y]) => { const p = prevCenters.find((q) => q[0] === id); return p ? Math.hypot(x - p[1], y - p[2]) : 1e9; })) : 1e9;
    prevCenters = centers; lastKey = key;
    const ready = hm && hm.ok;
    $('scanShot').disabled = !ready;
    if (ready) last = { found, sc };
    const n = found.markers.length;
    if (n) idleReset(); // 도안을 비추고 있으면 방치가 아님
    showCorners(found.markers, n === 4 && ready);
    if (!n) { steady = 0; idleGuide(); return; }
    const already = scan[found.page] && scan.vehicle === found.vehicle;
    const fv = found.vehicle, fp = found.page;
    const what = () => `${vehicleName(fv)} ${t(PAGE_NAME[fp])}`;
    const wv = (a, b) => ({ what, n, josa: () => josa(what(), a, b) });
    if (already) { steady = 0; guide('{what}{josa} 이미 찍었어요', '다른 장을 비춰 주세요\n다시 찍으려면 [찍기]를 눌러요', true, wv('은', '는')); return; }
    if (n === 4 && ready && moved < vw * 0.012) steady++; else steady = 0;
    if (n === 4) guide('{what}{josa} 찾았어요!', steady ? '그대로 잠깐만 들고 있으면 저절로 찍혀요' : '흔들리지 않게 잠깐만 멈춰 주세요', true, wv('을', '를'));
    else if (n === 3) guide('{what}: 무늬를 3개 찾았어요', '하나 더 보이게 하거나 [찍기]를 눌러요', true, wv());
    else guide('네 모서리가 모두 보이게 비춰 주세요', '{what}: 무늬를 {n}개 찾았어요 (4개 필요)\n종이를 조금 더 멀리 두고 비춰 보세요', false, wv());
    if (steady >= AUTO_FRAMES) capture();
  }
  function clearOverlay() { const ctx = overlay.getContext('2d'); ctx.clearRect(0, 0, overlay.width, overlay.height); }
  // 찾은 표식을 화면(영상은 object-fit: cover)에 초록 사각형으로
  function drawOverlay(found, vw, vh) {
    const cw = overlay.clientWidth, ch = overlay.clientHeight;
    if (overlay.width !== cw || overlay.height !== ch) { overlay.width = cw; overlay.height = ch; }
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    const s = Math.max(cw / vw, ch / vh), ox = (cw - vw * s) / 2, oy = (ch - vh * s) / 2;
    ctx.lineWidth = 4; ctx.strokeStyle = '#3ddc84'; ctx.fillStyle = 'rgba(61,220,132,.25)';
    for (const m of found) {
      ctx.beginPath();
      m.c.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * s, oy + y * s) : ctx.moveTo(ox + x * s, oy + y * s)));
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }

  // 찍기: 원본 해상도로 다시 찾아 펴기
  async function capture() {
    if (busy || !stream || !last) return;
    busy = true; steady = 0;
    guide('찍었어요!', '그림을 반듯하게 펴는 중이에요…', true);
    $('scanShot').disabled = true;
    await new Promise((r) => setTimeout(r, 30)); // 안내가 먼저 보이게
    const vw = video.videoWidth, vh = video.videoHeight;
    const full = document.createElement('canvas');
    full.width = vw; full.height = vh;
    const fctx = full.getContext('2d', { willReadFrequently: true });
    fctx.drawImage(video, 0, 0);
    const img = fctx.getImageData(0, 0, vw, vh);
    let found = sheetMarkers(detector.detect(img), 1);
    let hm = sheetHomography(found.markers);
    if (!hm || !hm.ok || found.vehicle !== last.found.vehicle || found.page !== last.found.page) { found = last.found; hm = sheetHomography(found.markers); }
    const flat = rectify(img, hm.H, 4);
    const levels = normalizeColors(flat);
    const cv = toCanvas(flat);
    if (found.page === 'kid') await addKids(found.vehicle, img, hm.H, levels, cv);
    else {
      if (found.page === 'ext') cv.nameHi = nameHiCanvas(scanNameBox(img, hm.H, levels)); // 차 이름은 따로 촘촘하게
      await addPage(found.vehicle, found.page, cv);
    }
    busy = false;
  }
  // 유아용 한 장: 두 장 도안 그림으로 바꿔 넣고 바로 미리보기 (앞서 찍은 두 장 도안은 버림)
  async function addKids(vehicle, img, H, levels, sheet) {
    visit.ev('page', `${vehicle}-kid`);
    const k = await kidsToPages(img, H, vehicle, levels);
    k.ext.nameHi = nameHiCanvas(k.nameHi);
    scan = { vehicle, ext: k.ext, int: k.int, kid: sheet };
    await finish();
  }
  function nameHiCanvas(n) { return { canvas: toCanvas(n.image), box: n.box, scale: n.scale }; }
  function toCanvas(flat) {
    const cv = document.createElement('canvas');
    cv.width = flat.width; cv.height = flat.height;
    cv.getContext('2d').putImageData(new ImageData(flat.data, flat.width, flat.height), 0, 0);
    return cv;
  }
  // 한 장을 받음: 다른 차 도안이면 새로 시작. 두 장이 다 모이면 미리보기
  async function addPage(vehicle, page, cv) {
    visit.ev('page', `${vehicle}-${page}`);
    if (scan.kid || (scan.vehicle && scan.vehicle !== vehicle)) {
      visit.ev('switch');
      scan = { vehicle: null, ext: null, int: null, kid: null };
      guide('{car} 도안으로 새로 시작해요', '', true, { car: () => vehicleName(vehicle) });
    }
    scan.vehicle = vehicle; scan[page] = cv;
    showProgress();
    if (scan.ext && scan.int) await finish();
    else idleGuide();
  }
  let keep = null; // 연구용 보관 (Promise → rid|null)
  async function finish() {
    const vehicle = scan.vehicle || DEFAULT_VEHICLE;
    guide('나만의 차를 만드는 중이에요…', '잠깐만 기다려 주세요', true);
    painted = await paintCar(vehicle, { ext: scan.ext, int: scan.int });
    visit.set('vehicle', vehicle);
    visit.set('own', !!(scan.ext || scan.int)); // 내 도안으로 만든 차인가 (아니면 기본 차)
    visit.set('pages', scan.kid ? ['kid'] : ['ext', 'int'].filter((p) => scan[p]));
    // 연구용: 찍은 차는 [자랑하기]를 안 해도 보관함에 (다시 찍으면 그 차도 따로). 기다리지 않음
    keep = null;
    if (researchOn() && visit.sid && (scan.ext || scan.int)) { // 관리자 시험(관람 기록 없음)은 빼고
      const snap = { vehicle, ext: scan.ext, int: scan.int, painted };
      keep = keepCar(snap, visit.sid).then((rid) => { if (rid) visit.ev('kept', rid); return rid; });
    }
    close();
    openPreview(!!(scan.ext || scan.int));
  }
  // ── 미리보기 ──
  let pv = null;
  function openPreview(scanned) {
    $('start').hidden = true; $('scan').hidden = true; $('preview').hidden = false;
    const vk = painted.vehicle;
    visit.ev('preview', scanned ? 1 : 0);
    tx('previewTitle', scanned ? '나만의 {car} 완성!' : '기본 {car}{josa} 달려요', { car: () => vehicleName(vk), josa: () => josa(vehicleName(vk), '으로', '로') });
    tx('goMsg', '');
    const kid = scan.kid;
    const states = kid ? ['done', 'current'] : [scan.ext ? 'done' : 'todo', scan.int ? 'done' : 'todo', 'current'];
    bind('previewSteps', () => stepperHtml(states, kid ? KID_STEPS : STEPS), true);
    for (const p of ['ext', 'int']) {
      const c = $(p === 'ext' ? 'previewFlat' : 'previewFlat2');
      c.hidden = !!kid && p === 'int'; // 유아용은 찍은 한 장 그대로
      c.width = 420; c.height = 594;
      c.getContext('2d').drawImage(kid ? kid : p === 'int' ? painted.intSheet : painted.extSheet, 0, 0, c.width, c.height);
    }
    $('previewFlatWrap').hidden = !scanned;
    startPreview3D();
    idleReset();
  }
  function startPreview3D() {
    stopPreview3D();
    // 앞 미리보기가 GPU 연결(컨텍스트)을 돌려준 캔버스는 다시 못 쓰니 새 캔버스로 바꿈
    const oldCv = $('previewCanvas'), canvas = document.createElement('canvas');
    canvas.id = 'previewCanvas';
    oldCv.replaceWith(canvas);
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch (e) { return; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.localClippingEnabled = true;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 1.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-2, -3, 6); scene.add(sun);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    camera.up.set(0, 0, 1);
    const car = makeDrawnCar({ length: 10 }, painted, { envMap: carEnvironment(renderer) });
    scene.add(car);
    const H = car.userData.shape.H;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(8, 48), new THREE.MeshBasicMaterial({ color: 0x00448b, transparent: true, opacity: 0.08 }));
    scene.add(disc);
    pv = { renderer, scene, camera, car, raf: 0, open: 0, target: 0, t0: performance.now(), last: 0 };
    const frame = () => {
      pv.raf = requestAnimationFrame(frame);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (canvas.width !== Math.round(w * renderer.getPixelRatio())) renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      const now = performance.now(), t = (now - pv.t0) / 1000, ang = (pv.fixAng ?? (-2.1 + t * 0.4));
      const dt = Math.min(0.1, (now - (pv.last || now)) / 1000); pv.last = now;
      // 안쪽 보기: 카메라가 차 위로 다가가며 지붕이 사라짐 (AR에서 가까이 갈 때와 같음)
      pv.open += (pv.target - pv.open) * Math.min(1, dt * 4);
      if (Math.abs(pv.target - pv.open) < 0.01) pv.open = pv.target;
      const r = 24 - pv.open * 8, z = 7 + pv.open * 8;
      camera.position.set(Math.cos(ang) * r, Math.sin(ang) * r, z);
      camera.lookAt(0, 0, H * 0.45);
      car.userData.setOpen(pv.open);
      renderer.render(scene, camera);
    };
    frame();
    setInsideButton();
  }
  function stopPreview3D() {
    if (!pv) return;
    cancelAnimationFrame(pv.raf);
    disposeObject(pv.car);
    pv.renderer.dispose();
    try { pv.renderer.forceContextLoss(); } catch (e) { /* 무시 */ }
    pv = null;
  }
  // AR을 시작하기 직전: 미리보기 3D를 멈추고 GPU 연결을 돌려줌. ARCore가 시작될 때 GPU 연결이 둘이면
  // 일부 안드로이드 기기에서 AR 화면 쪽 연결이 끊겨 "AR을 준비하다 문제가 생겼어요"가 났음.
  // 화면이 비지 않게 마지막 장면을 그림으로 남겨 둠
  function releasePreview3D() {
    if (!pv) return;
    const box = $('previewCanvas').parentElement;
    try {
      pv.renderer.render(pv.scene, pv.camera);
      box.style.background = `center / contain no-repeat url(${pv.renderer.domElement.toDataURL('image/png')})`;
    } catch (e) { /* 그림을 못 남겨도 계속 */ }
    stopPreview3D();
  }
  function setInsideButton() { tx('btnInside', pv && pv.target > 0.5 ? '지붕 닫기' : '안쪽 보기'); }
  function closePreview() { stopPreview3D(); $('previewCanvas').parentElement.style.background = ''; $('preview').hidden = true; if (!onScreen()) { clearTimeout(idleTimer); idleTimer = 0; } }

  // ── 버튼 ──
  $('scanShot').onclick = () => { visit.count('shotBtn'); capture(); };
  $('scanSkip').onclick = async () => { if (busy) return; busy = true; visit.ev(captured().length ? 'onePage' : 'default'); try { await finish(); } finally { busy = false; } };
  $('scanBack').onclick = () => { close(); $('start').hidden = false; onBack('scanBack'); };
  $('btnRescan').onclick = () => { visit.ev('rescan'); closePreview(); open(); };
  $('btnInside').onclick = () => { if (pv) { visit.count('previewInside'); pv.target = pv.target > 0.5 ? 0 : 1; setInsideButton(); } };
  $('btnGo').onclick = () => { visit.ev('go'); onRun(); };
  $('previewBack').onclick = () => { closePreview(); $('start').hidden = false; onBack('previewBack'); };

  return {
    open,
    get painted() { return painted; },
    // AR이 시작되면 미리보기 정리 (GPU 자원을 AR에 돌려줌)
    leave() { closePreview(); close(); },
    releaseGPU() { releasePreview3D(); },
    // AR 시작에 실패해 미리보기에 남았으면 3D를 다시 켬
    resume() { if (!$('preview').hidden && !pv && painted) { $('previewCanvas').parentElement.style.background = ''; startPreview3D(); } },
    reset() { painted = null; scan = { vehicle: null, ext: null, int: null, kid: null }; },
    // 내 차 자랑하기용: 스캔한 도안 사진(없으면 null: 기본 차로 달린 것)
    snapshot() { return painted && (scan.ext || scan.int) ? { vehicle: painted.vehicle, ext: scan.ext, int: scan.int, painted, keep } : null; },
    // 시험용: 사진(ImageData) 한 장으로 바로 스캔
    async scanImageData(img) {
      if (!ensureDetector()) return { ok: false };
      const res = scanImage(detector, img, 4);
      if (res.ok && res.page === 'kid') await addKids(res.vehicle, img, res.H, res.levels, toCanvas(res.image));
      else if (res.ok) { const cv = toCanvas(res.image); if (res.nameHi) cv.nameHi = nameHiCanvas(res.nameHi); await addPage(res.vehicle, res.page, cv); }
      return { ok: res.ok, found: res.found, err: res.err, vehicle: res.vehicle, page: res.page };
    },
    get previewOpen() { return pv ? pv.open : null; },
    // 시험용: 빈 도안 차를 미리보기로, 보는 각도 고정(라디안, null이면 돌기)
    async previewBlank(vehicle) { painted = await paintCar(vehicle); close(); openPreview(false); },
    setPreviewAngle(a) { if (pv) pv.fixAng = a; },
    // 시험용: 펴진 도안 캔버스를 스캔한 것처럼 넣고 미리보기로
    async testPages(vehicle, pages) { scan = { vehicle, ext: pages.ext || null, int: pages.int || null, kid: null }; await finish(); },
  };
}
