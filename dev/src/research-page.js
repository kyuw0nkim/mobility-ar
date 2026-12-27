// 연구 데이터 받기 화면 (research.html): tools/research-export.mjs와 같은 일을 브라우저에서 → ZIP 하나로 받음
// ZIP 안은 내려받기 명령의 research-data/ 폴더와 똑같은 모양 (raw/*.jsonl, *.csv, images/, diorama.json)
// 그래서 풀어 둔 폴더에서 명령(--out)이나 research-plots.py를 그대로 이어 쓸 수 있음
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { RAW_KINDS, buildTables, mergeLines, parseStaff } from './research-table.js';

const $ = (id) => document.getElementById(id);
const DIR = 'research-data/';
const PAGE = { visit: 150, home: 1000, show: 1000, cars: 1000 }; // tools/research-export.mjs의 PAGE와 같게 (Vercel 응답 4.5MB 상한)
const IMG = { ext: 'jpg', int: 'jpg', name: 'png' };
const KEY = 'raim-research-token';
let token = '';
let base = null; // 지금 갖고 있는 전체 (지난번 ZIP 또는 방금 만든 ZIP): Map(ZIP 안 경로(DIR 뒤) → 바이트)
let lastFresh = null; // 방금 서버에서 받은 것 (서버 비우기 때 씀)

