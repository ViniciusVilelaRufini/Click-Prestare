import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ToastService } from '../../shared/toast.service';
import { Monitoramento3dCrmApi, montarMolde } from '../monitoramento-3d.service';
import { CrmMonitoramento3dComponent } from './crm-monitoramento-3d.component';

const cena = new File([JSON.stringify({ cameras: {}, sala: {} })], 'a.json', { type: 'application/json' });
const malha = new File([JSON.stringify({ pos: [], idx: [] })], 'b.json', { type: 'application/json' });
const foto = new File([new Uint8Array([255, 216])], 'c.jpg', { type: 'image/jpeg' });

describe('CrmMonitoramento3dComponent', () => {
  const avisar = jest.fn();
  let api: Record<string, jest.Mock>;
  const montar = () => {
    TestBed.configureTestingModule({
      imports: [CrmMonitoramento3dComponent],
      providers: [{ provide: Monitoramento3dCrmApi, useValue: api }, { provide: ToastService, useValue: { trigger: avisar } }],
    });
    const f = TestBed.createComponent(CrmMonitoramento3dComponent);
    f.detectChanges();
    return f;
  };
  beforeEach(() => {
    avisar.mockClear();
    api = { clientes: jest.fn(() => of([{ id: 5, nome: 'Boa Vista', contratado: false, molde: null }])), contratar: jest.fn(() => of({ contratado: true })), enviar: jest.fn(() => of({ molde: 'Portaria' })), remover: jest.fn() };
  });

  it('liga o módulo; se a API recusar, a caixa volta', async () => {
    const f = montar();
    const caixa = f.nativeElement.querySelector('[data-contratado]') as HTMLInputElement;
    caixa.click();
    await f.whenStable();
    expect(api['contratar']).toHaveBeenCalledWith(5, true);
    expect(f.componentInstance.total()).toBe(1);
    api['contratar'].mockReturnValue(throwError(() => ({ error: { message: 'Sem conexão' } })));
    f.detectChanges();
    caixa.click();
    await f.whenStable();
    expect(caixa.checked).toBe(true);
    expect(avisar).toHaveBeenLastCalledWith('Sem conexão', 'error');
  });

  it('envia os três arquivos em qualquer ordem', async () => {
    const f = montar();
    const c = f.componentInstance;
    await c.enviar(c.clientes()[0], { files: [foto, malha, cena], value: 'x' } as unknown as HTMLInputElement);
    expect(api['enviar'].mock.calls[0][1]).toEqual({ cena: { cameras: {}, sala: {} }, malha: { pos: [], idx: [] }, textura: expect.stringContaining('data:image/jpeg;base64,') });
    f.detectChanges();
    expect(f.nativeElement.querySelector('[data-molde]').textContent).toContain('Portaria');
  });

  it('explica quando falta arquivo, há repetido ou é outro arquivo', async () => {
    await expect(montarMolde([cena, malha])).rejects.toThrow('3 arquivos');
    await expect(montarMolde([cena, cena])).rejects.toThrow('mesmo tipo');
    await expect(montarMolde([new File(['oi'], 'x.json')])).rejects.toThrow('x.json não faz parte');
  });
});
