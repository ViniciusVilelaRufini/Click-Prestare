import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { papelDoToken } from '../auth/papel';
import { ServerClockService } from '../core/server-clock.service';
import { formatarTelefoneExibicao } from '../shared/input-mask.directive';
import { documentoParaEnvio, maskDocument } from '../shared/mask-doc.pipe';
import { chaveBloco, rotuloUnidade } from '../shared/bloco-label.util';
import { normalizarBusca } from '../shared/busca-unidade';
import { BuscaDocumentoNoServidor } from '../shared/busca-documento-servidor';
import { Morador, MoradoresApi } from '../moradores/moradores.service';
import {
  CriarEntregadorDelivery,
  DeliveryAtendimento,
  DeliveryEntregador,
  DeliveryStatus,
  UnidadeDelivery,
} from './delivery.model';
import { DeliveryAlertasService } from './delivery-alertas.service';
import { DeliveryApi } from './delivery.service';
import { PROXIMOS_STATUS, ehTerminal } from './shared/delivery-status';
import { buscarUnidades } from './shared/unidade-busca';

export type AbaDelivery = 'fila' | 'hoje' | 'entregadores' | 'historico';

/** Prefixos que a API põe no evento de chegada registrado pela portaria (sem aviso / juntado ao aviso do morador). */
const PREFIXOS_OBSERVACAO_PORTARIA = [
  'Registrada na portaria (sem aviso do morador): ',
  'Chegada registrada na portaria (aviso do morador): ',
];

/** Estado da página de delivery; provido em `DeliveryPageComponent.providers`. */
@Injectable()
export class DeliveryStore {
  private readonly api = inject(DeliveryApi);
  private readonly auth = inject(AuthService);
  private readonly relogio = inject(ServerClockService);
  private readonly alertas = inject(DeliveryAlertasService);
  private readonly injector = inject(Injector);

  readonly aba = signal<AbaDelivery>('fila');
  readonly ativos = signal<DeliveryAtendimento[]>([]);
  /** Encerradas de hoje (aba Hoje). */
  readonly hoje = signal<DeliveryAtendimento[]>([]);
  /** Encerrada aberta no painel da aba Hoje. */
  readonly abertoHoje = signal<DeliveryAtendimento | null>(null);
  readonly entregadores = signal<DeliveryEntregador[]>([]);
  /** Resultado da pesquisa na aba Entregadores; separado para não encolher a lista usada na Fila. */
  readonly entregadoresBusca = signal<DeliveryEntregador[] | null>(null);
  readonly busca = signal('');
  readonly filtroStatus = signal<DeliveryStatus | ''>('');
  readonly selecionado = signal<DeliveryAtendimento | null>(null);
  /** O atendimento aberto no painel não veio na última carga (encerrou e saiu da fila). */
  readonly selecionadoSaiu = signal(false);
  readonly carregando = signal(false);
  readonly erro = signal<string | null>(null);
  /** Aviso informativo da última ação (ex.: pedido de autorização que ninguém recebe). */
  readonly aviso = signal<string | null>(null);
  readonly entregadorSelecionadoId = signal<number | null>(null);
  readonly motivo = signal('');
  readonly entregadorEmEdicao = signal<DeliveryEntregador | null>(null);
  /** Hora do SERVIDOR (o relógio do PC da portaria costuma estar errado). */
  readonly agora = signal(this.relogio.agora());
  /** Quem retirou na portaria (formulário de conclusão da retirada). */
  readonly retiradoPor = signal('');
  readonly relacaoRetirada = signal('');
  readonly erroRetirada = signal<string | null>(null);

  /** Painel "Entregador chegou" (entregador chegou sem aviso do morador). */
  readonly registrando = signal(false);
  /** Conta as aberturas do painel de registro: o formulário põe o foco na Unidade a cada uma. */
  readonly aberturasRegistro = signal(0);
  readonly unidadesRegistro = signal<UnidadeDelivery[]>([]);
  readonly buscaEntregadorRegistro = signal('');
  /** Texto digitado na busca de unidade do registro. */
  readonly buscaUnidade = signal('');
  readonly sugestoesUnidade = computed(() => buscarUnidades(this.buscaUnidade(), this.unidadesRegistro()));
  readonly erroRegistro = signal<string | null>(null);
  readonly salvandoRegistro = signal(false);
  /** Mini cadastro do entregador dentro do painel. */
  readonly cadastrandoNoRegistro = signal(false);
  registro = this.registroVazio();
  cadastroRapido = this.cadastroRapidoVazio();
  /** Atendimento recém-registrado: abre no painel quando a fila recarregar. */
  private selecionarAoCarregar: number | null = null;
  /** Atendimento pedido pela URL: decidido na próxima carga da fila. */
  private atendimentoDoLink: number | null = null;
  /** Atendimento a abrir quando a aba Hoje carregar. */
  private abrirNoHoje: number | null = null;

  /**
   * O documento vem mascarado da API: com 3+ dígitos na busca do "Entregador chegou" o termo também vai ao
   * servidor (que procura no documento inteiro) e os achados somam-se ao filtro local.
   */
  private readonly buscaDocumentoEntregador = new BuscaDocumentoNoServidor<DeliveryEntregador>(
    () => this.buscaEntregadorRegistro(),
    (t) => this.api.listEntregadores(t),
  );

