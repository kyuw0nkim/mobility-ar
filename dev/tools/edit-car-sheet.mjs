// 차 도안 PDF 고치기: 원본(sheet-src/차도안-원본.pdf) 위에 바뀐 부분만 덮어 그려 ../RAIM-AR-차도안.pdf를 만든다.
//  - 쪽마다 제목 → '나의 자율주행 자동차 디자인 ① 겉모습' 등으로 통일
//  - ① 부제 아래 전부(이름 칸·옆면)를 EXT_SHIFT만큼 아래로 내려 여백을 줌 (원본 그리기 명령에 이동을 끼워 넣음: stripExterior)
//  - ① 겉모습의 이름 칸 좌우를 줄이고(NAME_BOX) 회색 점선으로, 안내(칸 왼쪽 끝에 맞춤), '내 PBV 이름 (크고 진하게 써요)'는 칸 바깥 위에
//  - ① 옆면의 '차 이름이 들어갈 자리' 칸을 원본 그림에서 지움 (stripExterior)
//  - ② 앞모습(PBV '한쪽 끝')을 빼고 뒷모습을 그 자리로 옮김, 지붕 색 고르기를 크게 (INT_BAND·BACK_MOVE·ROOF_PICK)
//  - ② 실내 칸의 격자무늬 배경과 '사람 1명 크기' 원·글씨를 뺌 (원본 그리기 명령에서 그 부분만 지움)
// 나머지(표식·차 그림·글씨)는 원본 그대로. 글꼴은 원본과 같은 Noto Sans CJK KR (설치 필요: fonts-noto-cjk)
// 사용: node tools/edit-car-sheet.mjs && node tools/extract-car-templates.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib';
import { TITLE, PAGE_SUBTITLES, NAME_BOX, NAME_SLOTS, INT_BAND, BACK_MOVE, ROOF_PICK, TEXT_EDITS, EXT_SHIFT, NAME_BOX_DROP } from './car-sheet-edits.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SRC = process.argv[2] || 'sheet-src/차도안-원본.pdf';
const OUT = process.argv[3] || '../RAIM-AR-차도안.pdf';

const VEH = ['pbv', 'taxi', 'truck'];
const PAGES = PAGE_SUBTITLES.map((sub, i) => ({ sub, ext: sub.startsWith('①'), slots: sub.startsWith('①') ? NAME_SLOTS[i >> 1] : [], vehicle: VEH[i >> 1], n: i + 1 }));
const tmpd = mkdtempSync(join(tmpdir(), 'sheet-'));
// 원본 글씨 줄 자리 (pdftotext): 쪽마다 [{text, bb: [mm]}]
execFileSync('pdftotext', ['-bbox-layout', SRC, join(tmpd, 'bbox.html')]);
const LINES = readFileSync(join(tmpd, 'bbox.html'), 'utf8').split('<page ').slice(1).map((pg) => [...pg.matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)<\/line>/gs)].map((m) => ({
  bb: [1, 2, 3, 4].map((i) => (+m[i] * 25.4) / 72), text: [...m[5].matchAll(/>([^<]+)<\/word>/g)].map((w) => w[1]).join(' '),
})));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
// TEXT_EDITS: 줄을 흰색으로 덮고 새 글 (글자 크기 = 줄 높이 / 1.45, 기준선 = 위 + 0.81 × 줄 높이: 원본 제목 7mm로 맞춘 값)
function textEdits({ ext, vehicle, n }) {
  let s = '';
  for (const e of TEXT_EDITS) {
    if (e.page !== (ext ? 'ext' : 'int') || (e.vehicle && e.vehicle !== vehicle)) continue;
    const lines = LINES[n - 1].filter((l) => e.re.test(l.text));
    if (!lines.length) throw new Error(`${n}쪽: '${e.re}' 줄을 못 찾았어요`);
    lines.sort((a, b) => a.bb[1] - b.bb[1]);
    for (const [li, { bb: [ox0, oy0, ox1, y1] }] of lines.entries()) {
      const dx = (e.shift && e.shift[vehicle] && e.shift[vehicle][li]) || 0, x0 = ox0 + dx, x1 = ox1 + dx;
      let y0 = oy0;
      const h = y1 - y0, dy = ext && !e.fixed ? EXT_SHIFT : 0; // ① 부제 아래 글은 내려간 자리에
      y0 += dy;
      if (e.bg !== 'none') s += `<rect x="${x0 - 0.5}" y="${y0 - 0.2}" width="${x1 - x0 + 1}" height="${h + 0.4}" fill="${e.bg || '#fff'}"/>`;
      if (e.text) s += `<text x="${e.center ? (x0 + x1) / 2 : x0}" y="${y0 + 0.81 * h}"${e.center ? ' text-anchor="middle"' : ''} font-family='${FONT}' font-weight="${e.weight || 400}" font-size="${(h / 1.45).toFixed(2)}" fill="${e.color}">${esc(e.text)}</text>`;
    }
  }
  return s;
}
// 원본 쪽의 한 부분(mm 네모)을 600dpi 그림으로 (뒷모습 옮기기용)
function cropPng(n, [x0, y0, x1, y1]) {
  const d = 600 / 25.4, f = join(tmpd, `c${n}`);
  execFileSync('pdftoppm', ['-r', '600', '-f', String(n), '-l', String(n), '-x', String(Math.round(x0 * d)), '-y', String(Math.round(y0 * d)), '-W', String(Math.round((x1 - x0) * d)), '-H', String(Math.round((y1 - y0) * d)), '-png', '-singlefile', STRIPPED, f]);
  return 'data:image/png;base64,' + readFileSync(f + '.png').toString('base64');
}
// 원본 치수 (mm): 제목 기준선 18.14, 7mm 굵게 #333. 이름 칸 x 30~180, y 33.0~56.74, 모서리 4, 테두리 0.7 점선 3/2
const FONT = '"Noto Sans CJK KR", "Noto Sans KR", sans-serif';

