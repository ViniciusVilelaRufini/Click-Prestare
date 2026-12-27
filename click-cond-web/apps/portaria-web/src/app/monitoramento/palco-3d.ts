import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Roupa, lerRoupa } from './roupa';
import { Alinhador, Confianca, NOTA_BOA, Relevo, girar, medirDesvio, relevo } from './alinhamento';
import { CameraCalibrada, Cena, IdCamera, Malha, Ponto, baseDaCamera, noQuadroDaCamera, pessoasNaCena } from './cena';
import { LeituraCorpos, PessoaNaCena, corposNaCena } from './corpo';
import { Acompanhamento, Esqueleto, JUNTA, emPe, juntarEsqueletos, montarEsqueleto } from './esqueleto';
import { CAMPO_VISTA, Cor3, MEIO_CAMPO, REGIOES, ganhoDaCamera, ganhoPorRegiao, luzDaCena } from './luz';
import { Pessoa3d } from './pessoa-3d';
import { Caixa, PessoaNaCamera, QuemVe } from './quem-ve';
import { ALT_SEGUE, LARG_SEGUE, SeguidorDeCamera } from './seguidor';
import { TelaMonitor } from './tela-monitor';

export const IDS: IdCamera[] = ['facial', 'webcam'];
/** Lado da imagem do molde usada para casar a cor. */
const LADO_LUZ = 128;
const LUZ_MS = 700;
/** Com gente se mexendo, casar a luz e conferir a câmera esperam: cada conta dessas trava o manequim por um instante. */
const LUZ_COM_GENTE_MS = 5_000;
const ALINHA_COM_GENTE_MS = 30_000;
/** Lado da vista do molde e largura do vídeo usados para conferir se a câmera saiu do lugar. */
const LADO_RELEVO = 160;
const LARG_RELEVO = 256;
const ALINHA_MS = 2000;
/** Câmera parada depois de mexida: neste prazo refaz as contas pesadas e confere com o molde sem esperar a vez. */
const SOSSEGO_MS = 350;
const CONFERIR_JA_MS = 5_000;
const CONFERIR_JA_A_CADA_MS = 250;
/** Perdida por mais que isto (tamparam, trocaram a luz): recomeça da imagem de agora e pergunta ao molde. */
const LONGE_DE_CASA_M = 0.03;
const PERDIDA_MS = 1_500;
/** A imagem de base envelhece: a luz e os objetos mudam. */
const BASE_NOVA_MS = 8_000;
const SEGUE_MS = 28;
const LADO_FUNDO = 96;
const GRAVA_MS = 500;
const ROUPA_MS = 400;
/** A procura ampla é mais pesada: de tantas em tantas conferências. */
const AMPLA_A_CADA = 5;

/** Faixa em volta de cada móvel (na vista da câmera, ~25 pontos do vídeo) em que o fundo não recebe o vídeo. */
const MARGEM_DO_MOVEL = '0.0110';

const VERTICE = `
attribute vec4 dono;
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv; varying float vDono;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; vNor = mat3(modelMatrix) * normal; vDono = dot(dono, vec4(cameraPosition, 1.0)); gl_Position = projectionMatrix * viewMatrix * w; }`;

const VERTICE_VISTA = `
varying float vZ; varying vec2 vUv;
void main() { vUv = uv; vec4 v = viewMatrix * modelMatrix * vec4(position, 1.0); vZ = -v.z; gl_Position = projectionMatrix * v; }`;

/**
 * O molde revestido com fotos do local e, onde uma câmera enxerga, a imagem ao vivo dela na mesma luz. Quem está na
 * frente não é pintado na parede: no lugar dele aparece um manequim que repete os movimentos.
 */
const PROJECAO = `
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv; varying float vDono;
uniform sampler2D foto; uniform vec3 luz;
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
  float livre = 0.0; float folga = z - 0.03 - 0.02 * z - 0.006 * z / max(vira, 0.2);
  for (int k = 0; k < 5; k++) {
    vec2 o = k == 0 ? vec2(0.0) : k == 1 ? vec2(1.0, 0.3) : k == 2 ? vec2(-0.3, 1.0) : k == 3 ? vec2(-1.0, -0.3) : vec2(0.3, -1.0);
    livre += smoothstep(folga - 0.03 - 0.01 * z, folga, texture2D(p, c + o * 0.0016).r) * 0.2;
  }
  // Logo atrás da silhueta de um móvel, um erro de 1 ou 2 cm na câmera pintaria o móvel na parede: ali fica a foto.
  float perto = 0.0;
  for (int k = 0; k < 32; k++) {
    float t = 0.7854 * float(k) + 0.1963 * float(k / 8);
    float r = 1.0 + float(k / 8);
    perto = max(perto, step(texture2D(p, c + vec2(cos(t), sin(t)) * ${MARGEM_DO_MOVEL} * r * 0.25).r, z - 0.12 - 0.05 * z) * min(1.0, 1.5 - 0.3 * r));
  }
  vec2 b = min(uv, 1.0 - uv);
  float peso = (1.0 - perto) * smoothstep(0.55, 1.0, livre) * smoothstep(0.2, 0.45, vira) * smoothstep(0.0, 0.16, min(b.x, b.y)) * semGente(g, i, uv);
  // Janela estourada de luz não tem o que mostrar: fica a persiana do molde.
  vec3 viva = texture2D(v, uv).rgb; peso *= 1.0 - smoothstep(0.86, 0.97, min(viva.r, min(viva.g, viva.b)));
  return vec4(viva * texture2D(l, c).rgb * 3.0, peso);
}`;

