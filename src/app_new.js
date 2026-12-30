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
  // 曲速 / 节拍标记
  ctx.font = '10px sans-serif'; ctx.fillStyle = '#F06292';
  for (const t of P.tempos) ctx.fillText('♩' + t.bpm, (t.position - left) * ppt + 2, 10);
  for (const s2 of P.timeSignatures) ctx.fillText(s2.beatPerBar + '/' + s2.beatUnit, (K.barTicks(P, s2.barPosition) - left) * ppt + 2, TL_H - 3);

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
    const presDen = { '原始': 1600, '精细': 500, '中等': 200, '粗略': 80 }[state.settings.precision] || 500;
    const step = Math.max(1, Math.round((tickR - tickL) / presDen));
    for (let tk = Math.max(nStart, tickL); tk <= Math.min(nEnd, tickR); tk += step) {
      const ms = axis.tickToMs(tk) - axis.tickToMs(nStart);
      const y = K.sampleNotePitch(n, ms) / 10;
      const py = (119 - n.tone) * kh - sy + kh / 2 - y * kh;
      const xx = (tk - left) * ppt;
      if (!started) { ctx.moveTo(xx, py); started = true; } else ctx.lineTo(xx, py);
    }
  });
  ctx.stroke();

  // 音高锚点（锚点模式下显示）
  if (state.noteMode === 'anchor') {
    part.notes.forEach(n => {
      const nAbsMs = axis.tickToMs(part.position + n.position);
      (n.pitch.data || []).forEach(pt => {
        const xx = (axis.msToTick(nAbsMs + pt.X) - left) * ppt;
        const yy = (119 - n.tone) * kh - sy + kh / 2 - (pt.Y / 10) * kh;
        if (xx < -20 || xx > w + 20) return;
        ctx.beginPath(); ctx.arc(xx, yy, sel.has(n) ? 4.2 : 3, 0, Math.PI * 2);
        ctx.fillStyle = sel.has(n) ? '#ffd400' : 'rgba(255,212,0,.5)'; ctx.fill();
        if (sel.has(n)) { ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1; ctx.stroke(); }
      });
    });
  }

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
  n._phonemes = K.applyPhonemeOverrides ? K.applyPhonemeOverrides(n, ph) : ph;
  return n._phonemes;
}
function currentBank() {
  const tr = selTrack();
  if (!tr || !tr.singer) return null;
  if (A.banks[tr.singer]) return A.banks[tr.singer];
  // 声库还没加载：后台加载后再刷新音素显示（否则界面会按“无音库”推测出 VCV 音素）
  if (!A.bankLoading) A.bankLoading = {};
  if (!A.bankLoading[tr.singer]) {
    A.bankLoading[tr.singer] = true;
    singersById(tr.singer).then(b => {
      if (b) { invalidatePhoneme(); if (state.nav[state.nav.length - 1] === 'editor') { drawPhoneme(); drawRoll(); } }
      else A.bankLoading[tr.singer] = false;
    }).catch(() => { A.bankLoading[tr.singer] = false; });
  }
  return null;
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
  $$('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === state.noteMode));
  drawTrack(); drawKeys(); drawRoll(); drawPhoneme(); drawExp();
  updatePlayIcon();
  updateExpButtons();
  updateNoteBar();
  updateTransportUI();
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
  const step = Math.max(1, RES / (state.snapDiv || 4));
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
/* ---------------- 音符创建 / 点选 / 双击编辑（对齐安卓版音符模式） ---------------- */
function hitResizeHandle(px, py) {
  const part = selPart(); if (!part) return null;
  for (const n of state.selected) {
    const x = (part.position + n.position + n.duration - state.prLeft) * state.prPpt + 3;
    const y = (119 - n.tone) * state.keyH - state.scrollY + state.keyH / 2 - 6;
    if (px >= x - 5 && px <= x + 17 && py >= y - 8 && py <= y + 20) return n;
  }
  return null;
}

async function previewNoteSound(note) {
  try {
    if (state.settings.pianoClick === '无声') return;
    const tr = selTrack();
    const id = (tr && tr.singer) || (A.singers[0] && A.singers[0].id);
    if (!id) return;
    const bank = await K.loadBank(id);
    const pn = K.phonemize(note.lyric, null, true, { bank: bank.aliases });
    const first = (pn.phonemes || [])[0];
    const sym = first ? first.symbol : note.lyric;
    let oto = bank.find(sym, note.tone);
    if (!oto) oto = bank.find(K.normalizeAlias(sym).replace(/^.\s?/, ''), note.tone) || bank.find(K.normalizeAlias(sym), note.tone);
    if (!oto) return;
    const sample = await bank.sample(oto.path);
    if (!sample || !sample.length) return;
    const ctx = await K.Render.ensureContext();
    const srate = sample._rate || 44100;
    let f = sample._ouF0;
    if (!f && K.estimateF0) f = K.estimateF0(sample, srate);
    if (!f) f = 261.6256;
    const buf = ctx.createBuffer(1, sample.length, srate);
    buf.copyToChannel(sample, 0);
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = (440 * Math.pow(2, (note.tone - 69) / 12)) / f;
    const g = ctx.createGain();
    src.connect(g).connect(ctx.destination);
    const now = ctx.currentTime;
    const startSec = Math.max(0, (oto.offset || 0) / 1000 + Math.abs(oto.preutter || 0) / 2000);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.5, now + 0.012);
    g.gain.setValueAtTime(0.5, now + 0.3);
    g.gain.linearRampToValueAtTime(0.0001, now + 0.42);
    src.start(now, startSec);
    src.stop(now + 0.45);
  } catch (e) { }
}

/* 在点击位置直接放置一个默认歌词（"a"）的音符；不弹对话框 */
function createNoteAt(px, py) {
  const part = selPart(); if (!part) return null;
  if (!A.singers.length) {
    confirmBox('还没有歌手', '新建音符前需要先导入一个声库（UTAU 声库可直接演唱）。是否前往导入？', '前往导入', () => {
      nav('singers'); setTimeout(() => { const b = $('#btnAddSinger'); if (b) b.click(); }, 300);
    });
    return null;
  }
  const raw = xToTick(px, state.prLeft, state.prPpt) - part.position;
  const tone = yToTone(py);
  const grid = Math.max(15, state.snap ? Math.round(RES / (state.snapDiv || 4)) : RES);
  // 向下取整到网格：保证点击点落在新音符内部（与安卓版 SnapToFloor 一致）
  const pos = Math.max(0, Math.floor(raw / grid) * grid);
  pushHistory();
  const note = K.makeNote(pos, grid, tone, K.DEFAULT_LYRIC);
  part.notes.push(note);
  part.notes.sort((a, b) => a.position - b.position);
  U.extendPart(part);
  state.selected.clear(); state.selected.add(note);
  state.activeNote = note;
  state.lastTap = { note, time: performance.now() };
  invalidatePhoneme();
  bumpRevision();
  drawRoll(); drawPhoneme(); drawKeys(); updateNoteBar(); updateTransportUI();
  previewNoteSound(note);
  return note;
}

function handleRollTap(d, px, py) {
  const mode = d.mode;
  const part = selPart(); if (!part) return;
  const hit = mode === 'hand' ? null : hitNote(px, py);
  const now = performance.now();
  if (mode === 'note' || mode === 'multi') {
    if (hit) {
      const isDouble = mode === 'note' && state.lastTap.note === hit && (now - state.lastTap.time) < 340;
      if (isDouble) {
        state.lastTap = { note: null, time: 0 };
        state.selected.clear(); state.selected.add(hit);
        state.activeNote = hit;
        drawRoll(); drawPhoneme(); updateNoteBar();
        editLyrics(hit);       // 双击已有音符：弹出歌词编辑
        return;
      }
      state.lastTap = { note: hit, time: now };
      if (mode === 'multi') {
        if (state.selected.has(hit)) state.selected.delete(hit); else state.selected.add(hit);
      } else if (!state.selected.has(hit) || state.selected.size > 1) {
        state.selected.clear(); state.selected.add(hit);
      }
      state.activeNote = hit;
      drawRoll(); drawPhoneme(); updateNoteBar();
      return;
    }
    state.lastTap = { note: null, time: 0 };
    if (mode === 'multi') {
      if (state.selected.size) { state.selected.clear(); drawRoll(); drawPhoneme(); updateNoteBar(); }
    } else {
      createNoteAt(px, py);    // 单击空白：直接放一个 "a"
    }
    return;
  }
  if (mode === 'vibrato') {
    if (hit) {
      state.selected.clear(); state.selected.add(hit); state.activeNote = hit;
      drawRoll(); drawPhoneme(); updateNoteBar();
      openVibratoEditor(hit);
    }
    return;
  }
  if (mode === 'pitch') {
    if (!hit && state.selected.size) { state.selected.clear(); drawRoll(); drawPhoneme(); updateNoteBar(); }
    return;
  }
}

function updateNoteBar() {
  const bar = $('#noteBar'); if (!bar) return;
  const sel = state.selected && state.selected.size;
  const show = (state.noteMode === 'note' || state.noteMode === 'multi') && sel > 0 && !!selPart();
  bar.hidden = !show;
  if (show) {
    const ly = bar.querySelector('[data-nb="lyric"]');
    if (ly) ly.hidden = state.noteMode !== 'note';
  }
}

function fmtTime(sec) {
  sec = Math.max(0, sec || 0);
  const m = Math.floor(sec / 60), ss = Math.floor(sec % 60);
  return m + ':' + String(ss).padStart(2, '0');
}
function updateTransportUI() {
  const l = $('#btnLoop'); if (l) l.classList.toggle('on', !!state.loop);
  const m = $('#btnMetro'); if (m) m.classList.toggle('on', !!state.metro);
  const el = $('#tbTime'); if (!el) return;
  try {
    const ax = axisOf(); if (!A.project) return;
    el.textContent = fmtTime(ax.tickToMs(state.playTick) / 1000) + ' / ' + fmtTime(ax.tickToMs(trackEnd()) / 1000);
  } catch (e) { }
}

function bindRoll() {
  const cv = $('#rollCanvas');
  if (!cv) return;
  let drag = null;
  const pointers = new Map();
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
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.set(e.pointerId, { x: px, y: py });
    if (pointers.size > 1) { drag = null; return; }
    try { cv.setPointerCapture(e.pointerId); } catch (_) { }
    const part = selPart();
    if (!part) return;
    const mode = state.noteMode;
    const isMouse = e.pointerType === 'mouse';
    const hit = mode === 'hand' ? null : hitNote(px, py);
    const handle = (mode === 'note' || mode === 'multi') ? hitResizeHandle(px, py) : null;
    drag = {
      pointerId: e.pointerId, mode, sx: px, sy: py, px, py, moved: false, pushed: false,
      hit, handle, isMouse, kind: 'pan',
      startLeft: state.prLeft, startScrollY: state.scrollY, panned: false
    };
    if (handle) {
      drag.kind = 'resize';
      drag.start = [...state.selected].map(x => ({ n: x, dur: x.duration }));
    } else if (mode === 'pitch' && hit) {
      drag.kind = 'pitch';
      if (!state.selected.has(hit) || state.selected.size > 1) {
        state.selected.clear(); state.selected.add(hit);
        drawRoll(); drawPhoneme(); updateNoteBar();
      }
      state.activeNote = hit;
      drag.n = hit;
      drag.base = hit.pitch.data.map(p => p.Y);
    } else if (mode === 'anchor' && hit) {
      state.selected.clear(); state.selected.add(hit); state.activeNote = hit;
      const axis2 = axisOf();
      const nStart = part.position + hit.position;
      const nAbsMs = axis2.tickToMs(nStart);
      const tick = xToTick(px, state.prLeft, state.prPpt);
      const relMs = axis2.tickToMs(tick) - nAbsMs;
      const pts = hit.pitch.data;
      let best = -1, bestD = 1e9;
      for (let i = 0; i < pts.length; i++) {
        const pxp = (axis2.msToTick(nAbsMs + pts[i].X) - state.prLeft) * state.prPpt;
        const dd = Math.abs(pxp - px);
        if (dd < bestD) { bestD = dd; best = i; }
      }
      if (bestD > 10) {
        if (pts.length >= 10) { toast('锚点太多了'); best = -1; }
        else {
          const semi = ((119 - hit.tone) * state.keyH - state.scrollY + state.keyH / 2 - py) / state.keyH;
          const nx = { X: clamp(Math.round(relMs), -200, Math.max(0, axis2.tickToMs(nStart + hit.duration) - nAbsMs + 200)), Y: Math.round(semi * 10), shape: 'io' };
          pushHistory(); drag.pushed = true;
          pts.push(nx); pts.sort((a, b2) => a.X - b2.X); best = pts.indexOf(nx);
        }
      }
      if (best >= 0) { drag.kind = 'anchor'; drag.n = hit; drag.index = best; drag.baseY = pts[best].Y; }
      drawRoll(); drawPhoneme(); updateNoteBar();
    } else if (mode === 'note' || mode === 'multi') {
      if (hit && (state.selected.has(hit) || isMouse)) {
        if (!state.selected.has(hit)) {
          state.selected.clear(); state.selected.add(hit);
          state.activeNote = hit;
          drawRoll(); drawPhoneme(); updateNoteBar();
        }
        drag.kind = 'move';
        drag.n = hit;
        drag.start = [...state.selected].map(x => ({ n: x, pos: x.position, tone: x.tone, dur: x.duration }));
      }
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
    if (!drag || drag.pointerId !== e.pointerId) return;
    const r = cv.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (!drag.moved) {
      if (Math.abs(px - drag.sx) + Math.abs(py - drag.sy) < 6) return;
      drag.moved = true;
      state.suppressUntil = performance.now() + 350;
    }
    drag.px = px; drag.py = py;
    if (drag.kind === 'pan') {
      state.prLeft = Math.max(0, drag.startLeft - (px - drag.sx) / state.prPpt);
      state.scrollY = clamp(drag.startScrollY - (py - drag.sy), 0, maxScrollY());
      drawRoll(); drawKeys(); drawPhoneme();
    } else if (drag.kind === 'move' || drag.kind === 'resize') {
      if (!drag.pushed) { pushHistory(); drag.pushed = true; }
      if (drag.kind === 'resize') {
        const rawDt = (px - drag.sx) / state.prPpt;
        const g = Math.max(1, RES / (state.snapDiv || 4));
        drag.start.forEach(s2 => {
          let nd = s2.dur + rawDt;
          nd = state.snap ? Math.round(nd / g) * g : Math.round(nd);
          s2.n.duration = Math.max(state.snap ? g : 10, nd);
        });
      } else {
        const g = Math.max(1, state.snap ? RES / (state.snapDiv || 4) : 1);
        const dtTick = Math.round(((px - drag.sx) / state.prPpt) / g) * g;
        const dTone = -Math.round((py - drag.sy) / state.keyH);
        drag.start.forEach(s2 => {
          s2.n.position = Math.max(0, Math.round((s2.pos + dtTick) / g) * g);
          s2.n.tone = clamp(s2.tone + dTone, 0, 119);
        });
        const part = selPart();
        if (part) { part.notes.sort((a, b) => a.position - b.position); U.extendPart(part); }
      }
      drawRoll(); drawPhoneme();
    } else if (drag.kind === 'pitch') {
      if (!drag.pushed) { pushHistory(); drag.pushed = true; }
      const semis = (drag.sy - py) / state.keyH;
      drag.n.pitch.data.forEach((p, i) => { p.Y = drag.base[i] + semis * 10; });
      drag.n.pitch.data.sort((a, b) => a.X - b.X);
      drawRoll();
    } else if (drag.kind === 'anchor') {
      if (!drag.pushed) { pushHistory(); drag.pushed = true; }
      const pt = drag.n.pitch.data[drag.index]; if (!pt) return;
      pt.Y = Math.round(drag.baseY + (drag.sy - py) / state.keyH * 10);
      drawRoll();
    }
  });

  const finish = (e, cancelled) => {
    if (e && e.pointerId != null) pointers.delete(e.pointerId);
    if (!drag || !e || drag.pointerId !== e.pointerId) return;
    const d = drag; drag = null;
    try { cv.releasePointerCapture(e.pointerId); } catch (_) { }
    if (cancelled) { drawRoll(); return; }
    if (d.moved) {
      if (d.pushed) {
        invalidatePhoneme();
        bumpRevision();
        if (d.kind === 'move' || d.kind === 'resize') U.extendPart(selPart());
      }
      drawRoll(); drawPhoneme(); drawKeys(); updateNoteBar(); updateTransportUI();
      return;
    }
    if (performance.now() < state.suppressUntil) return;
    handleRollTap(d, d.sx, d.sy);
  };
  cv.addEventListener('pointerup', e => finish(e, false));
  cv.addEventListener('pointercancel', e => finish(e, true));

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
    // 钢琴卷帘内由 bindRoll 的指针手势统一处理（点按建音符、拖音符/画布、双指缩放）
    if (e.target && e.target.id === 'rollCanvas') return;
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

/* ---------------- 音素别名编辑（点击音素条，对齐安卓版编辑音素） ---------------- */
function openPhonemeEditor(n, index) {
  const part = selPart();
  if (!part) return;
  const ph = phonize(n, part);
  const cur = (ph[index] && ph[index].symbol) || '';
  openPopup({
    title: '编辑音素别名',
    body: `<div class="field-label">「${esc(n.lyric || '')}」的第 ${index + 1} 个音素（填入声库 oto.ini 中的别名，强制覆盖自动音素化）</div>
      <input class="input" id="phInput" value="${esc(cur)}" autocomplete="off" spellcheck="false" placeholder="例如 a / か / a か">`,
    buttons: [
      { text: '取消', cls: 'ghost' },
      { text: '恢复默认', cls: 'ghost', onClick: () => {
        n.phonemeOverrides = (n.phonemeOverrides || []).filter(x => x.index !== index);
        n._phonemes = null;
        invalidatePhoneme(); bumpRevision(); drawRoll(); drawPhoneme();
        toast('已恢复自动音素');
      } },
      { text: '确定', onClick: p => {
        const v = $('#phInput', p).value.trim();
        if (!v) { toast('请输入别名'); return false; }
        n.phonemeOverrides = (n.phonemeOverrides || []).filter(x => x.index !== index);
        n.phonemeOverrides.push({ index, remapped: true, phoneme: v });
        n.phonemeOverrides.sort((a, b) => a.index - b.index);
        n._phonemes = null;
        invalidatePhoneme(); bumpRevision(); drawRoll(); drawPhoneme();
        toast('已设置音素别名：' + v);
      } }
    ],
    onOpen: p => { const i = $('#phInput', p); if (i) { i.focus(); i.select(); } }
  });
}
function bindPhonemeCanvas() {
  const cv = $('#phonemeCanvas');
  if (!cv) return;
  cv.addEventListener('click', e => {
    if (performance.now() < state.suppressUntil) return;
    const part = selPart();
    if (!part) return;
    const r = cv.getBoundingClientRect();
    const rel = xToTick(e.clientX - r.left, state.prLeft, state.prPpt) - part.position;
    for (const n of part.notes) {
      if (rel < n.position || rel > n.position + n.duration) continue;
      const ph = phonize(n, part);
      const f = (rel - n.position) / Math.max(1, n.duration);
      let pick = 0;
      for (let i = 0; i < ph.length; i++) {
        const st = ph[i].start || 0, len = ph[i].len == null ? 1 : ph[i].len;
        if (f >= st && f <= st + len) { pick = i; break; }
      }
      state.selected.clear(); state.selected.add(n); state.activeNote = n;
      openPhonemeEditor(n, pick);
      return;
    }
  });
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
  if (state.settings.pianoClick === '无声') return;
  if (!A.singers.length) { toast('还没有歌手声库'); return; }
  const tr = selTrack();
  const singer = await K.loadBank(tr && tr.singer ? tr.singer : A.singers[0].id);
  // 按当前歌手声库选“a”对应的真实别名（日文声库是「あ」，不能用罗马字 a 直接查）
  const pn = K.phonemize(K.DEFAULT_LYRIC, null, true, { bank: singer.aliases });
  const sym = (pn.phonemes && pn.phonemes[0] && pn.phonemes[0].symbol) || K.DEFAULT_LYRIC;
  let oto = singer.find(sym, tone);
  if (!oto) oto = singer.find(K.normalizeAlias(sym).replace(/^.\s?/, ''), tone) || singer.find(K.normalizeAlias(sym), tone);
  if (!oto) { toast(noteName(tone) + '  ·  声库缺少 ' + sym); return; }
  const sample = await singer.sample(oto.path);
  if (!sample || !sample.length) return;
  const srate = sample._rate || 44100;
  // 采样原始音高（优先 .frq / 已缓存估计），据此换算播放速率 → 严格落在点击的音高上
  let f = K.frqFreqOf ? K.frqFreqOf(sample, (oto.offset || 0) + (oto.consonant || 0), sample.length / srate * 1000) : 0;
  if (!f) f = sample._ouF0 || (K.estimateF0 ? K.estimateF0(sample, srate) : 0);
  if (!f) f = 261.6256;
  sample._ouF0 = f;
  const ctx = await K.Render.ensureContext();
  const buf = ctx.createBuffer(1, sample.length, srate);
  buf.copyToChannel(sample, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = (440 * Math.pow(2, (tone - 69) / 12)) / f;
  const g = ctx.createGain();
  src.connect(g).connect(ctx.destination);
  const now = ctx.currentTime;
  const startSec = Math.max(0, ((oto.offset || 0) + (oto.consonant || 0) * 0.4) / 1000);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime(0.5, now + 0.012);
  g.gain.setValueAtTime(0.5, now + 0.32);
  g.gain.linearRampToValueAtTime(0.0001, now + 0.45);
  src.start(now, startSec);
  src.stop(now + 0.48);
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
  cv.addEventListener('dblclick', e => {
    const r = cv.getBoundingClientRect();
    if (e.clientY - r.top >= TL_H) return;
    insertMarkerPopup(Math.max(0, snapTick(xToTick(e.clientX - r.left, state.trackLeft, state.trackPpt))));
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
  const href = state.playing ? '#ico-pause' : '#ico-play';
  const u1 = $('#btnPlay use'); if (u1) u1.setAttribute('href', href);
  const u2 = $('#btnTbPlay use'); if (u2) u2.setAttribute('href', href);
}
async function singersById(id) {
  if (!id) return null;
  if (A.banks[id]) return A.banks[id];
  try { const b = await K.loadBank(id); A.banks[id] = b; return b; } catch (e) { return null; }
}
async function playFull() {
  if (state.playing) { stopPlay(); return; }
  if (!A.singers.length) { toast('还没有歌手，请先在“歌手”页导入声库'); return; }
  const noSinger = A.project.tracks.filter((t, i) => !t.singer && U.partsOf(A.project, i).length);
  if (noSinger.length) {
    const idx = A.project.tracks.indexOf(noSinger[0]);
    toast('轨道「' + (noSinger[0].TrackName || ('#' + (idx + 1))) + '」还没有选择歌手，请点轨道头像选择', 3500);
    state.selTrack = idx; renderTrackHeads();
    setTimeout(() => chooseSinger(idx), 400);
    return;
  }
  const total = trackEnd();
  if (!total) { toast('工程里还没有音符'); return; }
  if (state.playTick >= total) state.playTick = 0;
  showBusy('正在渲染', 0);
  try {
    const res = await K.Render.renderAll(A.project, singersById, f => showBusy('正在渲染', f));
    await K.Render.ensureContext();
    const missing = res.partsOut.filter(p => p.error).length;
    if (missing) toast(missing + ' 个分片没有可用的歌手或音符，已跳过');
    // 自动检测“没有声音”的原因，并给出可执行的提示
    try {
      const detail = await K.Render.renderDetail(A.project, singersById);
      K.Render.lastRender = detail;
      const audible = detail.filter(d => !d.error && !d.muted && !d.soloSkip && (d.outPeak || 0) > 0.0005);
      if (!audible.length) {
        const noSinger = detail.filter(d => d.error === 'track has no singer').length;
        const lost = detail.reduce((a, d) => a + (d.lost || 0), 0);
        const zero = detail.filter(d => !d.error && !d.muted && !d.soloSkip && !(d.outPeak > 0)).length;
        let msg = '没有声音：';
        if (noSinger) msg += '有 ' + noSinger + ' 条轨道还没选歌手；';
        if (lost) msg += lost + ' 个音符没能匹配到声库音素（歌词或 oto 别名不匹配）；';
        if (zero && !noSinger) msg += '分片渲染为空，请用「…→声音诊断」查看采样能否解码；';
        toast(msg + ' 可在「…→更多→声音诊断」里查看详情', 5000);
      }
    } catch (e) { console.warn(e); }
    hideBusy();
    const startSec = axisOf().tickToMs(state.playTick) / 1000;
    if (!res.buffer.length) { toast('没有生成音频'); return; }
    state.playing = true;
    await K.Render.play(res.buffer, startSec);
    startMetronome();
    lastFrame = performance.now();
    updatePlayIcon();
    let lastDraw = 0;
    const fps = clamp(+state.settings.refreshRate || 60, 1, 60);
    const loop = ts => {
      if (!state.playing) return;
      const dt = Math.min(0.1, (ts - lastFrame) / 1000);
      lastFrame = ts;
      state.playTick += dt * (axisOf().bpmAt(state.playTick) / 60) * RES;
      if (state.playTick > trackEnd()) {
        if (state.loop && res.buffer && res.buffer.duration > 0.2) {
          state.playTick = 0;
          lastFrame = ts;
          K.Render.play(res.buffer, 0).catch(() => { });
          startMetronome();
        } else { state.playTick = trackEnd(); stopPlay(); return; }
      }
      updateTransportUI();
      if (!lastDraw || ts - lastDraw >= 1000 / fps) {
        lastDraw = ts;
        if (state.settings.autoScroll) {
          const cv = $('#rollCanvas');
          const w = cv ? cv.getBoundingClientRect().width : 0;
          if (w && (state.playTick - state.prLeft) * state.prPpt > w * 0.92) {
            state.prLeft = Math.max(0, state.playTick - (w * 0.2) / state.prPpt);
          }
        }
        drawTrack(); drawRoll(); drawPhoneme(); drawExp();
      }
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
  stopMetronome();
  updatePlayIcon();
  updateTransportUI();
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
      const text = String(fr.result);
      const proj = A.fromYaml(text);
      saveProjectLocal(file.name, text);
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
  saveProjectLocal(A.fileName, yaml);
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
function saveAsTemplate() {
  openPopup({
    title: '保存为模板',
    body: `<div class="field-label">模板名称</div><input class="input" id="tplName" value="${esc(songTitle() === 'New Project' ? '未命名' : songTitle())}">`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '保存', onClick: p => {
      const n = $('#tplName', p).value.trim();
      if (!n) { toast('请输入模板名称'); return false; }
      let list = [];
      try { list = JSON.parse(localStorage.getItem('ou-web-templates') || '[]'); } catch (e) { }
      list = list.filter(t => t.name !== n);
      list.push({ name: n, yaml: A.toYaml(A.project), at: Date.now() });
      try { localStorage.setItem('ou-web-templates', JSON.stringify(list.slice(-30))); }
      catch (e) { toast('保存模板失败：存储空间不足'); return; }
      toast('已保存为模板：' + n);
    } }],
    onOpen: p => { const i = $('#tplName', p); if (i) { i.focus(); i.select(); } }
  });
}
function newFromTemplate() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem('ou-web-templates') || '[]'); } catch (e) { }
  if (!list.length) { toast('还没有保存过模板（… → 保存为模板）'); return; }
  const body = `<div class="popup-list">${list.map((t, i) => `<button class="menu-row" data-tpl="${i}"><span>${esc(t.name)}</span><span class="chev">›</span></button>`).reverse().join('')}</div>`;
  const { pop, close } = openPopup({ title: '从模板新建', body, buttons: [{ text: '取消', cls: 'ghost' }] });
  $$('[data-tpl]', pop).forEach(b => b.onclick = () => {
    const t = list[+b.dataset.tpl];
    if (!t) return;
    try {
      const proj = A.fromYaml(t.yaml);
      close();
      const go = () => openProjectInEditor(proj, t.name + '.ustx');
      if (A.dirty) confirmBox('从模板新建', '当前工程有未保存的更改，仍要新建吗？', '新建', go);
      else go();
      toast('已从模板新建：' + t.name);
    } catch (e) { toast('模板解析失败：' + e.message); }
  });
}

function moreMenu() {
  const items = [
    ['导入音频', () => importAudio()],
    ['导入 MIDI', () => importMidi()],
    ['导入轨道', () => importTrack()],
    ['导出音频', () => exportAudio()],
    ['导出工程', () => saveUstx()],
    ['分离伴奏', () => toast('伴奏分离需要 App 环境')],
    ['干声转换', () => toast('干声转换需要 App 环境')],
    ['曲速测定', () => toast('曲速测定需要 App 环境')],
    ['工程另存为', () => saveUstxAs()],
    ['保存为模板', () => saveAsTemplate()],
    ['从模板新建', () => newFromTemplate()],
    ['表情管理', () => manageExpressions()],
    ['量化', () => quantize()],
    ['批量编辑', () => batchEdit()],
    ['全选音符', () => selectAllNotes()],
    ['复制音符', () => copySelectedNotes()],
    ['粘贴音符', () => pasteNotes()],
    ['批量歌词', () => batchLyrics()],
    ['声音诊断', () => soundDiagnostic()],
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
        const yaml = A.toYaml(A.project);
        downloadBlob(new Blob([yaml], { type: 'text/plain;charset=utf-8' }), n);
        saveProjectLocal(n, yaml);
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
                partsOut.push({ data: await K.renderPart({ project: A.project, part: pt, track: tr, bank: singer, sampleGetter: p => singer.sample(p), sr: 44100, onProgress: f => showBusy('导出轨道 ' + i, f) }), volume: tr.Volume, pan: tr.Pan });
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
  const grid = Math.max(1, state.snap ? RES / (state.snapDiv || 4) : RES / 4);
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

/* ---------------- 批量编辑（对齐安卓版 BatchEdit 常用项） ---------------- */
function askNumber(title, label, def, min, max, onOk) {
  openPopup({
    title,
    body: `<div class="field-label">${esc(label)}</div><input class="input" id="askNum" type="number" min="${min}" max="${max}" value="${def}">`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '确定', onClick: p => {
      const raw = $('#askNum', p).value;
      const v = Number(raw);
      if (raw === '' || !isFinite(v)) { toast('请输入数字'); return false; }
      if (v < min || v > max) { toast('范围应在 ' + min + ' ~ ' + max + ' 之间'); return false; }
      onOk(v, p);
    } }],
    onOpen: p => { const i = $('#askNum', p); i.focus(); i.select(); }
  });
}
function batchEdit() {
  const part = selPart();
  if (!part) { toast('请先选中一个分片'); return; }
  const collect = () => {
    const sel = [...state.selected].sort((a, b) => a.position - b.position);
    return sel.length ? sel : [...part.notes].sort((a, b) => a.position - b.position);
  };
  let targets = collect();
  if (!targets.length) { toast('当前分片还没有音符'); return; }
  const scope = state.selected.size ? '选中的 ' + targets.length + ' 个音符' : '当前分片全部 ' + targets.length + ' 个音符';
  const items = [
    ['kana', '罗马字 → 平假名'],
    ['transpose', '转调（±半音）…'],
    ['quantize', '量化起始时间（网格 tick）…'],
    ['legato', '自动连音（补齐间隙）'],
    ['overlap', '修复重叠（截短压叠）'],
    ['tail', '末尾添加尾音（R）'],
    ['breath', '乐句前添加换气音（br）']
  ];
  const { pop, close } = openPopup({
    title: '批量编辑',
    body: `<div class="field-label">作用范围：${scope}</div>
      <div class="popup-list">${items.map(([id, t]) => `<button class="menu-row" data-be="${id}">${t}</button>`).join('')}</div>`,
    buttons: [{ text: '取消', cls: 'ghost' }]
  });
  const finish = (msg) => {
    part.notes.sort((a, b) => a.position - b.position);
    U.extendPart(part);
    invalidatePhoneme(); bumpRevision(); renderEditor();
    toast(msg);
  };
  $$('[data-be]', pop).forEach(b => b.onclick = () => {
    const act = b.dataset.be;
    targets = collect();
    if (!targets.length) { toast('当前分片还没有音符'); return; }
    if (act === 'kana') {
      if (!K.romajiToKana) { toast('当前版本不支持罗马字转换'); return; }
      pushHistory(); let c = 0;
      targets.forEach(n => { const k = K.romajiToKana(n.lyric || ''); if (k && k !== n.lyric) { n.lyric = k; c++; } });
      close(); finish('已转换 ' + c + ' 个歌词为平假名');
    } else if (act === 'transpose') {
      askNumber('转调', '半音数（正数升调，负数降调）', 1, -48, 48, v => {
        pushHistory(); const s = Math.round(v);
        targets.forEach(n => { n.tone = clamp(n.tone + s, 0, 119); });
        close(); finish('已转调 ' + (s > 0 ? '+' : '') + s + ' 个半音');
      });
    } else if (act === 'quantize') {
      const def = Math.max(1, Math.round(RES / (state.snapDiv || 4)));
      askNumber('量化', '网格大小（tick，480 = 四分音符）', def, 1, 7680, v => {
        pushHistory(); const g = Math.round(v); let c = 0;
        targets.forEach(n => { const q = Math.round(n.position / g) * g; if (q !== n.position) { n.position = q; c++; } });
        close(); finish('已量化 ' + c + ' 个音符');
      });
    } else if (act === 'legato') {
      pushHistory(); let c = 0;
      for (let i = 0; i < targets.length - 1; i++) {
        const a = targets[i], nx = targets[i + 1];
        const gap = nx.position - a.position;
        if (gap > a.duration) { a.duration = gap; c++; }
      }
      close(); finish('已为 ' + c + ' 个音符补齐间隙');
    } else if (act === 'overlap') {
      pushHistory(); let c = 0;
      for (let i = 0; i < targets.length - 1; i++) {
        const a = targets[i], nx = targets[i + 1];
        const maxDur = nx.position - a.position;
        if (maxDur > 0 && a.duration > maxDur) { a.duration = maxDur; c++; }
      }
      close(); finish('已截短 ' + c + ' 个重叠音符');
    } else if (act === 'tail') {
      const last = targets[targets.length - 1];
      pushHistory();
      const dur = Math.max(15, Math.round(RES / 2));
      const tn = K.makeNote(last.position + last.duration, dur, last.tone, 'R');
      part.notes.push(tn);
      state.selected = new Set([tn]); state.activeNote = tn;
      close(); finish('已添加尾音 R');
    } else if (act === 'breath') {
      pushHistory(); let c = 0;
      const dur = Math.max(15, Math.round(RES / 4));
      const seen = new Set();
      targets.forEach(n => {
        const prev = part.notes.filter(x => x.position + x.duration <= n.position && x !== n).sort((a, b) => b.position - a.position)[0];
        const gap = prev ? n.position - (prev.position + prev.duration) : n.position;
        if (n.position >= dur && gap >= dur && !seen.has(n.position - dur)) {
          let overlapBr = part.notes.some(x => x.position < n.position && x.position + x.duration > n.position - dur && x.lyric !== 'br');
          if (!overlapBr) {
            const br = K.makeNote(n.position - dur, dur, n.tone, 'br');
            part.notes.push(br); seen.add(n.position - dur); c++;
          }
        }
      });
      close(); finish('已添加 ' + c + ' 个换气音 br');
    }
  });
}
async function importAudioToProject(f) {
  try {
    showBusy('正在解码音频', 0.3);
    const samples = await K.decodeToFloat(await f.arrayBuffer());
    hideBusy();
    const sr = samples._rate || 44100;
    const durSec = samples.length / sr;
    const ticks = Math.max(RES, Math.round(durSec * 1000 * (axisOf().bpmAt(0) / 60000) * RES));
    pushHistory();
    const trIdx = A.project.tracks.length;
    const tr = A.newTrack(trIdx + 1);
    tr.TrackName = (f.name.replace(/\.[^.]+$/, '').slice(0, 16) || '音频');
    A.project.tracks.push(tr);
    const pt = U.addPart(A.project, trIdx, 0, ticks);
    pt.name = f.name;
    pt.kind = 'wave';
    pt._audio = { samples, sr };
    state.selTrack = trIdx; state.selPart = 0;
    bumpRevision(); renderTrackHeads(); renderEditor();
    toast('已导入音频 ' + f.name + '（会一起混进播放与导出；刷新后需重新导入）', 3500);
  } catch (e) { hideBusy(); toast('导入音频失败：' + e.message); console.error(e); }
}
function importAudio() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'audio/*';
  inp.onchange = async () => { const f = inp.files[0]; if (!f) return; await importAudioToProject(f); };
  inp.click();
}

/* ---------------- MIDI 导入 ---------------- */
function parseMidiFile(ab) {
  const dv = new DataView(ab);
  let p = 0;
  const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(p + i)); p += n; return s; };
  const u16 = () => { const v = dv.getUint16(p); p += 2; return v; };
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v; };
  const vlq = () => { let v = 0; for (; ;) { const b = dv.getUint8(p++); v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) return v; } };
  if (str(4) !== 'MThd') throw new Error('不是 MIDI 文件');
  const hlen = u32();
  u16(); // format
  const ntrks = u16(), division = u16();
  p = 8 + hlen;
  const notes = [];
  for (let t = 0; t < ntrks; t++) {
    if (str(4) !== 'MTrk') break;
    const len = u32();
    const end = Math.min(dv.byteLength, p + len);
    let tick = 0, running = 0;
    const active = new Map();
    while (p < end) {
      tick += vlq();
      let st = dv.getUint8(p);
      if (st & 0x80) { p++; running = st; } else { st = running; }
      if (st === 0xff) { p++; const l = vlq(); p += l; continue; }
      if (st === 0xf0 || st === 0xf7) { const l = vlq(); p += l; continue; }
      const hi = st & 0xf0;
      if (hi === 0xc0 || hi === 0xd0) { p += 1; continue; }
      if (hi < 0x80 || hi > 0xe0) { p += 1; continue; }
      const d1 = dv.getUint8(p), d2 = dv.getUint8(p + 1);
      p += 2;
      if (hi === 0x90 && d2 > 0) {
        const key = d1;
        if (!active.has(key)) active.set(key, []);
        active.get(key).push({ tick, vel: d2 });
      } else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) {
        const arr = active.get(d1);
        if (arr && arr.length) {
          const s0 = arr.shift();
          notes.push({ tick: s0.tick, dur: Math.max(1, tick - s0.tick), key: d1, vel: s0.vel });
        }
      }
    }
    p = end;
  }
  return { division: division || 480, notes };
}
function importMidi() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.mid,.midi,audio/midi';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const { division, notes } = parseMidiFile(await f.arrayBuffer());
      if (!notes.length) { toast('这个 MIDI 文件里没有音符'); return; }
      const scale = RES / division;
      const minTick = Math.min(...notes.map(n => n.tick));
      const endTick = Math.max(...notes.map(n => (n.tick - minTick + n.dur) * scale));
      pushHistory();
      const trIdx = A.project.tracks.length;
      const tr = A.newTrack(trIdx + 1);
      tr.singer = (selTrack() && selTrack().singer) || (A.singers[0] ? A.singers[0].id : '');
      tr.TrackName = (f.name.replace(/\.(mid|midi)$/i, '').slice(0, 16) || 'MIDI');
      A.project.tracks.push(tr);
      const pt = U.addPart(A.project, trIdx, 0, Math.max(RES, Math.ceil(endTick / RES) * RES));
      pt.name = tr.TrackName;
      notes.forEach(n => U.addNote(pt, Math.round((n.tick - minTick) * scale), clamp(n.key, 0, 119), Math.max(15, Math.round(n.dur * scale)), K.DEFAULT_LYRIC));
      state.selTrack = trIdx; state.selPart = 0;
      invalidatePhoneme(); bumpRevision(); renderTrackHeads(); renderEditor();
      toast('已导入 MIDI：' + notes.length + ' 个音符');
    } catch (e) { toast('MIDI 导入失败：' + e.message); console.error(e); }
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
        const doImport = useTempo => {
          pushHistory();
          other.tracks.forEach((src, i) => {
            const idx = A.project.tracks.length;
            A.project.tracks.push(Object.assign(A.newTrack(idx + 1), src));
            other.parts.filter(pt => pt.trackNo === i).forEach(pt => {
              const np = U.addPart(A.project, idx, pt.position, pt.duration);
              np.name = pt.name;
              np.notes = pt.notes.map(n => Object.assign({}, n));
              np.curves = pt.curves.map(c => Object.assign({}, c));
            });
          });
          if (useTempo) {
            A.project.tempos = other.tempos.map(t => Object.assign({}, t));
            A.project.timeSignatures = other.timeSignatures.map(t => Object.assign({}, t));
          }
          bumpRevision(); renderTrackHeads(); renderEditor();
        };
        const list = other.tempos.map(t => `tick ${t.position}：${t.bpm} BPM`).join('<br>');
        openPopup({
          title: '正在导入轨道',
          body: `<div style="padding:6px 4px;line-height:1.6">导入的工程文件中包含以下曲速信息。请问您是否要将这些曲速标记应用到当前工程？<br>${list}</div>`,
          buttons: [
            { text: '否', cls: 'ghost', onClick: () => doImport(false) },
            { text: '是', onClick: () => doImport(true) }
          ]
        });
      } catch (e) { toast('导入失败：' + e.message); }
    };
    fr.readAsText(f, 'utf-8');
  };
  inp.click();
}

