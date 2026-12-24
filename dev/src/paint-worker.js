// 퍼레이드 차 칠하기 작업자(Web Worker): 도안 사진의 흰 틈·가장자리를 메우고 바퀴를 맞추는 계산은 저사양 기기에서 1초 넘게 걸림.
// 화면을 그리는 쪽에서 하면 그동안 퍼레이드가 통째로 멈추므로 여기서 하고, 다 된 그림(점 값)만 넘긴다. 부르는 쪽: paint-client.js
import { paintCar, setAssetBase } from './car-paint.js';
import { loadPages, forParade } from './car-load.js';

const pixels = (cv) => cv && cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
let turn = Promise.resolve(); // 받기는 한꺼번에, 칠하기는 한 대씩 (그림판이 한꺼번에 쌓이면 메모리가 모자람)

async function run({ meta, scale }) {
  const pages = await loadPages(meta);
  const mine = turn.then(async () => {
    const p = forParade(await paintCar(meta.vehicle, pages), scale);
    return { vehicle: p.vehicle, ext: pixels(p.ext), int: pixels(p.int), extMat: pixels(p.extMat), intMat: pixels(p.intMat), name: pixels(p.nameCanvas) };
  });
  turn = mine.catch(() => {});
  return mine;
}
self.onmessage = async (e) => {
  const { id, base } = e.data;
  setAssetBase(base);
  try {
    const out = await run(e.data);
    self.postMessage({ id, out }, Object.values(out).filter((v) => v && v.data).map((v) => v.data.buffer));
  } catch (err) { self.postMessage({ id, error: String((err && err.message) || err) }); }
};
// 이 기기의 작업자 안에서 그림을 그릴 수 있는지 확인하고 알림
try {
  const c = new OffscreenCanvas(4, 4).getContext('2d'), p = new Path2D();
  p.roundRect(0, 0, 4, 4, 1); c.fill(p);
  self.postMessage({ ready: !!c.getImageData(0, 0, 1, 1) && typeof createImageBitmap === 'function' });
} catch (err) { self.postMessage({ ready: false }); }
