import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SuporteAbaComponent } from './suporte-aba.component';
import { ToastService } from '../../../shared/toast.service';
import { of } from 'rxjs';
import { TelaApi } from '../../tela/tela-api.service';

/** A lista de consoles da tela tem spec própria (tela-consoles.component.spec.ts). */
const TELA_API = { consoles: () => of({ acesso_direto: true, consoles: [] }), sessoes: () => of([]),
  pcs: () => of({ acesso_direto: true, habilitada: false, agente_com_tela: false, pcs: [] }),
};

const CATALOGO = [
  { id: 'agente.registros', titulo: 'Registros do agente', alvo: 'agente', natureza: 'le', confirmacao: 'nenhuma' },
  { id: 'agente.reiniciar', titulo: 'Reiniciar o agente', alvo: 'agente', natureza: 'age', confirmacao: 'simples' },
  { id: 'aparelho.foto', titulo: 'Foto da câmera do aparelho', alvo: 'aparelho', natureza: 'le', confirmacao: 'nenhuma' },
  { id: 'aparelho.info', titulo: 'Informações do aparelho', alvo: 'aparelho', natureza: 'le', confirmacao: 'nenhuma' },
  { id: 'aparelho.relogio_acertar', titulo: 'Acertar o relógio do aparelho', alvo: 'aparelho', natureza: 'age', confirmacao: 'simples' },
  { id: 'aparelho.reiniciar', titulo: 'Reiniciar o aparelho', alvo: 'aparelho', natureza: 'age', confirmacao: 'digitar_nome' },
  { id: 'aparelho.diagnostico_listagem', titulo: 'Diagnóstico de listagem', alvo: 'aparelho', natureza: 'le', confirmacao: 'nenhuma' },
  { id: 'aparelho.abrir_porta_teste', titulo: 'Abrir a porta (teste)', alvo: 'aparelho', natureza: 'age', confirmacao: 'digitar_nome' },
  { id: 'conferencia.ver', titulo: 'Conferir os cadastros do facial', alvo: 'aparelho', natureza: 'le', confirmacao: 'nenhuma' },
  { id: 'conferencia.corrigir', titulo: 'Corrigir os cadastros do facial', alvo: 'aparelho', natureza: 'age', confirmacao: 'simples' },
];

function estado(over: any = {}) {
  return {
    condominioAtivo: true,
    agente: { online: true, ultimoPollEm: null, versao: '2026.12.20', so: 'win', iniciadoEm: null, eventosPendentes: 0, atualizacao: null, falaSuporte: true },
    acoesAgente: [
      { id: 'agente.registros', disponivel: false, motivo: 'agente desatualizado — atualize' },
      { id: 'agente.reiniciar', disponivel: true },
    ],
    aparelhos: [
      {
        id: 7, nome: 'Portão Social', fabricante: 'Intelbras', modelo: 'SS 3530', ip: '10.0.0.5', tipo: 'facial',
        ativo: true, online: true, agenteConectado: true, ouvinteAtivo: true, ultimoErro: null, relogioDesvioS: 2,
        acoes: [
          { id: 'aparelho.foto', disponivel: true },
          { id: 'aparelho.abrir_porta_teste', disponivel: true },
          { id: 'conferencia.ver', disponivel: true },
          { id: 'conferencia.corrigir', disponivel: true },
        ],
      },
    ],
    ...over,
  };
}

function pedido(status: string, over: any = {}) {
  return {
    id: 'p1', id_condominio: 1, id_device: null, acao: 'agente.reiniciar', args: null, status,
    resultado: null, erro: null, solicitante_nome: 'Vinicius', criado_em: '2026-12-15T14:02:00Z', concluido_em: null, ...over,
  };
}

