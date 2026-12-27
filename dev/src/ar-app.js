// RAIM AR 자율주행 — AR(WebXR·ARCore) 버전
// 1단계: ARCore가 카메라 움직임을 추적하고, 카메라 영상의 마커로 디오라마 위치를 한 번 맞춘다.
//        맞춘 뒤에는 마커가 화면에 없어도 자동차가 계속 달린다.
// 2단계: 바리케이드 마커(10·11)를 같은 영상에서 찾아, 경로를 막으면 감속·정지하고 치우면 다시 출발한다.
// (건물 가림은 3단계)
import * as THREE from 'three';
import { markerCorners, transformPoint, project } from './geometry.js';
import { RoadPoseTracker, solveBarricade, toFullRes } from './tracking.js';
import { RoadMosaic, snapPathToLane } from './lane.js';
import { refineAlongStripe, travelGuide } from './loop.js';
import {
  smoothPath, buildPath, carPoseAt, CarController, BarricadeTracker, blocksPath,
} from './logic.js';
import { loadConfig, storeConfig, loadShared, downloadShared, sharedLabel } from './store.js';
import { makeCar, makeBarricadeVis, disposeObject, clearGroup, coloredLoop } from './scene.js';
import { makeDrawnCar, carEnvironment, forgetEnvironment } from './car-model.js';
import { paintCar } from './car-paint.js';
import { createCarFlow, DEFAULT_VEHICLE } from './car-flow.js';
import { BuildingLayer, KIND_NAME, valid as validBuilding, centroid, footprint, heightOnVertical, makeOccluder } from './buildings.js';
import { isSheetMap } from './config.js';
import {
  intrinsicsFromProjection, worldFromCv, levelEstimate, AlignmentFuser, roadToWorldMatrix, roadToCv, rayToRoad, rayInRoad, worldToRoad, DriftCorrector, CM,
} from './xr-align.js';
import { AnchorField } from './xr-anchors.js';
import { MapCheck, markerGrade } from './map-check.js';
import { XRCameraReader } from './xr-camera.js';
import { XRPairMapper } from './xr-mapper.js';
import { createAdminGate } from './admin.js';
import { showAvailable, sendCar, carPageUrl, qrSvg, deviceId } from './show-client.js';
import { visit, researchOn, staffTest, setStaffTest } from './research.js';
import { t as tr, tx, bind, setLang, getLang, wireLangSwitch, vehicleName, josa } from './i18n.js';
import { carSnapshot } from './car-snapshot.js';
import { CAR_TEMPLATES } from './car-templates.js';
import { DepthOcclusion, DEPTH_REQUEST, hideDepthFromThree } from './occlusion.js';
import { DetectClient } from './detect-client.js';
import { PerfMonitor } from './perf.js';
import { RunLog } from './runlog.js';
import {
  roadHeight, markerSizeOf, carDimsOf, driveOptsOf, clearanceOf, liftPose, laneSnapOpts, laneSnapMessage, centerLineOn,
} from './common.js';

const AR = window.AR;
const $ = (id) => document.getElementById(id);
let cfg = loadConfig();
const save = () => storeConfig(cfg);

// ---------- 설정에서 나오는 값 (마커 버전과 같은 규칙) ----------
const roadH = () => roadHeight(cfg);
const markerSize = () => markerSizeOf(cfg);
const carDims = () => carDimsOf(cfg);
const driveOpts = () => driveOptsOf(cfg);
const roadIds = () => new Set(cfg.roadMarkers.map((m) => m.id));
function mapBounds() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const m of cfg.roadMarkers) { x0 = Math.min(x0, m.x); y0 = Math.min(y0, m.y); x1 = Math.max(x1, m.x); y1 = Math.max(y1, m.y); }
  return { x0, y0, x1, y1 };
}
// 디오라마 작업 범위: 마커 + 저장된 경로 전체를 덮는 사각형 + 여유.
// (마커를 한두 변에만 붙이면 마커 사각형은 가는 띠라서, 그것만으로 '디오라마 안'을 판단하면 가운데의 바리케이드를 밖으로 봄)
function workArea(pad = Math.max(15, markerSize() * 2)) {
  const b = mapBounds();
  if (!cfg.pathStale) for (const [x, y] of cfg.path) { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); }
  return { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
}
const inArea = (a, x, y) => x > a.x0 && x < a.x1 && y > a.y0 && y < a.y1;
// 지도에 '한 화면에 같이 담길 만큼 가까운' 이웃 마커가 있나 (마커 한 변의 12배 = 8cm 마커면 96cm 안).
// 없으면(마커를 멀리 몇 개만 붙인 디오라마) '2개가 같이 보이게' 안내를 하지 않음
function mapPairable() {
  const ms = cfg.roadMarkers, lim = markerSize() * 12;
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) if (Math.hypot(ms[i].x - ms[j].x, ms[i].y - ms[j].y) <= lim) return true;
  return false;
}

// ---------- 3D ----------
// 가벼운 모드 (기본 켬): 보급형 태블릿(갤럭시 탭 A 등)이 버티도록 부하를 줄임 — 가장자리 다듬기(안티에일리어싱) 끔,
// AR 화면 해상도 0.5배, 인식 초당 3번(위치 맞추기 전 6번, 지도와 경로 만들 때 4번), 깊이 인식(가림 처리) 안 함, 차 재질 단순화, 화면 글 갱신 0.3초마다.
// 시작 화면 관리자 카드의 [가벼운 모드]로 바꾸거나 주소 뒤에 ?lite=0 / ?lite=1 (이 기기에 저장)
const LITE = (() => {
  const q = new URLSearchParams(location.search).get('lite');
  try {
    if (q === '0' || q === '1') localStorage.setItem('raim-ar-lite', q);
    const v = localStorage.getItem('raim-ar-lite');
    return v === null ? true : v === '1';
  } catch (e) { return q !== '0'; }
})();
// 건물을 등록했으면 깊이 인식은 기본으로 끔 (등록한 모양으로 가림: 지직거림 없고 가벼움). occlusion.depthWithBuildings로 같이 쓸 수 있음
const hasBuildings = () => (cfg.buildings || []).length > 0;
const depthWanted = () => cfg.occlusion.enabled !== false && (!hasBuildings() || cfg.occlusion.depthWithBuildings === true) && !LITE;
// 처음부터 AR용(xrCompatible) GPU 연결로 만든다. 아니면 AR을 시작할 때 makeXRCompatible()이 연결을 바꾸느라
// 기기에 따라 연결이 끊기거나 실패함 (만들 수 없는 브라우저면 three.js 기본으로)
const glContext = (() => {
  const attrs = { xrCompatible: true, alpha: true, antialias: !LITE, depth: true, stencil: false, premultipliedAlpha: true, powerPreference: 'default' };
  try { return $('three').getContext('webgl2', attrs) || undefined; } catch (e) { return undefined; }
})();
const renderer = new THREE.WebGLRenderer({ canvas: $('three'), context: glContext, alpha: true, antialias: !LITE });
// GPU 연결이 끊겼다 돌아오면(다른 앱, 메모리 부족 등) 미리 그려 둔 환경 그림과 차를 다시 만든다 (three.js가 연결 복구는 해 줌)
let glLost = false;
$('three').addEventListener('webglcontextlost', () => { glLost = true; runLog.ev('error', 'GPU 연결 끊김'); });
$('three').addEventListener('webglcontextrestored', () => { glLost = false; forgetEnvironment(renderer); try { replaceCar(); } catch (e) { /* 다음 시작 때 다시 */ } });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.xr.enabled = true;
renderer.localClippingEnabled = true; // 나만의 차: 지붕(뚜껑)과 아래를 벨트 선에서 나눠 그림
renderer.xr.setReferenceSpaceType('local');
// AR 화면 해상도: 태블릿 화면 그대로(2560×1600 등)면 GPU가 카메라 영상 합성과 겹쳐 버벅인다. 차·경로는 0.75배로도 충분히 또렷함
// (?fb=1 로 원래 해상도 시험)
const FB_SCALE = (() => { const v = +new URLSearchParams(location.search).get('fb'); return v > 0.2 && v <= 1 ? v : LITE ? 0.5 : 0.75; })();
renderer.xr.setFramebufferScaleFactor(FB_SCALE);
const perf = new PerfMonitor();
const runLog = new RunLog(); // 지난 AR 기록 (몇 초 만에 멈추는 기기 진단용)
visit.dev = deviceId(); // 연구용 관람 기록 (서버에서 켰을 때만, research.js)
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.02, 50);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(-0.5, 2, 0.8);
scene.add(sun);

const diorama = new THREE.Group(); // 도로 좌표(cm) → 세계(m)
diorama.matrixAutoUpdate = false;
diorama.visible = false;
scene.add(diorama);
const roadLayer = new THREE.Group(); // 도로 면 높이만큼 올린 층: 차·경로
diorama.add(roadLayer);
const markerLayer = new THREE.Group(); // 마커 지도 위치 표시 (실제 마커와 겹치면 위치가 맞은 것)
diorama.add(markerLayer);
const recordGroup = new THREE.Group();
roadLayer.add(recordGroup);
// 가림 처리: 실제 물체(건물·게이트·바리케이드·손)보다 뒤에 있는 차·경로를 그리지 않음 (ARCore 깊이 인식)
const occlusion = new DepthOcclusion(scene);
let depth = { supported: false, format: 'luminance-alpha' };
let carObj = null, pathLine = null, P = null, controller = null;
const barVis = makeBarricadeVis(); // 바리케이드 자리 (노랑: 경로 밖, 빨강: 경로를 막음)
roadLayer.add(barVis.group);
// 바리케이드 뒤의 차도 가림 (마커로 자리를 아니까 상자 모양으로)
const barOcc = makeOccluder(new THREE.BoxGeometry(1, 1, 1));
barVis.group.add(barOcc);
// 등록한 건물·천막·나무 (디오라마 좌표, 마커 면 기준 높이)
const buildingLayer = new BuildingLayer();
diorama.add(buildingLayer.group);
const build = { active: false, kind: 'building', pts: [] };
let showBuildings = false;
let barTracker = null;
let barricade = null; // 추적 중인 바리케이드 {x, y, dx, dy, width} (도로 좌표)
let barricadeSeenNow = false;
// 바리케이드: 인식·정지 계산은 그대로 두고 화면(상자, 안내 문구, 해제 버튼, 인식·판단 카드)에는 안 보임. 다시 보이려면 true
const SHOW_BARRICADE = false;
for (const id of ['cardSense', 'cardJudge', 'btnClear']) $(id).hidden = !SHOW_BARRICADE;
if (!SHOW_BARRICADE) { $('hud').style.gridTemplateColumns = '1fr'; $('hud').style.maxWidth = '360px'; } // 제어 카드만
const clearance = () => clearanceOf(cfg);
// ---------- 달리기 끝: 내 차 자랑하기 (모니터 퍼레이드로 보내기, show.html) ----------
// 서버(api/show)가 준비 안 됐으면(저장소 연결 전·인터넷 없음) 이 화면을 건너뛴다. 5분마다 다시 확인
let showOK = false, brag = null;
const BRAG_IDLE_MS = 60000, BRAG_DONE_MS = 120000; // 아무것도 안 누르면 처음 화면으로 (보내기 전 1분, QR 보여 준 뒤 2분)
function checkShow() { showAvailable().then((v) => { showOK = v; }); }
checkShow();
setInterval(() => { if (!session) checkShow(); }, 5 * 60000);
function bragTimer(ms) { clearTimeout(brag && brag.timer); if (brag) brag.timer = setTimeout(() => closeBrag('timeout'), ms); }
function openBrag(snap) {
  brag = { snap, sending: false, timer: 0, id: null };
  const v = CAR_TEMPLATES[snap.vehicle];
  tx('bragTitle', '나만의 {car}, 멋지게 달렸어요!', { car: () => (v ? vehicleName(snap.vehicle) : tr('차')) });
  try { $('bragShot').src = carSnapshot(snap.painted); } catch (e) { $('bragShot').removeAttribute('src'); }
  const nm = snap.painted.nameCanvas;
  $('bragName').hidden = !nm;
  if (nm) $('bragName').src = nm.toDataURL('image/png');
  $('bragAsk').hidden = false; $('bragDone').hidden = true;
  tx('bragMsg', '');
  visit.ev('brag');
  $('btnBrag').disabled = false; tx('btnBrag', '내 차 자랑하기');
  $('brag').hidden = false;
  bragTimer(BRAG_IDLE_MS);
}
function closeBrag(reason = 'close') {
  if (!brag) return;
  clearTimeout(brag.timer);
  brag = null;
  visit.end(reason);
  $('brag').hidden = true;
  $('bragShot').removeAttribute('src');
  $('bragQr').innerHTML = '';
  if (!session) $('start').hidden = false;
  setLang('ko'); // 다음 관람객은 한국어로 시작
}
$('btnBrag').onclick = async () => {
  if (!brag || brag.sending) return;
  const b = brag;
  b.sending = true;
  $('btnBrag').disabled = true; tx('btnBrag', '보내는 중…');
  tx('bragMsg', '');
  bragTimer(BRAG_IDLE_MS);
  visit.ev('send');
  try {
    // 미리보기 때 보관함에 넣은 그 차와 이음 (보관이 아직이면 3초까지만 기다림)
    const rid = researchOn() && b.snap.keep ? await Promise.race([b.snap.keep, new Promise((r) => setTimeout(() => r(null), 3000))]) : null;
    const r = await sendCar(b.snap, researchOn() ? { sid: visit.sid, ...(rid ? { rid } : {}) } : null);
    if (brag !== b) return;
    b.id = r.id;
    visit.set('car', r.id); visit.ev('sent');
    $('bragQr').innerHTML = qrSvg(carPageUrl(r.id) + (getLang() === 'en' ? '&lang=en' : '')); // 영어로 본 관람객은 집에서 보기도 영어
    tx('bragKeep', '{n}일 동안 볼 수 있어요', { n: r.keepDays || 7 });
    $('bragAsk').hidden = true; $('bragDone').hidden = false;
    bragTimer(BRAG_DONE_MS);
  } catch (e) {
    if (brag !== b) return;
    b.sending = false;
    visit.count('sendFail');
    $('btnBrag').disabled = false; tx('btnBrag', '다시 보내기');
    tx('bragMsg', e && e.status === 429 ? '잠깐 뒤에 다시 눌러 주세요.' : '지금은 보내지 못했어요. 다시 눌러 보고, 안 되면 직원에게 알려 주세요.');
  }
};
$('btnBragHome').onclick = () => closeBrag('skip');
$('btnBragDone').onclick = () => closeBrag('done');
// 관람 중에 페이지가 닫히면 그때까지의 기록이라도 보냄
window.addEventListener('pagehide', () => visit.end('pagehide', { beacon: true }));
// 화면이 꺼지거나 다른 앱으로 가면 그때까지를 보내 둠 (그대로 탭이 닫히면 pagehide가 안 와서 하루 마지막 관람이 사라졌음)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') visit.checkpoint(); });
$('brag').addEventListener('pointerdown', () => { if (brag) bragTimer(brag.id ? BRAG_DONE_MS : BRAG_IDLE_MS); });

