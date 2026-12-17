import { Logger } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { InterfoneEscutaInternoController } from './interfone-escuta-interno.controller';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { escutaPermitida, InterfoneEscutaService, PORTEIRO_ESTADO_TTL_MS, TRECHO_MAX } from './interfone-escuta.service';
import { INTERFONE_VERSAO_ESCUTA } from './interfone-push.service';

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

  it('ligação do console para o facial (portaria_facial, 01/12): só o porteiro que ligou; a do morador (unidade_facial) sem a origem gravada, não', () => {
    const lig = { ...base(), tipo: 'portaria_facial', id_porteiro_origem: 3 };
    expect(escutaPermitida(lig)).toBe(true);
    expect(escutaPermitida({ ...lig, id_porteiro_origem: 5 })).toBe(false);
    expect(escutaPermitida({ ...lig, id_porteiro_origem: null })).toBe(false);
    expect(escutaPermitida({ ...lig, condominio: { central_contratada: 1, ia_portao_ativa: 0 } })).toBe(false);
    expect(escutaPermitida({ ...lig, estado: 'chamando' })).toBe(false);
    // "Ver portão" (unidade_facial) só com o morador que ligou (id_user_origem) — escuta-ver-portao.spec.ts.
    expect(escutaPermitida({ ...base(), tipo: 'unidade_facial', atendida_por_tipo: 'morador', atendida_por_id: 7 })).toBe(false);
    expect(escutaPermitida({ ...base(), tipo: 'unidade_facial', atendida_por_tipo: 'morador', atendida_por_id: 7, id_user_origem: 7 })).toBe(true);
  });
});

