# CD-BGM Extractor

Opens a CD-BGM disc image (the CD-i based background music discs shops and restaurants used) and saves every song and announcement as its own file.

## Run it
- **Windows:** unzip, open the folder, run `CD-BGM Extractor.exe`. Nothing to install. Windows may warn that the app is unsigned: More info, Run anyway.
- **Steam Deck / Linux:** in Desktop Mode unpack the .tar.gz and run `cd-bgm-extractor`.
- Open a `.bin`, `.cue`, or a `.zip` holding the .bin. **You never need a .cue**: every sector on the disc says what it is.

## What it does
1. Reads every sector once. The programs (4 stereo or 8 mono) are shuffled together in tiny slices; each slice carries its program number, so sorting them is exact.
2. Decodes the CD-i ADPCM sound at its own 37,800 Hz. FLAC and WAV keep exactly that. MP3 has no 37,800 Hz, so it is converted to 44,100 Hz.
3. Finds the songs, best evidence first: the disc's index, then marks in the sound stream, then listed playing times, then silence, then listening for where the music changes. If you load a song list without playing times, the number of titles tells it how many songs to listen for.

## How each kind of disc marks its songs
| Disc | Where songs start and end | Titles |
|---|---|---|
| Philips BMS (Presto 247, Dance 1) | `bgmindex` file, exact start and end of every item, plus an end-of-record mark | `bgm_titels1` and `bgm_titels2`, with composer, year and playing time |
| AEI and DMX (Commuter Pop 09-1558, Pop Style EZYPS0308) | `bgmindex.pro`, same format | Hidden in 15 or 16 data sectors at the head of the music file ("MBGM"): artist, title, label |
| Muzak (Contemporary Jazz Flavors 968016) | Nothing. `bgmindex` lists each 55 minute program as one item and the songs overlap | None on the disc. The app comes with them, typed in from the paper sheet |

`BGMINDEX` layout: 8 letters of name, then per channel a 16-bit count and a 16-bit offset, then 8 bytes per item: start and end as minute, second, frame (BCD disc address) and a zero. Read items up to the next channel's table: AEI's count can be one too low.

## Announcements
None of the five discs checked has any, and the index has no field that says "this is an announcement" (every spare byte is zero). So the app guesses: a short item that isn't on the song list, or that behaves like a voice, is offered as an announcement for you to confirm. Home-made discs with synthetic speech were sorted correctly; no real announcement has been tried yet.

## Song lists for discs without titles
The app comes with lists for two discs and uses them by itself: Muzak 968016 (all titles) and Dance 1 (UK). Dance 1 stores songwriters but no artists, so its artists were worked out from the title, writers, year and length. A few could be wrong, and one song is left without an artist. A `Disc:` line at the top says which disc a list is for. For other discs, use **Load song list**.

A plain text file: a line `Program 1`, then one `Artist - Title` per line in playing order, then `Program 2` and so on. Playing times (`3:45` at the end of a line) are optional. On Muzak paper sheets each column is one program.

## From source
`npm install`, `npm start`. Command line: `node cli.js disc.bin --out folder --format flac --report report.txt`.
Building the packaged app:
- **On Windows:** install Node.js 22.12 or newer from https://nodejs.org, then double-click `build.bat`. The app lands in `dist\CD-BGM Extractor-win32-x64`.
- **On Linux or a Steam Deck:** `npm install`, then `sh build.sh`. It makes both the Windows and Linux versions.

Tests: `python3 test/make-audio.py ~/testdata/audio` (needs numpy and espeak-ng), then `node test/run.js ~/testdata`.

## Licences
App: MIT. The ADPCM decoder was checked against E-Di (whatever-industries/edi_emulator, MIT). MP3 encoding uses LAME through @breezystack/lamejs, unmodified, LGPL, https://lame.sourceforge.net. Electron: MIT.
