// 차 도안 원본(sheet-src/차도안-원본.pdf)에서 바꾼 것 — edit-car-sheet.mjs(PDF 만들기)와 extract-car-templates.mjs(치수)가 함께 씀
export const TITLE = '나의 자율주행 자동차 디자인';
// 쪽 순서: PBV ①②, 로보택시 ①②, 배송 트럭 ①②
export const PAGE_SUBTITLES = ['① 겉모습', '② 앞·뒤와 실내', '① 겉모습', '② 앞·뒤와 실내', '① 겉모습', '② 앞·뒤와 짐칸'];
// '내 차 이름' 칸 (테두리 선 가운데 기준, mm). 원본은 x 30~180
export const NAME_BOX = { x0: 45, x1: 165, y0: 33.0, y1: 56.74 };
// ② 아래 '목적' 칸: 세 차 모두 같은 질문, 예시 줄은 없앰. 칸 x 18~192, y 231.6~276.2 (mm), 바탕 rgb(244,248,255)
export const PURPOSE_Q = '이 차에서 우리는 무엇을 할 수 있나요?';
// 앱이 손글씨를 잘라 내는 범위 (질문 아래 ~ 예전 예시 줄 위: 예전에 인쇄한 도안도 같은 범위로 읽힘)
export const PURPOSE_INK = [20, 243.5, 190, 267.5];
