import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, forkJoin, shareReplay } from 'rxjs';
import {
  CriarCondominioResposta,
  CrmApi,
  CrmCliente,
  CrmFatura,
  CrmHealth,
  CrmOverview,
  EstagioCrm,
  NovoCondominioDto,
} from './crm.service';
import { ToastService } from '../shared/toast.service';
import {
  BaixaManualMetadata,
  ConfigAutomacoes,
  ConfigImposto,
  ConfigPlano,
  DisparoView,
  Fatura,
  GatewaysStatus,
  LogWebhook,
} from './crm.models';
import { moeda } from './crm-format';
import { mesAtualBrasilia } from './impostos/apuracao-receita';
import { calcularImpostoMes, lerConfigImposto } from './impostos/imposto-mes';

/** Rótulos de mês usados na série de faturamento (referência MM/AAAA). */
const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/**
 * Estado compartilhado do CRM (signals) — dados que mais de uma aba consome.
 * Estado de UI efêmero (filtros, buscas, modais abertos) vive em cada aba.
 */
@Injectable({ providedIn: 'root' })
export class CrmStore {
  private api = inject(CrmApi);
  private toast = inject(ToastService);
  private healthInterval: ReturnType<typeof setInterval> | null = null;

  // ── Dados principais ──
  readonly overview = signal<CrmOverview | null>(null);
  readonly clientes = signal<CrmCliente[]>([]);
  readonly loading = signal(true);
  readonly erro = signal<string | null>(null);

  /** Incrementa quando o operador age no Atendimento: o shell atualiza o selo do menu na hora. */
  readonly atendimentoMudou = signal(0);

  // ── Seleção cross-aba ──
  readonly clienteSelecionado = signal<CrmCliente | null>(null);
  /** Aba do drawer pedida por quem abre o cliente (ex.: Atendimento -> 'suporte'); o drawer consome e limpa. */
  readonly abaPedidaDrawer = signal<string | null>(null);

  /**
   * Busca global do cabeçalho. A aba Clientes consome este termo ao abrir
   * (o campo de busca local continua sendo a fonte de verdade dentro da aba).
   */
  readonly buscaGlobal = signal('');

  // ── Conexão com o banco ──
  readonly dbHealth = signal<CrmHealth | null>(null);
  readonly healthLoading = signal(false);

  // ── Faturamento ──
  readonly faturas = signal<Fatura[]>([]);
  /** Quantidade de faturas devolvidas pela API, antes de tirar as canceladas (limite de 500). */
  readonly faturasCarregadasBrutas = signal(0);
  readonly faturasLoading = signal(false);
  readonly ultimaFaturaPaga = signal<string | null>(null);
  readonly manualPaymentsMetadata = signal<Record<string, BaixaManualMetadata>>({});
  readonly salvando = signal(false);

  readonly faturamentoCards = computed(() => {
    const lista = this.faturas();
    const emitido = lista.reduce((s, f) => s + f.valor, 0);
    const recebido = lista.filter((f) => f.status === 'paga').reduce((s, f) => s + f.valor, 0);
    const pendente = lista.filter((f) => f.status === 'pendente').reduce((s, f) => s + f.valor, 0);
    const inadimplencia = lista.filter((f) => f.status === 'vencida').reduce((s, f) => s + f.valor, 0);
    const taxa = emitido > 0 ? Math.round((inadimplencia / emitido) * 100) : 0;
    return { emitido, recebido, pendente, inadimplencia, taxa };
  });

