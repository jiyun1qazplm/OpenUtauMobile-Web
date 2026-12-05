'use strict';
/* =========================================================================
   OpenUtau Mobile 网页版 —— 带真实引擎的编辑器
   ========================================================================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function esc(s) {
  return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function rgba(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function rr(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return;
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const LOGOS = {};
function cacheLogos() {
  $$('#logoSources [data-logo]').forEach(s => { LOGOS[s.dataset.logo] = s.innerHTML; });
}
function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = state.theme === 'dark' ? '#303030' : '#D0D0D0';
  $$('.logotype').forEach(el => { el.innerHTML = LOGOS[state.theme] || LOGOS.dark || ''; });
  refreshColors();
  if (state.nav[state.nav.length - 1] === 'editor') renderEditor();
}

let COL = {};
function refreshColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = n => cs.getPropertyValue(n).trim();
  COL = {
    primary: g('--primary'), primaryDerive: g('--primary-derive'),
    text: g('--text'), textDim: g('--text-dim'), window: g('--window'),
    titlebar: g('--titlebar'), trackTop: g('--track-h-top'), trackHeader: g('--track-header'),
    trackBg: g('--track-bg'), panel: g('--panel'), divider: g('--divider'),
    itemDivider: g('--item-divider'), expBg: g('--exp-bg'), expSide: g('--exp-side'),
    handle: g('--handle'), keyWhite: g('--key-white'), keyBlack: g('--key-black'),
    keyTextWhite: g('--key-text-white'), keyTextBlack: g('--key-text-black'),
    rollWhite: g('--roll-white'), rollBlack: g('--roll-black'),
    barline: g('--barline'), beatline: g('--beatline'), timelineBg: g('--timeline-bg'),
    playhead: g('--playhead'), lyrics: g('--lyrics'), partLabel: g('--part-label'),
    pitch: g('--pitch'), selectedNote: g('--selected-note'), iconPrimary: g('--icon-primary'),
    outside: g('--outside')
  };
}

/* K: 引擎模块；A: 运行状态挂载在同一命名空间；U: 数据集适配层（U = K.A） */
const K = window.OU;
const A = K;
const U = K.A;
if (!K || !U) console.error('引擎模块未加载：window.OU =', K);
const RES = 480;

/* ========================= 运行状态 ========================= */
A.project = null;
A.singers = [];
A.banks = {};
A.recent = [];
A.dirty = false;
A.fileName = '';

const state = {
  theme: 'dark',
  nav: ['home'],
  selTrack: 0,
  selPart: 0,
  selected: new Set(),
  expSel: new Set(),
  noteMode: 'note',
  expTool: 'hand',
  snap: true,
  snapDiv: 4,
  detail: false,
  playing: false,
  playTick: 0,
  trackPpt: 0.052,
  trackLeft: 0,
  prLeft: 0,
  prPpt: 0.07,
  keyH: 14,
  scrollY: 0,
  mousePan: null,
  pinch: null,
  suppressUntil: 0,
  tapBlock: 0,
  suppressClick: false,
  expHeight: 150,
  expGain: 1,
  drawCursor: null,
  undo: [],
  redo: [],
  lastTap: { note: null, time: 0 },
  settings: {
    autoScroll: true, refreshRate: 60, precision: '精细', portrait: true,
    customPortrait: false, keepScreen: true, pianoClick: '无声',
    preRender: true, skipMuted: false, output: '扬声器',
    theme: '深色', language: '简体中文'
  }
};
state.scrollY = (119 - 80) * state.keyH;
/* ========================= 导航 / toast ========================= */
function nav(id) {
  if (state.nav[state.nav.length - 1] === id) return;
  state.nav.push(id);
  paintNav();
}
function back() {
  if (state.nav.length > 1) { state.nav.pop(); paintNav(); }
}function paintNav() {
  const cur = state.nav[state.nav.length - 1];
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + cur));
  if (cur === 'editor') { if (!$('#trackHeads').children.length) renderTrackHeads(); requestAnimationFrame(renderEditor); }
  if (cur === 'singers') renderSingers();
  if (cur === 'settings') renderSettings();
}
let toastTimer = 0;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ========================= 首页 ========================= *//* ---------------- 工程工具 ---------------- */
function songTitle() { return A.project.name || '未命名'; }
function setSongTitle(v) { A.project.name = v; }
const axisOf = () => U.axis(A.project);
const bumpRevision = () => { A.revision = (A.revision || 0) + 1; markDirty(); };

function newProjectObject() {
  const p = A.newProject();
  p.tracks[0].TrackName = '主唱';
  p.tracks[0].TrackColor = 'Pink';
  if (A.singers.length) p.tracks[0].singer = A.singers[0].id;
  return p;
}

/* 打开工程：加入最近列表 */
function openProjectInEditor(proj, fileName) {
  const P = A.normalizeProject(proj);
  A.project = P;
  A.fileName = fileName || (P.name + '.ustx');
  A.revision = (A.revision || 0) + 1;
  A.dirty = false;
  if (!A.recent.includes(fileName || '')) {
    A.recent = [fileName || (P.name + '.ustx')].concat(A.recent.filter(r => r !== fileName)).slice(0, 20);
    saveRecent();
  }
  state.selTrack = 0;
  state.selPart = 0;
  state.selected.clear();
  state.expSel.clear();
  state.playTick = 0;
  const first = U.partsOf(P, 0)[0] || P.parts[0];
  // 视野对准分片里的音符音域
  const allNotes = P.parts.reduce((a, p2) => a.concat(p2.notes), []);
  if (allNotes.length) {
    const lo = Math.min(...allNotes.map(n => n.tone)), hi = Math.max(...allNotes.map(n => n.tone));
    const mid = (lo + hi) / 2;
    state.scrollY = clamp((119 - mid) * state.keyH - 160, 0, 119 * state.keyH - 40);
  } else state.scrollY = (119 - 72) * state.keyH;
  if (first) {
    state.prLeft = Math.max(0, first.position - 480);
    state.trackLeft = Math.max(0, first.position - 1920);
  } else {
    state.prLeft = 0; state.trackLeft = 0;
  }
  state.nav = [state.nav[0] === 'editor' ? 'editor' : 'home', 'editor'];
  if (state.nav.length === 2 && state.nav[0] !== 'editor') state.nav = ['home', 'editor'];
  renderTrackHeads();
  paintNav();
}




/* ========================= 编辑器：轨道头 ========================= */
/* ---------------- 歌手查找 ---------------- */
function singerById(id) { return A.singers.find(s => s.id === id) || null; }
function singerLabel(id) {
  const s = singerById(id);
  return s ? s.name : null;
}
function trackSinger(t) {
  const s = singerById(t.singer);
  if (s && s.avatar) return { kind: 'img', src: s.avatar };
  return { kind: 'text', text: s ? (s.name || '?').slice(0, 1) : '?', none: !s };
}

function renderTrackHeads() {
  const host = $('#trackHeads');
  if (!host || !A.project) return;
  host.innerHTML = '';
  A.project.tracks.forEach((tr, i) => {
    const sg = trackSinger(tr);
    const head = document.createElement('div');
    head.className = 'track-head' + (i === state.selTrack ? ' current' : '') + (tr.Mute ? ' muted' : '');
    head.style.height = '60px';
    head.innerHTML = `
      <div class="ttag" style="background:${U.trackColor(tr)}" data-act="mute"><span>${i + 1}</span><div class="muted-layer"></div></div>
      <div class="tinfo">
        <div class="avatar ${sg.none ? 'no-singer' : ''}" data-act="singer">${sg.kind === 'img' ? `<img src="${sg.src}" alt="">` : esc(sg.text)}</div>
        <div class="tname" data-act="rename">${esc(tr.TrackName)}</div>
      </div>`;
    head.addEventListener('click', e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      state.selTrack = i;
      if (act === 'mute') { pushHistory(); U.setMuted(tr, !tr.Mute); renderTrackHeads(); drawTrack(); }
      else if (act === 'singer') { pushHistory(); chooseSinger(i); }
      else if (act === 'rename') { pushHistory(); renameTrack(i); }
      else { selectFirstPart(i); }
      drawTrack();
    });
    host.appendChild(head);
  });
  updateTrackAreaHeight();
}
function selectFirstPart(trackNo) {
  state.selTrack = trackNo;
  state.selPart = 0;
  state.selected.clear();
  state.expSel.clear();
  const pt = U.partsOf(A.project, trackNo)[0];
  if (pt) state.prLeft = Math.max(0, pt.position - 480);
  renderTrackHeads();
  renderEditor();
}
const selTrack = () => A.project.tracks[state.selTrack];
const selParts = () => U.partsOf(A.project, state.selTrack);
const selPart = () => selParts()[state.selPart] || null;
const trackEnd = () => A.project.parts.reduce((m, pt) => Math.max(m, U.partEnd(pt)), 0);
const ticksPerBar = () => U.barTicks(A.project, 1);
function mixColor(hex, a) { return rgba(hex, a); }
function lighten(hex, k) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex); if (!m) return hex;
  const n = parseInt(m[1], 16);
  const f = c => Math.min(255, Math.round(c + (255 - c) * k));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
/* ========================= 编辑器：画布基础 ========================= */
function ctxOf(cv) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}
const TL_H = 20, TRACK_H = 60;


/* ========================= 首页 ========================= */
function renderRecent() {
  const host = $('#recentCard');
  if (!host) return;
  if (!A.recent.length) {
    host.innerHTML = '<div class="recent-empty">这里还没有打开过的工程</div>';
    return;
  }
  host.innerHTML = A.recent.map((name, i) =>
    `<button class="recent-row" data-recent="${i}"><span class="rname">${esc(name)}</span></button>`).join('');
  $$('[data-recent]', host).forEach(btn => {
    btn.onclick = () => openRecentFile(A.recent[+btn.dataset.recent]);
  });
}
/* 浏览器无法直接读取上一次的本地路径，让用户重新选择同名文件 */
function openRecentFile(name) {
  if (!name) return;
  toast('浏览器不能直接打开上次的路径，请重新选择 ' + name);
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.ustx,.txt,.yaml';
  inp.onchange = () => { const f = inp.files[0]; if (f) openUstxFile(f); };
  inp.click();
}

/* =========================================================================
   模块 6c：界面数据适配（第二段）—— 绘制
   ========================================================================= */
function visBars(tickL, tickR) {
  // 返回可见小节号范围
  const P = A.project;
  let bar = Math.max(0, Math.floor(tickL / ticksPerBar()) - 1);
  const out = [];
  let t = U.barTicks(P, bar);
  while (t <= tickR + ticksPerBar()) {
    out.push({ bar, tick: t, len: U.barTicks(P, bar + 1) - t });
    bar++; t = U.barTicks(P, bar);
    if (out.length > 400) break;
  }
  return out;
}

