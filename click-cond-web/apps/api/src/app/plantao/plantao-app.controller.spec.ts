import { HttpException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { UsuarioAppGuard } from '../auth/usuario-app.guard';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import type { AlarmeDetalhe, AlarmesDoPlantao } from './alarme-plantao.tipos';
import { PlantaoAppController } from './plantao-app.controller';

const MORADOR = { sub: 7, typeAccess: 'Morador', nome: 'Bia' } as any;
const PORTEIRO = { sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã' } as any;

const DETALHE: AlarmeDetalhe = {
  id: 10, motivo: 'alarme', titulo: 'Pânico na guarita', corpo: 'Botão de pânico', condominio: 'Boa Vista',
  criado_em: '2026-12-11T03:00:00.000Z', estado: 'tocando', ciente_nome: null, encerrado_motivo: null,
  sou_alvo_agora: true, repeticoes: 0,
};

function nucleo(over: Partial<Record<keyof AlarmesDoPlantao, jest.Mock>> = {}) {
  const n = {
    detalhe: jest.fn(async () => DETALHE),
    ciente: jest.fn(async () => ({ ok: true })),
    naoPosso: jest.fn(async () => ({ ok: true })),
    abertosDoUsuario: jest.fn(async () => [DETALHE]),
    teste: jest.fn(async () => ({ ok: true, id: 99 })),
    meuPlantao: jest.fn(async () => ({ responsavel: true, alarmes: true })),
    doDia: jest.fn(async () => []),
    ...over,
  };
  return { n, c: new PlantaoAppController(n as unknown as AlarmesDoPlantao) };
}

async function erro(p: Promise<unknown>): Promise<{ status: number; body: any }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), body: e.getResponse() };
    throw e;
  }
  throw new Error('esperava erro HTTP');
}

const negado = (motivo: string, extra: object = {}) => jest.fn(async () => ({ ok: false, motivo, ...extra }));

describe('PlantaoAppController', () => {
  it('só token do app (UsuarioAppGuard na classe); porteiro → 403 antes do núcleo', async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PlantaoAppController)).toContain(UsuarioAppGuard);
    const { n, c } = nucleo();
    expect((await erro(c.detalhe(10, PORTEIRO))).status).toBe(403);
    expect((await erro(c.ciente(10, PORTEIRO))).status).toBe(403);
    expect((await erro(c.meuPlantao(PORTEIRO))).status).toBe(403);
    expect(n.detalhe).not.toHaveBeenCalled();
    expect(n.ciente).not.toHaveBeenCalled();
  });

  describe('GET plantao/alarmes/:id', () => {
    it('200: devolve o detalhe do usuário do token', async () => {
      const { n, c } = nucleo();
      expect(await c.detalhe(10, MORADOR)).toEqual(DETALHE);
      expect(n.detalhe).toHaveBeenCalledWith(10, 7);
    });
    it('nao_existe → 404; proibido → 403', async () => {
      expect((await erro(nucleo({ detalhe: negado('nao_existe') }).c.detalhe(10, MORADOR))).status).toBe(404);
      const r = await erro(nucleo({ detalhe: negado('proibido') }).c.detalhe(10, MORADOR));
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ motivo: 'proibido' });
    });
  });

  describe('POST plantao/alarmes/:id/ciente', () => {
    it('200 { estado: "ciente" }', async () => {
      const { n, c } = nucleo();
      expect(await c.ciente(10, MORADOR)).toEqual({ estado: 'ciente' });
      expect(n.ciente).toHaveBeenCalledWith(10, 7);
    });
    it('ja_ciente → 409 com o nome de quem assumiu', async () => {
      const r = await erro(nucleo({ ciente: negado('ja_ciente', { ciente_nome: 'Caio' }) }).c.ciente(10, MORADOR));
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ motivo: 'ja_ciente', ciente_nome: 'Caio' });
    });
    it('encerrado → 410; proibido → 403; nao_existe → 404', async () => {
      const r = await erro(nucleo({ ciente: negado('encerrado') }).c.ciente(10, MORADOR));
      expect(r.status).toBe(410);
      expect(r.body).toMatchObject({ motivo: 'encerrado' });
      expect((await erro(nucleo({ ciente: negado('proibido') }).c.ciente(10, MORADOR))).status).toBe(403);
      expect((await erro(nucleo({ ciente: negado('nao_existe') }).c.ciente(10, MORADOR))).status).toBe(404);
    });
    it('sem auditoria automática (o núcleo grava PLANTAO_ALARME_CIENTE)', () => {
      expect(Reflect.getMetadata(SKIP_AUDIT_KEY, PlantaoAppController.prototype.ciente)).toBe(true);
    });
  });

  describe('POST plantao/alarmes/:id/nao-posso', () => {
    it('200 { ok: true }', async () => {
      const { n, c } = nucleo();
      expect(await c.naoPosso(10, MORADOR)).toEqual({ ok: true });
      expect(n.naoPosso).toHaveBeenCalledWith(10, 7);
    });
    it('nao_e_a_vez → 409; encerrado → 410; proibido → 403; nao_existe → 404', async () => {
      const r = await erro(nucleo({ naoPosso: negado('nao_e_a_vez') }).c.naoPosso(10, MORADOR));
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ motivo: 'nao_e_a_vez' });
      expect((await erro(nucleo({ naoPosso: negado('encerrado') }).c.naoPosso(10, MORADOR))).status).toBe(410);
      expect((await erro(nucleo({ naoPosso: negado('proibido') }).c.naoPosso(10, MORADOR))).status).toBe(403);
      expect((await erro(nucleo({ naoPosso: negado('nao_existe') }).c.naoPosso(10, MORADOR))).status).toBe(404);
    });
  });

  describe('GET plantao/alarmes?abertos=1', () => {
    it('devolve os alarmes em que o próprio usuário foi alcançado', async () => {
      const { n, c } = nucleo();
      expect(await c.abertos('1', MORADOR)).toEqual([DETALHE]);
      expect(n.abertosDoUsuario).toHaveBeenCalledWith(7);
    });
  });

  describe('POST plantao/alarmes/teste', () => {
    it('200 { ok: true, id }', async () => {
      const { n, c } = nucleo();
      expect(await c.teste(MORADOR)).toEqual({ ok: true, id: 99 });
      expect(n.teste).toHaveBeenCalledWith(7);
    });
    it('nao_responsavel → 403; teto → 429', async () => {
      const r = await erro(nucleo({ teste: negado('nao_responsavel') }).c.teste(MORADOR));
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ motivo: 'nao_responsavel' });
      const t = await erro(nucleo({ teste: negado('teto') }).c.teste(MORADOR));
      expect(t.status).toBe(429);
      expect(t.body).toMatchObject({ motivo: 'teto' });
    });
  });

  describe('GET plantao/meu-plantao', () => {
    it('devolve { responsavel, alarmes } do usuário do token', async () => {
      const { n, c } = nucleo();
      expect(await c.meuPlantao(MORADOR)).toEqual({ responsavel: true, alarmes: true });
      expect(n.meuPlantao).toHaveBeenCalledWith(7);
    });
  });
});