  /** Entregadores do painel de registro, filtrados por nome, placa, telefone ou documento (servidor com 3+ dígitos). */
  readonly entregadoresParaRegistro = computed(() => {
    const busca = this.normalizar(this.buscaEntregadorRegistro());
    const lista = this.entregadores();
    if (!busca) return lista;
    const doServidor = new Set(this.buscaDocumentoEntregador.doTermoAtual().map((e) => e.id));
    return lista.filter((e) => doServidor.has(e.id) ||
      [e.nome, e.telefone, e.documento, ...(e.veiculos ?? []).map((v) => v.placa)].some((v) => this.normalizar(v ?? '').includes(busca)),
    );
  });

  private cargaFila?: Subscription;
  private cargaNormalPendente = false;
  /** Mensagem posta pela própria carga da fila: só ela some quando a recarga volta a funcionar. */
  private erroDaCarga: string | null = null;
  private buscaEntregadoresSub?: Subscription;

  novoEntregador: CriarEntregadorDelivery = this.novoEntregadorVazio();
  motivoBloqueio = '';

  readonly fila = computed(() => {
    const busca = this.normalizar(this.busca());
    const status = this.filtroStatus();
    const lista = this.ativos().filter((a) => (!status || a.status === status) && this.correspondeBusca(a, busca));
    // Recusados/cancelados recentes ficam no fim, depois do que ainda pede ação.
    return [...lista.filter((a) => !ehTerminal(a.status)), ...lista.filter((a) => ehTerminal(a.status))];
  });

  /** O que ainda pede ação, na ordem da fila. */
  readonly filaAtiva = computed(() => this.fila().filter((a) => !ehTerminal(a.status)));
  /** Recusadas/canceladas há pouco: ficam visíveis, mas já não pedem nada. */
  readonly encerradasRecentes = computed(() => this.fila().filter((a) => ehTerminal(a.status)));

  readonly entregadoresVisiveis = computed(() => this.entregadoresBusca() ?? this.entregadores());

  readonly contadores = computed(() => {
    const contagem: Partial<Record<DeliveryStatus, number>> = {};
    for (const a of this.ativos()) contagem[a.status] = (contagem[a.status] ?? 0) + 1;
    return contagem;
  });

  /** Atendimentos ativos (não terminais): recusados/cancelados recentes ficam visíveis mas não contam. */
  readonly totalAtivos = computed(() => this.ativos().filter((a) => !ehTerminal(a.status)).length);

  contador(status: DeliveryStatus): number {
    return this.contadores()[status] ?? 0;
  }

  trocarAba(aba: AbaDelivery): void {
    this.erro.set(null);
    this.aviso.set(null);
    this.aba.set(aba);
    if (aba === 'fila') this.cadastroDoAtendimento = false;
    if (aba === 'hoje') this.abertoHoje.set(null);
    this.limparBuscaEntregadores();
    if (aba === 'fila') this.carregarFila({ silencioso: true });
    if (aba === 'hoje') this.carregarHoje();
  }

  carregarHoje(): void {
    this.api.listHoje().subscribe({
      next: (lista) => {
        this.hoje.set(lista);
        if (this.abrirNoHoje !== null) {
          const achado = lista.find((a) => a.id === this.abrirNoHoje);
          this.abrirNoHoje = null;
          if (achado) this.abertoHoje.set(achado);
        }
      },
      error: (error) => this.definirErro(error, 'Não foi possível carregar as entregas de hoje.'),
    });
  }

  /** Texto que a portaria deixou ao registrar a chegada (sem o prefixo automático). */
  observacaoPortaria(a: DeliveryAtendimento): string | null {
    const ev = a.eventos?.find((e) => e.status_novo === 'CHEGOU' && e.autor_papel === 'portaria');
    const m = ev?.mensagem ?? '';
    const prefixo = PREFIXOS_OBSERVACAO_PORTARIA.find((p) => m.startsWith(p));
    return prefixo ? m.slice(prefixo.length) : null;
  }

  alternarFiltro(status: DeliveryStatus): void {
    this.filtroStatus.update((atual) => (atual === status ? '' : status));
  }

