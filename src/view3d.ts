// 3D view (3DORBIT): three.js viewer over the drawing area with orbit/pan/zoom, view presets and
// visual styles (wireframe, hidden, shaded, shaded with edges, X-ray). Loaded on demand.
import {
  WebGLRenderer, Scene, OrthographicCamera, Group, BufferGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial,
  LineSegments, LineBasicMaterial, AmbientLight, DirectionalLight, Vector3, Box3, Sphere, Raycaster, Vector2, Color, GridHelper, MOUSE,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Drawing, SolidEnt } from './model';
import { entPaths } from './geom';
import { aciToCss } from './aci';
import { featureEdges } from './mesh';

export type VStyle = 'wire' | 'hidden' | 'shaded' | 'edges' | 'xray';
export const VSTYLES: [VStyle, string][] = [['wire', '와이어프레임'], ['hidden', '숨김'], ['shaded', '음영'], ['edges', '모서리로 음영처리'], ['xray', 'X레이']];
export const VIEW_PRESETS: [string, string, [number, number, number]][] = [
  ['top', '평면', [0, -1e-4, 1]], ['front', '정면', [0, -1, 0]], ['right', '우측면', [1, 0, 0]], ['left', '좌측면', [-1, 0, 0]],
  ['back', '배면', [0, 1, 0]], ['bottom', '저면', [0, -1e-4, -1]],
  ['sw', '남서 등각', [-1, -1, 1]], ['se', '남동 등각', [1, -1, 1]], ['ne', '북동 등각', [1, 1, 1]], ['nw', '북서 등각', [-1, 1, 1]],
];