describe('escuta na ligação do console para o facial (portaria_facial, 01/12)', () => {
  const lig = () => ({ ...base(), tipo: 'portaria_facial', id_porteiro_origem: 3 });

  it('inicio: "IA ouvindo" só para o porteiro que ligou; trecho vira sugestão só para ele; fim mostra "escuta encerrada"', async () => {
    const { s, rt } = montar(lig());
    await expect(s.inicio(9)).resolves.toEqual({ ok: true });
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:escuta', { id: 9, estado: 'ouvindo' });
    await s.trecho(9, 'meu nome é érica, cpf 529.982.247-25');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, nome: 'Érica', cpf: '52998224725' });
    await s.fim(9, 'porteiro');
    expect(rt.emitirPorteiro).toHaveBeenLastCalledWith(3, 'interfone:escuta', { id: 9, estado: 'encerrada' });
    expect(rt.emitirPortaria).not.toHaveBeenCalled();
    expect(rt.emitToCondominio).not.toHaveBeenCalled();
  });

  it('condomínio sem a portaria virtual (sem IA): fora do escopo, nada emitido', async () => {
    const { s, rt } = montar({ ...lig(), condominio: { central_contratada: 1, ia_portao_ativa: 0 } });
    await expect(s.inicio(9)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
    await s.trecho(9, 'meu nome é érica');
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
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

/**
 * 30/11: a escuta também liga quando o MORADOR atende no app um facial_unidade (IA liberada). Para o
 * morador não há socket: a API guarda em memória o estado e a última sugestão (CPF completo só aqui,
 * até 10 min depois do fim), lidos pelo estado da chamada no app.
 */
describe('InterfoneEscutaService — morador que atendeu no app', () => {
  const doMorador = () => ({ ...base(), tipo: 'facial_unidade', atendida_por_tipo: 'morador', atendida_por_id: 7 });

  it('escutaPermitida: facial atendido pelo morador (inclusive o chamado pela IA); nunca portaria_unidade ou fora da lista', () => {
    expect(escutaPermitida(doMorador())).toBe(true);
    // O morador chamado pela IA (chamar_morador) também ouve: a chamada passou pela IA (ia_iniciada_em).
    expect(escutaPermitida({ ...doMorador(), ia_iniciada_em: new Date() })).toBe(true);
    expect(escutaPermitida({ ...doMorador(), tipo: 'facial_portaria', ia_iniciada_em: new Date() })).toBe(true);
    expect(escutaPermitida({ ...doMorador(), tipo: 'portaria_unidade' })).toBe(false);
    expect(escutaPermitida({ ...doMorador(), id_condominio: 2 })).toBe(false);
    expect(escutaPermitida({ ...doMorador(), atendida_por_id: null })).toBe(false);
    expect(escutaPermitida({ ...doMorador(), estado: 'encerrada' })).toBe(false);
  });

  it('inicio: { ok: true }, estado "ouvindo" em memória e NADA no socket', async () => {
    const { s, rt } = montar(doMorador());
    await expect(s.inicio(9)).resolves.toEqual({ ok: true });
    expect(await s.escutaDoMorador(9, 7)).toEqual({ escuta: 'ouvindo', nome: null, cpf: null, motivo: null, entrega: false, empresa: null });
    for (const f of Object.values(rt)) expect(f).not.toHaveBeenCalled();
  });

  it('só o morador que atendeu lê; outra chamada ou outro morador: null', async () => {
    const { s } = montar(doMorador());
    await s.inicio(9);
    expect(await s.escutaDoMorador(9, 8)).toBeNull();
    expect(await s.escutaDoMorador(10, 7)).toBeNull();
  });

  it('trechos: guarda a última sugestão (nome e CPF), sem socket; CPF com dígito errado não entra', async () => {
    const { s, rt } = montar(doMorador());
    await s.inicio(9);
    await s.trecho(9, 'cpf 529.982.247-26');
    expect(await s.escutaDoMorador(9, 7)).toEqual({ escuta: 'ouvindo', nome: null, cpf: null, motivo: null, entrega: false, empresa: null });
    await s.trecho(9, 'meu nome é érica');
    await s.trecho(9, 'meu nome é érica vilela, cpf 529.982.247-25');
    expect(await s.escutaDoMorador(9, 7)).toEqual({ escuta: 'ouvindo', nome: 'Érica Vilela', cpf: '52998224725', motivo: null, entrega: false, empresa: null });
    // Trecho só com o nome não apaga o CPF já ouvido.
    await s.trecho(9, 'sou a érica vilela');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica Vilela', cpf: '52998224725' });
    for (const f of Object.values(rt)) expect(f).not.toHaveBeenCalled();
  });

  it('revisão 17/12 (regressão): janela de várias linhas — o nome não leva a fala seguinte e o CPF em grupos por extenso entra', async () => {
    const { s, rt } = montar(doMorador());
    await s.inicio(9);
    await s.trecho(9, 'Meu nome é Vinícius\nQual é o sobrenome');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Vinícius', cpf: null });
    // A janela seguinte repete a 1ª fala: "Vinícius" fica confirmado (ouvido em dois trechos), como antes.
    await s.trecho(9, 'Meu nome é Vinícius\nQual é o sobrenome\nbom dia');
    await s.trecho(9, 'Qual é o sobrenome\nbom dia\nmeu cpf é cento e onze, quatrocentos e quarenta e quatro, setecentos e setenta e sete, trinta e cinco');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Vinícius', cpf: '11144477735' });
    for (const f of Object.values(rt)) expect(f).not.toHaveBeenCalled();
  });

  it('trechos: guarda o motivo e a entrega (empresa); entrega não volta atrás e a empresa só troca por outra', async () => {
    const { s, rt } = montar(doMorador());
    await s.inicio(9);
    await s.trecho(9, 'meu nome é érica, vim entregar um documento');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica', motivo: 'entregar um documento', entrega: false, empresa: null });
    // R-entrega: palavra solta não marca; empresa + palavra na mesma fala, sim.
    await s.trecho(9, 'é uma entrega');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ entrega: false, empresa: null, motivo: 'entregar um documento' });
    await s.trecho(9, 'sou do ifood, tenho uma entrega');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ entrega: true, empresa: 'iFood' });
    await s.trecho(9, 'meu nome é érica vilela');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica Vilela', entrega: true, empresa: 'iFood' });
    for (const f of Object.values(rt)) expect(f).not.toHaveBeenCalled();
  });

  it('fim: estado vira encerrada/indisponivel; o CPF completo some no fim e o nome fica até 10 min depois', async () => {
    const { s } = montar(doMorador());
    let agora = 1_000_000;
    s.agora = () => agora;
    await s.inicio(9);
    await s.trecho(9, 'meu nome é érica, cpf 52998224725');
    await s.fim(9, 'chamada');
    expect(await s.escutaDoMorador(9, 7)).toEqual({ escuta: 'encerrada', nome: 'Érica', cpf: null, motivo: null, entrega: false, empresa: null });
    // Trecho atrasado depois do fim é ignorado.
    await s.trecho(9, 'meu nome é joana');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica' });
    agora += 10 * 60_000 - 1;
    expect(await s.escutaDoMorador(9, 7)).not.toBeNull();
    agora += 2;
    expect(await s.escutaDoMorador(9, 7)).toBeNull();
  });

  it('fim por erro, tempo ou lotada também apaga o CPF completo da memória (não só ao vencer)', async () => {
    for (const motivo of ['erro', 'tempo', 'lotada']) {
      const { s } = montar(doMorador());
      s.reconferirErroMs = 0;
      await s.inicio(9);
      await s.trecho(9, 'meu nome é érica, cpf 52998224725');
      await s.fim(9, motivo);
      expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica', cpf: null });
    }
  });

  it('lotada (sem início): "indisponivel" para o morador', async () => {
    const { s } = montar(doMorador());
    await s.fim(9, 'lotada');
    expect(await s.escutaDoMorador(9, 7)).toEqual({ escuta: 'indisponivel', nome: null, cpf: null, motivo: null, entrega: false, empresa: null });
  });

  it('escuta que nunca recebeu o fim (serviço de voz caiu) some em até 30 min', async () => {
    const { s } = montar(doMorador());
    let agora = 5_000_000;
    s.agora = () => agora;
    await s.inicio(9);
    await s.trecho(9, 'cpf 52998224725');
    agora += 30 * 60_000;
    expect(await s.escutaDoMorador(9, 7)).toBeNull();
  });

  it('fora do escopo (portaria_unidade, condomínio sem IA): inicio recusado e nada guardado', async () => {
    for (const c of [{ ...doMorador(), tipo: 'portaria_unidade' }, { ...doMorador(), id_condominio: 2 }]) {
      const { s } = montar(c);
      await expect(s.inicio(9)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
      await s.trecho(9, 'meu nome é érica, cpf 52998224725');
      await s.fim(9, 'chamada');
      expect(await s.escutaDoMorador(9, 7)).toBeNull();
    }
  });

  it('nenhum log com o CPF ouvido', async () => {
    const espias = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
    try {
      const { s } = montar(doMorador());
      await s.inicio(9);
      await s.trecho(9, 'meu nome é érica, cpf 52998224725');
      await s.fim(9, 'erro');
      for (const e of espias) for (const args of e.mock.calls) expect(JSON.stringify(args)).not.toContain('52998224725');
    } finally {
      for (const e of espias) e.mockRestore();
    }
  });
});