/* ---------------- 走带 ---------------- */
function drawTrack() {
  const cv = $('#trackCanvas');
  if (!cv || !cv.getClientRects().length) return;
  const { ctx, w, h } = ctxOf(cv);
  const c = COL, ppt = state.trackPpt, left = state.trackLeft;
  const P = A.project;
  ctx.fillStyle = c.trackBg;
  ctx.fillRect(0, 0, w, h);
  // 时间轴背景
  ctx.fillStyle = c.timelineBg;
  ctx.fillRect(0, 0, w, TL_H);

  // 轨道
  P.tracks.forEach((tr, i) => {
    const y = TL_H + i * TRACK_H;
    ctx.fillStyle = tr.Mute ? c.trackBg : (i % 2 ? c.trackBg : c.trackBg);
    ctx.fillRect(0, y, w, TRACK_H);
    ctx.strokeStyle = 'rgba(128,128,128,.28)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y + TRACK_H + .5); ctx.lineTo(w, y + TRACK_H + .5); ctx.stroke();
    const color = U.trackColor(tr);
    U.partsOf(P, i).forEach(pt => {
      const x = (pt.position - left) * ppt;
      const pw = pt.duration * ppt;
      if (x > w || x + pw < 0) return;
      const isSel = i === state.selTrack && pt === selPart();
      ctx.fillStyle = rgba(color, tr.Mute ? .3 : .62);
      rr(ctx, x + 1, y + 2, pw - 2, TRACK_H - 4, 3);
      ctx.fill();
      if (isSel) {
        ctx.strokeStyle = c.selectedNote; ctx.lineWidth = 1.6; ctx.stroke();
      }
      // 分片里的音符
      ctx.fillStyle = 'rgba(20,20,20,.55)';
      pt.notes.forEach(n => {
        const nx = (pt.position + n.position - left) * ppt;
        if (nx < x || nx > x + pw) return;
        const ny = y + TRACK_H - 10 - clamp((n.tone - 55) * 1.6, 0, 34);
        ctx.fillRect(nx, ny, Math.max(1.2, 2.2), 8);
      });
      ctx.save();
      ctx.beginPath(); ctx.rect(x + 3, y + 3, Math.max(0, pw - 6), TRACK_H - 6); ctx.clip();
      ctx.fillStyle = c.partLabel;
      ctx.font = '10.5px "Noto Sans SC", system-ui, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(pt.name, x + 6, y + 6);
      ctx.restore();
    });
  });

  // 小节与拍
  const tickL = left, tickR = left + w / ppt;
  const bars = visBars(tickL, tickR);
  ctx.textBaseline = 'middle';
  bars.forEach(({ bar, tick, len }) => {
    const x = (tick - left) * ppt;
    ctx.strokeStyle = c.barline; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    ctx.fillStyle = c.text;
    ctx.font = '11px "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(String(bar + 1), x + 4, TL_H / 2 + 1);
    const beats = Math.max(1, Math.round(len / RES));
    for (let b = 1; b < beats; b++) {
      const bx = (tick + b * RES - left) * ppt;
      ctx.strokeStyle = c.beatline; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx, h); ctx.stroke();
    }
  });
  // 曲速标记
  P.tempos.forEach(tm => {
    const x = (tm.position - left) * ppt;
    if (x < -40 || x > w) return;
    ctx.fillStyle = '#e53935';
    ctx.fillRect(x - 1, 0, 2, h);
    ctx.fillStyle = c.text;
    ctx.font = '9px "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText('♪' + tm.bpm, x + 3, TL_H / 2);
  });
  ctx.strokeStyle = c.itemDivider;
  ctx.beginPath(); ctx.moveTo(0, TL_H + .5); ctx.lineTo(w, TL_H + .5); ctx.stroke();

  // 播放指针
  const px = (state.playTick - left) * ppt;
  if (px >= 0 && px <= w) {
    ctx.strokeStyle = c.playhead; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    ctx.fillStyle = c.playhead;
    ctx.beginPath(); ctx.moveTo(px - 4, 0); ctx.lineTo(px + 4, 0); ctx.lineTo(px, 6); ctx.closePath(); ctx.fill();
  }
}

/* ---------------- 琴键 ---------------- */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = t => NOTE_NAMES[((t % 12) + 12) % 12] + (Math.floor(t / 12) - 1);
function drawKeys() {
  const cv = $('#keysCanvas');
  if (!cv || !cv.getClientRects().length) return;
  const { ctx, w, h } = ctxOf(cv);
  const c = COL, kh = state.keyH, sy = state.scrollY;
  ctx.textBaseline = 'middle';
  for (let t = 119 - Math.floor(sy / kh); t >= 0; t--) {
    const y = (119 - t) * kh - sy;
    if (y > h) break;
    if (y + kh < 0) continue;
    const black = [1, 3, 6, 8, 10].includes(t % 12);
    ctx.fillStyle = black ? c.keyBlack : c.keyWhite;
    ctx.fillRect(0, y, w, kh);
    ctx.strokeStyle = black ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.22)';
    ctx.lineWidth = .6;
    ctx.beginPath(); ctx.moveTo(0, y + kh - .5); ctx.lineTo(w, y + kh - .5); ctx.stroke();
    ctx.fillStyle = black ? c.keyTextBlack : c.keyTextWhite;
    ctx.font = '8.5px "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(noteName(t), 5, y + kh / 2 + .5);
  }
}

