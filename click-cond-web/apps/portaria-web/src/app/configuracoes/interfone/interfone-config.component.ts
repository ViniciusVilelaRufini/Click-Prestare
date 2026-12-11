import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, catchError, forkJoin, of } from 'rxjs';
import {
  AlarmeDoDia,
  CandidatoResponsavel,
  ConfigInterfone,
  ConfigResponsaveis,
  ConfigInterfoneEdicao,
  EstadoAlarmeResponsavel,
  FacialInterfone,
  FaixaAgendaPortaria,
  InterfoneApi,
  MonitorInterfone,
  PorteiroInterfone,
  RamalUnidade,
  ResultadoConfigFacial,
  ResponsavelEntrada,
} from '../../interfone/interfone.api';
import { horaSaoPaulo } from '../../core/sao-paulo-time';
import { ConfirmService } from '../../shared/confirm.service';
import { ToastService } from '../../shared/toast.service';

export type ProblemaRamal = 'duplicado' | 'invalido' | 'pendente' | 'sem_numero' | null;

/** Linha editável da seção "Responsáveis de plantão" (dia todo = sem horário). */
export interface LinhaResponsavel {
  id_user: number;
  nome: string;
  papel: string;
  emergencia: boolean;
  condominio: boolean;
  sem_resposta: boolean;
  alarmes: boolean;
  dias: string;
  diaTodo: boolean;
  inicio: string;
  fim: string;
  ativo: boolean;
  /** A API marcou que a pessoa não está mais ligada ao condomínio: a linha avisa e o salvar espera a remoção. */
  semVinculo: boolean;
  /** Alarme de plantão no celular (null = pessoa recém-adicionada ou API antiga: não mostra nada). */
  alarmeEstado: EstadoAlarmeResponsavel | null;
}

/** Texto e cor do estado do alarme de cada responsável (o síndico vê quem não vai acordar). */
export const ESTADO_ALARME: Record<EstadoAlarmeResponsavel, { rotulo: string; dot: string }> = {
  pronto: { rotulo: 'Alarme: pronto', dot: 'ps-dot-ok' },
  falta_permissao: { rotulo: 'Alarme: falta permissão no celular', dot: 'ps-dot-warn' },
  app_antigo: { rotulo: 'App antigo: só aviso comum', dot: 'ps-dot-warn' },
  sem_app: { rotulo: 'Sem app', dot: 'ps-dot-danger' },
};

const CANAL_TOQUE: Record<string, string> = {
  alarme: 'alarme no celular',
  push: 'aviso comum',
  email: 'e-mail',
  fim: 'aviso de encerramento',
  retoque: 'toque repetido',
};
const RESULTADO_TOQUE: Record<string, string> = {
  ok: '',
  falha: 'falhou',
  sem_app: 'sem app',
  // O teto por pessoa manda o aviso comum de hoje no lugar do alarme (R2).
  teto: 'limite atingido — aviso comum',
  enviando: 'enviando',
};
const FIM_ALARME: Record<string, string> = {
  ciente: 'Ciente',
  esgotado: 'Ninguém confirmou',
  resolvido: 'Visto no console',
  cancelado: 'A causa sumiu',
};

/** Uma linha do tempo do alarme, pronta para a tela. */
export interface ToqueNaTela {
  hora: string;
  nome: string;
  /** Evento da pessoa (ex.: "Fulano disse que não pode"): a linha mostra só ele, sem canal nem resultado. */
  evento: string | null;
  canal: string;
  resultado: string;
}

/** Situação curta do alarme: "Tocando", "Ciente: Fulano" ou o motivo do encerramento. */
export function situacaoDoAlarme(a: Pick<AlarmeDoDia, 'estado' | 'ciente_nome' | 'encerrado_motivo'>): { texto: string; dot: string } {
  if (a.estado === 'tocando') return { texto: 'Tocando', dot: 'ps-dot-danger ps-dot-pulse' };
  if (a.ciente_nome) return { texto: `Ciente: ${a.ciente_nome}`, dot: 'ps-dot-ok' };
  const fim = FIM_ALARME[a.encerrado_motivo ?? ''] ?? 'Encerrado';
  return { texto: fim, dot: a.encerrado_motivo === 'esgotado' ? 'ps-dot-warn' : 'ps-dot-ink' };
}

export function toquesNaTela(a: Pick<AlarmeDoDia, 'toques'>): ToqueNaTela[] {
  return (Array.isArray(a.toques) ? a.toques : [])
    .slice()
    .sort((x, y) => Date.parse(x.criado_em) - Date.parse(y.criado_em))
    .map((t) => {
      const nome = t.nome?.trim() || 'Responsável';
      const hora = horaSaoPaulo(t.criado_em);
      // "Não posso" não é um toque: é a resposta da pessoa (o núcleo grava canal 'nao_posso').
      if (t.canal === 'nao_posso') return { hora, nome, evento: `${nome} disse que não pode`, canal: '', resultado: '' };
      // Valor que o console ainda não conhece não aparece cru: rótulo neutro.
      return {
        hora,
        nome,
        evento: null,
        canal: CANAL_TOQUE[t.canal] ?? 'aviso',
        resultado: RESULTADO_TOQUE[t.resultado] ?? 'outro resultado',
      };
    });
}

