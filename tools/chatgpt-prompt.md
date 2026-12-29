Use agent mode (it needs to download a file from the internet).

1. Download spotify_playlists.zip from https://zenodo.org/records/2594557 (the "Spotify Playlists Dataset" by Pichl and Zangerle, CC BY 4.0). Unzip it to get spotify_dataset.csv.
2. Run the attached Python script build_corpus.py exactly as written. It's a new version, so don't reuse an old one:
   python3 build_corpus.py --format pichl --max-mb 60 --part-mb 20 spotify_dataset.csv parts
3. It makes a folder called parts with corpus-1.json, corpus-2.json, ... and manifest.json. Tell me the final "wrote ... playlists" line.
4. Zip the parts folder into parts.zip and give me parts.zip as a download. Don't change the script or the files.