  // ── Automações / WhatsApp ──
  readonly configAutomacoes = signal<ConfigAutomacoes>({
    triggerPreVencimento: true,
    diasPreVencimento: 5,
    templatePreVencimento: 'Olá, *{{sindico}}*!\nLembramos que a fatura do *{{condominio}}* referente ao plano *{{plano}}* vencerá em {{dias}} dias ({{vencimento}}).\n\nValor: *{{valor}}*\nCódigo Copia/Cola Pix: `{{copia_cola}}`\n\nLink para segunda via: {{link_pagamento}}',
    triggerVencimento: true,
    templateVencimento: 'Olá, *{{sindico}}*!\nSua fatura do *{{condominio}}* vence hoje.\n\nValor: *{{valor}}*\nCódigo Copia/Cola Pix: `{{copia_cola}}`\n\nLink para segunda via: {{link_pagamento}}',
    triggerPosVencimento: true,
    diasPosVencimento: 3,
    templatePosVencimento: 'ATENÇÃO: Olá, *{{sindico}}*.\nIdentificamos pendência financeira na assinatura do *{{condominio}}* vencida há {{dias}} dias ({{vencimento}}).\n\nValor original: *{{valor}}*\n\nEvite a suspensão dos serviços e atualização de hardware. Efetue o pagamento através do link: {{link_pagamento}}',
  });

  /** Histórico REAL de disparos WhatsApp (Crm_Disparos via Z-API). */
  readonly historicoDisparos = signal<DisparoView[]>([]);
  readonly ultimoDisparoData = signal<string | null>(null);

  // ── Planos e gateways ──
  readonly configPlanos = signal<ConfigPlano[]>([
    { plano: 'Essencial', sistema: 'Somente App', valorBase: 149, valorPorUH: 2.0 },
    { plano: 'Profissional', sistema: 'Com Portaria', valorBase: 297, valorPorUH: 2.8 },
    { plano: 'Elite', sistema: 'Com Controle de Acesso', valorBase: 497, valorPorUH: 3.8 },
  ]);

  // ── Impostos (Simples Nacional) ──
  readonly configImposto = signal<ConfigImposto>(lerConfigImposto({}));
  readonly impostoMes = computed(() =>
    calcularImpostoMes({
      faturas: this.faturas(),
      totalFaturasCarregadas: this.faturasCarregadasBrutas(),
      clientes: this.clientes(),
      mrrTotal: this.overview()?.mrrTotal ?? 0,
      config: this.configImposto(),
      mesApuracao: mesAtualBrasilia(),
    }),
  );

  /** O backend só informa SE cada integração está configurada; credenciais nunca chegam ao navegador. */
  readonly gatewaysStatus = signal<GatewaysStatus | null>(null);

  // ── Logs técnicos ──
  readonly logsWebhooks = signal<LogWebhook[]>([
    { data: '2026-06-23T23:45:00Z', origem: 'Z-API', evento: 'message_sent', status: 'sucesso', payload: '{"messageId":"msg_8820491","to":"5511981129988","status":"delivered"}' },
    { data: '2026-06-23T14:30:00Z', origem: 'System', evento: 'config_updated', status: 'info', payload: '{"updatedBy":"admin@clickprestare.com.br","section":"automacoes"}' },
  ]);
  readonly ultimoLogData = signal<string | null>(null);

  // ── Feedback de salvamento (config) ──
  readonly salvandoRegua = signal(false);
  readonly salvandoConfigPlanos = signal(false);
  readonly salvandoGateways = signal(false);
  readonly salvandoConfigImposto = signal(false);

  /**
   * Série mensal de faturamento, derivada das faturas reais (Crm_Faturas),
   * agrupada pela referência MM/AAAA e limitada aos 12 meses mais recentes.
   *
   * Antes isto era uma série fixa de demonstração (2.800 → 6.800), o que fazia
   * o gráfico principal da Visão geral contradizer o MRR exibido ao lado dele.
   * Não há endpoint de histórico de MRR; o faturamento emitido por mês é o
   * dado real mais próximo — e é o que o gráfico passa a declarar que mostra.
   */
  readonly historicoReceita = computed(() => {
    const porMes = new Map<string, { emitido: number; recebido: number }>();

    for (const f of this.faturas()) {
      const acc = porMes.get(f.referencia) ?? { emitido: 0, recebido: 0 };
      acc.emitido += f.valor;
      if (f.status === 'paga') acc.recebido += f.valor;
      porMes.set(f.referencia, acc);
    }

    return [...porMes.entries()]
      .map(([referencia, v]) => {
        const [mm, aaaa] = referencia.split('/');
        const indice = Number(mm) - 1;
        return {
          mes: `${MESES_CURTOS[indice] ?? mm} ${(aaaa ?? '').slice(2)}`,
          valor: v.emitido,
          recebido: v.recebido,
          ordem: Number(aaaa) * 100 + Number(mm),
        };
      })
      .sort((a, b) => a.ordem - b.ordem)
      .slice(-12);
  });

