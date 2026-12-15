import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { DeliveryApiStub } from '../delivery.testing';
import { DeliveryHojeComponent } from './delivery-hoje.component';

const CONCLUIDA: any = {
  id: 30, status: 'CONCLUIDA', estabelecimento: 'Padaria Boa', modo_entrega: 'UNIDADE',
  apartamento: { id: 10, bloco: 'A', apto: '101' }, entregador: { id: 1, nome: 'Zeca', status: 'ATIVO', veiculos: [] },
  concluido_em: '2026-12-15T15:30:00.000Z',
  eventos: [{ id: 1, status_anterior: 'CHEGOU', status_novo: 'CONCLUIDA', autor_nome: 'Porteiro', created_at: '2026-12-15T15:30:00.000Z' }],
  created_at: '2026-12-15T15:00:00.000Z',
};

describe('DeliveryHojeComponent', () => {
  function montar(lista: any[]) {
    TestBed.configureTestingModule({
      imports: [DeliveryHojeComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Noturno' }) } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
      ],
    });
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    api.listHoje.mockReturnValue(of(lista));
    TestBed.inject(DeliveryStore).carregarHoje();
    const fixture = TestBed.createComponent(DeliveryHojeComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('lista a entrega encerrada e mostra o detalhe somente leitura ao clicar', () => {
    const fixture = montar([CONCLUIDA]);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('[data-testid="hoje-item"]').length).toBe(1);
    expect(el.textContent).toContain('Padaria Boa');
    expect(el.textContent).toContain('Zeca');
    (el.querySelector('[data-testid="hoje-item"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Desfecho');
    expect(el.textContent).toContain('Linha do tempo');
    expect(el.querySelector('button.ps-btn')).toBeNull();
  });

  it('retirada na portaria: desfecho "Retirada por Fulano (Morador)", não "Concluída por"', () => {
    const retirada = { ...CONCLUIDA, eventos: [{ id: 1, status_anterior: 'RETIRADA_NA_PORTARIA', status_novo: 'CONCLUIDA', autor_nome: 'Porteiro', mensagem: 'Retirado por Fulano (Morador)', created_at: '2026-12-15T15:30:00.000Z' }] };
    const fixture = montar([retirada]);
    const el: HTMLElement = fixture.nativeElement;
    (el.querySelector('[data-testid="hoje-item"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.textContent).toContain('Retirada por Fulano (Morador)');
    expect(el.textContent).not.toContain('Concluída por');
  });

  it('vazio', () => {
    const fixture = montar([]);
    expect(fixture.nativeElement.textContent).toContain('Nenhuma entrega encerrada hoje.');
  });

  it('busca: "b101" mostra só a entrega do B101; sem resultado mostra a mensagem', () => {
    const mk = (id: number, bloco: string, apto: string) => ({ ...CONCLUIDA, id, apartamento: { id, bloco, apto } });
    const fixture = montar([mk(1, 'A', '101'), mk(2, 'B', '101'), mk(3, 'C', '202')]);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('[data-testid="hoje-item"]').length).toBe(3);
    const input = el.querySelector('input[aria-label="Buscar entrega"]') as HTMLInputElement;
    input.value = 'b101';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-testid="hoje-item"]').length).toBe(1);
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-testid="hoje-item"]').length).toBe(0);
    expect(el.textContent).toContain('Nenhuma entrega encontrada.');
  });
});
