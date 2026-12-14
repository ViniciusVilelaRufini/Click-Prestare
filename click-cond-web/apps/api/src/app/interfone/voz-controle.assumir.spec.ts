// Revisão final (14/12): o assumir distingue "a voz recusou" (desfaz o dono) de "sem resposta" (mantém).
import { VozControleClient } from './voz-controle.client';

describe('VozControleClient.assumir', () => {
  const antes = process.env['VOZ_INTERNAL_TOKEN'];
  beforeAll(() => (process.env['VOZ_INTERNAL_TOKEN'] = 'tok'));
  afterAll(() => (process.env['VOZ_INTERNAL_TOKEN'] = antes));

  function com(resposta: () => Promise<Response>) {
    const c = new VozControleClient();
    const chamadas: any[] = [];
    c.fetch = (async (...a: any[]) => {
      chamadas.push(a);
      return resposta();
    }) as any;
    return { c, chamadas };
  }

  it('200 ok → ok, com o uid no corpo', async () => {
    const { c, chamadas } = com(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(c.assumir(77, 42)).resolves.toBe('ok');
    expect(chamadas[0][0]).toMatch(/\/controle\/chamadas\/77\/assumir$/);
    expect(JSON.parse(chamadas[0][1].body)).toEqual({ uid: 42 });
  });

  it('409 ou 404 → recusado', async () => {
    await expect(com(async () => new Response('{"ok":false}', { status: 409 })).c.assumir(77, 42)).resolves.toBe('recusado');
    await expect(com(async () => new Response('{"ok":false}', { status: 404 })).c.assumir(77, 42)).resolves.toBe('recusado');
  });

  // Teste real 14/12: a voz respondeu 500 ("servico.assumir is not a function") e a API manteve o dono — o app
  // mostrou a conversa com o morador ainda mudo. Resposta de erro da voz = não assumiu.
  it('500, 502 ou 503 (a voz respondeu que não fez) → erro', async () => {
    for (const status of [500, 502, 503]) {
      await expect(com(async () => new Response('', { status })).c.assumir(77, 42)).resolves.toBe('erro');
    }
  });

  it('504, rede ou timeout (sem saber se fez) → falha', async () => {
    await expect(com(async () => new Response('', { status: 504 })).c.assumir(77, 42)).resolves.toBe('falha');
    await expect(com(async () => { throw new Error('timeout'); }).c.assumir(77, 42)).resolves.toBe('falha');
  });

  it('uid inválido → recusado sem chamar', async () => {
    const { c, chamadas } = com(async () => new Response('{}', { status: 200 }));
    await expect(c.assumir(77, 0)).resolves.toBe('recusado');
    expect(chamadas).toHaveLength(0);
  });
});