/** O molde aberto como uma folha: cada ponto da folha é um ponto do local. */
const VERTICE_FOLHA = `
varying vec3 vPos; varying vec3 vNor; varying vec2 vUv; varying float vDono;
void main() { vUv = uv; vPos = position; vNor = normal; vDono = 1.0; gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }`;
const DUAS = `
  vec4 a = ver(video[0], prof[0], halo[0], cor[0], 0);
  vec4 b = ver(video[1], prof[1], halo[1], cor[1], 1);
  float s = a.a + b.a;`;
const COPIA_FOTO = `varying vec2 vUv; uniform sampler2D foto; void main() { gl_FragColor = vec4(texture2D(foto, vUv).rgb, 1.0); }`;
/** Guarda o que as câmeras veem, na luz do molde: é o que se mostra quando elas deixam de ver. */
const GRAVA_COR = `${PROJECAO}
void main() {${DUAS}
  if (s < 0.4) discard;
  gl_FragColor = vec4((a.rgb * a.a + b.rgb * b.a) / s / luz, 0.45);
}`;
const GRAVA_HORA = `${PROJECAO}
uniform float tempo;
void main() {${DUAS}
  if (s < 0.25) discard;
  gl_FragColor = vec4(tempo, 0.0, 0.0, 1.0);
}`;

const FRAGMENTO = `${PROJECAO}
uniform float soAoVivo; uniform float comVivo; uniform float pontosCegos; uniform float comMemoria;
uniform sampler2D memoria; uniform sampler2D quando;
void main() {
  if (vDono < 0.0) discard;
  vec4 a = ver(video[0], prof[0], halo[0], cor[0], 0);
  vec4 b = ver(video[1], prof[1], halo[1], cor[1], 1);
  a.a *= comVivo; b.a *= comVivo;
  float s = a.a + b.a;
  vec3 f = texture2D(foto, vUv).rgb;
  // A última imagem real só entra onde o lugar mudou desde as fotos: no resto, a foto é mais nítida.
  vec3 mudou = abs(texture2D(memoria, vUv, 2.5).rgb - texture2D(foto, vUv, 4.0).rgb);
  f = mix(f, texture2D(memoria, vUv).rgb, comMemoria * smoothstep(0.12, 0.24, max(mudou.r, max(mudou.g, mudou.b))));
  float cinza = dot(f, vec3(0.3, 0.59, 0.11));
  float lista = step(0.5, fract((vPos.x + vPos.y + vPos.z) * 6.0));
  vec3 fundo = mix(f * luz, vec3(0.10 + 0.22 * cinza) * (1.0 - 0.12 * lista), soAoVivo);
  // Pontos cegos: azul = uma câmera já viu hoje; laranja listrado = nenhuma viu, é a foto do dia da montagem.
  float visto = comMemoria * step(0.5, texture2D(quando, vUv).r);
  vec3 tinta = mix(vec3(1.0, 0.55, 0.1) * (0.75 + 0.25 * lista), vec3(0.2, 0.5, 1.0), visto) * (0.3 + 0.8 * cinza);
  fundo = mix(fundo, tinta, 0.6 * pontosCegos);
  vec3 vivo = s > 0.0 ? (a.rgb * a.a + b.rgb * b.a) / s : fundo;
  gl_FragColor = vec4(mix(fundo, vivo, clamp(s, 0.0, 1.0)), 1.0);
}`;

const SO_DISTANCIA = 'varying float vZ; void main() { gl_FragColor = vec4(vZ, 0.0, 0.0, 1.0); }';

export interface EstadoDoPalco {
  noAr: Record<IdCamera, boolean>;
  rostos: Record<IdCamera, RostoNoQuadro[]>;
  corpos: Record<IdCamera, LeituraCorpos | null>;
  soAoVivo: boolean;
  pontosCegos: boolean;
}

