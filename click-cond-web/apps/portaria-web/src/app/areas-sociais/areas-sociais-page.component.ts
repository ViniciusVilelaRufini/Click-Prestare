import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { diaSaoPaulo, somarDiasSaoPaulo, diaDaSemanaSaoPaulo, minutosDoDiaSaoPaulo } from '../core/sao-paulo-time';
import { UnidadeLabelPipe } from '../shared/unidade-label.pipe';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AgendamentoArea, AreaSocial, AreasSociaisApi, ReservaDetalhe } from './areas-sociais.service';
import { Subscription } from 'rxjs';
import { fecharComEsc } from '../shared/fechar-com-esc';
import { formatarTelefoneExibicao } from '../shared/input-mask.directive';
import { ApartamentosApi, Apartamento } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { BlocoLabelPipe } from '../shared/bloco-label.pipe';
import { rotuloBloco } from '../shared/bloco-label.util';
import { AuthService } from '../auth/auth.service';
import { papelDoToken } from '../auth/papel';

/** Intervalo da recarga silenciosa da lista de reservas. */
const RECARGA_RESERVAS_MS = 30_000;

/** Dias da grade, na ordem que o app grava (índice 0 = segunda). */
const DIAS_DA_GRADE = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];

export interface BlocoGrade { horarioDe: string; horarioAte: string }
export interface DiaGrade { nome: string; horarios: BlocoGrade[] }

/** "HH:MM" em minutos; "24:00" = 1440 (fim do dia). Fora do formato → null. */
function minutosDaGrade(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? '').trim());
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && total <= 1440 ? total : null;
}

