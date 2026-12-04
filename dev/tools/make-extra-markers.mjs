// 추가 마커: 지금 전시 지도(../diorama.json)에서 이웃 마커 사이가 멀면(기본 75cm 넘으면) 그 가운데에 붙일 마커 번호를 정하고,
// 붙일 자리 안내 페이지(page-00.svg) + 마커 페이지들을 만든다. 마커 페이지는 make-markers.mjs가 만든다.
// 사용: node tools/make-extra-markers.mjs <출력 폴더> [간격 기준 cm] && node tools/svg-to-pdf.cjs <출력 폴더> <pdf>
// 이웃 = 지도에 저장된 순서(지도 만들기에서 둘레를 따라 등록한 순서). 간격이 아주 멀면(기준의 2배 넘게) 2개
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = process.argv[2] || 'dist/extra-markers';
const GAP = +(process.argv[3] || 75);
const dio = JSON.parse(readFileSync(new URL('../../diorama.json', import.meta.url)));
const ms = dio.roadMarkers;
const used = new Set([...ms.map((m) => m.id), ...(dio.barricade?.markerIds || [10, 11])]);
let next = 0;
const freeId = () => { while (used.has(next)) next++; used.add(next); return next; };

const extra = []; // {id, x, y, a, b, k, n}
ms.forEach((a, i) => {
  const b = ms[(i + 1) % ms.length];
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  if (d <= GAP) return;
  const n = d > GAP * 2 ? 2 : 1;
  for (let k = 1; k <= n; k++) {
    const t = k / (n + 1);
    extra.push({ id: freeId(), x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, a: a.id, b: b.id, k, n, d });
  }
});
if (extra.some((e) => e.id > 49)) throw new Error('마커 번호가 49를 넘어요 (앱은 0~49만 써요)');

// 안내 페이지: 위에서 내려다본 지도 (지도 좌표 x 오른쪽, y 위)
const PW = 210, PH = 297, FONT = 'Noto Sans CJK KR, sans-serif';
const all = [...ms, ...extra];
const xs = all.map((m) => m.x), ys = all.map((m) => m.y);
const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
const box = { x: 25, y: 42, w: 160, h: 150 };
const sc = Math.min(box.w / (bx1 - bx0), box.h / (by1 - by0));
const ox = box.x + (box.w - (bx1 - bx0) * sc) / 2, oy = box.y + (box.h - (by1 - by0) * sc) / 2;
const P = (x, y) => [ox + (x - bx0) * sc, oy + (by1 - y) * sc];
const T = (x, y, s, size = 4, opts = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${FONT}" font-size="${size}" text-anchor="middle" ${/fill=/.test(opts) ? '' : 'fill="#333"'} ${opts}>${s}</text>`;
let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}mm" height="${PH}mm" viewBox="0 0 ${PW} ${PH}"><rect width="${PW}" height="${PH}" fill="#fff"/>`;
s += T(PW / 2, 20, `추가 마커 ${extra.length}개 붙일 자리`, 8, 'font-weight="700"');
s += T(PW / 2, 29, `지금 마커 사이가 ${GAP}cm보다 먼 곳마다 가운데에 하나씩 (위에서 내려다본 그림, 지금 지도 기준)`, 3.6, 'fill="#555"');
// 둘레 선
s += `<path d="${ms.map((m, i) => `${i ? 'L' : 'M'} ${P(m.x, m.y).map((v) => v.toFixed(1)).join(' ')}`).join(' ')} Z" fill="none" stroke="#bbb" stroke-width="0.4" stroke-dasharray="1.5 1"/>`;
// 경로 (참고)
if (dio.path && dio.path.length) s += `<path d="${dio.path.map((p, i) => `${i ? 'L' : 'M'} ${P(p[0], p[1]).map((v) => v.toFixed(1)).join(' ')}`).join(' ')} Z" fill="none" stroke="#38a3d9" stroke-width="0.8" opacity="0.6"/>`;
for (const m of ms) { const [x, y] = P(m.x, m.y); s += `<rect x="${(x - 2.2).toFixed(1)}" y="${(y - 2.2).toFixed(1)}" width="4.4" height="4.4" fill="#222"/>` + T(x, y - 3.6, m.id, 3.6, 'fill="#222"'); }
for (const e of extra) { const [x, y] = P(e.x, e.y); s += `<rect x="${(x - 2.6).toFixed(1)}" y="${(y - 2.6).toFixed(1)}" width="5.2" height="5.2" fill="#e2453c"/>` + T(x, y + 7.2, e.id, 4, 'fill="#e2453c" font-weight="700"'); }
const ly = box.y + box.h + 10;
s += `<rect x="25" y="${ly - 3}" width="3.5" height="3.5" fill="#222"/>` + `<text x="31" y="${ly}" font-family="${FONT}" font-size="3.4" fill="#333">지금 붙어 있는 마커</text>`;
s += `<rect x="75" y="${ly - 3}" width="3.5" height="3.5" fill="#e2453c"/>` + `<text x="81" y="${ly}" font-family="${FONT}" font-size="3.4" fill="#333">새로 붙일 마커</text>`;
s += `<path d="M 125 ${ly - 1.3} h 8" stroke="#38a3d9" stroke-width="0.8"/>` + `<text x="136" y="${ly}" font-family="${FONT}" font-size="3.4" fill="#333">지금 경로 (참고)</text>`;
// 목록
let y = ly + 10;
const rows = extra.map((e) => `${e.id}번: ${e.a}번과 ${e.b}번 사이${e.n === 1 ? ' 가운데' : ''} · ${e.a}번에서 약 ${Math.round(e.d * e.k / (e.n + 1))}cm`);
const half = Math.ceil(rows.length / 2);
rows.forEach((r, i) => { s += `<text x="${i < half ? 25 : 110}" y="${(y + (i % half) * 5.6).toFixed(1)}" font-family="${FONT}" font-size="3.4" fill="#333">${r}</text>`; });
y += half * 5.6 + 6;
for (const line of [
  '· 이웃 마커와 같은 줄(도로 가장자리)에, 대략 가운데면 돼요. 정확한 자리는 앱이 [지도 만들기]로 재요.',
  '· 방향은 아무렇게나 붙여도 돼요. 평평하게, 빛이 반사되지 않게 붙여 주세요.',
  '· 다 붙인 뒤 AR에서 [지도 만들기] → [경로 기록]을 다시 하고, [전시 설정 내보내기]로 diorama.json을 다시 올려요.',
  '· 지도 만들기 때 이웃한 마커 2개가 한 화면에 같이 들어오게 비추며 한 바퀴 돌면 돼요(이제 60cm 안팎이라 가까이서 돼요).',
]) { s += `<text x="25" y="${y.toFixed(1)}" font-family="${FONT}" font-size="3.3" fill="#444">${line}</text>`; y += 5.4; }
s += '</svg>';

mkdirSync(OUT, { recursive: true });
execFileSync('node', [new URL('./make-markers.mjs', import.meta.url).pathname, OUT, extra.map((e) => e.id).join(','), 'bar=0'], { stdio: 'inherit' });
writeFileSync(`${OUT}/page-00.svg`, s);
console.log('추가 마커', extra.map((e) => `${e.id}(${e.a}-${e.b})`).join(' '));