  carregarFila(opts: { silencioso?: boolean; manterErro?: boolean } = {}): void {
    // Uma carga mais nova cancela a anterior: resposta atrasada não sobrescreve dados recentes.
    this.cargaFila?.unsubscribe();
    if (!opts.silencioso) {
      this.carregando.set(true);
      this.cargaNormalPendente = true;
    }
    this.cargaFila = this.api.listAtivos().subscribe({
      next: (lista) => {
        this.ativos.set(lista);
        this.agora.set(this.relogio.agora());
        if (this.atendimentoDoLink !== null) {
          // Veio do painel (?atendimento=): abre na fila; se já saiu dela, procura na aba Hoje.
          const id = this.atendimentoDoLink;
          this.atendimentoDoLink = null;
          const achado = lista.find((a) => a.id === id);
          if (achado) this.selecionar(achado);
          else {
            this.abrirNoHoje = id;
            this.trocarAba('hoje');
          }
        }
        if (this.selecionarAoCarregar !== null) {
          const novo = lista.find((a) => a.id === this.selecionarAoCarregar);
          this.selecionarAoCarregar = null;
          if (novo) {
            // A mensagem do registro ("Entrega registrada…") é deste atendimento: fica.
            const mensagem = this.aviso();
            this.selecionar(novo);
            this.aviso.set(mensagem);
          }
        }
        // Mantém o painel no mesmo atendimento com dados novos. Se ele saiu da
        // fila, continua aberto com o último estado conhecido, sem ações.
        const aberto = this.selecionado();
        if (aberto) {
          const atual = lista.find((a) => a.id === aberto.id);
          if (atual) this.selecionado.set(atual);
          this.selecionadoSaiu.set(!atual);
        }
        // Carga (silenciosa ou não) que voltou a funcionar: some o aviso de conexão —
        // só ele. O erro de uma ação (ex.: entregador bloqueado) fica até o
        // porteiro fechar ou fazer outra ação.
        if (!opts.manterErro && this.erroDaCarga !== null && this.erro() === this.erroDaCarga) {
          this.erro.set(null);
        }
        this.erroDaCarga = null;
        this.encerrarCargaNormal();
      },
      error: (error) => {
        this.definirErro(error, 'Não foi possível carregar a fila de delivery.', opts.silencioso);
        this.erroDaCarga = this.erro();
        this.encerrarCargaNormal();
      },
    });
  }

  /** Desliga `carregando` se havia uma carga normal pendente (inclusive uma cancelada por recarga mais nova). */
  private encerrarCargaNormal(): void {
    if (!this.cargaNormalPendente) return;
    this.cargaNormalPendente = false;
    this.carregando.set(false);
  }

  buscarEntregadores(texto: string): void {
    this.buscaEntregadoresSub?.unsubscribe();
    if (!texto.trim()) {
      this.entregadoresBusca.set(null);
      return;
    }
    this.buscaEntregadoresSub = this.api.listEntregadores(texto).subscribe({
      next: (lista) => this.entregadoresBusca.set(lista),
      error: (error) => this.definirErro(error, 'Não foi possível carregar os entregadores.'),
    });
  }

  limparBuscaEntregadores(): void {
    this.buscaEntregadoresSub?.unsubscribe();
    this.entregadoresBusca.set(null);
  }

  carregarEntregadores(busca?: string): void {
    this.api.listEntregadores(busca).subscribe({
      next: (lista) => this.entregadores.set(lista),
      error: (error) => this.definirErro(error, 'Não foi possível carregar os entregadores.'),
    });
  }

  selecionar(a: DeliveryAtendimento): void {
    // O aviso "interfone" é do atendimento anterior.
    if (this.selecionado()?.id !== a.id) this.aviso.set(null);
    this.registrando.set(false);
    this.selecionado.set(a);
    this.selecionadoSaiu.set(false);
    this.entregadorSelecionadoId.set(a.entregador?.id ?? null);
    this.motivo.set('');
    this.limparRetirada();
  }

  private limparRetirada(): void {
    this.retiradoPor.set('');
    this.relacaoRetirada.set('');
    this.erroRetirada.set(null);
  }

  fecharPainel(): void {
    this.selecionado.set(null);
    this.selecionadoSaiu.set(false);
  }

  proximosStatus(a: DeliveryAtendimento): readonly DeliveryStatus[] {
    if (this.selecionadoSaiu() && this.selecionado()?.id === a.id) return [];
    return PROXIMOS_STATUS[a.status] ?? [];
  }

  /** Moradores do condomínio, carregados na 1ª retirada da sessão (botões de "Quem retirou"). */
  private readonly moradoresCondominio = signal<Morador[] | null>(null);
  private carregandoMoradores = false;

  /** Carrega os moradores uma vez por sessão; falhou ou sem permissão = sem botões, o campo livre segue. */
  carregarMoradores(): void {
    if (this.moradoresCondominio() || this.carregandoMoradores) return;
    this.carregandoMoradores = true;
    try {
      this.injector.get(MoradoresApi).list().subscribe({
        next: (lista) => { this.moradoresCondominio.set(lista ?? []); this.carregandoMoradores = false; },
        error: () => { this.carregandoMoradores = false; },
      });
    } catch {
      this.carregandoMoradores = false;
    }
  }

  /** Nomes (sem repetir) dos moradores do apartamento e bloco do atendimento. */
  moradoresDaUnidade(a: DeliveryAtendimento): string[] {
    const lista = this.moradoresCondominio();
    if (!lista) return [];
    const chave = (bloco: string | null | undefined, apto: string | null | undefined) =>
      `${chaveBloco(bloco)}|${normalizarBusca(apto)}`;
    const alvo = chave(a.apartamento.bloco, a.apartamento.apto);
    const nomes = lista.filter((m) => chave(m.bloco, m.apartamento) === alvo).map((m) => m.nome?.trim());
    return Array.from(new Set(nomes.filter((n): n is string => !!n)));
  }

  unidade(a: DeliveryAtendimento): string {
    return rotuloUnidade(a.apartamento.bloco, a.apartamento.apto);
  }

