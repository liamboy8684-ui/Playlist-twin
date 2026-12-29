#!/usr/bin/env python3
"""Build the website's seed corpus (data/corpus.json) from an open playlist dataset.

Supported inputs (pick with --format):
  pichl        Spotify Playlists Dataset, Pichl & Zangerle, CC BY 4.0
               https://zenodo.org/records/2594557  (spotify_playlists.zip -> spotify_dataset.csv)
               ~157k real playlists from ~16k Spotify users.
  tidytuesday  TidyTuesday 2020-01-21 spotify_songs.csv (CC0), ~470 genre playlists. Small demo set.
  rows         Any CSV with columns playlist_id, playlist_name, track_name, artist_name[, isrc][, spotify_id]

Usage:
  python3 build_corpus.py --format pichl spotify_dataset.csv ../data/corpus.json
  python3 build_corpus.py --format pichl --max-mb 25 spotify_dataset.csv ../data/corpus.json

The output keeps only songs that appear in at least --min-df playlists (a song seen once
can't link two playlists) and playlists between --min-len and --max-len songs after that,
then trims the least useful playlists until the file is under --max-mb.
"""
import argparse, csv, json, os, sys
from collections import defaultdict, Counter

csv.field_size_limit(1 << 30)


def read_rows(fmt, path):
    with open(path, encoding='utf-8', errors='replace', newline='') as f:
        if fmt == 'pichl':
            # columns: "user_id", "artistname", "trackname", "playlistname"; backslash escapes
            r = csv.reader(f, escapechar='\\')
            next(r, None)
            for row in r:
                if len(row) < 4:
                    continue
                user, artist, title, pl = row[0], row[1], row[2], row[3]
                yield user + '\x1f' + pl, pl, title, artist, '', ''
        elif fmt == 'tidytuesday':
            for row in csv.DictReader(f):
                yield (row['playlist_id'], row['playlist_name'], row['track_name'], row['track_artist'],
                       '', row['track_id'])
        else:
            for row in csv.DictReader(f):
                yield (row['playlist_id'], row.get('playlist_name', ''), row['track_name'], row['artist_name'],
                       row.get('isrc', ''), row.get('spotify_id', ''))


def norm(s):
    return ' '.join(''.join(c if c.isalnum() else ' ' for c in s.lower()).split())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--format', choices=['pichl', 'tidytuesday', 'rows'], required=True)
    ap.add_argument('--min-df', type=int, default=2)
    ap.add_argument('--min-len', type=int, default=5)
    ap.add_argument('--max-len', type=int, default=400)
    ap.add_argument('--max-mb', type=float, default=25)
    ap.add_argument('--part-mb', type=float, default=0, help='split into parts of at most this many MB, plus manifest.json (out must then be a folder)')
    ap.add_argument('src')
    ap.add_argument('out')
    a = ap.parse_args()

    track_id, tracks = {}, []
    playlists = defaultdict(set)
    names = {}
    for pid, pname, title, artist, isrc, sp in read_rows(a.format, a.src):
        title, artist = title.strip(), artist.strip()
        if not title or not artist:
            continue
        k = norm(artist) + '|' + norm(title)
        i = track_id.get(k)
        if i is None:
            i = track_id[k] = len(tracks)
            tracks.append([title, artist, isrc, sp])
        playlists[pid].add(i)
        names[pid] = pname
    print(f'read {len(playlists):,} playlists, {len(tracks):,} songs', file=sys.stderr)

    for _ in range(3):  # prune songs and playlists until stable
        df = Counter(t for s in playlists.values() for t in s)
        playlists = {p: {t for t in s if df[t] >= a.min_df} for p, s in playlists.items()}
        playlists = {p: s for p, s in playlists.items() if a.min_len <= len(s) <= a.max_len}

    # Pick the playlists to keep: tight playlists of well-shared songs first.
    df = Counter(t for s in playlists.values() for t in s)
    order = sorted(playlists, key=lambda p: -sum(min(df[t], 50) for t in playlists[p]) / len(playlists[p]))
    budget = a.max_mb * 1024 * 1024

    def build(n):
        kept = order[:n]
        kdf = Counter(t for p in kept for t in playlists[p])
        used = sorted(t for t, c in kdf.items() if c >= 2)  # a song in only one kept playlist can't link two
        remap = {t: j for j, t in enumerate(used)}
        pls = []
        for p in kept:
            ids = sorted(remap[t] for t in playlists[p] if t in remap)
            if len(ids) >= a.min_len:
                pls.append([names[p], ids])
        trs = []
        for t in used:
            row = list(tracks[t])
            while row and row[-1] == '':
                row.pop()
            trs.append(row)
        out = {'v': 1, 'source': a.format, 'tracks': trs, 'playlists': pls}
        return out, len(json.dumps(out, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))

    lo, hi, best = 1, len(order), None
    while lo <= hi:  # largest number of playlists that fits the size budget
        mid = (lo + hi) // 2
        out, size = build(mid)
        print(f'  try {mid:,} playlists -> {size/1e6:.1f} MB', file=sys.stderr)
        if size <= budget:
            best, lo = out, mid + 1
        else:
            hi = mid - 1
    out = best or build(1)[0]
    kept, used = out['playlists'], out['tracks']
    if not a.part_mb:
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
        print(f'wrote {len(kept):,} playlists, {len(used):,} songs, {os.path.getsize(a.out)/1e6:.1f} MB -> {a.out}', file=sys.stderr)
        return

    # Split into self-contained parts (each has its own song list), so a browser can load them in parallel.
    os.makedirs(a.out, exist_ok=True)
    pls, trs = out['playlists'], out['tracks']
    k = max(1, int(len(json.dumps(out, ensure_ascii=False, separators=(',', ':')).encode()) * 1.35 // (a.part_mb * 1024 * 1024)) + 1)
    while True:
        parts = []
        for i in range(k):
            chunk = pls[i::k]
            ids = sorted({t for _, tl in chunk for t in tl})
            rm = {t: j for j, t in enumerate(ids)}
            part = {'v': 1, 'source': a.format, 'tracks': [trs[t] for t in ids], 'playlists': [[n, [rm[t] for t in tl]] for n, tl in chunk]}
            parts.append(json.dumps(part, ensure_ascii=False, separators=(',', ':')))
        if max(len(x.encode()) for x in parts) <= a.part_mb * 1024 * 1024 or k > 40:
            break
        k += 1
    names_out = []
    for i, txt in enumerate(parts, 1):
        fn = f'corpus-{i}.json'
        with open(os.path.join(a.out, fn), 'w', encoding='utf-8') as f:
            f.write(txt)
        names_out.append(fn)
    with open(os.path.join(a.out, 'manifest.json'), 'w') as f:
        json.dump({'v': 1, 'source': a.format, 'playlists': len(pls), 'parts': names_out}, f)
    total = sum(os.path.getsize(os.path.join(a.out, x)) for x in names_out)
    print(f'wrote {len(pls):,} playlists, {len(trs):,} songs in {len(names_out)} parts, {total/1e6:.1f} MB total -> {a.out}/', file=sys.stderr)


if __name__ == '__main__':
    main()
