import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { InterfoneApi } from './interfone.api';
import { InterfoneStore, PreCadastroChamada } from './interfone.store';
import { SipVoz } from './sip-voz';
import { ToqueInterfone } from './toque';
import { InterfoneApiStub, RealtimeStub, SessaoFalsa, SipVozFalso, ToqueFalso } from './interfone.testing';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });

const PRE: PreCadastroChamada = { nome: 'Érica Lima', cpf: '52998224725', id_apartamento: 100, tipo: 'servico' };

/** Adendo 11/12: "Ligar para o facial" do painel Liberar abre o cadastro da chamada sozinho, já preenchido. */
describe('InterfoneStore — ligar para o facial com o cadastro pré-preenchido', () => {
  let store: InterfoneStore;
  let api: InterfoneApiStub;
  let sip: SipVozFalso;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
      ],
    });
    store = TestBed.inject(InterfoneStore);
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    store.iniciar();
  });

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  it('liga para o facial e guarda o pré-cadastro com o id da chamada; o cadastro só abre quando conecta', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(api.ligarFacial).toHaveBeenCalledWith(12);
    expect(store.emChamada()).toMatchObject({ id: 82, tipo: 'portaria_facial', saindo: true });
    expect(store.preCadastro()).toEqual({ idChamada: 82, dados: PRE });
    expect(store.estado()).toBe('conectando');
    expect(store.cadastro()).toBeNull();

    sip.ultima!.atender();
    expect(store.cadastro()).toMatchObject({ chamada: { id: 82, tipo: 'portaria_facial' }, fim: null, concluido: false });
    expect(store.podeIniciarCadastro()).toBe(false);
    // Fica até o formulário consumir.
    expect(store.preCadastro()).toEqual({ idChamada: 82, dados: PRE });
  });

  it('consumirPreCadastro devolve os dados só para a chamada certa e esvazia', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    sip.ultima!.atender();
    expect(store.consumirPreCadastro(99)).toBeNull();
    expect(store.preCadastro()).not.toBeNull();
    expect(store.consumirPreCadastro(82)).toEqual(PRE);
    expect(store.preCadastro()).toBeNull();
    expect(store.consumirPreCadastro(82)).toBeNull();
  });

  it('sessão que já volta em conversa abre o cadastro na hora', async () => {
    sip.entrar.mockImplementationOnce(async () => {
      const s = new SessaoFalsa();
      s.estado = 'em_chamada';
      sip.ultima = s;
      return s;
    });
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(store.estado()).toBe('em_chamada');
    expect(store.cadastro()?.chamada.id).toBe(82);
  });

  it('o facial não atendeu: nada abre e o pré-cadastro é descartado', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
    expect(store.cadastro()).toBeNull();
    expect(store.preCadastro()).toBeNull();
    expect(store.aviso()).toBe('Ninguém atendeu.');
  });

  it('o porteiro encerrou antes de conectar: pré-cadastro descartado', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    store.encerrar();
    expect(store.preCadastro()).toBeNull();
    expect(store.cadastro()).toBeNull();
  });

  it('o SIP falhou: pré-cadastro descartado e nada abre', async () => {
    sip.entrar.mockRejectedValueOnce(new Error('ws'));
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(store.preCadastro()).toBeNull();
    expect(store.cadastro()).toBeNull();
  });

  it('a API recusou (facial_offline): não disca e não guarda o pré-cadastro', async () => {
    api.ligarFacial.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'facial_offline' } })) as never,
    );
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(sip.entrar).not.toHaveBeenCalled();
    expect(store.erro()).toBe('O facial não está conectado à central agora.');
    expect(store.preCadastro()).toBeNull();
  });

  it('com outra chamada em andamento não liga nem guarda o pré-cadastro', async () => {
    await store.ligar(10, 'Bloco A · Apto 101');
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(api.ligarFacial).not.toHaveBeenCalled();
    expect(store.preCadastro()).toBeNull();
  });

  it('a ligação comum para o facial (tela Interfone) continua sem abrir o cadastro sozinha', async () => {
    await store.ligarFacial(12, 'Facial principal');
    sip.ultima!.atender();
    expect(store.cadastro()).toBeNull();
    expect(store.podeIniciarCadastro()).toBe(true);
    expect(store.preCadastro()).toBeNull();
  });

  it('a chamada acabou depois de conectar: o pré-cadastro que ninguém consumiu sai junto', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    sip.ultima!.atender();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    expect(store.preCadastro()).toBeNull();
  });

  it('parar() descarta o pré-cadastro', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    store.parar();
    expect(store.preCadastro()).toBeNull();
  });
});