  /** Cadastrado primeiro; depois quem se identificou no portão (a selfie é dele); depois o nome digitado. */
  nomeEntregador(a: DeliveryAtendimento): string {
    return (
      a.entregador?.nome?.trim() ||
      a.pedido_portao?.nome?.trim() ||
      a.nome_entregador?.trim() ||
      'Entregador ainda não identificado'
    );
  }

  /** O entregador chegou pelo QR do portão (atendimento criado por ele, ou aviso do morador que ele usou). */
  veioDoPortao(a: DeliveryAtendimento): boolean {
    return a.origem === 'autoatendimento' || !!a.pedido_portao;
  }

  /** Entrega liberada numa chamada do interfone (portaria virtual, morador ou porteiro na chamada). */
  veioDoInterfone(a: DeliveryAtendimento): boolean {
    return a.origem === 'interfone' || !!a.entrada_interfone;
  }

  /** Rótulo da entrada pela chamada: "Liberado pelo interfone" ou, só com a chamada ligada, "Atendido pelo interfone". */
  rotuloEntradaInterfone(a: DeliveryAtendimento): string {
    const liberada = a.entrada_interfone?.liberada ?? a.origem === 'interfone';
    return liberada ? 'Liberado pelo interfone' : 'Atendido pelo interfone';
  }

  /** Selfie do QR do portão; senão a foto da chamada do interfone; senão nenhuma. */
  fotoEntregador(a: DeliveryAtendimento): string | null {
    return a.pedido_portao?.foto || a.entrada_interfone?.foto || null;
  }

  telefoneEntregador(a: DeliveryAtendimento): string | null {
    const bruto = a.entregador?.telefone?.trim() || a.telefone_entregador?.trim();
    return bruto ? formatarTelefoneExibicao(bruto) : null;
  }

  formatarTelefone(valor: string | null | undefined): string {
    return formatarTelefoneExibicao(valor);
  }

  /** Placa do veículo do entregador cadastrado, quando existe. */
  placaEntregador(a: DeliveryAtendimento): string | null {
    return a.entregador?.veiculos?.find((v) => v.placa?.trim())?.placa?.trim() ?? null;
  }

  private entregadorEscolhido(a: DeliveryAtendimento): DeliveryEntregador | null | undefined {
    const id = this.entregadorSelecionadoId() ?? a.entregador?.id;
    return this.entregadores().find((e) => e.id === id) ?? a.entregador;
  }

  /** O entregador escolhido para este atendimento está bloqueado. */
  entregadorBloqueado(a: DeliveryAtendimento): boolean {
    return this.entregadorEscolhido(a)?.status === 'BLOQUEADO';
  }

  /** "Pedir autorização ao morador" não vale para entregador bloqueado (sem entregador, segue valendo, inclusive no autoatendimento). */
  podePedirAutorizacao(a: DeliveryAtendimento): boolean {
    return !this.entregadorBloqueado(a);
  }

  /** Por que "Liberar subida" está desabilitado (null = habilitado). */
  dicaAutorizar(a: DeliveryAtendimento): string | null {
    if (this.podeAutorizar(a)) return null;
    return 'Identifique um entregador ativo para liberar a subida.';
  }

  dicaPedirAutorizacao(a: DeliveryAtendimento): string | null {
    return this.podePedirAutorizacao(a) ? null : 'Entregador bloqueado: recuse a entrega ou identifique outro entregador.';
  }

  /**
   * Cadastro e edição de dados de entregador: qualquer sessão do console (porteiro ou síndico).
   * A API confere o perfil (funcionário do app precisa de "cadastrar visitante").
   */
  podeCadastrarEntregadores(): boolean {
    return this.podeGerenciarEntregadores() || !!this.auth.porteiroInfo();
  }

  /** O bloqueado só o síndico altera (renomear apagaria o rastro do bloqueio). */
  podeEditarEntregador(e: DeliveryEntregador): boolean {
    if (this.podeGerenciarEntregadores()) return true;
    return this.podeCadastrarEntregadores() && e.status !== 'BLOQUEADO';
  }

  // ───── registrar entrega sem aviso

  abrirRegistro(): void {
    this.erro.set(null);
    this.aviso.set(null);
    this.fecharPainel();
    this.registro = this.registroVazio();
    this.cadastroRapido = this.cadastroRapidoVazio();
    this.cadastrandoNoRegistro.set(false);
    this.buscaEntregadorRegistro.set('');
    this.buscaUnidade.set('');
    this.erroRegistro.set(null);
    this.registrando.set(true);
    this.aberturasRegistro.update((n) => n + 1);
    if (!this.unidadesRegistro().length) {
      this.api.listUnidades().subscribe({
        next: (lista) => this.unidadesRegistro.set([...lista].sort((a, b) =>
          (a.bloco ?? '').localeCompare(b.bloco ?? '', 'pt-BR', { numeric: true })
          || String(a.apto).localeCompare(String(b.apto), 'pt-BR', { numeric: true }))),
        error: (error) => this.erroRegistro.set(this.mensagemDe(error, 'Não foi possível carregar as unidades.')),
      });
    }
    if (!this.entregadores().length) this.carregarEntregadores();
  }