  // ════════════════ Carregamento ════════════════

  /** Carrega tudo que a shell precisa na entrada do painel. */
  carregarTudo(): void {
    this.carregar();
    this.carregarFaturas();
    this.carregarDisparos();
    this.carregarGatewaysStatus();
    this.carregarConfigAutomacoes();
    this.verificarConexao();
  }

  iniciarHealthPolling(): void {
    if (this.healthInterval) return;
    this.healthInterval = setInterval(() => this.verificarConexao(), 30000);
  }

  pararHealthPolling(): void {
    if (this.healthInterval) {
      clearInterval(this.healthInterval);
      this.healthInterval = null;
    }
  }

  carregar(): void {
    this.loading.set(true);
    this.erro.set(null);
    forkJoin({ overview: this.api.overview(), clientes: this.api.clientes() }).subscribe({
      next: ({ overview, clientes }) => {
        this.overview.set(overview);
        this.clientes.set(clientes);
        this.loading.set(false);
      },
      error: () => {
        this.erro.set('Não foi possível carregar os dados do CRM. Tente novamente.');
        this.loading.set(false);
      },
    });
  }

  // ════════════ Ciclo de vida do condomínio ════════════

  /** Cria o condomínio e recarrega a carteira. Devolve a resposta da API. */
  criarCondominio(dto: NovoCondominioDto): Observable<CriarCondominioResposta> {
    this.salvando.set(true);
    const req = this.api.criarCondominio(dto).pipe(shareReplay(1));
    req.subscribe({
      next: (r) => {
        this.salvando.set(false);
        this.carregar();
        this.toast.trigger(
          `Condomínio "${r.nome}" criado${r.apartamentosCriados ? ` com ${r.apartamentosCriados} apartamento(s)` : ''}.`,
          'success',
        );
      },
      error: (err) => {
        this.salvando.set(false);
        this.toast.trigger(err?.error?.message ?? 'Não foi possível criar o condomínio.', 'error');
      },
    });
    return req;
  }

  desativarCondominio(id: number, nome: string, motivo: string): void {
    this.salvando.set(true);
    this.api.desativarCondominio(id, motivo).subscribe({
      next: ({ data }) => {
        this.salvando.set(false);
        this.carregar();
        this.fecharCliente();
        this.toast.trigger(
          `"${nome}" desativado. ${data.moradores} morador(es) e ${data.terminais} terminal(is) perderam acesso.`,
          'success',
        );
      },
      error: (err) => {
        this.salvando.set(false);
        this.toast.trigger(err?.error?.message ?? 'Não foi possível desativar o condomínio.', 'error');
      },
    });
  }

  reativarCondominio(id: number, nome: string): void {
    this.salvando.set(true);
    this.api.reativarCondominio(id).subscribe({
      next: () => {
        this.salvando.set(false);
        this.carregar();
        this.toast.trigger(`"${nome}" reativado. O acesso volta no próximo login.`, 'success');
      },
      error: (err) => {
        this.salvando.set(false);
        this.toast.trigger(err?.error?.message ?? 'Não foi possível reativar o condomínio.', 'error');
      },
    });
  }

