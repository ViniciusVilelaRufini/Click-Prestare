import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Roupa, lerRoupa } from './roupa';
import { Alinhador, NOTA_BOA, Relevo, casaExplicaMelhor, girar, medirDesvio, relevo } from './alinhamento';
import { CameraCalibrada, Cena, IdCamera, Malha, Ponto, baseDaCamera, noQuadroDaCamera, pessoasNaCena } from './cena';
import { LeituraCorpos, PessoaNaCena, corposNaCena } from './corpo';
import { Acompanhamento, Esqueleto, JUNTA, emPe, juntarEsqueletos, montarEsqueleto } from './esqueleto';
import { CASA, EstadoDoLugar, GANHO_DO_LUGAR, LugarDaCamera, NormalDaCamera, mudouDeLugar } from './lugar-da-camera';
import { CAMPO_VISTA, Cor3, MEIO_CAMPO, REGIOES, ganhoDaCamera, ganhoPorRegiao, luzDaCena } from './luz';
import { Desenrolador } from './rosto-vivo';
import { Firmeza } from './firmeza';
import { Pessoa3d } from './pessoa-3d';
import { Caixa, PessoaNaCamera, QuemVe } from './quem-ve';
import { ABERTURAS, AberturaDaPorta, separarPortas } from './portas';
import { MemoriaDoLocal, guardarMemoria, lerMemoria, versaoDaMalha } from './memoria-do-local';
import { Mudanca, Mudancas } from './mudancas';
import { Novidade, Novidades } from './novidades';
import { FINA_PERTO, Hipotese, procurarLugar, refinarLugar, serve } from './procurar-lugar';
import { ProvaDaPessoa } from './prova-da-pessoa';
import { ImagemDaCamera, VerMolde, compararComMolde, compararDePerto } from './semelhanca';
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
/** De quanto em quanto tempo cada câmera é conferida: virada para outro lado, sai do 3D em cerca de 2 s. */
const CONFERE_LUGAR_MS = 700;
/** Câmera fora do lugar: quanto tempo de cada quadro vai para procurá-la, sem travar a tela. */
const PROCURA_MS = 7;
/** Não achou: espera antes de procurar de novo. */
const DESCANSO_MS = 4_000;
/** Correção maior que isto pode ter casado com a ripa errada. */
const GIRO_A_CONFERIR_RAD = 0.01;
/** Quem está onde estava passa com um pouco menos do que um lugar recém-achado. */
const FINA_FOLGA = 0.04;
const CORPOS_VALEM_MS = 1_500;
/** Do nariz do corpo ao centro da cabeça na lista, em parte da imagem. */
const MESMA_CABECA = 0.15;
const SEPARADOS_M = 1.5;
/** Conferência mais velha que isto (aba escondida) não prova nada. */
const LUGAR_VALE_MS = 3_000;
const ROUPA_MS = 400;
/** De quanto em quanto se guarda o que o local ensinou. */
const LEMBRA_MS = 60_000;
/** A imagem some e volta aos poucos, em partes por segundo. Some mais depressa: errada, ela estraga a cena. */
const SOME_POR_S = 4;
const VOLTA_POR_S = 1.6;
/** Conferências seguidas sem prova antes de procurar a câmera em outro lugar. */
const SEM_PROVA = 3;
/** No lugar há este tempo, procura um encaixe melhor por perto. Enquanto melhorar, procura de novo. */
const REFINA_DEPOIS_MS = 4_000;
const GANHO_AO_REFINAR = 0.02;
const PERTO_DO_MOVEL_M = 0.4;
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
  if (ligada[i] < 0.01 || z < 0.08 || vira < 0.03) return vec4(0.0);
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
  return vec4(viva * texture2D(l, c).rgb * 3.0, peso * ligada[i]);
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
  private portas: { malha: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; dobradica: [number, number]; abre: number; corre?: [number, number]; nome: string; leitura: AberturaDaPorta }[] = [];
  private readonly firmeza = new Firmeza();
  private desenrolador: Desenrolador | null = null;
  private sombraDaCadeira = [0, 0, 0];
  /** Último lugar de cada câmera confirmado por uma imagem, e quanto da imagem dela aparece no 3D. */
  private readonly provadas: (CameraCalibrada | null)[] = IDS.map(() => null);
  private readonly semProva = IDS.map(() => 0);
  private readonly lidasNaImagem: (THREE.Texture | null)[] = IDS.map(() => null);
  /** Quando refinar cada câmera. Infinity = já está no melhor encaixe. */
  private readonly refinarEm = IDS.map(() => Infinity);
  private readonly refinando = IDS.map(() => false);
  private forca = IDS.map(() => 0);
  private rostosNovos: { id: number; p: PessoaNaCena }[] = [];
  private desenhadoEm = 0;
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
  private readonly lugares = IDS.map(() => new LugarDaCamera());
  private readonly conferidoEm = IDS.map((_, i) => (i * CONFERE_LUGAR_MS) / IDS.length - CONFERE_LUGAR_MS);
  private readonly procuras = IDS.map(() => null as Generator<void, Hipotese, void> | null);
  private readonly candidatas = IDS.map(() => null as Hipotese | null);
  private readonly prova = new ProvaDaPessoa();
  /** A procura em curso já conta com a prova da pessoa. */
  private readonly comProva = [false, false];
  private readonly normais = IDS.map(() => new NormalDaCamera());
  /** A imagem deixou de combinar como combinava: não pinta até saber se a câmera saiu do lugar. */
  private readonly suspeitas = [false, false];
  private readonly procuraDepois = [0, 0];
  private vezDaPorta = 0;
  private vezDoLugar = 0;
  private corposVistos: { em: number; achados: PessoaNaCena[] } = { em: -Infinity, achados: [] };
  /** O que mudou no local desde que se aprendeu como ele é. */
  private mudancas = new Mudancas('');
  private versaoDoMolde = '';
  private readonly novas = new Novidades();
  /** De onde cada câmera aprendeu o normal: vista de outro lugar, não serve. */
  private readonly aprendeuDe: (CameraCalibrada | null)[] = [null, null];
  private lembradaEm = 0;
  /** Reaproveitados: a procura desenha o molde centenas de vezes. */
  private readonly telas = new Map<number, THREE.WebGLRenderTarget>();
  private readonly tintas = new Map<string, THREE.ShaderMaterial>();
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
    private readonly condominio: number | string | null = null,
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
    const { idx, cadeiraDe, pecas } = separarPortas(m);
    g.setIndex(idx);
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
      c.setDrawRange(cadeiraDe!, Infinity);
      g.setDrawRange(0, cadeiraDe!);
      const malha = new THREE.Mesh(c, this.guardar(mat.clone()));
      malha.material.uniforms = { ...mat.uniforms, comVivo: { value: 1 }, comMemoria: { value: 0 } }; // ela anda: não tem lugar fixo na folha
      malha.frustumCulled = false;
      const [x, z] = m.cadeira.centro;
      this.cadeira = { malha, casa: m.cadeira, x, z, giro: m.cadeira.giro };
      this.sombraDaCadeira = [x, z, m.cadeira.giro];
      this.mundo.add(malha);
    }
    for (const p of pecas) {
      const folha = this.guardar(new THREE.BufferGeometry());
      for (const [nome, v, n] of [['position', p.pos, 3], ['normal', p.nor, 3], ['uv', p.uv, 2], ['dono', p.dono, 4]] as const) folha.setAttribute(nome, new THREE.Float32BufferAttribute(v, n));
      const malha = new THREE.Mesh(folha, this.guardar(mat.clone()));
      malha.material.uniforms = { ...mat.uniforms, comVivo: { value: 1 }, comMemoria: { value: 0 } };
      malha.frustumCulled = malha.matrixAutoUpdate = false;
      this.portas.push({ malha, dobradica: p.porta.dobradica, abre: p.porta.abre, corre: p.porta.corre, nome: p.porta.nome, leitura: new AberturaDaPorta() });
      this.girarPorta(this.portas.length - 1, 0);
      this.mundo.add(malha);
    }
    if (m.tela) this.ligarMonitor(m.tela);
    this.temFoto = true;
    IDS.forEach((id, i) => {
      this.posicionar(i, this.cameras[id]);
      this.relevosDaCasa[i] = this.relevos[i];
    });
    this.lembrarDoLocal(m);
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

  /** Só pinta de onde uma imagem já provou que ela está: mexida, espera a conferência, senão pintaria torto. */
  private podePintar(i: number): boolean {
    const provada = this.provadas[i];
    return this.lugares[i].estado === 'no_lugar' && !this.suspeitas[i] && !!provada && !mudouDeLugar(provada, this.cameras[IDS[i]]);
  }

  /** Mudou de lugar desde a última prova? Pede a nota fina. Verdadeiro quando as provas falham seguidas. */
  private semProvaDoLugar(i: number, imagem: ImagemDaCamera): boolean {
    const c = this.cameras[IDS[i]];
    const provada = this.provadas[i];
    if (provada && !mudouDeLugar(provada, c)) return false;
    if (this.rastreio[i].mexeuEm !== null) return false; // ainda se mexendo
    if ((this.combina(imagem, c, undefined, compararDePerto) ?? 0) >= FINA_PERTO - FINA_FOLGA) {
      this.provadas[i] = c;
      this.semProva[i] = 0;
      this.refinarEm[i] = performance.now() + REFINA_DEPOIS_MS;
      return false;
    }
    return ++this.semProva[i] >= SEM_PROVA;
  }

  private noLugar(i: number, agora: number): boolean {
    const k = this.rastreio[i];
    return k.mexeuEm === null && k.perdidaEm === null && k.baseEm > -Infinity && agora >= k.conferirAte && !this.procurando[i] && this.podePintar(i);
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
    this.guardarDoLocal();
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
    const passou = Math.min(0.1, Math.max(0, agora - this.desenhadoEm) / 1000);
    this.desenhadoEm = agora;
    this.uniformes['ligada'].value = this.forca = this.forca.map((f, i) => (!e.noAr[IDS[i]] ? 0 : this.podePintar(i) ? Math.min(1, f + VOLTA_POR_S * passou) : Math.max(0, f - SOME_POR_S * passou)));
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
    // Uma câmera que procura por muito tempo não pode tomar a vez da outra.
    const daVez = IDS.map((_, k) => (this.vezDoLugar + 1 + k) % IDS.length).find((i) => this.procuras[i] || agora - this.conferidoEm[i] >= CONFERE_LUGAR_MS);
    IDS.forEach((id, i) => !e.noAr[id] && this.lugarNovo(i));
    if (daVez !== undefined) this.conferirLugar((this.vezDoLugar = daVez), e, agora); // uma por quadro: cada conferência lê da placa
    this.lerPessoas(e, agora);
    IDS.forEach((_, i) => this.seguirCamera(i, e, agora));
    this.lembrar(e, agora);
    if (agora - this.lembradaEm > LEMBRA_MS) {
      this.lembradaEm = agora;
      this.guardarDoLocal();
    }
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
    if (this.lugares[i].estado === 'fora') return; // seguir a partir do lugar errado só aumentaria o erro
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
    const alvo = this.telas.get(lado) ?? this.guardar(new THREE.WebGLRenderTarget(lado, lado));
    this.telas.set(lado, alvo);
    this.vista(olho, alvo, `varying vec2 vUv; uniform sampler2D foto; void main() { gl_FragColor = vec4(texture2D(foto, vUv, ${borra.toFixed(1)}).rgb, 1.0); }`, THREE.FrontSide, 0, comCadeira);
    const px = new Uint8Array(lado * lado * 4);
    this.render.readRenderTargetPixels(alvo, 0, 0, lado, lado, px);
    return px;
  }

  /** A imagem da câmera agora, com quem está na frente apagado. */
  private semGenteNaFrente(i: number, e: EstadoDoPalco): ImagemDaCamera | null {
    if (!this.amostraFina) return null;
    const { width: larg, height: alt } = this.amostraFina.canvas;
    this.amostraFina.drawImage(this.fontes[IDS[i]], 0, 0, larg, alt);
    const { data: px } = this.amostraFina.getImageData(0, 0, larg, alt);
    const apagar = (x: number, y: number) => (px[(y * larg + x) * 4 + 3] = 0);
    const l = e.corpos[IDS[i]];
    if (l?.corpos.length) {
      const [halo, L, A] = [emTorno(l), ...HALO];
      for (let y = 0; y < alt; y++) for (let x = 0; x < larg; x++) if (halo[Math.floor((y * A) / alt) * L + Math.floor((x * L) / larg)] > 20) apagar(x, y);
    } else
      // Só o rosto foi achado: tira a cabeça e o que está embaixo dela.
      for (const r of e.rostos[IDS[i]]) for (let y = Math.max(0, Math.floor((r.topo - 0.5 * r.alt) * alt)); y < alt; y++) for (let x = Math.max(0, Math.floor((r.esq - 0.6 * r.larg) * larg)); x < Math.min(larg, (r.esq + 1.6 * r.larg) * larg); x++) apagar(x, y);
    return { px, larg, alt };
  }

  private lugarNovo(i: number): void {
    this.lugares[i].recomecar();
    this.refinando[i] = false;
    this.refinarEm[i] = Infinity;
    this.provadas[i] = null;
    this.semProva[i] = 0;
    this.procuras[i] = this.candidatas[i] = null;
    this.suspeitas[i] = false;
    this.procuraDepois[i] = 0;
    this.normais[i].aprender(null);
  }

  /** A câmera ainda vê o que o 3D acha que ela vê? Fora do lugar, procura para onde ela foi virada. */
  private conferirLugar(i: number, e: EstadoDoPalco, agora: number): void {
    const [id, lugar] = [IDS[i], this.lugares[i]];
    this.conferidoEm[i] = agora;
    if (!this.molde || !e.noAr[id]) return;
    if (this.procuras[i] && !this.comProva[i] && this.prova.de(id, performance.now())) this.procuras[i] = null; // agora há prova: recomeça, bem mais curta
    if (this.procuras[i]) return this.procurar(i, agora);
    const imagem = this.semGenteNaFrente(i, e);
    if (!imagem) return;
    const candidata = this.candidatas[i];
    let nota = this.combina(imagem, this.cameras[id]);
    if (nota === null) return;
    // Para passar a valer, a nota rápida não basta: um lugar errado já tirou 0,54.
    if (lugar.estado !== 'no_lugar' && nota >= CASA && (this.combina(imagem, this.cameras[id], undefined, compararDePerto) ?? 0) < FINA_PERTO - FINA_FOLGA) nota = 0;
    if (candidata) {
      this.candidatas[i] = null;
      const fina = (c: CameraCalibrada, portas?: number[]) => this.combina(imagem, c, portas, compararDePerto) ?? -1;
      const nova = fina(candidata.camera, candidata.portas);
      if (this.refinando[i]) {
        this.refinando[i] = false;
        const melhorou = nova >= fina(this.cameras[id]) + GANHO_AO_REFINAR;
        this.refinarEm[i] = melhorou ? agora + REFINA_DEPOIS_MS : Infinity;
        if (melhorou) {
          this.recolocar(i, candidata.camera);
          this.provadas[i] = candidata.camera;
          this.normais[i].aprender(this.combina(imagem, candidata.camera));
        }
        return;
      }
      if (nova >= candidata.exige && nova >= fina(this.cameras[id]) + (lugar.estado === 'no_lugar' ? GANHO_DO_LUGAR : 0)) return this.mudarPara(i, candidata, this.combina(imagem, candidata.camera, candidata.portas));
    }
    if (lugar.estado === 'fora') {
      if (lugar.ler(nota) === 'no_lugar') this.normais[i].aprender(nota);
      else if (nota < CASA && agora >= this.procuraDepois[i]) this.comecarProcura(i, imagem);
      return;
    }
    if (this.suspeitas[i]) {
      // Procurou e não há lugar melhor: foi a luz ou alguma coisa do local que mudou.
      this.suspeitas[i] = false;
      this.normais[i].aprender(nota);
    }
    const depois = lugar.ler(nota);
    if (depois === 'fora') return this.acompanha.esquecer(this.quem.soPor(id, performance.now())); // enquanto ela virava, foram postos no lugar errado
    if (depois !== 'no_lugar') return;
    const semProva = this.semProvaDoLugar(i, imagem) && agora >= this.procuraDepois[i];
    if (this.normais[i].caiu(nota) || semProva) {
      this.semProva[i] = 0;
      this.refinando[i] = false;
      this.suspeitas[i] = true;
      this.comecarProcura(i, imagem);
    } else if (performance.now() >= this.refinarEm[i] && this.rastreio[i].mexeuEm === null) this.refinar(i, imagem);
    else this.conferirPorta(i, imagem);
  }

  private refinar(i: number, imagem: ImagemDaCamera): void {
    this.refinarEm[i] = Infinity;
    this.refinando[i] = true;
    this.comProva[i] = true;
    const notaDe = (c: CameraCalibrada, portas: number[]) => this.combina(imagem, c, portas) ?? -1;
    const finaDe = (c: CameraCalibrada, portas: number[]) => this.combina(imagem, c, portas, compararDePerto) ?? -1;
    this.procuras[i] = refinarLugar(notaDe, finaDe, this.cameras[IDS[i]], this.portas.map((p) => p.leitura.aberta), this.cena.sala, this.prova.de(IDS[i], performance.now()));
  }

  private comecarProcura(i: number, imagem: ImagemDaCamera): void {
    const prova = this.prova.de(IDS[i], performance.now());
    this.comProva[i] = !!prova;
    const notaDe = (c: CameraCalibrada, portas: number[]) => this.combina(imagem, c, portas) ?? -1;
    const finaDe = (c: CameraCalibrada, portas: number[]) => this.combina(imagem, c, portas, compararDePerto) ?? -1;
    this.procuras[i] = procurarLugar(notaDe, finaDe, this.cameras[IDS[i]], this.cena.cameras[IDS[i]], this.portas.map((p) => p.leitura.aberta), this.cena.sala, prova);
  }

  private mudarPara(i: number, h: Hipotese, nota: number | null): void {
    this.acompanha.esquecer(this.quem.soPor(IDS[i], performance.now()));
    this.novas.camera(IDS[i] === 'facial' ? 'Terminal facial' : 'Webcam', Date.now());
    h.portas.forEach((aberta, k) => {
      this.novas.porta(this.portas[k].nome, this.portas[k].leitura.aberta, aberta, Date.now());
      this.portas[k].leitura.aberta = aberta;
      this.girarPorta(k, aberta);
    });
    this.recolocar(i, h.camera);
    this.prova.esquecer(IDS[i]);
    this.lugares[i].achado();
    this.refinando[i] = false;
    this.refinarEm[i] = performance.now() + REFINA_DEPOIS_MS;
    this.provadas[i] = h.camera;
    this.semProva[i] = 0;
    this.normais[i].aprender(nota);
    this.suspeitas[i] = false;
  }

  /** Quanto a imagem combina com o molde visto dali, com as portas assim (sem dizer: como estão). */
  private combina(imagem: ImagemDaCamera, c: CameraCalibrada, portas?: number[], comparar: (i: ImagemDaCamera, c: CameraCalibrada, ver: VerMolde) => number | null = (im, onde, ver) => compararComMolde(im, onde, ver)?.nota ?? null): number | null {
    portas?.forEach((a, k) => this.girarPorta(k, a));
    const ver: VerMolde = (camera, lado) => this.moldeDaqui(this.olhoDaCamera(camera), lado, 1, this.cadeiraNoLugar);
    const nota = comparar(imagem, c, ver);
    if (portas) this.portas.forEach((p, k) => this.girarPorta(k, p.leitura.aberta));
    return nota;
  }

  /** Um pouco por quadro, para a tela não travar. O que achar ainda é conferido com imagens novas. */
  private procurar(i: number, agora: number): void {
    const fim = performance.now() + PROCURA_MS;
    while (performance.now() < fim) {
      const p = this.procuras[i]!.next();
      if (!p.done) continue;
      this.procuras[i] = null;
      if (this.refinando[i] || serve(p.value)) this.candidatas[i] = p.value;
      else this.procuraDepois[i] = agora + DESCANSO_MS;
      return;
    }
  }

  /** Alguém abriu ou fechou uma porta? Uma porta por vez, comparando a imagem com cada abertura. */
  private conferirPorta(i: number, imagem: ImagemDaCamera): void {
    if (!this.portas.length) return;
    const k = this.vezDaPorta++ % this.portas.length;
    const { leitura, nome } = this.portas[k];
    const antes = leitura.aberta;
    const com = (a: number) => this.portas.map((p, j) => (j === k ? a : p.leitura.aberta));
    const notas = [...new Set([leitura.aberta, ...ABERTURAS])].map((aberta) => ({ aberta, nota: this.combina(imagem, this.cameras[IDS[i]], com(aberta)) ?? -1 }));
    const nova = leitura.ler(notas);
    if (nova === null) return;
    this.novas.porta(nome, antes, nova, Date.now());
    this.girarPorta(k, nova);
    IDS.forEach((id, j) => this.posicionar(j, this.cameras[id]));
  }

  /** Põe a câmera em um lugar que não veio de seguir a imagem: o que ela gravou no caminho está no lugar errado. */
  private recolocar(i: number, c: CameraCalibrada): void {
    this.cameras[IDS[i]] = c;
    IDS.forEach((id, j) => this.posicionar(j, this.cameras[id])); // as portas podem ter mudado junto
    Object.assign(this.rastreio[i], { baseEm: -Infinity, mexeuEm: null, perdidaEm: null });
    this.procurando[i] = false;
    this.alinhadores[i] = new Alinhador();
    if (this.memoria) this.esquecerVisto(this.memoria);
  }

  /** Volta a como o local estava da última vez. O lugar das câmeras ainda vai ser conferido antes de valer. */
  private lembrarDoLocal(m: Malha): void {
    this.versaoDoMolde = versaoDaMalha(m);
    const l = lerMemoria(this.condominio, this.versaoDoMolde, this.portas.length);
    this.mudancas = new Mudancas(this.versaoDoMolde, l?.mudancas);
    if (!l) return;
    l.portas.forEach((aberta, k) => this.girarPorta(k, (this.portas[k].leitura.aberta = aberta)));
    IDS.forEach((id, i) => {
      const onde = l.cameras[id];
      if (onde) this.aprendeuDe[i] = this.cameras[id] = { ...this.cameras[id], ...onde };
      this.posicionar(i, this.cameras[id]);
    });
  }

  private guardarDoLocal(): void {
    if (!this.temFoto) return;
    const antes = lerMemoria(this.condominio, this.versaoDoMolde, this.portas.length)?.cameras;
    const cameras: MemoriaDoLocal['cameras'] = { ...antes };
    IDS.forEach((id, i) => {
      const { posicao, giro, inclinacao, rolagem } = this.cameras[id];
      if (this.lugares[i].estado === 'no_lugar') cameras[id] = { posicao, giro, inclinacao, rolagem };
    });
    guardarMemoria(this.condominio, { v: 1, molde: this.versaoDoMolde, cameras, portas: this.portas.map((p) => p.leitura.aberta), mudancas: this.mudancas.exportar() });
  }

  /** O que mudou no local, do mais novo ao mais velho. */
  novidades(): Novidade[] {
    return this.novas.lista;
  }

  /** O porteiro viu: como está agora passa a ser o normal. */
  viuNovidade(id: number): void {
    const m = this.novas.viu(id);
    if (m) this.mudancas.tratar(m);
  }

  private verMudancas(i: number, vista: Uint8Array, molde: Uint8Array): void {
    if (this.suspeitas[i] || this.rastreio[i].mexeuEm !== null) return;
    const [id, c, de] = [IDS[i], this.cameras[IDS[i]], this.aprendeuDe[i]];
    if (!de || mudouDeLugar(de, c)) {
      this.mudancas.recomecar(id);
      this.aprendeuDe[i] = c;
    }
    this.novas.coisas(id, this.mudancas.ler(id, vista, molde, Date.now()), (m) => this.lugarEmPalavras(i, m));
  }

  /** O que há no molde onde a mudança foi vista: o móvel, o chão ou a parede. */
  private lugarEmPalavras(i: number, { centro }: Mudanca): string {
    const c = this.cameras[IDS[i]];
    const { frente, direita, cima } = baseDaCamera(c);
    const [u, v] = [(centro.x - 0.5) * 2 * MEIO_CAMPO, (centro.y - 0.5) * 2 * MEIO_CAMPO];
    this.mira.set(new THREE.Vector3(...c.posicao), new THREE.Vector3(...frente.map((f, k) => f + u * direita[k] + v * cima[k])).normalize());
    [this.mira.near, this.mira.far] = [0.08, 40];
    const p = this.molde && this.mira.intersectObject(this.molde, false)[0]?.point.toArray();
    if (!p) return `na imagem de ${IDS[i] === 'facial' ? 'terminal facial' : 'webcam'}`;
    const longe = (m: Cena['caixas'][number]) => Math.hypot(...p.map((x, k) => Math.max(m.min[k] - x, 0, x - m.max[k])));
    const movel = [...this.cena.caixas].sort((a, b) => longe(a) - longe(b))[0];
    if (movel && longe(movel) < PERTO_DO_MOVEL_M) return `perto de: ${movel.nome.toLowerCase()}`;
    return p[1] < 0.1 ? 'no chão' : p[1] > this.cena.sala.max[1] - 0.1 ? 'no teto' : 'na parede';
  }

  /** Portas e portões do local, e se estão abertos. */
  portasAgora(): { nome: string; aberta: boolean }[] {
    return this.portas.map((p) => ({ nome: p.nome, aberta: p.leitura.aberta > 0.1 }));
  }

  /** Dois corpos, um em cada câmera: o 3D os vê no mesmo lugar? Os pontos são o centro da cabeça em cada imagem. */
  mesmoCorpo(naFacial: { x: number; y: number }, naWebcam: { x: number; y: number }): 'juntos' | 'separados' | null {
    const { em, achados } = this.corposVistos;
    if (performance.now() - em > CORPOS_VALEM_MS) return null;
    const todos = achados.flatMap((p) => (p.outra ? [p, p.outra] : [p]));
    const quem = (de: IdCamera, { x, y }: { x: number; y: number }) => {
      const longe = (p: PessoaNaCena) => Math.hypot(p.corpo.pontos[0].x - x, p.corpo.pontos[0].y - y);
      const p = todos.filter((q) => q.de === de).sort((a, b) => longe(a) - longe(b))[0];
      return p && longe(p) < MESMA_CABECA ? p : null;
    };
    const [a, b] = [quem('facial', naFacial), quem('webcam', naWebcam)];
    if (!a || !b) return null;
    if (a.outra === b || b.outra === a) return 'juntos';
    return Math.hypot(a.p[0] - b.p[0], a.p[2] - b.p[2]) > SEPARADOS_M ? 'separados' : null;
  }

  /** O lugar de cada câmera agora, e se dá para acreditar nele. */
  ondeEstao(agora: number): Record<IdCamera, { estado: EstadoDoLugar; camera: CameraCalibrada }> {
    const de = (i: number) => ({ estado: agora - this.conferidoEm[i] < LUGAR_VALE_MS ? this.lugares[i].estado : ('conferindo' as const), camera: this.cameras[IDS[i]] });
    return { facial: de(0), webcam: de(1) };
  }

  /** Alguém esbarrou na câmera? Procura o giro que faz a imagem dela voltar a casar com o molde. */
  private alinhar(i: number, e: EstadoDoPalco, agora: number): void {
    const [id, molde] = [IDS[i], this.relevos[i]];
    if (!e.noAr[id] || !molde || this.rastreio[i].mexeuEm !== null || this.lugares[i].estado === 'fora' || this.suspeitas[i]) return;
    const imagem = this.semGenteNaFrente(i, e);
    if (!imagem) return;
    const { px, larg: W, alt: H } = imagem;
    const ampla = this.procurando[i] || this.conferencias++ % (AMPLA_A_CADA * IDS.length) < IDS.length;
    const m = medirDesvio(molde, MEIO_CAMPO, relevo(px, W, H), this.cameras[id], ampla);
    this.procurando[i] = ampla && !!m && m.antes < NOTA_BOA && m.nota >= NOTA_BOA;
    const casa = this.cena.cameras[id];
    // Fora do lugar da calibração, confere de vez em quando se ele não explica melhor: a sobra de um tranco some aqui.
    if (ampla && Math.hypot(...casa.posicao.map((v, k) => v - this.cameras[id].posicao[k])) > LONGE_DE_CASA_M) {
      const daCasa = this.relevosDaCasa[i] && medirDesvio(this.relevosDaCasa[i]!, MEIO_CAMPO, relevo(px, W, H), casa);
      if (daCasa && casaExplicaMelhor(m?.nota ?? -1, daCasa.nota)) return this.recolocar(i, girar(casa, daCasa.desvio));
    }
    const giro = this.alinhadores[i].conferir(m);
    if (!giro) return;
    const girada = girar(this.cameras[id], giro);
    // Ripas e grades se repetem: só gira se a conferência do lugar também achar melhor.
    if (Math.hypot(...giro) > GIRO_A_CONFERIR_RAD && (this.combina(imagem, girada) ?? -1) < (this.combina(imagem, this.cameras[id]) ?? -1)) return;
    this.cameras[id] = girada;
    this.posicionar(i, this.cameras[id]);
    this.rastreio[i].baseEm = -Infinity; // a próxima imagem vira a base, já no lugar certo
    this.rastreio[i].conferirAte = Math.max(this.rastreio[i].conferirAte, agora + 1_000);
  }

  private vista(olho: THREE.Camera, alvo: THREE.WebGLRenderTarget, fragmentShader: string, side: THREE.Side, vazio: number, comCadeira: boolean): void {
    const mat = this.tintas.get(fragmentShader) ?? this.guardar(new THREE.ShaderMaterial({ vertexShader: VERTICE_VISTA, fragmentShader, side, uniforms: { foto: this.molde!.material.uniforms['foto'] } }));
    this.tintas.set(fragmentShader, mat);
    const cena = new THREE.Scene();
    for (const de of [this.molde!, ...this.portas.map((p) => p.malha), comCadeira ? this.cadeira?.malha : null]) {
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
  }

  /** Compara cada câmera com o molde e deixa as duas e o molde na mesma luz. */
  private casarLuz(e: EstadoDoPalco): void {
    if (!this.amostra || !this.temFoto) return;
    const { width: W, height: H } = this.amostra.canvas;
    const votos = { la: 0, fora: 0 };
    IDS.forEach((id, i) => {
      const sem = this.semCadeira[i];
      const molde = this.cadeiraNoLugar ? this.moldeVisto[i] : sem;
      if (!e.noAr[id] || !molde || this.lugares[i].estado !== 'no_lugar') {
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
      this.verMudancas(i, vista, molde);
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
      // Câmera sem o lugar conferido não põe gente na cena: poria no lugar errado, e a pessoa apareceria duas vezes.
      const vale = (id: IdCamera) => this.podePintar(IDS.indexOf(id));
      const achados = corposNaCena({ facial: vale('facial') ? e.corpos.facial : null, webcam: vale('webcam') ? e.corpos.webcam : null }, cena, undefined, { por: this.firmeza, agora: performance.now() });
      this.provar(achados, montar, e, performance.now());
      this.corposVistos = { em: performance.now(), achados };
      const ids = this.acompanha.ler(achados.map((p) => (p.outra ? juntarEsqueletos(montar(p), montar(p.outra)) : montar(p))), agora);
      this.rostosNovos = achados.map((p, i) => ({ id: ids[i], p }));
      achados.forEach((p, i) => [p, p.outra].forEach((o) => o && this.quem.viu(ids[i], o.de, o.corpo.caixa, performance.now())));
      // Rosto sem corpo (a pessoa colada na câmera): pose padrão embaixo da cabeça.
      const soRosto = (id: IdCamera) => (!vale(id) || e.corpos[id]?.corpos.length ? [] : e.rostos[id]);
      const rostos = pessoasNaCena({ facial: soRosto('facial'), webcam: soRosto('webcam') }, cena);
      const novos = rostos.filter((r) => !this.acompanha.pessoas.some((p) => p.vistaEm === agora && perto(p.esqueleto, r)));
      this.acompanha.ler(novos.map((r) => emPe(r)), agora).forEach((pessoa, i) => {
        for (const id of IDS) {
          const caixa = rostoEm(novos[i], soRosto(id), this.cameras[id]);
          if (caixa) this.quem.viu(pessoa, id, caixa, performance.now());
        }
      });
    }
    this.acompanha.andar(agora, (p) => this.semVisao(p, { facial: e.noAr.facial && this.lugares[0].estado === 'no_lugar', webcam: e.noAr.webcam && this.lugares[1].estado === 'no_lugar' }));
    this.puxarCadeira();
    const vivos = new Set(this.acompanha.pessoas.map((p) => p.id));
    const rostos = this.rostosNovos;
    this.rostosNovos = [];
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
    this.desenrolador ??= this.guardar(new Desenrolador(this.render));
    for (const { id, p } of rostos)
      this.pessoas.get(id)?.rosto.ler([p, p.outra].flatMap((o) => (o ? [{ p: o, c: this.cameras[o.de], video: this.imagemLida(e, o.de) }] : [])), this.desenrolador, agora);
  }

  /** Uma pessoa só à vista das duas câmeras: a que tem lugar diz onde ela está, para a outra se achar. */
  private provar(achados: PessoaNaCena[], montar: (p: PessoaNaCena) => Esqueleto, e: EstadoDoPalco, agora: number): void {
    if (achados.length !== 1) return;
    const outra = IDS.find((id) => id !== achados[0].de)!;
    const [la, aqui] = [e.corpos[achados[0].de], e.corpos[outra]];
    if (this.lugares[IDS.indexOf(outra)].estado !== 'fora' || la?.corpos.length !== 1 || aqui?.corpos.length !== 1 || !this.prova.quer(outra, agora)) return;
    this.prova.viu(outra, montar(achados[0]).juntas, aqui.corpos[0], agora);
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

  private girarPorta(k: number, aberta: number): void {
    const p = this.portas[k];
    const [x, z] = p.dobradica;
    const abre = p.corre ? new THREE.Matrix4().makeTranslation(p.corre[0] * aberta, 0, p.corre[1] * aberta) : new THREE.Matrix4().makeRotationY(p.abre * aberta);
    p.malha.matrix.makeTranslation(x, 0, z).multiply(abre).multiply(new THREE.Matrix4().makeTranslation(-x, 0, -z));
    p.malha.matrixWorldNeedsUpdate = true;
  }

  /** Quem senta perto da mesa está na cadeira: ela vai junto, virada para o mesmo lado. */
  private puxarCadeira(): void {
    const c = this.cadeira;
    if (!c) return;
    for (const p of this.acompanha.pessoas) {
      const a = assento(p.esqueleto);
      if (!a || this.cena.caixas.some((m) => m.max[1] < 0.9 && !/cadeira/i.test(m.nome) && a.x > m.min[0] && a.x < m.max[0] && a.z > m.min[2] && a.z < m.max[2]) || Math.hypot(a.x - c.x, a.z - c.z) > 0.9) continue;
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
  /** A imagem em que os traços do rosto foram achados. A do vídeo já andou: com a pessoa em movimento, sairia borrada e fora do lugar. */
  private imagemLida(e: EstadoDoPalco, de: IdCamera): THREE.Texture {
    const i = IDS.indexOf(de);
    const quadro = e.corpos[de]?.quadro;
    if (!quadro) return this.videos[i];
    if (!this.lidasNaImagem[i]) {
      const nova = this.guardar(new THREE.CanvasTexture(quadro));
      nova.generateMipmaps = false;
      nova.minFilter = THREE.LinearFilter;
      this.lidasNaImagem[i] = nova;
    }
    const t = this.lidasNaImagem[i]!;
    this.enviar(t, quadro);
    return t;
  }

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
  const ombros = (j[JUNTA.ombro][1] + j[JUNTA.ombro + 1][1]) / 2;
  if (y > 0.72 || y - joelho > 0.25 || ombros - y < 0.3) return null; // em pé ou deitado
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