  /** A página pede para abrir um atendimento (`?atendimento=`) antes de carregar a fila. */
  abrirAtendimentoPorLink(id: number): void {
    this.atendimentoDoLink = id;
  }

  /** A página abre o painel quando a URL traz `registrar=1`. */
  abrirRegistroPorLink(): void {
    this.abrirRegistro();
  }

  escolherUnidade(id: number | null): void {
    this.registro.id_apartamento = id;
    this.buscaUnidade.set('');
    this.erroRegistro.set(null);
  }

  unidadeDoRegistro(): UnidadeDelivery | null {
    const id = this.registro.id_apartamento;
    return id == null ? null : this.unidadesRegistro().find((u) => u.id === Number(id)) ?? null;
  }

  /** Para onde o atendimento vai logo depois de registrado. */
  statusSeguinteDoRegistro(): 'AGUARDANDO_AUTORIZACAO' | 'AUTORIZADA' | 'RETIRADA_NA_PORTARIA' {
    if (this.registro.modo_entrega === 'PORTARIA') return 'RETIRADA_NA_PORTARIA';
    return this.registro.autorizacao === 'JA_AUTORIZOU' ? 'AUTORIZADA' : 'AGUARDANDO_AUTORIZACAO';
  }

  textoBotaoRegistro(): string {
    const s = this.statusSeguinteDoRegistro();
    if (s === 'RETIRADA_NA_PORTARIA') return 'Registrar e deixar na portaria';
    return s === 'AUTORIZADA' ? 'Registrar e liberar subida' : 'Registrar e pedir autorização';
  }

  /** O porteiro digitou na busca de entregador do registro. */
  buscarEntregadorRegistro(texto: string): void {
    this.buscaEntregadorRegistro.set(texto);
    this.buscaDocumentoEntregador.agendar(texto);
  }

  fecharRegistro(): void {
    this.buscaDocumentoEntregador.cancelar();
    this.registrando.set(false);
    this.erroRegistro.set(null);
  }

  escolherEntregadorRegistro(id: number | null): void {
    this.registro.id_entregador = id;
    this.erroRegistro.set(null);
  }

  entregadorDoRegistro(): DeliveryEntregador | null {
    const id = this.registro.id_entregador;
    return id == null ? null : this.entregadores().find((e) => e.id === id) ?? null;
  }

  cadastrarEntregadorNoRegistro(): void {
    const nome = this.cadastroRapido.nome.trim();
    if (!nome) {
      this.erroRegistro.set('Informe o nome do entregador.');
      return;
    }
    const placa = this.cadastroRapido.placa.trim();
    this.api.criarEntregador({
      nome,
      telefone: this.cadastroRapido.telefone.trim() || undefined,
      documento: this.cadastroRapido.documento.trim() || undefined,
      plataforma: this.registro.plataforma.trim() || undefined,
      ...(placa ? { veiculo: { placa } } : {}),
    }).subscribe({
      next: (resposta) => {
        const entregador: DeliveryEntregador = { ...resposta, veiculos: resposta.veiculos ?? [] };
        this.entregadores.update((lista) => [...lista.filter((e) => e.id !== entregador.id), entregador].sort((x, y) => x.nome.localeCompare(y.nome)));
        this.cadastroRapido = this.cadastroRapidoVazio();
        this.cadastrandoNoRegistro.set(false);
        this.buscaEntregadorRegistro.set('');
        this.escolherEntregadorRegistro(entregador.id);
      },
      error: (error) => this.erroRegistro.set(this.mensagemDe(error, 'Não foi possível cadastrar o entregador.')),
    });
  }

  /** Confere o formulário "Entregador chegou" (o erro vai para `erroRegistro`). true: pode enviar. */
  validarRegistro(): boolean {
    const r = this.registro;
    if (!r.id_apartamento) {
      this.erroRegistro.set('Escolha a unidade da entrega.');
      return false;
    }
    if (!r.id_entregador) {
      this.erroRegistro.set('Escolha ou cadastre o entregador.');
      return false;
    }
    if (this.entregadorDoRegistro()?.status === 'BLOQUEADO') {
      this.erroRegistro.set('Entregador bloqueado pelo síndico: escolha outro entregador.');
      return false;
    }
    this.erroRegistro.set(null);
    return true;
  }

