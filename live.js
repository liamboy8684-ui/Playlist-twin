/*
 * Live sources for the hosted site (GitHub Pages, Netlify, your own domain).
 * These need the open internet, so they are switched off inside the claude.ai preview.
 *
 *  - Deezer public API (no key, no login): search public playlists, read their songs.
 *    Used to find "playlist twins" live, so the site works with zero users and no archive.
 *  - Spotify login (PKCE, no server): reads YOUR OWN playlists. Since Feb 2026 Spotify only
 *    returns playlist contents for the signed-in user's own playlists, and a development-mode
 *    app works for its Premium owner plus up to 5 added users.
 */
(function (root) {
  'use strict';

  // ---------------- Deezer (JSONP, because the API sends no CORS headers) ----------------
  let cbN = 0, active = 0;
  const queue = [];
  const MAX_ACTIVE = 6, GAP_MS = 120; // stays under Deezer's 50 requests / 5 s
  let last = 0;

  function jsonp(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      queue.push({ url, resolve, reject, timeoutMs: timeoutMs || 12000 });
      pump();
    });
  }
  function pump() {
    while (active < MAX_ACTIVE && queue.length) {
      const wait = Math.max(0, last + GAP_MS - Date.now());
      if (wait > 0) { setTimeout(pump, wait); return; }
      last = Date.now();
      const job = queue.shift();
      active++;
      const name = '__dz' + (++cbN);
      const s = document.createElement('script');
      let done = false;
      const finish = (err, data) => {
        if (done) return; done = true; active--;
        delete root[name]; s.remove(); clearTimeout(timer);
        err ? job.reject(err) : job.resolve(data);
        pump();
      };
      const timer = setTimeout(() => finish(new Error('timeout')), job.timeoutMs);
      root[name] = data => (data && data.error ? finish(new Error(data.error.message || 'deezer error')) : finish(null, data));
      s.onerror = () => finish(new Error('blocked'));
      s.src = job.url + (job.url.includes('?') ? '&' : '?') + 'output=jsonp&callback=' + name;
      document.head.appendChild(s);
    }
  }

  const DZ = 'https://api.deezer.com';

  async function deezerAvailable() {
    try { await jsonp(DZ + '/search/playlist?q=test&limit=1', 6000); return true; } catch (e) { return false; }
  }

  function dzTrack(t) {
    return {
      title: t.title, artist: t.artist && t.artist.name, isrc: t.isrc || '',
      deezer: t.id, link: t.link, preview: t.preview || '',
      cover: dzCover(t), pop: typeof t.rank === 'number' && t.rank > 0 ? Math.min(1, t.rank / 1e6) : null
    };
  }

  async function deezerPlaylistTracks(id, max) {
    max = max || 1000;
    const out = [];
    let url = DZ + '/playlist/' + encodeURIComponent(id) + '/tracks?limit=' + Math.min(max, 1000);
    while (url && out.length < max) {
      const page = await jsonp(url.replace(/[&?](output|callback)=[^&]*/g, ''));
      for (const t of page.data || []) if (t && t.title && t.artist) out.push(dzTrack(t));
      url = page.next || null;
    }
    return out;
  }

  async function deezerSearchPlaylists(q, limit) {
    const r = await jsonp(DZ + '/search/playlist?q=' + encodeURIComponent(q) + '&limit=' + (limit || 50));
    return (r.data || []).map(p => ({ id: p.id, name: p.title, size: p.nb_tracks }));
  }

  /*
   * Find candidate playlists for a user's songs, fetch them, and return a corpus.
   * Round 1: search by the user's most common artists (and the playlist's own name).
   * Round 2 ("snowball"): search again using the titles of the best matches from round 1,
   *          which reaches playlists named by mood or scene rather than by artist.
   */
  async function deezerNeighbourCorpus(userTracks, opts, onProgress) {
    opts = opts || {};
    const E = root.RecEngine;
    const budget = opts.budget || 220;
    const counts = new Map();
    for (const t of userTracks) {
      const a = (t.artist || '').split(/,|;| feat\.? | & /i)[0].trim();
      if (a) counts.set(a, (counts.get(a) || 0) + 1);
    }
    const artists = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, opts.artistQueries || 14).map(x => x[0]);
    const queries = artists.slice();
    if (opts.playlistName) queries.unshift(opts.playlistName);

    const seen = new Map(); // id -> {id,name,size,hits}
    const collect = list => list.forEach(p => {
      if (!p.size || p.size < 8 || p.size > 1500) return;
      const s = seen.get(p.id); if (s) s.hits++; else seen.set(p.id, Object.assign({ hits: 1 }, p));
    });
    let step = 0; const total = () => queries.length + budget;
    const tick = msg => onProgress && onProgress(++step, total(), msg);

    await Promise.all(queries.map(q => deezerSearchPlaylists(q, 50).then(collect).catch(() => {}).then(() => tick('Searching playlists for “' + q + '”'))));

    const tracks = [], keyToIdx = new Map(), playlists = [];
    const addPlaylist = (name, list, src) => {
      const ids = [];
      for (const t of list) {
        const k = E.songKey(t.title, t.artist); if (!k) continue;
        let i = keyToIdx.get(k);
        if (i === undefined) { i = tracks.length; keyToIdx.set(k, i); tracks.push(t); }
        ids.push(i);
      }
      playlists.push({ name, t: ids, src });
    };
    const fetchSome = async (cands, n) => {
      const pick = cands.slice(0, n);
      await Promise.all(pick.map(p => deezerPlaylistTracks(p.id, 1000).then(list => {
        p.fetched = true; addPlaylist(p.name, list, 'https://www.deezer.com/playlist/' + p.id);
      }).catch(() => {}).then(() => tick('Reading “' + p.name + '”'))));
    };
    const ranked = () => [...seen.values()].filter(p => !p.fetched).sort((a, b) => b.hits - a.hits || a.size - b.size);
    const firstN = Math.round(budget * 0.65);
    await fetchSome(ranked(), firstN);

    // snowball on the titles of the best matches so far
    const userKeys = new Set(userTracks.map(t => E.songKey(t.title, t.artist)).filter(Boolean));
    const quick = playlists.map(p => ({ p, o: p.t.filter(i => userKeys.has(tracks[i].key || E.songKey(tracks[i].title, tracks[i].artist))).length / Math.pow(p.t.length || 1, 0.75) }))
      .sort((a, b) => b.o - a.o).slice(0, 6).map(x => x.p.name).filter(n => n && n.length > 2);
    const extra = [...new Set(quick.map(n => n.toLowerCase()))].filter(n => !queries.map(q => q.toLowerCase()).includes(n));
    queries.push(...extra);
    await Promise.all(extra.map(q => deezerSearchPlaylists(q, 50).then(collect).catch(() => {}).then(() => tick('Searching playlists for “' + q + '”'))));
    await fetchSome(ranked(), budget - firstN);
    return { tracks, playlists };
  }

  // Real cover art and a 30-second preview for one song, from Deezer's public search.
  const lookCache = new Map();
  // Deezer's stand-in picture for tracks with no cover art (an empty image id) counts as no cover.
  // Deezer shows a grey stand-in instead of the art when a cover's content rating is unknown (2), so skip those too.
  const dzCover = x => (x && x.explicit_content_cover === 2 ? '' : realCover(x && x.album && (x.album.cover_medium || x.album.cover_small)));
  const realCover = u => (u && /^https:\/\//.test(u) && !/\/images\/(cover|artist)\/(\/|d41d8cd98f00b204e9800998ecf8427e)/.test(u) ? u : '');
  function itunesLookup(t, a) {
    return jsonp('https://itunes.apple.com/search?entity=song&limit=1&term=' + encodeURIComponent(a + ' ' + t), 6000).then(r => {
      const x = r && r.results && r.results[0];
      return x ? { cover: realCover((x.artworkUrl100 || '').replace('100x100bb', '300x300bb')), preview: /^https:\/\//.test(x.previewUrl || '') ? x.previewUrl : '' } : null;
    }).catch(() => null);
  }
  function deezerLookup(title, artist) {
    const k = (artist + '|' + title).toLowerCase();
    if (!lookCache.has(k)) {
      const t = String(title).replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s+-\s+.*$/, '').trim();
      const a = String(artist).split(/,|;| feat\.? | & /i)[0].trim();
      const q = 'artist:"' + a.replace(/"/g, '') + '" track:"' + t.replace(/"/g, '') + '"';
      const plain = (a + ' ' + t).replace(/['’‘`"]/g, ' ');
      lookCache.set(k, jsonp(DZ + '/search?q=' + encodeURIComponent(q) + '&limit=1').catch(() => null).then(async r => {
        let x = r && r.data && r.data[0];
        if (!x) { const r2 = await jsonp(DZ + '/search?q=' + encodeURIComponent(plain) + '&limit=1').catch(() => null); x = r2 && r2.data && r2.data[0]; const low = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, ''); if (x && !(low(x.artist && x.artist.name).includes(low(a).slice(0, 6)) || low(a).includes(low(x.artist && x.artist.name)))) x = null; } // plain search copes with ’ vs ' and small spelling gaps
        let out = x ? { cover: dzCover(x), preview: x.preview || '', link: x.link || '' } : { cover: '', preview: '', link: '' };
        if (!out.cover || !out.preview) { // fill gaps from Apple's free iTunes search (covers and 30-second previews)
          const y = await itunesLookup(t, a);
          if (y) out = { cover: out.cover || y.cover, preview: out.preview || y.preview, link: out.link };
        }
        return out.cover || out.preview ? out : null;
      }));
    }
    return lookCache.get(k);
  }

  async function deezerUserPlaylists(userId) {
    const out = []; let url = DZ + '/user/' + encodeURIComponent(userId) + '/playlists?limit=100';
    for (let n = 0; url && n < 5; n++) {
      const j = await jsonp(url.replace(/[&?](output|callback)=[^&]*/g, ''));
      if (j && j.error) throw new Error(j.error.message || 'Deezer error');
      for (const p of (j && j.data) || []) out.push({ id: String(p.id), name: p.title, size: p.nb_tracks, image: p.picture_medium || p.picture_small || '' });
      url = j && j.next;
    }
    return out;
  }

  // ---------------- Shared playlists (opt-in, stored in the site owner's free Supabase table) ----------------
  function sbHeaders(cfg) { const h = { apikey: cfg.supabaseKey, 'Content-Type': 'application/json' }; if (!/^sb_/.test(cfg.supabaseKey)) h.Authorization = 'Bearer ' + cfg.supabaseKey; return h; } // new sb_ keys go in apikey only
  async function sharedLoad(cfg, max) {
    if (!cfg.supabaseUrl || !cfg.supabaseKey) return null;
    const r = await fetch(cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/shared_playlists?select=id,name,songs&order=id.desc&limit=' + (max || 5000), { headers: sbHeaders(cfg) });
    if (!r.ok) throw new Error('Shared playlists error ' + r.status);
    const rows = await r.json(), tracks = [], keyIdx = new Map(), playlists = [];
    for (const row of rows) {
      const t = [];
      for (const s of Array.isArray(row.songs) ? row.songs : []) {
        if (!Array.isArray(s) || !s[0]) continue;
        const tr = { title: String(s[0]).slice(0, 200), artist: String(s[1] || '').slice(0, 200) }, k = root.RecEngine.songKey(tr.title, tr.artist);
        let i = keyIdx.get(k); if (i === undefined) { i = tracks.length; keyIdx.set(k, i); tracks.push(tr); }
        t.push(i);
      }
      if (t.length >= 5) playlists.push({ name: String(row.name || 'Shared playlist').slice(0, 100), t, src: 'shared:' + row.id });
    }
    return { tracks, playlists };
  }
  async function sharedSave(cfg, name, source, songs) {
    const body = JSON.stringify({ name: String(name || 'Shared playlist').slice(0, 100), source, songs: songs.slice(0, 500).map(s => [String(s.title).slice(0, 200), String(s.artist || '').slice(0, 200)]) });
    const r = await fetch(cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/shared_playlists', { method: 'POST', headers: Object.assign(sbHeaders(cfg), { Prefer: 'return=minimal' }), body });
    if (!r.ok) throw new Error('Couldn’t share (' + r.status + ')');
  }

  // ---------------- YouTube Music (public playlists, YouTube Data API key) ----------------
  const YT_JUNK = /\s*[\(\[][^\)\]]*(official|video|audio|lyric|visualizer|visualiser|hd|4k|mv|m\/v|explicit|clean)[^\)\]]*[\)\]]/ig;
  function ytSong(sn) {
    let title = String(sn.title || '').replace(YT_JUNK, '').trim(), artist = String(sn.videoOwnerChannelTitle || '').replace(/\s+-\s+Topic$/i, '').replace(/VEVO$/i, '').trim();
    const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (m && !/\s-\sTopic$/i.test(sn.videoOwnerChannelTitle || '')) {
      const low = x => x.toLowerCase().replace(/[^a-z0-9]/g, ''), ch = low(artist), a = low(m[1]), b = low(m[2]);
      // "Song - Artist" when the right side names the channel, otherwise the usual "Artist - Song"
      if (ch && (b.includes(ch) || ch.includes(b.split(/feat|ft|,|&/)[0] || '\u0000')) && !(a.includes(ch))) { title = m[1].trim(); artist = m[2].trim(); }
      else { artist = m[1].trim(); title = m[2].trim(); }
    }
    return title && !/^(deleted|private) video$/i.test(title) ? { title, artist } : null;
  }
  async function youtubePlaylistTracks(key, id, max) {
    const out = []; let page = '';
    for (let n = 0; n < 20; n++) {
      const r = await fetch('https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=' + encodeURIComponent(id) + '&key=' + encodeURIComponent(key) + (page ? '&pageToken=' + page : ''));
      if (r.status === 404) throw new Error('YouTube couldn’t find that playlist. Make sure it’s public or unlisted.');
      if (!r.ok) throw new Error('YouTube error ' + r.status);
      const j = await r.json();
      for (const it of j.items || []) { const t = ytSong(it.snippet || {}); if (t) out.push(t); }
      page = j.nextPageToken; if (!page || out.length >= (max || 1000)) break;
    }
    return out;
  }

  // ---------------- Spotify (Authorization Code with PKCE, browser only) ----------------
  const SP_SCOPES = 'playlist-read-private playlist-read-collaborative playlist-modify-public playlist-modify-private';
  function b64url(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function redirectUri() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

  async function spotifyLogin(clientId) {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem('sp_verifier', verifier);
    const p = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), code_challenge_method: 'S256', code_challenge: challenge, scope: SP_SCOPES });
    location.href = 'https://accounts.spotify.com/authorize?' + p;
  }

  async function spotifyHandleRedirect(clientId) {
    const q = new URLSearchParams(location.search);
    const code = q.get('code');
    if (!code) return sessionStorage.getItem('sp_token');
    const body = new URLSearchParams({ client_id: clientId, grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: sessionStorage.getItem('sp_verifier') || '' });
    const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    history.replaceState(null, '', location.pathname);
    if (!r.ok) throw new Error('Spotify sign-in failed (' + r.status + ')');
    const j = await r.json();
    sessionStorage.setItem('sp_token', j.access_token);
    return j.access_token;
  }

  const spErr = (msg, code) => Object.assign(new Error(msg), { code });
  async function spCall(token, url, init) {
    const r = await fetch(url.startsWith('http') ? url : 'https://api.spotify.com/v1' + url, Object.assign({}, init, { headers: Object.assign({ Authorization: 'Bearer ' + token }, init && init.body ? { 'Content-Type': 'application/json' } : {}) }));
    if (r.status === 401) { sessionStorage.removeItem('sp_token'); throw spErr('Your Spotify sign-in ran out. Tap Continue with Spotify again.', 401); }
    if (r.status === 403) throw spErr('Spotify refused this account.', 403);
    if (!r.ok) throw spErr('Spotify error ' + r.status, r.status);
    return r.status === 204 ? {} : r.json();
  }
  const spGet = (token, url) => spCall(token, url);

  async function spotifyMe(token) { const j = await spGet(token, '/me'); return { id: j.id, name: j.display_name || j.id }; }

  async function spotifyMyPlaylists(token) {
    const out = []; let url = '/me/playlists?limit=50';
    while (url) {
      const j = await spGet(token, url);
      for (const p of j.items || []) if (p) out.push({ id: p.id, name: p.name, size: (p.items || p.tracks || {}).total, owner: p.owner && p.owner.id, image: p.images && p.images.length ? p.images[p.images.length > 1 ? 1 : 0].url : '' });
      url = j.next;
    }
    return out;
  }

  async function spotifyFindTrack(token, title, artist) {
    const clean = x => String(x || '').replace(/["]/g, ' ').replace(/\s+-\s+.*$/, '').trim();
    for (const q of [`track:"${clean(title)}" artist:"${clean(artist).split(',')[0]}"`, clean(title) + ' ' + clean(artist).split(',')[0]]) {
      const j = await spGet(token, '/search?type=track&limit=5&q=' + encodeURIComponent(q));
      const t = j.tracks && j.tracks.items && j.tracks.items[0];
      if (t && t.uri) return t.uri;
    }
    return null;
  }

  async function spotifyAddToPlaylist(token, playlistId, uris) {
    const body = JSON.stringify({ uris });
    try { return await spCall(token, '/playlists/' + playlistId + '/items', { method: 'POST', body }); }
    catch (e) { if (e.code === 404) return spCall(token, '/playlists/' + playlistId + '/tracks', { method: 'POST', body }); throw e; }
  }

  async function spotifyPlaylistTracks(token, id) {
    const out = []; let url = '/playlists/' + id + '/items?limit=50';
    while (url) {
      const j = await spGet(token, url);
      for (const it of j.items || []) {
        const t = it && (it.item || it.track); if (!t || t.type === 'episode' || !t.name) continue;
        out.push({ title: t.name, artist: (t.artists || []).map(a => a.name).join(', '), isrc: (t.external_ids || {}).isrc || '', spotify: t.id });
      }
      url = j.next;
    }
    return out;
  }

  root.Live = { deezerAvailable, deezerLookup, deezerPlaylistTracks, deezerSearchPlaylists, deezerNeighbourCorpus, deezerUserPlaylists, youtubePlaylistTracks, sharedLoad, sharedSave, spotifyLogin, spotifyHandleRedirect, spotifyMe, spotifyMyPlaylists, spotifyPlaylistTracks, spotifyFindTrack, spotifyAddToPlaylist };
})(typeof self !== 'undefined' ? self : this);
