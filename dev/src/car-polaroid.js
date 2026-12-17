// 집에서 보기 [사진 저장]: 폴라로이드 한 장 (1080×1400 PNG)
//   위: 사진 칸(연한 스튜디오 배경 + 3/4 각도 3D 차 + 바닥 그림자)
//   아래 여백: 가운데 손글씨 차 이름(도안에서 오린 투명 PNG 그대로), 왼쪽 아래 날짜(손글씨 글꼴), 오른쪽 아래 과학관 로고(assets/museum-logo.png, 못 받으면 글자로)
// 날짜 글꼴은 LAB디지털에서 숫자와 '/'만 남긴 assets/date-font.woff2 (약 1.5KB, tools/make-date-font.py로 만듦).
import { carSnapshot } from './car-snapshot.js';

const W = 1080, H = 1400, M = 60;          // 종이 크기, 옆·위 여백
const PH = W - M * 2;                      // 사진 칸 (정사각형)
const DATE_FONT = 'RaimDate';
let handFont = null;

function loadHandFont() {
  if (!handFont) {
    handFont = (async () => {
      try {
        const f = new FontFace(DATE_FONT, 'url(assets/date-font.woff2)');
        await f.load();
        document.fonts.add(f);
        return true;
      } catch (e) { return false; }
    })();
  }
  return handFont;
}

const loadImage = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });

// 투명 PNG에서 글씨가 있는 곳만 (여백 잘라서 가운데에 오게)
function inkBox(cv) {
  const { width: w, height: h } = cv;
  const d = cv.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// 월/일/년
const fmtDate = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;

// painted: paintFromServer 결과, opts: { date: Date, label: '택시' 등 이름이 없을 때 쓸 글 }
export async function carPolaroid(painted, { date = new Date(), label = '나만의 차' } = {}) {
  const hand = await loadHandFont();
  await document.fonts.load('700 30px "Pretendard Variable"').catch(() => {});
  const logo = await loadImage('assets/museum-logo.png').catch(() => null);
  const car = await loadImage(carSnapshot(painted, { w: PH, h: PH, dist: 24 }));

  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');

  // 종이: 살짝 따뜻한 흰색 + 아주 옅은 결
  c.fillStyle = '#fcfbf7'; c.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    c.fillStyle = `rgba(120,110,90,${Math.random() * 0.035})`;
    c.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }

  // 사진 칸: 위는 따뜻한 회색, 아래는 바닥처럼 밝아지는 배경
  const g = c.createLinearGradient(0, M, 0, M + PH);
  g.addColorStop(0, '#e4dfd8'); g.addColorStop(0.62, '#f0ece6'); g.addColorStop(1, '#f8f6f2');
  c.fillStyle = g; c.fillRect(M, M, PH, PH);
  // 바닥 그림자
  const sx = M + PH / 2, sy = M + PH * 0.70;
  const sh = c.createRadialGradient(sx, sy, 0, sx, sy, PH * 0.42);
  sh.addColorStop(0, 'rgba(60,45,30,.26)'); sh.addColorStop(1, 'rgba(60,45,30,0)');
  c.save(); c.translate(sx, sy); c.scale(1, 0.22); c.translate(-sx, -sy);
  c.fillStyle = sh; c.beginPath(); c.arc(sx, sy, PH * 0.42, 0, Math.PI * 2); c.fill(); c.restore();
  c.drawImage(car, M, M + PH * 0.02, PH, PH);
  // 사진 칸 가장자리: 인화지처럼 얇은 안쪽 그림자
  c.strokeStyle = 'rgba(0,0,0,.08)'; c.lineWidth = 2; c.strokeRect(M + 1, M + 1, PH - 2, PH - 2);

  // 아래 여백
  const top = M + PH, bottom = H;
  const nameCy = top + 140;
  const nm = painted.nameCanvas && inkBox(painted.nameCanvas);
  if (nm) {
    const maxW = W * 0.66, maxH = 128;
    const s = Math.min(maxW / nm.w, maxH / nm.h);
    const w = nm.w * s, h = nm.h * s;
    c.drawImage(painted.nameCanvas, nm.x, nm.y, nm.w, nm.h, (W - w) / 2, nameCy - h / 2, w, h);
  } else {
    c.fillStyle = '#1d2a36'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '700 64px "Pretendard Variable", sans-serif';
    c.fillText(label, W / 2, nameCy);
  }

  const baseY = bottom - 62;
  // 날짜 (LAB디지털, #FEB048)
  c.fillStyle = '#FEB048'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  c.font = hand ? `44px ${DATE_FONT}` : '600 38px "Pretendard Variable", sans-serif';
  c.fillText(fmtDate(date), M + 6, baseY);
  // 과학관 로고 (날짜 글자 아랫선에 맞춤)
  if (logo) {
    const lw = 300, lh = lw * logo.height / logo.width;
    c.drawImage(logo, W - M - lw, baseY + 8 - lh, lw, lh);
  } else {
    c.textAlign = 'right';
    c.fillStyle = '#00448b'; c.font = '750 31px "Pretendard Variable", sans-serif';
    c.fillText('서울로봇인공지능과학관', W - M - 4, baseY - 26);
    c.fillStyle = '#7d8a96'; c.font = '600 17px "Pretendard Variable", sans-serif';
    c.fillText('SEOUL ROBOT & AI MUSEUM', W - M - 4, baseY + 2);
  }

  return new Promise((ok) => cv.toBlob(ok, 'image/png'));
}
