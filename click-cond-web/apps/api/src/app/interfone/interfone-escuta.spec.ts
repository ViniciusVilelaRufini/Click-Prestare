import { Logger } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { InterfoneEscutaInternoController } from './interfone-escuta-interno.controller';
import { escutaPermitida, InterfoneEscutaService, TRECHO_MAX } from './interfone-escuta.service';

/**
 * Escuta da IA durante a chamada do porteiro (Task 5): o serviço de voz avisa início, trechos e fim; a API
 * sugere nome/CPF e o estado da escuta SÓ para o porteiro que atendeu (sala porteiro:<atendida_por_id>).
 * Nada de trecho em log, nada para a sala da portaria, nada fora do escopo da portaria virtual.
 */

const ENV = 'IA_PORTAO_CONDOMINIOS';
const TOKEN = 'tok-escuta';
const antes = { lista: process.env[ENV], token: process.env['VOZ_INTERNAL_TOKEN'] };
beforeEach(() => {
  process.env[ENV] = '1';
  process.env['VOZ_INTERNAL_TOKEN'] = TOKEN;
});
afterAll(() => {
  for (const [k, v] of [[ENV, antes.lista], ['VOZ_INTERNAL_TOKEN', antes.token]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const base = () => ({
  id: 9,
  id_condominio: 1,
  tipo: 'facial_portaria',
  estado: 'atendida',
  atendida_por_tipo: 'portaria',
  atendida_por_id: 3,
  condominio: { central_contratada: 1, ia_portao_ativa: 1 },
});

function montar(chamada: any = base()) {
  const atual = { c: chamada as any };
  const nucleo = { carregar: jest.fn(async (id: number) => (atual.c && atual.c.id === id ? atual.c : null)) };
  const rt = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
  const s = new InterfoneEscutaService(nucleo as any, rt as any);
  s.reconferirErroMs = 0;
  return { s, rt, nucleo, atual };
}

describe('escutaPermitida', () => {
  it('só facial atendido pelo porteiro em condomínio da IA', () => {
    expect(escutaPermitida(base())).toBe(true);
    expect(escutaPermitida({ ...base(), tipo: 'facial_unidade' })).toBe(true);
    expect(escutaPermitida({ ...base(), tipo: 'unidade_portaria' })).toBe(false);
    expect(escutaPermitida({ ...base(), estado: 'portaria' })).toBe(false);
    expect(escutaPermitida({ ...base(), atendida_por_tipo: 'morador' })).toBe(false);
  });
});

describe('InterfoneEscutaService', () => {
  it('inicio dentro do escopo: { ok: true } e interfone:escuta ouvindo só para porteiro:3', async () => {
    const { s, rt } = montar();
    await expect(s.inicio(9)).resolves.toEqual({ ok: true });
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:escuta', { id: 9, estado: 'ouvindo' });
    expect(rt.emitirPortaria).not.toHaveBeenCalled();
    expect(rt.emitToCondominio).not.toHaveBeenCalled();
  });

  it('inicio fora do escopo (condomínio fora da lista, atendida pelo morador/central, unidade_portaria, ainda na portaria): { ok: false, motivo: "fora_do_escopo" }, nada emitido', async () => {
    const casos: any[] = [
      { ...base(), id_condominio: 2 },
      { ...base(), condominio: { central_contratada: 1, ia_portao_ativa: 0 } },
      { ...base(), atendida_por_tipo: 'morador' },
      { ...base(), atendida_por_tipo: 'central' },
      { ...base(), tipo: 'unidade_portaria' },
      { ...base(), estado: 'portaria', atendida_por_tipo: null, atendida_por_id: null },
      { ...base(), estado: 'encerrada' },
    ];
    for (const c of casos) {
      const { s, rt } = montar(c);
      await expect(s.inicio(9)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
      expect(rt.emitirPorteiro).not.toHaveBeenCalled();
      expect(rt.emitirPortaria).not.toHaveBeenCalled();
    }
  });

  it('chamada inexistente → 404 (inicio, trecho, fim)', async () => {
    const { s } = montar();
    await expect(s.inicio(10)).rejects.toMatchObject({ status: 404 });
    await expect(s.trecho(10, 'oi')).rejects.toMatchObject({ status: 404 });
    await expect(s.fim(10, 'chamada')).rejects.toMatchObject({ status: 404 });
  });

  it('trecho com nome e CPF: interfone:sugestao { id, nome, cpf } só para o porteiro que atendeu', async () => {
    const { s, rt } = montar();
    await expect(s.trecho(9, 'meu nome é érica, cpf 529.982.247-25')).resolves.toEqual({ ok: true });
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, nome: 'Érica', cpf: '52998224725' });
    expect(rt.emitirPortaria).not.toHaveBeenCalled();
    expect(rt.emitToCondominio).not.toHaveBeenCalled();
    expect(rt.emitirCentral).not.toHaveBeenCalled();
  });

  it('trecho sem sugestão não emite; trecho com CPF de dígito errado não emite cpf', async () => {
    const { s, rt } = montar();
    await s.trecho(9, 'bom dia, tudo bem?');
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
    await s.trecho(9, 'cpf 529.982.247-26');
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
    await s.trecho(9, 'meu nome é érica, cpf 529.982.247-26');
    expect(rt.emitirPorteiro).toHaveBeenCalledTimes(1);
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, nome: 'Érica' });
  });

  it('trecho depois de a chamada encerrar: { ok: true } sem emitir', async () => {
    const { s, rt } = montar({ ...base(), estado: 'encerrada' });
    await expect(s.trecho(9, 'meu nome é érica')).resolves.toEqual({ ok: true });
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
  });

  it('trecho fora do escopo: { ok: true } sem emitir', async () => {
    const { s, rt } = montar({ ...base(), atendida_por_tipo: 'morador' });
    await expect(s.trecho(9, 'meu nome é érica')).resolves.toEqual({ ok: true });
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
  });

  it('trecho que chega depois do fim da escuta é ignorado (a chamada segue atendida)', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await s.fim(9, 'porteiro');
    rt.emitirPorteiro.mockClear();
    await expect(s.trecho(9, 'meu nome é érica')).resolves.toEqual({ ok: true });
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
    // Uma escuta nova na mesma chamada volta a valer.
    await s.inicio(9);
    await s.trecho(9, 'meu nome é érica');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, nome: 'Érica' });
  });

  it('texto que não é string ou com mais de 1000 caracteres → 400', async () => {
    const { s, nucleo } = montar();
    for (const t of [undefined, null, 5, {}, ['a'], 'a'.repeat(TRECHO_MAX + 1)]) {
      await expect(s.trecho(9, t)).rejects.toMatchObject({ status: 400 });
    }
    expect(nucleo.carregar).not.toHaveBeenCalled();
    expect(TRECHO_MAX).toBe(1000);
    await expect(s.trecho(9, 'a'.repeat(TRECHO_MAX))).resolves.toEqual({ ok: true });
  });

  it('fim: lotada/erro → indisponivel; tempo/porteiro/chamada → encerrada; motivo estranho → 400', async () => {
    for (const [motivo, estado] of [
      ['lotada', 'indisponivel'],
      ['erro', 'indisponivel'],
      ['tempo', 'encerrada'],
      ['porteiro', 'encerrada'],
      ['chamada', 'encerrada'],
    ] as const) {
      const { s, rt } = montar();
      await expect(s.fim(9, motivo)).resolves.toEqual({ ok: true });
      expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:escuta', { id: 9, estado });
      expect(rt.emitirPortaria).not.toHaveBeenCalled();
    }
    for (const m of ['x', undefined, 1, null, 'LOTADA']) {
      const { s, nucleo } = montar();
      await expect(s.fim(9, m)).rejects.toMatchObject({ status: 400 });
      expect(nucleo.carregar).not.toHaveBeenCalled();
    }
  });

  it('fim com erro quando a chamada já encerrou (o visitante desligou): escuta encerrada, não indisponível', async () => {
    const { s, rt } = montar({ ...base(), estado: 'encerrada' });
    await s.fim(9, 'erro');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:escuta', { id: 9, estado: 'encerrada' });
  });

  it('fim com erro e a chamada encerrando logo depois (snoop caiu antes da origem): reconfere e mostra encerrada', async () => {
    const { s, rt, atual, nucleo } = montar();
    nucleo.carregar.mockImplementationOnce(async () => {
      const lida = { ...atual.c };
      atual.c = { ...atual.c, estado: 'encerrada' };
      return lida;
    });
    await s.fim(9, 'erro');
    expect(nucleo.carregar).toHaveBeenCalledTimes(2);
    expect(rt.emitirPorteiro).toHaveBeenCalledTimes(1);
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:escuta', { id: 9, estado: 'encerrada' });
  });

  it('fim fora do escopo (inclusive lotada): { ok: true } sem emitir', async () => {
    for (const c of [{ ...base(), id_condominio: 2 }, { ...base(), atendida_por_tipo: 'central' }, { ...base(), tipo: 'unidade_portaria' }]) {
      for (const motivo of ['lotada', 'erro', 'chamada']) {
        const { s, rt } = montar(c);
        await expect(s.fim(9, motivo)).resolves.toEqual({ ok: true });
        expect(rt.emitirPorteiro).not.toHaveBeenCalled();
      }
    }
  });

  it('nenhum log com o texto do trecho', async () => {
    const espias = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
    const estaticos = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger, m).mockImplementation(() => undefined),
    );
    const cons = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(() => undefined),
    );
    try {
      const { s } = montar();
      await s.trecho(9, 'meu nome é érica, cpf 52998224725 tá');
      await s.fim(9, 'erro');
      const { s: fora } = montar({ ...base(), estado: 'encerrada' });
      await fora.trecho(9, 'cpf 52998224725');
      for (const e of [...espias, ...estaticos, ...cons]) {
        for (const args of e.mock.calls) expect(JSON.stringify(args)).not.toContain('52998224725');
      }
    } finally {
      for (const e of [...espias, ...estaticos, ...cons]) e.mockRestore();
    }
  });
});

