// 퍼레이드 배경: Blender로 미리 렌더한 그림(tools/blender/parade_bg.py) 위에서 three.js 차가 달린다.
//  - 겹 순서: CSS 하늘(시간대 색) → 해·별 → 구름 → bg 그림(하늘만 투명) → three.js 차 → fg 그림(화면 앞 나무·덤불: 차가 그 뒤로 지나감)
//  - 그림은 2.4:1로 넓게 렌더돼 있고 세로 화각이 30°. 화면 비율에 맞춰 양옆을 잘라 쓰고, 카메라를 Blender와 똑같이 맞춘다
//  - 아침·낮·노을·밤 네 장을 시간에 맞춰 천천히 바꿔 낀다. 차에 비치는 빛(해 방향·색, 하늘빛, 그림자 진하기, 밤 가로등)도 같이 바뀐다
// 시간 흐름 (?sky=):  cycle(기본: 몇 분마다 아침→낮→노을→밤 한 바퀴, ?cycle=분) | real(지금 시각) | morning·day·sunset·night(고정)
import * as THREE from 'three';
import P from '../assets-parade/parade.json';

export const NAMES = ['morning', 'day', 'sunset', 'night'];
export const DIR = 'parade/';
export const CAM = P.cam;
const ASPECT = P.w / P.h;
const TAN = Math.tan(THREE.MathUtils.degToRad(P.cam.fov / 2));

// ---------- 시간표: [이름, 길이] 를 이어 붙이고, 각 구간 끝 FADE 동안 다음 것으로 바뀜 ----------
const CYCLE = [['morning', 90], ['day', 240], ['sunset', 90], ['night', 120]]; // 초 (합 9분)
const REAL = [['night', 360], ['morning', 180], ['day', 480], ['sunset', 120], ['night', 300]]; // 분, 0시부터
export function makeClock(mode = 'cycle', cycleMin = 0) {
  if (NAMES.includes(mode)) return () => ({ [mode]: 1 });
  let segs, unit, fade, origin;
  if (mode === 'real') { segs = REAL; unit = 60000; fade = 20; origin = () => { const d = new Date(); return (d - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / unit; }; } else {
    const total = CYCLE.reduce((a, [, n]) => a + n, 0);
    const k = cycleMin > 0 ? (cycleMin * 60) / total : 1;
    segs = CYCLE.map(([n, d]) => [n, d * k]); unit = 1000; fade = 25 * Math.min(1, k * 1.5);
    const t0 = performance.now() - (segs[0][1] - fade - 1) * unit; // 아침이 끝나 낮으로 넘어가기 직전부터 (처음 켜면 곧 낮)
    origin = () => (performance.now() - t0) / unit;
  }
  const period = segs.reduce((a, [, n]) => a + n, 0);
  return () => {
    let t = ((origin() % period) + period) % period;
    for (let i = 0; i < segs.length; i++) {
      const [name, len] = segs[i];
      if (t < len) {
        const next = segs[(i + 1) % segs.length][0];
        const u = Math.max(0, (t - (len - fade)) / fade);
        const s = u * u * (3 - 2 * u);
        const w = { [name]: 1 - s };
        w[next] = (w[next] || 0) + s;
        return w;
      }
      t -= len;
    }
    return { [segs[0][0]]: 1 };
  };
}

// ---------- 차에 비치는 빛 (시간대마다; Blender 해와 같은 방향·색) ----------
const CLOUD = { morning: '#fff3e6', day: '#ffffff', sunset: '#ffd2bf', night: '#56658a' };
const LOOK = { // hemi·sun: three.js 세기, shadow: 그림자 진하기, lamp: 가로등, env: 유리 반사
  morning: { hemi: 1.35, sun: 1.7, shadow: 0.34, lamp: 0, env: 0.4 },
  day: { hemi: 1.5, sun: 1.9, shadow: 0.36, lamp: 0, env: 0.4 },
  sunset: { hemi: 1.1, sun: 1.6, shadow: 0.3, lamp: 0.35, env: 0.3 },
  night: { hemi: 0.24, sun: 0.16, shadow: 0.12, lamp: 1, env: 0.08 },
};
const white = new THREE.Color(1, 1, 1);
const LIGHT = Object.fromEntries(NAMES.map((n) => {
  const t = P.times[n];
  return [n, {
    dir: new THREE.Vector3(...t.sun).normalize(), // 빛이 나아가는 방향
    sunCol: new THREE.Color(...t.sunCol),
    sky: new THREE.Color(t.sky[1]).lerp(white, 0.55),
    gnd: new THREE.Color(t.gnd),
    ...LOOK[n],
  }];
}));
// 스타일은 바뀐 때만 씀 (매번 같은 값을 써도 브라우저가 다시 계산하는 일이 생김)
const written = new WeakMap();
export function css(el, k, v) {
  let m = written.get(el);
  if (!m) written.set(el, (m = {}));
  if (m[k] !== v) { m[k] = v; el.style[k] = v; }
}
// 안 보이는 겹 그림은 아예 빼 둠 (큰 그림이 겹마다 합성되지 않게)
export function setLayerOpacity(im, a) {
  css(im, 'opacity', String(Math.round(a * 1000) / 1000));
  css(im, 'display', a > 0 ? '' : 'none');
}
// 둥글고 가장자리가 옅어지는 바닥 그림자 (sx×sy, 가운데가 가장 진함). 루돌프·캐릭터처럼 차가 아닌 것 밑에 깖
let blobTex = null;
export function blobShadow(sx, sy) {
  if (!blobTex) {
    const n = 64, cv = document.createElement('canvas'); cv.width = cv.height = n;
    const c = cv.getContext('2d'), gr = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(0.45, 'rgba(0,0,0,.4)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = gr; c.fillRect(0, 0, n, n);
    blobTex = new THREE.CanvasTexture(cv);
  }
  const mat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0x0b1220, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), mat);
  m.renderOrder = -1;
  m.name = 'groundShadow';
  return m;
}
export const LAMP_X = [-140, -112, -84, -56, -28, 0, 28, 56, 84, 112, 140];
// 차를 비추는 가로등 불빛은 화면 안 3개만 (불빛 하나마다 차 표면 모든 점에서 빛 계산을 더 하므로 저사양 기기에서 무거움).
// 16:9 화면에서 보이는 가로등이 이 셋이고, 화면 밖 가로등 빛은 배경 그림에만 있음
export const LIT_LAMP_X = [-28, 0, 28];

