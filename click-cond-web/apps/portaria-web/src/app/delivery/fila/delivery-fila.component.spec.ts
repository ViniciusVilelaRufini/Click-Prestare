import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../auth/auth.service';
import { DeliveryApi } from '../delivery.service';
import { DeliveryStore } from '../delivery.store';
import { ATENDIMENTOS, DeliveryApiStub, INTERFONE_INATIVO } from '../delivery.testing';
import { DeliveryFilaComponent } from './delivery-fila.component';

describe('DeliveryFilaComponent', () => {
  let store: DeliveryStore;

  function montar(lista?: any[]) {
    TestBed.configureTestingModule({
      imports: [DeliveryFilaComponent],
      providers: [
        DeliveryStore,
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }) } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
        ...INTERFONE_INATIVO,
      ],
    });
    if (lista) (TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub).listAtivos.mockReturnValue(of(lista));
    store = TestBed.inject(DeliveryStore);
    store.carregarFila();
    const fixture = TestBed.createComponent(DeliveryFilaComponent);
    fixture.detectChanges();
    return fixture;
  }

  const botaoCom = (el: HTMLElement, texto: string) =>
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(texto)) as HTMLButtonElement;

  it('hosts da fila e do detalhe renderizam como bloco', () => {
    const el: HTMLElement = montar().nativeElement;
    expect(el.classList.contains('block')).toBe(true);
    expect(el.querySelector('app-delivery-detalhe')?.classList.contains('block')).toBe(true);
  });

  it('lista a fila com rótulo amigável, unidade e modo; painel orienta sem seleção', () => {
    const el: HTMLElement = montar().nativeElement;
    expect(el.textContent).toContain('Pizzaria Central');
    expect(el.textContent).toContain('Maria Avulsa');
    expect(el.textContent).toContain('(11) 88888-7777');
    expect(el.textContent).toContain('Bloco B · Apto 202');
    expect(el.textContent).not.toContain('Bloco Bloco');
    expect(el.textContent).toContain('Na portaria');
    expect(el.textContent).toContain('Selecione um atendimento');
  });

  it('etapa da faixa filtra e marca como ativa', () => {
    const fixture = montar();
    const nav = fixture.nativeElement.querySelector('nav[aria-label="Etapas do delivery"]') as HTMLElement;
    const card = botaoCom(nav, 'Chegou');
    card.click();
    fixture.detectChanges();
    expect(store.filtroStatus()).toBe('CHEGOU');
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(fixture.nativeElement.textContent).not.toContain('Mercado');
    card.click();
    fixture.detectChanges();
    expect(store.filtroStatus()).toBe('');
    expect(card.getAttribute('aria-pressed')).toBe('false');
  });

  it('detalhe: sem entregador prévio, escolher no select mantém o select visível com a escolha', () => {
    const fixture = montar();
    store.entregadores.set([{ id: 7, nome: 'Zeca', status: 'ATIVO', veiculos: [] }] as any);
    store.selecionar({ ...ATENDIMENTOS[1], status: 'CHEGOU', entregador: null } as any);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const sel = el.querySelector('app-delivery-detalhe select') as HTMLSelectElement;
    expect(sel).not.toBeNull();
    store.entregadorSelecionadoId.set(7);
    fixture.detectChanges();
    expect(el.querySelector('app-delivery-detalhe select')).not.toBeNull();
    expect(store.entregadorSelecionadoId()).toBe(7);
    expect(el.textContent).not.toContain('Trocar entregador');
  });

  it('detalhe: "Trocar entregador" mostra o select e a nova escolha continua visível', () => {
    const fixture = montar();
    store.entregadores.set([{ id: 7, nome: 'Zeca', status: 'ATIVO', veiculos: [] }] as any);
    store.selecionar({ ...ATENDIMENTOS[0], entregador: { ...ATENDIMENTOS[0].entregador!, status: 'ATIVO' } } as any);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    botaoCom(el, 'Trocar entregador').click();
    fixture.detectChanges();
    store.entregadorSelecionadoId.set(7);
    fixture.detectChanges();
    expect(el.querySelector('app-delivery-detalhe select')).not.toBeNull();
    expect(store.entregadorSelecionadoId()).toBe(7);
  });

  it('detalhe: Liberar subida desabilitado mostra só a dica do bloqueio, não a de uso', () => {
    const fixture = montar();
    store.selecionar({ ...ATENDIMENTOS[1], status: 'CHEGOU', entregador: null } as any);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[data-testid="dica-autorizar"]')!.textContent).toContain('Identifique um entregador ativo para liberar a subida.');
    expect(el.querySelector('[data-testid="dica-liberar"]')).toBeNull();
  });

  it('painel mostra linha do tempo e desabilita autorizar com entregador bloqueado', () => {
    const fixture = montar();
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Porteiro');
    expect(botaoCom(el, 'Liberar subida').disabled).toBe(true);
    expect(el.textContent).toContain('Entregador bloqueado: recuse a entrega');
    expect(el.textContent).not.toContain('Identifique um entregador ativo');
  });

  it('recusar abre motivo inline antes de enviar', () => {
    const fixture = montar();
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    botaoCom(fixture.nativeElement, 'Recusar').click();
    fixture.detectChanges();
    expect(api.atualizarStatus).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('input[name="motivoRecusa"]')).not.toBeNull();
    store.motivo.set('Pedido errado');
    botaoCom(fixture.nativeElement, 'Confirmar recusa').click();
    expect(api.atualizarStatus).toHaveBeenCalledWith(1, 'RECUSADA', expect.objectContaining({ motivo: 'Pedido errado' }));
  });

  it('trocar de atendimento fecha o formulário de recusa, mesmo se o novo não aceita recusa', () => {
    const fixture = montar();
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    botaoCom(fixture.nativeElement, 'Recusar').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input[name="motivoRecusa"]')).not.toBeNull();
    store.selecionar({ ...ATENDIMENTOS[1], id: 3, status: 'AUTORIZADA' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input[name="motivoRecusa"]')).toBeNull();
    expect(botaoCom(fixture.nativeElement, 'Confirmar recusa')).toBeUndefined();
    // volta ao primeiro atendimento: o formulário não reaparece sozinho
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input[name="motivoRecusa"]')).toBeNull();
    expect(botaoCom(fixture.nativeElement, 'Recusar entrega')).toBeDefined();
  });

  it('confirmar recusa sem motivo não envia, mostra erro e mantém o formulário aberto; Voltar fecha', () => {
    const fixture = montar();
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    botaoCom(fixture.nativeElement, 'Recusar').click();
    fixture.detectChanges();
    botaoCom(fixture.nativeElement, 'Confirmar recusa').click();
    fixture.detectChanges();
    expect(api.atualizarStatus).not.toHaveBeenCalled();
    expect(store.erro()).toBe('Informe o motivo da recusa.');
    expect(fixture.nativeElement.querySelector('input[name="motivoRecusa"]')).not.toBeNull();
    botaoCom(fixture.nativeElement, 'Voltar').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input[name="motivoRecusa"]')).toBeNull();
  });

  it('cabeçalho do painel usa o mesmo texto da lista para o modo de entrega', () => {
    const fixture = montar();
    store.selecionar(ATENDIMENTOS[1]);
    fixture.detectChanges();
    const cabecalho: string = fixture.nativeElement.querySelector('aside header').textContent;
    expect(cabecalho).toContain('Na portaria');
    expect(cabecalho).not.toContain('Deixar na portaria');
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('aside header').textContent).toContain('Na unidade');
  });

  it('confirmar recusa usa o botao de perigo do tema (texto legivel nos dois temas)', () => {
    const fixture = montar();
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    botaoCom(fixture.nativeElement, 'Recusar').click();
    fixture.detectChanges();
    expect(botaoCom(fixture.nativeElement, 'Confirmar recusa').classList.contains('ps-btn-danger')).toBe(true);
  });

  it('A2: recusado pelo morador aparece com selo e motivo, sem botões de ação', () => {
    const fixture = montar();
    const recusado = { ...ATENDIMENTOS[0], status: 'RECUSADA' as const, motivo: 'Não pedi nada' };
    store.ativos.set([recusado, ATENDIMENTOS[1]]);
    store.selecionar(recusado);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const painel = el.querySelector('aside') as HTMLElement;
    expect(el.textContent).toContain('Recusada');
    expect(painel.textContent).toContain('Não pedi nada');
    expect(botaoCom(painel, 'Recusar entrega')).toBeUndefined();
    expect(botaoCom(painel, 'Liberar subida')).toBeUndefined();
  });

  it('B5: aviso agendado mostra a previsão de chegada informada pelo morador', () => {
    const fixture = montar();
    store.ativos.set([{ ...ATENDIMENTOS[1], previsao_em: '2026-09-27T14:30:00' }]);
    store.agora.set(new Date('2026-09-27T09:00:00')); // mesmo dia: só a hora (outro dia mostra a data)
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Previsto 14:30');
  });

  it('A1: cancelar aviso agendado abre o motivo antes de enviar', () => {
    const fixture = montar();
    const api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    store.selecionar(ATENDIMENTOS[1]);
    fixture.detectChanges();
    botaoCom(fixture.nativeElement, 'Cancelar aviso').click();
    fixture.detectChanges();
    expect(api.atualizarStatus).not.toHaveBeenCalled();
    store.motivo.set('Entregador não apareceu');
    botaoCom(fixture.nativeElement, 'Confirmar cancelamento').click();
    expect(api.atualizarStatus).toHaveBeenCalledWith(2, 'CANCELADA', expect.objectContaining({ motivo: 'Entregador não apareceu' }));
  });

  it('M4: entrega na portaria oferece "Deixar na portaria" como botão principal habilitado', () => {
    const fixture = montar();
    store.selecionar({ ...ATENDIMENTOS[1], status: 'CHEGOU' });
    fixture.detectChanges();
    const principal = botaoCom(fixture.nativeElement.querySelector('aside'), 'Deixar na portaria');
    expect(principal.classList.contains('ps-btn-sec')).toBe(false);
    expect(principal.disabled).toBe(false);
  });

  describe('autoatendimento no portão', () => {
    const PEDIDO = {
      nome: 'Carlos Portão', plataforma: 'iFood', foto: 'https://s3.example/delivery-portao/x.jpg?X-Amz-Signature=1',
      status: 'liberado', portao: 'Portão social', aberto_em: '2026-09-27T15:10:00', saida_aberta_em: '2026-09-27T15:25:00',
    };
    const auto = {
      ...ATENDIMENTOS[1], id: 7, status: 'AGUARDANDO_AUTORIZACAO' as const, origem: 'autoatendimento' as const,
      estabelecimento: 'iFood', nome_entregador: null, telefone_entregador: null, entregador: null, pedido_portao: PEDIDO,
    };

    it('fila mostra o selo "Autoatendimento" e a miniatura da selfie; entrega comum não', () => {
      const fixture = montar();
      store.ativos.set([auto, ATENDIMENTOS[0]]);
      fixture.detectChanges();
      const linhas = Array.from(fixture.nativeElement.querySelectorAll('section button')) as HTMLElement[];
      const linhaAuto = linhas.find((l) => l.textContent?.includes('Carlos Portão'))!;
      const linhaComum = linhas.find((l) => l.textContent?.includes('Pizzaria Central'))!;
      expect(linhaAuto.textContent).toContain('Autoatendimento');
      expect(linhaAuto.querySelector('img')?.getAttribute('src')).toBe(PEDIDO.foto);
      expect(linhaComum.textContent).not.toContain('Autoatendimento');
      expect(linhaComum.querySelector('img')).toBeNull();
    });

    it('detalhe mostra a selfie, a plataforma, o portão, entrada e saída, e o aviso sob o autorizar', () => {
      const fixture = montar();
      store.selecionar(auto);
      fixture.detectChanges();
      const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
      const selfie = painel.querySelector('img[alt="Foto do entregador"]') as HTMLImageElement;
      expect(selfie.getAttribute('src')).toBe(PEDIDO.foto);
      expect(selfie.getAttribute('width')).toBe('120');
      expect(painel.textContent).toContain('Carlos Portão');
      expect(painel.textContent).toContain('iFood');
      expect(painel.textContent).toContain('No portão: Portão social');
      expect(painel.textContent).toContain('Entrou às 15:10');
      expect(painel.textContent).toContain('Saiu às 15:25');
      expect(painel.textContent).toContain('Liberar aqui não abre o portão pelo sistema. Abra pelo meio de sempre.');
      expect(botaoCom(painel, 'Liberar subida').disabled).toBe(false);
    });

    it('detalhe de entrega comum não mostra selfie, portão nem o aviso', () => {
      const fixture = montar();
      store.selecionar(ATENDIMENTOS[0]);
      fixture.detectChanges();
      const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
      expect(painel.querySelector('img[alt="Foto do entregador"]')).toBeNull();
      expect(painel.textContent).not.toContain('No portão');
      expect(painel.textContent).not.toContain('Liberar aqui não abre o portão');
    });
  });

  describe('entrega liberada pelo interfone (bancada 01/12)', () => {
    const FOTO = 'https://s3.example/interfone/500.jpg?X-Amz-Signature=1';
    const doInterfone = {
      ...ATENDIMENTOS[1], id: 8, status: 'AUTORIZADA' as const, origem: 'interfone' as const, modo_entrega: 'UNIDADE' as const,
      estabelecimento: 'iFood', nome_entregador: 'João Garcia', telefone_entregador: null, entregador: null, pedido_portao: null,
      autorizado_em: '2026-09-27T16:55:00.000Z',
      entrada_interfone: { foto: FOTO, portao: 'Portão social', liberada: true },
    };

    it('fila mostra o selo "Interfone" e a miniatura da foto da chamada', () => {
      const fixture = montar();
      store.ativos.set([doInterfone, ATENDIMENTOS[0]]);
      fixture.detectChanges();
      const linhas = Array.from(fixture.nativeElement.querySelectorAll('section button')) as HTMLElement[];
      const linha = linhas.find((l) => l.textContent?.includes('João Garcia'))!;
      const comum = linhas.find((l) => l.textContent?.includes('Pizzaria Central'))!;
      expect(linha.textContent).toContain('Interfone');
      expect(linha.textContent).not.toContain('Autoatendimento');
      expect(linha.querySelector('img')?.getAttribute('src')).toBe(FOTO);
      expect(comum.textContent).not.toContain('Interfone');
    });

    it('detalhe mostra a foto da chamada, a empresa e o portão do interfone, sem o aviso do autoatendimento', () => {
      const fixture = montar();
      store.selecionar(doInterfone);
      fixture.detectChanges();
      const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
      expect(painel.querySelector('img[alt="Foto do entregador"]')?.getAttribute('src')).toBe(FOTO);
      expect(painel.textContent).toContain('João Garcia');
      expect(painel.textContent).toContain('Liberado pelo interfone: Portão social');
      expect(painel.textContent).not.toContain('Liberar aqui não abre o portão');
      expect(botaoCom(painel, 'Entregador saiu')).toBeTruthy();
    });

    it('M3: entrada_interfone não liberada (só a chamada ligada) diz "Atendido pelo interfone: <portão>"', () => {
      const fixture = montar();
      store.selecionar({ ...doInterfone, origem: 'portaria', entrada_interfone: { foto: FOTO, portao: 'Portão social', liberada: false } });
      fixture.detectChanges();
      const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
      expect(painel.textContent).toContain('Atendido pelo interfone: Portão social');
      expect(painel.textContent).not.toContain('Liberado pelo interfone');
    });

    it('M3: registrada pela portaria e depois liberada pela chamada diz "Liberado pelo interfone"', () => {
      const fixture = montar();
      store.selecionar({ ...doInterfone, origem: 'portaria' });
      fixture.detectChanges();
      const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
      expect(painel.textContent).toContain('Liberado pelo interfone: Portão social');
      expect(painel.textContent).not.toContain('Atendido pelo interfone');
    });

    it('sem foto (retenção): sem imagem, o resto aparece', () => {
      const fixture = montar();
      store.selecionar({ ...doInterfone, entrada_interfone: { foto: null, portao: null, liberada: true } });
      fixture.detectChanges();
      const painel = fixture.nativeElement.querySelector('aside') as HTMLElement;
      expect(painel.querySelector('img[alt="Foto do entregador"]')).toBeNull();
      expect(painel.textContent).toContain('Liberado pelo interfone');
    });
  });

  it('não mostra "Nenhuma entrega na fila" enquanto a primeira carga está em andamento', () => {
    const fixture = montar();
    store.ativos.set([]);
    store.carregando.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Nenhuma entrega na fila');
    store.carregando.set(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Nenhuma entrega na fila');
  });
  it('rodada 4: em andamento parado há mais de 24 h ganha destaque; agendada não', () => {
    const fixture = montar();
    store.agora.set(new Date('2026-09-28T13:00:00.000Z')); // 25 h depois da chegada da Pizzaria
    fixture.detectChanges();
    const tags = Array.from(fixture.nativeElement.querySelectorAll('[data-testid="delivery-parado"]')) as HTMLElement[];
    expect(tags).toHaveLength(1);
    expect(tags[0].closest('button')?.textContent).toContain('Pizzaria Central');

    store.agora.set(new Date('2026-09-27T20:00:00.000Z'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('[data-testid="delivery-parado"]')).toHaveLength(0);
  });

  it('faixa de etapas: nav com 5 botões, legenda e sem select de status', () => {
    const el: HTMLElement = montar().nativeElement;
    // os 5 cartões grandes antigos saíram: só a faixa mostra as etapas
    expect(el.querySelector('.ps-kpis')).toBeNull();
    const nav = el.querySelector('nav[aria-label="Etapas do delivery"]')!;
    expect(nav).not.toBeNull();
    expect(nav.querySelectorAll('button').length).toBe(5);
    expect(nav.textContent).toContain('morador avisou');
    expect(nav.textContent).toContain('falta pedir ou liberar');
    expect(nav.textContent).toContain('esperando o app');
    expect(nav.textContent).toContain('entregador subindo');
    expect(nav.textContent).toContain('morador vai buscar');
    expect(el.querySelector('select')).toBeNull();
  });

  it('"+ Entregador chegou" abre o registro', () => {
    const fixture = montar();
    botaoCom(fixture.nativeElement, '+ Entregador chegou').click();
    fixture.detectChanges();
    expect(store.registrando()).toBe(true);
  });

  it('recusada aparece em "Encerradas há pouco" e a contagem só soma a fila ativa', () => {
    const fixture = montar([ATENDIMENTOS[0], { ...ATENDIMENTOS[1], id: 9, status: 'RECUSADA' }]);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Encerradas há pouco');
    expect(el.querySelector('[data-testid="fila-contagem"]')!.textContent?.trim()).toBe('1');
    expect(el.textContent!.indexOf('Encerradas há pouco')).toBeLessThan(el.textContent!.indexOf('Mercado'));
  });

  it('vazio orienta o porteiro a registrar quem chegou sem aviso', () => {
    const fixture = montar([]);
    expect(fixture.nativeElement.textContent).toContain('Nenhuma entrega na fila');
    expect(fixture.nativeElement.textContent).toContain('Entregador chegou sem aviso? Clique em + Entregador chegou.');
  });

  it('detalhe: com entregador identificado o select some até "Trocar entregador" e a observação da portaria aparece', () => {
    const fixture = montar();
    const ativo = { ...ATENDIMENTOS[0], entregador: { ...ATENDIMENTOS[0].entregador!, status: 'ATIVO' },
      eventos: [{ id: 5, status_anterior: null, status_novo: 'CHEGOU', autor_papel: 'portaria', mensagem: 'Registrada na portaria (sem aviso do morador): Deixou caixa grande', created_at: '2026-09-27T12:00:00.000Z' }] } as any;
    store.selecionar(ativo);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-delivery-detalhe select')).toBeNull();
    expect(el.textContent).toContain('Observação da portaria');
    expect(el.textContent).toContain('Deixou caixa grande');
    botaoCom(el, 'Trocar entregador').click();
    fixture.detectChanges();
    expect(el.querySelector('app-delivery-detalhe select')).not.toBeNull();
    expect(el.textContent).toContain('+ Cadastrar novo entregador');
  });

  it('detalhe: dica do Liberar subida aparece sob o botão', () => {
    const fixture = montar();
    store.selecionar(ATENDIMENTOS[0]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Use quando o morador autorizou por telefone ou interfone');
  });
});