const markerVis = new Map();
// 나만의 차: 관람객이 스캔한 도안(없으면 기본 그림)을 입힌 차. 태블릿이 차에 가까이 가면 지붕이 사라지고 실내가 보임
let carFlow = null; // 스캔·미리보기 화면 (아래에서 만듦)
let defaultPainted = null; // 스캔 없이 달릴 때: 빈 도안 그림의 기본 차 (처음에 불러 둠)
let peek = 0; // 지붕 열림 0~1 (부드럽게 따라감)
function makeArCar() {
  const painted = (carFlow && carFlow.painted) || defaultPainted;
  let car;
  if (painted) car = makeDrawnCar(carDims(), painted, { lite: LITE, envMap: LITE ? null : carEnvironment(renderer) });
  else { // 기본 그림을 아직 못 불러왔을 때만: 예전 상자 차
    car = makeCar(carDims());
    const bm = car.userData.brakeMat;
    car.userData = { brakeMat: bm, setOpen: () => {}, open: 0, setBrake: (on) => bm.color.set(on ? 0xff2222 : 0x551111) };
  }
  car.userData.setOpen(peek);
  return car;
}
paintCar(DEFAULT_VEHICLE).then((p) => { defaultPainted = p; if (!(carFlow && carFlow.painted)) replaceCar(); }).catch(() => { /* 기본 그림 없음: 상자 차 */ });
function replaceCar() {
  const vis = carObj ? carObj.visible : false;
  disposeObject(carObj);
  carObj = makeArCar();
  carObj.visible = vis;
  roadLayer.add(carObj);
}
// 지붕이 열리는 거리(m): 차 길이에 맞춰 (설정 car.peekNear·peekFar로 바꿀 수 있음)
function peekRange() {
  const Lm = carDims().length * 0.01;
  const near = cfg.car.peekNear ?? Math.max(0.25, Lm * 2.2);
  const far = cfg.car.peekFar ?? near + Math.max(0.12, Lm * 1.5);
  return { near, far: Math.max(far, near + 0.02) };
}
const carWorld = new THREE.Vector3();

// keepProgress: 차 크기·도로 높이만 바뀐 경우(같은 지도와 경로). 차 위치와 추적 중인 바리케이드를 그대로 둔다
// (바리케이드를 잊으면, 화면 밖에서 '기억 중'이던 바리케이드를 차가 그냥 지나감)
function rebuildWorld(keepProgress = true) {
  const frac = controller && P ? controller.s / P.length : 0;
  P = buildPath(smoothPath(cfg.path, true, 0.5, cfg.car.length * 0.3), true);
  controller = new CarController(driveOpts());
  if (keepProgress) controller.s = frac * P.length;
  replaceCar();
  disposeObject(pathLine);
  pathLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(P.pts.map((p) => new THREE.Vector3(p[0], p[1], 0.05))),
    new THREE.LineBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.8 }));
  roadLayer.add(pathLine);
  roadLayer.position.z = roadH();
  occlusion.setMargin(cfg.occlusion.margin ?? 0.03, cfg.occlusion.marginRel ?? 0.03);
  showOcclusionButton();
  const b = cfg.barricade;
  barVis.box.scale.set(b.width, 0.8, b.height);
  barOcc.scale.set(b.width * 0.95, 0.7, b.height * 0.98);
  buildingLayer.set(cfg.buildings);
  barVis.edges.scale.set(b.width, 0.8, b.height);
  if (!keepProgress || !barTracker) {
    barTracker = new BarricadeTracker(cfg.barricadeTracking);
    barricade = null;
  }
  // 지도 점검: 지도가 바뀌면 처음부터
  mapById = new Map(cfg.roadMarkers.map((m) => [m.id, m]));
  const ck = JSON.stringify(cfg.roadMarkers);
  if (ck !== checkKey) { checkKey = ck; mapCheck.reset(); checkView = null; }
  // 마커 테두리
  clearGroup(markerLayer); markerVis.clear();
  for (const m of cfg.roadMarkers) {
    const cs = markerCorners(m).map(([x, y]) => new THREE.Vector3(x, y, 0.05));
    const mat = new THREE.LineBasicMaterial({ color: 0x3ddc84 });
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(cs), mat);
    markerLayer.add(line); markerVis.set(m.id, mat);
  }
  const key = JSON.stringify(cfg.roadMarkers) + '|' + roadH();
  // 도로 영상(차선 맞추기·자동 경로용)은 인식 워커가 모은다. 지도나 도로 높이가 바뀌면 새로 시작
  if (mosaicKey !== key) {
    mosaicKey = key;
    detectClient.resetMosaic(RoadMosaic.specForMarkers(cfg.roadMarkers, Math.min(120, markerSize() * 15)));
    scanPercent = 0;
  }
}

// ---------- 상태 ----------
let session = null, refSpace = null, binding = null, reader = null, hitSource = null;
const roadTracker = new RoadPoseTracker();
const fuser = new AlignmentFuser();
// 마커가 안 보이는 동안 찍은 경로 점을, 다시 마커를 보면 ARCore 밀림만큼 바로잡음 (xr-align.js)
const drift = new DriftCorrector();
// 마커를 안 보고 이만큼(m, 걸은 거리) 넘게 움직이면 도로 영상 모으기를 멈춤 (ARCore 밀림이 쌓인 채 모으면 중앙선이 두 겹으로 번짐)
const DRIFT_MOSAIC_M = 1.5;
const anchors = new AnchorField();
fuser.field = anchors; drift.field = anchors;
function resetAlign() { fuser.reset(); drift.reset(); anchors.reset(); }
let mosaicKey = null; // 도로 영상 설정 키 (실제 영상은 detectClient 쪽)
// 지도 점검 (관리자): 마커 2개 이상 같이 보일 때 마커끼리의 거리·방향을 지도와 비교해 마커마다 지도 어긋남을 추정 (map-check.js)
const mapCheck = new MapCheck();
let mapById = new Map(), checkKey = '', checkView = null;
const GRADE_COL = { ok: [0x3ddc84, 0x1f6f45, '#3ddc84'], warn: [0xffd60a, 0x7a6a10, '#ffd60a'], bad: [0xff453a, 0x7a2420, '#ff6b5e'], arcore: [0xff9f0a, 0x7a4c08, '#ff9f0a'] };
function gradeOf(id) { return markerGrade(mapById.get(id), mapCheck.offsets(mapById).get(id)); }
function gradeLabel(id) {
  const g = gradeOf(id), off = mapCheck.offsets(mapById).get(id);
  if (g === 'bad' || g === 'warn') return `${id} · 지도 ${off.d.toFixed(1)}cm 어긋남`;
  if (g === 'arcore') return off ? `${id} · ARCore로만 · ${off.d.toFixed(1)}cm` : `${id} · ARCore로만 정함`;
  return off ? `${id} · ${off.d.toFixed(1)}cm` : `${id} · 확인 중`;
}
// 화면 모서리(px) → 마커 가운데(대각선 교점)를 지나는 광선을 도로 면(z=0)에 내린 세계 수평 위치 (cm)
function markerRoadPoint(c, K, wc) {
  const [p0, p1, p2, p3] = c;
  const d1 = [p2[0] - p0[0], p2[1] - p0[1]], d2 = [p3[0] - p1[0], p3[1] - p1[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p1[0] - p0[0]) * d2[1] - (p1[1] - p0[1]) * d2[0]) / den;
  const u = p0[0] + d1[0] * t, v = p0[1] + d1[1] * t;
  const r = [(u - K[2]) / K[0], (v - K[5]) / K[4], 1];
  const d = [0, 1, 2].map((k) => wc.R[k * 3] * r[0] + wc.R[k * 3 + 1] * r[1] + wc.R[k * 3 + 2] * r[2]);
  // 도로 면(z=0)은 세계 높이 A.p[1]의 수평면: 광선과 만나는 세계 점의 수평 위치 (X, -Z) cm
  if (d[1] > -1e-3) return null;
  const k = (fuser.result.p[1] - wc.t[1]) / d[1];
  if (!(k > 0)) return null;
  return [(wc.t[0] + d[0] * k) / CM, -(wc.t[2] + d[2] * k) / CM];
}
// 관리자 안내 끝에 붙는 지도 점검 요약
function mapCheckText() {
  const bad = [], arc = [];
  for (const m of cfg.roadMarkers) {
    const g = gradeOf(m.id);
    if (g === 'bad' || g === 'warn') bad.push(`${m.id}번 ${mapCheck.offsets(mapById).get(m.id).d.toFixed(1)}cm`);
    else if (g === 'arcore') arc.push(m.id);
  }
  if (!bad.length && !arc.length) return '';
  return ` · 지도 점검: ${bad.length ? `어긋남 ${bad.join(', ')}` : ''}${bad.length && arc.length ? ' / ' : ''}${arc.length ? `ARCore로만 정한 마커 ${arc.join(', ')}` : ''}`;
}
let scanPercent = 0; // 경로 기록 중 비춘 범위(%) — 워커가 1초에 한 번 알려 줌
let laneBusy = false; // 중앙선 맞추기 계산 중
let lastT = null, lastDet = -Infinity, detMs = 0, fps = 0, detCount = 0;
// 영상 인식은 한 번에 한 프레임씩: GPU에서 읽기(gpu) → 워커에서 인식(detect) → 결과 반영. 그동안 화면은 계속 그린다
const detectClient = new DetectClient();
let inflight = null; // 인식 중인 프레임 {stage, gen, t, now, wc, proj}
let gen = 0; // AR 세션 번호 (끝난 세션의 늦은 결과는 버림)
let lastSeen = new Map(); // 마커 id → 마지막으로 본 시각
let showPath = true;
// AR 지도 만들기
const mapping = { active: false, mapper: null, view: null };
let trackingPoor = false;
const recording = { active: false, pts: [], snapped: null };
const heightMeasure = { active: false, until: 0, samples: [] };
let flashUntil = 0;
let lastPeekDist = null;
let lastSnap = null;

