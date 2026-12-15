// Modal dialogs: plot settings and shortcut editor.
import { PAPERS } from './plot';
import { COMMANDS } from './commands';
import { rightClickHtml, readPrefFields, savePrefs, type Prefs } from './options';
import { keyMap, getDefaultAliases, saveShortcuts, resetShortcuts, keyString, toPgp, fromPgp, DEFAULT_KEYS } from './shortcuts';

export function modal(html: string, width = 460, onClose?: () => void): { box: HTMLDivElement; close: () => void } {
  const back = document.createElement('div');
  back.className = 'dlg-back';
  const box = document.createElement('div');
  box.className = 'dlg';
  box.style.maxWidth = box.style.minWidth = `${width}px`;
  box.innerHTML = html;
  back.appendChild(box);
  document.body.appendChild(back);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && document.querySelector('.dlg-back:last-of-type') === back) { ev.stopImmediatePropagation(); ev.preventDefault(); close(); }
  };
  const close = () => { window.removeEventListener('keydown', onKey, true); back.remove(); onClose?.(); document.querySelector<HTMLCanvasElement>('#cv')?.focus(); };
  window.addEventListener('keydown', onKey, true);
  setTimeout(() => box.querySelector<HTMLElement>('input, select, button')?.focus(), 0);
  return { box, close };
}

export interface PlotDialogResult {
  action: 'pdf' | 'print';
  paper: string; landscape: boolean; area: 'extents' | 'display' | 'window';
  scale: 'fit' | number; mono: boolean; lineWidth: number; center: boolean;
}

const PLOT_KEY = 'ezcad.plot';

