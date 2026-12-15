// Usage: node scripts/bump.mjs 0.1.1
// Sets the version in package.json and src-tauri/Cargo.toml (tauri.conf.json reads package.json).
import { readFileSync, writeFileSync } from 'node:fs';
const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || '')) { console.error('usage: node scripts/bump.mjs X.Y.Z'); process.exit(1); }
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.version = v;
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
lock.version = v; if (lock.packages?.['']) lock.packages[''].version = v;
writeFileSync('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8').replace(/^version = "[^"]+"/m, `version = "${v}"`);
writeFileSync('src-tauri/Cargo.toml', cargo);
console.log('version ->', v);
