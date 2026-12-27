# CD-BGM Extractor: handoff for Claude Code

Read this first, then README.md (disc formats, how to run). Current version: 1.0.0, built 2026-12-26.

## Goal (from Em, the owner)
Extract the music from CD-BGM discs (CD-i background music) and split it into the individual songs and announcements. One app should cope with the different kinds of disc, including images that are a lone .bin with no .cue.

## Layout
- `main.js`, `preload.js`, `ui/`: Electron window. `worker.js`: runs the core off the window's thread.
- `cli.js`: the same core from the command line. Quickest way to test.
- `core/session.js`: one opened disc; everything the window and CLI call. Start reading here.
- `core/image.js` image and sector layout, `cdifs.js` file system, `scan.js` sorts sectors into programs, `adpcm.js` decoder.
- `core/titles.js` song lists and disc index, `segment.js` chooses the cuts, `novelty.js` listens for song changes when the disc has no marks.
- `core/audio-out.js`, `encoder.js`: FLAC, WAV and MP3 output.
- `test/`: makes home-made discs and checks the splits.

## Commands
- `npm install`, `npm start`
- `node cli.js disc.bin --report report.txt` (add `--out folder --format flac` to save the songs)
- Tests: `python3 test/make-audio.py ~/testdata/audio` (needs numpy and espeak-ng), then `node test/run.js ~/testdata`
- `sh build.sh`: Windows and Linux packages into `dist/`

## Results on real discs (use as the regression baseline)
| Disc | archive.org item | Songs in 1.0.0 | Split |
|---|---|---|---|
| Philips BMS Presto 247 | https://archive.org/download/philips-bms-presto-247 | 131 | Exact. Within 0.4 s of the split MP3s in the same item |
| Dance 1 UK | https://archive.org/download/dance-1-uk-cd-bgm | 125 | Exact, from the index |
| DMX Pop Style EZYPS0308 | https://archive.org/download/EZYPS0308 | 61 | Exact, from the index |
| AEI Commuter Pop 09-1558 | https://archive.org/download/aei-music-commuter-pop-cd-i-august-2001-6890-09-1558-soundscapes | 58 | Exact, from the index |
| Muzak Contemporary Jazz Flavors 968016 | https://archive.org/download/contemporary-jazz-flavors-968016 | 50 | Guess |

The discs are about 2.8 GB together and are not in this package. In a cloud session, archive.org and *.archive.org must be allowed in its network settings.

## Open items
1. **Windows:** the packaged .exe has never been started on a real PC.
2. **Announcements:** none on the five discs, and no label for them was found. The detector was only tried on home-made discs with synthetic speech. It needs a real disc with announcements.
3. **Muzak cuts:** songs run into each other and the disc has no marks or titles. The disc's paper sheet lists about 91 titles against 50 pieces found, so cuts are probably being missed. Only 9 cuts were checked, by eye on the waveform; about 7 were clearly right.

## Things that are easy to break
- AEI's `bgmindex.pro` count can be one too low. Read up to the next channel's table.
- Programs are 8 mono or 4 stereo. Take the layout from the disc, never assume it.
- Sound is 37,800 Hz. FLAC and WAV keep it; MP3 has to be converted to 44,100 Hz.
- Do not commit disc images or extracted music.

## Working with Em
- Likes plain-English explanations and sarcasm.
- Always send any test material you generate.
- Tests Linux builds on a Steam Deck and has a Windows laptop.