export const PAPEIS_RESPONSAVEL: { valor: string; rotulo: string }[] = [
  { valor: 'sindico', rotulo: 'Síndico' },
  { valor: 'subsindico', rotulo: 'Subsíndico' },
  { valor: 'zelador', rotulo: 'Zelador' },
  { valor: 'administradora', rotulo: 'Administradora' },
  { valor: 'seguranca', rotulo: 'Segurança' },
  { valor: 'outro', rotulo: 'Outro' },
];
/** Letras dos botões de dia, de domingo a sábado. */
export const DIAS_LETRAS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const DIAS_NOMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const RAMAL_VALIDO = /^\d{1,10}$/;

/**
 * Situação de cada ramal com as edições da tela. `duplicado` = o mesmo número em duas unidades; `invalido` = não é
 * só dígitos (1–10); `pendente` = unidade sem ramal e sem sugestão (o número colide e o síndico precisa escolher); `sem_numero` = unidade sem dígitos (ex.: "Cobertura"), só informativo.
 * Só `duplicado` e `invalido` bloqueiam o salvar (ver bloqueiaSalvar): ramal vazio grava vazio e a unidade só não
 * recebe chamadas até ter um número.
 */
export function analisarRamais(itens: RamalUnidade[], edicoes: Record<number, string>): Map<number, ProblemaRamal> {
  const valor = (i: RamalUnidade) => (edicoes[i.id_apartamento] ?? i.ramal ?? '').trim();
  const contagem = new Map<string, number>();
  for (const i of itens) {
    const v = valor(i);
    if (v) contagem.set(v, (contagem.get(v) ?? 0) + 1);
  }
  const res = new Map<number, ProblemaRamal>();
  for (const i of itens) {
    const v = valor(i);
    let p: ProblemaRamal = null;
    if (v && !RAMAL_VALIDO.test(v)) p = 'invalido';
    else if (v && (contagem.get(v) ?? 0) > 1) p = 'duplicado';
    else if (!v && !i.sugestao) p = i.conflito ? 'pendente' : 'sem_numero';
    res.set(i.id_apartamento, p);
  }
  return res;
}

/** Ramal preenchido repetido ou inválido: não dá para gravar. Unidade sem ramal não bloqueia. */
export function bloqueiaSalvar(p: ProblemaRamal): boolean {
  return p === 'duplicado' || p === 'invalido';
}

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** Agenda da central agrupada por dia, na ordem da semana (só dias com faixa). */
export function agendaPorDia(agenda: FaixaAgendaPortaria[] | null | undefined): { dia: string; faixas: FaixaAgendaPortaria[] }[] {
  const lista = Array.isArray(agenda) ? agenda : [];
  return DIAS_SEMANA.map((dia, d) => ({
    dia,
    faixas: lista.filter((f) => f.dia_semana === d).sort((a, b) => a.inicio.localeCompare(b.inicio)),
  })).filter((g) => g.faixas.length > 0);
}

/** Toca para: todos os porteiros (padrão) ou só os logins escolhidos (condomínio com duas portarias). */
export type ModoPorteiros = 'todos' | 'escolhidos';

interface EdicaoFacial {
  habilitado: boolean;
  blocos: string;
  dtmf: string;
  modoPorteiros: ModoPorteiros;
  porteiros: number[];
}

const MSG_PROBLEMA: Record<Exclude<ProblemaRamal, null>, string> = {
  duplicado: 'Conflito: número repetido',
  invalido: 'Só números (até 10)',
  pendente: 'Conflito: defina o ramal',
  sem_numero: 'Sem número: defina o ramal',
};

/**
 * Aba "Interfone" das Configurações (síndico, só com o módulo contratado): liga/desliga e tempos, faciais que
 * chamam (blocos, DTMF, dados para o instalador, lista telefônica, nova senha), ramais das unidades e monitores IP.
 * Toda alteração vai para o log de auditoria pela API.
 */
@Component({
  selector: 'app-interfone-config',
  standalone: true,
  host: { class: 'block' },
  templateUrl: './interfone-config.component.html',
})
export class InterfoneConfigComponent implements OnInit {
  private readonly api = inject(InterfoneApi);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly carregado = signal(false);
  readonly erroCarga = signal<string | null>(null);

