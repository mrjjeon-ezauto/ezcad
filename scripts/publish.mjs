// Sign the installers of a release and publish them to the public ezcad-releases repo.
// Usage: node scripts/publish.mjs <version> <assets-dir> <releases-repo-dir> <private-key-path> [notes]
// The assets dir holds EZCAD_<v>_universal.dmg, EZCAD_<v>_universal.app.tar.gz, EZCAD_<v>_x64-setup.exe,
// EZCAD_<v>_amd64.deb, EZCAD_<v>_linux-setup.run (offline setup for EZRUN/EZOS/Debian 13)
// and EZCAD_<v>_android.apk (already signed, see scripts/apk-sign).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const [v, assets, repo, key, notes = ''] = process.argv.slice(2);
if (!v || !assets || !repo || !key) { console.error('usage: publish.mjs <version> <assets> <repo> <key> [notes]'); process.exit(1); }
const files = { dmg: `EZCAD_${v}_universal.dmg`, mac: `EZCAD_${v}_universal.app.tar.gz`, win: `EZCAD_${v}_x64-setup.exe`, apk: `EZCAD_${v}_android.apk`,
  deb: `EZCAD_${v}_amd64.deb`, run: `EZCAD_${v}_linux-setup.run` };
const dest = join(repo, 'releases', `v${v}`);
mkdirSync(dest, { recursive: true });
const sign = f => {
  execFileSync('npx', ['tauri', 'signer', 'sign', '--private-key-path', key, '--password', '', f], { stdio: 'inherit' });
  return readFileSync(f + '.sig', 'utf8').trim();
};
for (const f of Object.values(files)) {
  if (!existsSync(join(assets, f))) { console.error('missing', f); process.exit(1); }
  copyFileSync(join(assets, f), join(dest, f));
}
const base = `https://raw.githubusercontent.com/mrjjeon-ezauto/ezcad-releases/main/releases/v${v}`;
const macSig = sign(join(dest, files.mac));
const winSig = sign(join(dest, files.win));
const debSig = sign(join(dest, files.deb));
const apk = readFileSync(join(dest, files.apk));
const latest = {
  version: v,
  notes,
  pub_date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  platforms: {
    'darwin-aarch64': { signature: macSig, url: `${base}/${files.mac}` },
    'darwin-x86_64': { signature: macSig, url: `${base}/${files.mac}` },
    'windows-x86_64': { signature: winSig, url: `${base}/${files.win}` },
    'linux-x86_64': { signature: debSig, url: `${base}/${files.deb}` },
  },
  // read by the Android app itself (src/platform.ts); the desktop updater ignores it
  android: { url: `${base}/${files.apk}`, sha256: createHash('sha256').update(apk).digest('hex'), size: apk.length },
};
writeFileSync(join(repo, 'latest.json'), JSON.stringify(latest, null, 2) + '\n');
console.log('published', v, '->', dest);
