#!/bin/sh
set -e
IG='^/(test|tools|build\.sh|dist|\.git)($|/)'
npx electron-packager . "CD-BGM Extractor" --platform=win32 --arch=x64 --out=dist --overwrite --prune=true --icon=assets/icon.ico --ignore="$IG" --app-copyright="MIT"
npx electron-packager . "CD-BGM Extractor" --platform=linux --arch=x64 --executable-name=cd-bgm-extractor --out=dist --overwrite --prune=true --ignore="$IG"
