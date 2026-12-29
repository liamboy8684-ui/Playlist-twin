/*
 * Playlist-overlap recommender ("find playlists like yours, borrow their songs").
 *
 * How a recommendation is scored:
 *  1. Every song gets a rarity weight: idf(t) = ln(1 + N / df(t)), where df is how many
 *     playlists contain it. Sharing a deep cut says far more than sharing a mega-hit.
 *  2. Each other playlist P gets a similarity to yours (U):
 *        sim = sum of idf over shared songs / ( |U|^0.5 * |P|^b )
 *     The |P|^b term is the "giant playlist" guard: a 5,000-song playlist that contains
 *     everything gets divided down hard. b = 0.5 is plain cosine; 0.75 tested best here.
 *     It is then multiplied by o/(o+shrink) so a playlist that shares one lucky song can't win.
 *  3. Keep the top K playlists. Each candidate song scores
 *        sum over neighbours that contain it of sim^sharpen
 *     so a song found in several close playlists beats one found in many loose ones.
 *  4. Discovery dial: score / popularity^lambda pushes past the obvious hits.
 *  5. Re-rank for variety: at most `perArtist` songs per artist.
 */
(function (root) {
  'use strict';

  // ---------- song identity across services ----------
  const VERSION_WORDS = /\b(album|single|original mix|remaster(ed)?|remix(ed)?|radio edit|single version|album version|mono|stereo|deluxe|edit|version|live|acoustic|explicit|clean|bonus track|from .*?|feat\.?|ft\.?|featuring|with|prod\.?)\b/;

  function stripAccents(s) {
    return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  }

  function normTitle(t) {
    let s = stripAccents(String(t || '').toLowerCase()).replace(/['’`]/g, '');
    // drop "(feat. X)", "[Remastered 2011]" etc. Keep brackets that look like part of the name.
    s = s.replace(/[\(\[]([^\)\]]*)[\)\]]/g, (m, inner) => (VERSION_WORDS.test(inner) ? ' ' : ' ' + inner + ' '));
    // drop " - Remastered 2009", " - Radio Edit", " - feat. X"
    s = s.replace(/\s[-–—]\s(.*)$/, (m, tail) => (VERSION_WORDS.test(tail) || /\d{4}/.test(tail) ? '' : ' ' + tail));
    s = s.replace(/\b(feat\.?|ft\.?|featuring)\b.*$/, '');
    s = s.replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
    return s;
  }

  function primaryArtist(a) {
    let s = stripAccents(String(a || '').toLowerCase()).replace(/['’`]/g, '');
    s = s.split(/\s*(?:,|;|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bx\b|\bwith\b| & | and | \/ )\s*/)[0] || s;
    s = s.replace(/^the\s+/, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
    return s;
  }

  function songKey(title, artist) {
    const t = normTitle(title), a = primaryArtist(artist);
    return t && a ? a + '|' + t : '';
  }

  // ---------- corpus ----------
  // A corpus is { tracks: [{title, artist, isrc?, spotify?, deezer?}], playlists: [{name, t: [trackIndex...]}] }
  function buildIndex(corpus, opts) {
    opts = opts || {};
    const minLen = opts.minLen || 5, maxLen = opts.maxLen || 1500;
    const tracks = corpus.tracks;
    const keyToId = new Map(), isrcToId = new Map();
    tracks.forEach((tr, i) => {
      const k = tr.key || songKey(tr.title, tr.artist);
      tr.key = k;
      if (k && !keyToId.has(k)) keyToId.set(k, i);
      if (tr.isrc) isrcToId.set(String(tr.isrc).toUpperCase(), i);
    });
    // canonical id per song key so the same song from two albums counts once
    const canon = tracks.map((tr, i) => (tr.key && keyToId.has(tr.key) ? keyToId.get(tr.key) : i));
    const playlists = [];
    for (const p of corpus.playlists) {
      const set = new Set();
      for (const t of p.t) set.add(canon[t]);
      if (set.size < minLen || set.size > maxLen) continue;
      playlists.push({ name: p.name || '', items: Int32Array.from(set), src: p.src || '' });
    }
    // postings in one flat array (CSR): far less memory than a Map of arrays on big archives
    const df = new Int32Array(tracks.length);
    for (const p of playlists) for (const t of p.items) df[t]++;
    const start = new Int32Array(tracks.length + 1);
    for (let i = 0; i < tracks.length; i++) start[i + 1] = start[i] + df[i];
    const flat = new Int32Array(start[tracks.length]), fill = start.slice(0, tracks.length);
    playlists.forEach((p, pi) => { for (const t of p.items) flat[fill[t]++] = pi; });
    const postings = { get: t => (t >= 0 && t < df.length && df[t] ? flat.subarray(start[t], start[t + 1]) : undefined) };
    const N = playlists.length || 1;
    let maxDf = 1;
    for (let i = 0; i < df.length; i++) if (df[i] > maxDf) maxDf = df[i];
    return { tracks, playlists, df, postings, N, maxDf, keyToId, isrcToId };
  }

  // Add a small corpus (live search results) on top of a big prebuilt index without rebuilding it.
  // The base index is left untouched.
  function extendIndex(base, corpus, opts) {
    opts = opts || {};
    const minLen = opts.minLen || 5, maxLen = opts.maxLen || 1500;
    const tracks = base.tracks.slice(), xKey = new Map(), xIsrc = new Map(), map = [];
    for (const tr of corpus.tracks) {
      const k = tr.key || songKey(tr.title, tr.artist);
      let id = tr.isrc ? (xIsrc.get(String(tr.isrc).toUpperCase()) ?? base.isrcToId.get(String(tr.isrc).toUpperCase())) : undefined;
      if (id === undefined && k) id = xKey.get(k) ?? base.keyToId.get(k);
      if (id === undefined) { id = tracks.length; tracks.push(Object.assign({}, tr, { key: k })); }
      else if (id < base.tracks.length && !xKey.has(k)) tracks[id] = Object.assign({}, base.tracks[id], tr.cover ? { cover: tr.cover } : null, tr.preview ? { preview: tr.preview } : null, tr.pop != null ? { pop: tr.pop } : null, tr.link ? { link: tr.link } : null);
      if (k && !xKey.has(k)) xKey.set(k, id);
      if (tr.isrc) xIsrc.set(String(tr.isrc).toUpperCase(), id);
      map.push(id);
    }
    const extra = [];
    for (const p of corpus.playlists) {
      const set = new Set();
      for (const t of p.t) set.add(map[t]);
      if (set.size < minLen || set.size > maxLen) continue;
      extra.push({ name: p.name || '', items: Int32Array.from(set), src: p.src || '' });
    }
    const nb = base.playlists.length, playlists = base.playlists.concat(extra);
    const df = new Int32Array(tracks.length); df.set(base.df);
    const xPost = new Map();
    extra.forEach((p, j) => { for (const t of p.items) { df[t]++; let a = xPost.get(t); if (!a) xPost.set(t, (a = [])); a.push(nb + j); } });
    const postings = { get: t => { const b = base.postings.get(t), x = xPost.get(t); if (!x) return b; if (!b) return x; return Array.from(b).concat(x); } };
    let maxDf = base.maxDf;
    for (const t of xPost.keys()) if (df[t] > maxDf) maxDf = df[t];
    const both = (x, b) => ({ has: k => x.has(k) || b.has(k), get: k => (x.has(k) ? x.get(k) : b.get(k)) });
    return { tracks, playlists, df, postings, N: playlists.length || 1, maxDf, keyToId: both(xKey, base.keyToId), isrcToId: both(xIsrc, base.isrcToId) };
  }

  // Map the user's songs onto corpus ids. Returns {ids:Set, matched:[...], unmatched:[...]}
  function matchUserTracks(index, userTracks) {
    const ids = new Set(), matched = [], unmatched = [];
    for (const u of userTracks) {
      let id;
      if (u.isrc && index.isrcToId.has(String(u.isrc).toUpperCase())) id = index.isrcToId.get(String(u.isrc).toUpperCase());
      if (id === undefined) {
        const k = songKey(u.title, u.artist);
        if (k && index.keyToId.has(k)) id = index.keyToId.get(k);
      }
      if (id === undefined) unmatched.push(u);
      else if (!ids.has(id)) { ids.add(id); matched.push(u); }
    }
    return { ids, matched, unmatched };
  }

  const DEFAULTS = {
    sizeExp: 0.75,    // b: how hard big playlists are penalised (0 = not at all, 1 = fully). 0.7-0.8 tested best
    shrink: 2,        // distrust tiny overlaps
    minOverlap: 2,    // a neighbour must share at least this many songs
    k: 60,            // neighbours used
    sharpen: 2,       // closer neighbours count more
    discovery: 0.2,   // lambda: 0 = popular picks, 1 = deep cuts
    perArtist: 3,     // variety cap
    newArtistsOnly: false,
    limit: 40,
    minSupport: 1,    // song must appear in at least this many neighbours
    useIdf: true
  };

  function recommend(index, userIds, options) {
    const o = Object.assign({}, DEFAULTS, options || {});
    const U = userIds instanceof Set ? userIds : new Set(userIds);
    if (!U.size) return { recs: [], neighbours: [] };
    const idf = t => (o.useIdf ? Math.log(1 + index.N / Math.max(1, index.df[t])) : 1);

    // 1. accumulate overlap per playlist via postings
    const acc = new Map(); // pi -> [weightedOverlap, count]
    let userWeight = 0;
    for (const t of U) {
      const w = idf(t);
      userWeight += w;
      const plist = index.postings.get(t);
      if (!plist) continue;
      for (const pi of plist) {
        const a = acc.get(pi);
        if (a) { a[0] += w; a[1]++; } else acc.set(pi, [w, 1]);
      }
    }
    // 2. similarity with size normalisation + shrinkage
    const uNorm = Math.pow(U.size, 0.5);
    const scored = [];
    for (const [pi, [wo, cnt]] of acc) {
      if (cnt < o.minOverlap) continue;
      if (o.exclude && o.exclude.has(pi)) continue;
      const P = index.playlists[pi];
      if (P.items.length <= cnt) continue; // nothing new to offer
      const sim = (wo / (uNorm * Math.pow(P.items.length, o.sizeExp))) * (cnt / (cnt + o.shrink));
      scored.push({ pi, sim, shared: cnt });
    }
    scored.sort((a, b) => b.sim - a.sim);
    const neigh = scored.slice(0, o.k);

    // 3. candidate scoring
    const userArtists = new Set();
    for (const t of U) userArtists.add(primaryArtist(index.tracks[t].artist));
    const cand = new Map(); // t -> {score, support, via:[]}
    for (const n of neigh) {
      const w = Math.pow(n.sim, o.sharpen);
      for (const t of index.playlists[n.pi].items) {
        if (U.has(t)) continue;
        let c = cand.get(t);
        if (!c) cand.set(t, (c = { t, score: 0, support: 0, via: [] }));
        c.score += w;
        c.support++;
        if (c.via.length < 3) c.via.push(n);
      }
    }
    // 4. discovery dial (popularity penalty) + support filter
    const list = [];
    for (const c of cand.values()) {
      if (c.support < o.minSupport) continue;
      const tr = index.tracks[c.t];
      const art = primaryArtist(tr.artist);
      if (o.newArtistsOnly && userArtists.has(art)) continue;
      const pop = tr.pop != null ? tr.pop : (index.df[c.t] || 1) / index.maxDf; // 0..1 (Deezer rank when live)
      c.final = c.score / Math.pow(pop + 0.01, o.discovery);
      c.artist = art;
      list.push(c);
    }
    list.sort((a, b) => b.final - a.final);
    // 5. variety re-rank
    const perArt = new Map(), out = [];
    for (const c of list) {
      const n = perArt.get(c.artist) || 0;
      if (n >= o.perArtist) continue;
      perArt.set(c.artist, n + 1);
      out.push(c);
      if (out.length >= o.limit) break;
    }
    return {
      recs: out.map(c => ({
        track: index.tracks[c.t], id: c.t, score: c.final, support: c.support,
        via: c.via.map(n => ({ name: index.playlists[n.pi].name, shared: n.shared, size: index.playlists[n.pi].items.length }))
      })),
      neighbours: neigh.map(n => ({ name: index.playlists[n.pi].name, shared: n.shared, size: index.playlists[n.pi].items.length, sim: n.sim, src: index.playlists[n.pi].src }))
    };
  }

  // ---------- importers ----------
  function parseCSV(text) {
    const rows = []; let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  }

  function findCol(header, names) {
    const h = header.map(x => x.trim().toLowerCase());
    for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; }
    for (const n of names) { const i = h.findIndex(x => x.includes(n)); if (i >= 0) return i; }
    return -1;
  }

  // Exportify / TuneMyMusic / Soundiiz CSV, Apple Music "Export Playlist" (.txt, tab separated), or plain lines.
  function parsePlaylistText(text, filename) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/)[0] || '';
    let rows = null;
    if (firstLine.includes('\t')) rows = text.split(/\r?\n/).filter(Boolean).map(l => l.split('\t'));
    else if (/,/.test(firstLine) && /(track|title|name|song)/i.test(firstLine) && /artist/i.test(firstLine)) rows = parseCSV(text);
    if (rows && rows.length > 1) {
      const head = rows[0];
      const ti = findCol(head, ['track name', 'name', 'title', 'track', 'song', 'song name']);
      const ai = findCol(head, ['artist name(s)', 'artist name', 'artist', 'artists']);
      const ii = findCol(head, ['isrc']);
      const si = findCol(head, ['track uri', 'spotify - id', 'spotify id', 'track id']);
      if (ti >= 0 && ai >= 0) {
        return rows.slice(1).map(r => ({
          title: (r[ti] || '').trim(), artist: (r[ai] || '').trim(),
          isrc: ii >= 0 ? (r[ii] || '').trim() : '',
          spotify: si >= 0 ? (r[si] || '').replace('spotify:track:', '').trim() : ''
        })).filter(x => x.title && x.artist);
      }
    }
    // plain lines: "Artist - Title", "Title by Artist", "Title<TAB>Artist"
    const out = [];
    for (let line of text.split(/\r?\n/)) {
      line = line.replace(/^\s*\d+[\.\)]\s*/, '').trim();
      if (!line || /^https?:/.test(line)) continue;
      let m;
      if ((m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/))) out.push({ artist: m[1], title: m[2] });
      else if ((m = line.match(/^(.+?)\s+by\s+(.+)$/i))) out.push({ title: m[1], artist: m[2] });
    }
    return out;
  }

  const api = { normTitle, primaryArtist, songKey, buildIndex, extendIndex, matchUserTracks, recommend, parseCSV, parsePlaylistText, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RecEngine = api;
})(typeof self !== 'undefined' ? self : this);