const api = async (a, opt = {}) => {
  const r = await fetch(`api/show?a=${a}`, { ...opt, headers: { Authorization: `Bearer ${token}`, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store' });
  if (r.status === 403) throw new Error('암호가 맞지 않아요.');
  if (r.status === 429) throw new Error('암호를 여러 번 틀려 한 시간 동안 잠겼어요. 잠시 뒤 다시 해 주세요.');
  return r;
};
const log = (s) => { $('log').textContent = s; };

// 1. 열쇠
const saved = localStorage.getItem(KEY);
if (saved) { $('token').value = saved; $('remember').checked = true; }
$('token').onkeydown = (e) => { if (e.key === 'Enter') $('open').click(); };
$('open').onclick = async () => {
  $('keyErr').textContent = '';
  token = $('token').value.trim();
  if (!token) { $('keyErr').textContent = '암호를 넣어 주세요.'; return; }
  try {
    await showStat();
    if ($('remember').checked) localStorage.setItem(KEY, token); else localStorage.removeItem(KEY);
    for (const id of ['statBox', 'dlBox', 'staffBox', 'delBox']) $(id).hidden = false;
  } catch (e) { $('keyErr').textContent = e.message; }
};
$('remember').onchange = () => { if (!$('remember').checked) localStorage.removeItem(KEY); };

async function showStat() {
  const r = await api('rstat');
  if (!r.ok) throw new Error(r.status === 503 ? '서버 저장소가 연결되지 않았어요.' : `서버 응답 ${r.status}`);
  const st = await r.json();
  $('offNote').hidden = !!st.on;
  const m = [['찍은 차', st.cars, st.max.cars, '대'], ['관람 기록', st.logs.visit, st.max.visit, '줄'], ['집에서 보기', st.logs.home, st.max.home, '줄'], ['퍼레이드', st.logs.show, st.max.show, '줄']];
  $('meters').innerHTML = m.map(([n, v, max, u]) => {
    const p = Math.min(100, max ? (v / max) * 100 : 0);
    return `<div class="meter"><span>${n}</span><div class="bar"><i class="${p >= 100 ? 'full' : p >= 70 ? 'warn' : ''}" style="width:${p}%"></i></div><span>${v.toLocaleString()} / ${max.toLocaleString()}${u}</span></div>`;
  }).join('');
  return st;
}

// 2. 지난번 ZIP
$('prev').onchange = async () => {
  const f = $('prev').files[0];
  $('prevInfo').textContent = ''; $('dlErr').textContent = '';
  base = null;
  if (!f) return;
  try {
    base = readZip(new Uint8Array(await f.arrayBuffer()));
    const n = (k) => (base.get(`raw/${k}.jsonl`) ? lines(base.get(`raw/${k}.jsonl`)).length : 0);
    const st = parseStaff(base.get('staff.txt') ? strFromU8(base.get('staff.txt')) : '').length;
    $('prevInfo').textContent = `지난번 것: 관람 ${n('visit')}줄, 보관한 차 ${new Set(lines(base.get('raw/cars.jsonl')).map((l) => JSON.parse(l).id)).size}대${st ? `, 직원 기록 목록 ${st}개` : ''}`;
  } catch (e) { $('dlErr').textContent = e.message; $('prev').value = ''; }
};
const lines = (u8) => (u8 ? strFromU8(u8).split('\n').filter(Boolean) : []);
// ZIP을 풀어 research-data/ 안의 경로로. 직접 다시 압축했어도(맨 위 폴더 이름이 달라도) raw/visit.jsonl 자리를 기준으로 찾음
function readZip(u8) {
  let all;
  try { all = unzipSync(u8); } catch (e) { throw new Error('ZIP 파일을 열 수 없어요.'); }
  const hit = Object.keys(all).find((p) => /(^|\/)raw\/visit\.jsonl$/.test(p));
  if (!hit) throw new Error('이 ZIP에는 연구 데이터(raw/visit.jsonl)가 없어요.');
  const pre = hit.slice(0, -'raw/visit.jsonl'.length);
  const out = new Map();
  for (const [p, d] of Object.entries(all)) if (p.startsWith(pre) && !p.endsWith('/')) out.set(p.slice(pre.length), d);
  return out;
}

async function getAll(what) {
  const items = [];
  for (let start = 0; ; start += PAGE[what]) {
    const r = await api(`rlist&what=${what}&start=${start}&n=${PAGE[what]}`);
    if (!r.ok) throw new Error(`${what} 받기 실패 (서버 응답 ${r.status})`);
    const j = await r.json();
    items.push(...j.items);
    log(`받는 중: ${what} ${items.length}/${j.total}`);
    if (start + PAGE[what] >= j.total) return items;
  }
}

// 기존 것(base) + 새 원자료 → 표를 다시 만들어 ZIP 묶음(Map)으로
async function assemble(prev, fresh, images) {
  const out = new Map();
  const merged = {}, added = {};
  for (const k of RAW_KINDS) {
    const m = mergeLines(lines(prev && prev.get(`raw/${k}.jsonl`)), fresh[k] || []);
    merged[k] = m.lines.map((l) => JSON.parse(l)); added[k] = m.added;
    out.set(`raw/${k}.jsonl`, strToU8(m.lines.join('\n') + (m.lines.length ? '\n' : '')));
  }
  let diorama = null;
  try { const r = await fetch('diorama.json', { cache: 'no-store' }); if (r.ok) diorama = await r.json(); } catch (e) { /* 없으면 지난번 것 */ }
  if (!diorama && prev && prev.get('diorama.json')) diorama = JSON.parse(strFromU8(prev.get('diorama.json')));
  if (diorama) out.set('diorama.json', strToU8(JSON.stringify(diorama, null, 1)));
  // 직원 기록 목록(staff.txt)은 지난번 ZIP에서 그대로 이어 감 (아래 '직원 기록 표시'가 덧붙임)
  const staffText = prev && prev.get('staff.txt') ? strFromU8(prev.get('staff.txt')) : '';
  if (staffText) out.set('staff.txt', strToU8(staffText));
  const { files, counts } = buildTables(merged, diorama, null, parseStaff(staffText));
  for (const [n, t] of Object.entries(files)) out.set(n, strToU8(t));
  if (prev) for (const [p, d] of prev) if (p.startsWith('images/')) out.set(p, d);
  for (const [p, d] of images) out.set(p, d);
  return { out, added, counts };
}
function saveZip(entries, suffix = '') {
  const z = {};
  for (const [p, d] of entries) z[DIR + p] = p.startsWith('images/') ? [d, { level: 0 }] : d; // 사진은 이미 압축돼 있어 그대로
  const blob = new Blob([zipSync(z, { level: 6 })], { type: 'application/zip' });
  const t = new Date(Date.now() + 9 * 3600e3).toISOString();
  const name = `research-data-${t.slice(0, 10)}-${t.slice(11, 13)}${t.slice(14, 16)}${suffix}.zip`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return { name, mb: blob.size / 1048576 };
}

$('download').onclick = async () => {
  const btn = $('download');
  btn.disabled = true; $('dlErr').textContent = ''; $('pruneBox').hidden = true; $('pruneMsg').textContent = '';
  try {
    await showStat();
    const fresh = {};
    for (const k of RAW_KINDS) fresh[k] = await getAll(k);
    // 도안 사진: 이미 가진 것은 건너뜀. 한 번에 6장씩
    const images = new Map(), saved = [];
    const jobs = [];
    for (const c of fresh.cars) {
      const ks = ['ext', 'int', 'name'].filter((k) => c[k]);
      jobs.push({ c, ks });
    }
    let done = 0;
    const one = async ({ c, ks }) => {
      let ok = true;
      for (const k of ks) {
        const p = `images/${c.id}-${k}.${IMG[k]}`;
        if (base && base.has(p)) continue;
        try {
          const r = await api(`rimg&id=${c.id}&k=${k}`);
          if (r.ok) images.set(p, new Uint8Array(await r.arrayBuffer())); else ok = false;
        } catch (e) { ok = false; }
      }
      if (ok) saved.push(c.id);
      log(`도안 사진 받는 중: ${++done}/${jobs.length}대`);
    };
    const q = [...jobs];
    await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) await one(q.shift()); }));
    log('ZIP 만드는 중…');
    const { out, added, counts } = await assemble(base, fresh, images);
    const { name, mb } = saveZip(out);
    base = out;
    lastFresh = { logs: { visit: fresh.visit.length, home: fresh.home.length, show: fresh.show.length }, cars: saved, missing: fresh.cars.length - saved.length };
    log(`받았어요: ${name} (${mb.toFixed(1)}MB)\n이번에 새로: 관람 ${added.visit}줄, 집에서 보기 ${added.home}줄, 퍼레이드 ${added.show}줄, 찍은 차 ${saved.length}대\n지금까지 모두: 관람 ${counts.visits}번 (동선 ${counts.pose.toLocaleString()}점), 보관한 차 ${counts.cars}대` +
      (lastFresh.missing ? `\n사진을 못 받은 차 ${lastFresh.missing}대는 서버에 남겨 둬요. 다음에 다시 받아요.` : ''));
    $('pruneBox').hidden = false; $('prune').disabled = false;
  } catch (e) { $('dlErr').textContent = e.message; } finally { btn.disabled = false; }
};