// ---------- 시작 화면 ----------
function showLite() {
  $('btnLite').textContent = LITE ? '가벼운 모드 켬' : '가벼운 모드 끔';
  $('btnLite').classList.toggle('off', !LITE);
  const lr = RunLog.describe();
  $('lastRun').hidden = !lr;
  $('lastRun').innerHTML = lr;
}
// 가벼운 모드 바꾸기: 렌더러를 새로 만들어야 해서 페이지를 다시 연다
// 직원 시험 표시 (연구 분석에서 뺄 수 있게): 켜진 동안 처음 화면 오른쪽 위에 '직원 시험 중'
function showStaff() {
  const on = staffTest();
  $('btnStaff').textContent = on ? '직원 시험 켬 (오늘 자정까지)' : '직원 시험 끔';
  $('btnStaff').classList.toggle('off', !on);
  $('staffTag').hidden = !on;
}
$('btnStaff').onclick = () => { setStaffTest(!staffTest()); showStaff(); };
showStaff();
setInterval(showStaff, 60000); // 자정이 지나면 저절로 꺼짐
$('btnLite').onclick = () => {
  try { localStorage.setItem('raim-ar-lite', LITE ? '0' : '1'); } catch (e) { /* 무시 */ }
  location.replace(location.pathname);
};
function describeMap() {
  showLite();
  const n = cfg.roadMarkers.length;
  const isSheet = isSheetMap(cfg.roadMarkers);
  $('mapInfo').innerHTML = `마커 지도: <b>${n}개</b>, 마커 크기 ${markerSize()}cm${isSheet ? ' (A4 테스트 시트 기본값)' : ''}<br>` +
    `경로: ${cfg.pathStale ? '<b>없음</b> (AR 안에서 [경로 기록]으로 만들어요)' : `점 ${cfg.path.length}개`}, 도로 높이 ${roadH().toFixed(2)}cm<br>` +
    `차 크기 ×${(cfg.car.scale || 1).toFixed(2)}, 속도 ×${(cfg.drive.speedScale || 1).toFixed(2)}` +
    (isSheet ? '<br><span style="color:var(--warn)">디오라마에서 쓰려면 AR을 시작한 뒤 [지도 만들기]를 먼저 해 주세요.</span>' : '');
}
async function checkSupport() {
  describeMap();
  if (!AR) { tx('startMsg', '표식을 알아보는 기능을 불러오지 못했어요.\n새로 고침해 보고, 그래도 안 되면 직원에게 알려 주세요.'); return; }
  if (!window.isSecureContext) { tx('startMsg', 'https로 시작하는 주소에서 열어야 AR을 쓸 수 있어요.'); return; }
  let ok = false;
  try { ok = !!navigator.xr && await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { /* 아래 */ }
  if (!ok) {
    tx('startMsg', '이 기기에서는 AR을 쓸 수 없어요.\n갤럭시 태블릿의 Chrome에서 열어 주세요.');
    return;
  }
  tx('startMsg', cfg.pathStale ? '아직 자동차가 달릴 길이 준비되지 않았어요. 직원에게 알려 주세요.' : '');
  setStartButton('idle');
}

// ---------- AR 시작 ----------
// 시작 버튼 상태: 'idle' | 'starting'(세션 요청 중) | 'cooldown'(방금 끝난 AR을 ARCore가 정리하는 중)
let startState = 'idle', startAttempt = 0;
const START_TIMEOUT = window.__raimStartTimeout || 12000; // 이만큼 지나도 세션이 안 열리면 포기하고 다시 누르게 (늦게 열리면 바로 닫음)
const COOLDOWN = 1500; // AR을 끝낸 직후 바로 다시 누르면 ARCore가 카메라를 아직 놓지 않아 요청이 멈추거나 거절됨
function setStartButton(state, label) {
  startState = state;
  $('btnStart').disabled = state !== 'idle';
  tx('btnStart', label || '시작하기');
  $('btnGo').disabled = state !== 'idle';
  tx('btnGo', label || '이 차로 달리기');
}
function startFailed(msg, extra = '') { // msg: 한국어 문장 (영어면 t로 바꿈), extra: 관리자용 덧붙임
  visit.ev('arFail');
  bind('startMsg', () => tr(msg) + extra);
  bind('goMsg', () => tr(msg) + extra);
  setStartButton('idle');
  if (carFlow) carFlow.resume();
  runLog.startNote(msg + extra);
}
// 세션 요청 이유를 사람이 읽을 말로
function startErrorText(e) {
  const n = e && e.name;
  if (n === 'InvalidStateError') return '앞서 쓰던 AR을 정리하고 있어요. 잠시 뒤 다시 눌러 주세요.';
  if (n === 'NotAllowedError' || n === 'SecurityError') return '카메라를 쓸 수 있게 허용해 주세요.\n다시 누른 뒤 권한을 묻는 창이 뜨면 [허용]을 눌러요.';
  if (n === 'NotSupportedError') return ['이 기기에서는 AR을 시작할 수 없어요. 직원에게 알려 주세요.', gate.on ? ' (ARCore 확인 필요)' : ''];
  return ['AR을 시작하지 못했어요. 다시 눌러 주세요.', gate.on && e && e.message ? ` (${e.message})` : ''];
}
async function startAR() {
  if (startState !== 'idle' || session) return;
  const my = ++startAttempt;
  setStartButton('starting', 'AR 시작 중…');
  tx('startMsg', '');
  tx('goMsg', '');
  const t0 = performance.now();
  runLog.startNote(null);
  // 미리보기 3D의 GPU 연결을 AR 세션을 요청하기 전에 돌려줌 (버튼을 누른 바로 그 순간이라 세션 요청은 그대로 가능)
  if (carFlow) carFlow.releaseGPU();
  if (glLost || renderer.getContext().isContextLost()) {
    startFailed('화면을 다시 준비하고 있어요. 잠시 뒤 다시 눌러 주세요.');
    return;
  }
  // 시간이 지나도 안 열리면 포기 (그 뒤에 열리면 아래에서 바로 닫음)
  const timer = setTimeout(() => {
    if (startAttempt !== my || startState !== 'starting') return;
    startAttempt++;
    startFailed('AR이 열리지 않아요. 다시 눌러 주세요.\n계속 안 되면 Chrome을 완전히 닫았다가 다시 열어 주세요.');
  }, START_TIMEOUT);
  try {
    await openSession(my);
  } catch (e) {
    clearTimeout(timer);
    if (startAttempt === my) startFailed(...[].concat(startErrorText(e)));
    return;
  }
  clearTimeout(timer);
  if (startAttempt !== my) { // 포기한 뒤에 늦게 열림 → 닫기
    const s2 = session; session = null;
    try { s2.end(); } catch (e) { /* 무시 */ }
    return;
  }
  runLog.startNote(`세션 열림 ${Math.round(performance.now() - t0)}ms`);
  try {
    await enterAR();
  } catch (e) {
    reportError('AR 준비', e);
    const s2 = session;
    try { s2.end(); } catch (e2) { /* 무시 */ }
    const lost = glLost || renderer.getContext().isContextLost();
    startFailed(lost ? '화면을 다시 준비하고 있어요. 잠시 뒤 다시 눌러 주세요.' : 'AR을 준비하다 문제가 생겼어요. 다시 눌러 주세요.',
      gate.on ? ` (${(e && (e.message || e.name)) || e})` : '');
  }
}
// 세션 요청은 버튼을 누른 직후(사용자 동작 안)에 한 번에: 깊이 인식은 선택 기능이라 지원 안 하는 기기는 그냥 빠진다.
// 그래도 깊이 옵션 때문에 바로 거절되는 기기면(1초 안), 깊이 없이 한 번 더
async function openSession(my) {
  const opts = {
    requiredFeatures: ['local'],
    // hit-test는 [높이 자동] 때만 켠다 (켜 두면 ARCore가 매 프레임 바닥 찾기를 계산).
    // anchors: ARCore가 걷는 동안 공간 인식을 고치면 맞춘 위치·찍은 점도 같이 옮기려고 (xr-anchors.js)
    optionalFeatures: ['camera-access', 'hit-test', 'dom-overlay', 'anchors'],
    domOverlay: { root: $('ui') },
  };
  let s1;
  if (!depthWanted()) s1 = await navigator.xr.requestSession('immersive-ar', opts);
  else {
    const t0 = performance.now();
    try {
      s1 = await navigator.xr.requestSession('immersive-ar', { ...opts, optionalFeatures: [...opts.optionalFeatures, DEPTH_REQUEST.optional], depthSensing: DEPTH_REQUEST.depthSensing });
    } catch (e) {
      if (!(e && (e.name === 'NotSupportedError' || e.name === 'TypeError')) || performance.now() - t0 > 1000) throw e;
      s1 = await navigator.xr.requestSession('immersive-ar', opts);
    }
  }
  if (startAttempt !== my) { try { s1.end(); } catch (e) { /* 무시 */ } throw Object.assign(new Error('늦게 열림'), { name: 'Late' }); }
  session = s1;
}
// Chrome은 깊이 인식이 켜지지 않은 세션에서 depthUsage, depthDataFormat을 읽기만 해도 오류를 낸다
// (깊이를 요청하지 않았거나 기기가 깊이를 지원하지 않을 때). 그래서 늘 이걸로 읽는다
function depthAttr(s, key) { try { return s[key]; } catch (e) { return undefined; } }
async function enterAR() {
  const f = [...(session.enabledFeatures || [])];
  const usage = depthAttr(session, 'depthUsage');
  depth = { requested: depthWanted(), supported: f.includes('depth-sensing') && usage === 'cpu-optimized', format: depthAttr(session, 'depthDataFormat') || 'luminance-alpha' };
  if (f.length && !f.includes('camera-access')) {
    const s2 = session; session = null; s2.end();
    startFailed('이 기기는 AR 중 카메라 영상 접근(camera-access)이 안 돼서 마커로 위치를 맞출 수 없어요.');
    return;
  }
  session.addEventListener('end', onEnd);
  session.addEventListener('select', onSelect);
  runLog.start({ lite: LITE, fb: FB_SCALE, features: f.join(','), depth: depth.supported, usage: usage || null, layers: session.renderState.layers !== undefined });
  // three.js(r170)는 'depth-sensing'이 켜져 있으면 매 프레임 GPU 방식 깊이(XRWebGLBinding.getDepthInformation)를 읽는데,
  // 우리는 CPU 방식이라 그 호출이 오류를 낸다 (WebXR 층(layers)이 있는 Chrome에서 binding이 생기면). 그래서 three.js에는 늘 숨긴다
  if (usage !== 'gpu-optimized') hideDepthFromThree(session);
  guardFrames(session);
  await renderer.xr.setSession(session);
  refSpace = renderer.xr.getReferenceSpace();
  // three.js는 'layers' 기능이 있을 때만 binding을 만들어서 안드로이드에서는 직접 만든다
  try { binding = renderer.xr.getBinding() || new XRWebGLBinding(session, renderer.getContext()); } catch (e) { binding = null; flash('카메라 영상 연결 실패: ' + e.message, 8000); }
  try { reader = new XRCameraReader(renderer.getContext()); } catch (e) { flash('카메라 영상 준비 실패: ' + e.message, 8000); }
  renderer.resetState();
  hitSource = null;
  gen++; inflight = null;
  perf.reset();
  document.body.classList.add('in-ar');
  resetAlign(); roadTracker.reset();
  diorama.visible = false;
  lastT = null;
  peek = 0; lastPeekDist = null;
  // 차 만들기에서 문제가 나도 AR은 이어 감 (기본 차로)
  try { if (carFlow) carFlow.leave(); } catch (e) { reportError('미리보기 정리', e); }
  try { replaceCar(); } catch (e) {
    reportError('차 만들기', e);
    if (carFlow) carFlow.reset();
    try { replaceCar(); } catch (e2) { /* 상자 차라도 남아 있음 */ }
  }
  $('start').hidden = true;
  $('ui').hidden = false;
  showArIntro();
  visit.ev('ar', portraitMq.matches ? 'portrait' : 'landscape');
  lastStop = false; peekOpen = false;
  if (cfg.pathStale) flash('경로가 없어요. 위치가 맞으면 [경로 기록]으로 만들어 주세요', 5000);
  renderer.setAnimationLoop(onXRFrame);
  setStartButton('starting', 'AR 실행 중');
}

// 프레임 콜백 안에서 오류가 한 번 나면 three.js는 다음 프레임을 요청하지 않아 AR 화면이 그대로 멈춘다.
// session.requestAnimationFrame을 감싸서, 오류가 나도 기록하고 다음 프레임을 이어 간다
let frameErrors = 0, injectError = false;
function reportError(where, e) {
  frameErrors++;
  const msg = `${where}: ${(e && (e.message || e.name)) || e}`.slice(0, 140);
  runLog.ev('error', msg);
  runLog.note(msg);
  if (gate.on) flash(`오류(${frameErrors}번): ${msg}`, 4000);
  console.error(e);
}
function guardFrames(s) {
  const raf = s.requestAnimationFrame.bind(s);
  s.requestAnimationFrame = (cb) => raf(function guarded(t, frame) {
    try { cb(t, frame); } catch (e) {
      reportError('프레임', e);
      if (session === s) raf(guarded); // 원래 콜백이 다음 프레임을 요청하기 전에 오류가 났으면 대신 요청
    }
  });
}
window.addEventListener('error', (e) => { if (session) reportError('스크립트', e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { if (session) reportError('비동기', e.reason); });
function onEnd() {
  setIntroStep(null); intro.next = [];
  renderer.setAnimationLoop(null);
  if (reader) reader.cancel();
  gen++; inflight = null;
  session = null; hitSource = null; binding = null; reader = null;
  document.body.classList.remove('in-ar');
  runLog.end();
  setRecording(false);
  $('ui').hidden = true;
  // 스캔한 차로 달렸으면 '내 차 자랑하기' 화면 (서버가 준비됐을 때만), 아니면 바로 처음 화면
  const snap = carFlow && carFlow.snapshot();
  visit.ev('arEnd');
  if (snap && showOK) openBrag(snap);
  else { $('start').hidden = false; visit.end(snap ? 'noServer' : 'defaultCar'); setLang('ko'); } // 다음 관람객은 한국어로 시작
  // 다음 관람객은 새 도안으로 (기본 차로 돌려 둠)
  if (carFlow) { carFlow.reset(); replaceCar(); }
  // 방금 끝난 AR을 ARCore가 정리할 시간 (바로 누르면 요청이 멈추거나 거절됨)
  setStartButton('cooldown', '잠시만요…');
  setTimeout(() => { if (startState === 'cooldown') setStartButton('idle'); }, COOLDOWN);
  describeMap();
}

// ---------- 프레임 ----------
function onXRFrame(t, frame) {
  if (!frame || !session) return; // AR이 끝난 직후 한 번 더 불릴 수 있음
  const w0 = performance.now();
  if (injectError) { injectError = false; throw new Error('시험 오류'); }
  perf.frame(t);
  const dt = lastT === null ? 0 : Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  if (dt > 0) fps = fps * 0.9 + 0.1 / dt;
  const pose = frame.getViewerPose(refSpace);
  if (pose) {
    trackingPoor = !!pose.emulatedPosition;
    const view = pose.views[0];
    lastCenterRay = centerRay(view);
    // 앵커 자리 읽기: ARCore가 공간을 고쳤으면 맞춘 위치를 다시 계산 (마커가 안 보여도 차가 제자리에 붙어 있게)
    const av = anchors.version;
    anchors.update(frame, refSpace);
    if (anchors.version !== av) fuser.refresh();
    drift.move(lastCenterRay.o, t / 1000);
    // 초당 인식 횟수 (위치 맞춤 + 바리케이드). 가벼운 모드: 위치를 맞추기 전엔 6번(빨리 맞추게), 맞춘 뒤엔 3번, 지도와 경로 만들 때 4번
    const rate = !LITE || !fuser.ready ? 6 : mapping.active || recording.active ? 4 : 3;
    if (inflight && performance.now() - inflight.now > 3000) { if (reader) reader.cancel(); inflight = null; } // 안전장치: 결과가 안 오면 버림
    if (!inflight && reader && binding && view.camera && t - lastDet > 1000 / rate) {
      lastDet = t;
      capture(view, t);
    }
    if (heightMeasure.active) measureHeight(frame, t);
  }
  if (inflight && inflight.stage === 'gpu') collect();
  const A = fuser.result;
  if (fuser.ready) {
    diorama.matrix.set(...roadToWorldMatrix(A));
    diorama.matrixWorldNeedsUpdate = true;
  }
  diorama.visible = fuser.ready && !mapping.active;
  // 차: 바리케이드가 경로를 막으면 감속·정지
  controller.update(dt, P, barricade, clearance());
  carObj.userData.setBrake(controller.state !== 'drive');
  if (barricade) {
    barVis.group.visible = SHOW_BARRICADE;
    barVis.group.position.set(barricade.x, barricade.y, cfg.barricade.height / 2);
    barVis.group.rotation.set(0, 0, Math.atan2(barricade.dy, barricade.dx));
    const col = controller.gap !== null ? 0xff3b30 : 0xffc400;
    barVis.fillMat.color.set(col);
    barVis.lineMat.color.set(col);
  } else {
    barVis.group.visible = false;
  }
  const q = carPoseAt(P, controller.s, carDims().length * 0.6);
  carObj.position.set(q.x, q.y, 0);
  carObj.rotation.set(0, 0, q.heading);
  carObj.visible = !recording.active && !cfg.pathStale && !mapping.active;
  // 태블릿(카메라)이 차에 가까이 오면 지붕을 열어 실내를 보여 줌
  if (pose && carObj.visible && diorama.visible) {
    carObj.getWorldPosition(carWorld);
    const p = pose.views[0].transform.position;
    const dist = Math.hypot(p.x - carWorld.x, p.y - carWorld.y, p.z - carWorld.z);
    const { near, far } = peekRange();
    const target = Math.min(1, Math.max(0, (far - dist) / (far - near)));
    peek += (target - peek) * Math.min(1, dt * 5);
    lastPeekDist = dist;
  } else peek += (0 - peek) * Math.min(1, dt * 5);
  carObj.userData.setOpen(peek);
  if (visit.active) trackVisit(pose, q, dt);
  pathLine.visible = !cfg.pathStale && (showPath || recording.active) && !mapping.active;
  markerLayer.visible = gate.on && !mapping.active;
  const now = performance.now();
  for (const [id, mat] of markerVis) { const c = GRADE_COL[gradeOf(id) || 'ok']; mat.color.set(now - (lastSeen.get(id) || -1e9) < 600 ? c[0] : c[1]); }
  occlusion.update(frame, pose ? pose.views[0] : null, { enabled: !!pose && depthWanted() && !mapping.active, supported: depth.supported, format: depth.format });
  renderer.render(scene, camera);
  updateHud(t);
  const ms = performance.now() - w0;
  perf.work(ms);
  if (fuser.ready) runLog.ev('aligned');
  if (carObj.visible && diorama.visible) runLog.ev('car');
  if (occlusion.status === 'on') runLog.ev('depth', occlusion.size && occlusion.size.join('×'));
  runLog.frame(t, ms, () => ({ det: Math.round(detMs) }));
}

// 연구용 관람 기록 (켜졌을 때만): 처음 위치가 맞은 때, 지붕이 열린 횟수·시간, 바리케이드로 멈춘 횟수,
// 0.5초마다 동선 [태블릿 x,y,z(도로 면 위), 화면 가운데가 비춘 도로 x,y, 차 x,y, 지붕 열림 %] (도로 좌표 cm, 위치를 맞춘 뒤만)
let lastStop = false, peekOpen = false;
function trackVisit(pose, q, dt) {
  if (fuser.ready) visit.once('aligned');
  if (carObj.visible && diorama.visible) visit.once('car');
  const open = peek > 0.5;
  if (open && !peekOpen) visit.count('peek');
  if (open) visit.addSec('peek', dt);
  peekOpen = open;
  const stop = controller.state === 'stop' && !!barricade;
  if (stop && !lastStop) visit.count('stop');
  lastStop = stop;
  if (!pose || !fuser.ready || mapping.active) return;
  const p = pose.views[0].transform.position;
  const me = worldToRoad(fuser.result, [p.x, p.y, p.z]);
  const g = lastCenterRay ? rayToRoad(fuser.result, lastCenterRay.o, lastCenterRay.d, roadH()) : null;
  visit.pose([me[0], me[1], me[2] - roadH(), g ? g[0] : null, g ? g[1] : null, q.x, q.y, peek * 100]); // 높이는 차가 달리는 도로 면 기준
}

// 1) 이번 프레임의 카메라 영상을 작은 텍스처에 그리고 GPU 읽기를 걸어 둔다 (기다리지 않음)
function capture(view, t) {
  // 카메라 영상을 읽으려면 잠시 다른 프레임버퍼에 그려야 한다. 끝나면 three.js 상태를 초기화하고
  // AR 층(렌더 타깃)을 다시 지정해야 한다 — 안 하면 이 프레임의 차가 보이지 않는 화면에 그려져 깜빡인다
  const rt = renderer.getRenderTarget();
  let ok = false;
  try { ok = reader.capture(binding, view); } catch (e) { ok = false; }
  renderer.resetState();
  renderer.setRenderTarget(rt);
  if (!ok) return;
  runLog.ev('camera', `${reader.w}×${reader.h}`);
  // 그 순간의 휴대폰 자세·투영을 같이 기억 (결과는 몇 프레임 뒤에 오지만 계산은 찍은 순간 기준)
  inflight = { stage: 'gpu', gen, t, now: performance.now(), wc: worldFromCv(view.transform.matrix), proj: Array.from(view.projectionMatrix) };
}
// 2) GPU 읽기가 끝났으면 워커로 넘겨 인식
function collect() {
  let img = null;
  try { img = reader.poll(); } catch (e) { reader.cancel(); inflight = null; return; }
  if (!img) return;
  const job = inflight;
  job.stage = 'detect';
  // 경로 기록 중: 차선 맞추기용 도로 영상 모으기 (찍은 순간의 휴대폰 자세 + 지금까지 맞춘 위치)
  let acc = null;
  if (recording.active && !mapping.active && fuser.ready && drift.sinceSight() < DRIFT_MOSAIC_M) {
    const K = intrinsicsFromProjection(job.proj, img.width, img.height);
    acc = { K, pose: liftPose(roadToCv(fuser.result, job.wc), roadH()), area: workArea(0) };
  }
  detectClient.run(img, { acc }).then((res) => {
    if (inflight === job) inflight = null;
    if (!res) return;
    const r = reader;
    try {
      if (job.gen !== gen || !session || !r) return;
      if (res.error) flash(`인식 오류: ${res.error}`, 5000);
      if (res.coverage !== null && res.coverage !== undefined) scanPercent = res.coverage;
      detMs = detMs * 0.8 + res.ms * 0.2;
      runLog.ev('detect', `${Math.round(res.ms)}ms`);
      detCount++;
      handleDetections(job, { width: img.width, height: img.height, data: res.data }, res);
    } finally {
      if (r) r.recycle(res.data);
    }
  });
}
// 3) 인식 결과 반영: 위치 맞춤, 바리케이드, 경로 기록
function handleDetections(job, img, res) {
  const ids = roadIds();
  const markers = res.markers.map((m) => ({ id: m.id, c: toFullRes(m.corners, 1) }));
  const K = intrinsicsFromProjection(job.proj, img.width, img.height);
  const wc = job.wc;
  const t = job.t, now = job.now;
  if (mapping.active) {
    const usable = markers.filter((m) => !cfg.barricade.markerIds.includes(m.id) && m.id <= 49);
    reader.feedback(usable.length > 0);
    mapping.mapper.addFrame(usable, K, wc);
    const mp = mapping.mapper;
    mapping.view = {
      w: img.width, h: img.height, t: performance.now(),
      items: usable.map((m) => {
        const n = mp.progress ? mp.progress(m.id) : (mp.samples.get(m.id) || []).length;
        const ok = mp.confirmed(m.id);
        return { c: m.c, label: m.id === mp.status().refId ? `${m.id} 기준` : ok ? `${m.id} 등록됨` : `${m.id} 확인 중 ${n}/${mp.minSamples}`, col: m.id === mp.status().refId ? '#38d9ff' : ok ? '#3ddc84' : '#ff9f0a' };
      }),
    };
    return;
  }
  const road = markers.filter((m) => ids.has(m.id));
  reader.feedback(road.length > 0);
  for (const m of road) lastSeen.set(m.id, now);
  if (road.length) {
    const r = roadTracker.update(road, cfg.roadMarkers, K, t);
    if (r.pose) {
      const vis = cfg.roadMarkers.filter((m) => road.some((q) => q.id === m.id));
      const anchor = [vis.reduce((s, m) => s + m.x, 0) / vis.length, vis.reduce((s, m) => s + m.y, 0) / vis.length, 0];
      // 보인 마커끼리 가장 먼 거리: 마커 2개 이상이 떨어져 보이면 그 프레임으로 방향을 정함 (1개만 보인 프레임은 위치만 보탬)
      let span = 0;
      for (const a of vis) for (const b of vis) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
      fuser.minSpan = 3 * markerSize(); // 마커 한 변의 3배 넘게 떨어져 보여야 '2개 기준' (8cm 마커면 24cm)
      const added = fuser.add(levelEstimate(r.pose, wc, anchor, span), r.count);
      if (added) lastSightAt = performance.now();
      if (added && fuser.ready && drift.sighted(fuser.result, fuser.lastItem) && recording.active) refreshRecordVis();
    }
  }
  if (!fuser.ready) return;
  // 지도 점검: 보인 도로 마커들의 세계 수평 위치(화면 광선 → 도로 면)
  if (road.length) {
    const seenR = [];
    for (const m of road) { const q = markerRoadPoint(m.c, K, wc); if (q) seenR.push({ id: m.id, u: q[0], v: q[1] }); }
    if (seenR.length >= 2) mapCheck.add(seenR, mapById);
    if (gate.on) checkView = { w: img.width, h: img.height, t: performance.now(), items: road.map((m) => ({ c: m.c, label: gradeLabel(m.id), col: GRADE_COL[gradeOf(m.id) || 'ok'][2] })) };
  }
  if (recordAfterMap) { recordAfterMap = false; if (gate.on && !recording.active) setRecording(true); }
  // 지금 카메라에서 본 도로 자세 (마커가 안 보여도 ARCore + 맞춘 위치로 계산)
  const camPose = roadToCv(fuser.result, wc);
  // 바리케이드: 마커 10·11 → 도로 좌표. 여러 프레임 확인 후 등장, 그 자리가 보이는데 안 잡히면 해제
  const obs = solveBarricade(markers, cfg.barricade, K, camPose);
  const src = obs ? '마커' : null;
  barricadeSeenNow = src;
  let inView = false;
  if (barTracker.est) {
    const X = [barTracker.est.x, barTracker.est.y, roadH() + 1];
    if (transformPoint(camPose, X)[2] > 0) {
      const u = project(K, camPose.R, camPose.t, X);
      inView = u[0] > img.width * 0.08 && u[0] < img.width * 0.92 && u[1] > img.height * 0.08 && u[1] < img.height * 0.92;
    }
  }
  const est = barTracker.update(now, obs, inView);
  barricade = est ? { ...est, width: cfg.barricade.width } : null;
}

// ---------- 화면 탭 → 경로 점 ----------
// 손가락 위치 대신 화면 가운데(조준점)를 지나는 시선을 쓴다. 손가락은 화면에서 2~3mm 빗나가고,
// 그게 디오라마에서는 태블릿 1~2cm·휴대폰 3~5cm가 된다. 태블릿을 움직여 조준점을 중앙선에 맞추면 그 오차가 없다.
let lastCenterRay = null; // 화면 가운데를 지나는 시선 {o, d} (세계, 매 프레임)
function centerRay(view) {
  const M = view.transform.matrix, P = view.projectionMatrix;
  // 투영 중심이 화면 가운데에서 벗어난 만큼(P[8], P[9])까지 고려한 화면 가운데 방향 (뷰 공간)
  const dv = [P[8] / P[0], P[9] / P[5], -1];
  const d = [M[0] * dv[0] + M[4] * dv[1] + M[8] * dv[2], M[1] * dv[0] + M[5] * dv[1] + M[9] * dv[2], M[2] * dv[0] + M[6] * dv[1] + M[10] * dv[2]];
  const L = Math.hypot(...d);
  return { o: [M[12], M[13], M[14]], d: d.map((v) => v / L) };
}
function onSelect() {
  if (build.active && fuser.ready && lastCenterRay) { addBuildPoint(); return; }
  if (!recording.active || !fuser.ready || !lastCenterRay) return;
  const { o, d } = lastCenterRay;
  const q = rayToRoad(fuser.result, o, d, roadH());
  if (!q) return;
  addTapPoint(q);
}
// 탭한 점을 기록하고, 그 근처의 흰 중앙선에 바로 붙인다 (워커가 모은 도로 영상에서 찾음).
// 점 색: 분홍 = 확인 중, 초록 = 중앙선에 붙음, 주황 = 중앙선을 못 찾아 탭한 자리 그대로
const tapState = new WeakMap();
function addTapPoint(q) {
  const entry = [+q[0].toFixed(2), +q[1].toFixed(2)];
  const last = recording.pts.at(-1);
  // 같은 자리를 두 번 톡(조준점을 안 옮김): 경로 곡선이 같은 점 두 개에서 끊기므로 무시
  if (last && Math.hypot(entry[0] - last[0], entry[1] - last[1]) < 0.5) { flash('방금 찍은 자리예요. 조준점을 옮긴 뒤 찍어 주세요', 2000); return; }
  recording.pts.push(entry);
  drift.track(entry, fuser.result, roadH());
  recording.snapped = null; recording.snapWeak = null;
  if (!centerLineOn(cfg)) { refreshRecordVis(); return; } // A4 시트 등: 붙이지 않음
  tapState.set(entry, 'pending');
  refreshRecordVis();
  const roadWidth = cfg.lane.roadWidth || 24;
  // 앞서 찍은 점으로 예상한 경로 선 (가로지르는 주차선, 도로 위 흰 기둥 자국에 붙지 않게)
  const guide = travelGuide(recording.pts.filter((q) => q !== entry && tapState.get(q) === 'ok'), entry);
  detectClient.snapPoint(entry.slice(), { roadWidth, guide }).then((r) => {
    if (!recording.pts.includes(entry)) return; // 그새 되돌리기
    if (r && r.ok) {
      drift.moved(entry, +r.x.toFixed(2), +r.y.toFixed(2));
      tapState.set(entry, 'ok');
    } else {
      tapState.set(entry, 'miss');
      flash(r && r.reason === 'unscanned' ? '그 자리 도로를 아직 덜 비췄어요. 탭한 자리 그대로 찍었어요(주황)'
        : '근처에서 흰 중앙선을 못 찾아 탭한 자리 그대로 찍었어요(주황). 조준점을 중앙선에 더 가깝게 맞춰 보세요', 3000);
    }
    refreshRecordVis();
  });
}
// 조준점: 경로 기록·건물 등록 중에만
function showAim() { $('aim').hidden = !(recording.active || build.active); }
// 버튼을 누를 때는 AR 탭(select)이 생기지 않게
$('ui').addEventListener('beforexrselect', (e) => { if (e.target.closest('button, input, label, .glass, [data-noselect]')) e.preventDefault(); });

function refreshRecordVis() {
  clearGroup(recordGroup);
  const s = cfg.car.width / 1.8;
  const geo = new THREE.SphereGeometry(0.35 * s, 12, 8);
  const mats = { pending: new THREE.MeshBasicMaterial({ color: 0xff00aa }), ok: new THREE.MeshBasicMaterial({ color: 0x3ddc84 }), miss: new THREE.MeshBasicMaterial({ color: 0xff9f0a }) };
  for (const p of recording.pts) {
    const b = new THREE.Mesh(geo, mats[tapState.get(p) || 'pending']);
    b.position.set(p[0], p[1], 0.35 * s);
    recordGroup.add(b);
  }
  if (recording.pts.length > 1) {
    recordGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([...recording.pts, recording.pts[0]].map((p) => new THREE.Vector3(p[0], p[1], 0.1))),
      new THREE.LineBasicMaterial({ color: 0xff00aa, transparent: true, opacity: recording.snapped ? 0.35 : 1 })));
  }
  if (recording.snapped) {
    if (recording.snapWeak) recordGroup.add(coloredLoop(recording.snapped, recording.snapWeak, 0x3ddc84, 0.15));
    else {
      const sp = smoothPath(recording.snapped, true, 0.5);
      recordGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([...sp, sp[0]].map((p) => new THREE.Vector3(p[0], p[1], 0.15))),
        new THREE.LineBasicMaterial({ color: 0x3ddc84 })));
    }
  }
}
function setRecording(on) {
  recording.active = on;
  drift.open = [];
  recording.pts = [];
  recording.snapped = null; recording.snapWeak = null;
  refreshRecordVis();
  $('recordBar').hidden = !on;
  $('mainButtons').hidden = on;
  showAim();
}
// 모은 도로 영상 받아 계산하기 (워커에서 복사해 옴). 계산 중 버튼을 또 누르면 무시
async function withMosaic(fn) {
  if (laneBusy) return;
  laneBusy = true;
  try {
    const mosaic = await detectClient.mosaic();
    if (!mosaic) { flash('도로 영상이 아직 없어요. 도로를 천천히 비춘 뒤 다시 눌러 주세요', 4000); return; }
    fn(mosaic);
  } finally {
    laneBusy = false;
  }
}
function snapRecording() {
  if (recording.pts.length < 4) { flash('점을 4개 이상 찍은 뒤 눌러 주세요'); return; }
  flash('중앙선에 맞추는 중…', 2000);
  withMosaic((mosaic) => snapWith(mosaic));
}
// [중앙선 맞추기]: 탭한 점 사이 곡선까지 흰 중앙선에 붙인다. 흰 중앙선이 없는 도로(A4 시트 등)면 예전 차선 맞추기로
function snapWith(mosaic) {
  if (!recording.active || recording.pts.length < 4) return;
  // 중앙선에 붙은 점이 충분하면, 못 붙은(주황) 점은 빼고 맞춤 (잘못 조준한 탭이 곡선을 끌고 가지 않게)
  const good = recording.pts.filter((p) => tapState.get(p) !== 'miss');
  const nOk = recording.pts.filter((p) => tapState.get(p) === 'ok').length;
  const base = nOk >= 4 && nOk >= recording.pts.length * 0.5 ? good : recording.pts;
  const res = centerLineOn(cfg) ? refineAlongStripe(mosaic, base, { roadWidth: cfg.lane.roadWidth || 24 }) : { ok: false };
  if (res.ok) {
    lastSnap = { ...res, method: 'stripe' };
    recording.snapped = res.pts; recording.snapWeak = res.weak;
    refreshRecordVis();
    const nWeak = res.weak.filter(Boolean).length;
    flash(`중앙선에 맞췄어요. 확인 ${Math.round(res.refined * 100)}%${nWeak ? '. 주황 부분은 중앙선을 못 봐서 이어 붙였어요(그 도로를 더 비추고 다시 누르면 좋아져요)' : ''}. 괜찮으면 [저장하기]`, 6000);
    return;
  }
  const lane = snapPathToLane(mosaic, recording.pts, laneSnapOpts(cfg, mosaic));
  lastSnap = { ...lane, method: 'lane' };
  flash(lane.ok ? laneSnapMessage(lane) : '흰 중앙선을 찾지 못했어요. 탭한 곳 주변 도로를 천천히 더 비춘 뒤 다시 눌러 주세요', 5000);
  if (!lane.ok) return;
  recording.snapped = lane.pts; recording.snapWeak = null;
  refreshRecordVis();
}

