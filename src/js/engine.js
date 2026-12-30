/* =========================================================================
   模块 3：歌声合成引擎（浏览器端，对齐 OpenUtau 经典管线语义）
   流程与 OpenUtau.Core 的 RenderPhrase / UPhoneme / Worldline.Resample /
   SharpWavtool 对齐：
     1. 音高曲线：5 tick 网格（flat → vibrato → pitch points → PITD 曲线）
     2. 每个音素：oto 语义（offset / consonant / preutter / cutoff）、
        vel 辅音速度拉伸、相邻音素 overlap / tailIntrude / tailOverlap、
        5 点音量包络（atk / dec / vol）
     3. 音素合成：辅音按 consonantSpeed、元音按 vowelSpeed 的时间映射，
        目标音高 = 音高曲线（绝对音高），采样基频 F0 由自相关估计得到，
        长音在元音段循环并交叉淡化；自动增益与原版 ResamplerAutoGain 一致
     4. 分片混音后应用 DYN 曲线
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  let SR = 44100;
  try {
    const C = g.AudioContext || g.webkitAudioContext;
    if (C) {
      const tmp = new C();
      if (tmp.sampleRate) SR = tmp.sampleRate;
      tmp.close && tmp.close();
    }
  } catch (e) { }
  K.SR = SR;

  /* ---------------- 解码 ---------------- */
  async function decodeToFloat(src, hintSR) {
    const rate = hintSR || SR;
    const ctx = new OfflineAudioContext(1, 1, rate);
    const ab = ArrayBuffer.isView(src) ? src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)
      : src instanceof ArrayBuffer ? src : await src.arrayBuffer();
    const audio = await ctx.decodeAudioData(ab.slice(0));
    const n = audio.length;
    const out = new Float32Array(n);
    if (audio.numberOfChannels > 1) {
      const a = audio.getChannelData(0), b = audio.getChannelData(1);
      for (let i = 0; i < n; i++) out[i] = (a[i] + b[i]) * 0.5;
    } else out.set(audio.getChannelData(0));
    out._rate = audio.sampleRate;
    return out;
  }
  K.decodeToFloat = decodeToFloat;

  /* ---------------- UTAU .frq（FREQ0003）解析 ----------------
     原版 WorldlineRenderer 对 UTAU 声库优先用 .frq 里的逐帧基频（SourceF0），
     这里同样解析它，作为采样基频的首选来源，避免噪声/辅音让 YIN 估偏。 */
  function parseFrq(buf) {
    try {
      const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      if (u8.length < 44) return null;
      let head = '';
      for (let i = 0; i < 8; i++) head += String.fromCharCode(u8[i]);
      if (head !== 'FREQ0003') return null;
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      const hopSize = dv.getInt32(8, true);
      const averageF0 = dv.getFloat64(12, true);
      const length = dv.getInt32(36, true);
      if (!(length > 0) || 40 + length * 16 > u8.length) return null;
      const f0 = new Float32Array(length), amp = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        f0[i] = dv.getFloat64(40 + i * 16, true);
        amp[i] = dv.getFloat64(48 + i * 16, true);
      }
      return { hopSize: hopSize > 0 ? hopSize : 256, averageF0, f0, amp, wavSampleRate: 44100 };
    } catch (e) { return null; }
  }
  K.parseFrq = parseFrq;

  /* 取 frq 在 [startMs, endMs] 区间内有声帧的中位数基频 */
  function frqFreqOf(sample, startMs, endMs) {
    const frq = sample && sample._frq;
    if (!frq || !frq.f0 || !frq.f0.length) return 0;
    const sr = frq.wavSampleRate || 44100, hop = frq.hopSize || 256;
    const i0 = Math.max(0, Math.floor(startMs * sr / 1000 / hop));
    const i1 = Math.min(frq.f0.length, Math.ceil(endMs * sr / 1000 / hop));
    const vals = [];
    for (let i = i0; i < i1; i++) {
      const f = frq.f0[i];
      if (f > 60 && f < 1500) vals.push(f);
    }
    if (vals.length < 2) {
      for (let i = 0; i < frq.f0.length; i++) {
        const f = frq.f0[i];
        if (f > 60 && f < 1500) vals.push(f);
      }
    }
    if (!vals.length) return frq.averageF0 > 60 && frq.averageF0 < 1500 ? frq.averageF0 : 0;
    vals.sort((a, b) => a - b);
    return vals[vals.length >> 1];
  }
  K.frqFreqOf = frqFreqOf;

  /* ---------------- 采样基频估计（YIN / CMND，多窗口取中位数） ---------------- */
  function yinF0(x, rate, minF, maxF) {
    const n = x.length;
    const minTau = Math.max(2, Math.floor(rate / (maxF || 1100)));
    const maxTau = Math.floor(rate / (minF || 55));
    if (n < maxTau * 2 || maxTau <= minTau) return 0;
    const win = n; // 用整个窗口计算差分函数
    const d = new Float32Array(maxTau + 1);
    for (let tau = minTau; tau <= maxTau; tau++) {
      let sum = 0;
      const lim = win - tau;
      for (let i = 0; i < lim; i += 2) {
        const diff = x[i] - x[i + tau];
        sum += diff * diff;
      }
      d[tau] = sum * 2 / lim;
    }
    // 累积均值归一化
    const dn = new Float32Array(maxTau + 1);
    let run = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      run += d[tau];
      dn[tau] = run > 0 ? d[tau] * tau / run : 1;
    }
    // 取第一个低于阈值且为局部极小的 tau
    // 取第一个低于阈值的局部极小（最小周期，避免掉到 2T/3T 的八度低）
    let tau = 0;
    for (let t = minTau + 1; t < maxTau; t++) {
      if (dn[t] < 0.12 && dn[t] <= dn[t - 1] && dn[t] <= dn[t + 1]) { tau = t; break; }
    }
    if (!tau) {
      for (let t = minTau + 1; t < maxTau; t++) {
        if (dn[t] < 0.25 && dn[t] <= dn[t - 1] && dn[t] <= dn[t + 1]) { tau = t; break; }
      }
    }
    let dval = tau ? dn[tau] : 1;
    if (!tau) {
      let best = 0.45, bi = 0;
      for (let t = minTau + 1; t < maxTau; t++) {
        if (dn[t] <= dn[t - 1] && dn[t] <= dn[t + 1] && dn[t] < best) { best = dn[t]; bi = t; }
      }
      if (!bi) return null;
      tau = bi; dval = best;
    }
    while (tau + 1 <= maxTau && dn[tau + 1] < dn[tau]) tau++;
    // 抛物线插值
    const y0 = dn[tau - 1], y1 = dn[tau], y2 = dn[tau + 1] != null ? dn[tau + 1] : y1;
    let delta = 0;
    const den = (y0 - 2 * y1 + y2);
    if (Math.abs(den) > 1e-12) delta = 0.5 * (y0 - y2) / den;
    delta = Math.max(-1, Math.min(1, delta));
    const lag = tau + delta;
    const f = rate / lag;
    if (!(f >= (minF || 55) && f <= (maxF || 1100))) return null;
    return { f, conf: Math.max(0, Math.min(1, 1 - dval)) };
  }

  function estimateF0(sample, rate) {
    rate = rate || sample._rate || 44100;
    const n = sample.length;
    if (!n || n < rate / 200) return 0;
    // 取若干能量最高的窗口（通常在元音段）做 YIN 估计，取中位数
    const winLen = Math.min(n, Math.max(1024, Math.round(rate * 0.06)));
    const hop = Math.max(1, Math.floor(winLen / 2));
    const cands = [];
    for (let s = 0; s + winLen <= n; s += hop) {
      let e = 0;
      for (let i = 0; i < winLen; i += 3) e += sample[s + i] * sample[s + i];
      cands.push({ s, e });
    }
    if (!cands.length) return 0;
    cands.sort((a, b) => b.e - a.e);
    const top = cands.slice(0, 4);
    const vals = [], confs = [];
    for (const c of top) {
      let e = 0;
      for (let i = 0; i < winLen; i += 3) e += sample[c.s + i] * sample[c.s + i];
      if (e < 1e-7) continue;
      const x = new Float32Array(winLen);
      let mean = 0;
      for (let i = 0; i < winLen; i++) { x[i] = sample[c.s + i]; mean += x[i]; }
      mean /= winLen;
      for (let i = 0; i < winLen; i++) x[i] -= mean;
      const r = yinF0(x, rate, 55, 1100);
      if (r && r.f > 0) { vals.push(r.f); confs.push(r.conf); }
    }
    if (!vals.length) { sample._f0conf = 0; return 0; }
    vals.sort((a, b) => a - b);
    confs.sort((a, b) => a - b);
    sample._f0conf = confs[confs.length >> 1];
    return vals[vals.length >> 1];
  }
  K.estimateF0 = estimateF0;

  function srcFreqOf(sample, bank) {
    if (sample._ouF0 && sample._ouF0 > 0) return sample._ouF0;
    let f = 0;
    try { f = estimateF0(sample, sample._rate || 44100); } catch (e) { f = 0; }
    if (!f) sample._f0conf = 0;
    if (!f && bank) {
      if (!bank._baseF0) {
        const vals = [];
        const seen = bank._f0seen || {};
        for (const k in seen) if (seen[k]) vals.push(seen[k]);
        if (vals.length) { vals.sort((a, b) => a - b); bank._baseF0 = vals[vals.length >> 1]; }
      }
      f = bank._baseF0 || 261.6256;
    }
    if (!f) f = 261.6256;
    sample._ouF0 = f;
    if (bank) {
      if (!bank._f0seen) bank._f0seen = {};
      bank._f0seen[sample.length + ':' + (sample._rate || 0) + ':' + (sample._ouF0 | 0)] = f;
    }
    return f;
  }

  function sampleMax(sample) {
    if (sample._wavMax != null) return sample._wavMax;
    let m = 0;
    for (let i = 0; i < sample.length; i += 2) { const v = sample[i] < 0 ? -sample[i] : sample[i]; if (v > m) m = v; }
    sample._wavMax = m || 1e-6;
    return sample._wavMax;
  }

  /* 4 点 Hermite 插值读取采样 */
  function readSpline(sample, sp) {
    const len = sample.length;
    if (sp <= 0) return sample[0] || 0;
    if (sp >= len - 1) return sample[len - 1] || 0;
    const i = sp | 0, f = sp - i;
    const p1 = sample[i], p2 = sample[i + 1];
    const p0 = i > 0 ? sample[i - 1] : p1;
    const p3 = i + 2 < len ? sample[i + 2] : p2;
    return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  }

  /* ---------------- 音高曲线（OpenUtau RenderPhrase 语义） ---------------- */
  const PITCH_STEP = 5; // tick

  function sinInOut(x0, x1, y0, y1, x) {
    if (x1 - x0 < 1e-3) return y1;
    return y0 + (y1 - y0) * (1 - Math.cos((x - x0) / (x1 - x0) * Math.PI)) / 2;
  }
  function interpolateShape(x0, x1, y0, y1, x, shape) {
    if (x1 - x0 < 1e-3) return y1;
    const t = (x - x0) / (x1 - x0);
    if (shape === 'i') return y0 + (y1 - y0) * (1 - Math.cos(t * Math.PI / 2));
    if (shape === 'o') return y0 + (y1 - y0) * Math.sin(t * Math.PI / 2);
    if (shape === 'l') return y0 + (y1 - y0) * t;
    return y0 + (y1 - y0) * (1 - Math.cos(t * Math.PI)) / 2; // io / sp
  }
  function cubicSplineSegment(pm1, p0, p1, p2) {
    // Catmull-Rom（与 OpenUtau CubicSplineSegment 一致），返回 y(x)
    const x_1 = pm1.X, y_1 = pm1.Y, x0 = p0.X, y0 = p0.Y, x1 = p1.X, y1 = p1.Y, x2 = p2.X, y2 = p2.Y;
    const m0 = (x1 - x_1) !== 0 ? (y1 - y_1) * (x1 - x0) / (x1 - x_1) : 0;
    const m1 = (x2 - x0) !== 0 ? (y2 - y0) * (x1 - x0) / (x2 - x0) : 0;
    const a = 2 * y0 - 2 * y1 + m0 + m1;
    const b = -3 * y0 + 3 * y1 - 2 * m0 - m1;
    const c = m0, d = y0;
    return function (x) {
      if (x <= x0) return y0;
      if (x >= x1) return y1;
      const t = (x - x0) / (x1 - x0);
      return ((a * t + b) * t + c) * t + d;
    };
  }

  /* 曲线采样（UCurve.Sample：相对 part 的 tick，线性，越界取 default） */
  function sampleCurveInt(curve, tickRel, def) {
    const xs = curve && curve.xs, ys = curve && curve.ys;
    if (!xs || !xs.length || !ys || ys.length !== xs.length) return def;
    if (tickRel <= xs[0]) return ys[0];
    const last = xs.length - 1;
    if (tickRel >= xs[last]) return ys[last];
    let lo = 0, hi = last;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= tickRel) lo = mid; else hi = mid;
    }
    const den = xs[hi] - xs[lo];
    if (den <= 0) return ys[hi];
    return Math.round(ys[lo] + (ys[hi] - ys[lo]) * (tickRel - xs[lo]) / den);
  }

  /*
   * 构建音高曲线（返回 5 tick 网格，单位：音分，绝对音高）
   * 顺序与原版 RenderPhrase 一致：
   *   flat(音符音高) → vibrato（覆盖）→ pitch points（叠加）→ PITD（叠加）
   */
  function buildPitchCurve(project, part, notes, axis, t0, t1) {
    const step = PITCH_STEP;
    const n = Math.max(2, Math.floor((t1 - t0) / step) + 2);
    const vals = new Float32Array(n);
    const absS = note => part.position + note.position;
    const absE = note => part.position + note.position + note.duration;

    // flat
    let index = 0;
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i], e = absE(note);
      while (t0 + index * step < e && index < n) { vals[index] = note.tone * 100; index++; }
    }
    index = Math.max(1, index);
    while (index < n) { vals[index] = vals[index - 1]; index++; }

    // vibrato（与 VibratoSource.Evaluate 完全一致；length 为 0 时不生效）
    for (let ni = 0; ni < notes.length; ni++) {
      const note = notes[ni];
      const vib = note.vibrato;
      if (!vib || !(vib.length > 0)) continue;
      const s = absS(note), e = absE(note);
      const durMs = Math.max(1e-6, axis.tickToMs(e) - axis.tickToMs(s));
      const depth = +vib.depth || 0;
      const period = Math.max(1e-6, +vib.period || 175);
      const len = Math.max(0, Math.min(100, +vib.length || 0));
      const fadeIn = Math.max(0, Math.min(100, +vib['in'] || 0));
      const fadeOut = Math.max(0, Math.min(100, +vib.out || 0));
      const shift = +vib.shift || 0;
      const drift = +vib.drift || 0;
      const nStart = 1 - len / 100;
      const nIn = len / 100 * fadeIn / 100;
      const nInPos = nStart + nIn;
      const nOut = len / 100 * fadeOut / 100;
      const nOutPos = 1 - nOut;
      const nPeriod = period / durMs;
      const sIdx = Math.max(0, Math.ceil((s - t0) / step));
      const eIdx = Math.min(n, Math.floor((e - t0) / step));
      for (let i = sIdx; i < eIdx; i++) {
        const nPos = (t0 + i * step - s) / Math.max(1, note.duration);
        const t = (nPos - nStart) / nPeriod + shift / 100;
        let y = Math.sin(2 * Math.PI * t) * depth + (depth / 100 * drift);
        if (nPos < nStart) y = 0;
        else if (nPos < nInPos) y *= (nIn > 1e-9 ? (nPos - nStart) / nIn : 1);
        else if (nPos > nOutPos) y *= (nOut > 1e-9 ? (1 - nPos) / nOut : 1);
        vals[i] = note.tone * 100 + y;
      }
    }

    // pitch points（与 RenderPhrase 的循环逐行对应）
    for (let ni = 0; ni < notes.length; ni++) {
      const note = notes[ni];
      const s = absS(note), e = absE(note);
      const prev = ni > 0 ? notes[ni - 1] : null;
      const prevEnd = prev ? absE(prev) : -1;
      const noteStartMs = axis.tickToMs(s);
      const rawPts = (note.pitch && note.pitch.data) || [];
      let pts = rawPts.map(p => ({
        X: axis.msToTick(noteStartMs + (p.X || 0)),
        Y: (p.Y || 0) * 10 + note.tone * 100,
        shape: p.shape || 'io',
        auto: false
      })).sort((a, b) => a.X - b.X);
      if (!pts.length) {
        pts = [
          { X: s, Y: note.tone * 100, shape: 'io', auto: true },
          { X: e, Y: note.tone * 100, shape: 'io', auto: true }
        ];
      }
      if (ni === 0 && pts[0].X > t0) {
        pts.unshift({ X: t0, Y: pts[0].Y, shape: 'io', auto: true });
      } else if (pts[0].X > s) {
        pts.unshift({ X: s, Y: pts[0].Y, shape: 'io', auto: true });
      }
      if (pts[pts.length - 1].X < e) {
        pts.push({ X: e, Y: pts[pts.length - 1].Y, shape: 'io', auto: true });
      }
      let idx = Math.max(0, Math.floor((pts[0].X - t0) / step));
      for (let i = 0; i < pts.length - 1; i++) {
        const pM1 = i === 0 ? pts[i] : pts[i - 1];
        const p0 = pts[i], p1 = pts[i + 1];
        const p2 = i >= pts.length - 2 ? pts[i + 1] : pts[i + 2];
        let x = t0 + idx * step;
        const useSpline = rawPts.length > 2 && p0.shape === 'sp' && !p1.auto;
        let spline = null;
        if (useSpline) spline = cubicSplineSegment(pM1, p0, p1, p2);
        while (x < p1.X && idx < n) {
          const pitch = spline ? spline(x) : interpolateShape(p0.X, p1.X, p0.Y, p1.Y, x, p0.shape);
          const base = (prev && x < prevEnd) ? prev.tone * 100 : note.tone * 100;
          vals[idx] += pitch - base;
          idx++;
          x += step;
        }
      }
    }

    // PITD 曲线（音符偏差曲线，单位音分）
    const pitchCurve = (part.curves || []).find(c => c.abbr === 'pitd');
    if (pitchCurve && pitchCurve.xs && pitchCurve.xs.length) {
      for (let i = 0; i < n; i++) {
        const rel = t0 + i * step - part.position;
        const v = sampleCurveInt(pitchCurve, rel, 0);
        if (v) vals[i] += v;
      }
    }

    return {
      t0, t1, step, vals,
      atTick(tick) {
        const pos = (tick - t0) / step;
        if (pos <= 0) return vals[0];
        if (pos >= n - 1) return vals[n - 1];
        const i = pos | 0, f = pos - i;
        return vals[i] + (vals[i + 1] - vals[i]) * f;
      }
    };
  }

  /* ---------------- 动态 DYN 曲线（5 tick 网格，线性幅度） ---------------- */
  function buildDynCurve(part, axis, t0, t1) {
    const curve = (part.curves || []).find(c => c.abbr === 'dyn');
    if (!curve || !curve.xs || !curve.xs.length) return null;
    const desc = { min: -240 };
    const n = Math.max(2, Math.floor((t1 - t0) / PITCH_STEP) + 2);
    const vals = new Float32Array(n);
    const toLin = v => v <= desc.min ? 0 : Math.pow(10, v * 0.1 / 20);
    let anyNonDefault = false;
    for (let i = 0; i < n; i++) {
      const rel = t0 + i * PITCH_STEP - part.position;
      const v = sampleCurveInt(curve, rel, 0);
      if (v) anyNonDefault = true;
      vals[i] = toLin(v);
    }
    if (!anyNonDefault) return null;
    return { t0, vals };
  }
  function dynAt(dyn, tick) {
    const pos = (tick - dyn.t0) / PITCH_STEP;
    const n = dyn.vals.length;
    if (pos <= 0) return dyn.vals[0];
    if (pos >= n - 1) return dyn.vals[n - 1];
    const i = pos | 0, f = pos - i;
    return dyn.vals[i] + (dyn.vals[i + 1] - dyn.vals[i]) * f;
  }

  /* ---------------- 表情/音素辅助 ---------------- */
  function noteExp(project, note, abbr, phIndex) {
    const exps = (note && note.phonemeExpressions) || [];
    for (let i = 0; i < exps.length; i++) {
      const x = exps[i];
      if (x.abbr === abbr && (x.index == null || x.index === phIndex)) return x.value;
    }
    const d = K.expDesc(project, abbr);
    return d ? d.defaultValue : 0;
  }

  /* 应用音符的音素别名覆盖（phonemeOverrides：按音素序号替换别名） */
  function applyOverrides(note, phs) {
    const ov = note && note.phonemeOverrides;
    if (!ov || !ov.length || !phs || !phs.length) return phs;
    return phs.map((px, i) => {
      const o = ov.find(x => x && x.index === i && x.phoneme != null && x.remapped !== false);
      if (!o) return px;
      const sym = String(o.phoneme || '').trim();
      if (!sym) return px;
      return Object.assign({}, px, { symbol: sym, missing: false });
    });
  }
  K.applyPhonemeOverrides = applyOverrides;

  /* 选择可用于当前音库的音素（缺失时按本音库重算，并从 VCV 回退到 CV） */
  function pickPhonemes(note, opts) {
    const { bank, notes } = opts;
    const cur = (note._phonemes || []).filter(px => px && px.symbol);
    if (cur.length && cur.every(px => bank.find(px.symbol, note.tone))) return cur;
    const idx = notes.indexOf(note);
    const pn = idx > 0 ? notes[idx - 1] : null;
    const prevCtx = pn ? { vowel: K.kanaVowel(pn.lyric), syllable: K.lyricSyllable(pn.lyric) } : null;
    const res = K.phonemize(note.lyric, prevCtx, idx === 0, { bank: bank.aliases });
    const usable = (res.phonemes || []).map(px => {
      if (bank.find(px.symbol, note.tone)) return px;
      const syl = K.normalizeAlias(px.symbol || '').slice(px.kind === 'vcv' ? 1 : 0);
      if (syl && bank.find(syl, note.tone)) return Object.assign({}, px, { symbol: syl, missing: false });
      return px;
    }).filter(px => bank.find(px.symbol, note.tone));
    if (!usable.length) return cur;
    const sum = usable.reduce((a, b) => a + b.len, 0) || 1;
    let acc = 0;
    const norm = usable.map(px => { const q = Object.assign({}, px, { start: acc, len: px.len / sum }); acc += px.len / sum; return q; });
    return applyOverrides(note, norm);
  }

  /* ---------------- 构建音素（时间、oto、包络） ---------------- */
  async function buildPhones(opts) {
    const { project, part, bank, sampleGetter, axis, notes } = opts;
    const phones = [];
    for (let ni = 0; ni < notes.length; ni++) {
      const note = notes[ni];
      const prevNote = ni > 0 ? notes[ni - 1] : null;
      if (note.lyric && String(note.lyric).startsWith('+') && prevNote) continue;
      const phs = pickPhonemes(note, { bank, notes });
      if (!phs || !phs.length) continue;
      const noteStartAbs = part.position + note.position;
      const noteEndAbs = noteStartAbs + note.duration;
      let accFrac = 0;
      for (let pi = 0; pi < phs.length; pi++) {
        const ph = phs[pi];
        const sFrac = ph.start != null ? Math.max(0, Math.min(1, ph.start)) : accFrac;
        const eFrac = ph.start != null
          ? Math.max(sFrac, Math.min(1, ph.start + (ph.len == null ? 1 : ph.len)))
          : Math.min(1, accFrac + (ph.len != null ? ph.len : 1 / Math.max(1, phs.length - pi)));
        accFrac = eFrac;
        let oto = bank.find(ph.symbol, note.tone);
        if (!oto) continue;
        let sample = null;
        try { sample = await sampleGetter(oto.path || oto.wav); } catch (e) { sample = null; }
        if (!sample || !sample.length) continue;
        const srcRate = sample._rate || SR;
        const lenMs = sample.length / srcRate * 1000;
        let posTick, endTick;
        if (pi === 0 && sFrac <= 0) posTick = noteStartAbs;
        else posTick = noteStartAbs + Math.round(note.duration * sFrac);
        if (pi === phs.length - 1) endTick = noteEndAbs;
        else endTick = noteStartAbs + Math.round(note.duration * eFrac);
        if (endTick <= posTick) endTick = Math.min(noteEndAbs, posTick + 1);
        const posMs = axis.tickToMs(posTick);
        const endMs = axis.tickToMs(endTick);
        const durMs = Math.max(1, endMs - posMs);

        const offsetMs = Math.max(0, Math.min(oto.offset || 0, Math.max(0, lenMs - 5)));
        // UTAU oto 语义（与原版 VoicebankErrorChecker / SharpWavtool 一致）：
        // cutoff > 0 是“末尾静音长度”（结束 = 采样总长 - cutoff）；
        // cutoff < 0 是“从 offset 起算的时长”（结束 = offset - cutoff）。
        const cutVal = oto.cutoff || 0;
        let cutMs = cutVal < 0 ? offsetMs - cutVal : lenMs - cutVal;
        cutMs = Math.max(offsetMs + 5, Math.min(lenMs, cutMs));
        let consMs = Math.max(0, Math.min(oto.consonant || 0, cutMs - offsetMs));
        const vel = noteExp(project, note, 'vel', pi);
        const vol = noteExp(project, note, 'vol', pi);
        const atk = noteExp(project, note, 'atk', pi);
        const dec = noteExp(project, note, 'dec', pi);
        const stretch = Math.pow(2, 1 - vel / 100);
        phones.push({
          note, noteIndex: ni, phIndex: pi, symbol: ph.symbol,
          posTick, endTick, posMs, endMs, durMs,
          oto, sample, srcRate, lenMs,
          offsetMs, cutMs, consMs,
          vel, vol, atk, dec, stretch,
          autoPreutter: (oto.preutter || 0) * stretch,
          autoOverlap: (oto.overlap || 0) * stretch,
          preutter: 0, overlap: 0,
          tailIntrude: 0, tailOverlap: 0,
          adjacent: false, overlapped: false, crossfade: true,
          envelope: null,
          outStartMs: 0, outEndMs: 0, outLenMs: 0,
          srcFreq: 0
        });
      }
    }
    // 按位置排序并串联
    phones.sort((a, b) => a.posTick - b.posTick);
    for (let i = 0; i < phones.length; i++) {
      phones[i].prev = i > 0 ? phones[i - 1] : null;
      phones[i].next = i < phones.length - 1 ? phones[i + 1] : null;
    }
    // 原版 UPhoneme.ValidateOverlap
    for (let i = 0; i < phones.length; i++) {
      const p = phones[i], prev = p.prev;
      p.adjacent = false; p.tailIntrude = 0; p.tailOverlap = 0; p.overlapped = false;
      let autoPre = p.autoPreutter, autoOv = p.autoOverlap;
      if (prev) {
        const gapMs = p.posMs - prev.endMs;
        const prevDur = prev.durMs;
        let maxPreutter = autoPre;
        if (gapMs <= 0) {
          p.adjacent = true;
          if (autoOv > 0) {
            if (autoPre - autoOv > prevDur * 0.5) {
              maxPreutter = prevDur * 0.5 / (autoPre - autoOv) * autoPre;
            }
          }
          maxPreutter = Math.min(maxPreutter, prevDur);
          if (prev.autoPreutter < 5) {
            maxPreutter = Math.min(maxPreutter, prevDur + prev.autoPreutter - 5);
          }
        } else if (gapMs < autoPre) {
          maxPreutter = gapMs;
        }
        if (autoPre > maxPreutter) {
          const ratio = autoPre > 0 ? maxPreutter / autoPre : 0;
          autoPre = Math.max(0, maxPreutter);
          autoOv *= ratio;
        }
        if (autoOv < 0) autoOv = Math.max(autoOv, Math.min(0, 35 - prevDur + autoPre));
      }
      p.autoPreutter = autoPre; p.autoOverlap = autoOv;
      p.preutter = Math.max(0, autoPre);
      p.overlap = autoOv;
      if (prev) {
        if (prev.durMs - p.preutter < 5) {
          const minOverlap = 5 - (prev.durMs - p.preutter);
          p.overlap = Math.max(p.overlap, minOverlap);
        }
        prev.tailIntrude = p.adjacent ? Math.max(p.preutter, p.preutter - p.overlap) : 0;
        prev.tailOverlap = p.adjacent ? Math.max(p.overlap, 0) : 0;
        p.overlapped = p.adjacent && p.overlap > 0;
      }
    }
    // 原版 UPhoneme.ValidateEnvelope（5 点包络，Y 归一化到 0..n）
    for (let i = 0; i < phones.length; i++) {
      const p = phones[i], next = p.next;
      const vol = p.vol, atk = p.atk, dec = p.dec;
      const fadeIn = (!p.crossfade || !p.overlapped) ? 5 : p.overlap;
      const fadeOut = (!next || !next.crossfade || !next.overlapped) ? 35 : p.tailOverlap;
      const p0x = -p.preutter;
      const p1x = Math.max(p0x + 5, p0x + fadeIn);
      const p2x = Math.max(0, p1x);
      const p4x = p.durMs - p.tailIntrude + p.tailOverlap;
      const p3x = Math.max(p2x, p4x - fadeOut);
      p.envelope = [
        { x: p0x, y: 0 },
        { x: p1x, y: atk * vol / 100 / 100 },
        { x: p2x, y: vol / 100 },
        { x: p3x, y: vol * (1 - dec / 100) / 100 },
        { x: p4x, y: 0 }
      ];
      p.outStartMs = p.posMs - p.preutter;
      p.outEndMs = p.posMs + p4x;
      p.outLenMs = Math.max(2, p.outEndMs - p.outStartMs);
      const frqF = frqFreqOf(p.sample, p.offsetMs + p.consMs, p.cutMs);
      p.frqF0 = frqF > 0;
      p.srcFreq = frqF > 0 ? frqF : srcFreqOf(p.sample, bank);
      p.wavMax = sampleMax(p.sample);
      p.consSpeed = 1 / Math.max(0.01, p.stretch);
      p.dstConsMs = Math.min(p.outLenMs, p.consMs / p.consSpeed);
      const srcVowelMs = Math.max(1, (p.cutMs - p.offsetMs) - p.consMs);
      p.srcVowelMs = srcVowelMs;
      const dstVowelMs = p.outLenMs - p.dstConsMs;
      p.vowelSpeed = dstVowelMs > 0.5 ? Math.max(0.01, Math.min(1, srcVowelMs / dstVowelMs)) : 1;
      // 循环区（元音段）
      p.loopStart = p.offsetMs + p.consMs;
      p.loopEnd = p.cutMs;
      p.loopLen = p.loopEnd - p.loopStart;
      p.xf = Math.min(15, Math.max(3, p.loopLen * 0.25));
    }
    return phones;
  }

  /* ---------------- 音量包络（原版 ResamplerItem.ApplyEnvelope） ---------------- */
  function applyEnvelope(samples, env, preutterMs, srOut) {
    const pts = env.map(p => ({ x: (p.x + preutterMs) * srOut / 1000, y: p.y }));
    let next = 0;
    for (let i = 0; i < samples.length; i++) {
      while (next < pts.length && i > pts[next].x) next++;
      let g;
      if (next === 0) g = pts[0].y;
      else if (next >= pts.length) g = pts[pts.length - 1].y;
      else {
        const p0 = pts[next - 1], p1 = pts[next];
        g = p0.x >= p1.x ? p0.y : p0.y + (p1.y - p0.y) * (i - p0.x) / (p1.x - p0.x);
      }
      samples[i] *= g;
    }
  }

  /* ---------------- 原版自动增益 ResamplerAutoGain ---------------- */
  function autoGainOf(outMax, wavMax, voicedRatio, peakComp) {
    const weight = 1 / (1 + Math.exp(5 - 10 * voicedRatio));
    const max = outMax * weight + wavMax * (1 - weight);
    if (max <= 1e-9) return 1;
    return Math.pow(0.5 / max, peakComp * 0.01);
  }


  /* ---------------- TD-PSOLA：元音段保共振峰变调 ----------------
     原版安卓默认用 Worldline（WORLD 声码器重合成），音高变化时共振峰（角色音色）
     保持不动；纯采样变速变调会把共振峰一起移走，听起来就不像原来的角色。
     这里对元音段做基音同步叠加：源波形按源周期切块，按目标基频的间距重新叠加，
     于是音高改变而频谱包络（共振峰）不变。辅音段仍是普通重采样（清辅音音高无关）。 */
  const PSOLA_RATIO_MIN = 0.45, PSOLA_RATIO_MAX = 2.6;

  function buildPsolaMarks(v) {
    const sample = v.sample, rate = v.srcRate, f0 = v.srcFreq;
    const key = Math.round(v.offsetMs + v.consMs) + ':' + Math.round(v.cutMs) + ':' + Math.round(f0 * 10);
    if (sample._psolaKey === key) return sample._psolaMarks || null;
    sample._psolaKey = key; sample._psolaMarks = null;
    if (!(f0 >= 60 && f0 <= 1000)) return null;
    const Ts = rate / f0;
    const start = Math.max(0, Math.round((v.offsetMs + v.consMs) / 1000 * rate));
    // 只需要覆盖本次要播放到的源位置（音符短时不必分析整段）
    const needMs = v.offsetMs + v.consMs + Math.min(v.srcVowelMs, Math.max(0, v.outLenMs - v.dstConsMs) * v.vowelSpeed) + 60;
    const end = Math.min(sample.length - 1, Math.round(Math.min(v.cutMs, needMs) / 1000 * rate));
    if (end - start < Ts * 2.5) return null;
    const half = Math.max(8, Math.round(Ts * 0.5));
    const lo = Math.max(1, Math.round(Ts * 0.82)), hi = Math.max(lo + 1, Math.round(Ts * 1.22));
    const marks = [start];
    let prev = start, corrSum = 0, corrN = 0;
    const maxMarks = 4000;
    for (let k = 0; k < maxMarks; k++) {
      const baseStart = Math.max(0, prev - half);
      if (baseStart + hi + half * 2 >= sample.length) break;
      let best = -2, bestLag = Math.round(Ts);
      for (let lag = lo; lag <= hi; lag += 2) {
        let num = 0, e1 = 0, e2 = 0;
        for (let j = 0; j < half * 2; j += 2) {
          const a = sample[baseStart + j];
          const b = sample[baseStart + j + lag] || 0;
          num += a * b; e1 += a * a; e2 += b * b;
        }
        const c = num / Math.sqrt(e1 * e2 + 1e-12);
        if (c > best) { best = c; bestLag = lag; }
      }
      // 细化到 1 采样（在粗搜索结果 ±2 内找最大值）
      if (best > 0.3) {
        let fine = best, fineLag = bestLag;
        for (let lag = bestLag - 1; lag <= bestLag + 1; lag += 2) {
          if (lag === bestLag || lag < lo || lag > hi + 4) continue;
          let num = 0, e1 = 0, e2 = 0;
          for (let j = 0; j < half * 2; j += 2) {
            const a = sample[baseStart + j];
            const b = sample[baseStart + j + lag] || 0;
            num += a * b; e1 += a * a; e2 += b * b;
          }
          const c = num / Math.sqrt(e1 * e2 + 1e-12);
          if (c > fine) { fine = c; fineLag = lag; }
        }
        best = fine; bestLag = fineLag;
      }
      if (best >= 0.35) { corrSum += best; corrN++; }
      else bestLag = Math.round(Ts);   // 噪声段按名义周期继续
      const next = prev + bestLag;
      if (next > end + Ts * 0.5) break;
      marks.push(next);
      prev = next;
    }
    if (marks.length < 5 || corrN < 4 || corrSum / corrN < 0.5) return null;
    sample._psolaMarks = Float32Array.from(marks);
    return sample._psolaMarks;
  }

  function synthVowelPsola(v, srOut, pitchCurve, axis, N) {
    if (K.usePsola === false) return null;
    if (!(v.sample && (v.sample._f0conf >= 0.42 || v.frqF0))) return null;
    if (!(v.srcFreq >= 60 && v.srcFreq <= 1000)) return null;
    const marks = buildPsolaMarks(v);
    if (!marks || marks.length < 3) return null;
    const dtMs = 1000 / srOut;
    const vStart = Math.max(0, Math.floor((v.dstConsMs - 8) / dtMs));
    if ((N - vStart) * dtMs < 35) return null;
    // 音高比在可接受范围内才用 PSOLA
    for (let q = 0; q <= 3; q++) {
      const i = Math.min(N - 1, Math.round(vStart + (N - 1 - vStart) * q / 3));
      const cents = pitchCurve.atTick(axis.msToTick(v.outStartMs + i * dtMs));
      const ratio = (440 * Math.pow(2, (cents / 100 - 69) / 12)) / v.srcFreq;
      if (!(ratio >= PSOLA_RATIO_MIN && ratio <= PSOLA_RATIO_MAX)) return null;
    }
    const out = new Float32Array(N);
    const wsum = new Float32Array(N);
    const sample = v.sample;
    const ratio = v.srcRate / srOut;            // 输出 1 采样 = 源 ratio 采样
    const TsMs = 1000 / v.srcFreq;              // 源周期（ms）
    const halfOut = Math.max(2, Math.round(srOut / v.srcFreq)); // 半窗 = 1 个源周期
    const srcVowelMs = v.srcVowelMs;
    let outPos = vStart;
    let guard = 0;
    while (outPos < N && guard++ < 30000) {
      const c = Math.round(outPos);
      const tMs = c * dtMs;
      const cents = pitchCurve.atTick(axis.msToTick(v.outStartMs + tMs));
      const hz = 440 * Math.pow(2, (cents / 100 - 69) / 12);
      let sLocal = (tMs - v.dstConsMs) * v.vowelSpeed;
      if (sLocal < 0) sLocal = 0;
      if (sLocal > srcVowelMs) sLocal = srcVowelMs;
      let kf = sLocal / TsMs;
      if (kf < 0) kf = 0;
      // 长音：在源元音段内循环使用标记（否则会一直停在最后一个标记上，音色变呆）
      if (kf >= marks.length - 1) kf = ((kf - 1) % Math.max(1, marks.length - 2)) + 1;
      let k = Math.round(kf);
      if (k < 0) k = 0;
      if (k >= marks.length) k = marks.length - 1;
      const m = marks[k];
      for (let j = -halfOut; j <= halfOut; j++) {
        const idx = c + j;
        if (idx < 0 || idx >= N) continue;
        const srcIdx = m + j * ratio;
        if (srcIdx <= 0 || srcIdx >= sample.length - 1) continue;
        const w = 0.5 + 0.5 * Math.cos(Math.PI * j / halfOut);
        out[idx] += readSpline(sample, srcIdx) * w;
        wsum[idx] += w;
      }
      outPos += Math.max(2, srOut / hz);        // 输出标记间距 = 目标周期
    }
    for (let i = 0; i < N; i++) {
      if (wsum[i] > 1e-3) out[i] /= Math.max(wsum[i], 0.5);
    }
    return out;
  }

  /* ---------------- 单音素合成（采样重采样 + 时间映射 + 循环） ---------------- */
  function synthPhone(v, srOut, pitchCurve, axis) {
    const N = Math.max(1, Math.round(v.outLenMs * srOut / 1000));
    const out = new Float32Array(N);
    const sample = v.sample, srcRate = v.srcRate, srcFreq = v.srcFreq || 261.6256;
    if (!sample || !sample.length || !srcFreq) return out;
    const dtMs = 1000 / srOut;
    const consEndIdx = Math.max(0, Math.min(N, Math.floor(v.dstConsMs / dtMs)));
    const useLoop = v.loopLen > 25;
    const loopStart = v.loopStart, loopEnd = v.loopEnd, loopLen = v.loopLen, xf = v.xf;
    const srcEnd = v.cutMs;
    let srcMs = v.offsetMs;
    let hz = 440 * Math.pow(2, (pitchCurve.atTick(axis.msToTick(v.outStartMs)) / 100 - 69) / 12);
    const invSrc = srcRate / 1000;
    for (let i = 0; i < N; i++) {
      if ((i & 31) === 0) {
        const ms = v.outStartMs + i * dtMs;
        const cents = pitchCurve.atTick(axis.msToTick(ms));
        hz = 440 * Math.pow(2, (cents / 100 - 69) / 12);
      }
      let val;
      if (i >= consEndIdx && useLoop) {
        if (srcMs >= loopEnd) srcMs -= loopLen * Math.floor((srcMs - loopEnd) / loopLen + 1);
        if (srcMs < loopStart) srcMs = loopStart;
        if (srcMs > loopEnd - xf) {
          const tt = (srcMs - (loopEnd - xf)) / xf;
          const av = readSpline(sample, srcMs * invSrc);
          const bv = readSpline(sample, (loopStart + (srcMs - (loopEnd - xf))) * invSrc);
          val = av * (1 - tt) + bv * tt;
        } else {
          val = readSpline(sample, srcMs * invSrc);
        }
      } else {
        if (srcMs >= srcEnd) srcMs = srcEnd - 0.01;
        val = readSpline(sample, srcMs * invSrc);
      }
      out[i] = val;
      // 采样重采样：音高由读取速率决定；时长由循环/截断决定（不改变读取速率，否则会跑调）
      const speed = i < consEndIdx ? v.consSpeed : 1;
      srcMs += dtMs * speed * (hz / srcFreq);
      if (srcMs < 0) srcMs = 0;
    }
    // 元音段：TD-PSOLA 保共振峰重合成（与辅音段在 8ms 内交叉淡化）
    if (v.outLenMs - v.dstConsMs > 35) {
      let ps = null;
      try { ps = synthVowelPsola(v, srOut, pitchCurve, axis, N); } catch (e) { ps = null; }
      if (ps) {
        const xf = Math.max(1, Math.round(8 * srOut / 1000));
        const cEnd = Math.round(v.dstConsMs * srOut / 1000);
        const a0 = Math.max(0, cEnd - xf), a1 = Math.min(N, cEnd + xf);
        for (let i = a0; i < a1; i++) {
          const t = (i - a0) / Math.max(1, a1 - a0);
          out[i] = out[i] * (1 - t) + ps[i] * t;
        }
        for (let i = a1; i < N; i++) out[i] = ps[i];
      }
    }
    // 自动增益（原版 ResamplerAutoGain，P 默认 86）
    let outMax = 0;
    for (let i = 0; i < N; i += 2) { const a = out[i] < 0 ? -out[i] : out[i]; if (a > outMax) outMax = a; }
    const voicedRatio = Math.max(0.05, Math.min(0.98, v.srcVowelMs / Math.max(1, v.cutMs - v.offsetMs)));
    const g = autoGainOf(outMax, v.wavMax, voicedRatio, 86);
    if (g !== 1) for (let i = 0; i < N; i++) out[i] *= g;
    // 包络（含 vol / atk / dec）
    applyEnvelope(out, v.envelope, v.preutter, srOut);
    return out;
  }

  /* ---------------- 分片渲染 ---------------- */
  async function renderPart(opts) {
    try { return await renderPartImpl(opts); } catch (e) { try { console.error('renderPart failed', e && (e.stack || e.message)); } catch (_) { } throw e; }
  }
  async function renderPartImpl(opts) {
    const { project, part, track, bank, sampleGetter, onProgress, sr = SR } = opts;
    const axis = K.timeAxis(project);
    const notes = (part.notes || []).slice().sort((a, b) => a.position - b.position);
    const partStartMs = axis.tickToMs(part.position);
    const partEndMs = axis.tickToMs(part.position + part.duration);

    // 1) 音素化（带前后文 + 别名覆盖）
    let prev = null;
    for (let i = 0; i < notes.length; i++) {
      const res = K.phonemize(notes[i].lyric, prev, i === 0, { bank: bank.aliases });
      notes[i]._phonemes = applyOverrides(notes[i], res.phonemes);
      notes[i]._phonemeError = notes[i]._phonemes.some(p => p.missing);
      if (res.vowel) prev = { vowel: res.vowel, syllable: res.syllable };
    }
    if (!notes.length) return { L: new Float32Array(0), R: new Float32Array(0), sr, length: 0, startMs: partStartMs, partStartMs, partEndMs };
    onProgress && onProgress(0.05);

    // 2) 音高曲线 / 动态曲线
    const firstAbs = part.position + notes[0].position;
    const lastAbs = part.position + notes[notes.length - 1].position + notes[notes.length - 1].duration;
    const leadTick = Math.max(0, Math.round(axis.msToTick(axis.tickToMs(firstAbs) - 400) - 0));
    const pitchStartTick = Math.min(firstAbs, Math.max(0, leadTick));
    const pitchEndTick = Math.round(axis.msToTick(axis.tickToMs(lastAbs) + 400));
    const pitchCurve = buildPitchCurve(project, part, notes, axis, pitchStartTick, pitchEndTick);
    const dynCurve = buildDynCurve(part, axis, pitchStartTick, pitchEndTick);

    // 3) 构建音素
    const phones = await buildPhones({ project, part, bank, sampleGetter, axis, notes });
    onProgress && onProgress(0.2);
    if (!phones.length) return { L: new Float32Array(0), R: new Float32Array(0), sr, length: 0, startMs: partStartMs, partStartMs, partEndMs };

    // 4) 每个音素合成
    let minMs = Infinity, maxMs = -Infinity;
    for (const v of phones) { if (v.outStartMs < minMs) minMs = v.outStartMs; if (v.outEndMs > maxMs) maxMs = v.outEndMs; }
    const t0 = Math.max(0, minMs - 5);
    const t1 = Math.max(partEndMs, maxMs) + 30;
    const N = Math.max(1, Math.ceil((t1 - t0) / 1000 * sr));
    const L = new Float32Array(N), R = new Float32Array(N);

    for (let i = 0; i < phones.length; i++) {
      const v = phones[i];
      const buf = synthPhone(v, sr, pitchCurve, axis);
      const off = Math.round((v.outStartMs - t0) / 1000 * sr);
      const n = Math.min(buf.length, N - off);
      for (let j = 0; j < n; j++) if (off + j >= 0) L[off + j] += buf[j];
      if (((i + 1) % 4) === 0) {
        await new Promise(r => setTimeout(r, 0));
        onProgress && onProgress(0.2 + 0.7 * (i + 1) / phones.length);
      }
      if (opts.debug) {
        (window.__renderDebug = window.__renderDebug || []).push({
          symbol: v.symbol, srcFreq: Math.round(v.srcFreq), frq: !!v.frqF0, offsetMs: Math.round(v.offsetMs), cutMs: Math.round(v.cutMs),
          preutter: Math.round(v.preutter), overlap: Math.round(v.overlap),
          tailIntrude: Math.round(v.tailIntrude), tailOverlap: Math.round(v.tailOverlap),
          dstConsMs: Math.round(v.dstConsMs), vowelSpeed: +v.vowelSpeed.toFixed(3),
          outStartMs: Math.round(v.outStartMs), outEndMs: Math.round(v.outEndMs),
          env: v.envelope.map(e => [Math.round(e.x), +e.y.toFixed(3)])
        });
      }
    }
    for (let j = 0; j < N; j++) R[j] = L[j];

    // 5) DYN 曲线
    if (dynCurve) {
      for (let j = 0; j < N; j++) {
        const ms = t0 + j * 1000 / sr;
        const g = dynAt(dynCurve, axis.msToTick(ms));
        L[j] *= g; R[j] *= g;
      }
    }
    onProgress && onProgress(1);
    return { L, R, sr, length: N, startMs: t0, partStartMs, partEndMs };
  }
  K.renderPart = renderPart;
  K.buildPitchCurve = buildPitchCurve;
  K.__engineVer = 'v4-openutau';

  function dbToLinear(db) { return Math.pow(10, db / 20); }
  K.dbToLinear = dbToLinear;

  /* ---------------- 混音：把分片结果放进工程时间线 ---------------- */
  function mixdown(parts, totalSec, sr, soloActive) {
    const len = Math.max(1, Math.ceil(totalSec * sr));
    const ctx = new OfflineAudioContext(2, len, sr);
    const buf = ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (const { data, volume, pan, muted, solo } of parts) {
      if (!data || muted || (soloActive && !solo)) continue;
      const g = dbToLinear(volume || 0);
      const p = Math.max(-1, Math.min(1, (pan || 0) / 100));
      const gl = g * Math.cos((p + 1) * Math.PI / 4) * Math.SQRT2;
      const gr = g * Math.sin((p + 1) * Math.PI / 4) * Math.SQRT2;
      const off = Math.round((data.startMs / 1000) * sr);
      for (let i = 0; i < data.L.length; i++) {
        const j = off + i;
        if (j < 0 || j >= len) continue;
        L[j] += data.L[i] * gl; R[j] += data.R[i] * gr;
      }
    }
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const k = peak > 0.98 ? 0.98 / peak : 1;
    for (let i = 0; i < len; i++) { L[i] *= k; R[i] *= k; }
    return buf;
  }
  K.mixdown = mixdown;

  /* ---------------- WAV 编码 ---------------- */
  function encodeWav(audioBuffer, bitDepth = 16) {
    const ch = audioBuffer.numberOfChannels, sr = audioBuffer.sampleRate, n = audioBuffer.length;
    const bytes = bitDepth / 8, blockAlign = ch * bytes, dataSize = n * blockAlign;
    const out = new ArrayBuffer(44 + dataSize), v = new DataView(out);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, bitDepth === 32 ? 3 : 1, true);
    v.setUint16(22, ch, true); v.setUint32(24, sr, true);
    v.setUint32(28, sr * blockAlign, true); v.setUint16(32, blockAlign, true); v.setUint16(34, bitDepth, true);
    w(36, 'data'); v.setUint32(40, dataSize, true);
    const chans = [];
    for (let c = 0; c < ch; c++) chans.push(audioBuffer.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      if (bitDepth === 16) { v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
      else if (bitDepth === 24) { const x = Math.round(s * 0x7fffff); v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); o += 3; }
      else { v.setFloat32(o, s, true); o += 4; }
    }
    return new Blob([out], { type: 'audio/wav' });
  }
  K.encodeWav = encodeWav;
})(typeof window !== 'undefined' ? window : globalThis);
