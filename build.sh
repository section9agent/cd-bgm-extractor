#!/bin/sh
# Packages the Windows and Linux apps into dist/. On Windows use build.bat instead.
set -e
cd "$(dirname "$0")"
node build.js win32 linux
