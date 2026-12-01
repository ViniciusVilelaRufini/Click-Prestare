import { TestBed } from '@angular/core/testing';
import { of, throwError, Subject } from 'rxjs';
import { DispositivosExpandidoComponent } from './dispositivos-expandido.component';
import { DashboardApi, DispositivosDashboard, DispositivoPainel } from './dashboard.service';

/** Painel expandido "Dispositivos" (01/12): faciais, antenas e interfone, com carregando/vazio/erro. */
describe('DispositivosExpandidoComponent', () => {
  const AGORA = new Date('2026-12-01T18:00:00.000Z'); // 15:00 em Brasília

  const disp = (id: number, extra: Partial<DispositivoPainel> = {}): DispositivoPainel => ({
    id, nome: `D${id}`, tipo: 'facial', tipoRotulo: 'Reconhecimento facial', fabricante: 'intelbras', modelo: 'SS 3530',
    estado: 'online', ultimoSinal: '2026-12-01T17:57:00.000Z', offlineDesde: null, agenteConectado: true, ultimoEvento: null,
    ...extra,
  });

  const dados = (extra: Partial<DispositivosDashboard> = {}): DispositivosDashboard => ({
    geradoEm: AGORA.toISOString(),
    resumo: { total: 3, online: 2, offline: 1, semSinal: 0 },
    agente: { conectado: true, ultimoSinal: '2026-12-01T17:59:58.000Z' },
    faciais: [
      disp(1, { nome: 'Portão social', ultimoEvento: { quando: '2026-12-01T17:30:00.000Z', evento: 'entrada', nome: 'Ana' } }),
      disp(2, { nome: 'Garagem', estado: 'offline', ultimoSinal: '2026-12-01T17:20:00.000Z', offlineDesde: '2026-12-01T17:20:00.000Z' }),
    ],
    antenas: [disp(3, { nome: 'Antena UHF', tipo: 'tag_reader', tipoRotulo: 'Leitor de tag (RFID/UHF)', modelo: null })],
    interfone: {
      moduloAtivo: true,
      faciais: [
        { id: 1, nome: 'Portão social', conectado: true, conectadoEm: '2026-12-01T10:00:00.000Z' },
        { id: 2, nome: 'Garagem', conectado: false, conectadoEm: null },
      ],
      central: { monitorada: false },
      portariaVirtual: { ativa: true },
    },
    ...extra,
  });

  let api: any;

  function build(resposta: any) {
    api = { dispositivos: jest.fn(() => resposta) };
    TestBed.configureTestingModule({
      imports: [DispositivosExpandidoComponent],
      providers: [{ provide: DashboardApi, useValue: api }],
    });
    const f = TestBed.createComponent(DispositivosExpandidoComponent);
    f.componentRef.setInput('agora', AGORA);
    f.detectChanges();
    return f;
  }

  const texto = (f: any) => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

  afterEach(() => TestBed.resetTestingModule());

  it('mostra os 3 grupos: faciais (modelo, estado, último sinal, último evento), antenas e interfone', () => {
    const f = build(of(dados()));
    const t = texto(f);
    expect(f.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    expect(t).toContain('2/3 online');
    expect(t).toContain('Faciais');
    expect(t).toContain('Portão social');
    expect(t).toContain('SS 3530');
    expect(t).toContain('14:57 · há 3 min');
    expect(t).toContain('Entrada · Ana · 14:30');
    expect(t).toContain('Offline');
    expect(t).toContain('offline desde 14:20');
    expect(t).toContain('Antenas');
    expect(t).toContain('Antena UHF');
    expect(t).toContain('Leitor de tag (RFID/UHF)');
    expect(t).toContain('Interfone');
    expect(t).toContain('Conectado à central');
    expect(t).toContain('Desconectado');
    expect(t).toContain('Central de voz');
    expect(t).toContain('Não monitorada');
    expect(t).toContain('Portaria virtual (IA)');
    expect(t).toContain('Ativa');
  });

  it('grupos vazios dizem que não há aparelho; interfone não contratado avisa', () => {
    const f = build(of(dados({
      resumo: { total: 0, online: 0, offline: 0, semSinal: 0 },
      faciais: [], antenas: [],
      interfone: { moduloAtivo: false, faciais: [], central: { monitorada: false }, portariaVirtual: { ativa: false } },
    })));
    const t = texto(f);
    expect(t).toContain('Nenhum facial cadastrado');
    expect(t).toContain('Nenhuma antena ou leitor cadastrado');
    expect(t).toContain('Interfone não está ligado neste condomínio');
    expect(t).toContain('Desligada');
  });

  it('agente local desconectado aparece no topo', () => {
    const f = build(of(dados({ agente: { conectado: false, ultimoSinal: '2026-12-01T17:00:00.000Z' } })));
    expect(texto(f)).toContain('Agente local desconectado');
  });

  it('carregando e erro (com tentar de novo)', () => {
    const pendente = new Subject<DispositivosDashboard>();
    const f = build(pendente);
    expect(texto(f)).toContain('Carregando dispositivos');
    pendente.error({ status: 500 });
    f.detectChanges();
    expect(texto(f)).toContain('Falha ao carregar os dispositivos');
    api.dispositivos.mockReturnValue(of(dados()));
    const botao: HTMLButtonElement = [...f.nativeElement.querySelectorAll('button')].find((b: any) => b.textContent.includes('Tentar de novo'));
    botao.click();
    f.detectChanges();
    expect(texto(f)).toContain('Portão social');
  });

  it('fecha pelo X e pelo clique fora; o clique dentro não fecha', () => {
    const f = build(of(dados()));
    const fechou = jest.fn();
    f.componentInstance.fechar.subscribe(fechou);
    (f.nativeElement.querySelector('[role="dialog"]') as HTMLElement).click();
    expect(fechou).not.toHaveBeenCalled();
    (f.nativeElement.querySelector('[aria-label="Fechar"]') as HTMLElement).click();
    expect(fechou).toHaveBeenCalledTimes(1);
    (f.nativeElement.querySelector('.ps-scrim') as HTMLElement).click();
    expect(fechou).toHaveBeenCalledTimes(2);
  });

  it('atualizar recarrega e avisa o dashboard com os dados novos', () => {
    const f = build(of(dados()));
    const recebeu = jest.fn();
    f.componentInstance.carregou.subscribe(recebeu);
    const botao: HTMLButtonElement = [...f.nativeElement.querySelectorAll('button')].find((b: any) => b.textContent.includes('Atualizar'));
    botao.click();
    expect(api.dispositivos).toHaveBeenCalledTimes(2);
    expect(recebeu).toHaveBeenCalledWith(expect.objectContaining({ resumo: expect.any(Object) }));
  });

  it('erro numa recarga mantém a lista e só avisa', () => {
    const f = build(of(dados()));
    api.dispositivos.mockReturnValue(throwError(() => ({ status: 0 })));
    f.componentInstance.carregar();
    f.detectChanges();
    const t = texto(f);
    expect(t).toContain('Portão social');
    expect(t).toContain('Falha ao carregar os dispositivos');
  });
});
