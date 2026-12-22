import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Alinhador, NOTA_BOA, Relevo, girar, medirDesvio, relevo } from './alinhamento';
import { encaixarCabeca } from './cabeca';
import { CameraCalibrada, Cena, IdCamera, Malha, Ponto, baseDaCamera, pessoasNaCena } from './cena';
import { LeituraCorpos, corposNaCena } from './corpo';
import { Acompanhamento, Esqueleto, JUNTA, TOTAL_JUNTAS, montarEsqueleto } from './esqueleto';
import { CAMPO_VISTA, Cor3, MEIO_CAMPO, REGIOES, corDaRoupa, ganhoDaCamera, ganhoPorRegiao, luzDaCena, medianaDeCor, pareceCom, realceDaPele, soCabelo } from './luz';
import { MEDIDAS_PADRAO, Medidas, tirarMedidas } from './medidas';
import { COR_PADRAO, Parte, Pessoa3d } from './pessoa-3d';
import { TelaMonitor } from './tela-monitor';

export const IDS: IdCamera[] = ['facial', 'webcam'];
/** Lado da imagem do molde usada para casar a cor. */
const LADO_LUZ = 128;
const LUZ_MS = 700;
/** Lado da vista do molde e largura do vídeo usados para conferir se a câmera saiu do lugar. */
const LADO_RELEVO = 160;
const LARG_RELEVO = 256;
const ALINHA_MS = 2000;
/** A procura ampla é mais pesada: de tantas em tantas conferências. */
const AMPLA_A_CADA = 5;

const VERTICE = `
attribute vec4 dono;
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv; varying float vDono;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; vNor = mat3(modelMatrix) * normal; vDono = dot(dono, vec4(cameraPosition, 1.0)); gl_Position = projectionMatrix * viewMatrix * w; }`;

const VERTICE_VISTA = `
varying float vZ; varying vec2 vUv;
void main() { vUv = uv; vec4 v = viewMatrix * modelMatrix * vec4(position, 1.0); vZ = -v.z; gl_Position = projectionMatrix * v; }`;

/**
 * O molde revestido com fotos do local e, onde uma câmera enxerga, a imagem ao vivo dela na mesma luz. Quem está na
 * frente não é pintado na parede: aparece em volume, no lugar dele.
 */
const FRAGMENTO = `
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv; varying float vDono;
uniform sampler2D foto; uniform float soAoVivo; uniform float comVivo; uniform vec3 luz;
uniform sampler2D video[2]; uniform sampler2D prof[2]; uniform sampler2D halo[2]; uniform float temGente[2]; uniform sampler2D cor[2];
uniform vec3 pos[2]; uniform vec3 frente[2]; uniform vec3 direita[2]; uniform vec3 cima[2]; uniform float foco[2]; uniform float dist[2]; uniform float ligada[2];

// Silhueta alargada e esfumada: some aos poucos, sem recorte à vista na parede.
float semGente(sampler2D g, int i, vec2 uv) { return temGente[i] < 0.5 ? 1.0 : 1.0 - smoothstep(0.02, 0.3, texture2D(g, uv).r); }
vec4 ver(sampler2D v, sampler2D p, sampler2D g, sampler2D l, int i) {
  vec3 d = vPos - pos[i];
  float z = dot(d, frente[i]);
  float vira = -dot(normalize(d), normalize(vNor));
  if (ligada[i] < 0.5 || z < 0.08 || vira < 0.03) return vec4(0.0);
  vec2 n = vec2(dot(d, direita[i]), dot(d, cima[i])) / z;
  float r2 = dot(n, n);
  if (dist[i] < 0.0 && r2 > -1.0 / (3.0 * dist[i])) return vec4(0.0);
  vec2 uv = 0.5 + foco[i] * n * (1.0 + dist[i] * r2) / vec2(1280.0, 720.0);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  // Borda do móvel: média de 5 amostras para a sombra da câmera não sair serrilhada.
  vec2 c = 0.5 + 0.5 * n / ${MEIO_CAMPO.toFixed(5)};
  float livre = 0.0; float folga = z - 0.03 - 0.02 * z;
  for (int k = 0; k < 5; k++) {
    vec2 o = k == 0 ? vec2(0.0) : k == 1 ? vec2(1.0, 0.3) : k == 2 ? vec2(-0.3, 1.0) : k == 3 ? vec2(-1.0, -0.3) : vec2(0.3, -1.0);
    livre += step(folga, texture2D(p, c + o * 0.0016).r) * 0.2;
  }
  vec2 b = min(uv, 1.0 - uv);
  float peso = smoothstep(0.55, 1.0, livre) * smoothstep(0.2, 0.45, vira) * smoothstep(0.0, 0.16, min(b.x, b.y)) * semGente(g, i, uv);
  // Janela estourada de luz não tem o que mostrar: fica a persiana do molde.
  vec3 viva = texture2D(v, uv).rgb; peso *= 1.0 - smoothstep(0.86, 0.97, min(viva.r, min(viva.g, viva.b)));
  return vec4(viva * texture2D(l, c).rgb * 3.0, peso);
}
void main() {
  if (vDono < 0.0) discard;
  vec4 a = ver(video[0], prof[0], halo[0], cor[0], 0);
  vec4 b = ver(video[1], prof[1], halo[1], cor[1], 1);
  a.a *= comVivo; b.a *= comVivo;
  float s = a.a + b.a;
  vec3 f = texture2D(foto, vUv).rgb;
  float cinza = dot(f, vec3(0.3, 0.59, 0.11));
  float lista = step(0.5, fract((vPos.x + vPos.y + vPos.z) * 6.0));
  vec3 fundo = mix(f * luz, vec3(0.10 + 0.22 * cinza) * (1.0 - 0.12 * lista), soAoVivo);
  vec3 vivo = s > 0.0 ? (a.rgb * a.a + b.rgb * b.a) / s : fundo;
  gl_FragColor = vec4(mix(fundo, vivo, clamp(s, 0.0, 1.0)), 1.0);
}`;

