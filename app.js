'use strict';

/* ============ Storage ============ */
const KEY = 'engtalk.state.v1';
const PACKS_KEY = 'engtalk.packs.v1';
const DAY = 86400000;
const INTERVALS = [0, 1, 3, 7, 16, 35, 90]; // days per box
const BATCH = 10;

const defaults = () => ({
  progress: {},                 // cardId -> { box, due, reps, lapses, last }
  streak: { count: 0, last: null },
  today: { date: null, studied: 0 },
  settings: { rate: 0.9, voice: '', hideText: true, autoplay: true }
});

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
const state = Object.assign(defaults(), loadJSON(KEY, {}));
state.settings = Object.assign(defaults().settings, state.settings);
let packs = loadJSON(PACKS_KEY, {});   // packId -> pack json (with version)
let packOrder = Object.keys(packs);

function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
function savePacks() { localStorage.setItem(PACKS_KEY, JSON.stringify(packs)); }

/* ============ Helpers ============ */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dateStr = d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

function allCards() { return packOrder.flatMap(id => packs[id] ? packs[id].cards : []); }
function cardById(id) { for (const pid of packOrder) { const c = packs[pid]?.cards.find(x => x.id === id); if (c) return c; } return null; }
function status(card) {
  const p = state.progress[card.id];
  if (!p) return 'new';
  return p.box >= 2 ? 'known' : 'learning';
}
function dueCards() {
  const now = Date.now();
  return allCards().filter(c => { const p = state.progress[c.id]; return p && p.due <= now; })
    .sort((a, b) => state.progress[a.id].due - state.progress[b.id].due);
}

/* ============ Spaced repetition ============ */
function grade(card, knew) {
  const p = state.progress[card.id] || { box: 0, due: 0, reps: 0, lapses: 0 };
  const isNew = !state.progress[card.id];
  if (knew) p.box = Math.min(isNew ? 2 : p.box + 1, INTERVALS.length - 1);
  else { p.box = 0; p.lapses++; }
  p.reps++;
  p.last = Date.now();
  p.due = p.box === 0 ? Date.now() : startOfToday() + INTERVALS[p.box] * DAY;
  state.progress[card.id] = p;
  markActivity();
  save();
}
function markActivity() {
  const today = dateStr(Date.now());
  if (state.today.date !== today) state.today = { date: today, studied: 0 };
  state.today.studied++;
  const s = state.streak;
  if (s.last === today) return;
  s.count = s.last === dateStr(Date.now() - DAY) ? s.count + 1 : 1;
  s.last = today;
}
function currentStreak() {
  const s = state.streak;
  if (!s.last) return 0;
  return (s.last === dateStr(Date.now()) || s.last === dateStr(Date.now() - DAY)) ? s.count : 0;
}