// 3. 서버 비우기 (명령의 --prune과 같음)
$('prune').onclick = async () => {
  if (!lastFresh) return;
  const b = $('prune');
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '정말 비울까요? 한 번 더 누르기'; setTimeout(() => { delete b.dataset.sure; b.textContent = '받은 만큼 서버 비우기'; }, 6000); return; }
  delete b.dataset.sure; b.textContent = '받은 만큼 서버 비우기';
  b.disabled = true; $('pruneErr').textContent = '';
  try {
    const r = await api('rprune', { method: 'POST', body: JSON.stringify({ logs: lastFresh.logs, cars: lastFresh.cars }) });
    if (!r.ok) throw new Error(`서버 비우기 실패 (서버 응답 ${r.status}). 받은 ZIP은 그대로예요.`);
    $('pruneMsg').innerHTML = `<span class="ok">비웠어요: 관람 ${lastFresh.logs.visit}줄, 찍은 차 ${lastFresh.cars.length}대</span>`;
    lastFresh = null;
    await showStat();
  } catch (e) { $('pruneErr').textContent = e.message; b.disabled = false; }
};

// 직원 기록 표시: 차 번호(QR·보관 번호)나 관람 sid를 staff.txt에 더하고 표를 다시 만들어 새 ZIP으로 (지우지 않음, staff 칸만 1)
$('staffAdd').onclick = async () => {
  const ids = $('staffIds').value.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  const memo = $('staffMemo').value.replace(/[\r\n#]/g, ' ').trim();
  $('staffErr').textContent = ''; $('staffMsg').textContent = '';
  if (!base) { $('staffErr').textContent = '먼저 2번에서 지난번 ZIP을 고르거나 내려받아 주세요.'; return; }
  if (!ids.length || !ids.every((x) => /^[a-z0-9]{6,20}$/.test(x))) { $('staffErr').textContent = '번호를 확인해 주세요 (영어 소문자와 숫자, 차 번호는 10글자).'; return; }
  const b = $('staffAdd'); b.disabled = true;
  try {
    const old = base.get('staff.txt') ? strFromU8(base.get('staff.txt')) : '# 직원 기록 목록: 한 줄에 번호 하나 (QR 차 번호·보관 번호·관람 sid), # 뒤는 메모. 줄을 지우면 표시가 풀려요\n';
    const have = new Set(parseStaff(old));
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const add = ids.filter((x) => !have.has(x));
    const text = old + add.map((x) => `${x}  # ${memo ? memo + ', ' : ''}${day} 표시`).join('\n') + (add.length ? '\n' : '');
    const prev = new Map(base);
    prev.set('staff.txt', strToU8(text));
    const { out, counts } = await assemble(prev, {}, new Map());
    base = out;
    const { name } = saveZip(out, '-staff');
    $('staffMsg').innerHTML = `<span class="ok">${add.length}개를 더했어요${ids.length > add.length ? ` (${ids.length - add.length}개는 이미 있음)` : ''}. 지금 직원 기록: 관람 ${counts.staffVisits}번, 차 ${counts.staffCars}대.</span> 새 ZIP(${name})을 받았어요. 다음에는 이 ZIP을 골라 주세요.`;
  } catch (e) { $('staffErr').textContent = e.message; } finally { b.disabled = false; }
};

// 보호자 요청: 차 번호로 지우기 (명령의 --delete와 같음)
$('del').onclick = async () => {
  const ids = $('delIds').value.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  $('delErr').textContent = ''; $('delMsg').textContent = '';
  if (!ids.length || !ids.every((x) => /^[a-z0-9]{6,20}$/.test(x))) { $('delErr').textContent = '차 번호를 확인해 주세요 (영어 소문자와 숫자 10글자).'; return; }
  const b = $('del');
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 지워요'; setTimeout(() => { delete b.dataset.sure; b.textContent = '지우기'; }, 6000); return; }
  delete b.dataset.sure; b.textContent = '지우기'; b.disabled = true;
  try {
    const r = await api('rdel', { method: 'POST', body: JSON.stringify({ ids }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`지우기 실패: ${j.error || r.status}`);
    let msg = `서버에서 ${j.n}대를 지웠어요.`;
    if (base) {
      const gone = new Set([...ids, ...(j.ids || [])]);
      const cars = lines(base.get('raw/cars.jsonl'));
      const hit = (c) => gone.has(c.id) || (c.car && ids.includes(c.car));
      for (const l of cars) { const c = JSON.parse(l); if (hit(c)) gone.add(c.id); }
      const keep = cars.filter((l) => !hit(JSON.parse(l)));
      const local = new Set(cars.filter((l) => !keep.includes(l)).map((l) => JSON.parse(l).id)).size;
      if (local) {
        const prev = new Map([...base].filter(([p]) => !(p.startsWith('images/') && gone.has(p.slice(7).split('-')[0]))));
        prev.set('raw/cars.jsonl', strToU8(keep.join('\n') + (keep.length ? '\n' : '')));
        const { out } = await assemble(prev, {}, new Map());
        base = out;
        const { name } = saveZip(out, '-deleted');
        msg += ` 갖고 있던 ZIP에서도 ${local}대를 뺀 새 ZIP(${name})을 받았어요. 옛 ZIP 파일은 지워 주세요.`;
      } else msg += ' 갖고 있던 ZIP에는 그 차가 없었어요.';
    } else if (!j.n) msg = '서버에 그 차가 없어요. 이미 내려받았다면, 2번에서 지난번 ZIP을 고른 뒤 다시 지워 주세요.';
    else msg += ' 이미 받아 둔 ZIP이 있으면 2번에서 골라 다시 지워 주세요.';
    $('delMsg').textContent = msg;
    await showStat();
  } catch (e) { $('delErr').textContent = e.message; } finally { b.disabled = false; }
};
