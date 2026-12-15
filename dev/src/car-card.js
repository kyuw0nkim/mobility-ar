// 나만의 차 카드 (집에서 보기 페이지): 금박 테두리 카드 한 장을 캔버스로 그림 → 화면에 보여 주고 그대로 저장
//  - 위: 차 종류(색·옆모습 아이콘) · 카드 번호 · 아이가 쓴 차 이름(손글씨)
//  - 그림: 퍼레이드 배경(만든 시간대) 위에 3D 차
//  - 아래: 차 종류 설명 · '이 차에서 할 수 있는 일'(도안 ② 아래 칸 손글씨) · 만든 날
import { CAR_TEMPLATES } from './car-templates.js';
import { carSnapshot } from './car-snapshot.js';

export const CARD_W = 900, CARD_H = 1260;
const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
// 차 종류마다: 카드 색, 설명 (이름은 CAR_TEMPLATES와 같게: PBV · 로보택시 · 배송 트럭)
export const CARD_TYPES = {
  pbv: { color: '#2f7de1', dark: '#1c4f99', desc: '필요에 따라 안을 바꿔 쓰는 목적기반 모빌리티' },
  taxi: { color: '#f2a900', dark: '#a86f00', desc: '운전자 없이 스스로 손님을 태우고 달려요' },
  truck: { color: '#3aa655', dark: '#22713a', desc: '스스로 길을 찾아 물건을 실어 날라요' },
};
const BG_DIR = 'parade/';
// 퍼레이드 배경 (2880×1200, 하늘은 투명): 돔과 길이 보이게 잘라 씀. 하늘은 시간대 색으로 칠함
const SKY = { morning: ['#f6c9a8', '#cfe3f5'], day: ['#6fb8ee', '#d6ecfb'], sunset: ['#f08a5d', '#ffd59a'], night: ['#0d1b3d', '#2c4a7c'] };
const BG_CROP = { x: 760, y: 90, w: 1360, h: 930 };

const typeOf = (v) => CARD_TYPES[v] || CARD_TYPES.pbv;
const nameOf = (v) => (CAR_TEMPLATES[v] ? CAR_TEMPLATES[v].name : '차');
export function cardNumber(id) { return `No.${String(parseInt(String(id).slice(0, 6), 36) % 10000).padStart(4, '0')}`; }
function timeOfDay(t) { const h = new Date(t).getHours(); return h < 10 ? 'morning' : h < 16 ? 'day' : h < 19 ? 'sunset' : 'night'; }
const loadImg = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });

function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function gold(c, x0, y0, x1, y1) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  [['#fff2b8', 0], ['#e2b33c', 0.18], ['#fff6cf', 0.36], ['#c8901e', 0.55], ['#f7dc7c', 0.74], ['#b67d12', 0.9], ['#f5d778', 1]].forEach(([col, t]) => g.addColorStop(t, col));
  return g;
}
function fitText(c, s, maxW, size, weight = 800) {
  let px = size;
  do { c.font = `${weight} ${px}px ${FONT}`; px -= 2; } while (c.measureText(s).width > maxW && px > 12);
}
function drawFit(c, im, x, y, w, h) { // 상자 안 가운데에 비율 그대로 (작으면 키우되 3배까지)
  const k = Math.min(w / im.width, h / im.height, 3);
  const dw = im.width * k, dh = im.height * k;
  c.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
// 차 옆모습 아이콘 (도안의 옆면 윤곽선 그대로)
function silhouette(c, vehicle, x, y, w, h, color) {
  const s = CAR_TEMPLATES[vehicle] && CAR_TEMPLATES[vehicle].ext.sides[0];
  if (!s) return;
  const [bx0, by0, bx1, by1] = s.bbox, k = Math.min(w / (bx1 - bx0), h / (by1 - by0));
  const ox = x + (w - (bx1 - bx0) * k) / 2, oy = y + (h - (by1 - by0) * k) / 2;
  c.save(); c.fillStyle = color; c.beginPath();
  s.silhouette.forEach(([px, py], i) => (i ? c.lineTo : c.moveTo).call(c, ox + (px - bx0) * k, oy + (py - by0) * k));
  c.closePath(); c.fill();
  c.globalCompositeOperation = 'destination-out';
  for (const t of s.tires) { c.beginPath(); c.arc(ox + (t.cx - bx0) * k, oy + (t.cy - by0) * k, t.r * k * 0.55, 0, Math.PI * 2); c.fill(); }
  c.restore();
}
function sparkle(c, x, y, r, a = 0.9) {
  c.save(); c.globalAlpha = a; c.fillStyle = '#fff'; c.beginPath();
  for (let i = 0; i < 8; i++) { const rad = i % 2 ? r * 0.22 : r, ang = (i * Math.PI) / 4; c.lineTo(x + Math.cos(ang) * rad, y + Math.sin(ang) * rad); }
  c.closePath(); c.fill(); c.restore();
}

// 투명 배경 사진에서 차가 있는 가로 범위와 맨 아래 줄 (px)
function carBounds(im) {
  const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const c = cv.getContext('2d'); c.drawImage(im, 0, 0);
  const d = c.getImageData(0, 0, im.width, im.height).data;
  let x0 = im.width, x1 = 0, y1 = 0;
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) if (d[(y * im.width + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; y1 = y; }
  return x1 > x0 ? [x0, x1, y1] : [0, im.width, im.height * 0.85];
}
// painted: paintCar 결과 (nameCanvas·purposeCanvas 포함), meta: { id, t, vehicle }
export async function drawCard(painted, meta) {
  const v = meta.vehicle, ty = typeOf(v), vn = nameOf(v), tod = timeOfDay(meta.t);
  const texts = `${vn} ${ty.desc} ${cardNumber(meta.id)} 나만의 이 차에서 할 수 있는 일 도로 위의 상상 서울로봇인공지능과학관 0123456789. 어디든 달려가는 차!`;
  const [bg, carIm] = await Promise.all([
    loadImg(`${BG_DIR}bg-${tod}.webp`).catch(() => null),
    loadImg(carSnapshot(painted, { w: 1100, h: 780, ang: -2.25 })),
    document.fonts ? Promise.all([500, 700, 850].map((w) => document.fonts.load(`${w} 30px "Pretendard Variable"`, texts))).catch(() => {}) : null,
  ]);
  const cv = document.createElement('canvas'); cv.width = CARD_W; cv.height = CARD_H;
  const c = cv.getContext('2d');

  // 금박 테두리 + 안쪽 판
  rr(c, 0, 0, CARD_W, CARD_H, 46); c.fillStyle = gold(c, 0, 0, CARD_W, CARD_H); c.fill();
  rr(c, 10, 10, CARD_W - 20, CARD_H - 20, 40); c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.55)'; c.stroke();
  const panel = c.createLinearGradient(0, 30, CARD_W, CARD_H);
  panel.addColorStop(0, '#fbfcfe'); panel.addColorStop(0.5, '#e8edf4'); panel.addColorStop(1, '#f7f9fc');
  rr(c, 24, 24, CARD_W - 48, CARD_H - 48, 30); c.fillStyle = panel; c.fill();

  // 위: 차 종류 · 번호
  rr(c, 44, 44, 300, 64, 32); c.fillStyle = ty.color; c.fill();
  silhouette(c, v, 60, 52, 86, 48, '#fff');
  c.fillStyle = '#fff'; fitText(c, vn, 180, 32, 850); c.textBaseline = 'middle'; c.fillText(vn, 156, 77);
  c.fillStyle = '#5b6878'; c.font = `700 28px ${FONT}`; c.textAlign = 'right'; c.fillText(cardNumber(meta.id), CARD_W - 52, 77); c.textAlign = 'left';

  // 차 이름 (손글씨 또는 '나만의 ○○')
  rr(c, 44, 122, CARD_W - 88, 116, 22); c.fillStyle = '#fff'; c.fill();
  c.lineWidth = 4; c.strokeStyle = ty.color; c.stroke();
  if (painted.nameCanvas) drawFit(c, painted.nameCanvas, 70, 130, CARD_W - 140, 100);
  else { const s = `나만의 ${vn}`; c.fillStyle = ty.dark; fitText(c, s, CARD_W - 140, 64, 850); c.textAlign = 'center'; c.fillText(s, CARD_W / 2, 182); c.textAlign = 'left'; }

  // 그림: 하늘 + 퍼레이드 배경 + 3D 차
  const wx = 44, wy = 254, ww = CARD_W - 88, wh = 560;
  c.save(); rr(c, wx, wy, ww, wh, 18); c.clip();
  const sky = c.createLinearGradient(0, wy, 0, wy + wh * 0.6); sky.addColorStop(0, SKY[tod][0]); sky.addColorStop(1, SKY[tod][1]);
  c.fillStyle = sky; c.fillRect(wx, wy, ww, wh);
  if (bg) { const k = wh / BG_CROP.h, cw = ww / k; c.drawImage(bg, BG_CROP.x + (BG_CROP.w - cw) / 2, BG_CROP.y, cw, BG_CROP.h, wx, wy, ww, wh); }
  const vg = c.createRadialGradient(CARD_W / 2, wy + wh * 0.72, 40, CARD_W / 2, wy + wh * 0.72, 420); // 차 주변을 살짝 밝게
  vg.addColorStop(0, 'rgba(255,255,255,.28)'); vg.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = vg; c.fillRect(wx, wy, ww, wh);
  // 차: 바퀴 아래(사진에서 가장 아래 칠해진 줄)를 길 위에 맞추고 그림자
  const cw2 = 740, k2 = cw2 / carIm.width, ch2 = carIm.height * k2, foot = wy + 478;
  const [b0, b1, bBottom] = carBounds(carIm);
  const cx0 = CARD_W / 2 - cw2 / 2, cy0 = foot - bBottom * k2;
  const sx = cx0 + ((b0 + b1) / 2) * k2, sw = (b1 - b0) * k2;
  c.save(); c.translate(sx, foot - 4); c.scale(1, 0.16);
  const sh = c.createRadialGradient(0, 0, 0, 0, 0, sw * 0.58); sh.addColorStop(0, 'rgba(0,0,0,.45)'); sh.addColorStop(0.7, 'rgba(0,0,0,.18)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sh; c.beginPath(); c.arc(0, 0, sw * 0.58, 0, Math.PI * 2); c.fill(); c.restore();
  c.drawImage(carIm, cx0, cy0, cw2, ch2);
  c.restore();
  rr(c, wx, wy, ww, wh, 18); c.lineWidth = 7; c.strokeStyle = gold(c, wx, wy, wx + ww, wy + wh); c.stroke();
  sparkle(c, wx + 46, wy + 40, 22); sparkle(c, wx + ww - 60, wy + 70, 16, 0.75); sparkle(c, wx + ww - 110, wy + 34, 10, 0.7);

  // 설명 띠
  rr(c, 64, 830, CARD_W - 128, 58, 29); c.fillStyle = ty.color; c.fill();
  c.fillStyle = '#fff'; fitText(c, ty.desc, CARD_W - 180, 28, 750); c.textAlign = 'center'; c.fillText(ty.desc, CARD_W / 2, 860); c.textAlign = 'left';

  // 이 차에서 할 수 있는 일
  c.fillStyle = ty.color; c.beginPath(); c.arc(70, 934, 16, 0, Math.PI * 2); c.fill();
  sparkle(c, 70, 934, 11, 1);
  c.fillStyle = '#26323f'; c.font = `850 34px ${FONT}`; c.fillText('이 차에서 할 수 있는 일', 98, 935);
  c.strokeStyle = gold(c, 500, 0, CARD_W, 0); c.lineWidth = 4; c.beginPath(); c.moveTo(500, 935); c.lineTo(CARD_W - 48, 935); c.stroke();
  const px = 48, py = 962, pw = CARD_W - 96, ph = 196;
  rr(c, px, py, pw, ph, 20); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#cfd8e3'; c.stroke();
  if (painted.purposeCanvas) drawFit(c, painted.purposeCanvas, px + 24, py + 14, pw - 48, ph - 28);
  else { c.fillStyle = '#8a97a6'; c.font = `700 32px ${FONT}`; c.textAlign = 'center'; c.fillText('어디든 달려가는 나만의 차!', CARD_W / 2, py + ph / 2); c.textAlign = 'left'; }

  // 아래: 전시 · 만든 날
  const d = new Date(meta.t);
  c.fillStyle = '#6b7786'; c.font = `600 24px ${FONT}`;
  c.fillText('도로 위의 상상 · 서울로봇인공지능과학관', 52, 1198);
  c.textAlign = 'right'; c.fillText(`${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`, CARD_W - 52, 1198); c.textAlign = 'left';
  sparkle(c, 30, 30, 16, 0.85); sparkle(c, CARD_W - 34, CARD_H - 34, 18, 0.85); sparkle(c, CARD_W - 28, 300, 10, 0.7); sparkle(c, 26, 980, 9, 0.7);
  return cv;
}