// ---------- 도로 높이 자동 측정: ARCore가 찾은 바닥(도로 면)의 높이 ----------
function measureHeight(frame, t) {
  if (t > heightMeasure.until) {
    heightMeasure.active = false;
    stopHitTest();
    const s = heightMeasure.samples.sort((a, b) => a - b);
    if (s.length < 10) { flash('도로 면을 찾지 못했어요. 도로를 비스듬히 비추며 다시 눌러 주세요', 4000); return; }
    const med = s[s.length >> 1];
    setRoadHeight(med, `도로 높이 ${med >= 0 ? '+' : ''}${med.toFixed(2)}cm (자동, ${s.length}점)`);
    return;
  }
  if (!hitSource || !fuser.ready) return;
  const hits = frame.getHitTestResults(hitSource);
  if (!hits.length) return;
  const p = hits[0].getPose(refSpace);
  if (!p) return;
  const w = p.transform.position;
  const r = worldToRoad(fuser.result, [w.x, w.y, w.z]);
  if (inArea(workArea(0), r[0], r[1]) && Math.abs(r[2]) < 20) heightMeasure.samples.push(r[2]);
}
function setRoadHeight(h, msg) {
  cfg.roadHeight = +Math.max(-10, Math.min(20, h)).toFixed(3);
  save();
  rebuildWorld(true);
  flash(msg || `도로 높이 ${cfg.roadHeight >= 0 ? '+' : ''}${cfg.roadHeight.toFixed(2)}cm. 차가 도로에 붙어 보이면 맞아요`, 2500);
}

