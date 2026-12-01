(() => {
'use strict';

// ---------- 기본 ----------
const cfg = window.APP_CONFIG || {};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => (Number(n) || 0).toLocaleString('ko-KR') + '원';
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const SEOUL = [37.5665, 126.978];
const NEAR_M = 40;           // 이 거리 안의 기존 핀은 "같은 장소인가요?"로 물어봄
const isMobile = () => matchMedia('(max-width:820px)').matches;

if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes('YOUR-') || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes('YOUR-')) {
  document.body.innerHTML = '<p style="padding:24px">config.js에 Supabase URL과 anon key를 넣어 주세요.</p>';
  return;
}
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

let user = null, places = [], visits = [], guGeo = null;
let map, placeLayer, guLayer, draft = null, editMarker = null, tapMode = false;
let pending = { files: [], date: null };     // 사진으로 시작했을 때 넘겨줄 사진·날짜
let view = { type: isMobile() ? 'none' : 'stats' };
const urlCache = new Map();

function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), ms);
}
function hint(msg) { const h = $('#hint'); if (msg) { h.textContent = msg; h.classList.remove('hidden'); } else h.classList.add('hidden'); }
function fmtDate(s) {
  const [y, m, d] = s.split('-').map(Number), dt = new Date(y, m - 1, d);
  const pre = y === new Date().getFullYear() ? '' : `${y}.`;
  return `${pre}${m}.${d} (${WEEK[dt.getDay()]})`;
}
const parseAmt = s => Number(String(s).replace(/\D/g, '')) || 0;

// ---------- 기간 ----------
function range() {
  const v = $('#period').value, n = new Date(), y = n.getFullYear(), m = n.getMonth();
  if (v === 'all') return [null, null];
  if (v === 'this') return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
  if (v === 'last') return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
  if (v === '3m') return [ymd(new Date(y, m - 2, 1)), ymd(new Date(y, m + 1, 0))];
  return [ymd(new Date(y, 0, 1)), ymd(new Date(y, 11, 31))];
}
function inPeriod(v) { const [a, b] = range(); return !a || (v.visit_date >= a && v.visit_date <= b); }

// ---------- 데이터 ----------
async function fetchAll(table) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select('*').range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
async function loadAll() {
  try { [places, visits] = await Promise.all([fetchAll('places'), fetchAll('visits')]); }
  catch (e) { toast('불러오기 실패: ' + e.message, 5000); }
  refresh();
}
function sortVisits(list) { return list.sort((a, b) => b.visit_date.localeCompare(a.visit_date) || String(b.created_at).localeCompare(String(a.created_at))); }

async function signedUrls(paths) {
  const now = Date.now(), need = paths.filter(p => !(urlCache.get(p)?.exp > now));
  if (need.length) {
    const { data, error } = await sb.storage.from('photos').createSignedUrls(need, 3600);
    if (!error) data.forEach(d => d.signedUrl && urlCache.set(d.path, { url: d.signedUrl, exp: now + 3500e3 }));
  }
}
async function fillThumbs(root) {
  const imgs = [...root.querySelectorAll('img[data-path]')];
  if (!imgs.length) return;
  await signedUrls(imgs.map(i => i.dataset.path));
  imgs.forEach(i => { const c = urlCache.get(i.dataset.path); if (c) i.src = c.url; });
}