  // ===== Módulo =====
  readonly ativo = signal(false);
  readonly toqueApto = signal(30);
  readonly transferir = signal(true);
  readonly toquePortaria = signal(45);
  /** Central Prestare: bloco só leitura com a agenda; "transferir" travado (incluído no contrato). */
  readonly centralContratada = signal(false);
  readonly transferirTravado = signal(false);
  readonly agendaCentral = signal<{ dia: string; faixas: FaixaAgendaPortaria[] }[]>([]);
  readonly salvandoConfig = signal(false);
  readonly erroConfig = signal<string | null>(null);

  // ===== Faciais =====
  readonly faciais = signal<FacialInterfone[]>([]);
  readonly edFacial = signal<Record<number, EdicaoFacial>>({});
  readonly salvandoFacial = signal<number | null>(null);
  readonly senhaVisivel = signal<Record<number, boolean>>({});
  /** "Configurar automaticamente" (Intelbras): qual facial está rodando e o último resultado de cada um. */
  readonly configurando = signal<number | null>(null);
  readonly resultadoConfig = signal<Record<number, { ok: boolean; texto: string }>>({});
  /** Logins de portaria ativos (o "Toca para"); null = ainda carregando; erro = não carregou. */
  readonly porteiros = signal<PorteiroInterfone[] | null>(null);
  readonly erroPorteiros = signal(false);
  /** "Porteiros escolhidos" só com a lista carregada e ao menos um login ativo. */
  readonly podeEscolherPorteiros = computed(() => !this.erroPorteiros() && (this.porteiros()?.length ?? 0) > 0);

  // ===== Ramais =====
  readonly ramais = signal<RamalUnidade[]>([]);
  readonly edRamal = signal<Record<number, string>>({});
  readonly salvandoRamais = signal(false);
  readonly erroRamais = signal<string | null>(null);
  readonly problemas = computed(() => analisarRamais(this.ramais(), this.edRamal()));
  /** "N a resolver": só o que impede salvar (ramal preenchido repetido ou inválido). */
  readonly totalProblemas = computed(() => [...this.problemas().values()].filter(bloqueiaSalvar).length);
  /** "M sem ramal" (informativo): unidades que ficam sem receber chamadas. */
  readonly totalSemRamal = computed(() => this.ramais().filter((r) => !this.valorRamal(r).trim()).length);
  readonly mudancasRamais = computed(() => {
    const ed = this.edRamal();
    return this.ramais()
      .filter((r) => r.id_apartamento in ed && (ed[r.id_apartamento].trim() || null) !== (r.ramal ?? null))
      .map((r) => ({ id_apartamento: r.id_apartamento, ramal: ed[r.id_apartamento].trim() || null }));
  });
  readonly podeSalvarRamais = computed(
    () => !this.salvandoRamais() && this.totalProblemas() === 0 && this.mudancasRamais().length > 0,
  );

  // ===== Monitores =====
  readonly monitores = signal<MonitorInterfone[]>([]);
  readonly novoMonitorApto = signal<number | null>(null);
  readonly novoMonitorNome = signal('');
  readonly salvandoMonitor = signal(false);
  readonly senhaMonitorVisivel = signal<Record<number, boolean>>({});

  // ===== Responsáveis de plantão =====
  readonly diasLetras = DIAS_LETRAS;
  readonly diasNomes = DIAS_NOMES;
  readonly papeis = PAPEIS_RESPONSAVEL;
  readonly responsaveis = signal<LinhaResponsavel[]>([]);
  readonly usandoPadrao = signal(false);
  readonly padraoResponsaveis = signal<ConfigResponsaveis['padrao']>([]);
  readonly candidatos = signal<CandidatoResponsavel[]>([]);
  /** false = carregando (ou falhou: ver erroResponsaveis); true = a lista chegou e a seção aparece. */
  readonly responsaveisCarregados = signal(false);
  readonly erroResponsaveis = signal(false);
  /** Só a lista de pessoas para adicionar falhou: a configuração salva aparece e dá para editar. */
  readonly erroCandidatos = signal(false);
  readonly salvandoResponsaveis = signal(false);
  readonly erroSalvarResponsaveis = signal<string | null>(null);
  /** Candidatos ainda fora da lista (um usuário só aparece uma vez). */
  readonly candidatosLivres = computed(() => {
    const usados = new Set(this.responsaveis().map((r) => r.id_user));
    return this.candidatos().filter((c) => !usados.has(c.id_user));
  });
  /**
   * Por que o salvar está desabilitado (a tela mostra ao lado do botão); null = pode salvar. Quem perdeu o
   * vínculo bloqueia porque a API recusa a lista inteira com ele.
   */
  readonly motivoNaoSalvarResponsaveis = computed<string | null>(() => {
    const linhas = this.responsaveis();
    if (linhas.some((r) => r.semVinculo)) return 'Remova quem está sem vínculo com o condomínio para salvar.';
    if (!linhas.every((r) => r.dias.length > 0 && (r.diaTodo || (!!r.inicio && !!r.fim)))) {
      return 'Escolha ao menos um dia e o horário de início e fim de cada pessoa (ou marque o dia todo).';
    }
    return null;
  });
  readonly podeSalvarResponsaveis = computed(() => !this.salvandoResponsaveis() && this.motivoNaoSalvarResponsaveis() === null);