/* ---------------- 钢琴卷帘 ---------------- */
function drawRoll() {
  const cv = $('#rollCanvas');
  if (!cv || !cv.getClientRects().length) return;
  const { ctx, w, h } = ctxOf(cv);
  const c = COL, kh = state.keyH, sy = state.scrollY;
  const part = selPart();
  const left = state.prLeft, ppt = state.prPpt;
  const P = A.project;

  for (let t = 119 - Math.floor(sy / kh); t >= 0; t--) {
    const y = (119 - t) * kh - sy;
    if (y > h) break;
    if (y + kh < 0) continue;
    ctx.fillStyle = [1, 3, 6, 8, 10].includes(t % 12) ? c.rollBlack : c.rollWhite;
    ctx.fillRect(0, y, w, kh);
  }

  const tickL = left, tickR = left + w / ppt;
  visBars(tickL, tickR).forEach(({ bar, tick, len }) => {
    const x = (tick - left) * ppt;
    ctx.strokeStyle = c.barline; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    const beats = Math.max(1, Math.round(len / RES));
    for (let b = 1; b < beats; b++) {
      const bx = (tick + b * RES - left) * ppt;
      ctx.strokeStyle = c.beatline; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx, h); ctx.stroke();
    }
  });

  if (!part) return;
  // 分片外阴影
  const px0 = (part.position - left) * ppt, px1 = (part.position + part.duration - left) * ppt;
  if (px0 > 0) { ctx.fillStyle = c.outside; ctx.fillRect(0, 0, px0, h); }
  if (px1 < w) { ctx.fillStyle = c.outside; ctx.fillRect(px1, 0, w - px1, h); }

  const tr = selTrack();
  const color = tr ? U.trackColor(tr) : '#F06292';
  const axis = axisOf();
  const sel = state.selected;

  // 音高曲线（音符 pitch，单位 0.1 半音）
  ctx.strokeStyle = c.pitch; ctx.lineWidth = 1.4;
  ctx.beginPath();
  let started = false;
  part.notes.forEach(n => {
    const nStart = part.position + n.position;
    const nEnd = nStart + n.duration;
    if (nEnd < tickL || nStart > tickR) return;
    const step = Math.max(1, Math.round((tickR - tickL) / 300));
    for (let tk = Math.max(nStart, tickL); tk <= Math.min(nEnd, tickR); tk += step) {
      const ms = axis.tickToMs(tk) - axis.tickToMs(nStart);
      const y = K.sampleNotePitch(n, ms) / 10;
      const py = (119 - n.tone) * kh - sy + kh / 2 - y * kh;
      const xx = (tk - left) * ppt;
      if (!started) { ctx.moveTo(xx, py); started = true; } else ctx.lineTo(xx, py);
    }
  });
  ctx.stroke();

  // 表情曲线（主表情若为曲线型，画在卷帘上）
  const primary = P.expSelectors[P.expPrimary];
  const pDesc = K.expDesc(P, primary);
  if (pDesc && pDesc.type === 2) {
    drawCurveOn(contextCurveSpec(pDesc, part, tickL, tickR), ctx, w, h, c);
  }

  // 音符
  part.notes.forEach(n => {
    const x = (part.position + n.position - left) * ppt;
    const nw = Math.max(5, n.duration * ppt);
    const y = (119 - n.tone) * kh - sy;
    if (x > w || x + nw < -2 || y > h || y + kh < 0) return;
    ctx.fillStyle = rgba(color, n._phonemeError ? .45 : .95);
    ctx.fillRect(x, y + 1, nw, kh - 2);
    if (sel.has(n)) {
      ctx.strokeStyle = c.selectedNote; ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 2, nw - 2, kh - 4);
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(x + 1, y, Math.max(0, nw - 2), kh); ctx.clip();
    ctx.fillStyle = c.lyrics;
    ctx.font = `${Math.min(11, Math.max(8, kh * .74))}px "Noto Sans SC", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(n.lyric, x + 4, y + kh / 2 + .5);
    ctx.restore();
  });

  // 选中音符右侧手柄（与 App 一致：黄色方块 + 两个三角）
  if (sel.size) {
    const hs = 12;
    sel.forEach(n => {
      const x = (part.position + n.position + n.duration - left) * ppt + 3;
      const y = (119 - n.tone) * kh - sy + kh / 2 - hs / 2;
      ctx.fillStyle = '#ffd400';
      rr(ctx, x, y, hs, hs, 3); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(x + 2, y + hs / 2); ctx.lineTo(x + hs / 2 - 1, y + hs - 3); ctx.lineTo(x + hs / 2 - 1, y + 3); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + hs - 2, y + hs / 2); ctx.lineTo(x + hs / 2 + 1, y + hs - 3); ctx.lineTo(x + hs / 2 + 1, y + 3); ctx.closePath(); ctx.fill();
    });
  }

  // 画笔/橡皮擦光标
  if (state.expTool !== 'hand' && state.drawCursor) {
    ctx.strokeStyle = '#ffd400'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(state.drawCursor.x, state.drawCursor.y, 6, 0, Math.PI * 2); ctx.stroke();
  }

  const px = (state.playTick - left) * ppt;
  if (px >= 0 && px <= w) {
    ctx.strokeStyle = c.playhead; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
  }
}

function contextCurveSpec(desc, part, tickL, tickR) {
  return { desc, part, tickL, tickR };
}
function drawCurveOn(spec, ctx, w, h, c) {
  const { desc, part, tickL, tickR } = spec;
  const left = state.prLeft, ppt = state.prPpt;
  const curve = U.curveAt(part, desc.abbr);
  if (!curve || !curve.xs.length) return;
  const n = Math.round(part.duration / 5);
  const map = v => h - ((v - desc.min) / Math.max(1e-6, desc.max - desc.min)) * h;
  ctx.beginPath();
  let started = false;
  for (let i = 0; i <= n; i++) {
    const x = i * 5;
    if (x < tickL - part.position - 5 || x > tickR - part.position + 5) continue;
    const v = U.expValueAt(A.project, part, { position: 0, duration: 0, phonemeExpressions: [], pitch: { data: [] } }, desc.abbr, part.position + x);
    const px = (part.position + x - left) * ppt;
    const py = map(v);
    if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = c.primary; ctx.lineWidth = 1.5; ctx.stroke();
}

/* ---------------- 音素条 ---------------- */
function drawPhoneme() {
  const cv = $('#phonemeCanvas');
  if (!cv || !cv.getClientRects().length) return;
  const { ctx, w, h } = ctxOf(cv);
  const c = COL, part = selPart();
  ctx.font = '10px "Noto Sans SC", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  if (!part) return;
  const left = state.prLeft, ppt = state.prPpt;
  const axis = axisOf();
  part.notes.forEach(n => {
    const x = (part.position + n.position - left) * ppt;
    const nw = Math.max(6, n.duration * ppt);
    if (x > w || x + nw < 0) return;
    ctx.strokeStyle = 'rgba(128,128,128,.35)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + .5, 6); ctx.lineTo(x + .5, h - 6); ctx.stroke();
    const ph = n._phonemes || phonize(n, part);
    ctx.save();
    ctx.beginPath(); ctx.rect(x + 1, 0, Math.max(0, nw - 2), h); ctx.clip();
    let acc = 0;
    ph.forEach((p, i) => {
      const px = x + nw * p.start;
      const pw = nw * p.len;
      if (i > 0) {
        ctx.strokeStyle = 'rgba(128,128,128,.5)';
        ctx.beginPath(); ctx.moveTo(px + .5, 6); ctx.lineTo(px + .5, h - 6); ctx.stroke();
      }
      ctx.fillStyle = p.missing ? '#e53935' : c.text;
      ctx.fillText(p.symbol, px + 3, h / 2);
      acc += p.len;
    });
    ctx.restore();
  });
  const px = (state.playTick - left) * ppt;
  if (px >= 0 && px <= w) {
    ctx.strokeStyle = c.playhead; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
  }
}
/* 音符 → 音素（界面展示用；使用已加载声库的别名） */
function phonize(n, part) {
  if (n._phonemes && n._phonemes.length) return n._phonemes;
  const bank = currentBank();
  const idx = part.notes.indexOf(n);
  const prevNote = idx > 0 ? part.notes[idx - 1] : null;
  const prev = prevNote ? { vowel: K.kanaVowel(prevNote.lyric), syllable: K.lyricSyllable(prevNote.lyric) } : null;
  const res = K.phonemize(n.lyric, prev, idx === 0, { bank: bank ? bank.aliases : null });
  let ph = res.phonemes;
  // 音库缺 VCV 时退回 CV，并在显示上标出（与引擎实际取用一致）
  if (bank) {
    const usable = [];
    ph.forEach(px => {
      if (bank.lookup.hasAlias(px.symbol, n.tone)) { usable.push(px); return; }
      const syl = K.normalizeAlias(px.symbol || '').slice(px.kind === 'vcv' ? 1 : 0);
      if (syl && bank.lookup.hasAlias(syl, n.tone)) usable.push(Object.assign({}, px, { symbol: syl, missing: false }));
      else usable.push(Object.assign({}, px, { missing: true }));
    });
    if (usable.length) {
      const sum = usable.reduce((a, b) => a + b.len, 0) || 1;
      let acc = 0;
      ph = usable.map(px => { const q = Object.assign({}, px, { start: acc, len: px.len / sum }); acc += px.len / sum; return q; });
    }
  }
  n._phonemes = ph;
  return ph;
}
function currentBank() {
  const tr = selTrack();
  return tr && tr.singer ? A.banks[tr.singer] || null : null;
}

/* ---------------- 表情区 ---------------- */
function drawExp() {
  const cv = $('#expCanvas');
  if (!cv || !cv.getClientRects().length) return;
  const { ctx, w, h } = ctxOf(cv);
  const c = COL, part = selPart();
  const P = A.project;
  ctx.strokeStyle = 'rgba(128,128,128,.25)';
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach(v => {
    const y = h - 0.5 * h - (v - 0.5) * h * (state.expGain || 1);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  });
  if (!part) return;
  const left = state.prLeft, ppt = state.prPpt;
  const tickL = left, tickR = left + w / ppt;
  visBars(tickL, tickR).forEach(({ tick }) => {
    const x = (tick - left) * ppt;
    ctx.strokeStyle = 'rgba(128,128,128,.22)';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  });

  const abbr = P.expSelectors[P.expPrimary];
  const desc = K.expDesc(P, abbr);
  if (!desc) return;
  // 副表情以细线叠加显示
  const secAbbr = P.expSelectors[P.expSecondary];
  const method = U.expMethod(desc);
  const gain = state.expGain || 1;
  const range = Math.max(1e-6, desc.max - desc.min);
  if (method === 'curve') {
    const curve = U.curveAt(part, abbr);
    const valueAt = x => {
      if (!curve || !curve.xs.length) return desc.defaultValue;
      return curveValAt(curve, x, desc.defaultValue);
    };
    const n = Math.round(part.duration / 5);
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = i * 5;
      const px = (part.position + x - left) * ppt;
      const v = (valueAt(x) - desc.min) / range;
      const py = h - 0.5 * h - (v - 0.5) * h * gain;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.strokeStyle = c.primary; ctx.lineWidth = 2; ctx.stroke();
    // 填充到底部
    const firstPx = (part.position - left) * ppt, lastPx = (part.position + part.duration - left) * ppt;
    ctx.lineTo(lastPx, h); ctx.lineTo(firstPx, h); ctx.closePath();
    ctx.fillStyle = rgba('#fe71a3', .22); ctx.fill();
  } else if (method === 'num') {
    part.notes.forEach(n => {
      const x = (part.position + n.position - left) * ppt;
      const nw = Math.max(3, n.duration * ppt);
      const v = (U.expValueOf(P, n, abbr) - desc.min) / range;
      const y = h - 0.5 * h - (v - 0.5) * h * gain;
      ctx.fillStyle = rgba('#fe71a3', .75);
      ctx.fillRect(x, y - 2, nw, 4);
      ctx.fillRect(x, h - 4, 2, 4);
    });
  } else {
    // 选项型：显示文字块
    part.notes.forEach(n => {
      const x = (part.position + n.position - left) * ppt;
      const nw = Math.max(8, n.duration * ppt);
      const v = U.expValueOf(P, n, abbr);
      const opt = (desc.options || [])[Math.round(v)] || String(v);
      ctx.fillStyle = rgba('#fe71a3', .25);
      ctx.fillRect(x + 1, h * 0.32, nw - 2, h * 0.36);
      ctx.fillStyle = c.text; ctx.font = '10px "Noto Sans SC", system-ui, sans-serif';
      ctx.fillText(opt, x + 3, h * 0.5);
    });
  }
  const px = (state.playTick - left) * ppt;
  if (px >= 0 && px <= w) {
    ctx.strokeStyle = c.playhead; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
  }
}
function curveValAt(curve, x, def) {
  const xs = curve.xs, ys = curve.ys;
  if (!xs.length) return def;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0, hi = xs.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const t = (x - xs[lo]) / Math.max(1e-6, xs[hi] - xs[lo]);
  return Math.round(ys[lo] + (ys[hi] - ys[lo]) * t);
}

function updateTrackAreaHeight() {
  const n = A.project.tracks.length;
  const h = Math.min(TL_H + n * TRACK_H + 40, 300);
  const el = $('#trackArea');
  if (el) el.style.height = h + 'px';
}
const maxScrollY = () => Math.max(0, 119 * state.keyH - 40);

function scrollBy(dx, dy) {
  if (dx) state.prLeft = Math.max(0, state.prLeft - dx / state.prPpt);
  if (dy) state.scrollY = clamp(state.scrollY + dy, 0, maxScrollY());
}
function zoomBy(k, mx, my) {
  const anchorTick = state.prLeft + mx / state.prPpt;
  const anchorRow = (state.scrollY + my) / state.keyH;
  state.prPpt = clamp(state.prPpt * k, .02, .9);
  state.keyH = clamp(state.keyH * k, 6, 40);
  state.prLeft = Math.max(0, anchorTick - mx / state.prPpt);
  state.scrollY = clamp(anchorRow * state.keyH - my, 0, maxScrollY());
}
function redrawRolls() { drawKeys(); drawRoll(); drawPhoneme(); drawExp(); }

function renderEditor() {
  if (state.nav[state.nav.length - 1] !== 'editor') return;
  updateTrackAreaHeight();
  const title = $('#editorTitle');
  if (title) title.textContent = (songTitle() || '未命名') + (A.dirty ? ' •' : '');
  const p = selPart();
  $('#dividerPart').textContent = p ? p.name : '—';
  const tr = selTrack();
  $('#dividerColor').style.background = tr ? U.trackColor(tr) : COL.primary;
  $('#mode-note').classList.toggle('active', state.noteMode === 'note');
  $('#mode-pitch').classList.toggle('active', state.noteMode === 'pitch');
  drawTrack(); drawKeys(); drawRoll(); drawPhoneme(); drawExp();
  updatePlayIcon();
  updateExpButtons();
}

function updateExpButtons() {
  const P = A.project;
  const abbrs = P.expSelectors;
  const pri = K.expDesc(P, abbrs[P.expPrimary]);
  const sec = K.expDesc(P, abbrs[P.expSecondary]);
  const b1 = $('#btnExpPrimary'), b2 = $('#btnExpSecondary');
  if (b1) b1.textContent = pri ? pri.abbr.toUpperCase() : '—';
  if (b2) b2.textContent = sec ? sec.abbr.toUpperCase() : '—';
  $$('.exp-btn[data-tool]').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === state.expTool);
    b.classList.toggle('sub', b.dataset.tool !== state.expTool);
  });
}
/* =========================================================================
   模块 6d：界面数据适配（第三段）—— 交互、弹窗、页面、启动
   ========================================================================= */
function snapTick(t) {
  if (!state.snap) return Math.round(t);
  const step = RES / 4;
  return Math.round(t / step) * step;
}
function xToTick(x, left, ppt) { return left + x / ppt; }
function yToTone(y) { return clamp(119 - Math.floor((y + state.scrollY) / state.keyH), 0, 119); }
function markGestureEnd() { state.suppressUntil = performance.now() + 300; }

function hitNote(px, py) {
  const part = selPart();
  if (!part) return null;
  const tick = xToTick(px, state.prLeft, state.prPpt) - part.position;
  const tone = yToTone(py);
  for (let i = part.notes.length - 1; i >= 0; i--) {
    const n = part.notes[i];
    if (n.tone === tone && tick >= n.position && tick <= n.position + n.duration) return n;
  }
  return null;
}

/* ---------------- 编辑操作记录（内核式命令） ---------------- */
const Cmd = {
  run(cmd) {
    pushHistory();
    cmd.apply();
    invalidatePhoneme();
    bumpRevision();
    renderTrackHeads();
    renderEditor();
  }
};
function invalidatePhoneme() {
  A.project.parts.forEach(pt => pt.notes.forEach(n => { n._phonemes = null; n._phonemeError = false; }));
}

/* ---------------- 滚轮 / 手势：卷帘 ---------------- */
let mouseDown = null;
function bindRoll() {
  const cv = $('#rollCanvas');
  let drag = null;
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    if (state.pinch) return;
    const r = cv.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      cv.setPointerCapture(e.pointerId);
      state.mousePan = { lastX: e.clientX, lastY: e.clientY };
      return;
    }
    if (e.pointerType !== 'mouse') return;   // 手指交给全局手势
    const part = selPart();
    if (!part) return;
    const n = hitNote(px, py);
    if (state.noteMode === 'pitch') {
      if (n) {
        state.selected.clear(); state.selected.add(n);
        pushHistory();
        drag = { pitch: true, n, py, base: n.pitch.data.map(p => p.Y), t0: performance.now(), started: false };
        drawRoll();
      }
      return;
    }
    if (n) {
      const now = performance.now();
      if (state.lastTap.note === n && now - state.lastTap.time < 340) {
        state.lastTap = { note: null, time: 0 };
        editLyrics(n);
        return;
      }
      state.lastTap = { note: n, time: now };
      if (!state.selected.has(n)) { state.selected.clear(); state.selected.add(n); }
      drag = {
        n, px, py, started: false, moved: false,
        start: [...state.selected].map(x => ({ n: x, pos: x.position, tone: x.tone, dur: x.duration })),
        resize: e.shiftKey
      };
      drawRoll();
    } else {
      mouseDown = { px, py };
    }
  });
  cv.addEventListener('pointermove', e => {
    if (state.pinch) return;
    if (state.mousePan) {
      const dx = e.clientX - state.mousePan.lastX, dy = e.clientY - state.mousePan.lastY;
      state.mousePan.lastX = e.clientX; state.mousePan.lastY = e.clientY;
      scrollBy(dx, -dy); redrawRolls();
      return;
    }
    if (!drag) return;
    const r = cv.getBoundingClientRect();
    const py = e.clientY - r.top, px = e.clientX - r.left;
    if (drag.pitch) {
      if (Math.abs(py - drag.py) < 3) return;
      const semis = (drag.py - py) / state.keyH;
      drag.n.pitch.data.forEach((p, i) => { p.Y = drag.base[i] + semis * 10; });
      drag.n.pitch.data.sort((a, b) => a.X - b.X);
      drawRoll();
      return;
    }
    const dist = Math.abs(px - drag.px) + Math.abs(py - drag.py);
    if (!drag.started && dist < 7) return;
    drag.started = true;
    if (!drag.moved) { pushHistory(); drag.moved = true; }
    if (drag.resize) {
      const nd = snapTick(drag.start[0].dur + (px - drag.px) / state.prPpt);
      drag.n.duration = Math.max(10, nd);
    } else {
      const dt = Math.round((px - drag.px) / state.prPpt);
      const dTone = -Math.round((py - drag.py) / state.keyH);
      drag.start.forEach(s2 => {
        s2.n.position = Math.max(0, snapTick(s2.pos + dt));
        s2.n.tone = clamp(s2.tone + dTone, 0, 119);
      });
      const part = selPart();
      part.notes.sort((a, b) => a.position - b.position);
      U.extendPart(part);
    }
    drawRoll(); drawKeys();
  });
  cv.addEventListener('pointerup', () => { state.mousePan = null; drag = null; });
  cv.addEventListener('pointercancel', () => { drag = null; state.mousePan = null; state.pinch = null; });
  cv.addEventListener('click', e => {
    if (state.suppressClick) { state.suppressClick = false; return; }
    if (performance.now() < state.suppressUntil || performance.now() < (state.tapBlock || 0)) { if (window.OU.__dbg2) console.log('click blocked', performance.now() < state.suppressUntil, performance.now() < (state.tapBlock||0)); return; }
    const r = cv.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (hitNote(px, py)) { if (window.OU.__dbg2) console.log('hit note'); return; }
    if (window.OU.__dbg2) console.log('create at', px, py, 'singer?', A.singers.length);
    if (state.selected.size) { state.selected.clear(); drawRoll(); return; }
    const part = selPart();
    if (!part) return;
    if (!A.singers.length) {
      confirmBox('还没有歌手', '新建音符前需要先导入一个声库（UTAU 声库可直接演唱）。是否前往导入？', '前往导入', () => { nav('singers'); setTimeout(() => { const b = $('#btnAddSinger'); if (b) b.click(); }, 300); });
      return;
    }
    const tick = snapTick(xToTick(px, state.prLeft, state.prPpt));
    const tone = yToTone(py);
    // 默认长度：一拍，或吸附网格
    const grid = state.snap ? RES / state.snapDiv : RES;
    const pos = Math.max(0, Math.round((tick - part.position) / grid) * grid);
    const note = U.addNote(part, pos, tone, RES, K.DEFAULT_LYRIC);
    pushHistory();
    state.selected.clear(); state.selected.add(note);
    invalidatePhoneme();
    drawRoll(); drawPhoneme();
    editLyrics(note, true);
  });
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      state.prLeft = Math.max(0, state.prLeft + (e.deltaX || e.deltaY) / state.prPpt);
    } else {
      state.scrollY = clamp(state.scrollY + e.deltaY, 0, maxScrollY());
    }
    redrawRolls();
  }, { passive: false });
  // 双指缩放
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  cv.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      drag = null;
      const r = cv.getBoundingClientRect(), m = mid(e.touches);
      state.pinch = { d: dist(e.touches), mx: m.x - r.left, my: m.y - r.top };
      state.suppressUntil = performance.now() + 900;
    }
  }, { passive: true });
  cv.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && state.pinch) {
      e.preventDefault();
      const d = dist(e.touches);
      if (!d || !state.pinch.d) return;
      zoomBy(d / state.pinch.d, state.pinch.mx, state.pinch.my);
      state.pinch.d = d;
      state.suppressUntil = performance.now() + 900;
      redrawRolls();
    }
  }, { passive: false });
  cv.addEventListener('touchend', e => { if (e.touches.length < 2 && state.pinch) { state.pinch = null; markGestureEnd(); } }, { passive: true });
  cv.addEventListener('touchcancel', () => { state.pinch = null; markGestureEnd(); }, { passive: true });
}

function setExpHeight() {
  $('.exp-area').style.height = state.expHeight + 'px';
  drawExp();
}

/* ---------------- 全局手势 ---------------- */
function bindTouchGestures() {
  const scr = $('#screen-editor');
  const THRESH = 8;
  const g = { active: false, x: 0, y: 0, onTrack: false, axis: null, roll: false, inKeys: false, inExp: false, target: null };
  const distance = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const middle = t => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  scr.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      g.active = false;
      const r = $('#rollCanvas').getBoundingClientRect(), m = middle(e.touches);
      state.pinch = { d: distance(e.touches), mx: m.x - r.left, my: m.y - r.top };
      state.suppressUntil = performance.now() + 900;
      return;
    }
    g.active = false;
    if (e.touches.length !== 1) return;
    if (e.target.closest('button, input, select, a, .switch, .set-slider, .exp-side')) return;
    const t = e.touches[0];
    g.active = true; g.x = t.clientX; g.y = t.clientY; g.axis = null;
    g.target = e.target;
    g.onTrack = !!e.target.closest('.track-right');
    g.roll = e.target.id === 'rollCanvas';
    g.inKeys = !!e.target.closest('.piano-keys');
    g.inExp = !!e.target.closest('.exp-canvas');
  }, { passive: true });
  scr.addEventListener('touchmove', e => {
    if (state.pinch) {
      if (e.touches.length === 2) {
        e.preventDefault();
        const d = distance(e.touches);
        if (d && state.pinch.d) {
          zoomBy(d / state.pinch.d, state.pinch.mx, state.pinch.my);
          state.pinch.d = d;
          state.suppressUntil = performance.now() + 900;
        }
        redrawRolls();
      }
      return;
    }
    if (!g.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.axis) {
      if (Math.abs(dx) + Math.abs(dy) < THRESH) return;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      state.suppressUntil = performance.now() + 900;
      if (g.roll) state.suppressClick = true;
    }
    g.x = t.clientX; g.y = t.clientY;
    e.preventDefault();
    if (g.onTrack) {
      if (g.axis === 'x') { state.trackLeft = Math.max(0, state.trackLeft - dx / state.trackPpt); drawTrack(); }
      else { state.scrollY = clamp(state.scrollY - dy, 0, maxScrollY()); redrawRolls(); }
      return;
    }
    if (g.inKeys || (g.target && g.target.id === 'phonemeCanvas')) {
      if (g.axis === 'x') { scrollBy(dx, 0); drawRoll(); }
      else { state.scrollY = clamp(state.scrollY - dy, 0, maxScrollY()); redrawRolls(); }
      drawPhoneme();
      return;
    }
    if (g.inExp) {
      if (g.axis === 'x') { scrollBy(dx, 0); drawRoll(); }
      else { state.expGain = clamp(state.expGain * Math.exp(-dy / 180), 0.15, 6); drawExp(); }
      drawPhoneme();
      return;
    }
    if (g.axis === 'x') { scrollBy(dx, 0); drawRoll(); }
    else { state.scrollY = clamp(state.scrollY - dy, 0, maxScrollY()); redrawRolls(); }
    drawPhoneme();
  }, { passive: false });
  const end = e => {
    if (e.touches && e.touches.length >= 2) return;
    if (state.pinch) { state.pinch = null; markGestureEnd(); }
    g.active = false;
  };
  scr.addEventListener('touchend', end, { passive: true });
  scr.addEventListener('touchcancel', end, { passive: true });
}

/* ---------------- 琴键试听 ---------------- */
function bindKeys() {
  const cv = $('#keysCanvas');
  cv.addEventListener('click', e => {
    if (performance.now() < state.suppressUntil) return;
    const r = cv.getBoundingClientRect();
    const tone = yToTone(e.clientY - r.top);
    previewTone(tone);
  });
}
async function previewTone(tone) {
  if (!A.singers.length) { toast('还没有歌手声库'); return; }
  const tr = selTrack();
  const singer = await K.loadBank(tr && tr.singer ? tr.singer : A.singers[0].id);
  const sym = ['a', 'i', 'u', 'e', 'o'][tone % 5];
  const oto = singer.lookup.find(sym, tone);
  if (!oto) { toast(noteName(tone) + '  ·  声库缺少 ' + sym); return; }
  const sample = await singer.sample(oto.path);
  if (!sample) return;
  const ctx = K.Render.audioCtx || (K.Render.audioCtx = new AudioContext({ sampleRate: 44100 }));
  if (ctx.state === 'suspended') await ctx.resume();
  const dur = 0.6;
  const off = new OfflineAudioContext(1, Math.ceil(dur * 44100), 44100);
  const buf = off.createBuffer(1, Math.ceil(dur * 44100), 44100);
  const out = buf.getChannelData(0);
  const srcRate = sample._rate || 44100;
  const ratio = Math.pow(2, (59 - (oto.tone != null ? oto.tone : 60)) / 12) * srcRate / 44100;
  const start = Math.max(0, (oto.offset || 0) * srcRate);
  for (let i = 0; i < out.length; i++) {
    const sp = start + i * ratio;
    const i0 = Math.floor(sp);
    if (i0 < 0 || i0 >= sample.length - 1) break;
    const f = sp - i0;
    out[i] = (sample[i0] * (1 - f) + sample[i0 + 1] * f) * Math.min(1, i / 200, (out.length - i) / 800) * 0.8;
  }
  const ps = ctx.createBufferSource(); ps.buffer = buf; ps.connect(ctx.destination); ps.start();
}

/* ---------------- 走带点选分片 ---------------- */
function bindTrackCanvas() {
  const cv = $('#trackCanvas');
  let down = null, moved = false;
  cv.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; moved = false; });
  cv.addEventListener('pointermove', e => {
    if (!down) return;
    if (Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y) > 8) moved = true;
  });
  cv.addEventListener('click', e => {
    if (moved || performance.now() < state.suppressUntil || !down) { down = null; return; }
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    down = null;
    if (y < TL_H) {
      state.playTick = Math.max(0, xToTick(x, state.trackLeft, state.trackPpt));
      drawTrack(); drawRoll(); drawPhoneme(); drawExp();
      return;
    }
    const i = Math.floor((y - TL_H) / TRACK_H);
    if (i < 0 || i >= A.project.tracks.length) return;
    const tick = xToTick(x, state.trackLeft, state.trackPpt);
    const parts = U.partsOf(A.project, i);
    const idx = parts.findIndex(p => tick >= p.position && tick <= p.position + p.duration);
    if (idx >= 0) {
      state.selTrack = i; state.selPart = idx; state.selected.clear();
      state.prLeft = Math.max(0, parts[idx].position - 480);
      renderTrackHeads(); renderEditor();
    } else {
      state.selTrack = i; state.selPart = Math.min(state.selPart, Math.max(0, parts.length - 1));
      renderTrackHeads(); renderEditor();
    }
  });
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    state.trackLeft = Math.max(0, state.trackLeft + (e.deltaX || e.deltaY) / state.trackPpt);
    drawTrack();
  }, { passive: false });
}

/* ---------------- 渲染与播放 ---------------- */
let rafId = 0, lastFrame = 0;
function updatePlayIcon() {
  const use = $('#btnPlay use');
  if (use) use.setAttribute('href', state.playing ? '#ico-pause' : '#ico-play');
}
async function singersById(id) {
  if (!id) return null;
  if (A.banks[id]) return A.banks[id];
  try { const b = await K.loadBank(id); A.banks[id] = b; return b; } catch (e) { return null; }
}
async function playFull() {
  if (state.playing) { stopPlay(); return; }
  if (!A.singers.length) { toast('还没有歌手，请先在“歌手”页导入声库'); return; }
  const total = trackEnd();
  if (!total) { toast('工程里还没有音符'); return; }
  if (state.playTick >= total) state.playTick = 0;
  showBusy('正在渲染', 0);
  try {
    const res = await K.Render.renderAll(A.project, singersById, f => showBusy('正在渲染', f));
    const missing = res.partsOut.filter(p => p.error).length;
    if (missing) toast(missing + ' 个分片没有可用的歌手或音符，已跳过');
    hideBusy();
    const startSec = axisOf().tickToMs(state.playTick) / 1000;
    if (!res.buffer.length) { toast('没有生成音频'); return; }
    state.playing = true;
    await K.Render.play(res.buffer, startSec);
    lastFrame = performance.now();
    updatePlayIcon();
    const loop = ts => {
      if (!state.playing) return;
      const dt = Math.min(0.1, (ts - lastFrame) / 1000);
      lastFrame = ts;
      state.playTick += dt * (axisOf().bpmAt(state.playTick) / 60) * RES;
      if (state.playTick > trackEnd()) { state.playTick = trackEnd(); stopPlay(); return; }
      drawTrack(); drawRoll(); drawPhoneme(); drawExp();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  } catch (e) {
    hideBusy();
    toast('渲染失败：' + e.message);
    console.error(e);
  }
}
function stopPlay() {
  state.playing = false;
  cancelAnimationFrame(rafId);
  K.Render.stop();
  updatePlayIcon();
  drawTrack(); drawRoll(); drawPhoneme(); drawExp();
}
function showBusy(text, progress) {
  const el = $('#busy');
  if (!el) return;
  el.classList.add('show');
  $('#busyText').textContent = text;
  $('#busyBar').style.width = Math.round((progress || 0) * 100) + '%';
}
function hideBusy() { const el = $('#busy'); if (el) el.classList.remove('show'); }

/* ---------------- 历史 ---------------- */
function projectSnapshot() {
  return JSON.stringify({ t: A.project.tracks, p: A.project.parts, tm: A.project.tempos, ts: A.project.timeSignatures });
}
function pushHistory() {
  state.undo.push(projectSnapshot());
  if (state.undo.length > 60) state.undo.shift();
  state.redo.length = 0;
  A.dirty = true;
}
function restoreSnapshot(snap) {
  const o = JSON.parse(snap);
  A.project.tracks = o.t;
  A.project.voiceParts = o.p;
  A.project.parts.forEach(pt => pt.notes.forEach(n => { n._phonemes = null; }));
  state.selected.clear();
  A.revision = (A.revision || 0) + 1;
  renderTrackHeads(); renderEditor();
}
function doUndo() {
  if (!state.undo.length) { toast('没有可撤消的操作'); return; }
  state.redo.push(projectSnapshot());
  restoreSnapshot(state.undo.pop());
}
function doRedo() {
  if (!state.redo.length) { toast('没有可重做的操作'); return; }
  state.undo.push(projectSnapshot());
  restoreSnapshot(state.redo.pop());
}

/* ---------------- 弹窗 ---------------- */
function openPopup({ title, body = '', buttons = [], width, onOpen }) {
  const back = document.createElement('div');
  back.className = 'popup-backdrop';
  const pop = document.createElement('div');
  pop.className = 'popup';
  if (width) pop.style.width = width;
  pop.innerHTML = `<div class="popup-head">${esc(title)}</div><div class="popup-body">${body}</div>`;
  const foot = document.createElement('div');
  foot.className = 'popup-foot';
  const close = () => back.remove();
  buttons.forEach(b => {
    const el = document.createElement('button');
    el.className = 'btn ' + (b.cls || '');
    el.textContent = b.text;
    el.onclick = () => {
      const r = b.onClick ? b.onClick(pop, close) : undefined;
      if (r !== false) close();
    };
    foot.appendChild(el);
  });
  pop.appendChild(foot);
  back.appendChild(pop);
  $('#popup-root').appendChild(back);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  if (onOpen) onOpen(pop, close);
  return { pop, close, back };
}
function confirmBox(title, text, okText, onOk, danger) {
  openPopup({
    title, body: `<div style="padding:6px 4px;line-height:1.6">${esc(text)}</div>`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: okText || '确定', cls: danger ? 'danger' : '', onClick: () => { onOk && onOk(); } }]
  });
}

/* ---------------- 歌词编辑（内核 EditLyricsPopup 语义） ---------------- */
function editLyrics(note, isNew) {
  const part = selPart();
  if (!part) return;
  const idx = part.notes.indexOf(note);
  const { pop, close } = openPopup({
    title: '编辑歌词',
    body: `<input class="input" id="lyricInput" value="${esc(isNew ? '' : note.lyric)}" autocomplete="off" spellcheck="false" placeholder="假名 / 罗马字">`,
    buttons: [
      { text: '取消' },
      { text: '下一个', onClick: () => { if (!apply()) return false; next(); return false; } },
      { text: '确定', onClick: () => { apply(); } }
    ],
    onOpen: p => { const i = $('#lyricInput', p); i.focus(); i.select(); }
  });
  function apply() {
    const v = $('#lyricInput', pop).value.trim();
    if (!v && !isNew) return true;
    note.lyric = v || K.DEFAULT_LYRIC;
    U.extendPart(part);
    // 新音符默认音高曲线贴着音符音高（编辑器内不影响演唱时的滑音）
    note.pitch.snapFirst = false;
    note.pitch.data = [{ X: K.PORTAMENTO.start, Y: 0, shape: 'io' }, { X: K.PORTAMENTO.start + K.PORTAMENTO.length, Y: 0, shape: 'io' }];
    invalidatePhoneme();
    bumpRevision();
    drawRoll(); drawPhoneme();
    return true;
  }
  function next() {
    let nx = part.notes[idx + 1];
    if (!nx && A.singers.length === 0) { }
    if (!nx) {
      // 在末尾新建下一个音符
      nx = U.addNote(part, note.position + note.duration, note.tone, RES);
      pushHistory();
    }
    state.selected.clear(); state.selected.add(nx);
    close();
    editLyrics(nx, false);
  }
}

/* ---------------- 歌手选择 ---------------- */
function chooseSinger(trackIdx) {
  const tr = A.project.tracks[trackIdx];
  if (!A.singers.length) {
    openPopup({ title: '选择歌手', body: `<div class="popup-empty">还没有歌手，请前往歌手管理页面添加！</div>`, buttons: [{ text: '取消', cls: 'ghost' }, { text: '去添加', onClick: () => nav('singers') }] });
    return;
  }
  const body = `<div class="popup-list">${A.singers.map(s => `
    <button class="singer-card" data-sid="${esc(s.id)}" ${s.id === tr.singer ? 'style="outline:2px solid var(--primary);outline-offset:-2px"' : ''}>
      <div class="singer-type" style="background:${singerTypeColor(s.type)}"></div>
      <div class="singer-avatar" ${s.avatar ? `style="background:#000"` : `style="background:linear-gradient(135deg,#fe71a3,#CC2A63)"`}>${s.avatar ? `<img src="${s.avatar}" alt="">` : esc((s.name || '?').slice(0, 1))}</div>
      <div class="singer-meta"><div class="singer-name">${esc(s.name)}</div><div class="singer-id">ID: ${esc(s.id)}</div></div>
    </button>`).join('')}</div>`;
  const { pop, close } = openPopup({ title: '选择歌手', body, buttons: [{ text: '取消', cls: 'ghost' }, { text: '清除', cls: 'ghost', onClick: () => { U.setSinger(tr, ''); A.banks[tr.singer] = null; invalidatePhoneme(); renderTrackHeads(); renderEditor(); } }] });
  $$('[data-sid]', pop).forEach(b => b.onclick = () => {
    U.setSinger(tr, b.dataset.sid);
    invalidatePhoneme();
    bumpRevision();
    close();
    renderTrackHeads(); renderEditor();
    toast('已切换歌手：' + singerLabel(tr.singer));
  });
}
function singerTypeColor(type) {
  return { DiffSinger: '#F06292', Enunu: '#4DB6AC', Vogen: '#FFB74D', UTAU: '#E0E0E0', Voicevox: '#9575CD' }[type] || '#90A4AE';
}

function renameTrack(i) {
  const tr = A.project.tracks[i];
  openPopup({
    title: '重命名音轨',
    body: `<input class="input" id="renameInput" value="${esc(tr.TrackName)}">`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '确定', onClick: (pop) => { const v = $('#renameInput', pop).value.trim(); if (v) { U.setTrackName(tr, v); bumpRevision(); renderTrackHeads(); } } }],
    onOpen: p => { const i2 = $('#renameInput', p); i2.focus(); i2.select(); }
  });
}

/* ---------------- 打开 / 保存 USTX ---------------- */
function openUstxFile(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const proj = A.fromYaml(String(fr.result));
      openProjectInEditor(proj, file.name);
      toast('已打开 ' + file.name);
    } catch (e) {
      openPopup({ title: '错误', body: `<div class="popup-empty">无法打开项目文件，可能格式不受支持或文件已损坏。<br><small>${esc(e.message)}</small></div>`, buttons: [{ text: '关闭' }] });
    }
  };
  fr.readAsText(file, 'utf-8');
}
function saveUstx() {
  const name = (songTitle() || '未命名');
  const yaml = A.toYaml(A.project);
  const blob = new Blob([yaml], { type: 'text/plain;charset=utf-8' });
  downloadBlob(blob, name + '.ustx');
  A.fileName = name + '.ustx';
  A.dirty = false;
  renderEditor();
  toast('已保存 ' + name + '.ustx');
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
}

/* ---------------- 更多菜单 ---------------- */
function moreMenu() {
  const items = [
    ['导入音频', () => importAudio()],
    ['导入 MIDI', () => toast('MIDI 导入暂未实现')],
    ['导入轨道', () => importTrack()],
    ['导出音频', () => exportAudio()],
    ['导出工程', () => saveUstx()],
    ['分离伴奏', () => toast('伴奏分离需要 App 环境')],
    ['干声转换', () => toast('干声转换需要 App 环境')],
    ['曲速测定', () => toast('曲速测定需要 App 环境')],
    ['工程另存为', () => saveUstxAs()],
    ['表情管理', () => manageExpressions()],
    ['量化', () => quantize()],
    ['重命名', () => renameSong()]
  ];
  const body = `<div class="popup-list">${items.map(([t], i) => `<button class="menu-row" data-mi="${i}">${t}<span class="chev">›</span></button>`).join('')}</div>`;
  const { pop, close } = openPopup({ title: '更多', body, buttons: [{ text: '取消', cls: 'ghost' }] });
  $$('[data-mi]', pop).forEach(b => b.onclick = () => { close(); items[+b.dataset.mi][1](); });
}
function renameSong() {
  openPopup({
    title: '重命名',
    body: `<input class="input" id="songName" value="${esc(songTitle())}">`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '确定', onClick: p => { setSongTitle($('#songName', p).value.trim() || '未命名'); bumpRevision(); renderEditor(); } }],
    onOpen: p => $('#songName', p).select()
  });
}
function saveUstxAs() {
  openPopup({
    title: '工程另存为',
    body: `<input class="input" id="saveName" value="${esc(A.fileName || songTitle() + '.ustx')}">`,
    buttons: [{ text: '取消', cls: 'ghost' }, {
      text: '保存', onClick: p => {
        let n = $('#saveName', p).value.trim();
        if (!n) return false;
        if (!/\.ustx$/i.test(n)) n += '.ustx';
        A.fileName = n;
        setSongTitle(n.replace(/\.ustx$/i, ''));
        downloadBlob(new Blob([A.toYaml(A.project)], { type: 'text/plain;charset=utf-8' }), n);
        A.dirty = false;
        renderEditor();
      }
    }]
  });
}

/* ---------------- 导出音频 ---------------- */
function exportAudio() {
  openPopup({
    title: '导出音频选项',
    body: `
      <div class="field-label">采样率</div>
      <select class="input" id="expSr" style="padding:0 8px"><option value="44100">44100 Hz</option></select>
      <div class="field-label">位深</div>
      <select class="input" id="expBits" style="padding:0 8px"><option>16</option><option>24</option><option>32</option></select>
      <div class="field-label">混音模式</div>
      <select class="input" id="expMode" style="padding:0 8px"><option value="mix">缩混</option><option value="tracks">分轨（仅歌声轨道）</option></select>`,
    buttons: [{ text: '取消', cls: 'ghost' }, {
      text: '导出', onClick: async (pop, close) => {
        const bits = +$('#expBits', pop).value;
        const mode = $('#expMode', pop).value;
        close();
        showBusy('正在渲染', 0);
        try {
          if (mode === 'mix') {
            const res = await K.Render.renderAll(A.project, singersById, f => showBusy('正在导出', f));
            downloadBlob(K.encodeWav(res.buffer, bits), (songTitle() || 'song') + '.wav');
          } else {
            const axis = axisOf();
            const total = trackEnd();
            const totalSec = axis.tickToMs(total) / 1000 + 0.3;
            let i = 0;
            for (const tr of A.project.tracks) {
              i++;
              const singer = tr.singer ? await singersById(tr.singer) : null;
              if (!singer) continue;
              const partsOut = [];
              for (const pt of U.partsOf(A.project, tr.no)) {
                partsOut.push({ data: await K.renderPart({ project: A.project, part: pt, track: tr, bank: singer, sampleGetter: p => singer.sample(p), onProgress: f => showBusy('导出轨道 ' + i, f) }), volume: tr.Volume, pan: tr.Pan });
              }
              if (partsOut.length) downloadBlob(K.encodeWav(K.mixdown(partsOut, totalSec, 44100, false), bits), (songTitle() || 'song') + '_Track' + i + '.wav');
            }
          }
          hideBusy();
          toast('导出完成');
        } catch (e) { hideBusy(); toast('导出失败：' + e.message); console.error(e); }
      }
    }]
  });
}
function quantize() {
  const part = selPart();
  if (!part) return;
  const grid = RES / 4;
  pushHistory();
  let count = 0;
  part.notes.forEach(n => {
    const q = Math.round(n.position / grid) * grid;
    if (q !== n.position) { n.position = q; count++; }
  });
  part.notes.sort((a, b) => a.position - b.position);
  bumpRevision();
  renderEditor();
  toast('已量化 ' + count + ' 个音符');
}
function importAudio() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'audio/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const url = URL.createObjectURL(f);
    const audio = new Audio(url);
    audio.onloadedmetadata = () => {
      const tr = A.project.tracks[0];
      const ticks = Math.round(audio.duration * 2 * RES * (120 / axisOf().bpmAt(0)));
      const pt = U.addPart(A.project, 0, 0, ticks);
      pt.name = f.name;
      pt._audioUrl = url;
      pt.kind = 'wave';
      pushHistory();
      bumpRevision();
      renderTrackHeads(); renderEditor();
      toast('已导入音频 ' + f.name + '（仅作参考轨，不参与渲染）');
    };
  };
  inp.click();
}
function importTrack() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.ustx,.txt';
  inp.onchange = () => {
    const f = inp.files[0]; if (!f) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const other = A.fromYaml(String(fr.result));
        const tr = A.newTrack(A.project.tracks.length + 1);
        const idx = A.project.tracks.push(tr) - 1;
        pushHistory();
        other.parts.forEach(pt => {
          const np = U.addPart(A.project, idx, pt.position, pt.duration);
          np.name = pt.name;
          np.notes = pt.notes.map(n => Object.assign({}, n));
          np.curves = pt.curves.map(c => Object.assign({}, c));
        });
        bumpRevision(); renderTrackHeads(); renderEditor();
        toast('已导入轨道');
      } catch (e) { toast('导入失败：' + e.message); }
    };
    fr.readAsText(f, 'utf-8');
  };
  inp.click();
}

/* ---------------- 表情管理 / 交换 ---------------- */
function manageExpressions() {
  const P = A.project;
  const list = Object.values(P.expressions);
  const body = `<div class="popup-list" style="max-height:50vh;overflow:auto">${list.map(d => `
    <div class="menu-row" style="cursor:default">
      <b style="width:52px">${esc(d.abbr.toUpperCase())}</b>
      <span style="flex:1;font-size:12px;color:var(--text-dim)">${esc(d.name)}</span>
      <span style="font-size:11px;color:var(--text-dim)">${d.type === 2 ? '曲线' : d.type === 1 ? '选项' : d.min + '~' + d.max}</span>
    </div>`).join('')}</div>
    <div class="field-label">钢琴卷帘表情区（主 / 副）</div>
    <div style="display:flex;gap:6px">
      <select class="input" id="expPri" style="padding:0 8px">${P.expSelectors.map((a, i) => `<option value="${i}" ${i === P.expPrimary ? 'selected' : ''}>${esc(a.toUpperCase())}</option>`).join('')}</select>
      <select class="input" id="expSec" style="padding:0 8px">${P.expSelectors.map((a, i) => `<option value="${i}" ${i === P.expSecondary ? 'selected' : ''}>${esc(a.toUpperCase())}</option>`).join('')}</select>
    </div>`;
  openPopup({
    title: '表情管理', body,
    buttons: [{ text: '取消', cls: 'ghost' }, {
      text: '确定', onClick: p => {
        P.expPrimary = +$('#expPri', p).value;
        P.expSecondary = +$('#expSec', p).value;
        bumpRevision(); renderEditor();
      }
    }],
    width: 'min(420px, 94vw)'
  });
}

/* ---------------- 曲速 / 节拍 / 调性 ---------------- */
function tempoPopup(kind) {
  const P = A.project;
  if (kind === 'bpm') {
    openPopup({
      title: '设置BPM',
      body: `<input class="input" id="bpmInput" type="number" inputmode="decimal" value="${P.tempos[0].bpm}">`,
      buttons: [{ text: '取消', cls: 'ghost' }, {
        text: '确定', onClick: p => {
          const v = parseFloat($('#bpmInput', p).value);
          if (!(v > 0)) { toast('BPM不能小于等于0'); return false; }
          pushHistory(); P.tempos[0].bpm = v; bumpRevision(); renderEditor();
        }
      }]
    });
  } else if (kind === 'beat') {
    openPopup({
      title: '设置节拍',
      body: `<div class="field-label">每小节拍数</div><input class="input" id="bpb" type="number" value="${P.timeSignatures[0].beatPerBar}">
             <div class="field-label">以几分音符为一拍</div><input class="input" id="bpu" type="number" value="${P.timeSignatures[0].beatUnit}">`,
      buttons: [{ text: '取消', cls: 'ghost' }, {
        text: '确定', onClick: p => {
          const a = parseInt($('#bpb', p).value, 10), b = parseInt($('#bpu', p).value, 10);
          if (!(a > 0) || !(b > 0)) { toast('请输入有效的数字'); return false; }
          pushHistory(); P.timeSignatures[0].beatPerBar = a; P.timeSignatures[0].beatUnit = b; bumpRevision(); renderEditor();
        }
      }]
    });
  } else {
    const keys = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    openPopup({
      title: '设置调性',
      body: `<div class="popup-list">${keys.map((k, i) => `<button class="menu-row" data-key="${i}">${k}${i === P.key ? ' ✓' : ''}</button>`).join('')}</div>`,
      buttons: [{ text: '取消', cls: 'ghost' }],
      onOpen: (pop, close) => $$('[data-key]', pop).forEach(b => b.onclick = () => { pushHistory(); P.key = +b.dataset.key; bumpRevision(); close(); })
    });
  }
}

/* ---------------- 详情面板 ---------------- */
function renderDetailPanel() {
  const panel = $('#detailPanel');
  panel.classList.toggle('open', state.detail);
  if (!state.detail) return;
  const tr = selTrack();
  if (!tr) return;
  const P = A.project;
  panel.innerHTML = `
    <div class="dp-row">
      <div class="swatch" style="background:${U.trackColor(tr)}"></div>
      <div class="dp-title">${esc(tr.TrackName)}</div>
      <div class="dp-small">#${state.selTrack + 1}</div>
    </div>
    <div class="dp-row"><span>曲速</span><button class="dp-mini-btn" data-popup="bpm" style="margin-left:auto;width:auto;padding:0 8px;font-size:11px">${P.tempos[0].bpm}</button></div>
    <div class="dp-row"><span>节拍</span><button class="dp-mini-btn" data-popup="beat" style="margin-left:auto;width:auto;padding:0 8px;font-size:11px">${P.timeSignatures[0].beatPerBar}/${P.timeSignatures[0].beatUnit}</button></div>
    <div class="dp-row"><span>调性</span><button class="dp-mini-btn" data-popup="key" style="margin-left:auto;width:auto;padding:0 8px;font-size:11px">${['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][P.key]}</button></div>
    <div class="dp-row"><svg class="ico dp-ico"><use href="#ico-phonemizer"></use></svg><span>音素器</span><span class="dp-val">${esc(tr.phonemizer || 'Default')}</span></div>
    <div class="dp-row"><span style="color:var(--text-dim)">渲</span><span>渲染器</span><span class="dp-val">${esc(tr.RendererSettings.renderer || 'CLASSIC')}</span></div>
    <div class="dp-row"><span>音量</span><input class="dp-slider" type="range" min="-24" max="12" step="1" value="${tr.Volume}" data-vol><span class="dp-small">${tr.Volume} dB</span></div>
    <div class="dp-row"><span>声像</span><input class="dp-slider" type="range" min="-100" max="100" step="1" value="${tr.Pan}" data-pan><span class="dp-small">${tr.Pan}</span></div>
    <div class="dp-actions">
      <button class="dp-mini-btn" data-move="up">↑</button>
      <button class="dp-mini-btn" data-move="del"><svg class="ico"><use href="#ico-delete"></use></svg></button>
      <button class="dp-mini-btn" data-move="down">↓</button>
    </div>`;
  $('[data-vol]', panel).oninput = e => { tr.Volume = +e.target.value; e.target.nextElementSibling.textContent = tr.Volume + ' dB'; };
  $('[data-pan]', panel).oninput = e => { tr.Pan = +e.target.value; e.target.nextElementSibling.textContent = tr.Pan; };
  $$('[data-popup]', panel).forEach(b => b.onclick = () => tempoPopup(b.dataset.popup));
  $$('[data-move]', panel).forEach(b => b.onclick = () => {
    const m = b.dataset.move, i = state.selTrack, arr = A.project.tracks;
    pushHistory();
    if (m === 'up' && i > 0) {
      [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
      A.project.parts.forEach(pt => { if (pt.trackNo === i - 1) pt.trackNo = i; else if (pt.trackNo === i) pt.trackNo = i - 1; });
      state.selTrack = i - 1;
    }
    if (m === 'down' && i < arr.length - 1) {
      [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
      A.project.parts.forEach(pt => { if (pt.trackNo === i + 1) pt.trackNo = i; else if (pt.trackNo === i) pt.trackNo = i + 1; });
      state.selTrack = i + 1;
    }
    if (m === 'del') {
      if (arr.length <= 1) { toast('至少保留一条轨道'); return; }
      A.project.voiceParts = A.project.parts.filter(pt => pt.trackNo !== i).map(pt => {
        if (pt.trackNo > i) pt.trackNo--;
        return pt;
      });
      arr.splice(i, 1); state.selTrack = clamp(i, 0, arr.length - 1);
    }
    state.selPart = 0; state.selected.clear();
    bumpRevision();
    renderTrackHeads(); renderDetailPanel(); renderEditor();
  });
}

/* ---------------- 歌手页 ---------------- */
function renderSingers() {
  const host = $('#singerList');
  if (!host) return;
  if (!A.singers.length) { host.innerHTML = '<div class="recent-empty" style="min-height:260px">还没有歌手，点击“+”添加！<br><small>支持 UTAU（character.txt + oto.ini + wav）zip 或文件夹</small></div>'; return; }
  host.innerHTML = A.singers.map((s, i) => `
    <button class="singer-card" data-singer="${i}">
      <div class="singer-type" style="background:${singerTypeColor(s.type)}"></div>
      <div class="singer-avatar" ${s.avatar ? `style="background:#000"` : `style="background:linear-gradient(135deg,#fe71a3,#CC2A63)"`}>${s.avatar ? `<img src="${s.avatar}" alt="">` : esc((s.name || '?').slice(0, 1))}</div>
      <div class="singer-meta">
        <div class="singer-name">${esc(s.name)}</div>
        <div class="singer-id">ID: ${esc(s.id)}${s.type !== 'UTAU' ? ' · ' + s.type + '（暂不可唱）' : ''}</div>
      </div>
      <div class="singer-chevron"><svg class="ico"><use href="#ico-forward-ios"></use></svg></div>
    </button>`).join('');
  $$('[data-singer]', host).forEach(b => b.onclick = () => openSingerDetail(+b.dataset.singer));
}
function openSingerDetail(i) {
  const s = A.singers[i];
  $('#singerDetailBody').innerHTML = `
    <div style="margin:10px;padding:14px;border:1px solid var(--item-divider);border-radius:10px">
      <div style="font-size:30px;padding:16px 8px 18px">${esc(s.name)}</div>
      <div class="about-row" style="padding-left:0"><span style="width:78px;display:inline-block">名称：</span>${esc(s.name)}</div>
      <div class="about-row" style="padding-left:0"><span style="width:78px;display:inline-block">ID:</span>${esc(s.id)}</div>
      <div class="about-row" style="padding-left:0"><span style="width:78px;display:inline-block">类型：</span>${esc(s.type)}</div>
      <div class="about-row" style="padding-left:0"><span style="width:78px;display:inline-block">作者：</span>${esc(s.author || '—')}</div>
      <div class="about-row" style="padding-left:0"><span style="width:78px;display:inline-block">版本：</span>${esc(s.version || '—')}</div>
      <div class="about-row" style="padding-left:0"><span style="width:78px;display:inline-block">网站：</span><span style="color:var(--primary);word-break:break-all">${esc(s.web || '—')}</span></div>
      <div class="about-row" style="padding-left:0;border-bottom:0"><span style="width:78px;display:inline-block">大小：</span>${(s.size / 1048576).toFixed(1)} MB · ${s.fileCount || 0} 个文件</div>
    </div>
    <div style="display:flex;gap:8px;margin:10px">
      <button class="btn" style="flex:1" id="btnExportSinger">导出 zip</button>
      <button class="btn danger" style="flex:1" id="btnRemoveSinger">卸载歌手</button>
    </div>`;
  $('#btnRemoveSinger').onclick = () => confirmBox('卸载歌手', `确认要卸载歌手 ${s.name} 吗？`, '卸载', async () => {
    await K.removeSinger(s.id);
    A.banks[s.id] = null;
    A.project.tracks.forEach(t => { if (t.singer === s.id) t.singer = ''; });
    await refreshSingers();
    back();
    toast('已卸载 ' + s.name);
  }, true);
  $('#btnExportSinger').onclick = async () => {
    try { downloadBlob(await K.exportSingerZip(s.id), s.id + '.zip'); toast('已导出 ' + s.id + '.zip'); }
    catch (e) { toast('导出失败：' + e.message); }
  };
  nav('singer');
}

async function refreshSingers() {
  A.singers = await K.listSingers();
  renderSingers();
  renderTrackHeads();
}

/* ---------------- 设置 ---------------- */
const SETTINGS_TABS = [
  { id: 'edit', label: '编辑与行为' },
  { id: 'render', label: '渲染与性能' },
  { id: 'file', label: '文件与存储' },
  { id: 'appearance', label: '外观与语言' }
];
let settingsTab = 'edit';
const PICK = {
  precision: ['原始', '精细', '中等', '粗略'],
  piano: ['无声', '正弦波', '钢琴采样'],
  output: ['扬声器', '耳机', '蓝牙'],
  theme: ['浅色', '深色', '系统'],
  language: ['English(US)', '简体中文', '日本語', '系统'],
  bits: ['16', '24', '32']
};
function switchRow(label, key, help) {
  return `<div class="set-row"><div class="set-label">${label}</div><div class="set-help" title="${esc(help || label)}">?</div>
    <div class="switch ${state.settings[key] ? 'on' : ''}" data-toggle="${key}"></div></div>`;
}
function sliderRow(label, key, min, max, step, help, unit = '') {
  const v = state.settings[key];
  return `<div class="set-row"><div class="set-label">${label}</div><div class="set-help" title="${esc(help || label)}">?</div>
    <input class="set-slider" type="range" min="${min}" max="${max}" step="${step || 1}" value="${v}" data-slider="${key}">
    <div class="set-value" data-val="${key}">${v}${unit}</div></div>`;
}
function pickerRow(label, key, options, help) {
  const v = state.settings[key];
  return `<div class="set-row"><div class="set-label">${label}</div><div class="set-help" title="${esc(help || label)}">?</div>
    <select class="picker" data-picker="${key}">${options.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
}
function renderSettings() {
  $('#settingsTabs').innerHTML = SETTINGS_TABS.map(t => `<button class="tab-btn ${t.id === settingsTab ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`).join('');
  $$('[data-tab]').forEach(b => b.onclick = () => { settingsTab = b.dataset.tab; renderSettings(); });
  let html = '';
  if (settingsTab === 'edit') {
    html += switchRow('走带自动翻页', 'autoScroll', '若打开，将在播放指针到达页面右侧时自动翻页');
    html += sliderRow('回放刷新率', 'refreshRate', 1, 60, 1, '设置更新播放指针的频率，1 ~ 60 FPS', '');
    html += pickerRow('音高显示精度', 'precision', PICK.precision, '更高的精度更能准确刻画实际音高');
    html += switchRow('显示歌手立绘', 'portrait', '打开后，将在钢琴卷帘中显示歌手的立绘');
    html += switchRow('保持屏幕常亮', 'keepScreen', '打开后，将在编辑页面中保持屏幕常亮');
    html += pickerRow('点击钢琴键时', 'pianoClick', PICK.piano, '设置点击钢琴卷帘左侧琴键的行为');
  } else if (settingsTab === 'render') {
    html += pickerRow('输出设备', 'output', PICK.output, '浏览器输出');
    html += switchRow('预渲染', 'preRender', '播放前预渲染音频，首帧更稳但开始更慢');
    html += switchRow('不渲染静音的轨道', 'skipMuted', '渲染时跳过静音的轨道');
  } else if (settingsTab === 'file') {
    html += `<div class="set-row"><div class="set-label">声库存放位置</div><div class="set-help">?</div><div class="set-value" style="width:auto">浏览器 IndexedDB</div></div>`;
    html += `<div class="set-row"><div class="set-label">当前已用</div><div class="set-help">?</div><div class="set-value" style="width:auto">${(A.singers.reduce((a, s) => a + (s.size || 0), 0) / 1048576).toFixed(1)} MB</div></div>`;
    html += `<div class="set-row"><div class="set-label">示例工程</div><div class="set-help">?</div><button class="btn ghost" id="btnDemo" style="min-height:32px">生成</button></div>`;
  } else {
    html += pickerRow('主题', 'theme', PICK.theme, '深色或浅色主题');
    html += pickerRow('语言', 'language', PICK.language, '应用界面语言');
  }
  $('#settingsBody').innerHTML = html;
  const demo = $('#btnDemo');
  if (demo) demo.onclick = () => { createDemoProject(); };
  $$('[data-toggle]').forEach(el => el.onclick = () => {
    const k = el.dataset.toggle;
    state.settings[k] = !state.settings[k];
    el.classList.toggle('on', state.settings[k]);
    saveSettings();
  });
  $$('[data-slider]').forEach(el => el.oninput = () => {
    state.settings[el.dataset.slider] = +el.value;
    const v = $(`[data-val="${el.dataset.slider}"]`);
    if (v) v.textContent = el.value;
    saveSettings();
  });
  $$('[data-picker]').forEach(el => el.onchange = () => {
    state.settings[el.dataset.picker] = el.value;
    if (el.dataset.picker === 'theme') applyTheme(el.value === '浅色' ? 'light' : 'dark');
    saveSettings();
  });
}

/* ---------------- 示例工程 ---------------- */
function createDemoProject() {
  const p = newProjectObject();
  const firstSinger = A.singers[0];
  if (firstSinger) {
    p.tracks[0].singer = firstSinger.id;
  }
  const pt = U.addPart(p, 0, 1920, 15360);
  pt.name = 'Aメロ';
  const rows = [[0, 69, 480, 'か'], [480, 71, 480, 'ぜ'], [960, 72, 960, 'の'], [1920, 74, 480, 'う'], [2400, 72, 480, 'た'], [2880, 71, 960, 'を'], [3840, 69, 480, 'き'], [4320, 67, 480, 'み'], [4800, 69, 1440, 'に'], [6720, 72, 480, 'は'], [7200, 74, 480, 'る'], [7680, 76, 1440, 'ひ'], [9120, 74, 480, 'か'], [9600, 72, 480, 'り'], [10080, 69, 1920, 'よ']];
  rows.forEach(([pos, tone, dur, ly]) => U.addNote(pt, pos, tone, dur, ly));
  p.name = '示例工程';
  openProjectInEditor(p, '示例工程.ustx');
  toast('已生成示例工程：选择歌手后点播放');
}

/* ---------------- 启动 ---------------- */
async function boot() {
  cacheLogos();
  const savedTheme = localStorage.getItem('ou-web-theme');
  applyTheme(savedTheme === 'light' ? 'light' : 'dark');
  loadRecent();
  loadSettings();
  renderRecent();
  A.project = A.normalizeProject(A.newProject());
  if (A.__dbg) console.log('[boot] start');
  try { bindGlobal(); } catch (e) { console.error('bindGlobal', e); window.__bindErr = e.message; }
  if (A.__dbg) console.log('[boot] bound');
  try { await refreshSingers(); } catch (e) { console.warn(e); }
  if (A.__dbg) console.log('[boot] singers', A.singers.length);
  A.project.tracks[0].TrackName = '主唱';
  A.project.tracks[0].TrackColor = 'Pink';
  if (A.singers.length) A.project.tracks[0].singer = A.singers[0].id;
  renderTrackHeads();
  const splash = $('#splash');
  const steps = ['初始化对象提供器', '初始化ToolsManager', '初始化SingerManager', '初始化DocManager', '初始化PlaybackManager', '初始化钢琴卷帘', '初始化语言本地化', '初始化完毕！'];
  let i = 0;
  // 初始化完成后才开始循环（避免异步等待期间进度不动、启动页永远不消失）
  $('#splashInit').textContent = steps[0];
  const timer = setInterval(() => {
    $('#splashInit').textContent = steps[Math.min(i, steps.length - 1)];
    i++;
    if (i > steps.length) {
      clearInterval(timer);
      splash.classList.add('hide');
      setTimeout(() => splash.remove(), 400);
    }
  }, 140);
  document.addEventListener('visibilitychange', () => { });
  window.addEventListener('beforeunload', e => { if (A.dirty) { e.preventDefault(); e.returnValue = ''; } });
}

function saveRecent() { try { localStorage.setItem('ou-web-recent', JSON.stringify(A.recent)); } catch (e) { } }
function loadRecent() { try { const v = JSON.parse(localStorage.getItem('ou-web-recent') || '[]'); if (Array.isArray(v) && v.length) A.recent = v; } catch (e) { } }
function saveSettings() { try { localStorage.setItem('ou-web-settings', JSON.stringify(state.settings)); } catch (e) { } }
function loadSettings() {
  try {
    const v = JSON.parse(localStorage.getItem('ou-web-settings') || '{}');
    Object.assign(state.settings, v || {});
  } catch (e) { }
}
function markDirty() { A.dirty = true; const t = $('#editorTitle'); if (t) t.textContent = (songTitle() || '未命名') + ' •'; }
function bindGlobal() {
  $('#btnNew').onclick = () => {
    if (A.dirty) { confirmBox('新建工程', '当前工程有未保存的更改，仍要新建吗？', '新建', () => { openProjectInEditor(A.newProject(), '未命名.ustx'); }); return; }
    openProjectInEditor(A.newProject(), '未命名.ustx');
  };
  $('#btnOpen').onclick = openFilePicker;
  $('#btnSingers').onclick = () => nav('singers');
  $('#btnOptions').onclick = () => nav('options');

  $$('[data-back]').forEach(b => b.onclick = back);
  $$('[data-opt]').forEach(b => b.onclick = () => {
    const k = b.dataset.opt;
    if (k === 'settings') nav('settings');
    else if (k === 'about') nav('about');
    else if (k === 'help') window.open('https://github.com/vocoder712/OpenUtauMobile', '_blank');
    else exportLog();
  });

  $('#btnBack').onclick = () => { stopPlay(); back(); };
  $('#btnSave').onclick = saveUstx;
  $('#btnUndo').onclick = doUndo;
  $('#btnRedo').onclick = doRedo;
  $('#btnMore').onclick = moreMenu;
  $('#btnDetail').onclick = () => {
    state.detail = !state.detail;
    $('#btnDetail').textContent = state.detail ? '<<<' : '>>>';
    renderDetailPanel();
  };
  $('#btnAddTrack').onclick = () => {
    pushHistory();
    const tr = A.newTrack(A.project.tracks.length + 1);
    if (A.singers.length) tr.singer = '';
    A.project.tracks.push(tr);
    state.selTrack = A.project.tracks.length - 1;
    state.selPart = 0; state.selected.clear();
    bumpRevision();
    renderTrackHeads(); renderEditor();
    toast('已添加新轨道');
  };
  $('#btnPartEdit').onclick = createPartTool;
  const toggleSnap = () => {
    state.snap = !state.snap;
    $('#btnTrackSnap').classList.toggle('dim', !state.snap);
    $('#btnRollSnap').classList.toggle('dim', !state.snap);
    toast(state.snap ? '吸附：开（1/16 拍）' : '吸附：关');
  };
  $('#btnTrackSnap').onclick = toggleSnap;
  $('#btnRollSnap').onclick = toggleSnap;
  let lp = 0;
  ['#btnTrackSnap', '#btnRollSnap'].forEach(sel => {
    const el = $(sel);
    let t0 = 0;
    el.addEventListener('pointerdown', () => { t0 = performance.now(); });
    el.addEventListener('pointerup', () => {
      if (performance.now() - t0 > 550) {
        lp++;
        const divs = [16, 8, 4, 2, 1, 32];
        state.snapDiv = divs[lp % divs.length];
        toast('网格密度 1/' + divs[lp % divs.length]);
      }
    });
  });
  $('#btnPlay').onclick = playFull;
  $('#btnStop').onclick = () => { stopPlay(); state.playTick = 0; drawTrack(); drawRoll(); drawPhoneme(); drawExp(); };
  $('#btnAI').onclick = () => toast('AI 音高需要 DiffSinger 音高模型，网页版不执行推理');
  $('#btnDelNote').onclick = deleteSelectedNotes;
  $$('.mode-btn').forEach(b => b.onclick = () => {
    state.noteMode = b.dataset.mode;
    $$('.mode-btn').forEach(x => x.classList.toggle('active', x === b));
    if (b.dataset.mode !== 'note') toast({ pitch: '音高线编辑：在音高线上上下拖动', anchor: '音高锚点编辑（App 内也暂未启用）', vibrato: '颤音编辑（App 内也暂未启用）' }[b.dataset.mode] || '');
  });
  $$('.note-modes [data-mode="anchor"], .note-modes [data-mode="vibrato"]').forEach(b => {
    b.onclick = () => toast('该编辑模式在 App 内也标记为未完成');
  });
  $('#btnExpPrimary').onclick = () => {
    openPopup({
      title: '选择一个表情',
      body: `<div class="popup-list">${A.project.expSelectors.map((a, i) => `<button class="menu-row" data-pri="${i}">${esc(a.toUpperCase())} · ${esc((K.expDesc(A.project, a) || {}).name || '')}</button>`).join('')}</div>`,
      buttons: [{ text: '取消', cls: 'ghost' }],
      onOpen: (pop, close) => $$('[data-pri]', pop).forEach(b => b.onclick = () => {
        A.project.expPrimary = +b.dataset.pri; bumpRevision(); close(); renderEditor();
      })
    });
  };
  $('#btnExpSecondary').onclick = () => {
    openPopup({
      title: '选择一个表情',
      body: `<div class="popup-list">${A.project.expSelectors.map((a, i) => `<button class="menu-row" data-sec="${i}">${esc(a.toUpperCase())} · ${esc((K.expDesc(A.project, a) || {}).name || '')}</button>`).join('')}</div>`,
      buttons: [{ text: '取消', cls: 'ghost' }],
      onOpen: (pop, close) => $$('[data-sec]', pop).forEach(b => b.onclick = () => {
        A.project.expSecondary = +b.dataset.sec; bumpRevision(); close(); renderEditor();
      })
    });
  };
  $('#btnSwapExp').onclick = () => {
    const P = A.project;
    [P.expPrimary, P.expSecondary] = [P.expSecondary, P.expPrimary];
    bumpRevision(); renderEditor();
  };
  $$('.exp-btn[data-tool]').forEach(b => b.onclick = () => setExpTool(b.dataset.tool));
  bindSingerImport();
  $('#btnDependency').onclick = () => toast('依赖项管理需要 App 环境');
  $('#btnSetSave').onclick = () => { saveSettings(); toast('设置已保存'); back(); };
  $('#btnSetConfirm').onclick = () => { saveSettings(); toast('设置已确认'); back(); };

  bindRoll(); bindKeys(); bindTrackCanvas(); bindTouchGestures();
  bindExpCanvas();

  window.addEventListener('resize', () => {
    if (state.nav[state.nav.length - 1] === 'editor') renderEditor();
  });
  document.addEventListener('keydown', e => {
    if ($('#popup-root').children.length) return;
    if (state.nav[state.nav.length - 1] !== 'editor') return;
    const typing = /input|textarea|select/i.test(document.activeElement && document.activeElement.tagName);
    if (typing) return;
    if (e.code === 'Space') { e.preventDefault(); playFull(); }
    if (e.key === 'Delete' || e.key === 'Backspace') deleteSelectedNotes();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveUstx(); }
  });
}

function deleteSelectedNotes() {
  if (!state.selected.size) { toast('请先选中音符'); return; }
  const part = selPart();
  if (!part) return;
  pushHistory();
  part.notes = part.notes.filter(n => !state.selected.has(n));
  state.selected.clear();
  invalidatePhoneme();
  bumpRevision();
  renderEditor();
}

function bindExpCanvas() {
  const exp = $('#expCanvas');
  let drawing = false;
  const P = A.project;
  const edit = e => {
    if (state.expTool === 'hand') return;
    const part = selPart();
    if (!part) return;
    const r = exp.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    state.drawCursor = { x, y };
    const tick = xToTick(x, state.prLeft, state.prPpt) - part.position;
    if (tick < 0 || tick > part.duration) { drawRoll(); return; }
    const abbr = P.expSelectors[P.expPrimary];
    const desc = K.expDesc(P, abbr);
    if (!desc) return;
    const method = U.expMethod(desc);
    const gain = state.expGain || 1;
    const rel = clamp(0.5 + (0.5 * r.height - y) / (r.height * gain), 0, 1);
    const v = desc.min + (desc.max - desc.min) * rel;
    if (method === 'curve') {
      if (state.expTool === 'eraser') U.setCurveValue(part, abbr, tick, desc.defaultValue);
      else U.setCurveValue(part, abbr, tick, Math.round(v));
      // 吸附到网格：顺带铺一点
    } else if (method === 'num') {
      const idx = part.notes.findIndex(n => tick >= n.position && tick <= n.position + n.duration);
      if (idx >= 0) U.setExp(P, part.notes[idx], abbr, state.expTool === 'eraser' ? desc.defaultValue : v);
    }
    drawExp(); drawRoll();
  };
  exp.addEventListener('pointerdown', e => {
    if (state.expTool === 'hand') return;
    drawing = true; exp.setPointerCapture(e.pointerId);
    if (!state.expDrawing) { pushHistory(); state.expDrawing = true; }
    edit(e);
  });
  exp.addEventListener('pointermove', e => { if (drawing) edit(e); });
  const stop = () => { drawing = false; state.expDrawing = false; state.drawCursor = null; bumpRevision(); drawRoll(); };
  exp.addEventListener('pointerup', stop);
  exp.addEventListener('pointercancel', stop);
  exp.addEventListener('pointerleave', () => { if (!drawing) { state.drawCursor = null; drawRoll(); } });
}

function setExpTool(t) {
  if (t === 'hand') { state.expTool = t; updateExpButtons(); toast('拖拽：上下滚动表情曲线'); return; }
  state.expTool = t;
  updateExpButtons();
  toast(t === 'brush' ? '画笔：在主表情上点击/拖动绘制' : '橡皮擦：点击恢复默认值');
}

/* ---------------- 打开工程 ---------------- */
function openFilePicker() {
  const body = `<div class="popup-list">
      <label class="menu-row" style="cursor:pointer">打开 .ustx 文件<input type="file" id="fileUstx" accept=".ustx,.txt,.yaml" hidden></label>
      ${A.recent.length ? A.recent.filter(Boolean).map(r => `<button class="menu-row" data-recent-name="${esc(r)}">${esc(r)}</button>`).join('') : ''}
    </div>`;
  const { pop, close } = openPopup({ title: '选择文件', body, buttons: [{ text: '取消', cls: 'ghost' }] });
  const inp = $('#fileUstx', pop);
  inp.onchange = () => { const f = inp.files[0]; if (f) { close(); openUstxFile(f); } };
  $$('[data-recent-name]', pop).forEach(b => b.onclick = () => {
    close();
    toast('最近打开的文件需要手动选择（浏览器无法直接读取本地路径）');
    $('#btnOpen').click();
  });
}

function exportLog() {
  const log = {
    ua: navigator.userAgent,
    singers: A.singers.map(s => ({ id: s.id, name: s.name, type: s.type, otos: s.hasOto })),
    project: { name: songTitle(), tracks: A.project.tracks.length, parts: A.project.parts.length, revision: A.revision },
    time: new Date().toISOString()
  };
  downloadBlob(new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' }), 'openutau-mobile-log.json');
  toast('已导出日志');
}

/* ---------------- 声库导入 ---------------- */
function bindSingerImport() {
  const zip = $('#fileSingerZip');
  const dir = $('#fileSingerDir');
  $('#btnAddSinger').onclick = () => {
    openPopup({
      title: '歌手安装向导',
      body: `<div class="popup-list">
        <label class="menu-row" style="cursor:pointer">从 zip 安装<input type="file" id="fileSingerZip" accept=".zip" hidden></label>
        <label class="menu-row" style="cursor:pointer">从文件夹安装<input type="file" id="fileSingerDir" webkitdirectory directory multiple hidden></label>
        <div style="padding:12px;font-size:12px;line-height:1.7;color:var(--text-dim)">
          UTAU 声库（character.txt + oto.ini + wav）可直接演唱；<br>
          DiffSinger / Vogen 可以导入管理，但浏览器里无法运行 ONNX 推理。
        </div>
      </div>`,
      buttons: [{ text: '取消', cls: 'ghost' }]
    });
    setTimeout(() => {
      $('#fileSingerZip').onchange = e => { const f = e.target.files[0]; if (f) { $$('.popup-backdrop').forEach(b => b.remove()); installSingerFiles(f); } };
      $('#fileSingerDir').onchange = e => { if (e.target.files.length) { $$('.popup-backdrop').forEach(b => b.remove()); installSingerFiles(e.target); } };
    }, 50);
  };
}
async function installSingerFiles(input) {
  showBusy('正在解包声库', 0.1);
  try {
    const map = await K.collectFiles(input);
    showBusy('正在读取 oto.ini', 0.5);
    const list = await K.importVoicebank(map);
    hideBusy();
    await refreshSingers();
    const utau = list.filter(s => s.type === 'UTAU');
    openPopup({
      title: '安装完成',
      body: `<div class="popup-list">${list.map(s => `<div class="menu-row" style="cursor:default">${esc(s.name)}<span class="chev">${esc(s.type)}</span></div>`).join('')}</div>
        ${utau.length ? '' : '<div class="popup-empty">这些声库已保存，但只有 UTAU 声库能在网页里演唱。</div>'}`,
      buttons: [{ text: '好的' }]
    });
    if (utau.length) {
      const tr = selTrack();
      if (tr && !tr.singer) { U.setSinger(tr, utau[0].id); invalidatePhoneme(); renderTrackHeads(); }
    }
  } catch (e) {
    hideBusy();
    openPopup({ title: '安装失败', body: `<div class="popup-empty">${esc(e.message)}</div>`, buttons: [{ text: '关闭' }] });
  }
}

/* ---------------- 新建分片 ---------------- */
function createPartTool() {
  const part = selPart();
  if (!part) {
    const tr = selTrack();
    const pos = snapTick(state.prLeft);
    pushHistory();
    const pt = U.addPart(A.project, state.selTrack, Math.max(0, pos), RES * 4);
    state.selPart = U.partsOf(A.project, state.selTrack).indexOf(pt);
    bumpRevision(); renderTrackHeads(); renderEditor();
    toast('已创建新分片');
    return;
  }
  openPopup({
    title: '分片',
    body: `<div class="popup-list">
      <button class="menu-row" data-part="new">新建分片（在当前位置）</button>
      <button class="menu-row" data-part="rename">重命名分片</button>
      <button class="menu-row" data-part="delete">删除分片</button>
    </div>`,
    buttons: [{ text: '取消', cls: 'ghost' }],
    onOpen: (pop, close) => $$('[data-part]', pop).forEach(b => b.onclick = () => {
      const k = b.dataset.part;
      close();
      if (k === 'new') {
        pushHistory();
        const pt = U.addPart(A.project, state.selTrack, snapTick(state.prLeft), RES * 4);
        state.selPart = U.partsOf(A.project, state.selTrack).indexOf(pt);
        bumpRevision(); renderTrackHeads(); renderEditor();
      } else if (k === 'rename') {
        openPopup({
          title: '重命名分片',
          body: `<input class="input" id="partName" value="${esc(part.name)}">`,
          buttons: [{ text: '取消', cls: 'ghost' }, { text: '确定', onClick: p => { pushHistory(); part.name = $('#partName', p).value.trim() || part.name; bumpRevision(); renderEditor(); } }]
        });
      } else {
        confirmBox('删除分片', `确认删除分片 ${part.name} 吗？`, '删除', () => {
          pushHistory();
          A.project.voiceParts = A.project.parts.filter(p => p !== part);
          state.selPart = 0; state.selected.clear();
          bumpRevision(); renderTrackHeads(); renderEditor();
        }, true);
      }
    })
  });
}

/* ---------------- 自动启动 ---------------- */
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => boot().catch(e => { console.error('boot failed', e); window.__bootErr = e.message; const sp = document.querySelector('#splash'); if (sp) sp.remove(); }), { once: true });
else boot().catch(e => { console.error('boot failed', e); window.__bootErr = e.message; const sp = document.querySelector('#splash'); if (sp) sp.remove(); });

/* ---------------- 部署为 PWA（仅 http(s) 下生效） ---------------- */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(e => console.warn('SW', e.message));
  });
}
