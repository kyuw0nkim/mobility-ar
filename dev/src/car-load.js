// 서버에 올라온 차(도안 사진)를 받아 다시 칠하기. 화면(페이지)에서도, 작업자(paint-worker.js)에서도 그대로 돈다
import { paintCar, newCanvas, makeCanvas, loadPicture } from './car-paint.js';

export const API = 'api/show';

// 겉·속 그림과 이름 그림을 한꺼번에 받음 (차례로 받으면 느림). 아무것도 없는 차(예시 차)는 빈 도안
export async function loadPages(meta) {
  const pages = {};
  await Promise.all(['ext', 'int', 'name'].filter((k) => meta[k]).map(async (k) => {
    const im = await loadPicture(`${API}?a=img&id=${meta.id}&k=${k}`);
    const cv = k === 'name' ? makeCanvas(im.width, im.height) : newCanvas(); // 이름 그림: 받은 크기 그대로
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
    pages[k] = cv;
  }));
  return pages;
}
// 받은 차 정보 → paintCar 결과 (태블릿에서 본 것과 같은 그림)
export async function paintFromServer(meta) { return paintCar(meta.vehicle, await loadPages(meta)); }

function shrink(cv, scale) {
  if (!cv || scale >= 1) return cv;
  const c = makeCanvas(Math.max(1, Math.round(cv.width * scale)), Math.max(1, Math.round(cv.height * scale)));
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, c.width, c.height);
  return c;
}
// 퍼레이드 차에 쓰는 것만 남기고 그림은 scale배로 줄임
export function forParade(p, scale) {
  return { vehicle: p.vehicle, nameCanvas: p.nameCanvas, ext: shrink(p.ext, scale), int: shrink(p.int, scale), extMat: shrink(p.extMat, scale), intMat: shrink(p.intMat, scale) };
}
