// Plot preview, sheet list (batch plot / PUBLISH) and sending the result to a printer or a PDF.
import * as pdfjs from 'pdfjs-dist';
import { modal, PRINTER_PDF, PRINTER_VIEWER } from './dialogs';
import { plotPages, plotLayout, type PlotPage } from './plot';
import { saveBinary, openWithSystem, printPdf, isTauri, type PrinterInfo } from './platform';

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const FONT_URL = () => new URL('./fonts/NanumGothic-Regular.ttf', document.baseURI).href;

export interface Sheet { label: string; page: PlotPage; on: boolean }

const scaleText = (p: PlotPage) => (p.o.scale === 'fit' ? '용지에 맞춤' : `1:${p.o.scale}`);
const paperText = (p: PlotPage) => {
  const { pw, ph } = plotLayout(p.o);
  return `${p.o.size ? `${Math.round(pw)}×${Math.round(ph)}mm` : p.o.paper} ${pw >= ph ? '가로' : '세로'}`;
};

/** Paper name for the printer (CUPS media), or '' when the sheets use different sizes. */
export function mediaOf(pages: PlotPage[]): string {
  const names = new Set(pages.map(p => (p.o.size ? '' : String(p.o.paper))));
  return names.size === 1 ? [...names][0] : '';
}

/** Send a finished PDF where the user chose. Returns a status line for the command history. */
export async function deliver(pdf: Uint8Array, base: string, printer: string, copies: number, media: string): Promise<string> {
  if (printer === PRINTER_PDF) {
    const p = await saveBinary(`${base}.pdf`, 'pdf', 'PDF', pdf);
    return p ? `PDF 저장됨: ${p}` : 'PDF 저장을 취소했습니다.';
  }
  if (printer === PRINTER_VIEWER || !isTauri) {
    await openWithSystem(`${base}-출력.pdf`, pdf);
    return 'PDF를 열었습니다. 보기 프로그램에서 인쇄(Ctrl+P / ⌘P)를 누르세요.';
  }
  try {
    await printPdf(`${base}-출력.pdf`, pdf, printer, copies, media);
    return `"${printer}" 프린터로 보냈습니다 (${copies}부).`;
  } catch (e) {
    await openWithSystem(`${base}-출력.pdf`, pdf);
    return `프린터로 바로 보내지 못했습니다 (${String(e).slice(0, 160)}). 대신 PDF를 열었으니 보기 프로그램에서 인쇄하세요.`;
  }
}

