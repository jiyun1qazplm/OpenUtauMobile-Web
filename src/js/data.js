/* =========================================================================
   模块 6：数据适配层
   让界面用一套统一的快捷字段（start/duration/pitch 曲线、exp 曲线）读写，
   底层始终是 OpenUtau 的真实 USTX 结构。
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  const RES = 480;

  const A = {
    /* ---------- 轨道 ---------- */
    trackName: t => t.TrackName || 'Track',
    trackColor: t => K.trackColorHex(t.TrackColor),
    trackColorName: t => t.TrackColor,
    muted: t => !!t.Mute,
    singerId: t => t.singer || '',
    setTrackName(t, v) { t.TrackName = v; },
    setTrackColor(t, name) { t.TrackColor = name; },
    setMuted(t, v) { t.Mute = !!v; },
    setSinger(t, id) { t.singer = id || ''; },

    /* ---------- 分片 ---------- */
    partsOf: (p, trackNo) => p.parts.filter(pt => pt.trackNo === trackNo),
    partEnd: pt => K.partEndTick(pt),
    addPart(p, trackNo, position, duration) {
      const pt = K.newPart('New Part', trackNo, position, duration);
      p.parts.push(pt); A.sortParts(p);
      return pt;
    },
    addNote(pt, position, tone, duration, lyric) {
      const n = K.makeNote(position, duration, tone, lyric || K.DEFAULT_LYRIC);
      pt.notes.push(n);
      pt.notes.sort((a, b) => a.position - b.position);
      A.extendPart(pt);
      return n;
    },
    removeNote(pt, n) {
      const i = pt.notes.indexOf(n);
      if (i >= 0) pt.notes.splice(i, 1);
    },
    sortParts(p) { p.parts.sort((a, b) => (a.trackNo - b.trackNo) || (a.position - b.position)); },
    extendPart(pt) {
      const end = pt.notes.reduce((m, n) => Math.max(m, n.position + n.duration), 0);
      if (end > pt.duration) pt.duration = end;
    },
    trackOf(p, pt) { return p.tracks[pt.trackNo]; },

    /* ---------- 时间 ---------- */
    axis: p => K.timeAxis(p),
    tickToMs(p, tick) { return K.timeAxis(p).tickToMs(tick); },
    msToTick(p, ms) { return K.timeAxis(p).msToTick(ms); },
    barTicks: (p, bar) => K.barTicks(p, bar),

    /* ---------- 表情 ---------- */
    expMethod(desc) {
      if (!desc) return 'num';
      if (desc.type === 2) return 'curve';
      if (desc.type === 1) return 'option';
      return 'num';
    },
    /** 返回 tone（音符绝对 tick）处该表情的值 */
    expValueAt(p, pt, n, abbr, tick) {
      const desc = K.expDesc(p, abbr);
      if (!desc) return 0;
      const abs = Math.round((tick - (pt.position + n.position)));
      if (desc.type === 2) {
        const curve = pt.curves.find(c => c.abbr === abbr);
        if (!curve || !curve.xs || !curve.xs.length) return desc.defaultValue;
        const xs = curve.xs, ys = curve.ys;
        let lo = 0, hi = xs.length - 1;
        if (abs <= xs[0]) return ys[0];
        if (abs >= xs[hi]) return ys[hi];
        while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= abs) lo = mid; else hi = mid; }
        const t = (abs - xs[lo]) / Math.max(1e-6, xs[hi] - xs[lo]);
        return Math.round(ys[lo] + (ys[hi] - ys[lo]) * t);
      }
      const exps = n.phonemeExpressions || [];
      const e = exps.find(x => x.abbr === abbr && (x.index == null || x.index === 0));
      return e ? e.value : desc.defaultValue;
    },
    expValueOf: (p, n, abbr) => {
      const desc = K.expDesc(p, abbr);
      const e = (n.phonemeExpressions || []).find(x => x.abbr === abbr && (x.index == null || x.index === 0));
      return e ? e.value : (desc ? desc.defaultValue : 0);
    },
    setExp(p, n, abbr, value) {
      const desc = K.expDesc(p, abbr);
      if (!desc) return;
      let exps = n.phonemeExpressions || (n.phonemeExpressions = []);
      const v = Math.max(desc.min, Math.min(desc.max, value));
      const e = exps.find(x => x.abbr === abbr && (x.index == null));
      if (e) e.value = v;
      else exps.push({ index: null, abbr, value: v });
    },
    curveAt(pt, abbr) {
      return pt.curves.find(c => c.abbr === abbr) || null;
    },
    setCurveValue(pt, abbr, tick, value) {
      let c = A.curveAt(pt, abbr);
      if (!c) { c = { abbr, xs: [], ys: [] }; pt.curves.push(c); }
      const x = Math.round(tick);
      const y = Math.round(value);
      let i = c.xs.findIndex(v => v >= x);
      if (i >= 0 && c.xs[i] === x) { c.ys[i] = y; return; }
      if (i < 0) i = c.xs.length;
      c.xs.splice(i, 0, x); c.ys.splice(i, 0, y);
    },

    /* ---------- 画家用：分片内音高线（归一化） ---------- */
    /** 得到分片内相对 tick → 半音偏移（相对目标音符音高） */
    pitchAtTick(pt, n, relTick) {
      const relMs = 60000 / (K.RES_DEFAULT * 120) * relTick; // 粗略：导出时由调用方换算
      return K.sampleNotePitch(n, relMs) / 10;
    }
  };
  K.A = A;
})(typeof window !== 'undefined' ? window : globalThis);

