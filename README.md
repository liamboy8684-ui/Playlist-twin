# Playlist Twin

Recommends songs by finding other real playlists that share the most songs with yours (weighted by how rare each shared song is, and divided by both playlists' sizes so giant catch-all playlists can't win), then suggesting what those playlists have that you don't.

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `app.js` | Page logic: import, run, render |
| `engine.js` | The recommender (also runs in Node for tests) |
| `live.js` | Live sources: Deezer public playlist search, Spotify sign-in |
| `config.js` | Put your Spotify Client ID here (optional) |
| `data/corpus-demo.json` | Starter archive: 468 real Spotify playlists, TidyTuesday 2020-01-21, CC0 |
| `data/corpus.json` | Optional bigger archive. Used instead of the demo when present |
| `tools/build_corpus.py` | Builds `data/corpus.json` from an open playlist dataset |
| `test/eval.js`, `test/eval_giant.js` | Hold-out tests |

## Put it online (free)

The claude.ai preview can't reach other websites, so live Deezer search and Spotify sign-in only work once the folder is hosted.

1. Make a free Netlify account, open app.netlify.com/drop, and drag this whole folder onto the page. You get an https address.
2. Or use GitHub Pages: put the folder in a public repo, then Settings → Pages → deploy from the main branch.

## Turn on "Sign in with Spotify" (optional)

Since February 2026 Spotify only lets an app read the signed-in person's own playlists, the app's owner needs Spotify Premium, and a development-mode app works for the owner plus up to 5 people you add by email. Wider access needs a business with 250k monthly users.

1. Go to developer.spotify.com/dashboard, Create app. Choose "Web API".
2. Redirect URI: your hosted address exactly, for example `https://your-site.netlify.app/`.
3. Copy the Client ID into `config.js`. Never put a Client Secret in the site.
4. Under User Management, add the emails of friends who should be able to sign in (5 max).

Everyone else can use the file import: exportify.app for Spotify, File → Library → Export Playlist in Apple Music, or a TuneMyMusic CSV for Pandora and others.

## Build a big archive

Best open option: the Spotify Playlists Dataset (Pichl & Zangerle), CC BY 4.0, about 157,000 real playlists from 16,000 Spotify users. Download `spotify_playlists.zip` from https://zenodo.org/records/2594557, unzip, then:

```
python3 tools/build_corpus.py --format pichl --max-mb 25 spotify_dataset.csv data/corpus.json
```

Credit the dataset on the page if you ship it (CC BY requires attribution). Its songs run up to about 2015.

Bigger: "Playlist2vec" (zenodo.org/records/5002584, CC BY 4.0, about 1M playlists, 10.7 GB SQL dump) needs a converter to the `rows` CSV format first.

Not usable for a public site: the Spotify Million Playlist Dataset (research use only, no redistribution) and unofficial scrapes of Spotify.

## Tune

All knobs are in `engine.js` `DEFAULTS`. Run `node test/eval.js` and `node test/eval_giant.js` after changes.

## Credits
- Archive: Spotify Playlists Dataset, Martin Pichl & Eva Zangerle, University of Innsbruck (CC BY 4.0), https://zenodo.org/records/2594557
- Starter archive: TidyTuesday 2020-01-21 Spotify songs (CC0)
- Screenshot reading: Tesseract.js 5.1.1 (Apache 2.0), runs in the browser. tess/worker.min.js has a one-line patch at the top so the language file can be served as text.
