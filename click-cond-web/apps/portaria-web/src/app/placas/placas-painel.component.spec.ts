import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { RealtimeService } from '../shared/realtime.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { PlacasPainelComponent } from './placas-painel.component';
import { LeituraPlaca, PlacasService } from './placas.service';

const leitura = (extra: Partial<LeituraPlaca> = {}): LeituraPlaca => ({
  id: 1, camera: 'Portão', placa: 'ABC1D23', placa_lida: 'ABC1D23', cor: 'preto', marca: 'Fiat', tipo: 'carro',
  criado_em: '2026-12-27T12:00:00Z', ultima_em: '2026-12-27T12:00:00Z', parecida: false, cor_diverge: false,
  situacao: 'desconhecido', nome: null, bloco: null, apto: null, veiculo: null, cor_cadastrada: null, id_pessoa: null, ...extra,
});

describe('PlacasPainelComponent', () => {
  let aoVivo: (l: unknown) => void;
  const parar = jest.fn();

  async function montar(r: { tem_camera: boolean; leituras: LeituraPlaca[] }, extra: Record<string, unknown> = {}) {
    const placas = { recentes: jest.fn(() => of(r)), consultar: jest.fn(), ligar: jest.fn(), desligar: jest.fn(() => of({ ok: true })), ...extra };
    const visitantes = { listarPessoas: jest.fn(() => of([{ id: 3, id_pessoa: 9, nome: 'Paula' }, { id: 4, nome: 'Sem pessoa' }])) };
    TestBed.configureTestingModule({
      imports: [PlacasPainelComponent],
      providers: [
        { provide: PlacasService, useValue: placas },
        { provide: VisitantesService, useValue: visitantes },
        { provide: RealtimeService, useValue: { on: jest.fn((_e: string, cb: (l: unknown) => void) => { aoVivo = cb; return parar; }) } },
      ],
    });
    const f = TestBed.createComponent(PlacasPainelComponent);
    const el = f.nativeElement as HTMLElement;
    const estavel = async () => { for (let i = 0; i < 3; i++) { f.detectChanges(); await f.whenStable(); } f.detectChanges(); };
    await estavel();
    const botao = (t: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(t)) as HTMLButtonElement;
    return { f, el, placas, visitantes, estavel, botao };
  }
  afterEach(() => TestBed.resetTestingModule());

  it('sem câmera e sem leitura, não aparece', async () => {
    const { el } = await montar({ tem_camera: false, leituras: [] });
    expect(el.querySelector('[data-teste="placas-painel"]')).toBeNull();
  });

  it('mostra o carro lido ao vivo, sem repetir a mesma leitura', async () => {
    const { el, estavel } = await montar({ tem_camera: true, leituras: [] });
    aoVivo(leitura({ situacao: 'morador', nome: 'Ana', apto: '302' }));
    aoVivo(leitura({ situacao: 'morador', nome: 'Ana', apto: '302' }));
    await estavel();
    expect(el.querySelectorAll('[data-placa]')).toHaveLength(1);
    expect(el.textContent).toContain('Morador: Ana');
    expect(el.textContent).toContain('carro · Fiat · preto');
  });

  it('avisa troca de letra e cor diferente do cadastro', async () => {
    const { el } = await montar({ tem_camera: true, leituras: [leitura({ parecida: true, placa_lida: 'ABC1DZ3', cor_diverge: true, cor_cadastrada: 'branco', situacao: 'morador' })] });
    expect(el.textContent).toContain('A câmera leu ABC1DZ3');
    expect(el.textContent).toContain('Cor diferente do cadastro (branco)');
  });

  it('vincula a placa desconhecida ao visitante escolhido', async () => {
    const ligar = jest.fn(() => of({ ...leitura(), situacao: 'conhecido', nome: 'Paula' }));
    const { f, el, estavel, botao } = await montar({ tem_camera: true, leituras: [leitura()] }, { ligar });
    botao('Vincular a visitante').click();
    jest.useFakeTimers();
    f.componentInstance.buscar('paula');
    await jest.advanceTimersByTimeAsync(300);
    jest.useRealTimers();
    await estavel();
    expect(el.textContent).not.toContain('Sem pessoa');
    botao('Paula').click();
    await estavel();
    expect(ligar).toHaveBeenCalledWith('ABC1D23', 9);
    expect(el.textContent).toContain('Visitante já conhecido: Paula');
  });

  it('erro da API aparece e o painel continua usável', async () => {
    const { f, el, estavel } = await montar({ tem_camera: true, leituras: [] }, { consultar: jest.fn(() => throwError(() => ({ status: 400, error: { message: 'Placa inválida.' } }))) });
    f.componentInstance.digitada.set('AAAAAAA');
    await f.componentInstance.consultar();
    await estavel();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Placa inválida.');
    expect(f.componentInstance.ocupado()).toBe(false);
  });

  it('para de ouvir ao sair da tela', async () => {
    const { f } = await montar({ tem_camera: true, leituras: [] });
    f.destroy();
    expect(parar).toHaveBeenCalled();
  });
});