/* ============ Content packs (auto-update) ============ */
async function syncPacks({ manual = false } = {}) {
  try {
    const res = await fetch('packs/index.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const index = await res.json();
    let updated = 0;
    for (const meta of index.packs) {
      const have = packs[meta.id];
      if (have && have.version >= meta.version) continue;
      const r = await fetch(`packs/${meta.file}?v=${meta.version}`, { cache: 'no-store' });
      if (!r.ok) continue;
      const pack = await r.json();
      pack.version = meta.version;
      packs[meta.id] = pack;
      updated++;
    }
    const ids = index.packs.map(p => p.id);
    for (const id of Object.keys(packs)) if (!ids.includes(id)) delete packs[id];
    packOrder = ids.filter(id => packs[id]);
    savePacks();
    if (updated) {
      if (manual || Object.keys(packs).length !== updated) toast(`새 콘텐츠 ${updated}개 업데이트됨`);
      render();
    } else if (manual) toast('이미 최신 콘텐츠예요');
  } catch (e) {
    if (manual || !packOrder.length) toast('오프라인 상태예요. 저장된 콘텐츠로 학습해요.');
    if (!packOrder.length) render();
  }
}

/* ============ Speech: TTS ============ */
let voices = [];
function loadVoices() {
  voices = (speechSynthesis.getVoices() || []).filter(v => /^en[-_]/i.test(v.lang));
}
if ('speechSynthesis' in window) {
  loadVoices();
  speechSynthesis.onvoiceschanged = () => { loadVoices(); if (route().name === 'settings') render(); };
}
function pickVoice() {
  if (!voices.length) return null;
  return voices.find(v => v.name === state.settings.voice)
    || voices.find(v => /en[-_]US/i.test(v.lang) && /google/i.test(v.name))
    || voices.find(v => /en[-_]US/i.test(v.lang))
    || voices[0];
}
function speak(text, rate = state.settings.rate) {
  if (!('speechSynthesis' in window)) { toast('이 브라우저는 음성 재생을 지원하지 않아요'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = rate;
  speechSynthesis.speak(u);
}

/* ============ Speech: recognition & scoring ============ */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const NUMS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
function normalize(text) {
  let t = text.toLowerCase().replace(/[’‘`]/g, "'");
  t = t.replace(/\bwon't\b/g, 'will not').replace(/\bcan't\b/g, 'can not').replace(/\bcannot\b/g, 'can not')
    .replace(/n't\b/g, ' not').replace(/'re\b/g, ' are').replace(/'ve\b/g, ' have').replace(/'ll\b/g, ' will')
    .replace(/'d\b/g, ' would').replace(/\bi'm\b/g, 'i am').replace(/\b(it|that|what|where|there|here|who|how|he|she|let)'s\b/g, (m, w) => w === 'let' ? 'let us' : `${w} is`);
  t = t.replace(/\b(\d{1,2})\b/g, (m, n) => NUMS[+n] || n);
  t = t.replace(/[-–—]/g, ' ').replace(/[^a-z0-9' ]+/g, ' ').replace(/'/g, '').replace(/\bwi fi\b/g, 'wifi');
  return t.split(/\s+/).filter(Boolean);
}
function compare(target, heard) {
  // word-level LCS, maps target words to matched / missed
  const T = normalize(target), H = normalize(heard);
  const m = T.length, n = H.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--)
    dp[i][j] = T[i] === H[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ok = new Array(m).fill(false);
  for (let i = 0, j = 0; i < m && j < n;) {
    if (T[i] === H[j]) { ok[i] = true; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  const lcs = dp[0][0];
  const score = m + n ? Math.round((2 * lcs) / (m + n) * 100) : 0;
  return { score, missed: T.filter((_, i) => !ok[i]), ok };
}
// Colour the original target words: a word is "ok" if all its normalized parts matched
function colorTarget(target, heard) {
  const res = compare(target, heard);
  const words = target.split(/\s+/);
  let k = 0;
  const html = words.map(w => {
    const parts = normalize(w).length;
    const good = res.ok.slice(k, k + parts).every(Boolean);
    k += parts;
    return parts === 0 ? esc(w) : `<span class="${good ? 'w-ok' : 'w-miss'}">${esc(w)}</span>`;
  }).join(' ');
  return { score: res.score, html };
}

let rec = null;
function listen(onDone, onState) {
  if (!SR) { toast('음성 인식은 안드로이드 Chrome에서 사용할 수 있어요'); return; }
  if (rec) { rec.stop(); return; }
  speechSynthesis?.cancel();
  rec = new SR();
  rec.lang = 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 3;
  let got = false;
  rec.onresult = e => {
    got = true;
    const alts = Array.from(e.results[0]).map(a => a.transcript);
    onDone(alts);
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('마이크 권한을 허용해 주세요 (주소창 왼쪽 아이콘 → 권한)', 4000);
    else if (e.error === 'no-speech') toast('소리가 안 들렸어요. 다시 해볼까요?');
    else if (e.error === 'network') toast('음성 인식은 인터넷 연결이 필요해요');
    else if (e.error !== 'aborted') toast('음성 인식 오류: ' + e.error);
  };
  rec.onend = () => { rec = null; onState(false); if (!got) onDone(null); };
  rec.start();
  onState(true);
}

/* ============ Router ============ */
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return { name: parts[0] || 'home', arg: parts[1] ? decodeURIComponent(parts[1]) : null, arg2: parts[2] || null };
}
function setChrome(title, { back = false, tab } = {}) {
  $('#title').textContent = title;
  $('#backBtn').hidden = !back;
  const s = currentStreak();
  $('#streakBadge').hidden = !s;
  $('#streakBadge').textContent = `🔥 ${s}일`;
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
}
$('#backBtn').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/'; };

let session = null; // active study session
function render() {
  const r = route();
  if (r.name !== 'study' && r.name !== 'review') { session = null; if (rec) rec.abort(); }
  const view = $('#view');
  if (!packOrder.length) {
    setChrome('영어 회화', { tab: 'home' });
    view.innerHTML = `<div class="card"><p>콘텐츠를 불러오는 중이에요…</p><p class="muted small">처음 한 번은 인터넷 연결이 필요해요.</p></div>`;
    return;
  }
  ({ home: renderHome, situations: renderSituations, pack: renderPack, study: renderStudy, review: renderReview, settings: renderSettings }[r.name] || renderHome)(view, r);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);

/* ============ Screens ============ */
function nextPackWithNew() {
  return packOrder.find(id => packs[id].cards.some(c => status(c) === 'new'));
}
function renderHome(view) {
  setChrome('영어 회화', { tab: 'home' });
  const due = dueCards().length;
  const all = allCards();
  const learned = all.filter(c => state.progress[c.id]).length;
  const known = all.filter(c => status(c) === 'known').length;
  const todayN = state.today.date === dateStr(Date.now()) ? state.today.studied : 0;
  const nextId = nextPackWithNew();
  const standalone = matchMedia('(display-mode: standalone)').matches;
  view.innerHTML = `
    ${!standalone ? `<div class="notice">📲 Chrome 메뉴(⋮) → <b>홈 화면에 추가</b>를 누르면 앱처럼 쓸 수 있어요.</div>` : ''}
    <div class="stats">
      <div class="stat"><b>${currentStreak()}</b><span>연속 학습일</span></div>
      <div class="stat"><b>${todayN}</b><span>오늘 학습</span></div>
      <div class="stat"><b>${known}</b><span>익힌 문장</span></div>
    </div>
    <div class="card">
      <div class="muted small">오늘 복습할 문장</div>
      <div style="font-size:34px;font-weight:800;margin:2px 0 12px">${due}개</div>
      <a class="btn ${due ? '' : 'soft'}" href="#/review" style="text-decoration:none">${due ? '🔁 복습 시작' : '복습할 문장이 없어요'}</a>
    </div>
    <div class="card">
      <div class="muted small">새 문장 학습</div>
      ${nextId ? `
        <div style="font-size:20px;font-weight:700;margin:4px 0 12px">${packs[nextId].emoji} ${esc(packs[nextId].title)}</div>
        <a class="btn" href="#/study/${nextId}" style="text-decoration:none">▶️ 이어서 ${BATCH}문장 학습</a>`
      : `<p>모든 문장을 한 번씩 학습했어요! 🎉 복습으로 단단하게 다져 보세요.</p>`}
      <a class="btn soft" href="#/situations" style="text-decoration:none">상황 골라서 학습</a>
    </div>
    <p class="muted small" style="text-align:center">전체 ${all.length}문장 중 ${learned}문장 학습함</p>`;
}

function packStats(id) {
  const cards = packs[id].cards;
  const seen = cards.filter(c => state.progress[c.id]).length;
  const known = cards.filter(c => status(c) === 'known').length;
  return { total: cards.length, seen, known };
}
function renderSituations(view) {
  setChrome('상황별 학습', { tab: 'situations' });
  view.innerHTML = packOrder.map(id => {
    const p = packs[id], s = packStats(id);
    return `<a class="card pack" href="#/pack/${id}">
      <div class="emoji">${p.emoji || '📘'}</div>
      <div class="info">
        <div class="name">${esc(p.title)}</div>
        <div class="muted small">${s.seen}/${s.total} 학습 · ${s.known} 익힘</div>
        <div class="bar"><i style="width:${Math.round(s.seen / s.total * 100)}%"></i></div>
      </div></a>`;
  }).join('');
}

function renderPack(view, r) {
  const p = packs[r.arg];
  if (!p) { location.hash = '#/situations'; return; }
  setChrome(`${p.emoji} ${p.title}`, { back: true, tab: 'situations' });
  const s = packStats(p.id);
  const newLeft = s.total - s.seen;
  view.innerHTML = `
    <div class="card">
      <div class="muted small">${s.seen}/${s.total} 학습 · ${s.known} 익힘</div>
      <div class="bar" style="margin-bottom:14px"><i style="width:${Math.round(s.seen / s.total * 100)}%"></i></div>
      <a class="btn" href="#/study/${p.id}" style="text-decoration:none" ${newLeft ? '' : 'hidden'}>▶️ 새 문장 ${Math.min(BATCH, newLeft)}개 학습</a>
      <a class="btn soft" href="#/study/${p.id}/all" style="text-decoration:none">🔀 이 상황 전체 연습 (섞어서)</a>
    </div>
    <div class="card">
      <ul class="sentence-list">
        ${p.cards.map(c => `<li>
          <span class="dot ${status(c)}"></span>
          <div class="txt"><div>${esc(c.en)}</div><div class="ko">${esc(c.ko)}</div></div>
          <button class="speak-mini" data-say="${esc(c.en)}" aria-label="듣기">🔊</button>
        </li>`).join('')}
      </ul>
      <p class="muted small" style="margin-bottom:0">● 회색 새 문장 · <span style="color:var(--warn)">●</span> 학습 중 · <span style="color:var(--good)">●</span> 익힘</p>
    </div>`;
  view.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say));
}

function renderStudy(view, r) {
  const p = packs[r.arg];
  if (!p) { location.hash = '#/situations'; return; }
  const key = `study:${r.arg}:${r.arg2 || ''}`;
  if (!session || session.key !== key) {
    const cards = r.arg2 === 'all' ? shuffle([...p.cards]) : p.cards.filter(c => status(c) === 'new').slice(0, BATCH);
    session = newSession(key, cards, r.arg2 === 'all' ? '전체 연습' : '새 문장');
  }
  setChrome(`${p.emoji} ${p.title}`, { back: true, tab: 'situations' });
  renderSession(view);
}
function renderReview(view) {
  setChrome('복습', { tab: 'review' });
  if (!session || session.key !== 'review') session = newSession('review', dueCards().slice(0, 30), '복습');
  renderSession(view);
}

function newSession(key, cards, label) {
  return { key, label, queue: cards.map(c => c.id), total: cards.length, done: 0, knew: 0, requeued: new Set(), cardState: null };
}

function renderSession(view) {
  const s = session;
  if (!s.total) {
    view.innerHTML = s.key === 'review'
      ? `<div class="card done"><div class="big">✅</div><h2>지금 복습할 문장이 없어요</h2><p class="muted">새 문장을 학습하면 적절한 때에 다시 보여드릴게요.</p><a class="btn" href="#/" style="text-decoration:none">홈으로</a></div>`
      : `<div class="card done"><div class="big">🎉</div><h2>이 상황의 새 문장을 모두 학습했어요</h2><a class="btn soft" href="#/situations" style="text-decoration:none">다른 상황 보기</a></div>`;
    return;
  }
  if (!s.queue.length) {
    view.innerHTML = `<div class="card done"><div class="big">🎉</div><h2>${s.label} 완료!</h2>
      <p>${s.total}문장 중 <b>${s.knew}</b>문장을 바로 알았어요.</p>
      <p class="muted small">헷갈린 문장은 복습 목록에 들어갔어요.</p>
      <a class="btn" href="#/" style="text-decoration:none">홈으로</a>
      <a class="btn soft" href="#/situations" style="text-decoration:none">상황 목록</a></div>`;
    return;
  }
  const card = cardById(s.queue[0]);
  if (!card) { s.queue.shift(); return renderSession(view); }
  if (!s.cardState || s.cardState.id !== card.id) s.cardState = { id: card.id, shown: !state.settings.hideText, meaning: false, result: null, played: false };
  const cs = s.cardState;
  const pct = Math.round(s.done / s.total * 100);
  const levelTxt = ['', '쉬움', '보통', '어려움'][card.level] || '';
  view.innerHTML = `
    <div class="progress-top"><span>${s.label}</span><div class="bar"><i style="width:${pct}%"></i></div><span>${Math.min(s.done + 1, s.total)}/${s.total}</span></div>
    <div class="card study">
      <div class="level">${packs[card.tag]?.emoji || ''} ${esc(packs[card.tag]?.title || '')} · ${levelTxt}</div>
      <div class="en ${cs.shown ? '' : 'hidden-text'}" id="en">${cs.result ? cs.result.html : esc(card.en)}</div>
      ${cs.shown ? '' : '<div class="reveal-hint">👆 먼저 듣고, 문장을 눌러서 확인하세요</div>'}
      <div class="controls">
        <button class="btn soft" id="play">🔊 듣기</button>
        <button class="btn soft" id="slow">🐢 천천히</button>
        <button class="btn mic" id="mic">🎤 따라 말하기</button>
      </div>
      ${cs.result ? `<div class="result">
        <div class="score">${cs.result.score}% ${cs.result.score >= 90 ? '완벽해요! 🎉' : cs.result.score >= 70 ? '좋아요 👍' : cs.result.score >= 40 ? '조금만 더!' : '다시 해볼까요?'}</div>
        <div class="heard">들린 문장: “${esc(cs.result.heard)}”</div></div>` : ''}
      ${cs.meaning ? `<div class="meaning">
        <div class="ko-big">${esc(card.ko)}</div>
        <div class="chips">${(card.words || []).map(w => `<button class="chip" data-say="${esc(w.w)}"><b>${esc(w.w)}</b>${esc(w.m)}</button>`).join('')}</div>
      </div>` : `<button class="btn ghost" id="meaningBtn">💡 뜻 보기</button>`}
      <div class="answer row">
        <button class="btn warn" id="unsure">🤔 헷갈려요</button>
        <button class="btn good" id="know">😎 알아요</button>
      </div>
    </div>`;

  $('#play').onclick = () => speak(card.en);
  $('#slow').onclick = () => speak(card.en, Math.max(0.5, state.settings.rate - 0.3));
  $('#en').onclick = () => { if (!cs.shown) { cs.shown = true; renderSession(view); } };
  const mb = $('#meaningBtn'); if (mb) mb.onclick = () => { cs.meaning = true; cs.shown = true; renderSession(view); };
  view.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say));
  const mic = $('#mic');
  mic.onclick = () => listen(alts => {
    if (!alts) return;
    const best = alts.map(a => ({ heard: a, ...colorTarget(card.en, a) })).sort((a, b) => b.score - a.score)[0];
    cs.result = best; cs.shown = true;
    if (session === s) renderSession(view);
  }, on => { mic.classList.toggle('listening', on); mic.textContent = on ? '⏹ 듣는 중… (누르면 멈춤)' : '🎤 따라 말하기'; });
  const answer = knew => {
    if (rec) rec.abort();
    speechSynthesis?.cancel();
    const firstTime = !s.requeued.has(card.id);
    if (firstTime) { grade(card, knew); s.done++; if (knew) s.knew++; }
    s.queue.shift();
    // an "unsure" card comes back once more at the end of this session
    if (!knew && firstTime) { s.requeued.add(card.id); s.queue.push(card.id); }
    s.cardState = null;
    renderSession(view);
  };
  $('#unsure').onclick = () => answer(false);
  $('#know').onclick = () => answer(true);

  if (state.settings.autoplay && !cs.played) { cs.played = true; setTimeout(() => speak(card.en), 250); }
}

function renderSettings(view) {
  setChrome('설정', { tab: 'settings' });
  const st = state.settings;
  view.innerHTML = `
    <div class="card">
      <div class="setting"><label for="rate">말하기 속도 <span class="muted small" id="rateVal">${st.rate.toFixed(1)}x</span></label>
        <input type="range" id="rate" min="0.5" max="1.3" step="0.1" value="${st.rate}"></div>
      <div class="setting"><label for="voice">목소리</label>
        <select id="voice"><option value="">자동 (미국 영어)</option>${voices.map(v => `<option value="${esc(v.name)}" ${v.name === st.voice ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('')}</select></div>
      <div class="setting"><label for="test">목소리 테스트</label><button class="btn soft" id="test" style="width:auto;padding:8px 14px">🔊 재생</button></div>
      <div class="setting"><label for="hide">듣기 먼저 (문장 가리기)</label><input type="checkbox" id="hide" ${st.hideText ? 'checked' : ''}></div>
      <div class="setting"><label for="auto">카드가 나오면 자동 재생</label><input type="checkbox" id="auto" ${st.autoplay ? 'checked' : ''}></div>
    </div>
    <div class="card">
      <div class="setting"><label>콘텐츠 <span class="muted small">${packOrder.length}개 상황 · ${allCards().length}문장</span></label>
        <button class="btn soft" id="sync" style="width:auto;padding:8px 14px">업데이트 확인</button></div>
      <div class="setting"><label>음성 인식</label><span class="muted small">${SR ? '사용 가능 ✅' : '이 브라우저는 미지원'}</span></div>
    </div>
    <div class="card">
      <button class="btn ghost" id="reset">학습 기록 초기화</button>
    </div>`;
  $('#rate').oninput = e => { st.rate = +e.target.value; $('#rateVal').textContent = st.rate.toFixed(1) + 'x'; save(); };
  $('#voice').onchange = e => { st.voice = e.target.value; save(); speak('Hi! Nice to meet you.'); };
  $('#test').onclick = () => speak("Hi! It's nice to finally meet you in person.");
  $('#hide').onchange = e => { st.hideText = e.target.checked; save(); };
  $('#auto').onchange = e => { st.autoplay = e.target.checked; save(); };
  $('#sync').onclick = () => syncPacks({ manual: true });
  $('#reset').onclick = () => {
    if (!confirm('모든 학습 기록과 연속 학습일이 지워져요. 계속할까요?')) return;
    const settings = state.settings;
    Object.assign(state, defaults(), { settings });
    save(); toast('초기화했어요'); render();
  };
}

/* ============ Boot ============ */
render();
syncPacks();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !navigator.serviceWorker.controller) return;
    reloaded = true;
    if (!session) location.reload();
  });
}
