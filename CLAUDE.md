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
- `lists/`: song lists that come with the app. One whose `Disc:` line matches the disc's name is used by itself: all titles if the disc has none (Muzak), or just the artists and fuller titles if it does (Dance 1; the disc's own spelling goes in the note). `--no-known` turns this off. The Dance 1 artists were worked out from title, writers, year and length, not read from a source; Right Here Right Now is unknown and left empty.
- `tools/practice-mix.js`: makes practice material for tuning the listener.
- `test/`: makes home-made discs and checks the splits.

## Commands
- `npm install`, `npm start`
- `node cli.js disc.bin --report report.txt` (add `--out folder --format flac` to save the songs)
- Tests: `python3 test/make-audio.py ~/testdata/audio` (needs numpy and espeak-ng), then `node test/run.js ~/testdata` (add a case name, such as `index`, to run only that; exits with an error if anything fails)
- `sh build.sh`: Windows and Linux packages into `dist/`. `build.bat`: the Windows one, on Windows. Both run `build.js`; change settings there.
- Song lists are copied beside the packaged app, because the file picker can't open files inside `app.asar`

## Results on real discs (use as the regression baseline)
| Disc | archive.org item | Songs in 1.0.0 | Split |
|---|---|---|---|
| Philips BMS Presto 247 | https://archive.org/download/philips-bms-presto-247 | 131 | Exact. Within 0.4 s of the split MP3s in the same item |
| Dance 1 UK | https://archive.org/download/dance-1-uk-cd-bgm | 125 | Exact, from the index |
| DMX Pop Style EZYPS0308 | https://archive.org/download/EZYPS0308 | 61 | Exact, from the index |
| AEI Commuter Pop 09-1558 | https://archive.org/download/aei-music-commuter-pop-cd-i-august-2001-6890-09-1558-soundscapes | 58 | Exact, from the index |
| Muzak Contemporary Jazz Flavors 968016 | https://archive.org/download/contemporary-jazz-flavors-968016 | 49 (50 with `--no-known`) | Guess |

The discs are about 2.8 GB together and are not in this package. In a cloud session, archive.org and *.archive.org must be allowed in its network settings.

## Open items
1. **Windows:** the packaged .exe has never been started on a real PC.
2. **Announcements:** none on the five discs, and no label for them was found. The detector was only tried on home-made discs with synthetic speech. It needs a real disc with announcements.
3. **Muzak cuts:** still by ear, so expect some to be off by a few seconds. The count is settled: the sheet's 8 columns are the 8 programs of a full disc, but this disc only holds the first 4 (12, 13, 12 and 12 titles = 49 songs). Lyrics confirmed 7 titles in their listed places, across all four programs. With `lists/muzak-968016.txt` the app finds 49; without it, 50 (one extra, program 3 at about 45:12). "True Or False" has full stops inside the song at 41:33, 41:40, 47:13 and 47:20: they are not cuts. Intros: `beginning()` in `novelty.js` looks back up to 25 s from where the band comes in. Of 9 changes read off spectrograms, 7 now land within 2.5 s (before, 8 of the 9 were 6 to 16 s late). Still about 14 s late: program 3 "True Or False" (starts about 41:27) and program 4 "You Don't Know Me" (about 10:36).

## Things that are easy to break
- AEI's `bgmindex.pro` count can be one too low. Read up to the next channel's table.
- `novelty.js` settings were tuned on the 351 cuts of the four indexed discs with the index and silences hidden from it: 1.0.0 got 267 within 6 s, now 317, or 323 when told the number of songs. `tools/practice-mix.js` remixes those discs Muzak-style with known starts, for tuning the `LOOK` weights; leave a disc out when fitting. Re-check against those discs, not only Muzak, before changing them.
- Programs are 8 mono or 4 stereo. Take the layout from the disc, never assume it.
- Sound is 37,800 Hz. FLAC and WAV keep it; MP3 has to be converted to 44,100 Hz.
- Do not commit disc images or extracted music.

## Working with Em
- Likes plain-English explanations and sarcasm.
- Always send any test material you generate.
- Tests Linux builds on a Steam Deck and has a Windows laptop.