function overlay({ sub, ext, slots, vehicle, n }) {
  const nb = NAME_BOX;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">`;
  s += textEdits({ ext, vehicle, n });
  // 제목: 원본 제목을 흰색으로 덮고 새로 씀 (네 귀퉁이 표식은 x 8~20, 190~202라 건드리지 않음)
  s += `<rect x="21.5" y="8.4" width="167" height="12.8" fill="#fff"/>`;
  s += `<text x="105" y="18.14" text-anchor="middle" font-family='${FONT}' font-weight="700" font-size="7" fill="#333">${TITLE} ${sub}</text>`;
  if (ext) {
    s += `<rect x="28.6" y="${31.6 + EXT_SHIFT}" width="152.8" height="26.6" fill="#fff"/>`;
    s += `<rect x="${nb.x0}" y="${nb.y0 + EXT_SHIFT + NAME_BOX_DROP}" width="${nb.x1 - nb.x0}" height="${nb.y1 - nb.y0}" rx="4" fill="#fff" stroke="#999" stroke-width="0.7" stroke-dasharray="3 2"/>`;
    // 안내 글은 점선 칸 바깥(위)에: 칸 안은 이름만 쓰는 빈 칸
    s += `<text x="${nb.x0 - 0.2}" y="${30.3 + EXT_SHIFT}" font-family='${FONT}' font-weight="700" font-size="4.2" fill="#000">내 PBV 이름 <tspan font-weight="400" font-size="3.6">(크고 진하게 써요)</tspan></text>`;
    // 옆면 이름 자리 칸: 점선 두께(0.5mm)까지 흰색으로 덮음 (그 자리는 흰 차체라 그대로 '그리는 곳'이 됨)
  } else {
    // ② 앞·뒤: 띠를 흰색으로 덮고 → 뒷모습만 왼쪽으로 옮겨 그림 → 오른쪽에 큰 지붕 색 칸
    const [bx0, by0, bx1, by1] = INT_BAND, mv = BACK_MOVE[vehicle], [cx0, cy0, cx1, cy1] = mv.box;
    s += `<rect x="${bx0}" y="${by0}" width="${bx1 - bx0}" height="${by1 - by0}" fill="#fff"/>`;
    s += `<image x="${cx0 + mv.dx}" y="${cy0}" width="${cx1 - cx0}" height="${cy1 - cy0}" href="${cropPng(n, mv.box)}" preserveAspectRatio="none"/>`;
    const lx = (cx0 + cx1) / 2 + mv.dx;
    s += `<rect x="${cx0 + mv.dx}" y="${cy0}" width="${cx1 - cx0}" height="7.5" fill="#fff"/>`;
    s += `<text x="${lx}" y="33.6" text-anchor="middle" font-family='${FONT}' font-weight="700" font-size="4" fill="#333">${mv.label}</text>`;
    s += `<text x="${lx}" y="39" text-anchor="middle" font-family='${FONT}' font-weight="400" font-size="2.8" fill="#888">${vehicle === 'pbv' ? '다른 쪽 끝' : '앞모습'}에는 내 차 이름이 들어가요</text>`;
    s += `<text x="137" y="37" text-anchor="middle" font-family='${FONT}' font-weight="700" font-size="5.5" fill="#333">지붕 색 고르기</text>`;
    s += `<text x="137" y="44" text-anchor="middle" font-family='${FONT}' font-weight="400" font-size="3.6" fill="#666">마음에 드는 색 하나에 ✓ 해요</text>`;
    for (const p of ROOF_PICK) {
      const [x0, y0, x1, y1] = p.circle, [qx0, qy0, qx1, qy1] = p.box;
      s += `<circle cx="${(x0 + x1) / 2}" cy="${(y0 + y1) / 2}" r="${(x1 - x0) / 2}" fill="${p.color}" stroke="#222" stroke-width="0.35"/>`;
      s += `<rect x="${qx0}" y="${qy0}" width="${qx1 - qx0}" height="${qy1 - qy0}" rx="1" fill="none" stroke="#222" stroke-width="0.5"/>`;
    }
  }
  return s + '</svg>';
}

