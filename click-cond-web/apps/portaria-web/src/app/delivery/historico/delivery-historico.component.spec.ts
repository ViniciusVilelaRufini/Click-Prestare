import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { DeliveryApi, DeliveryAtendimento } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { DeliveryApiStub } from '../delivery.testing';
import { DeliveryHistoricoComponent } from './delivery-historico.component';

const terminado = {
  id: 3, status: 'CONCLUIDA', estabelecimento: 'Farmácia Histórica', nome_entregador: 'Carlos Entregas',
  modo_entrega: 'UNIDADE', apartamento: { id: 12, bloco: 'Bloco C', apto: '303' }, entregador: null,
  eventos: [{ id: 30, status_novo: 'CONCLUIDA', created_at: '2026-10-03T10:30:00.000Z' }],
  created_at: '2026-10-03T10:00:00.000Z',
} as DeliveryAtendimento;

describe('DeliveryHistoricoComponent', () => {
  let api: DeliveryApiStub;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-04T12:00:00'));
    TestBed.configureTestingModule({
      imports: [DeliveryHistoricoComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }) } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    api.listHistorico.mockReturnValue(of([terminado]));
    api.resumo.mockReturnValue(of({
      ativos: {}, periodo: { de: '2026-09-28', ate: '2026-10-04', CONCLUIDA: 1, CANCELADA: 0, RECUSADA: 0, total: 1 },
      tempo_medio_atendimento_min: 7.5,
    }));
  });

  afterEach(() => jest.useRealTimers());

  it('carrega 7 dias por padrão e mostra resumo e lista', () => {
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    expect(api.listHistorico).toHaveBeenCalledWith('2026-09-28', '2026-10-04');
    expect(api.resumo).toHaveBeenCalledWith('2026-09-28', '2026-10-04');
    const texto = fixture.nativeElement.textContent;
    expect(texto).toContain('Farmácia Histórica');
    expect(texto).toContain('8 min');
    expect(texto).toContain('Concluídos');
    expect(texto).toContain('Bloco C · Apto 303');
    expect(texto).not.toContain('Bloco Bloco');
  });

  it('bancada 01/12: entrega do interfone — selo e miniatura na lista; foto e portão no painel', () => {
    const foto = 'https://s3.example/interfone/500.jpg?X-Amz-Signature=1';
    api.listHistorico.mockReturnValue(of([
      terminado,
      {
        ...terminado, id: 5, estabelecimento: 'iFood', nome_entregador: 'João Garcia', origem: 'interfone',
        entrada_interfone: { foto, portao: 'Portão social', liberada: true },
      } as DeliveryAtendimento,
      {
        ...terminado, id: 6, estabelecimento: 'Rappi', nome_entregador: 'Pedro Lima', origem: 'portaria',
        entrada_interfone: { foto: null, portao: 'Portão social', liberada: false },
      } as DeliveryAtendimento,
    ]));
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    const linhas = Array.from(fixture.nativeElement.querySelectorAll('section button')) as HTMLButtonElement[];
    const linha = linhas.find((l) => l.textContent?.includes('João Garcia'))!;
    const comum = linhas.find((l) => l.textContent?.includes('Farmácia Histórica'))!;
    expect(linha.textContent).toContain('Interfone');
    expect(linha.querySelector('img')?.getAttribute('src')).toBe(foto);
    expect(comum.textContent).not.toContain('Interfone');
    linha.click();
    fixture.detectChanges();
    const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
    expect(painel.querySelector('img[alt="Foto do entregador"]')?.getAttribute('src')).toBe(foto);
    expect(painel.textContent).toContain('Liberado pelo interfone: Portão social');
    // M3: só a chamada ligada (registrada pela portaria, não liberada pelo interfone).
    (Array.from(fixture.nativeElement.querySelectorAll('section button')) as HTMLButtonElement[])
      .find((l) => l.textContent?.includes('Pedro Lima'))!.click();
    fixture.detectChanges();
    const outro = fixture.nativeElement.querySelector('aside') as HTMLElement;
    expect(outro.textContent).toContain('Atendido pelo interfone: Portão social');
    expect(outro.textContent).not.toContain('Liberado pelo interfone');
  });

  it('autoatendimento: selo e miniatura na lista; selfie e portão no painel', () => {
    const foto = 'https://s3.example/delivery-portao/x.jpg?X-Amz-Signature=1';
    api.listHistorico.mockReturnValue(of([
      terminado,
      {
        ...terminado, id: 4, estabelecimento: 'iFood', nome_entregador: null, origem: 'autoatendimento',
        pedido_portao: { nome: 'Carlos Portão', plataforma: 'iFood', foto, status: 'liberado', portao: 'Portão social', aberto_em: '2026-10-03T10:10:00', saida_aberta_em: null },
      } as DeliveryAtendimento,
    ]));
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    const linhas = Array.from(fixture.nativeElement.querySelectorAll('section button')) as HTMLButtonElement[];
    const auto = linhas.find((l) => l.textContent?.includes('Carlos Portão'))!;
    const comum = linhas.find((l) => l.textContent?.includes('Farmácia Histórica'))!;
    expect(auto.textContent).toContain('Autoatendimento');
    expect(auto.querySelector('img')?.getAttribute('src')).toBe(foto);
    expect(comum.textContent).not.toContain('Autoatendimento');

    auto.click();
    fixture.detectChanges();
    const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
    expect(painel.querySelector('img[alt="Foto do entregador"]')?.getAttribute('src')).toBe(foto);
    expect(painel.textContent).toContain('No portão: Portão social');
    expect(painel.textContent).toContain('Entrou às 10:10');
  });

  it('host renderiza como bloco', () => {
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.classList.contains('block')).toBe(true);
  });

  it('troca de período recarrega com o novo intervalo', () => {
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    fixture.componentInstance.mudarPeriodo('hoje');
    expect(api.listHistorico).toHaveBeenLastCalledWith('2026-10-04', '2026-10-04');
  });

  const resumoCom = (concluida: number) => ({
    ativos: {}, periodo: { de: 'x', ate: 'y', CONCLUIDA: concluida, CANCELADA: 0, RECUSADA: 0, total: concluida },
    tempo_medio_atendimento_min: 7.5,
  });
  const cartoes = (fixture: { nativeElement: HTMLElement }) =>
    Array.from(fixture.nativeElement.querySelectorAll('.tabular-nums')).map((e) => (e.textContent ?? '').trim());

  it('resposta atrasada de período anterior não sobrescreve o período atual', () => {
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    const s30 = new Subject<DeliveryAtendimento[]>();
    const sHoje = new Subject<DeliveryAtendimento[]>();
    api.listHistorico.mockReset();
    api.listHistorico.mockReturnValueOnce(s30).mockReturnValueOnce(sHoje);
    const comp = fixture.componentInstance;
    comp.mudarPeriodo('30d');
    comp.mudarPeriodo('hoje');
    const hoje = { ...terminado, id: 99 } as DeliveryAtendimento;
    sHoje.next([hoje]); sHoje.complete();
    expect(comp.lista()).toEqual([hoje]);
    expect(comp.carregando()).toBe(false);
    s30.next([terminado]); s30.complete();
    expect(comp.lista()).toEqual([hoje]);
  });

  it('erro após troca de período deixa lista vazia e resumo nulo', () => {
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.lista().length).toBe(1);
    api.listHistorico.mockReturnValue(throwError(() => new Error('falhou')));
    fixture.componentInstance.mudarPeriodo('30d');
    expect(fixture.componentInstance.lista()).toEqual([]);
    expect(fixture.componentInstance.resumo()).toBeNull();
    expect(fixture.componentInstance.carregando()).toBe(false);
  });

  it('cards mostram placeholder, e não 0, enquanto não há resumo', () => {
    api.listHistorico.mockReturnValue(new Subject<DeliveryAtendimento[]>());
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    expect(cartoes(fixture)).toEqual(['…', '…', '…', '…']);
    api.listHistorico.mockReturnValue(throwError(() => new Error('falhou')));
    fixture.componentInstance.mudarPeriodo('30d');
    fixture.detectChanges();
    expect(cartoes(fixture)).toEqual(['—', '—', '—', '—']);
  });

  it('mostra a contagem de concluídos vinda do resumo', () => {
    api.resumo.mockReturnValue(of(resumoCom(5)));
    const fixture = TestBed.createComponent(DeliveryHistoricoComponent);
    fixture.detectChanges();
    expect(cartoes(fixture)[0]).toBe('5');
  });
});