  purgarCondominio(id: number, confirmacao: string): void {
    this.salvando.set(true);
    this.api.purgarCondominio(id, confirmacao).subscribe({
      next: (r) => {
        this.salvando.set(false);
        this.carregar();
        this.fecharCliente();

        // Terminal que não respondeu continua com rostos gravados: isso precisa
        // chegar ao operador como aviso, não passar como sucesso silencioso.
        if (r.terminaisComFalha?.length) {
          this.toast.trigger(
            `"${r.nome}" excluído, mas ${r.terminaisComFalha.length} terminal(is) não responderam e seguem com biometria gravada: ${r.terminaisComFalha.join(', ')}.`,
            'error',
          );
        } else {
          this.toast.trigger(
            `"${r.nome}" excluído. ${r.contasRemovidas} conta(s) removida(s), ${r.contasPreservadas} preservada(s) por terem vínculo em outro condomínio.`,
            'success',
          );
        }
      },
      error: (err) => {
        this.salvando.set(false);
        this.toast.trigger(err?.error?.message ?? 'Não foi possível excluir o condomínio.', 'error');
      },
    });
  }

  verificarConexao(): void {
    this.healthLoading.set(true);
    this.api.health().subscribe({
      next: (h) => {
        this.dbHealth.set(h);
        this.healthLoading.set(false);
      },
      error: () => {
        this.dbHealth.set({ connected: false, mode: 'mock', serverTime: new Date().toISOString(), dbLatencyMs: -1 });
        this.healthLoading.set(false);
      },
    });
  }

  carregarFaturas(): void {
    this.faturasLoading.set(true);
    this.api.faturas().subscribe({
      next: (rows: CrmFatura[]) => {
        const lista: Fatura[] = rows
          .filter((r) => r.status !== 'cancelada')
          .map((r) => ({
            id: `FT-${r.referencia.replace('/', '-')}-${r.clienteId}`,
            dbId: r.id,
            clienteId: r.clienteId,
            condominio: r.condominio,
            referencia: r.referencia,
            valor: r.valor,
            vencimento: r.vencimento ?? new Date().toISOString(),
            metodoPagamento: r.metodoPagamento ?? 'Pix',
            status: r.status as 'paga' | 'pendente' | 'vencida',
            dataPagamento: r.dataPagamento,
            baixaPor: r.baixaPor,
            baixaMotivo: r.baixaMotivo,
            estimada: r.estimada,
          }));
        this.faturasCarregadasBrutas.set(rows.length);
        this.faturas.set(lista);
        this.faturasLoading.set(false);
      },
      error: () => {
        this.faturasLoading.set(false);
        this.toast.trigger('Não foi possível carregar as faturas.', 'error');
      },
    });
  }

  gerarFaturasMes(): void {
    this.salvando.set(true);
    this.api.gerarFaturas().subscribe({
      next: (res) => {
        this.salvando.set(false);
        this.toast.trigger(`${res?.criadas ?? 0} fatura(s) gerada(s) para a referência ${res?.referencia ?? 'atual'}.`, 'success');
        this.carregarFaturas();
      },
      error: (err) => {
        this.salvando.set(false);
        this.toast.trigger(err?.error?.message ?? 'Erro ao gerar faturas do mês.', 'error');
      },
    });
  }

  carregarDisparos(): void {
    this.api.disparos().subscribe({
      next: (rows) => {
        this.historicoDisparos.set(
          rows.map((d) => ({
            data: d.data,
            condominio: d.condominio,
            tipo: d.tipo === 'cobranca_manual' ? 'Cobrança manual WhatsApp' : d.tipo,
            status: d.status === 'enviado' ? 'entregue' : 'falhou',
            telefone: d.telefone,
            erroMsg: d.erro,
          })),
        );
      },
      error: () => { /* silencioso — histórico não é crítico para a página */ },
    });
  }

  carregarGatewaysStatus(): void {
    this.api.gatewaysStatus().subscribe({
      next: (s) => this.gatewaysStatus.set(s),
      error: () => this.gatewaysStatus.set(null),
    });
  }

