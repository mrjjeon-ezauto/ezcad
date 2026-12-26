// Command aliases (like AutoCAD's acad.pgp) and keyboard shortcuts, user-editable.
import { COMMANDS } from './commands';

const KEY = 'ezcad.shortcuts';

/** AutoCAD default Ctrl/Cmd shortcuts. "Ctrl" means Cmd on macOS as well. */
export const DEFAULT_KEYS: Record<string, string> = {
  'Ctrl+Z': 'UNDO',
  'Ctrl+Y': 'REDO',
  'Ctrl+Shift+Z': 'REDO',
  'Ctrl+S': 'QSAVE',
  'Ctrl+Shift+S': 'SAVEAS',
  'Ctrl+O': 'OPEN',
  'Ctrl+N': 'NEW',
  'Ctrl+P': 'PLOT',
  'Ctrl+A': 'SELECTALL',
  'Ctrl+1': 'PROPERTIES',
  'Delete': 'ERASE',
  'Ctrl+C': 'COPYCLIP',
  'Ctrl+X': 'CUTCLIP',
  'Ctrl+V': 'PASTECLIP',
  'Ctrl+Shift+C': 'COPYBASE',
  'Ctrl+Shift+V': 'PASTEORIG',
  'Ctrl+W': 'CLOSE',
  'Ctrl+F4': 'CLOSE',
  'Ctrl+Q': 'QUIT',
  'Ctrl+9': 'COMMANDLINE',
  'Ctrl+0': 'CLEANSCREEN',
};

const ADDED_LATER = ['Ctrl+C', 'Ctrl+X', 'Ctrl+V', 'Ctrl+Shift+C', 'Ctrl+Shift+V', 'Ctrl+W', 'Ctrl+F4', 'Ctrl+Q', 'Ctrl+9', 'Ctrl+0'];

let defaultAliases: Record<string, string[]> | null = null;
export let keyMap: Record<string, string> = { ...DEFAULT_KEYS };

interface Stored { aliases?: Record<string, string[]>; keys?: Record<string, string> }

/** Remember the built-in (AutoCAD) aliases, then apply the user's overrides. Call after all commands are registered. */
export function initShortcuts() {
  if (!defaultAliases) defaultAliases = Object.fromEntries(COMMANDS.map(c => [c.name, [...c.aliases]]));
  const s: Stored = JSON.parse(localStorage.getItem(KEY) || '{}');
  for (const c of COMMANDS) c.aliases = [...(s.aliases?.[c.name] ?? defaultAliases[c.name] ?? c.aliases)];
  keyMap = { ...(s.keys ?? DEFAULT_KEYS) };
  // keys added in later versions also reach users who saved their own key map earlier
  if (keyMap['Ctrl+1'] === 'CHPROP') keyMap['Ctrl+1'] = 'PROPERTIES'; // v0.5: Ctrl+1 opens the properties palette like AutoCAD
  if (s.keys) for (const k of ADDED_LATER) if (!(k in keyMap)) keyMap[k] = DEFAULT_KEYS[k];
}

export function getDefaultAliases(name: string): string[] {
  return defaultAliases?.[name] ?? [];
}

export function saveShortcuts(aliases: Record<string, string[]>, keys: Record<string, string>) {
  // store only what differs from the defaults, so new defaults in later versions still apply
  const diff: Record<string, string[]> = {};
  for (const [n, a] of Object.entries(aliases)) if (a.join(',') !== (defaultAliases?.[n] ?? []).join(',')) diff[n] = a;
  localStorage.setItem(KEY, JSON.stringify({ aliases: diff, keys }));
  initShortcuts();
}

export function resetShortcuts() {
  localStorage.removeItem(KEY);
  initShortcuts();
}

/** Normalize a keyboard event into "Ctrl+Shift+X" form (Cmd counts as Ctrl). */
export function keyString(ev: KeyboardEvent): string | null {
  const k = ev.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
  const parts: string[] = [];
  if (ev.ctrlKey || ev.metaKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey && (parts.length || k.length > 1)) parts.push('Shift');
  let name = k.length === 1 ? k.toUpperCase() : k;
  if (ev.code?.startsWith('Digit')) name = ev.code.slice(5);
  if (ev.code?.startsWith('Key') && parts.length) name = ev.code.slice(3);
  if (name === ' ') return null;
  parts.push(name);
  // plain letters/digits go to the command line, not to shortcuts
  if (parts.length === 1 && name.length === 1) return null;
  return parts.join('+');
}

/** Parse/serialize aliases in acad.pgp style: "L, *LINE". */
export function toPgp(): string {
  const lines = ['; EZCAD 명령 별칭 (AutoCAD acad.pgp 형식)', '; 별칭, *명령'];
  for (const c of COMMANDS) for (const a of c.aliases) lines.push(`${a}, *${c.name}`);
  lines.push('', '; 키보드 단축키', ...Object.entries(keyMap).map(([k, v]) => `;KEY ${k}, *${v}`));
  return lines.join('\n') + '\n';
}

export function fromPgp(text: string): { aliases: Record<string, string[]>; keys: Record<string, string> } {
  const aliases: Record<string, string[]> = Object.fromEntries(COMMANDS.map(c => [c.name, [] as string[]]));
  const keys: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const km = raw.match(/^;KEY\s+([^,]+),\s*\*(\S+)/);
    if (km) { keys[km[1].trim()] = km[2].toUpperCase(); continue; }
    const line = raw.replace(/;.*$/, '').trim();
    const m = line.match(/^([^,\s]+)\s*,\s*\*(\S+)/);
    if (!m) continue;
    const cmd = m[2].toUpperCase();
    if (aliases[cmd]) aliases[cmd].push(m[1].toUpperCase());
  }
  return { aliases, keys: Object.keys(keys).length ? keys : { ...keyMap } };
}
