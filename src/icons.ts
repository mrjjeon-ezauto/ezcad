// Simple line icons (24x24 viewBox, stroke only).
const I: Record<string, string> = {
  LINE: '<path d="M4 20L20 4"/><rect x="2.5" y="18.5" width="3" height="3"/><rect x="18.5" y="2.5" width="3" height="3"/>',
  PLINE: '<path d="M3 19L8 7L14 15L21 5"/>',
  CIRCLE: '<circle cx="12" cy="12" r="8"/><path d="M12 12h8"/>',
  ARC: '<path d="M4 18A10 10 0 0 1 20 18"/>',
  RECTANG: '<rect x="4" y="6" width="16" height="12"/>',
  POLYGON: '<path d="M12 3l8 6-3 10H7L4 9z"/>',
  TEXT: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  POINT: '<circle cx="12" cy="12" r="1.5"/><path d="M12 6v3M12 15v3M6 12h3M15 12h3"/>',
  DIMLINEAR: '<path d="M4 6v12M20 6v12M4 10h16M4 10l3-2M4 10l3 2M20 10l-3-2M20 10l-3 2"/>',
  DIMALIGNED: '<path d="M4 18L18 4M7 21L21 7M8 14l6-6"/>',
  MOVE: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
  COPY: '<rect x="4" y="4" width="11" height="11"/><rect x="9" y="9" width="11" height="11"/>',
  ROTATE: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M17 2v4h-4"/>',
  SCALE: '<rect x="3" y="11" width="10" height="10"/><path d="M9 15L21 3M21 3h-6M21 3v6"/>',
  MIRROR: '<path d="M12 2v20" stroke-dasharray="2 2"/><path d="M9 6L3 18h6zM15 6l6 12h-6z"/>',
  OFFSET: '<path d="M4 18C8 8 16 8 20 18"/><path d="M4 13C8 3 16 3 20 13"/>',
  TRIM: '<path d="M4 20L20 4"/><path d="M4 8h7" /><path d="M14 8h6" stroke-dasharray="2 2"/>',
  EXTEND: '<path d="M20 3v18"/><path d="M4 12h9"/><path d="M13 12h7" stroke-dasharray="2 2"/>',
  FILLET: '<path d="M4 4v8a8 8 0 0 0 8 8h8"/>',
  EXPLODE: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M6 18l3-3"/>',
  ERASE: '<path d="M4 20h16M7 16l9-9 4 4-9 9H7z"/>',
  BLOCK: '<rect x="3" y="3" width="8" height="8"/><circle cx="17" cy="17" r="4"/><path d="M11 7h6v6"/>',
  INSERT: '<rect x="4" y="4" width="16" height="16" stroke-dasharray="3 2"/><path d="M12 8v8M8 12h8"/>',
  LAYER: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  CHPROP: '<path d="M4 6h16M4 12h10M4 18h6"/><circle cx="18" cy="16" r="3"/>',
  ZOOMEXTENTS: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L21 21M7 10h6M10 7v6"/>',
  ZOOM: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L21 21"/><rect x="7" y="7" width="6" height="6" stroke-dasharray="2 1"/>',
  DIST: '<path d="M3 17h18M3 14v6M21 14v6"/><path d="M6 8h12M6 8l2-2M6 8l2 2M18 8l-2-2M18 8l-2 2"/>',
  UNDO: '<path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-3"/>',
  REDO: '<path d="M15 7l5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h3"/>',
};

export function icon(name: string): string {
  return `<svg viewBox="0 0 24 24">${I[name] ?? '<rect x="5" y="5" width="14" height="14"/>'}</svg>`;
}