/* ---------------- 声音诊断 ---------------- */
async function soundDiagnostic() {
  showBusy('正在分析', 0.2);
  let rows;
  try { rows = await K.Render.renderDetail(A.project, singersById, f => showBusy('正在分析', f)); }
  catch (e) { hideBusy(); toast('分析失败：' + e.message); return; }
  hideBusy();
  const hasSolo = A.project.tracks.some(t => t.Solo);
  const lines = rows.map(r => {
    const s = [];
    s.push('轨道' + (r.track + 1) + ' / ' + r.name + '  音符 ' + r.notes);
    if (r.error) s.push('  ✗ ' + ({ 'track has no singer': '未选择歌手', 'no track': '轨道不存在' }[r.error] || r.error));
    else {
      s.push('  输出峰值 ' + (r.outPeak || 0) + (r.muted ? '（已静音）' : '') + (r.soloSkip ? '（未独奏被跳过）' : ''));
      if (r.phonemes && r.phonemes.length) s.push('  音素: ' + r.phonemes.join(' | '));
      if (r.lost) s.push('  ✗ ' + r.lost + ' 个音符没有音素（歌词为空或声库缺该音）');
      if (!r.muted && !r.soloSkip && !(r.outPeak > 0)) s.push('  ✗ 渲染结果是静音');
    }
    return s.join('\n');
  });
  // 检查声库采样能否解码（最常见的原因之一：wav 文件损坏或浏览器不支持该格式）
  const sampleInfo = [];
  for (const id of Object.keys(A.banks).length ? Object.keys(A.banks) : []) { }
  try {
    const sg = rows.length ? A.project.tracks[rows[0].track] && A.project.tracks[rows[0].track].singer : null;
    if (sg) {
      const bank = await K.loadBank(sg);
      const seen = new Set();
      for (const o of bank.otos.slice(0, 8)) {
        if (seen.has(o.path)) continue;
        seen.add(o.path);
        const s0 = await bank.sample(o.path);
        let pk = 0;
        if (s0) for (let i = 0; i < s0.length; i += 17) pk = Math.max(pk, Math.abs(s0[i]));
        sampleInfo.push(o.path + ' → ' + (s0 ? ('解码 ' + (s0.length / (s0._rate || 44100)).toFixed(2) + 's 峰值 ' + pk.toFixed(2)) : '读取失败'));
      }
    }
  } catch (e) { sampleInfo.push('读取声库失败：' + e.message); }
  const audio = K.Render.audioCtx ? K.Render.audioCtx.state : '尚未创建';
  const head = '音频上下文: ' + audio + '　独奏: ' + (hasSolo ? '有' : '无') + '　声库: ' + A.singers.length + ' 个';
  const text = head + '\n\n' + lines.join('\n\n') + (sampleInfo.length ? '\n\n采样检查(前8个):\n' + sampleInfo.join('\n') : '');
  openPopup({
    title: '声音诊断', width: 'min(560px, 96vw)',
    body: `<pre class="wiz-sample" style="max-height:56vh">${esc(text)}</pre>`,
    buttons: [
      { text: '关闭', cls: 'ghost' },
      { text: '复制', cls: 'ghost', onClick: async () => { try { await navigator.clipboard.writeText(text); toast('已复制'); } catch (e) { toast('复制失败'); } return false; } },
      { text: '试听', onClick: () => playFull() }
    ]
  });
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
function insertMarkerPopup(tick) {
  const P = A.project;
  let bar = 0;
  while (K.barTicks(P, bar + 1) <= tick) bar++;
  const upsert = (list, key, item) => {
    const i = list.findIndex(x => x[key] === item[key]);
    if (i >= 0) list[i] = item; else list.push(item);
    list.sort((a, b) => a[key] - b[key]);
  };
  openPopup({
    title: '插入曲速或节拍标记',
    body: `<div class="field-label">tick ${tick} 标记曲速为</div><input class="input" id="mkBpm" type="number" inputmode="decimal" placeholder="BPM">
           <div class="field-label">在第 ${bar + 1} 小节标记节拍为</div><input class="input" id="mkBpb" type="number" placeholder="每小节拍数"><input class="input" id="mkBpu" type="number" placeholder="以几分音符为一拍">`,
    buttons: [{ text: '取消', cls: 'ghost' }, {
      text: '插入曲速标记', onClick: p => {
        const v = parseFloat($('#mkBpm', p).value);
        if (!(v > 0)) { toast('BPM不能小于等于0'); return false; }
        pushHistory(); upsert(P.tempos, 'position', { position: tick, bpm: v }); bumpRevision(); renderEditor();
      }
    }, {
      text: '插入节拍标记', onClick: p => {
        const a = parseInt($('#mkBpb', p).value, 10), b = parseInt($('#mkBpu', p).value, 10);
        if (!(a > 0)) { toast('每小节拍数不能小于等于0'); return false; }
        if (!(b > 0)) { toast('以几分音符为一拍不能小于等于0'); return false; }
        pushHistory(); upsert(P.timeSignatures, 'barPosition', { barPosition: bar, beatPerBar: a, beatUnit: b }); bumpRevision(); renderEditor();
      }
    }]
  });
}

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

/* ---------------- 轨道颜色 ---------------- */
function pickTrackColor(tr) {
  const names = Object.keys(K.TRACK_COLORS);
  openPopup({
    title: '轨道颜色',
    body: `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${names.map(n => `
        <button class="menu-row" data-color-name="${esc(n)}" style="flex-direction:column;gap:4px;padding:8px 4px;border:1px solid ${tr.TrackColor === n ? 'var(--primary)' : 'transparent'}">
          <span style="width:26px;height:26px;border-radius:50%;background:${K.TRACK_COLORS[n]};display:block"></span>
          <span style="font-size:11px">${esc(n)}</span>
        </button>`).join('')}</div>`,
    buttons: [{ text: '取消', cls: 'ghost' }],
    width: 'min(400px, 94vw)',
    onOpen: (pop, close) => $$('[data-color-name]', pop).forEach(b => b.onclick = () => {
      pushHistory();
      U.setTrackColor(tr, b.dataset.colorName);
      bumpRevision(); close(); renderTrackHeads(); renderEditor(); renderDetailPanel();
    })
  });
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
      <div class="swatch" data-color="1" style="background:${U.trackColor(tr)};cursor:pointer" title="点击更换轨道颜色"></div>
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
  const sw = $('[data-color]', panel);
  if (sw) sw.onclick = () => pickTrackColor(tr);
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
    html += `<div class="set-row"><div class="set-label">重新编码已安装声库</div><div class="set-help">?</div><button class="btn ghost" id="btnReenc" style="min-height:32px">选择</button></div>`;
  } else {
    html += pickerRow('主题', 'theme', PICK.theme, '深色或浅色主题');
    html += pickerRow('语言', 'language', PICK.language, '应用界面语言');
  }
  $('#settingsBody').innerHTML = html;
  const demo = $('#btnDemo');
  if (demo) demo.onclick = () => { createDemoProject(); };
  const reenc = $('#btnReenc');
  if (reenc) reenc.onclick = () => {
    if (!A.singers.length) { toast('还没有安装声库'); return; }
    openPopup({
      title: '重新编码已安装声库',
      body: `<div class="popup-list">${A.singers.map(sg => `<button class="menu-row" data-resinger="${esc(sg.id)}">${esc(sg.name || sg.id)}<span class="chev">${esc(sg.textEncoding || 'utf-8')}</span></button>`).join('')}</div>
        <div style="padding:10px;font-size:12px;color:var(--text-dim);line-height:1.6">适用于安装时选错编码导致名字乱码。重新选择文本编码后会按新编码重读 character.txt 与 oto.ini（采样文件不变）。</div>`,
      buttons: [{ text: '取消', cls: 'ghost' }],
      onOpen: (pop, close) => $$('[data-resinger]', pop).forEach(b => b.onclick = () => {
        const sg = A.singers.find(x => x.id === b.dataset.resinger);
        close();
        openTextEncodingPicker(sg);
      })
    });
  };
  $$('[data-toggle]').forEach(el => el.onclick = () => {
    const k = el.dataset.toggle;
    state.settings[k] = !state.settings[k];
    el.classList.toggle('on', state.settings[k]);
    if (k === 'keepScreen') { state.settings[k] ? requestWakeLock() : releaseWakeLock(); }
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

function openTextEncodingPicker(sg) {
  const ENC = K.ENCODINGS;
  let textEnc = sg.textEncoding || 'utf-8';
  const body = `
    <div class="wizard-prompt">选择 character.txt / oto.ini 的文本编码，右侧是结果预览</div>
    <div class="wizard-split" style="height:40vh">
      <div class="enc-list">${ENC.map(e => `<button data-enc="${e.id}">${esc(e.label)}</button>`).join('')}</div>
      <pre class="wiz-sample" id="reencSample">正在读取…</pre>
    </div>`;
  const { pop, close } = openPopup({
    title: '文本编码：' + (sg.name || sg.id), body, width: 'min(560px, 96vw)',
    buttons: [{ text: '取消', cls: 'ghost' }, {
      text: '应用', onClick: async () => {
        close();
        showBusy('正在重新编码', 0.3);
        try {
          const n = await K.reencodeSinger(sg.id, textEnc);
          hideBusy();
          await refreshSingers();
          invalidatePhoneme();
          renderTrackHeads(); renderEditor();
          toast('已重新编码，识别到 ' + n + ' 条 oto');
        } catch (e) { hideBusy(); toast('重新编码失败：' + e.message); }
      }
    }]
  });
  const paint = () => pop.querySelectorAll('[data-enc]').forEach(b => b.classList.toggle('active', b.dataset.enc === textEnc));
  const show = async () => {
    paint();
    $('#reencSample', pop).textContent = '正在读取…';
    try {
      const txt = await K.reencodePreview(sg.id, textEnc);
      $('#reencSample', pop).textContent = txt;
    } catch (e) { $('#reencSample', pop).textContent = '读取失败：' + e.message; }
  };
  pop.querySelectorAll('[data-enc]').forEach(b => b.onclick = async () => { textEnc = b.dataset.enc; await show(); });
  show();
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
  try { A.hasDraft = !!(await loadProjectLocal('__draft__')); } catch (e) { A.hasDraft = false; }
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
  // 启动 1 秒后静默检查更新；在 iframe（入口页）里不重复检查
  if (window.self === window.top) setTimeout(() => checkForUpdate(false), 1000);
  // 回到前台时再检查一次
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.self === window.top) checkForUpdate(false); });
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
/* ---------------- 节拍器（对齐安卓版 Metronome 开关） ---------------- */
let metronomeTimer = 0;
function startMetronome() {
  stopMetronome();
  if (!state.metro) return;
  const ctx = K.Render.audioCtx;
  if (!ctx) return;
  const ax = axisOf();
  let next = ctx.currentTime + 0.06;
  let beat = Math.floor(state.playTick / RES);
  const sig = (A.project.timeSignatures && A.project.timeSignatures[0]) || { beatPerBar: 4, beatUnit: 4 };
  const bpb = Math.max(1, Math.round((sig.beatPerBar || 4) * (4 / (sig.beatUnit || 4))));
  const sched = () => {
    try {
      const now = ctx.currentTime;
      while (next < now + 0.25) {
        const bpm = Math.max(30, Math.min(300, ax.bpmAt(Math.max(0, beat * RES)) || 120));
        const dur = 60 / bpm;
        const accent = (beat % bpb) === 0;
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.frequency.value = accent ? 1560 : 1040;
        g.gain.setValueAtTime(0.0001, next);
        g.gain.exponentialRampToValueAtTime(accent ? 0.32 : 0.18, next + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, next + Math.min(0.07, dur * 0.7));
        osc.connect(g).connect(ctx.destination);
        osc.start(next); osc.stop(next + 0.09);
        next += dur; beat++;
      }
    } catch (e) { }
  };
  sched();
  metronomeTimer = setInterval(sched, 40);
}
function stopMetronome() {
  if (metronomeTimer) { clearInterval(metronomeTimer); metronomeTimer = 0; }
}

/* ---------------- 剪辑 / 分割 / 属性 / 混音器 / 量化 ---------------- */
function cutSelectedNotes() {
  if (!state.selected.size) { toast('请先选中音符'); return; }
  copySelectedNotes();
  // 不再弹出“已复制”提示
  const part = selPart(); if (!part) return;
  pushHistory();
  part.notes = part.notes.filter(n => !state.selected.has(n));
  state.selected.clear();
  invalidatePhoneme(); bumpRevision(); renderEditor();
  toast('已剪切');
}
function splitSelectedNotes() {
  const part = selPart();
  if (!part) return;
  let targets = [...state.selected].sort((a, b) => a.position - b.position);
  if (!targets.length) targets = [...part.notes].sort((a, b) => a.position - b.position);
  if (!targets.length) { toast('当前分片还没有音符'); return; }
  const g = Math.max(1, state.snap ? RES / (state.snapDiv || 4) : 1);
  pushHistory();
  const added = [];
  for (const n of targets) {
    const abs = part.position + n.position;
    const playRel = state.playTick - abs;
    let cut = 0;
    if (playRel > 1 && playRel < n.duration - 1) {
      cut = state.snap ? Math.round(playRel / g) * g : Math.round(playRel);
      if (cut < 1 || cut > n.duration - 1) cut = Math.round(playRel);
    } else if (state.snap && n.duration >= g * 2) {
      cut = Math.max(g, Math.round((n.duration / 2) / g) * g);
    } else {
      cut = Math.round(n.duration / 2);
    }
    if (cut < 1 || cut >= n.duration) continue;
    const right = K.makeNote(n.position + cut, n.duration - cut, n.tone, n.lyric);
    right.vibrato = JSON.parse(JSON.stringify(n.vibrato || {}));
    right.pitch = JSON.parse(JSON.stringify(n.pitch));
    right.phonemeExpressions = JSON.parse(JSON.stringify(n.phonemeExpressions || []));
    n.duration = cut;
    part.notes.push(right);
    added.push(right);
  }
  if (!added.length) { state.undo.pop(); toast('音符太短，无法分割'); return; }
  part.notes.sort((a, b) => a.position - b.position);
  U.extendPart(part);
  state.selected = new Set(added);
  invalidatePhoneme(); bumpRevision(); renderEditor();
  updateNoteBar();
  toast('已分割出 ' + added.length + ' 个音符');
}
function openNoteProperties(n) {
  const part = selPart();
  if (!part || !n) return;
  const beats = v => +(v / RES).toFixed(3);
  openPopup({
    title: '音符属性',
    body: `<div class="field-label">歌词</div>
      <input class="input" id="npLyric" value="${esc(n.lyric || '')}" autocomplete="off" spellcheck="false">
      <div class="field-label">音高（MIDI，60 = C4）</div>
      <input class="input" id="npTone" type="number" min="0" max="119" value="${n.tone}">
      <div class="field-label">起始（拍，1 = 四分音符）</div>
      <input class="input" id="npPos" type="number" step="0.25" min="0" value="${beats(n.position)}">
      <div class="field-label">时长（拍）</div>
      <input class="input" id="npDur" type="number" step="0.25" min="0.0625" value="${beats(n.duration)}">`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '确定', onClick: p => {
      const lyric = $('#npLyric', p).value.trim();
      const tone = clamp(Math.round(+$('#npTone', p).value || n.tone), 0, 119);
      const pos = Math.max(0, Math.round((+$('#npPos', p).value || 0) * RES));
      const dur = Math.max(1, Math.round((+$('#npDur', p).value || 0.25) * RES));
      pushHistory();
      if (lyric) n.lyric = lyric;
      n.tone = tone; n.position = pos; n.duration = dur;
      part.notes.sort((a, b) => a.position - b.position);
      U.extendPart(part);
      invalidatePhoneme(); bumpRevision(); renderEditor();
      toast('已更新音符属性');
    } }],
    onOpen: p => { const i = $('#npLyric', p); if (i) i.focus(); }
  });
}
function panLabel(v) {
  v = Math.round(v || 0);
  if (!v) return '居中';
  return (v < 0 ? '左 ' : '右 ') + Math.abs(v) + '%';
}
function openMixer() {
  const P = A.project;
  if (!P.tracks.length) { toast('没有音轨'); return; }
  const rows = P.tracks.map((tr, i) => `
    <div class="mx-row" data-mi="${i}">
      <div class="mx-head">
        <span class="mx-name" style="border-left:4px solid ${U.trackColor(tr)}">${esc(tr.TrackName || ('Track' + (i + 1)))}</span>
        <button class="mx-btn ${tr.Mute ? 'on' : ''}" data-mute="${i}">静音</button>
        <button class="mx-btn ${tr.Solo ? 'on' : ''}" data-solo="${i}">独奏</button>
      </div>
      <div class="field-label">音量<span class="mx-val" id="mxVolVal_${i}">${tr.Volume || 0} dB</span></div>
      <input class="input mx-slider" type="range" min="-24" max="12" step="0.5" value="${tr.Volume || 0}" data-vol="${i}">
      <div class="field-label">声像<span class="mx-val" id="mxPanVal_${i}">${panLabel(tr.Pan || 0)}</span></div>
      <input class="input mx-slider" type="range" min="-100" max="100" step="1" value="${tr.Pan || 0}" data-pan="${i}">
    </div>`).join('');
  const { pop } = openPopup({
    title: '混音器',
    body: `<div class="mx-list">${rows}</div>`,
    buttons: [{ text: '重置', cls: 'ghost', onClick: p => {
      pushHistory();
      P.tracks.forEach((tr, i) => {
        tr.Volume = 0; tr.Pan = 0;
        const v = $('[data-vol="' + i + '"]', p), pn = $('[data-pan="' + i + '"]', p);
        if (v) v.value = 0; if (pn) pn.value = 0;
        const vv = $('#mxVolVal_' + i, p), pv = $('#mxPanVal_' + i, p);
        if (vv) vv.textContent = '0 dB'; if (pv) pv.textContent = '居中';
      });
      A.dirty = true; updateTransportUI();
      return false;
    } }, { text: '关闭' }]
  });
  $$('[data-vol]', pop).forEach(inp => {
    inp.oninput = () => {
      const i = +inp.dataset.vol, tr = P.tracks[i];
      tr.Volume = +inp.value;
      const el = $('#mxVolVal_' + i, pop); if (el) el.textContent = tr.Volume + ' dB';
      A.dirty = true;
    };
    inp.onchange = () => { pushHistory(); };
  });
  $$('[data-pan]', pop).forEach(inp => {
    inp.oninput = () => {
      const i = +inp.dataset.pan, tr = P.tracks[i];
      tr.Pan = +inp.value;
      const el = $('#mxPanVal_' + i, pop); if (el) el.textContent = panLabel(tr.Pan);
      A.dirty = true;
    };
    inp.onchange = () => { pushHistory(); };
  });
  $$('[data-mute]', pop).forEach(b => b.onclick = () => {
    const i = +b.dataset.mute, tr = P.tracks[i];
    pushHistory();
    tr.Mute = !tr.Mute;
    b.classList.toggle('on', !!tr.Mute);
    bumpRevision(); renderTrackHeads(); drawTrack();
  });
  $$('[data-solo]', pop).forEach(b => b.onclick = () => {
    const i = +b.dataset.solo, tr = P.tracks[i];
    pushHistory();
    tr.Solo = !tr.Solo;
    b.classList.toggle('on', !!tr.Solo);
    bumpRevision(); renderTrackHeads(); drawTrack();
  });
}
function openQuantize() {
  const opts = [[4, '1/4 拍'], [8, '1/8 拍'], [16, '1/16 拍'], [32, '1/32 拍'], [2, '1/2 拍'], [1, '1 拍']];
  const body = `<div class="popup-list">
    ${opts.map(([d, label]) => `<button class="menu-row" data-q="${d}">
      <span>${label}</span><span class="chev">${state.snap && (state.snapDiv || 4) === d ? '✓ 当前' : ''}</span></button>`).join('')}
    <button class="menu-row" data-q="off"><span>关闭吸附（自由放置）</span><span class="chev">${!state.snap ? '✓ 当前' : ''}</span></button>
  </div>`;
  const { pop, close } = openPopup({ title: '量化 / 吸附网格', body, buttons: [{ text: '取消', cls: 'ghost' }] });
  $$('[data-q]', pop).forEach(b => b.onclick = () => {
    if (b.dataset.q === 'off') { state.snap = false; toast('吸附：关'); }
    else { state.snap = true; state.snapDiv = +b.dataset.q; toast('量化吸附：1/' + state.snapDiv + ' 拍'); }
    $('#btnTrackSnap').classList.toggle('dim', !state.snap);
    $('#btnRollSnap').classList.toggle('dim', !state.snap);
    close();
  });
}

