import { AfterViewInit, Component, ElementRef, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { ehSindicoDoToken } from '../auth/papel';
import { API_BASE } from '../shared/api.config';
import { RealtimeService } from '../shared/realtime.service';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from '../shared/rosto-guia/detector-rosto';
import { LIMITES_GUIA, RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Cena, IdCamera, Ponto } from './cena';
import { LeituraCorpos, corposNaCena } from './corpo';
import { DETECTOR_CORPO, DetectorCorpo } from './detector-corpo';
import { EstadoCamera, ROTULO_ESTADO } from './fonte-camera';
import { emPe, montarEsqueleto } from './esqueleto';
import { FonteFacial } from './fonte-facial';
import { FonteWebcam, lerWebcamSalva, salvarWebcam } from './fonte-webcam';
import { AvisosMonitoramentoService } from './avisos/avisos.service';
import { CamerasAvisosComponent } from './avisos/cameras-avisos.component';
import { relogioVigia } from './avisos/relogio-vigia';
import { VigiaService } from './avisos/vigia.service';
import { CameraDaPessoa, CameraPainelComponent } from './camera-painel.component';
import { MelhorCamera, PessoaNoLocal, agoraNoLocal, cadaUm, pessoaNaCaixa, quantasPessoas } from './agora-no-local';
import { Identidades, ReconhecidoPeloFacial, RespostaIdentificar, textoDaIdentidade } from './identidades';
import { AcessoLiberado, DeOndeVeio, textoDoAcesso } from './de-onde-veio';
import { Contexto, MesmaPessoa } from './mesma-pessoa';
import { Situacao3d, Vista, baixarMolde, lerVista, salvarVista } from './molde-do-local';
import { OlhoRapido } from './olho-rapido';
import { Rastro, Rastros } from './rastros';
import { FonteDeQuadro, medidasDaFonte, nitidezDoRecorte, notaDoRosto, recortarRosto, serveParaNome } from './recorte-rosto';
import { lerRoupa, lerRoupaDeLonge } from './roupa';
import { Momento, RostoPainelComponent } from './rosto-painel.component';
import { Desenho, chaoDaCamera } from './planta/desenho';
import { CameraIpNaTela, FotosIp } from './planta/fotos-ip';
import { CameraParaMontar, Montar3dComponent } from './planta/montar-3d.component';
import { LARG_MOV, Movimento as MovimentoNaImagem, guardarSemGente, pesNoChao } from './planta/movimento';
import { Plantas } from './planta/plantas';
import { VisaoPlantaComponent } from './planta/visao-planta.component';
import { Presenca, textoDaMudanca } from './presenca';
import { Visao3dComponent } from './visao-3d.component';

const INTERVALO_ANALISE_MS = 300;
const INTERVALO_CORPO_MS = 120;
/** O corpo é lido a cada imagem que chega. Sem imagem avisada por este tempo (aba escondida), lê pelo relógio. */
const SEM_AVISO_MS = 400;
const MAX_MOVIMENTOS = 200;
/** O melhor rosto de quem saiu some da memória da tela depois disto. */
const GUARDA_ROSTO_MS = 60_000;
const ROUPA_MS = 400;
const ALTURA_PESSOA_M = 1.62;
const NOME_CAMERA: Record<IdCamera, string> = { facial: 'Terminal facial', webcam: 'Webcam' };

interface Movimento {
  id: number;
  quando: Date;
  camera: string;
  texto: string;
}

/**
 * Monitoramento: as câmeras do condomínio lado a lado, com contagem de pessoas em frente a cada uma.
 *
 * A análise roda no navegador: segue cada pessoa (de costas também). O nome vem do facial ou, se o condomínio ligou, de
 * uma busca na nuvem com o recorte do rosto. Só o aviso ao porteiro guarda imagem (uma foto, 30 dias); o movimento vive só
 * enquanto a tela está aberta.
 */
/** O terminal desta tela, para ligar o acesso a quem ele vê. */
const TERMINAL = 0;

@Component({
  selector: 'app-monitoramento-page',
  standalone: true,
  imports: [DatePipe, Visao3dComponent, VisaoPlantaComponent, Montar3dComponent, RostoPainelComponent, CameraPainelComponent, CamerasAvisosComponent],
  templateUrl: './monitoramento-page.component.html',
  styles: `.fora-da-vista { position: fixed; top: 0; left: -200vw; width: 100vw; }`,
})
export class MonitoramentoPageComponent implements AfterViewInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(RealtimeService);
  private readonly carregarDetector = inject(DETECTOR_ROSTO);
  private readonly carregarCorpo = inject(DETECTOR_CORPO);
  private readonly vigia = inject(VigiaService);

  private readonly telaFacial = viewChild.required<ElementRef<HTMLCanvasElement>>('telaFacial');
  private readonly telaWebcam = viewChild.required<ElementRef<HTMLVideoElement>>('telaWebcam');

  readonly facial = new FonteFacial((sinal) => this.fotoDaNuvem(sinal));
  readonly webcam = new FonteWebcam();
  readonly rotulo = ROTULO_ESTADO;

  readonly rostos = signal<Record<IdCamera, RostoNoQuadro[]>>({ facial: [], webcam: [] });
  /** null = sem detector de corpo ou câmera fora do ar. */
  readonly corpos = signal<Record<IdCamera, LeituraCorpos | null>>({ facial: null, webcam: null });
  /** Quem está de costas só aparece no corpo; quem está colado na câmera, às vezes só no rosto. */
  readonly contagem = computed(() => ({
    facial: Math.max(this.rostos().facial.length, this.corpos().facial?.corpos.length ?? 0),
    webcam: Math.max(this.rostos().webcam.length, this.corpos().webcam?.corpos.length ?? 0),
  }), { equal: (a, b) => a.facial === b.facial && a.webcam === b.webcam });
  readonly movimentos = signal<Movimento[]>([]);
  readonly analise = signal<'carregando' | 'ligada' | 'indisponivel'>('carregando');
  private readonly avisos = inject(AvisosMonitoramentoService);
  readonly fotosIp = new FotosIp();
  readonly aoVivo = computed(() => [this.facial.estado(), this.webcam.estado(), ...this.fotosIp.cameras().map((c) => c.estado)].filter((e) => e === 'ao_vivo').length);
  readonly totalCameras = computed(() => 2 + this.fotosIp.cameras().length);

  readonly noAr = computed(() => ({ facial: this.facial.estado() === 'ao_vivo', webcam: this.webcam.estado() === 'ao_vivo' }));
  /** Módulo Monitoramento 3D deste condomínio. null = ainda não se sabe ou não deu para saber: a tela segue com as câmeras. */
  readonly situacao3d = signal<Situacao3d | null>(null);
  private readonly escolha = signal<Vista>(lerVista());
  /** Sem o módulo só existem as câmeras, mesmo com o 3D lembrado neste computador. */
  readonly vista = computed<Vista>(() => (this.situacao3d()?.contratado ? this.escolha() : 'cameras'));
  readonly condominio = computed(() => this.auth.porteiroInfo()?.id_condominio ?? null);
  readonly cena = signal<Cena | null>(null);
  readonly falhou3d = signal(false);
  /** O 3D feito aqui no console, da planta. */
  readonly desenho = computed<Desenho | null>(() => {
    const d = this.situacao3d()?.desenho;
    return d && (d.areas.length || Object.keys(d.encaixes).length) ? d : null;
  });
  private readonly preferePlanta = signal(false);
  /** Com os dois montados, abre o molde detalhado e a planta fica a um clique. */
  readonly modelo = computed<'molde' | 'planta' | null>(() => {
    const [molde, planta] = [!!this.situacao3d()?.cena, !!this.desenho()];
    return planta && (!molde || this.preferePlanta()) ? 'planta' : molde ? 'molde' : null;
  });
  readonly souSindico = ehSindicoDoToken(this.auth.token);
  readonly montando = signal(false);
  readonly plantas = new Plantas(this.http, () => this.rota3d);
  /** Pelo nome, não pela classe: assim o 3D continua carregando só quando alguém o abre. */
  private readonly visaoPlanta = viewChild<VisaoPlantaComponent>('visaoPlanta');
  private readonly visaoMolde = viewChild<Visao3dComponent>('visaoMolde');
  /** O boneco clicado no 3D e a câmera aberta dele. */
  readonly bonecoAberto = signal<{ id: number; camera?: string; titulo: string } | null>(null);
  private readonly roupaLida = { facial: -Infinity, webcam: -Infinity };
  private readonly telaRoupa = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
  private readonly movimentoIp = new Map<number, { leitor: MovimentoNaImagem; limpa: HTMLCanvasElement }>();
  private readonly telaMovimento = document.createElement('canvas');
  readonly camerasParaMontar = computed<CameraParaMontar[]>(() => [
    { id: 'facial', nome: NOME_CAMERA.facial },
    { id: 'webcam', nome: NOME_CAMERA.webcam },
    ...this.fotosIp.cameras().map((c) => ({ id: String(c.id), nome: c.nome })),
  ]);
  readonly nomesDeArea = computed(() => (this.avisos.cadastro()?.areas ?? []).map((a) => a.nome));
  private baixando = false;
  private liberarMolde: (() => void) | null = null;

  /** Quem está nas câmeras agora, uma linha por pessoa. */
  readonly noLocal = signal<PessoaNoLocal[]>([]);
  /** A nuvem diz o nome? null = ainda não se sabe. */
  readonly nomesLigados = signal<boolean | null>(null);
  /** Os rastros da pessoa em destaque (ela pode trocar de câmera). */
  private readonly escolhida = signal<number[] | null>(null);
  readonly destaque = signal<{ titulo: string; camera: string; rastro: Rastro | null; fonte: FonteDeQuadro | null; momento: Momento | null } | null>(null);
  readonly relogio = signal(Date.now());

  private readonly rastros = new Rastros();
  private readonly identidades = new Identidades();
  private readonly mesmaPessoa = new MesmaPessoa();
  private readonly deOnde = new DeOndeVeio();
  /** O acesso de cada rastro. Passa para a outra câmera quando é a mesma pessoa com certeza. */
  private acessos = new Map<number, AcessoLiberado>();
  private melhorCamera = new MelhorCamera();
  private readonly momentos = new Map<number, Momento & { saiuEm: number | null }>();
  private pararDeOuvir: (() => void) | null = null;

  private readonly presenca: Record<IdCamera, Presenca> = { facial: new Presenca(), webcam: new Presenca() };
  /** Relógios que não dormem com a aba escondida: os avisos continuam. */
  private pararAnalise: (() => void) | null = null;
  private pararCorpos: (() => void) | null = null;
  private detectoresCorpo: DetectorCorpo[] = [];
  private destruida = false;
  private proximoId = 1;

  constructor() {
    effect(() => {
      const ip = (this.avisos.cadastro()?.cameras ?? []).filter((c) => c.tipo === 'ip').map(({ id, nome }) => ({ id, nome }));
      untracked(() => this.fotosIp.atualizar(ip));
    });
    effect(() => {
      const ids = this.vista() === '3d' ? (this.desenho()?.andares.flatMap((a) => a.planta?.id ?? []) ?? []) : [];
      if (ids.length) untracked(() => void this.plantas.buscar(ids));
    });
    // Terminal facial e webcam têm leitura do corpo: a pessoa aparece na planta também de perto, sem os pés à vista.
    effect(() => {
      const corpos = this.corpos();
      const d = this.desenho();
      if (d && this.visaoPlanta()) untracked(() => this.corposNaPlanta(corpos, d));
    });
    this.fotosIp.aoQuadro = (id, canvas) => this.movimentoNaPlanta(id, canvas);
  }

  ngAfterViewInit(): void {
    window.addEventListener('pagehide', this.aoSairDaPagina);
    this.vigia.abrirPagina();
    this.ligarFacial();
    const salva = lerWebcamSalva();
    if (salva !== null) void this.ligarWebcam(salva);
    void this.ligarAnalise();
    void this.ligarCorpos();
    void this.verSeTem3d();
    void this.verSeDizNomes();
    const paradas = [
      this.realtime.on('acesso:reconhecido', (e: ReconhecidoPeloFacial) => this.reconhecido(e)),
      // Com mais de um terminal, a tela não sabe se a porta que abriu é a que ela mostra.
      this.realtime.on('acesso:liberado', (e: AcessoLiberado) => e.unico && this.deOnde.liberado({ ...e, id_device: TERMINAL })),
    ];
    this.pararDeOuvir = () => paradas.forEach((p) => p?.());
  }

  /** Recarregar a página não destrói a tela; webcam largada aberta pode demorar minutos para abrir de novo. */
  private readonly aoSairDaPagina = () => this.webcam.parar();

  ngOnDestroy(): void {
    window.removeEventListener('pagehide', this.aoSairDaPagina);
    this.destruida = true;
    this.liberarMolde?.();
    this.fotosIp.parar();
    this.plantas.fechar();
    this.facial.aoQuadro = null;
    this.pararDeOuvir?.();
    this.momentos.clear();
    this.pararAnalise?.();
    this.pararCorpos?.();
    this.detectoresCorpo.forEach((d) => d.fechar());
    this.facial.parar();
    this.webcam.parar();
    this.vigia.fecharPagina();
  }

  ligarFacial(): void {
    this.facial.iniciar(this.telaFacial().nativeElement);
  }

  async ligarWebcam(id = ''): Promise<void> {
    if (await this.webcam.iniciar(this.telaWebcam().nativeElement, id)) salvarWebcam(this.webcam.escolhido());
  }

  desligarWebcam(): void {
    this.webcam.parar();
    salvarWebcam(null);
  }

  ampliar(quadro: HTMLElement): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void quadro.requestFullscreen?.().catch(() => undefined);
  }

  pontoOk(e: EstadoCamera): boolean {
    return e === 'ao_vivo';
  }

  pessoas(n: number): string {
    return n === 0 ? 'Ninguém em frente' : n === 1 ? '1 pessoa em frente' : `${n} pessoas em frente`;
  }

  /** "agora", "há 20 s", "há 3 min". */
  haQuanto(desde: number): string {
    const s = Math.max(0, Math.round((this.relogio() - desde) / 1000));
    return s < 5 ? 'agora' : s < 60 ? `há ${Math.floor(s / 5) * 5} s` : `há ${Math.floor(s / 60)} min`;
  }

  camerasDe(p: PessoaNoLocal): string {
    const nomes = (l: PessoaNoLocal[]) => l.flatMap((x) => x.rastros).map((r) => NOME_CAMERA[r.camera]).join(' e ');
    return p.talvez.length ? `${nomes([p])}, talvez também em ${nomes(p.talvez)}` : nomes([p]);
  }

  verRosto(p: PessoaNoLocal): void {
    this.melhorCamera = new MelhorCamera();
    this.escolhida.set(p.rastros.map((r) => r.id));
    this.atualizarDestaque();
  }

  /** Clicaram num boneco do 3D: abre a câmera que está vendo a pessoa. */
  verPessoa(id: number): void {
    this.bonecoAberto.set({ id, titulo: 'Pessoa' });
  }

  private donoDoBoneco: PessoaNoLocal | null = null;
  /** Lido a cada imagem pelo painel. A pessoa saiu: fica a última câmera que a viu. */
  readonly cameraDoBoneco = (): CameraDaPessoa | null => {
    const b = this.bonecoAberto();
    if (!b) return null;
    const onde = (this.visaoPlanta() ?? this.visaoMolde())?.quemVe(b.id, b.camera) ?? (b.camera ? { camera: b.camera, caixa: null } : null);
    if (!onde) return null;
    const { camera, caixa } = onde;
    this.donoDoBoneco = caixa ? pessoaNaCaixa(this.noLocal(), camera, caixa) : null;
    // Mudou de câmera sem prova de que é a mesma pessoa: o nome da outra câmera não vem junto.
    const nome = this.donoDoBoneco?.titulo ?? b.titulo;
    if (camera !== b.camera || nome !== b.titulo) this.bonecoAberto.set({ ...b, camera, titulo: nome });
    return { titulo: nome, camera: this.camerasParaMontar().find((c) => c.id === camera)?.nome ?? 'Câmera', fonte: this.imagemDe(camera), caixa, temRosto: !!this.donoDoBoneco };
  };

  verRostoDoBoneco(): void {
    const p = this.donoDoBoneco;
    this.bonecoAberto.set(null);
    if (p) this.verRosto(p);
  }

  fecharRosto(): void {
    this.escolhida.set(null);
    this.destaque.set(null);
  }

  readonly quantas = quantasPessoas;

  /** O que se sabe do lugar das câmeras. Com o 3D fechado ninguém confere, então posição não serve de prova. */
  private contexto(): Contexto {
    const c = this.situacao3d()?.cena;
    const dentro = (id: IdCamera) => !!c && c.cameras[id].posicao.every((v, i) => v >= c.sala.min[i] && v <= c.sala.max[i]);
    const mesmaSala = c?.cameras?.facial && c.cameras.webcam ? dentro('facial') && dentro('webcam') : null;
    return { noLugar: this.visaoMolde()?.noLugar() ?? {}, mesmaSala, no3d: (a, b) => this.visaoMolde()?.mesmoCorpo?.(a.cabeca, b.cabeca) ?? null };
  }

  private fonteDe(id: IdCamera): FonteDeQuadro {
    return id === 'facial' ? this.telaFacial().nativeElement : this.telaWebcam().nativeElement;
  }

  /** Depois de cada rodada de análise: refaz a lista, esquece quem saiu e acompanha a pessoa em destaque. */
  private atualizarLocal(): void {
    const agora = Date.now();
    this.relogio.set(agora);
    const rastros = this.rastros.lista.map((r) => ({ ...r }));
    this.mesmaPessoa.ler(rastros, this.identidades, this.contexto());
    this.noLocal.set(agoraNoLocal(rastros, this.identidades, this.mesmaPessoa.junta));
    this.lerAcessos(rastros);
    for (const [id, m] of this.momentos) if (m.saiuEm !== null && agora - m.saiuEm > GUARDA_ROSTO_MS) this.momentos.delete(id);
    this.atualizarDestaque();
  }

  private lerAcessos(rastros: Rastro[]): void {
    this.deOnde.ver(TERMINAL, rastros.filter((r) => r.camera === 'facial'));
    const novos = new Map<number, AcessoLiberado>();
    for (const p of cadaUm(this.noLocal())) {
      const dela = p.rastros.map((r) => (r.camera === 'facial' ? this.deOnde.de(r.id) : (this.acessos.get(r.id) ?? null))).filter((a) => !!a);
      if (new Set(dela.map((a) => a.pessoa?.chave ?? a.em)).size === 1) p.rastros.forEach((r) => novos.set(r.id, dela[0]));
    }
    this.acessos = novos;
  }

  /** De onde a pessoa veio, se um acesso foi ligado a ela. */
  acessoDe(p: PessoaNoLocal): string | null {
    const a = p.rastros.map((r) => this.acessos.get(r.id)).find((x) => !!x);
    return a ? textoDoAcesso(a) : null;
  }

  private atualizarDestaque(): void {
    const ids = this.escolhida();
    if (!ids) return;
    const todos = cadaUm(this.noLocal());
    const p = ids.map((id) => todos.find((x) => x.rastros.some((r) => r.id === id))).find((x) => !!x);
    if (p) {
      // Quem se separou dela leva o próprio rosto embora; quem já saiu das câmeras continua sendo ela.
      const deOutro = new Set(todos.filter((x) => x !== p).flatMap((x) => x.rastros.map((r) => r.id)));
      this.escolhida.set([...new Set([...ids, ...p.rastros.map((r) => r.id)])].filter((id) => !deOutro.has(id)));
    }
    const momento = (this.escolhida() ?? []).map((id) => this.momentos.get(id)).reduce<Momento | null>((a, b) => (b && (!a || b.nota > a.nota) ? b : a), null);
    if (!p) {
      const antes = this.destaque();
      if (antes && momento) this.destaque.set({ ...antes, rastro: null, fonte: null, momento });
      else this.fecharRosto();
      return;
    }
    const larguras = { facial: medidasDaFonte(this.fonteDe('facial')).w, webcam: medidasDaFonte(this.fonteDe('webcam')).w };
    const r = this.melhorCamera.escolher(p.rastros, larguras, Date.now());
    if (r) this.destaque.set({ titulo: p.titulo, camera: NOME_CAMERA[r.camera], rastro: r, fonte: this.fonteDe(r.camera), momento });
  }

  private seguir(id: IdCamera, achados: RostoNoQuadro[], fonte: FonteDeQuadro): void {
    const agora = Date.now();
    const { sairam } = this.rastros.ler(id, achados, this.corpos()[id]?.corpos ?? [], agora);
    this.despedir(sairam, agora);
    const { w } = medidasDaFonte(fonte);
    for (const r of this.rastros.lista) if (r.camera === id && r.rosto) this.olharRosto(r, r.rosto, fonte, w, agora);
  }

  private despedir(sairam: Rastro[], agora: number): void {
    for (const r of sairam) {
      this.identidades.esquecer(r.id);
      const m = this.momentos.get(r.id);
      if (m) m.saiuEm = agora;
    }
  }

  /** Guarda o melhor momento do rosto e, se ele servir, pergunta de quem é. */
  private olharRosto(r: Rastro, rosto: RostoNoQuadro, fonte: FonteDeQuadro, w: number, agora: number): void {
    const nota = notaDoRosto(rosto, w);
    const guarda = nota > (this.momentos.get(r.id)?.nota ?? 0) * 1.05;
    const pergunta = !!this.nomesLigados() && this.identidades.podeConsultar(r.id, nota, agora);
    if (!guarda && !pergunta) return;
    try {
      const imagem = recortarRosto(fonte, rosto);
      if (!imagem) return;
      const nitidez = nitidezDoRecorte(imagem);
      if (guarda && nitidez > 0) this.momentos.set(r.id, { imagem, quando: new Date(agora), nota, saiuEm: null });
      if (pergunta && serveParaNome(rosto, w, nitidez)) void this.perguntar(r, imagem, nota, agora);
    } catch {
      /* quadro ilegível: tenta no próximo */
    }
  }

  private get rotaIdentificar(): string | null {
    const id = this.auth.porteiroInfo()?.id_condominio;
    return id ? `${API_BASE}/condominios/${id}/monitoramento/identificar` : null;
  }

  private async verSeDizNomes(): Promise<void> {
    const rota = this.rotaIdentificar;
    const r = rota ? await firstValueFrom(this.http.get<{ ligado: boolean }>(rota)).catch(() => null) : null;
    if (!this.destruida) this.nomesLigados.set(r?.ligado === true);
  }

  private async perguntar(r: Rastro, imagem: HTMLCanvasElement, nota: number, agora: number): Promise<void> {
    const rota = this.rotaIdentificar;
    if (!rota) return;
    this.identidades.consultando(r.id, nota, agora);
    const resposta = await firstValueFrom(this.http.post<RespostaIdentificar>(rota, { foto: imagem.toDataURL('image/jpeg', 0.9) })).catch(() => null);
    if (this.destruida) return;
    const antes = textoDaIdentidade(this.identidades.de(r.id));
    this.identidades.respondeu(r.id, resposta);
    this.contarNome(r, antes);
  }

  private reconhecido(e: ReconhecidoPeloFacial): void {
    const nomes = new Map(this.rastros.lista.map((r) => [r.id, textoDaIdentidade(this.identidades.de(r.id))]));
    const r = this.identidades.peloFacial(e, this.rastros.lista);
    if (r) this.contarNome(r, nomes.get(r.id) ?? 'Pessoa');
  }

  private contarNome(r: Rastro, antes: string): void {
    const i = this.identidades.de(r.id);
    const agora = textoDaIdentidade(i);
    if (i?.pessoa && agora !== antes) this.registrar(NOME_CAMERA[r.camera], agora);
    this.atualizarLocal();
  }

  private registrar(camera: string, texto: string): void {
    const novo = { id: this.proximoId++, quando: new Date(), camera, texto };
    this.movimentos.update((l) => [novo, ...l].slice(0, MAX_MOVIMENTOS));
  }

  get rota3d(): string | null {
    const id = this.auth.porteiroInfo()?.id_condominio;
    return id ? `${API_BASE}/condominios/${id}/monitoramento/3d` : null;
  }

  private async verSeTem3d(): Promise<void> {
    const s = this.rota3d ? await firstValueFrom(this.http.get<Situacao3d>(this.rota3d)).catch(() => null) : null;
    if (this.destruida || !s) return;
    this.situacao3d.set(s);
    if (this.vista() === '3d') void this.carregarCena();
  }

  mostrar(v: Vista): void {
    this.escolha.set(v);
    salvarVista(v);
    if (v === '3d') void this.carregarCena();
  }

  /** Clicaram em uma câmera dentro do 3D: abre a imagem dela. */
  verCamera(id: string): void {
    this.mostrar('cameras');
    requestAnimationFrame(() => document.querySelector(`[data-camera="${id}"]`)?.scrollIntoView?.({ block: 'center' }));
  }

  trocarModelo(): void {
    this.preferePlanta.set(this.modelo() === 'molde');
    void this.carregarCena();
  }

  /** A imagem de uma câmera agora; null = sem imagem. */
  readonly imagemDe = (id: string): FonteDeQuadro | null => {
    if (id === 'facial' || id === 'webcam') return this.noAr()[id] ? this.fonteDe(id) : null;
    return this.fotosIp.cameras().find((c) => String(c.id) === id && c.estado === 'ao_vivo')?.canvas ?? null;
  };

  readonly camerasNoPalco = () => {
    const r: Record<string, { fonte: FonteDeQuadro | null; noAr: boolean; versao?: number }> = {};
    for (const id of ['facial', 'webcam'] as const) r[id] = { fonte: this.noAr()[id] ? this.fonteDe(id) : null, noAr: this.noAr()[id] };
    for (const c of this.fotosIp.cameras()) r[c.id] = { fonte: c.estado === 'ao_vivo' ? (this.movimentoIp.get(c.id)?.limpa ?? c.canvas) : null, noAr: c.estado === 'ao_vivo', versao: this.fotosIp.quadros.get(c.id) };
    return r;
  };

  salvouDesenho(d: Desenho): void {
    this.situacao3d.update((s) => (s ? { ...s, desenho: d } : s));
  }

  /** Põe a tela da câmera IP no quadro dela. */
  porTela(quadro: HTMLElement, c: CameraIpNaTela): void {
    if (c.canvas.parentElement === quadro) return;
    c.canvas.className = 'absolute inset-0 w-full h-full object-contain';
    quadro.prepend(c.canvas);
  }

  private movimentoNaPlanta(id: number, canvas: HTMLCanvasElement): void {
    const e = this.desenho()?.encaixes[id];
    const visao = this.visaoPlanta();
    if (!e || !visao) {
      this.movimentoIp.delete(id); // ao reabrir o 3D, a paisagem antiga não vale mais
      return;
    }
    const alt = Math.max(1, Math.round((LARG_MOV * canvas.height) / canvas.width));
    const ctx = this.telaMovimento.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    Object.assign(this.telaMovimento, { width: LARG_MOV, height: alt });
    ctx.drawImage(canvas, 0, 0, LARG_MOV, alt);
    const m = this.movimentoIp.get(id) ?? { leitor: new MovimentoNaImagem(), limpa: document.createElement('canvas') };
    this.movimentoIp.set(id, m);
    const px = ctx.getImageData(0, 0, LARG_MOV, alt).data;
    const manchas = m.leitor.ler(px, LARG_MOV, alt, performance.now());
    guardarSemGente(m.limpa, canvas, manchas);
    const achados = pesNoChao(manchas, e.camera, chaoDaCamera(this.desenho() as Desenho, e));
    visao.ler(e.andar, String(id), achados.map(({ mancha, pe: [x, z] }) => ({ esqueleto: { ...emPe([x, ALTURA_PESSOA_M, z]), roupa: lerRoupaDeLonge(px, LARG_MOV, alt, mancha) }, caixa: mancha })));
  }

  private corposNaPlanta(corpos: Record<IdCamera, LeituraCorpos | null>, d: Desenho): void {
    for (const id of ['facial', 'webcam'] as const) {
      const e = d.encaixes[id];
      if (!e || !corpos[id]?.corpos.length) continue;
      const chao = chaoDaCamera(d, e);
      const sala = {
        min: [Math.min(...chao.map((r) => r.x)), 0, Math.min(...chao.map((r) => r.z))] as Ponto,
        max: [Math.max(...chao.map((r) => r.x + r.larg)), 2.4, Math.max(...chao.map((r) => r.z + r.fundo))] as Ponto,
      };
      const so = { facial: null, webcam: null, [id]: corpos[id] };
      const achados = corposNaCena(so, { nome: '', sala, caixas: [], cameras: { facial: e.camera, webcam: e.camera }, molde: { malha: '', textura: '' } });
      const px = achados.length ? this.imagemDaRoupa(id) : null;
      const { width, height } = this.telaRoupa;
      this.visaoPlanta()?.ler(e.andar, id, achados.map((p) => ({ esqueleto: { ...montarEsqueleto(p, e.camera), ...(px && { roupa: lerRoupa(px, width, height, p.corpo, null) }) }, caixa: p.corpo.caixa })));
    }
  }

  /** De tempos em tempos, a imagem da câmera para ler as cores da pessoa; null = ainda não é hora. */
  private imagemDaRoupa(id: IdCamera): Uint8ClampedArray | null {
    const agora = performance.now();
    const ctx = agora - this.roupaLida[id] < ROUPA_MS ? null : this.telaRoupa.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    this.roupaLida[id] = agora;
    ctx.drawImage(this.fonteDe(id), 0, 0, this.telaRoupa.width, this.telaRoupa.height);
    return ctx.getImageData(0, 0, this.telaRoupa.width, this.telaRoupa.height).data;
  }

  /** O molde é pesado: só baixa quando alguém abre o 3D, e uma vez só. */
  async carregarCena(): Promise<void> {
    const s = this.situacao3d();
    if (!this.rota3d || !s?.cena || this.cena() || this.baixando) return;
    this.baixando = true;
    this.falhou3d.set(false);
    try {
      const m = await baixarMolde(this.http, this.rota3d, s);
      if (this.destruida) return m.liberar();
      this.liberarMolde = m.liberar;
      this.cena.set(m.cena);
    } catch {
      this.falhou3d.set(true);
    } finally {
      this.baixando = false;
    }
  }

  private async ligarAnalise(): Promise<void> {
    const det = await this.carregarDetector().catch(() => null);
    if (this.destruida) return;
    this.analise.set(det ? 'ligada' : 'indisponivel');
    if (!det) return;
    this.pararAnalise = relogioVigia(() => {
      this.analisar(det, 'facial', 'Facial', this.facial.estado(), this.telaFacial().nativeElement);
      this.analisar(det, 'webcam', 'Webcam', this.webcam.estado(), this.telaWebcam().nativeElement);
      this.vigia.informar('facial', { estado: this.facial.estado(), pessoas: this.contagem().facial, fonte: this.telaFacial().nativeElement, sabeSeCaiu: this.facial.agenteAqui() });
      this.vigia.informar('webcam', { estado: this.webcam.estado(), pessoas: this.contagem().webcam, fonte: this.telaWebcam().nativeElement, sabeSeCaiu: true });
      this.atualizarLocal();
    }, INTERVALO_ANALISE_MS);
  }

  private async ligarCorpos(): Promise<void> {
    const dets: (DetectorCorpo | null)[] = [];
    for (const quantas of ['todos', 'todos', 'um'] as const) dets.push(await this.carregarCorpo(quantas).catch(() => null));
    const prontos = dets.filter((d): d is DetectorCorpo => !!d);
    if (this.destruida || prontos.length < dets.length) {
      prontos.forEach((d) => d.fechar());
      return;
    }
    this.detectoresCorpo = prontos;
    const [doFacial, todos, um] = prontos;
    const olho = new OlhoRapido(um, todos);
    const video = this.telaWebcam().nativeElement;
    const lido = { facial: -Infinity, webcam: -Infinity };
    const ler = {
      facial: () => this.analisarCorpo('facial', this.facial.estado(), () => doFacial.analisar(this.telaFacial().nativeElement, performance.now())),
      webcam: () => this.analisarCorpo('webcam', this.webcam.estado(), () => olho.ler(video)),
    };
    const chegou = (id: IdCamera) => {
      if (this.destruida) return;
      lido[id] = performance.now();
      ler[id]();
    };
    this.facial.aoQuadro = () => chegou('facial');
    const aCadaImagem = () => {
      if (this.destruida) return;
      video.requestVideoFrameCallback?.(aCadaImagem);
      chegou('webcam');
    };
    video.requestVideoFrameCallback?.(aCadaImagem);
    this.pararCorpos = relogioVigia(() => {
      for (const id of ['facial', 'webcam'] as const) if (!this.noAr()[id] || performance.now() - lido[id] > SEM_AVISO_MS) chegou(id);
    }, INTERVALO_CORPO_MS);
  }

  /** `ler` devolve undefined quando ainda não é hora: continua valendo a leitura anterior. */
  private analisarCorpo(id: IdCamera, estado: EstadoCamera, ler: () => LeituraCorpos | null | undefined): void {
    let leitura: LeituraCorpos | null | undefined = null;
    if (estado === 'ao_vivo') {
      try {
        leitura = ler();
      } catch {
        return; // um quadro ruim não derruba a análise
      }
    }
    if (leitura === undefined) return;
    if (leitura || this.corpos()[id]) this.corpos.update((c) => ({ ...c, [id]: leitura }));
  }

  private analisar(
    det: DetectorRostoNavegador,
    id: IdCamera,
    nome: string,
    estado: EstadoCamera,
    fonte: HTMLCanvasElement | HTMLVideoElement,
  ): void {
    if (estado !== 'ao_vivo') {
      // Câmera caiu: não é "a pessoa saiu". Zera sem registrar movimento.
      this.presenca[id].zerar();
      this.despedir(this.rastros.soltar(id), Date.now());
      if (this.rostos()[id].length) this.rostos.update((r) => ({ ...r, [id]: [] }));
      return;
    }
    let achados: RostoNoQuadro[];
    try {
      achados = det.analisarVideo(fonte, performance.now()).rostos.filter((r) => r.confianca >= LIMITES_GUIA.confiancaMin);
    } catch {
      return; // um quadro ruim não derruba a análise
    }
    if (achados.length || this.rostos()[id].length) this.rostos.update((r) => ({ ...r, [id]: achados }));
    this.seguir(id, achados, fonte);
    const mudou = this.presenca[id].ler(this.contagem()[id]);
    if (!mudou) return;
    this.registrar(nome, textoDaMudanca(mudou));
  }

  private async fotoDaNuvem(sinal: AbortSignal): Promise<Blob> {
    const id = this.auth.porteiroInfo()?.id_condominio;
    if (!id) throw new Error('sem condomínio na sessão');
    const r = await firstValueFrom(
      this.http
        .post<{ foto: string }>(`${API_BASE}/facial/snapshot`, {}, { params: { id_condominio: String(id) } })
        .pipe(takeUntil(fromEvent(sinal, 'abort'))),
    );
    return (await fetch(r.foto)).blob();
  }
}