  /**
   * `idChamadaInterfone`: chamada do facial ligada pelo formulário (vira `id_chamada_interfone`).
   * `aoRegistrar`: roda quando a API aceita a entrega (o formulário solta a hospedagem da ligação).
   */
  registrarEntrega(opcoes: { idChamadaInterfone?: number | null; aoRegistrar?: () => void; aoVinculoRejeitado?: () => void } = {}): void {
    // O [disabled] só vale depois do próximo render: o clique duplo passaria.
    if (this.salvandoRegistro()) return;
    const r = this.registro;
    const idEntregador = r.id_entregador;
    if (!this.validarRegistro() || !idEntregador) return;
    this.salvandoRegistro.set(true);
    this.alertas.marcarAcaoLocal();
    const statusSeguinte = this.statusSeguinteDoRegistro();
    this.api.registrarNaPortaria({
      id_apartamento: Number(r.id_apartamento),
      id_entregador: idEntregador,
      plataforma: r.plataforma.trim() || undefined,
      observacao: r.observacao.trim() || undefined,
      modo_entrega: r.modo_entrega,
      ...(opcoes.idChamadaInterfone ? { id_chamada_interfone: opcoes.idChamadaInterfone } : {}),
    }).subscribe({
      next: (criado) => {
        opcoes.aoRegistrar?.();
        this.salvandoRegistro.set(false);
        this.registrando.set(false);
        const u = this.unidadesRegistro().find((x) => x.id === Number(r.id_apartamento));
        const para = u ? ` para ${rotuloUnidade(u.bloco, u.apto)}` : '';
        this.selecionarAoCarregar = criado?.id ?? null;
        if (criado && PROXIMOS_STATUS[criado.status]?.includes(statusSeguinte)) {
          // A leitura do alerta fica para o fim do PATCH (o resumo já com o segundo passo).
          this.avancarRegistro(criado, statusSeguinte, para, r.id_entregador);
          return;
        }
        this.aviso.set(
          criado?.juntado_ao_aviso
            ? `Chegada registrada${para} no aviso que o morador já tinha aberto. Siga por ele.`
            : `Entrega registrada${para}.`,
        );
        this.carregarFila({ silencioso: true });
        this.alertas.atualizarAgora();
      },
      error: (error) => {
        this.salvandoRegistro.set(false);
        const msg = this.mensagemDe(error, 'Não foi possível registrar a entrega.');
        if (opcoes.idChamadaInterfone && (error as { status?: number })?.status === 400 && msg.includes('Chamada do interfone inválida')) {
          opcoes.aoVinculoRejeitado?.();
          this.erroRegistro.set('Não deu para ligar a foto da chamada a esta entrega. Registre de novo: ela entra sem a foto.');
        } else {
          this.erroRegistro.set(msg);
        }
        this.alertas.atualizarAgora();
      },
    });
  }

  /** Segundo passo do registro: pede a autorização, libera a subida ou deixa na portaria. */
  private avancarRegistro(criado: DeliveryAtendimento, status: DeliveryStatus, para: string, idEntregador: number | null): void {
    const [ok, falha] = {
      AGUARDANDO_AUTORIZACAO: ['e pedido enviado ao morador.', 'pedir a autorização'],
      AUTORIZADA: ['e subida liberada.', 'liberar a subida'],
      RETIRADA_NA_PORTARIA: ['e deixada na portaria.', 'deixar na portaria'],
    }[status as 'AGUARDANDO_AUTORIZACAO' | 'AUTORIZADA' | 'RETIRADA_NA_PORTARIA'];
    this.alertas.marcarAcaoLocal();
    // Botões do detalhe desabilitados até o segundo passo terminar.
    this.carregando.set(true);
    this.api.atualizarStatus(criado.id, status, this.corpoDoStatus(criado, status, idEntregador ?? undefined, '')).subscribe({
      next: (atualizado) => {
        this.carregando.set(false);
        this.aviso.set(
          status === 'AGUARDANDO_AUTORIZACAO' && atualizado?.avisados === 0
            ? `Entrega registrada${para}, mas ninguém da unidade recebeu o pedido pelo app — interfone para o morador.`
            : criado.juntado_ao_aviso
              ? `Chegada registrada${para} no aviso do morador ${ok}`
              : `Entrega registrada${para} ${ok}`,
        );
        this.carregarFila({ silencioso: true });
        this.alertas.atualizarAgora();
      },
      error: (error) => {
        this.carregando.set(false);
        this.erro.set(`Entrega registrada${para}, mas não foi possível ${falha}: ${this.mensagemDe(error, 'tente novamente')}. Use os botões do atendimento.`);
        this.carregarFila({ silencioso: true, manterErro: true });
        this.alertas.atualizarAgora();
      },
    });
  }

  /** Corpo do PATCH de status (o mesmo para o painel e para o registro). */
  private corpoDoStatus(
    a: DeliveryAtendimento,
    status: DeliveryStatus,
    idEntregador: number | undefined = this.entregadorSelecionadoId() ?? undefined,
    motivo: string = this.motivo().trim(),
  ) {
    const retirada = status === 'CONCLUIDA' && (a.status === 'RETIRADA_NA_PORTARIA' || (a.status === 'AUTORIZADA' && a.modo_entrega === 'PORTARIA'));
    return {
      id_entregador: idEntregador,
      motivo: motivo || undefined,
      ...(retirada ? { retirado_por: this.retiradoPor().trim(), relacao_retirada: this.relacaoRetirada() } : {}),
    };
  }

  private registroVazio() {
    return {
      id_apartamento: null as number | null,
      id_entregador: null as number | null,
      plataforma: '',
      observacao: '',
      modo_entrega: 'UNIDADE' as 'UNIDADE' | 'PORTARIA',
      /** Pedir ao morador pelo app, ou o morador já autorizou (ligação/interfone). */
      autorizacao: 'PEDIR' as 'PEDIR' | 'JA_AUTORIZOU',
    };
  }

