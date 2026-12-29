{
  const E = window.RecEngine;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CFG = window.PT_CONFIG || {};
  const TILE = ['#ff375f', '#ff9f0a', '#30b0c7', '#5e5ce6', '#34c759', '#bf5af2', '#0a84ff', '#ff6482', '#64d2ff', '#ac8e68'];
  const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  // Real album art only: from Deezer when we have it, nothing otherwise (no fake letter tiles).
  const tile = t => t.cover && /^https:\/\//.test(t.cover) ? `<span class="tile"><img src="${esc(t.cover)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('empty')"></span>` : '<span class="tile empty"></span>';

  const state = { seed: null, songs: [], keys: new Set(), name: '', exclude: null, live: null, liveFor: '', liveOK: false, index: null, matched: null, last: [] };

  // ---------- archive ----------
  async function loadSeed() {
    const fromRaw = raws => {
      const tracks = [], playlists = []; let src = '';
      for (const raw of raws) {
        const off = tracks.length; src = raw.source;
        for (const t of raw.tracks) tracks.push({ title: t[0], artist: t[1], isrc: t[2] || '', spotify: t[3] || '' });
        for (const p of raw.playlists) playlists.push({ name: p[0], t: p[1].map(i => i + off), src: 'seed:' + playlists.length });
      }
      return { source: src, tracks, playlists };
    };
    const getJson = async f => { const r = await fetch(f); if (!r.ok) throw new Error(f); return r.json(); };
    try { // multi-part archive: data/manifest.json lists the parts
      const man = await getJson('data/manifest.json');
      let done = 0;
      const raws = await Promise.all(man.parts.map(f => getJson('data/' + f).then(r => { done++; $('runNote').textContent = done < man.parts.length ? `Loading playlist archive (${done} of ${man.parts.length})…` : ''; return r; })));
      state.seed = fromRaw(raws); state.seedDemo = false;
    } catch (e) {
      for (const f of ['data/corpus.json', 'data/corpus-demo.json']) {
        try { state.seed = fromRaw([await getJson(f)]); state.seedDemo = f.includes('demo'); break; } catch (e2) { /* next */ }
      }
    }
    if (state.seed && state.seed.source === 'pichl') $('foot').textContent = `Archive: ${state.seed.playlists.length.toLocaleString()} playlists from the Spotify Playlists Dataset by Pichl & Zangerle (CC BY 4.0). Live search uses Deezer's public API. Your songs stay in your browser.`;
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

  // ---------- ways in ----------
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const pick = t => { tabs.forEach(x => x.setAttribute('aria-selected', x === t ? 'true' : 'false')); document.querySelectorAll('[role=tabpanel]').forEach(p => (p.hidden = p.id !== t.getAttribute('aria-controls'))); };
  tabs.forEach(t => t.addEventListener('click', () => pick(t)));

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
  $('file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    const list = E.parsePlaylistText(await readText(f), f.name);
    $('fileNote').textContent = list.length ? '' : `Couldn't find song and artist columns in ${f.name}.`;
    if (list.length) addedMsg(addSongs(list, f.name.replace(/\.(csv|txt|tsv)$/i, '')), f.name);
    e.target.value = '';
  });

  // sample: a real playlist from the archive, hidden from matching so it can't cheat
  $('sample').addEventListener('click', () => {
    if (!state.seed) return;
    const idx = state.seedIndex || (state.seedIndex = E.buildIndex(state.seed));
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

  // Deezer link
  $('deezerAdd').addEventListener('click', async () => {
    const m = ($('deezerUrl').value || '').match(/playlist\/(\d+)/);
    if (!m) { note('Paste a Deezer playlist link like deezer.com/playlist/1234567.', true); return; }
    if (!state.liveOK) { note('Deezer links work on the hosted site, not in this preview.', true); return; }
    note('Reading the Deezer playlist…');
    try { addedMsg(addSongs(await Live.deezerPlaylistTracks(m[1], 1500), 'Deezer playlist'), 'Deezer'); }
    catch (e) { note('Deezer didn’t answer: ' + e.message, true); }
  });

  // Spotify playlist links. Since Feb 2026 Spotify only lets a site read the signed-in person's own playlists,
  // so a link works after "Continue with Spotify" (for your own playlists); otherwise we explain the 1-minute workaround.
  $('spUrlGo').addEventListener('click', async () => {
    const m = ($('spUrl').value || '').match(/playlist[\/:]([A-Za-z0-9]{22})/);
    const out = $('spUrlNote');
    if (!m) { out.textContent = 'That doesn’t look like a Spotify playlist link. In Spotify, tap ⋯ › Share › Copy link.'; return; }
    let token = null; try { token = sessionStorage.getItem('sp_token'); } catch (e) {}
    if (token && state.liveOK) {
      out.textContent = 'Reading the playlist from Spotify…';
      try {
        const list = await Live.spotifyPlaylistTracks(token, m[1]);
        if (list.length) { out.textContent = ''; addedMsg(addSongs(list, 'Spotify playlist'), 'Spotify'); return; }
      } catch (e) { /* fall through to the workaround */ }
    }
    out.innerHTML = 'Spotify only lets websites read playlists you sign in to. Quickest way: open <a href="https://exportify.app" target="_blank" rel="noopener">exportify.app</a>, sign in, tap Export next to this playlist, then upload the file in the <b>File</b> tab. Or screenshot the playlist and use <b>Screenshots</b>.';
  });

  // Spotify
  async function initSpotify() {
    const id = CFG.spotifyClientId;
    if (!id || !state.liveOK) {
      $('spLogin').disabled = true;
      $('spNote').textContent = !state.liveOK ? 'Spotify sign-in works on the public site. Here, use screenshots or an exportify.app file.' : 'Spotify sign-in is coming soon. For now, paste a link above or use screenshots.';
      return;
    }
    $('spLogin').addEventListener('click', () => Live.spotifyLogin(id));
    try {
      const token = await Live.spotifyHandleRedirect(id);
      if (!token) return;
      $('spLogin').hidden = true;
      const pls = await Live.spotifyMyPlaylists(token);
      $('spPick').hidden = false;
      $('spPick').innerHTML = '<option value="">Pick one of your playlists</option>' + pls.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.size ?? '?')})</option>`).join('');
      $('spPick').onchange = async () => {
        const o = $('spPick').selectedOptions[0]; if (!o.value) return;
        note('Reading your Spotify playlist…');
        addedMsg(addSongs(await Live.spotifyPlaylistTracks(token, o.value), o.textContent.replace(/\s\(\d+\)$/, '')), 'Spotify');
      };
      pick($('tab-link'));
    } catch (e) { $('spNote').textContent = e.message; }
  }

  // ---------- run ----------
  async function run() {
    if (!state.songs.length) return;
    const useLive = $('srcLive').checked && state.liveOK;
    $('go').disabled = true; $('runNote').textContent = '';
    try {
      const sig = state.songs.length + '|' + state.songs.slice(0, 20).map(s => s.title).join();
      if (useLive && state.liveFor !== sig) {
        $('runNote').textContent = 'Looking for playlist twins on Deezer…';
        state.live = await Live.deezerNeighbourCorpus(state.songs, { playlistName: state.name, budget: 220 }, (v, max, msg) => { bar($('runProg'), v / max); if (msg) $('runNote').textContent = msg; });
        state.liveFor = sig;
      }
      const tracks = [], playlists = [];
      const add = c => { const off = tracks.length; for (const t of c.tracks) tracks.push(Object.assign({}, t)); for (const p of c.playlists) playlists.push({ name: p.name, src: p.src, t: p.t.map(i => i + off) }); };
      if (useLive && state.live) add(state.live); // first, so its covers and previews win
      if (state.seed) add(state.seed);
      state.index = E.buildIndex({ tracks, playlists });
      state.matched = E.matchUserTracks(state.index, state.songs);
      state.excludeSet = state.exclude ? new Set(state.index.playlists.map((p, i) => (p.src === state.exclude ? i : -1)).filter(i => i >= 0)) : null;
      $('results').hidden = false;
      render();
      $('results').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      $('runNote').textContent = '';
    } catch (e) { $('runNote').textContent = 'Something went wrong: ' + e.message; }
    finally { $('go').disabled = !state.songs.length; $('runProg').hidden = true; }
  }
  $('go').addEventListener('click', run);

  function opts() { return { discovery: +$('disc').value / 100, perArtist: +$('perArtist').value, newArtistsOnly: $('newOnly').checked, exclude: state.excludeSet, limit: 40 }; }

  function render() {
    const m = state.matched, idx = state.index;
    if (!m || !idx) return;
    let out = E.recommend(idx, m.ids, opts());
    if (out.neighbours.length < 5) out = E.recommend(idx, m.ids, Object.assign(opts(), { minOverlap: 1 }));
    $('stats').innerHTML = [
      [`${m.ids.size}/${state.songs.length}`, 'of your songs found'],
      [out.neighbours.length, 'twin playlists'],
      [out.recs.length, 'new songs']
    ].map(([b, s]) => `<div><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
    const max = out.recs[0] ? out.recs[0].score : 1;
    $('recs').innerHTML = !m.ids.size
      ? `<li class="empty">None of your songs are in the ${idx.playlists.length.toLocaleString()} playlists searched yet. ${state.liveOK ? 'Turn on live Deezer search or add more songs.' : (state.seedDemo ? 'The starter archive is small and ends in 2020.' : 'The archive mostly covers songs up to about 2015.') + ' The hosted site also searches Deezer live for newer music.'}</li>`
      : out.recs.length ? out.recs.map((r, i) => {
        const t = r.track, q = encodeURIComponent(t.artist + ' ' + t.title), v = r.via[0];
        const sp = t.spotify && /^[A-Za-z0-9]{22}$/.test(t.spotify) ? 'https://open.spotify.com/track/' + t.spotify : 'https://open.spotify.com/search/' + q;
        return `<li data-i="${i}"><span class="n">${i + 1}</span>${tile(t)}
          <div class="song"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span>
          <div class="why"><i style="width:${Math.max(8, Math.round(60 * r.score / max))}px"></i>In ${r.support} twin${r.support > 1 ? 's' : ''}${v ? `, like “${esc(v.name || 'Untitled')}”` : ''}</div></div>
          <div class="links">${t.preview && /^https:\/\//.test(t.preview) ? `<button class="play" data-src="${esc(t.preview)}" aria-label="Play preview">▶</button>` : ''}<a href="${esc(sp)}" target="_blank" rel="noopener">Spotify</a><a href="https://music.apple.com/us/search?term=${q}" target="_blank" rel="noopener">Apple</a></div></li>`;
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
      if (!t.cover || !t.preview) {
        const x = await Live.deezerLookup(t.title, t.artist);
        if (x) { t.cover = t.cover || x.cover; t.preview = t.preview || x.preview; }
      }
      if (run !== enrichRun) return;
      const tl = li.querySelector('.tile');
      if (tl && t.cover && /^https:\/\//.test(t.cover) && tl.classList.contains('empty')) { tl.classList.remove('empty'); tl.innerHTML = `<img src="${esc(t.cover)}" alt="" onerror="this.parentNode.classList.add('empty')">`; }
      const links = li.querySelector('.links');
      if (links && t.preview && /^https:\/\//.test(t.preview) && !links.querySelector('.play')) links.insertAdjacentHTML('afterbegin', `<button class="play" data-src="${esc(t.preview)}" aria-label="Play preview">▶</button>`);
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
    const txt = state.last.map(r => r.track.artist + ' - ' + r.track.title).join('\n');
    try { await navigator.clipboard.writeText(txt); $('copy').textContent = 'Copied'; }
    catch (e) { $('copyBox').hidden = false; $('copyBox').value = txt; $('copyBox').select(); }
    setTimeout(() => ($('copy').textContent = 'Copy list'), 1800);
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
    await loadSeed();
    state.liveOK = typeof Live !== 'undefined' && await Live.deezerAvailable();
    $('srcLive').disabled = !state.liveOK; $('srcLive').checked = state.liveOK;
    $('liveWrap').classList.toggle('off', !state.liveOK);
    $('liveWrap').title = state.liveOK ? '' : 'Live search works on the hosted site';
    if (d.songs && d.songs.length) { addSongs(d.songs, d.name); state.exclude = d.exclude || null; }
    initSpotify();
  }
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data || {});
}
