import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { linhaCsv } from '../common/csv.util';
import type { AuditoriaAutorTipo } from '../auditoria/auditoria.service';
import { formatarDataHoraSegundosBrasilia } from '../common/hora-brasilia.util';
import { origemEfetiva, rotuloDaCredencialFacial } from '../common/evento-acesso.util';

/** Teto de linhas de acessos no pacote; acima disso o arquivo avisa que foi cortado. */
export const EXPORT_ACESSOS_MAX = 10_000;

/** Data/hora no horário de Brasília (dd/MM/aaaa HH:mm:ss); vazio sem data. */
const quando = (d: Date | null | undefined): string => (d ? formatarDataHoraSegundosBrasilia(d) : '');

const ROTULO_TIPO_PESSOA: Record<string, string> = {
  morador: 'Morador',
  visitante: 'Visitante',
  prestador: 'Prestador',
  entregador: 'Entregador',
  funcionario: 'Funcionário',
  operador: 'Operador (portaria)',
  desconhecido: 'Desconhecido',
};

const ROTULO_EVENTO: Record<string, string> = {
  entrada: 'Entrada',
  saida: 'Saída',
  negado: 'Negado',
  autorizado: 'Autorizado',
  acionado_auto: 'Portão aberto',
  acionado_manual: 'Acionado manualmente',
  falha_acionamento: 'Falha ao abrir',
};

/** De onde veio o acesso (Acessos_Facial.face_id), em português. */
function origemDoRegistro(a: {
  face_id?: string | null; evento?: string | null; origem?: string | null; id_chamada?: number | null; id_pedido?: number | null;
}): string {
  switch (origemEfetiva(a)?.tipo) {
    case 'pedido_interfone': return 'Portaria virtual';
    case 'portaria_interfone': return 'Portaria (interfone)';
    case 'morador_interfone': return 'Morador (interfone)';
    case 'interfone': return 'Interfone';
    case 'credencial': return 'QR Code / PIN';
    case 'delivery': return 'Passe de entrega';
  }
  const credencialFacial = rotuloDaCredencialFacial(a.origem);
  if (credencialFacial) return credencialFacial;
  if (a.evento === 'acionado_manual') return 'Manual';
  if (a.evento === 'acionado_auto' || a.evento === 'falha_acionamento') return 'Abertura pelo sistema';
  return 'Reconhecimento';
}

/** Confiança em % com vírgula ("98,5"); aceita 0–1 ou 0–100. */
function confiancaPct(c: number | null | undefined): string {
  if (c == null || !Number.isFinite(Number(c))) return '';
  const v = Number(c) <= 1 ? Number(c) * 100 : Number(c);
  return String(Math.round(v * 10) / 10).replace('.', ',');
}

const AdmZip = require('adm-zip');

export interface SolicitanteExportacao {
  nome?: string;
  email?: string;
  ip?: string;
  /** Autor do rastro EXPORT (autorDoToken). */
  autor_id?: number | null;
  autor_tipo?: AuditoriaAutorTipo | null;
}

@Injectable()
export class CondominiosExportService {
  constructor(private readonly prisma: PrismaService) {}

  async gerarPacoteExportacao(
    idCondominio: number,
    solicitante?: SolicitanteExportacao,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const zip = new AdmZip();

    // 1. Unidades e Moradores
    const csvMoradores = await this.gerarCsvMoradores(idCondominio);
    zip.addFile('unidades_e_moradores.csv', Buffer.from(csvMoradores, 'utf8'));

    // 2. Veículos e Vagas
    const csvVeiculos = await this.gerarCsvVeiculos(idCondominio);
    zip.addFile('veiculos_e_vagas.csv', Buffer.from(csvVeiculos, 'utf8'));

    // 3. Visitantes e Prestadores
    const csvVisitantes = await this.gerarCsvVisitantesEPrestadores(idCondominio);
    zip.addFile('visitantes_e_prestadores.csv', Buffer.from(csvVisitantes, 'utf8'));

    // 4. Encomendas
    const csvEncomendas = await this.gerarCsvEncomendas(idCondominio);
    zip.addFile('encomendas.csv', Buffer.from(csvEncomendas, 'utf8'));

    // 5. Ocorrências
    const csvOcorrencias = await this.gerarCsvOcorrencias(idCondominio);
    zip.addFile('ocorrencias.csv', Buffer.from(csvOcorrencias, 'utf8'));

    // 6. Registros de Acessos
    const csvAcessos = await this.gerarCsvRegistrosAcessos(idCondominio);
    zip.addFile('registros_acessos.csv', Buffer.from(csvAcessos, 'utf8'));

    // Auditoria
    try {
      if (this.prisma?.auditLog?.create) {
        await this.prisma.auditLog.create({
          data: {
            id_condominio: idCondominio,
            usuario_nome: solicitante?.nome || 'Síndico',
            usuario_email: solicitante?.email ?? null,
            autor_id: solicitante?.autor_id ?? null,
            autor_tipo: solicitante?.autor_tipo ?? null,
            acao: 'EXPORT',
            modulo: 'condominios',
            descricao: 'Exportação completa de dados do condomínio gerada pelo síndico (LGPD)',
            ip: solicitante?.ip ?? null,
          },
        });
      }
    } catch (e) {
      console.error('[CondominiosExportService] Falha ao registrar log de auditoria:', e);
    }

    const stamp = this.getTimestamp();
    const filename = `export_condominio_${idCondominio}_${stamp}.zip`;
    const buffer = zip.toBuffer();

    return { buffer, filename };
  }

