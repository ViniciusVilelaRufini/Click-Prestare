import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraCalibrada, Ponto, baseDaCamera } from '../cena';
import { Acompanhamento, Esqueleto, JUNTA } from '../esqueleto';
import { Pessoa3d } from '../pessoa-3d';
import { Caixa, PessoaNaCamera, QuemVe } from '../quem-ve';
import { FonteDeQuadro } from '../recorte-rosto';
import { Cor3 } from '../luz';
import { Mancha } from './movimento';
import { Veiculo3d } from './veiculo-3d';
import { TAMANHO, VEICULO, Veiculos, caixaNaCamera } from './veiculos';
import { Desenho, Retangulo, chaoDaCamera, limites } from './desenho';

/** Parede baixa: dá para ver dentro de todas as áreas ao mesmo tempo. */
const PAREDE_M = 1.1;

const VERTICE = `
varying vec3 vPos; varying vec3 vNor;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; vNor = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`;

/** A imagem de uma câmera deitada no chão e nas paredes das áreas dela. Uma passada por câmera: não há limite de quantas. */
const FRAGMENTO = `
varying vec3 vPos; varying vec3 vNor;
uniform sampler2D video; uniform vec3 pos; uniform vec3 frente; uniform vec3 direita; uniform vec3 cima; uniform float foco; uniform float dist; uniform float alto;
void main() {
  vec3 d = vPos - pos;
  float z = dot(d, frente);
  if (z < 0.05) discard;
  vec2 n = vec2(dot(d, direita), dot(d, cima)) / z;
  float r2 = dot(n, n);
  if (dist < 0.0 && r2 > -1.0 / (3.0 * dist)) discard;
  vec2 uv = 0.5 + foco * n * (1.0 + dist * r2) / vec2(1280.0, alto);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
  vec2 b = min(uv, 1.0 - uv);
  // Muito de lado, a imagem vira um risco esticado: ali vale mais o desenho.
  float peso = smoothstep(0.0, 0.03, min(b.x, b.y)) * smoothstep(0.03, 0.12, -dot(normalize(d), vNor));
  gl_FragColor = vec4(texture2D(video, uv).rgb, peso);
}`;

const CHAO = `
varying vec3 vPos; varying vec3 vNor;
uniform float cegos; uniform float limpo;
void main() {
  float lista = step(0.5, fract((vPos.x + vPos.z) * 1.2));
  bool piso = vNor.y > 0.5;
  vec3 c = piso ? vec3(0.21, 0.215, 0.225) : vec3(0.30, 0.305, 0.32);
  vec3 claro = piso ? vec3(0.845, 0.852, 0.862) : mix(vec3(0.70, 0.712, 0.728), vec3(0.90, 0.906, 0.915), clamp(vPos.y / ${PAREDE_M.toFixed(2)}, 0.0, 1.0));
  c = mix(c, claro, limpo);
  gl_FragColor = vec4(mix(c, vec3(1.0, 0.55, 0.1) * (0.55 + 0.2 * lista), 0.75 * cegos), 1.0);
}`;

/** O terreno em volta, que some na névoa. */
const TERRENO = `
varying vec3 vPos; varying vec3 vNor;
uniform vec3 meio; uniform float raio;
void main() {
  float d = length(vPos.xz - meio.xz) / raio;
  gl_FragColor = vec4(mix(vec3(0.80, 0.808, 0.82), vec3(${[0xec, 0xed, 0xef].map((v) => (v / 255).toFixed(4)).join(', ')}), smoothstep(0.35, 1.0, d)), 1.0);
}`;
const FUNDO = '#0b0b0c';
const FUNDO_LIMPO = '#ecedef';
const AZUL = '#2f6df0';
const AMARELO = '#ffc83d';

/** Uma pessoa vista por uma câmera agora: o corpo no condomínio e onde ela está na imagem. */
export interface AchadoNaPlanta {
  esqueleto: Esqueleto;
  caixa: Caixa;
}