/** A cena em 3D: molde, vídeo das câmeras projetado nele e um manequim no lugar de cada pessoa. */
export class Palco3d {
  private readonly render: THREE.WebGLRenderer;
  private readonly mundo = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 60);
  private readonly controles: OrbitControls;
  private readonly descartar: { dispose(): void }[] = [];
  private readonly videos: THREE.Texture[];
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
  /** A folha do molde com a última imagem real de cada ponto, e a hora dela. Só na memória da placa: some ao fechar. */
  private memoria: { cor: THREE.WebGLRenderTarget; quando: THREE.WebGLRenderTarget; folha: THREE.Scene; malha: THREE.Mesh; inteira: THREE.BufferGeometry; copia: THREE.ShaderMaterial; pecas: THREE.BufferGeometry; gravaCor: THREE.ShaderMaterial; gravaHora: THREE.ShaderMaterial } | null = null;
  private gravadaEm = -Infinity;
  private roupaEm = -Infinity;
  private readonly monitor = new TelaMonitor();
  private texturaDoMonitor: THREE.CanvasTexture | null = null;

  private readonly acompanha = new Acompanhamento();
  private readonly pessoas = new Map<number, Pessoa3d>();
  private readonly quem = new QuemVe();
  private readonly amostras: Pessoa3d[] = [];
  /** A placa de vídeo já sabe desenhar gente. */
  private aquecido = false;
  /** Pessoa sob o cursor. */
  private apontada: number | null = null;
  private readonly lidas: (LeituraCorpos | null)[] = [null, null];
  private readonly silhuetas: (Uint8Array | null)[] = [null, null];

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
  private readonly confianca = IDS.map(() => new Confianca());
  /** O que cada câmera veria do lugar em que foi calibrada. */
  private readonly relevosDaCasa: (Relevo | null)[] = [null, null];
  /** Acompanha cada câmera imagem a imagem; o molde tira o erro que sobrar. */
  private readonly rastreio = IDS.map(() => ({
    segue: new SeguidorDeCamera(),
    tela: Object.assign(document.createElement('canvas'), { width: LARG_SEGUE, height: ALT_SEGUE }).getContext('2d', { willReadFrequently: true }),
    ultima: null as Uint8ClampedArray | null,
    lidaEm: -Infinity,
    instante: -1,
    baseEm: -Infinity,
    /** Quando mexeu pela última vez; null = contas pesadas em dia. */
    mexeuEm: null as number | null,
    perdidaEm: null as number | null,
    conferirAte: -Infinity,
  }));
  private readonly mira = new THREE.Raycaster();
  private readonly gente: (Uint8Array | null)[] = [null, null];
  private readonly marcas: THREE.Mesh[] = [];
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
    IDS.forEach(() => {
      const h = this.guardar(new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat));
      h.minFilter = h.magFilter = THREE.LinearFilter;
      h.unpackAlignment = 1;
      h.needsUpdate = true;
      this.halos.push(h);
    });
    this.profundidades = IDS.map(() =>
      this.guardar(new THREE.WebGLRenderTarget(2048, 2048, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })),
    );
    const vetores = () => IDS.map(() => new THREE.Vector3());
    this.uniformes = {
      video: { value: this.videos },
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
      luz: { value: new THREE.Vector3(1, 1, 1) },
      soAoVivo: { value: 0 },
      pontosCegos: { value: 0 },
      tempo: { value: 1 },
    };
    IDS.forEach((id) => this.marcaDaCamera(cena.cameras[id].posicao));
    this.olhar('geral');
  }

  /** Baixa o molde. Rejeita se a malha não vier: sem ela não há o que mostrar. */
  async carregar(): Promise<void> {
    const pronto = () => (this.aquecido = true);
    void Pessoa3d.aquecer(this.render, this.camera, this.mundo, this.amostras).then(pronto, pronto);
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
    const memoria = (this.memoria = this.abrirFolha(g, foto));
    const mat = this.guardar(
      new THREE.ShaderMaterial({
        vertexShader: VERTICE,
        fragmentShader: FRAGMENTO,
        uniforms: { ...this.uniformes, foto: { value: foto }, memoria: { value: memoria.cor.texture }, quando: { value: memoria.quando.texture }, comVivo: { value: 1 }, comMemoria: { value: 1 } },
      }),
    );
    this.molde = new THREE.Mesh(g, mat);
    this.molde.frustumCulled = false;
    if (m.cadeira) {
      const c = this.guardar(g.clone());
      c.setDrawRange(m.cadeira.de, Infinity);
      g.setDrawRange(0, m.cadeira.de);
      const malha = new THREE.Mesh(c, this.guardar(mat.clone()));
      malha.material.uniforms = { ...mat.uniforms, comVivo: { value: 1 }, comMemoria: { value: 0 } }; // ela anda: não tem lugar fixo na folha
      malha.frustumCulled = false;
      const [x, z] = m.cadeira.centro;
      this.cadeira = { malha, casa: m.cadeira, x, z, giro: m.cadeira.giro };
      this.sombraDaCadeira = [x, z, m.cadeira.giro];
      this.mundo.add(malha);
    }
    if (m.tela) this.ligarMonitor(m.tela);
    this.temFoto = true;
    IDS.forEach((id, i) => {
      this.posicionar(i, this.cameras[id]);
      this.relevosDaCasa[i] = this.relevos[i];
    });
    this.mundo.add(this.molde);
  }

  private abrirFolha(g: THREE.BufferGeometry, foto: THREE.Texture): NonNullable<Palco3d['memoria']> {
    const cor = this.guardar(new THREE.WebGLRenderTarget(2048, 1024, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false }));
    const quando = this.guardar(new THREE.WebGLRenderTarget(1024, 512, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }));
    const material = (fragmentShader: string, resto: THREE.ShaderMaterialParameters = {}) =>
      this.guardar(new THREE.ShaderMaterial({ vertexShader: VERTICE_FOLHA, fragmentShader, side: THREE.DoubleSide, depthTest: false, depthWrite: false, uniforms: { ...this.uniformes, foto: { value: foto } }, ...resto }));
    const malha = new THREE.Mesh<THREE.BufferGeometry>(this.guardar(new THREE.PlaneGeometry(2, 2)), material(COPIA_FOTO));
    malha.frustumCulled = false;
    const folha = new THREE.Scene();
    folha.add(malha);
    const m = { cor, quando, folha, malha, inteira: malha.geometry, copia: malha.material as THREE.ShaderMaterial, pecas: g, gravaCor: material(GRAVA_COR, { transparent: true }), gravaHora: material(GRAVA_HORA) };
    this.esquecerVisto(m);
    return m;
  }

  /** Volta a lembrança para a foto do dia da montagem. */
  private esquecerVisto(m: NonNullable<Palco3d['memoria']>): void {
    m.malha.geometry = m.inteira; // a folha toda: peça pequena não cobriria nem um ponto
    this.pintarFolha(m, m.cor, m.copia, true);
    m.malha.geometry = m.pecas;
    this.render.setRenderTarget(m.quando);
    this.render.setClearColor(0x000000, 0);
    this.render.clear();
    this.render.setRenderTarget(null);
  }

  private pintarFolha(m: NonNullable<Palco3d['memoria']>, alvo: THREE.WebGLRenderTarget, material: THREE.ShaderMaterial, limpa: boolean): void {
    m.malha.material = material;
    const auto = this.render.autoClear;
    this.render.autoClear = false;
    this.render.setRenderTarget(alvo);
    if (limpa) this.render.clear();
    this.render.render(m.folha, this.camera);
    this.render.setRenderTarget(null);
    this.render.autoClear = auto;
  }

  /** Câmera em movimento, perdida ou ainda sem o lugar conferido não grava: a mancha ficaria na lembrança. */
  private lembrar(e: EstadoDoPalco, agora: number): void {
    const m = this.memoria;
    if (!m || agora - this.gravadaEm < GRAVA_MS) return;
    this.gravadaEm = agora;
    const ligada = this.uniformes['ligada'];
    const antes = ligada.value;
    ligada.value = IDS.map((id, i) => (e.noAr[id] && this.noLugar(i, agora) ? 1 : 0));
    this.uniformes['tempo'].value = Math.max(1, agora / 1000);
    this.pintarFolha(m, m.cor, m.gravaCor, false);
    this.pintarFolha(m, m.quando, m.gravaHora, false);
    ligada.value = antes;
  }

  private noLugar(i: number, agora: number): boolean {
    const k = this.rastreio[i];
    return k.mexeuEm === null && k.perdidaEm === null && k.baseEm > -Infinity && agora >= k.conferirAte && !this.procurando[i] && !this.confianca[i].perdida;
  }

  /** Nenhuma câmera ligada mostra este ponto com folga (a borda da imagem é por onde as pessoas somem). */
  private semVisao(p: Ponto, noAr: Record<IdCamera, boolean>): boolean {
    const v = new THREE.Vector3();
    return !IDS.some((id) => {
      if (!noAr[id]) return false;
      const c = this.cameras[id];
      const q = noQuadroDaCamera(p, c);
      if (!q || q[0] < 0.1 || q[0] > 0.9 || q[1] < 0.08 || q[1] > 0.92) return false;
      const de = new THREE.Vector3(...c.posicao);
      v.set(...p).sub(de);
      const longe = v.length();
      this.mira.set(de, v.normalize());
      this.mira.near = 0.08;
      this.mira.far = longe - 0.25;
      return !this.molde || !this.mira.intersectObject(this.molde, false).length;
    });
  }

  /** Quem sumiu num ponto cego e há quantos segundos. */
  escondidas(agora: number): number[] {
    return this.acompanha.pessoas.filter((p) => p.cego).map((p) => Math.round((agora - p.vistaEm) / 1000));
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
    [...this.pessoas.values(), ...this.amostras].forEach((p) => p.dispose());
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

  /**
   * Pessoa cujo manequim está sob o ponto da tela (0 a 1); com duas, a mais próxima de quem olha. Ela fica destacada até
   * a próxima chamada.
   */
  apontar(x: number, y: number): number | null {
    const v = new THREE.Vector3();
    const ha = this.acompanha.pessoas.flatMap((p) => {
      const j = this.pessoas.get(p.id)?.juntas ?? [];
      const naTela = j.map((q) => v.set(...q).project(this.camera).toArray()).filter((q) => q[2] < 1);
      if (naTela.length < 2 || p.presenca < 0.2) return [];
      const [xs, ys] = [0, 1].map((k) => naTela.map((q) => (k ? 0.5 - q[1] / 2 : 0.5 + q[0] / 2)));
      const longe = this.camera.position.distanceTo(v.set(...j[JUNTA.cabeca]));
      const folga = 0.1 / (longe * 2 * Math.tan((this.camera.fov * Math.PI) / 360));
      const dentro = x > Math.min(...xs) - folga / this.camera.aspect && x < Math.max(...xs) + folga / this.camera.aspect && y > Math.min(...ys) - folga && y < Math.max(...ys) + folga;
      return dentro ? [{ p, longe }] : [];
    });
    const p = ha.sort((a, b) => a.longe - b.longe)[0]?.p;
    this.apontada = p?.id ?? null;
    return this.apontada;
  }

  /** A câmera que está vendo a pessoa, de preferência a `atual`. */
  pessoa(id: number, atual?: string): PessoaNaCamera | null {
    return this.quem.de(id, performance.now(), atual);
  }

  /** A câmera cuja marca está neste ponto da tela (0 a 1), com folga para acertar com o mouse. */
  cameraEm(x: number, y: number): IdCamera | null {
    const v = new THREE.Vector3();
    const perto = IDS.map((id, i) => {
      v.copy(this.marcas[i].position).project(this.camera);
      return { id, longe: v.z < 1 ? Math.hypot((0.5 + v.x / 2 - x) * this.camera.aspect, 0.5 - v.y / 2 - y) : Infinity };
    }).sort((a, b) => a.longe - b.longe)[0];
    return perto.longe < 0.03 ? perto.id : null;
  }

  largar(): void {
    this.apontada = null;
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
    this.uniformes['ligada'].value = IDS.map((id, i) => (e.noAr[id] && !this.confianca[i].perdida ? 1 : 0));
    this.uniformes['soAoVivo'].value = e.soAoVivo ? 1 : 0;
    this.uniformes['pontosCegos'].value = e.pontosCegos ? 1 : 0;
    this.videos.forEach((t, i) => {
      const f = this.fontes[IDS[i]];
      if (e.noAr[IDS[i]] && f instanceof HTMLCanvasElement) this.enviar(t, f);
    });
    const temGente = this.acompanha.pessoas.length > 0;
    if (agora - this.ultimaLuz > (temGente ? LUZ_COM_GENTE_MS : LUZ_MS)) {
      this.ultimaLuz = agora;
      this.casarLuz(e);
    }
    else if (agora - this.ultimoAlinho > this.esperaDoAlinho(agora, temGente)) {
      this.ultimoAlinho = agora;
      const urgentes = IDS.map((_, i) => i).filter((i) => agora < this.rastreio[i].conferirAte);
      this.vezDeAlinhar = (this.vezDeAlinhar + 1) % IDS.length;
      if (urgentes.length && !urgentes.includes(this.vezDeAlinhar)) this.vezDeAlinhar = urgentes[0];
      this.alinhar(this.vezDeAlinhar, e, agora);
    }
    this.lerPessoas(e, agora);
    IDS.forEach((_, i) => this.seguirCamera(i, e, agora));
    this.lembrar(e, agora);
    const quadros = IDS.map((id) => ({ nome: id === 'facial' ? 'Terminal facial' : 'Webcam', fonte: this.fontes[id], noAr: e.noAr[id] }));
    if (this.texturaDoMonitor && this.monitor.desenhar(quadros, agora)) this.texturaDoMonitor.needsUpdate = true;
    this.camera.updateMatrixWorld();
    for (const p of this.acompanha.pessoas) this.pessoas.get(p.id)?.atualizar(p, this.luz, p.id === this.apontada, this.camera, h * dpr);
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

  private esperaDoAlinho(agora: number, temGente: boolean): number {
    if (this.rastreio.some((k) => agora < k.conferirAte)) return CONFERIR_JA_A_CADA_MS;
    return (temGente ? ALINHA_COM_GENTE_MS : ALINHA_MS) / IDS.length;
  }

  /** Imagem nova da câmera: se ela saiu do lugar, a projeção vai junto antes de este quadro ser desenhado. */
  private seguirCamera(i: number, e: EstadoDoPalco, agora: number): void {
    const k = this.rastreio[i];
    const id = IDS[i];
    if (!this.molde || !k.tela) return;
    if (!e.noAr[id]) {
      k.segue.esquecer(); // ao voltar, pode estar em outro lugar
      k.ultima = null;
      return;
    }
    if (k.mexeuEm !== null && agora - k.mexeuEm > SOSSEGO_MS) {
      k.mexeuEm = null;
      k.conferirAte = agora + CONFERIR_JA_MS;
      this.posicionar(i, this.cameras[id]);
    }
    if (agora - k.lidaEm < SEGUE_MS) return;
    const fonte = this.fontes[id];
    if (fonte instanceof HTMLVideoElement) {
      if (fonte.currentTime === k.instante) return;
      k.instante = fonte.currentTime;
    }
    k.lidaEm = agora;
    k.tela.drawImage(fonte, 0, 0, LARG_SEGUE, ALT_SEGUE);
    const px = k.tela.getImageData(0, 0, LARG_SEGUE, ALT_SEGUE).data;
    if (k.ultima && igual(k.ultima, px)) return;
    k.ultima = px.slice();
    const gente = this.gente[i];
    if (gente) {
      const [W, H] = HALO;
      for (let y = 0; y < ALT_SEGUE; y++) for (let x = 0; x < LARG_SEGUE; x++) if (gente[Math.floor((y * H) / ALT_SEGUE) * W + Math.floor((x * W) / LARG_SEGUE)] > 20) px[(y * LARG_SEGUE + x) * 4 + 3] = 0;
    }
    const fixar = () => {
      k.segue.fixar(px, this.cameras[id], this.fundoVisto(i));
      k.baseEm = agora;
      k.perdidaEm = null;
    };
    if (k.baseEm === -Infinity) {
      k.conferirAte = Math.max(k.conferirAte, agora + CONFERIR_JA_MS); // pode ter sido mexida desde a calibração
      return fixar();
    }
    const r = k.segue.seguir(px);
    if (r.situacao === 'perdida') {
      k.perdidaEm ??= agora;
      if (agora - k.perdidaEm < PERDIDA_MS) return;
      k.conferirAte = agora + CONFERIR_JA_MS;
      return fixar();
    }
    k.perdidaEm = null;
    if (r.situacao === 'mexeu') {
      this.cameras[id] = r.camera;
      k.mexeuEm = agora;
      this.apontarCamera(i, r.camera);
      if (k.segue.pedeNovaBase) fixar();
    } else if (k.mexeuEm === null && agora - k.baseEm > BASE_NOVA_MS) fixar();
  }

  /** A que distância está o que a câmera vê em cada direção, segundo o molde. */
  private fundoVisto(i: number): (direita: number, cima: number) => number {
    const alvo = new THREE.WebGLRenderTarget(LADO_FUNDO, LADO_FUNDO, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.vista(this.olhoDaCamera(this.cameras[IDS[i]]), alvo, SO_DISTANCIA, THREE.DoubleSide, 1000, this.cadeiraNoLugar);
    const z = new Float32Array(LADO_FUNDO * LADO_FUNDO * 4);
    this.render.readRenderTargetPixels(alvo, 0, 0, LADO_FUNDO, LADO_FUNDO, z);
    alvo.dispose();
    return (direita, cima) => {
      const [x, y] = [direita, cima].map((v) => Math.floor((v / MEIO_CAMPO / 2 + 0.5) * LADO_FUNDO));
      if (x < 0 || y < 0 || x >= LADO_FUNDO || y >= LADO_FUNDO) return 0;
      const d = z[(y * LADO_FUNDO + x) * 4];
      return d > 0.05 && d < 100 ? d : 0;
    };
  }

  private olhoDaCamera(c: CameraCalibrada): THREE.PerspectiveCamera {
    const b = baseDaCamera(c);
    const olho = new THREE.PerspectiveCamera(CAMPO_VISTA, 1, 0.05, 40);
    olho.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...b.direita), new THREE.Vector3(...b.cima), new THREE.Vector3(...b.frente).negate()));
    olho.position.set(...c.posicao);
    return olho;
  }

  /** O que muda a cada quadro com a câmera em movimento: de onde ela projeta e o que tem na frente. Leve. */
  private apontarCamera(i: number, c: CameraCalibrada): void {
    const b = baseDaCamera(c);
    const u = this.uniformes;
    for (const [nome, v] of [['pos', c.posicao], ['frente', b.frente], ['direita', b.direita], ['cima', b.cima]] as const) (u[nome].value as THREE.Vector3[])[i].set(...v);
    (u['foco'].value as number[])[i] = c.foco;
    (u['dist'].value as number[])[i] = c.distorcao;
    this.marcas[i]?.position.set(...c.posicao);
    if (this.molde) this.vista(this.olhoDaCamera(c), this.profundidades[i], SO_DISTANCIA, THREE.DoubleSide, 1000, this.cadeiraNoLugar);
  }

  /** Põe a câmera `i` na pose dada e refaz tudo o que depende dela, inclusive como ela vê o molde (lê da placa: lento). */
  private posicionar(i: number, c: CameraCalibrada): void {
    this.apontarCamera(i, c);
    if (!this.molde) return;
    const olho = this.olhoDaCamera(c);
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
  private alinhar(i: number, e: EstadoDoPalco, agora: number): void {
    const [id, molde] = [IDS[i], this.relevos[i]];
    if (!e.noAr[id] || !molde || !this.amostraFina || this.rastreio[i].mexeuEm !== null) return;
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
    if (m) this.confianca[i].ler(m.nota);
    const casa = this.cena.cameras[id];
    const { perdida } = this.confianca[i];
    if (perdida) this.rastreio[i].conferirAte = agora + CONFERIR_JA_MS; // não espera a vez para se achar
    // Fora do lugar da calibração, confere de vez em quando se ele não explica melhor: a sobra de um tranco some aqui.
    if (perdida || (ampla && Math.hypot(...casa.posicao.map((v, k) => v - this.cameras[id].posicao[k])) > LONGE_DE_CASA_M)) {
      const daCasa = this.relevosDaCasa[i] && medirDesvio(this.relevosDaCasa[i]!, MEIO_CAMPO, relevo(px, W, H), casa);
      if (daCasa && this.confianca[i].volta(m?.nota ?? -1, daCasa.nota)) {
        this.cameras[id] = girar(casa, daCasa.desvio);
        this.posicionar(i, this.cameras[id]);
        this.rastreio[i].baseEm = -Infinity;
        if (this.memoria) this.esquecerVisto(this.memoria); // o que ela gravou perdida está no lugar errado
        return;
      }
      if (perdida) return;
    }
    const giro = this.alinhadores[i].conferir(m);
    if (!giro) return;
    this.cameras[id] = girar(this.cameras[id], giro);
    this.posicionar(i, this.cameras[id]);
    this.rastreio[i].baseEm = -Infinity; // a próxima imagem vira a base, já no lugar certo
    this.rastreio[i].conferirAte = Math.max(this.rastreio[i].conferirAte, agora + 1_000);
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
    IDS.forEach((id, i) => this.posicionar(i, this.cameras[id]));
  }

  private lerPessoas(e: EstadoDoPalco, agora: number): void {
    let mudou = false;
    IDS.forEach((id, i) => {
      const l = e.corpos[id];
      if (l === this.lidas[i]) return;
      this.lidas[i] = l;
      mudou = true;
      (this.uniformes['temGente'].value as number[])[i] = l?.corpos.length ? 1 : 0;
      if (!l?.corpos.length) this.gente[i] = null;
      else if (l.mascara !== this.silhuetas[i] || !this.gente[i]) this.atualizarHalo(i, l);
      this.silhuetas[i] = l?.mascara ?? null;
    });
    if (mudou) {
      const cena = { ...this.cena, cameras: this.cameras };
      const roupas = this.imagemDaRoupa(agora);
      const montar = (p: PessoaNaCena) => ({ ...montarEsqueleto(p, this.cameras[p.de], this.cena.caixas), roupa: roupas?.(p) });
      const achados = corposNaCena(e.corpos, cena);
      const ids = this.acompanha.ler(achados.map((p) => (p.outra ? juntarEsqueletos(montar(p), montar(p.outra)) : montar(p))), agora);
      achados.forEach((p, i) => [p, p.outra].forEach((o) => o && this.quem.viu(ids[i], o.de, o.corpo.caixa, performance.now())));
      // Rosto sem corpo (a pessoa colada na câmera): pose padrão embaixo da cabeça.
      const soRosto = (id: IdCamera) => (e.corpos[id]?.corpos.length ? [] : e.rostos[id]);
      const rostos = pessoasNaCena({ facial: soRosto('facial'), webcam: soRosto('webcam') }, cena);
      const novos = rostos.filter((r) => !this.acompanha.pessoas.some((p) => p.vistaEm === agora && perto(p.esqueleto, r)));
      this.acompanha.ler(novos.map((r) => emPe(r)), agora).forEach((pessoa, i) => {
        for (const id of IDS) {
          const caixa = rostoEm(novos[i], soRosto(id), this.cameras[id]);
          if (caixa) this.quem.viu(pessoa, id, caixa, performance.now());
        }
      });
    }
    this.acompanha.andar(agora, (p) => this.semVisao(p, e.noAr));
    this.puxarCadeira();
    const vivos = new Set(this.acompanha.pessoas.map((p) => p.id));
    this.quem.soVivos(vivos);
    for (const id of vivos) {
      if (!this.aquecido || this.pessoas.has(id)) continue;
      const p = new Pessoa3d();
      this.pessoas.set(id, p);
      this.mundo.add(p.grupo);
    }
    for (const [id, p] of this.pessoas) {
      if (vivos.has(id)) continue;
      this.mundo.remove(p.grupo);
      p.dispose();
      this.pessoas.delete(id);
    }
  }

  /** De tempos em tempos, quem lê a cor da roupa de cada pessoa na câmera que a vê; null = ainda não é hora. */
  private imagemDaRoupa(agora: number): ((p: PessoaNaCena) => Partial<Roupa>) | null {
    if (!this.amostra || agora - this.roupaEm < ROUPA_MS) return null;
    this.roupaEm = agora;
    const { width: W, height: H } = this.amostra.canvas;
    const lidas: Partial<Record<IdCamera, Uint8ClampedArray>> = {};
    return (p) => {
      if (!lidas[p.de]) {
        this.amostra!.drawImage(this.fontes[p.de], 0, 0, W, H);
        lidas[p.de] = this.amostra!.getImageData(0, 0, W, H).data;
      }
      return lerRoupa(lidas[p.de]!, W, H, p.corpo, this.ganhos[IDS.indexOf(p.de)]);
    };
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
      IDS.forEach((id, i) => this.posicionar(i, this.cameras[id]));
    }
  }

  private atualizarHalo(i: number, l: LeituraCorpos): void {
    const t = this.halos[i];
    const [width, height] = HALO;
    if (t.image.width !== width) t.dispose(); // muda de tamanho: refaz na placa
    this.gente[i] = emTorno(l);
    t.image = { data: virada(this.gente[i]!, width, height), width, height };
    t.needsUpdate = true;
  }

  /** A placa reserva a textura no tamanho da primeira imagem e recusa outra maior: se mudou, começa de novo. */
  private enviar(t: THREE.Texture, imagem: HTMLCanvasElement): void {
    const tamanho = `${imagem.width}x${imagem.height}`;
    if (t.userData['tamanho'] !== tamanho) t.dispose();
    t.userData['tamanho'] = tamanho;
    t.image = imagem;
    t.needsUpdate = true;
  }

  private marcaDaCamera(p: Ponto): void {
    const m = new THREE.Mesh(this.guardar(new THREE.SphereGeometry(0.022, 16, 12)), this.guardar(new THREE.MeshBasicMaterial({ color: '#ffc83d' })));
    m.position.set(...p);
    this.marcas.push(m);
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

/** A fonte ainda não trouxe imagem nova? Basta olhar um ponto em cada 37. */
function igual(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  for (let i = 0; i < a.length; i += 148) if (a[i] !== b[i]) return false;
  return true;
}

const misturar = (a: Cor3, b: Cor3, k: number) => a.map((v, i) => v + (b[i] - v) * k) as Cor3;
/** O rosto que esta câmera vê no lugar daquela cabeça. */
function rostoEm(cabeca: Ponto, rostos: RostoNoQuadro[], c: CameraCalibrada): Caixa | null {
  const q = noQuadroDaCamera(cabeca, c);
  if (!q) return null;
  const longe = (r: RostoNoQuadro) => Math.hypot(r.esq + r.larg / 2 - q[0], r.topo + r.alt / 2 - q[1]) / Math.max(0.05, r.larg);
  const r = [...rostos].sort((a, b) => longe(a) - longe(b))[0];
  return r && longe(r) < 2.5 ? { esq: r.esq, topo: r.topo, dir: r.esq + r.larg, base: r.topo + r.alt } : null;
}

const perto = (e: Esqueleto, r: Ponto) => Math.hypot(e.juntas[JUNTA.cabeca][0] - r[0], e.juntas[JUNTA.cabeca][2] - r[2]) < 1;

/** Onde fica a cadeira de quem está sentado nela; null para quem está em pé ou no colchão. */
function assento({ juntas: j }: Esqueleto): { x: number; z: number; giro: number } | null {
  const [a, b] = [j[JUNTA.quadril], j[JUNTA.quadril + 1]];
  const [y, joelho] = [(a[1] + b[1]) / 2, (j[JUNTA.joelho][1] + j[JUNTA.joelho + 1][1]) / 2];
  if (y > 0.72 || y - joelho > 0.25) return null;
  const giro = Math.atan2(a[0] - b[0], b[2] - a[2]); // de frente: 90° à esquerda de quem vai do quadril esquerdo ao direito
  return { x: (a[0] + b[0]) / 2 + 0.05 * Math.cos(giro), z: (a[2] + b[2]) / 2 + 0.05 * Math.sin(giro), giro };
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