  private async gerarCsvMoradores(idCondominio: number): Promise<string> {
    const moradores = await this.prisma.moradores.findMany({
      where: { id_condominio: idCondominio },
      include: { user: true },
      orderBy: [
        { bloco: 'asc' },
        { apartamento: 'asc' },
        { nome: 'asc' },
      ],
    });

    const header = [
      'Bloco',
      'Unidade',
      'Nome',
      'Tipo',
      'E-mail',
      'Telefone',
      'Documento',
      'Data de Nascimento',
    ];

    const rows = moradores.map((m) => [
      m.bloco ?? '',
      m.apartamento ?? '',
      m.nome ?? '',
      m.tipo ?? (m.user?.is_morador ? 'Morador' : 'Dependente'),
      m.email ?? m.user?.email ?? '',
      m.telefone ?? '',
      m.documento ?? '',
      m.data_nascimento ? m.data_nascimento.toISOString().slice(0, 10) : '',
    ]);

    return this.formatCsv(header, rows);
  }

  private async gerarCsvVeiculos(idCondominio: number): Promise<string> {
    const veiculos = await this.prisma.veiculos.findMany({
      where: { id_condominio: idCondominio },
      include: {
        morador: true,
        vagas: true,
      },
      orderBy: { placa: 'asc' },
    });

    const header = ['Placa', 'Modelo', 'Cor', 'Bloco', 'Unidade', 'Vaga', 'Morador'];

    const rows = veiculos.map((v) => [
      v.placa ?? '',
      v.marca_modelo ?? '',
      v.cor ?? '',
      v.morador?.bloco ?? '',
      v.morador?.apartamento ?? '',
      v.vagas && v.vagas.length > 0 ? v.vagas.map((vg: any) => vg.id).join(';') : '',
      v.morador?.nome ?? '',
    ]);

    return this.formatCsv(header, rows);
  }

  private async gerarCsvVisitantesEPrestadores(idCondominio: number): Promise<string> {
    const visitantesRaw = pessoasMigrationEnabled(this.prisma)
      ? await this.prisma.visitas.findMany({
          where: { id_condominio: idCondominio },
          include: { pessoa: true, apartamento: true },
          orderBy: { created_at: 'desc' },
        })
      : await this.prisma.visitantes.findMany({
          where: { id_condominio: idCondominio },
          include: { apartamento: true },
          orderBy: { created_at: 'desc' },
        });

    // No caminho migrado, achata `pessoa` de volta pro formato que o resto
    // deste método (nome/doc_identificacao na raiz) já espera — mesma
    // convenção usada nas outras leituras migradas desta rodada.
    const visitantes = visitantesRaw.map((v: any) =>
      v.pessoa
        ? { ...v, nome: v.pessoa.nome, doc_identificacao: v.pessoa.doc_identificacao }
        : v,
    );

    const prestadores = await this.prisma.prestadores_servico.findMany({
      where: { id_condominio: idCondominio },
      include: { apartamento: true },
      orderBy: { created_at: 'desc' },
    });

    const header = [
      'Nome',
      'Documento',
      'Tipo',
      'Unidade Destino',
      'Data/Hora Entrada',
      'Data/Hora Saída',
      'Situação',
    ];

    const rows: string[][] = [];

    for (const v of visitantes) {
      const unidade = v.apartamento
        ? `${v.apartamento.apto || ''}${v.apartamento.bloco ? ' ' + v.apartamento.bloco : ''}`
        : '';
      const situacao = v.bloqueado ? 'Bloqueado' : v.liberado ? 'Liberado' : 'Pendente';

      rows.push([
        v.nome ?? '',
        v.doc_identificacao ?? '',
        v.is_prestador ? 'Prestador' : 'Visitante',
        unidade,
        quando(v.data_entrada),
        quando(v.data_saida),
        situacao,
      ]);
    }

    for (const p of prestadores) {
      const unidade = p.apartamento
        ? `${p.apartamento.apto || ''}${p.apartamento.bloco ? ' ' + p.apartamento.bloco : ''}`
        : 'Condomínio';

      rows.push([
        p.nome ?? '',
        '',
        'Prestador de Serviço',
        unidade,
        '',
        '',
        'Cadastrado',
      ]);
    }

    return this.formatCsv(header, rows);
  }

