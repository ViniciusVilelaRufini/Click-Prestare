import { CACA_INTERVALO_MS, CACA_MAX_TENTATIVAS, CacadorDeRosto } from './cacador-rosto';
import type { ResultadoTentativa } from './cacador-rosto';

/**
 * Caçador de rosto (30/11): enquanto a escuta está ligada na chamada do facial, tenta a foto do rosto
 * a cada ~3 s, no máximo 10 vezes por chamada, e para no primeiro rosto aprovado (ou quando a escuta
 * ou a chamada acaba). Nunca duas tentativas ao mesmo tempo; nunca lança.
 */

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function montar(respostas: Array<ResultadoTentativa | Error> = []) {
  const fila = [...respostas];
  const tentar = jest.fn(async (_id: number): Promise<ResultadoTentativa> => {
    const r = fila.length ? fila.shift()! : 'tentar_de_novo';
    if (r instanceof Error) throw r;
    return r;
  });
  const cacador = new CacadorDeRosto(tentar);
  return { cacador, tentar };
}

describe('CacadorDeRosto', () => {
  it('constantes do pedido: a cada 3 s, no máximo 10 tentativas', () => {
    expect(CACA_INTERVALO_MS).toBe(3_000);
    expect(CACA_MAX_TENTATIVAS).toBe(10);
  });

  it('sem caça: status null', () => {
    const { cacador } = montar();
    expect(cacador.status(70)).toBeNull();
  });

  it('iniciar: procurando, primeira tentativa logo, depois a cada 3 s', async () => {
    const { cacador, tentar } = montar();
    cacador.iniciar(70);
    expect(cacador.status(70)).toBe('procurando');
    await jest.advanceTimersByTimeAsync(0);
    expect(tentar).toHaveBeenCalledTimes(1);
    expect(tentar).toHaveBeenCalledWith(70);
    await jest.advanceTimersByTimeAsync(2_999);
    expect(tentar).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(tentar).toHaveBeenCalledTimes(2);
  });

  it('para no primeiro rosto aprovado: encontrado, sem novas tentativas', async () => {
    const { cacador, tentar } = montar(['tentar_de_novo', 'encontrado']);
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tentar).toHaveBeenCalledTimes(2);
    expect(cacador.status(70)).toBe('encontrado');
  });

  it('no máximo 10 tentativas por chamada; depois, sem_rosto', async () => {
    const { cacador, tentar } = montar();
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(tentar).toHaveBeenCalledTimes(10);
    expect(cacador.status(70)).toBe('sem_rosto');
    // Recomeçar a escuta na mesma chamada não ganha tentativas novas.
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tentar).toHaveBeenCalledTimes(10);
    expect(cacador.status(70)).toBe('sem_rosto');
  });

  it('"parar" (chamada encerrada, sem câmera): sem_rosto na hora', async () => {
    const { cacador, tentar } = montar(['parar']);
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tentar).toHaveBeenCalledTimes(1);
    expect(cacador.status(70)).toBe('sem_rosto');
  });

  it('parar (fim da escuta): não tenta mais; procurando vira sem_rosto', async () => {
    const { cacador, tentar } = montar();
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(0);
    cacador.parar(70);
    expect(cacador.status(70)).toBe('sem_rosto');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tentar).toHaveBeenCalledTimes(1);
  });

  it('escuta recomeçada depois de parar continua com as tentativas que sobraram', async () => {
    const { cacador, tentar } = montar();
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(tentar).toHaveBeenCalledTimes(2);
    cacador.parar(70);
    cacador.iniciar(70);
    expect(cacador.status(70)).toBe('procurando');
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(tentar).toHaveBeenCalledTimes(10);
  });

  it('nunca duas tentativas ao mesmo tempo: a próxima só 3 s depois que a anterior terminou', async () => {
    let soltar: (r: ResultadoTentativa) => void = () => undefined;
    let emCurso = 0;
    let maximo = 0;
    const tentar = jest.fn(
      () =>
        new Promise<ResultadoTentativa>((r) => {
          emCurso++;
          maximo = Math.max(maximo, emCurso);
          soltar = (v) => {
            emCurso--;
            r(v);
          };
        }),
    );
    const cacador = new CacadorDeRosto(tentar);
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(0);
    // A tentativa demora 20 s (Rekognition lento): nada de outra no meio, nem com iniciar de novo.
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(tentar).toHaveBeenCalledTimes(1);
    soltar('tentar_de_novo');
    await jest.advanceTimersByTimeAsync(2_999);
    expect(tentar).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(tentar).toHaveBeenCalledTimes(2);
    expect(maximo).toBe(1);
  });

  it('rosto achado na tentativa que terminou depois do fim da escuta vale', async () => {
    let soltar: (r: ResultadoTentativa) => void = () => undefined;
    const tentar = jest.fn(() => new Promise<ResultadoTentativa>((r) => (soltar = r)));
    const cacador = new CacadorDeRosto(tentar);
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(0);
    cacador.parar(70);
    soltar('encontrado');
    await jest.advanceTimersByTimeAsync(0);
    expect(cacador.status(70)).toBe('encontrado');
  });

  it('tentativa que lança conta como falha e não derruba a caça', async () => {
    const { cacador, tentar } = montar([new Error('boom'), 'encontrado']);
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(tentar).toHaveBeenCalledTimes(2);
    expect(cacador.status(70)).toBe('encontrado');
  });

  it('achou (foto tirada pelo botão): encontrado e a caça para', async () => {
    const { cacador, tentar } = montar();
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(0);
    cacador.achou(70);
    expect(cacador.status(70)).toBe('encontrado');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tentar).toHaveBeenCalledTimes(1);
    // Achado não recomeça.
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tentar).toHaveBeenCalledTimes(1);
    expect(cacador.status(70)).toBe('encontrado');
  });

  it('chamadas diferentes caçam em separado', async () => {
    const { cacador, tentar } = montar(['encontrado']);
    cacador.iniciar(70);
    cacador.iniciar(71);
    await jest.advanceTimersByTimeAsync(0);
    expect(tentar).toHaveBeenCalledWith(70);
    expect(tentar).toHaveBeenCalledWith(71);
    expect(cacador.status(70)).toBe('encontrado');
    expect(cacador.status(71)).toBe('procurando');
    cacador.parar(71);
  });

  it('a lembrança da caça some 30 min depois do início (memória limpa)', async () => {
    let agora = 1_000_000;
    const tentar = jest.fn(async (): Promise<ResultadoTentativa> => 'parar');
    const cacador = new CacadorDeRosto(tentar);
    cacador.agora = () => agora;
    cacador.iniciar(70);
    await jest.advanceTimersByTimeAsync(0);
    expect(cacador.status(70)).toBe('sem_rosto');
    agora += 30 * 60_000;
    expect(cacador.status(70)).toBeNull();
  });
});