;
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
  loop: false,
  metro: false,
  activeNote: null,
  clipboard: [],
  recording: false,
  settings: {
    autoScroll: true, refreshRate: 60, precision: '精细', portrait: true,
    customPortrait: false, keepScreen: true, pianoClick: '无声',
    preRender: true, skipMuted: false, output: '扬声器',
    theme: '深色', language: '简体中文'
  }
};
state.scrollY = (119 - 80) * state.keyH;
K.__state = state;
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
  if (cur === 'editor') {
    if (!$('#trackHeads').children.length) renderTrackHeads();
    requestAnimationFrame(renderEditor);
    // 页面重新可见时确保音频上下文处于运行状态
    if (K.Render && K.Render.ensureContext) K.Render.ensureContext().catch(() => { });
    requestWakeLock();
  } else {
    releaseWakeLock();
  }
  if (cur === 'singers') renderSingers();
  if (cur === 'settings') renderSettings();
}
/* 屏幕常亮（设置项「保持屏幕常亮」） */
let wakeLock = null;
async function requestWakeLock() {
  try {
    if (!state.settings.keepScreen || !('wakeLock' in navigator) || wakeLock) return;
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (e) { wakeLock = null; }
}
function releaseWakeLock() {
  try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) { }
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
const bumpRevision = () => { A.revision = (A.revision || 0) + 1; markDirty(); scheduleDraftSave(); };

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
  // 预加载轨道选用的声库，让音素/音高显示立刻准确
  Promise.all(P.tracks.map(t => (t.singer ? singersById(t.singer) : null))).then(() => {
    invalidatePhoneme();
    if (state.nav[state.nav.length - 1] === 'editor') { drawPhoneme(); drawRoll(); }
  }).catch(() => { });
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
  if (!A.recent.length && !A.hasDraft) {
    host.innerHTML = '<div class="recent-empty">这里还没有打开过的工程</div>';
    return;
  }
  const draft = A.hasDraft
    ? `<button class="recent-row" data-recent="__draft__"><span class="rname">继续上次编辑（自动保存草稿）</span></button>`
    : '';
  host.innerHTML = draft + A.recent.map((name, i) =>
    `<button class="recent-row" data-recent="${i}"><span class="rname">${esc(name)}</span></button>`).join('');
  $$('[data-recent]', host).forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.recent;
      openRecentFile(key === '__draft__' ? '__draft__' : A.recent[+key]);
    };
  });
}
/* 最近打开：浏览器不能读本地路径，改为把工程内容存进 IndexedDB，点最近记录直接恢复 */
async function saveProjectLocal(name, yaml) {
  try { await K.idb.set('meta', 'proj:' + name, { name, yaml, at: Date.now() }); } catch (e) { }
}
async function loadProjectLocal(name) {
  try { const r = await K.idb.get('meta', 'proj:' + name); return r && r.yaml ? r : null; } catch (e) { return null; }
}
let draftTimer = 0;
function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    try { if (A.project) saveProjectLocal('__draft__', A.toYaml(A.project)); } catch (e) { }
  }, 1200);
}
function openRecentFile(name) {
  if (!name) return;
  (async () => {
    const rec = await loadProjectLocal(name);
    if (rec && rec.yaml) {
      try {
        const proj = A.fromYaml(rec.yaml);
        openProjectInEditor(proj, name === '__draft__' ? ((proj.name || '未命名') + '.ustx') : name);
        toast(name === '__draft__' ? '已恢复上次编辑的工程' : '已打开 ' + name);
        return;
      } catch (e) { console.warn('recent load failed', e); }
    }
    // 本地没有存档（比如清过浏览器数据），回退到重新选文件
    toast('浏览器里找不到 ' + (name === '__draft__' ? '草稿' : name) + '，请重新选择文件');
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.ustx,.txt,.yaml';
    inp.onchange = () => { const f = inp.files[0]; if (f) openUstxFile(f); };
    inp.click();
  })();
}