describe('InterfoneEscutaService — caça do rosto enquanto a escuta está ligada (30/11)', () => {
  const doMorador = () => ({ ...base(), tipo: 'facial_unidade', atendida_por_tipo: 'morador', atendida_por_id: 7 });

  function comFotos(chamada: any) {
    const atual = { c: chamada as any };
    const nucleo = { carregar: jest.fn(async (id: number) => (atual.c && atual.c.id === id ? atual.c : null)) };
    const rt = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
    const fotos = { iniciarCacaDoRosto: jest.fn(), pararCacaDoRosto: jest.fn() };
    const s = new InterfoneEscutaService(nucleo as any, rt as any, fotos as any);
    s.reconferirErroMs = 0;
    return { s, fotos, atual };
  }

  it('inicio do morador começa a caça; do porteiro (revisão I3) e fora do escopo não', async () => {
    const m = comFotos(doMorador());
    await m.s.inicio(9);
    expect(m.fotos.iniciarCacaDoRosto).toHaveBeenCalledWith(9);
    const porteiro = comFotos(base());
    await expect(porteiro.s.inicio(9)).resolves.toEqual({ ok: true });
    expect(porteiro.fotos.iniciarCacaDoRosto).not.toHaveBeenCalled();
    const fora = comFotos({ ...base(), id_condominio: 2 });
    await fora.s.inicio(9);
    expect(fora.fotos.iniciarCacaDoRosto).not.toHaveBeenCalled();
  });

  it('fim da escuta (porteiro ou morador, qualquer motivo) para a caça', async () => {
    for (const c of [base(), doMorador()]) {
      const m = comFotos(c);
      await m.s.inicio(9);
      await m.s.fim(9, 'tempo');
      expect(m.fotos.pararCacaDoRosto).toHaveBeenCalledWith(9);
    }
    const encerrada = comFotos(base());
    await encerrada.s.inicio(9);
    encerrada.atual.c = { ...base(), estado: 'encerrada', atendida_por_tipo: 'central' };
    await encerrada.s.fim(9, 'chamada');
    expect(encerrada.fotos.pararCacaDoRosto).toHaveBeenCalledWith(9);
  });

  it('sem o serviço de foto: escuta funciona igual', async () => {
    const { s } = montar(doMorador());
    await expect(s.inicio(9)).resolves.toEqual({ ok: true });
    await expect(s.fim(9, 'tempo')).resolves.toEqual({ ok: true });
  });
});

/**
 * R-versao (auditoria 30/11): a escuta do morador (e com ela a caça do rosto e a sugestão) só liga
 * quando o aparelho que atendeu tem a INTERFONE_VERSAO_ESCUTA (4). O porteiro não depende disso.
 */