  private mensagemDe(error: unknown, fallback: string): string {
    const m = (error as { error?: { message?: string | string[] } })?.error?.message ?? fallback;
    return Array.isArray(m) ? m.join(', ') : m;
  }

  podeGerenciarEntregadores(): boolean {
    // varredura 30/11: o papel vem do token (typeAccess); o turno é texto livre do porteiro e não prova nada.
    const papel = this.normalizarPapel(papelDoToken(this.auth.token));
    return ['SINDICO', 'ADMIN', 'ADMINISTRADOR', 'SUPERADMIN', 'CRM_ADMIN'].includes(papel);
  }

  /**
   * Entregador ativo identificado. No autoatendimento a identificação é o
   * nome e a selfie do pedido do portão (a API dispensa o cadastro só para
   * essa origem); escolher um entregador bloqueado continua impedindo.
   */
  podeAutorizar(a: DeliveryAtendimento): boolean {
    const id = this.entregadorSelecionadoId() ?? a.entregador?.id;
    const entregador = this.entregadores().find((e) => e.id === id) ?? a.entregador;
    if (!id && !entregador) return a.origem === 'autoatendimento';
    return !!entregador && entregador.status === 'ATIVO';
  }

  atualizarStatus(status: DeliveryStatus): void {
    if (this.carregando()) return;
    this.erro.set(null);
    this.aviso.set(null);
    const a = this.selecionado();
    if (!a || !this.proximosStatus(a).includes(status)) return;
    if (status === 'AGUARDANDO_AUTORIZACAO' && !this.podePedirAutorizacao(a)) {
      this.erro.set('Entregador bloqueado: recuse a entrega ou identifique outro entregador.');
      return;
    }
    if (status === 'AUTORIZADA' && !this.podeAutorizar(a)) {
      const id = this.entregadorSelecionadoId() ?? a.entregador?.id;
      this.erro.set(id ? 'Entregador bloqueado não pode subir.' : 'Identifique o entregador antes de liberar a subida.');
      return;
    }
    const motivo = this.motivo().trim();
    if (status === 'RECUSADA' && !motivo) {
      this.erro.set('Informe o motivo da recusa.');
      return;
    }
    if (status === 'CANCELADA' && !motivo) {
      this.erro.set('Informe o motivo do cancelamento.');
      return;
    }
    const retirada = status === 'CONCLUIDA' && (a.status === 'RETIRADA_NA_PORTARIA' || (a.status === 'AUTORIZADA' && a.modo_entrega === 'PORTARIA'));
    const retiradoPor = this.retiradoPor().trim();
    const relacao = this.relacaoRetirada();
    if (retirada) {
      if (!retiradoPor) {
        this.erroRetirada.set('Informe o nome de quem retirou.');
        return;
      }
      if (!relacao) {
        this.erroRetirada.set('Escolha a relação de quem retirou com o morador.');
        return;
      }
    }
    this.erroRetirada.set(null);
    this.carregando.set(true);
    this.alertas.marcarAcaoLocal();
    this.api.atualizarStatus(a.id, status, this.corpoDoStatus(a, status)).subscribe({
      next: (atualizado) => {
        this.motivo.set('');
        this.limparRetirada();
        this.erro.set(null);
        // Ninguém da unidade tem o app para receber o pedido: não adianta esperar.
        if (status === 'AGUARDANDO_AUTORIZACAO' && atualizado?.avisados === 0) {
          this.aviso.set(`Ninguém da unidade ${this.unidade(a)} recebeu o pedido pelo app — interfone para o morador.`);
        }
        // O painel mostra o desfecho mesmo que o atendimento saia da fila na recarga.
        this.selecionado.update((s) => (s && s.id === a.id
          ? {
            ...s,
            status: atualizado?.status ?? status,
            motivo: atualizado?.motivo ?? s.motivo,
            // A linha do tempo vem da resposta da API (inclui o evento recém-criado).
            eventos: Array.isArray(atualizado?.eventos) ? atualizado.eventos : s.eventos,
            concluido_em: atualizado?.concluido_em ?? s.concluido_em,
            autorizado_em: atualizado?.autorizado_em ?? s.autorizado_em,
            recusado_em: atualizado?.recusado_em ?? s.recusado_em,
            cancelado_em: atualizado?.cancelado_em ?? s.cancelado_em,
          }
          : s));
        this.carregarFila();
        this.alertas.atualizarAgora();
      },
      error: (error) => {
        this.definirErro(error, 'Não foi possível atualizar o atendimento.');
        // Outra pessoa mudou o atendimento antes: a fila na tela está velha.
        if ((error as { status?: number })?.status === 409) this.carregarFila({ silencioso: true, manterErro: true });
        this.alertas.atualizarAgora();
      },
    });
  }

  /** O cadastro foi aberto a partir de um atendimento: so entao o novo entregador e selecionado nele. */
  private cadastroDoAtendimento = false;

  iniciarCadastroNoAtendimento(): void {
    this.cadastroDoAtendimento = true;
    this.novoEntregador = this.novoEntregadorVazio();
    this.entregadorEmEdicao.set(null);
    this.trocarAba('entregadores');
  }