// ---------- 인식 표시: 지도 만들기 중 마커 상자 (카메라 영상은 화면과 같은 범위) ----------
// 화면 전체 크기 캔버스라서, 지우거나 그릴 때마다 AR 화면 위 층 전체를 다시 합성한다 → 그릴 것이 있을 때만
let dbgDrawn = false, dbgKey = null;
function drawDetections() {
  const v = mapping.active ? mapping.view : gate.on ? checkView : null;
  const live = !!v && v.items.length > 0 && performance.now() - v.t <= 800;
  const key = live ? v : null;
  if (key === dbgKey) return; // 새 인식 결과가 없으면 그대로
  dbgKey = key;
  const cv = $('dbg');
  if (!live) {
    if (dbgDrawn) { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); dbgDrawn = false; }
    return;
  }
  const W = window.innerWidth, H = window.innerHeight;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);
  dbgDrawn = true;
  const sx = W / v.w, sy = H / v.h;
  g.lineWidth = 3; g.font = '700 13px system-ui, sans-serif';
  for (const it of v.items) {
    g.strokeStyle = it.col; g.beginPath();
    it.c.forEach((p, i) => (i ? g.lineTo(p[0] * sx, p[1] * sy) : g.moveTo(p[0] * sx, p[1] * sy)));
    g.closePath(); g.stroke();
    const tw = g.measureText(it.label).width;
    g.fillStyle = 'rgba(13,17,23,.8)'; g.fillRect(it.c[0][0] * sx, it.c[0][1] * sy - 19, tw + 8, 17);
    g.fillStyle = it.col; g.fillText(it.label, it.c[0][0] * sx + 4, it.c[0][1] * sy - 6);
  }
}

