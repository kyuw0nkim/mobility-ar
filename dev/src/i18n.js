// 관람객 화면 영어 버전: 첫 화면 오른쪽 위 [KOR | ENG]로 고름 (관리자 화면은 한국어 그대로)
//  - 바뀌지 않는 글: HTML에 data-en="영어"(안쪽 HTML) · data-en-label="영어"(aria-label·alt·title)
//  - JS가 넣는 글: t('한국어 문장', { 이름: 값 }) — 아래 EN 표에서 같은 한국어 문장을 찾아 영어로. 없으면 한국어 그대로
//  - bind(요소, () => 글): 언어를 바꾸면 그 요소의 글을 다시 만들어 넣음 (화면에 떠 있는 안내도 바로 바뀜)
// 문장 안의 {이름}은 vars의 값(함수면 그때 불러서)으로 바뀜.
import { CAR_TEMPLATES } from './car-templates.js';

let lang = 'ko';
const listeners = [];
export const getLang = () => lang;
export const isEn = () => lang === 'en';
export const onLang = (fn) => listeners.push(fn);

// 차 이름 (도안 템플릿의 한국어 이름 → 영어)
const VEHICLE_EN = { pbv: 'PBV (Shuttle)', taxi: 'Taxi (Passenger)', truck: 'Truck (Cargo)' };
export const vehicleName = (key) => (lang === 'en' ? VEHICLE_EN[key] || 'car' : (CAR_TEMPLATES[key] ? CAR_TEMPLATES[key].name : '차'));

// 받침에 따라 조사 고르기: josa('실내', '은', '는') → '는'. 받침 ㄹ이면 '로'(으로/로). 영어에서는 빈 글
export function josa(w, a, b) {
  if (lang === 'en') return '';
  const c = w.charCodeAt(w.length - 1) - 0xac00;
  if (c < 0 || c > 11171) return a;
  const jong = c % 28;
  if (a === '으로') return jong && jong !== 8 ? a : b;
  return jong ? a : b;
}

export function t(ko, vars) {
  let s = lang === 'en' && Object.prototype.hasOwnProperty.call(EN, ko) ? EN[ko] : ko;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(typeof vars[k] === 'function' ? vars[k]() : vars[k]) : m));
  return s;
}

const bound = new Map(); // 요소 → { fn, html }
const elOf = (el) => (typeof el === 'string' ? document.getElementById(el) : el);
function paint(el, { fn, html }) {
  const s = fn();
  if (html) { if (el.innerHTML !== s) el.innerHTML = s; } else if (el.textContent !== s) el.textContent = s;
}
// 요소의 글을 fn()으로 채우고, 언어가 바뀌면 다시 채움
export function bind(el, fn, html = false) {
  el = elOf(el);
  if (!el) return;
  const b = { fn, html };
  bound.set(el, b);
  paint(el, b);
}
// 한 문장짜리: tx('startMsg', '한국어 문장', vars)
export const tx = (el, ko, vars, html = false) => bind(el, () => t(ko, vars), html);

const koAttrs = new WeakMap(); // data-en-label 요소의 한국어 aria-label·alt·title
export function setLang(l) {
  lang = l === 'en' ? 'en' : 'ko';
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-lang-root]')) el.lang = lang;
  for (const el of document.querySelectorAll('[data-en]')) {
    if (el.dataset.ko === undefined) el.dataset.ko = el.innerHTML;
    el.innerHTML = lang === 'en' ? el.dataset.en : el.dataset.ko;
  }
  for (const el of document.querySelectorAll('[data-en-label]')) {
    if (!koAttrs.has(el)) koAttrs.set(el, Object.fromEntries(['aria-label', 'alt', 'title'].filter((a) => el.hasAttribute(a)).map((a) => [a, el.getAttribute(a)])));
    for (const [a, ko] of Object.entries(koAttrs.get(el))) el.setAttribute(a, lang === 'en' ? el.dataset.enLabel : ko);
  }
  for (const [el, b] of bound) { if (el.isConnected) paint(el, b); else bound.delete(el); }
  for (const b of document.querySelectorAll('[data-set-lang]')) b.setAttribute('aria-pressed', String(b.dataset.setLang === lang));
  for (const fn of listeners) fn(lang);
}