  criarEntregador(): void {
    if (!this.novoEntregador.nome.trim()) {
      this.erro.set('Nome do entregador é obrigatório.');
      return;
    }
    this.api.criarEntregador(this.novoEntregador).subscribe({
      next: (resposta) => {
        const entregador: DeliveryEntregador = { ...resposta, veiculos: resposta.veiculos ?? [] };
        this.entregadores.update((lista) => [...lista, entregador].sort((x, y) => x.nome.localeCompare(y.nome)));
        this.novoEntregador = this.novoEntregadorVazio();
        if (this.cadastroDoAtendimento) {
          this.cadastroDoAtendimento = false;
          this.entregadorSelecionadoId.set(entregador.id);
          this.trocarAba('fila');
        }
      },
      error: (error) => this.definirErro(error, 'Não foi possível cadastrar o entregador.'),
    });
  }

  editarEntregador(e: DeliveryEntregador): void {
    if (!this.podeEditarEntregador(e)) return;
    const veiculos = e.veiculos.length ? e.veiculos.map((v) => ({ ...v })) : [{ tipo: '', placa: '', modelo: '', cor: '' }];
    // O documento entra mascarado (a tela nunca mostra o inteiro); sem mexer, não volta para a API.
    this.entregadorEmEdicao.set({ ...e, documento: e.documento ? maskDocument(e.documento) : e.documento, veiculos });
    this.motivoBloqueio = e.motivo_bloqueio ?? '';
  }

  cancelarEdicao(): void {
    this.entregadorEmEdicao.set(null);
    this.motivoBloqueio = '';
  }

  removerVeiculoEmEdicao(): void {
    const e = this.entregadorEmEdicao();
    if (e) e.veiculos = [{ tipo: '', placa: '', modelo: '', cor: '' }];
  }

  salvarEntregador(): void {
    const e = this.entregadorEmEdicao();
    if (!e) return;
    const gestor = this.podeGerenciarEntregadores();
    if (!gestor && !this.podeCadastrarEntregadores()) {
      this.erro.set('Sem permissão para editar entregadores.');
      return;
    }
    if (gestor && e.status === 'BLOQUEADO' && !this.motivoBloqueio.trim()) {
      this.erro.set('Informe o motivo do bloqueio.');
      return;
    }
    const principal = e.veiculos[0];
    const temVeiculo = principal && [principal.placa, principal.tipo, principal.modelo, principal.cor].some((v) => !!v?.trim());
    this.api.atualizarEntregador(e.id, {
      nome: e.nome,
      telefone: e.telefone ?? undefined,
      documento: documentoParaEnvio(e.documento),
      plataforma: e.plataforma ?? undefined,
      // Bloquear/desbloquear é do síndico: a portaria só manda os dados.
      ...(gestor ? { status: e.status, motivo_bloqueio: e.status === 'BLOQUEADO' ? this.motivoBloqueio.trim() : undefined } : {}),
      veiculo: temVeiculo
        ? { placa: principal.placa ?? '', tipo: principal.tipo ?? '', modelo: principal.modelo ?? '', cor: principal.cor ?? '' }
        : null,
    }).subscribe({
      next: (atualizado) => {
        const mesclar = (lista: DeliveryEntregador[]) => lista.map((item) =>
          item.id === atualizado.id ? { ...atualizado, veiculos: atualizado.veiculos ?? item.veiculos ?? [] } : item,
        );
        this.entregadores.update(mesclar);
        this.entregadoresBusca.update((lista) => (lista ? mesclar(lista) : lista));
        this.cancelarEdicao();
      },
      error: (error) => this.definirErro(error, 'Não foi possível atualizar o entregador.'),
    });
  }

  definirErro(error: unknown, fallback: string, silencioso = false): void {
    const mensagem = (error as { error?: { message?: string } })?.error?.message
      ?? (error as { message?: string })?.message
      ?? fallback;
    this.erro.set(Array.isArray(mensagem) ? mensagem.join(', ') : mensagem);
    if (!silencioso) this.carregando.set(false);
  }

  private novoEntregadorVazio(): CriarEntregadorDelivery {
    return { nome: '', telefone: '', documento: '', plataforma: '', veiculo: { placa: '', tipo: '', modelo: '', cor: '' } };
  }

  private cadastroRapidoVazio(): { nome: string; telefone: string; placa: string; documento: string } {
    return { nome: '', telefone: '', placa: '', documento: '' };
  }

  private normalizar(valor: string): string {
    return valor.toLocaleUpperCase('pt-BR').replace(/[^A-Z0-9]/g, '');
  }

  private normalizarPapel(valor: string | null | undefined): string {
    return (valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
  }

  correspondeBusca(a: DeliveryAtendimento, buscaNormalizada: string): boolean {
    if (!buscaNormalizada) return true;
    const e = a.entregador;
    const valores = [
      `${a.apartamento.bloco ?? ''}${a.apartamento.apto}`,
      a.estabelecimento, a.nome_entregador, a.telefone_entregador, e?.nome, e?.telefone,
      ...((e?.veiculos ?? []).map((v) => v.placa)),
    ];
    return valores.some((v) => this.normalizar(v ?? '').includes(buscaNormalizada));
  }

  buscaNormalizada(texto: string): string {
    return this.normalizar(texto);
  }
}