// ---------- 화면 글 ----------
// 경로 기록 중 도로 평면 영상을 모은 범위(%): 디오라마 작업 범위 안 칸 중 본 칸 비율 (워커가 1초에 한 번 계산)
const scanCoverage = () => scanPercent;
let hudT = 0;
// AR 화면 위 글·모양은 바뀔 때만 고친다 (같은 글을 다시 넣어도 그 층을 다시 그림)
const shown = new Map();
// 진단: 앵커 수와 ARCore가 앵커를 옮긴 가장 큰 거리 (크면 ARCore가 걷는 동안 공간을 크게 고친 것)
function anchorText() {
  if (!anchors.enabled) return ' | 앵커 미지원';
  const a = anchors.stats();
  return a.n ? ` | 앵커 ${a.n}(고침 ${a.maxMovedCm.toFixed(1)}cm)` : '';
}
function setText(id, text) { if (shown.get(id) !== text) { shown.set(id, text); $(id).textContent = text; } }
function setClass(id, cls, on) { const k = id + '.' + cls; if (shown.get(k) !== on) { shown.set(k, on); $(id).classList.toggle(cls, on); } }
// 관람객에게 '마커를 잠깐 비춰 주세요': 마커를 안 본 채 오래 움직였거나(위치가 조금씩 밀림), ARCore가 공간을 크게 고친 뒤 아직 마커를 못 봄.
// 인식률로 판단하지 않는 까닭: 관람객은 차를 보느라 마커가 화면 밖에 있는 게 정상이라 인식률은 늘 낮다
const HINT_AWAY_M = 3, HINT_AWAY_MS = 60000, HINT_FIX_MS = 8000;
let lastSightAt = -Infinity;
function markerHint(now) {
  if (drift.sinceSight() > HINT_AWAY_M || now - lastSightAt > HINT_AWAY_MS) return true;
  return anchors.bigFixAt > lastSightAt && now - anchors.bigFixAt < HINT_FIX_MS;
}
function setGuide(msg, ok) {
  setText('status', msg);
  setClass('status', 'warn', !ok);
}
function flash(msg, ms = 3000) {
  setGuide(msg, true);
  flashUntil = performance.now() + ms;
}
function updateHud(t) {
  if (t - hudT < (LITE ? 300 : 200)) return;
  hudT = t;
  const now = performance.now();
  const seen = [...lastSeen.entries()].filter(([, s]) => now - s < 600).length;
  drawDetections();
  // 위치를 맞추기 전에는 [경로 기록]이 안 된다는 걸 버튼에 표시
  const recLabel = fuser.ready ? '경로 기록' : '경로 기록 (위치 맞춘 뒤)';
  if ($('btnRecord').textContent !== recLabel) { $('btnRecord').textContent = recLabel; $('btnRecord').classList.toggle('off', !fuser.ready); }
  if (gate.on) setText('debug', `${fps.toFixed(0)}fps | 인식 ${detMs.toFixed(0)}ms${detectClient.mode === 'worker' ? '' : '(화면 스레드)'} | 마커 ${seen}개 | 맞춤 ${fuser.count}(2개 ${fuser.multiCount})${anchorText()}${reader && reader.flipLocked ? '' : ' | 영상 방향 확인 중'} | 가림 ${({ on: occlusion.size ? `켬(깊이 ${occlusion.size.join('×')})` : '켬', off: '끔', unsupported: '깊이 인식 미지원', waiting: '깊이 기다리는 중' })[occlusion.status]}${perf.text()}`);
  // 인식, 판단, 제어 카드 (관람객도 읽을 수 있는 말로, 관리자는 자세한 값 덧붙임)
  const st = controller.state === 'drive' ? '달리는 중' : controller.state === 'brake' ? '속도를 줄이는 중' : '멈춤';
  const onPath = barricade && blocksPath(P, barricade, clearance());
  setText('hudSense', (barricadeSeenNow ? `바리케이드를 찾았어요${gate.on ? `(${barricadeSeenNow})` : ''}` : barricade ? '바리케이드를 기억하고 있어요' : '길 위에 장애물이 없어요') +
    (gate.on ? ` (도로 마커 ${seen}개)` : ''));
  setText('hudJudge', !barricade ? '가는 길이 비어 있어요' : !onPath ? '바리케이드가 있지만 길 밖이에요'
    : controller.gap !== null ? `길을 막고 있어요. 앞으로 ${controller.gap.toFixed(1)}cm` : '길 위에 있지만 아직 멀어요');
  setText('hudControl', `${st}, ${controller.v.toFixed(1)}cm/s`);
  // 속도 막대: 폭(width) 대신 transform으로 (배치 다시 계산 없이 합성만)
  const sp = (Math.min(100, (controller.v / controller.o.cruise) * 100) / 100).toFixed(2);
  if (shown.get('speedBar') !== sp) { shown.set('speedBar', sp); $('speedBar').style.transform = `scaleX(${sp})`; }
  if (shown.get('speedBar.cls') !== controller.state) { shown.set('speedBar.cls', controller.state); $('speedBar').className = controller.state; }
  setClass('cardSense', 'hot', !!barricadeSeenNow);
  setClass('cardJudge', 'hot', !!onPath);
  setClass('cardControl', 'hot', controller.state === 'brake');
  setClass('cardControl', 'stop', controller.state === 'stop');
  tickIntro(now);
  if (now < flashUntil) return;
  let msg, ok = false;
  if (!gate.on) {
    // 관람객 안내
    if (trackingPoor) msg = tr('태블릿을 조금 더 천천히 움직여 주세요');
    else if (!fuser.ready) msg = mapPairable() ? tr('도로 가장자리의 검은 네모 표식 2개가 함께 보이게 화면에 담아 주세요. 알아보면 내 차가 나타나요') : tr('도로 가장자리의 검은 네모 표식을 화면에 담아 주세요. 알아보면 내 차가 나타나요');
    else if (cfg.pathStale) msg = tr('아직 준비 중이에요. 직원에게 알려 주세요');
    else if (SHOW_BARRICADE && barricade && controller.state === 'stop') { msg = tr('바리케이드 앞에서 멈췄어요. 바리케이드를 치우면 다시 출발해요'); ok = true; }
    else if (SHOW_BARRICADE && barricade && controller.state === 'brake') { msg = tr('바리케이드를 알아보고 속도를 줄이고 있어요'); ok = true; }
    else if (markerHint(now)) msg = tr('차가 길에서 벗어나 보이면 도로 가장자리의 검은 네모 표식을 잠깐 비춰 주세요');
    else if (!fuser.result.multi && mapPairable()) { msg = tr('조금 뒤로 물러나 검은 네모 표식 2개가 함께 보이게 비추면 차가 더 정확히 달려요'); ok = true; }
    else { msg = SHOW_BARRICADE ? tr('자율주행차가 달리고 있어요. 길 위에 바리케이드를 세워 보세요') : tr('자율주행차가 달리고 있어요'); ok = true; }
  } else if (mapping.active) {
    const st = mapping.mapper.status();
    const one = mapping.mapper.lastCount === 1;
    msg = st.refId === null ? '테두리의 이웃한 마커 2개가 한 화면에 같이 들어오게 비춰 주세요'
      : (one ? '마커가 1개만 보여요. 조금 물러나 옆 마커도 같이 보이게 해 주세요. ' : '') +
        `등록 ${st.confirmed.length}개 (${st.confirmed.join(', ')})${st.pending.length ? `. 확인 중 ${st.pending.map((q) => q.id).join(', ')}` : ''}. 2개씩 같이 비추며 한 바퀴, 처음 마커까지 오면 [저장하기]`;
    setText('mapStat', msg);
    ok = st.confirmed.length > 0;
  } else if (build.active && fuser.ready) {
    msg = buildGuide(); ok = true;
  } else if (heightMeasure.active) msg = `도로 면을 찾는 중… 도로 위를 비스듬히 비춰 주세요 (${heightMeasure.samples.length}점)`;
  else if (trackingPoor) msg = '카메라 추적이 불안정해요. 천천히 움직이며 바닥을 비춰 주세요';
  else if (!fuser.ready) msg = `디오라마 테두리의 도로 마커${mapPairable() ? ' 2개가 같이 보이게' : '를'} 비춰 주세요. 위치 맞추는 중 ${fuser.count}/${fuser.minCount}`;
  else if (recording.active) {
    const nOk = recording.pts.filter((p) => tapState.get(p) === 'ok').length;
    const away = drift.sinceSight();
    msg = recording.snapped ? '중앙선에 맞춘 경로(초록). 괜찮으면 [저장하기]'
      : away >= DRIFT_MOSAIC_M ? `마커를 안 보고 ${away.toFixed(1)}m 움직였어요. 테두리 마커를 한 번 비춰 주세요 (그동안 찍은 점은 마커를 보면 바로잡혀요)`
      : !fuser.result.multi && mapPairable() ? '마커 2개가 같이 보이게 한 번 비춰 방향을 잡아 주세요. 그다음 찍으면 더 정확해요'
      : `조준점(+)을 흰 중앙선에 맞추고 화면을 톡. 직선 30~50cm, 곡선 10~15cm마다. 점 ${recording.pts.length}개(중앙선에 붙음 ${nOk}). 한 바퀴 돌면 [중앙선 맞추기]`;
    ok = !(away >= DRIFT_MOSAIC_M) || !!recording.snapped;
  }
  else if (cfg.pathStale) msg = '경로가 없어요. [경로 기록]으로 만들어 주세요';
  else if (!fuser.result.multi && mapPairable()) { msg = '위치 맞춤(마커 1개 기준, 임시). 마커 2개가 같이 보이게 비추면 방향이 정확해져요'; ok = true; }
  else { const k = fuser.result.multi ? '(마커 2개 기준)' : ''; msg = (seen ? `위치 맞춤 완료${k}. 마커를 볼 때마다 더 정확해져요` : `위치 맞춤 완료${k}. 마커가 안 보여도 계속 달려요`) + mapCheckText(); ok = true; }
  setGuide(msg, ok);
}

// ---------- 버튼 ----------
// 관람객: [시작하기] → 도안 스캔 → 미리보기 → [이 차로 달리기]. (시험은 window.__raimSkipScan이면 바로 AR)
carFlow = createCarFlow({ getAR: () => AR, onRun: () => runFromPreview(), onBack: (why) => visit.end(why || 'back') });

// AR 처음 안내 (관람객만): 화면 아래 작은 안내 문구는 잘 안 읽혀서, 팝업으로 크게 하나씩 차례로 보여 줌
//  1 markers: 표식 2개를 비춰 주세요 (AR에 들어오자마자. 내 차가 나타나거나 [알겠어요]를 누르면 닫힘)
//  2 drive:   내 PBV가 도로를 달리고 있어요 (내 차가 처음 보이고 조금 뒤. [다음]을 누르면 3으로)
//  3 peek:    PBV에 다가가면 지붕이 열려요 ([알겠어요]를 누르거나 실제로 지붕이 열리면 닫힘)
// 2·3은 차가 보이도록 화면을 어둡게 하지 않고 위쪽에 띄움
const INTRO_STEPS = ['markers', 'drive', 'peek'];
const INTRO_CAR_DELAY = 1500; // 차가 나타나고 이만큼(ms) 보여 준 뒤 2번째 안내
const intro = { step: null, next: [], carSince: null };
// 이 안내에서는 괄호 설명 없이 짧은 이름만: PBV·택시·트럭
function introCarName() {
  const painted = (carFlow && carFlow.painted) || defaultPainted;
  return painted && CAR_TEMPLATES[painted.vehicle] ? vehicleName(painted.vehicle).replace(/\s*\(.*\)\s*$/, '') : tr('차');
}
// 이/가: 'PBV'처럼 영어 글자로 끝나면 읽는 소리로 (엘·엠·엔·알만 받침)
function introGa(w) {
  const k = josa(w, '이', '가'); // 영어 화면이면 빈 글
  if (!k || !/[a-z]$/i.test(w)) return k;
  return /[lmnr]$/i.test(w) ? '이' : '가';
}
function setIntroStep(step) {
  intro.step = step;
  const el = $('arIntro');
  if (!step) { el.hidden = true; return; }
  el.dataset.step = step;
  el.classList.toggle('step-car', step !== 'markers');
  el.querySelectorAll('.ar-intro-steps b').forEach((b, i) => b.classList.toggle('on', i <= INTRO_STEPS.indexOf(step)));
  if (step === 'markers') {
    const two = mapPairable();
    tx('arIntroTitle', two ? '검은 네모 표식 2개를 함께 비춰 주세요' : '검은 네모 표식을 비춰 주세요');
    tx('arIntroSub', two ? '도로 가장자리에 붙은 검은 네모 표식 2개가<br>화면에 같이 들어오게 담아요. 알아보면 내 차가 나타나요.'
      : '도로 가장자리에 붙은 검은 네모 표식을<br>화면에 담아요. 알아보면 내 차가 나타나요.', null, true);
    el.querySelector('.ar-intro-pic').classList.toggle('one', !two);
    tx('btnArIntro', '알겠어요');
  } else if (step === 'drive') {
    tx('arIntroTitle', '내 {car}{ga} 도로를 달리고 있어요', { car: introCarName, ga: () => introGa(introCarName()) });
    tx('arIntroSub', '태블릿으로 달리는 내 차를 따라가 보세요.');
    tx('btnArIntro', '다음');
  } else {
    tx('arIntroTitle', '{car}에 다가가면 지붕이 열려요', { car: introCarName });
    tx('arIntroSub', '태블릿을 차 가까이 가져가면<br>지붕이 열리고 안이 보여요.', null, true);
    tx('btnArIntro', '알겠어요');
  }
  el.hidden = false;
}
function showArIntro() {
  intro.next = []; intro.carSince = null;
  if (gate.on) { setIntroStep(null); return; }
  intro.next = ['drive', 'peek'];
  setIntroStep('markers');
}
// 상태 문구를 고칠 때마다(0.2~0.3초): 차례 넘기기
function tickIntro(now) {
  if (gate.on) { if (intro.step) setIntroStep(null); intro.next = []; return; }
  if (intro.step === 'markers' && fuser.ready) setIntroStep(null); // 내 차가 나타나면 첫 안내는 닫음
  if (intro.step === 'peek' && peek > 0.6) { visit.ev('introPeekDone'); setIntroStep(null); intro.next = []; return; }
  const carShown = fuser.ready && carObj.visible && diorama.visible;
  intro.carSince = carShown ? intro.carSince ?? now : null;
  if (!intro.step && intro.next.length && intro.carSince !== null && now - intro.carSince >= INTRO_CAR_DELAY) setIntroStep(intro.next.shift());
}
$('btnArIntro').onclick = () => {
  visit.ev({ markers: 'introOk', drive: 'introDriveOk', peek: 'introPeekOk' }[intro.step] || 'introOk');
  // [다음]: 바로 다음 안내 (차가 아직 안 보이면 보일 때까지 기다림)
  if (intro.step === 'drive' && intro.next.length) setIntroStep(intro.next.shift());
  else setIntroStep(null);
};