/* ---------------- MIDI 录制（Web MIDI） ---------------- */
let midiAccess = null;
function toggleRecord() {
  if (state.recording) {
    state.recording = false;
    if (midiAccess) { try { midiAccess.inputs.forEach(inp => { inp.onmidimessage = null; }); } catch (e) { } }
    $('#btnTbRecord').classList.remove('on');
    toast('已停止录制');
    return;
  }
  if (!navigator.requestMIDIAccess) {
    toast('当前浏览器不支持 MIDI 输入录制；可连接 MIDI 键盘后重试', 3200);
    return;
  }
  navigator.requestMIDIAccess().then(acc => {
    midiAccess = acc;
    const inputs = [...acc.inputs.values()];
    if (!inputs.length) { toast('没有检测到 MIDI 输入设备'); return; }
    state.recording = true;
    $('#btnTbRecord').classList.add('on');
    if (!state.playing) playFull();
    const startTick = state.playTick;
    const pending = new Map();
    inputs.forEach(inp => {
      inp.onmidimessage = ev => {
        if (!state.recording) return;
        const [st, note, vel] = ev.data;
        const cmd = st & 0xf0;
        const part = selPart(); if (!part) return;
        if (cmd === 0x90 && vel > 0) {
          pending.set(note, { tick: Math.max(0, state.playTick - startTick), tone: note });
        } else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) {
          const rec = pending.get(note); if (!rec) return;
          pending.delete(note);
          const dur = Math.max(RES / 8, state.playTick - startTick - rec.tick);
          pushHistory();
          const nn = K.makeNote(Math.round(rec.tick), Math.round(dur), rec.tone, K.DEFAULT_LYRIC);
          part.notes.push(nn);
          part.notes.sort((a, b) => a.position - b.position);
          U.extendPart(part);
          invalidatePhoneme(); bumpRevision();
          drawRoll(); drawPhoneme(); drawTrack();
        }
      };
    });
    toast('开始录制：请在 MIDI 键盘上演奏', 2600);
  }).catch(() => toast('无法访问 MIDI 设备'));
}

