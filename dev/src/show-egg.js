// 퍼레이드 숨은 기능: 오른쪽 아파트를 3번 터치하면 과학관 선생님 캐릭터가 걸어 나와 손을 흔들고
// '만든 사람들을 만나보세요!' 말풍선 → 크레딧이 아래에서 위로 올라감 → 끝나면(또는 화면을 터치하면) 손 흔들며 돌아감
//  - 캐릭터: parade/staff.glb (tools/blender/staff.py, 캐릭터 시트를 보고 만든 점토 인형 느낌 모델 + 뼈대).
//    동작은 모델 안에 든 애니메이션(idle·walk·wave)을 섞어서 틀어 줌 (걷다가 서서 손 흔들기 등은 0.4초쯤 부드럽게 넘어감)
//  - 크레딧 글: parade/credits.txt (사이트 맨 위 parade/ 폴더. GitHub에서 이 파일만 고치면 바로 바뀜)
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'; // staff.glb는 meshopt로 줄여 둠
import { postLog } from './research.js';
import { blobShadow } from './show-backdrop.js';

const DIR = 'parade/';
// 오른쪽 아파트들 (parade_bg.py props()와 같은 자리: 가운데 x·y, 폭, 높이; 깊이 10, 옥상 +3)
const APTS = [[70, 150, 16, 30], [92, 172, 16, 34], [118, 196, 16, 28]];
const TAPS = 3, TAP_MS = 1500, PAD = 24;
const WALK_V = 6.5, SIDEWALK_Y = 10.6, SIDEWALK_Z = 0.5, SIZE = 1.9; // 디오라마처럼 크게 (멀리서도 잘 보이게)
const TOP = 4.85; // 캐릭터 키 (똥머리 꼭대기, 모델 단위) → 말풍선은 그 위
const D2R = Math.PI / 180;

// 크레딧 글: '# 큰 제목', '## 소제목', 빈 줄 = 띄우기, '//'로 시작하면 설명(안 보임), 나머지 = 이름 한 줄
export function parseCredits(text) {
  const out = [];
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const s = raw.trim();
    if (s.startsWith('//')) continue;
    if (!s) { // 빈 줄: 띄우기. 여러 줄이면 그만큼 더 (n = 빈 줄 수)
      const last = out[out.length - 1];
      if (last && last.t === 'gap') last.n++; else if (last) out.push({ t: 'gap', n: 1 });
      continue;
    }
    if (s.startsWith('## ')) out.push({ t: 'h', s: s.slice(3).trim() });
    else if (s.startsWith('# ')) out.push({ t: 'title', s: s.slice(2).trim() });
    else out.push({ t: 'name', s });
  }
  while (out.length && out[out.length - 1].t === 'gap') out.pop();
  return out;
}
const FALLBACK = '# 만든 사람들';

