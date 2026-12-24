// 단일 HTML 파일로 빌드 (외부 네트워크 없이 동작): dist/index.html(AR 버전 = 사이트 첫 화면), dist/marker.html(마커 버전)
// node build.mjs --publish 이면 저장소 맨 위 폴더(사이트로 배포되는 곳)의 index.html·marker.html도 바꾼다
// (예전 주소 /ar.html은 vercel.json에서 첫 화면(/)으로 보냄)
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, cpSync } from 'node:fs';

const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
const cv = esc(readFileSync('node_modules/js-aruco2/src/cv.js', 'utf8'));
const aruco = esc(readFileSync('node_modules/js-aruco2/src/aruco.js', 'utf8'));
mkdirSync('dist', { recursive: true });

const KST = new Date(Date.now() + 9 * 3600e3).toISOString(); // 한국 시각
const BUILD_DATE = KST.slice(0, 10);
// 화면 오른쪽 위에 보이는 버전: v연.월.일-시분 (한국 시각). 폰에 뜬 버전이 최신인지 이걸로 확인
const VERSION = `v${KST.slice(2, 4)}.${KST.slice(5, 7)}.${KST.slice(8, 10)}-${KST.slice(11, 13)}${KST.slice(14, 16)}`;
const bundle = async (entry) => {
  const res = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['chrome100'],
    write: false,
    legalComments: 'none',
    define: { __BUILD_DATE__: JSON.stringify(BUILD_DATE), __VERSION__: JSON.stringify(VERSION) },
  });
  return esc(res.outputFiles[0].text);
};

// AR 버전의 인식 워커: 실행하지 않는 글(text/plain)로 넣고, 앱이 위의 aruco 스크립트 글과 이어 붙여 Blob 워커로 띄운다
const workerJs = await bundle('src/detect-worker.js');
// 관람객·관리자 공통 디자인 (Autonomous Mobility Tour 토큰)
const theme = readFileSync('src/theme.css', 'utf8');
// 글꼴·사진: dist/assets (사이트에서는 저장소 맨 위 assets/)
mkdirSync('dist/assets', { recursive: true });
const ASSETS = [['node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2', 'PretendardVariable.woff2'],
  ...readdirSync('assets').map((f) => [`assets/${f}`, f])];