  // ===== Alarmes de hoje (alarme de plantão, últimas 24 h) =====
  readonly estadoAlarme = ESTADO_ALARME;
  /** null = carregando. */
  readonly alarmesHoje = signal<AlarmeDoDia[] | null>(null);
  readonly erroAlarmes = signal(false);
  readonly horaDe = horaSaoPaulo;
  readonly situacaoDoAlarme = situacaoDoAlarme;
  readonly toquesNaTela = toquesNaTela;

  ngOnInit(): void {
    const comPadrao = <T>(obs: Observable<T>, padrao: T): Observable<T> =>
      obs.pipe(
        catchError(() => {
          this.erroCarga.set('Parte das informações do interfone não carregou. Recarregue a página.');
          return of(padrao);
        }),
      );
    forkJoin({
      config: comPadrao<ConfigInterfone | null>(this.api.config(), null),
      faciais: comPadrao<FacialInterfone[]>(this.api.faciais(), []),
      ramais: comPadrao<RamalUnidade[]>(this.api.ramais(), []),
      monitores: comPadrao<MonitorInterfone[]>(this.api.monitores(), []),
    }).subscribe(({ config, faciais, ramais, monitores }) => {
      if (config) this.aplicarConfig(config);
      this.aplicarFaciais(faciais);
      this.ramais.set(Array.isArray(ramais) ? ramais : []);
      this.monitores.set(Array.isArray(monitores) ? monitores : []);
      this.carregado.set(true);
    });
    // À parte do forkJoin: sem a lista de logins o resto da tela carrega (o facial só não deixa escolher).
    this.api.porteiros().subscribe({
      next: (lista) => this.porteiros.set(Array.isArray(lista) ? lista : []),
      error: () => {
        this.porteiros.set([]);
        this.erroPorteiros.set(true);
      },
    });
    // Também à parte: se falhar, só esta seção avisa. Sem os candidatos, a lista salva aparece mesmo assim
    // (só o "Adicionar pessoa" avisa que não carregou).
    const candidatos = this.api.candidatosResponsaveis().pipe(
      catchError(() => {
        this.erroCandidatos.set(true);
        return of<CandidatoResponsavel[]>([]);
      }),
    );
    forkJoin({ cfg: this.api.responsaveis(), cands: candidatos }).subscribe({
      next: ({ cfg, cands }) => {
        this.candidatos.set(Array.isArray(cands) ? cands : []);
        this.aplicarResponsaveis(cfg);
        this.responsaveisCarregados.set(true);
      },
      error: () => this.erroResponsaveis.set(true),
    });
    // Também à parte: sem a lista de alarmes, os responsáveis continuam editáveis.
    this.api.alarmesDoDia().subscribe({
      next: (lista) => this.alarmesHoje.set(Array.isArray(lista) ? lista : []),
      error: () => this.erroAlarmes.set(true),
    });
  }

  // ===================== Responsáveis de plantão =====================

  private aplicarResponsaveis(c: ConfigResponsaveis): void {
    this.usandoPadrao.set(!!c.usando_padrao);
    this.padraoResponsaveis.set(Array.isArray(c.padrao) ? c.padrao : []);
    this.responsaveis.set(
      (Array.isArray(c.itens) ? c.itens : [])
        .slice()
        .sort((a, b) => a.ordem - b.ordem)
        .map((i) => ({
          id_user: i.id_user,
          nome: i.nome,
          papel: i.papel,
          emergencia: i.emergencia,
          condominio: i.condominio,
          sem_resposta: i.sem_resposta,
          alarmes: i.alarmes,
          dias: i.dias,
          diaTodo: !i.hora_inicio && !i.hora_fim,
          inicio: i.hora_inicio ?? '',
          fim: i.hora_fim ?? '',
          ativo: i.ativo,
          semVinculo: i.sem_vinculo === true,
          alarmeEstado: i.alarme_estado ?? null,
        })),
    );
  }

  /** Junta o candidato à lista com os padrões de uma pessoa nova: tudo menos "morador não atende", o dia todo. */
  adicionarResponsavel(idUser: number): void {
    const c = this.candidatos().find((x) => x.id_user === idUser);
    if (!c || this.responsaveis().some((r) => r.id_user === idUser)) return;
    this.responsaveis.update((l) => [
      ...l,
      {
        id_user: c.id_user,
        nome: c.nome,
        papel: c.papel_sugerido === 'sindico' ? 'sindico' : 'outro',
        emergencia: true,
        condominio: true,
        sem_resposta: false,
        alarmes: true,
        dias: '0123456',
        diaTodo: true,
        inicio: '',
        fim: '',
        ativo: true,
        semVinculo: false,
        alarmeEstado: null,
      },
    ]);
  }