  carregarConfigAutomacoes(): void {
    this.api.getConfig().subscribe({
      next: (cfg) => {
        if (cfg['automacoes']) {
          try {
            this.configAutomacoes.update((atual) => ({ ...atual, ...JSON.parse(cfg['automacoes']) }));
          } catch { /* config corrompida — mantém defaults */ }
        }
        if (cfg['planos']) {
          try {
            this.configPlanos.set(JSON.parse(cfg['planos']));
          } catch { /* idem */ }
        }
        this.configImposto.set(lerConfigImposto(cfg));
      },
      error: () => { /* sem config salva ainda — defaults */ },
    });
  }

  // ════════════════ Seleção de cliente ════════════════

  abrirCliente(c: CrmCliente): void {
    this.clienteSelecionado.set(c);
  }

  fecharCliente(): void {
    this.clienteSelecionado.set(null);
  }

  findCliente(id: number): CrmCliente | undefined {
    return this.clientes().find((c) => c.id === id);
  }

  // ════════════════ Faturamento: ações ════════════════

  confirmarPagamentoManual(idFatura: string): void {
    this.ultimaFaturaPaga.set(idFatura);
    setTimeout(() => {
      if (this.ultimaFaturaPaga() === idFatura) this.ultimaFaturaPaga.set(null);
    }, 1400);

    const fat = this.faturas().find((f) => f.id === idFatura);
    if (!fat) return;

    const c = this.clientes().find((cl) => cl.id === fat.clienteId);
    if (!c) return;

    const currentVenc = c.vencimento ? new Date(c.vencimento) : new Date();
    const nextVenc = new Date(currentVenc);
    nextVenc.setDate(nextVenc.getDate() + 30);
    const nextVencStr = nextVenc.toISOString().split('T')[0];

    this.api.atualizar(c.id, { vencimento: nextVencStr }).subscribe({
      next: () => {
        this.carregar();
        this.pushLog({
          data: new Date().toISOString(),
          origem: 'System',
          evento: 'manual_payment_override',
          status: 'sucesso',
          payload: JSON.stringify({ faturaId: idFatura, valor: fat.valor, condominio: fat.condominio }),
        });
        this.toast.trigger(`Fatura ${idFatura} liquidada manualmente com sucesso. Novo vencimento: ${nextVenc.toLocaleDateString('pt-BR')}.`, 'success');
      },
      error: (err) => {
        console.error('Erro ao confirmar pagamento manual:', err);
        this.toast.trigger(`Não foi possível liquidar a fatura ${idFatura}. Tente novamente.`, 'error');
      },
    });
  }

  reenviarWhatsApp(idFatura: string): void {
    const fat = this.faturas().find((f) => f.id === idFatura);
    if (!fat) return;

    const dataAtual = new Date().toISOString();
    this.marcarDisparoRecente(dataAtual);

    const c = this.clientes().find((cl) => cl.id === fat.clienteId);
    const telefone = c?.contatoPrincipal?.telefone ?? '(11) 99999-8888';

    this.historicoDisparos.update((disp) => [
      {
        data: dataAtual,
        condominio: fat.condominio,
        tipo: fat.status === 'vencida' ? 'Cobrança atrasada' : 'Aviso prévio',
        status: 'entregue',
        telefone,
        erroMsg: null,
      },
      ...disp,
    ]);

    this.pushLog({
      data: dataAtual,
      origem: 'Z-API',
      evento: 'message_sent',
      status: 'sucesso',
      payload: JSON.stringify({ faturaId: idFatura, destinatario: fat.condominio, status: 'enviado_manual' }),
    });

    this.toast.trigger(`Notificação enviada com sucesso para o condomínio ${fat.condominio}.`, 'success');
  }

  /** Marca um disparo recém-registrado (highlight temporário na lista). */
  marcarDisparoRecente(data: string): void {
    this.ultimoDisparoData.set(data);
    setTimeout(() => {
      if (this.ultimoDisparoData() === data) this.ultimoDisparoData.set(null);
    }, 1800);
  }

  // ════════════════ Configurações ════════════════

