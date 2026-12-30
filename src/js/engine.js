/* =========================================================================
   模块 3：歌声合成引擎（浏览器端）
   — 按 oto.ini 语义拼接采样（offset / preutter / overlap / blank）
   — 变调：重采样推进（简单、稳定、音节短，音质可接受）
   — 元音长音：向"开头 30ms 之后"的稳定段折返，形成无爆音的自然循环
   — 音高：音符 pitch 曲线 + 颤音 + 滑音；表情：vel / dyn / bre / vol，轨道音量声像
   — 只渲染使用区间（含 60ms 上下文），节省内存
   自研引擎，不保证与 worldline 逐采样一致。
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  // 浏览器实际音频采样率（iOS/Safari 常见 48000）。全部渲染与播放用同一采样率，避免手机与电脑不一致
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
  const PREROLL = 0.06;      // 渲染前留 60ms 上下文（引擎内部时间）
  const XFADE_IN = 0.025, XFADE_OUT = 0.03;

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

  /* ---------------- 音高曲线 ---------------- */
  function pitchFunction(project, part, note, prevNote, axis) {
    const startTick = part.position + note.position;
    const startMs = axis.tickToMs(startTick);
    const endMs = axis.tickToMs(startTick + note.duration);
    const pts = note.pitch.data.slice().sort((a, b) => a.X - b.X);
    const vib = note.vibrato || {};
    const depth = (vib.depth || 0) / 100;
    const period = Math.max(5, vib.period || 175);
    const vibStart = endMs - (endMs - startMs) * ((vib.length || 0) / 100);
    const fadeIn = (vib.in || 0) / 100, fadeOut = (vib.out || 0) / 100;
    const totalMs = endMs - startMs;
    const portamentoMs = prevNote ? Math.min(95, totalMs / 2.5) : 0;
    const snapTarget = prevNote ? prevNote.tone - note.tone : 0;
    return function (tick) {
      const ms = axis.tickToMs(tick);
      const rel = ms - startMs;
      let y = 0;
      if (rel < pts[0].X) {
        const k = Math.min(1, Math.max(0, 1 - (pts[0].X - rel) / Math.max(1, portamentoMs)));
        y = pts[0].Y * 0.1 * (note.pitch.snapFirst ? 1 : k) + (note.pitch.snapFirst && prevNote ? snapTarget * (1 - k) : 0);
      } else if (rel >= pts[pts.length - 1].X) {
        y = pts[pts.length - 1].Y * 0.1;
      } else {
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1];
          if (rel >= a.X && rel < b.X) {
            const t = (rel - a.X) / Math.max(1e-6, b.X - a.X);
            let f;
            if (a.shape === 'io') f = 0.5 - 0.5 * Math.cos(Math.PI * t);
            else if (a.shape === 'i') f = 1 - Math.cos(t * Math.PI / 2);
            else if (a.shape === 'o') f = Math.sin(t * Math.PI / 2);
            else f = t;
            y = (a.Y + (b.Y - a.Y) * f) * 0.1;
            break;
          }
        }
      }
      if (vibStart < endMs && rel >= vibStart) {
        const p = (rel - vibStart) / Math.max(1, endMs - vibStart);
        const fi = fadeIn <= 0 ? 1 : Math.min(1, p / fadeIn);
        const fo = fadeOut <= 0 ? 1 : Math.min(1, (1 - p) / fadeOut);
        y += Math.sin(((rel - vibStart) / period) * Math.PI * 2) * depth * fi * fo;
      }
      return note.tone + y;
    };
  }
  K.pitchFunction = pitchFunction;

  /* ---------------- 采样基频估计 ----------------
     UTAU / worldline 的重采样器会以采样自身基频为基准变调；网页版旧实现把所有采样当 C4，
     遇到不是按 C4 录制的声库（例如重音テト这类日文声库）就会整体跑调、音色变形。
     这里对采样做一次自相关基频估计并缓存，作为该采样的原始音高。 */
  function estimateF0(sample, rate) {
    const n = sample.length;
    if (!n || n < rate / 300) return 0;
    // 找能量最高的 100ms 窗口（元音稳定段）
    const win = Math.min(n, Math.max(1024, Math.floor(rate * 0.1)));
    const hop = Math.max(1, Math.floor(win / 2));
    let bestStart = 0, bestE = -1;
    for (let s = 0; s + win <= n; s += hop) {
      let e = 0;
      for (let i = 0; i < win; i += 4) e += sample[s + i] * sample[s + i];
      if (e > bestE) { bestE = e; bestStart = s; }
    }
    if (bestE < 1e-8) return 0;
    const x = new Float32Array(win);
    let mean = 0;
    for (let i = 0; i < win; i++) { x[i] = sample[bestStart + i]; mean += x[i]; }
    mean /= win;
    let energy = 0;
    for (let i = 0; i < win; i++) { x[i] -= mean; energy += x[i] * x[i]; }
    if (energy < 1e-7) return 0;
    const minLag = Math.max(2, Math.floor(rate / 1100));
    const maxLag = Math.min(win - 8, Math.floor(rate / 55));
    if (maxLag <= minLag) return 0;
    const r = new Float32Array(maxLag + 1);
    let best = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0, d1 = 0, d2 = 0;
      for (let i = 0; i + lag < win; i += 2) {
        const a = x[i], b = x[i + lag];
        num += a * b; d1 += a * a; d2 += b * b;
      }
      const v = num / Math.sqrt(d1 * d2 + 1e-12);
      r[lag] = v;
      if (v > best) best = v;
    }
    if (best < 0.32) return 0;
    // 取第一个达到 0.86*best 的局部峰（基频周期，避免选到 2 倍周期）
    let pick = 0;
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      if (r[lag] >= best * 0.86 && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) { pick = lag; break; }
    }
    if (!pick) return 0;
    const y0 = r[pick - 1] || 0, y1 = r[pick], y2 = r[pick + 1] || 0;
    const den = 2 * (2 * y1 - y0 - y2);
    const delta = den ? (y2 - y0) / den : 0;
    const lagF = pick + Math.max(-0.5, Math.min(0.5, delta));
    const f = rate / lagF;
    if (!(f >= 50 && f <= 1300)) return 0;
    return f;
  }
  function srcFreqOf(sample, bank) {
    if (sample._ouF0 != null && sample._ouF0 > 0) return sample._ouF0;
    let f = 0;
    try { f = estimateF0(sample, sample._rate || 44100); } catch (e) { f = 0; }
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
  K.estimateF0 = estimateF0;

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

  /* ---------------- 单个字（音素序列）渲染到 opus ---------------- */
  async function renderNote(opts) {
    const { project, part, note, prevNote, axis, bank, sampleGetter, sr } = opts;
    const startTick = part.position + note.position;
    const endTick = startTick + note.duration;
    const startMs = axis.tickToMs(startTick);
    const endMs = axis.tickToMs(endTick);
    const pitchAt = pitchFunction(project, part, note, prevNote, axis);
    const expOf = (abbr) => {
      const e = (note.phonemeExpressions || []).find(x => x.abbr === abbr);
      const d = K.expDesc(project, abbr);
      return e ? e.value : (d ? d.defaultValue : 0);
    };
    const vel = expOf('vel'), dyn = expOf('dyn'), bre = expOf('bre'), vol = expOf('vol');
    const phonemes = pickPhonemes(note, opts);
    const gain = 0.85 * (vel / 100) * Math.pow(10, dyn * 0.006) * Math.pow(10, (vol - 100) * 0.0015) * (1 + bre / 260);
    const voices = [];
    for (let pi = 0; pi < phonemes.length; pi++) {
      const ph = phonemes[pi];
      const oto = bank.find(ph.symbol, note.tone);
      if (!oto) continue;
      const sample = await sampleGetter(oto.path || oto.wav);
      if (!sample || !sample.length) continue;
      const srcRate = sample._rate || sr;
      const lenMs = sample.length / srcRate * 1000;
      const offsetMs = Math.max(0, Math.min(Math.max(0, lenMs - 5), oto.offset || 0));
      const preMs = Math.abs(oto.preutter || 0);
      const consMs = Math.max(0, Math.min(oto.consonant || 0, Math.max(0, lenMs - offsetMs)));
      // cutoff：负值 = 从采样末尾往前裁；正值 = 绝对截止时间
      let cutMs = (oto.cutoff || 0) < 0 ? lenMs + oto.cutoff : ((oto.cutoff || 0) > 0 ? oto.cutoff : lenMs);
      cutMs = Math.max(offsetMs + 10, Math.min(lenMs, cutMs));
      const phStartMs = startMs + (endMs - startMs) * (ph.start || 0);
      const phEndMs = startMs + (endMs - startMs) * Math.min(1, (ph.start || 0) + (ph.len == null ? 1 : ph.len));
      // 音符起点 = 元音起点；采样从 offset 开始播放，因此采样起点比音符起点提前 preutter
      const outStartMs = phStartMs - preMs;
      const isLast = pi === phonemes.length - 1;
      // 最后一个音素让尾音延续到音符结束之后一点（自然衰减），非最后音素在交界处交给下一个音素
      const writeEndMs = isLast ? endMs + 28 : phEndMs + 12;
      // 循环区（固定区之后到 cutoff 之前）：元音才循环，辅音部分不拉伸
      let loopA = offsetMs + (consMs > 0 ? consMs : Math.min(18, Math.max(4, (cutMs - offsetMs) * 0.12)));
      let loopB = cutMs;
      if (loopB - loopA < 30) {
        loopA = offsetMs + Math.min(10, Math.max(2, (cutMs - offsetMs) * 0.1));
        loopB = cutMs;
      }
      const srcFreq = srcFreqOf(sample, bank);
      voices.push({
        sample, srcRate, srcFreq, offsetMs, preMs, consMs, cutMs, loopA, loopB,
        phStartTick: startTick, phEndTick: endTick, outStartMs, writeEndMs, isLast,
        gain: Math.max(0.0001, gain), fadeInMs: 3, fadeOutMs: isLast ? 16 : 7, pitchAt
      });
      if (opts.debug) {
        (window.__renderDebug = window.__renderDebug || []).push({
          symbol: ph.symbol, srcFreq: Math.round(srcFreq), offsetMs, preMs, consMs,
          loopA: Math.round(loopA), loopB: Math.round(cutMs), outStartMs, writeEndMs,
          noteStartMs: startMs, noteEndMs: endMs
        });
      }
    }
    return voices;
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

  /* ---------------- 分片渲染 ---------------- */
  async function renderPart(opts) {
    try { return await renderPartImpl(opts); } catch (e) { try { console.error('renderPart failed', e && (e.stack || e.message)); } catch (_) { } throw e; }
  }
  async function renderPartImpl(opts) {
    const { project, part, track, bank, sampleGetter, onProgress, sr = SR } = opts;
    const axis = K.timeAxis(project);
    const notes = part.notes;
    const partStartMs = axis.tickToMs(part.position);
    const partEndMs = axis.tickToMs(part.position + part.duration);
    // 音素化（带前后文）
    let prev = null;
    for (let i = 0; i < notes.length; i++) {
      const res = K.phonemize(notes[i].lyric, prev, i === 0, { bank: bank.aliases });
      notes[i]._phonemes = applyOverrides(notes[i], res.phonemes);
      notes[i]._phonemeError = notes[i]._phonemes.some(p => p.missing);
      if (res.vowel) prev = { vowel: res.vowel, syllable: res.syllable };
    }
    if (!notes.length) return { L: new Float32Array(0), R: new Float32Array(0), sr, length: 0, startMs: partStartMs, partStartMs, partEndMs };

    // 先算出所有音符的音素（voices）
    const allVoices = [];
    for (let si = 0; si < notes.length; si++) {
      const note = notes[si];
      const prevNote = si > 0 ? notes[si - 1] : null;
      if (note.lyric && note.lyric.startsWith('+') && prevNote) { onProgress && onProgress((si + 1) / notes.length * 0.4); continue; }
      const voices = await renderNote({ project, part, note, prevNote, axis, bank, sampleGetter, sr, notes, debug: opts.debug });
      for (const v of voices) allVoices.push(v);
      onProgress && onProgress((si + 1) / notes.length * 0.4);
      if (si % 4 === 3) await new Promise(r => setTimeout(r, 0));
    }

    // 输出区间：分片起点 ~ 分片结尾 + 尾巴（绝对时间）
    const t = Math.max(0, partStartMs / 1000);
    const endMs = partEndMs + 60;
    const totalSec = Math.max(0.01, endMs / 1000 - t);
    const N = Math.ceil(totalSec * sr);
    const L = new Float32Array(N), R = new Float32Array(N);

    for (let vi = 0; vi < allVoices.length; vi++) {
      const v = allVoices[vi];
      const a0 = Math.max(v.outStartMs, partStartMs);
      const a1 = Math.min(v.writeEndMs, partEndMs);
      if (a1 <= a0) continue;
      const idx0 = Math.max(0, Math.ceil((a0 / 1000 - t) * sr));
      const idx1 = Math.min(N, Math.ceil((a1 / 1000 - t) * sr));
      if (idx1 <= idx0) continue;
      const { sample, srcRate, srcFreq, offsetMs, loopA, loopB, pitchAt } = v;
      const loopLen = loopB - loopA;
      const xfMs = Math.min(12, loopLen * 0.25);
      const useLoop = loopLen > 25;
      const clampTick = tk => Math.max(v.phStartTick, Math.min(v.phEndTick, tk));
      // 起始源位置：若被分片起点裁掉了一段，则按当前音高把这段时间推进掉
      const midiStart = pitchAt(clampTick(axis.msToTick(a0)));
      const hzStart = 440 * Math.pow(2, (midiStart - 69) / 12);
      let posMs = offsetMs + Math.max(0, a0 - v.outStartMs) * (hzStart / srcFreq);
      if (useLoop && posMs >= loopB) posMs -= loopLen * Math.floor((posMs - loopB) / loopLen + 1);
      let hz = hzStart;
      for (let idx = idx0; idx < idx1; idx++) {
        const curMs = (t + idx / sr) * 1000;
        if (((idx - idx0) & 31) === 0) {
          hz = 440 * Math.pow(2, (pitchAt(clampTick(axis.msToTick(curMs))) - 69) / 12);
        }
        let val;
        if (useLoop) {
          if (posMs >= loopB) posMs -= loopLen * Math.floor((posMs - loopB) / loopLen + 1);
          if (posMs > loopB - xfMs) {
            // 循环接缝：把临近 loopB 的部分与 loopA 起头交叉淡化
            const tt = (posMs - (loopB - xfMs)) / xfMs;
            const av = readSpline(sample, (posMs / 1000) * srcRate);
            const bv = readSpline(sample, ((loopA + posMs - (loopB - xfMs)) / 1000) * srcRate);
            val = av * (1 - tt) + bv * tt;
          } else {
            val = readSpline(sample, (posMs / 1000) * srcRate);
          }
        } else {
          if (posMs >= loopB) break;
          val = readSpline(sample, (posMs / 1000) * srcRate);
        }
        // 包络：音素开头淡入、结尾淡出
        let env = 1;
        const relIn = curMs - v.outStartMs;
        if (relIn < v.fadeInMs) env *= Math.max(0, relIn / v.fadeInMs);
        const relOut = a1 - curMs;
        if (relOut < v.fadeOutMs) env *= Math.max(0, relOut / v.fadeOutMs);
        const outv = val * env * v.gain;
        L[idx] += outv; R[idx] += outv;
        posMs += (hz / srcFreq) * (1000 / sr);
      }
      if ((vi & 7) === 7) { await new Promise(r => setTimeout(r, 0)); onProgress && onProgress(0.4 + 0.6 * (vi + 1) / allVoices.length); }
    }
    onProgress && onProgress(1);
    return { L, R, sr, length: N, startMs: t * 1000, partStartMs, partEndMs };
  }
  K.renderPart = renderPart;
  K.__engineVer = 'v3-debug';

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
