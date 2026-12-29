/*
 * Read songs from playlist screenshots (Spotify, Apple Music, Pandora, YouTube Music, Tidal...).
 * Everything runs inside the page: Tesseract OCR loads from the site's own files (tess/ folder).
 * No screenshot is uploaded or sent to any AI service.
 * Duplicates across overlapping screenshots are dropped by song key.
 */
(function (root) {
  'use strict';
  const E = root.RecEngine;

  // ---------- image prep ----------
  async function loadImage(blob) {
    if (root.createImageBitmap) { try { return await createImageBitmap(blob); } catch (e) { /* fall through */ } }
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Not an image')); i.src = URL.createObjectURL(blob); });
  }
  function canvasOf(img, maxSide) {
    const s = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  const toBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));

  // ---------- on-device reader (Tesseract, runs in the page, nothing is sent anywhere) ----------
  let tessWorker = null;
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the screenshot reader')); document.head.appendChild(s); });
  }
  async function getTesseract(onMsg) {
    if (tessWorker) return tessWorker;
    if (!root.Tesseract) await loadScript('tess/tesseract.min.js');
    const base = new URL('tess/', location.href).href;
    tessWorker = await root.Tesseract.createWorker('eng', 1, {
      // language data ships as text (eng-traineddata.txt) so every host serves it; the '?' makes the
      // worker's fixed '/eng.traineddata' suffix a harmless query string, and our patched worker decodes it
      workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'eng-traineddata.txt?', gzip: false, cacheMethod: 'none', workerBlobURL: false,
      logger: m => onMsg && m.status && onMsg(m.status, m.progress)
    });
    return tessWorker;
  }

  function prepForOcr(img) {
    const c = canvasOf(img, 2400), g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
    let sum = 0;
    for (let i = 0; i < p.length; i += 4) sum += 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    const dark = sum / (p.length / 4) < 110; // dark-mode app: flip to black text on white
    for (let i = 0; i < p.length; i += 4) {
      let y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
      if (dark) y = 255 - y;
      p[i] = p[i + 1] = p[i + 2] = y;
    }
    g.putImageData(d, 0, 0);
    return c;
  }

  const JUNK = /^(shuffle|play|pause|add|added|download(ed)?|sort|search|edit|share|filter|follow(ing)?|preview|enhance|playlist|liked songs|your library|home|library|recommended|made for|recently|smart shuffle|see all|more|songs?|albums?|artists?|now playing|up next|lyrics|radio|station|thumbs?)\b/i;
  function cleanLine(s) {
    return s.replace(/[|_~=<>{}\[\]]+/g, ' ')
      .replace(/^\d{1,3}[.)]?\s+(?=\S)/, '')                // list numbers
      .replace(/^[^\w(]{1,3}(?=\w)/, '')                  // stray icons
      .replace(/^(E|e|©|®|@)\s+(?=\S)/, '')             // explicit badge
      .replace(/\s+(\.{2,}|…|⋯|•••|\.\.\.).*$/, '')      // "more" menu dots
      .replace(/\s+\d{1,2}:\d{2}\s*$/, '')               // trailing duration
      .replace(/\s+/g, ' ').trim();
  }
  function looksLikeJunk(s) {
    if ((s.match(/[A-Za-z\u00C0-\u024F]/g) || []).length < 2) return true;
    if (/^\d{1,2}:\d{2}/.test(s) || /\b\d+\s*(songs?|hr|hours?|min|minutes?|saves|likes|followers)\b/i.test(s)) return true;
    return JUNK.test(s) && s.split(' ').length <= 3;
  }

  // Music apps lay rows out as: [cover art] Title / [icons] Artist. Find the text column (where most
  // confident words start), ignore everything left of it (cover art read as noise), drop icon glyphs,
  // then pair each line with the one right under it.
  const ICON = /^(?:[^\w\s]{1,3}|[OoeE0©®@]|\W*\w\W)$/;
  function parseOcrLines(lines, width) {
    const words = lines.flatMap(l => l.words || []);
    const bins = new Map();
    for (const w of words) if (w.confidence >= 80 && (w.text.match(/[A-Za-z]/g) || []).length >= 3 && w.bbox.x0 < width * 0.6) {
      const b = Math.round(w.bbox.x0 / (width * 0.01)); bins.set(b, (bins.get(b) || 0) + 1);
    }
    let col = 0, best = 0;
    for (const [b, n] of bins) { const n2 = n + (bins.get(b - 1) || 0) + (bins.get(b + 1) || 0); if (n2 > best) { best = n2; col = b * width * 0.01; } }
    const L = [];
    for (const l of lines) {
      let ws = (l.words && l.words.length ? l.words : [{ text: l.text, bbox: l.bbox, confidence: l.confidence }])
        .filter(w => w.bbox.x0 >= col - width * 0.015 && w.bbox.x0 < width * 0.88);
      if (!ws.length || ws[0].bbox.x0 > col + width * 0.05) continue;   // centered headers, button rows, player bar
      while (ws.length > 1 && (ICON.test(ws[0].text.trim()) || (ws[0].confidence < 60 && ws[0].text.replace(/\W/g, '').length <= 3))) ws = ws.slice(1); // download / explicit / lyrics icons
      while (ws.length > 1 && /^[^\w]+$/.test(ws[ws.length - 1].text) ) ws = ws.slice(0, -1);
      const text = cleanLine(ws.map(w => w.text).join(' ').replace(/(\w)["“”‘’`](\w|\s)/g, "$1'$2"));
      const conf = ws.reduce((a, w) => a + w.confidence, 0) / ws.length;
      if (text && !looksLikeJunk(text) && conf > 40) L.push({ text, y0: l.bbox.y0, y1: l.bbox.y1 });
    }
    const gap = (a, b) => b.y0 - a.y1;
    const out = [];
    for (let i = 0; i < L.length - 1; i++) {
      const a = L[i], b = L[i + 1], c = L[i + 2], h = a.y1 - a.y0;
      const close = gap(a, b) < h * 1.6 && (!c || gap(a, b) < gap(b, c));
      if (close) {
        const artist = b.text.split(/\s[•·]\s/)[0].replace(/^(Song|Single|Video|Album|EP)\s[•·]\s*/i, '');
        out.push({ title: a.text, artist });
        i++;
      }
    }
    return out;
  }

  async function readWithTesseract(img, onMsg) {
    const w = await getTesseract(onMsg);
    const c = prepForOcr(img);
    const r = await w.recognize(c);
    return parseOcrLines(r.data.lines || [], c.width);
  }

  // ---------- public ----------
  // files: File[]; existing: [{title, artist}] already in the list (so re-uploads don't duplicate)
  async function readScreenshots(files, existing, onProgress) {
    const seen = new Set((existing || []).map(t => E.songKey(t.title, t.artist)).filter(Boolean));
    const added = [];
    let dupes = 0, failed = 0, lastErr = null;
    const engine = 'ocr';
    for (let i = 0; i < files.length; i++) {
      onProgress && onProgress(i, files.length, `Reading screenshot ${i + 1} of ${files.length}…`, null);
      let songs = [];
      try {
        const img = await loadImage(files[i]);
        songs = await readWithTesseract(img, (st, p) => onProgress && onProgress(i + (st === 'recognizing text' ? (p || 0) : 0), files.length, st === 'recognizing text' ? `Reading screenshot ${i + 1} of ${files.length}…` : 'Getting the screenshot reader ready…'));
      } catch (e) { failed++; lastErr = e; onProgress && onProgress(i + 1, files.length, `Couldn't read ${files[i].name}`, e); continue; }
      let mine = 0;
      for (const s of songs) {
        const k = E.songKey(s.title, s.artist);
        if (!k) continue;
        if (seen.has(k)) { dupes++; continue; }
        seen.add(k); added.push(s); mine++;
      }
      onProgress && onProgress(i + 1, files.length, `Screenshot ${i + 1}: ${mine} new songs`, null, { file: files[i], count: mine });
    }
    return { added, dupes, engine, failed, error: lastErr && lastErr.message };
  }

  root.ScreenshotReader = { readScreenshots, parseOcrLines, cleanLine, looksLikeJunk };
})(typeof self !== 'undefined' ? self : this);
