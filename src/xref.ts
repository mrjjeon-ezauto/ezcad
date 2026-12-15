// External references (XATTACH / XREF manager) and block attribute tools (ATTDEF, BATTMAN, ATTSYNC, WBLOCK).
import { registerCommand, type Cmd } from './commands';
import type { Editor } from './editor';
import { Drawing, type Entity, type Block, type AttDef, type TextEnt, type InsertEnt, type Pt } from './model';
import { importBytes, exportDxf } from './io';
import { openFileDialog, readPath, saveBinary, isTauri } from './platform';
import { modal, fieldsDialog } from './dialogs';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const baseName = (p: string) => (p.split(/[\\/]/).pop() || p).replace(/\.(dwg|dxf)$/i, '');
const isAbs = (p: string) => /^([a-zA-Z]:[\\/]|[\\/])/.test(p);

/** Resolve an xref path against the host drawing's folder. */
export function resolveXrefPath(path: string, hostPath: string | null): string[] {
  const out = [path];
  if (hostPath) {
    const dir = hostPath.replace(/[\\/][^\\/]*$/, '');
    const sep = hostPath.includes('\\') ? '\\' : '/';
    if (!isAbs(path)) out.unshift(`${dir}${sep}${path.replace(/^\.[\\/]/, '')}`);
    out.push(`${dir}${sep}${path.split(/[\\/]/).pop()}`); // same folder as the host (moved projects)
  }
  return [...new Set(out)];
}

/** Copy another drawing's model space into block `name` (layers and nested blocks prefixed "name|"). */
export function fillXrefBlock(host: Drawing, name: string, src: Drawing) {
  const pre = `${name}|`;
  for (const k of [...host.blocks.keys()]) if (k.startsWith(pre)) host.blocks.delete(k);
  host.layers = host.layers.filter(l => !l.name.startsWith(pre));
  const lay = (l: string) => (l === '0' ? '0' : pre + l);
  for (const l of src.layers) if (l.name !== '0') host.layers.push({ ...l, name: lay(l.name) });
  const fix = (e: Entity): Entity => {
    const c = JSON.parse(JSON.stringify(e)) as Entity;
    c.id = host.newId();
    c.layer = lay(c.layer);
    if (c.type === 'insert') c.name = pre + c.name;
    return c;
  };
  for (const [bn, b] of src.blocks) host.blocks.set(pre + bn, { ...b, name: pre + bn, ents: b.ents.map(fix), xref: undefined });
  const blk = host.blocks.get(name);
  const ents = src.modelEnts.filter(e => e.type !== 'viewport').map(fix);
  if (blk) { blk.ents = ents; blk.base = { x: 0, y: 0 }; }
  else host.blocks.set(name, { name, base: { x: 0, y: 0 }, ents, xref: { path: '', status: 'loaded' } });
}

/** Load (or reload) one xref from disk. Returns true when loaded. */
export async function loadXref(d: Drawing, b: Block, hostPath: string | null, wasmDir: string): Promise<boolean> {
  if (!b.xref) return false;
  for (const p of resolveXrefPath(b.xref.path, hostPath)) {
    try {
      const bytes = await readPath(p);
      const { d: src } = await importBytes(bytes, /\.dxf$/i.test(p) ? 'dxf' : 'dwg', wasmDir);
      fillXrefBlock(d, b.name, src);
      b.xref.status = 'loaded';
      return true;
    } catch { /* try next candidate */ }
  }
  b.xref.status = 'notfound';
  return false;
}