// 달리기 전 가로로 돌리기: 안드로이드 Chrome은 AR 세션이 열리는 순간의 방향으로 화면을 잠그고 끝날 때까지 안 풂.
// 도안은 세로로 찍는 게 편하고 달리는 건 가로가 보기 좋아서, 세로면 AR을 켜기 전에 돌려 달라고 한 번 묻는다.
// AR 세션은 버튼을 누른 순간에만 열 수 있어서 돌린 뒤 [달리기 시작]을 한 번 더 누르게 함.
// 기기 자동 회전이 꺼져 있을 수 있으니 [세로로 그냥 달리기]도 둔다.
const portraitMq = window.matchMedia('(orientation: portrait)');
function syncRotate() {
  const ready = !portraitMq.matches;
  $('rotate').classList.toggle('rotate-ready', ready);
  $('btnRotateGo').disabled = !ready;
  tx('rotateTitle', ready ? '좋아요! 이제 달려 볼까요?' : '태블릿을 가로로 돌려 주세요');
}
function closeRotate() {
  $('rotate').hidden = true;
  portraitMq.removeEventListener('change', syncRotate);
}
function runFromPreview() {
  if (!portraitMq.matches) { startAR(); return; }
  syncRotate();
  visit.ev('rotateAsk');
  $('rotate').hidden = false;
  portraitMq.addEventListener('change', syncRotate);
}
$('btnRotateGo').onclick = () => { visit.ev('rotateGo'); closeRotate(); startAR(); };
$('btnRotateStay').onclick = () => { visit.ev('rotateStay'); closeRotate(); startAR(); };
// 첫 화면 오른쪽 위 [KOR | ENG]: 관람객 화면 글을 바꿈 (관람 중 바꾸면 연구용 기록에도 남김)
wireLangSwitch((l) => { visit.set('lang', l); visit.ev('lang', l); });
// 관람 한 번의 시작 (관리자 모드에서 하는 직원 시험은 기록하지 않음)
$('btnStart').onclick = () => {
  if (!gate.on) visit.begin(window.__raimSkipScan ? 'skip' : 'scan', { lite: LITE, lang: getLang() });
  return window.__raimSkipScan ? startAR() : carFlow.open();
};
$('btnExit').onclick = () => { if (session) session.end(); };
$('btnClear').onclick = () => { barTracker.clear(); barricade = null; flash('바리케이드를 해제했어요', 1500); };
$('btnRealign').onclick = () => { resetAlign(); roadTracker.reset(); flash('위치를 다시 맞춰요. 도로 마커를 비춰 주세요'); };
// 관람객: 위치 다시 맞추기 (기억 중인 바리케이드도 지움)
$('btnRealignV').onclick = () => { visit.count('realign'); resetAlign(); roadTracker.reset(); barTracker.clear(); barricade = null; flash(tr('위치를 다시 맞출게요. 도로 가장자리의 검은 네모 표식 2개가 함께 보이게 비춰 주세요'), 2500); };

// ---------- 관람 모드 / 관리자 모드 ----------
// 관람객: 시작 → AR → 정해진 경로로 차가 달리는 걸 봄. 설정(⚙) → 암호 → 관리자 모드(지도와 경로·차 크기·속도·높이 조정)
const gate = createAdminGate({
  rootFor: () => (session ? $('ui') : document.body),
  isBusy: () => recording.active || mapping.active || build.active,
  onChange: (on) => {
    if (!on && build.active) setBuild(false);
    buildingLayer.vis.visible = on && (showBuildings || build.active);
    if (!on) { // 관람 모드로: 하던 관리 작업은 취소
      if (recording.active) setRecording(false);
      if (mapping.active) setMapping(false);
    }
    flashUntil = 0;
    drawDetections();
    describeMap();
  },
});
const gear = () => (gate.on ? gate.exit() : gate.open());
$('btnGear').onclick = gear;
$('btnGearAR').onclick = gear;
$('btnLeaveAdmin').onclick = () => gate.exit();
$('btnLeaveAdminAR').onclick = () => gate.exit();
$('versionTag').textContent = __VERSION__;
$('versionTag').title = `${__BUILD_DATE__} 빌드`;
// PWA: 홈 화면에 설치해 앱처럼. 서비스 워커는 늘 사이트에서 먼저 받고(그래서 머지하면 앱을 다시 열 때 바로 새 버전),
// 인터넷이 안 될 때만 저장해 둔 버전을 쓴다 (sw.js, build.mjs가 만듦). 시험 브라우저(webdriver)·http에서는 안 씀
if ('serviceWorker' in navigator && location.protocol === 'https:' && !navigator.webdriver) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// ---------- AR 지도 만들기 ----------
function setMapping(on) {
  recordAfterMap = false;
  mapping.active = on;
  mapping.view = null;
  if (on) {
    const size = parseFloat($('arMapSize').value) || 8;
    mapping.mapper = new XRPairMapper({ size, excludeIds: cfg.barricade.markerIds });
  }
  $('mapBar').hidden = !on;
  $('mainButtons').hidden = on;
  $('hud').hidden = on;
  drawDetections();
}
function finishMapping() {
  const mp = mapping.mapper;
  const st = mp.status();
  if (st.confirmed.length < 2) { flash('마커가 2개 이상 등록돼야 해요. 이웃한 마커 2개가 한 화면에 같이 들어오게 비춰 주세요', 4000); return; }
  const res = mp.solve();
  scaleCarFromSheet(mp.size);
  // 이웃과 같이 안 보여 ARCore 위치로만 정한 마커는 q: 'arcore' (지도 점검에서 주황으로)
  cfg.roadMarkers = res.markers.map((m) => (res.arcoreOnly.includes(m.id) ? { ...m, q: 'arcore' } : m));
  cfg.pathStale = true; // 좌표가 바뀌었으니 이전 경로는 쓸 수 없음
  save();
  lastMapResult = res;
  setMapping(false);
  rebuildWorld(false);
  roadTracker.reset();
  // 위치는 마커를 다시 보고 맞춘다 (지도 만드는 동안 ARCore가 밀렸으면, 지도를 만든 순간의 위치가 지금과 몇 cm 다를 수 있음)
  resetAlign();
  recordAfterMap = true;
  const q = res.errorCm === null ? '' : res.errorCm < 0.4 ? '정확도 좋음' : res.errorCm < 0.8 ? '정확도 보통' : '정확도 낮음, 천천히 다시 만드는 걸 권해요';
  const warn = (res.arcoreOnly.length ? `. 마커 ${res.arcoreOnly.join(', ')}은 이웃과 같이 안 보여서 덜 정확해요(그 근처를 이웃과 같이 비추며 다시 만들면 좋아요)` : '') +
    (res.unconnected.length ? `. 마커 ${res.unconnected.join(', ')}은 빠졌어요` : '');
  flash(`마커 ${res.markers.length}개 지도 저장. ${q}${warn}. 마커 2개가 같이 보이게 비추면 위치가 맞춰지고 경로 기록 화면이 열려요`, 9000);
}
let lastMapResult = null;
let recordAfterMap = false; // 지도 저장 뒤 위치가 맞으면 바로 경로 기록 화면으로
// A4 시트에서 디오라마로 처음 넘어갈 때만 차 크기·속도를 마커 크기 비율로 (마커 버전과 같은 규칙)
function scaleCarFromSheet(size) {
  const r = size / (cfg.roadMarkers[0] ? cfg.roadMarkers[0].size : size);
  if (!isSheetMap(cfg.roadMarkers) || Math.abs(r - 1) <= 0.01) return;
  for (const k of ['length', 'width', 'height']) cfg.car[k] = +(cfg.car[k] * r).toFixed(2);
  for (const k of ['cruise', 'brakeDist', 'stopGap', 'accel', 'decel', 'margin']) cfg.drive[k] = +(cfg.drive[k] * r).toFixed(2);
}

$('btnMapAR').onclick = () => setMapping(true);
$('mapReset').onclick = () => setMapping(true);
$('mapCancel').onclick = () => setMapping(false);
$('mapDone').onclick = finishMapping;

$('btnRecord').onclick = () => {
  if (!fuser.ready) { flash('경로 기록은 위치를 맞춘 뒤에 돼요. 디오라마 테두리의 도로 마커를 비춰(가능하면 2개가 같이 보이게) "위치 맞춤 완료"가 뜨면 다시 눌러 주세요', 6000); return; }
  setRecording(true);
};
// 숨은 오류가 있으면 화면에 보이게 (현장에서 원인 찾기용)
window.addEventListener('error', (e) => flash(`오류: ${e.message || e}`, 10000));
window.addEventListener('unhandledrejection', (e) => flash(`오류: ${(e.reason && e.reason.message) || e.reason}`, 10000));
$('recUndo').onclick = () => { if (recording.snapped) { recording.snapped = null; recording.snapWeak = null; } else recording.pts.pop(); refreshRecordVis(); };
$('recCancel').onclick = () => setRecording(false);
$('recSnap').onclick = snapRecording;
$('recDone').onclick = () => {
  if (!recording.snapped && recording.pts.length < 4) { flash('점을 4개 이상 찍어 주세요'); return; }
  cfg.path = (recording.snapped || recording.pts).slice();
  cfg.pathStale = false;
  save();
  setRecording(false);
  rebuildWorld(false);
};
$('btnPath').onclick = () => { showPath = !showPath; $('btnPath').classList.toggle('off', !showPath); };
function setCarScale(k) { cfg.car.scale = +Math.max(0.5, Math.min(5, k)).toFixed(2); save(); rebuildWorld(true); flash(`자동차 크기 ×${cfg.car.scale.toFixed(2)}`, 1500); }
$('carBigger').onclick = () => setCarScale((cfg.car.scale || 1) * 1.25);
$('carSmaller').onclick = () => setCarScale((cfg.car.scale || 1) / 1.25);
function setSpeedScale(k) {
  cfg.drive.speedScale = +Math.max(0.25, Math.min(5, k)).toFixed(2); save();
  controller.o = driveOpts();
  flash(`자동차 속도 ×${cfg.drive.speedScale.toFixed(2)} (${controller.o.cruise.toFixed(1)}cm/s)`, 1500);
}
$('speedUp').onclick = () => setSpeedScale((cfg.drive.speedScale || 1) * 1.25);
$('speedDown').onclick = () => setSpeedScale((cfg.drive.speedScale || 1) / 1.25);
// 가림 처리 켜기·끄기 (이 기기에 저장)
function showOcclusionButton() {
  const on = cfg.occlusion.enabled !== false && (!hasBuildings() || cfg.occlusion.depthWithBuildings === true);
  $('btnOcclusion').textContent = on ? '깊이 가림 켬' : '깊이 가림 끔';
  $('btnOcclusion').classList.toggle('off', !on);
}
function setOcclusion(on) {
  if (hasBuildings()) { cfg.occlusion.depthWithBuildings = on; if (on) cfg.occlusion.enabled = true; } else cfg.occlusion.enabled = on;
  save(); showOcclusionButton();
}
$('btnOcclusion').onclick = () => {
  const now = cfg.occlusion.enabled !== false && (!hasBuildings() || cfg.occlusion.depthWithBuildings === true);
  setOcclusion(!now);
  flash(now ? (hasBuildings() ? '깊이 가림을 껐어요. 등록한 건물로만 가려요' : '가림 처리를 껐어요') : session && !depth.requested ? '가림 처리를 켰어요. AR을 껐다 다시 시작하면 적용돼요' : depth.supported ? '가림 처리를 켰어요. 건물 뒤로 가면 차가 가려져요' : '가림 처리를 켰어요. 다만 이 기기는 깊이 인식을 지원하지 않아요', 3000);
};
// 바닥 찾기(hit-test)는 잴 때만 켜고 끝나면 끈다
async function startHitTest() {
  if (hitSource) return true;
  try {
    const viewer = await session.requestReferenceSpace('viewer');
    hitSource = await session.requestHitTestSource({ space: viewer });
  } catch (e) { hitSource = null; }
  return !!hitSource;
}
function stopHitTest() {
  if (hitSource) { try { hitSource.cancel(); } catch (e) { /* 무시 */ } }
  hitSource = null;
}
$('btnHeightAuto').onclick = async () => {
  if (!fuser.ready) { flash('먼저 마커로 위치를 맞춰 주세요'); return; }
  if (!session || heightMeasure.active) return;
  if (!(await startHitTest())) { flash('이 기기는 바닥 인식(hit-test)이 안 돼요. 도로 높이는 설정의 roadHeight(cm)로 맞춰 주세요', 4000); return; }
  heightMeasure.active = true; heightMeasure.samples = []; heightMeasure.until = lastT + 3000;
};
window.addEventListener('resize', () => { if (!session) renderer.setSize(window.innerWidth, window.innerHeight, false); });

