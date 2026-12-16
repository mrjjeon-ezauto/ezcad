// In-place text editing (double-click a text, like AutoCAD): an edit box sits on the text itself.
import type { Editor } from './editor';
import type { TextEnt } from './model';
import { fontCss } from './styles';
import { aciToCss } from './aci';

let open: HTMLInputElement | null = null;

/** Edit `e` where it is drawn. Enter or a click elsewhere keeps the change, Esc cancels. */
export function editTextInPlace(ed: Editor, canvas: HTMLCanvasElement, e: TextEnt): Promise<void> {
  open?.blur();
  return new Promise(resolve => {
    const v = ed.view;
    const fontPx = () => Math.max(13, Math.min(96, e.h * v.scale * 1.3));
    let px = fontPx();
    const ts = ed.d.textStyle(e.style);
    const inp = document.createElement('input');
    open = inp;
    inp.className = 'inplace-text';
    inp.value = e.text;
    inp.spellcheck = false;
    const color = aciToCss(ed.d.colorOf(e));
    Object.assign(inp.style, {
      position: 'fixed', zIndex: '50', color, background: 'rgba(20,26,32,0.92)', caretColor: '#ffd24d',
      border: '1px solid #4da3ff', borderRadius: '2px', padding: '0 4px', margin: '0', outline: 'none',
      minWidth: '80px',
      transformOrigin: '0 100%',
      // anchor on the text's baseline and follow its rotation
      transform: `translate(${e.align === 1 ? '-50%' : e.align === 2 ? '-100%' : '0'}, -85%) rotate(${-e.rot}rad)`,
    } as Partial<CSSStyleDeclaration>);
    // keep the box on the text while the view is zoomed or panned
    const place = () => {
      const r = canvas.getBoundingClientRect(), s = v.toScreen(e.p);
      px = fontPx();
      inp.style.left = `${r.left + s.x}px`; inp.style.top = `${r.top + s.y}px`;
      inp.style.font = `${px}px ${fontCss(ts?.font ?? '')}`;
      inp.style.width = `${Math.max(80, (inp.value.length + 4) * px * 0.65)}px`;
    };
    place();
    v.onRender = place;
    document.body.appendChild(inp);
    inp.focus(); inp.select();
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      open = null;
      if (v.onRender === place) v.onRender = null;
      inp.remove();
      window.removeEventListener('mousedown', onDown, true);
      if (keep && inp.value !== e.text && inp.value.trim()) {
        ed.d.beginEdit(true);
        ed.d.touch(e);
        ed.d.checkpoint();
        e.text = inp.value;
        ed.d.endEdit();
        ed.d.rev++;
        ed.modified();
        ed.log(`문자 수정: ${inp.value}`);
      }
      ed.redrawView();
      canvas.focus();
      resolve();
    };
    inp.addEventListener('input', () => { inp.style.width = `${Math.max(80, (inp.value.length + 4) * px * 0.65)}px`; });
    inp.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
    });
    // panning with the middle button keeps the editor open (AutoCAD); any other click elsewhere keeps the text
    let midPan = false;
    const onDown = (ev: MouseEvent) => { midPan = ev.button === 1; };
    window.addEventListener('mousedown', onDown, true);
    inp.addEventListener('blur', () => {
      if (midPan && !done) { midPan = false; setTimeout(() => { if (!done) inp.focus(); }, 0); return; }
      window.removeEventListener('mousedown', onDown, true);
      finish(true);
    });
  });
}