  unidadeDoCandidato(idUser: number): string {
    return this.candidatos().find((c) => c.id_user === idUser)?.unidade ?? '';
  }

  editarResponsavel(i: number, parcial: Partial<LinhaResponsavel>): void {
    this.responsaveis.update((l) => l.map((r, k) => (k === i ? { ...r, ...parcial } : r)));
  }

  alternarDia(i: number, dia: number): void {
    const atual = this.responsaveis()[i]?.dias ?? '';
    const c = String(dia);
    const novo = (atual.includes(c) ? atual.replace(c, '') : atual + c).split('').sort().join('');
    this.editarResponsavel(i, { dias: novo });
  }

  moverResponsavel(i: number, delta: number): void {
    const j = i + delta;
    this.responsaveis.update((l) => {
      if (j < 0 || j >= l.length) return l;
      const novo = l.slice();
      [novo[i], novo[j]] = [novo[j], novo[i]];
      return novo;
    });
  }

  async removerResponsavel(i: number): Promise<void> {
    const r = this.responsaveis()[i];
    if (!r) return;
    const ok = await this.confirm.ask({
      title: 'Remover responsável?',
      message: `"${r.nome}" deixa de ser chamado pela portaria virtual depois que você salvar.`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;
    this.responsaveis.update((l) => l.filter((_, k) => k !== i));
  }

  async salvarResponsaveis(): Promise<void> {
    if (!this.podeSalvarResponsaveis()) return;
    // 11/12 (F34): a API trata a lista salva como "configurado" e os síndicos padrão deixam de receber; se
    // ninguém ativo fica com Emergência (ou Alarmes), o pedido de socorro não teria a quem chegar. Lista vazia
    // volta ao padrão e não entra aqui. Sem ninguém a avisar, salva direto (síncrono, como sempre foi).
    const faltam = this.destinosSemCobertura();
    if (faltam) {
      const ok = await this.confirm.ask({
        title: 'Ninguém para receber?',
        message: `Ninguém ficará recebendo ${faltam}. A portaria virtual não terá a quem chamar quando alguém pedir socorro.`,
        confirmLabel: 'Salvar mesmo assim',
        variant: 'danger',
      });
      if (!ok) return;
    }
    this.enviarResponsaveis();
  }

  /** "emergências", "alarmes" ou "emergências e alarmes" quando nenhuma linha ativa os recebe; null se está coberto ou a lista é vazia. */
  private destinosSemCobertura(): string | null {
    const ativos = this.responsaveis().filter((r) => r.ativo);
    if (this.responsaveis().length === 0) return null;
    const faltas: string[] = [];
    if (!ativos.some((r) => r.emergencia)) faltas.push('emergências');
    if (!ativos.some((r) => r.alarmes)) faltas.push('alarmes');
    return faltas.length ? faltas.join(' e ') : null;
  }

  private enviarResponsaveis(): void {
    const itens: ResponsavelEntrada[] = this.responsaveis().map((r, ordem) => ({
      id_user: r.id_user,
      papel: r.papel,
      ordem,
      emergencia: r.emergencia,
      condominio: r.condominio,
      sem_resposta: r.sem_resposta,
      alarmes: r.alarmes,
      dias: r.dias,
      hora_inicio: r.diaTodo ? null : r.inicio,
      hora_fim: r.diaTodo ? null : r.fim,
      ativo: r.ativo,
    }));
    this.salvandoResponsaveis.set(true);
    this.erroSalvarResponsaveis.set(null);
    this.api.salvarResponsaveis(itens).subscribe({
      next: (c) => {
        this.salvandoResponsaveis.set(false);
        if (c) this.aplicarResponsaveis(c);
        this.toast.success('Responsáveis de plantão salvos.');
      },
      error: (e: HttpErrorResponse) => {
        this.salvandoResponsaveis.set(false);
        const m = mensagem(e) ?? 'Não foi possível salvar os responsáveis.';
        this.erroSalvarResponsaveis.set(m);
        this.toast.error(m);
      },
    });
  }

  // ===================== Módulo =====================

  salvarConfig(): void {
    if (this.salvandoConfig()) return;
    const apto = Number(this.toqueApto());
    const portaria = Number(this.toquePortaria());
    if (!Number.isInteger(apto) || apto < 15 || apto > 60) {
      this.erroConfig.set('O toque no apartamento deve ficar entre 15 e 60 segundos.');
      return;
    }
    if (!Number.isInteger(portaria) || portaria < 15 || portaria > 120) {
      this.erroConfig.set('O toque na portaria deve ficar entre 15 e 120 segundos.');
      return;
    }
    this.erroConfig.set(null);
    this.salvandoConfig.set(true);
    const dados: ConfigInterfoneEdicao = { ativo: this.ativo(), toque_apto_s: apto, toque_portaria_s: portaria };
    if (!this.transferirTravado()) dados.transferir = this.transferir();
    this.api
      .salvarConfig(dados)
      .subscribe({
        next: (c) => {
          this.salvandoConfig.set(false);
          if (c) this.aplicarConfig(c);
          this.toast.success('Interfone salvo.');
        },
        error: (e: HttpErrorResponse) => {
          this.salvandoConfig.set(false);
          this.erroConfig.set(mensagem(e) ?? 'Não foi possível salvar o interfone.');
        },
      });
  }

  numero(v: string): number {
    return v === '' ? NaN : Number(v);
  }

  private aplicarConfig(c: ConfigInterfone): void {
    this.ativo.set(!!c.ativo);
    this.toqueApto.set(Number(c.toque_apto_s) || 30);
    this.transferir.set(!!c.transferir || !!c.transferir_travado);
    this.toquePortaria.set(Number(c.toque_portaria_s) || 45);
    this.centralContratada.set(!!c.central_contratada);
    this.transferirTravado.set(!!c.transferir_travado);
    this.agendaCentral.set(c.central_contratada ? agendaPorDia(c.agenda) : []);
  }

  // ===================== Faciais =====================

  private aplicarFaciais(lista: FacialInterfone[]): void {
    const arr = Array.isArray(lista) ? lista : [];
    this.faciais.set(arr);
    const ed: Record<number, EdicaoFacial> = {};
    for (const f of arr) ed[f.id] = this.edicaoDe(f);
    this.edFacial.set(ed);
  }

  private edicaoDe(f: FacialInterfone): EdicaoFacial {
    const porteiros = Array.isArray(f.porteiros) ? f.porteiros.filter((id) => Number.isInteger(id)) : [];
    return {
      habilitado: !!f.habilitado,
      blocos: (f.blocos ?? []).join(', '),
      dtmf: f.dtmf ?? '',
      modoPorteiros: porteiros.length ? 'escolhidos' : 'todos',
      porteiros,
    };
  }

  editarFacial(id: number, campo: 'habilitado' | 'blocos' | 'dtmf', valor: string | boolean): void {
    this.edFacial.update((ed) => ({ ...ed, [id]: { ...ed[id], [campo]: valor } }));
  }

  /** Toca para: "Todos os porteiros" ou "Porteiros escolhidos" (a escolha anterior fica guardada na tela). */
  definirModoPorteiros(id: number, modo: ModoPorteiros): void {
    this.edFacial.update((ed) => ({ ...ed, [id]: { ...ed[id], modoPorteiros: modo } }));
  }

  marcarPorteiro(idFacial: number, idPorteiro: number, marcado: boolean): void {
    this.edFacial.update((ed) => {
      const atual = ed[idFacial]?.porteiros ?? [];
      const porteiros = marcado ? [...new Set([...atual, idPorteiro])] : atual.filter((id) => id !== idPorteiro);
      return { ...ed, [idFacial]: { ...ed[idFacial], porteiros } };
    });
  }

  salvarFacial(f: FacialInterfone): void {
    const ed = this.edFacial()[f.id];
    if (!ed || this.salvandoFacial() !== null) return;
    const blocos = ed.blocos.split(/[,;]/).map((b) => b.trim()).filter(Boolean);
    const dtmf = ed.dtmf.trim();
    if (dtmf && !/^[0-9*#]{1,10}$/.test(dtmf)) {
      this.toast.error('Comando DTMF: só números, * e # (até 10).');
      return;
    }
    // Só os logins que a lista ainda mostra (excluído/desativado sai sozinho). Lista fora (carregando ou com
    // erro): manda a escolha como veio da API, que confere de novo.
    const lista = this.porteiros();
    const ativos = new Set((lista ?? []).map((p) => p.id));
    const escolhidos = lista && !this.erroPorteiros() ? ed.porteiros.filter((id) => ativos.has(id)) : ed.porteiros;
    if (ed.modoPorteiros === 'escolhidos' && escolhidos.length === 0) {
      this.toast.error('Marque ao menos um porteiro ou escolha "Todos os porteiros".');
      return;
    }
    const porteiros = ed.modoPorteiros === 'escolhidos' ? escolhidos : null;
    this.salvandoFacial.set(f.id);
    this.api.salvarFacial(f.id, { habilitado: ed.habilitado, blocos: blocos.length ? blocos : null, dtmf: dtmf || null, porteiros }).subscribe({
      next: (novo) => {
        this.salvandoFacial.set(null);
        this.trocarFacial(novo ?? { ...f, habilitado: ed.habilitado, blocos: blocos.length ? blocos : null, dtmf: dtmf || null, porteiros });
        this.toast.success(`${f.nome}: salvo.`);
      },
      error: (e: HttpErrorResponse) => {
        this.salvandoFacial.set(null);
        this.toast.error(mensagem(e) ?? 'Não foi possível salvar o facial.');
      },
    });
  }

  async novaSenha(f: FacialInterfone): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Gerar nova senha?',
      message: `"${f.nome}" deixa de conectar à central até o instalador colocar a senha nova no aparelho.`,
      confirmLabel: 'Gerar nova senha',
      variant: 'danger',
    });
    if (!ok) return;
    this.api.novaSenhaFacial(f.id).subscribe({
      next: (r) => {
        const senha = typeof r?.senha === 'string' ? r.senha : null;
        if (!senha) {
          this.toast.error('A senha nova não veio. Recarregue a página antes de passar a senha ao instalador.');
          return;
        }
        // Só a senha muda; o facial é o da linha (a resposta não traz id).
        this.faciais.update((l) => l.map((x) => (x.id === f.id ? { ...x, senha } : x)));
        this.senhaVisivel.update((s) => ({ ...s, [f.id]: true }));
        this.toast.success('Senha nova gerada. Passe esta ao instalador.');
        this.copiar(senha);
      },
      error: (e: HttpErrorResponse) => this.toast.error(mensagem(e) ?? 'Não foi possível gerar a senha.'),
    });
  }

