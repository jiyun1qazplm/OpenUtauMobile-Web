/* =========================================================================
   模块 5：渲染管线与播放
   - 渲染全部轨道分片 → 混音 → 播放（WebAudio）或导出 WAV
   - 可单独渲染当前分片，播放时不足时自动补渲染
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  const SR = K.SR || 44100;

  const R = {
    contexts: [],      // 每个声库元数据（用于界面显示）
    busy: false,
    cache: new Map(),  // partSignature -> { data, at }
    audioCtx: null,
    source: null,
    gain: null,
    async renderAll(project, singersById, onProgress) {
      const axis = K.timeAxis(project);
      const endTick = project.parts.reduce((m, p) => Math.max(m, K.partEndTick(p)), 0);
      const totalSec = axis.tickToMs(endTick) / 1000 + 0.3;
      const soloActive = project.tracks.some(t => t.Solo);
      const partsOut = [];
      let done = 0;
      const partList = project.parts.filter(p => p.notes.length);
      const total = Math.max(1, partList.length);
      for (const part of partList) {
        const track = project.tracks[part.trackNo];
        if (!track) continue;
        if (track.Mute || (soloActive && !track.Solo)) { done++; continue; }
        const singer = track.singer ? await singersById(track.singer) : null;
        if (!singer) { partsOut.push({ data: null, volume: track.Volume, pan: track.Pan, muted: false, solo: track.Solo, error: 'no-singer' }); continue; }
        try {
          const data = await K.renderPart({
            project, part, track, bank: singer,
            sampleGetter: p => singer.sample(p),
            sr: SR,
            onProgress: f => onProgress && onProgress((done + f) / total)
          });
          partsOut.push({ data, volume: track.Volume, pan: track.Pan, muted: track.Mute, solo: track.Solo });
        } catch (e) {
          partsOut.push({ data: null, volume: track.Volume, pan: track.Pan, muted: track.Mute, solo: track.Solo, error: e.message });
        }
        done++;
        onProgress && onProgress(done / total);
      }
      // 音频轨（导入的伴奏/参考音频）：直接作为已渲染分片参与混音
      for (const part of project.parts) {
        if (part.kind !== 'wave' || !part._audio) continue;
        const track = project.tracks[part.trackNo];
        if (!track || track.Mute || (soloActive && !track.Solo)) continue;
        const a = part._audio;
        const ratio = (a.sr || SR) / SR;
        const len = Math.max(1, Math.floor(a.samples.length / ratio));
        const L = new Float32Array(len), R = new Float32Array(len);
        for (let i = 0; i < len; i++) {
          const sp = i * ratio, i0 = Math.floor(sp), fr = sp - i0;
          const v = (a.samples[i0] || 0) * (1 - fr) + (a.samples[i0 + 1] || 0) * fr;
          L[i] = v; R[i] = v;
        }
        partsOut.push({ data: { L, R, sr: SR, startMs: axis.tickToMs(part.position) }, volume: track.Volume, pan: track.Pan, muted: false, solo: track.Solo });
      }
      // 分片数据自带 startMs，直接叠放
      const buf = K.mixdown(partsOut.filter(p => p.data), totalSec, SR, soloActive);
      return { buffer: buf, totalSec, partsOut };
    },
    /* 把渲染结果转成可播放的 AudioBuffer（浏览器原生） */
    toPlayable(audioBuffer) {
      const ctx = R.audioCtx;
      const b = ctx.createBuffer(audioBuffer.numberOfChannels, audioBuffer.length, audioBuffer.sampleRate);
      for (let c = 0; c < audioBuffer.numberOfChannels; c++) b.copyToChannel(audioBuffer.getChannelData(c), c);
      return b;
    },
    async ensureContext() {
      if (!R.audioCtx) R.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (R.audioCtx.state === 'suspended') { try { await R.audioCtx.resume(); } catch (e) { } }
      return R.audioCtx;
    },
    lastRender: null,
    async renderDetail(project, singersById, onProgress) {
      // 逐分片诊断：能拿到每个分片是否渲染、峰值、音素数
      const axis = K.timeAxis(project);
      const soloActive = project.tracks.some(t => t.Solo);
      const out = [];
      for (const part of project.parts) {
        const track = project.tracks[part.trackNo];
        const item = { track: part.trackNo, name: part.name, pos: part.position, dur: part.duration, notes: part.notes.length };
        if (!track) { item.error = 'no track'; out.push(item); continue; }
        item.muted = !!track.Mute; item.soloSkip = soloActive && !track.Solo; item.volume = track.Volume;
        const singer = track.singer ? await singersById(track.singer) : null;
        if (!singer) { item.error = 'track has no singer'; out.push(item); continue; }
        try {
          const data = await K.renderPart({ project, part, track, bank: singer, sampleGetter: q => singer.sample(q), sr: SR, onProgress: onProgress || (() => { }) });
          let peak = 0; for (let i = 0; i < data.L.length; i += 3) peak = Math.max(peak, Math.abs(data.L[i]));
          item.peak = +peak.toFixed(4);
          item.startMs = Math.round(data.startMs);
          item.phonemes = part.notes.slice(0, 12).map(n => (n._phonemes || []).map(x => x.symbol + (x.missing ? '!' : '')).join('+'));
          item.lost = part.notes.filter(n => !(n._phonemes || []).length).length;
          // 与轨道音量/静音核对
          if (!item.muted && !item.soloSkip && peak === 0) item.warn = '渲染为静音';
          item.outPeak = +(peak * K.dbToLinear(track.Volume || 0)).toFixed(4);
        } catch (e) { item.error = e.message; }
        out.push(item);
      }
      return out;
    },
    async play(buffer, startSec = 0) {
      const ctx = await R.ensureContext();
      R.stop();
      const src = ctx.createBufferSource();
      src.buffer = R.toPlayable(buffer);
      const gain = ctx.createGain();
      src.connect(gain).connect(ctx.destination);
      src.start(0, Math.max(0, Math.min(startSec, src.buffer.duration - 0.01)));
      R.source = src; R.gain = gain;
      return src;
    },
    stop() {
      if (R.source) { try { R.source.stop(); } catch (e) { } R.source.disconnect(); R.source = null; }
    }
  };
  K.Render = R;
})(typeof window !== 'undefined' ? window : globalThis);