interface Boneco {
  corpo: Pessoa3d;
  cores: Record<Parte, Cor3>;
  /** Correção da imagem sobre a roupa: a mesma que levou a cor lida à cor do tecido. */
  tecido: Cor3;
  medidas: Medidas;
  medido: Set<keyof Medidas>;
  /** Partes cuja cor real já foi vista. */
  vistas: Set<Parte>;
}

export interface EstadoDoPalco {
  noAr: Record<IdCamera, boolean>;
  rostos: Record<IdCamera, RostoNoQuadro[]>;
  corpos: Record<IdCamera, LeituraCorpos | null>;
  soAoVivo: boolean;
}

/** Pontos do quadro onde se lê a cor de cada parte: entre juntas do detector (a, b, quanto anda de a para b). */
const AMOSTRAS: Record<Parte, [number, number, number][]> = {
  cabelo: [],
  pele: [[0, 7, 0.45], [0, 8, 0.45], [0, 7, 0.28], [0, 8, 0.28], [9, 7, 0.35], [10, 8, 0.35]],
  tronco: [],
  manga: [[11, 13, 0.4], [12, 14, 0.4]],
  antebraco: [[13, 15, 0.45], [14, 16, 0.45]],
  coxa: [[23, 25, 0.55], [24, 26, 0.55]],
  perna: [[25, 27, 0.5], [26, 28, 0.5]],
  pe: [[29, 31, 0.6], [30, 32, 0.6]],
};

const TRONCO_DE_LADO: [number, number, number][] = [[11, 24, 0.25], [12, 23, 0.25], [11, 24, 0.45], [12, 23, 0.45]];