/** Print preview: every page of the PDF, with page navigation. Resolves 'print' | 'back' | null. */
export function previewDialog(pdf: Uint8Array, pages: PlotPage[], labels: string[], printerLabel: string): Promise<'print' | 'back' | null> {
  return new Promise(resolve => {
    let done = false;
    const fin = (v: 'print' | 'back' | null) => { if (!done) { done = true; resolve(v); } };
    const { box, close } = modal(`
      <h3>미리보기 <small class="pinfo"></small></h3>
      <div class="pvwrap"><canvas class="pv"></canvas></div>
      <div class="row pvnav"><button data-a="prev">◀ 이전</button><span class="pno"></span><button data-a="next">다음 ▶</button></div>
      <div class="row"><button data-a="back" class="left">설정으로 돌아가기</button><button class="primary" data-a="print">${esc(printerLabel)}</button><button data-a="close">닫기</button></div>`, 980, () => fin(null));
    box.classList.add('pvdlg');
    const cv = box.querySelector('canvas.pv') as HTMLCanvasElement;
    let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']> | null = null;
    let cur = 0;
    let busy = false;
    const draw = async () => {
      if (!doc || busy) return;
      busy = true;
      try {
        const pg = await doc.getPage(cur + 1);
        const v1 = pg.getViewport({ scale: 1 });
        const maxW = Math.min(window.innerWidth * 0.86, 940), maxH = window.innerHeight * 0.66;
        const k = Math.min(maxW / v1.width, maxH / v1.height);
        const dpr = window.devicePixelRatio || 1;
        const vp = pg.getViewport({ scale: k * dpr });
        cv.width = vp.width; cv.height = vp.height;
        cv.style.width = `${vp.width / dpr}px`; cv.style.height = `${vp.height / dpr}px`;
        await pg.render({ canvasContext: cv.getContext('2d')!, viewport: vp, canvas: cv } as Parameters<typeof pg.render>[0]).promise;
        const p = pages[cur];
        (box.querySelector('.pinfo') as HTMLElement).textContent = `${labels[cur] ?? ''} · ${paperText(p)} · ${scaleText(p)}`;
        (box.querySelector('.pno') as HTMLElement).textContent = `${cur + 1} / ${pages.length}`;
        (box.querySelector('[data-a=prev]') as HTMLButtonElement).disabled = cur === 0;
        (box.querySelector('[data-a=next]') as HTMLButtonElement).disabled = cur >= pages.length - 1;
      } finally { busy = false; }
    };
    (box.querySelector('.pvnav') as HTMLElement).style.display = pages.length > 1 ? '' : 'none';
    void pdfjs.getDocument({ data: pdf.slice() }).promise.then(d => { doc = d; return draw(); });
    box.querySelector<HTMLButtonElement>('[data-a=prev]')!.onclick = () => { if (cur > 0) { cur--; void draw(); } };
    box.querySelector<HTMLButtonElement>('[data-a=next]')!.onclick = () => { if (cur < pages.length - 1) { cur++; void draw(); } };
    box.addEventListener('keydown', ev => { if (ev.key === 'ArrowLeft') box.querySelector<HTMLButtonElement>('[data-a=prev]')!.click(); if (ev.key === 'ArrowRight') box.querySelector<HTMLButtonElement>('[data-a=next]')!.click(); });
    box.querySelector<HTMLButtonElement>('[data-a=print]')!.onclick = () => { fin('print'); close(); };
    box.querySelector<HTMLButtonElement>('[data-a=back]')!.onclick = () => { fin('back'); close(); };
    box.querySelector<HTMLButtonElement>('[data-a=close]')!.onclick = () => close();
  });
}