// ② 실내 칸(2·4·6쪽)에서 지울 것: 연한 베이지 격자선 + (PBV·로보택시) '사람 1명 크기' 회색 원과 글씨. 칸 테두리·문 표시는 그대로
const GRID = /^(?:q 1 0 0 1 0 0 cm\n[\d.]+ [\d.]+ m [\d.]+ [\d.]+ l S Q\n)+/; // 격자 색을 정한 바로 뒤에 이어진 선들만
const PERSON = /(0\.733333 0\.733333 0\.733333 RG 1\.417323 w\n\[\] 0\.0 d\n)q 1 0 0 1 0 0 cm\n[\s\S]*?S Q\n0\.733333 0\.733333 0\.733333 rg BT\n[\s\S]*?ET\n/;
const GRID_COLOR = '0.901961 0.882353 0.839216 RG 0.850394 w\n';
const CREAM = '1 0.992157 0.968627 rg'; // 실내 칸 바탕 (연한 크림) → 흰색
// PBV 실내 칸 아래 '문 (타고 내리는 곳)': 테두리를 끊는 흰 선 + 파란 점선 + 파란 글씨
const DOOR = /1 1 1 RG [\d.]+ w\nq 1 0 0 1 0 0 cm\n[\d. ]+m [\d. ]+l S Q\n0\.184314 0\.490196 0\.882353 RG [\s\S]*?0\.184314 0\.490196 0\.882353 rg BT\n[\s\S]*?ET\n/;
// ① 옆면: '차 이름이 들어갈 자리' 칸(주황 점선·안내 글씨)과 '여기에 자유롭게 그려요', 원래 창문 글씨를 원본에서 지움
// (흰 네모로 덮으면 바퀴 덮개 위쪽이 같이 가려져서). 점선 설정은 남겨 다음 그림이 그대로 그려지게
const SLOT = /(0\.878431 0\.658824 0 RG(?: 1\.417323 w\n| )\[ 5\.669291 4\.251969\] 0 d\n)q 1 0 0 1 0 0 cm\n[^]*?S Q\n0\.788235 0\.65098 0\.25098 rg BT\n[^]*?ET\n0\.733333 0\.733333 0\.733333 rg BT\n[^]*?ET\n/g;
const NAME_BOX_START = '1 0.992157 0.94902 rg 0.878431 0.658824 0 RG 1.984252 w\n'; // 원본 '내 차 이름' 칸 (연노랑 바탕·주황 점선) 그리기 시작
const WIN_LABEL = /0\.254902 0\.329412 0\.419608 rg BT\n[^]*?ET\n/g;
function stripExterior(page, i, doc) {
  const ref = page.node.Contents();
  const stream = doc.context.lookup(ref.asArray ? ref.asArray()[0] : ref);
  let txt = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
  const ns = (txt.match(SLOT) || []).length, nw = (txt.match(WIN_LABEL) || []).length;
  if (ns !== 2 || nw !== 2) throw new Error(`${i + 1}쪽: 이름 자리 ${ns}개, 창문 글씨 ${nw}개 (2개씩이어야 해요)`);
  txt = txt.replace(SLOT, '$1').replace(WIN_LABEL, '');
  // 부제 글씨 바로 뒤(이름 칸 그리기 앞)에 아래로 이동을 끼워 넣음: 이름 칸·옆면 두 장이 함께 내려감 (표식·제목·부제는 그대로). 줄 좌표는 아래로 갈수록 커짐(pt)
  if (!txt.includes(NAME_BOX_START)) throw new Error(`${i + 1}쪽: 이름 칸 그리기 시작을 못 찾았어요`);
  // (원본은 그리기 묶음이 '\nQ q\n'로 끊겨 있어서 이동이 풀림 → 끊길 때마다 다시 끼워 넣음)
  const MOVE = `1 0 0 1 0 ${((EXT_SHIFT * 72) / 25.4).toFixed(3)} cm\n`, at = txt.indexOf(NAME_BOX_START);
  txt = txt.slice(0, at) + MOVE + txt.slice(at).split('\nQ q\n').join('\nQ q\n' + MOVE);
  console.log(`${i + 1}쪽: 옆면 이름 자리·안내 글씨·창문 글씨 지움`);
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(Buffer.from(txt, 'latin1'))));
}
function stripInterior(doc) {
  doc.getPages().forEach((page, i) => {
    if (PAGES[i].ext) return stripExterior(page, i, doc);
    const ref = page.node.Contents();
    const stream = doc.context.lookup(ref.asArray ? ref.asArray()[0] : ref);
    let txt = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    if (!txt.includes(CREAM)) throw new Error(`${i + 1}쪽: 실내 바탕색을 못 찾았어요`);
    txt = txt.split(CREAM).join('1 1 1 rg');
    const at = txt.indexOf(GRID_COLOR);
    if (at < 0) throw new Error(`${i + 1}쪽: 격자선을 못 찾았어요 (원본이 바뀌었나요?)`);
    let head = txt.slice(0, at + GRID_COLOR.length);
    let rest = txt.slice(at + GRID_COLOR.length);
    const n = (rest.match(GRID) || [''])[0].split('S Q').length - 1;
    if (n < 10) throw new Error(`${i + 1}쪽: 격자선 ${n}개만 찾았어요`);
    rest = rest.replace(GRID, '');
    const hadPerson = PERSON.test(rest);
    if (PAGES[i].vehicle !== 'truck' && !hadPerson) throw new Error(`${i + 1}쪽: '사람 1명 크기' 원을 못 찾았어요`);
    rest = rest.replace(PERSON, '$1');
    if (PAGES[i].vehicle === 'pbv') {
      if (!DOOR.test(rest)) throw new Error(`${i + 1}쪽: 문 표시를 못 찾았어요`);
      rest = rest.replace(DOOR, '');
    }
    if (PAGES[i].vehicle === 'truck') {
      // '짐칸 문', '(센서·컴퓨터)', '← 짐 싣는 문' 글씨
      const TRUCK_TXT = [/0\.733333 0\.733333 0\.733333 rg BT\n8\.503906 0 0 -8\.503906 324\.640625 162\.192391 Tm\n[^]*?ET\n/, /8\.503906 0 0 -8\.503906 435\.59375 481\.208016 Tm\n\/f-1-0 1 Tf\n\[<[0-9a-f]+>\]TJ\n/, /0\.184314 0\.490196 0\.882353 rg BT\n9\.071289 0 0 -9\.071289 59\.527344 616\.589505 Tm\n[^]*?ET\n/];
      for (const re of TRUCK_TXT) { if (re.test(head)) { head = head.replace(re, ''); continue; } if (!re.test(rest)) throw new Error(`${i + 1}쪽: 트럭 글씨를 못 찾았어요 ${re}`); rest = rest.replace(re, ''); }
    }
    console.log(`${i + 1}쪽: 격자선 ${n}개${hadPerson ? ', 사람 1명 크기 원·글씨' : ''} 지움`);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(Buffer.from(head + rest, 'latin1'))));
  });
}

const doc = await PDFDocument.load(readFileSync(SRC));
stripInterior(doc);
const STRIPPED = join(tmpd, 'stripped.pdf');
writeFileSync(STRIPPED, await doc.save());
const b = await chromium.launch();
const p = await b.newPage();
const html = `<!doctype html><meta charset="utf-8"><style>@page{size:210mm 297mm;margin:0}html,body{margin:0}.pg{width:210mm;height:297mm;break-after:page;overflow:hidden}.pg svg{display:block}</style>` +
  PAGES.map((pg) => `<div class="pg">${overlay(pg)}</div>`).join('');
await p.setContent(html, { waitUntil: 'load' });
await p.evaluate(() => document.fonts.ready);
const ovBytes = await p.pdf({ preferCSSPageSize: true, printBackground: true });
await b.close();

const ov = await PDFDocument.load(ovBytes);
const pages = doc.getPages();
const embedded = await doc.embedPdf(ov, PAGES.map((_, i) => i));
pages.forEach((page, i) => {
  const { width, height } = page.getSize();
  page.drawPage(embedded[i], { x: 0, y: 0, width, height });
});
doc.setTitle(TITLE);
writeFileSync(OUT, await doc.save());
console.log(OUT, pages.length, '쪽');