function hhmmDaGrade(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

@Component({
  selector: 'app-areas-sociais-page',
  standalone: true,
  imports: [CommonModule, FormsModule, SlideIndicatorDirective, BlocoLabelPipe, UnidadeLabelPipe],
  templateUrl: './areas-sociais-page.component.html',
})
export class AreasSociaisPageComponent implements OnInit {
  private api = inject(AreasSociaisApi);
  private apartamentosApi = inject(ApartamentosApi);
  private confirm = inject(ConfirmService);
  private destroyRef = inject(DestroyRef);
  private auth = inject(AuthService);

  /**
   * Cadastrar, editar e excluir espaço é do síndico e do funcionário do app
   * (inclusive no console por QR Code): a API recusa o porteiro de
   * login/senha (assertStaff). Agendar, aprovar, recusar, cancelar e
   * confirmar presença continuam com ele. Decide pelo papel do token, como
   * em comunicados — o `turno` é texto livre. A API segue decidindo.
   */
  readonly podeGerirEspacos = computed(() => {
    this.auth.porteiroInfo(); // recalcula ao entrar / trocar de condomínio
    const papel = papelDoToken(this.auth.token);
    return papel === 'sindico' || papel === 'funcionario';
  });

  readonly areas = signal<AreaSocial[]>([]);
  readonly agendamentos = signal<AgendamentoArea[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly tab = signal<'areas' | 'reservas'>('areas');
  /** Erro da última ação sobre uma reserva (aprovar, recusar, cancelar…). */
  readonly acaoErro = signal<string | null>(null);
  /** Falha da recarga da lista (automática ou depois de uma ação); some quando volta a carregar. */
  readonly recargaErro = signal<string | null>(null);

  // Controle do Modal
  readonly modalAberto = signal(false);
  novaArea: any = { nome: '', capacidade: null, limite_mensal_apto: null, imagem: '', agendar: true, autorizacao: true, regras: '' };
  readonly areaEditando = signal<AreaSocial | null>(null);

  /** Grade semanal editada no drawer (mesmo formato do app). */
  grade: DiaGrade[] = [];
  /** Na edição, a grade só vai no payload se veio da API ou se foi mexida. */
  private gradeVaiNoPayload = true;

  // Upload da foto do espaço
  readonly fotoPreview = signal<string | null>(null);
  readonly fotoNome = signal<string | null>(null);
  readonly fotoErro = signal<string | null>(null);
  readonly modoUrl = signal(false); // alterna entre upload de arquivo e colar URL
  readonly salvando = signal(false);

  // Modal de Reserva (síndico/porteiro agenda em nome do morador)
  readonly modalReserva = signal(false);
  readonly areaReserva = signal<AreaSocial | null>(null);
  readonly apartamentos = signal<Apartamento[]>([]);
  readonly apartamentosCarregando = signal(false);
  readonly buscaApto = signal('');
  readonly reservando = signal(false);
  readonly reservaErro = signal<string | null>(null);
  readonly reservaSucesso = signal(false);
  novaReserva: { id_apartamento: number | null; data: string; horaDe: string; horaAte: string; convidados: number | null } = {
    id_apartamento: null, data: '', horaDe: '', horaAte: '', convidados: null
  };

  // Apartamentos filtrados pela busca digitada no modal de reserva.
  readonly apartamentosFiltrados = computed(() => {
    const q = this.buscaApto().toLowerCase().trim();
    const list = this.apartamentos();
    if (!q) return list;
    return list.filter(a =>
      a.apto.toLowerCase().includes(q) || (a.bloco ?? '').toLowerCase().includes(q)
    );
  });

  // 'cancelado' (dono desistiu) e qualquer status futuro/desconhecido caem
  // aqui: tratamento neutro em vez de herdar a cor vermelha de 'recusado'.
  statusNeutro(status: string): boolean {
    return status !== 'pendente' && status !== 'aprovado' && status !== 'recusado';
  }

  /** Filtro da fila: canceladas e recusadas ficam fora por padrão. */
  readonly filtroReservas = signal<'ativas' | 'pendentes' | 'todas'>('ativas');

  readonly agendamentosVisiveis = computed(() => {
    const f = this.filtroReservas();
    const lista = this.agendamentos();
    if (f === 'todas') return lista;
    if (f === 'pendentes') return lista.filter(a => a.status === 'pendente');
    return lista.filter(a => a.status === 'pendente' || a.status === 'aprovado');
  });

  /** Erro ao excluir um espaço (ex.: reserva ativa ou terminal vinculado). */
  readonly areaErro = signal<string | null>(null);

  /** "Bloco A" para o valor "A" ou "Bloco A" (o cadastro guarda das duas formas). */
  rotuloBloco(bloco: string | null | undefined): string {
    return rotuloBloco(bloco);
  }

  /**
   * Quem aprovou a reserva aprovada. Usa `aprovado_por_nome` (só quem decidiu;
   * null quando ela nasceu aprovada) e, se a API ainda não manda o campo, o
   * `aprovado_por` de antes.
   */
  aprovadaPor(ag: AgendamentoArea): string | null {
    if (ag.status !== 'aprovado') return null;
    return (ag.aprovado_por_nome !== undefined ? ag.aprovado_por_nome : ag.aprovado_por) || null;
  }

  readonly pendentesCount = computed(() =>
    this.agendamentos().filter(a => a.status === 'pendente').length
  );

  readonly aprovadasCount = computed(() =>
    this.agendamentos().filter(a => a.status === 'aprovado').length
  );

  readonly ocupacaoTotal = computed(() =>
    this.areas().reduce((acc, a) => acc + (a.tem_monitoramento ? (a.ocupacao ?? 0) : 0), 0)
  );

  readonly areasMonitoradas = computed(() =>
    this.areas().filter(a => a.tem_monitoramento).length
  );

  constructor() {
    // Esc: o motivo da recusa (por cima) fecha antes do painel de detalhe.
    fecharComEsc(() => this.detalheId() !== null, () => this.fecharDetalhe(), 1);
    fecharComEsc(() => !!this.recusaAlvo(), () => this.fecharRecusa(), 5);
    this.destroyRef.onDestroy(() => this.detalheSub?.unsubscribe());
  }

  ngOnInit() {
    this.carregarDados();
    // Recarga silenciosa da lista: outra aba, o síndico no app ou o morador
    // podem ter decidido a reserva enquanto a tela estava aberta.
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (this.loading()) return;
      this.recarregarAgendamentos();
    }, RECARGA_RESERVAS_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  /** Busca só a lista de reservas, sem o spinner da página. */
  recarregarAgendamentos() {
    this.api.listAgendamentos().subscribe({
      next: (ag) => {
        this.agendamentos.set(ag);
        this.recargaErro.set(null);
      },
      // Aviso próprio: não pode cobrir o erro de uma ação que o porteiro precisa ler.
      error: (e) => this.recargaErro.set('Falha ao atualizar as reservas: ' + (e?.error?.message ?? e?.message ?? 'erro')),
    });
  }

  /** Ação recusada pela API (ex.: a reserva já mudou): mostra o motivo e traz o estado real. */
  private falhaNaAcao(e: any, id?: number) {
    this.acaoErro.set(e?.error?.message ?? e?.message ?? 'Não foi possível concluir a ação.');
    this.recarregarAgendamentos();
    if (id !== undefined) this.releDetalhe(id);
  }

  carregarDados() {
    this.loading.set(true);
    this.error.set(null);
    this.api.listAreas().subscribe({
      next: (areas) => {
        this.areas.set(areas);
        this.api.listAgendamentos().subscribe({
          next: (ag) => {
            this.agendamentos.set(ag);
            this.loading.set(false);
          },
          error: (e) => {
            this.loading.set(false);
            this.error.set('Falha ao carregar as reservas: ' + (e?.error?.message ?? e?.message ?? e));
          },
        });
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set('Falha ao carregar as áreas sociais: ' + (e?.error?.message ?? e?.message ?? e));
      },
    });
  }

  alterarStatus(id: number, isAccept: boolean, motivo = '') {
    this.acaoErro.set(null);
    this.api.updateStatus(id, isAccept, motivo).subscribe({
      next: () => {
        // Atualizar lista local na hora
        this.agendamentos.update(list =>
          list.map(item => item.id === id ? { ...item, status: isAccept ? 'aprovado' : 'recusado' } : item)
        );
        this.releDetalhe(id);
      },
      error: (e) => this.falhaNaAcao(e, id),
    });
  }

  // ---- Recusa com motivo (opcional) ----
  readonly recusaAlvo = signal<AgendamentoArea | null>(null);
  motivoRecusa = '';

  abrirRecusa(ag: AgendamentoArea) {
    this.motivoRecusa = '';
    this.recusaAlvo.set(ag);
  }

  fecharRecusa() {
    this.recusaAlvo.set(null);
    this.focarPainel();
  }

  confirmarRecusa() {
    const ag = this.recusaAlvo();
    if (!ag) return;
    this.recusaAlvo.set(null);
    this.focarPainel();
    this.alterarStatus(ag.id, false, this.motivoRecusa.trim());
  }

  /** Motivo da recusa aberto de dentro do painel: ao fechar, o foco volta ao painel (que segue aberto). */
  private focarPainel() {
    if (this.detalheId() === null || typeof document === 'undefined') return;
    (document.querySelector('[data-detalhe-reserva]') as HTMLElement | null)?.focus();
  }

  // ---- Horário da reserva (a lista traz dd/mm/aaaa + HH:mm, no relógio do condomínio) ----
  private diaDaReserva(ag: AgendamentoArea): [number, number, number] | null {
    const [d, m, a] = (ag.data ?? '').split('/').map(Number);
    return d && m && a ? [a, m - 1, d] : null;
  }

  /** O horário da reserva já terminou: não faz sentido cancelar nem confirmar. */
  reservaJaTerminou(ag: AgendamentoArea): boolean {
    const dia = this.diaDaReserva(ag);
    if (!dia) return false;
    const [h, min] = (ag.horaAte || '00:00').split(':').map(Number);
    // Término "00:00" é a meia-noite do fim do dia, não o começo.
    const fim = !h && !min ? new Date(dia[0], dia[1], dia[2] + 1) : new Date(dia[0], dia[1], dia[2], h || 0, min || 0);
    return fim.getTime() <= Date.now();
  }

  private reservaEhHoje(ag: AgendamentoArea): boolean {
    const dia = this.diaDaReserva(ag);
    const hoje = diaSaoPaulo().split('-').map(Number);
    return !!dia && dia[0] === hoje[0] && dia[1] === hoje[1] - 1 && dia[2] === hoje[2];
  }

  /** Aprovada de hoje, em área com confirmação obrigatória, ainda sem confirmar. */
  aguardandoConfirmacao(ag: AgendamentoArea): boolean {
    return ag.status === 'aprovado' && !!ag.exige_confirmacao && !ag.confirmada_em
      && this.reservaEhHoje(ag) && !this.reservaJaTerminou(ag);
  }

  confirmarPresenca(id: number) {
    this.acaoErro.set(null);
    this.api.confirmar(id).subscribe({
      next: () => {
        const agora = new Date().toISOString();
        this.agendamentos.update(list => list.map(item => item.id === id ? { ...item, confirmada_em: agora } : item));
        this.releDetalhe(id);
      },
      error: (e) => this.falhaNaAcao(e, id),
    });
  }

  async cancelarReserva(id: number) {
    const ok = await this.confirm.ask({
      title: 'Cancelar reserva',
      message: 'A reserva será cancelada e o horário ficará livre novamente. O morador verá a reserva como cancelada.',
      confirmLabel: 'Cancelar reserva',
      variant: 'danger',
    });
    if (!ok) return;
    this.acaoErro.set(null);
    this.api.cancelar(id, 'Cancelada pela administração').subscribe({
      next: () => {
        this.agendamentos.update(list => list.map(item => item.id === id ? { ...item, status: 'cancelado' } : item));
        this.releDetalhe(id);
      },
      error: (e) => this.falhaNaAcao(e, id),
    });
  }

  // ==========================================
  // DETALHE DA RESERVA (clique no card da fila)
  // ==========================================
  /** Reserva com o painel aberto (null = fechado). */
  readonly detalheId = signal<number | null>(null);
  /** O card clicado: o painel abre na hora com ele, antes do detalhe chegar. */
  private readonly detalheBase = signal<AgendamentoArea | null>(null);
  readonly detalhe = signal<ReservaDetalhe | null>(null);
  readonly detalheCarregando = signal(false);
  readonly detalheErro = signal<string | null>(null);
  /** A foto do titular não carregou: o avatar mostra as iniciais. */
  readonly fotoFalhou = signal(false);
  private detalheSub: Subscription | null = null;
  /** Quem abriu o painel: o foco volta para ele ao fechar. */
  private abertoPor: HTMLElement | null = null;

  /**
   * A reserva do painel com o status DA LISTA: a recarga de 30 s e as ações
   * (que atualizam a lista na hora) mudam o painel junto com o card.
   */
  readonly reservaAberta = computed<AgendamentoArea | null>(() => {
    const id = this.detalheId();
    if (id === null) return null;
    return this.agendamentos().find((a) => a.id === id) ?? this.detalheBase();
  });

  readonly telefoneExibicao = formatarTelefoneExibicao;

  /** `ev`: o clique no card — o botão dele recebe o foco de volta (o Safari não foca botão clicado). */
  abrirDetalhe(ag: AgendamentoArea, ev?: Event) {
    const alvo = ev?.currentTarget ?? (typeof document !== 'undefined' ? document.activeElement : null);
    this.abertoPor = alvo instanceof HTMLElement && alvo !== document.body ? alvo : null;
    // O aviso de uma ação anterior é de outra reserva (ou da lista): não entra no painel.
    this.acaoErro.set(null);
    this.fotoFalhou.set(false);
    this.detalheBase.set(ag);
    this.detalheId.set(ag.id);
    this.detalhe.set(null);
    this.carregarDetalhe(ag.id);
    // Foco dentro do diálogo (o X), depois que o painel renderizar.
    setTimeout(() => (document.querySelector('[data-detalhe-fechar]') as HTMLElement | null)?.focus());
  }

  /** `silencioso`: releitura depois de uma ação — mantém o que já está na tela e não troca por erro. */
  carregarDetalhe(id: number, silencioso = false) {
    this.detalheSub?.unsubscribe();
    if (!silencioso) this.detalheCarregando.set(true);
    this.detalheErro.set(null);
    this.detalheSub = this.api.getAgendamentoDetalhe(id).subscribe({
      next: (d) => {
        // Resposta atrasada de um painel já fechado ou de outra reserva: descarta.
        if (this.detalheId() !== id) return;
        this.detalhe.set(d);
        this.detalheCarregando.set(false);
      },
      error: (e) => {
        if (this.detalheId() !== id) return;
        this.detalheCarregando.set(false);
        if (silencioso && this.detalhe()) return;
        this.detalheErro.set(e?.error?.message ?? e?.message ?? 'Não foi possível carregar os detalhes da reserva.');
      },
    });
  }

  fecharDetalhe() {
    this.detalheSub?.unsubscribe();
    this.detalheSub = null;
    this.detalheId.set(null);
    this.detalheBase.set(null);
    this.detalhe.set(null);
    this.detalheErro.set(null);
    this.detalheCarregando.set(false);
    const volta = this.abertoPor;
    this.abertoPor = null;
    if (volta?.isConnected) {
      volta.focus();
    } else if (typeof document !== 'undefined') {
      // O card saiu da lista (ex.: recusada fora do filtro "Ativas"): o foco vai para a lista.
      (document.querySelector('[data-lista-reservas]') as HTMLElement | null)?.focus();
    }
  }

  /** Depois de uma ação sobre a reserva aberta: relê quem decidiu e quando. */
  private releDetalhe(id: number) {
    if (this.detalheId() === id) this.carregarDetalhe(id, true);
  }

  /** "Proprietário", "Inquilino", "Dependente"… a partir do código do vínculo. */
  rotuloVinculo(tipo: string | null | undefined): string {
    const t = String(tipo ?? '').trim();
    if (!t) return '';
    const k = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const conhecidos: Record<string, string> = {
      proprietario: 'Proprietário', inquilino: 'Inquilino', dependente: 'Dependente',
      morador: 'Morador', responsavel: 'Responsável', locatario: 'Locatário',
    };
    return conhecidos[k] ?? t.charAt(0).toUpperCase() + t.slice(1);
  }

  iniciais(nome: string | null | undefined): string {
    return String(nome ?? '').trim().split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? '').join('') || '?';
  }

  /** `tel:` só com dígitos (e o + do DDI). */
  telHref(tel: string): string {
    return 'tel:' + String(tel).replace(/[^\d+]/g, '');
  }

  /**
   * Quem decidiu e quando, para o status ATUAL (o da lista). Os campos de
   * decisão do detalhe só valem se ele já está no mesmo status — logo depois
   * de uma ação, até a releitura chegar, sai só o status.
   *
   * Cancelada: o cancelamento pelo morador e o da administração registram quem
   * foi; o cancelamento por falta de confirmação, por manutenção ou pelo
   * "remover" do síndico mudam só o status (o nome que fica é o de quem aprovou)
   * — aí sai só a data.
   */
  decisaoDaReserva(ag: AgendamentoArea, d: ReservaDetalhe | null): string {
    const mesmo = d && d.status === ag.status ? d : null;
    const nome = mesmo ? mesmo.aprovado_por_nome ?? null : ag.status === 'aprovado' ? this.aprovadaPor(ag) : null;
    const em = mesmo?.aprovado_em ? ` em ${mesmo.aprovado_em}` : '';
    switch (ag.status) {
      case 'pendente':
        return `Aguardando aprovação desde ${ag.data_criacao}`;
      case 'aprovado':
        if (nome) return `Aprovada por ${nome}${em}`;
        return mesmo ? 'Aprovada na criação (sem decisão manual)' : 'Aprovada';
      case 'recusado':
        return nome ? `Recusada por ${nome}${em}` : 'Recusada';
      case 'cancelado':
        // Marcadores gravados só no cancelamento: nunca viram nome de pessoa.
        if (nome === 'Cancelado pelo Morador') return `Cancelada pelo morador${em}`;
        if (nome === 'Cancelado pelo Síndico') return `Cancelada pelo síndico${em}`;
        // O nome gravado é de quem cancelou quando a última escrita foi a decisão (mesmo minuto em
        // aprovado_em e updated_at) ou quando veio com motivo; senão é o de uma decisão anterior.
        if (nome && (mesmo?.motivo_recusa || (!!mesmo?.aprovado_em && mesmo.aprovado_em === mesmo.atualizado_em))) {
          return `Cancelada por ${nome}${em}`;
        }
        return mesmo?.atualizado_em ? `Cancelada em ${mesmo.atualizado_em}` : 'Cancelada';
      default:
        return ag.status;
    }
  }

  /** Janela em que o facial do espaço deixa os moradores da unidade entrar (a da reserva, sem margem). */
  janelaFacial(ag: AgendamentoArea): string {
    const fim = !ag.horaAte || ag.horaAte === '00:00' ? 'até o fim do dia (00:00)' : `às ${ag.horaAte}`;
    return `em ${ag.data}, das ${ag.horaDe} ${fim}`;
  }

  async excluirArea(id: number) {
    const ok = await this.confirm.ask({
      title: 'Excluir espaço',
      message: 'O espaço será removido com o histórico de reservas. Reservas por acontecer precisam ser canceladas antes.',
      confirmLabel: 'Excluir',
      variant: 'danger',
    });
    if (!ok) return;
    this.areaErro.set(null);
    this.api.removeArea(id).subscribe({
      next: () => this.areas.update(list => list.filter(a => a.id !== id)),
      error: (e) => this.areaErro.set(e?.error?.message ?? e?.message ?? 'Não foi possível excluir o espaço.'),
    });
  }

  // ---- Grade de horários (igual ao editor do app, new_area_social.dart) ----
  /** Espaço novo nasce SEM horários: quem define quando o morador pode reservar é o síndico. */
  private gradePadrao(): DiaGrade[] {
    return DIAS_DA_GRADE.map((nome) => ({ nome, horarios: [] }));
  }

  /** Atalho explícito: 08:00 às 22:00 em todos os dias (só quando o operador pede). */
  preencherHorarioComercial() {
    this.grade = DIAS_DA_GRADE.map((nome) => ({ nome, horarios: [{ horarioDe: '08:00', horarioAte: '22:00' }] }));
    this.gradeVaiNoPayload = true;
  }

  /** Há pelo menos um horário em algum dia (um espaço novo sem nenhum não abriria para reserva). */
  gradeTemHorario(): boolean {
    return this.grade.some((d) => d.horarios.length > 0);
  }

  /**
   * Espaço novo só exige horários quando há reserva (agendar): área de livre
   * acesso salva sem grade, sem inventar horários que ninguém escolheu.
   */
  exigeGradeParaSalvar(): boolean {
    return !this.areaEditando() && !!this.novaArea.agendar && !this.gradeTemHorario();
  }

  /** Grade vinda da API em 7 dias, cópia (editar não mexe no objeto da lista). */
  private gradeDe(horarios: unknown): DiaGrade[] {
    const dias = Array.isArray(horarios) ? horarios : [];
    return DIAS_DA_GRADE.map((padrao, i) => {
      const dia: any = dias[i];
      const nome = typeof dia?.nome === 'string' && dia.nome.trim().length >= 3 ? dia.nome.trim() : padrao;
      const blocos = Array.isArray(dia?.horarios) ? dia.horarios : [];
      return {
        nome,
        horarios: blocos
          .filter((b: any) => b && typeof b.horarioDe === 'string' && typeof b.horarioAte === 'string')
          .map((b: any) => ({ horarioDe: b.horarioDe, horarioAte: b.horarioAte })),
      };
    });
  }

  /** O campo de hora não mostra 24:00: aparece como 00:00. */
  horaNoCampo(hhmm: string): string {
    return hhmm === '24:00' ? '00:00' : hhmm;
  }

  /** 00:00 no fim é o fim do dia e é gravado como 24:00, como o app faz. */
  definirHora(dia: number, i: number, campo: 'horarioDe' | 'horarioAte', valor: string) {
    const bloco = this.grade[dia]?.horarios[i];
    if (!bloco) return;
    bloco[campo] = campo === 'horarioAte' && valor === '00:00' ? '24:00' : (valor ?? '');
    this.gradeVaiNoPayload = true;
  }

  /** Novo bloco começa no fim do último, com a mesma duração (até 6 h), sem passar da meia-noite. */
  adicionarBloco(dia: number) {
    const d = this.grade[dia];
    if (!d) return;
    this.gradeVaiNoPayload = true;
    const ultimo = d.horarios[d.horarios.length - 1];
    if (!ultimo) {
      d.horarios.push({ horarioDe: '08:00', horarioAte: '09:00' });
      return;
    }
    const ini = minutosDaGrade(ultimo.horarioDe);
    const fim = minutosDaGrade(ultimo.horarioAte);
    const duracao = ini !== null && fim !== null && fim - ini > 0 && fim - ini <= 360 ? fim - ini : 60;
    let novoIni = fim ?? 8 * 60;
    if (novoIni >= 1440) novoIni = 0;
    const novoFim = Math.min(novoIni + duracao, 1440);
    d.horarios.push({ horarioDe: hhmmDaGrade(novoIni), horarioAte: hhmmDaGrade(novoFim) });
  }

  removerBloco(dia: number, i: number) {
    this.grade[dia]?.horarios.splice(i, 1);
    this.gradeVaiNoPayload = true;
  }

  /** Primeiro problema da grade do dia, ou null. */
  erroDoDia(dia: number): string | null {
    const blocos = this.grade[dia]?.horarios ?? [];
    const lidos: { de: number; ate: number; txt: string }[] = [];
    for (const b of blocos) {
      const de = minutosDaGrade(b.horarioDe);
      const ate = minutosDaGrade(b.horarioAte);
      if (de === null || ate === null || de >= 1440) return 'Preencha o início e o fim de todos os horários.';
      const txt = `${this.horaNoCampo(b.horarioDe)}–${this.horaNoCampo(b.horarioAte)}`;
      if (ate < de) {
        return `${txt}: o fim precisa ser depois do início. Um horário não atravessa a meia-noite (use 00:00 como fim do dia).`;
      }
      if (ate === de) return `${txt}: o fim precisa ser depois do início.`;
      lidos.push({ de, ate, txt });
    }
    lidos.sort((a, b) => a.de - b.de);
    for (let i = 1; i < lidos.length; i++) {
      if (lidos[i].de < lidos[i - 1].ate) return `${lidos[i - 1].txt} e ${lidos[i].txt} se sobrepõem.`;
    }
    return null;
  }

  gradeValida(): boolean {
    return this.grade.every((_, i) => this.erroDoDia(i) === null);
  }

  abrirModalArea() {
    this.areaEditando.set(null);
    this.grade = this.gradePadrao();
    this.gradeVaiNoPayload = true;
    this.novaArea = { nome: '', capacidade: null, imagem: '', agendar: true, autorizacao: true, exige_confirmacao: false, regras: '' };
    this.fotoPreview.set(null);
    this.fotoNome.set(null);
    this.fotoErro.set(null);
    this.modoUrl.set(false);
    this.salvando.set(false);
    this.modalAberto.set(true);
  }

  abrirModalEditarArea(area: AreaSocial) {
    this.areaEditando.set(area);
    this.grade = this.gradeDe(area.horarios);
    // Sem `horarios` na listagem, a chave fica fora do payload (a API preserva
    // a coluna) até alguém mexer na grade.
    this.gradeVaiNoPayload = Array.isArray(area.horarios);
    this.novaArea = {
      id: area.id,
      nome: area.nome,
      capacidade: area.capacidade || null,
      limite_mensal_apto: area.limite_mensal_apto || null,
      imagem: area.imagem || '',
      agendar: area.precisa_agendar === 1,
      autorizacao: area.precisa_autorizacao === 1,
      exige_confirmacao: area.exige_confirmacao === 1,
      regras: area.regras || ''
    };
    this.fotoPreview.set(area.imagem || null);
    this.fotoNome.set(area.imagem ? 'Imagem Atual' : null);
    this.fotoErro.set(null);
    const isUrl = !!area.imagem && area.imagem.startsWith('http');
    this.modoUrl.set(isUrl);
    this.salvando.set(false);
    this.modalAberto.set(true);
  }

  fecharModal() {
    this.modalAberto.set(false);
    this.areaEditando.set(null);
  }

  /** Lê o arquivo escolhido, valida e gera o preview/base64 enviado ao backend. */
  onFotoSelecionada(event: Event) {
    this.fotoErro.set(null);
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.fotoErro.set('Selecione um arquivo de imagem (JPG, PNG, WEBP...).');
      input.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.fotoErro.set('Imagem maior que 5MB. Comprima e tente novamente.');
      input.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => this.fotoErro.set('Falha ao ler o arquivo.');
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      this.novaArea.imagem = dataUrl; // backend faz o upload e troca pela URL final
      this.fotoPreview.set(dataUrl);
      this.fotoNome.set(file.name);
    };
    reader.readAsDataURL(file);
    input.value = '';
  }

  removerFoto() {
    this.novaArea.imagem = '';
    this.fotoPreview.set(null);
    this.fotoNome.set(null);
    this.fotoErro.set(null);
  }

  alternarModoImagem() {
    this.modoUrl.update(v => !v);
    // ao trocar de modo, limpa o que estava preenchido para evitar confusão
    this.removerFoto();
  }

  salvarArea() {
    if (this.salvando() || !this.gradeValida()) return;
    if (this.exigeGradeParaSalvar()) return;
    this.salvando.set(true);

    const payload = {
      ...(this.areaEditando() ? { id: this.areaEditando()?.id } : {}),
      nome: this.novaArea.nome,
      capacidade: this.novaArea.capacidade,
      limite_mensal_apto: this.novaArea.limite_mensal_apto || null,
      imagem: this.novaArea.imagem || 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?w=600',
      agendar: this.novaArea.agendar ? 1 : 0,
      autorizacao: this.novaArea.autorizacao ? 1 : 0,
      exige_confirmacao: this.novaArea.exige_confirmacao ? 1 : 0,
      regras: this.novaArea.regras || '',
      // Grade do editor, no formato do app. Edição de espaço cuja listagem não
      // trouxe `horarios`: sem mexer, a chave é OMITIDA — a API preserva a
      // coluna quando o campo está ausente (mandar um default apagava a grade
      // real da área).
      ...(this.gradeVaiNoPayload
        ? {
            horarios: this.grade.map((d) => ({
              nome: d.nome,
              horarios: d.horarios.map((b) => ({ horarioDe: b.horarioDe, horarioAte: b.horarioAte })),
            })),
          }
        : {}),
      // `precisa_pagamento` não é editável nesta tela: a chave fica de fora
      // para a API manter o valor já configurado (antes ela era gravada como
      // 0 a cada salvamento, desligando a cobrança sem ninguém pedir).
    };

    const request = this.areaEditando()
      ? this.api.updateArea(payload)
      : this.api.insertArea(payload);

    request.subscribe({
      next: () => {
        this.salvando.set(false);
        this.fecharModal();
        this.carregarDados();
      },
      error: (e) => {
        this.salvando.set(false);
        this.fotoErro.set(`Falha ao salvar: ${e?.error?.message ?? e?.message ?? 'erro'}`);
      },
    });
  }

  // ==========================================
  // RESERVA EM NOME DO MORADOR (síndico/porteiro)
  // ==========================================
  abrirModalReserva(area: AreaSocial) {
    this.areaReserva.set(area);
    this.novaReserva = { id_apartamento: null, data: '', horaDe: '', horaAte: '', convidados: null };
    this.buscaApto.set('');
    this.reservaErro.set(null);
    this.reservaSucesso.set(false);
    this.reservando.set(false);
    this.modalReserva.set(true);

    // Agenda da área: mostra no modal o que já ocupa o dia escolhido, em vez de
    // o funcionário só descobrir o conflito ao confirmar.
    this.agendaArea.set([]);
    this.agendaErro.set(null);
    this.api.getArea(area.id).subscribe({
      next: (d) => this.agendaArea.set(Array.isArray(d?.agendamentos) ? d.agendamentos : []),
      error: (e) => this.agendaErro.set(
        'Não foi possível carregar os horários ocupados: ' + (e?.error?.message ?? e?.message ?? 'erro'),
      ),
    });

    // Carrega a lista de apartamentos só na primeira abertura.
    if (this.apartamentos().length === 0) {
      this.apartamentosCarregando.set(true);
      this.apartamentosApi.list().subscribe({
        next: (list) => {
          this.apartamentos.set(list);
          this.apartamentosCarregando.set(false);
        },
        error: () => {
          this.apartamentosCarregando.set(false);
          this.reservaErro.set('Não foi possível carregar os apartamentos.');
        },
      });
    }
  }

  fecharModalReserva() {
    this.modalReserva.set(false);
  }

  /** Reservas da área (do `get`), com data dd/mm/aaaa. */
  readonly agendaArea = signal<{ data: string; horaDe: string; horaAte: string; status: string; bloco?: string; apto?: string }[]>([]);
  readonly agendaErro = signal<string | null>(null);

  /** Pendentes e aprovadas no dia escolhido no modal (as que ocupam o horário). */
  ocupadosNoDia() {
    const data = this.novaReserva.data; // YYYY-MM-DD
    if (!data) return [];
    const [a, m, d] = data.split('-');
    const dataBr = `${d}/${m}/${a}`;
    return this.agendaArea()
      .filter(x => x.data === dataBr && (x.status === 'pendente' || x.status === 'aprovado'))
      .sort((x, y) => x.horaDe.localeCompare(y.horaDe));
  }

  selecionarApto(id: number) {
    this.novaReserva.id_apartamento = id;
  }

  // ---- Predefinições de data ----
  /** Atalhos de data: 0 = hoje, 1 = amanhã, ou próximo sábado. */
  private toInputDate(d: Date): string {
    return diaSaoPaulo(d);
  }

  definirDataRelativa(diasAdiante: number) {
    this.novaReserva.data = somarDiasSaoPaulo(Date.now(), diasAdiante);
  }

  /** Próximo sábado (se hoje for sábado, pega o da semana seguinte). */
  definirProximoSabado() {
    const diff = (6 - diaDaSemanaSaoPaulo() + 7) % 7 || 7;
    this.novaReserva.data = somarDiasSaoPaulo(Date.now(), diff);
  }

  /** Marca o chip de data relativa ativo (compara com hoje/amanhã/etc). */
  dataRelativaAtiva(diasAdiante: number): boolean {
    return this.novaReserva.data === somarDiasSaoPaulo(Date.now(), diasAdiante);
  }

  // ---- Predefinições de horário ----
  /** Períodos prontos mais usados para reserva de espaços. */
  readonly periodosPreset: { label: string; de: string; ate: string }[] = [
    { label: 'Manhã', de: '08:00', ate: '12:00' },
    { label: 'Tarde', de: '14:00', ate: '18:00' },
    { label: 'Noite', de: '18:00', ate: '22:00' },
    { label: 'Dia todo', de: '08:00', ate: '22:00' },
  ];

  definirPeriodo(de: string, ate: string) {
    this.novaReserva.horaDe = de;
    this.novaReserva.horaAte = ate;
  }

  periodoAtivo(de: string, ate: string): boolean {
    return this.novaReserva.horaDe === de && this.novaReserva.horaAte === ate;
  }

  /** A partir do início escolhido, define o término somando X horas. */
  definirDuracao(horas: number) {
    const inicio = this.novaReserva.horaDe || '08:00';
    this.novaReserva.horaDe = inicio;
    const fim = Math.min(this.minutos(inicio) + horas * 60, 23 * 60 + 59);
    const h = String(Math.floor(fim / 60)).padStart(2, '0');
    const m = String(fim % 60).padStart(2, '0');
    this.novaReserva.horaAte = `${h}:${m}`;
  }

  /** Valida o formulário de reserva antes de habilitar o envio. */
  reservaValida(): boolean {
    const r = this.novaReserva;
    if (!r.id_apartamento || !r.data || !r.horaDe || !r.horaAte) return false;
    if (this.convidadosAcimaDaCapacidade()) return false;
    // hora fim deve ser maior que hora início
    return this.minutos(r.horaAte) > this.minutos(r.horaDe) && !this.reservaNoPassado();
  }

  /** Mais convidados que a capacidade do espaço: a API recusaria depois, então o botão já nasce desabilitado. */
  convidadosAcimaDaCapacidade(): boolean {
    const cap = Number(this.areaReserva()?.capacidade) || 0;
    const n = Number(this.novaReserva.convidados) || 0;
    return cap > 0 && n > cap;
  }

  /** Data de hoje no formato do input (limite mínimo do calendário). */
  hojeInput(): string {
    return this.toInputDate(new Date());
  }

  /** Dia anterior a hoje, ou hoje com término já passado. */
  reservaNoPassado(): boolean {
    const r = this.novaReserva;
    if (!r.data) return false;
    const hoje = this.hojeInput();
    if (r.data < hoje) return true;
    if (r.data > hoje || !r.horaAte) return false;
    return this.minutos(r.horaAte) <= minutosDoDiaSaoPaulo();
  }

  private minutos(hhmm: string): number {
    const [h, m] = (hhmm ?? '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  salvarReserva() {
    if (this.reservando() || !this.reservaValida()) return;
    const area = this.areaReserva();
    if (!area) return;

    this.reservando.set(true);
    this.reservaErro.set(null);

    // O input nativo entrega YYYY-MM-DD; o backend espera DD/MM/YYYY.
    const [ano, mes, dia] = this.novaReserva.data.split('-');
    const dataBr = `${dia}/${mes}/${ano}`;

    const payload = {
      id_area_social: area.id,
      id_apartamento: this.novaReserva.id_apartamento,
      data: dataBr,                        // DD/MM/YYYY
      horaDe: this.novaReserva.horaDe,     // HH:mm
      horaAte: this.novaReserva.horaAte,   // HH:mm
      convidados: this.novaReserva.convidados || null,
    };

    this.api.insertAgendamento(payload).subscribe({
      next: () => {
        this.reservando.set(false);
        this.reservaSucesso.set(true);
        this.carregarDados();
        // Fecha após um instante mostrando o sucesso.
        setTimeout(() => this.modalReserva.set(false), 1200);
      },
      error: (e) => {
        this.reservando.set(false);
        this.reservaErro.set(e?.error?.message ?? e?.message ?? 'Falha ao criar a reserva.');
      },
    });
  }
}