/** A cena em 3D: molde, vídeo das câmeras projetado nele e as pessoas em volume. */
export class Palco3d {
  private readonly render: THREE.WebGLRenderer;
  private readonly mundo = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 60);
  private readonly controles: OrbitControls;
  private readonly descartar: { dispose(): void }[] = [];
  private readonly videos: THREE.Texture[];
  private readonly quadros: THREE.CanvasTexture[] = [];
  private readonly silhuetas: THREE.DataTexture[] = [];
  private readonly halos: THREE.DataTexture[] = [];
  private readonly profundidades: THREE.WebGLRenderTarget[];
  private readonly uniformes: Record<string, THREE.IUniform>;
  private molde: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private cadeira: { malha: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; casa: NonNullable<Malha['cadeira']>; x: number; z: number; giro: number } | null = null;
  private sombraDaCadeira = [0, 0, 0];
  /** A cadeira está onde o molde diz? Se alguém a levou, ela não tampa mais a vista das câmeras. */
  private cadeiraNoLugar = true;
  private foraDoLugar = 0;
  /** O que cada câmera vê do molde com a cadeira e sem ela. */
  private readonly semCadeira: (Uint8Array | null)[] = [null, null];
  private temFoto = false;
  private leuAgora = false;
  private readonly monitor = new TelaMonitor();
  private texturaDoMonitor: THREE.CanvasTexture | null = null;

  private readonly acompanha = new Acompanhamento();
  private readonly pessoas = new Map<number, Boneco>();
  private readonly lidas: (LeituraCorpos | null)[] = [null, null];

  private readonly ganhos: (Cor3 | null)[] = [null, null];
  private readonly moldeVisto: (Uint8Array | null)[] = [null, null];
  private luz: Cor3 = [1, 1, 1];
  /** Correção de cor por região da vista de cada câmera, em terços (textura de 8 bits vai até 3×). */
  private readonly correcoes = IDS.map(() => {
    const t = this.guardar(new THREE.DataTexture(new Uint8Array(REGIOES * REGIOES * 4).fill(85), REGIOES, REGIOES));
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  });
  private readonly porRegiao: (Cor3[] | null)[] = [null, null];
  private ultimaLuz = 0;
  /** Onde cada câmera está agora: parte da calibração e acompanha se alguém esbarrar nela. */
  private readonly cameras: Record<IdCamera, CameraCalibrada>;
  private readonly alinhadores = IDS.map(() => new Alinhador());
  private readonly relevos: (Relevo | null)[] = [null, null];
  private ultimoAlinho = 0;
  private vezDeAlinhar = 0;
  private conferencias = 0;
  /** Achou a câmera longe do lugar: confirma nas próximas sem esperar a vez. */
  private readonly procurando = [false, false];
  private readonly amostraFina = Object.assign(document.createElement('canvas'), { width: LARG_RELEVO, height: 144 }).getContext('2d', { willReadFrequently: true });
  private readonly amostra = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }).getContext('2d', { willReadFrequently: true });

  constructor(
    private readonly tela: HTMLCanvasElement,
    private readonly cena: Cena,
    private readonly fontes: Record<IdCamera, HTMLCanvasElement | HTMLVideoElement>,
  ) {
    this.cameras = { ...cena.cameras };
    this.render = new THREE.WebGLRenderer({ canvas: tela, antialias: true });
    this.mundo.background = new THREE.Color('#0b0b0c');
    this.controles = this.guardar(new OrbitControls(this.camera, tela));
    this.controles.maxPolarAngle = Math.PI * 0.6;
    this.controles.maxDistance = 20;
    this.videos = IDS.map((id) => {
      const f = fontes[id];
      const t: THREE.Texture = f instanceof HTMLVideoElement ? new THREE.VideoTexture(f) : new THREE.CanvasTexture(f);
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      return this.guardar(t);
    });
    for (let i = 0; i < IDS.length; i++) {
      for (const lista of [this.silhuetas, this.halos]) {
        const s = this.guardar(new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat));
        s.minFilter = s.magFilter = THREE.LinearFilter;
        s.unpackAlignment = 1;
        s.needsUpdate = true;
        lista.push(s);
      }
      const q = this.guardar(new THREE.CanvasTexture(document.createElement('canvas')));
      q.generateMipmaps = false;
      q.minFilter = THREE.LinearFilter;
      this.quadros.push(q);
    }
    this.profundidades = IDS.map(() =>
      this.guardar(new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })),
    );
    const vetores = () => IDS.map(() => new THREE.Vector3());
    this.uniformes = {
      video: { value: this.videos },
      quadro: { value: this.quadros },
      gente: { value: this.silhuetas },
      halo: { value: this.halos },
      temGente: { value: [0, 0] },
      prof: { value: this.profundidades.map((a) => a.texture) },
      pos: { value: vetores() },
      frente: { value: vetores() },
      direita: { value: vetores() },
      cima: { value: vetores() },
      foco: { value: [1, 1] },
      dist: { value: [0, 0] },
      ligada: { value: [0, 0] },
      cor: { value: this.correcoes },
      corGeral: { value: IDS.map(() => new THREE.Vector3(1, 1, 1)) },
      luz: { value: new THREE.Vector3(1, 1, 1) },
      soAoVivo: { value: 0 },
    };
    IDS.forEach((id) => this.marcaDaCamera(cena.cameras[id].posicao));
    this.olhar('geral');
  }

  /** Baixa o molde. Rejeita se a malha não vier: sem ela não há o que mostrar. */
  async carregar(): Promise<void> {
    const r = await fetch(this.cena.molde.malha);
    if (!r.ok) throw new Error('molde indisponível');
    const m: Malha = await r.json();
    const g = this.guardar(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(m.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2));
    g.setAttribute('dono', new THREE.Float32BufferAttribute(m.dono, 4));
    g.setIndex(m.idx);
    const foto = this.guardar(await new THREE.TextureLoader().loadAsync(this.cena.molde.textura));
    foto.anisotropy = 8;
    const mat = this.guardar(new THREE.ShaderMaterial({ vertexShader: VERTICE, fragmentShader: FRAGMENTO, uniforms: { ...this.uniformes, foto: { value: foto }, comVivo: { value: 1 } } }));
    this.molde = new THREE.Mesh(g, mat);
    this.molde.frustumCulled = false;
    if (m.cadeira) {
      const c = this.guardar(g.clone());
      c.setDrawRange(m.cadeira.de, Infinity);
      g.setDrawRange(0, m.cadeira.de);
      const malha = new THREE.Mesh(c, this.guardar(mat.clone()));
      malha.material.uniforms = { ...mat.uniforms, comVivo: { value: 1 } }; // o resto é o mesmo do molde
      malha.frustumCulled = false;
      const [x, z] = m.cadeira.centro;
      this.cadeira = { malha, casa: m.cadeira, x, z, giro: m.cadeira.giro };
      this.sombraDaCadeira = [x, z, m.cadeira.giro];
      this.mundo.add(malha);
    }
    if (m.tela) this.ligarMonitor(m.tela);
    this.temFoto = true;
    IDS.forEach((_, i) => this.apontar(i, this.cameras[IDS[i]]));
    this.mundo.add(this.molde);
  }

  /** Mostra no monitor da cena a tela que a pessoa escolher. */
  espelharTela(aoParar: () => void): Promise<boolean> {
    return this.monitor.espelhar(aoParar);
  }

  pararDeEspelhar(): void {
    this.monitor.parar();
  }

  fechar(): void {
    this.monitor.parar();
    this.pessoas.forEach((p) => p.corpo.dispose());
    this.descartar.forEach((d) => d.dispose());
    this.render.dispose();
    this.render.forceContextLoss();
  }

  olhar(de: 'geral' | 'alto' | 'dentro' | 'volta'): void {
    const { min, max } = this.cena.sala;
    const centro = new THREE.Vector3((min[0] + max[0]) / 2, 0.8, (min[2] + max[2]) / 2);
    const lado = Math.max(max[0] - min[0], max[2] - min[2]);
    if (de === 'dentro') {
      this.camera.position.set(min[0] + 0.5, 1.6, centro.z);
      centro.set(max[0], 1.1, centro.z);
    } else if (de === 'volta') {
      this.camera.position.set(max[0] - 1.1, 1.6, centro.z - lado * 0.2);
      centro.set(min[0], 1, centro.z - lado * 0.28);
    } else if (de === 'alto') this.camera.position.set(centro.x - 0.01, lado * 1.75, centro.z);
    else this.camera.position.set(centro.x - lado * 0.62, lado * 0.85, centro.z - lado * 0.72);
    this.controles.target.copy(centro);
    this.controles.update();
  }

  /** Cabeça da pessoa desenhada sob o ponto da tela (0 a 1); com duas, a mais próxima de quem olha. */
  pessoaEm(x: number, y: number): Ponto | null {
    const ha = this.acompanha.pessoas.flatMap((p) => {
      const j = p.esqueleto.juntas;
      const v = new THREE.Vector3();
      const naTela = j.map((q) => v.set(...q).project(this.camera).toArray()).filter((q) => q[2] < 1);
      if (naTela.length < 2 || p.presenca < 0.2) return [];
      const [xs, ys] = [0, 1].map((k) => naTela.map((q) => (k ? 0.5 - q[1] / 2 : 0.5 + q[0] / 2)));
      const longe = this.camera.position.distanceTo(v.set(...j[JUNTA.cabeca]));
      const folga = 0.14 / (longe * 2 * Math.tan((this.camera.fov * Math.PI) / 360));
      const dentro = x > Math.min(...xs) - folga / this.camera.aspect && x < Math.max(...xs) + folga / this.camera.aspect && y > Math.min(...ys) - folga && y < Math.max(...ys) + folga;
      return dentro ? [{ cabeca: j[JUNTA.cabeca], longe }] : [];
    });
    return ha.sort((a, b) => a.longe - b.longe)[0]?.cabeca ?? null;
  }

  desenhar(e: EstadoDoPalco, agora: number): void {
    const { clientWidth: w, clientHeight: h } = this.tela;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.render.getPixelRatio() !== dpr || this.tela.width !== Math.floor(w * dpr) || this.tela.height !== Math.floor(h * dpr)) {
      this.render.setPixelRatio(dpr);
      this.render.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.uniformes['ligada'].value = IDS.map((id) => (e.noAr[id] ? 1 : 0));
    this.uniformes['soAoVivo'].value = e.soAoVivo ? 1 : 0;
    this.videos.forEach((t, i) => {
      const f = this.fontes[IDS[i]];
      if (e.noAr[IDS[i]] && f instanceof HTMLCanvasElement) this.enviar(t, f);
    });
    if (agora - this.ultimaLuz > LUZ_MS) {
      this.ultimaLuz = agora;
      this.casarLuz(e);
    }
    if (agora - this.ultimoAlinho > ALINHA_MS / IDS.length) {
      this.ultimoAlinho = agora;
      this.vezDeAlinhar = (this.vezDeAlinhar + 1) % IDS.length;
      this.alinhar(this.vezDeAlinhar, e);
    }
    this.lerPessoas(e, agora);
    const quadros = IDS.map((id) => ({ nome: id === 'facial' ? 'Terminal facial' : 'Webcam', fonte: this.fontes[id], noAr: e.noAr[id] }));
    if (this.texturaDoMonitor && this.monitor.desenhar(quadros, agora)) this.texturaDoMonitor.needsUpdate = true;
    this.camera.updateMatrixWorld();
    for (const p of this.acompanha.pessoas) {
      const b = this.pessoas.get(p.id);
      if (!b) continue;
      b.corpo.atualizar(p, b.cores, b.vistas.has('pele') ? realceDaPele(b.cores.pele) : [1, 1, 1], b.tecido, b.medidas, this.luz, this.camera, h * dpr);
      if (this.leuAgora && p.vistaEm === agora && p.esqueleto.visto[JUNTA.cabeca] > 0.5) b.corpo.lembrar(this.render);
    }
    this.render.render(this.mundo, this.camera);
  }

  private ligarMonitor([se, sd, ie]: [Ponto, Ponto, Ponto]): void {
    const g = this.guardar(new THREE.BufferGeometry());
    const id = sd.map((v, i) => v + ie[i] - se[i]);
    g.setAttribute('position', new THREE.Float32BufferAttribute([...se, ...sd, ...ie, ...id], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
    g.setIndex([0, 2, 1, 1, 2, 3]);
    const t = this.guardar(new THREE.CanvasTexture(this.monitor.canvas));
    t.anisotropy = 8;
    this.texturaDoMonitor = t;
    const mat = this.guardar(
      new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec2 vUv; uniform sampler2D tela; void main() { gl_FragColor = vec4(texture2D(tela, vUv).rgb, 1.0); }',
        uniforms: { tela: { value: t } },
      }),
    );
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    this.mundo.add(m);
  }

  private guardar<T extends { dispose(): void }>(d: T): T {
    this.descartar.push(d);
    return d;
  }

  /** Põe a câmera `i` na pose dada e refaz o que depende dela: o que tem na frente e como ela vê o molde. */
  private apontar(i: number, c: CameraCalibrada): void {
    const b = baseDaCamera(c);
    const u = this.uniformes;
    for (const [nome, v] of [['pos', c.posicao], ['frente', b.frente], ['direita', b.direita], ['cima', b.cima]] as const) (u[nome].value as THREE.Vector3[])[i].set(...v);
    (u['foco'].value as number[])[i] = c.foco;
    (u['dist'].value as number[])[i] = c.distorcao;
    if (!this.molde) return;
    const olho = new THREE.PerspectiveCamera(CAMPO_VISTA, 1, 0.05, 40);
    olho.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...b.direita), new THREE.Vector3(...b.cima), new THREE.Vector3(...b.frente).negate()));
    olho.position.set(...c.posicao);
    this.vista(olho, this.profundidades[i], 'varying float vZ; void main() { gl_FragColor = vec4(vZ, 0.0, 0.0, 1.0); }', THREE.DoubleSide, 1000, this.cadeiraNoLugar);
    this.moldeVisto[i] = this.moldeDaqui(olho, LADO_LUZ, 2, true);
    this.semCadeira[i] = this.moldeDaqui(olho, LADO_LUZ, 2, false);
    this.relevos[i] = relevo(this.moldeDaqui(olho, LADO_RELEVO, 1, this.cadeiraNoLugar), LADO_RELEVO, LADO_RELEVO);
  }

  private moldeDaqui(olho: THREE.Camera, lado: number, borra: number, comCadeira: boolean): Uint8Array {
    const alvo = new THREE.WebGLRenderTarget(lado, lado);
    this.vista(olho, alvo, `varying vec2 vUv; uniform sampler2D foto; void main() { gl_FragColor = vec4(texture2D(foto, vUv, ${borra.toFixed(1)}).rgb, 1.0); }`, THREE.FrontSide, 0, comCadeira);
    const px = new Uint8Array(lado * lado * 4);
    this.render.readRenderTargetPixels(alvo, 0, 0, lado, lado, px);
    alvo.dispose();
    return px;
  }

  /** Alguém esbarrou na câmera? Procura o giro que faz a imagem dela voltar a casar com o molde. */
  private alinhar(i: number, e: EstadoDoPalco): void {
    const [id, molde] = [IDS[i], this.relevos[i]];
    if (!e.noAr[id] || !molde || !this.amostraFina) return;
    const { width: W, height: H } = this.amostraFina.canvas;
    this.amostraFina.drawImage(this.fontes[id], 0, 0, W, H);
    const px = this.amostraFina.getImageData(0, 0, W, H).data;
    const l = e.corpos[id];
    if (l?.corpos.length) {
      const [halo, larg, alt] = [emTorno(l), ...HALO];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (halo[Math.floor((y * alt) / H) * larg + Math.floor((x * larg) / W)] > 20) px[(y * W + x) * 4 + 3] = 0;
    }
    const ampla = this.procurando[i] || this.conferencias++ % (AMPLA_A_CADA * IDS.length) < IDS.length;
    const m = medirDesvio(molde, MEIO_CAMPO, relevo(px, W, H), this.cameras[id], ampla);
    this.procurando[i] = ampla && !!m && m.antes < NOTA_BOA && m.nota >= NOTA_BOA;
    const giro = this.alinhadores[i].conferir(m);
    if (!giro) return;
    this.cameras[id] = girar(this.cameras[id], giro);
    this.apontar(i, this.cameras[id]);
  }

  private vista(olho: THREE.Camera, alvo: THREE.WebGLRenderTarget, fragmentShader: string, side: THREE.Side, vazio: number, comCadeira: boolean): void {
    const mat = new THREE.ShaderMaterial({ vertexShader: VERTICE_VISTA, fragmentShader, side, uniforms: { foto: this.molde!.material.uniforms['foto'] } });
    const cena = new THREE.Scene();
    for (const de of [this.molde!, comCadeira ? this.cadeira?.malha : null]) {
      if (!de) continue;
      const m = new THREE.Mesh(de.geometry, mat);
      m.matrixAutoUpdate = false;
      m.matrix.copy(de.matrix);
      m.frustumCulled = false;
      cena.add(m);
    }
    this.render.setRenderTarget(alvo);
    this.render.setClearColor(new THREE.Color(vazio, 0, 0), vazio ? 1 : 0);
    this.render.clear();
    this.render.render(cena, olho);
    this.render.setRenderTarget(null);
    mat.dispose();
  }

  /** Compara cada câmera com o molde e deixa as duas e o molde na mesma luz. */
  private casarLuz(e: EstadoDoPalco): void {
    if (!this.amostra || !this.temFoto) return;
    const { width: W, height: H } = this.amostra.canvas;
    const votos = { la: 0, fora: 0 };
    IDS.forEach((id, i) => {
      const sem = this.semCadeira[i];
      const molde = this.cadeiraNoLugar ? this.moldeVisto[i] : sem;
      if (!e.noAr[id] || !molde) {
        this.ganhos[i] = null;
        return;
      }
      this.amostra!.drawImage(this.fontes[id], 0, 0, W, H);
      const px = this.amostra!.getImageData(0, 0, W, H).data;
      const c = this.cameras[id];
      const l = e.corpos[id];
      const gente = l?.corpos.length ? emTorno(l) : null;
      const vista = new Uint8Array(molde.length);
      for (let k = 0; k < LADO_LUZ * LADO_LUZ; k++) {
        const nx = (((k % LADO_LUZ) + 0.5) / LADO_LUZ - 0.5) * 2 * MEIO_CAMPO;
        const ny = ((Math.floor(k / LADO_LUZ) + 0.5) / LADO_LUZ - 0.5) * 2 * MEIO_CAMPO;
        const r2 = nx * nx + ny * ny;
        if (c.distorcao < 0 && r2 > -1 / (3 * c.distorcao)) continue;
        const f = c.foco * (1 + c.distorcao * r2);
        const [x, y] = [0.5 + (f * nx) / 1280, 0.5 - (f * ny) / 720];
        if (x <= 0 || x >= 1 || y <= 0 || y >= 1) continue;
        if (gente && gente[Math.floor(y * HALO[1]) * HALO[0] + Math.floor(x * HALO[0])] > 76) continue; // mede tudo o que aparece
        const o = (Math.floor(y * H) * W + Math.floor(x * W)) * 4;
        vista.set([px[o], px[o + 1], px[o + 2], 255], k * 4);
      }
      if (this.moldeVisto[i] && sem) contarCadeira(vista, this.moldeVisto[i]!, sem, this.ganhos[i], votos);
      const g = ganhoDaCamera(vista, molde);
      const antes = this.ganhos[i];
      if (!g) return;
      this.ganhos[i] = antes ? misturar(antes, g, 0.35) : g;
      const regioes = ganhoPorRegiao(vista, molde, g);
      const r = this.porRegiao[i];
      this.porRegiao[i] = r ? r.map((v, k) => misturar(v, regioes[k], 0.35)) : regioes;
    });
    this.conferirCadeira(votos);
    this.luz = luzDaCena(this.ganhos);
    (this.uniformes['luz'].value as THREE.Vector3).set(...this.luz);
    this.ganhos.forEach((g, i) => (this.uniformes['corGeral'].value as THREE.Vector3[])[i].set(...(this.luz.map((v, k) => v / (g?.[k] ?? 1)) as Cor3)));
    this.correcoes.forEach((t, i) => {
      const d = t.image.data as Uint8Array;
      this.porRegiao[i]?.forEach((g, k) => g.forEach((v, c) => (d[k * 4 + c] = Math.min(255, ((this.luz[c] / v) * 255) / 3))));
      t.needsUpdate = true;
    });
  }

  /** Muda de ideia só depois de três leituras iguais. Pouco dela à vista: continua como estava. */
  private conferirCadeira({ la, fora }: { la: number; fora: number }): void {
    if (!this.cadeira || la + fora < 40) return;
    const esta = la >= fora;
    this.foraDoLugar = esta === this.cadeiraNoLugar ? 0 : this.foraDoLugar + 1;
    if (this.foraDoLugar < 3) return;
    this.foraDoLugar = 0;
    this.cadeiraNoLugar = esta;
    this.cadeira.malha.material.uniforms['comVivo'].value = esta ? 1 : 0;
    IDS.forEach((id, i) => this.apontar(i, this.cameras[id]));
  }

  private lerPessoas(e: EstadoDoPalco, agora: number): void {
    let mudou = false;
    this.leuAgora = false;
    IDS.forEach((id, i) => {
      const l = e.corpos[id];
      if (l === this.lidas[i]) return;
      this.lidas[i] = l;
      mudou = true;
      (this.uniformes['temGente'].value as number[])[i] = l?.corpos.length ? 1 : 0;
      if (l?.corpos.length) this.atualizarImagens(i, l);
    });
    if (mudou) {
      this.leuAgora = true;
      const cena = { ...this.cena, cameras: this.cameras };
      const achados = corposNaCena(e.corpos, cena);
      const esqueletos = achados.map((p) => montarEsqueleto(p, this.cameras[p.de], this.cena.caixas));
      const ids = this.acompanha.ler(esqueletos, agora);
      // Rosto sem corpo (a pessoa colada na câmera): pose padrão embaixo da cabeça.
      const soRosto = (id: IdCamera) => (e.corpos[id]?.corpos.length ? [] : e.rostos[id]);
      const rostos = pessoasNaCena({ facial: soRosto('facial'), webcam: soRosto('webcam') }, cena);
      this.acompanha.ler(rostos.filter((r) => !this.acompanha.pessoas.some((p) => p.vistaEm === agora && perto(p.esqueleto, r))).map((r) => emPe(r)), agora);
      achados.forEach((p, k) => {
        const leitura = e.corpos[p.de]!;
        const b = this.pessoa(ids[k]);
        this.lerCores(IDS.indexOf(p.de), leitura, p.corpo.pontos, b);
        for (const [nome, v] of Object.entries(tirarMedidas(leitura, p.corpo.pontos, esqueletos[k], this.cameras[p.de])) as [keyof Medidas, number][]) {
          b.medidas[nome] += (v - b.medidas[nome]) * (b.medido.has(nome) ? 0.08 : 1);
          b.medido.add(nome);
        }
        const q = esqueletos[k];
        const cabeca = q.juntas[JUNTA.cabeca];
        // A outra câmera pode ver o mesmo rosto: ela também é presa pelos traços dele.
        b.corpo.encaixar(IDS.map((id) => {
          if (id === p.de) return q.cabeca ?? null;
          const c = this.cameras[id];
          const { frente } = baseDaCamera(c);
          const fundo = cabeca.reduce((s, v, i) => s + (v - c.posicao[i]) * frente[i], 0);
          if (fundo < 0.15) return null;
          const vistas = (e.corpos[id]?.corpos ?? []).map((o) => encaixarCabeca(o.pontos, c, fundo, q.escala));
          return vistas.find((v) => v && Math.hypot(...v.centro.map((x, i) => x - cabeca[i])) < 0.35) ?? null;
        }));
      });
    }
    this.acompanha.andar(agora);
    this.puxarCadeira();
    const vivos = new Set(this.acompanha.pessoas.map((p) => p.id));
    vivos.forEach((id) => this.pessoa(id));
    for (const [id, p] of this.pessoas) {
      if (vivos.has(id)) continue;
      this.mundo.remove(p.corpo.grupo);
      p.corpo.dispose();
      this.pessoas.delete(id);
    }
  }

  /** Quem senta perto da mesa está na cadeira: ela vai junto, virada para o mesmo lado. */
  private puxarCadeira(): void {
    const c = this.cadeira;
    if (!c) return;
    for (const p of this.acompanha.pessoas) {
      const a = assento(p.esqueleto);
      if (!a || Math.hypot(a.x - c.x, a.z - c.z) > 0.9) continue;
      c.x += (a.x - c.x) * 0.12;
      c.z += (a.z - c.z) * 0.12;
      c.giro += Math.atan2(Math.sin(a.giro - c.giro), Math.cos(a.giro - c.giro)) * 0.08;
    }
    const [cx, cz] = c.casa.centro;
    c.malha.matrixAutoUpdate = false;
    c.malha.matrix.makeTranslation(c.x, 0, c.z).multiply(new THREE.Matrix4().makeRotationY(c.casa.giro - c.giro)).multiply(new THREE.Matrix4().makeTranslation(-cx, 0, -cz));
    c.malha.matrixWorldNeedsUpdate = true;
    const s = this.sombraDaCadeira;
    if (Math.hypot(s[0] - c.x, s[1] - c.z) > 0.06 || Math.abs(s[2] - c.giro) > 0.15) {
      this.sombraDaCadeira = [c.x, c.z, c.giro];
      IDS.forEach((id, i) => this.apontar(i, this.cameras[id]));
    }
  }

  private pessoa(id: number): Boneco {
    let p = this.pessoas.get(id);
    if (!p) {
      p = { corpo: new Pessoa3d(this.uniformes), cores: structuredClone(COR_PADRAO), tecido: [1, 1, 1], medidas: { ...MEDIDAS_PADRAO }, medido: new Set(), vistas: new Set() };
      this.pessoas.set(id, p);
      this.mundo.add(p.corpo.grupo);
    }
    return p;
  }

  private atualizarImagens(i: number, l: LeituraCorpos): void {
    for (const [t, d, larg, alt] of [[this.silhuetas[i], l.mascara, l.larg, l.alt], [this.halos[i], emTorno(l), HALO[0], HALO[1]]] as const) {
      if (t.image.width !== larg || t.image.height !== alt) t.dispose(); // muda de tamanho: refaz na placa
      t.image = { data: virada(d, larg, alt), width: larg, height: alt };
      t.needsUpdate = true;
    }
    this.enviar(this.quadros[i], l.quadro);
  }

  /** A placa reserva a textura no tamanho da primeira imagem e recusa outra maior: se mudou, começa de novo. */
  private enviar(t: THREE.Texture, imagem: HTMLCanvasElement): void {
    const tamanho = `${imagem.width}x${imagem.height}`;
    if (t.userData['tamanho'] !== tamanho) t.dispose();
    t.userData['tamanho'] = tamanho;
    t.image = imagem;
    t.needsUpdate = true;
  }

  /** Guarda a cor real de cada parte à vista: é a que aparece quando a pessoa vira ou a mesa tampa. */
  private lerCores(i: number, l: LeituraCorpos, pontos: { x: number; y: number; visivel: number }[], b: Boneco): void {
    if (!this.amostra) return;
    const { width: W, height: H } = this.amostra.canvas;
    this.amostra.drawImage(l.quadro, 0, 0, W, H);
    const px = this.amostra.getImageData(0, 0, W, H).data;
    const cor = (x: number, y: number): Cor3 | null => {
      if (x <= 0 || x >= 1 || y <= 0 || y >= 1 || l.mascara[Math.floor(y * l.alt) * l.larg + Math.floor(x * l.larg)] < 160) return null;
      const o = (Math.floor(y * H) * W + Math.floor(x * W)) * 4;
      // O mesmo ganho que a imagem da pessoa recebe: senão a parte escondida destoa da que aparece.
      const g = this.ganhos[i];
      return [0, 1, 2].map((k) => px[o + k] / 255 / (g?.[k] ?? 1)) as Cor3;
    };
    const juntar = (parte: Parte, lidas: (Cor3 | null)[]) => {
      const ha = lidas.filter((v): v is Cor3 => !!v);
      if (!ha.length) return;
      const roupa = parte !== 'pele' && parte !== 'cabelo';
      const m = roupa ? corDaRoupa(ha, b.vistas.has('pele') ? b.cores.pele : null) : medianaDeCor(ha);
      if (parte === 'tronco') {
        const lido = medianaDeCor(ha);
        b.tecido = misturar(b.tecido, m.map((v, k) => Math.min(1.5, Math.max(0.6, (v / Math.max(0.02, lido[k])) ** 0.7))) as Cor3, b.vistas.has(parte) ? 0.1 : 1);
      }
      b.cores[parte] = misturar(b.cores[parte], m, b.vistas.has(parte) ? 0.1 : 1);
      b.vistas.add(parte);
    };
    for (const [parte, lista] of Object.entries(AMOSTRAS) as [Parte, [number, number, number][]][]) {
      juntar(parte, lista.map(([a, b, k]) => {
        const [p, q] = [pontos[a], pontos[b]];
        return p && q && p.visivel > 0.6 && q.visivel > (parte === 'antebraco' ? 0.8 : 0.5) ? cor(p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k) : null;
      }));
    }
    // Camiseta: mangas e beirada dos ombros, onde quase nunca há estampa. De lado não dá: o meio das costas serve.
    const [se, sd] = [pontos[11], pontos[12]];
    if (se && sd && Math.min(se.visivel, sd.visivel) > 0.6) {
      const larg = Math.abs(se.x - sd.x) * (1280 / 720);
      const beirada = [0.08, 0.16, 0.24].flatMap((k) => [0.06, 0.16, 0.84, 0.94].map((t) => cor(se.x + (sd.x - se.x) * t, (se.y + sd.y) / 2 + larg * k)));
      const mangas = ([[11, 13], [12, 14]] as const).flatMap(([o, c]) => (pontos[c].visivel > 0.5 ? [0.25, 0.4].map((k) => cor(pontos[o].x + (pontos[c].x - pontos[o].x) * k, pontos[o].y + (pontos[c].y - pontos[o].y) * k)) : []));
      juntar('tronco', larg > 0.12 ? [...beirada, ...mangas] : [...mangas, ...mangas, ...TRONCO_DE_LADO.map(([a, b, k]) => (pontos[b].visivel > 0.5 ? cor(pontos[a].x + (pontos[b].x - pontos[a].x) * k, pontos[a].y + (pontos[b].y - pontos[a].y) * k) : null))]);
    }
    // Calça ou short: logo abaixo do quadril, que aparece mesmo quando as pernas não cabem no quadro.
    const [qe, qd] = [pontos[23], pontos[24]];
    if (se && sd && qe && qd && Math.min(qe.visivel, qd.visivel) > 0.6) {
      const desce = (qe.y + qd.y - se.y - sd.y) / 2;
      juntar('coxa', [0.12, 0.2, 0.28].flatMap((k) => [0.15, 0.5, 0.85].map((t) => cor(qe.x + (qd.x - qe.x) * t, qe.y + (qd.y - qe.y) * t + desce * k))));
    }
    for (const [parte, de] of [['manga', 'tronco'], ['perna', 'coxa']] as const) if (!b.vistas.has(parte) && b.vistas.has(de)) b.cores[parte] = b.cores[de];
    // Antebraço que ninguém viu, ou de quem está com o braço à mostra: pele, como a do rosto.
    const f = realceDaPele(b.vistas.has('pele') ? b.cores.pele : null);
    const pele = b.cores.pele.map((v, k) => v * f[k]) as Cor3;
    const semCamisa = b.vistas.has('tronco') && pareceCom(b.cores.tronco, pele, 0.2);
    if (semCamisa && !b.vistas.has('perna')) b.cores.perna = pele; // sem camisa: short, não calça
    if (!b.vistas.has('antebraco') || (b.vistas.has('manga') && pareceCom(b.cores.manga, pele))) b.cores.antebraco = pele;
    const [n, oe, od] = [pontos[0], pontos[7], pontos[8]];
    if (n && oe && od && Math.max(oe.visivel, od.visivel) > 0.5) {
      const [mx, my] = [(oe.x + od.x) / 2, (oe.y + od.y) / 2];
      const [qx, qy] = [(pontos[9]?.x ?? n.x) / 2 + (pontos[10]?.x ?? n.x) / 2, (pontos[9]?.y ?? n.y) / 2 + (pontos[10]?.y ?? n.y) / 2];
      const [ex, ey] = [(pontos[2]?.x ?? mx) / 2 + (pontos[5]?.x ?? mx) / 2, (pontos[2]?.y ?? my) / 2 + (pontos[5]?.y ?? my) / 2];
      // Dos olhos para cima até sair da silhueta: o cabelo está logo abaixo do topo, seja qual for a altura da câmera.
      const naPessoa = (k: number) => l.mascara[Math.floor((ey + (ey - qy) * k) * l.alt) * l.larg + Math.floor((ex + (ex - qx) * k) * l.larg)] >= 160;
      let topo = 0.5;
      while (topo < 4 && naPessoa(topo + 0.05)) topo += 0.05;
      const lidas = [0.94, 0.9, 0.85, 0.78, 0.7].map((k) => cor(ex + (ex - qx) * topo * k, ey + (ey - qy) * topo * k)).filter((v): v is Cor3 => !!v);
      const fios = b.vistas.has('pele') ? soCabelo(lidas, b.cores.pele) : [];
      if (fios.length) juntar('cabelo', fios);
      else if (lidas.length && b.vistas.has('pele') && !b.vistas.has('cabelo')) b.cores.cabelo = medianaDeCor(lidas); // careca, até que se veja cabelo
    }
  }

  private marcaDaCamera(p: Ponto): void {
    const m = new THREE.Mesh(this.guardar(new THREE.SphereGeometry(0.022, 16, 12)), this.guardar(new THREE.MeshBasicMaterial({ color: '#ffc83d' })));
    m.position.set(...p);
    this.mundo.add(m);
  }
}

