import { ConsentimentosTerceirosService } from './consentimentos-terceiros.service';
import { POLITICA_VERSAO } from './consentimentos.service';

/**
 * Consentimento biométrico de quem não tem conta: visitante e prestador.
 *
 * O que estes testes protegem:
 *
 *  1. Ausência de declaração NÃO autoriza. É o inverso do que o código fazia
 *     antes: quem tinha foto ia para o terminal, ponto.
 *  2. Autorizar a biometria e declarar maioridade são coisas SEPARADAS. As
 *     duas precisam estar presentes — o contrato veda biometria de menor
 *     ainda que alguém autorize.
 *  3. A busca é pelo DOCUMENTO, não pelo id do registro. `Visitantes` tem uma
 *     linha por visita; o mesmo CPF voltando não declara tudo de novo.
 *  4. Append-only, como `Consentimentos`: revogar é linha nova.
 */
describe('ConsentimentosTerceirosService', () => {
  function build(linhas: any[] = []) {
    const registros = [...linhas];
    const prisma: any = {
      isConnected: true,
      consentimentos_Terceiros: {
        findFirst: jest.fn(async ({ where }: any) => {
          const casaUm = (r: any, w: any) => {
            return Object.keys(w).every((k) => r[k] === w[k]);
          };
          const casa = (r: any) => {
            if (r.id_condominio !== where.id_condominio) return false;
            if (where.OR) return where.OR.some((w: any) => casaUm(r, w));
            return casaUm(r, where);
          };
          return (
            registros
              .filter(casa)
              .sort((a, b) => b.registrado_em - a.registrado_em)[0] ?? null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          registros.push(data);
          return data;
        }),
      },
    };
    return { svc: new ConsentimentosTerceirosService(prisma), prisma, registros };
  }

  const linha = (over: any = {}) => ({
    id_condominio: 1,
    tipo_pessoa: 'visitante',
    id_pessoa: 10,
    doc: '12345678900',
    versao: POLITICA_VERSAO,
    aceito: 1,
    maior_idade: 1,
    registrado_em: new Date(),
    ...over,
  });

  const alvo = (over: any = {}) => ({
    idCondominio: 1,
    tipoPessoa: 'visitante' as const,
    idPessoa: 10,
    doc: '123.456.789-00',
    ...over,
  });

  describe('autorizouBiometria', () => {
    it('sem declaração nenhuma, NÃO autoriza', async () => {
      const { svc } = build();
      expect(await svc.autorizouBiometria(alvo())).toBe(false);
    });

    it('autoriza com biometria aceita e maioridade declarada', async () => {
      const { svc } = build([linha()]);
      expect(await svc.autorizouBiometria(alvo())).toBe(true);
    });

    it('NÃO autoriza quando falta a declaração de maioridade', async () => {
      // O contrato veda biometria de menor de 18 ainda que alguém autorize.
      const { svc } = build([linha({ maior_idade: 0 })]);
      expect(await svc.autorizouBiometria(alvo())).toBe(false);
    });

    it('NÃO autoriza quando a biometria foi recusada', async () => {
      const { svc } = build([linha({ aceito: 0 })]);
      expect(await svc.autorizouBiometria(alvo())).toBe(false);
    });

    it('acha pelo documento, mesmo sendo outro registro de visita', async () => {
      // A pessoa é a mesma; o id muda a cada visita.
      const { svc } = build([linha({ id_pessoa: 999 })]);
      expect(await svc.autorizouBiometria(alvo({ idPessoa: 10 }))).toBe(true);
    });

    it('normaliza o documento antes de buscar', async () => {
      const { svc } = build([linha({ doc: '12345678900' })]);
      expect(await svc.autorizouBiometria(alvo({ doc: '123.456.789-00' }))).toBe(true);
    });

    it('sem documento, cai na busca por tipo + id do registro', async () => {
      const { svc } = build([linha({ doc: null })]);
      expect(await svc.autorizouBiometria(alvo({ doc: null }))).toBe(true);
    });

    it('declaração de outro condomínio não vale', async () => {
      const { svc } = build([linha({ id_condominio: 2 })]);
      expect(await svc.autorizouBiometria(alvo({ idCondominio: 1 }))).toBe(false);
    });

    it('vale a declaração MAIS RECENTE', async () => {
      const ontem = new Date(Date.now() - 86400_000);
      const { svc } = build([
        linha({ aceito: 1, registrado_em: ontem }),
        linha({ aceito: 0, registrado_em: new Date() }),
      ]);
      expect(await svc.autorizouBiometria(alvo())).toBe(false);
    });
  });

  describe('registrar', () => {
    it('grava a declaração com quem a colheu', async () => {
      const { svc, registros } = build();
      await svc.registrar({
        ...alvo(),
        biometria: true,
        maiorIdade: true,
        declaradoPorId: 5,
        declaradoPorNome: 'Porteiro João',
      });

      expect(registros).toHaveLength(1);
      expect(registros[0]).toMatchObject({
        aceito: 1,
        maior_idade: 1,
        doc: '12345678900',
        declarado_por_id: 5,
        declarado_por_nome: 'Porteiro João',
        versao: POLITICA_VERSAO,
      });
    });

    // Lente segurança-LGPD (12/12): a prova é JSON — nunca fatiada (o slice(0, 500) a deixava ilegível).
    it('prova: JSON de até 500 grava; maior ou ilegível é descartada (com log), a declaração grava', async () => {
      const { svc, registros } = build();
      const ok = JSON.stringify({ versao: 'voz-2026-12-12', rosto: 'sim', idade: 'tenho 30' });
      await svc.registrar({ ...alvo(), biometria: true, maiorIdade: true, prova: ok });
      const aviso = jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
      await svc.registrar({ ...alvo(), biometria: true, maiorIdade: true, prova: JSON.stringify({ versao: 'v', rosto: 'x'.repeat(600), idade: 'y' }) });
      await svc.registrar({ ...alvo(), biometria: true, maiorIdade: true, prova: '{"versao":"v","rosto":"cort' });
      expect(registros).toHaveLength(3);
      expect(registros[0].prova).toBe(ok);
      expect(registros[1].prova ?? null).toBeNull();
      expect(registros[2].prova ?? null).toBeNull();
      expect(aviso).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(aviso.mock.calls)).not.toMatch(/xxxx|cort/);
    });

    it('grava a recusa também — é fato a registrar', async () => {
      const { svc, registros } = build();
      await svc.registrar({ ...alvo(), biometria: false, maiorIdade: false });
      expect(registros[0].aceito).toBe(0);
    });

    it('revogar não apaga a declaração anterior — append-only', async () => {
      const ontem = new Date(Date.now() - 86400_000);
      const { svc, registros, prisma } = build([linha({ registrado_em: ontem })]);

      await svc.registrar({ ...alvo(), biometria: false, maiorIdade: true });

      expect(registros).toHaveLength(2);
      expect(prisma.consentimentos_Terceiros.update).toBeUndefined();
      expect(await svc.autorizouBiometria(alvo())).toBe(false);
    });
  });

  /**
   * Onda DADOS item 6: a declaração é procurada pelo documento E pelo (tipo, id) — fica a mais
   * recente das duas. Antes, com documento, só o documento contava: a declaração gravada pelo id
   * (cadastro sem documento) sumia quando o documento era preenchido depois.
   */
  describe('documento E id', () => {
    it('declaração gravada pelo id (sem documento) continua valendo depois que o documento é informado', async () => {
      const { svc } = build([linha({ doc: null })]);
      expect(await svc.autorizouBiometria(alvo({ doc: '529.982.247-25' }))).toBe(true);
    });

    it('revisão I2: linha do mesmo (tipo, id) com documento DIFERENTE não vale para o alvo; com doc nulo ou igual vale', async () => {
      const outra = build([linha({ id_pessoa: 10, doc: '99999999999' })]);
      expect(await outra.svc.autorizouBiometria(alvo({ doc: '529.982.247-25' }))).toBe(false);
      const nula = build([linha({ id_pessoa: 10, doc: null })]);
      expect(await nula.svc.autorizouBiometria(alvo({ doc: '529.982.247-25' }))).toBe(true);
      const igual = build([linha({ id_pessoa: 77, doc: '52998224725' })]);
      expect(await igual.svc.autorizouBiometria(alvo({ doc: '529.982.247-25' }))).toBe(true);
      // alvo sem documento: só o par (tipo, id)
      const semDoc = build([linha({ id_pessoa: 10, doc: '99999999999' })]);
      expect(await semDoc.svc.autorizouBiometria(alvo({ doc: null }))).toBe(true);
    });

    it('fica a mais recente das duas buscas (revogação pelo documento vence aceite antigo pelo id)', async () => {
      const antiga = new Date(Date.now() - 86400000);
      const { svc } = build([
        linha({ doc: null, registrado_em: antiga }),
        linha({ id_pessoa: 99, doc: '12345678900', aceito: 0, registrado_em: new Date() }),
      ]);
      expect(await svc.autorizouBiometria(alvo())).toBe(false);
    });

    it('normalização única (a mesma da Pessoa): RGs que só diferem nas letras não se confundem', async () => {
      expect(ConsentimentosTerceirosService.normalizarDoc('AB.123.456')).toBe('AB123456');
      expect(ConsentimentosTerceirosService.normalizarDoc('123.456.789-00')).toBe('12345678900');
      const { svc } = build([linha({ id_pessoa: 50, doc: 'AB123456' })]);
      expect(await svc.autorizouBiometria(alvo({ idPessoa: 51, doc: 'CD123456' }))).toBe(false);
    });
  });
});
