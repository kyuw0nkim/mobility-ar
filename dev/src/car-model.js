// 나만의 차 3D: 도안의 옆모습 실루엣을 차 폭만큼 밀어 낸(압출) 몸체에 색칠한 도안을 입힌다.
//  - 옆면 = ① 겉모습의 오른쪽/왼쪽 그림, 앞·뒤 면 = ② 앞모습/뒷모습, 지붕·보닛 등 윗면 = 옆 그림 가장자리 색(지붕 띠는 고른 지붕 색)
//  - 창문 아래 높이(벨트 선)에서 위·아래를 나눠, 위(뚜껑)는 setOpen(t)로 서서히 사라지고 안쪽 바닥에 ② 실내 그림이 보인다
//  - 바퀴·택시(승용형) 센서는 따로 붙인 3D
// 좌표: x 앞, y 왼쪽, z 위 (scene.js makeCar와 같음). 바퀴 아래가 z = 0, 차 길이 가운데가 x = 0
import * as THREE from 'three';
import { CAR_TEMPLATES, PAPER } from './car-templates.js';
import { ROOF_PATCH, TOP_STRIP, topSplit } from './car-paint.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

// 유리·도장 반사용 주변 환경 (방 모양 조명을 한 번 미리 계산해 둔 텍스처). 렌더러마다 한 번만
const envCache = new WeakMap();
export function carEnvironment(renderer) {
  if (!envCache.has(renderer)) {
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    envCache.set(renderer, env);
  }
  return envCache.get(renderer);
}
// GPU 연결(컨텍스트)이 끊겼다 돌아오면 미리 그려 둔 환경 그림도 사라지므로 다시 만들게 함
export function forgetEnvironment(renderer) { envCache.delete(renderer); }

const uvOf = (X, Y) => [X / PAPER.w, 1 - Y / PAPER.h];