/** Load every xref of a freshly opened drawing (desktop only). */
export async function loadAllXrefs(ed: Editor, hostPath: string | null, wasmDir: string) {
  const list = [...ed.d.blocks.values()].filter(b => b.xref && b.xref.status !== 'loaded');
  if (!list.length) return;
  if (!isTauri) { ed.log(`외부참조 ${list.length}개: 웹 미리보기에서는 경로로 불러올 수 없습니다.`); for (const b of list) b.xref!.status = 'notfound'; return; }
  let ok = 0;
  for (const b of list) if (await loadXref(ed.d, b, hostPath, wasmDir)) ok++;
  ed.log(`외부참조 ${ok}/${list.length}개를 불러왔습니다.${ok < list.length ? ' 찾지 못한 것은 XR 창에서 경로를 바꾸세요.' : ''}`);
  ed.redraw();
}

function insertCount(d: Drawing, name: string): number {
  d.syncLayout();
  return [...d.modelEnts, ...d.layouts.flatMap(l => l.ents)].filter(e => e.type === 'insert' && e.name === name).length;
}

export interface XrefHost { hostPath: () => string | null; wasmDir: () => string; refresh: () => void }

export function registerXrefCommands(host: XrefHost) {
  const attach = async (ed: Editor) => {
    const f = await openFileDialog(['dwg', 'dxf'], '외부참조 도면 (DWG, DXF)');
    if (!f) return;
    let name = baseName(f.name);
    const d = ed.d;
    const existing = d.blocks.get(name);
    if (existing && !existing.xref) name = `${name}_xref`;
    ed.log(`외부참조 읽는 중: ${f.name}`);
    const { d: src } = await importBytes(f.bytes, /\.dxf$/i.test(f.name) ? 'dxf' : 'dwg', host.wasmDir());
    d.checkpoint();
    fillXrefBlock(d, name, src);
    const b = d.blocks.get(name)!;
    b.xref = { path: f.path ?? f.name, status: 'loaded' };
    const p = await ed.getPoint('삽입점 지정', undefined, q => [{ id: -1, type: 'insert', layer: d.currentLayer, color: 256, name, p: q, sx: 1, sy: 1, rot: 0 } as Entity]);
    if (!p || typeof p === 'string') { ed.modified(); host.refresh(); return; }
    const sc = await ed.getNumber('축척', 1);
    const rot = await ed.getNumber('회전 각도', 0);
    d.add<InsertEnt>({ type: 'insert', layer: d.currentLayer, color: 256, name, p, sx: sc ?? 1, sy: sc ?? 1, rot: ((rot ?? 0) * Math.PI) / 180 });
    ed.modified(); host.refresh();
    ed.log(`외부참조 "${name}" 첨부 (${b.ents.length}개 객체). 원본이 바뀌면 XR 창에서 다시 로드하세요.`);
  };

  const manager = (ed: Editor) => {
    const d = ed.d;
    const rows = () => {
      const xs = [...d.blocks.values()].filter(b => b.xref);
      if (!xs.length) return '<tr><td colspan="4" class="hint">외부참조가 없습니다. "첨부"를 누르세요.</td></tr>';
      return xs.map(b => `<tr data-n="${esc(b.name)}"><td>${esc(b.name)}</td><td>${{ loaded: '로드됨', unloaded: '언로드', notfound: '<b style="color:#ff7a7a">찾을 수 없음</b>' }[b.xref!.status]}</td><td>${insertCount(d, b.name)}</td><td title="${esc(b.xref!.path)}" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.xref!.path)}</td></tr>`).join('');
    };
    const { box, close } = modal(`
      <h3>외부 참조 (XREF)</h3>
      <div class="tblwrap"><table class="proptable lttable"><thead><tr><th>이름</th><th>상태</th><th>참조</th><th>경로</th></tr></thead><tbody>${rows()}</tbody></table></div>
      <p class="hint">줄을 선택한 뒤 아래 버튼을 누르세요. 결합하면 일반 블록이 되어 원본과의 연결이 끊어집니다.</p>
      <div class="row" style="flex-wrap:wrap">
        <button class="primary" data-a="attach">첨부...</button><button data-a="reload">다시 로드</button><button data-a="unload">언로드</button>
        <button data-a="path">경로 변경...</button><button data-a="bind">결합</button><button data-a="detach">분리</button><button data-a="close">닫기</button>
      </div>`, 600);
    let sel = '';
    const tb = box.querySelector('tbody')!;
    const bind = () => {
      tb.innerHTML = rows();
      tb.querySelectorAll<HTMLTableRowElement>('tr[data-n]').forEach(tr => {
        if (tr.dataset.n === sel) tr.classList.add('cur');
        tr.onclick = () => { sel = tr.dataset.n!; bind(); };
      });
    };
    bind();
    const cur = () => (sel ? d.blocks.get(sel) : undefined);
    const act: Record<string, () => Promise<void> | void> = {
      close: () => close(),
      attach: async () => { close(); await attach(ed); },
      reload: async () => {
        const b = cur(); if (!b) return;
        d.checkpoint();
        const ok = await loadXref(d, b, host.hostPath(), host.wasmDir());
        ed.log(ok ? `"${b.name}" 다시 로드됨` : `"${b.name}" 파일을 찾을 수 없습니다: ${b.xref!.path}`);
        ed.modified(); ed.redraw(); bind();
      },
      unload: () => { const b = cur(); if (!b) return; d.checkpoint(); b.ents = []; b.xref!.status = 'unloaded'; ed.modified(); ed.redraw(); bind(); },
      path: async () => {
        const b = cur(); if (!b) return;
        const f = await openFileDialog(['dwg', 'dxf'], '외부참조 도면');
        if (!f) return;
        const { d: src } = await importBytes(f.bytes, /\.dxf$/i.test(f.name) ? 'dxf' : 'dwg', host.wasmDir());
        d.checkpoint(); fillXrefBlock(d, b.name, src);
        b.xref = { path: f.path ?? f.name, status: 'loaded' };
        ed.modified(); ed.redraw(); bind();
      },
      bind: () => {
        const b = cur(); if (!b) return;
        if (b.xref!.status !== 'loaded') { ed.log('먼저 로드하세요.'); return; }
        d.checkpoint();
        // nested names: "X|blk" -> "X$0$blk" like AutoCAD BIND
        const pre = `${b.name}|`, ren = (n: string) => (n.startsWith(pre) ? `${b.name}$0$${n.slice(pre.length)}` : n);
        for (const l of d.layers) l.name = ren(l.name);
        const all = [...d.blocks.values()];
        d.blocks = new Map(all.map(x => { const nn = ren(x.name); return [nn, { ...x, name: nn }]; }));
        for (const x of d.blocks.values()) for (const e of x.ents) { e.layer = ren(e.layer); if (e.type === 'insert') e.name = ren(e.name); }
        d.blocks.get(b.name)!.xref = undefined;
        ed.modified(); ed.redraw(); bind();
        ed.log(`"${b.name}" 결합됨: 이제 일반 블록입니다.`);
      },
      detach: () => {
        const b = cur(); if (!b) return;
        d.checkpoint();
        const pre = `${b.name}|`;
        d.ents = d.ents.filter(e => !(e.type === 'insert' && e.name === b.name));
        d.syncLayout();
        for (const L of d.layouts) L.ents = L.ents.filter(e => !(e.type === 'insert' && e.name === b.name));
        d.modelEnts = d.modelEnts.filter(e => !(e.type === 'insert' && e.name === b.name));
        if (d.space) d.ents = d.layout(d.space)!.ents;
        for (const k of [...d.blocks.keys()]) if (k === b.name || k.startsWith(pre)) d.blocks.delete(k);
        d.layers = d.layers.filter(l => !l.name.startsWith(pre));
        sel = '';
        ed.modified(); ed.redraw(); bind(); host.refresh();
      },
    };
    box.querySelectorAll<HTMLButtonElement>('[data-a]').forEach(b => { b.onclick = () => { void act[b.dataset.a!]?.(); }; });
  };

  const XATTACH: Cmd = async ed => attach(ed);
  const XREF: Cmd = async ed => manager(ed);
  registerCommand({ name: 'XATTACH', ko: '외부참조 첨부', fn: XATTACH, aliases: ['XA'] });
  registerCommand({ name: 'XREF', ko: '외부참조 관리', fn: XREF, aliases: ['XR', 'EXTERNALREFERENCES', 'IMAGE'] });

  // ---------------- block attributes ----------------
  const ATTDEF: Cmd = async ed => {
    const v = await fieldsDialog('속성 정의 (ATTDEF)', [
      { tag: 'TAG', prompt: '태그 (예: TAG, 품번)', value: '' },
      { tag: 'PROMPT', prompt: '프롬프트 (입력할 때 보이는 질문)', value: '' },
      { tag: 'DEF', prompt: '기본값', value: '' },
      { tag: 'H', prompt: '문자 높이', value: String(ed.d.textHeight) },
      { tag: 'HIDE', prompt: '숨김 (Y/N)', value: 'N' },
    ], '정의한 속성은 BLOCK(B)으로 블록을 만들 때 함께 선택하세요.');
    if (!v?.TAG) return;
    const tag = v.TAG.toUpperCase().replace(/\s+/g, '_');
    const h = parseFloat(v.H) > 0 ? parseFloat(v.H) : ed.d.textHeight;
    const p = await ed.getPoint('시작점 지정');
    if (!p || typeof p === 'string') return;
    ed.d.checkpoint();
    ed.d.add<TextEnt>({ type: 'text', layer: ed.d.currentLayer, color: ed.d.currentColor, p, h, rot: 0, text: tag, align: 0, role: 'attdef', tag, prompt: v.PROMPT || tag, def: v.DEF, hidden: /^y/i.test(v.HIDE) });
    ed.modified();
  };

  const pickBlockName = async (ed: Editor, title: string): Promise<string | null> => {
    const sel = [...ed.ov.selection].map(id => ed.d.ents.find(e => e.id === id)).find(e => e?.type === 'insert') as InsertEnt | undefined;
    if (sel) return sel.name;
    const names = [...ed.d.blocks.values()].filter(b => !b.name.startsWith('*') && !b.name.includes('|') && !b.xref).map(b => b.name);
    if (!names.length) { ed.log('블록이 없습니다.'); return null; }
    const r = await ed.pickEntity(`${title}: 블록 선택 또는 이름 입력 [${names.slice(0, 12).join('/')}${names.length > 12 ? '/…' : ''}]`);
    if (!r) return null;
    if (typeof r === 'string') return ed.d.blocks.has(r) ? r : names.find(n => n.toUpperCase() === r.toUpperCase()) ?? null;
    return r.type === 'insert' ? r.name : null;
  };

  /** Make every insert of a block match its attribute definitions (keeps existing values). */
  const syncInserts = (d: Drawing, name: string): number => {
    const b = d.blocks.get(name);
    if (!b) return 0;
    const defs = b.attdefs ?? [];
    let n = 0;
    d.syncLayout();
    for (const e of [...d.modelEnts, ...d.layouts.flatMap(l => l.ents)]) {
      if (e.type !== 'insert' || e.name !== name) continue;
      const old = e.attrs ?? {};
      const next: Record<string, string> = {};
      for (const a of defs) next[a.tag] = old[a.tag] ?? a.def;
      e.attrs = defs.length ? next : undefined;
      n++;
    }
    return n;
  };

  const BATTMAN: Cmd = async ed => {
    const name = await pickBlockName(ed, '블록 속성 관리자');
    if (!name) return;
    const d = ed.d, b = d.blocks.get(name)!;
    let defs: AttDef[] = JSON.parse(JSON.stringify(b.attdefs ?? []));
    let sel = 0;
    const { box, close } = modal(`
      <h3>블록 속성 관리자 — ${esc(name)}</h3>
      <div class="tblwrap"><table class="proptable lttable"><thead><tr><th>태그</th><th>프롬프트</th><th>기본값</th><th>높이</th><th>숨김</th></tr></thead><tbody></tbody></table></div>
      <div class="row" style="flex-wrap:wrap"><button data-a="add">추가</button><button data-a="del">삭제</button><button data-a="up">위로</button><button data-a="down">아래로</button></div>
      <p class="hint">칸을 직접 고칠 수 있습니다. 적용하면 이 블록의 모든 참조(${insertCount(d, name)}개)가 동기화됩니다 (ATTSYNC).</p>
      <div class="row"><button class="primary" data-a="ok">적용</button><button data-a="cancel">취소</button></div>`, 620);
    const tb = box.querySelector('tbody')!;
    const render = () => {
      tb.innerHTML = defs.map((a, i) => `<tr data-i="${i}" class="${i === sel ? 'cur' : ''}">
        <td><input data-k="tag" value="${esc(a.tag)}"/></td><td><input data-k="prompt" value="${esc(a.prompt)}"/></td><td><input data-k="def" value="${esc(a.def)}"/></td>
        <td><input data-k="h" type="number" step="any" style="width:60px" value="${a.h}"/></td><td><input data-k="hidden" type="checkbox" ${a.hidden ? 'checked' : ''}/></td></tr>`).join('') || '<tr><td colspan="5" class="hint">속성이 없습니다. "추가"를 누르세요.</td></tr>';
      tb.querySelectorAll<HTMLTableRowElement>('tr[data-i]').forEach(tr => {
        const i = +tr.dataset.i!;
        tr.onclick = () => { if (sel !== i) { sel = i; tb.querySelectorAll('tr').forEach(r => r.classList.toggle('cur', r === tr)); } };
        tr.querySelectorAll<HTMLInputElement>('input').forEach(inp => {
          inp.onchange = () => {
            const k = inp.dataset.k!, a = defs[i] as unknown as Record<string, unknown>;
            a[k] = k === 'hidden' ? inp.checked : k === 'h' ? Math.max(0.01, parseFloat(inp.value) || 2.5) : k === 'tag' ? inp.value.toUpperCase().replace(/\s+/g, '_') : inp.value;
          };
          inp.addEventListener('keydown', ev => ev.stopPropagation());
        });
      });
    };
    render();
    const act: Record<string, () => void> = {
      add: () => {
        const last = defs[defs.length - 1];
        const p: Pt = last ? { x: last.p.x, y: last.p.y - last.h * 1.6 } : { ...b.base };
        let n = defs.length + 1; while (defs.some(a => a.tag === `ATTR${n}`)) n++;
        defs.push({ tag: `ATTR${n}`, prompt: `속성${n}`, def: '', p, h: last?.h ?? 2.5, align: 0 });
        sel = defs.length - 1; render();
      },
      del: () => { defs.splice(sel, 1); sel = Math.max(0, sel - 1); render(); },
      up: () => { if (sel > 0) { [defs[sel - 1], defs[sel]] = [defs[sel], defs[sel - 1]]; sel--; render(); } },
      down: () => { if (sel < defs.length - 1) { [defs[sel + 1], defs[sel]] = [defs[sel], defs[sel + 1]]; sel++; render(); } },
      cancel: () => close(),
      ok: () => {
        const tags = defs.map(a => a.tag);
        if (tags.some(t => !t) || new Set(tags).size !== tags.length) { ed.log('태그는 비워둘 수 없고 서로 달라야 합니다.'); return; }
        d.checkpoint();
        b.attdefs = defs.length ? defs : undefined;
        const n = syncInserts(d, name);
        close(); ed.modified(); ed.redraw();
        ed.log(`블록 "${name}" 속성 ${defs.length}개, 참조 ${n}개 동기화됨`);
      },
    };
    box.querySelectorAll<HTMLButtonElement>('[data-a]').forEach(btn => { btn.onclick = () => act[btn.dataset.a!]?.(); });
  };

  const ATTSYNC: Cmd = async ed => {
    const name = await pickBlockName(ed, '속성 동기화');
    if (!name) return;
    ed.d.checkpoint();
    const n = syncInserts(ed.d, name);
    ed.modified(); ed.redraw();
    ed.log(`"${name}" 참조 ${n}개를 블록 정의에 맞췄습니다.`);
  };

  const WBLOCK: Cmd = async ed => {
    const k = (await ed.getString('내보낼 대상 [블록(B)/객체 선택(O)]', 'O'))?.toUpperCase();
    if (!k) return;
    const out = new Drawing();
    out.layers = JSON.parse(JSON.stringify(ed.d.layers.filter(l => !l.name.includes('|'))));
    out.blocks = new Map(JSON.parse(JSON.stringify([...ed.d.blocks])));
    let fname = '블록';
    if (k.startsWith('B')) {
      const name = await pickBlockName(ed, '내보낼 블록');
      if (!name) return;
      const b = ed.d.blocks.get(name)!;
      out.ents = JSON.parse(JSON.stringify(b.ents)).map((e: Entity) => ({ ...e, id: out.newId() }));
      for (const a of b.attdefs ?? []) out.ents.push({ id: out.newId(), type: 'text', layer: '0', color: 256, p: a.p, h: a.h, rot: 0, text: a.tag, align: a.align, role: 'attdef', tag: a.tag, prompt: a.prompt, def: a.def, hidden: a.hidden });
      if (b.base.x || b.base.y) for (const e of out.ents) { const { transformEnt, matTranslate } = await import('./geom'); transformEnt(e, matTranslate(-b.base.x, -b.base.y)); }
      fname = name;
    } else {
      const s = await ed.getSelection('내보낼 객체 선택');
      if (!s.size) return;
      const bp = await ed.getPoint('기준점 지정', undefined);
      const base = bp && typeof bp !== 'string' ? bp : { x: 0, y: 0 };
      const { transformEnt, matTranslate } = await import('./geom');
      out.ents = ed.d.ents.filter(e => s.has(e.id)).map(e => { const c = JSON.parse(JSON.stringify(e)) as Entity; c.id = out.newId(); transformEnt(c, matTranslate(-base.x, -base.y)); return c; });
      ed.ov.selection.clear();
    }
    const dxf = exportDxf(out);
    const p = await saveBinary(`${fname}.dxf`, 'dxf', 'DXF 도면', new TextEncoder().encode(dxf));
    if (p) ed.log(`내보냄: ${p} (${out.ents.length}개 객체) — 다른 도면에서 INSERT 하거나 XATTACH 로 참조할 수 있습니다.`);
  };

  registerCommand({ name: 'ATTDEF', ko: '속성 정의', fn: ATTDEF, aliases: ['ATT', 'DDATTDEF'] });
  registerCommand({ name: 'BATTMAN', ko: '블록 속성 관리자', fn: BATTMAN, aliases: [] });
  registerCommand({ name: 'ATTSYNC', ko: '속성 동기화', fn: ATTSYNC, aliases: [] });
  registerCommand({ name: 'WBLOCK', ko: '블록 쓰기', fn: WBLOCK, aliases: ['W'] });
}

/** Turn attribute-definition texts picked for a new block into the block's attdefs. */
export function takeAttdefs(ents: Entity[]): { ents: Entity[]; attdefs: AttDef[] } {
  const attdefs: AttDef[] = [];
  const rest: Entity[] = [];
  for (const e of ents) {
    if (e.type === 'text' && e.role === 'attdef' && e.tag) attdefs.push({ tag: e.tag, prompt: e.prompt ?? e.tag, p: e.p, h: e.h, align: e.align, def: e.def ?? '', hidden: e.hidden });
    else rest.push(e);
  }
  return { ents: rest, attdefs };
}
