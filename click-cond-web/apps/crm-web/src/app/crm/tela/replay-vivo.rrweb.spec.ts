import { ATRASO_MAX_MS, ReplayVivo, VIGIA_MS } from './replay-vivo';
import type { EventoTela } from './tela-eventos';

/**
 * Replayer de verdade (rrweb 2.4.0 no jsdom), sem mock: reproduz o visor que congelava depois da troca de rota.
 *
 * No modo ao vivo, evento que chega "atrás" do relógio do replay (o console ficou ocupado desenhando a tela nova e o
 * lote saiu atrasado) é aplicado na hora, como "sync". Com o padrão do rrweb (useVirtualDom: true), a mutação sync
 * vai para um DOM virtual que só é descarregado no play() — que o modo ao vivo nunca chama. Daí em diante toda
 * mutação (inclusive o relógio) ia para esse DOM virtual e o iframe ficava parado na tela antiga.
 */

const T0 = 1_700_000_000_000;

function snapshot(ts = T0): EventoTela[] {
  return [
    { type: 4, timestamp: ts, data: { href: 'http://console/dashboard', width: 1280, height: 720 } },
    {
      type: 2,
      timestamp: ts,
      data: {
        initialOffset: { left: 0, top: 0 },
        node: {
          type: 0,
          id: 1,
          childNodes: [
            { type: 1, id: 2, name: 'html', publicId: '', systemId: '' },
            {
              type: 2, id: 3, tagName: 'html', attributes: {},
              childNodes: [
                { type: 2, id: 4, tagName: 'head', attributes: {}, childNodes: [] },
                {
                  type: 2, id: 5, tagName: 'body', attributes: {},
                  childNodes: [
                    { type: 2, id: 6, tagName: 'span', attributes: { id: 'relogio' }, childNodes: [{ type: 3, id: 7, textContent: '10:00:00' }] },
                    { type: 2, id: 8, tagName: 'main', attributes: {}, childNodes: [
                      { type: 2, id: 9, tagName: 'h1', attributes: {}, childNodes: [{ type: 3, id: 10, textContent: 'Dashboard' }] },
                    ] },
                  ],
                },
              ],
            },
          ],
        },
      },
    },
  ];
}

/** Mutação: relógio muda. */
function relogio(ts: number, hora: string): EventoTela {
  return { type: 3, timestamp: ts, data: { source: 0, texts: [{ id: 7, value: hora }], attributes: [], removes: [], adds: [] } };
}

/** Mutação da troca de rota: sai o Dashboard, entra Visitantes. */
function trocaDeRota(ts: number): EventoTela {
  return {
    type: 3,
    timestamp: ts,
    data: {
      source: 0,
      texts: [],
      attributes: [],
      removes: [{ parentId: 8, id: 9 }],
      adds: [
        { parentId: 8, nextId: null, node: { type: 2, id: 20, tagName: 'h1', attributes: {}, childNodes: [] } },
        { parentId: 20, nextId: null, node: { type: 3, id: 21, textContent: 'Visitantes' } },
      ],
    },
  };
}

function docDo(host: HTMLElement): Document {
  return host.querySelector('iframe')!.contentDocument!;
}

