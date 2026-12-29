// Merge self-contained parts into one deduped archive split into v2 parts (global track ids).
const fs = require('fs'), path = require('path');
const E = require('/home/user/song-recs-site/engine.js');
const [inDir, outDir, partMb] = [process.argv[2], process.argv[3], +(process.argv[4] || 20)];
const man = JSON.parse(fs.readFileSync(path.join(inDir, 'manifest.json'), 'utf8'));
const tracks = [], playlists = [], keyId = new Map();
for (const f of man.parts) {
  const raw = JSON.parse(fs.readFileSync(path.join(inDir, f), 'utf8'));
  const map = new Int32Array(raw.tracks.length);
  raw.tracks.forEach((t, j) => {
    const k = E.songKey(t[0], t[1]) || ('\u0000' + t[0] + '\u0000' + t[1]);
    let id = keyId.get(k);
    if (id === undefined) { id = tracks.length; keyId.set(k, id); tracks.push(t.slice(0, 2)); }
    map[j] = id;
  });
  for (const p of raw.playlists) { const s = [...new Set(p[1].map(x => map[x]))]; if (s.length >= 2) playlists.push([p[0], s]); }
}
// order songs by first appearance so each part only adds the songs its playlists need
const newId = new Int32Array(tracks.length).fill(-1), order = [];
for (const p of playlists) for (let i = 0; i < p[1].length; i++) { const t = p[1][i]; if (newId[t] < 0) { newId[t] = order.length; order.push(t); } p[1][i] = newId[t]; }
fs.mkdirSync(outDir, { recursive: true });
const limit = partMb * 1024 * 1024, parts = [];
let cur = { pl: [], from: 0 }, curBytes = 0, seen = 0;
const flush = () => {
  const to = seen, n = parts.length + 1;
  const obj = { v: 2, source: man.source || 'pichl', base: cur.from, tracks: order.slice(cur.from, to).map(t => tracks[t]), playlists: cur.pl };
  const name = `corpus-${n}.json`; fs.writeFileSync(path.join(outDir, name), JSON.stringify(obj));
  parts.push(name); cur = { pl: [], from: to }; curBytes = 0;
};
for (const p of playlists) {
  let add = JSON.stringify(p).length + 1;
  for (const t of p[1]) if (t >= seen) { add += JSON.stringify(tracks[order[t]]).length + 1; seen = t + 1; }
  cur.pl.push(p); curBytes += add * 1.02;
  if (curBytes > limit) flush();
}
if (cur.pl.length) flush();
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ v: 2, source: man.source || 'pichl', playlists: playlists.length, tracks: order.length, parts }));
console.log('playlists', playlists.length, 'songs', order.length, 'parts', parts.length);
for (const p of parts) console.log(p, (fs.statSync(path.join(outDir, p)).size / 1048576).toFixed(1) + ' MB');
