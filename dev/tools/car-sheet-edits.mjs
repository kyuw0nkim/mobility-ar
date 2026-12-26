// 차 도안 원본(sheet-src/차도안-원본.pdf)에서 바꾼 것 — edit-car-sheet.mjs(PDF 만들기)와 extract-car-templates.mjs(치수)가 함께 씀
export const TITLE = '나만의 PBV 디자인하기';
// 쪽 순서: PBV ①②, 로보택시 ①②, 배송 트럭 ①②
export const PAGE_SUBTITLES = ['① 겉모습', '② 뒷모습과 실내', '① 겉모습', '② 뒷모습과 실내', '① 겉모습', '② 뒷모습과 실내'];
// ① 겉모습: 부제(흰 부분에 색칠하고…) 아래 전부(이름 칸·옆면 두 장)를 이만큼(mm) 아래로 내려 안내 글 위에 여백을 줌
export const EXT_SHIFT = 5;
// 이름 칸만 더 내리는 양(mm): 칸 위 안내 글('내 PBV 이름')과 칸 사이 여백
export const NAME_BOX_DROP = 2;
// '내 차 이름' 칸 (테두리 선 가운데 기준, mm). 원본은 x 30~180. 위치는 원본 기준(내리기 전)
export const NAME_BOX = { x0: 45, x1: 165, y0: 33.0, y1: 56.74 };
// 옆면의 '차 이름이 들어갈 자리' 칸(연노랑 바탕·주황 점선·안내 글씨)은 인쇄용에서 지움 (흰 종이로 덮음).
// 앱은 같은 자리(원본에서 읽은 nameSlot)에 이름을 넣음. ①쪽(PBV·로보택시·배송 트럭)마다 [오른쪽, 왼쪽] 옆면, mm (테두리 선 바깥까지)
export const NAME_SLOTS = [
  [[56.2, 104.77, 153.54, 116.66], [56.2, 205.52, 153.54, 217.42]],
  [[60.68, 108.97, 135.11, 117.7], [74.63, 203.76, 149.07, 212.48]],
  [[39.95, 80.56, 129.84, 93.55], [79.9, 182.44, 169.79, 195.42]],
];

// ② 앞·뒤 쪽 (2026-12-17): 앞모습(PBV는 '한쪽 끝')을 빼고 — 3D 차의 앞면에는 '내 차 이름'이 들어감 —
// 뒷모습(PBV '반대쪽 끝')을 앞모습 자리로 옮기고, 비는 오른쪽에 '지붕 색 고르기'를 크게.
// BAND: 원본에서 앞·뒤 모습과 지붕 색 칸이 있던 띠 (흰 종이로 덮고 새로 그림), mm
export const INT_BAND = [12, 27, 204, 101];
// 뒷모습을 옮기는 양(mm, 왼쪽으로)과 옮기는 네모(원본 자리, 이름표·바퀴 포함): 차마다 [앞모습 x0 − 뒷모습 x0]
export const BACK_MOVE = {
  pbv: { dx: 20.7 - 84.62, box: [78.62, 28, 145.1, 101], label: '반대쪽 끝' },
  taxi: { dx: 19.97 - 83.9, box: [77.9, 28, 145.83, 101], label: '뒷모습' },
  truck: { dx: 23.83 - 87.76, box: [81.76, 28, 141.97, 101], label: '뒷모습' },
};
// 새 지붕 색 칸: 3열 × 2줄, 원 지름 16mm, ✓ 칸 9mm (원 오른쪽). 색 순서는 원본과 같음
export const ROOF_COLORS = ['#2a3444', '#e2453c', '#f5b700', '#3aa655', '#2f7de1', '#ff9fb2'];
export const ROOF_PICK = ROOF_COLORS.map((color, i) => {
  const cx = 100 + (i % 3) * 37, cy = 64 + Math.floor(i / 3) * 24, r = 8;
  return { color, circle: [cx - r, cy - r, cx + r, cy + r], box: [cx + r + 2.5, cy - 4.5, cx + r + 11.5, cy + 4.5] };
});

// 차 이름 (앱·도안에서 부르는 이름)
export const VEHICLE_NAMES = { pbv: 'PBV (셔틀형)', taxi: '택시 (승용형)', truck: '트럭 (화물형)' };
// 원본 글씨 바꾸기 (2026-12-17): 원본에서 그 줄을 찾아(정규식) 흰색으로 덮고 새 글을 같은 자리·크기로. text가 ''이면 지우기만.
// page: 'ext' | 'int', vehicle: 없으면 모든 차. center: 원래 줄 가운데에 맞춰 씀 (없으면 왼쪽 맞춤)
export const INT_DESC = {
  pbv: '앞뒤 구분 없이 양쪽으로 달리는 차예요. 운전석이 없는 차에 좌석, 휠체어 자리, 책장, 테이블, 침대... 무엇이든 그려요!',
  taxi: '운전대가 없는 승용차예요. 좌석을 마주보게 놓을까요? 원하는 것을 무엇이든 그려요!',
  truck: '우리 PBV는 무엇을 싣고 달릴까요? 원하는 것을 무엇이든 그려요!',
};
export const TEXT_EDITS = [
  { page: 'ext', re: /^흰 부분에 색칠하고/, text: '흰 부분에 색칠하고 그림을 그려요. 네 귀퉁이의 검은 무늬는 가리면 안돼요!', color: '#666', center: true, fixed: true },
  // 택시는 창문 기둥이 글 한가운데를 지나가서 기둥 위 글씨가 3D 차에 보였음 → 가장 넓은 창(기둥 뒤쪽) 안으로 옮김.
  // shift: 그 차의 줄마다(위에서부터: 오른쪽 옆면, 왼쪽 옆면) 가로로 옮기는 mm
  { page: 'ext', re: /^창문/, text: '창문 (칠해도 안보여요)', color: 'rgb(65,84,107)', center: true, bg: 'none', shift: { taxi: [16, -15] } },
  { page: 'ext', re: /^여기에 자유롭게 그려요/, text: '', bg: 'none' },
  { page: 'int', re: /^(실내|짐칸) \(위에서/, text: '실내 (위에서 내려다본 모습)', weight: 700, color: '#333' },
  ...Object.entries(INT_DESC).map(([vehicle, text]) => ({ page: 'int', vehicle, re: /^(앞뒤 구분 없이|운전대가 없는|무엇을 싣고)/, text, color: '#666' })),
  { page: 'int', re: /^우리 .*(인가요|나요)\?$/, text: '우리 PBV는 누구를, 무엇을 위한 차인가요?', weight: 700, color: '#333', bg: 'rgb(244,248,255)' },
  { page: 'int', re: /^예\)/, text: '', bg: 'rgb(244,248,255)' },
];