export function canvasTexture(cv) {
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 차 종류·크기가 같으면 모양도 같음 → 한 번만 계산해 두고 베껴 씀 (베낀 것은 차마다 따로 지워도 됨)
const shapeCache = new Map();
function sameShape(key, make) {
  if (!shapeCache.has(key)) {
    if (shapeCache.size > 30) shapeCache.clear(); // 태블릿에서 차 크기를 계속 바꿔도 쌓이지 않게
    shapeCache.set(key, make());
  }
  return shapeCache.get(key);
}

// 도안 종이 ↔ 차 좌표 변환 (차 길이 length)
export function carFrame(vehicle, length) {
  const t = CAR_TEMPLATES[vehicle];
  const R = t.ext.sides[0], Lf = t.ext.sides[1];
  const s = length / (R.bbox[2] - R.bbox[0]);
  const cxR = (R.bbox[0] + R.bbox[2]) / 2, cxL = (Lf.bbox[0] + Lf.bbox[2]) / 2;
  const zTop = (R.ground - R.bbox[1]) * s, zBot = (R.ground - R.bbox[3]) * s;
  const F = t.int.views[0].bbox, B = t.int.views[1].bbox;
  const W = s * ((F[2] - F[0]) / (F[3] - F[1])) * (R.bbox[3] - R.bbox[1]);
  const winBottom = Math.max(...R.window.map((r) => r[3]));
  const zBelt = (R.ground - winBottom) * s;
  const xmin = (R.bbox[0] - cxR) * s, xmax = (R.bbox[2] - cxR) * s;
  const I = t.int.interior, xa = xmin + 0.03 * length, xb = xmax - 0.03 * length;
  return {
    t, R, Lf, s, L: length, W, H: zTop, zTop, zBot, zBelt, xmin, xmax,
    toCar: (X, Y) => [(X - cxR) * s, (R.ground - Y) * s],
    right: (x, z) => uvOf(cxR + x / s, R.ground - z / s),
    left: (x, z) => uvOf(cxL - x / s, Lf.ground - z / s),
    front: (y, z) => uvOf(F[0] + ((y + W / 2) / W) * (F[2] - F[0]), F[1] + ((zTop - z) / (zTop - zBot)) * (F[3] - F[1])),
    back: (y, z) => uvOf(B[0] + ((W / 2 - y) / W) * (B[2] - B[0]), B[1] + ((zTop - z) / (zTop - zBot)) * (B[3] - B[1])),
    interior: (x, y) => uvOf(I[0] + ((x - xa) / (xb - xa)) * (I[2] - I[0]), I[1] + ((W / 2 - y) / W) * (I[3] - I[1])),
    floorX: [xa, xb],
  };
}

// 실루엣을 밀어 낸 몸체 + 면마다 텍스처 좌표 (그룹 0 = ① 겉모습 그림, 1 = ② 앞·뒤 그림)
function bodyGeometry(fr) {
  const { W, s } = fr;
  const pts = fr.R.silhouette.map(([X, Y]) => new THREE.Vector2(...fr.toCar(X, Y)));
  const shape = new THREE.Shape(pts);
  const bs = 0.035 * fr.H, bt = 0.06 * W, depth = W - 2 * bt;
  let g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelOffset: -bs, bevelSegments: 3, curveSegments: 2, steps: 1 });
  if (g.index) g = g.toNonIndexed();
  const P = g.attributes.position, n = P.count;
  // (모양 x, 모양 y, 압출 z) → 차 (x, −z + depth/2, y): 행렬식 +1이라 면 방향(바깥)이 그대로
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = P.getX(i); pos[i * 3 + 1] = depth / 2 - P.getZ(i); pos[i * 3 + 2] = P.getY(i); }
  const uv = new Float32Array(n * 2), faceN = new Float32Array(n * 3);
  const cls = new Uint8Array(n / 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nn = new THREE.Vector3();
  const inset = 2.6 * s; // 윗면·가장자리는 옆 그림의 테두리 선보다 조금 안쪽 색을 씀
  const cxR = (fr.R.bbox[0] + fr.R.bbox[2]) / 2;
  const split = topSplit(fr.R);
  const roofUV = uvOf((ROOF_PATCH[0] + ROOF_PATCH[2]) / 2, (ROOF_PATCH[1] + ROOF_PATCH[3]) / 2);
  for (let f = 0; f < n / 3; f++) {
    a.fromArray(pos, f * 9); b.fromArray(pos, f * 9 + 3); c.fromArray(pos, f * 9 + 6);
    nn.crossVectors(b.clone().sub(a), c.clone().sub(b)).normalize();
    const k = Math.abs(nn.y) >= 0.8 ? (nn.y < 0 ? 0 : 1) : nn.x >= 0.72 ? 2 : nn.x <= -0.72 ? 3 : 4;
    cls[f] = k;
    const cy = (a.y + b.y + c.y) / 3;
    let roofTop = false;
    if (k === 4 && nn.z > 0.45) { // 윗면: 옆 그림에서 그 자리(안쪽으로 조금)가 지붕 띠 안이면 지붕 색
      const hl0 = Math.hypot(nn.x, nn.z) || 1;
      const cx = (a.x + b.x + c.x) / 3 - (1.0 * s * nn.x) / hl0, cz = (a.z + b.z + c.z) / 3 - (1.0 * s * nn.z) / hl0;
      const X = cxR + cx / s, Y = fr.R.ground - cz / s;
      roofTop = fr.R.roof.some((r) => X >= r[0] && X <= r[2] && Y <= r[3] + 0.3);
    }
    const hl = Math.hypot(nn.x, nn.z) || 1;
    for (let v = 0; v < 3; v++) {
      const i = f * 3 + v, x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      let u;
      if (k === 0) u = fr.right(x, z);
      else if (k === 1) u = fr.left(x, z);
      else if (k === 2) u = fr.front(y, z);
      else if (k === 3) u = fr.back(y, z);
      else {
        const xi = x - (inset * nn.x) / hl, zi = z - (inset * nn.z) / hl;
        u = cy < 0 ? fr.right(xi, zi) : fr.left(xi, zi);
        // 차 폭을 가로지르는 윗면: 옆 그림 대신 높이가 같은 고른 색 띠 (늘어난 줄무늬가 안 생기게)
        if (nn.z > 0.2 && Math.abs(nn.y) < 0.6) {
          const [sx0, sx1] = cxR + (a.x + b.x + c.x) / 3 / s > split ? TOP_STRIP.front : TOP_STRIP.rear;
          u = uvOf((sx0 + sx1) / 2, fr.R.ground - zi / s);
        }
        if (roofTop) u = roofUV; // 평평한 지붕 윗면: 지붕 색 (그 자리 옆 그림이 지붕 띠 안이면)
      }
      uv[i * 2] = u[0]; uv[i * 2 + 1] = u[1];
      faceN[i * 3] = nn.x; faceN[i * 3 + 1] = nn.y; faceN[i * 3 + 2] = nn.z;
    }
  }
  // 부드러운 법선: 같은 자리의 면 중 55° 안쪽으로 꺾인 면끼리만 평균 (각진 곳은 그대로)
  const key = (i) => `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`;
  const at = new Map();
  for (let i = 0; i < n; i++) { const k = key(i); if (!at.has(k)) at.set(k, []); at.get(k).push(i); }
  const nor = new Float32Array(n * 3), cosT = Math.cos((55 * Math.PI) / 180);
  for (const list of at.values()) for (const i of list) {
    let x = 0, y = 0, z = 0;
    for (const j of list) {
      const d = faceN[i * 3] * faceN[j * 3] + faceN[i * 3 + 1] * faceN[j * 3 + 1] + faceN[i * 3 + 2] * faceN[j * 3 + 2];
      if (d >= cosT) { x += faceN[j * 3]; y += faceN[j * 3 + 1]; z += faceN[j * 3 + 2]; }
    }
    const l = Math.hypot(x, y, z) || 1;
    nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
  }
  // 재질 그룹으로 정렬: ① 그림(옆·윗면) 먼저, ② 그림(앞·뒤)
  const order = [...cls.keys()].sort((p, q) => (cls[p] === 2 || cls[p] === 3 ? 1 : 0) - (cls[q] === 2 || cls[q] === 3 ? 1 : 0));
  const pos2 = new Float32Array(n * 3), uv2 = new Float32Array(n * 2), nor2 = new Float32Array(n * 3);
  let nExt = 0;
  order.forEach((f, o) => {
    if (!(cls[f] === 2 || cls[f] === 3)) nExt++;
    for (let v = 0; v < 3; v++) {
      const i = f * 3 + v, j = o * 3 + v;
      pos2.set(pos.subarray(i * 3, i * 3 + 3), j * 3); nor2.set(nor.subarray(i * 3, i * 3 + 3), j * 3); uv2.set(uv.subarray(i * 2, i * 2 + 2), j * 2);
    }
  });
  g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos2, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor2, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv2, 2));
  out.addGroup(0, nExt * 3, 0);
  out.addGroup(nExt * 3, (n / 3 - nExt) * 3, 1);
  return out;
}