/** Nos pontos em que a cadeira tamparia o fundo, a câmera vê a cadeira ou o que está atrás dela? */
function contarCadeira(vista: Uint8Array, com: Uint8Array, sem: Uint8Array, g: Cor3 | null, votos: { la: number; fora: number }): void {
  for (let i = 0; i < vista.length; i += 4) {
    if (!vista[i + 3] || !com[i + 3] || !sem[i + 3]) continue;
    const dif = (m: Uint8Array) => [0, 1, 2].reduce((s, k) => s + Math.abs(vista[i + k] / (g?.[k] ?? 1) - m[i + k]), 0);
    if ([0, 1, 2].reduce((s, k) => s + Math.abs(com[i + k] - sem[i + k]), 0) < 120) continue;
    if (dif(com) <= dif(sem)) votos.la++;
    else votos.fora++;
  }
}

const misturar = (a: Cor3, b: Cor3, k: number) => a.map((v, i) => v + (b[i] - v) * k) as Cor3;
const perto = (e: Esqueleto, r: Ponto) => Math.hypot(e.juntas[JUNTA.cabeca][0] - r[0], e.juntas[JUNTA.cabeca][2] - r[2]) < 1;

/** Onde fica a cadeira de quem está sentado nela; null para quem está em pé ou no colchão. */
function assento({ juntas: j }: Esqueleto): { x: number; z: number; giro: number } | null {
  const [a, b] = [j[JUNTA.quadril], j[JUNTA.quadril + 1]];
  const [y, joelho] = [(a[1] + b[1]) / 2, (j[JUNTA.joelho][1] + j[JUNTA.joelho + 1][1]) / 2];
  if (y > 0.72 || y - joelho > 0.25) return null;
  const giro = Math.atan2(a[0] - b[0], b[2] - a[2]); // de frente: 90° à esquerda de quem vai do quadril esquerdo ao direito
  return { x: (a[0] + b[0]) / 2 + 0.05 * Math.cos(giro), z: (a[2] + b[2]) / 2 + 0.05 * Math.sin(giro), giro };
}