export function makeBackdrop({ scene, renderer, camera }) {
  const $ = (id) => document.getElementById(id);
  const layer = (id) => NAMES.map((n) => {
    const im = new Image(); im.decoding = 'async'; im.alt = ''; im.dataset.src = `${DIR}${id}-${n}.webp`; im.style.opacity = '0'; // 그 시간대가 처음 보일 때 받음 (처음엔 지금 하늘 한 장만)
    $(id).appendChild(im); return im;
  });
  const bg = layer('bg'), fg = layer('fg');

  // 빛
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8fb07a, 1.5);
  hemi.up.set(0, 0, 1); hemi.position.set(0, 0, 1);
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.9);
  scene.add(hemi, sun, sun.target);
  const lamps = LIT_LAMP_X.map((x) => { const l = new THREE.PointLight(0xffd9a0, 0, 42, 2); l.position.set(x, 9.3, 6.2); scene.add(l); return l; });
  // 그림자: 해를 따라 그리는 진짜 그림자(모든 차를 한 번 더 그려야 해서 저사양 기기에서 무거움) 대신
  // 차·루돌프·캐릭터 밑에 깐 부드러운 바닥 그림자(이름 groundShadow). 진하기는 시간대에 따라 (낮 1, 밤 옅게)
  const state = { shadow: 1 };

  // 별·해 (CSS 하늘 위, bg 그림 뒤)
  const stars = $('stars'), sunDisc = $('sunDisc');
  function drawStars() {
    const cv = stars, w = cv.width = innerWidth, h = cv.height = Math.round(innerHeight * 0.6);
    const c = cv.getContext('2d'); c.clearRect(0, 0, w, h);
    let s = 3; const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    for (let i = 0; i < 220; i++) { c.globalAlpha = 0.4 + r() * 0.5; c.fillStyle = '#fff'; c.fillRect(r() * w, r() * h, r() < 0.8 ? 1.5 : 2.5, r() < 0.8 ? 1.5 : 2.5); }
    c.globalAlpha = 1; c.fillStyle = '#faf5e1'; c.beginPath(); c.arc(w * 0.78, h * 0.14, Math.max(12, h * 0.045), 0, 7); c.fill();
  }

  let box = { left: 0, top: 0, width: 1, height: 1 };
  // 배경 그림과 같은 자리·크기로 겹치는 그림 (날씨·장식 겹: show-decor.js). src는 처음 보일 때 넣음
  const extra = [];
  function fit(im) { Object.assign(im.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }); }
  function addImage(layerId, src) {
    const im = new Image(); im.decoding = 'async'; im.alt = ''; im.dataset.src = src; im.style.opacity = '0';
    $(layerId).appendChild(im); extra.push(im); fit(im);
    return im;
  }
  // 화면 크기에 맞춰 그림 자리·카메라 화각 (그림 가운데 = 화면 가운데, 세로를 꽉 채우고 넘치는 양옆은 잘림)
  function resize(w, h) {
    const scale = Math.max(1, (w / h) / ASPECT); // 화면이 그림보다 더 넓으면 키워서 위아래를 자름
    const height = h * scale, width = height * ASPECT;
    box = { left: (w - width) / 2, top: (h - height) / 2, width, height };
    for (const im of [...bg, ...fg, ...extra]) fit(im);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(TAN / scale));
    camera.updateProjectionMatrix();
    // 노을 해: 빛이 왼쪽에서 오므로 왼쪽 산 사이로 반쯤 걸치게 (그림 좌표 x 27%, y 20%)
    const r = box.height * 0.035;
    Object.assign(sunDisc.style, { left: `${box.left + box.width * 0.268 - r}px`, top: `${box.top + box.height * 0.2 - r}px`, width: `${2 * r}px`, height: `${2 * r}px` });
    drawStars();
  }

  const tmp = { dir: new THREE.Vector3(), sunCol: new THREE.Color(), sky: new THREE.Color(), gnd: new THREE.Color() };
  const hex = (h) => new THREE.Color(h);
  // w: {이름: 무게} (합 1)
  function apply(w, cars) {
    for (const [i, n] of NAMES.entries()) { if (w[n] > 0) for (const im of [bg[i], fg[i]]) if (!im.src) im.src = im.dataset.src; for (const im of [bg[i], fg[i]]) setLayerOpacity(im, w[n] || 0); }
    tmp.dir.set(0, 0, 0); tmp.sunCol.setRGB(0, 0, 0); tmp.sky.setRGB(0, 0, 0); tmp.gnd.setRGB(0, 0, 0);
    let hemiI = 0, sunI = 0, sh = 0, lamp = 0, env = 0;
    const cloud = new THREE.Color(0, 0, 0);
    const skyStops = [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)];
    for (const [n, a] of Object.entries(w)) {
      if (!a) continue;
      const L = LIGHT[n];
      tmp.dir.addScaledVector(L.dir, a);
      tmp.sunCol.add(L.sunCol.clone().multiplyScalar(a)); tmp.sky.add(L.sky.clone().multiplyScalar(a)); tmp.gnd.add(L.gnd.clone().multiplyScalar(a));
      hemiI += L.hemi * a; sunI += L.sun * a; sh += L.shadow * a; lamp += L.lamp * a; env += L.env * a;
      cloud.add(hex(CLOUD[n]).multiplyScalar(a));
      P.times[n].sky.forEach((c, k) => skyStops[k].add(hex(c).multiplyScalar(a)));
    }
    tmp.dir.normalize();
    sun.position.copy(tmp.dir).multiplyScalar(-200); sun.target.position.set(0, 0, 0);
    sun.color.copy(tmp.sunCol); sun.intensity = sunI;
    hemi.color.copy(tmp.sky); hemi.groundColor.copy(tmp.gnd); hemi.intensity = hemiI;
    state.shadow = sh / LOOK.day.shadow;
    for (const l of lamps) l.intensity = lamp * 20;
    for (const c of cars) c.obj.traverse((o) => {
      if (o.name === 'groundShadow') { o.material.opacity = state.shadow; return; }
      if (o.material) for (const m of [].concat(o.material)) if (m.envMap) m.envMapIntensity = env;
    });
    // CSS 하늘: 그림의 지평선(그림 높이 52%)에 맞춰
    const st = skyStops.map((c) => `#${c.getHexString()}`);
    const y0 = box.top, hz = box.top + box.height * 0.52;
    css(document.getElementById('sky'), 'background', `linear-gradient(180deg, ${st[0]} ${y0}px, ${st[1]} ${y0 + (hz - y0) * 0.55}px, ${st[2]} ${hz}px, ${st[2]} 100%)`);
    css(stars, 'opacity', String(w.night || 0));
    css(stars, 'display', w.night > 0 ? '' : 'none');
    css(sunDisc, 'opacity', String(w.sunset || 0));
    css(sunDisc, 'display', w.sunset > 0 ? '' : 'none');
    const clouds = document.getElementById('clouds'), cc = `#${cloud.getHexString()}`;
    if (clouds.dataset.c !== cc) { clouds.dataset.c = cc; clouds.style.setProperty('--cloud', cc); }
    css(clouds, 'opacity', String(1 - 0.85 * (w.night || 0)));
    document.body.classList.toggle('night', (w.night || 0) > 0.5);
  }
  return { resize, apply, addImage, sun, hemi, shadowLevel: () => state.shadow };
}
