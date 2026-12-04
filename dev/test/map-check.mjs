// 지도 점검(MapCheck): 마커 하나의 지도 자리를 틀리게 두고, 이웃 2개씩 같이 본 프레임으로 그 마커를 찾아내는지
import { MapCheck, markerGrade } from '../src/map-check.js';
import { gauss, reseed } from './pose-sim.mjs';
reseed(3);
let fail = false;
// 둘레 12개 (실제 마커 자리), 지도는 7번만 (2.5, -1.5)cm 틀림, 나머지는 ±0.3cm
const truth = Array.from({ length: 12 }, (_, i) => ({ id: i, x: Math.cos(i / 12 * 2 * Math.PI) * 200, y: Math.sin(i / 12 * 2 * Math.PI) * 120 }));
const map = new Map(truth.map((m) => [m.id, { x: m.x + gauss() * 0.3 + (m.id === 7 ? 2.5 : 0), y: m.y + gauss() * 0.3 + (m.id === 7 ? -1.5 : 0) }]));
const mc = new MapCheck();
// 세계: 도로를 ψ만큼 돌려 놓은 것(ARCore 방향, 천천히 0.5° 변함), 크기는 4% 크게 잼(도로 면 높이·ARCore 크기 오차). 프레임마다 이웃 2개만 보임
const PSI = 0.9, K = 1.04;
for (let f = 0; f < 400; f++) {
  const i = f % 12, j = (i + 1) % 12;
  const psi = PSI + (f / 400) * 0.5 * Math.PI / 180, c = K * Math.cos(psi), sn = K * Math.sin(psi);
  const sh = [gauss() * 3, gauss() * 3]; // 위치 맞춤 평행이동은 상관없어야 함
  const obs = [truth[i], truth[j]].map((m) => ({ id: m.id, u: c * m.x - sn * m.y + sh[0] + gauss() * 0.5, v: sn * m.x + c * m.y + sh[1] + gauss() * 0.5 }));
  mc.add(obs, map);
}
const off = mc.offsets(map);
console.log(`추정 방향 ${(mc.yaw * 180 / Math.PI).toFixed(2)}° · 크기 비율 ${mc.scale.toFixed(3)}`);
if (Math.abs(mc.scale - K) > 0.01) fail = true;
const rows = [...off.entries()].sort((a, b) => b[1].d - a[1].d);
console.log('어긋남 큰 순:', rows.slice(0, 4).map(([id, o]) => `${id}번 ${o.d.toFixed(2)}cm(${o.dx.toFixed(1)},${o.dy.toFixed(1)})`).join(' · '));
const o7 = off.get(7);
// 실제 - 지도 = (-2.5, +1.5)
if (rows[0][0] !== 7 || Math.abs(o7.dx + 2.5) > 0.8 || Math.abs(o7.dy - 1.5) > 0.8) fail = true;
if (rows[1][1].d > 1.2) fail = true;
console.log('등급:', markerGrade({ id: 7 }, o7), markerGrade({ id: 1, q: 'arcore' }, off.get(1)), markerGrade({ id: 2 }, off.get(2)), markerGrade({ id: 99 }, undefined));
if (markerGrade({ id: 7 }, o7) !== 'warn' && markerGrade({ id: 7 }, o7) !== 'bad') fail = true;
if (markerGrade({ id: 1, q: 'arcore' }, off.get(1)) !== 'arcore' || markerGrade({ id: 2 }, off.get(2)) !== 'ok') fail = true;
console.log(fail ? '실패' : '통과');
if (fail) process.exit(1);