async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    bmp = await new Promise((res, rej) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(u); res(img); };
      img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('이 사진 형식은 열 수 없어요. HEIC라면 JPG로 바꿔서 올려 주세요.')); };
      img.src = u;
    });
  }
  const sc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('사진 변환 실패')), 'image/jpeg', 0.82));
}
async function uploadAll(files, placeId) {
  const done = [];
  try {
    for (const f of files) {
      const blob = await shrink(f);
      const path = `${user.id}/${placeId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      done.push(path);
    }
    return done;
  } catch (e) {
    if (done.length) await sb.storage.from('photos').remove(done);
    throw e;
  }
}
async function removePhotos(paths) { if (paths.length) await sb.storage.from('photos').remove(paths); }

async function readPhotoMeta(file) {
  try {
    const gps = await exifr.gps(file);
    const ex = await exifr.parse(file, ['DateTimeOriginal']);
    const d = ex && ex.DateTimeOriginal instanceof Date ? ymd(ex.DateTimeOriginal) : null;
    return { lat: gps?.latitude, lng: gps?.longitude, date: d };
  } catch { return {}; }
}

// ---------- 지도 ----------
const guBase = { color: '#888780', weight: 1, opacity: 0.45, fillOpacity: 0 };
function initMap() {
  map = L.map('map', { zoomControl: false }).setView(SEOUL, 12);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  if (guGeo) guLayer = L.geoJSON(guGeo, { interactive: false, style: () => guBase }).addTo(map);
  placeLayer = L.layerGroup().addTo(map);
  map.on('click', e => {
    if (tapMode) { tapMode = false; hint(); startDraft(e.latlng.lat, e.latlng.lng); return; }
    if (isMobile() && (view.type === 'stats' || view.type === 'place')) closePanel();
  });
}
function renderMarkers() {
  placeLayer.clearLayers();
  const sums = new Map();
  visits.filter(inPeriod).forEach(v => { const s = sums.get(v.place_id) || { amt: 0, n: 0 }; s.amt += v.amount; s.n++; sums.set(v.place_id, s); });
  const max = Math.max(1, ...[...sums.values()].map(s => s.amt));
  places.forEach(p => {
    const s = sums.get(p.id);
    const m = L.circleMarker([p.lat, p.lng], s
      ? { radius: 7 + 15 * Math.sqrt(s.amt / max), color: '#993c1d', weight: 1.5, fillColor: '#d85a30', fillOpacity: 0.75, bubblingMouseEvents: false }
      : { radius: 5, color: '#5f5e5a', weight: 1, fillColor: '#b4b2a9', fillOpacity: 0.55, bubblingMouseEvents: false });
    m.bindTooltip(s ? `${p.name} · ${s.n}회 · ${won(s.amt)}` : p.name);
    m.on('click', () => showPlace(p.id));
    m.addTo(placeLayer);
  });
}
function highlightGu(name) {
  if (!guLayer) return;
  guLayer.eachLayer(l => {
    const hit = l.feature.properties.name === name;
    l.setStyle(hit ? { color: '#d85a30', weight: 3, opacity: 1, fillColor: '#d85a30', fillOpacity: 0.08 } : guBase);
    if (hit) map.fitBounds(l.getBounds(), { padding: [20, 20] });
  });
}
function clearTemp() {
  if (draft) { map.removeLayer(draft); draft = null; }
  if (editMarker) { map.removeLayer(editMarker); editMarker = null; }
  tapMode = false; hint();
}

// ---------- 패널 ----------
const panel = () => $('#panel');
function openPanel(html) { const p = panel(); p.innerHTML = html; p.classList.remove('closed'); p.scrollTop = 0; return p; }
function closePanel() {
  clearTemp(); pending = { files: [], date: null };
  if (isMobile()) { panel().classList.add('closed'); view = { type: 'none' }; } else showStats();
}
function refresh() {
  renderMarkers();
  if (view.type === 'stats') showStats();
  else if (view.type === 'place' && places.some(p => p.id === view.id)) showPlace(view.id);
}

function showStats() {
  view = { type: 'stats' };
  const byId = new Map(places.map(p => [p.id, p]));
  const vs = visits.filter(inPeriod);
  const gu = new Map(), pl = new Map();
  let total = 0;
  vs.forEach(v => {
    total += v.amount;
    const p = byId.get(v.place_id), g = (p && p.gu) || '서울 밖';
    const a = gu.get(g) || { amt: 0, n: 0 }; a.amt += v.amount; a.n++; gu.set(g, a);
    const b = pl.get(v.place_id) || { amt: 0, n: 0 }; b.amt += v.amount; b.n++; pl.set(v.place_id, b);
  });
  const rows = [...gu].sort((a, b) => b[1].amt - a[1].amt || b[1].n - a[1].n);
  const max = Math.max(1, ...rows.map(r => r[1].amt));
  const top = [...pl].sort((a, b) => b[1].amt - a[1].amt || b[1].n - a[1].n).slice(0, 5);
  const label = $('#period').selectedOptions[0].textContent;
  const p = openPanel(`
    <div class="row between"><h2>구별 지출</h2>${isMobile() ? '<button class="link" data-act="close">닫기</button>' : ''}</div>
    <div class="meta">${esc(label)}</div>
    <div class="stats">
      <div class="stat"><span class="meta">쓴 돈</span><b>${won(total)}</b></div>
      <div class="stat"><span class="meta">방문</span><b>${vs.length}회</b></div>
      <div class="stat"><span class="meta">장소</span><b>${pl.size}곳</b></div>
    </div>
    ${rows.length ? rows.map(([g, s]) => `
      <div class="bar-row" data-gu="${esc(g)}">
        <span>${esc(g)}</span>
        <div class="bar" style="width:${Math.max(2, Math.round(s.amt / max * 100))}%"></div>
        <span class="amt">${won(s.amt)} · ${s.n}회</span>
      </div>`).join('') : '<p class="meta">이 기간에 기록이 없어요. 오른쪽 아래 버튼으로 첫 장소를 추가해 보세요.</p>'}
    ${top.length ? `<h3 style="font-size:15px;margin:18px 0 4px">많이 쓴 장소</h3>` + top.map(([id, s]) => `
      <div class="bar-row" data-place="${esc(id)}" style="grid-template-columns:minmax(0,1fr) auto">
        <span>${esc(byId.get(id)?.name)} <span class="meta">${esc(byId.get(id)?.gu || '')}</span></span>
        <span class="amt">${won(s.amt)} · ${s.n}회</span>
      </div>`).join('') : ''}
  `);
  p.querySelectorAll('[data-gu]').forEach(el => el.onclick = () => highlightGu(el.dataset.gu));
  p.querySelectorAll('[data-place]').forEach(el => el.onclick = () => showPlace(el.dataset.place));
  bindClose(p);
}
function bindClose(p) { p.querySelectorAll('[data-act="close"]').forEach(b => b.onclick = closePanel); }

function showPlace(id, opts = {}) {
  clearTemp();
  const p = places.find(x => x.id === id); if (!p) return;
  view = { type: 'place', id };
  const vs = sortVisits(visits.filter(v => v.place_id === id));
  const total = vs.reduce((a, v) => a + v.amount, 0);
  const el = openPanel(`
    <div class="row between">
      ${opts.rename
        ? `<form id="renameF" class="row grow"><input id="newName" value="${esc(p.name)}" required><button class="primary">저장</button></form>`
        : `<h2>${esc(p.name)}</h2>`}
      <button class="link" data-act="close">닫기</button>
    </div>
    <div class="meta">${esc(p.gu || '서울 밖')} · 방문 ${vs.length}회 · 합계 ${won(total)}</div>
    <div class="actions">
      <button class="primary" data-act="add">기록 추가</button>
      <button data-act="rename">이름 바꾸기</button>
      <button data-act="move">위치 수정</button>
    </div>
    ${vs.map(v => `
      <div class="visit">
        <div class="row between"><b>${fmtDate(v.visit_date)}</b><span class="amt">${won(v.amount)}</span></div>
        ${v.memo ? `<div style="white-space:pre-wrap">${esc(v.memo)}</div>` : ''}
        ${v.photo_paths.length ? `<div class="thumbs">${v.photo_paths.map(ph => `<img data-path="${esc(ph)}" alt="">`).join('')}</div>` : ''}
        <div class="row" style="justify-content:flex-end">
          <button class="link" data-edit="${esc(v.id)}">수정</button>
          <button class="link danger" data-del="${esc(v.id)}">삭제</button>
        </div>
      </div>`).join('') || '<p class="meta">아직 기록이 없어요.</p>'}
    <div class="actions"><button class="danger" data-act="delplace">장소 삭제</button></div>
  `);
  bindClose(el);
  el.querySelector('[data-act="add"]').onclick = () => showVisitForm({ placeId: id });
  el.querySelector('[data-act="rename"]').onclick = () => showPlace(id, { rename: true });
  el.querySelector('[data-act="move"]').onclick = () => startMove(p);
  el.querySelector('[data-act="delplace"]').onclick = () => deletePlace(p);
  el.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => showVisitForm({ placeId: id, visit: visits.find(v => v.id === b.dataset.edit) }));
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => deleteVisit(b.dataset.del));
  el.querySelectorAll('.thumbs img').forEach(i => i.onclick = () => viewPhoto(i.src));
  const rf = el.querySelector('#renameF');
  if (rf) {
    el.querySelector('#newName').focus();
    rf.onsubmit = async e => {
      e.preventDefault();
      const name = el.querySelector('#newName').value.trim(); if (!name) return;
      const { error } = await sb.from('places').update({ name }).eq('id', id);
      if (error) return toast('저장 실패: ' + error.message);
      p.name = name; refresh(); showPlace(id);
    };
  }
  fillThumbs(el);
  if (!map.getBounds().contains([p.lat, p.lng])) map.panTo([p.lat, p.lng]);
}

function viewPhoto(src) { if (!src) return; const v = $('#viewer'); v.querySelector('img').src = src; v.classList.remove('hidden'); }
$('#viewer').onclick = () => $('#viewer').classList.add('hidden');

// ---------- 방문 기록 입력 (새 장소 / 기존 장소 공통) ----------
function visitFieldsHTML(v) {
  return `
    <label for="vDate">날짜</label><input id="vDate" type="date" value="${esc(v.visit_date)}" required>
    <label for="vAmt">쓴 돈 (원)</label><input id="vAmt" inputmode="numeric" placeholder="0" value="${v.amount ? Number(v.amount).toLocaleString('ko-KR') : ''}">
    <label for="vMemo">메모</label><textarea id="vMemo" placeholder="무엇을 했는지, 누구랑 갔는지">${esc(v.memo || '')}</textarea>
    <label>사진</label>
    <div class="thumbs" id="pe"></div>
    <div class="actions" style="margin-top:6px"><button type="button" id="addPh">사진 추가</button><input id="phIn" type="file" accept="image/*" multiple class="hidden"></div>`;
}
function bindVisitFields(el, ps) {
  const amt = el.querySelector('#vAmt');
  amt.oninput = () => { const n = parseAmt(amt.value); amt.value = n ? n.toLocaleString('ko-KR') : ''; };
  const dateEl = el.querySelector('#vDate');
  let dateTouched = false; dateEl.onchange = () => { dateTouched = true; };
  const box = el.querySelector('#pe');
  const draw = () => {
    box.innerHTML = ps.keep.map((p, i) => `<div class="thumb"><img data-path="${esc(p)}" alt=""><button type="button" data-k="${i}" aria-label="사진 빼기">×</button></div>`).join('')
      + ps.files.map((f, i) => `<div class="thumb"><img src="${URL.createObjectURL(f)}" alt=""><button type="button" data-f="${i}" aria-label="사진 빼기">×</button></div>`).join('');
    box.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { ps.removed.push(...ps.keep.splice(+b.dataset.k, 1)); draw(); });
    box.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { ps.files.splice(+b.dataset.f, 1); draw(); });
    fillThumbs(box);
  };
  el.querySelector('#addPh').onclick = () => el.querySelector('#phIn').click();
  el.querySelector('#phIn').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    ps.files.push(...files); draw();
    if (!dateTouched && ps.isNew) {
      for (const f of files) { const m = await readPhotoMeta(f); if (m.date) { dateEl.value = m.date; break; } }
    }
  };
  draw();
  return () => ({ visit_date: dateEl.value || today(), amount: parseAmt(amt.value), memo: el.querySelector('#vMemo').value.trim() || null });
}

function showVisitForm({ placeId, visit }) {
  clearTemp();
  const p = places.find(x => x.id === placeId);
  const v = visit || { visit_date: pending.date || today(), amount: 0, memo: '', photo_paths: [] };
  const ps = { keep: [...v.photo_paths], removed: [], files: visit ? [] : [...pending.files], isNew: !visit };
  pending = { files: [], date: null };
  view = { type: 'visit' };
  const el = openPanel(`
    <div class="row between"><h2>${visit ? '기록 수정' : '기록 추가'}</h2><button class="link" data-act="back">취소</button></div>
    <div class="meta">${esc(p.name)} · ${esc(p.gu || '서울 밖')}</div>
    <form id="vf">${visitFieldsHTML(v)}<div class="actions"><button class="primary grow" id="saveV">저장</button></div></form>
  `);
  el.querySelector('[data-act="back"]').onclick = () => showPlace(placeId);
  const collect = bindVisitFields(el, ps);
  el.querySelector('#vf').onsubmit = async e => {
    e.preventDefault();
    const btn = el.querySelector('#saveV'); btn.disabled = true; btn.textContent = '저장 중…';
    try {
      const fields = collect();
      const added = await uploadAll(ps.files, placeId);
      const row = { ...fields, photo_paths: [...ps.keep, ...added] };
      const q = visit
        ? sb.from('visits').update(row).eq('id', visit.id).select().single()
        : sb.from('visits').insert({ ...row, place_id: placeId }).select().single();
      const { data, error } = await q;
      if (error) { await removePhotos(added); throw error; }
      await removePhotos(ps.removed);
      visits = visits.filter(x => x.id !== data.id); visits.push(data);
      refresh(); showPlace(placeId); toast('저장했어요');
    } catch (err) {
      toast('저장 실패: ' + err.message, 5000);
      btn.disabled = false; btn.textContent = '저장';
    }
  };
}

// ---------- 새 장소 ----------
function nearby(lat, lng) {
  return places.map(p => ({ p, d: Geo.dist(lat, lng, p.lat, p.lng) })).filter(x => x.d <= NEAR_M).sort((a, b) => a.d - b.d);
}
function startDraft(lat, lng) {
  if (editMarker) { map.removeLayer(editMarker); editMarker = null; }
  if (draft) map.removeLayer(draft);
  draft = L.marker([lat, lng], { draggable: true }).addTo(map);
  draft.on('dragend', () => renderDraftInfo());
  map.setView([lat, lng], Math.max(map.getZoom(), 17));
  showNewPlaceForm();
}
function renderDraftInfo() {
  const el = panel(); if (!draft) return;
  const { lat, lng } = draft.getLatLng();
  const gu = Geo.guOf(guGeo, lat, lng);
  el.querySelector('#draftGu').textContent = (gu || '서울 밖') + ' · 핀을 끌어서 위치를 맞출 수 있어요';
  const near = nearby(lat, lng);
  const box = el.querySelector('#nearBox');
  box.innerHTML = near.length ? `<div class="near">근처에 이미 핀이 있어요. 같은 장소면 거기에 기록을 추가하세요.
    ${near.map(x => `<div class="row between" style="margin-top:6px"><span>${esc(x.p.name)} <span class="meta">${Math.round(x.d)}m</span></span><button type="button" data-near="${esc(x.p.id)}">여기에 추가</button></div>`).join('')}</div>` : '';
  box.querySelectorAll('[data-near]').forEach(b => b.onclick = () => { carryPending(); showVisitForm({ placeId: b.dataset.near }); });
}
let formPs = null;
function carryPending() {
  const d = panel().querySelector('#vDate');
  pending = { files: formPs ? [...formPs.files] : [], date: d ? d.value : null };
}
function showNewPlaceForm() {
  view = { type: 'new' };
  formPs = { keep: [], removed: [], files: [...pending.files], isNew: true };
  const v = { visit_date: pending.date || today(), amount: 0, memo: '' };
  pending = { files: [], date: null };
  const el = openPanel(`
    <div class="row between"><h2>새 장소</h2><button class="link" data-act="cancel">취소</button></div>
    <div class="meta" id="draftGu"></div>
    <div id="nearBox"></div>
    <form id="nf">
      <label for="pName">장소 이름 (내가 부를 이름)</label>
      <input id="pName" placeholder="단골 카페" required>
      ${visitFieldsHTML(v)}
      <div class="actions"><button class="primary grow" id="saveP">저장</button></div>
    </form>
  `);
  el.querySelector('[data-act="cancel"]').onclick = closePanel;
  const collect = bindVisitFields(el, formPs);
  renderDraftInfo();
  el.querySelector('#nf').onsubmit = async e => {
    e.preventDefault();
    if (!draft) return;
    const btn = el.querySelector('#saveP'); btn.disabled = true; btn.textContent = '저장 중…';
    const { lat, lng } = draft.getLatLng();
    let placeRow = null;
    try {
      const name = el.querySelector('#pName').value.trim();
      const r1 = await sb.from('places').insert({ name, lat, lng, gu: Geo.guOf(guGeo, lat, lng) }).select().single();
      if (r1.error) throw r1.error;
      placeRow = r1.data;
      const paths = await uploadAll(formPs.files, placeRow.id);
      const r2 = await sb.from('visits').insert({ ...collect(), photo_paths: paths, place_id: placeRow.id }).select().single();
      if (r2.error) { await removePhotos(paths); throw r2.error; }
      places.push(placeRow); visits.push(r2.data);
      clearTemp(); refresh(); showPlace(placeRow.id); toast('저장했어요');
    } catch (err) {
      if (placeRow) await sb.from('places').delete().eq('id', placeRow.id);
      toast('저장 실패: ' + err.message, 5000);
      btn.disabled = false; btn.textContent = '저장';
    }
  };
  setTimeout(() => el.querySelector('#pName').focus(), 50);
}

// ---------- 위치 수정 / 삭제 ----------
function startMove(p) {
  clearTemp();
  editMarker = L.marker([p.lat, p.lng], { draggable: true }).addTo(map);
  map.setView([p.lat, p.lng], Math.max(map.getZoom(), 17));
  hint('핀을 끌어서 옮긴 뒤 저장을 누르세요');
  const el = openPanel(`
    <h2>${esc(p.name)}</h2><div class="meta">위치 수정 중</div>
    <div class="actions"><button class="primary" data-act="save">이 위치로 저장</button><button data-act="back">취소</button></div>`);
  el.querySelector('[data-act="back"]').onclick = () => showPlace(p.id);
  el.querySelector('[data-act="save"]').onclick = async () => {
    const { lat, lng } = editMarker.getLatLng(), gu = Geo.guOf(guGeo, lat, lng);
    const { error } = await sb.from('places').update({ lat, lng, gu }).eq('id', p.id);
    if (error) return toast('저장 실패: ' + error.message);
    Object.assign(p, { lat, lng, gu }); refresh(); showPlace(p.id); toast('위치를 옮겼어요');
  };
}
async function deleteVisit(id) {
  const v = visits.find(x => x.id === id); if (!v) return;
  if (!confirm(`${fmtDate(v.visit_date)} 기록을 삭제할까요? 사진도 함께 지워지고 되돌릴 수 없어요.`)) return;
  const { error } = await sb.from('visits').delete().eq('id', id);
  if (error) return toast('삭제 실패: ' + error.message);
  await removePhotos(v.photo_paths);
  visits = visits.filter(x => x.id !== id); refresh(); showPlace(v.place_id);
}
async function deletePlace(p) {
  const vs = visits.filter(v => v.place_id === p.id);
  if (!confirm(`'${p.name}'과 기록 ${vs.length}건을 모두 삭제할까요? 되돌릴 수 없어요.`)) return;
  const { error } = await sb.from('places').delete().eq('id', p.id);
  if (error) return toast('삭제 실패: ' + error.message);
  await removePhotos(vs.flatMap(v => v.photo_paths));
  places = places.filter(x => x.id !== p.id); visits = visits.filter(v => v.place_id !== p.id);
  view = { type: 'none' }; refresh(); closePanel();
}

// ---------- 추가 버튼 ----------
$('#hereBtn').onclick = () => {
  if (!navigator.geolocation) return toast('이 브라우저는 위치를 지원하지 않아요');
  toast('현재 위치 찾는 중…', 8000);
  navigator.geolocation.getCurrentPosition(
    pos => { toast('위치를 찾았어요', 1200); startDraft(pos.coords.latitude, pos.coords.longitude); },
    err => toast('위치를 못 찾았어요 (' + (err.code === 1 ? '위치 권한을 허용해 주세요' : err.message) + ')', 5000),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
};
$('#tapBtn').onclick = () => {
  if (tapMode) { tapMode = false; hint(); return; }
  clearTemp(); tapMode = true; hint('지도를 탭해서 위치를 정하세요 (버튼을 다시 누르면 취소)');
};
$('#photoBtn').onclick = () => $('#photoPick').click();
$('#photoPick').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  clearTemp();
  const m = await readPhotoMeta(f);
  pending = { files: [f], date: m.date };
  if (Number.isFinite(m.lat) && Number.isFinite(m.lng)) startDraft(m.lat, m.lng);
  else { tapMode = true; hint('사진에 위치 정보가 없어요. 지도를 탭해서 위치를 정하세요'); }
};

// ---------- 동네 검색 (OSM Nominatim) ----------
$('#search').onsubmit = async e => {
  e.preventDefault();
  const q = $('#q').value.trim(), box = $('#results');
  if (!q) { box.classList.add('hidden'); return; }
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=kr&accept-language=ko'
      + '&viewbox=126.76,37.71,127.19,37.41&q=' + encodeURIComponent(q);
    const res = await fetch(url); const list = await res.json();
    box.innerHTML = list.length ? list.map((r, i) => `<div data-i="${i}">${esc(r.display_name)}</div>`).join('') : '<div>결과가 없어요</div>';
    box.classList.remove('hidden');
    box.querySelectorAll('[data-i]').forEach(d => d.onclick = () => {
      const r = list[+d.dataset.i]; map.setView([+r.lat, +r.lon], 17); box.classList.add('hidden');
    });
  } catch { toast('검색 실패. 잠시 뒤 다시 시도해 주세요'); }
};
$('#q').oninput = () => { if (!$('#q').value) $('#results').classList.add('hidden'); };

// ---------- 기간 / 헤더 ----------
$('#period').onchange = refresh;
$('#statsBtn').onclick = () => { clearTemp(); showStats(); };
$('#logoutBtn').onclick = async () => { await sb.auth.signOut(); location.reload(); };

// ---------- 로그인 / 시작 ----------
$('#loginForm').onsubmit = async e => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#pw').value });
  if (error) { $('#loginErr').textContent = '로그인 실패: ' + error.message; return; }
  start(data.user);
};
async function start(u) {
  user = u;
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  if (!map) initMap();
  await loadAll();
}
(async () => {
  try { guGeo = await (await fetch('seoul-gu.json')).json(); } catch { toast('구 경계 데이터를 못 불러왔어요'); }
  const { data } = await sb.auth.getSession();
  if (data.session) start(data.session.user); else $('#login').classList.remove('hidden');
})();
})();
