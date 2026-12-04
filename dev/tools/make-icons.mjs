// PWA 앱 아이콘 (홈 화면): assets/icon-192.png, icon-512.png, icon-maskable-512.png
// 파란 바탕에 흰 도로(가운데 점선) 위 노란 차. 마스커블은 안드로이드가 모양을 잘라 내도 그림이 남게 여백을 크게
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'node:fs';
const art = (k) => `
  <g transform="translate(256 256) scale(${k}) translate(-256 -256)">
    <path d="M196 96 L316 96 L372 416 L140 416 Z" fill="#ffffff"/>
    <path d="M256 112 V160 M256 196 V250 M256 286 V346 M256 382 V412" stroke="#00448B" stroke-width="12" stroke-linecap="round"/>
    <g transform="translate(256 300)">
      <rect x="-48" y="-62" width="96" height="124" rx="26" fill="#FFC400"/>
      <rect x="-34" y="-40" width="68" height="34" rx="9" fill="#00448B" opacity="0.85"/>
      <rect x="-34" y="18" width="68" height="22" rx="7" fill="#00448B" opacity="0.55"/>
    </g>
  </g>`;
const svg = (round, k) => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${round}" fill="#00448B"/>${art(k)}</svg>`;
for (const [name, size, round, k] of [['icon-192.png', 192, 96, 1], ['icon-512.png', 512, 96, 1], ['icon-maskable-512.png', 512, 0, 0.78]]) {
  const png = new Resvg(svg(round, k), { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(`assets/${name}`, png);
  console.log(`assets/${name}`, png.length, 'bytes');
}
