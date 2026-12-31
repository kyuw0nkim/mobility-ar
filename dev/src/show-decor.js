// 퍼레이드 날씨·장식 (관리자 ⚙에서 켜고 끔): 눈 · 비 · 크리스마스 · 새해
//  - 쌓인 눈·젖은 길과 물웅덩이·트리와 화환은 Blender로 미리 렌더한 투명 겹 그림 (tools/blender/decor_bg.py)
//    parade/decor-<장식>-<bg|fg>-<때>.webp 를 배경 그림 바로 위(bg)·앞 나무 위(fg)에 얹고, 시간대 무게에 맞춰 같이 바꿔 낀다
//  - 날리는 눈·빗줄기·빗방울 튀김은 맨 앞 2D 캔버스(#wx), 비 올 때는 화면을 흐리고 어둡게
//  - 크리스마스: 트리·전구 줄 전구가 반짝이고(밤에 더 밝게), 루돌프(parade/reindeer.glb, tools/blender/reindeer.py)가
//    차들 사이에 끼어 길을 따라 걷는다
//  - 새해(2027 정미년 양띠): 과학관 옆 복주머니·금화(겹 그림), 루돌프 대신 양(parade/sheep.glb, tools/blender/sheep.py)이 걷는다
//  - 고른 것은 이 모니터(브라우저)에 저장돼 새로 고침해도 유지. 주소 ?decor=snow,xmas 로도 켤 수 있음 (?decor=none 끄기)
//  - 눈과 비는 함께 켜지지 않음 (하나를 켜면 다른 것은 꺼짐). 크리스마스와 새해도 하나만 (같은 자리에 트리와 복주머니가 겹치지 않게). 눈·비와는 같이 켤 수 있음
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NAMES, DIR, css, setLayerOpacity, blobShadow } from './show-backdrop.js';

export const DECORS = [
  { id: 'snow', label: '눈', icon: '❄️' },
  { id: 'rain', label: '비', icon: '🌧️' },
  { id: 'xmas', label: '크리스마스', icon: '🎄' },
  { id: 'newyear', label: '새해', icon: '🐑' },
];
const LAYERS = { snow: ['bg', 'fg'], rain: ['bg'], xmas: ['bg'], newyear: ['bg'] };
// 함께 켜지지 않는 짝 (하나를 켜면 다른 것은 꺼짐)
const EXCLUSIVE = [['snow', 'rain'], ['xmas', 'newyear']];
// 차들 사이를 걷는 동물: 장식마다 하나. 관절 이름(body·neck·tail·leg*·knee*)이 같아 걷기 움직임을 같이 씀
const KEY = 'raim-show-decor';
const FADE_S = 2.2; // 켜고 끌 때 서서히
const WALKERS = { xmas: { file: 'reindeer.glb', size: 1.5 }, newyear: { file: 'sheep.glb', size: 1.6, nightGain: 2.5 } }; // nightGain: 밤에 흰 양이 검은 양처럼 보이지 않게 색을 밝힘

function loadState(params) {
  const q = params.get('decor');
  if (q != null) return new Set(q.split(',').filter((d) => LAYERS[d]));
  try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]').filter((d) => LAYERS[d])); } catch (e) { return new Set(); }
}