/** Só se sabe onde está a cabeça: corpo em pé, ou sentado se ela estiver baixa. */
function emPe(cabeca: Ponto): Esqueleto {
  const sentado = cabeca[1] < 1.4;
  const y = (v: number) => Math.max(0.03, sentado ? cabeca[1] - v * 1.0 : cabeca[1] * (1 - v / 1.62));
  const [x, , z] = cabeca;
  const par = (dy: number, larg: number, dx = 0): Ponto[] => [[x + dx, y(dy), z - larg], [x + dx, y(dy), z + larg]];
  const pernas = sentado
    ? [...par(0.74, 0.1), ...par(0.74, 0.12, 0.42), [x + 0.44, 0.08, z - 0.12] as Ponto, [x + 0.44, 0.08, z + 0.12] as Ponto, [x + 0.6, 0.03, z - 0.12] as Ponto, [x + 0.6, 0.03, z + 0.12] as Ponto]
    : [...par(0.72, 0.1), ...par(1.12, 0.1), ...par(1.54, 0.1), ...par(1.59, 0.1, 0.15)];
  return {
    juntas: [cabeca, [x + 0.1, cabeca[1], z], ...par(0.24, 0.18), ...par(0.52, 0.2), ...par(0.76, 0.2, 0.05), ...par(0.85, 0.2, 0.07), ...pernas, ...par(0.81, 0.17, 0.1), [x, cabeca[1] + 0.12, z]],
    visto: new Array(TOTAL_JUNTAS).fill(0),
    escala: 1,
    cos: 0.045,
  };
}

