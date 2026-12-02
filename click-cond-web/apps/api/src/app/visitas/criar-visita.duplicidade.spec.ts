import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from './visitas.service';

/**
 * Produção 02/12 (Boa Vista, A·106) pelo caminho do app e do console (VisitasService.criarVisita,
 * que o cadastro de visitante, a "nova visita" e o interfone usam):
 *  - a visita vencida com entrada e sem saída da Pessoa NESTA unidade é fechada no fim da janela antes
 *    da nova (Vinícius, 1000092 × 1000096) — outra unidade nunca;
 *  - cadastro SEM documento reaproveita a Pessoa sem documento da unidade com o mesmo nome (Erika,
 *    2000022 × 2000032), sem trocar nome nem foto dela; mais de uma candidata: Pessoa nova.
 * Banco falso com os serviços reais.
 */
describe('VisitasService.criarVisita — uma visita aberta por Pessoa e unidade; Pessoa sem documento', () => {
  const agora = Date.now();
  const FIM_ONTEM = new Date(agora - 10 * 3600_000);

  function montar(o: { pessoas?: any[]; visitas?: any[] } = {}) {
    const banco = criarBancoFalso({
      condominios: [{ id: 1, nome: 'Boa Vista', ativo: 1 }],
      apartamentos: [
        { id: 6, id_condominio: 1, apto: '106', bloco: 'A' },
        { id: 7, id_condominio: 1, apto: '107', bloco: 'A' },
      ],
      pessoas: o.pessoas ?? [],
      visitas: o.visitas ?? [],
    });
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const svc = new VisitasService(banco.prisma, new PessoasService(banco.prisma), auditoria as any);
    return { ...banco, svc, auditoria };
  }

  const dto = (pessoa: Record<string, any>, o: Record<string, any> = {}) =>
    ({
      id_condominio: 1,
      id_apartamento: 6,
      pessoa,
      data_hora_inicio: new Date(agora),
      data_hora_termino: new Date(agora + 3600_000),
      codigo_acesso: '654321',
      liberado: 1,
      ...o,
    }) as any;

  it('fecha a vencida com entrada e sem saída da Pessoa na unidade (saída = fim da janela) e cria a nova', async () => {
    const m = montar({
      pessoas: [{ id: 29, id_condominio: 1, nome: 'Vinícius Vilela', doc_identificacao: '11144477735' }],
      visitas: [
        { id: 92, id_pessoa: 29, id_condominio: 1, id_apartamento: 6, liberado: 1, codigo_acesso: '111111', data_hora_termino: FIM_ONTEM, data_entrada: new Date(agora - 14 * 3600_000), data_saida: null },
        { id: 91, id_pessoa: 29, id_condominio: 1, id_apartamento: 7, liberado: 1, data_hora_termino: FIM_ONTEM, data_entrada: new Date(agora - 14 * 3600_000), data_saida: null },
      ],
    });
    const nova: any = await m.svc.criarVisita(dto({ nome: 'Vinicius Vilela', doc_identificacao: '111.444.777-35' }));
    expect(nova).toMatchObject({ id_pessoa: 29, id_apartamento: 6 });
    const v = (id: number): any => m.tabelas['visitas']!.find((x: any) => x.id === id);
    expect(v(92)).toMatchObject({ data_saida: FIM_ONTEM, liberado: 0, codigo_acesso: null });
    expect(v(91).data_saida).toBeNull();
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CHECK_OUT', entidade_id: 92, autor_tipo: 'sistema' }));
  });

  it('sem documento: reaproveita a Pessoa sem documento da unidade com o mesmo nome (nome e foto dela ficam)', async () => {
    const m = montar({
      pessoas: [{ id: 22, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null, foto_pessoa: 'https://x/antiga.jpg' }],
      visitas: [{ id: 89, id_pessoa: 22, id_condominio: 1, id_apartamento: 6, data_hora_termino: FIM_ONTEM, data_entrada: null, data_saida: null }],
    });
    const nova: any = await m.svc.criarVisita(dto({ nome: 'ÉRIKA vilela ', doc_identificacao: null, foto_pessoa: 'https://x/nova.jpg' }));
    expect(m.tabelas['pessoas']!).toHaveLength(1);
    expect(nova.id_pessoa).toBe(22);
    expect(m.tabelas['pessoas']![0]).toMatchObject({ nome: 'Erika Vilela', foto_pessoa: 'https://x/antiga.jpg' });
  });

  it('sem documento e a reaproveitada sem foto: a foto do cadastro preenche a vazia', async () => {
    const m = montar({
      pessoas: [{ id: 22, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null, foto_pessoa: null }],
      visitas: [{ id: 89, id_pessoa: 22, id_condominio: 1, id_apartamento: 6, data_entrada: null, data_saida: null }],
    });
    await m.svc.criarVisita(dto({ nome: 'Erika Vilela', foto_pessoa: 'https://x/nova.jpg' }));
    expect(m.tabelas['pessoas']![0].foto_pessoa).toBe('https://x/nova.jpg');
  });

  it('mais de uma homônima sem documento na unidade: Pessoa nova (não funde)', async () => {
    const m = montar({
      pessoas: [
        { id: 22, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null },
        { id: 32, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null },
      ],
      visitas: [
        { id: 89, id_pessoa: 22, id_condominio: 1, id_apartamento: 6 },
        { id: 90, id_pessoa: 32, id_condominio: 1, id_apartamento: 6 },
      ],
    });
    const nova: any = await m.svc.criarVisita(dto({ nome: 'Erika Vilela' }));
    expect(m.tabelas['pessoas']!).toHaveLength(3);
    expect([22, 32]).not.toContain(nova.id_pessoa);
  });

  it('homônima só em outra unidade, ou cadastro com documento: segue a regra de sempre', async () => {
    const m = montar({
      pessoas: [{ id: 22, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null }],
      visitas: [{ id: 89, id_pessoa: 22, id_condominio: 1, id_apartamento: 7 }],
    });
    const a: any = await m.svc.criarVisita(dto({ nome: 'Erika Vilela' }));
    expect(a.id_pessoa).not.toBe(22);
    const b: any = await m.svc.criarVisita(dto({ nome: 'Erika Vilela', doc_identificacao: '52998224725' }, { id_apartamento: 7 }));
    expect(b.id_pessoa).not.toBe(22);
    expect(m.tabelas['pessoas']!).toHaveLength(3);
  });
});