// [KOR | ENG] 버튼 묶음: <div class="lang-switch"><button data-set-lang="ko">KOR</button><button data-set-lang="en">ENG</button></div>
export function wireLangSwitch(onPick) {
  for (const b of document.querySelectorAll('[data-set-lang]')) {
    b.addEventListener('click', () => { setLang(b.dataset.setLang); if (onPick) onPick(lang); });
  }
  setLang(lang);
}

// ───── 한국어 → 영어 ─────
const EN = {
  // 시작 버튼·시작 오류
  '시작하기': 'Start',
  '이 차로 달리기': 'Drive this car',
  'AR 시작 중…': 'Starting AR…',
  'AR 실행 중': 'AR running',
  '잠시만요…': 'One moment…',
  '표식을 알아보는 기능을 불러오지 못했어요.\n새로 고침해 보고, 그래도 안 되면 직원에게 알려 주세요.': "Couldn't load the marker reader.\nTry refreshing. If it still doesn't work, please tell a staff member.",
  'https로 시작하는 주소에서 열어야 AR을 쓸 수 있어요.': 'AR only works on an address that starts with https.',
  '이 기기에서는 AR을 쓸 수 없어요.\n갤럭시 태블릿의 Chrome에서 열어 주세요.': "AR isn't available on this device.\nPlease open it in Chrome on a Galaxy tablet.",
  '아직 자동차가 달릴 길이 준비되지 않았어요. 직원에게 알려 주세요.': "The road for the cars isn't ready yet. Please tell a staff member.",
  '앞서 쓰던 AR을 정리하고 있어요. 잠시 뒤 다시 눌러 주세요.': 'Still closing the last AR session. Please try again in a moment.',
  '카메라를 쓸 수 있게 허용해 주세요.\n다시 누른 뒤 권한을 묻는 창이 뜨면 [허용]을 눌러요.': 'Please allow camera access.\nTap again, and when asked for permission, tap [Allow].',
  '이 기기에서는 AR을 시작할 수 없어요. 직원에게 알려 주세요.': "AR can't start on this device. Please tell a staff member.",
  'AR을 시작하지 못했어요. 다시 눌러 주세요.': "AR didn't start. Please tap again.",
  '화면을 다시 준비하고 있어요. 잠시 뒤 다시 눌러 주세요.': 'Getting the screen ready again. Please tap again in a moment.',
  'AR이 열리지 않아요. 다시 눌러 주세요.\n계속 안 되면 Chrome을 완전히 닫았다가 다시 열어 주세요.': "AR won't open. Please tap again.\nIf it keeps failing, fully close Chrome and open it again.",
  'AR을 준비하다 문제가 생겼어요. 다시 눌러 주세요.': 'Something went wrong while starting AR. Please tap again.',

  // 도안 스캔
  '① 겉모습': '① Outside',
  '② 뒷모습과 실내': '② Back & Inside',
  '겉모습': 'Outside',
  '뒷모습과 실내': 'Back & Inside',
  '나만의 차 확인': 'Check my car',
  '유아용 도안': 'Kids sheet',
  '{n}단계': 'Step {n}',
  '(완료)': '(done)',
  '{car} 도안': '{car} sheet',
  '이 한 장으로 완성': 'Finish with this sheet',
  '도안 없이 기본 차로': 'Use a plain car',
  '네 모서리의 검은 무늬 4개가\n모두 보이게 비춰 주세요': 'Show the camera all 4 black\npatterns in the corners',
  '도안 한 장을 비춰 주세요': 'Show the camera one sheet',
  '{how}\n어느 장부터 해도 괜찮아요': '{how}\nYou can start with either sheet',
  '좋아요! 이제 {page} 장을 비춰 주세요': 'Great! Now show the {page} sheet',
  '표식을 알아보는 기능을 불러오지 못했어요': "Couldn't load the marker reader",
  '[도안 없이 기본 차로]로 계속할 수 있어요': 'You can keep going with [Use a plain car]',
  '카메라를 켜는 중이에요…': 'Turning on the camera…',
  '잠깐만 기다려 주세요': 'Please wait a moment',
  '카메라를 열 수 없어요': "Can't open the camera",
  '카메라 사용을 허용했는지 확인해 주세요\n[도안 없이 기본 차로]로 계속할 수도 있어요': 'Please check that camera access is allowed\nYou can also keep going with [Use a plain car]',
  '{what}{josa} 이미 찍었어요': 'Already got {what}',
  '다른 장을 비춰 주세요\n다시 찍으려면 [찍기]를 눌러요': 'Show the other sheet\nTo take it again, tap [Snap]',
  '{what}{josa} 찾았어요!': 'Found {what}!',
  '그대로 잠깐만 들고 있으면 저절로 찍혀요': 'Hold still for a moment and it snaps by itself',
  '흔들리지 않게 잠깐만 멈춰 주세요': 'Hold steady for a moment',
  '{what}: 무늬를 3개 찾았어요': '{what}: found 3 patterns',
  '하나 더 보이게 하거나 [찍기]를 눌러요': 'Show one more, or tap [Snap]',
  '네 모서리가 모두 보이게 비춰 주세요': 'Show all four corners',
  '{what}: 무늬를 {n}개 찾았어요 (4개 필요)\n종이를 조금 더 멀리 두고 비춰 보세요': '{what}: found {n} of 4 patterns\nTry holding the tablet a little farther from the paper',
  '찍었어요!': 'Got it!',
  '그림을 반듯하게 펴는 중이에요…': 'Straightening your drawing…',
  '{car} 도안으로 새로 시작해요': 'Starting over with the {car} sheet',
  '나만의 차를 만드는 중이에요…': 'Building your car…',

  // 미리보기
  '나만의 {car} 완성!': 'Your {car} is ready!',
  '기본 {car}{josa} 달려요': "You'll drive a plain {car}",
  '지붕 닫기': 'Close roof',
  '안쪽 보기': 'Look inside',

  // 가로로 돌리기
  '좋아요! 이제 달려 볼까요?': "Great! Ready to drive?",
  '태블릿을 가로로 돌려 주세요': 'Please turn the tablet sideways',

  // AR 안내
  '검은 네모 표식 2개를 함께 비춰 주세요': 'Point the camera at 2 black square markers together',
  '검은 네모 표식을 비춰 주세요': 'Point the camera at a black square marker',
  '알겠어요': 'Got it',
  '다음': 'Next',
  '내 PBV가 도로를 달리고 있어요': 'Your PBV is driving on the road',
  'PBV에 다가가면 지붕이 열려요': 'Get close to the PBV and its roof opens',
  '도로에 태블릿을 비춰보며 내 PBV를 찾아봐요': 'Point the tablet at the road and find your PBV',
  '도로를 달리는 PBV를 따라가보세요.<br>내 PBV의 실내는 어떨까요?': 'Follow the PBV as it drives along the road.<br>What does the inside of your PBV look like?',
  '도로 가장자리에 붙은 검은 네모 표식 2개가<br>화면에 같이 들어오게 담아요. 알아보면 내 차가 나타나요.': 'Get 2 of the black square markers along the road edge<br>on the screen together. Then your car appears.',
  '도로 가장자리에 붙은 검은 네모 표식을<br>화면에 담아요. 알아보면 내 차가 나타나요.': 'Point the camera at a black square marker<br>along the road edge. Then your car appears.',
  '태블릿을 조금 더 천천히 움직여 주세요': 'Please move the tablet a little more slowly',
  '도로 가장자리의 검은 네모 표식 2개가 함께 보이게 화면에 담아 주세요. 알아보면 내 차가 나타나요': 'Get 2 black square markers on the road edge on the screen together. Then your car appears',
  '도로 가장자리의 검은 네모 표식을 화면에 담아 주세요. 알아보면 내 차가 나타나요': 'Point at a black square marker on the road edge. Then your car appears',
  '아직 준비 중이에요. 직원에게 알려 주세요': 'Not ready yet. Please tell a staff member',
  '바리케이드 앞에서 멈췄어요. 바리케이드를 치우면 다시 출발해요': 'Stopped at the barricade. Move it away and the car drives again',
  '바리케이드를 알아보고 속도를 줄이고 있어요': 'Saw the barricade and is slowing down',
  '차가 길에서 벗어나 보이면 도로 가장자리의 검은 네모 표식을 잠깐 비춰 주세요': 'If the car looks off the road, briefly point at a black square marker on the road edge',
  '조금 뒤로 물러나 검은 네모 표식 2개가 함께 보이게 비추면 차가 더 정확히 달려요': 'Step back a little so 2 black square markers show together, and the car drives more accurately',
  '자율주행차가 달리고 있어요. 길 위에 바리케이드를 세워 보세요': 'The self-driving car is on its way. Try putting a barricade on the road',
  '자율주행차가 달리고 있어요': 'The self-driving car is on its way',
  '위치를 다시 맞출게요. 도로 가장자리의 검은 네모 표식 2개가 함께 보이게 비춰 주세요': "Let's line up again. Point at 2 black square markers on the road edge together",

  // 내 차 자랑하기
  '나만의 {car}, 멋지게 달렸어요!': 'Your {car} drove great!',
  '내 차 자랑하기': 'Show off my car',
  '보내는 중…': 'Sending…',
  '다시 보내기': 'Send again',
  '{n}일 동안 볼 수 있어요': 'You can see it for {n} days',
  '잠깐 뒤에 다시 눌러 주세요.': 'Please tap again in a moment.',
  '지금은 보내지 못했어요. 다시 눌러 보고, 안 되면 직원에게 알려 주세요.': "Couldn't send it right now. Tap again, and if it still fails, please tell a staff member.",

  // 집에서 보기 (car.html)
  '서울로봇인공지능과학관': 'Seoul Robot & AI Museum',
  '차를 찾을 수 없어요': "Can't find this car",
  'QR 코드를 다시 찍어 주세요.': 'Please scan the QR code again.',
  '불러오지 못했어요': "Couldn't load it",
  '인터넷 연결을 확인하고 다시 열어 주세요.': 'Check your internet connection and open it again.',
  '이 차는 이제 볼 수 없어요': 'This car is no longer available',
  '전시에서 만든 차는 {n}일 동안만 볼 수 있어요. 또 놀러 와 주세요!': 'Cars made at the exhibition can be seen for {n} days only. Come visit us again!',
  '잠시 뒤 다시 열어 주세요.': 'Please open it again in a moment.',
  '손가락으로 돌려 보세요': 'Spin it with your finger',
  '사진 저장': 'Save photo',
  '사진 만드는 중…': 'Making photo…',
  '사진을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.': "Couldn't make the photo. Please try again in a moment.",
  '{y}년 {m}월 {d}일 전시에서 직접 색칠하고 스캔해서 만든 차예요. 자율주행 도로를 멋지게 달렸어요!': 'You colored and scanned this car yourself at the exhibition on {date}. It drove the self-driving road beautifully!',
  '이 페이지는 {n}일 더 볼 수 있어요. 사진으로 저장해 두세요.': 'This page stays up for {n} more days. Save it as a photo!',
  '나만의 {car}': 'My {car}',
  '차 이름': 'Car name',
  '겉모습 도안': 'Outside sheet',
  '뒷모습과 실내 도안': 'Back & inside sheet',
  '차를 불러오는 중이에요…': 'Loading your car…',
  '나만의 차': 'My car',
  '차': 'car',
};