function bindGlobal() {
  $('#btnNew').onclick = () => {
    const go = () => openProjectInEditor(newProjectObject(), '未命名.ustx');
    if (A.dirty) { confirmBox('新建工程', '当前工程有未保存的更改，仍要新建吗？', '新建', go); return; }
    go();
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
    else if (k === 'update') checkForUpdate(true);
    else exportLog();
  });

  $('#btnBack').onclick = () => {
    const leave = () => { stopPlay(); back(); };
    if (!A.dirty) return leave();
    openPopup({
      title: '关闭项目',
      body: '<div style="padding:6px 4px;line-height:1.6">有尚未保存的更改，是否保存后退出？</div>',
      buttons: [
        { text: '取消', cls: 'ghost' },
        { text: '不保存', cls: 'ghost', onClick: () => { A.dirty = false; leave(); } },
        { text: '保存', onClick: () => { saveUstx(); leave(); } }
      ]
    });
  };
  $('#btnSave').onclick = saveUstx;
  $('#btnUndo').onclick = doUndo;
  $('#btnRedo').onclick = doRedo;
  // 更多菜单：长按可直接打开「声音诊断」
  let moreHold = -1;
  const moreBtn = $('#btnMore');
  moreBtn.addEventListener('pointerdown', () => { moreHold = performance.now(); });
  moreBtn.addEventListener('pointerup', () => {
    if (moreHold > 0 && performance.now() - moreHold > 550) { moreHold = 0; soundDiagnostic(); return; }
    moreHold = -1;
  });
  $('#btnMore').onclick = () => { if (moreHold === 0) { moreHold = -1; return; } moreMenu(); };
  $('#btnDetail').onclick = () => {
    state.detail = !state.detail;
    $('#btnDetail').textContent = state.detail ? '<<<' : '>>>';
    renderDetailPanel();
  };
  $('#btnAddTrack').onclick = () => {
    pushHistory();
    const tr = A.newTrack(A.project.tracks.length + 1);
    // 新轨道沿用当前轨道的歌手（没有则用第一个声库），避免“新轨道没声音”
    tr.singer = (selTrack() && selTrack().singer) || (A.singers[0] ? A.singers[0].id : '');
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
  $('#btnStop').onclick = () => { stopPlay(); state.playTick = 0; drawTrack(); drawRoll(); drawPhoneme(); drawExp(); updateTransportUI(); };
  $('#btnAI').onclick = () => toast('AI 音高需要 DiffSinger 音高模型，网页版不执行推理');
  $('#btnDelNote').onclick = deleteSelectedNotes;

  // 顶栏：节拍器 / 循环 / 混音器 / 量化网格
  $('#btnMetro').onclick = () => {
    state.metro = !state.metro;
    updateTransportUI();
    if (state.metro) { if (state.playing) startMetronome(); toast('节拍器：开'); }
    else { stopMetronome(); toast('节拍器：关'); }
  };
  $('#btnLoop').onclick = () => {
    state.loop = !state.loop;
    updateTransportUI();
    toast(state.loop ? '循环播放：开' : '循环播放：关');
  };
  $('#btnMixer').onclick = openMixer;
  $('#btnQuant').onclick = openQuantize;

  // 底部走带栏（安卓版底部播放控制）
  $('#btnTbPlay').onclick = playFull;
  $('#btnTbStop').onclick = () => { stopPlay(); state.playTick = 0; drawTrack(); drawRoll(); drawPhoneme(); drawExp(); updateTransportUI(); };
  $('#btnTbRecord').onclick = toggleRecord;
  $('#btnTbUndo').onclick = doUndo;
  $('#btnTbRedo').onclick = doRedo;
  $('#btnTbSave').onclick = saveUstx;

  // 卷帘内浮动音符工具条
  const nb = $('#noteBar');
  if (nb) nb.onclick = e => {
    const b = e.target.closest('[data-nb]'); if (!b) return;
    const act = b.dataset.nb;
    const part = selPart();
    const sel = [...state.selected];
    const first = (state.activeNote && state.selected.has(state.activeNote)) ? state.activeNote : sel.sort((a, c) => a.position - c.position)[0];
    if (act === 'all') { selectAllNotes(); updateNoteBar(); return; }
    if (act === 'batch') { batchLyrics(); return; }
    if (!sel.length) { toast('请先选中音符'); return; }
    if (act === 'lyric') { if (first) editLyrics(first); }
    else if (act === 'copy') { copySelectedNotes(); }
    else if (act === 'cut') { cutSelectedNotes(); }
    else if (act === 'delete') { deleteSelectedNotes(); }
    else if (act === 'split') { splitSelectedNotes(); }
    else if (act === 'props') { if (first) openNoteProperties(first); }
  };

  $$('.mode-btn').forEach(b => b.onclick = () => {
    state.noteMode = b.dataset.mode;
    $$('.mode-btn').forEach(x => x.classList.toggle('active', x === b));
    const tip = {
      hand: '手势：拖动平移画布，双指缩放',
      multi: '多选：点击音符加入/移出选区，拖动可整体移动',
      note: '音符：点击空白放音符（默认 a），双击已有音符编辑歌词',
      pitch: '音高线：拖动音符上下调整音高曲线',
      anchor: '音高锚点：点击音符添加锚点，拖动可调整音高',
      vibrato: '颤音：点击音符调整颤音参数'
    }[b.dataset.mode];
    if (tip) toast(tip);
    drawRoll(); drawPhoneme(); updateNoteBar();
  });
  updateTransportUI();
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

  bindRoll(); bindKeys(); bindTrackCanvas(); bindTouchGestures(); bindPhonemeCanvas();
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAllNotes(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); copySelectedNotes(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteNotes(); }
  });
}