export function makeDecor({ scene, backdrop, params, addWalker, removeWalker }) {
  const $ = (id) => document.getElementById(id);
  const on = loadState(params);
  for (const [a, b] of EXCLUSIVE) if (on.has(a) && on.has(b)) on.delete(a === 'snow' ? b : a); // 예전 저장값: 눈·새해를 남김
  const level = Object.fromEntries(DECORS.map((d) => [d.id, on.has(d.id) ? 1 : 0])); // 0~1 서서히
  const listeners = [];

  // ---------- 겹 그림 ----------
  const imgs = {}; // imgs[decor][layer][때 번호]
  for (const [d, layers] of Object.entries(LAYERS)) {
    imgs[d] = {};
    for (const l of layers) imgs[d][l] = NAMES.map((n) => backdrop.addImage(l, `${DIR}decor-${d}-${l}-${n}.webp`));
  }
  // 차례: 젖은 길 → 눈 → 크리스마스 (같은 겹 안에서 뒤에 붙은 것이 위)
  for (const d of ['snow', 'xmas', 'newyear']) for (const l of LAYERS[d]) for (const im of imgs[d][l]) im.parentNode.appendChild(im);

  // ---------- 날씨 캔버스 (날리는 눈·빗줄기) ----------
  const wx = $('wx'), g = wx.getContext('2d');
  let W = 0, H = 0;
  const flakes = [], drops = [], splashes = [];
  let wxDirty = true;
  function resize() {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    wx.width = Math.round(W * dpr); wx.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    flakes.length = 0; drops.length = 0;
    const area = (W * H) / (1600 * 900);
    for (let i = 0; i < 320 * area; i++) {
      const z = Math.random(); // 0 멀리 ~ 1 가까이
      flakes.push({ x: Math.random() * W, y: Math.random() * H, z, r: 1 + z * z * 4.2, vy: 22 + z * 70, ph: Math.random() * 6.28, sw: 8 + z * 26 });
    }
    for (let i = 0; i < 420 * area; i++) {
      const z = Math.random();
      drops.push({ x: Math.random() * W, y: Math.random() * H, z, len: 10 + z * 26, vy: 700 + z * 700 });
    }
  }
  function drawWeather(dt, t) {
    const sA = level.snow, rA = level.rain;
    // 눈·비가 다 꺼져 있으면 날씨 캔버스를 한 번 지우고 숨긴 뒤 더 그리지 않음
    const live = sA > 0.01 || rA > 0.01;
    css(wx, 'display', live ? '' : 'none');
    if (!live) { splashes.length = 0; if (wxDirty) { g.clearRect(0, 0, W, H); wxDirty = false; } return; }
    wxDirty = true;
    g.clearRect(0, 0, W, H);
    if (sA > 0.01) {
      g.fillStyle = '#fff';
      for (const f of flakes) {
        f.y += f.vy * dt; f.x += Math.sin(t * 0.8 + f.ph) * f.sw * dt + 10 * dt;
        if (f.y > H + 8) { f.y = -8; f.x = Math.random() * W; }
        if (f.x > W + 8) f.x = -8;
        g.globalAlpha = sA * (0.45 + 0.5 * f.z);
        g.beginPath(); g.arc(f.x, f.y, f.r, 0, 6.283); g.fill();
      }
    }
    if (rA > 0.01) {
      g.strokeStyle = '#dfe9f3'; g.lineCap = 'round';
      const sx = -0.18; // 바람에 조금 기울어짐
      for (const d of drops) {
        d.y += d.vy * dt; d.x += d.vy * sx * dt;
        if (d.y > H + 30) {
          // 화면 아래쪽(길·잔디)에 닿은 것 일부는 튀김
          if (d.z > 0.5 && splashes.length < 90) splashes.push({ x: d.x, y: H * (0.6 + 0.4 * Math.random()), t: 0, r: 3 + d.z * 6 });
          d.y = -30 - Math.random() * 60; d.x = Math.random() * (W + 200);
        }
        g.globalAlpha = rA * (0.18 + 0.32 * d.z);
        g.lineWidth = 0.8 + d.z * 1.3;
        g.beginPath(); g.moveTo(d.x, d.y); g.lineTo(d.x - d.len * sx, d.y - d.len); g.stroke();
      }
      g.lineWidth = 1.2;
      for (let i = splashes.length - 1; i >= 0; i--) {
        const s = splashes[i]; s.t += dt;
        if (s.t > 0.45) { splashes.splice(i, 1); continue; }
        const k = s.t / 0.45;
        g.globalAlpha = rA * 0.5 * (1 - k);
        g.beginPath(); g.ellipse(s.x, s.y, s.r * (0.4 + k), s.r * 0.3 * (0.4 + k), 0, 0, 6.283); g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  // ---------- 크리스마스 전구 (반짝임) ----------
  let bulbs = null;
  const bulbMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { t: { value: 0 }, k: { value: 0 }, px: { value: 1 } },
    vertexShader: `attribute vec3 col; attribute float ph; uniform float t; uniform float k; uniform float px; varying vec3 vC; varying float vA;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float tw = 0.55 + 0.45 * sin(t * (1.6 + fract(ph * 7.3) * 2.2) + ph * 6.283);
        vA = k * tw; vC = col; gl_PointSize = px * (5.0 + 9.0 * tw) * 90.0 / -mv.z; }`,
    fragmentShader: `varying vec3 vC; varying float vA;
      void main() { vec2 d = gl_PointCoord - 0.5; float r = length(d) * 2.0; float a = smoothstep(1.0, 0.0, r); a *= a;
        gl_FragColor = vec4(vC * (0.6 + 0.8 * smoothstep(0.35, 0.0, r)), a * vA); }`,
  });
  fetch(`${DIR}decor.json`).then((r) => r.json()).then((j) => {
    const n = j.bulbs.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), ph = new Float32Array(n);
    const c = new THREE.Color();
    j.bulbs.forEach(([x, y, z, ci], i) => {
      pos.set([x, y - 0.3, z], i * 3);
      c.set(ci < 0 ? '#fff1b0' : j.cols[ci]); col.set([c.r, c.g, c.b], i * 3);
      ph[i] = Math.random();
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('col', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('ph', new THREE.BufferAttribute(ph, 1));
    bulbs = new THREE.Points(geo, bulbMat);
    bulbs.renderOrder = 1; bulbs.frustumCulled = false;
    scene.add(bulbs);
  }).catch(() => {});

  // ---------- 걷는 동물 (크리스마스: 루돌프, 새해: 양) ----------
  const srcs = {}, walking = {}; // walking[장식] = {obj, J, phase, entry}
  function loadWalker(id) {
    if (!srcs[id]) srcs[id] = new Promise((res) => new GLTFLoader().load(`${DIR}${WALKERS[id].file}`, (g2) => res(g2.scene), undefined, () => res(null)));
    return srcs[id];
  }
  async function walkerOn(id, initial) {
    const src = await loadWalker(id);
    if (!src || walking[id] || !on.has(id)) return;
    const m = src.clone(true);
    m.rotation.x = Math.PI / 2; // glTF(y 위) → 장면(z 위). 얼굴 +x = 가는 쪽
    // 바닥 그림자: 몸통 크기에 맞춘 타원 (진하기는 차와 함께 backdrop.apply가 맞춤). 크기는 겹에 넣기 전(모델 단위)에 잼
    const bb = new THREE.Box3().setFromObject(m), sz = bb.getSize(new THREE.Vector3()), mid = bb.getCenter(new THREE.Vector3());
    const size = WALKERS[id].size;
    const obj = new THREE.Group(); obj.add(m); obj.scale.setScalar(size);
    const blob = blobShadow(sz.x * 1.25, sz.y * 1.6);
    blob.position.set(mid.x, mid.y, 0.01 / size);
    obj.add(blob);
    const J = {};
    for (const n of ['body', 'neck', 'tail', 'legFL', 'legFR', 'legBL', 'legBR', 'kneeFL', 'kneeFR', 'kneeBL', 'kneeBR']) J[n] = m.getObjectByName(n);
    for (const n of Object.keys(J)) if (J[n]) J[n].userData.p0 = J[n].position.clone();
    const mats = new Map(); // 재료 → 원래 색
    m.traverse((o) => { if (o.isMesh && !mats.has(o.material)) { o.material.userData.color0 ||= o.material.color.clone(); mats.set(o.material, o.material.userData.color0); } });
    walking[id] = { obj, J, phase: 0, mats, nightGain: WALKERS[id].nightGain || 0, entry: addWalker(obj, { initial }) };
  }
  const leaving = []; // 끈 뒤 화면 밖으로 걸어 나가는 중인 동물 (빠질 때까지 계속 걷게)
  function walkerOff(id) {
    if (!walking[id]) return;
    removeWalker(walking[id].entry); // 화면 밖으로 걸어 나가면 빠짐
    leaving.push(walking[id]);
    delete walking[id];
  }
  function syncWalkers(initial) {
    for (const id of Object.keys(WALKERS)) if (on.has(id)) walkerOn(id, initial); else walkerOff(id);
  }
  function animateWalkers(dt, t) {
    for (let i = leaving.length - 1; i >= 0; i--) {
      if (!leaving[i].obj.parent) leaving.splice(i, 1); // 장면에서 빠졌으면 끝
      else animateOne(leaving[i], dt, t);
    }
    for (const w of Object.values(walking)) animateOne(w, dt, t);
  }
  function animateOne(deer, dt, t) {
    if (deer.nightGain) for (const [mt, c0] of deer.mats) mt.color.copy(c0).multiplyScalar(1 + deer.nightGain * (skyW.night || 0));
    if (!deer.J.body) return;
    const v = deer.entry.v || 0; // 차 고리 위 속도 (단위/초)
    const walk = Math.min(1, v / 3);
    deer.phase += dt * (2.2 + v * 0.9);
    const p = deer.phase, J = deer.J, a = 0.5 * walk;
    // Blender y축(좌우) 둘레 = glTF z축 둘레 -θ. 대각선 다리끼리 같이
    // 무릎: 다리를 앞으로 내딛는 동안(발이 앞으로 가는 반 박자) 굽힘. 앞다리는 발이 뒤로, 뒷다리는 발이 앞으로 접힘
    const legs = [['FL', 1, 1], ['BR', 1, -1], ['FR', -1, 1], ['BL', -1, -1]];
    for (const [n, side, knee] of legs) {
      J[`leg${n}`].rotation.z = -side * Math.sin(p) * a;
      const lift = Math.max(0, -side * Math.cos(p)); // 앞으로 내딛는 중
      J[`knee${n}`].rotation.z = -knee * lift * 0.9 * walk;
    }
    J.body.position.y = J.body.userData.p0.y + Math.abs(Math.cos(p)) * 0.12 * walk;
    J.neck.rotation.z = 0.08 * Math.sin(p * 2) * walk + 0.05 * Math.sin(t * 1.3);
    J.tail.rotation.x = 0.35 * Math.sin(t * 9);
  }

  // ---------- 화면 분위기 (비: 흐림, 눈: 조금 흐림) ----------
  function mood() {
    const r = level.rain, s = level.snow;
    const br = 1 - 0.2 * r - 0.03 * s, sat = 1 - 0.3 * r - 0.1 * s;
    const f = `brightness(${br.toFixed(3)}) saturate(${sat.toFixed(3)})`;
    for (const id of ['bg', 'fg', 'view']) css($(id), 'filter', r + s > 0.01 ? f : '');
    const oc = Math.max(0.78 * r, 0.45 * s) * (1 - 0.8 * (skyW.night || 0)); // 밤엔 원래 어두운 하늘 그대로
    css($('overcast'), 'opacity', String(Math.round(oc * 1000) / 1000));
    css($('overcast'), 'display', oc > 0 ? '' : 'none');
    css($('overcast'), 'background', r >= s ? 'linear-gradient(180deg, #6f7b88, #a4adb6 52%, #a4adb6)' : 'linear-gradient(180deg, #b9c6d3, #e3e9ef 52%, #e3e9ef)');
    css($('clouds'), 'filter', r + s > 0.01 ? `grayscale(${Math.max(r, s * 0.6).toFixed(2)}) brightness(${(1 - 0.25 * r).toFixed(2)})` : '');
  }

  // ---------- 매 프레임 ----------
  let skyW = { day: 1 }, t = 0;
  function update(dt, w) {
    if (w) skyW = w;
    t += dt;
    for (const d of DECORS) {
      const target = on.has(d.id) ? 1 : 0;
      level[d.id] += Math.max(-dt / FADE_S, Math.min(dt / FADE_S, target - level[d.id]));
    }
    for (const [d, layers] of Object.entries(imgs)) for (const ims of Object.values(layers)) NAMES.forEach((n, i) => {
      const a = level[d] * (skyW[n] || 0), im = ims[i];
      if (a > 0 && !im.src) im.src = im.dataset.src;
      setLayerOpacity(im, a);
    });
    bulbMat.uniforms.t.value = t;
    bulbMat.uniforms.k.value = level.xmas * (0.55 + 1.1 * (skyW.night || 0) + 0.5 * (skyW.sunset || 0));
    bulbMat.uniforms.px.value = Math.min(1.5, window.devicePixelRatio || 1) * window.innerHeight / 900;
    if (bulbs) bulbs.visible = level.xmas > 0.01;
    drawWeather(dt, t);
    animateWalkers(dt, t);
    mood();
  }

  function set(id, value) {
    if (value) { on.add(id); for (const pair of EXCLUSIVE) if (pair.includes(id)) for (const o of pair) if (o !== id) on.delete(o); } else on.delete(id);
    try { localStorage.setItem(KEY, JSON.stringify([...on])); } catch (e) { /* 저장 못 해도 지금 화면엔 적용 */ }
    syncWalkers(false);
    for (const fn of listeners) fn();
  }

  window.addEventListener('resize', resize);
  resize();
  syncWalkers(true);
  // 흐리면 햇빛(그림자)이 옅게: show.js가 backdrop.apply 바로 뒤에 곱함
  const sunFactor = () => 1 - 0.7 * level.rain - 0.3 * level.snow;
  return { update, set, sunFactor, isOn: (id) => on.has(id), onChange: (fn) => listeners.push(fn), state: () => ({ on: [...on], level: { ...level }, deer: !!walking.xmas, sheep: !!walking.newyear }) };
}