/** Split vertices per face group so planes look flat and curved faces look smooth. */
function shadedGeometry(e: SolidEnt): BufferGeometry {
  const { v, f } = e;
  const g = e.g ?? [];
  const key = new Map<string, number>();
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  for (let t = 0; t < f.length; t += 3) {
    const a = f[t] * 3, b = f[t + 1] * 3, c = f[t + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    for (let s = 0; s < 3; s++) {
      const vi = f[t + s];
      const k = `${vi}:${g[t / 3] ?? 0}`;
      let j = key.get(k);
      if (j === undefined) { j = pos.length / 3; key.set(k, j); pos.push(v[vi * 3], v[vi * 3 + 1], v[vi * 3 + 2]); nrm.push(0, 0, 0); }
      nrm[j * 3] += n[0]; nrm[j * 3 + 1] += n[1]; nrm[j * 3 + 2] += n[2];
      idx.push(j);
    }
  }
  for (let j = 0; j < nrm.length; j += 3) { const l = Math.hypot(nrm[j], nrm[j + 1], nrm[j + 2]) || 1; nrm[j] /= l; nrm[j + 1] /= l; nrm[j + 2] /= l; }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  return geo;
}

function edgeGeometry(e: SolidEnt): BufferGeometry {
  const pos: number[] = [];
  for (const [a, b] of featureEdges(e.v, e.f, e.g)) pos.push(e.v[a * 3], e.v[a * 3 + 1], e.v[a * 3 + 2], e.v[b * 3], e.v[b * 3 + 1], e.v[b * 3 + 2]);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  return geo;
}

export class Viewer3D {
  root: HTMLDivElement;
  renderer: WebGLRenderer;
  scene = new Scene();
  camera: OrthographicCamera;
  controls: OrbitControls;
  content = new Group();
  grid: GridHelper | null = null;
  style: VStyle = 'edges';
  open = false;
  private fitted = false;
  onPick: (id: number | null, shift: boolean) => void = () => {};
  onClose: () => void = () => {};
  onStyle: (s: VStyle) => void = () => {};
  private ro: ResizeObserver;
  private down: { x: number; y: number } | null = null;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'view3d';
    this.root.style.display = 'none';
    const canvas = document.createElement('canvas');
    this.root.appendChild(canvas);
    this.root.appendChild(this.toolbar());
    host.appendChild(this.root);
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.camera = new OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(-1, -1, 1);
    this.scene.add(this.camera);
    this.scene.add(new AmbientLight(0xffffff, 0.55));
    const key = new DirectionalLight(0xffffff, 1.6); key.position.set(-0.5, 0.8, 1); this.camera.add(key);
    const fill = new DirectionalLight(0xffffff, 0.5); fill.position.set(1, -0.5, 0.3); this.camera.add(fill);
    this.scene.add(this.content);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN };
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => this.render());
    canvas.addEventListener('pointerdown', ev => { this.down = { x: ev.clientX, y: ev.clientY }; });
    canvas.addEventListener('pointerup', ev => {
      if (!this.down || Math.hypot(ev.clientX - this.down.x, ev.clientY - this.down.y) > 4 || ev.button !== 0) return;
      this.down = null;
      this.onPick(this.pickAt(ev.clientX, ev.clientY), ev.shiftKey);
    });
    canvas.addEventListener('dblclick', () => this.fit());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.root);
  }

  private toolbar(): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'v3bar';
    const btn = (label: string, title: string, fn: () => void, cls = '') => {
      const b = document.createElement('button'); b.textContent = label; b.title = title; if (cls) b.className = cls; b.onclick = fn; bar.appendChild(b); return b;
    };
    for (const [name, ko] of VIEW_PRESETS.filter(([n]) => ['top', 'front', 'right', 'sw', 'se', 'ne', 'nw'].includes(n))) btn(ko, `${ko} 보기`, () => this.setView(name));
    const sep = () => { const s = document.createElement('span'); s.className = 'sep'; bar.appendChild(s); };
    sep();
    const sel = document.createElement('select');
    sel.title = '비주얼 스타일 (VS)';
    for (const [k, ko] of VSTYLES) sel.add(new Option(ko, k));
    sel.value = this.style;
    sel.onchange = () => { this.setStyle(sel.value as VStyle); this.onStyle(this.style); };
    bar.appendChild(sel);
    this.styleSel = sel;
    btn('전체', '전체 보기 (더블클릭)', () => this.fit());
    sep();
    btn('2D 도면 ✕', '평면 2D 작업으로 돌아가기 (PLAN)', () => this.close(), 'primary');
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = '왼쪽 끌기: 회전 · 오른쪽/휠 끌기: 이동 · 휠: 확대 · 클릭: 선택';
    bar.appendChild(hint);
    return bar;
  }
  private styleSel: HTMLSelectElement | null = null;

  show() {
    this.open = true;
    this.root.style.display = '';
    this.resize();
    if (!this.fitted) { this.setView('sw'); this.fitted = true; }
    this.render();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.root.style.display = 'none';
    this.onClose();
  }

  resize() {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const a = w / h, half = (this.camera.top - this.camera.bottom) / 2 || 1;
    this.camera.left = -half * a; this.camera.right = half * a;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() { if (this.open) this.renderer.render(this.scene, this.camera); }

  setStyle(s: VStyle) {
    this.style = s;
    if (this.styleSel) this.styleSel.value = s;
    this.applyStyle();
    this.render();
  }

  private applyStyle() {
    for (const o of this.content.children) {
      const role = o.userData.role as string;
      if (role === 'face') {
        const m = (o as Mesh).material as MeshStandardMaterial;
        o.visible = this.style !== 'wire';
        const hidden = this.style === 'hidden';
        m.color.set(hidden ? this.bgColor : o.userData.color);
        m.transparent = this.style === 'xray';
        m.opacity = this.style === 'xray' ? 0.35 : 1;
        m.depthWrite = this.style !== 'xray';
        m.emissive.set(o.userData.sel ? 0x335577 : 0x000000);
        m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 1;
      } else if (role === 'edge') {
        o.visible = this.style !== 'shaded';
        const m = (o as LineSegments).material as LineBasicMaterial;
        m.color.set(o.userData.sel ? '#ffd24a' : this.style === 'edges' ? '#101418' : o.userData.color);
      }
    }
  }

  private bgColor = '#212830';

  /** Rebuild the scene from the drawing (model space). */
  sync(d: Drawing, selection: Set<number>, bg = '#212830') {
    this.bgColor = bg;
    this.scene.background = new Color(bg);
    for (const o of [...this.content.children]) {
      this.content.remove(o);
      const any = o as Mesh;
      any.geometry?.dispose();
      (any.material as MeshStandardMaterial | undefined)?.dispose?.();
    }
    const ents = d.space ? d.modelEnts : d.ents;
    const lines = new Map<string, number[]>();
    for (const e of ents) {
      if (!d.isVisible(e)) continue;
      const color = aciToCss(d.colorOf(e, 7));
      const sel = selection.has(e.id);
      if (e.type === 'solid') {
        const face = new Mesh(shadedGeometry(e), new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05 }));
        face.userData = { role: 'face', id: e.id, color, sel };
        const edge = new LineSegments(edgeGeometry(e), new LineBasicMaterial({ color }));
        edge.userData = { role: 'edge', id: e.id, color, sel };
        this.content.add(face, edge);
        continue;
      }
      if (e.type === 'text' || e.type === 'viewport') continue;
      const k = sel ? '#ffd24a' : color;
      const arr = lines.get(k) ?? lines.set(k, []).get(k)!;
      for (const p of entPaths(d, e)) for (let i = 1; i < p.length; i++) arr.push(p[i - 1].x, p[i - 1].y, 0, p[i].x, p[i].y, 0);
    }
    for (const [color, arr] of lines) {
      const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(arr, 3));
      const l = new LineSegments(g, new LineBasicMaterial({ color }));
      l.userData = { role: 'flat' };
      this.content.add(l);
    }
    this.applyStyle();
    this.render();
  }

  private bounds(): Sphere {
    const b = new Box3().setFromObject(this.content);
    if (b.isEmpty()) b.set(new Vector3(0, 0, 0), new Vector3(100, 100, 100));
    return b.getBoundingSphere(new Sphere());
  }

  setView(name: string) {
    const p = VIEW_PRESETS.find(v => v[0] === name);
    if (!p) return;
    const s = this.bounds();
    const dir = new Vector3(...p[2]).normalize();
    this.controls.target.copy(s.center);
    this.camera.position.copy(s.center).addScaledVector(dir, s.radius * 4 + 1);
    this.camera.lookAt(s.center);
    this.fit(false);
  }

  /** Zoom to show everything, keeping the viewing direction. */
  fit(keepTarget = true) {
    const s = this.bounds();
    if (keepTarget) {
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.controls.target.copy(s.center);
      this.camera.position.copy(s.center).addScaledVector(dir, s.radius * 4 + 1);
    }
    const w = this.root.clientWidth || 800, h = this.root.clientHeight || 600;
    const r = s.radius * 1.15 || 50;
    const a = w / h;
    this.camera.top = r; this.camera.bottom = -r; this.camera.left = -r * a; this.camera.right = r * a;
    this.camera.zoom = 1;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.render();
  }

  /** Current view basis for FLATSHOT: screen right and up in world coordinates. */
  basis(): { right: [number, number, number]; up: [number, number, number] } {
    this.camera.updateMatrixWorld();
    const e = this.camera.matrixWorld.elements;
    return { right: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]] };
  }

  pickAt(cx: number, cy: number): number | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    const ray = new Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const faces = this.content.children.filter(o => o.userData.role === 'face');
    const hit = ray.intersectObjects(faces, false)[0];
    return hit ? (hit.object.userData.id as number) : null;
  }

  /** PNG of the current view (for checks and screenshots). */
  snapshot(): string { this.render(); return this.renderer.domElement.toDataURL('image/png'); }
}
