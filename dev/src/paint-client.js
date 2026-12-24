// 퍼레이드 차 칠하기를 작업자(paint-worker.js)에 맡긴다. 작업자를 못 띄우거나 거기서 실패하면 예전처럼 이 스레드에서 칠한다.
import { paintFromServer, forParade } from './car-load.js';

const READY_MS = 5000; // 이만큼 기다려도 준비됐다는 말이 없으면 작업자를 안 씀
const waiting = new Map(); // id → {resolve, reject}
let seq = 0, worker = null;

function drop() { // 작업자를 버리고, 기다리던 일은 이 스레드에서 다시
  if (worker) worker.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error('작업자 멈춤'));
  waiting.clear();
}
const ready = new Promise((resolve) => {
  const src = document.getElementById('paint-worker'); // show.html 안에 글로 들어 있는 워커 소스 (build.mjs가 넣음)
  if (!src || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') { resolve(false); return; }
  const no = () => { drop(); resolve(false); };
  const late = setTimeout(no, READY_MS);
  try {
    worker = new Worker(URL.createObjectURL(new Blob([src.textContent], { type: 'text/javascript' })));
  } catch (e) { clearTimeout(late); no(); return; }
  worker.onerror = (e) => { e.preventDefault(); clearTimeout(late); no(); };
  worker.onmessage = ({ data }) => {
    if ('ready' in data) { clearTimeout(late); if (data.ready) resolve(true); else no(); return; }
    const w = waiting.get(data.id);
    if (!w) return;
    waiting.delete(data.id);
    if (data.error) w.reject(new Error(data.error)); else w.resolve(data.out);
  };
});
function toCanvas(img) {
  if (!img) return null;
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
  cv.getContext('2d').putImageData(img, 0, 0);
  return cv;
}

// meta: 서버의 차 정보 ({vehicle}만 있으면 빈 도안 = 예시 차) → {vehicle, ext, int, extMat, intMat, nameCanvas}
// (작업자가 칠한 ext·int·extMat·intMat는 캔버스가 아니라 ImageData. 차 텍스처로는 똑같이 쓸 수 있음)
export async function paintForParade(meta, scale) {
  if (await ready && worker) {
    const id = ++seq;
    try {
      const { name, ...p } = await new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, meta: { id: meta.id, vehicle: meta.vehicle, ext: !!meta.ext, int: !!meta.int, name: !!meta.name }, scale, base: document.baseURI });
      });
      return { ...p, nameCanvas: toCanvas(name) };
    } catch (e) { /* 아래에서 다시 */ }
  }
  return forParade(await paintFromServer(meta), scale);
}
export const paintMode = () => ready.then((v) => (v && worker ? 'worker' : 'main'));