describe('InterfoneEscutaService — versão do aparelho do morador que atendeu (R-versao)', () => {
  const doMorador = () => ({ ...base(), tipo: 'facial_unidade', atendida_por_tipo: 'morador', atendida_por_id: 7 });

  function comVersao(chamada: any, versao: number) {
    const nucleo = { carregar: jest.fn(async (id: number) => (chamada.id === id ? chamada : null)) };
    const rt = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
    const fotos = { iniciarCacaDoRosto: jest.fn(), pararCacaDoRosto: jest.fn() };
    const versoes = { daChamada: jest.fn(async () => versao) };
    const s = new InterfoneEscutaService(nucleo as any, rt as any, fotos as any, versoes as any);
    s.reconferirErroMs = 0;
    return { s, fotos, versoes };
  }

  it('INTERFONE_VERSAO_ESCUTA é 4', () => {
    expect(INTERFONE_VERSAO_ESCUTA).toBe(4);
  });

  it('aparelho com versão < 4 (ou sem versão): fora do escopo, sem caça do rosto nem sugestão guardada', async () => {
    for (const v of [0, 3]) {
      const m = comVersao(doMorador(), v);
      await expect(m.s.inicio(9)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
      expect(m.versoes.daChamada).toHaveBeenCalledWith(9, 7);
      expect(m.fotos.iniciarCacaDoRosto).not.toHaveBeenCalled();
      await m.s.trecho(9, 'meu nome é érica, cpf 529.982.247-25');
      expect(await m.s.escutaDoMorador(9, 7)).toBeNull();
    }
  });

  it('aparelho com versão ≥ 4: escuta liga como antes', async () => {
    const m = comVersao(doMorador(), 4);
    await expect(m.s.inicio(9)).resolves.toEqual({ ok: true });
    expect(m.fotos.iniciarCacaDoRosto).toHaveBeenCalledWith(9);
  });

  it('morador chamado pela IA (facial_portaria/facial_unidade com ia_iniciada_em): versão ≥ 4 escuta; < 4 não', async () => {
    for (const tipo of ['facial_portaria', 'facial_unidade']) {
      const ia = { ...doMorador(), tipo, ia_iniciada_em: new Date() };
      const novo = comVersao(ia, 4);
      await expect(novo.s.inicio(9)).resolves.toEqual({ ok: true });
      expect(novo.fotos.iniciarCacaDoRosto).toHaveBeenCalledWith(9);
      await novo.s.trecho(9, 'meu nome é érica, cpf 529.982.247-25');
      expect(await novo.s.escutaDoMorador(9, 7)).toMatchObject({ escuta: 'ouvindo' });
      const antigo = comVersao(ia, 3);
      await expect(antigo.s.inicio(9)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
    }
  });

  it('porteiro: a versão do app não conta', async () => {
    const m = comVersao(base(), 0);
    await expect(m.s.inicio(9)).resolves.toEqual({ ok: true });
    expect(m.versoes.daChamada).not.toHaveBeenCalled();
  });
});

describe('InterfoneEscutaService — primeira sugestão confirmada fica (auditoria 30/11: ruído, duas vozes)', () => {
  const doMorador = () => ({ ...base(), tipo: 'facial_unidade', atendida_por_tipo: 'morador', atendida_por_id: 7 });

  it('nome ouvido em dois trechos fica; outra voz depois não troca; o CPF também', async () => {
    const { s } = montar(doMorador());
    await s.inicio(9);
    await s.trecho(9, 'meu nome é érica vilela');
    await s.trecho(9, 'meu nome é érica vilela\nmeu cpf é 529.982.247-25');
    await s.trecho(9, 'meu cpf é 529.982.247-25\nsou o pedro souza');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica Vilela', cpf: '52998224725' });
    await s.trecho(9, 'sou o pedro souza\nmeu cpf é 111.444.777-35');
    expect(await s.escutaDoMorador(9, 7)).toMatchObject({ nome: 'Érica Vilela', cpf: '52998224725' });
  });
});

describe('sugestão ao porteiro com empresa e unidade (15/12, Delivery)', () => {
  const APTOS = [
    { id: 11, apto: '106', bloco: 'A' },
    { id: 12, apto: '106', bloco: 'B' },
    { id: 13, apto: '201', bloco: 'A' },
  ];
  function comBanco(aptos = APTOS, chamada: any = { ...base(), id_facial: 4 }) {
    const m = montar(chamada);
    const prisma = {
      facial_Devices: { findFirst: jest.fn(async () => ({ interfone_blocos: null })) },
      apartamentos: { findMany: jest.fn(async () => aptos) },
    };
    const s = new InterfoneEscutaService(m.nucleo as any, m.rt as any, undefined, undefined, prisma as any);
    s.reconferirErroMs = 0;
    return { ...m, s, prisma };
  }

  it('empresa: "sou do iFood, tenho uma entrega" emite só a empresa e não consulta unidades', async () => {
    const { s, rt, prisma } = comBanco();
    await s.trecho(9, 'sou do iFood, tenho uma entrega');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, empresa: expect.stringMatching(/ifood/i) });
    expect(prisma.apartamentos.findMany).not.toHaveBeenCalled();
  });

  it('unidade: "é pro 106 do bloco A" com um só resultado', async () => {
    const { s, rt } = comBanco();
    await s.trecho(9, 'é pro 106 do bloco A');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', {
      id: 9,
      unidade: { id_apartamento: 11, rotulo: 'Bloco A · Apto 106' },
    });
  });

  it('unidade ambígua ("106" em dois blocos) não emite', async () => {
    const { s, rt } = comBanco();
    await s.trecho(9, 'é pro 106');
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
  });

  it('nome sozinho segue igual, sem consultar unidades', async () => {
    const { s, rt, prisma } = comBanco();
    await s.trecho(9, 'meu nome é érica');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, nome: 'Érica' });
    expect(prisma.apartamentos.findMany).not.toHaveBeenCalled();
  });

  it('chamada atendida pelo morador: nada vai ao porteiro e não consulta unidades', async () => {
    const { s, rt, prisma } = comBanco(APTOS, { ...base(), tipo: 'facial_unidade', atendida_por_tipo: 'morador', atendida_por_id: 7, id_facial: 4 });
    await s.trecho(9, 'sou do iFood, é pro 201 do bloco A');
    expect(rt.emitirPorteiro).not.toHaveBeenCalled();
    expect(prisma.apartamentos.findMany).not.toHaveBeenCalled();
  });

  it('fala solta não vira unidade em condomínio de casas 1..60', async () => {
    const casas = Array.from({ length: 60 }, (_, i) => ({ id: 100 + i, apto: String(i + 1), bloco: null }));
    const { s, rt } = comBanco(casas);
    for (const f of ['meu cpf é 529.982.247-25', 'chego em 10 minutos', 'tenho 30 anos', 'pedido número 12']) await s.trecho(9, f);
    expect(rt.emitirPorteiro).not.toHaveBeenCalledWith(3, 'interfone:sugestao', expect.objectContaining({ unidade: expect.anything() }));
  });

  it('só uma fala anterior tem pista de unidade (a última não): não lê as unidades', async () => {
    const { s, prisma } = comBanco();
    await s.trecho(9, 'é pro 106\nobrigado, bom dia');
    expect(prisma.apartamentos.findMany).not.toHaveBeenCalled();
  });

  it('cache por chamada: vencidos saem no próximo insert e o tamanho tem teto de 200', async () => {
    const { s } = comBanco();
    let agora = 1_000_000;
    s.agora = () => agora;
    const mapa = (s as any).unidadesDaChamada as Map<number, unknown>;
    await s.trecho(9, 'é pro 106');
    expect(mapa.has(9)).toBe(true);
    agora += 61_000;
    mapa.set(77, { ate: agora - 1, todos: [], aptos: [] });
    (s as any).guardarUnidades(10, { ate: agora + 60_000, todos: [], aptos: [] });
    expect(mapa.has(9)).toBe(false);
    expect(mapa.has(77)).toBe(false);
    expect(mapa.has(10)).toBe(true);
    for (let i = 1000; i < 1300; i++) (s as any).guardarUnidades(i, { ate: agora + 60_000, todos: [], aptos: [] });
    expect(mapa.size).toBe(200);
    expect(mapa.has(1299)).toBe(true);
    expect(mapa.has(10)).toBe(false);
  });

  it('a última fala vale mais: "é pro 106" depois "não, desculpa, 107" dá 107', async () => {
    const casas = [106, 107].map((n) => ({ id: n, apto: String(n), bloco: null }));
    const { s, rt } = comBanco(casas);
    await s.trecho(9, 'é pro 106\nnão, desculpa, 107');
    expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:sugestao', { id: 9, unidade: { id_apartamento: 107, rotulo: 'Apto 107' } });
  });

  it('bloco dito antes + apartamento depois: A/106; "pro 106 do bloco B": B/106', async () => {
    const { s, rt } = comBanco();
    await s.trecho(9, 'bloco A\napartamento 106');
    expect(rt.emitirPorteiro).toHaveBeenLastCalledWith(3, 'interfone:sugestao', { id: 9, unidade: { id_apartamento: 11, rotulo: 'Bloco A · Apto 106' } });
    await s.trecho(9, 'pro 106 do bloco B');
    expect(rt.emitirPorteiro).toHaveBeenLastCalledWith(3, 'interfone:sugestao', { id: 9, unidade: { id_apartamento: 12, rotulo: 'Bloco B · Apto 106' } });
  });

  it('nome + unidade no mesmo trecho: dois eventos (nome/empresa já, unidade depois) e o banco é lido uma vez por chamada', async () => {
    const { s, rt, prisma } = comBanco();
    await s.trecho(9, 'meu nome é érica, é pro 201 do bloco A');
    await s.trecho(9, 'apartamento 201 bloco A');
    expect(rt.emitirPorteiro).toHaveBeenNthCalledWith(1, 3, 'interfone:sugestao', { id: 9, nome: 'Érica' });
    expect(rt.emitirPorteiro).toHaveBeenNthCalledWith(2, 3, 'interfone:sugestao', { id: 9, unidade: { id_apartamento: 13, rotulo: 'Bloco A · Apto 201' } });
    expect(prisma.apartamentos.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('InterfoneEscutaService — escuta do porteiro fala a fala (17/12)', () => {
  /** Manda as falas como o serviço de voz: a cada fala final, as últimas 3, uma por linha. */
  async function falar(s: InterfoneEscutaService, falas: string[], passoMs = 2_000) {
    const janela: string[] = [];
    let agora = 5_000_000;
    s.agora = () => agora;
    for (const f of falas) {
      janela.push(f);
      if (janela.length > 3) janela.shift();
      agora += passoMs;
      await s.trecho(9, janela.join('\n'));
    }
  }
  const sugestoes = (rt: { emitirPorteiro: jest.Mock }) =>
    rt.emitirPorteiro.mock.calls.filter((c) => c[1] === 'interfone:sugestao').map((c) => c[2]);
  const nomes = (rt: { emitirPorteiro: jest.Mock }) => sugestoes(rt).filter((d) => d.nome).map((d) => d.nome);

  it('só a fala nova conta: "Meu nome é Vinícius" e depois "Qual é o sobrenome" dá só "Vinícius"', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await falar(s, ['Meu nome é Vinícius', 'Qual é o sobrenome']);
    expect(nomes(rt)).toEqual(['Vinícius']);
  });

  it('nome sem gatilho: "Vinícius Rufini"', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await falar(s, ['bom dia', 'Vinícius Rufini']);
    expect(sugestoes(rt)).toEqual([{ id: 9, nome: 'Vinícius Rufini' }]);
  });

  it('sobrenome em outra fala: "Vinícius" + "Rufini" e "Vinícius" + "Vilela Rufini"; a sugestão leva o nome completo', async () => {
    const um = montar();
    await um.s.inicio(9);
    await falar(um.s, ['meu nome é Vinícius', 'Rufini']);
    expect(nomes(um.rt)).toEqual(['Vinícius', 'Vinícius Rufini']);
    const dois = montar();
    await dois.s.inicio(9);
    await falar(dois.s, ['me chamo Vinícius', 'Vilela Rufini']);
    expect(nomes(dois.rt)).toEqual(['Vinícius', 'Vinícius Vilela Rufini']);
  });

  it('sobrenome depois de ~30 s não entra; gatilho troca o nome', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await falar(s, ['meu nome é Vinícius', 'Rufini'], 31_000);
    expect(nomes(rt)).toEqual(['Vinícius']);
    await falar(s, ['meu nome é João Silva']);
    expect(nomes(rt)).toEqual(['Vinícius', 'João Silva']);
  });

  it('CPF em grupos por extenso ao longo de três falas', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await falar(s, ['cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco']);
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '11144477735' }]);
  });

  it('CPF dígito a dígito em três falas', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await falar(s, ['meu cpf é cinco dois nove', 'nove oito dois dois', 'quatro sete dois cinco']);
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '52998224725' }]);
  });

  it('primeiro trecho com várias falas (as anteriores se perderam): lê todas, em ordem', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await s.trecho(9, 'Meu nome é Vinícius\nRufini\nsetecentos e setenta e sete');
    expect(sugestoes(rt)).toEqual([{ id: 9, nome: 'Vinícius Rufini' }]);
    await s.trecho(9, 'Rufini\nsetecentos e setenta e sete\nRufini');
    expect(sugestoes(rt)).toHaveLength(1);
  });

  it('o fim apaga o que a chamada ouviu: a escuta nova recomeça (nome solto volta a valer, dígitos zerados)', async () => {
    const { s, rt } = montar();
    await s.inicio(9);
    await falar(s, ['Vinícius Rufini', 'cento e onze, quatrocentos e quarenta e quatro']);
    await s.fim(9, 'porteiro');
    await s.inicio(9);
    rt.emitirPorteiro.mockClear();
    await falar(s, ['Ana Souza', 'setecentos e setenta e sete', 'trinta e cinco']);
    expect(sugestoes(rt)).toEqual([{ id: 9, nome: 'Ana Souza' }]);
  });

  it('LGPD: nada do que foi ouvido (nome, sobrenome, dígitos) vai a log', async () => {
    const espias = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
    try {
      const { s } = montar();
      await s.inicio(9);
      await falar(s, ['meu nome é Vinícius', 'Rufini', 'cento e onze, quatrocentos e quarenta e quatro', 'setecentos e setenta e sete', 'trinta e cinco']);
      const linhas = espias.flatMap((e) => e.mock.calls.map((a) => JSON.stringify(a)));
      expect(linhas.some((l) => l.includes('escuta porteiro') && l.includes('nome=true'))).toBe(true);
      expect(linhas.some((l) => l.includes('escuta porteiro') && l.includes('cpf=true'))).toBe(true);
      for (const l of linhas) expect(l).not.toMatch(/Vin[ií]cius|Rufini|111444|11144477735|cento|setecentos/i);
    } finally {
      for (const e of espias) e.mockRestore();
    }
  });
});