describe('SuporteAbaComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<SuporteAbaComponent>;
  const toast = { trigger: jest.fn() };

  function montar(est: any = estado()) {
    TestBed.configureTestingModule({
      imports: [SuporteAbaComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ToastService, useValue: toast }, { provide: TelaApi, useValue: TELA_API }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SuporteAbaComponent);
    fixture.componentRef.setInput('idCondominio', 1);
    fixture.componentRef.setInput('nomeCondominio', 'Residencial Boa Vista');
    fixture.detectChanges();
    http.expectOne('/api/crm/suporte/catalogo').flush(CATALOGO);
    http.expectOne('/api/crm/clientes/1/suporte/estado').flush(est);
    http.expectOne('/api/crm/clientes/1/suporte/pedidos?limite=50').flush([]);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const botao = (texto: string) =>
    Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;

  beforeEach(() => jest.useFakeTimers());

  afterEach(() => {
    jest.useRealTimers();
    fixture?.destroy();
    http.verify();
  });

  it('ação indisponível fica desabilitada com o motivo visível', () => {
    montar();
    const b = botao('Ver registros')!;
    expect(b.disabled).toBe(true);
    expect(el().textContent).toContain('agente desatualizado — atualize');
  });

  it('reiniciar agente pede confirmação e só depois faz POST com confirmado: true', () => {
    montar();
    botao('Reiniciar agente')!.click();
    fixture.detectChanges();
    http.expectNone((r) => r.method === 'POST');
    expect(el().textContent).toContain('Confirmar: Reiniciar o agente?');
    (el().querySelector('[data-testid="confirmar"]') as HTMLButtonElement).click();
    const req = http.expectOne((r) => r.method === 'POST' && r.url === '/api/crm/clientes/1/suporte/pedidos');
    expect(req.request.body).toEqual({ acao: 'agente.reiniciar', confirmado: true });
    req.flush(pedido('concluido', { resultado: { reiniciando: true } }));
    http.expectOne('/api/crm/clientes/1/suporte/pedidos?limite=50').flush([]);
    http.expectOne('/api/crm/clientes/1/suporte/estado').flush(estado());
  });

  it('abrir porta só habilita o Confirmar com o nome exato do aparelho', () => {
    montar();
    botao('Abrir porta')!.click();
    fixture.detectChanges();
    expect(el().textContent).toContain('Para confirmar, digite o nome do aparelho: Portão Social');
    const confirmar = () => el().querySelector('[data-testid="confirmar"]') as HTMLButtonElement;
    const input = el().querySelector('input[name="confirmaNome"]') as HTMLInputElement;
    expect(confirmar().disabled).toBe(true);
    input.value = 'portão social';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(confirmar().disabled).toBe(true);
    input.value = ' Portão Social ';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(confirmar().disabled).toBe(false);
    confirmar().click();
    const req = http.expectOne((r) => r.method === 'POST');
    expect(req.request.body).toEqual({ acao: 'aparelho.abrir_porta_teste', id_device: 7, confirmado: true });
    req.flush(pedido('pendente', { acao: 'aparelho.abrir_porta_teste', id_device: 7 }));
  });

  it('consulta o pedido a cada 2 s até concluir e para; foto vira <img>', () => {
    montar();
    botao('Foto')!.click();
    const req = http.expectOne((r) => r.method === 'POST');
    expect(req.request.body).toEqual({ acao: 'aparelho.foto', id_device: 7 });
    req.flush(pedido('pendente', { acao: 'aparelho.foto', id_device: 7 }));

    jest.advanceTimersByTime(2000);
    http.expectOne('/api/crm/clientes/1/suporte/pedidos/p1').flush(pedido('entregue', { acao: 'aparelho.foto', id_device: 7 }));
    jest.advanceTimersByTime(2000);
    http.expectOne('/api/crm/clientes/1/suporte/pedidos/p1').flush(
      pedido('concluido', { acao: 'aparelho.foto', id_device: 7, resultado: { imagemBase64: 'QUJD' } }),
    );
    http.expectOne('/api/crm/clientes/1/suporte/pedidos?limite=50').flush([]);
    http.expectOne('/api/crm/clientes/1/suporte/estado').flush(estado());
    fixture.detectChanges();
    jest.advanceTimersByTime(6000);
    http.expectNone('/api/crm/clientes/1/suporte/pedidos/p1');
    const img = el().querySelector('img') as HTMLImageElement;
    expect(img.src).toBe('data:image/jpeg;base64,QUJD');
  });

  it('ao destruir o componente, a consulta para', () => {
    montar();
    botao('Foto')!.click();
    http.expectOne((r) => r.method === 'POST').flush(pedido('pendente', { acao: 'aparelho.foto', id_device: 7 }));
    jest.advanceTimersByTime(2000);
    http.expectOne('/api/crm/clientes/1/suporte/pedidos/p1').flush(pedido('entregue'));
    fixture.destroy();
    jest.advanceTimersByTime(10000);
    http.expectNone('/api/crm/clientes/1/suporte/pedidos/p1');
  });

  it('erro do POST aparece como toast e libera o botão', () => {
    montar();
    botao('Foto')!.click();
    http.expectOne((r) => r.method === 'POST').flush({ message: 'condomínio desativado' }, { status: 403, statusText: 'Forbidden' });
    expect(toast.trigger).toHaveBeenCalledWith('condomínio desativado', 'error');
    fixture.detectChanges();
    expect(botao('Foto')!.disabled).toBe(false);
  });

  it('condomínio desativado mostra só o bloco de estado, sem botões de ação', () => {
    montar(estado({ condominioAtivo: false }));
    expect(el().querySelector('[data-testid="agente-estado"]')).toBeTruthy();
    expect(el().querySelector('[data-testid="condominio-inativo"]')).toBeTruthy();
    expect(botao('Reiniciar agente')).toBeUndefined();
    expect(botao('Foto')).toBeUndefined();
  });

  it('abertura que falhou com incerto mostra o aviso "pode ter aberto"', () => {
    montar();
    botao('Foto')!.click();
    http.expectOne((r) => r.method === 'POST').flush(
      pedido('falhou', { acao: 'aparelho.abrir_porta_teste', id_device: 7, erro: 'sem resposta', resultado: { incerto: true } }),
    );
    http.expectOne('/api/crm/clientes/1/suporte/pedidos?limite=50').flush([]);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="abertura-incerta"]')?.textContent).toContain('Pode ter aberto — confira com a portaria antes de repetir');
  });

  it('5 erros seguidos ao acompanhar liberam o botão e avisam por toast', () => {
    toast.trigger.mockClear();
    montar();
    botao('Foto')!.click();
    http.expectOne((r) => r.method === 'POST').flush(pedido('pendente', { acao: 'aparelho.foto', id_device: 7 }));
    for (let i = 0; i < 5; i++) {
      jest.advanceTimersByTime(2000);
      http.expectOne('/api/crm/clientes/1/suporte/pedidos/p1').flush({}, { status: 500, statusText: 'err' });
    }
    expect(toast.trigger).toHaveBeenCalledWith('Não foi possível acompanhar o pedido', 'error');
    fixture.detectChanges();
    expect(botao('Foto')!.disabled).toBe(false);
    jest.advanceTimersByTime(6000);
    http.expectNone('/api/crm/clientes/1/suporte/pedidos/p1');
  });

  describe('resultados legíveis', () => {
    const mostrar = (acao: string, resultado: unknown, id_device: number | null = null) => {
      montar();
      fixture.componentInstance.resultados.set({ k: pedido('concluido', { acao, id_device, resultado }) });
      fixture.detectChanges();
    };

    it('ping mostra uma frase só', () => {
      mostrar('aparelho.ping', { online: true, mensagem: 'Aparelho respondeu normalmente.' }, 7);
      const p = el().querySelector('[data-testid="resultado-ping"]')!;
      expect(p.textContent!.trim()).toBe('Aparelho respondeu.');
    });

    it('ping sem resposta mostra o motivo', () => {
      mostrar('aparelho.ping', { online: false, motivo: 'tempo esgotado' }, 7);
      expect(el().querySelector('[data-testid="resultado-ping"]')!.textContent!.trim()).toBe('Sem resposta: tempo esgotado');
    });

    it('atualizar o agente nunca mostra null', () => {
      mostrar('agente.atualizar', null);
      expect(el().textContent).toContain('Pedido de atualização enviado ao agente.');
      expect(el().textContent).not.toContain('null');
    });

    it('procurar na rede lista os achados e os avisos, sem JSON cru', () => {
      mostrar('rede.procurar', {
        achados: [
          { mac: 'aa', ip: '192.168.3.175', porta: 80, fabricante: 'intelbras', modelo: 'SS 3530 MF FACE W', numero_serie: 'K3LJ3400209RH', id_dispositivo: 1 },
          { mac: 'bb', ip: '192.168.3.176', porta: 80, fabricante: 'dahua', modelo: 'X', numero_serie: null, id_dispositivo: null },
        ],
        avisos: [{ id_dispositivo: 1, nome: 'Portão', tipo: 'ip', de: '10.0.0.1', para: '10.0.0.2', em: '2026-12-15T10:00:00Z' }],
      });
      const linhas = Array.from(el().querySelectorAll('[data-testid="achado-rede"]'));
      expect(linhas.length).toBe(2);
      expect(linhas[0].textContent).toContain('192.168.3.175');
      expect(linhas[0].textContent).toContain('intelbras SS 3530 MF FACE W');
      expect(linhas[0].textContent).toContain('K3LJ3400209RH');
      expect(linhas[0].textContent).toContain('já cadastrado');
      expect(linhas[1].textContent).not.toContain('já cadastrado');
      expect(el().querySelector('[data-testid="aviso-rede"]')!.textContent).toContain('Portão: IP mudou de 10.0.0.1 para 10.0.0.2');
      expect(el().querySelector('pre')).toBeNull();
      expect(el().textContent).not.toContain('"achados"');
    });

    it('informações do aparelho: modelo, firmware, série e hora com desvio', () => {
      mostrar('aparelho.info', { modelo: 'DHI-ASI', firmware: null, numero_serie: 'SN1', hora_aparelho: '2026-12-15T15:00:05Z', desvio_s: 5 }, 7);
      const t = el().querySelector('[data-testid="resultado-info"]')!.textContent!;
      expect(t).toContain('Modelo: DHI-ASI');
      expect(t).toContain('Firmware: —');
      expect(t).toContain('Nº de série: SN1');
      expect(t).toContain('Hora do aparelho: 12:00:05 (+5 s)');
    });

    it('diagnóstico de listagem: uma linha por forma com ✓/✗, total, amostra e erro', () => {
      mostrar('aparelho.diagnostico_listagem', {
        rpc2_sessao: { ok: false, total: null, amostra: [], erro: 'socket hang up' },
        cgi_startfind: { ok: true, total: 12, amostra: ['morador_1', 'morador_2'], erro: null },
        recordfinder: { ok: false, total: null, amostra: [], erro: 'recordFinder: HTTP 400' },
      }, 7);
      const linhas = Array.from(el().querySelectorAll('[data-testid="forma-listagem"]')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim());
      expect(linhas.length).toBe(3);
      expect(linhas[0]).toContain('✗');
      expect(linhas[0]).toContain('RPC2 com sessão');
      expect(linhas[0]).toContain('socket hang up');
      expect(linhas[1]).toContain('✓');
      expect(linhas[1]).toContain('startFind');
      expect(linhas[1]).toContain('12 cadastros');
      expect(linhas[1]).toContain('morador_1, morador_2');
      expect(linhas[2]).toContain('✗');
      expect(linhas[2]).toContain('HTTP 400');
      expect(el().querySelector('pre')).toBeNull();
      expect(el().textContent).not.toContain('null');
    });

    it('diagnóstico de listagem: resultado sem formas não quebra', () => {
      mostrar('aparelho.diagnostico_listagem', null, 7);
      expect(el().querySelectorAll('[data-testid="forma-listagem"]').length).toBe(0);
    });

    it('relógio acertado mostra a hora de São Paulo e quanto estava fora', () => {
      mostrar('aparelho.relogio_acertar', { acertado_para: '2026-12-15T15:30:10Z', desvio_antes_s: -42 }, 7);
      expect(el().querySelector('[data-testid="resultado-relogio"]')!.textContent!.trim())
        .toBe('Relógio acertado para 12:30:10 (estava 42 s fora)');
    });

    it('reiniciar mostra a espera; provável acrescenta a queda de conexão', () => {
      mostrar('aparelho.reiniciar', { reiniciando: true }, 7);
      expect(el().querySelector('[data-testid="resultado-reiniciar"]')!.textContent!.trim())
        .toBe('Reiniciando — o aparelho volta em cerca de 1 minuto');
      fixture.componentInstance.resultados.set({ k: pedido('concluido', { acao: 'aparelho.reiniciar', id_device: 7, resultado: { reiniciando: true, provavel: true } }) });
      fixture.detectChanges();
      expect(el().querySelector('[data-testid="resultado-reiniciar"]')!.textContent)
        .toContain('(o aparelho derrubou a conexão ao reiniciar)');
    });

    it('reiniciar pede o nome do aparelho; relógio pede confirmação simples; info é direto', () => {
      montar(estado({ aparelhos: [{ ...estado().aparelhos[0], acoes: [
        { id: 'aparelho.info', disponivel: true }, { id: 'aparelho.relogio_acertar', disponivel: true }, { id: 'aparelho.reiniciar', disponivel: false, motivo: 'marca não validada' },
      ] }] }));
      expect(botao('Reiniciar')!.disabled).toBe(true);
      expect(el().textContent).toContain('marca não validada');
      botao('Informações')!.click();
      expect(http.expectOne((r) => r.method === 'POST').request.body).toEqual({ acao: 'aparelho.info', id_device: 7 });
    });

    it('resultado sem dados não renderiza nada', () => {
      mostrar('aparelho.sincronizar', null);
      expect(el().querySelector('pre')).toBeNull();
    });
  });

  describe('conferência dos cadastros', () => {
    const CONF = {
      noAparelho: 58, esperadas: 60, faltandoTotal: 2, sobrandoTotal: 0, regravadas: 0, revogadas: 0, removidas: 0, recargaCompleta: false,
      faltando: [
        { face_id: 'morador_2', nome: 'Bruno Lima', tipo: 'morador' },
        { face_id: 'visitante_9', nome: 'Carla <b>Souza</b>', tipo: 'visitante' },
      ],
      sobrando: [],
    };

    it('"Conferir cadastros" pede sem confirmação', () => {
      montar();
      botao('Conferir cadastros')!.click();
      const req = http.expectOne((r) => r.method === 'POST');
      expect(req.request.body).toEqual({ acao: 'conferencia.ver', id_device: 7 });
      req.flush(pedido('pendente', { acao: 'conferencia.ver', id_device: 7 }));
    });

    it('"Corrigir" pede confirmação simples e envia confirmado', () => {
      montar();
      botao('Corrigir')!.click();
      fixture.detectChanges();
      http.expectNone((r) => r.method === 'POST');
      expect(el().textContent).toContain('Confirmar: Corrigir os cadastros do facial?');
      (el().querySelector('[data-testid="confirmar"]') as HTMLButtonElement).click();
      const req = http.expectOne((r) => r.method === 'POST');
      expect(req.request.body).toEqual({ acao: 'conferencia.corrigir', id_device: 7, confirmado: true });
      req.flush(pedido('pendente', { acao: 'conferencia.corrigir', id_device: 7 }));
    });

    it('resultado mostra as contagens e a lista de quem falta (texto, sem HTML)', () => {
      montar();
      fixture.componentInstance.resultados.set({ k: pedido('concluido', { acao: 'conferencia.ver', id_device: 7, resultado: CONF }) });
      fixture.detectChanges();
      expect(el().querySelector('[data-testid="conferencia-contagem"]')!.textContent!.trim())
        .toBe('No aparelho: 58 · esperadas: 60 · faltando: 2 · sobrando: 0');
      const nomes = Array.from(el().querySelectorAll('[data-testid="conferencia-faltando"] li')).map((li) => li.textContent!.trim());
      expect(nomes).toEqual(['Bruno Lima (morador)', 'Carla <b>Souza</b> (visitante)']);
      expect(el().querySelector('b')).toBeNull();
      expect(el().querySelector('pre')).toBeNull();
      expect(el().textContent).not.toContain('Regravados');
    });

    it('lista cortada avisa quantos ficaram de fora', () => {
      montar();
      const r = { ...CONF, faltandoTotal: 250, faltando: CONF.faltando };
      fixture.componentInstance.resultados.set({ k: pedido('concluido', { acao: 'conferencia.ver', id_device: 7, resultado: r }) });
      fixture.detectChanges();
      expect(el().textContent).toContain('… e mais 248');
    });

    it('correção com sobras aguardando confirmação mostra a contagem; sem elas, a linha não muda', () => {
      montar();
      fixture.componentInstance.resultados.set({
        a: pedido('concluido', {
          acao: 'conferencia.corrigir', id_device: 7,
          resultado: { ...CONF, sobrandoTotal: 3, removidas: 1, sobrandoAguardando: ['morador_3', 'pessoa_7'], sobrandoAguardandoTotal: 2 },
        }),
      });
      fixture.detectChanges();
      expect(el().querySelector('[data-testid="conferencia-correcao"]')!.textContent!.trim())
        .toBe('Regravados: 0 · removidos: 1 · revogados: 0 · aguardando confirmação: 2');
      fixture.componentInstance.resultados.set({
        a: pedido('concluido', { acao: 'conferencia.corrigir', id_device: 7, resultado: { ...CONF, removidas: 1, sobrandoAguardandoTotal: 0 } }),
      });
      fixture.detectChanges();
      expect(el().querySelector('[data-testid="conferencia-correcao"]')!.textContent!.trim()).toBe('Regravados: 0 · removidos: 1 · revogados: 0');
    });

    it('correção mostra regravados e removidos; recarga completa avisa', () => {
      montar();
      fixture.componentInstance.resultados.set({
        a: pedido('concluido', { acao: 'conferencia.corrigir', id_device: 7, resultado: { ...CONF, regravadas: 2, removidas: 1, revogadas: 1 } }),
      });
      fixture.detectChanges();
      expect(el().querySelector('[data-testid="conferencia-correcao"]')!.textContent!.trim()).toBe('Regravados: 2 · removidos: 1 · revogados: 1');
      fixture.componentInstance.resultados.set({
        a: pedido('concluido', { acao: 'conferencia.corrigir', id_device: 7, resultado: { ...CONF, noAparelho: 0, recargaCompleta: true } }),
      });
      fixture.detectChanges();
      expect(el().textContent).toContain('Aparelho vazio: recarga completa iniciada.');
    });

    it('conferência com erro e sem números mostra só o erro', () => {
      montar();
      const vazio = { ...CONF, noAparelho: 0, esperadas: 0, faltando: [], faltandoTotal: 0 };
      fixture.componentInstance.resultados.set({
        k: pedido('falhou', { acao: 'conferencia.ver', id_device: 7, erro: 'conferência em andamento neste aparelho', resultado: vazio }),
      });
      fixture.detectChanges();
      expect(el().textContent).toContain('conferência em andamento neste aparelho');
      expect(el().querySelector('[data-testid="conferencia-contagem"]')).toBeNull();
    });

    it('correção que falhou no meio mostra o erro e as contagens', () => {
      montar();
      fixture.componentInstance.resultados.set({
        k: pedido('falhou', {
          acao: 'conferencia.corrigir', id_device: 7, erro: 'falha ao remover as sobras: aparelho ocupado',
          resultado: { ...CONF, regravadas: 2, sobrandoTotal: 1 },
        }),
      });
      fixture.detectChanges();
      expect(el().textContent).toContain('falha ao remover as sobras: aparelho ocupado');
      expect(el().querySelector('[data-testid="conferencia-correcao"]')!.textContent!.trim()).toBe('Regravados: 2 · removidos: 0 · revogados: 0');
    });
  });
});