describe('ReplayVivo com o rrweb de verdade: evento atrasado não congela o visor', () => {
  let host: HTMLElement;
  let replay: ReplayVivo;

  beforeAll(() => {
    // O jsdom não implementa scrollTo no iframe (o rrweb chama ao montar): silencia só esse aviso.
    const erro = console.error;
    jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      if (String((a[0] as Error)?.message ?? a[0]).includes('Not implemented: window.scrollTo')) return;
      erro(...a);
    });
    // O jsdom não tem `iframe.sandbox` (DOMTokenList); o rrweb confere que o iframe é sandbox "allow-same-origin".
    if (!('sandbox' in HTMLIFrameElement.prototype)) {
      Object.defineProperty(HTMLIFrameElement.prototype, 'sandbox', {
        configurable: true,
        get(this: HTMLIFrameElement) {
          return (this.getAttribute('sandbox') ?? '').split(/\s+/).filter(Boolean);
        },
      });
    }
  });

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    replay = new ReplayVivo();
  });

  afterEach(() => {
    replay.destruir();
    host.remove();
    jest.useRealTimers();
  });

  it('monta o snapshot no iframe', () => {
    replay.montar(host, snapshot(), []);
    expect(docDo(host).getElementById('relogio')?.textContent).toBe('10:00:00');
    expect(docDo(host).querySelector('h1')?.textContent).toBe('Dashboard');
  });

  it('troca de rota que chega atrasada (lote saiu depois do relógio do replay) aparece no iframe, e o relógio segue', () => {
    replay.montar(host, snapshot(), []);
    // Atrás do relógio do replay: aplicado na hora (sync).
    replay.adicionar(trocaDeRota(T0));
    expect(docDo(host).querySelector('h1')?.textContent).toBe('Visitantes');
    replay.adicionar(relogio(T0, '10:00:01'));
    expect(docDo(host).getElementById('relogio')?.textContent).toBe('10:00:01');
  });

  it('mutações que chegaram enquanto o snapshot era montado também entram no iframe', () => {
    replay.montar(host, snapshot(), [relogio(T0, '10:00:01'), trocaDeRota(T0)]);
    expect(docDo(host).getElementById('relogio')?.textContent).toBe('10:00:01');
    expect(docDo(host).querySelector('h1')?.textContent).toBe('Visitantes');
  });

  it('mutação que cita nó que não existe no replay: avisa a divergência (o visor pede snapshot novo)', () => {
    const divergiu = jest.fn();
    replay.aoDivergir = divergiu;
    replay.montar(host, snapshot(), []);
    replay.adicionar({ type: 3, timestamp: T0, data: { source: 0, texts: [{ id: 999, value: 'x' }], attributes: [], removes: [], adds: [] } });
    expect(divergiu).toHaveBeenCalledWith(expect.stringContaining("Node with id '999' not found"));
  });

  it('exceção ao aplicar um evento agendado não mata o relógio do rrweb: os seguintes entram e a divergência é avisada', () => {
    jest.useFakeTimers({ now: T0 });
    const divergiu = jest.fn();
    replay.aoDivergir = divergiu;
    replay.montar(host, snapshot(), []);
    const r = (replay as any).replayer;
    const original = r.applyIncremental.bind(r);
    jest.spyOn(r, 'applyIncremental').mockImplementationOnce(() => {
      throw new Error('quebrou');
    }).mockImplementation(original);
    // No futuro do relógio do replay: vão para a fila do relógio (requestAnimationFrame).
    replay.adicionar(relogio(T0 + 500, '10:00:01'));
    replay.adicionar(relogio(T0 + 1_000, '10:00:02'));
    jest.advanceTimersByTime(1_500);
    expect(divergiu).toHaveBeenCalledWith(expect.stringContaining('quebrou'));
    expect(docDo(host).getElementById('relogio')?.textContent).toBe('10:00:02');
  });

  it('vigia: relógio do rrweb parado com ação vencida há mais de 3 s em duas vistorias = divergência', () => {
    jest.useFakeTimers({ now: T0 });
    const divergiu = jest.fn();
    replay.aoDivergir = divergiu;
    replay.montar(host, snapshot(), []);
    jest.advanceTimersByTime(100); // o primeiro quadro do relógio roda e ele fica ocioso
    const timer = (replay as any).replayer.timer;
    // Estado do relógio depois de uma exceção no rafCheck: raf com um id velho, ação vencida que nunca roda.
    timer.raf = 123;
    timer.actions.push({ delay: -ATRASO_MAX_MS - 1, doAction: () => undefined });
    jest.advanceTimersByTime(VIGIA_MS);
    expect(divergiu).not.toHaveBeenCalled();
    jest.advanceTimersByTime(VIGIA_MS);
    expect(divergiu).toHaveBeenCalledWith('replay parado');
  });
});