describe('InterfoneEscutaService — escuta do porteiro: janela, concorrência e fim (revisão 17/12)', () => {
  const CPF_A = 'cento e onze, quatrocentos e quarenta e quatro';
  const CPF_B = 'setecentos e setenta e sete';
  const CPF_C = 'trinta e cinco';
  /** O serviço com um EstadoCompartilhado (em memória) à vista do teste. */
  function montarCom(ec = new EstadoCompartilhado(null)) {
    const nucleo = { carregar: jest.fn(async (id: number) => (id === 9 ? base() : null)), estadoComp: ec };
    const rt = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
    const s = new InterfoneEscutaService(nucleo as any, rt as any);
    s.reconferirErroMs = 0;
    let agora = 7_000_000;
    s.agora = () => (agora += 1_000);
    return { s, rt, ec };
  }
  const sugestoes = (rt: { emitirPorteiro: jest.Mock }) =>
    rt.emitirPorteiro.mock.calls.filter((c) => c[1] === 'interfone:sugestao').map((c) => c[2]);

  it('reenvio do mesmo trecho não soma os dígitos de novo', async () => {
    const { s, rt } = montarCom();
    await s.inicio(9);
    await s.trecho(9, CPF_A);
    await s.trecho(9, CPF_A);
    await s.trecho(9, `${CPF_A}\n${CPF_B}`);
    await s.trecho(9, `${CPF_A}\n${CPF_B}`);
    await s.trecho(9, `${CPF_A}\n${CPF_B}\n${CPF_C}`);
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '11144477735' }]);
  });

  it('POST perdido: as falas novas da janela entram todas, em ordem', async () => {
    const { s, rt } = montarCom();
    await s.inicio(9);
    await s.trecho(9, CPF_A);
    // O trecho com CPF_B se perdeu; o seguinte traz as duas falas novas.
    await s.trecho(9, `${CPF_A}\n${CPF_B}\n${CPF_C}`);
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '11144477735' }]);
  });

  it('trecho atrasado (contido no que já foi ouvido) é ignorado', async () => {
    const { s, rt } = montarCom();
    await s.inicio(9);
    await s.trecho(9, `bom dia\n${CPF_A}\n${CPF_B}`);
    await s.trecho(9, `bom dia\n${CPF_A}`);
    await s.trecho(9, `${CPF_A}\n${CPF_B}\n${CPF_C}`);
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '11144477735' }]);
  });

  it('fora de ordem: a janela mais nova chega antes; a mais velha não reprocessa nada', async () => {
    const { s, rt } = montarCom();
    await s.inicio(9);
    await s.trecho(9, `oi\nbom dia\n${CPF_A}`);
    await s.trecho(9, `${CPF_A}\n${CPF_B}\n${CPF_C}`); // chegou antes
    await s.trecho(9, `bom dia\n${CPF_A}\n${CPF_B}`); // atrasado
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '11144477735' }]);
  });

  it('primeiro trecho cria o estado com criarSeAusente; os seguintes trocam com substituirSe; TTL de 10 min', async () => {
    const { s, ec } = montarCom();
    const criar = jest.spyOn(ec, 'criarSeAusente');
    const trocar = jest.spyOn(ec, 'substituirSe');
    const definir = jest.spyOn(ec, 'definir');
    await s.inicio(9);
    await s.trecho(9, 'meu nome é Vinícius');
    expect(criar).toHaveBeenCalledWith('interfone:escuta:porteiro:9', expect.anything(), PORTEIRO_ESTADO_TTL_MS);
    await s.trecho(9, 'meu nome é Vinícius\nRufini');
    expect(trocar).toHaveBeenCalledWith('interfone:escuta:porteiro:9', expect.anything(), expect.anything(), PORTEIRO_ESTADO_TTL_MS);
    expect(definir.mock.calls.filter((c: unknown[]) => String(c[0]).includes('porteiro'))).toHaveLength(0);
    expect(PORTEIRO_ESTADO_TTL_MS).toBe(10 * 60_000);
  });

  it('conflito (outra instância gravou no meio): relê e reprocessa sobre o que a outra gravou', async () => {
    const { s, rt, ec } = montarCom();
    await s.inicio(9);
    await s.trecho(9, CPF_A);
    const outro = montarCom(ec);
    const original = EstadoCompartilhado.prototype.substituirSe;
    let primeira = true;
    const trocar = jest.spyOn(ec, 'substituirSe').mockImplementation(async (...args: any[]) => {
      if (primeira) {
        primeira = false;
        // A outra instância ouviu CPF_B e gravou antes desta.
        await outro.s.trecho(9, `${CPF_A}\n${CPF_B}`);
        return false;
      }
      return (original as any).apply(ec, args);
    });
    await s.trecho(9, `${CPF_A}\n${CPF_B}\n${CPF_C}`);
    expect(trocar.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(sugestoes(rt)).toEqual([{ id: 9, cpf: '11144477735' }]);
    expect(sugestoes(outro.rt)).toEqual([]);
  });

  it('m-2: o fim chegou enquanto o trecho gravava: apaga o estado e não emite', async () => {
    const { s, rt, ec } = montarCom();
    await s.inicio(9);
    await s.trecho(9, 'bom dia');
    const original = EstadoCompartilhado.prototype.substituirSe;
    jest.spyOn(ec, 'substituirSe').mockImplementation(async (...args: any[]) => {
      const ok = await (original as any).apply(ec, args);
      // O fim de outra instância chega logo depois desta gravar.
      await ec.definir('interfone:escuta:fim:9', true, 60_000);
      return ok;
    });
    await s.trecho(9, 'bom dia\nmeu nome é Ana Souza');
    expect(sugestoes(rt)).toEqual([]);
    expect(await ec.obter('interfone:escuta:porteiro:9')).toBeNull();
  });

  it('m-3: janela de 600+ caracteres: a 1ª linha (que pode vir cortada) não entra', async () => {
    const longa = 'meu nome é Igor, ' + 'blá '.repeat(150);
    const cortada = montarCom();
    await cortada.s.inicio(9);
    await cortada.s.trecho(9, `${longa}\nbom dia`);
    expect(sugestoes(cortada.rt)).toEqual([]);
    const curta = montarCom();
    await curta.s.inicio(9);
    await curta.s.trecho(9, 'meu nome é Igor, blá blá\nbom dia');
    expect(sugestoes(curta.rt)).toEqual([{ id: 9, nome: 'Igor' }]);
  });

  it('estado num formato antigo (sem a janela) é trocado: a escuta segue', async () => {
    const { s, rt, ec } = montarCom();
    await s.inicio(9);
    await ec.definir('interfone:escuta:porteiro:9', { nome: 'Velho', nome_em: 0, sobrenome_aberto: false, cpf: null, digitos: [], digitos_em: 0 }, 60_000);
    await s.trecho(9, 'meu nome é Ana Souza');
    expect(sugestoes(rt)).toEqual([{ id: 9, nome: 'Ana Souza' }]);
    expect((await ec.obter<{ janela: string[] }>('interfone:escuta:porteiro:9'))?.valor.janela).toHaveLength(1);
  });

  it('conflito 3 vezes seguidas: desiste sem emitir e loga só metadados', async () => {
    const espias = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined));
    try {
      const { s, rt, ec } = montarCom();
      await s.inicio(9);
      await s.trecho(9, CPF_A);
      const trocar = jest.spyOn(ec, 'substituirSe').mockResolvedValue(false);
      await s.trecho(9, `${CPF_A}\nmeu nome é Ana Souza`);
      expect(trocar).toHaveBeenCalledTimes(3);
      expect(sugestoes(rt)).toEqual([]);
      const linhas = espias.flatMap((e) => e.mock.calls.map((a) => JSON.stringify(a)));
      expect(linhas.some((l) => l.includes('conflito'))).toBe(true);
      for (const l of linhas) expect(l).not.toMatch(/Ana|Souza|cento|[0-9a-f]{12}/i);
    } finally {
      for (const e of espias) e.mockRestore();
    }
  });

  it('os hashes das falas ficam só no estado e nunca vão a log', async () => {
    const espias = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined));
    try {
      const { s, ec } = montarCom();
      await s.inicio(9);
      await s.trecho(9, `bom dia\n${CPF_A}`);
      const guardado = (await ec.obter<{ janela: string[] }>('interfone:escuta:porteiro:9'))?.valor;
      expect(guardado?.janela).toHaveLength(2);
      for (const h of guardado?.janela ?? []) expect(h).toMatch(/^[0-9a-f]{16}$/);
      const linhas = espias.flatMap((e) => e.mock.calls.map((a) => JSON.stringify(a)));
      for (const h of guardado?.janela ?? []) for (const l of linhas) expect(l).not.toContain(h);
    } finally {
      for (const e of espias) e.mockRestore();
    }
  });

  it('fim: remove o estado depois de lembrar o fim; erro ao remover não impede o fim', async () => {
    const { s, ec } = montarCom();
    await s.inicio(9);
    await s.trecho(9, 'meu nome é Vinícius');
    const ordem: string[] = [];
    jest.spyOn(ec, 'definir').mockImplementation(async (chave: string) => void ordem.push(`definir ${chave}`));
    const remover = jest.spyOn(ec, 'remover').mockImplementation(async (chave: string) => {
      ordem.push(`remover ${chave}`);
      throw new Error('banco fora');
    });
    await expect(s.fim(9, 'porteiro')).resolves.toEqual({ ok: true });
    expect(ordem).toContain('definir interfone:escuta:fim:9');
    expect(ordem.lastIndexOf('remover interfone:escuta:porteiro:9')).toBeGreaterThan(ordem.indexOf('definir interfone:escuta:fim:9'));
    remover.mockRestore();
  });

  it('fim: trecho que regravou o estado no meio do fim some com a remoção depois do lembrarFim', async () => {
    const { s, ec } = montarCom();
    await s.inicio(9);
    await s.trecho(9, 'meu nome é Vinícius');
    const lembrar = jest.spyOn(ec, 'definir');
    lembrar.mockImplementation(async function (chave: string, valor: unknown, ttl: number) {
      // Um trecho de outra instância grava o estado entre a 1ª remoção e o lembrarFim.
      await EstadoCompartilhado.prototype.criarSeAusente.call(ec, 'interfone:escuta:porteiro:9', { qualquer: 1 }, 60_000);
      return EstadoCompartilhado.prototype.definir.call(ec, chave, valor, ttl);
    });
    await s.fim(9, 'porteiro');
    lembrar.mockRestore();
    expect(await ec.obter('interfone:escuta:porteiro:9')).toBeNull();
  });
});