  configurarAutomatico(f: FacialInterfone, forcar = false): void {
    if (this.configurando() !== null) return;
    this.configurando.set(f.id);
    this.resultadoConfig.update((r) => {
      const { [f.id]: _antigo, ...resto } = r;
      return resto;
    });
    const fim = (ok: boolean, texto: string) => {
      this.configurando.set(null);
      this.resultadoConfig.update((r) => ({ ...r, [f.id]: { ok, texto } }));
    };
    const aplicar = () =>
      this.api.configurarFacial(f.id, forcar).subscribe({
        next: (r: ResultadoConfigFacial | null) => {
          if (r?.ok) {
            fim(true, textoDoResultado(r));
            return;
          }
          if (r?.erro === 'sip_de_outro_servidor' && !forcar) {
            this.configurando.set(null);
            void this.perguntarSubstituir(f, r.servidor_atual || 'outro servidor');
            return;
          }
          fim(false, r?.erro?.trim() || 'O agente não conseguiu configurar o facial.');
        },
        error: (e: HttpErrorResponse) => fim(false, mensagem(e) ?? 'Não foi possível configurar o facial agora.'),
      });
    // Com `forcar` a cópia já foi feita no primeiro clique (a API não aplica nada sem cópia de segurança).
    if (forcar) {
      aplicar();
      return;
    }
    this.api.copiaFacial(f.id).subscribe({
      next: (c) => (c?.ok ? aplicar() : fim(false, c?.erro?.trim() || 'Cópia de segurança não feita: nada foi aplicado.')),
      error: (e: HttpErrorResponse) => fim(false, mensagem(e) ?? 'Não foi possível fazer a cópia de segurança: nada foi aplicado.'),
    });
  }

