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

  /* 把 zip 或文件夹展开成 { path: {blob} } */
  async function collectFiles(input) {
    const out = new Map();
    if (input instanceof File && /\.zip$/i.test(input.name)) {
      const buf = new Uint8Array(await input.arrayBuffer());
      const entries = g.fflate.unzipSync(buf, { filter: f => f.size > 0 });
      for (const [path, data] of Object.entries(entries)) {
        out.set(path.replace(/\\/g, '/'), new Blob([data]));
      }
      return out;
    }
    const files = input.files ? Array.from(input.files) : Array.from(input);
    for (const f of files) {
      const path = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
      out.set(path, f);
    }
    return out;
  }
  K.collectFiles = collectFiles;

  /* 在文件集合里找到所有声库根目录（含 character.txt） */
  function findBanks(files) {
    const roots = [];
    for (const path of files.keys()) {
      if (!/character\.txt$/i.test(path)) continue;
      const root = path.replace(/character\.txt$/i, '').replace(/\/$/, '');
      roots.push(root);
    }
    // 如果没有 character.txt，但只有一个 oto.ini，也当声库处理
    if (!roots.length) {
      const otoDirs = new Set();
      for (const path of files.keys()) if (/oto\.ini$/i.test(path)) otoDirs.add(path.replace(/oto\.ini$/i, '').replace(/\/$/, ''));
      if (otoDirs.size === 1) roots.push([...otoDirs][0]);
    }
    return roots;
  }

  function textOf(blob) {
    return blob.arrayBuffer().then(b => {
      try { return new TextDecoder('utf-8', { fatal: false }).decode(b).replace(/^\uFEFF/, ''); }
      catch { return ''; }
    });
  }

  /* 解析 character.txt（与内核 ParseCharacterTxt 一致的分隔符） */
  function parseCharacterTxt(text) {
    const info = {};
    const other = [];
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim();
      let pair = s.split(/=(.+)/);
      if (pair.length < 2) pair = s.split(/:(.+)/);
      if (pair.length < 2) pair = s.split(/：(.+)/);
      if (pair.length >= 2) {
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
  async function importFiles(filesMap) {
    const roots = findBanks(filesMap);
    if (!roots.length) throw new Error('没有找到声库：缺少 character.txt 或 oto.ini');
    const imported = [];
    for (const root of roots) {
      const rel = p => root ? p.slice(root.length) : p;
      const own = [...filesMap.keys()].filter(p => p.startsWith(root));
      const charTxt = filesMap.get(root + 'character.txt') || filesMap.get((root ? root + '/' : '') + 'character.txt');
      let info = {};
      if (charTxt) info = parseCharacterTxt(await textOf(charTxt));
      // 类型检测
      const has = name => own.some(p => p.toLowerCase().endsWith(name));
      let type = 'UTAU';
      if (has('dsconfig.yaml')) type = 'DiffSinger';
      else if (has('enuconfig.yaml')) type = 'Enunu';
      else if (has('vogen.yaml') || has('vogen.json')) type = 'Vogen';
      if (has('character.yaml')) {
        try {
          const y = g.jsyaml.load(await textOf(filesMap.get(own.find(p => p.toLowerCase().endsWith('character.yaml')))));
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
      const idBase = (root || 'voicebank').replace(/\/$/, '').split('/').pop() || 'voicebank';
      const id = idBase.replace(/[^\w\-.]/g, '_') + '_' + Date.now().toString(36).slice(-4);
      const name = info.name || idBase;
      // oto
      const otoFiles = own.filter(p => /oto\.ini$/i.test(p));
      const otos = [];
      for (const of_ of otoFiles) {
        const dir = of_.replace(/oto\.ini$/i, '').replace(/\/$/, '');
        const list = K.parseOto(await textOf(filesMap.get(of_)));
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
        importedAt: Date.now(), hasOto: otos.length > 0, fileCount: fileKeys.length
      };
      if (otos.length) await K.idb.set('meta', id + ':otos', otos.map(o => ({ alias: o.alias, path: o.path, offset: o.offset, consonant: o.consonant, cutoff: o.cutoff, preutter: o.preutter, overlap: o.overlap })));
      await K.idb.set('meta', id + ':views', { characterTxt: charTxt ? await textOf(charTxt) : '' });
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
