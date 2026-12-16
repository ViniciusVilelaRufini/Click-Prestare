import { Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { comLock, executarComLock } from '../common/lock-distribuido';
import { CATALOGO_SUPORTE, PRAZO_ENTREGA_MS, PRAZO_EXECUCAO_MS, descricaoAuditoria } from './suporte-catalogo';

/** Linha de Suporte_Pedidos com `args` e `resultado` já lidos do JSON. */
export interface PedidoSuporte {
  id: string;
  id_condominio: number;
  id_device: number | null;
  acao: string;
  args: any;
  status: string;
  resultado: any;
  erro: string | null;
  solicitante_tipo: string;
  solicitante_id: number | null;
  solicitante_nome: string;
  canal: string;
  criado_em: Date;
  entregue_em: Date | null;
  concluido_em: Date | null;
  expira_em: Date;
}

export interface ResultadoPedido {
  ok: boolean;
  erro?: string;
  dados?: unknown;
}

const DIA_MS = 86_400_000;
const FOLGA_TTL_MS = 3_000;
const MAX_ERRO = 500;
const MAX_RESULTADO_BYTES = 1_048_576;
const EM_CURSO = ['pendente', 'entregue'];

function lerJson(texto: unknown): any {
  if (texto === null || texto === undefined || texto === '') return null;
  if (typeof texto !== 'string') return texto;
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

function paraPedido(linha: any): PedidoSuporte {
  return { ...linha, args: lerJson(linha.args), resultado: lerJson(linha.resultado) };
}

@Injectable()
export class SuportePedidosService implements OnModuleInit {

  constructor(private readonly prisma: PrismaService, private readonly auditoria: AuditoriaService) {}

  /** Os timers só nascem aqui (os testes não chamam onModuleInit). */
  onModuleInit(): void {
    setInterval(() => void executarComLock(this.prisma, 'suporte:expirar', async () => { await this.expirarVencidos(); }), 60_000).unref?.();
    // Retenção: warm-up de 3 min + tick de 1 h; intervaloMinimoMs (persistido) garante 1 execução a cada 6 h
    // no cluster, mesmo com deploys frequentes zerando os timers.
    const limpar = () => void executarComLock(this.prisma, 'suporte:limpar', () => this.limpar(), { intervaloMinimoMs: 6 * 3600_000 });
    setTimeout(limpar, 3 * 60_000).unref?.();
    setInterval(limpar, 3600_000).unref?.();
  }

  /** Só grava; quem chama valida permissão. Pedido igual em curso é reaproveitado. */
  async criar(entrada: {
    idCondominio: number;
    acao: string;
    idDevice?: number | null;
    args?: object | null;
    solicitante: { tipo: 'operadora' | 'ia' | 'porteiro' | 'sindico'; id: number; nome: string };
    canal: 'crm' | 'ia_console';
  }): Promise<{ pedido: PedidoSuporte; reaproveitado: boolean }> {
    const idDevice = entrada.idDevice ?? null;
    const procurarEmCurso = () =>
      this.prisma.suporte_Pedidos.findFirst({
        where: { id_condominio: entrada.idCondominio, acao: entrada.acao, id_device: idDevice, status: { in: EM_CURSO } },
        orderBy: { criado_em: 'desc' },
      });

    // Find + create sob lock: dois cliques simultâneos não geram dois pedidos em curso.
    const r = await comLock<{ pedido: PedidoSuporte; reaproveitado: boolean }>(
      this.prisma,
      `suporte:criar:${entrada.idCondominio}:${entrada.acao}:${idDevice ?? 0}`,
      async () => {
        const emCurso = await procurarEmCurso();
        if (emCurso) return { pedido: paraPedido(emCurso), reaproveitado: true };
        const criadoEm = new Date();
        const linha = await this.prisma.suporte_Pedidos.create({
          data: {
            id: randomBytes(16).toString('hex'),
            id_condominio: entrada.idCondominio,
            id_device: idDevice,
            acao: entrada.acao,
            args: entrada.args ? JSON.stringify(entrada.args) : null,
            status: 'pendente',
            solicitante_tipo: entrada.solicitante.tipo,
            solicitante_id: entrada.solicitante.id,
            solicitante_nome: entrada.solicitante.nome,
            canal: entrada.canal,
            criado_em: criadoEm,
            expira_em: new Date(criadoEm.getTime() + PRAZO_ENTREGA_MS),
          },
        });
        return { pedido: paraPedido(linha), reaproveitado: false };
      },
      { esperaSegundos: 5 },
    );
    // Erro real (banco) já propagou: só "não obteve o lock" chega aqui como obtido:false.
    if (r.obtido) return r.valor;

    // Não pegou o lock: quem está com ele provavelmente está criando o mesmo pedido.
    const existente = await procurarEmCurso();
    if (existente) return { pedido: paraPedido(existente), reaproveitado: true };
    throw new ServiceUnavailableException('Não foi possível registrar o pedido agora. Tente de novo.');
  }

  /**
   * Entrega única: o updateMany condicionado a `pendente` decide quem ganhou
   * (duas buscas simultâneas do agente não levam o mesmo pedido).
   */
  async pegarParaAgente(idCondominio: number, max = 3): Promise<Array<{ id: string; acao: string; args: object | null; ttl_ms: number }>> {
    const acoesAgente = CATALOGO_SUPORTE.filter(a => a.executor === 'agente').map(a => a.id);
    const agora = new Date();
    const candidatos = await this.prisma.suporte_Pedidos.findMany({
      where: { id_condominio: idCondominio, status: 'pendente', acao: { in: acoesAgente }, expira_em: { gt: agora } },
      orderBy: { criado_em: 'asc' },
      take: max,
    });
    const entregues: Array<{ id: string; acao: string; args: object | null; ttl_ms: number }> = [];
    for (const c of candidatos) {
      const prazo = PRAZO_EXECUCAO_MS[c.acao];
      if (!prazo) continue;
      const r = await this.prisma.suporte_Pedidos.updateMany({
        where: { id: c.id, status: 'pendente' },
        data: { status: 'entregue', entregue_em: agora, expira_em: new Date(agora.getTime() + prazo) },
      });
      if (r.count === 1) entregues.push({ id: c.id, acao: c.acao, args: lerJson(c.args), ttl_ms: prazo - FOLGA_TTL_MS });
    }
    return entregues;
  }

  /** false se não existe, é de outro condomínio ou não está `entregue`. */
  async registrarResultado(idCondominio: number, id: string, r: ResultadoPedido): Promise<boolean> {
    const res = await this.prisma.suporte_Pedidos.updateMany({
      where: { id, id_condominio: idCondominio, status: 'entregue' },
      data: this.dadosDoResultado(r),
    });
    if (res.count !== 1) return false;
    await this.auditarConclusao(id);
    return true;
  }

  /** Para executores `nuvem` e `fila_aparelho`, que não passam pelo agente. true = este chamador concluiu. */
  async concluir(id: string, r: ResultadoPedido): Promise<boolean> {
    const res = await this.prisma.suporte_Pedidos.updateMany({
      where: { id, status: { in: EM_CURSO } },
      data: this.dadosDoResultado(r),
    });
    if (res.count !== 1) return false;
    await this.auditarConclusao(id);
    return true;
  }

  /** pendente → entregue para quem espera algo da nuvem (ex.: rede.procurar), com o prazo da ação. */
  async marcarEntregue(id: string): Promise<boolean> {
    const linha = await this.prisma.suporte_Pedidos.findFirst({ where: { id } });
    if (!linha) return false;
    const agora = new Date();
    const prazo = PRAZO_EXECUCAO_MS[linha.acao] ?? PRAZO_ENTREGA_MS;
    const r = await this.prisma.suporte_Pedidos.updateMany({
      where: { id, status: 'pendente' },
      data: { status: 'entregue', entregue_em: agora, expira_em: new Date(agora.getTime() + prazo) },
    });
    return r.count === 1;
  }

  /** Quem concluiu de fato (updateMany condicional) audita: uma vez, com o autor do pedido. Nunca lança. */
  private async auditarConclusao(id: string): Promise<void> {
    try {
      const p = await this.prisma.suporte_Pedidos.findFirst({ where: { id } });
      if (!p) return;
      let nome: string | null = null;
      if (p.id_device != null) {
        nome = await this.prisma.facial_Devices
          .findFirst({ where: { id: p.id_device }, select: { nome: true } })
          .then((d: any) => d?.nome ?? null)
          .catch(() => null);
      }
      const ok = p.status === 'concluido';
      await this.auditoria.registrar({
        id_condominio: p.id_condominio,
        usuario_nome: p.solicitante_nome,
        autor_id: p.solicitante_id,
        autor_tipo: 'crm_admin',
        acao: 'SUPORTE_REMOTO',
        modulo: 'suporte-remoto',
        entidade_id: p.id_device ?? undefined,
        descricao: descricaoAuditoria(p.acao, ok ? 'concluido' : 'falhou', nome, p.erro, lerJson(p.resultado)),
        detalhes: { pedido: p.id, acao: p.acao, id_device: p.id_device, ok, ...(p.erro ? { erro: String(p.erro).slice(0, 200) } : {}) },
      });
    } catch {
      // auditoria nunca derruba a conclusão
    }
  }

  async obter(idCondominio: number, id: string): Promise<PedidoSuporte | null> {
    const linha = await this.prisma.suporte_Pedidos.findFirst({ where: { id, id_condominio: idCondominio } });
    return linha ? paraPedido(linha) : null;
  }

  async listar(idCondominio: number, limite = 50): Promise<PedidoSuporte[]> {
    const linhas = await this.prisma.suporte_Pedidos.findMany({
      where: { id_condominio: idCondominio },
      orderBy: { criado_em: 'desc' },
      take: limite,
      // O histórico não precisa do resultado (logs de 512 KB, fotos): GET pedidos/:id devolve completo.
      select: {
        id: true, id_condominio: true, id_device: true, acao: true, args: true, status: true, erro: true,
        solicitante_tipo: true, solicitante_id: true, solicitante_nome: true, canal: true,
        criado_em: true, entregue_em: true, concluido_em: true, expira_em: true,
      },
    });
    return linhas.map((l: any) => paraPedido({ ...l, resultado: null }));
  }

  /** Abertura de porta que falhou sem confirmação nos últimos 30 s (pode ter aberto). */
  async aberturaIncertaRecente(idCondominio: number, idDevice: number, agora = new Date()): Promise<boolean> {
    const l = await this.prisma.suporte_Pedidos.findFirst({
      where: {
        id_condominio: idCondominio,
        id_device: idDevice,
        acao: 'aparelho.abrir_porta_teste',
        status: 'falhou',
        concluido_em: { gt: new Date(agora.getTime() - 30_000) },
        resultado: { contains: '"incerto":true' },
      },
      select: { id: true },
    });
    return !!l;
  }

  async expirarVencidos(agora = new Date()): Promise<number> {
    const pendentes = await this.prisma.suporte_Pedidos.updateMany({
      where: { status: 'pendente', expira_em: { lt: agora } },
      data: { status: 'expirado', erro: 'agente offline', concluido_em: agora },
    });
    const entregues = await this.prisma.suporte_Pedidos.updateMany({
      where: { status: 'entregue', expira_em: { lt: agora } },
      data: { status: 'expirado', erro: 'sem resposta do agente', concluido_em: agora },
    });
    return pendentes.count + entregues.count;
  }

  async limpar(agora = new Date()): Promise<void> {
    await this.prisma.suporte_Pedidos.deleteMany({ where: { criado_em: { lt: new Date(agora.getTime() - 90 * DIA_MS) } } });
    // Registros do agente e conferências (nomes de moradores) podem conter dados sensíveis: o conteúdo não fica além de 7 dias.
    await this.prisma.suporte_Pedidos.updateMany({
      where: { acao: { in: ['agente.registros', 'conferencia.ver', 'conferencia.corrigir'] }, criado_em: { lt: new Date(agora.getTime() - 7 * DIA_MS) }, resultado: { not: null } },
      data: { resultado: null, erro: 'descartado' },
    });
  }

  private dadosDoResultado(r: ResultadoPedido) {
    const json = r.dados === undefined ? null : JSON.stringify(r.dados);
    if (json !== null && Buffer.byteLength(json, 'utf8') > MAX_RESULTADO_BYTES) {
      return { status: 'falhou', resultado: null, erro: 'resultado grande demais', concluido_em: new Date() };
    }
    return {
      status: r.ok ? 'concluido' : 'falhou',
      resultado: json,
      erro: r.ok ? null : (r.erro ?? 'falhou').slice(0, MAX_ERRO),
      concluido_em: new Date(),
    };
  }
}