export function makeEgg({ scene, camera, canvas, viewHalf, busy, shadowLevel = () => 1 }) {
  const $ = (id) => document.getElementById(id);
  // ---------- 캐릭터 ----------
  const holder = new THREE.Group(); // z 위 좌표로 바꾸는 겹 (glTF는 y가 위)
  holder.visible = false;
  holder.scale.setScalar(SIZE);
  scene.add(holder);
  let mixer = null, acts = null, cur = null, blob = null; // 동작: idle·walk·wave
  // 숨은 기능용이라 급하지 않음: 차·배경을 먼저 받고 조금 뒤에 받음
  setTimeout(() => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(`${DIR}staff.glb`, (g) => {
    const m = g.scene;
    m.rotation.x = Math.PI / 2; // glTF(y 위) → 장면(z 위)
    m.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    // 발밑 바닥 그림자 (둥글게: 걸을 때·돌 때 모두 맞게). 크기는 holder에 붙이기 전(모델 단위)에 잼
    const bb = new THREE.Box3().setFromObject(m), sz = bb.getSize(new THREE.Vector3());
    holder.add(m);
    const r = Math.max(sz.x, sz.y) * 1.3;
    blob = blobShadow(r, r);
    blob.position.z = 0.01 / SIZE;
    holder.add(blob);
    mixer = new THREE.AnimationMixer(m);
    acts = {};
    for (const c of g.animations) { const a = mixer.clipAction(c); a.setEffectiveWeight(0); a.play(); acts[c.name] = a; }
    if (!acts.idle || !acts.walk || !acts.wave) { mixer = null; return; }
    play('idle', 0);
  }, undefined, () => { mixer = null; }), 6000);

  // 동작 바꾸기: fade초 동안 앞 동작에서 넘어감 (팔 올리기·내리기도 이 넘어감으로)
  function play(name, fade = 0.4) {
    if (!acts || cur === name) return;
    const a = acts[name];
    a.reset().setEffectiveTimeScale(1).setEffectiveWeight(1);
    if (cur && fade > 0) a.crossFadeFrom(acts[cur], fade, false);
    else for (const [k, b] of Object.entries(acts)) if (k !== name) b.setEffectiveWeight(0);
    cur = name;
  }

  // ---------- 아파트 터치 자리 (화면 좌표) ----------
  let rect = null;
  const v = new THREE.Vector3();
  function measure() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    camera.updateMatrixWorld();
    for (const [x, y, bw, bh] of APTS) for (const dx of [-0.5, 0.5]) for (const dy of [-5, 5]) for (const z of [0, bh + 3]) {
      v.set(x + dx * bw, y + dy, z).project(camera);
      const sx = (v.x + 1) / 2 * w, sy = (1 - v.y) / 2 * h;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    rect = { x0: x0 - PAD, y0: y0 - PAD, x1: x1 + PAD, y1: y1 + PAD };
  }
  const taps = [];
  canvas.addEventListener('pointerdown', (e) => {
    if (!rect || state !== 'idle') return;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) { taps.length = 0; return; }
    const now = performance.now();
    taps.push(now);
    while (taps.length && now - taps[0] > TAP_MS) taps.shift();
    if (taps.length >= TAPS) { taps.length = 0; start(); }
  });

  // ---------- 순서 ----------
  let state = 'idle', t = 0, x = 0, xT = 0, face = 0, credits = null, rollAnim = null, openedAt = 0;
  const bubble = $('eggBubble'), overlay = $('credits'), roll = $('creditsRoll');
  function start() {
    if (state !== 'idle' || !mixer || busy()) return false;
    postLog({ k: 'show', ev: 'credits' }); // 연구용 기록 (켰을 때만): 숨은 크레딧을 찾음
    xT = viewHalf() * 0.66; x = xT + 22;
    state = 'walkIn'; t = 0;
    holder.visible = true;
    play('walk', 0);
    fetch(`${DIR}credits.txt`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : FALLBACK)).catch(() => FALLBACK).then((s) => { credits = parseCredits(s); });
    return true;
  }
  function showCredits() {
    roll.innerHTML = '';
    const list = credits && credits.length ? credits : parseCredits(FALLBACK);
    for (const [i, it] of list.entries()) {
      const el = document.createElement(it.t === 'title' ? 'h2' : it.t === 'h' ? 'h3' : 'p');
      if (it.t === 'gap') { el.className = 'gap'; el.style.height = `${1.6 * it.n}em`; } else el.textContent = it.s;
      // 첫 제목 말고 뒤에 나오는 큰 제목(맺음말): 조금 작게, 위로 더 띄움. 바로 앞 줄도 큰 제목이면 이어지는 줄(붙여서)
      if (it.t === 'title' && i > 0) el.className = list[i - 1].t === 'title' ? 'end cont' : 'end';
      roll.appendChild(el);
    }
    overlay.hidden = false; openedAt = performance.now();
    requestAnimationFrame(() => overlay.classList.add('on'));
    const H = overlay.clientHeight, h = roll.offsetHeight;
    const ms = Math.max(12000, ((H + h) / 70) * 1000); // 1초에 70px
    rollAnim = roll.animate([{ transform: `translateY(${H}px)` }, { transform: `translateY(${-h}px)` }], { duration: ms, easing: 'linear', fill: 'forwards' });
    rollAnim.onfinish = closeCredits;
  }
  function closeCredits() {
    if (state !== 'credits') return;
    if (rollAnim) { rollAnim.onfinish = null; rollAnim.cancel(); rollAnim = null; }
    overlay.classList.remove('on');
    setTimeout(() => { if (state !== 'credits' && state !== 'bubble') overlay.hidden = true; }, 600);
    state = 'bye'; t = 0;
  }
  overlay.addEventListener('pointerdown', () => { if (performance.now() - openedAt > 1200) closeCredits(); });

  function update(dt) {
    if (state === 'idle') return;
    t += dt;
    if (state === 'walkIn') {
      x -= WALK_V * dt; face = -90; play('walk', 0);
      if (x <= xT) { x = xT; state = 'turn'; t = 0; }
    } else if (state === 'turn') { // 카메라 쪽으로 돌며 손을 듦
      face = -90 + 90 * Math.min(1, t / 0.4); play('wave', 0.5);
      if (t > 0.6) { state = 'bubble'; t = 0; bubble.hidden = false; requestAnimationFrame(() => bubble.classList.add('on')); }
    } else if (state === 'bubble') {
      face = 0;
      if (t > 3.2) { bubble.classList.remove('on'); setTimeout(() => { bubble.hidden = true; }, 300); state = 'credits'; t = 0; showCredits(); }
    } else if (state === 'credits') {
      face = 0; if (acts) acts.wave.setEffectiveTimeScale(0.7); // 크레딧 동안은 조금 천천히 흔듦
    } else if (state === 'bye') {
      face = 0; if (acts) acts.wave.setEffectiveTimeScale(1.15);
      if (t > 1.4) { state = 'walkOut'; t = 0; }
    } else if (state === 'walkOut') { // 손 내리며 돌아서 걸어감
      face = 90 * Math.min(1, t / 0.4);
      if (t > 0.15) play('walk', 0.4);
      if (t > 0.3) x += WALK_V * dt;
      if (x > xT + 26) { state = 'idle'; holder.visible = false; play('idle', 0); return; }
    }
    holder.position.set(x, SIDEWALK_Y, SIDEWALK_Z);
    if (blob) blob.material.opacity = shadowLevel();
    holder.rotation.z = face * D2R;
    if (mixer) mixer.update(dt);
    if (!bubble.hidden) { // 말풍선: 머리 위
      v.set(x, SIDEWALK_Y, SIDEWALK_Z + TOP * SIZE - 1).project(camera);
      bubble.style.left = `${(v.x + 1) / 2 * canvas.clientWidth}px`;
      bubble.style.top = `${(1 - v.y) / 2 * canvas.clientHeight}px`;
    }
  }
  return {
    update, resize: measure, start,
    active: () => state !== 'idle',
    state: () => ({ state, rect, credits: credits ? credits.length : 0, loaded: !!mixer, clip: cur }),
  };
}
