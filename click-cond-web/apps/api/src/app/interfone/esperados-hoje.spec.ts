import { esperadosHoje, esperadosHojeParaConferir } from './esperados-hoje';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * `esperadosHoje` alimenta o contexto do operador da central: nome, horário e tipo — nunca o
 * documento. O documento só existe em `esperadosHojeParaConferir`, que a portaria virtual usa por
 * dentro para conferir o que o visitante disse (a resposta à IA continua sem ele).
 */

// 2026-11-27 14:05 em Brasília (sexta).
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 0);
const HOJE_UTC = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 27, h, m));

function banco() {
  return criarBancoFalso({
    pessoas: [{ id: 1, id_condominio: 1, nome: 'Rodrigo Visitante', doc_identificacao: '529.982.247-25' }],
    visitas: [{ id: 1, id_pessoa: 1, id_condominio: 1, id_apartamento: 100, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: HOJE_UTC(18, 30), data_hora_termino: HOJE_UTC(22) }],
    visitantes: [
      { id: 1, nome: 'Paula Legado', doc_identificacao: 'mg-12.345.678', id_apartamento: 100, id_condominio: 1, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: HOJE_UTC(13), data_hora_termino: HOJE_UTC(23) },
      { id: 2, nome: 'Sem Documento', doc_identificacao: null, id_apartamento: 100, id_condominio: 1, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: HOJE_UTC(14), data_hora_termino: HOJE_UTC(23) },
    ],
    deliveryAtendimentos: [{ id: 1, id_condominio: 1, id_apartamento: 100, estabelecimento: 'iFood', status: 'AGENDADA', previsao_em: HOJE_UTC(17, 30), created_at: HOJE_UTC(16) }],
  });
}

describe('esperados de hoje', () => {
  it('esperadosHoje (central): só nome, horário e tipo — o payload não muda e nunca leva documento', async () => {
    const b = banco();
    const lista = await esperadosHoje(b.prisma, 100, AGORA);
    expect(lista).toEqual([
      { nome: 'Paula Legado', horario: '10:00', tipo: 'convite' },
      { nome: 'Sem Documento', horario: '11:00', tipo: 'convite' },
      { nome: 'iFood', horario: '14:30', tipo: 'entrega' },
      { nome: 'Rodrigo Visitante', horario: '15:30', tipo: 'convite' },
    ]);
    const texto = JSON.stringify(lista);
    for (const dado of ['529', '52998224725', 'MG12345678', 'mg-12', 'documento', 'doc']) expect(texto).not.toContain(dado);
    // A consulta da central nem pede o documento ao banco.
    expect(JSON.stringify(b.prisma.visitas.findMany.mock.calls)).not.toContain('doc_identificacao');
    expect(JSON.stringify(b.prisma.visitantes.findMany.mock.calls)).not.toContain('doc_identificacao');
  });

  it('esperadosHojeParaConferir (só a portaria virtual, por dentro): convites com o documento normalizado', async () => {
    const lista = await esperadosHojeParaConferir(banco().prisma, 100, AGORA);
    expect(lista).toEqual([
      { nome: 'Paula Legado', horario: '10:00', tipo: 'convite', documento: 'MG12345678' },
      { nome: 'Sem Documento', horario: '11:00', tipo: 'convite', documento: null },
      { nome: 'iFood', horario: '14:30', tipo: 'entrega', documento: null },
      { nome: 'Rodrigo Visitante', horario: '15:30', tipo: 'convite', documento: '52998224725' },
    ]);
  });
});
