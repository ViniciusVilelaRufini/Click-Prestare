import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { ServerClockService } from '../../core/server-clock.service';
import { MoradoresApi } from '../../moradores/moradores.service';
import { DeliveryAtendimento } from '../delivery.model';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { DeliveryApiStub } from '../delivery.testing';
import { DeliveryFilaComponent } from './delivery-fila.component';

const AGORA = new Date('2026-12-15T13:00:00.000Z');
const minAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000).toISOString();
const ATIVO = { id: 9, nome: 'Zé', telefone: '17999990000', status: 'ATIVO' as const, veiculos: [{ placa: 'TST1C23' }] };
const base = (extra: Partial<DeliveryAtendimento>): DeliveryAtendimento => ({
  id: 50, status: 'CHEGOU', estabelecimento: 'Loja', modo_entrega: 'UNIDADE',
  apartamento: { id: 1, bloco: 'A', apto: '106' }, entregador: ATIVO as any, eventos: [],
  created_at: minAtras(5), ...extra,
});
const morador = (nome: string, apto = '106', bloco = 'Bloco A') => ({ nome, apartamento: apto, bloco }) as any;

describe('Delivery — fila e detalhe do dia a dia', () => {
  let api: DeliveryApiStub;
  let store: DeliveryStore;
  let moradoresList: jest.Mock;

  function montar(lista: DeliveryAtendimento[], moradores: any = of([])) {
    moradoresList = jest.fn(() => moradores);
    TestBed.configureTestingModule({
      imports: [DeliveryFilaComponent],
      providers: [
        DeliveryStore,
        { provide: ServerClockService, useValue: { agora: () => new Date(AGORA) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }) } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
        { provide: MoradoresApi, useValue: { list: moradoresList } },
      ],
    });
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    api.listAtivos.mockReturnValue(of(lista));
    store = TestBed.inject(DeliveryStore);
    store.carregarFila();
    const fx = TestBed.createComponent(DeliveryFilaComponent);
    fx.detectChanges();
    return fx;
  }
  const botao = (el: HTMLElement, t: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim().includes(t)) as HTMLButtonElement;
  const abrir = (fx: any, a: DeliveryAtendimento) => { store.selecionar(a); fx.detectChanges(); };

  describe.each(['AUTORIZADA', 'RETIRADA_NA_PORTARIA'] as const)('cancelar engano em %s', (status) => {
    it('abre o motivo com o placeholder do engano e confirma o PATCH CANCELADA', () => {
      const a = base({ status, autorizado_em: minAtras(1) });
      const fx = montar([a]);
      abrir(fx, a);
      botao(fx.nativeElement, 'Cancelar registro (engano)').click();
      fx.detectChanges();
      const campo = fx.nativeElement.querySelector('input[name="motivoRecusa"]') as HTMLInputElement;
      expect(campo.getAttribute('placeholder')).toBe('Ex.: registrado em duplicidade');
      expect(api.atualizarStatus).not.toHaveBeenCalled();
      store.motivo.set('Registrado em duplicidade');
      botao(fx.nativeElement, 'Confirmar cancelamento').click();
      expect(api.atualizarStatus).toHaveBeenCalledWith(50, 'CANCELADA', expect.objectContaining({ motivo: 'Registrado em duplicidade' }));
    });

    it('mostra a dica de que o morador vê o motivo', () => {
      const a = base({ status, autorizado_em: minAtras(1) });
      const fx = montar([a]);
      abrir(fx, a);
      botao(fx.nativeElement, 'Cancelar registro (engano)').click();
      fx.detectChanges();
      expect(fx.nativeElement.textContent).toContain('O morador vê este motivo no app.');
    });

    it('Enter no motivo confirma', () => {
      const a = base({ status, autorizado_em: minAtras(1) });
      const fx = montar([a]);
      abrir(fx, a);
      botao(fx.nativeElement, 'Cancelar registro (engano)').click();
      fx.detectChanges();
      store.motivo.set('Engano');
      const campo = fx.nativeElement.querySelector('input[name="motivoRecusa"]') as HTMLInputElement;
      campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(api.atualizarStatus).toHaveBeenCalledWith(50, 'CANCELADA', expect.objectContaining({ motivo: 'Engano' }));
    });
  });

  it('AGENDADA continua com "Cancelar aviso"', () => {
    const a = base({ status: 'AGENDADA', entregador: null });
    const fx = montar([a]);
    abrir(fx, a);
    expect(botao(fx.nativeElement, 'Cancelar aviso')).toBeDefined();
    expect(botao(fx.nativeElement, 'Cancelar registro (engano)')).toBeUndefined();
  });

  it('sem_app mostra "Ninguém tem o app — interfone" na linha e no detalhe', () => {
    const a = base({ status: 'AGUARDANDO_AUTORIZACAO', sem_app: true });
    const b = base({ id: 51, status: 'AGUARDANDO_AUTORIZACAO', sem_app: false });
    const fx = montar([a, b]);
    const linhas = Array.from(fx.nativeElement.querySelectorAll('section button')) as HTMLElement[];
    const comTag = linhas.filter((l) => l.textContent?.includes('Ninguém tem o app — interfone'));
    expect(comTag.length).toBe(1);
    abrir(fx, a);
    expect(fx.nativeElement.querySelector('aside').textContent).toContain('Ninguém tem o app — interfone');
    abrir(fx, b);
    expect(fx.nativeElement.querySelector('aside').textContent).not.toContain('Ninguém tem o app');
  });

  it('linha AUTORIZADA diz "Liberada há", nunca "Autorizada"', () => {
    const a = base({ status: 'AUTORIZADA', autorizado_em: minAtras(2) });
    const fx = montar([a]);
    const txt = fx.nativeElement.querySelector('section').textContent as string;
    expect(txt).toContain('Liberada há 2 min');
    expect(txt).not.toContain('Autorizada');
  });

  it('botão principal em AUTORIZADA na unidade diz "Entregador saiu"', () => {
    const a = base({ status: 'AUTORIZADA', autorizado_em: minAtras(1) });
    const fx = montar([a]);
    abrir(fx, a);
    expect(botao(fx.nativeElement, 'Entregador saiu')).toBeDefined();
    expect(botao(fx.nativeElement, 'Concluir')).toBeUndefined();
    botao(fx.nativeElement, 'Entregador saiu').click();
    expect(api.atualizarStatus).toHaveBeenCalledWith(50, 'CONCLUIDA', expect.anything());
  });

  it('a dica de liberar é o elemento logo depois do botão "Liberar subida"', () => {
    const a = base({ status: 'CHEGOU' });
    const fx = montar([a]);
    abrir(fx, a);
    const liberar = botao(fx.nativeElement, 'Liberar subida');
    expect(liberar.nextElementSibling?.getAttribute('data-testid')).toBe('dica-liberar');
  });

  it('a dica de liberar desabilitado também fica logo depois do botão', () => {
    const a = base({ status: 'CHEGOU', entregador: null });
    const fx = montar([a]);
    abrir(fx, a);
    expect(botao(fx.nativeElement, 'Liberar subida').nextElementSibling?.getAttribute('data-testid')).toBe('dica-autorizar');
  });

  it('a faixa tem só 3 setas: depois de Agendada, Chegou e Aguardando morador', () => {
    const fx = montar([base({})]);
    const nav = fx.nativeElement.querySelector('nav[aria-label="Etapas do delivery"]') as HTMLElement;
    const itens = Array.from(nav.children) as HTMLElement[];
    const comSeta = itens.map((d) => !!d.querySelector('[aria-hidden="true"]'));
    // A seta fica antes do cartão seguinte: Chegou, Aguardando e Liberada recebem; Agendada e Na portaria não.
    expect(comSeta).toEqual([false, true, true, true, false]);
  });

  describe('desfecho', () => {
    it('"Retirada por Fulano (Morador)" quando o evento CONCLUIDA tem "Retirado por Fulano (Morador)"', () => {
      const a = base({
        status: 'CONCLUIDA', modo_entrega: 'PORTARIA',
        eventos: [{ id: 1, status_anterior: 'RETIRADA_NA_PORTARIA', status_novo: 'CONCLUIDA', autor_nome: 'Porteiro', mensagem: 'Retirado por Fulano (Morador)', created_at: minAtras(1) }],
      });
      const fx = montar([a]);
      abrir(fx, a);
      const painel = fx.nativeElement.querySelector('aside') as HTMLElement;
      expect(painel.textContent).toContain('Retirada por Fulano (Morador)');
      expect(painel.textContent).not.toContain('Concluída por');
    });

    it('outra CONCLUIDA segue "Concluída por <autor>"', () => {
      const a = base({
        status: 'CONCLUIDA',
        eventos: [{ id: 1, status_anterior: 'AUTORIZADA', status_novo: 'CONCLUIDA', autor_nome: 'Porteiro', created_at: minAtras(1) }],
      });
      const fx = montar([a]);
      abrir(fx, a);
      expect(fx.nativeElement.querySelector('aside').textContent).toContain('Concluída por Porteiro');
    });
  });

  describe('quem retirou: moradores da unidade', () => {
    const naPortaria = () => base({ status: 'RETIRADA_NA_PORTARIA', modo_entrega: 'PORTARIA' });

    it('mostra os moradores da unidade e "Outra pessoa"; clicar preenche nome e relação Morador', () => {
      const a = naPortaria();
      const fx = montar([a], of([morador('Ana'), morador('Bruno'), morador('Carla', '107'), morador('Dani', '106', 'Bloco B')]));
      abrir(fx, a);
      const form = fx.nativeElement.querySelector('[data-testid="form-retirada"]') as HTMLElement;
      const nomes = Array.from(form.querySelectorAll('[data-testid="morador-retirada"]')).map((b) => b.textContent?.trim());
      expect(nomes).toEqual(['Ana', 'Bruno']);
      expect(botao(form, 'Outra pessoa')).toBeDefined();
      botao(form, 'Ana').click();
      expect(store.retiradoPor()).toBe('Ana');
      expect(store.relacaoRetirada()).toBe('Morador');
      fx.detectChanges();
      botao(form, 'Confirmar retirada').click();
      expect(api.atualizarStatus).toHaveBeenCalledWith(50, 'CONCLUIDA',
        expect.objectContaining({ retirado_por: 'Ana', relacao_retirada: 'Morador' }));
    });

    it('"Outra pessoa" limpa a escolha e deixa digitar', () => {
      const a = naPortaria();
      const fx = montar([a], of([morador('Ana')]));
      abrir(fx, a);
      const form = fx.nativeElement.querySelector('[data-testid="form-retirada"]') as HTMLElement;
      botao(form, 'Ana').click();
      botao(form, 'Outra pessoa').click();
      fx.detectChanges();
      expect(store.retiradoPor()).toBe('');
      expect(store.relacaoRetirada()).toBe('');
      expect(form.querySelector('input[name="retiradoPor"]')).not.toBeNull();
    });

    it('falha ao carregar moradores: só o campo', () => {
      const a = naPortaria();
      const fx = montar([a], throwError(() => new Error('x')));
      abrir(fx, a);
      const form = fx.nativeElement.querySelector('[data-testid="form-retirada"]') as HTMLElement;
      expect(form.querySelector('[data-testid="morador-retirada"]')).toBeNull();
      expect(botao(form, 'Outra pessoa')).toBeUndefined();
      expect(form.querySelector('input[name="retiradoPor"]')).not.toBeNull();
    });

    it('carrega os moradores uma vez por sessão', () => {
      const a = naPortaria();
      const fx = montar([a], of([morador('Ana')]));
      abrir(fx, a);
      abrir(fx, { ...a });
      expect(moradoresList).toHaveBeenCalledTimes(1);
    });
  });
});
