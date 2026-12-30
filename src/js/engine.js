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

  /* ---------------- 单个字（音素序列）渲染到 opus ---------------- */
  async function renderNote(opts) {
    const { project, part, note, prevNote, axis, bank, sampleGetter, sr } = opts;
    const partStartSec = axis.tickToMs(part.position) / 1000;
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
    const voices = [];
    for (const ph of phonemes) {
      const phStartTick = startTick + note.duration * ph.start;
      const phEndTick = startTick + note.duration * (ph.start + ph.len);
      const phStartMs = axis.tickToMs(phStartTick);
      const phEndMs = axis.tickToMs(phEndTick);
      const oto = bank.find(ph.symbol, note.tone);
      if (!oto) continue;
      const sample = await sampleGetter(oto.path || oto.wav);
      if (!sample) continue;
      const srcRate = sample._rate || sr;
      const srcTone = oto.tone != null ? oto.tone : 60;
      const srcFreq = 440 * Math.pow(2, (srcTone - 69) / 12);
      const offsetMs = Math.max(0, oto.offset || 0);
      const preMs = Math.abs(oto.preutter || 0);
      const overMs = Math.max(0, oto.overlap || 0);
      const blankMs = oto.cutoff < 0 ? Math.max(0, -oto.cutoff - preMs) : 0;
      const usableMs = Math.max(5, sample.length / srcRate * 1000 - offsetMs - blankMs);
      const targetMs = Math.max(10, phEndMs - phStartMs + preMs + overMs);
      const stretch = Math.min(8, Math.max(0.2, targetMs / usableMs));
      // 输出位置（略提前一点，保证与前一个音素交叠平滑）
      // outStart 需要是「分片内绝对时间」：音符起点 − 预叠加 − 一点余量
      const outStart = phStartMs / 1000 - partStartSec - preMs / 1000 - 0.004;
      // 输出长度：覆盖到音符结束（长音靠循环延长），最长 12 秒
      const outLen = Math.max(targetMs, endMs - phStartMs + 40) / 1000;
      const fadeIn = ph.start <= 0.0001 ? 0.006 : 0.004;
      const fadeOut = 0.006;
      if (opts.debug) (window.__renderDebug = window.__renderDebug || []).push({ symbol: ph.symbol, startMs, endMs, phStartMs, phEndMs, preMs, overMs, offsetMs, outStart: (phStartMs - axis.tickToMs(part.position)) / 1000 - preMs / 1000 - 0.004, srcTone, stretch, sampleLen: sample.length });
      const gain = 0.85 * (vel / 100) * Math.pow(10, dyn * 0.006) * Math.pow(10, (vol - 100) * 0.0015) * (1 + bre / 260);
      // 可发声区间（音频时间，与渲染起点无关）：音符窗口 [startMs, endMs] 与该音素输出区间取交集
      // 该音素的发声窗口（毫秒，分片内时间）：从预叠加点开始，到音素结束或音符结束
      const scopeStart = phStartMs - preMs - 4;
      const scopeEndRaw = Math.min(phEndMs, endMs) + 25;
      const scopeEnd = scopeEndRaw;
      // 循环：从采样 35% 处折返到"开头 25ms 之后"的稳定段
      const srcLenMs = sample.length / srcRate * 1000;
      const usableLen = Math.max(60, srcLenMs - offsetMs - blankMs);
      // 循环段必须在采样可用范围内：从预叠加后稳定段开始，到可用末尾之前结束
      const availEndMs = Math.max(20, sample.length / srcRate * 1000 - blankMs);
      const stableStartMs = Math.min(availEndMs - 20, offsetMs + Math.max(20, preMs * 0.5));
      const loopSpan = Math.max(30, availEndMs - stableStartMs - 10);
      voices.push({
        oto, sample, srcRate, srcFreq, offsetMs, blankMs, usableMs, phStartTick, phEndTick,
        outStart, outLen, fadeIn, fadeOut, gain, stretch, pitchAt,
        _srcTone: srcTone, phTone: note.tone,
        scopeStart, scopeEnd, scopeEndRaw, loopStartMs: stableStartMs, loopEndMs: stableStartMs + loopSpan
      });
    }
    return voices;
  }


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
    return usable.map(px => { const q = Object.assign({}, px, { start: acc, len: px.len / sum }); acc += px.len / sum; return q; });
  }

  /* ---------------- 分片渲染 ---------------- */
  async function renderPart(opts) {
    try { return await renderPartImpl(opts); } catch (e) { try { console.error('renderPart failed', e && (e.stack || e.message)); } catch (_) { } throw e; }
  }
  async function renderPartImpl(opts) {
    const { project, part, track, bank, sampleGetter, onProgress, sr = SR } = opts;
    const axis = K.timeAxis(project);
    const notes = part.notes;
    const partStartSec = axis.tickToMs(part.position) / 1000;        // 分片起点（秒）
    const partEndSec = partStartSec + (axis.tickToMs(part.position + part.duration) - axis.tickToMs(part.position)) / 1000;
    // 音素化（带前后文）
    let prev = null;
    for (let i = 0; i < notes.length; i++) {
      const res = K.phonemize(notes[i].lyric, prev, i === 0, { bank: bank.aliases });
      notes[i]._phonemes = res.phonemes;
      notes[i]._phonemeError = res.phonemes.some(p => p.missing);
      if (res.vowel) prev = { vowel: res.vowel, syllable: res.syllable };
    }
    // 预算每个音符渲染时间窗
    const windows = [];
    let t = Infinity, tEnd = -Infinity;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const s = axis.tickToMs(part.position + n.position) / 1000;
      const e = axis.tickToMs(part.position + n.position + n.duration) / 1000;
      t = Math.min(t, s); tEnd = Math.max(tEnd, e);
    }
    if (!isFinite(t)) return { L: new Float32Array(0), R: new Float32Array(0), sr, startSec: 0, length: 0, partStartMs: axis.tickToMs(part.position) };
    t = Math.max(0, t - PREROLL);
    // 输出总长度 = 结尾 + 尾巴（最后一个音素可能超出音符一点点）
    const tail = 0.15;
    const totalSec = tEnd - t + tail;
    const N = Math.ceil(totalSec * sr);
    const L = new Float32Array(N), R = new Float32Array(N);

    for (let si = 0; si < notes.length; si++) {
      const note = notes[si];
      const prevNote = si > 0 ? notes[si - 1] : null;
      if (note.lyric && note.lyric.startsWith('+') && prevNote) { onProgress && onProgress((si + 1) / notes.length); continue; }
      const voices = await renderNote({ project, part, note, prevNote, axis, bank, sampleGetter, sr, notes, debug: opts.debug });
      for (const v of voices) {
        const outStart = v.outStart;                 // 分片内音频时间（秒）
        // 只在分片内的有效区间写入（分片起点之前的预叠加会被裁掉）
        const a0 = Math.max(v.scopeStart / 1000 - 0.006, outStart);
        // 写入区间：从预叠加点开始，到音符结束（超长音靠循环延长）
        const idx0 = Math.max(0, Math.floor((a0 - t) * sr));
        const idx1 = Math.min(N, Math.ceil((Math.min(v.scopeEndRaw / 1000 + 0.008, partEndSec) - t) * sr));
        if (idx1 <= idx0) continue;
        const loopA = v.loopStartMs / 1000, loopB = v.loopEndMs / 1000;
        let a = t + idx0 / sr;                       // 当前处理的分片内音频时间
        let srcShift = 0;                            // 循环累计折返量（秒）
        let srcSec = v.offsetMs / 1000 + Math.max(0, a - outStart) * ((v.srcRate / sr) * v.stretch) * Math.pow(2, ((v.phTone || 60) - v._srcTone) / 12);
        const lastSec = partEndSec;
        for (let idx = idx0; idx < idx1; idx++, a += 1 / sr) {
          const f0 = 440 * Math.pow(2, (v.pitchAt(Math.min(v.phEndTick, Math.max(v.phStartTick, axis.msToTick(a * 1000)))) - 69) / 12);
          const ratio = (f0 / v.srcFreq) * (v.srcRate / sr) * v.stretch;
          srcSec += ratio / sr;
          let sPos = srcSec - srcShift;
          // 折返点不能超过采样可用末尾，否则长音会“跑到空白区”变静音
          const hardEnd = Math.max(0, (v.sample.length - 2) / v.srcRate - 0.004);
          const bEnd = Math.min(loopB, hardEnd);
          let endA = loopA;
          if (bEnd > endA + 0.008) {
            if (sPos > bEnd) {
              const span = bEnd - endA;
              const wrap = Math.floor((sPos - endA) / span);
              sPos -= wrap * span;
              srcShift += wrap * span;
            }
          } else if (loopA > 0) {
            // 没有可用循环段：越过末尾后从循环起点重新开始
            if (sPos > hardEnd) { const d = sPos - loopA; sPos = loopA + (d % Math.max(0.01, hardEnd - loopA)); srcShift = srcSec - sPos; }
          } else {
            // 起点就是采样开头：整体平移到可用范围内循环
            if (sPos > hardEnd) sPos = sPos % Math.max(0.02, hardEnd);
          }
          const sp = sPos * v.srcRate;
          let i0 = Math.floor(sp);
          if (i0 < 0 || i0 >= v.sample.length - 1) continue;
          const fr = sp - i0;
          let val = v.sample[i0] * (1 - fr) + v.sample[i0 + 1] * fr;
          // 包络：只在音素开头淡入，结尾（分片最后）淡出，避免缝隙咔哒声
          const elMs = (a - outStart) * 1000;
          let env = 1;
          if (elMs < 6) env *= elMs / 6;
          const untilEnd = lastSec - a;
          if (untilEnd < 0.015) env *= Math.max(0, untilEnd / 0.015);
          val *= env * v.gain;
          L[idx] += val; R[idx] += val;
        }
      }
      onProgress && onProgress((si + 1) / notes.length);
      if (si % 4 === 3) await new Promise(r => setTimeout(r, 0));
    }
    return { L, R, sr, length: N, startMs: t * 1000, partStartMs: axis.tickToMs(part.position), partEndMs: axis.tickToMs(part.position + part.duration) };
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
