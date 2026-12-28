'use strict';
// Packages the app into dist/. Used by build.bat (Windows) and build.sh (Linux, Steam Deck).
// node build.js win32 | linux | win32 linux
const fs = require('fs'), path = require('path');
const NAME = 'CD-BGM Extractor', known = ['win32', 'linux'], want = process.argv.slice(2);
if (!want.length || want.some(p => !known.includes(p))) { console.error('Usage: node build.js win32 | linux'); process.exit(1); }
(async () => {
  const { packager } = await import('@electron/packager');
  for (const platform of want) {
    const [out] = await packager({
      dir: __dirname, name: NAME, platform, arch: 'x64', out: path.join(__dirname, 'dist'), overwrite: true, prune: true,
      ignore: [/^\/(test|tools|build\.(sh|js|bat)|dist|\.git|\.gitattributes|\.gitignore|CLAUDE\.md)($|\/)/], appCopyright: 'MIT',
      ...(platform === 'win32' ? { icon: path.join(__dirname, 'assets', 'icon.ico') } : { executableName: 'cd-bgm-extractor' }),
    });
    // the file picker can't look inside the packed app, so the song lists go beside it
    fs.cpSync(path.join(__dirname, 'lists'), path.join(out, 'lists'), { recursive: true }); fs.copyFileSync(path.join(__dirname, 'README.md'), path.join(out, 'README.md'));
    console.log('Done: ' + out);
  }
})().catch(e => { console.error('The build failed: ' + e.message); process.exit(1); });
