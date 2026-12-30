/* =========================================================================
   模块 4：声库仓库（IndexedDB）
   - 导入 UTAU 声库 zip / 文件夹（character.txt + oto.ini + wav）
   - 自动识别 DiffSinger / Vogen / Enunu，目前只有 UTAU 自动音素化可唱
   - 保存原始文件，导出时按原结构打包
   ========================================================================= */
(function (g) {
  'use strict';
  const K = g.OU || (g.OU = {});
  const DB_NAME = 'openutau-mobile-web';
  const DB_VER = 2;
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }
  async function tx(store, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const r = fn(s);
      t.oncomplete = () => resolve(r && r.result !== undefined ? r.result : undefined);
      t.onerror = () => reject(t.error);
    });
  }
  K.idb = { get: (s, k) => tx(s, 'readonly', st => st.get(k)), set: (s, k, v) => tx(s, 'readwrite', st => st.put(v, k)), del: (s, k) => tx(s, 'readwrite', st => st.delete(k)) };

  /* ================= 编码 ================= */
  // 与 App 的 InstallSingerViewModel.Encodings 一致（顺序、名称都相同）
  const ENCODINGS = [
    { label: 'Shift-JIS (日本語)', id: 'shift_jis' },
    { label: 'Unicode (UTF-8)', id: 'utf-8' },
    { label: '简体中文 (GB2312)', id: 'gbk' },
    { label: '繁體中文 (Big5)', id: 'big5' },
    { label: '한국어 (KS C 5601)', id: 'euc-kr' },
    { label: 'Western European (Windows)', id: 'windows-1252' },
    { label: 'Western European (Mac)', id: 'macintosh' }
  ];
  K.ENCODINGS = ENCODINGS;
  const decoderCache = new Map();
  function decodeBytes(bytes, enc) {
    const id = (enc || 'utf-8').toLowerCase();
    if (id === 'utf-8' || id === 'utf8') return new TextDecoder('utf-8').decode(bytes);
    if (!decoderCache.has(id)) {
      let d = null;
      if (id !== 'macintosh' && id !== 'mac' && g.iconvLite) d = (b) => g.iconvLite.decode(b, id);
      else d = (() => { try { const td = new TextDecoder(id); return (b) => td.decode(b); } catch (e) { return (b) => new TextDecoder('utf-8').decode(b); } })();
      decoderCache.set(id, d);
    }
    const txt = decoderCache.get(id)(bytes);
    return txt.replace(/^\uFEFF/, '').normalize('NFC');
  }
  K.decodeBytes = decodeBytes;

  /* 打开 zip（可指定文件名编码与文本编码） */
  async function openZip(bytes, archiveEnc) {
    const zip = g.zipjs;
    if (!zip) throw new Error('ZIP 库未加载');
    const options = {};
    if (archiveEnc) {
      options.filenameEncoding = archiveEnc;
      options.decode = (value, encoding) => {
        if (encoding === 'utf-8' || encoding === 'utf8') return new TextDecoder('utf-8').decode(value);
        return decodeBytes(value, archiveEnc);
      };
    }
    return new zip.ZipReader(new zip.Uint8ArrayReader(bytes), options);
  }
  K.openZip = openZip;

  /* 列出 zip 条目（带条目名） */
  async function listZipEntries(file, archiveEnc) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const rd = await openZip(bytes, archiveEnc);
    const entries = await rd.getEntries();
    await rd.close();
    return entries.map(e => ({ name: e.filename, dir: e.directory, size: e.uncompressedSize }));
  }
  K.listZipEntries = listZipEntries;

  /* 过滤压缩包里的系统垃圾条目（macOS 资源叉、__MACOSX、Windows 缩略图等） */
  function isJunkPath(path) {
    const p = String(path || '').replace(/\\/g, '/');
    if (!p) return true;
    const segs = p.split('/');
    const base = segs[segs.length - 1];
    if (segs.indexOf('__MACOSX') >= 0) return true;
    if (base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini') return true;
    if (base.startsWith('._')) return true;
    return false;
  }
  K.isJunkPath = isJunkPath;

  async function unzipAll(bytes, archiveEnc) {
    const out = new Map();
    const rd = await openZip(bytes, archiveEnc);
    const entries = await rd.getEntries();
    for (const ent of entries) {
      if (ent.directory) continue;
      const data = await ent.getData(new g.zipjs.Uint8ArrayWriter());
      out.set(ent.filename.replace(/\\/g, '/'), new Blob([data]));
    }
    await rd.close();
    return out;
  }

  /* 解压；如果包里没有声库文件而只是套了一个 zip（网盘/下载站重新打包很常见），自动再解一层 */
  async function collectZipDeep(bytes, archiveEnc, depth) {
    const top = await unzipAll(bytes, archiveEnc);
    const hasBank = [...top.keys()].some(p => !isJunkPath(p) && /(character\.txt|oto\.ini)$/i.test(p));
    const inner = [...top.entries()].filter(([p]) => !isJunkPath(p) && /\.zip$/i.test(p));
    if (!hasBank && inner.length === 1 && depth < 2) {
      try {
        const sub = await collectZipDeep(new Uint8Array(await inner[0][1].arrayBuffer()), null, depth + 1);
        if (sub.size) return sub;
      } catch (e) { }
    }
    return top;
  }

  /* 展开成 Map<path, Blob>（zip 或文件夹） */
  async function collectFiles(input, archiveEnc) {
    const out = new Map();
    if (input instanceof File && /\.zip$/i.test(input.name)) {
      const bytes = new Uint8Array(await input.arrayBuffer());
      return collectZipDeep(bytes, archiveEnc, 0);
    }
    const files = input.files ? Array.from(input.files) : Array.from(input);
    for (const f of files) {
      const path = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
      out.set(path, f);
    }
    return out;
  }
  K.collectFiles = collectFiles;

  /* 读取一批文本样本（用于编码预览，与 App 一致：前 50 个条目名、最多 5 个 character.txt/oto.ini，各 64 行） */
  async function previewZip(file, archiveEnc, textEnc) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const rd = await openZip(bytes, archiveEnc);
    const entries = await rd.getEntries();
    const names = entries.slice(0, 50).map(e => e.filename);
    const texts = [];
    let count = 0;
    for (const ent of entries) {
      if (count >= 5) { texts.push('...（已显示前 5 个文本文件）'); break; }
      if (!/character\.txt$|oto\.ini$/i.test(ent.filename)) continue;
      const data = await ent.getData(new g.zipjs.Uint8ArrayWriter());
      texts.push('------ ' + ent.filename + ' ------');
      const lines = decodeBytes(data, textEnc).split(/\r?\n/).filter(l => l.trim() !== '');
      texts.push(...lines.slice(0, 64));
      if (lines.length > 64) texts.push('...');
      count++;
    }
    await rd.close();
    return { names, texts };
  }
  K.previewZip = previewZip;

  /* 读取单个文本文件（按文本编码） */
  async function readText(blob, textEnc) {
    return decodeBytes(new Uint8Array(await blob.arrayBuffer()), textEnc);
  }
  K.readText = readText;

  /* 在文件集合里找到所有声库根目录（含 character.txt）；
     有些声库包没有 character.txt，则按 oto.ini 所在目录识别 */
  function findBanks(files) {
    const keys = [...files.keys()].map(p => String(p).replace(/\\/g, '/')).filter(p => !isJunkPath(p));
    let roots = [];
    for (const path of keys) {
      if (!/character\.txt$/i.test(path)) continue;
      roots.push(path.replace(/character\.txt$/i, '').replace(/\/$/, ''));
    }
    // 没有 character.txt：把含 oto.ini 的目录当作声库（优先选有 wav 的目录）
    if (!roots.length) {
      const otoDirs = new Set();
      for (const path of keys) {
        if (/oto\.ini$/i.test(path)) otoDirs.add(path.replace(/oto\.ini$/i, '').replace(/\/$/, ''));
      }
      const dirs = [...otoDirs];
      if (dirs.length === 1) roots = dirs;
      else if (dirs.length > 1) {
        const withWav = dirs.filter(d => keys.some(p => p.indexOf(d ? d + '/' : '') === 0 && /\.wav$/i.test(p)));
        roots = withWav.length ? withWav : dirs;
      }
    }
    // 去重、去掉被上层目录覆盖的子目录
    roots = [...new Set(roots.map(r => r.replace(/\/+$/, '')))];
    roots = roots.filter(r => !roots.some(o => o !== r && o.length < r.length && (r + '/').indexOf(o ? o + '/' : '') === 0));
    return roots;
  }

  function textOf(blob, enc) {
    return blob.arrayBuffer().then(b => decodeBytes(new Uint8Array(b), enc || 'utf-8'));
  }

  /* 解析 character.txt（与内核 ParseCharacterTxt 一致的分隔符） */
  /* 按字符切分（不是按正则捕获组，避免新旧引擎对捕获组行为差异导致字符丢失） */
  function splitPair(line) {
    for (const sep of ['=', ':', '：']) {
      const i = line.indexOf(sep);
      if (i > 0) return [line.slice(0, i), line.slice(i + 1)];
    }
    return null;
  }
  function parseCharacterTxt(text) {
    const info = {};
    const other = [];
    const raw = Array.from(text);                 // 按码位切分，保护孤立代理
    const lines = [];
    let cur = [];
    for (const ch of raw) {
      if (ch === '\r') continue;
      if (ch === '\n') { lines.push(cur.join('')); cur = []; continue; }
      cur.push(ch);
    }
    lines.push(cur.join(''));
    for (const line of lines) {
      const s = line.trim();
      const pair = splitPair(s);
      if (pair) {
        const k = pair[0].trim().toLowerCase(), v = pair[1].trim();
        if (k === 'name') info.name = v;
        else if (k === '名前' && !info.name) info.name = v;
        else if (k === 'image') info.image = v;
        else if (k === 'author' || k === 'created by') info.author = v;
        else if (k.startsWith('voice') || k === 'cv') info.voice = v;
        else if (k === 'sample') info.sample = v;
        else if (k === 'web') info.web = v;
        else if (k === 'version') info.version = v;
        else other.push(s);
      } else other.push(s);
    }
    info.other = other.join('\n');
    return info;
  }

  /**
   * 导入一批文件，返回导入的歌手列表
   */
  async function importFiles(filesMap, opts = {}) {
    const textEnc = opts.textEncoding || 'utf-8';
    const roots = findBanks(filesMap);
    if (!roots.length) throw new Error('没有找到声库：压缩包里没有 character.txt 或 oto.ini（共读取到 ' + filesMap.size + ' 个文件）');
    const imported = [];
    for (const root of roots) {
      const rel = p => root ? p.slice(root.length) : p;
      const own = [...filesMap.keys()].filter(p => p.startsWith(root) && !isJunkPath(p));
      const findFile = re => {
        const hit = own.find(p2 => re.test(p2.toLowerCase()));
        return hit ? filesMap.get(hit) : null;
      };
      const charTxt = findFile(/character\.txt$/i);
      let info = {};
      if (charTxt) info = parseCharacterTxt(await textOf(charTxt, textEnc));
      // 类型检测
      const has = name => own.some(p => p.toLowerCase().endsWith(name));
      let type = 'UTAU';
      if (has('dsconfig.yaml')) type = 'DiffSinger';
      else if (has('enuconfig.yaml')) type = 'Enunu';
      else if (has('vogen.yaml') || has('vogen.json')) type = 'Vogen';
      if (has('character.yaml')) {
        try {
          const yamlBlob = findFile(/character\.yaml$/i);
          const y = g.jsyaml.load(await textOf(yamlBlob, 'utf-8'));
          if (y) {
            info.name = y.name || info.name;
            info.author = y.author || info.author;
            info.web = y.web || info.web;
            info.version = y.version || info.version;
            if (y.image) info.image = y.image;
            if (y.portrait) info.portrait = y.portrait;
            if (y.singerType) type = y.singerType;
          }
        } catch (e) { }
      }
      // 目录名可能包含非 ASCII（如日文），ID 里用音译替代：有名字用名字，否则用序号
      const rawBase = (root || 'voicebank').replace(/\/$/, '').split('/').pop() || 'voicebank';
      const asciiBase = rawBase.replace(/[^\w\-.]/g, '');
      const idBase = asciiBase.replace(/^[_.]+|[_.]+$/g, '') || 'voicebank';
      let hash = 0;
      for (const ch of rawBase + String(filesMap.size)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
      const id = idBase + '_' + hash.toString(36).slice(-4);
      const name = info.name || idBase;
      // oto
      const otoFiles = own.filter(p => /oto\.ini$/i.test(p));
      const otos = [];
      for (const of_ of otoFiles) {
        const dir = of_.replace(/oto\.ini$/i, '').replace(/\/$/, '');
        const list = K.parseOto(await textOf(filesMap.get(of_), textEnc));
        for (const o of list) {
          o.path = (dir ? dir + '/' : '') + o.wav;
          o.key = o.path.toLowerCase();
          otos.push(o);
        }
      }
      if (type === 'UTAU' && !otos.length) throw new Error(`${name}：找不到 oto.ini`);
      // 保存文件
      const fileKeys = own.filter(p => !p.endsWith('/'));
      for (const p of fileKeys) {
        if (!/\.(wav|txt|ini|yaml|yml|png|jpg|jpeg|bmp|webp|json)$/i.test(p) && !/\.(frq|llsm)$/i.test(p)) continue;
        await K.idb.set('files', id + ':' + rel(p), filesMap.get(p));
      }
      // 头像
      let avatar = null;
      if (info.image && own.some(p => p.endsWith('/' + info.image) || p === (root ? root + '/' : '') + info.image)) {
        const p = own.find(q => q.endsWith('/' + info.image) || q === (root ? root + '/' : '') + info.image);
        avatar = await blobToDataURL(filesMap.get(p));
      }
      const meta = {
        id, name, type, author: info.author || '', version: info.version || '', web: info.web || '',
        avatar, root, voice: info.voice || '', other: info.other || '', size: fileKeys.reduce((a, p) => a + (filesMap.get(p).size || 0), 0),
        importedAt: Date.now(), hasOto: otos.length > 0, fileCount: fileKeys.length, textEncoding: textEnc, totalFiles: filesMap.size,
        charPreview: charTxt ? (await textOf(charTxt, textEnc)).slice(0, 160) : '', yamlName: info.yamlName || ''
      };
      if (otos.length) await K.idb.set('meta', id + ':otos', otos.map(o => ({ alias: o.alias, path: o.path, offset: o.offset, consonant: o.consonant, cutoff: o.cutoff, preutter: o.preutter, overlap: o.overlap })));
      await K.idb.set('meta', id + ':views', { characterTxt: charTxt ? await textOf(charTxt, textEnc) : '' });
      await K.idb.set('meta', id, meta);
      imported.push(meta);
    }
    return imported;
  }
  K.importVoicebank = importFiles;

  function blobToDataURL(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  }
  K.blobToDataURL = blobToDataURL;

  async function listSingers() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction('meta', 'readonly');
      const req = t.objectStore('meta').getAll();
      req.onsuccess = () => resolve((req.result || []).filter(m => m && m.id && m.root !== undefined).sort((a, b) => a.importedAt - b.importedAt));
      req.onerror = () => reject(req.error);
    });
  }
  K.listSingers = listSingers;

  async function getSinger(id) { return K.idb.get('meta', id); }
  K.getSinger = getSinger;

  async function removeSinger(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(['meta', 'files'], 'readwrite');
      const meta = t.objectStore('meta'), files = t.objectStore('files');
      meta.delete(id); meta.delete(id + ':otos'); meta.delete(id + ':views');
      const req = files.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (c) { if (String(c.key).startsWith(id + ':')) c.delete(); c.continue(); }
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }
  K.removeSinger = removeSinger;

  /* ---------------- 重新编码已安装的声库 ---------------- */
  async function reencodePreview(id, textEnc) {
    const meta = await getSinger(id);
    const all = await idbKeys();
    const own = all.filter(k => String(k).startsWith(id + ':')).map(k => String(k).slice(id.length + 1));
    const charPath = own.find(p => /character\.txt$/i.test(p));
    const otoPath = own.find(p => /oto\.ini$/i.test(p));
    const out = [];
    if (charPath) {
      out.push('------ ' + charPath + ' ------');
      out.push(...(await textOf(await K.idb.get('files', id + ':' + charPath), textEnc)).split(/\r?\n/).slice(0, 8));
    }
    if (otoPath) {
      out.push('------ ' + otoPath + ' ------');
      out.push(...(await textOf(await K.idb.get('files', id + ':' + otoPath), textEnc)).split(/\r?\n/).slice(0, 12));
    }
    if (!out.length) out.push('这个声库没有 character.txt / oto.ini');
    return out.join('\n');
  }
  async function idbKeys() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction('files', 'readonly');
      const q = t.objectStore('files').getAllKeys();
      q.onsuccess = () => resolve(q.result || []);
      q.onerror = () => reject(q.error);
    });
  }
  async function reencodeSinger(id, textEnc) {
    const meta = await getSinger(id);
    if (!meta) throw new Error('找不到声库');
    const all = await idbKeys();
    const own = all.filter(k => String(k).startsWith(id + ':'));
    const rel = k => String(k).slice(id.length + 1);
    // 重新读取文本
    let info = {};
    const charKey = own.find(k => /character\.txt$/i.test(rel(k)));
    if (charKey) info = parseCharacterTxt(await textOf(await K.idb.get('files', charKey), textEnc));
    const otos = [];
    for (const k of own) {
      if (!/oto\.ini$/i.test(rel(k))) continue;
      const dir = rel(k).replace(/oto\.ini$/i, '').replace(/\/$/, '');
      const list = K.parseOto(await textOf(await K.idb.get('files', k), textEnc));
      for (const o of list) { o.path = (dir ? dir + '/' : '') + o.wav; otos.push(o); }
    }
    meta.name = info.name || meta.name;
    meta.author = info.author || meta.author;
    meta.web = info.web || meta.web;
    meta.version = info.version || meta.version;
    meta.textEncoding = textEnc;
    meta.hasOto = otos.length > 0;
    await K.idb.set('meta', id + ':otos', otos.map(o => ({ alias: o.alias, path: o.path, offset: o.offset, consonant: o.consonant, cutoff: o.cutoff, preutter: o.preutter, overlap: o.overlap })));
    await K.idb.set('meta', id, meta);
    bankCache.delete(id);
    return otos.length;
  }
  K.reencodePreview = reencodePreview;
  K.reencodeSinger = reencodeSinger;

  /* 加载完整声库（含 oto 与采样缓存） */
  const bankCache = new Map();
  async function loadBank(id) {
    if (bankCache.has(id)) return bankCache.get(id);
    const meta = await getSinger(id);
    if (!meta) throw new Error('找不到声库');
    const otos = (await K.idb.get('meta', id + ':otos')) || [];
    const lookup = K.makeBankLookup({ otos });
    const aliases = otos.map(o => K.normalizeAlias(o.alias));
    const sampleCache = new Map();
    const bank = {
      meta, otos, lookup, aliases,
      find: (alias, tone) => lookup.find(alias, tone),
      hasAlias: (alias, tone) => lookup.hasAlias(alias, tone),
      async sample(pathOrWav) {
        const raw = String(pathOrWav || '');
        const key = raw.toLowerCase();
        if (sampleCache.has(key)) return sampleCache.get(key);
        const obj = otos.find(o => o.path === raw) || otos.find(o => o.path.toLowerCase() === key)
          || otos.find(o => o.path.toLowerCase().endsWith('/' + key)) || otos.find(o => o.path.toLowerCase() === key);
        // 依次尝试：oto 记录的完整路径 → 去掉根目录 → 去掉最外层目录
        const candidates = [];
        if (obj) candidates.push(obj.path);
        candidates.push(raw);
        const stripRoot = p => meta.root && p.startsWith(meta.root) ? p.slice(meta.root.length) : p;
        candidates.push(stripRoot(raw));
        if (obj) candidates.push(stripRoot(obj.path));
        const parts2 = raw.split('/');
        if (parts2.length > 1) candidates.push(parts2.slice(1).join('/'));
        if (obj) { const q = obj.path.split('/'); if (q.length > 1) candidates.push(q.slice(1).join('/')); }
        if (!raw.includes('/')) candidates.push(raw);
        let arr = null;
        for (const cand of candidates) {
          const blob = await K.idb.get('files', meta.id + ':' + cand);
          if (!blob) continue;
          const buf = await blob.arrayBuffer();
          arr = await K.decodeToFloat(buf);
          break;
        }
        if (arr && K.parseFrq) {
          // 优先读同名 .frq（UTAU 的 FREQ0003，记录逐帧基频；原版 Worldline 也优先用它）
          const toFrq = p => p.replace(/(\.[^./]+)$/, (m, ext) => '_' + ext.slice(1) + '.frq');
          const tried = new Set();
          for (const cand of candidates.concat(obj ? [obj.path] : [])) {
            const fp = toFrq(cand);
            if (tried.has(fp)) continue;
            tried.add(fp);
            const fb = await K.idb.get('files', meta.id + ':' + fp);
            if (!fb) continue;
            const frq = K.parseFrq(await fb.arrayBuffer());
            if (frq) { arr._frq = frq; break; }
          }
        }
        if (arr && obj) sampleCache.set(obj.path.toLowerCase(), arr);
        sampleCache.set(key, arr || null);
        return arr || null;
      }
    };
    bankCache.set(id, bank);
    return bank;
  }
  K.loadBank = loadBank;
  K.clearBankCache = id => bankCache.delete(id);

  /* 导出为 zip（还原原始文件结构） */
  async function exportZip(id) {
    const meta = await getSinger(id);
    const db = await openDB();
    const all = await new Promise(resolve => {
      const t = db.transaction('files', 'readonly'); const req = t.objectStore('files').getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
    });
    const entries = {};
    for (const k of all) {
      if (!String(k).startsWith(id + ':')) continue;
      const rel = String(k).slice(id.length + 1);
      const blob = await K.idb.get('files', k);
      entries[rel] = new Uint8Array(await blob.arrayBuffer());
    }
    const zipped = g.fflate.zipSync(entries, { level: 6 });
    return new Blob([zipped], { type: 'application/zip' });
  }
  K.exportSingerZip = exportZip;
})(typeof window !== 'undefined' ? window : globalThis);