/** Textura de dados começa pela linha de baixo; a silhueta vem de cima para baixo. */
function virada(m: Uint8Array, larg: number, alt: number): Uint8Array<ArrayBuffer> {
  const v = new Uint8Array(larg * alt);
  for (let y = 0; y < alt; y++) v.set(m.subarray(y * larg, (y + 1) * larg), (alt - 1 - y) * larg);
  return v;
}

const HALO = [128, 72] as const;

/** A silhueta alargada e esfumada, em tamanho reduzido: onde o vídeo dá lugar ao molde em volta da pessoa. */
export function emTorno(l: Pick<LeituraCorpos, 'mascara' | 'larg' | 'alt'>): Uint8Array {
  const [W, H] = HALO;
  let v = new Float32Array(W * H);
  for (let i = 0; i < v.length; i++) v[i] = l.mascara[Math.floor((((i / W) | 0) + 0.5) * (l.alt / H)) * l.larg + Math.floor(((i % W) + 0.5) * (l.larg / W))];
  for (const [alarga, R] of [[true, 5], [false, 3], [false, 3]] as const) for (const [passo, n] of [[1, W], [W, H]]) {
    const s = new Float32Array(v.length);
    for (let i = 0; i < v.length; i++) {
      const k = Math.floor(i / passo) % n;
      let r = 0;
      for (let d = -R; d <= R; d++) {
        const x = v[i + (Math.min(n - 1, Math.max(0, k + d)) - k) * passo];
        r = alarga ? Math.max(r, x) : r + x / (2 * R + 1);
      }
      s[i] = r;
    }
    v = s;
  }
  return Uint8Array.from(v, Math.round);
}