rebuildWorld(false);
checkSupport();
// 사이트에 전시 설정(diorama.json)이 있고 새것이면 불러온다
async function applySharedConfig(force) {
  const r = await loadShared(cfg, { force });
  if (r.status === 'applied') {
    cfg = r.cfg;
    resetAlign(); roadTracker.reset();
    rebuildWorld(false);
    describeMap();
    $('sharedMsg').textContent = `전시 설정(${sharedLabel(r.shared)} 저장)을 불러왔어요`;
  } else if (force) {
    $('sharedMsg').textContent = r.status === 'bad' ? '사이트의 diorama.json 내용이 올바르지 않아요.' : '사이트에 올라간 전시 설정(diorama.json)이 아직 없어요.';
  }
}
applySharedConfig(false);
$('btnExport').onclick = () => { downloadShared(cfg); $('sharedMsg').textContent = 'diorama.json을 받았어요. 이 파일을 사이트에 올리면 모든 기기가 같은 지도와 경로를 써요.'; };
$('btnShared').onclick = () => applySharedConfig(true);

// ---------- 건물 등록 (가림) ----------
// 관리자: [건물 등록] → 종류 고르기 → 조준점(+)으로 바닥 모서리를 차례로 톡(네모는 3번: 한 변 두 점 + 반대쪽 변) →
// 높이(숫자 또는 [꼭대기 높이 재기]) → [이 모양 저장]. 천막은 [처마(아래) 높이 재기]로 아래 빈 높이도. 나무는 가운데 한 번 톡 + 반지름.
const BUILD_HELP = {
  building: '바닥 모서리를 조준점(+)으로 톡: 네모는 한 변의 두 점 + 반대쪽 변 한 점(3번), 다른 모양은 둘레를 차례로. 그다음 꼭대기를 조준하고 [꼭대기 높이 재기].',
  canopy: '천막 지붕 아래 둘레(기둥 자리)를 톡(네모는 3번). [꼭대기 높이 재기] → 지붕 아래 끝(처마)을 조준하고 [처마(아래) 높이 재기]. 처마 아래로는 차가 보여요.',
  tree: '나무 줄기 자리를 톡(한 번). 잎 덩어리 반지름과 높이를 적거나, 꼭대기를 조준해 [꼭대기 높이 재기].',
};
function draftBuilding() {
  const n = (id) => parseFloat($(id).value);
  return { kind: build.kind, pts: build.pts.map((p) => p.slice()), base: +roadH().toFixed(2), h: n('buildH'), under: build.kind === 'canopy' ? n('buildUnder') : 0,
    peak: build.kind === 'tree' ? 0 : n('buildPeak') || 0, r: build.kind === 'tree' ? n('buildR') : undefined };
}
function refreshBuild() {
  const d = draftBuilding();
  buildingLayer.setDraft(build.active ? d : null);
  for (const b of $('buildKinds').querySelectorAll('button')) b.classList.toggle('on', b.dataset.kind === build.kind);
  for (const el of document.querySelectorAll('#buildBar .bk-canopy')) el.hidden = build.kind !== 'canopy';
  for (const el of document.querySelectorAll('#buildBar .bk-tree')) el.hidden = build.kind !== 'tree';
  for (const el of document.querySelectorAll('#buildBar .bk-roof')) el.hidden = build.kind === 'tree';
  $('buildHelp').textContent = BUILD_HELP[build.kind];
  const list = cfg.buildings || [];
  const cnt = Object.keys(KIND_NAME).map((k) => [k, list.filter((b) => b.kind === k).length]).filter(([, c]) => c).map(([k, c]) => `${KIND_NAME[k]} ${c}`).join(', ');
  $('buildStat').textContent = `등록 ${list.length}개${cnt ? ` (${cnt})` : ''}, 지금 점 ${build.pts.length}개`;
  $('buildSave').disabled = !validBuilding(d);
}
function buildGuide() {
  const d = draftBuilding(), name = KIND_NAME[build.kind];
  if (build.kind === 'tree') return build.pts.length ? `${name} 자리 찍음. 높이와 반지름을 맞추고 [이 모양 저장]` : `조준점(+)을 ${name} 줄기 자리에 맞추고 톡`;
  if (build.pts.length < 3) return `조준점(+)을 ${name} 바닥 모서리에 맞추고 톡. ${build.pts.length}/3`;
  return validBuilding(d) ? `${name} 모양(분홍)이 실제와 겹치나요? 높이를 맞추고 [이 모양 저장]` : `${name}: 높이를 확인해 주세요`;
}
function setBuild(on) {
  build.active = on; build.pts = [];
  if (on && recording.active) setRecording(false);
  $('buildBar').hidden = !on;
  $('mainButtons').hidden = on;
  buildingLayer.vis.visible = gate.on && (showBuildings || on);
  showAim();
  refreshBuild();
}
function addBuildPoint() {
  const { o, d } = lastCenterRay;
  const q = rayToRoad(fuser.result, o, d, roadH());
  if (!q) return;
  const p = [+q[0].toFixed(2), +q[1].toFixed(2)];
  if (build.kind === 'tree') build.pts = [p]; else build.pts.push(p);
  refreshBuild();
}
// 조준점이 가리키는 높이: 바닥 가운데 위로 세운 세로줄과 시선이 가장 가까운 곳
function measureBuildHeight(inputId) {
  if (!fuser.ready || !lastCenterRay || !build.pts.length) { flash('먼저 바닥 자리를 찍어 주세요'); return; }
  const d = draftBuilding();
  const c = build.kind === 'tree' || build.pts.length < 3 ? centroid(build.pts) : centroid(footprint(d));
  const { O, D } = rayInRoad(fuser.result, lastCenterRay.o, lastCenterRay.d);
  const z = heightOnVertical(O, D, c[0], c[1]);
  if (z === null || z - roadH() <= 0.2) { flash('높이를 못 쟀어요. 조준점을 꼭대기 끝에 맞추고 옆에서 비스듬히 봐 주세요'); return; }
  $(inputId).value = (z - roadH()).toFixed(1);
  refreshBuild();
  flash(`높이 ${(z - roadH()).toFixed(1)}cm`, 1500);
}
$('btnBuild').onclick = () => { if (!fuser.ready) { flash('먼저 마커로 위치를 맞춰 주세요'); return; } setBuild(true); };
$('buildClose').onclick = () => setBuild(false);
$('buildKinds').onclick = (e) => { const k = e.target.closest('button') && e.target.closest('button').dataset.kind; if (k) { build.kind = k; build.pts = []; refreshBuild(); } };
for (const id of ['buildH', 'buildUnder', 'buildPeak', 'buildR']) $(id).oninput = refreshBuild;
$('buildUndo').onclick = () => { build.pts.pop(); refreshBuild(); };
$('buildMeasureTop').onclick = () => measureBuildHeight('buildH');
$('buildMeasureUnder').onclick = () => measureBuildHeight('buildUnder');
$('buildSave').onclick = () => {
  const d = draftBuilding();
  if (!validBuilding(d)) return;
  cfg.buildings = [...(cfg.buildings || []), d];
  save(); buildingLayer.set(cfg.buildings); build.pts = []; refreshBuild(); showOcclusionButton();
  flash(`${KIND_NAME[d.kind]}을(를) 저장했어요. 모두 ${cfg.buildings.length}개${session && depth.requested ? '. 깊이 가림은 다음 AR 시작부터 꺼져요' : ''}`, 2500);
};
$('buildDelLast').onclick = () => {
  if (!(cfg.buildings || []).length) return;
  cfg.buildings = cfg.buildings.slice(0, -1);
  save(); buildingLayer.set(cfg.buildings); refreshBuild(); showOcclusionButton();
  flash(`마지막 모양을 지웠어요. ${cfg.buildings.length}개 남음`, 2000);
};
$('btnShowBuild').onclick = () => {
  showBuildings = !showBuildings;
  buildingLayer.vis.visible = gate.on && (showBuildings || build.active);
  $('btnShowBuild').classList.toggle('off', !showBuildings);
};
$('btnShowBuild').classList.add('off');

// 시험용
window.__raimAR = {
  setCarS: (v) => { controller.s = v; controller.v = 0; }, // 차를 경로 위 한 자리로 (가림 시험)
  pathLength: () => P.length,
  detections: () => detCount,
  injectFrameError: () => { injectError = true; }, // 시험: 다음 프레임에서 오류
  carFlow: () => carFlow,
  brag: () => brag && { id: brag.id, sending: brag.sending },
  visit: () => visit.v && { sid: visit.v.sid, ev: visit.v.ev.map((e) => e[0]), n: { ...visit.v.n }, pose: visit.v.pose.length }, // 시험: 연구용 관람 기록
  setShowOK: (v) => { showOK = v; },
  buildings: () => ({ count: buildingLayer.count, cfg: cfg.buildings, draft: draftBuilding(), active: build.active, visVisible: buildingLayer.vis.visible,
    boxes: buildingLayer.occ.children.map((m) => { m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox; return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((v) => +v.toFixed(2)); }) }),
  addBuildPointAt: (x, y) => { build.pts.push([x, y]); refreshBuild(); }, // 시험: 조준 없이 바닥 점
  measureFromRay: (o, d, id) => { lastCenterRay = { o, d }; measureBuildHeight(id); },
  tapRay: (o, d) => { lastCenterRay = { o, d }; onSelect(); }, // 시험: 조준점이 이 시선(세계)을 가리킬 때 화면 탭
  carVehicle: () => (carObj && carObj.userData.vehicle) || null,
  peek: () => ({ open: carObj.userData.open, dist: lastPeekDist, ...peekRange() }),
  setPeekRange: (near, far) => { cfg.car.peekNear = near; cfg.car.peekFar = far; }, // 시험: 지붕 열리는 거리(m), 저장 안 함
  carMaterials: () => { const a = []; carObj.traverse((o) => { if (o.isMesh) a.push(o.material.type); }); return a; },
  get state() {
    return { roadMarkers: cfg.roadMarkers, path: cfg.path, ready: fuser.ready, count: fuser.count, align: fuser.result, anchors: anchors.stats(), mapCheck: Object.fromEntries([...mapCheck.offsets(mapById)].map(([id, o]) => [id, { ...o, grade: gradeOf(id) }])), markerHint: fuser.ready && markerHint(performance.now()), sinceSight: drift.sinceSight(), s: controller.s, v: controller.v,
      carState: controller.state, gap: controller.gap, barricade, barricadeSeenNow, recPts: recording.pts, snapped: recording.snapped, lastSnap, scan: scanCoverage(),
      mapping: mapping.active ? mapping.mapper.status() : null,
      lastMapResult, roadHeight: roadH(),
      detectMode: detectClient.mode, detMs, perf: perf.last, lite: LITE, frameErrors, depthRequested: depth.requested, antialias: !LITE, fbScale: FB_SCALE, hitTest: !!hitSource, camPixels: reader ? reader.w * reader.h : 0, admin: gate.on, occlusion: cfg.occlusion.enabled !== false, occlusionStatus: occlusion.status, recFlags: recording.pts.map((p) => tapState.get(p) || null), snapWeak: recording.snapWeak, gpu: { ...renderer.info.memory } };
  },
};
