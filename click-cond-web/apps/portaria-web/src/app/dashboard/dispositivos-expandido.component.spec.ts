import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../auth/auth.service';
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
      central: { estado: 'ok', ultimoEm: '2026-12-01T17:59:20.000Z' },
      portariaVirtual: { ativa: true },
    },
    ...extra,
  });

  let api: any;

  /** JWT sem assinatura só com o `typeAccess` (o componente só lê o payload). */
  const tokenDe = (typeAccess: string) => `x.${btoa(JSON.stringify({ typeAccess }))}.y`;

  function build(resposta: any, papel = 'Funcionario') {
    api = { dispositivos: jest.fn(() => resposta) };
    TestBed.configureTestingModule({
      imports: [DispositivosExpandidoComponent],
      providers: [
        { provide: DashboardApi, useValue: api },
        { provide: AuthService, useValue: { token: tokenDe(papel) } },
        provideRouter([]),
      ],
    });
    const f = TestBed.createComponent(DispositivosExpandidoComponent);
    f.componentRef.setInput('agora', AGORA);
    f.detectChanges();
    return f;
  }

  const texto = (f: any) => (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

  afterEach(() => TestBed.resetTestingModule());

  it('mostra resumo, faciais (modelo, estado, último sinal relativo, último acesso), antenas e serviços', () => {
    const f = build(of(dados()));
    const t = texto(f);
    expect(f.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    expect(t).toContain('2/3 online');
    // Resumo: faciais 1/2 (vermelho), antenas 1/1, interfone 1/2.
    const blocos = [...f.nativeElement.querySelectorAll('[data-teste="resumo-dispositivos"] [role="group"]')].map((b: any) => b.getAttribute('aria-label'));
    expect(blocos).toEqual(['Faciais online: 1 de 2', 'Antenas online: 1 de 1', 'Interfone conectado: 1 de 2']);
    expect(t).toContain('Portão social');
    expect(t).toContain('Intelbras · SS 3530');
    expect(t).toContain('Último sinal há 3 min');
    expect(t).toContain('Último acesso');
    expect(t).toContain('Entrada');
    expect(t).toContain('Ana');
    expect(t).toContain('14:30');
    expect(t).toContain('Offline');
    expect(t).toContain('Offline há 40 min · desde 14:20');
    expect(t).toContain('Antenas');
    expect(t).toContain('Antena UHF');
    expect(t).toContain('Leitor de tag (RFID/UHF)');
    expect(t).toContain('Serviços');
    expect(t).toContain('Interfone · Portão social');
    expect(t).toContain('Conectado à central desde 07:00');
    expect(t).toContain('Desconectado');
    expect(t).toContain('Central de voz');
    expect(t).toContain('Conectada');
    expect(t).toContain('Portaria virtual (IA)');
    expect(t).toContain('Ativa');
    expect(f.nativeElement.querySelectorAll('[data-teste="dispositivo"]').length).toBe(3);
  });

  it('último acesso com foto mostra a miniatura; sem foto, as iniciais', () => {
    const f = build(of(dados({
      faciais: [
        disp(1, { nome: 'A', ultimoEvento: { quando: '2026-12-01T17:30:00.000Z', evento: 'acionado_auto', nome: 'Vinicius Vilela Rufini', foto: 'https://f/v.jpg' } }),
        disp(2, { nome: 'B', ultimoEvento: { quando: '2026-12-01T17:31:00.000Z', evento: 'entrada', nome: 'Bia Souza', foto: null } }),
      ],
    })));
    const cards = f.nativeElement.querySelectorAll('[data-teste="dispositivo"]');
    expect(cards[0].querySelector('img')?.getAttribute('src')).toBe('https://f/v.jpg');
    expect(cards[0].textContent).toContain('Portão acionado');
    expect(cards[1].querySelector('img')).toBeNull();
    expect(cards[1].textContent).toContain('BS');
  });

  it('o "há X" acompanha o relógio do dashboard', () => {
    const f = build(of(dados()));
    expect(texto(f)).toContain('Último sinal há 3 min');
    f.componentRef.setInput('agora', new Date(AGORA.getTime() + 10 * 60_000));
    f.detectChanges();
    expect(texto(f)).toContain('Último sinal há 13 min');
  });

  it('central de voz: sem sinal há mais de 2 min em vermelho; sem batimento = sem informação', () => {
    const semSinal = build(of(dados({
      interfone: { ...dados().interfone, central: { estado: 'sem_sinal', ultimoEm: '2026-12-01T17:50:00.000Z' } },
    })));
    const linha = [...semSinal.nativeElement.querySelectorAll('[data-teste="servico"]')]
      .find((l: any) => l.textContent.includes('Central de voz')) as HTMLElement;
    expect(linha.textContent!.replace(/\s+/g, ' ')).toContain('Sem sinal há 10 min');
    expect(linha.getAttribute('style')).toContain('var(--signal-danger)');
    TestBed.resetTestingModule();
    const nunca = build(of(dados({
      interfone: { ...dados().interfone, central: { estado: 'desconhecido', ultimoEm: null } },
    })));
    expect(texto(nunca)).toContain('Nenhum sinal recebido da central');
  });

  it('vazio de antenas: síndico ganha o atalho para Terminais (e o painel fecha); porteiro não', () => {
    const semAntena = () => of(dados({ antenas: [] }));
    const f = build(semAntena(), 'Sindico');
    const fechou = jest.fn();
    f.componentInstance.fechar.subscribe(fechou);
    const link = f.nativeElement.querySelector('a[href="/terminais-faciais"]') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.textContent).toContain('Cadastrar em Terminais');
    link.click();
    expect(fechou).toHaveBeenCalled();
    TestBed.resetTestingModule();
    const p = build(semAntena(), 'Funcionario');
    expect(p.nativeElement.querySelector('a[href="/terminais-faciais"]')).toBeNull();
    expect(texto(p)).toContain('O cadastro é feito pelo síndico em Terminais');
  });

  it('grupos vazios dizem que não há aparelho; interfone não contratado avisa', () => {
    const f = build(of(dados({
      resumo: { total: 0, online: 0, offline: 0, semSinal: 0 },
      faciais: [], antenas: [],
      interfone: { moduloAtivo: false, faciais: [], central: { estado: 'desconhecido', ultimoEm: null }, portariaVirtual: { ativa: false } },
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