/* ---------------- 颤音编辑 ---------------- */
function openVibratoEditor(n) {
  const v0 = Object.assign({}, K.VIBRATO, n.vibrato || {});
  const row = (label, key, min, max, step, unit = '') => `
    <div class="field-label">${label}<span id="vib_${key}_val" style="float:right">${v0[key]}${unit}</span></div>
    <input class="input" type="range" id="vib_${key}" min="${min}" max="${max}" step="${step}" value="${v0[key]}" style="padding:0">`;
  openPopup({
    title: '颤音',
    body: `<div class="popup-list" style="margin-bottom:6px">
        <button class="menu-row" id="vibToggle">颤音开关<span class="chev" id="vibState">${(v0.depth > 0 && v0.length > 0) ? '开' : '关'}</span></button>
      </div>
      ${row('深度', 'depth', 0, 100, 1)}
      ${row('周期', 'period', 40, 300, 1, ' ms')}
      ${row('长度', 'length', 0, 100, 1, ' %')}
      ${row('淡入', 'in', 0, 100, 1, ' %')}
      ${row('淡出', 'out', 0, 100, 1, ' %')}`,
    buttons: [{ text: '取消', cls: 'ghost' }, {
      text: '确定', onClick: p => {
        const v = {};
        ['depth', 'period', 'length', 'in', 'out'].forEach(k => { v[k] = +$('#vib_' + k, p).value; });
        if (v.depth > 0 && v.length <= 0) v.length = 75;
        pushHistory();
        n.vibrato = Object.assign({}, K.VIBRATO, n.vibrato || {}, v);
        bumpRevision();
        toast('已更新颤音');
      }
    }],
    onOpen: p => {
      const toggle = $('#vibToggle', p);
      const stateEl = $('#vibState', p);
      let depthBefore = v0.depth;
      let lenBefore = v0.length;
      toggle.onclick = () => {
        const cur = +$('#vib_depth', p).value;
        const curLen = +$('#vib_length', p).value;
        const on = cur > 0 && curLen > 0;
        if (on) {
          depthBefore = cur; lenBefore = curLen;
          $('#vib_depth', p).value = 0; $('#vib_length', p).value = 0;
        } else {
          $('#vib_depth', p).value = depthBefore > 0 ? depthBefore : 25;
          $('#vib_length', p).value = lenBefore > 0 ? lenBefore : 75;
        }
        const nv = +$('#vib_depth', p).value;
        $('#vib_depth_val', p).textContent = nv;
        $('#vib_length_val', p).textContent = $('#vib_length', p).value + ' %';
        stateEl.textContent = (nv > 0 && +$('#vib_length', p).value > 0) ? '开' : '关';
      };
      ['depth', 'period', 'length', 'in', 'out'].forEach(k => {
        const inp = $('#vib_' + k, p);
        inp.oninput = () => { $('#vib_' + k + '_val', p).textContent = inp.value + (k === 'period' ? ' ms' : (k === 'depth' ? '' : ' %')); };
      });
    }
  });
}