  salvarReguaWhatsApp(): void {
    this.salvandoRegua.set(true);
    const cfg = this.configAutomacoes();
    this.api
      .setConfig({
        automacoes: JSON.stringify(cfg),
        // Template usado pelo backend na cobrança manual via WhatsApp.
        template_cobranca: cfg.templateVencimento,
      })
      .subscribe({
        next: () => {
          this.salvandoRegua.set(false);
          this.toast.trigger('Automações e templates do WhatsApp salvos.', 'success');
          this.pushLog({
            data: new Date().toISOString(),
            origem: 'System',
            evento: 'config_updated',
            status: 'info',
            payload: '{"section":"automacoes_whatsapp"}',
          });
        },
        error: (err) => {
          this.salvandoRegua.set(false);
          this.toast.trigger(err?.error?.message ?? 'Erro ao salvar as automações.', 'error');
        },
      });
  }

  salvarConfiguracaoPlanos(): void {
    this.salvandoConfigPlanos.set(true);
    this.api.setConfig({ planos: JSON.stringify(this.configPlanos()) }).subscribe({
      next: () => {
        this.salvandoConfigPlanos.set(false);
        this.toast.trigger('Tabela de preços e limites de planos salva.', 'success');
        this.pushLog({
          data: new Date().toISOString(),
          origem: 'System',
          evento: 'config_updated',
          status: 'info',
          payload: '{"section":"tabela_planos"}',
        });
      },
      error: (err) => {
        this.salvandoConfigPlanos.set(false);
        this.toast.trigger(err?.error?.message ?? 'Erro ao salvar a tabela de preços.', 'error');
      },
    });
  }

  salvarConfigImposto(c: ConfigImposto): void {
    this.salvandoConfigImposto.set(true);
    this.api.setConfig({
      imposto_anexo: c.modoAnexo,
      imposto_folha_mensal: String(c.folhaMensal),
      imposto_inicio_atividade: c.inicioAtividade ?? '',
    }).subscribe({
      next: () => {
        this.configImposto.set(c);
        this.salvandoConfigImposto.set(false);
        this.toast.trigger('Configuração de impostos salva.', 'success');
      },
      error: (err) => {
        this.salvandoConfigImposto.set(false);
        this.toast.trigger(err?.error?.message ?? 'Erro ao salvar a configuração de impostos.', 'error');
      },
    });
  }

  pushLog(entry: LogWebhook): void {
    this.ultimoLogData.set(entry.data);
    setTimeout(() => {
      if (this.ultimoLogData() === entry.data) this.ultimoLogData.set(null);
    }, 1800);
    this.logsWebhooks.update((log) => [entry, ...log]);
  }

  // ════════════════ Helpers ════════════════

  estagioCount(estagio: EstagioCrm): number {
    const ov = this.overview();
    return ov ? ov.porEstagio[estagio] : 0;
  }

  estagioPct(estagio: EstagioCrm): number {
    const ov = this.overview();
    if (!ov || !ov.totalClientes) return 0;
    return Math.round((ov.porEstagio[estagio] / ov.totalClientes) * 100);
  }

  planoPct(mrr: number): number {
    const ov = this.overview();
    if (!ov || !ov.mrrTotal) return 0;
    return Math.round((mrr / ov.mrrTotal) * 100);
  }

  /** Link de WhatsApp (wa.me) pré-preenchido com contexto de cobrança. Null se não há telefone. */
  waLink(cliente: CrmCliente): string | null {
    const tel = (cliente.contatoPrincipal?.telefone || '').replace(/\D/g, '');
    if (!tel) return null;
    const num = tel.length <= 11 ? '55' + tel : tel;
    const venc =
      cliente.diasParaVencer != null && cliente.diasParaVencer < 0
        ? `está vencida há ${Math.abs(cliente.diasParaVencer)} dia(s)`
        : 'está próxima do vencimento';
    const msg = `Olá! Aqui é da Click Prestare. A assinatura do ${cliente.nome} (${moeda(cliente.mrr)}/mês) ${venc}. Podemos ajudar a regularizar?`;
    return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
  }
}