export function plotDialog(): Promise<PlotDialogResult | null> {
  const s = JSON.parse(localStorage.getItem(PLOT_KEY) || '{}');
  const paper = s.paper || 'A3';
  const { box, close } = modal(`
    <h3>출력 (PLOT)</h3>
    <div class="form">
      <label>용지 크기<select name="paper">${Object.keys(PAPERS).map(p => `<option ${p === paper ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label>방향<select name="orient"><option value="L">가로</option><option value="P" ${s.landscape === false ? 'selected' : ''}>세로</option></select></label>
      <label>출력 영역<select name="area">
        <option value="extents">범위 (전체 도면)</option>
        <option value="display" ${s.area === 'display' ? 'selected' : ''}>현재 화면</option>
        <option value="window" ${s.area === 'window' ? 'selected' : ''}>윈도우 (두 점 지정)</option></select></label>
      <label>축척<select name="scale">
        <option value="fit">용지에 맞춤</option>
        ${[1, 2, 5, 10, 20, 25, 50, 100, 200].map(n => `<option value="${n}" ${String(s.scale) === String(n) ? 'selected' : ''}>1 : ${n}</option>`).join('')}
        <option value="custom">사용자 (1 : N)</option></select></label>
      <label class="custom-scale" style="display:none">1 : <input name="customScale" type="number" min="0.001" step="any" value="${typeof s.scale === 'number' ? s.scale : 1}"/></label>
      <label>선 두께 (mm)<input name="lw" type="number" min="0.05" max="2" step="0.05" value="${s.lineWidth ?? 0.25}"/></label>
      <label class="chk"><input name="mono" type="checkbox" ${s.mono === false ? '' : 'checked'}/> 흑백으로 출력 (monochrome)</label>
      <label class="chk"><input name="center" type="checkbox" ${s.center === false ? '' : 'checked'}/> 용지 가운데에 출력</label>
      <p class="hint">도면 단위는 mm 기준입니다. 1:1 이면 도면의 100이 용지에서 100mm 입니다.</p>
    </div>
    <div class="row"><button class="primary" data-a="pdf">PDF로 저장</button><button data-a="print">인쇄</button><button data-a="cancel">취소</button></div>`);
  const q = <T extends HTMLElement>(n: string) => box.querySelector(`[name=${n}]`) as T;
  const scaleSel = q<HTMLSelectElement>('scale');
  if (s.scale === 'fit' || s.scale === undefined) scaleSel.value = 'fit';
  else if (![1, 2, 5, 10, 20, 25, 50, 100, 200].includes(s.scale)) scaleSel.value = 'custom';
  const syncCustom = () => { (box.querySelector('.custom-scale') as HTMLElement).style.display = scaleSel.value === 'custom' ? '' : 'none'; };
  scaleSel.onchange = syncCustom;
  syncCustom();
  return new Promise(resolve => {
    box.querySelectorAll<HTMLButtonElement>('[data-a]').forEach(b => {
      b.onclick = () => {
        const a = b.dataset.a!;
        if (a === 'cancel') { close(); resolve(null); return; }
        const sv = scaleSel.value;
        const scale: 'fit' | number = sv === 'fit' ? 'fit' : sv === 'custom' ? Math.max(1e-6, parseFloat(q<HTMLInputElement>('customScale').value) || 1) : parseFloat(sv);
        const r: PlotDialogResult = {
          action: a as 'pdf' | 'print',
          paper: q<HTMLSelectElement>('paper').value,
          landscape: q<HTMLSelectElement>('orient').value === 'L',
          area: q<HTMLSelectElement>('area').value as PlotDialogResult['area'],
          scale,
          mono: q<HTMLInputElement>('mono').checked,
          lineWidth: Math.max(0.05, parseFloat(q<HTMLInputElement>('lw').value) || 0.25),
          center: q<HTMLInputElement>('center').checked,
        };
        localStorage.setItem(PLOT_KEY, JSON.stringify(r));
        close();
        resolve(r);
      };
    });
    (box.querySelector('[data-a=pdf]') as HTMLButtonElement).focus();
  });
}

/** Shortcut editor: command aliases (AutoCAD acad.pgp style) and Ctrl/Cmd key shortcuts. */
export function shortcutDialog(onSaved: () => void, exportText: (text: string) => void, importText: () => Promise<string | null>, prefs?: Prefs) {
  const cmds = [...COMMANDS].sort((a, b) => a.name.localeCompare(b.name));
  const keyRows = () => Object.entries(keyMap);
  const { box, close } = modal(`
    <h3>단축키 설정</h3>
    <p class="hint">명령 별칭은 명령창에 입력하는 짧은 이름입니다 (AutoCAD 기본값). 여러 개는 쉼표로 구분하세요.</p>
    <div class="sc-scroll"><table class="sc"><thead><tr><th>명령</th><th>기능</th><th>별칭</th><th>기본값</th></tr></thead><tbody class="al"></tbody></table></div>
    <h4>키보드 단축키 <span class="hint">(맥에서는 Ctrl 대신 ⌘ 도 됩니다)</span></h4>
    <div class="sc-scroll short"><table class="sc"><thead><tr><th>키</th><th>명령</th><th></th></tr></thead><tbody class="ky"></tbody></table></div>
    ${prefs ? `<div class="optdlg">${rightClickHtml(prefs)}</div>` : ''}
    <div class="row left"><button data-a="addkey">키 추가</button><button data-a="export">내보내기 (.pgp)</button><button data-a="import">가져오기</button><button data-a="reset">AutoCAD 기본값으로</button></div>
    <div class="row"><button class="primary" data-a="save">저장</button><button data-a="cancel">취소</button></div>`, 640);
  const al = box.querySelector('tbody.al')!;
  for (const c of cmds) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${c.name}</td><td>${c.ko}</td><td><input data-cmd="${c.name}" value="${c.aliases.join(', ')}"/></td><td class="def">${getDefaultAliases(c.name).join(', ')}</td>`;
    al.appendChild(tr);
  }
  const ky = box.querySelector('tbody.ky')!;
  const cmdOptions = (sel: string) => cmds.map(c => `<option value="${c.name}" ${c.name === sel ? 'selected' : ''}>${c.name} (${c.ko})</option>`).join('');
  const addKeyRow = (k: string, cmd: string) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input class="keycap" readonly value="${k}" placeholder="여기를 누르고 키 입력"/></td><td><select>${cmdOptions(cmd)}</select></td><td><button class="del">삭제</button></td>`;
    const inp = tr.querySelector('input')!;
    inp.addEventListener('keydown', ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const ks = keyString(ev);
      if (ks) inp.value = ks;
    });
    (tr.querySelector('.del') as HTMLButtonElement).onclick = () => tr.remove();
    ky.appendChild(tr);
  };
  for (const [k, v] of keyRows()) addKeyRow(k, v);

  const collect = () => {
    const aliases: Record<string, string[]> = {};
    box.querySelectorAll<HTMLInputElement>('input[data-cmd]').forEach(i => {
      aliases[i.dataset.cmd!] = i.value.split(/[,\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
    });
    const keys: Record<string, string> = {};
    ky.querySelectorAll('tr').forEach(tr => {
      const k = (tr.querySelector('input') as HTMLInputElement).value.trim();
      const c = (tr.querySelector('select') as HTMLSelectElement).value;
      if (k) keys[k] = c;
    });
    return { aliases, keys };
  };
  const conflicts = (aliases: Record<string, string[]>) => {
    const seen = new Map<string, string>();
    const out: string[] = [];
    for (const [c, list] of Object.entries(aliases)) for (const a of list) {
      const other = seen.get(a) ?? (COMMANDS.some(x => x.name === a && x.name !== c) ? a : undefined);
      if (other && other !== c) out.push(`${a} (${other}, ${c})`);
      seen.set(a, c);
    }
    return out;
  };
  const fill = (aliases: Record<string, string[]>, keys: Record<string, string>) => {
    box.querySelectorAll<HTMLInputElement>('input[data-cmd]').forEach(i => { i.value = (aliases[i.dataset.cmd!] ?? []).join(', '); });
    ky.innerHTML = '';
    for (const [k, v] of Object.entries(keys)) addKeyRow(k, v);
  };

  box.querySelectorAll<HTMLButtonElement>('[data-a]').forEach(b => {
    b.onclick = async () => {
      switch (b.dataset.a) {
        case 'cancel': close(); break;
        case 'addkey': addKeyRow('', 'LINE'); break;
        case 'reset':
          fill(Object.fromEntries(cmds.map(c => [c.name, getDefaultAliases(c.name)])), { ...DEFAULT_KEYS });
          break;
        case 'export': exportText(toPgp()); break;
        case 'import': {
          const t = await importText();
          if (t) { const r = fromPgp(t); fill(r.aliases, r.keys); }
          break;
        }
        case 'save': {
          const { aliases, keys } = collect();
          const cf = conflicts(aliases);
          if (cf.length) { alertBox(box, '같은 별칭이 여러 명령에 지정되어 있습니다: ' + cf.join(', ')); return; }
          saveShortcuts(aliases, keys);
          if (prefs) { readPrefFields(box, prefs); savePrefs(prefs); }
          close();
          onSaved();
          break;
        }
        case 'reset-all': resetShortcuts(); close(); onSaved(); break;
      }
    };
  });
}

function alertBox(box: HTMLElement, msg: string) {
  let p = box.querySelector('.err') as HTMLElement | null;
  if (!p) { p = document.createElement('p'); p.className = 'err'; box.insertBefore(p, box.querySelector('.row')); }
  p.textContent = msg;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Edit a list of named values (block attributes, title block). Resolves null on cancel. */
export function fieldsDialog(title: string, fields: { tag: string; prompt: string; value: string }[], note = ''): Promise<Record<string, string> | null> {
  return new Promise(resolve => {
    let done = false;
    const finish = (v: Record<string, string> | null) => { if (!done) { done = true; resolve(v); } };
    const { box, close } = modal(`
      <h3>${esc(title)}</h3>${note ? `<p>${esc(note)}</p>` : ''}
      <div class="form">${fields.map((f, i) => `<label>${esc(f.prompt)} <small style="color:#8794a1">(${esc(f.tag)})</small><input data-i="${i}" value="${esc(f.value)}" /></label>`).join('')}</div>
      <div class="row"><button class="primary" data-a="ok">확인</button><button data-a="cancel">취소</button></div>`, 420, () => finish(null));
    const ok = () => {
      const out: Record<string, string> = {};
      box.querySelectorAll<HTMLInputElement>('input[data-i]').forEach(inp => { out[fields[+inp.dataset.i!].tag] = inp.value.trim(); });
      finish(out);
      close();
    };
    box.querySelector<HTMLButtonElement>('[data-a=ok]')!.onclick = ok;
    box.querySelector<HTMLButtonElement>('[data-a=cancel]')!.onclick = () => close();
    box.querySelectorAll<HTMLInputElement>('input').forEach(inp => inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); ok(); } }));
  });
}
