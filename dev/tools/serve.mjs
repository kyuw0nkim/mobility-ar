// 시험용 서버: dist/ 파일 + /api/show (저장소는 메모리 안, 끄면 사라짐)
// node tools/serve.mjs [포트=8766] [--no-store: 저장소 연결 전처럼 503] [--research: 연구용 기록 켜기, 열쇠 test-research-token-0123]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';

const require = createRequire(import.meta.url);
const { makeHandler, memoryRedis } = require('../api/show.cjs');
const PORT = +(process.argv.find((a) => /^\d+$/.test(a)) || 8766);
const redis = memoryRedis();
const api = makeHandler(() => (process.argv.includes('--no-store') ? null : redis), {
  pin: () => '4300', research: () => process.argv.includes('--research'), token: () => 'test-research-token-0123',
});
const ROOT = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.bin': 'application/octet-stream' };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/api/show') return api(req, res);
  const f = normalize(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
  if (!f.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
  try {
    const data = await readFile(f);
    res.setHeader('Content-Type', TYPES[extname(f)] || 'application/octet-stream');
    res.end(data);
  } catch (e) { res.statusCode = 404; res.end('not found'); }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
