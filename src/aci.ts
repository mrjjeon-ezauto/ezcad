// AutoCAD Color Index -> CSS color.
const BASE: Record<number, string> = {
  1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#ffffff',
  8: '#808080', 9: '#c0c0c0', 250: '#333333', 251: '#505050', 252: '#696969', 253: '#828282', 254: '#bebebe', 255: '#ffffff',
};

/** Colors 10..249 follow the standard hue wheel: 24 hues x 5 brightness x 2 saturations. */
function computed(i: number): string {
  const hueIdx = Math.floor((i - 10) / 10);
  const sub = (i - 10) % 10;
  const h = hueIdx * 15;
  const vals = [1.0, 0.8, 0.6, 0.5, 0.3];
  const v = vals[Math.floor(sub / 2)];
  const s = sub % 2 === 0 ? 1.0 : 0.5;
  // HSV -> RGB
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const hx = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return '#' + hx(r) + hx(g) + hx(b);
}

export function aciToCss(i: number, darkBg = true): string {
  if (i === 7 && !darkBg) return '#000000';
  if (BASE[i]) return BASE[i];
  if (i >= 10 && i <= 249) return computed(i);
  return '#ffffff';
}

export const ACI_NAMES: Record<number, string> = {
  1: '빨강', 2: '노랑', 3: '초록', 4: '하늘', 5: '파랑', 6: '자홍', 7: '흰색/검정', 8: '회색', 9: '연회색',
};
