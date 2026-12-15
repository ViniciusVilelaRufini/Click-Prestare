import { TestBed } from '@angular/core/testing';
import { ToastService } from '../shared/toast.service';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { InterfoneApi } from './interfone.api';
import { InterfoneStore, mensagemDoAbrir } from './interfone.store';
import { SipVoz } from './sip-voz';
import { ToqueInterfone } from './toque';
import {
  CHAMADA_FACIAL,
  CHAMADA_MORADOR,
  CHAMADA_PORTARIA,
  DADOS_ENTRADA,
  HOJE,
  InterfoneApiStub,
  RealtimeStub,
  SipVozFalso,
  ToqueFalso,
} from './interfone.testing';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });
const SINDICO = jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' });

const tique = () => new Promise((r) => setTimeout(r, 0));

describe('InterfoneStore', () => {
  let store: InterfoneStore;
  let api: InterfoneApiStub;
  let rt: RealtimeStub;
  let sip: SipVozFalso;
  let toque: ToqueFalso;

  function montar(token = PORTEIRO, turno: string | null = 'Manhã') {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { token, porteiroInfo: signal({ nome: 'João', turno, id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
      ],
    });
    store = TestBed.inject(InterfoneStore);
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    toque = TestBed.inject(ToqueInterfone) as unknown as ToqueFalso;
  }

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  describe('ligar o painel', () => {
    it('porteiro com o módulo ativo: carrega as chamadas de hoje e ouve os eventos', () => {
      montar();
      store.iniciar();
      expect(api.hoje).toHaveBeenCalled();
      expect(store.ativo()).toBe(true);
      expect(store.hoje()).toEqual(HOJE);
      expect(rt.total('interfone:chamada')).toBe(1);
      expect(rt.total('interfone:fim')).toBe(1);
    });

    it.each([403, 404])('hoje %s = módulo desligado: painel some e nada é ouvido', (status) => {
      montar();
      api.hoje.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
      store.iniciar();
      expect(store.ativo()).toBe(false);
      expect(rt.on).not.toHaveBeenCalled();
    });

    it('síndico não é a portaria: nem consulta', () => {
      montar(SINDICO, 'Síndico');
      store.iniciar();
      expect(api.hoje).not.toHaveBeenCalled();
      expect(store.ativo()).toBe(false);
    });

    it('porteiro com "Síndico" escrito no turno continua sendo a portaria (vale o token)', () => {
      montar(PORTEIRO, 'Síndico');
      store.iniciar();
      expect(store.ativo()).toBe(true);
    });

    it('iniciar duas vezes não duplica ouvintes', () => {
      montar();
      store.iniciar();
      store.iniciar();
      expect(rt.total('interfone:chamada')).toBe(1);
      expect(api.hoje).toHaveBeenCalledTimes(1);
    });

    it('parar tira os ouvintes', () => {
      montar();
      store.iniciar();
      store.parar();
      expect(rt.total('interfone:chamada')).toBe(0);
      expect(store.ativo()).toBe(false);
    });
  });

  describe('toque', () => {
    beforeEach(() => {
      montar();
      store.iniciar();
    });

    it('interfone:chamada entra em tocando e toca o som', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      expect(store.tocando()).toHaveLength(1);
      expect(store.tocando()[0]).toMatchObject({ id: 41, unidade: 'Bloco A · Apto 106', motivo: 'nao_atendeu' });
      expect(toque.tocando).toBe(true);
    });

    it('interfone:fim do mesmo id tira da lista e o som para', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      rt.emitir('interfone:fim', { id: 41 });
      expect(store.tocando()).toEqual([]);
      expect(toque.tocando).toBe(false);
    });

    it('evento repetido não duplica; fim de outro id não mexe', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, motivo: 'recusou' });
      rt.emitir('interfone:fim', { id: 99 });
      expect(store.tocando()).toHaveLength(1);
      expect(store.tocando()[0].motivo).toBe('recusou');
    });

    it('evento malformado é ignorado', () => {
      rt.emitir('interfone:chamada', { tipo: 'facial_unidade' });
      rt.emitir('interfone:chamada', null);
      expect(store.tocando()).toEqual([]);
    });

    it('facial_portaria (visitante discou a portaria) toca no console do porteiro', () => {
      rt.emitir('interfone:chamada', CHAMADA_PORTARIA);
      expect(store.tocando()).toHaveLength(1);
      expect(store.tocando()[0]).toMatchObject({ id: 43, tipo: 'facial_portaria', foto_url: 'https://s3/foto-portaria.jpg' });
      expect(toque.tocando).toBe(true);
    });

    it('tipo desconhecido é ignorado (não vira chamada de facial)', () => {
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, tipo: 'outro' });
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, tipo: undefined });
      expect(store.tocando()).toEqual([]);
    });
  });

  describe('alerta:novo (R-emerg: emergência da IA toca no console da portaria)', () => {
    const URGENTE = { id: 9, descricao: 'Emergência no Bloco A', urgente: true, tocar: true, id_chamada: 41 };

    beforeEach(() => {
      montar();
      store.iniciar();
    });

    it('urgente: toca o som e mostra o alerta persistente até o porteiro fechar', () => {
      rt.emitir('alerta:novo', URGENTE);
      expect(store.alertasUrgentes()).toEqual([{ id: 9, descricao: 'Emergência no Bloco A', id_chamada: 41 }]);
      expect(toque.tocando).toBe(true);
      store.fecharAlertaUrgente(9);
      expect(store.alertasUrgentes()).toEqual([]);
      expect(toque.tocando).toBe(false);
    });

    it('o mesmo alerta repetido não duplica', () => {
      rt.emitir('alerta:novo', URGENTE);
      rt.emitir('alerta:novo', URGENTE);
      expect(store.alertasUrgentes()).toHaveLength(1);
    });

    it('sem urgente/tocar: só toast, sem som e sem alerta persistente', () => {
      const toast = TestBed.inject(ToastService);
      const mostrar = jest.spyOn(toast, 'show');
      rt.emitir('alerta:novo', { id: 10, descricao: 'Porta aberta' });
      expect(store.alertasUrgentes()).toEqual([]);
      expect(toque.tocando).toBe(false);
      expect(mostrar).toHaveBeenCalledWith('Porta aberta', 'warning', expect.any(Number));
    });

    it('fim de chamada não cala o alerta urgente que continua aberto', () => {
      rt.emitir('alerta:novo', URGENTE);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      rt.emitir('interfone:fim', { id: 41 });
      expect(toque.tocando).toBe(true);
    });
  });

  describe('reconciliação (fim perdido)', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      montar();
      store.iniciar();
    });
    afterEach(() => {
      store.parar();
      jest.useRealTimers();
    });

    /** As chamadas tocam há mais de 5 s (abaixo disso a lista do dia não derruba). */
    const passar5s = () => jest.advanceTimersByTime(5_000);

    it('socket reconectado recarrega o dia e tira o que já não toca na portaria', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      rt.emitir('interfone:chamada', CHAMADA_MORADOR);
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 43 });
      passar5s();
      api.hoje.mockClear();
      api.hoje.mockReturnValueOnce(
        of([
          { ...HOJE[0], id: 41, estado: 'atendida' },
          { ...HOJE[0], id: 42, tipo: 'unidade_portaria', estado: 'chamando' },
          { ...HOJE[0], id: 43, estado: 'portaria' },
        ]) as never,
      );
      rt.emitir('connect', undefined);
      expect(api.hoje).toHaveBeenCalledTimes(1);
      expect(store.tocando().map((c) => c.id)).toEqual([42, 43]);
    });

    it('chamada de facial em "chamando" (de volta no apartamento) sai; encerrada também', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      rt.emitir('interfone:chamada', CHAMADA_MORADOR);
      passar5s();
      api.hoje.mockReturnValueOnce(
        of([
          { ...HOJE[0], id: 41, estado: 'chamando' },
          { ...HOJE[0], id: 42, tipo: 'unidade_portaria', estado: 'encerrada' },
        ]) as never,
      );
      store.recarregarHoje();
      expect(store.tocando()).toEqual([]);
    });

    it('chamada fora da lista do dia ou sem estado continua (o teto local cuida)', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      passar5s();
      api.hoje.mockReturnValueOnce(of([]) as never);
      store.recarregarHoje();
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
    });

    it('GET disparado antes do interfone:chamada não derruba a chamada recém-transferida', () => {
      const resposta = new Subject<unknown>();
      api.hoje.mockReturnValueOnce(resposta as never);
      store.recarregarHoje(); // sai antes da transferência
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      passar5s();
      resposta.next([{ ...HOJE[0], id: 41, estado: 'chamando' }]); // foto velha: ainda no apartamento
      resposta.complete();
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
    });

    it('evento repetido depois do disparo também protege a chamada', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      passar5s();
      const resposta = new Subject<unknown>();
      api.hoje.mockReturnValueOnce(resposta as never);
      store.recarregarHoje();
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, motivo: 'recusou' }); // a API reemitiu: toca de novo agora
      passar5s();
      resposta.next([{ ...HOJE[0], id: 41, estado: 'atendida' }]);
      resposta.complete();
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
    });

    it('chamada com menos de 5 s desde o evento nunca é derrubada pela lista', () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      jest.advanceTimersByTime(4_000);
      api.hoje.mockReturnValueOnce(of([{ ...HOJE[0], id: 41, estado: 'atendida' }]) as never);
      store.recarregarHoje();
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
      jest.advanceTimersByTime(1_000);
      api.hoje.mockReturnValueOnce(of([{ ...HOJE[0], id: 41, estado: 'atendida' }]) as never);
      store.recarregarHoje();
      expect(store.tocando()).toEqual([]);
    });
  });

  it('teto local: chamada tocando some depois de 130 s sem fim', () => {
    jest.useFakeTimers();
    try {
      montar();
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      jest.advanceTimersByTime(60_000);
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, motivo: 'recusou' }); // repetido não estende o teto
      jest.advanceTimersByTime(69_000);
      expect(store.tocando()).toHaveLength(1);
      jest.advanceTimersByTime(1_000);
      expect(store.tocando()).toEqual([]);
      expect(toque.tocando).toBe(false);
    } finally {
      store.parar();
      jest.useRealTimers();
    }
  });

  describe('motivos 409 em pt-BR', () => {
    beforeEach(() => {
      montar();
      store.iniciar();
    });

    it.each([
      ['em_andamento', 'Já existe uma ligação em andamento.'],
      ['indisponivel', 'Interfone indisponível no momento.'],
      ['sem_app', 'Ninguém dessa unidade recebe chamadas pelo app.'],
    ])('ligar com 409 %s', async (motivo, texto) => {
      api.ligar.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { motivo, message: 'Conflict' } })),
      );
      await store.ligar(10, 'Bloco A · Apto 101');
      expect(store.erro()).toBe(texto);
      expect(sip.entrar).not.toHaveBeenCalled();
    });

    it('atender com 409 indisponivel mostra o texto e tira da lista', async () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      api.atender.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'indisponivel' } })),
      );
      await store.atender(41);
      expect(store.aviso()).toBe('Interfone indisponível no momento.');
      expect(store.tocando()).toEqual([]);
    });

    // Portaria autônoma: a central e o porteiro do prédio disputam a mesma chamada.
    it('atender com 409 atendida_por_outro (a central levou) avisa em pt-BR e tira da lista', async () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      api.atender.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'atendida_por_outro', message: 'Conflict' } })),
      );
      await store.atender(41);
      expect(store.aviso()).toBe('Outra pessoa já atendeu esta chamada.');
      expect(store.tocando()).toEqual([]);
      expect(sip.entrar).not.toHaveBeenCalled();
    });
  });

  describe('som bloqueado pelo navegador', () => {
    it('o store prepara o desbloqueio, expõe o bloqueio e ativa o som', () => {
      montar();
      store.iniciar();
      expect(toque.preparar).toHaveBeenCalled();
      toque.bloqueado.set(true);
      expect(store.somBloqueado()).toBe(true);
      store.ativarSom();
      expect(toque.desbloquear).toHaveBeenCalled();
    });
  });

  describe('atender', () => {
    beforeEach(() => {
      montar();
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    });

    it('chama a API, entra na chamada por SIP e move para emChamada', async () => {
      await store.atender(41);
      expect(api.atender).toHaveBeenCalledWith(41);
      expect(sip.entrar).toHaveBeenCalledWith(DADOS_ENTRADA, null, null, { videoSendrecv: false });
      expect(store.emChamada()).toMatchObject({ id: 41, tipo: 'facial_unidade' });
      expect(store.tocando()).toEqual([]);
      expect(toque.tocando).toBe(false);
      expect(store.estado()).toBe('conectando');
      sip.ultima!.atender();
      expect(store.estado()).toBe('em_chamada');
    });

    it('usa o vídeo e o áudio registrados pelo painel', async () => {
      const video = document.createElement('video');
      const audio = document.createElement('audio');
      store.registrarMidia(video, audio);
      await store.atender(41);
      expect(sip.entrar).toHaveBeenCalledWith(DADOS_ENTRADA, video, audio, { videoSendrecv: false });
    });

    it('409 ja_atendida: some da lista e avisa', async () => {
      api.atender.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'ja_atendida' } })),
      );
      await store.atender(41);
      expect(sip.entrar).not.toHaveBeenCalled();
      expect(store.emChamada()).toBeNull();
      expect(store.tocando()).toEqual([]);
      expect(store.aviso()).toBe('Chamada já atendida.');
    });

    it('interfone:fim durante a própria chamada não derruba a conversa (o fim vem pelo SIP)', async () => {
      await store.atender(41);
      sip.ultima!.atender();
      rt.emitir('interfone:fim', { id: 41 });
      expect(store.emChamada()?.id).toBe(41);
      expect(sip.ultima!.encerrar).not.toHaveBeenCalled();
    });

    it('fim da sessão limpa a chamada e recarrega o dia', async () => {
      await store.atender(41);
      sip.ultima!.atender();
      api.hoje.mockClear();
      sip.ultima!.acabar({ atendida: true });
      expect(store.emChamada()).toBeNull();
      expect(store.estado()).toBeNull();
      expect(api.hoje).toHaveBeenCalled();
    });

    it('microfone negado: avisa e marca o bloqueio', async () => {
      await store.atender(41);
      sip.ultima!.acabar({ atendida: false, causa: 'User Denied Media Access' });
      expect(store.microfoneNegado()).toBe(true);
      expect(store.semChamadas()).toContain('microfone');
      expect(store.emChamada()).toBeNull();
    });

    it('falha ao entrar (central fora): volta a tocar se a chamada não acabou', async () => {
      sip.entrar.mockRejectedValueOnce(new Error('sem_conexao_central'));
      await store.atender(41);
      expect(store.emChamada()).toBeNull();
      expect(store.erro()).toBe('Não foi possível conectar à central de voz.');
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
    });

    it('falha ao entrar depois de a chamada acabar: não volta a tocar', async () => {
      let rejeitar!: (e: Error) => void;
      sip.entrar.mockReturnValueOnce(new Promise((_, rej) => (rejeitar = rej)) as never);
      const p = store.atender(41);
      await tique();
      rt.emitir('interfone:fim', { id: 41 });
      rejeitar(new Error('sem_conexao_central'));
      await p;
      expect(store.tocando()).toEqual([]);
    });

    it('não atende outra com uma chamada em andamento', async () => {
      rt.emitir('interfone:chamada', CHAMADA_MORADOR);
      await store.atender(41);
      await store.atender(42);
      expect(api.atender).toHaveBeenCalledTimes(1);
      expect(store.tocando().map((c) => c.id)).toEqual([42]);
      expect(toque.tocando).toBe(false); // em conversa não toca por cima
    });

    it('encerrar desliga a sessão e avisa a API', async () => {
      await store.atender(41);
      const sessao = sip.ultima!;
      store.encerrar();
      expect(sessao.encerrar).toHaveBeenCalled();
      expect(api.encerrar).toHaveBeenCalledWith(41);
      expect(store.emChamada()).toBeNull();
    });

    // 14/12 (dono): F5 no meio da ligação deixava o facial preso na chamada; só desligava no próprio facial.
    it('F5/fechar a aba no meio da ligação desliga a sessão e encerra a chamada na API', async () => {
      await store.atender(41);
      const sessao = sip.ultima!;
      window.dispatchEvent(new Event('pagehide'));
      expect(sessao.encerrar).toHaveBeenCalled();
      expect(api.encerrarAoSair).toHaveBeenCalledWith(41);
    });

    it('sair da página sem ligação em andamento não encerra nada', () => {
      window.dispatchEvent(new Event('pagehide'));
      expect(api.encerrarAoSair).not.toHaveBeenCalled();
    });

    it('depois de parar o painel, sair da página não chama a API', async () => {
      await store.atender(41);
      store.parar();
      window.dispatchEvent(new Event('pagehide'));
      expect(api.encerrarAoSair).not.toHaveBeenCalled();
    });

    it('mudo liga e desliga o microfone da sessão', async () => {
      await store.atender(41);
      store.alternarMudo();
      expect(sip.ultima!.mudo).toHaveBeenLastCalledWith(true);
      expect(store.mudo()).toBe(true);
      store.alternarMudo();
      expect(sip.ultima!.mudo).toHaveBeenLastCalledWith(false);
    });
  });

  describe('abrir', () => {
    beforeEach(() => {
      montar();
      store.iniciar();
    });

    it('chamada de facial atendida abre o portão', async () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      sip.ultima!.atender();
      expect(store.podeAbrir()).toBe(true);
      store.abrir();
      await tique();
      expect(api.abrir).toHaveBeenCalledWith(41);
      expect(store.aviso()).toBe('Portão aberto.');
    });

    it.each([
      ['chamada_nao_encontrada', 'A chamada já terminou.'],
      ['chamada_nao_atendida', 'A chamada não está mais em conversa.'],
      ['atendida_por_outro', 'Outra pessoa atendeu esta chamada.'],
      ['sem_portao', 'Esta chamada não tem portão para abrir.'],
      ['indisponivel', 'Abertura do portão indisponível agora.'],
      ['falha_ao_abrir', 'Não foi possível abrir o portão.'],
      ['chamada_expirada', 'A chamada já terminou.'],
      ['aguarde', 'Aguarde alguns segundos para abrir de novo.'],
      ['codigo_novo_da_api', 'Não foi possível abrir o portão.'],
    ])('recusa %s da API vira texto em pt-BR (nunca o código cru)', async (motivo, texto) => {
      api.abrir.mockReturnValueOnce(of({ ok: false, motivo }) as never);
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      sip.ultima!.atender();
      store.abrir();
      await tique();
      expect(store.aviso()).toBe(texto);
    });

    it('erro HTTP do abrir: 403 do módulo desligado vira texto; sem corpo, a mensagem genérica', async () => {
      api.abrir.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 403, error: { motivo: 'modulo_desligado', message: 'x' } })) as never,
      );
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      sip.ultima!.atender();
      store.abrir();
      await tique();
      expect(store.aviso()).toBe('O interfone não está ligado neste condomínio.');
      api.abrir.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })) as never);
      store.abrir();
      await tique();
      expect(store.aviso()).toBe('Não foi possível abrir o portão.');
    });

    it('chamada facial_portaria atendida também abre o portão', async () => {
      rt.emitir('interfone:chamada', CHAMADA_PORTARIA);
      await store.atender(43);
      expect(api.atender).toHaveBeenCalledWith(43);
      sip.ultima!.atender();
      expect(store.podeAbrir()).toBe(true);
      store.abrir();
      await tique();
      expect(api.abrir).toHaveBeenCalledWith(43);
      expect(store.aviso()).toBe('Portão aberto.');
    });

    it('antes de a conversa começar não abre', async () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      expect(store.podeAbrir()).toBe(false);
      store.abrir();
      expect(api.abrir).not.toHaveBeenCalled();
    });

    it('chamada do morador (sem facial) não abre', async () => {
      rt.emitir('interfone:chamada', CHAMADA_MORADOR);
      await store.atender(42);
      sip.ultima!.atender();
      expect(store.podeAbrir()).toBe(false);
      store.abrir();
      expect(api.abrir).not.toHaveBeenCalled();
    });
  });

  describe('ligar para a unidade', () => {
    beforeEach(() => {
      montar();
      store.iniciar();
    });

    it('pede a entrada à API e disca', async () => {
      await store.ligar(10, 'Bloco A · Apto 101');
      expect(api.ligar).toHaveBeenCalledWith(10);
      expect(sip.entrar).toHaveBeenCalledWith({ ...DADOS_ENTRADA, id: 60 }, null, null, { videoSendrecv: false });
      expect(store.emChamada()).toMatchObject({ id: 60, tipo: 'portaria_unidade', unidade: 'Bloco A · Apto 101' });
      expect(store.estado()).toBe('conectando');
    });

    it('acabou sem ninguém atender: "Ninguém atendeu"', async () => {
      await store.ligar(10, 'Bloco A · Apto 101');
      sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
      expect(store.emChamada()).toBeNull();
      expect(store.aviso()).toBe('Ninguém atendeu.');
    });

    it('erro da API vira mensagem e não disca', async () => {
      api.ligar.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'Unidade sem ramal.' } })),
      );
      await store.ligar(10, 'Bloco A · Apto 101');
      expect(sip.entrar).not.toHaveBeenCalled();
      expect(store.erro()).toBe('Unidade sem ramal.');
    });
  });

  describe('ligar para o facial (portaria_facial)', () => {
    beforeEach(() => {
      montar();
      store.iniciar();
    });

    it('pede a entrada à API e disca; o painel mostra o facial como saindo, com portão', async () => {
      await store.ligarFacial(12, 'Facial principal');
      expect(api.ligarFacial).toHaveBeenCalledWith(12);
      expect(sip.entrar).toHaveBeenCalledWith({ ...DADOS_ENTRADA, id: 82 }, null, null, { videoSendrecv: false });
      expect(store.emChamada()).toMatchObject({
        id: 82,
        tipo: 'portaria_facial',
        unidade: 'Facial principal',
        portao: 'Facial principal',
        saindo: true,
      });
      expect(store.estado()).toBe('conectando');
      expect(store.cadastro()).toBeNull();
    });

    it('o facial atende: Abrir portão abre sem motivo, como nas outras chamadas do porteiro', async () => {
      await store.ligarFacial(12, 'Facial principal');
      expect(store.podeAbrir()).toBe(false);
      sip.ultima!.atender();
      expect(store.podeAbrir()).toBe(true);
      store.abrir();
      await tique();
      expect(api.abrir).toHaveBeenCalledWith(82);
      expect(store.aviso()).toBe('Portão aberto.');
    });

    it('o facial não atendeu: "Ninguém atendeu."', async () => {
      await store.ligarFacial(12, 'Facial principal');
      sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
      expect(store.emChamada()).toBeNull();
      expect(store.aviso()).toBe('Ninguém atendeu.');
    });

    it.each([
      ['facial_offline', 'O facial não está conectado à central agora.'],
      ['facial_sem_interfone', 'Este facial não está configurado no interfone.'],
      ['em_andamento', 'Já existe uma ligação em andamento.'],
    ])('409 %s vira texto e não disca', async (motivo, texto) => {
      api.ligarFacial.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { motivo, message: 'x' } })) as never);
      await store.ligarFacial(12, 'Facial principal');
      expect(sip.entrar).not.toHaveBeenCalled();
      expect(store.erro()).toBe(texto);
      expect(store.discando()).toBe(false);
    });

    it('o SIP falhou: a API encerra a ligação (o facial para de tocar)', async () => {
      sip.entrar.mockRejectedValueOnce(new Error('ws'));
      await store.ligarFacial(12, 'Facial principal');
      expect(api.encerrar).toHaveBeenCalledWith(82);
      expect(store.emChamada()).toBeNull();
    });

    it('com outra chamada em andamento não liga', async () => {
      await store.ligar(10, 'Bloco A · Apto 101');
      await store.ligarFacial(12, 'Facial principal');
      expect(api.ligarFacial).not.toHaveBeenCalled();
    });

    describe('"Iniciar cadastro" (pedido do dono, 01/12)', () => {
      it('só com o facial atendido e sem cadastro aberto; abre o cadastro da ligação', async () => {
        await store.ligarFacial(12, 'Facial principal');
        expect(store.podeIniciarCadastro()).toBe(false);
        sip.ultima!.atender();
        expect(store.podeIniciarCadastro()).toBe(true);
        expect(store.cadastro()).toBeNull();
        store.iniciarCadastro();
        expect(store.cadastro()).toMatchObject({ chamada: { id: 82, tipo: 'portaria_facial' }, escuta: null, sugestao: {}, fim: null, concluido: false });
        expect(store.podeIniciarCadastro()).toBe(false);
        // Fechar: o botão volta.
        store.fecharCadastro();
        expect(store.cadastro()).toBeNull();
        expect(store.podeIniciarCadastro()).toBe(true);
      });

      it('a escuta que começou antes do botão (mesmo há mais de 10 s) aparece ao abrir: "IA ouvindo" e o nome/CPF ouvidos', async () => {
        const agora = jest.spyOn(Date, 'now');
        try {
          await store.ligarFacial(12, 'Facial principal');
          sip.ultima!.atender();
          agora.mockReturnValue(1_000_000);
          rt.emitir('interfone:escuta', { id: 82, estado: 'ouvindo' });
          rt.emitir('interfone:sugestao', { id: 82, nome: 'Érica', cpf: '52998224725' });
          agora.mockReturnValue(1_060_000);
          // Evento de outra chamada no meio não apaga o da ligação em andamento.
          rt.emitir('interfone:escuta', { id: 99, estado: 'ouvindo' });
          store.iniciarCadastro();
          expect(store.cadastro()).toMatchObject({ escuta: 'ouvindo', sugestao: { nome: 'Érica', cpf: '52998224725' } });
        } finally {
          agora.mockRestore();
        }
      });

      it('não abre em chamada que não é a ligação para o facial', async () => {
        await store.ligar(10, 'Bloco A · Apto 101');
        sip.ultima!.atender();
        expect(store.podeIniciarCadastro()).toBe(false);
        store.iniciarCadastro();
        expect(store.cadastro()).toBeNull();
      });

      it('Cadastrar e abrir portão manda o corpo para a API na ligação', async () => {
        await store.ligarFacial(12, 'Facial principal');
        sip.ultima!.atender();
        store.iniciarCadastro();
        const corpo = {
          nome: 'Érica', cpf: null, tipo: 'visita' as const, id_apartamento: 10, consentimento_rosto: false, abrir: true,
          assistido: { nome: false, cpf: false }, foto_nova: false, confirmou_mesma_pessoa: false,
        };
        await store.cadastrar(corpo as never);
        expect(api.cadastrar).toHaveBeenCalledWith(82, corpo);
      });
    });

    it('interfone:chamada de portaria_facial (a ligação de outro console) não toca aqui', () => {
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 90, tipo: 'portaria_facial' });
      expect(store.tocando()).toEqual([]);
    });

    it('a lista do dia com portaria_facial tocando não põe no toque', () => {
      const agora = new Date().toISOString();
      api.hoje.mockReturnValueOnce(of([{ ...HOJE[0], id: 91, tipo: 'portaria_facial', estado: 'chamando', inicio: agora, resultado: null }]) as never);
      store.recarregarHoje();
      expect(store.tocando()).toEqual([]);
    });
  });

  describe('varredura 28/11: chamadas que não tocavam, travas e mensagens', () => {
    const AGORA = new Date('2026-11-28T15:00:00Z');
    const haS = (s: number) => new Date(AGORA.getTime() - s * 1000).toISOString();
    const naPortaria = (id: number, s = 20, extra: Record<string, unknown> = {}) => ({
      ...HOJE[0], id, inicio: haS(s), resultado: null, estado: 'portaria', foto_url: 'https://s3/f.jpg', ...extra,
    });

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(AGORA);
      montar();
    });
    afterEach(() => {
      store.parar();
      jest.useRealTimers();
    });

    it('recarregou a página com uma chamada na portaria: ela toca (a API não reenvia o evento)', () => {
      api.hoje.mockReturnValueOnce(of([
        naPortaria(70),
        naPortaria(71, 600), // velha demais: órfã
        naPortaria(72, 20, { tipo: 'portaria_unidade' }), // a própria portaria ligando
        naPortaria(73, 20, { estado: 'atendida' }),
        naPortaria(74, 20, { tipo: 'unidade_portaria', estado: 'chamando' }), // morador ligando para a portaria
      ]) as never);
      store.iniciar();
      expect(store.tocando().map((c) => c.id)).toEqual([70, 74]);
      expect(store.tocando()[0]).toMatchObject({ unidade: 'Bloco A · Apto 106', foto_url: 'https://s3/f.jpg' });
      expect(toque.tocando).toBe(true);
    });

    it('socket voltou: chamada transferida durante a queda passa a tocar', () => {
      store.iniciar();
      api.hoje.mockReturnValueOnce(of([naPortaria(80)]) as never);
      rt.emitir('connect', undefined);
      expect(store.tocando().map((c) => c.id)).toEqual([80]);
    });

    it('interfone:chamada atrasado depois do fim não toca uma chamada morta', () => {
      store.iniciar();
      rt.emitir('interfone:fim', { id: 41 });
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      expect(store.tocando()).toEqual([]);
    });

    it('respostas do dia fora de ordem: a mais velha não sobrescreve a nova', () => {
      store.iniciar();
      const velha = new Subject<unknown>();
      const nova = new Subject<unknown>();
      api.hoje.mockReturnValueOnce(velha as never).mockReturnValueOnce(nova as never);
      store.recarregarHoje();
      store.recarregarHoje();
      nova.next([{ ...HOJE[0], id: 2 }]);
      velha.next([{ ...HOJE[0], id: 1 }]);
      expect(store.hoje().map((c) => c.id)).toEqual([2]);
    });

    it('409 de reserva (outro console conectando): sai do toque e volta se a reserva vencer com a chamada ainda na portaria', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      api.atender.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'ja_atendida' } })));
      api.hoje.mockReturnValue(of([naPortaria(41)]) as never);
      await store.atender(41);
      expect(store.tocando()).toEqual([]);
      rt.emitir('connect', undefined); // recarga logo depois: a reserva ainda vale, não volta
      expect(store.tocando()).toEqual([]);
      jest.advanceTimersByTime(20_000); // reserva (15 s) venceu: confere de novo
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
    });

    it('ligar: o SIP falhou → a API encerra a chamada (o celular do morador para de tocar)', async () => {
      store.iniciar();
      sip.entrar.mockRejectedValueOnce(new Error('sem_conexao_central'));
      await store.ligar(10, 'Bloco A · Apto 101');
      expect(api.encerrar).toHaveBeenCalledWith(60);
      expect(store.erro()).toBe('Não foi possível conectar à central de voz.');
    });

    it('encerrou durante "Conectando…" e o SIP falhou depois: sem erro falso e sem voltar a tocar', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      let rejeitar!: (e: Error) => void;
      sip.entrar.mockReturnValueOnce(new Promise((_, rej) => (rejeitar = rej)) as never);
      const p = store.atender(41);
      await Promise.resolve();
      await Promise.resolve();
      store.encerrar();
      rejeitar(new Error('sem_conexao_central'));
      await p;
      expect(store.erro()).toBeNull();
      expect(store.tocando()).toEqual([]);
    });

    it('atender sem resposta da API em 10 s: libera o console e avisa', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      api.atender.mockReturnValueOnce(new Subject() as never);
      const p = store.atender(41);
      expect(store.atendendo()).toBe(41);
      jest.advanceTimersByTime(10_000);
      await p;
      expect(store.atendendo()).toBeNull();
      expect(store.erro()).toBe('A central não respondeu. Tente de novo.');
      expect(store.tocando().map((c) => c.id)).toEqual([41]);
    });

    it('queda de rede no meio da conversa avisa; ligação de saída com falha de rede não vira "Ninguém atendeu."', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      sip.ultima!.atender();
      sip.ultima!.acabar({ atendida: true, causa: 'RTP Timeout' });
      expect(store.aviso()).toBe('A ligação caiu.');

      await store.ligar(10, 'Bloco A · Apto 101');
      sip.ultima!.acabar({ atendida: false, causa: 'Connection Error' });
      expect(store.aviso()).toBe('Falha na central de voz. Tente de novo.');
    });

    it('microfone negado: um aviso só (o alerta fixo), sem repetir no erro', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      sip.ultima!.acabar({ atendida: false, causa: 'User Denied Media Access' });
      expect(store.semChamadas()).toContain('microfone');
      expect(store.erro()).toBeNull();
    });

    it('revisão: quem desligou durante "Conectando…" não volta a tocar pela lista', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      api.hoje.mockReturnValue(of([naPortaria(41)]) as never);
      store.encerrar(); // a API responde e recarrega; o voz ainda não avisou o fim
      expect(api.hoje).toHaveBeenCalled();
      expect(store.tocando()).toEqual([]);
    });

    it('revisão: chamada que estourou o teto local não volta pela lista (só por um evento novo)', () => {
      store.iniciar();
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 90 });
      jest.advanceTimersByTime(130_000);
      expect(store.tocando()).toEqual([]);
      api.hoje.mockReturnValueOnce(of([naPortaria(90, 30)]) as never);
      store.recarregarHoje();
      expect(store.tocando()).toEqual([]);
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 90 });
      expect(store.tocando().map((c) => c.id)).toEqual([90]);
    });

    it('revisão: ligar sem resposta em 10 s avisa; se a API criar a chamada depois, ela é encerrada', async () => {
      store.iniciar();
      const resposta = new Subject<typeof DADOS_ENTRADA>();
      api.ligar.mockReturnValueOnce(resposta as never);
      const p = store.ligar(10, 'Bloco A · Apto 101');
      jest.advanceTimersByTime(10_000);
      await p;
      expect(store.erro()).toBe('A central não respondeu. Tente de novo.');
      expect(store.discando()).toBe(false);
      resposta.next({ ...DADOS_ENTRADA, id: 77 });
      expect(api.encerrar).toHaveBeenCalledWith(77);
      expect(sip.entrar).not.toHaveBeenCalled();
    });

    it('revisão: o último pedido do dia falhou, a resposta boa do anterior vale', () => {
      store.iniciar();
      const boa = new Subject<unknown>();
      const ruim = new Subject<unknown>();
      api.hoje.mockReturnValueOnce(boa as never).mockReturnValueOnce(ruim as never);
      store.recarregarHoje();
      store.recarregarHoje();
      ruim.error(new HttpErrorResponse({ status: 0 }));
      boa.next([naPortaria(95)]);
      expect(store.hoje().map((c) => c.id)).toEqual([95]);
      expect(store.tocando().map((c) => c.id)).toEqual([95]);
    });

    it('revisão: sair e entrar com o primeiro GET no ar não ativa duas vezes', () => {
      const primeiro = new Subject<unknown>();
      api.hoje.mockReturnValueOnce(primeiro as never);
      store.iniciar();
      store.parar();
      store.iniciar(); // segundo GET responde na hora
      primeiro.next([]);
      expect(rt.total('interfone:chamada')).toBe(1);
    });

    it('JsSIP não baixou (versão nova publicada): pede para recarregar a página', async () => {
      store.iniciar();
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      const e = new Error('versao_nova');
      e.name = 'VersaoNova';
      sip.entrar.mockRejectedValueOnce(e);
      await store.atender(41);
      expect(store.erro()).toContain('Recarregue a página');
    });
  });

  it('virada do dia em Brasília: recarrega a lista, zera a de ontem e tenta de novo se a API falhar', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-11-29T02:58:30Z')); // 23:58:30 em Brasília
      montar();
      store.iniciar();
      expect(store.diaHoje()).toBe('2026-11-28');
      expect(api.hoje).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(60_000); // 23:59:30: mesmo dia, nada
      expect(api.hoje).toHaveBeenCalledTimes(1);

      api.hoje.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));
      jest.advanceTimersByTime(60_000); // 00:00:30 do dia 29
      expect(store.diaHoje()).toBe('2026-11-29');
      expect(api.hoje).toHaveBeenCalledTimes(2);
      expect(store.hoje()).toEqual([]); // a de ontem não fica passando por hoje

      jest.advanceTimersByTime(60_000); // falhou: tenta no próximo minuto
      expect(api.hoje).toHaveBeenCalledTimes(3);
      expect(store.hoje()).toEqual(HOJE);

      jest.advanceTimersByTime(60_000); // carregou: para de pedir
      expect(api.hoje).toHaveBeenCalledTimes(3);
    } finally {
      store.parar();
      jest.useRealTimers();
    }
  });

  it('socket caído avisa que não vai receber chamadas (depois da carência de abertura)', () => {
    jest.useFakeTimers();
    try {
      montar();
      store.iniciar();
      expect(store.semChamadas()).toBeNull();
      rt.conectado.set(false);
      expect(store.semChamadas()).toBeNull(); // ainda conectando ao abrir a tela
      jest.advanceTimersByTime(5_000);
      expect(store.semChamadas()).toContain('central');
      rt.conectado.set(true);
      expect(store.semChamadas()).toBeNull();
    } finally {
      store.parar();
      jest.useRealTimers();
    }
  });
  describe('cadastro na ligação', () => {
    const CORPO = {
      nome: 'Érica Lima',
      cpf: null,
      tipo: 'visita' as const,
      id_apartamento: null,
      consentimento_rosto: false,
      abrir: false,
      assistido: { nome: false, cpf: false },
    };

    beforeEach(() => {
      montar();
      store.iniciar();
    });

    async function atenderFacial(chamada = CHAMADA_FACIAL) {
      rt.emitir('interfone:chamada', chamada);
      await store.atender(chamada.id);
      sip.ultima!.atender();
    }

    it('atender facial abre o cadastro; escuta e sugestão de outra chamada são ignoradas', async () => {
      expect(store.cadastro()).toBeNull();
      await atenderFacial();
      expect(store.cadastro()).toMatchObject({ chamada: { id: 41, tipo: 'facial_unidade' }, escuta: null, sugestao: {} });
      rt.emitir('interfone:sugestao', { id: 99, nome: 'X' });
      rt.emitir('interfone:escuta', { id: 99, estado: 'ouvindo' });
      expect(store.cadastro()!.sugestao).toEqual({});
      expect(store.cadastro()!.escuta).toBeNull();
      rt.emitir('interfone:escuta', { id: 41, estado: 'ouvindo' });
      expect(store.cadastro()!.escuta).toBe('ouvindo');
      rt.emitir('interfone:escuta', { id: 41, estado: 'qualquer' });
      expect(store.cadastro()!.escuta).toBe('ouvindo');
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
      rt.emitir('interfone:sugestao', { id: 41, cpf: '52998224725' });
      expect(store.cadastro()!.sugestao).toEqual({ nome: 'Érica', cpf: '52998224725' });
    });

    it('empresa e unidade do evento entram na sugestão do cadastro (e repetidas não trocam o estado)', async () => {
      await atenderFacial();
      rt.emitir('interfone:sugestao', { id: 41, empresa: 'iFood', unidade: { id_apartamento: 7, rotulo: 'Bloco A · 106' } });
      expect(store.cadastro()!.sugestao).toEqual({ empresa: 'iFood', unidade: { id_apartamento: 7, rotulo: 'Bloco A · 106' } });
      expect(store.sugestaoHospedada()).toBeNull(); // não é a ligação hospedada
      const antes = store.cadastro();
      rt.emitir('interfone:sugestao', { id: 41, empresa: 'iFood', unidade: { id_apartamento: 7, rotulo: 'Bloco A · 106' } });
      expect(store.cadastro()).toBe(antes);
      rt.emitir('interfone:sugestao', { id: 41, unidade: { id_apartamento: 0 } });
      expect(store.cadastro()).toBe(antes);
    });

    it('sugestão repetida (a mesma a cada janela) não troca o estado', async () => {
      await atenderFacial();
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
      const antes = store.cadastro();
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
      expect(store.cadastro()).toBe(antes);
    });

    it('chamada do morador (sem portão) não abre cadastro', async () => {
      rt.emitir('interfone:chamada', CHAMADA_MORADOR);
      await store.atender(42);
      expect(store.cadastro()).toBeNull();
    });

    it('chamada termina com o formulário intocado: o cadastro fecha na hora', async () => {
      await atenderFacial();
      sip.ultima!.acabar({ atendida: true });
      expect(store.emChamada()).toBeNull();
      expect(store.cadastro()).toBeNull();
    });

    it('chamada termina com sugestão da IA ou foto tirada: o cadastro continua', async () => {
      await atenderFacial();
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
      sip.ultima!.acabar({ atendida: true });
      expect(store.cadastro()?.chamada.id).toBe(41);
      store.fecharCadastro();

      await atenderFacial({ ...CHAMADA_FACIAL, id: 44 });
      api.foto.mockReturnValueOnce(of({ ok: true, foto_url: 'https://s3/nova.jpg' }) as never);
      await store.tirarFoto();
      sip.ultima!.acabar({ atendida: true });
      expect(store.cadastro()?.chamada.id).toBe(44);
    });

    it('chamada termina: com nome/CPF digitado o cadastro continua aberto até fecharCadastro()', async () => {
      await atenderFacial();
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true });
      expect(store.emChamada()).toBeNull();
      expect(store.cadastro()?.chamada.id).toBe(41);
      expect(store.cadastro()?.fim).toEqual(expect.any(Number));
      store.fecharCadastro();
      expect(store.cadastro()).toBeNull();
    });

    it('chamada nova tocando com o cadastro de uma que acabou: sem digitação ele sai; com digitação, fica', async () => {
      await atenderFacial();
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' }); // só sugestão: não é digitação do porteiro
      sip.ultima!.acabar({ atendida: true });
      expect(store.cadastro()?.chamada.id).toBe(41);
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 44 });
      expect(store.cadastro()).toBeNull();

      await atenderFacial({ ...CHAMADA_FACIAL, id: 44 });
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true });
      rt.emitir('interfone:chamada', { ...CHAMADA_FACIAL, id: 45 });
      expect(store.cadastro()?.chamada.id).toBe(44);
    });

    it('5 min depois do fim o cadastro fecha e avisa que o prazo terminou', async () => {
      await atenderFacial();
      store.marcarCadastroMexido();
      jest.useFakeTimers();
      try {
        store.encerrar();
        jest.advanceTimersByTime(5 * 60_000 - 1);
        expect(store.cadastro()).not.toBeNull();
        jest.advanceTimersByTime(1);
        expect(store.cadastro()).toBeNull();
        expect(store.aviso()).toBe('O prazo para cadastrar esta visita terminou.');
      } finally {
        store.parar();
        jest.useRealTimers();
      }
    });

    const msg = () => store.cadastro()?.mensagem ?? null;

    it('cadastrar ok: o resultado (com o PIN) fica dentro do formulário, não no aviso do painel, e fecha sozinho', async () => {
      await atenderFacial();
      jest.useFakeTimers();
      try {
        api.cadastrar.mockReturnValueOnce(of({ ok: true, id_visita: 7, pin: '123456', aberto: null }) as never);
        const r = await store.cadastrar(CORPO);
        expect(api.cadastrar).toHaveBeenCalledWith(41, CORPO);
        expect(r).toEqual({ ok: true, id_visita: 7, pin: '123456', aberto: null });
        expect(msg()).toEqual({ tipo: 'ok', texto: 'Visitante cadastrado. PIN: 123456' });
        expect(store.cadastro()?.concluido).toBe(true);
        expect(store.aviso()).toBeNull();
        expect(store.erro()).toBeNull();
        expect(store.cadastrando()).toBe(false);
        // Concluído: não cadastra de novo e a escuta não mexe mais.
        expect(await store.cadastrar(CORPO)).toBeNull();
        expect(api.cadastrar).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(15_000);
        expect(store.cadastro()).toBeNull();
      } finally {
        store.parar();
        jest.useRealTimers();
      }
    });

    it('cadastrar e abrir ok: "Visitante cadastrado e portão aberto."; Fechar do concluído não chama pararEscuta', async () => {
      await atenderFacial();
      api.cadastrar.mockReturnValueOnce(of({ ok: true, id_visita: 8, pin: null, aberto: true }) as never);
      await store.cadastrar({ ...CORPO, abrir: true });
      expect(msg()).toEqual({ tipo: 'ok', texto: 'Visitante cadastrado e portão aberto.' });
      store.fecharCadastro();
      expect(api.pararEscuta).not.toHaveBeenCalled();
      expect(store.cadastro()).toBeNull();
    });

    it('cadastrado mas o portão não abriu: avisa o motivo do portão', async () => {
      await atenderFacial();
      api.cadastrar.mockReturnValueOnce(of({ ok: true, id_visita: 8, pin: null, aberto: false, motivo_abrir: 'falha_ao_abrir' }) as never);
      await store.cadastrar({ ...CORPO, abrir: true });
      expect(msg()?.texto).toBe('Visitante cadastrado, mas o portão não abriu: Não foi possível abrir o portão.');
    });

    // Grave 14/12: o relé pode ter disparado sem confirmação — não dizer "o portão não abriu".
    it('cadastrado e abertura não confirmada: pede para conferir o portão', async () => {
      await atenderFacial();
      api.cadastrar.mockReturnValueOnce(of({ ok: true, id_visita: 8, pin: null, aberto: false, motivo_abrir: 'abertura_nao_confirmada' }) as never);
      await store.cadastrar({ ...CORPO, abrir: true });
      expect(msg()?.texto).toBe('Visitante cadastrado. A central não confirmou a abertura. Confira o portão.');
    });

    it('mensagemDoAbrir: abertura_nao_confirmada usa o texto de abertura não confirmada', () => {
      expect(mensagemDoAbrir('abertura_nao_confirmada')).toBe('A central não confirmou a abertura. Confira o portão.');
    });

    it('produção 01/12 (chamada 185): cpf_de_outra_pessoa → erro com a dica mascarada do nome (nunca o CPF) e o formulário fica aberto', async () => {
      await atenderFacial();
      api.cadastrar.mockReturnValueOnce(of({ ok: false, motivo: 'cpf_de_outra_pessoa', dica_nome: 'V******* V. R.' }) as never);
      const r = await store.cadastrar(CORPO);
      expect(r).toEqual({ ok: false, motivo: 'cpf_de_outra_pessoa', dica_nome: 'V******* V. R.' });
      expect(msg()).toEqual({
        tipo: 'erro',
        texto: 'Este CPF já está no cadastro de outra pessoa (V******* V. R.). Confira o CPF e o nome. Se for mesmo essa pessoa, confirme abaixo.',
      });
      expect(store.cadastro()?.concluido).toBe(false);
    });

    it('pessoa_bloqueada → erro "Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico." no formulário, que fica aberto', async () => {
      await atenderFacial();
      // Aviso do painel de antes (abriu o portão): o erro do cadastro aparece do mesmo jeito, no formulário.
      store.abrir();
      await tique();
      expect(store.aviso()).toBe('Portão aberto.');
      api.cadastrar.mockReturnValueOnce(of({ ok: false, motivo: 'pessoa_bloqueada' }) as never);
      const r = await store.cadastrar(CORPO);
      expect(r).toEqual({ ok: false, motivo: 'pessoa_bloqueada' });
      expect(msg()).toEqual({ tipo: 'erro', texto: 'Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico.' });
      expect(store.erro()).toBeNull();
      expect(store.cadastro()?.concluido).toBe(false);
      // Novo envio limpa o erro anterior antes da resposta.
      const resp = new Subject<never>();
      api.cadastrar.mockReturnValueOnce(resp as never);
      const p = store.cadastrar(CORPO);
      expect(msg()).toBeNull();
      resp.error(new HttpErrorResponse({ status: 500 }));
      await p;
    });

    it.each([
      [409, { motivo: 'cadastro_em_andamento', message: 'x' }, 'O cadastro desta chamada já está em andamento.'],
      [400, { motivo: 'cpf_invalido', message: 'CPF inválido.' }, 'CPF inválido. Confira os 11 números.'],
      [400, { motivo: 'nome_obrigatorio', message: 'x' }, 'Informe o nome do visitante.'],
      [503, { message: 'bloqueio_indisponivel' }, 'Não foi possível conferir o bloqueio agora. Tente de novo em instantes.'],
      [500, null, 'Não foi possível cadastrar o visitante. Tente de novo.'],
    ])('erro HTTP %s vira texto (sem código cru) e o cadastro fica aberto', async (status, error, texto) => {
      await atenderFacial();
      api.cadastrar.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status, error })) as never);
      expect(await store.cadastrar(CORPO)).toBeNull();
      expect(msg()).toEqual({ tipo: 'erro', texto });
      expect(store.cadastro()).not.toBeNull();
      expect(store.cadastrando()).toBe(false);
    });

    it('clique duplo: o segundo cadastrar com o primeiro no ar não sai', async () => {
      await atenderFacial();
      const resp = new Subject<never>();
      api.cadastrar.mockReturnValueOnce(resp as never);
      const p = store.cadastrar(CORPO);
      expect(store.cadastrando()).toBe(true);
      expect(await store.cadastrar(CORPO)).toBeNull();
      expect(api.cadastrar).toHaveBeenCalledTimes(1);
      resp.error(new HttpErrorResponse({ status: 500 }));
      await p;
    });

    it('resposta atrasada da chamada A não solta o "cadastrando" de B nem mostra o erro de A em B', async () => {
      await atenderFacial();
      const respA = new Subject<never>();
      api.cadastrar.mockReturnValueOnce(respA as never);
      const pA = store.cadastrar(CORPO);
      store.encerrar();
      await atenderFacial({ ...CHAMADA_FACIAL, id: 44 });
      expect(store.cadastrando()).toBe(false);
      const respB = new Subject<never>();
      api.cadastrar.mockReturnValueOnce(respB as never);
      const pB = store.cadastrar(CORPO);
      expect(store.cadastrando()).toBe(true);
      respA.error(new HttpErrorResponse({ status: 409, error: { motivo: 'cadastro_em_andamento' } }));
      await pA;
      expect(store.cadastrando()).toBe(true);
      expect(msg()).toBeNull();
      respB.error(new HttpErrorResponse({ status: 500 }));
      await pB;
      expect(store.cadastrando()).toBe(false);
    });

    it('tirarFoto devolve a foto; recusa vira texto no formulário; resposta de outra chamada não escreve', async () => {
      await atenderFacial();
      api.foto.mockReturnValueOnce(of({ ok: true, foto_url: 'https://s3/nova.jpg' }) as never);
      expect(await store.tirarFoto()).toEqual({ ok: true, foto_url: 'https://s3/nova.jpg' });
      expect(api.foto).toHaveBeenCalledWith(41);
      api.foto.mockReturnValueOnce(of({ ok: false, motivo: 'sem_rosto' }) as never);
      await store.tirarFoto();
      expect(msg()).toEqual({ tipo: 'erro', texto: 'Nenhum rosto na foto. Peça para o visitante olhar para a câmera.' });
      expect(store.erro()).toBeNull();

      const resp = new Subject<never>();
      api.foto.mockReturnValueOnce(resp as never);
      const p = store.tirarFoto();
      expect(msg()).toBeNull(); // limpa o erro anterior
      store.encerrar();
      await atenderFacial({ ...CHAMADA_FACIAL, id: 44 });
      resp.error(new HttpErrorResponse({ status: 500 }));
      await p;
      expect(store.cadastro()?.chamada.id).toBe(44);
      expect(msg()).toBeNull();
      expect(store.fotografando()).toBe(false);
    });

    it('escuta e sugestão que chegam antes de o atender voltar não se perdem', async () => {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      rt.emitir('interfone:escuta', { id: 41, estado: 'indisponivel' });
      const p = store.atender(41);
      rt.emitir('interfone:escuta', { id: 41, estado: 'ouvindo' });
      rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
      rt.emitir('interfone:sugestao', { id: 41, cpf: '52998224725' });
      rt.emitir('interfone:sugestao', { id: 99, nome: 'Outro' });
      expect(store.cadastro()).toBeNull();
      await p;
      expect(store.cadastro()).toMatchObject({ escuta: 'ouvindo', sugestao: { nome: 'Érica', cpf: '52998224725' } });
    });

    it('evento guardado vale 10 s: mais velho que isso não entra no cadastro', async () => {
      const agora = jest.spyOn(Date, 'now');
      try {
        agora.mockReturnValue(1_000_000);
        rt.emitir('interfone:sugestao', { id: 41, nome: 'Érica' });
        rt.emitir('interfone:escuta', { id: 41, estado: 'ouvindo' });
        agora.mockReturnValue(1_000_000 + 10_001);
        await atenderFacial();
        expect(store.cadastro()).toMatchObject({ escuta: null, sugestao: {} });
      } finally {
        agora.mockRestore();
      }
    });

    it('fecharCadastro em conversa chama pararEscuta; depois do fim, não', async () => {
      await atenderFacial();
      store.fecharCadastro();
      expect(api.pararEscuta).toHaveBeenCalledWith(41);
      expect(store.cadastro()).toBeNull();

      store.encerrar();
      await atenderFacial({ ...CHAMADA_FACIAL, id: 44 });
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true });
      api.pararEscuta.mockClear();
      store.fecharCadastro();
      expect(api.pararEscuta).not.toHaveBeenCalled();
      expect(store.cadastro()).toBeNull();
    });

    it('parar zera o cadastro', async () => {
      await atenderFacial();
      store.parar();
      expect(store.cadastro()).toBeNull();
    });
  });
});