describe('InterfoneEscutaService — diagnóstico do trecho do porteiro (15/12)', () => {
  /** Linhas de log do prefixo "escuta porteiro" (só metadados). */
  async function linhasDoTrecho(texto: string, chamada: any = base()): Promise<string[]> {
    const espia = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const { s } = montar(chamada);
      await s.trecho(9, texto);
      return espia.mock.calls.map((a) => JSON.stringify(a)).filter((l) => l.includes('escuta porteiro'));
    } finally {
      espia.mockRestore();
    }
  }

  it('uma linha por trecho com chamada, tamanho e o que foi extraído (booleanos), sem conteúdo', async () => {
    const texto = 'meu nome é érica, cpf 529.982.247-25, entrega do ifood';
    const linhas = await linhasDoTrecho(texto);
    expect(linhas).toHaveLength(1);
    const l = linhas[0];
    expect(l).toContain('chamada=9');
    expect(l).toContain(`tamanho=${texto.length}`);
    expect(l).toContain('nome=true');
    expect(l).toContain('cpf=true');
    expect(l).toContain('unidade=false');
    for (const proibido of ['rica', '52998224725', '529.982', 'ifood', 'iFood', 'meu nome']) expect(l).not.toContain(proibido);
  });

  it('trecho sem nada reconhecido também gera a linha (com tudo false)', async () => {
    const linhas = await linhasDoTrecho('bom dia, tudo bem?');
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toContain('nome=false');
    expect(linhas[0]).toContain('cpf=false');
    expect(linhas[0]).toContain('empresa=false');
    expect(linhas[0]).not.toContain('bom dia');
  });

  it('chamada do morador (app): nenhuma linha', async () => {
    expect(await linhasDoTrecho('meu nome é érica', { ...base(), tipo: 'facial_unidade', atendida_por_tipo: 'morador', atendida_por_id: 7 })).toHaveLength(0);
  });

  it('trecho do porteiro descartado: uma linha "descartado=escopo" ou "descartado=fim", sem conteúdo', async () => {
    const fora = await linhasDoTrecho('meu nome é érica, cpf 52998224725', { ...base(), estado: 'encerrada' });
    expect(fora).toHaveLength(1);
    expect(fora[0]).toContain('chamada=9');
    expect(fora[0]).toContain('descartado=escopo');
    expect(fora[0]).not.toMatch(/rica|52998224725|nome=/);

    const espia = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const { s } = montar();
      await s.fim(9, 'porteiro');
      espia.mockClear();
      await s.trecho(9, 'meu nome é érica');
      const linhas = espia.mock.calls.map((a) => JSON.stringify(a)).filter((l) => l.includes('escuta porteiro'));
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toContain('descartado=fim');
      expect(linhas[0]).not.toContain('rica');
    } finally {
      espia.mockRestore();
    }
  });
});
