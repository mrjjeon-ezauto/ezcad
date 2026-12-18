// A drop-down that shows HTML (colour swatches, linetype previews) for each item, built on top of a
// native <select>. The <select> stays in the DOM (hidden) and keeps its value and options, so code that
// fills it or reads .value does not change; call syncRichSelect() after changing it from code.

type Render = (value: string, text: string) => string;
const boxes = new WeakMap<HTMLSelectElement, () => void>();
let openPop: HTMLElement | null = null;
let openOwner: HTMLElement | null = null;

function closePop() { openPop?.remove(); openPop = null; openOwner = null; }

export function richSelect(sel: HTMLSelectElement, render: Render): HTMLElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'rsel';
  btn.title = sel.title;
  if (sel.id) btn.id = sel.id + '-rich';
  sel.style.display = 'none';
  sel.after(btn);
  const show = () => {
    const o = sel.selectedOptions[0];
    btn.innerHTML = `<span class="rsel-v">${o ? render(o.value, o.textContent ?? '') : ''}</span><span class="rsel-arrow">▾</span>`;
  };
  boxes.set(sel, show);
  btn.onclick = ev => {
    ev.stopPropagation();
    if (openOwner === btn) { closePop(); return; }
    closePop();
    const pop = document.createElement('div');
    pop.className = 'rsel-pop';
    for (const o of Array.from(sel.options)) {
      const it = document.createElement('div');
      it.className = 'rsel-item' + (o.value === sel.value ? ' cur' : '');
      it.innerHTML = render(o.value, o.textContent ?? '');
      it.onmousedown = e => e.preventDefault();
      it.onclick = () => {
        closePop();
        sel.value = o.value;
        sel.dispatchEvent(new Event('change'));
        show();
      };
      pop.appendChild(it);
    }
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    pop.style.minWidth = r.width + 'px';
    pop.style.left = r.left + 'px';
    const below = innerHeight - r.bottom - 8;
    if (below >= 160 || below >= r.top) { pop.style.top = r.bottom + 1 + 'px'; pop.style.maxHeight = below + 'px'; }
    else { pop.style.bottom = innerHeight - r.top + 1 + 'px'; pop.style.maxHeight = r.top - 8 + 'px'; }
    const pr = pop.getBoundingClientRect();
    if (pr.right > innerWidth - 4) pop.style.left = Math.max(4, innerWidth - 4 - pr.width) + 'px';
    pop.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
    openPop = pop; openOwner = btn;
  };
  show();
  return btn;
}

/** Redraw the button after the <select>'s options or value were changed from code. */
export function syncRichSelect(sel: HTMLSelectElement | null) {
  if (sel) boxes.get(sel)?.();
}

if (typeof document !== 'undefined') {
  document.addEventListener('mousedown', e => { const t = e.target as Node; if (openPop && !openPop.contains(t) && !openOwner?.contains(t)) closePop(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); }, true);
  addEventListener('resize', closePop);
  addEventListener('wheel', e => { if (openPop && !openPop.contains(e.target as Node)) closePop(); }, true);
}
