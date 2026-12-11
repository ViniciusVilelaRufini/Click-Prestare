import { ArgumentsHost } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import * as fs from 'fs';
import * as path from 'path';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { CargaAlarme, CargaFimAlarme, MotivoFimAlarme, mensagemDoAlarme } from './alarme-cargas';
import type { AlarmeDetalhe, AlarmesDoPlantao, Negado } from './alarme-plantao.tipos';
import { PlantaoAppController } from './plantao-app.controller';

/**
 * Contrato API → app do alarme de plantão: grava as cargas REAIS do push (alarme-cargas.ts) e as respostas
 * REAIS das rotas (controller + AllExceptionsFilter global) em fixtures JSON que os testes do app
 * (click-cond-app/test/plantao/contrato_*_test.dart) leem. Rodar este teste regera as fixtures; o diff do git
 * mostra qualquer mudança no contrato.
 */
const DESTINO = path.resolve(__dirname, '../../../../../../click-cond-app/click-cond-app/test/plantao/fixtures');
const AGORA = Date.UTC(2026, 11, 11, 6, 2, 11);
const USER = { sub: 7, user: { id: 7 }, typeAccess: 'Morador' } as any;

function gravar(nome: string, valor: unknown): void {
  fs.mkdirSync(DESTINO, { recursive: true });
  fs.writeFileSync(path.join(DESTINO, nome), JSON.stringify(valor, null, 2) + '\n', 'utf8');
}

const ALARME: CargaAlarme = {
  tipo: 'alarme',
  id: 123,
  titulo: 'Pânico acionado — Res. Boa Vista',
  corpo: 'Botão de pânico da guarita',
  motivo: 'alarme',
  criadoEm: new Date(AGORA),
  passo: 0,
};

/** Os textos que o núcleo (alarme-plantao.service.ts) manda em cada fim. */
const FINS: Record<MotivoFimAlarme, Omit<CargaFimAlarme, 'tipo' | 'id' | 'titulo' | 'motivo'>> = {
  ciente: { texto: 'Ana Souza está cuidando', cienteNome: 'Ana Souza', cientePor: 7 },
  passou: { texto: 'Alarme passou para o próximo responsável. Toque para ver.' },
  esgotado: { texto: 'Ninguém confirmou o alarme. Confira o console.' },
  resolvido: { texto: 'Visto no console por Porteiro João' },
  cancelado: { texto: 'A portaria virtual voltou ao ar' },
};

/** Resposta HTTP como sai na rede: o controller + o filtro global de exceções do main.ts. */
async function respostaReal(chamar: () => Promise<unknown>, url: string): Promise<{ status: number; body: unknown }> {
  try {
    return { status: 200, body: await chamar() };
  } catch (e) {
    let saida: { status: number; body: unknown } | null = null;
    const host = {
      httpAdapter: {
        getRequestUrl: (req: any) => req.url,
        reply: (_res: unknown, body: unknown, status: number) => {
          saida = { status, body };
        },
      },
    } as unknown as HttpAdapterHost;
    const filtro = new AllExceptionsFilter(host);
    (filtro as any).logger = { warn: () => undefined, error: () => undefined };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => ({ url, headers: {} }), getResponse: () => ({}) }),
    } as unknown as ArgumentsHost;
    filtro.catch(e, ctx);
    if (!saida) throw new Error('filtro não respondeu');
    return JSON.parse(JSON.stringify(saida));
  }
}

const DETALHE: AlarmeDetalhe = {
  id: 123,
  motivo: 'alarme',
  titulo: 'Pânico acionado',
  corpo: 'Botão de pânico da guarita',
  condominio: 'Res. Boa Vista',
  criado_em: new Date(AGORA).toISOString(),
  estado: 'tocando',
  ciente_nome: null,
  encerrado_motivo: null,
  sou_alvo_agora: true,
  repeticoes: 2,
};

function controller(over: Partial<AlarmesDoPlantao>): PlantaoAppController {
  const base: AlarmesDoPlantao = {
    detalhe: async () => DETALHE,
    ciente: async () => ({ ok: true }),
    naoPosso: async () => ({ ok: true }),
    abertosDoUsuario: async () => [DETALHE],
    teste: async () => ({ ok: true, id: 124 }),
    meuPlantao: async () => ({ responsavel: true, alarmes: true }),
    doDia: async () => [],
  };
  return new PlantaoAppController({ ...base, ...over });
}

const neg = (motivo: Negado['motivo'], extra: Partial<Negado> = {}): Negado => ({ ok: false, motivo, ...extra });