  /** O facial já usa a conta SIP de outra central (a do instalador): só substitui com confirmação. */
  private async perguntarSubstituir(f: FacialInterfone, servidor: string): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Substituir a conta SIP do facial?',
      message: `"${f.nome}" já usa a conta SIP de ${servidor}. Substituir desliga o facial dessa central (a interfonia atual para de funcionar por ele).`,
      confirmLabel: 'Substituir',
      variant: 'danger',
    });
    if (ok) {
      this.configurarAutomatico(f, true);
      return;
    }
    this.resultadoConfig.update((r) => ({
      ...r,
      [f.id]: { ok: false, texto: `O facial usa a conta SIP de ${servidor}; nada foi alterado.` },
    }));
  }

  alternarSenha(id: number): void {
    this.senhaVisivel.update((s) => ({ ...s, [id]: !s[id] }));
  }

  alternarSenhaMonitor(id: number): void {
    this.senhaMonitorVisivel.update((s) => ({ ...s, [id]: !s[id] }));
  }

  baixarLista(f: FacialInterfone): void {
    this.api.listaTelefonica(f.id).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `lista-telefonica-${f.nome.replace(/[^\w-]+/g, '-').toLowerCase() || f.id}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: () => this.toast.error('Não foi possível baixar a lista telefônica.'),
    });
  }

  copiar(texto: string | number | null | undefined): void {
    const v = String(texto ?? '');
    if (!v) return;
    const clip = (globalThis.navigator as Navigator | undefined)?.clipboard;
    if (!clip?.writeText) {
      this.toast.error('O navegador não deixou copiar. Selecione e copie à mão.');
      return;
    }
    clip.writeText(v).then(
      () => this.toast.success('Copiado.'),
      () => this.toast.error('O navegador não deixou copiar. Selecione e copie à mão.'),
    );
  }

  private trocarFacial(novo: FacialInterfone): void {
    this.faciais.update((l) => l.map((x) => (x.id === novo.id ? novo : x)));
    this.edFacial.update((ed) => ({ ...ed, [novo.id]: this.edicaoDe(novo) }));
  }

  // ===================== Ramais =====================

  valorRamal(r: RamalUnidade): string {
    return this.edRamal()[r.id_apartamento] ?? r.ramal ?? '';
  }

  editarRamal(id: number, valor: string): void {
    this.edRamal.update((ed) => ({ ...ed, [id]: valor }));
    this.erroRamais.set(null);
  }

  problemaDe(r: RamalUnidade): ProblemaRamal {
    return this.problemas().get(r.id_apartamento) ?? null;
  }

  textoProblema(p: ProblemaRamal): string {
    return p ? MSG_PROBLEMA[p] : '';
  }

  bloqueia(p: ProblemaRamal): boolean {
    return bloqueiaSalvar(p);
  }

  aplicarSugestoes(): void {
    const ed = { ...this.edRamal() };
    for (const r of this.ramais()) {
      if (!this.valorRamal(r).trim() && r.sugestao) ed[r.id_apartamento] = r.sugestao;
    }
    this.edRamal.set(ed);
  }

  salvarRamais(): void {
    if (!this.podeSalvarRamais()) return;
    this.salvandoRamais.set(true);
    this.erroRamais.set(null);
    this.api.salvarRamais(this.mudancasRamais()).subscribe({
      next: (lista) => {
        this.salvandoRamais.set(false);
        if (Array.isArray(lista)) this.ramais.set(lista);
        this.edRamal.set({});
        this.toast.success('Ramais salvos.');
      },
      error: (e: HttpErrorResponse) => {
        this.salvandoRamais.set(false);
        this.erroRamais.set(mensagem(e) ?? 'Não foi possível salvar os ramais.');
      },
    });
  }

  // ===================== Monitores =====================

  unidadeDoMonitor(m: MonitorInterfone): string {
    return m.unidade ?? this.ramais().find((r) => r.id_apartamento === m.id_apartamento)?.unidade ?? '';
  }

  adicionarMonitor(): void {
    const apto = this.novoMonitorApto();
    const nome = this.novoMonitorNome().trim();
    if (!apto || !nome || this.salvandoMonitor()) return;
    this.salvandoMonitor.set(true);
    this.api.criarMonitor({ id_apartamento: apto, nome }).subscribe({
      next: (m) => {
        this.salvandoMonitor.set(false);
        if (m) this.monitores.update((l) => [...l, m]);
        this.novoMonitorNome.set('');
        this.novoMonitorApto.set(null);
        this.toast.success('Monitor cadastrado.');
      },
      error: (e: HttpErrorResponse) => {
        this.salvandoMonitor.set(false);
        this.toast.error(mensagem(e) ?? 'Não foi possível cadastrar o monitor.');
      },
    });
  }

  async removerMonitor(m: MonitorInterfone): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Remover monitor?',
      message: `"${m.nome}" deixa de tocar nas chamadas do interfone.`,
      confirmLabel: 'Remover',
      variant: 'danger',
    });
    if (!ok) return;
    this.api.removerMonitor(m.id).subscribe({
      next: () => {
        this.monitores.update((l) => l.filter((x) => x.id !== m.id));
        this.toast.success('Monitor removido.');
      },
      error: (e: HttpErrorResponse) => this.toast.error(mensagem(e) ?? 'Não foi possível remover o monitor.'),
    });
  }
}

/** Texto do card depois de um "Configurar automaticamente" que deu certo (inteiro ou parcial). */
function textoDoResultado(r: ResultadoConfigFacial): string {
  const ressalvas = !!(r.conflitos?.length || r.avisos?.length);
  const partes = [
    r.parcial
      ? `Parcial: clique de novo para continuar${r.restantes ? ` (faltam ${r.restantes})` : ''}.`
      : ressalvas
        ? 'Configurado com ressalvas:'
        : 'Facial configurado: conta SIP e lista telefônica gravadas no aparelho.',
  ];
  if (r.conflitos?.length) partes.push(`Já cadastrados à mão no facial (não mexidos): ${r.conflitos.join(', ')}.`);
  if (r.avisos?.length) partes.push(r.avisos.join(' '));
  return partes.join(' ');
}

function mensagem(e: HttpErrorResponse | null | undefined): string | null {
  const m = e?.error?.message;
  if (typeof m === 'string' && m.trim()) return m;
  if (Array.isArray(m) && m.length) return m.join(' ');
  return null;
}