export interface CameraNoPalco {
  fonte: FonteDeQuadro | null;
  noAr: boolean;
  /** Muda a cada imagem nova; sem isto, a imagem é relida a cada quadro. */
  versao?: number;
}
interface Projecao {
  id: string;
  malha: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  textura: THREE.Texture | null;
  de: FonteDeQuadro | null;
  tamanho: string;
  versao?: number;
  marca: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

/** O condomínio desenhado pelo implementador, um andar por vez, com a imagem das câmeras no chão e as pessoas andando nele. */
export class PalcoPlanta {
  private readonly render: THREE.WebGLRenderer;
  private readonly mundo = new THREE.Scene();
  private readonly olho = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 20_000);
  private readonly controles: OrbitControls;
  private andar = new THREE.Group();
  private descartar: { dispose(): void }[] = [];
  private projecoes: Projecao[] = [];
  private limite: Retangulo = { x: 0, z: 0, larg: 30, fundo: 20 };
  private readonly cegos = { value: 0 };
  private readonly limpo = { value: 1 };
  /** A imagem da planta, embaixo de tudo. */
  private papel: THREE.MeshBasicMaterial | null = null;
  /** O que só aparece no mapa limpo. */
  private soNoLimpo: THREE.Object3D[] = [];
  private readonly acompanha = new Acompanhamento();
  private readonly pessoas = new Map<number, Pessoa3d>();
  /** Anel no chão embaixo de cada pessoa: num terreno grande, o boneco sozinho some. */
  private readonly aneis = new Map<number, THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>>();
  private readonly formaDoAnel = new THREE.RingGeometry(0.75, 1, 40).rotateX(-Math.PI / 2);
  private montagem = 0;
  private readonly amostras: Pessoa3d[] = [];
  private readonly amostraDeVeiculo = Veiculo3d.amostra();
  /** A placa de vídeo já sabe desenhar gente. */
  private aquecido = false;
  /** E veículo, que fica pronto bem antes. */
  private veiculoPronto = false;
  private readonly quem = new QuemVe();
  private readonly veiculos = new Veiculos();
  private readonly modelos = new Map<number, Veiculo3d>();
  private cameras: Record<string, CameraCalibrada> = {};
  /** Pessoa sob o cursor. */
  private apontada: number | null = null;

  constructor(private readonly tela: HTMLCanvasElement) {
    this.render = new THREE.WebGLRenderer({ canvas: tela, antialias: true });
    this.mundo.background = new THREE.Color(FUNDO_LIMPO);
    this.controles = new OrbitControls(this.olho, tela);
    const pronto = () => (this.aquecido = true);
    const veiculo = () => (this.veiculoPronto = true);
    void this.render.compileAsync(this.amostraDeVeiculo.grupo, this.olho, this.mundo).then(veiculo, veiculo);
    void Pessoa3d.aquecer(this.render, this.olho, this.mundo, this.amostras).then(pronto, pronto);
    this.veiculos.aoReconhecer = (caminho) => {
      // Até ter certeza, a moto de frente passava por gente.
      const ps = this.acompanha.pessoas;
      for (const p of [...ps]) {
        const [x, , z] = p.esqueleto.juntas[JUNTA.cabeca];
        if (caminho.some((q) => Math.hypot(q.x - x, q.z - z) < 1.5)) ps.splice(ps.indexOf(p), 1);
      }
    };
    this.controles.maxPolarAngle = Math.PI * 0.48; // nunca por baixo do chão
  }