for (const [src, name] of ASSETS) copyFileSync(src, `dist/assets/${name}`);
// 퍼레이드·집에서 보기용 글꼴: 통째(2MB) 대신 글자 묶음으로 나눈 파일 → 화면에 쓰인 글자 묶음만 받음 (태블릿 앱은 오프라인 때문에 통째 그대로)
const SUBSET_DIR = 'node_modules/pretendard/dist/web/variable';
cpSync(`${SUBSET_DIR}/woff2-dynamic-subset`, 'dist/assets/pretendard-subset', { recursive: true });
const subsetCss = readFileSync(`${SUBSET_DIR}/pretendardvariable-dynamic-subset.css`, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\(\.\/woff2-dynamic-subset\//g, 'url(assets/pretendard-subset/').replace(/\n\s*/g, ' ');
const themeLight = theme.replace(/@font-face\s*\{[^}]*\}/, () => subsetCss.trim());
if (themeLight === theme) throw new Error('theme.css에서 @font-face를 못 찾음');

for (const [entry, page, out, worker] of [['src/app.js', 'src/index.html', 'dist/marker.html', false], ['src/ar-app.js', 'src/ar.html', 'dist/index.html', true]]) {
  const appJs = await bundle(entry);
  let html = readFileSync(page, 'utf8');
  html = html.replace('/*THEME*/', () => theme);
  html = html.replace('<!--ARUCO-->', () => `<script id="aruco-cv">\n${cv}\n</script>\n<script id="aruco-lib">\n${aruco}\n</script>` +
    (worker ? `\n<script type="text/plain" id="detect-worker">\n${workerJs}\n</script>` : ''));
  html = html.replace('<!--APP-->', () => `<script>\n${appJs}\n</script>`);
  writeFileSync(out, html);
  console.log(out, (html.length / 1024).toFixed(0) + ' KB');
}

// 내 차 자랑하기: 모니터 퍼레이드(show.html)·집에서 보기(car.html). 마커 인식이 필요 없어 aruco를 넣지 않음
// 연구 데이터 받기(research.html): 연구 책임자가 브라우저에서 ZIP으로 받는 화면 (열쇠 RESEARCH_TOKEN)
// 퍼레이드의 차 칠하기 작업자(paint-worker)도 AR의 인식 워커처럼 실행하지 않는 글로 넣음
const paintJs = `<script type="text/plain" id="paint-worker">\n${await bundle('src/paint-worker.js')}\n</script>\n`;
for (const [entry, page, out, extra = ''] of [['src/show.js', 'src/show.html', 'dist/show.html', paintJs], ['src/car-page.js', 'src/car.html', 'dist/car.html'], ['src/research-page.js', 'src/research.html', 'dist/research.html']]) {
  const js = await bundle(entry);
  const html = readFileSync(page, 'utf8').replace('/*THEME*/', () => themeLight).replace('<!--APP-->', () => `${extra}<script>\n${js}\n</script>`);
  writeFileSync(out, html);
  console.log(out, (html.length / 1024).toFixed(0) + ' KB');
}
// 퍼레이드 배경 그림 (tools/blender/render_all.sh가 만듦): dist/parade/. 태블릿 앱이 미리 받아 두지 않게 assets와 따로
mkdirSync('dist/parade', { recursive: true });
const PARADE = readdirSync('assets-parade').filter((f) => /\.(webp|glb|woff2)$/.test(f) || f === 'decor.json'); // decor.json: 크리스마스 전구 자리
for (const f of PARADE) copyFileSync(`assets-parade/${f}`, `dist/parade/${f}`);
// 크레딧 글은 사이트 맨 위 parade/credits.txt가 원본 (GitHub에서 바로 고치는 파일): 시험 서버용으로 dist에 복사만
copyFileSync('../parade/credits.txt', 'dist/parade/credits.txt');
// 서버 함수 (Vercel: 저장소 맨 위 api/show.js). 시험 서버(tools/serve.mjs)는 dev/api/show.cjs를 바로 씀
mkdirSync('dist/api', { recursive: true });
copyFileSync('api/show.cjs', 'dist/api/show.js');

// PWA: 앱 정보(manifest)와 서비스 워커
const manifest = {
  name: '도로 위의 상상', short_name: '도로 위의 상상', lang: 'ko',
  start_url: './', scope: './', display: 'standalone', orientation: 'any',
  background_color: '#00448B', theme_color: '#00448B',
  icons: [
    { src: 'assets/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'assets/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'assets/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
writeFileSync('dist/manifest.webmanifest', JSON.stringify(manifest, null, 2) + '\n');
const precache = ['./', 'index.html', 'marker.html', 'manifest.webmanifest', ...ASSETS.map(([, n]) => `assets/${n}`).filter((n) => !n.endsWith('.txt'))];
writeFileSync('dist/sw.js', `// 서비스 워커 (build.mjs가 만듦, 고치지 말 것). 버전 ${VERSION}
// 늘 사이트에서 먼저 받고(머지하면 앱을 다시 열 때 바로 새 버전), 인터넷이 안 될 때만 저장해 둔 것을 쓴다.
// 그래서 업데이트할 때 앱을 지웠다 다시 깔 필요가 없다.
const CACHE = 'raim-${VERSION}';
const PRECACHE = ${JSON.stringify(precache)};
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {})))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('raim-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin || new URL(req.url).pathname.startsWith('/api/')) return; // 서버 질의(자랑하기)는 저장 안 함
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined))
    .then((hit) => hit || Response.error())));
});
`);
console.log('dist/manifest.webmanifest, dist/sw.js', VERSION);

if (process.argv.includes('--publish')) {
  for (const f of ['index.html', 'marker.html', 'show.html', 'car.html', 'research.html', 'manifest.webmanifest', 'sw.js']) copyFileSync(`dist/${f}`, `../${f}`);
  cpSync('dist/assets/pretendard-subset', '../assets/pretendard-subset', { recursive: true });
  mkdirSync('../api', { recursive: true });
  copyFileSync('dist/api/show.js', '../api/show.js');
  mkdirSync('../assets', { recursive: true });
  for (const [, name] of ASSETS) copyFileSync(`dist/assets/${name}`, `../assets/${name}`);
  mkdirSync('../parade', { recursive: true });
  for (const f of PARADE) copyFileSync(`dist/parade/${f}`, `../parade/${f}`);
  console.log('../index.html(AR), ../marker.html(마커), ../show.html(퍼레이드), ../car.html(집에서 보기), ../api/show.js, ../assets/, ../parade/ 갱신');
}
