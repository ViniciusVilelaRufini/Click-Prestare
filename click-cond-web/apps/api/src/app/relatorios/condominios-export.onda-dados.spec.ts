import { CondominiosExportService } from './condominios-export.service';

const AdmZip = require('adm-zip');

/**
 * Onda DADOS item 8 — exportação LGPD do condomínio:
 *  - datas no horário de Brasília (dd/MM/aaaa HH:mm:ss), não ISO em UTC;
 *  - rótulos em português (tipo de pessoa e evento);
 *  - nome do dispositivo (não o id) e coluna "Origem" (reconhecimento, portaria virtual, QR/PIN…);
 *  - aviso quando a exportação de acessos é cortada em 10 mil linhas.
 */
describe('CondominiosExportService — onda DADOS', () => {
  function prisma(acessos: any[]) {
    return {
      condominios: { findUnique: jest.fn().mockResolvedValue({ id: 1, nome: 'R' }) },
      moradores: { findMany: jest.fn().mockResolvedValue([]) },
      veiculos: { findMany: jest.fn().mockResolvedValue([]) },
      visitantes: {
        findMany: jest.fn().mockResolvedValue([
          { id: 1, nome: 'Maria', doc_identificacao: null, is_prestador: 0, data_entrada: new Date('2026-09-01T13:00:00Z'), data_saida: null, liberado: 1, bloqueado: 0, apartamento: null },
        ]),
      },
      prestadores_servico: { findMany: jest.fn().mockResolvedValue([]) },
      encomendas: { findMany: jest.fn().mockResolvedValue([]) },
      ocorrencias: { findMany: jest.fn().mockResolvedValue([]) },
      acessos_Facial: { findMany: jest.fn().mockResolvedValue(acessos) },
      facial_Devices: { findMany: jest.fn().mockResolvedValue([{ id: 2, nome: 'Portão social' }]) },
      auditLog: { create: jest.fn() },
    } as any;
  }
  const acesso = (o: any) => ({ id: 1, timestamp: new Date('2026-09-04T08:30:05Z'), nome_pessoa: 'Carlos', tipo_pessoa: 'morador', id_device: 2, evento: 'entrada', confianca: 0.985, face_id: null, ...o });

  async function csv(acessos: any[], nome: string) {
    const prev = process.env['PESSOAS_MIGRATION_ENABLED'];
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    try {
      const { buffer } = await new CondominiosExportService(prisma(acessos)).gerarPacoteExportacao(1);
      return new AdmZip(buffer).getEntry(nome)!.getData().toString('utf8') as string;
    } finally {
      if (prev === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
      else process.env['PESSOAS_MIGRATION_ENABLED'] = prev;
    }
  }

  it('acessos: Brasília, rótulos pt-BR, nome do dispositivo e origem', async () => {
    const texto = await csv(
      [
        acesso({}),
        acesso({ id: 2, tipo_pessoa: 'visitante', evento: 'acionado_auto', face_id: 'interfone:pedido:9', nome_pessoa: 'Ana', confianca: null }),
        acesso({ id: 3, tipo_pessoa: 'entregador', evento: 'falha_acionamento', face_id: 'delivery:4', id_device: 99 }),
      ],
      'registros_acessos.csv',
    );
    expect(texto).toContain('Origem');
    expect(texto).toContain('04/09/2026 05:30:05');
    expect(texto).not.toContain('2026-09-04T08:30');
    expect(texto).toContain('Morador');
    expect(texto).toContain('Entrada');
    expect(texto).toContain('Portão social');
    expect(texto).toContain('Portaria virtual');
    expect(texto).toContain('Portão aberto');
    expect(texto).toContain('Entregador');
    expect(texto).toContain('Falha ao abrir');
    expect(texto).toContain('Passe de entrega');
    expect(texto).toContain('Dispositivo #99');
    expect(texto).toContain('Reconhecimento');
    expect(texto).toContain('98,5');
  });

  it('CSV: Origem vem da coluna (interfone_direto → "Interfone", qrcode_dinamico → "QR Code / PIN")', async () => {
    const texto = await csv(
      [
        acesso({ id: 1, origem: 'interfone_direto', evento: 'acionado_auto', face_id: null }),
        acesso({ id: 2, origem: 'qrcode_dinamico', face_id: null, nome_pessoa: 'Bia' }),
        acesso({ id: 3, origem: null, face_id: 'delivery:4', nome_pessoa: 'Caio' }),
      ],
      'registros_acessos.csv',
    );
    expect(texto).toContain('Interfone');
    expect(texto).toContain('QR Code / PIN');
    expect(texto).toContain('Passe de entrega');
  });

  it('acima de 10 mil acessos: corta e avisa no arquivo', async () => {
    const muitos = Array.from({ length: 10_001 }, (_, i) => acesso({ id: i + 1 }));
    const texto = await csv(muitos, 'registros_acessos.csv');
    expect(texto).toMatch(/10\.000 registros mais recentes/);
    // cabeçalho + 10.000 linhas + aviso
    expect(texto.trim().split('\n')).toHaveLength(10_002);
  });

  it('visitantes: data de entrada em Brasília', async () => {
    const texto = await csv([], 'visitantes_e_prestadores.csv');
    expect(texto).toContain('01/09/2026 10:00:00');
  });
});