  mostrar(d: Desenho, andar: number, planta: string | null): void {
    const vez = ++this.montagem;
    this.limparAndar();
    this.limite = limites(d, andar);
    this.cameras = Object.fromEntries(Object.entries(d.encaixes).filter(([, e]) => e.andar === andar).map(([id, e]) => [id, e.camera]));
    const p = d.andares[andar]?.planta;
    if (p && planta) {
      const g = this.guardar(new THREE.PlaneGeometry(p.larg, p.alto).rotateX(-Math.PI / 2).translate(p.larg / 2, -0.03, p.alto / 2));
      const mat = this.guardar(new THREE.MeshBasicMaterial({ color: '#8a8a8a', transparent: true }));
      this.papel = mat;
      this.andar.add(new THREE.Mesh(g, mat));
      void new THREE.TextureLoader().loadAsync(planta).then((t) => {
        if (vez !== this.montagem) return t.dispose();
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        mat.map = this.guardar(t);
        mat.needsUpdate = true;
      }).catch(() => undefined);
    }
    const areas = d.areas.filter((a) => a.andar === andar);
    if (areas.length) {
      const mat = this.guardar(new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader: CHAO, uniforms: { cegos: this.cegos, limpo: this.limpo } }));
      this.andar.add(new THREE.Mesh(this.guardar(sala(areas)), mat));
      for (const a of areas) this.andar.add(this.placa(a.nome, a));
    }
    this.cercar(areas);
    Object.entries(d.encaixes).filter(([, e]) => e.andar === andar).forEach(([id, e], i) => this.projetar(id, e.camera, chaoDaCamera(d, e), i));
    this.mundo.add(this.andar);
    this.olhar('geral');
  }

  /** No mapa limpo: o terreno claro em volta e o contorno azul de cada área. */
  private cercar(areas: Retangulo[]): void {
    const l = this.limite;
    const [cx, cz, lado] = [l.x + l.larg / 2, l.z + l.fundo / 2, Math.max(l.larg, l.fundo)];
    const terreno = new THREE.Mesh(
      this.guardar(new THREE.CircleGeometry(lado * 2.4, 64).rotateX(-Math.PI / 2).translate(cx, -0.06, cz)),
      this.guardar(new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader: TERRENO, uniforms: { meio: { value: new THREE.Vector3(cx, 0, cz) }, raio: { value: lado * 2 } } })),
    );
    const fio = Math.min(0.12, Math.max(0.03, lado * 0.004));
    const azul = this.guardar(new THREE.MeshBasicMaterial({ color: AZUL }));
    const linhas = areas.flatMap((a) =>
      [[a.x + a.larg / 2, a.z, a.larg, fio], [a.x + a.larg / 2, a.z + a.fundo, a.larg, fio], [a.x, a.z + a.fundo / 2, fio, a.fundo], [a.x + a.larg, a.z + a.fundo / 2, fio, a.fundo]].map(([x, z, dx, dz]) => {
        // Para dentro da parede: a linha fica no chão da área.
        const p = (v: number, meio: number) => v + Math.sign(meio - v) * fio * 1.5;
        const m = new THREE.Mesh(this.guardar(new THREE.PlaneGeometry(dx, dz).rotateX(-Math.PI / 2)), azul);
        m.position.set(dx === fio ? p(x, a.x + a.larg / 2) : x, 0.012, dz === fio ? p(z, a.z + a.fundo / 2) : z);
        return m;
      }),
    );
    this.soNoLimpo = [terreno, ...linhas];
    this.andar.add(...this.soNoLimpo);
  }

  private projetar(id: string, c: CameraCalibrada, chao: Retangulo[], ordem: number): void {
    const b = baseDaCamera(c);
    const v = (p: Ponto) => ({ value: new THREE.Vector3(...p) });
    const mat = this.guardar(
      new THREE.ShaderMaterial({
        vertexShader: VERTICE,
        fragmentShader: FRAGMENTO,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1 - ordem * 0.1,
        polygonOffsetUnits: -2 - ordem,
        uniforms: { video: { value: null }, pos: v(c.posicao), frente: v(b.frente), direita: v(b.direita), cima: v(b.cima), foco: { value: c.foco }, dist: { value: c.distorcao }, alto: { value: c.alto ?? 720 } },
      }),
    );
    const malha = new THREE.Mesh(this.guardar(sala(chao)), mat);
    malha.renderOrder = 1 + ordem;
    malha.visible = false;
    const raio = this.raioDaMarca();
    const marca = new THREE.Mesh(this.guardar(new THREE.SphereGeometry(raio, 16, 12)), this.guardar(new THREE.MeshBasicMaterial({ color: '#8a8a8a' })));
    marca.position.set(...c.posicao);
    // Haste até o chão: sem ela não se sabe em cima de que ponto a câmera está.
    const haste = new THREE.Line(this.guardar(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...c.posicao), new THREE.Vector3(c.posicao[0], 0, c.posicao[2])])), this.guardar(new THREE.LineBasicMaterial({ color: '#8a7a45' })));
    this.andar.add(malha, marca, haste);
    this.projecoes.push({ id, malha, textura: null, de: null, tamanho: '', marca });
  }

  private raioDaMarca(): number {
    return Math.min(0.5, Math.max(0.05, Math.max(this.limite.larg, this.limite.fundo) * 0.008));
  }

  private placa(nome: string, r: Retangulo): THREE.Sprite {
    const c = Object.assign(document.createElement('canvas'), { width: 512, height: 96 });
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.font = '600 52px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const larg = Math.min(500, ctx.measureText(nome).width + 56);
    ctx.fillStyle = 'rgba(28,30,34,.88)';
    ctx.beginPath();
    ctx.roundRect(256 - larg / 2, 8, larg, 80, 40);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(nome, 256, 50, 444);
    const t = this.guardar(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(this.guardar(new THREE.SpriteMaterial({ map: t, depthTest: false, sizeAttenuation: false })));
    s.scale.set(0.24, 0.045, 1);
    s.position.set(r.x + r.larg / 2, PAREDE_M + 0.2, r.z);
    s.renderOrder = 1000;
    return s;
  }

  olhar(de: 'geral' | 'alto'): void {
    const l = this.limite;
    const alvo = new THREE.Vector3(l.x + l.larg / 2, 0, l.z + l.fundo / 2);
    const lado = Math.max(l.fundo, l.larg / Math.max(1, this.olho.aspect), 3);
    if (de === 'alto') this.olho.position.set(alvo.x, lado * 1.35, alvo.z + 0.01);
    else this.olho.position.set(alvo.x, lado * 0.95, alvo.z + lado * 0.9);
    this.controles.maxDistance = lado * 4;
    this.controles.target.copy(alvo);
    this.controles.update();
  }

  /** Quem uma câmera vê agora. */
  ler(camera: string, achados: AchadoNaPlanta[], agora: number): void {
    const lugar = (e: Esqueleto): [number, number] => [e.juntas[JUNTA.cabeca][0], e.juntas[JUNTA.cabeca][2]];
    const lidos = achados.map((a) => ({ ...a, lugar: lugar(a.esqueleto), detalhe: a.esqueleto.visto.some((v) => v > 0) ? 1 : 0 }));
    const dela = this.quem.soDela(camera, lidos, this.acompanha.pessoas.map((p) => ({ id: p.id, lugar: lugar(p.esqueleto) })), agora);
    this.acompanha.ler(dela.map((a) => a.esqueleto), agora).forEach((id, i) => this.quem.viu(id, camera, dela[i].caixa, agora, dela[i].detalhe));
  }

  /** Carros e motos que uma câmera vê agora. Devolve as manchas que são deles, e onde estão os estacionados na imagem. */
  lerVeiculos(camera: string, chao: Retangulo[], manchas: Mancha[], agora: number, corDe: (m: Mancha) => Cor3 | undefined): { deles: Set<Mancha>; estacionados: Mancha[] } {
    const c = this.cameras[camera];
    if (!c) return { deles: new Set(), estacionados: [] };
    const deles = this.veiculos.ler(camera, c, chao, manchas, agora, corDe);
    const estacionados: Mancha[] = [];
    for (const v of this.veiculos.lista) {
      const caixa = caixaNaCamera(v, c);
      if (caixa && v.parado) estacionados.push(caixa);
      if (caixa && (v.parado || v.vistoEm === agora)) this.quem.viu(VEICULO + v.id, camera, caixa, agora);
    }
    return { deles, estacionados };
  }

  /** Algo se mexendo: o desenho precisa de todos os quadros. */
  get temGente(): boolean {
    return this.acompanha.pessoas.length > 0 || this.veiculos.lista.some((v) => !v.parado);
  }

  /** A câmera que está vendo a pessoa, de preferência a `atual`. */
  pessoa(id: number, atual?: string): PessoaNaCamera | null {
    return this.quem.de(id, performance.now(), atual);
  }

  /** Pessoa neste ponto da tela (0 a 1), com folga: num terreno grande o boneco é pequeno. Fica destacada até a próxima chamada. */
  apontar(x: number, y: number): number | null {
    const v = new THREE.Vector3();
    const v3 = (a: number, b: number, c: number) => v.set(a, b, c).project(this.olho).toArray();
    const ha = this.acompanha.pessoas.flatMap((p) => {
      const naTela = (this.pessoas.get(p.id)?.juntas ?? []).map((q) => v.set(...q).project(this.olho).toArray()).filter((q) => q[2] < 1);
      if (naTela.length < 2 || p.presenca < 0.2) return [];
      const [xs, ys] = [naTela.map((q) => 0.5 + q[0] / 2), naTela.map((q) => 0.5 - q[1] / 2)];
      const fora = (k: number, vs: number[]) => Math.max(0, Math.min(...vs) - k, k - Math.max(...vs));
      const longe = Math.hypot(fora(x, xs) * this.olho.aspect, fora(y, ys));
      return longe < 0.025 ? [{ id: p.id, longe, funda: this.olho.position.distanceTo(v.set(...p.esqueleto.juntas[JUNTA.cabeca])) }] : [];
    });
    for (const v of this.veiculos.lista) {
      const [c, l, a] = TAMANHO[v.classe].map((m) => (m * v.escala) / 2);
      const [cos, sen] = [Math.cos(v.giro), Math.sin(v.giro)];
      const naTela = [-c, c].flatMap((p) => [-l, l].flatMap((q) => [0, 2 * a].map((h) => v3(p * cos - q * sen + v.x, h, p * sen + q * cos + v.z)))).filter((q) => q[2] < 1);
      if (naTela.length < 8 || v.presenca < 0.2) continue;
      const [xs, ys] = [naTela.map((q) => 0.5 + q[0] / 2), naTela.map((q) => 0.5 - q[1] / 2)];
      if (x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys)) ha.push({ id: VEICULO + v.id, longe: 0.001, funda: this.olho.position.distanceTo(new THREE.Vector3(v.x, a, v.z)) });
    }
    this.apontada = ha.sort((a, b) => a.longe - b.longe || a.funda - b.funda)[0]?.id ?? null;
    return this.apontada;
  }

  largar(): void {
    this.apontada = null;
  }

  cameraEm(x: number, y: number): string | null {
    const v = new THREE.Vector3();
    const perto = this.projecoes
      .map((p) => {
        v.copy(p.marca.position).project(this.olho);
        return { id: p.id, longe: v.z < 1 ? Math.hypot((0.5 + v.x / 2 - x) * this.olho.aspect, 0.5 - v.y / 2 - y) : Infinity };
      })
      .sort((a, b) => a.longe - b.longe)[0];
    return perto && perto.longe < 0.04 ? perto.id : null;
  }

  /** `limpo` = o mapa claro, sem a imagem das câmeras; os pontos cegos só existem com elas. */
  desenhar(cameras: Record<string, CameraNoPalco>, pontosCegos: boolean, limpo: boolean, agora: number): void {
    const { clientWidth: w, clientHeight: h } = this.tela;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.tela.width !== Math.floor(w * dpr) || this.tela.height !== Math.floor(h * dpr)) {
      this.render.setPixelRatio(dpr);
      this.render.setSize(w, h, false);
      this.olho.aspect = w / h;
      this.olho.updateProjectionMatrix();
    }
    this.cegos.value = pontosCegos ? 1 : 0;
    limpo &&= !pontosCegos;
    this.limpo.value = limpo ? 1 : 0;
    (this.mundo.background as THREE.Color).set(limpo ? FUNDO_LIMPO : FUNDO);
    for (const o of this.soNoLimpo) o.visible = limpo;
    // No mapa claro a planta é só um traço leve no terreno.
    this.papel?.color.set(limpo ? '#ffffff' : '#8a8a8a');
    if (this.papel) this.papel.opacity = limpo ? 0.35 : 1;
    const viva = limpo ? AZUL : AMARELO;
    for (const p of this.projecoes) {
      const c = cameras[p.id];
      const fonte = c?.noAr ? c.fonte : null;
      p.malha.visible = !!fonte && !limpo;
      p.marca.material.color.set(fonte ? viva : '#8a8a8a');
      if (fonte && !limpo) this.enviar(p, fonte, c.versao);
    }
    this.acompanha.andar(agora);
    const vivos = new Set(this.acompanha.pessoas.map((p) => p.id));
    this.quem.soVivos(new Set([...vivos, ...this.veiculos.lista.map((v) => VEICULO + v.id)]));
    for (const p of this.acompanha.pessoas) {
      if (!this.aquecido || this.pessoas.has(p.id)) continue;
      const nova = new Pessoa3d();
      this.pessoas.set(p.id, nova);
      const anel = new THREE.Mesh(this.formaDoAnel, new THREE.MeshBasicMaterial({ color: viva, transparent: true, depthTest: false }));
      anel.renderOrder = 900;
      this.aneis.set(p.id, anel);
      this.mundo.add(nova.grupo, anel);
    }
    for (const [id, p] of this.pessoas) {
      if (vivos.has(id)) continue;
      this.mundo.remove(p.grupo);
      p.dispose();
      this.pessoas.delete(id);
      this.tirarAnel(id);
    }
    const raio = Math.max(0.35, this.raioDaMarca() * 2);
    for (const p of this.acompanha.pessoas) {
      const [anel, [x, , z]] = [this.aneis.get(p.id), p.esqueleto.juntas[JUNTA.cabeca]];
      if (!anel) continue;
      anel.position.set(x, 0.02, z);
      anel.scale.setScalar(raio);
      anel.material.opacity = 0.9 * p.presenca;
      anel.material.color.set(viva);
    }
    this.desenharVeiculos(agora, limpo);
    this.olho.updateMatrixWorld();
    for (const p of this.acompanha.pessoas) this.pessoas.get(p.id)?.atualizar(p, [1, 1, 1], p.id === this.apontada, this.olho, h * dpr);
    this.render.render(this.mundo, this.olho);
  }

  private desenharVeiculos(agora: number, limpo: boolean): void {
    this.veiculos.andar(agora);
    const vivos = new Set(this.veiculos.lista.map((v) => v.id));
    for (const v of this.veiculos.lista) {
      let m = this.modelos.get(v.id);
      if (!m && !this.veiculoPronto) continue;
      if (!m) {
        m = new Veiculo3d();
        this.modelos.set(v.id, m);
        this.mundo.add(m.grupo);
      }
      m.atualizar(v, this.apontada === VEICULO + v.id, agora, limpo);
    }
    for (const [id, m] of this.modelos) {
      if (vivos.has(id)) continue;
      this.mundo.remove(m.grupo);
      m.dispose();
      this.modelos.delete(id);
    }
  }

  /** A placa reserva a textura no tamanho da primeira imagem: se mudou de fonte ou de tamanho, começa outra. */
  private enviar(p: Projecao, fonte: FonteDeQuadro, versao: number | undefined): void {
    const video = fonte instanceof HTMLVideoElement;
    const tamanho = video ? `${fonte.videoWidth}x${fonte.videoHeight}` : `${fonte.width}x${fonte.height}`;
    if (p.de !== fonte || p.tamanho !== tamanho || !p.textura) {
      p.textura?.dispose();
      p.textura = video ? new THREE.VideoTexture(fonte) : new THREE.CanvasTexture(fonte);
      p.textura.generateMipmaps = false;
      p.textura.minFilter = THREE.LinearFilter;
      p.malha.material.uniforms['video'].value = p.textura;
      [p.de, p.tamanho] = [fonte, tamanho];
    } else if (!video && (versao === undefined || versao !== p.versao)) p.textura.needsUpdate = true;
    p.versao = versao;
  }

  private guardar<T extends { dispose(): void }>(d: T): T {
    this.descartar.push(d);
    return d;
  }

  private tirarAnel(id: number): void {
    const anel = this.aneis.get(id);
    if (!anel) return;
    this.mundo.remove(anel);
    anel.material.dispose();
    this.aneis.delete(id);
  }

  private limparAndar(): void {
    this.mundo.remove(this.andar);
    this.projecoes.forEach((p) => p.textura?.dispose());
    this.descartar.forEach((d) => d.dispose());
    [this.andar, this.projecoes, this.descartar, this.soNoLimpo] = [new THREE.Group(), [], [], []];
    this.papel = null;
    this.acompanha.pessoas.splice(0);
    this.veiculos.limpar();
  }

  fechar(): void {
    this.montagem++;
    this.limparAndar();
    this.pessoas.forEach((p) => p.dispose());
    this.modelos.forEach((m) => m.dispose());
    [...this.amostras, this.amostraDeVeiculo].forEach((a) => a.dispose());
    [...this.aneis.keys()].forEach((id) => this.tirarAnel(id));
    this.formaDoAnel.dispose();
    this.controles.dispose();
    this.render.dispose();
    this.render.forceContextLoss();
  }
}

/** Chão e quatro paredes baixas de cada área, com a face para dentro. */
function sala(rs: Retangulo[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const quadro = (a: Ponto, b: Ponto, c: Ponto, d: Ponto, n: Ponto) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) nor.push(...n);
  };
  for (const { x, z, larg, fundo } of rs) {
    const [X, Z, H] = [x + larg, z + fundo, PAREDE_M];
    quadro([x, 0, z], [x, 0, Z], [X, 0, Z], [X, 0, z], [0, 1, 0]);
    quadro([x, 0, z], [X, 0, z], [X, H, z], [x, H, z], [0, 0, 1]);
    quadro([X, 0, Z], [x, 0, Z], [x, H, Z], [X, H, Z], [0, 0, -1]);
    quadro([x, 0, Z], [x, 0, z], [x, H, z], [x, H, Z], [1, 0, 0]);
    quadro([X, 0, z], [X, 0, Z], [X, H, Z], [X, H, z], [-1, 0, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
