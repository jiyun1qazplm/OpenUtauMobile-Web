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
      // 分片数据自带 startMs，直接叠放
      const buf = K.mixdown(partsOut.filter(p => p.data), totalSec, SR, soloActive);
      return { buffer: buf, totalSec, partsOut };
    },
    /* 把渲染结果转成可播放的 AudioBuffer（浏览器原生） */
    toPlayable(audioBuffer) {
      if (!R.audioCtx) R.audioCtx = new AudioContext({ sampleRate: SR });
      const ctx = R.audioCtx;
      const b = ctx.createBuffer(audioBuffer.numberOfChannels, audioBuffer.length, audioBuffer.sampleRate);
      for (let c = 0; c < audioBuffer.numberOfChannels; c++) b.copyToChannel(audioBuffer.getChannelData(c), c);
      return b;
    },
    async play(buffer) {
      if (!R.audioCtx) R.audioCtx = new AudioContext({ sampleRate: SR });
      const ctx = R.audioCtx;
      if (ctx.state === 'suspended') await ctx.resume();
      R.stop();
      const src = ctx.createBufferSource();
      src.buffer = R.toPlayable(buffer);
      const gain = ctx.createGain();
      src.connect(gain).connect(ctx.destination);
      src.start();
      R.source = src; R.gain = gain;
      return src;
    },
    stop() {
      if (R.source) { try { R.source.stop(); } catch (e) { } R.source.disconnect(); R.source = null; }
    }
  };
  K.Render = R;
})(typeof window !== 'undefined' ? window : globalThis);