describe('InterfoneEscutaInternoController', () => {
  it('é pública e toda rota responde com no-store', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, InterfoneEscutaInternoController)).toBe(true);
    expect(Reflect.getMetadata('path', InterfoneEscutaInternoController)).toBe('interno/interfone/chamadas/:id/escuta');
    for (const r of ['inicio', 'trecho', 'fim']) {
      const h = Reflect.getMetadata('__headers__', (InterfoneEscutaInternoController.prototype as any)[r]) ?? [];
      expect({ r, h }).toEqual({ r, h: expect.arrayContaining([{ name: 'Cache-Control', value: 'no-store' }]) });
      expect(Reflect.getMetadata('__httpCode__', (InterfoneEscutaInternoController.prototype as any)[r])).toBe(200);
    }
  });

  it('controller: sem x-voz-token → 401 antes de carregar a chamada', async () => {
    const { s, nucleo } = montar();
    const ctl = new InterfoneEscutaInternoController(s);
    for (const token of [undefined, 'errado']) {
      await expect(Promise.resolve().then(() => ctl.inicio(token, 9))).rejects.toMatchObject({ status: 401 });
      await expect(Promise.resolve().then(() => ctl.trecho(token, 9, { texto: 'oi' }))).rejects.toMatchObject({ status: 401 });
      await expect(Promise.resolve().then(() => ctl.fim(token, 9, { motivo: 'chamada' }))).rejects.toMatchObject({ status: 401 });
    }
    expect(nucleo.carregar).not.toHaveBeenCalled();
    await expect(ctl.inicio(TOKEN, 9)).resolves.toEqual({ ok: true });
    await expect(ctl.trecho(TOKEN, 9, { texto: 'oi' })).resolves.toEqual({ ok: true });
    await expect(ctl.fim(TOKEN, 9, { motivo: 'chamada' })).resolves.toEqual({ ok: true });
  });
});