// 실루엣과 수평선 z / 수직선 x가 만나는 자리들
function silCross(fr, axis, v) {
  const P = fr.R.silhouette.map(([X, Y]) => fr.toCar(X, Y)), out = [];
  const a = axis === 'z' ? 1 : 0, b = 1 - a;
  for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length];
    if ((p[a] - v) * (q[a] - v) > 0 || p[a] === q[a]) continue;
    out.push(p[b] + ((v - p[a]) / (q[a] - p[a])) * (q[b] - p[b]));
  }
  return out;
}
// 내 차 이름 붙이기 (손글씨 그림, 투명 PNG):
//  - 택시(승용형): 앞 보닛(앞유리와 코끝 사이의 큰 면) 위에, 차 앞에서 읽히게
//  - 셔틀형·화물형: 앞면(곧게 선 부분, 벨트 선 아래) 가운데
function nameDecal(fr, nameCanvas, Mat) {
  const tex = canvasTexture(nameCanvas);
  const a = nameCanvas.width / nameCanvas.height, { L, W } = fr;
  const mat = new Mat({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const g = new THREE.BufferGeometry();
  let quad; // 왼아래·오른아래·오른위·왼위 (글씨 기준)
  if (fr.R.sensor) { // 택시: 보닛
    const top = (x) => Math.max(...silCross(fr, 'x', x));
    const xs = []; for (let x = fr.xmax - 0.02 * L; x > 0; x -= 0.005 * L) xs.push(x);
    const xNose = xs.find((x) => top(x) < fr.zBelt) ?? fr.xmax; // 코끝 쪽에서 처음 벨트 아래인 자리
    const xGlass = xs.filter((x) => top(x) < fr.zBelt).at(-1) ?? 0; // 앞유리 아래 끝
    const x1 = xNose - 0.05 * L, x0 = xGlass + 0.03 * L; // 보닛 (앞·뒤 조금 띄움)
    const z1 = top(x1), z0 = top(x0), len = Math.hypot(x1 - x0, z1 - z0);
    let w = 0.78 * W, h = w / a;
    if (h > 0.8 * len) { h = 0.8 * len; w = h * a; }
    const f = (len - h) / 2 / len, gg = (len - (len - h) / 2) / len; // 보닛 가운데에
    const P = (t, y) => { const x = x1 + (x0 - x1) * t, z = z1 + (z0 - z1) * t; return [x, y, z + 0.004 * L]; };
    quad = [P(f, -w / 2), P(f, w / 2), P(gg, w / 2), P(gg, -w / 2)];
  } else { // 앞면
    const fx = (z) => Math.max(...silCross(fr, 'z', z));
    const zs = []; for (let z = fr.zBot + 0.04 * fr.H; z < fr.zBelt; z += 0.01 * fr.H) zs.push(z);
    const xm = Math.max(...zs.map(fx)), flat = zs.filter((z) => fx(z) > xm - 0.012 * L);
    const za = Math.min(...flat), zb = Math.max(...flat), x = xm + 0.004 * L;
    let w = 0.7 * W, h = w / a;
    if (h > 0.8 * (zb - za)) { h = 0.8 * (zb - za); w = h * a; }
    const zc = (za + zb) / 2;
    quad = [[x, -w / 2, zc - h / 2], [x, w / 2, zc - h / 2], [x, w / 2, zc + h / 2], [x, -w / 2, zc + h / 2]];
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(quad.flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 3;
  m.name = 'carName';
  return m;
}

// 실루엣에서 높이 z일 때 가장 뒤(x 최소) 자리 (브레이크등 위치)
function backXAt(fr, z) {
  const P = fr.R.silhouette.map(([X, Y]) => fr.toCar(X, Y));
  let best = Infinity;
  for (let i = 0; i < P.length; i++) {
    const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length];
    if ((z0 - z) * (z1 - z) > 0 || z0 === z1) continue;
    best = Math.min(best, x0 + ((z - z0) / (z1 - z0)) * (x1 - x0));
  }
  return Number.isFinite(best) ? best : fr.xmin;
}

// 몸체를 높이 z에서 자른 테두리 (x·y 점, 반시계 방향). 자른 모양이 볼록해서 가운데 둘레 각도로 줄 세움
function sliceBody(geo, z, L) {
  const P = geo.attributes.position, pts = new Map();
  for (let f = 0; f < P.count; f += 3) for (let e = 0; e < 3; e++) {
    const i = f + e, j = f + ((e + 1) % 3), za = P.getZ(i), zb = P.getZ(j);
    if ((za - z) * (zb - z) >= 0) continue;
    const k = (z - za) / (zb - za), x = P.getX(i) + (P.getX(j) - P.getX(i)) * k, y = P.getY(i) + (P.getY(j) - P.getY(i)) * k;
    pts.set(`${(x / L).toFixed(3)},${(y / L).toFixed(3)}`, [x, y]); // 차 길이에 견줘 같은 점 하나로 (AR은 m, 미리보기는 길이 10)
  }
  const list = [...pts.values()], xs = list.map((p) => p[0]), mx = (Math.min(...xs) + Math.max(...xs)) / 2;
  return list.map(([x, y]) => [x, y, Math.atan2(y, x - mx)]).sort((p, q) => p[2] - q[2]).map(([x, y]) => [x, y]);
}
// 실내 마감 (지붕이 열렸을 때만 보임): 그룹 0 = 벽 위 테두리(윗면 + 안쪽 턱), 그룹 1 = 실내 바닥 그림 밑판(바닥과 벽 사이 틈으로 바퀴가 보이지 않게)
function cabinGeometry(fr, body, zFloor) {
  const { W, H, L } = fr, z = fr.zBelt - 0.002 * H, t = 0.035 * W, drop = 0.05 * H;
  const pos = [], tri = (...v) => { for (const p of v) pos.push(...p); };
  const rim = sliceBody(body, z, L), xs = rim.map((p) => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs), xm = (x0 + x1) / 2;
  // 안쪽 테두리: 길이·폭을 같은 두께만큼 줄임
  const kx = 1 - (2 * t) / (x1 - x0), ky = 1 - (2 * t) / W, inn = rim.map(([x, y]) => [xm + (x - xm) * kx, y * ky]);
  rim.forEach(([ax, ay], i) => {
    const j = (i + 1) % rim.length, [bx, by] = rim[j], [cx, cy] = inn[j], [dx, dy] = inn[i];
    tri([ax, ay, z], [bx, by, z], [cx, cy, z], [ax, ay, z], [cx, cy, z], [dx, dy, z]);
    tri([dx, dy, z], [cx, cy, z], [cx, cy, z - drop], [dx, dy, z], [cx, cy, z - drop], [dx, dy, z - drop]);
  });
  const nRim = pos.length / 3, zb = zFloor - 0.01 * H, base = sliceBody(body, zb, L).map(([x, y]) => [x * 0.985, y * 0.985]); // 바깥 면에 비치지 않게 조금 작게
  base.forEach(([ax, ay], i) => { const [bx, by] = base[(i + 1) % base.length]; tri([0, 0, zb], [ax, ay, zb], [bx, by, zb]); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.addGroup(0, nRim, 0); g.addGroup(nRim, pos.length / 3 - nRim, 1);
  return g;
}

// 바퀴 4개. 타이어는 단면(둥근 모서리 사각형)을 차축(y) 둘레로 돌려 만든 모양이라 옆에서 봐도 각지지 않음
// 바깥쪽이 +y인 바퀴를 만들어 오른쪽(−y) 바퀴는 z축으로 반 바퀴 돌려 씀 (앞뒤 대칭이라 그대로 맞음)
function wheels(fr, Mat, lite, envMap, key) {
  const tireMat = new Mat({ color: 0x24262a, ...(lite ? {} : { roughness: 0.85, metalness: 0 }) });
  const rimMat = new Mat({ color: 0xd3d8de, ...(lite ? {} : { roughness: 0.35, metalness: 0.6, envMap, envMapIntensity: envMap ? 0.8 : 0 }) });
  const boltMat = new Mat({ color: 0x7d848c, ...(lite ? {} : { roughness: 0.4, metalness: 0.5 }) });
  const geos = sameShape(`wheels ${key} ${lite}`, () => wheelGeometries(fr, lite));
  const out = [];
  for (const [k, mat] of [['tire', tireMat], ['rim', rimMat], ['bolt', boltMat]]) {
    if (!geos[k]) continue;
    const m = new THREE.Mesh(geos[k].clone(), mat);
    m.name = 'wheel';
    out.push(m);
  }
  return out;
}
function wheelGeometries(fr, lite) {
  const { W } = fr, tw = 0.2 * W, h = tw / 2;
  const seg = lite ? 20 : 32;
  // 바퀴 4개의 조각(타이어·휠·캡·볼트)을 재질별로 한 덩어리씩 합침: 차 한 대에 그리기 3번 (따로면 바퀴마다 8번)
  const parts = { tire: [], rim: [], bolt: [] };
  const cache = new Map(); // 앞뒤 바퀴 크기가 같으면 모양을 같이 씀
  const m4 = new THREE.Matrix4(), flip = new THREE.Matrix4().makeRotationZ(Math.PI);
  for (const tire of fr.R.tires) {
    const [x, z] = fr.toCar(tire.cx, tire.cy), r = tire.r * fr.s;
    const key = r.toFixed(5);
    if (!cache.has(key)) {
      const rr = 0.62 * r, c = Math.min(0.42 * h, 0.22 * r); // 휠 반지름, 타이어 모서리 둥글기
      // 단면 (반지름, 축 방향): 안쪽 옆면 → 트레드 → 바깥 옆면 (시계 반대 방향이라 면이 바깥을 봄)
      const prof = [new THREE.Vector2(rr, -h)];
      const arc = (cx, cy, a0, a1) => { for (let i = 0; i <= 5; i++) { const a = a0 + ((a1 - a0) * i) / 5; prof.push(new THREE.Vector2(cx + c * Math.cos(a), cy + c * Math.sin(a))); } };
      arc(r - c, -h + c, -Math.PI / 2, 0);
      arc(r - c, h - c, 0, Math.PI / 2);
      prof.push(new THREE.Vector2(rr * 1.04, h - 0.02 * tw), new THREE.Vector2(rr, h - 0.1 * tw)); // 휠 둘레 턱
      const tireG = new THREE.LatheGeometry(prof, seg);
      const rimFace = h - 0.16 * tw; // 휠 면은 타이어 옆면보다 안쪽
      const rimG = new THREE.CylinderGeometry(rr, rr, rimFace + h, seg);
      rimG.translate(0, (rimFace - h) / 2, 0);
      const capG = new THREE.CylinderGeometry(0.28 * rr, 0.32 * rr, 0.1 * tw, 16);
      capG.translate(0, rimFace + 0.05 * tw, 0);
      const bolts = [];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2, b = new THREE.CylinderGeometry(0.07 * rr, 0.07 * rr, 0.08 * tw, 8);
        b.translate(0.55 * rr * Math.cos(a), rimFace + 0.04 * tw, 0.55 * rr * Math.sin(a));
        bolts.push(b);
      }
      cache.set(key, { tire: [tireG], rim: [rimG, capG], bolt: bolts });
    }
    const gm = cache.get(key);
    for (const sy of [-1, 1]) {
      m4.makeTranslation(x, sy * (W / 2 - tw * 0.3), z);
      if (sy < 0) m4.multiply(flip);
      for (const k of Object.keys(parts)) for (const pg of gm[k]) parts[k].push(pg.clone().applyMatrix4(m4));
    }
  }
  for (const v of cache.values()) for (const k of Object.keys(parts)) for (const pg of v[k]) pg.dispose();
  const out = {};
  for (const k of Object.keys(parts)) {
    if (!parts[k].length) continue;
    out[k] = mergeGeometries(parts[k]);
    for (const pg of parts[k]) pg.dispose();
  }
  return out;
}

// 차 밑 부드러운 그림자: 차 바닥 모양(둥근 사각형)에서 멀어질수록 옅어지고, 바퀴가 닿는 자리는 조금 더 진함
function groundShadowMesh(fr, key) {
  const { L, W } = fr, pad = 0.2 * L;
  const sx = L + 2 * pad, sy = W + 2 * pad, xc = (fr.xmin + fr.xmax) / 2;
  const tex = new THREE.CanvasTexture(sameShape(`shadow ${key}`, () => shadowCanvas(fr, sx, sy, xc)));
  const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0x0b1220, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), mat);
  m.position.set(xc, 0, 0.002 * L);
  m.renderOrder = -1;
  m.name = 'groundShadow';
  return m;
}
function shadowCanvas(fr, sx, sy, xc) {
  const { L, W } = fr;
  const cw = 128, ch = Math.max(16, Math.round((cw * sy) / sx));
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(cw, ch);
  const hx = 0.5 * (fr.xmax - fr.xmin) * 1.02, hy = 0.5 * W * 1.1, rc = 0.3 * W;
  const soft = 0.12 * L;
  const tires = fr.R.tires.map((t) => fr.toCar(t.cx, t.cy)[0]);
  const tw = 0.2 * W, wy = W / 2 - tw * 0.3;
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const x = xc - sx / 2 + ((i + 0.5) / cw) * sx, y = sy / 2 - ((j + 0.5) / ch) * sy;
    // 둥근 사각형까지 거리 (안쪽은 음수)
    const qx = Math.abs(x - xc) - (hx - rc), qy = Math.abs(y) - (hy - rc);
    const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rc;
    const t = Math.min(1, Math.max(0, 0.5 - d / (2 * soft)));
    let a = 0.6 * t * t * (3 - 2 * t);
    for (const tx of tires) for (const ty of [-wy, wy]) { // 바퀴 닿는 자리
      const e = Math.hypot((x - tx) / (0.14 * L), (y - ty) / (0.6 * tw));
      a += 0.35 * Math.exp(-e * e * 2);
    }
    img.data[(j * cw + i) * 4 + 3] = Math.round(255 * Math.min(0.78, a));
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// 비치는 창문: 유리 자리(재질 지도의 파랑 = 금속성이 큰 곳)만 옅게 그려 안쪽이 보이게 함.
// 굴절 유리(transmission)와 달리 화면을 한 번 더 그리지 않음
export const GLASS_ALPHA = 0.55;
const GLASS_MASK = 'smoothstep(0.1, 0.22, texture2D(metalnessMap, vMetalnessMapUv).b)';
const seeThrough = (sh) => {
  sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `diffuseColor.a *= mix(1.0, ${GLASS_ALPHA}, ${GLASS_MASK});\n#include <opaque_fragment>`);
};
// 창문 둘레 몸체의 안쪽 면: 유리 자리는 비워 둠 (반대쪽 창문 너머까지 보이게)
const cutGlass = (sh) => {
  sh.fragmentShader = sh.fragmentShader.replace('#include <metalnessmap_fragment>', `if (${GLASS_MASK} > 0.5) discard;\n#include <metalnessmap_fragment>`);
};

// painted: car-paint.js paintCar() 결과 {vehicle, ext, int, extMat, intMat}
// glass: 창문을 반투명하게 (안쪽이 비침). 차가 작게 여러 대 나오는 퍼레이드와 가벼운 모드는 칠한 유리 그대로
// envMap: carEnvironment(renderer). 있으면 창문이 주변을 비추는 매끈한 유리(가벼운 모드는 칠한 그라데이션만)
export function makeDrawnCar(dims, painted, { lite = false, envMap = null, groundShadow = true, glass = true } = {}) {
  const fr = carFrame(painted.vehicle, dims.length);
  const { W, H, zBelt, zBot } = fr;
  const Mat = lite ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
  const extra = lite ? {} : { roughness: 0.45, metalness: 0.05 };
  const texExt = canvasTexture(painted.ext), texInt = canvasTexture(painted.int);
  // 몸체 재질: 거칠기·금속성 지도(유리 자리만 매끈하게) + 주변 반사
  const glassy = !lite && painted.extMat, clear = !!(glassy && glass);
  const matMap = (cv) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.NoColorSpace; return t; };
  const mapExt = glassy ? matMap(painted.extMat) : null, mapInt = glassy ? matMap(painted.intMat) : null;
  const bodyOpts = (mm) => (glassy ? { roughness: 1, metalness: 1, roughnessMap: mm, metalnessMap: mm, envMap, envMapIntensity: envMap ? 0.4 : 0 } : extra);
  const g = new THREE.Group();

  // 벨트 선으로 위·아래 나누기 (세계 좌표 평면, 그리기 직전에 차 위치로 갱신)
  const lowerLocal = new THREE.Plane(new THREE.Vector3(0, 0, -1), zBelt), upperLocal = new THREE.Plane(new THREE.Vector3(0, 0, 1), -zBelt);
  const lowerPlane = new THREE.Plane(), upperPlane = new THREE.Plane();
  const updatePlanes = (m) => { lowerPlane.copy(lowerLocal).applyMatrix4(m); upperPlane.copy(upperLocal).applyMatrix4(m); };

  const geo = sameShape(`body ${painted.vehicle} ${dims.length}`, () => bodyGeometry(fr)).clone();
  const lowerMats = [new Mat({ map: texExt, clippingPlanes: [lowerPlane], ...bodyOpts(mapExt) }), new Mat({ map: texInt, clippingPlanes: [lowerPlane], ...bodyOpts(mapInt) })];
  // 실내 벽: 아이가 칠한 차체 색 (흰색과 조금 섞어 연하게). 퍼레이드처럼 지붕을 안 여는 곳은 색을 안 넘기므로 회색
  const wall = new THREE.Color(0xc9d0d8);
  if (painted.bodyColor) wall.setRGB(...painted.bodyColor.map((v) => (v * 0.85 + 255 * 0.15) / 255), THREE.SRGBColorSpace);
  const innerMat = new Mat({ color: wall, side: THREE.BackSide, clippingPlanes: [lowerPlane], ...extra });
  const lidMats = [new Mat({ map: texExt, clippingPlanes: [upperPlane], transparent: false, ...bodyOpts(mapExt) }), new Mat({ map: texInt, clippingPlanes: [upperPlane], transparent: false, ...bodyOpts(mapInt) })];
  const lower = new THREE.Mesh(geo, lowerMats), inner = new THREE.Mesh(geo, innerMat), lid = new THREE.Mesh(geo, lidMats);
  const lidParts = [lid], inMats = [];
  if (clear) {
    for (const mt of lidMats) mt.onBeforeCompile = seeThrough;
    for (const mm of [mapExt, mapInt]) {
      const mt = new Mat({ color: wall, side: THREE.BackSide, clippingPlanes: [upperPlane], roughness: 0.9, metalness: 0, metalnessMap: mm });
      mt.onBeforeCompile = cutGlass;
      inMats.push(mt);
    }
    const lidIn = new THREE.Mesh(geo, inMats);
    lidIn.renderOrder = 1;
    lidParts.push(lidIn);
  }
  for (const m of [lower, inner, ...lidParts]) m.onBeforeRender = () => updatePlanes(g.matrixWorld);
  lid.renderOrder = 2;
  const lidGroup = new THREE.Group();
  lidGroup.add(...lidParts);
  g.add(lower, inner, lidGroup);

  // 실내 바닥 (② 실내 그림)
  const zFloor = zBelt - 0.4 * (zBelt - zBot);
  const [xa, xb] = fr.floorX, m = 0.05 * W;
  const fg = new THREE.BufferGeometry();
  const corners = [[xa, -W / 2 + m], [xb, -W / 2 + m], [xb, W / 2 - m], [xa, W / 2 - m]];
  fg.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap(([x, y]) => [x, y, zFloor]), 3));
  fg.setAttribute('uv', new THREE.Float32BufferAttribute(corners.flatMap(([x, y]) => fr.interior(x, y)), 2));
  fg.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  fg.setIndex([0, 1, 2, 0, 2, 3]);
  const floor = new THREE.Mesh(fg, new Mat({ map: texInt, ...extra }));
  const cabinKey = `cabin ${painted.vehicle} ${dims.length}`;
  const cabin = new THREE.Mesh(sameShape(cabinKey, () => cabinGeometry(fr, geo, zFloor)).clone(), [new Mat({ color: 0x3d4654, ...extra }), new Mat({ color: wall, ...extra })]);
  cabin.name = 'cabin';
  g.add(floor, cabin);

  // 바퀴 (오른쪽 그림의 바퀴 자리): 옆이 둥근 타이어 + 안쪽으로 들어간 휠(림·볼트·가운데 덮개)
  g.add(...wheels(fr, Mat, lite, envMap, `${painted.vehicle} ${dims.length}`));
  // 차 밑 그림자 (바닥에 붙어 보이게). 퍼레이드처럼 진짜 그림자를 그리는 곳은 groundShadow: false
  if (groundShadow) g.add(groundShadowMesh(fr, `${painted.vehicle} ${dims.length}`));
  // 택시(승용형) 지붕 센서 (뚜껑과 같이 사라짐)
  const sensorMat = new Mat({ color: 0x2a3444, transparent: false, ...extra });
  if (fr.R.sensor) {
    const [x0, z1] = fr.toCar(fr.R.sensor[0], fr.R.sensor[1]), [x1, z0] = fr.toCar(fr.R.sensor[2], fr.R.sensor[3]);
    const sensor = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.34 * W, z1 - z0 + 0.04 * H), sensorMat);
    sensor.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2 - 0.02 * H);
    lidGroup.add(sensor);
  }
  // 브레이크등: 멈출 때만 빨갛게 (평소엔 그린 그림이 보이게 투명)
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff2222, transparent: true, opacity: 0, depthWrite: false });
  const zb = fr.zTop - 0.53 * (fr.zTop - zBot);
  const brake = new THREE.Mesh(new THREE.PlaneGeometry(0.045 * H, 0.84 * W), brakeMat);
  brake.position.set(backXAt(fr, zb) - 0.004 * fr.L, 0, zb);
  brake.rotation.y = -Math.PI / 2;
  brake.renderOrder = 3; // 반투명 창문(lid)보다 나중에
  g.add(brake);
  if (painted.nameCanvas) g.add(nameDecal(fr, painted.nameCanvas, Mat));

  let open = -1;
  function setOpen(t) {
    t = Math.min(1, Math.max(0, t));
    if (Math.abs(t - open) < 0.005) return;
    open = t;
    lidGroup.visible = t < 0.98;
    for (const mt of [...lidMats, ...inMats, sensorMat]) {
      mt.opacity = 1 - t;
      const fade = t > 0.005, tr = fade || (clear && lidMats.includes(mt));
      if (mt.transparent !== tr) { mt.transparent = tr; mt.needsUpdate = true; }
      mt.depthWrite = !fade;
    }
    floor.visible = inner.visible = cabin.visible = clear || t > 0.005;
  }
  setOpen(0);
  g.userData = {
    drawn: true, vehicle: painted.vehicle, setOpen, get open() { return open; },
    brakeMat, setBrake: (on) => { brakeMat.opacity = on ? 0.85 : 0; },
    shape: { L: fr.L, W, H, zBelt },
  };
  return g;
}