const BATCH_KEY = 'ezcad.batchplot';
/** Sheet list for batch plots: tick, reorder, choose printer, preview, plot. */
export function sheetListDialog(title: string, sheets: Sheet[], printers: PrinterInfo[], note = ''): Promise<{ sheets: Sheet[]; printer: string; copies: number; action: 'plot' | 'preview' } | null> {
  const s = JSON.parse(localStorage.getItem(BATCH_KEY) || '{}');
  const plotS = JSON.parse(localStorage.getItem('ezcad.plot') || '{}');
  const last: string = s.printer ?? plotS.printer ?? printers.find(p => p.default)?.name ?? PRINTER_PDF;
  return new Promise(resolve => {
    let done = false;
    const fin = (v: Parameters<typeof resolve>[0]) => { if (!done) { done = true; resolve(v); } };
    const list = [...sheets];
    const { box, close } = modal(`
      <h3>${esc(title)}</h3>${note ? `<p class="hint">${esc(note)}</p>` : ''}
      <div class="row left"><button data-a="all">모두 선택</button><button data-a="none">모두 해제</button></div>
      <div class="sc-scroll sheetlist"><table class="sc"><thead><tr><th></th><th>#</th><th>장</th><th>용지</th><th>축척</th><th>순서</th></tr></thead><tbody></tbody></table></div>
      <div class="form">
        <label>프린터/플로터<select name="printer">
          <option value="${PRINTER_PDF}">PDF 파일 한 개로 저장 (여러 쪽)</option>
          ${printers.map(p => `<option value="${esc(p.name)}">${esc(p.name)}${p.default ? ' (기본)' : ''}</option>`).join('')}
          <option value="${PRINTER_VIEWER}">${isTauri ? 'PDF 보기 프로그램에서 열어 인쇄' : '브라우저에서 열어 인쇄'}</option></select></label>
        <label class="copies">인쇄 매수<input name="copies" type="number" min="1" max="99" value="${s.copies ?? 1}"/></label>
      </div>
      <div class="row"><button data-a="preview" class="left">미리보기...</button><button class="primary" data-a="plot">출력</button><button data-a="cancel">취소</button></div>`, 640, () => fin(null));
    const body = box.querySelector('tbody') as HTMLElement;
    const render = () => {
      body.innerHTML = list.map((sh, i) => `<tr data-i="${i}"><td><input type="checkbox" ${sh.on ? 'checked' : ''}></td><td>${i + 1}</td><td>${esc(sh.label)}</td><td>${esc(paperText(sh.page))}</td><td>${esc(scaleText(sh.page))}</td>
        <td><button data-m="-1" ${i ? '' : 'disabled'}>▲</button><button data-m="1" ${i < list.length - 1 ? '' : 'disabled'}>▼</button></td></tr>`).join('');
      body.querySelectorAll<HTMLTableRowElement>('tr').forEach(tr => {
        const i = +tr.dataset.i!;
        (tr.querySelector('input') as HTMLInputElement).onchange = ev => { list[i].on = (ev.target as HTMLInputElement).checked; };
        tr.querySelectorAll<HTMLButtonElement>('[data-m]').forEach(b => b.onclick = () => {
          const j = i + +b.dataset.m!;
          [list[i], list[j]] = [list[j], list[i]];
          render();
        });
      });
    };
    render();
    const prSel = box.querySelector('[name=printer]') as HTMLSelectElement;
    prSel.value = [...prSel.options].some(o => o.value === last) ? last : PRINTER_PDF;
    const syncCopies = () => { (box.querySelector('.copies') as HTMLElement).style.display = prSel.value.startsWith('__') ? 'none' : ''; };
    prSel.onchange = syncCopies; syncCopies();
    box.querySelector<HTMLButtonElement>('[data-a=all]')!.onclick = () => { list.forEach(x => (x.on = true)); render(); };
    box.querySelector<HTMLButtonElement>('[data-a=none]')!.onclick = () => { list.forEach(x => (x.on = false)); render(); };
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    const go = (action: 'plot' | 'preview') => {
      const copies = Math.max(1, Math.min(99, parseInt((box.querySelector('[name=copies]') as HTMLInputElement).value) || 1));
      localStorage.setItem(BATCH_KEY, JSON.stringify({ printer: prSel.value, copies }));
      const chosen = list.filter(x => x.on);
      if (!chosen.length) return;
      fin({ sheets: chosen, printer: prSel.value, copies, action });
      close();
    };
    box.querySelector<HTMLButtonElement>('[data-a=plot]')!.onclick = () => go('plot');
    box.querySelector<HTMLButtonElement>('[data-a=preview]')!.onclick = () => go('preview');
  });
}

/** Plot sheets: build one PDF, optionally preview first, then deliver. */
export async function runSheets(sheets: Sheet[], printer: string, copies: number, preview: boolean, base: string, log: (s: string) => void): Promise<'done' | 'back' | 'cancel'> {
  const pages = sheets.map(s => s.page);
  log(`${pages.length}장 PDF 만드는 중...`);
  const pdf = await plotPages(pages, FONT_URL());
  if (preview) {
    const label = printer === PRINTER_PDF ? 'PDF로 저장' : printer === PRINTER_VIEWER ? '보기 프로그램에서 열기' : `인쇄 (${printer})`;
    const r = await previewDialog(pdf, pages, sheets.map(s => s.label), label);
    if (r !== 'print') return r === 'back' ? 'back' : 'cancel';
  }
  log(await deliver(pdf, base, printer, copies, mediaOf(pages)));
  return 'done';
}
