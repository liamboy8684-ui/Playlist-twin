{
  const E = window.RecEngine;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CFG = window.PT_CONFIG || {};
  const TILE = ['#ff375f', '#ff9f0a', '#30b0c7', '#5e5ce6', '#34c759', '#bf5af2', '#0a84ff', '#ff6482', '#64d2ff', '#ac8e68'];
  const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  // Real album art only: from Deezer when we have it, nothing otherwise (no fake letter tiles).
  const okCover = u => u && /^https:\/\//.test(u) && !/\/images\/(cover|artist)\/(\/|d41d8cd98f00b204e9800998ecf8427e)/.test(u);
  const tile = t => okCover(t.cover) ? `<span class="tile"><img src="${esc(t.cover)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('empty')"></span>` : '<span class="tile empty"></span>';

  const state = { seed: null, songs: [], keys: new Set(), name: '', exclude: null, live: null, liveFor: '', liveOK: false, index: null, matched: null, last: [] };

  // ---------- archive ----------
  async function loadSeed() {
    const tracks = [], playlists = []; let src = '';
    const take = raw => { // v2 parts share one song list; older files are self-contained
      const off = raw.v === 2 ? 0 : tracks.length; src = raw.source;
      for (const t of raw.tracks) { const o = { title: t[0], artist: t[1] }; if (t[2]) o.isrc = t[2]; if (t[3]) o.spotify = t[3]; tracks.push(o); }
      for (const p of raw.playlists) playlists.push({ name: p[0], t: off ? p[1].map(i => i + off) : p[1], src: 'seed:' + playlists.length });
    };
    const getJson = async f => { const r = await fetch(f); if (!r.ok) throw new Error(f); return r.json(); };
    try { // multi-part archive: data/manifest.json lists the parts. Download in parallel, add in order.
      const man = await getJson('data/manifest.json');
      const jobs = man.parts.map(f => getJson('data/' + f));
      jobs.forEach(j => j.catch(() => {}));
      for (let i = 0; i < jobs.length; i++) {
        $('loadNote').textContent = `Loading ${man.playlists ? man.playlists.toLocaleString() + ' ' : ''}playlists (${i + 1} of ${jobs.length})…`;
        take(await jobs[i]); jobs[i] = null;
      }
      state.seedDemo = false;
    } catch (e) {
      tracks.length = 0; playlists.length = 0;
      for (const f of ['data/corpus.json', 'data/corpus-demo.json']) {
        try { take(await getJson(f)); state.seedDemo = f.includes('demo'); break; } catch (e2) { tracks.length = 0; playlists.length = 0; }
      }
    }
    if (playlists.length) {
      state.seed = { source: src, tracks, playlists };
      $('loadNote').textContent = 'Getting the archive ready…';
      await new Promise(r => setTimeout(r, 30));
      state.seedIndex = E.buildIndex(state.seed);
      state.seed.playlists = null; // the index keeps what it needs
    }
    $('loadNote').textContent = '';
    if (state.seed && state.seed.source === 'pichl') $('foot').textContent = `Archive: ${state.seedIndex.playlists.length.toLocaleString()} playlists from the Spotify Playlists Dataset by Pichl & Zangerle (CC BY 4.0). Live search uses Deezer's public API. Your songs stay in your browser.`;
  }

  // ---------- the song list ----------
  function addSongs(list, name) {
    let added = 0, dupes = 0;
    for (const s of list) {
      const k = E.songKey(s.title, s.artist);
      if (!k) continue;
      if (state.keys.has(k)) { dupes++; continue; }
      state.keys.add(k); state.songs.push({ title: s.title, artist: s.artist, isrc: s.isrc || '', spotify: s.spotify || '', cover: s.cover || '' }); added++;
    }
    if (name && !state.name) state.name = name;
    renderList();
    save();
    return { added, dupes };
  }
  function removeSong(i) {
    const s = state.songs.splice(i, 1)[0];
    if (s) state.keys.delete(E.songKey(s.title, s.artist));
    renderList(); save();
  }
  function clearSongs() { state.songs = []; state.keys = new Set(); state.name = ''; state.exclude = null; renderList(); save(); }

  function renderList() {
    const n = state.songs.length;
    $('count').innerHTML = `${n}<small>${n === 1 ? 'song' : 'songs'}</small>`;
    $('clear').hidden = !n;
    $('listWrap').hidden = !n;
    $('go').disabled = !n;
    $('songs').innerHTML = n ? state.songs.map((s, i) => `<li><div><div class="t">${esc(s.title)}</div><div class="a">${esc(s.artist)}</div></div><button class="x" data-i="${i}" aria-label="Remove ${esc(s.title)}">×</button></li>`).join('')
      : '<li class="empty">Songs you add show up here. Tap × to remove anything read wrong.</li>';
  }
  $('songs').addEventListener('click', e => { const b = e.target.closest('.x'); if (b) removeSong(+b.dataset.i); });
  $('clear').addEventListener('click', clearSongs);
  const note = (msg, bad) => { $('note').textContent = msg; $('note').className = bad ? 'note bad' : 'note'; };
  const addedMsg = (r, what) => note(`Added ${r.added} songs from ${what}.` + (r.dupes ? ` Skipped ${r.dupes} you already had.` : ''), !r.added);

  // ---------- ways in: one big button, then a short list ----------
  const panes = ['w-link', 'w-shots', 'w-file', 'w-paste'];
  const show = id => { $('ways').hidden = !!id; panes.forEach(p => ($(p).hidden = p !== id)); if (id) $(id).scrollIntoView({ block: 'nearest' }); };
  const pick = el => show(el && el.getAttribute ? (el.getAttribute('data-pane') || 'w-link') : el);
  $('wayPlaylist').addEventListener('click', () => show('w-link'));
  document.querySelectorAll('.way').forEach(b => b.addEventListener('click', () => show(b.dataset.pane)));
  document.querySelectorAll('.back').forEach(b => b.addEventListener('click', () => show(null)));
  let toastT;
  const toast = msg => { let t = document.querySelector('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); } t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); };

  // screenshots
  const bar = (el, v) => { el.hidden = false; el.firstElementChild.style.width = Math.round(100 * v) + '%'; };
  async function takeShots(files) {
    files = [...files].filter(f => /^image\//.test(f.type));
    if (!files.length) return;
    files.forEach(f => {
      const url = URL.createObjectURL(f);
      $('thumbs').insertAdjacentHTML('beforeend', `<figure><img src="${url}" alt="Screenshot"><figcaption>reading…</figcaption></figure>`);
    });
    const figs = [...$('thumbs').children].slice(-files.length);
    let i0 = 0;
    const res = await ScreenshotReader.readScreenshots(files, state.songs, (done, total, msg, err, info) => {
      bar($('shotProg'), done / total); $('shotNote').textContent = msg;
      if (info) figs[i0++].querySelector('figcaption').textContent = info.count + ' new';
      if (err) figs[i0++].querySelector('figcaption').textContent = 'unreadable';
    });
    $('shotProg').hidden = true;
    const r = addSongs(res.added, '');
    r.dupes += res.dupes;
    $('shotNote').textContent = res.failed === files.length
      ? 'The screenshot reader couldn’t start in this browser. Try the Type tab, or the hosted copy of the site.'
      : 'Read on your device. Check the list and remove anything that came out wrong.';
    addedMsg(r, files.length === 1 ? 'your screenshot' : `${files.length} screenshots`);
  }
  $('shots').addEventListener('change', e => { takeShots(e.target.files); e.target.value = ''; });
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => takeShots(e.dataTransfer.files));
  document.addEventListener('paste', e => { const f = [...(e.clipboardData || {}).files || []]; if (f.length && f.some(x => /^image\//.test(x.type))) { e.preventDefault(); takeShots(f); } });

  // paste
  $('pasteAdd').addEventListener('click', () => {
    const list = E.parsePlaylistText($('paste').value);
    if (!list.length) { note('Put one song per line, like “Frank Ocean - Pink + White”.', true); return; }
    addedMsg(addSongs(list, ''), 'your list'); $('paste').value = ''; save();
  });

  // file
  async function readText(file) {
    const buf = await file.arrayBuffer(), b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf); // Apple Music export
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
    return new TextDecoder('utf-8').decode(buf);
  }
  async function useFile(f, noteEl) {
    const list = E.parsePlaylistText(await readText(f), f.name);
    noteEl.textContent = list.length ? '' : `Couldn't find song and artist columns in ${f.name}.`;
    if (list.length) { clearSongs(); addedMsg(addSongs(list, f.name.replace(/\.(csv|txt|tsv)$/i, '')), f.name); run(); }
  }
  $('file').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) useFile(f, $('fileNote')); });

  // Spotify link: Spotify won't let small sites read it, so walk people through TuneMyMusic and back.
  const spLinkCheck = async () => {
    const v = ($('spLink').value || '').trim();
    const ok = /open\.spotify\.com\/(intl-[a-z]+\/)?playlist\/[A-Za-z0-9]{22}|spotify:playlist:[A-Za-z0-9]{22}/.test(v);
    $('tmmSteps').hidden = !ok;
    $('spLinkNote').textContent = v && !ok ? 'That doesn’t look like a Spotify playlist link. In Spotify, tap ⋯ › Share › Copy link.' : '';
    if (ok) { try { await navigator.clipboard.writeText(v); $('tmmCopied').textContent = 'Your link is copied, ready to paste there.'; } catch (e) { $('tmmCopied').textContent = ''; } }
  };
  $('spLink').addEventListener('input', spLinkCheck);
  $('spLink').addEventListener('paste', () => setTimeout(spLinkCheck, 0));
  $('tmmFile').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) useFile(f, $('tmmNote')); });

  // sample: a real playlist from the archive, hidden from matching so it can't cheat
  $('sample').addEventListener('click', () => {
    if (!state.seedIndex) { note('The playlist archive is still loading. Try again in a moment.'); return; }
    const idx = state.seedIndex;
    const pool = idx.playlists.map((p, i) => i).filter(i => idx.playlists[i].items.length >= 40).sort(() => Math.random() - 0.5);
    let pi = pool[0], items = [];
    for (const c of pool.slice(0, 60)) {
      const p = idx.playlists[c];
      const sel = [...p.items].sort(() => Math.random() - 0.5).slice(0, Math.round(p.items.length * 0.6));
      const t = E.recommend(idx, new Set(sel), { exclude: new Set([c]) });
      pi = c; items = sel;
      if (t.neighbours.length >= 8 && t.recs.length >= 20) break;
    }
    clearSongs();
    state.exclude = idx.playlists[pi].src;
    addSongs(items.map(i => ({ title: idx.tracks[i].title, artist: idx.tracks[i].artist })), 'Sample');
    note(`Sample: ${items.length} songs from a real playlist called “${idx.playlists[pi].name}”. That playlist is hidden from matching.`);
    run();
  });

  // ---------- pick a playlist (Spotify or Deezer), then "Use this playlist" ----------
  let chosen = null; // {kind, id, name, owned}
  function pickList(ul, items, kind) {
    ul.hidden = !items.length;
    ul.innerHTML = items.map((p, i) => `<li data-i="${i}">${p.image && /^https:\/\//.test(p.image) ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : '<span class="ph0"></span>'}<div><b>${esc(p.name || 'Untitled')}</b><small>${p.size != null ? esc(p.size) + ' songs' : ''}</small></div><span class="ck"></span></li>`).join('');
    ul.onclick = e => {
      const li = e.target.closest('li'); if (!li) return;
      document.querySelectorAll('.pick li').forEach(x => x.classList.toggle('sel', x === li));
      chosen = Object.assign({ kind }, items[+li.dataset.i]);
      $('useBar').hidden = false;
    };
  }
  async function usePlaylist(p) {
    if (!p) return;
    $('usePl').disabled = true; $('usePl').textContent = 'Getting your songs…';
    try {
      const list = p.kind === 'spotify' ? await Live.spotifyPlaylistTracks(spToken, p.id) : await Live.deezerPlaylistTracks(p.id, 1500);
      if (!list.length) throw new Error('That playlist looks empty.');
      clearSongs();
      state.source = p;
      addedMsg(addSongs(list, p.name), p.name || 'your playlist');
      await run();
    } catch (e) { $(p.kind === 'spotify' ? 'spNote' : 'dzNote').textContent = e.message; }
    finally { $('usePl').disabled = false; $('usePl').textContent = 'Use this playlist'; }
  }
  $('usePl').addEventListener('click', () => usePlaylist(chosen));

  $('dzOpen').addEventListener('click', () => { $('dzBox').hidden = false; $('deezerUrl').focus(); });
  $('deezerAdd').addEventListener('click', async () => {
    const v = $('deezerUrl').value || '', pl = v.match(/playlist\/(\d+)/), pr = v.match(/(?:profile|user)\/(\d+)/);
    if (!state.liveOK) { $('dzNote').textContent = 'Deezer links work on the public site.'; return; }
    if (pl) { chosen = { kind: 'deezer', id: pl[1], name: 'Deezer playlist' }; return usePlaylist(chosen); }
    if (!pr) { $('dzNote').textContent = /link\.deezer|page\.link/.test(v) ? 'Open that short link in your browser first, then copy the full deezer.com address.' : 'Paste a link like deezer.com/playlist/1234 or deezer.com/profile/1234.'; return; }
    $('dzNote').textContent = 'Getting your playlists…';
    try {
      const pls = await Live.deezerUserPlaylists(pr[1]);
      $('dzNote').textContent = pls.length ? 'Tap the playlist you want.' : 'No public playlists on that profile.';
      pickList($('dzPick'), pls, 'deezer');
    } catch (e) { $('dzNote').textContent = 'Deezer didn’t answer. Try again in a moment.'; }
  });

  // YouTube Music: public playlists, read with a free API key
  $('ytOpen').addEventListener('click', () => { $('ytBox').hidden = false; $('ytUrl').focus(); });
  $('ytGo').addEventListener('click', async () => {
    const m = ($('ytUrl').value || '').match(/[?&]list=([A-Za-z0-9_-]+)/);
    if (!m) { $('ytNote').textContent = 'Paste a link like music.youtube.com/playlist?list=…'; return; }
    if (!CFG.youtubeApiKey) { $('ytNote').innerHTML = 'YouTube Music links are almost ready. For now, <button class="link" type="button" id="ytShots">use screenshots</button>.'; $('ytShots').onclick = () => show('w-shots'); return; }
    $('ytGo').disabled = true; $('ytNote').textContent = 'Getting your songs…';
    try {
      const list = await Live.youtubePlaylistTracks(CFG.youtubeApiKey, m[1]);
      if (!list.length) throw new Error('That playlist looks empty.');
      clearSongs(); state.source = { kind: 'youtube', id: m[1], name: 'your YouTube Music playlist' };
      addedMsg(addSongs(list, 'YouTube Music playlist'), 'YouTube Music'); $('ytNote').textContent = '';
      await run();
    } catch (e) { $('ytNote').textContent = e.message; }
    finally { $('ytGo').disabled = false; }
  });
  // Apple Music: Apple charges sites to read playlists, so send people to screenshots
  $('amOpen').addEventListener('click', () => { $('amNote').hidden = false; });
  $('amShots').addEventListener('click', () => show('w-shots'));

  $('toFile').addEventListener('click', () => show('w-file'));

  // Spotify
  let spToken = null, spMe = null;
  async function initSpotify() {
    const id = CFG.spotifyClientId;
    if (!id || !state.liveOK) {
      $('spLogin').disabled = true;
      $('spNote').textContent = !state.liveOK ? 'Spotify sign-in works on the public site.' : 'Spotify sign-in is coming soon.';
      return;
    }
    $('spLogin').addEventListener('click', () => Live.spotifyLogin(id));
    try {
      const back = /[?&](code|error)=/.test(location.search);
      if (/[?&]error=/.test(location.search)) { history.replaceState(null, '', location.pathname); show('w-link'); $('spNote').textContent = 'Spotify sign-in was cancelled.'; return; }
      spToken = await Live.spotifyHandleRedirect(id);
      if (!spToken) return;
      if (back) show('w-link');
      $('spLogin').hidden = true;
      $('spNote').textContent = 'Getting your playlists…';
      spMe = await Live.spotifyMe(spToken);
      const pls = await Live.spotifyMyPlaylists(spToken);
      pls.forEach(p => (p.owned = !!spMe && p.owner === spMe.id));
      $('spNote').textContent = pls.length ? 'Tap the playlist you want.' : 'No playlists on this Spotify account yet.';
      pickList($('spPick'), pls, 'spotify');
    } catch (e) {
      $('spLogin').hidden = false;
      $('spNote').innerHTML = e.code === 403
        ? 'Spotify only lets a few invited accounts sign in to small sites like this one. Two easy ways instead: <button class="link" type="button" id="toShots">add screenshots</button> of your playlist, or export it as a file at <a href="https://exportify.app" target="_blank" rel="noopener">exportify.app</a> and add it under File.'
        : esc(e.message);
      const t = $('toShots'); if (t) t.onclick = () => show('w-shots');
    }
  }

  // ---------- + saves a song (adds it straight to your Spotify playlist when you used one) ----------
  const saved = new Map(); // key -> track
  $('recs').addEventListener('click', async e => {
    const b = e.target.closest('.add'); if (!b) return;
    const r = state.last[+b.closest('li').dataset.i]; if (!r) return;
    const t = r.track, k = E.songKey(t.title, t.artist);
    if (saved.has(k)) { saved.delete(k); b.classList.remove('on'); b.textContent = '+'; b.setAttribute('aria-label', 'Save ' + t.title); updateSaved(); return; }
    const src = state.source;
    if (src && src.kind === 'spotify' && src.owned && spToken) {
      b.disabled = true;
      try {
        const uri = t.spotify && /^[A-Za-z0-9]{22}$/.test(t.spotify) ? 'spotify:track:' + t.spotify : await Live.spotifyFindTrack(spToken, t.title, t.artist);
        if (!uri) { toast('Couldn’t find that song on Spotify.'); return; }
        await Live.spotifyAddToPlaylist(spToken, src.id, [uri]);
        toast('Added to ' + (src.name || 'your playlist'));
      } catch (err) { toast(err.code === 403 ? 'Spotify didn’t allow that. Sign in again and try once more.' : 'Couldn’t add it: ' + err.message); return; }
      finally { b.disabled = false; }
    }
    saved.set(k, t); b.classList.add('on'); b.textContent = '✓'; b.setAttribute('aria-label', 'Saved ' + t.title); updateSaved();
  });
  function updateSaved() {
    $('copy').textContent = saved.size ? `Copy ${saved.size} saved song${saved.size > 1 ? 's' : ''}` : 'Copy list';
  }
  $('share').addEventListener('click', async () => {
    $('share').disabled = true; $('share').textContent = 'Sharing…';
    try { await Live.sharedSave(CFG, state.name, (state.source && state.source.kind) || 'other', state.songs); $('share').textContent = 'Shared, thank you'; $('shareNote').textContent = 'Your playlist is now part of the archive. Thanks for helping everyone get better picks.'; }
    catch (e) { $('share').disabled = false; $('share').textContent = 'Share my playlist'; toast(e.message); }
  });
  $('again').addEventListener('click', () => { clearSongs(); state.source = null; $('results').hidden = true; document.body.classList.remove('res'); show(null); window.scrollTo(0, 0); });

  // ---------- run ----------
  function combine(a, b) {
    if (!a || !a.playlists.length) return b && b.playlists.length ? b : null;
    if (!b || !b.playlists.length) return a;
    const off = a.tracks.length;
    return { tracks: a.tracks.concat(b.tracks), playlists: a.playlists.concat(b.playlists.map(p => ({ name: p.name, src: p.src, t: p.t.map(i => i + off) }))) };
  }
  async function run() {
    if (!state.songs.length) return;
    const useLive = $('srcLive').checked && state.liveOK;
    $('go').disabled = true; $('runNote').textContent = '';
    // results are their own screen: switch right away and show progress there
    document.body.classList.add('res'); $('results').hidden = false; window.scrollTo(0, 0);
    const say = msg => { $('loading').hidden = false; $('loading').textContent = msg; };
    $('recs').innerHTML = ''; $('twins').innerHTML = ''; $('stats').textContent = '';
    $('resTitle').textContent = state.name ? `Made for “${state.name}”` : 'Made for your playlist';
    say('Finding your songs…');
    try {
      const sig = state.songs.length + '|' + state.songs.slice(0, 20).map(s => s.title).join();
      if (useLive && state.liveFor !== sig) {
        say('Looking for playlists like yours…');
        state.live = await Live.deezerNeighbourCorpus(state.songs, { playlistName: state.name, budget: 220 }, (v, max) => say(`Looking for playlists like yours… ${Math.round(100 * v / max)}%`));
        state.liveFor = sig;
      }
      if (!state.seedIndex && state.seedJob) { say('Loading the playlist archive…'); await state.seedJob; }
      const empty = { tracks: [], playlists: [], df: new Int32Array(0), postings: { get: () => undefined }, N: 1, maxDf: 1, keyToId: new Map(), isrcToId: new Map() };
      const baseIdx = state.seedIndex || empty;
      const extra = combine(useLive ? state.live : null, state.shared);
      state.index = extra ? E.extendIndex(baseIdx, extra) : baseIdx;
      state.matched = E.matchUserTracks(state.index, state.songs);
      state.excludeSet = state.exclude ? new Set(state.index.playlists.map((p, i) => (p.src === state.exclude ? i : -1)).filter(i => i >= 0)) : null;
      $('loading').hidden = true;
      const canShare = CFG.supabaseUrl && CFG.supabaseKey && !(state.source && state.source.kind === 'spotify') && state.songs.length >= 5 && !String(state.exclude || '').startsWith('seed:');
      $('shareBox').hidden = !canShare; $('shareNote').textContent = 'This helps make our recommendations better. Please share your playlist. Only the song names are shared.'; $('share').disabled = false; $('share').textContent = 'Share my playlist';
      $('plusHint').textContent = state.source && state.source.kind === 'spotify' && state.source.owned ? `Tap + to add a song to “${state.source.name}” on Spotify.` : 'Tap + to save a song you like, then copy your saved songs.';
      render();
    } catch (e) { say('Something went wrong: ' + e.message); }
    finally { $('go').disabled = !state.songs.length; $('runProg').hidden = true; }
  }
  $('go').addEventListener('click', run);

  function opts() { return { discovery: +$('disc').value / 100, perArtist: +$('perArtist').value, newArtistsOnly: $('newOnly').checked, exclude: state.excludeSet, limit: 40 }; }

  function render() {
    const m = state.matched, idx = state.index;
    if (!m || !idx) return;
    let out = E.recommend(idx, m.ids, opts());
    if (out.neighbours.length < 5) out = E.recommend(idx, m.ids, Object.assign(opts(), { minOverlap: 1 }));
    $('stats').textContent = m.ids.size ? `${out.neighbours.length} playlist twins found · ${out.recs.length} new songs` : '';
    const max = out.recs[0] ? out.recs[0].score : 1;
    $('recs').innerHTML = !m.ids.size
      ? `<li class="empty">None of your songs are in the ${idx.playlists.length.toLocaleString()} playlists searched yet. ${state.liveOK ? 'Turn on live Deezer search or add more songs.' : (state.seedDemo ? 'The starter archive is small and ends in 2020.' : 'The archive mostly covers songs up to about 2015.') + ' The hosted site also searches Deezer live for newer music.'}</li>`
      : out.recs.length ? out.recs.map((r, i) => {
        const t = r.track, q = encodeURIComponent(t.artist + ' ' + t.title), k = E.songKey(t.title, t.artist), on = saved.has(k);
        const src = state.source && state.source.kind;
        const href = src === 'youtube' ? 'https://music.youtube.com/search?q=' + q : (t.spotify && /^[A-Za-z0-9]{22}$/.test(t.spotify) ? 'https://open.spotify.com/track/' + t.spotify : 'https://open.spotify.com/search/' + q);
        const pv = t.preview && /^https:\/\//.test(t.preview);
        return `<li data-i="${i}">${tile(t)}<a class="song" href="${esc(href)}" target="_blank" rel="noopener"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span><small>In ${r.support} of your twins</small></a><button class="play" type="button"${pv ? ` data-src="${esc(t.preview)}"` : ' hidden'} aria-label="Play preview">▶</button><button class="add${on ? ' on' : ''}" type="button" aria-label="${on ? 'Saved' : 'Save'} ${esc(t.title)}">${on ? '✓' : '+'}</button></li>`;
      }).join('') : '<li class="empty">No new songs with these settings. Raise songs per artist or turn off “only artists I don’t have”.</li>';
    const top = out.neighbours[0] ? out.neighbours[0].sim : 1;
    $('twins').innerHTML = out.neighbours.slice(0, 8).map(n => `<li><div class="top"><b>${n.src && /^https:\/\//.test(n.src) ? `<a href="${esc(n.src)}" target="_blank" rel="noopener">${esc(n.name || 'Untitled')}</a>` : esc(n.name || 'Untitled')}</b><span>${n.shared} of ${n.size} shared</span></div><div class="meter"><i style="width:${Math.max(4, Math.round(100 * n.sim / top))}%"></i></div></li>`).join('') || '<li class="hint">No close twins yet.</li>';
    state.last = out.recs;
    enrich(out.recs);
  }

  // Fill in real covers and previews from Deezer (public site only).
  let enrichRun = 0;
  async function enrich(recs) {
    if (!state.liveOK || !Live.deezerLookup) return;
    const run = ++enrichRun;
    const rows = [...document.querySelectorAll('#recs li[data-i]')];
    await Promise.all(rows.map(async li => {
      const r = recs[+li.dataset.i]; if (!r) return;
      const t = r.track;
      if (!okCover(t.cover) || !t.preview) {
        const x = await Live.deezerLookup(t.title, t.artist);
        if (x) { if (!okCover(t.cover)) t.cover = x.cover; t.preview = t.preview || x.preview; }
      }
      if (run !== enrichRun) return;
      const tl = li.querySelector('.tile');
      if (tl && okCover(t.cover) && tl.classList.contains('empty')) { tl.classList.remove('empty'); tl.innerHTML = `<img src="${esc(t.cover)}" alt="" onerror="this.parentNode.classList.add('empty')">`; }
      const pb = li.querySelector('.play');
      if (pb && pb.hidden && t.preview && /^https:\/\//.test(t.preview)) { pb.dataset.src = t.preview; pb.hidden = false; }
    }));
  }

  ['disc', 'perArtist', 'newOnly'].forEach(id => $(id).addEventListener('input', () => {
    const d = +$('disc').value;
    $('discLabel').textContent = d < 15 ? 'Familiar' : d < 45 ? 'Balanced' : 'Niche';
    $('paLabel').textContent = $('perArtist').value;
    render(); save();
  }));
  $('srcLive').addEventListener('change', () => state.index && run());

  let audio;
  $('recs').addEventListener('click', e => {
    const b = e.target.closest('.play'); if (!b) return;
    if (audio && audio.dataset.src === b.dataset.src && !audio.paused) { audio.pause(); b.textContent = '▶'; return; }
    if (audio) audio.pause();
    document.querySelectorAll('.play').forEach(x => (x.textContent = '▶'));
    audio = new Audio(b.dataset.src); audio.dataset.src = b.dataset.src;
    audio.play().then(() => (b.textContent = '❚❚')).catch(() => {});
    audio.onended = () => (b.textContent = '▶');
  });

  $('copy').addEventListener('click', async () => {
    const txt = (saved.size ? [...saved.values()] : state.last.map(r => r.track)).map(t => t.artist + ' - ' + t.title).join('\n');
    try { await navigator.clipboard.writeText(txt); $('copy').textContent = 'Copied'; }
    catch (e) { $('copyBox').hidden = false; $('copyBox').value = txt; $('copyBox').select(); }
    setTimeout(updateSaved, 1800);
  });

  // ---------- keep work across page updates ----------
  const hot = window.claude && window.claude.hot;
  function save() { if (hot) hot.snapshot(() => ({ songs: state.songs.map(s => ({ title: s.title, artist: s.artist, isrc: s.isrc, spotify: s.spotify })), name: state.name, exclude: state.exclude, paste: $('paste').value, disc: $('disc').value, perArtist: $('perArtist').value, newOnly: $('newOnly').checked })); }
  $('paste').addEventListener('input', save);

  async function start(d) {
    d = d || {};
    if (d.disc) $('disc').value = d.disc;
    if (d.perArtist) $('perArtist').value = d.perArtist;
    if (d.newOnly) $('newOnly').checked = true;
    if (d.paste) $('paste').value = d.paste;
    $('disc').dispatchEvent(new Event('input'));
    const seedJob = state.seedJob = loadSeed().catch(e => { $('loadNote').textContent = 'The playlist archive could not load: ' + e.message; });
    if (typeof Live !== 'undefined' && Live.sharedLoad) Live.sharedLoad(CFG).then(c => { state.shared = c; }).catch(() => {});
    state.liveOK = typeof Live !== 'undefined' && await Live.deezerAvailable();
    $('srcLive').disabled = !state.liveOK; $('srcLive').checked = state.liveOK;
    $('liveWrap').classList.toggle('off', !state.liveOK);
    $('liveWrap').title = state.liveOK ? '' : 'Live search works on the hosted site';
    if (d.songs && d.songs.length) { addSongs(d.songs, d.name); state.exclude = d.exclude || null; }
    initSpotify();
    await seedJob;
  }
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data || {});
}