describe('fixtures do contrato API → app (alarme de plantão)', () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: AGORA });
  });
  afterAll(() => jest.useRealTimers());

  it('push de alarme e de fim (Android e iPhone)', () => {
    const op = { agoraMs: AGORA, ttlMs: 45_000 };
    gravar('push_alarme_android.json', mensagemDoAlarme('tok-android', 'android', ALARME, op));
    gravar('push_alarme_android_todos.json', mensagemDoAlarme('tok-android', 'android', { ...ALARME, passo: 100 }, op));
    gravar('push_alarme_ios.json', mensagemDoAlarme('tok-ios', 'iOS', ALARME, op));
    for (const [motivo, resto] of Object.entries(FINS) as Array<[MotivoFimAlarme, (typeof FINS)[MotivoFimAlarme]]>) {
      const carga: CargaFimAlarme = { tipo: 'fim', id: 123, titulo: ALARME.titulo, motivo, ...resto };
      gravar(`push_fim_${motivo}_android.json`, mensagemDoAlarme('tok-android', 'android', carga, op));
      gravar(`push_fim_${motivo}_ios.json`, mensagemDoAlarme('tok-ios', 'iOS', carga, op));
    }
  });

  it('respostas das rotas do app (corpo exato da rede)', async () => {
    const r: Record<string, { status: number; body: unknown }> = {};
    r['detalhe_200'] = await respostaReal(() => controller({}).detalhe(123, USER), '/plantao/alarmes/123');
    r['detalhe_ciente_200'] = await respostaReal(
      () => controller({ detalhe: async () => ({ ...DETALHE, estado: 'ciente', ciente_nome: 'Ana Souza', encerrado_motivo: 'ciente', sou_alvo_agora: false }) }).detalhe(123, USER),
      '/plantao/alarmes/123',
    );
    r['abertos_200'] = await respostaReal(() => controller({}).abertos('1', USER), '/plantao/alarmes');
    r['meu_plantao_200'] = await respostaReal(() => controller({}).meuPlantao(USER), '/plantao/meu-plantao');
    r['ciente_200'] = await respostaReal(() => controller({}).ciente(123, USER), '/plantao/alarmes/123/ciente');
    r['ciente_409_ja_ciente'] = await respostaReal(
      () => controller({ ciente: async () => neg('ja_ciente', { ciente_nome: 'Ana Souza' }) }).ciente(123, USER),
      '/plantao/alarmes/123/ciente',
    );
    r['ciente_409_ja_ciente_sem_nome'] = await respostaReal(
      () => controller({ ciente: async () => neg('ja_ciente', { ciente_nome: null }) }).ciente(123, USER),
      '/plantao/alarmes/123/ciente',
    );
    r['ciente_410'] = await respostaReal(() => controller({ ciente: async () => neg('encerrado') }).ciente(123, USER), '/plantao/alarmes/123/ciente');
    r['ciente_403'] = await respostaReal(() => controller({ ciente: async () => neg('proibido') }).ciente(123, USER), '/plantao/alarmes/123/ciente');
    r['ciente_404'] = await respostaReal(() => controller({ ciente: async () => neg('nao_existe') }).ciente(123, USER), '/plantao/alarmes/123/ciente');
    r['nao_posso_200'] = await respostaReal(() => controller({}).naoPosso(123, USER), '/plantao/alarmes/123/nao-posso');
    r['nao_posso_409'] = await respostaReal(
      () => controller({ naoPosso: async () => neg('nao_e_a_vez') }).naoPosso(123, USER),
      '/plantao/alarmes/123/nao-posso',
    );
    r['nao_posso_410'] = await respostaReal(() => controller({ naoPosso: async () => neg('encerrado') }).naoPosso(123, USER), '/plantao/alarmes/123/nao-posso');
    r['teste_200'] = await respostaReal(() => controller({}).teste(USER), '/plantao/alarmes/teste');
    r['teste_403'] = await respostaReal(() => controller({ teste: async () => neg('nao_responsavel') }).teste(USER), '/plantao/alarmes/teste');
    r['teste_429'] = await respostaReal(() => controller({ teste: async () => neg('teto') }).teste(USER), '/plantao/alarmes/teste');
    r['detalhe_404'] = await respostaReal(() => controller({ detalhe: async () => neg('nao_existe') }).detalhe(999, USER), '/plantao/alarmes/999');
    gravar('respostas_rotas.json', r);

    expect(r['ciente_409_ja_ciente']).toEqual({
      status: 409,
      body: expect.objectContaining({ motivo: 'ja_ciente', ciente_nome: 'Ana Souza', statusCode: 409 }),
    });
    expect(r['teste_429'].status).toBe(429);
  });
});