  private async gerarCsvEncomendas(idCondominio: number): Promise<string> {
    const encomendas = await this.prisma.encomendas.findMany({
      where: { id_condominio: idCondominio },
      orderBy: { recebido_em: 'desc' },
    });

    const header = [
      'Código/Rastreio',
      'Destinatário Bloco',
      'Destinatário Unidade',
      'Descrição',
      'Data Chegada',
      'Data Retirada',
      'Quem Retirou',
      'Status',
    ];

    const rows = encomendas.map((e) => [
      e.codigo_rastreio || e.codigo_validacao || '',
      e.destinatario_bloco ?? '',
      e.destinatario_apto ?? '',
      e.descricao ?? '',
      quando(e.recebido_em),
      quando(e.retirado_em),
      e.retirado_por ?? '',
      e.status ?? '',
    ]);

    return this.formatCsv(header, rows);
  }

  private async gerarCsvOcorrencias(idCondominio: number): Promise<string> {
    const ocorrencias = await this.prisma.ocorrencias.findMany({
      where: { id_condominio: idCondominio },
      include: {
        categoria: true,
        criadoPor: {
          include: { moradores: true },
        },
      },
      orderBy: { created_at: 'desc' },
    });

    const header = [
      'Título/ID',
      'Categoria',
      'Data de Abertura',
      'Unidade',
      'Status',
      'Descrição',
      'Resposta',
    ];

    const rows = ocorrencias.map((o) => {
      const morador = o.criadoPor?.moradores?.[0];
      const unidade = morador
        ? `${morador.apartamento || ''}${morador.bloco ? ' ' + morador.bloco : ''}`
        : '';

      return [
        String(o.id),
        o.categoria?.nome ?? 'Geral',
        quando(o.created_at),
        unidade,
        o.status ?? '',
        o.descricao ?? '',
        o.resposta ?? '',
      ];
    });

    return this.formatCsv(header, rows);
  }

  private async gerarCsvRegistrosAcessos(idCondominio: number): Promise<string> {
    // Um a mais que o teto: é como se sabe que houve corte (e o arquivo avisa).
    const lidos = await this.prisma.acessos_Facial.findMany({
      where: { id_condominio: idCondominio },
      orderBy: { timestamp: 'desc' },
      take: EXPORT_ACESSOS_MAX + 1,
    });
    const cortado = lidos.length > EXPORT_ACESSOS_MAX;
    const acessos = cortado ? lidos.slice(0, EXPORT_ACESSOS_MAX) : lidos;

    // Nome do ponto de acesso (o id não diz nada a quem abre a planilha).
    const devices = this.prisma.facial_Devices?.findMany
      ? await this.prisma.facial_Devices
          .findMany({ where: { id_condominio: idCondominio }, select: { id: true, nome: true } })
          .catch(() => [] as Array<{ id: number; nome: string }>)
      : [];
    const nomeDevice = new Map<number, string>((devices ?? []).map((d: any) => [d.id, d.nome]));

    const header = [
      'Data/Hora (Brasília)',
      'Pessoa',
      'Tipo Pessoa',
      'Ponto de Acesso',
      'Evento',
      'Origem',
      'Confiança (%)',
    ];

    const rows = acessos.map((a: any) => [
      quando(a.timestamp),
      a.nome_pessoa ?? '',
      ROTULO_TIPO_PESSOA[a.tipo_pessoa ?? ''] ?? a.tipo_pessoa ?? '',
      nomeDevice.get(a.id_device) ?? `Dispositivo #${a.id_device}`,
      ROTULO_EVENTO[a.evento ?? ''] ?? a.evento ?? '',
      origemDoRegistro(a),
      confiancaPct(a.confianca),
    ]);
    if (cortado) {
      rows.push([
        `Atenção: exportação limitada aos ${EXPORT_ACESSOS_MAX.toLocaleString('pt-BR')} registros mais recentes. Os mais antigos não estão neste arquivo.`,
        '', '', '', '', '', '',
      ]);
    }

    return this.formatCsv(header, rows);
  }

  private formatCsv(header: string[], rows: string[][]): string {
    // `;`: o Excel em pt-BR abre CSV com vírgula com tudo numa coluna só.
    const lines = [linhaCsv(header)];
    for (const row of rows) {
      lines.push(linhaCsv(row));
    }
    // Prefixo BOM (\uFEFF) para garantir abertura correta em UTF-8 no Excel
    return '\uFEFF' + lines.join('\n');
  }

  private getTimestamp(): string {
    const d = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }
}