/* ---------------- 选择 / 复制 / 粘贴 / 批量歌词 ---------------- */
function selectAllNotes() {
  const part = selPart();
  if (!part) return;
  state.selected = new Set(part.notes);
  drawRoll(); drawPhoneme();
  updateNoteBar();
  toast('已全选 ' + part.notes.length + ' 个音符');
}
function copySelectedNotes() {
  const part = selPart();
  if (!part || !state.selected.size) { toast('请先选中音符'); return; }
  state.clipboard = [...state.selected].sort((a, b) => a.position - b.position).map(n => JSON.parse(JSON.stringify({
    position: n.position, tone: n.tone, duration: n.duration, lyric: n.lyric,
    pitch: n.pitch, vibrato: n.vibrato, phonemeExpressions: n.phonemeExpressions || []
  })));
  toast('已复制 ' + state.clipboard.length + ' 个音符');
}
function pasteNotes() {
  const part = selPart();
  if (!part) return;
  const clip = state.clipboard;
  if (!clip || !clip.length) { toast('还没有复制过音符'); return; }
  pushHistory();
  const minPos = Math.min(...clip.map(n => n.position));
  const base = Math.max(0, snapTick(state.playTick - part.position)) - minPos;
  const created = clip.map(n => {
    const nn = K.makeNote(Math.max(0, base + n.position), n.duration, n.tone, n.lyric);
    nn.pitch = JSON.parse(JSON.stringify(n.pitch));
    nn.vibrato = Object.assign({}, nn.vibrato, n.vibrato || {});
    nn.phonemeExpressions = JSON.parse(JSON.stringify(n.phonemeExpressions || []));
    part.notes.push(nn);
    return nn;
  });
  part.notes.sort((a, b) => a.position - b.position);
  U.extendPart(part);
  state.selected = new Set(created);
  invalidatePhoneme(); bumpRevision(); renderEditor();
  toast('已粘贴 ' + created.length + ' 个音符');
}
function batchLyrics() {
  const part = selPart();
  if (!part) return;
  let targets = [...state.selected].sort((a, b) => a.position - b.position);
  if (!targets.length) targets = [...part.notes].sort((a, b) => a.position - b.position);
  if (!targets.length) { toast('当前分片还没有音符'); return; }
  const scope = state.selected.size ? '选中的 ' + targets.length + ' 个音符' : '当前分片的全部 ' + targets.length + ' 个音符';
  openPopup({
    title: '批量歌词',
    body: `<div class="field-label">歌词（空格或换行分隔，按时间顺序填入${scope}）</div>
      <textarea class="input" id="batchLyricsText" rows="4" style="height:92px;padding:8px;line-height:1.5;resize:vertical"></textarea>`,
    buttons: [{ text: '取消', cls: 'ghost' }, { text: '填入', onClick: p => {
      const words = $('#batchLyricsText', p).value.trim().split(/[\s,，、]+/).filter(Boolean);
      if (!words.length) { toast('请输入歌词'); return false; }
      pushHistory();
      words.slice(0, targets.length).forEach((w, i) => { targets[i].lyric = w; });
      U.extendPart(part);
      invalidatePhoneme(); bumpRevision(); renderEditor();
      toast('已填入 ' + Math.min(words.length, targets.length) + ' 个歌词');
    } }]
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
    openRecentFile(b.dataset.recentName);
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
  $('#btnAddSinger').onclick = () => {
    openPopup({
      title: '歌手安装向导',
      body: `<div class="popup-list">
        <label class="menu-row" style="cursor:pointer">从 zip 安装<input type="file" id="fileSingerZip" accept=".zip" hidden></label>
        <label class="menu-row" style="cursor:pointer">从文件夹安装<input type="file" id="fileSingerDir" webkitdirectory directory multiple hidden></label>
        <div style="padding:12px;font-size:12px;line-height:1.7;color:var(--text-dim)">
          UTAU 声库（character.txt + oto.ini + wav）可直接演唱；<br>
          DiffSinger / Vogen 可以导入管理，但浏览器里无法运行 ONNX 推理。<br>
          zip 安装后可选择文件编码（Shift-JIS / GB2312 等），日文、中文声库请选对编码。
        </div>
      </div>`,
      buttons: [{ text: '取消', cls: 'ghost' }]
    });
    setTimeout(() => {
      $('#fileSingerZip').onchange = e => { const f = e.target.files[0]; if (f) { $$('.popup-backdrop').forEach(b => b.remove()); openSingerWizard(f); } };
      $('#fileSingerDir').onchange = e => {
        if (!e.target.files.length) return;
        $$('.popup-backdrop').forEach(b => b.remove());
        if (e.target.files.length === 1 && !e.target.files[0].webkitRelativePath) {
          openPopup({ title: '无法读取文件夹', body: `<div class="popup-empty">当前浏览器不支持“从文件夹安装”，只拿到了 1 个文件。请把声库打包成 <b>.zip</b> 后用“从 zip 安装”。</div>`, buttons: [{ text: '好的' }] });
          return;
        }
        installSingerFiles(e.target, null, 'utf-8');
      };
    }, 50);
  };
}

/* 歌手安装向导：一个弹窗里同时选「压缩包编码」和「文本编码」，右侧实时预览 */
function openSingerWizard(file) {
  const ENC = K.ENCODINGS;
  let archiveEnc = 'utf-8';
  let textEnc = 'utf-8';
  const encButtons = (target) => ENC.map(e => `<button data-enc="${e.id}" data-target="${target}">${esc(e.label)}</button>`).join('');
  const body = `
    <div class="wizard-prompt">压缩包文件名编码　<span style="color:var(--text-dim)">（文件名乱码时改这里）</span></div>
    <div class="enc-row" id="encRow1">${encButtons('archive')}</div>
    <pre class="wiz-sample" id="sample1" style="max-height:16vh">正在读取…</pre>
    <div class="wizard-prompt" style="margin-top:10px">文本文件编码　<span style="color:var(--text-dim)">（character.txt / oto.ini 内容乱码时改这里）</span></div>
    <div class="enc-row" id="encRow2">${encButtons('text')}</div>
    <pre class="wiz-sample" id="sample2" style="max-height:26vh">正在读取…</pre>`;
  const { pop, close } = openPopup({
    title: '歌手安装向导',
    body,
    width: 'min(560px, 96vw)',
    buttons: [
      { text: '取消', cls: 'ghost' },
      { text: '下一步：确认', onClick: () => { close(); installSingerFiles(file, archiveEnc, textEnc); } }
    ]
  });
  const labelOf = id => (ENC.find(e => e.id === id) || {}).label || id;
  const paint = () => pop.querySelectorAll('[data-enc]').forEach(b => b.classList.toggle('active', b.dataset.enc === (b.dataset.target === 'archive' ? archiveEnc : textEnc)));
  const refresh = async () => {
    paint();
    $('#sample1', pop).textContent = '正在读取…';
    try {
      const r = await K.previewZip(file, archiveEnc, textEnc);
      $('#sample1', pop).textContent = r.names.length ? r.names.join('\n') : '（压缩包是空的，或不是有效的 zip 文件）';
      $('#sample2', pop).textContent = r.texts.length ? r.texts.join('\n') : '（压缩包里没有 character.txt / oto.ini）';
    } catch (e) { $('#sample1', pop).textContent = '读取失败：' + e.message; $('#sample2', pop).textContent = ''; }
  };
  pop.querySelectorAll('[data-enc]').forEach(b => {
    b.onclick = async () => {
      if (b.dataset.target === 'archive') { archiveEnc = b.dataset.enc; textEnc = archiveEnc; }
      else textEnc = b.dataset.enc;
      paint();
      await refresh();
    };
  });
  // 改「文件名编码」时，文本编码默认跟随（绝大多数日文声库两者都是 Shift-JIS），之后可再单独调整
  refresh();
}

/* 复制安装诊断信息：用于排查编码/文件识别问题（不含任何音频数据） */
async function copyImportDiagnostics(list) {
  const lines = [];
  lines.push('OpenUtau Mobile 网页版 安装诊断');
  lines.push('UA: ' + navigator.userAgent);
  for (const sg of list) {
    lines.push('--- ' + sg.id);
    lines.push('name: ' + sg.name);
    lines.push('type: ' + sg.type);
    lines.push('textEncoding: ' + (sg.textEncoding || ''));
    lines.push('root: ' + (sg.root || ''));
    lines.push('files: ' + sg.fileCount + '  size: ' + sg.size);
    lines.push('charPreview: ' + (sg.charPreview || ''));
    const otos = (await K.idb.get('meta', sg.id + ':otos')) || [];
    lines.push('otos: ' + otos.length + '  sample: ' + otos.slice(0, 6).map(o => o.alias).join(' | '));
  }
  const text = lines.join('\n');
  try { await navigator.clipboard.writeText(text); toast('诊断信息已复制'); }
  catch (e) { openPopup({ title: '诊断信息', body: `<pre class="wiz-sample" style="max-height:50vh">${esc(text)}</pre>`, buttons: [{ text: '关闭' }] }); }
}
async function installSingerFiles(input, archiveEnc, textEnc) {
  showBusy('正在解包声库', 0.1);
  let map = null;
  try {
    map = await K.collectFiles(input, archiveEnc);
    showBusy('正在读取 oto.ini', 0.5);
    const list = await K.importVoicebank(map, { textEncoding: textEnc });
    hideBusy();
    await refreshSingers();
    const utau = list.filter(s => s.type === 'UTAU');
    openPopup({
      title: '安装完成',
      body: `<div class="popup-list">${list.map(s => `<div class="menu-row" style="cursor:default">${esc(s.name)}<span class="chev">${esc(s.type)}</span></div>`).join('')}</div>
        ${utau.length ? '' : '<div class="popup-empty">这些声库已保存，但只有 UTAU 声库能在网页里演唱。</div>'}`,
      buttons: [{ text: '复制诊断信息', cls: 'ghost', onClick: () => copyImportDiagnostics(list) }, { text: '好的' }]
    });
    if (utau.length) {
      const tr = selTrack();
      if (tr && !tr.singer) { U.setSinger(tr, utau[0].id); invalidatePhoneme(); renderTrackHeads(); }
    }
  } catch (e) {
    hideBusy();
    const names = map ? [...map.keys()].filter(p => !(K.isJunkPath && K.isJunkPath(p))) : [];
    const sample = names.slice(0, 12).map(n => '· ' + n).join('\n');
    const isDirInput = !(input instanceof File);
    let detail = '';
    if (map) {
      detail = `<div class="popup-empty" style="margin-top:10px;font-size:12px;line-height:1.7;text-align:left;max-height:34vh;overflow:auto">共读取到 ${names.length} 个文件${names.length ? '，例如：<br><code style="white-space:pre-wrap;word-break:break-all">' + esc(sample) + (names.length > 12 ? '\n…' : '') + '</code>' : ''}</div>`;
      if (isDirInput) detail += `<div class="popup-empty" style="margin-top:8px;font-size:12px">手机浏览器可能不支持直接选择文件夹，请把声库压缩成 <b>.zip</b> 后再用“从 zip 安装”。</div>`;
    }
    openPopup({ title: '安装失败', body: `<div class="popup-empty">${esc(e.message)}</div>${detail}`, buttons: [{ text: '关闭' }] });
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
// 通过 client.html 入口打开时不注册离线缓存，保证每次都能拿到最新版本
/* 自动更新：每次打开静默检查一次线上版本，发现更新就原地替换（不需要清缓存） */
async function checkForUpdate(force) {
  try {
    const res = await fetch('./index.html?ping=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const etag = res.headers.get('ETag') || res.headers.get('Last-Modified') || '';
    if (!etag) return;
    const key = 'ou-web-etag';
    const last = localStorage.getItem(key);
    localStorage.setItem(key, etag);
    if (last && last !== etag) {
      // 先清掉任何残留缓存，再带时间戳加载最新版
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          for (const r of regs) await r.unregister();
        }
        if (window.caches) { const ks = await caches.keys(); for (const k of ks) if (k.startsWith('ou-web')) await caches.delete(k); }
      } catch (e) { }
      location.replace('./index.html?t=' + Date.now());
    } else if (force) {
      toast('已经是最新版本');
    }
  } catch (e) { if (force) toast('检查更新失败：' + e.message); }
}

/* 不再注册离线缓存：
   网页版依赖 USTX/声库这类本地数据（IndexedDB，不受影响），页面本身直接走浏览器 HTTP 缓存（max-age 600），
   超过 10 分钟或强制刷新即可拿到最新版，不需要清站点数据。
   旧版本留下的 service worker 会在下次加载时被下面的代码注销并清空缓存。 */
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && window.self === window.top) {
  window.addEventListener('load', async () => {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) await r.unregister();
      if (window.caches) { const ks = await caches.keys(); for (const k of ks) if (k.startsWith('ou-web')) await caches.delete(k); }
    } catch (e) { }
  });
}
