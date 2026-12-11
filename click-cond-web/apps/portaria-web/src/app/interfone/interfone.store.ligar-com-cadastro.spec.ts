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
import { CHAMADA_FACIAL, InterfoneApiStub, RealtimeStub, SessaoFalsa, SipVozFalso, ToqueFalso } from './interfone.testing';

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
  let rt: RealtimeStub;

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
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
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

  describe('Task 7b: a ligação fica dentro do painel Liberar (chamadaNoPainelLiberar)', () => {
    it('liga a marca já na discagem e ela continua em conversa', async () => {
      const p = store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.discando()).toBe(true);
      expect(store.chamadaNoPainelLiberar()).toBe(true);
      await p;
      sip.ultima!.atender();
      expect(store.chamadaNoPainelLiberar()).toBe(true);
    });

    it('a ligação comum (tela Interfone) nunca marca', async () => {
      await store.ligarFacial(12, 'Facial principal');
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });

    it('com o interfone ocupado não marca', async () => {
      await store.ligar(10, 'Bloco A · Apto 101');
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });

    it('recusa da API ou ninguém atendeu: a marca sai (sem chamada nem cadastro)', async () => {
      api.ligarFacial.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'facial_offline' } })) as never,
      );
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.chamadaNoPainelLiberar()).toBe(false);

      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.chamadaNoPainelLiberar()).toBe(true);
      sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });

    it('acabou com o cadastro mexido: a marca fica na janela de 5 min e sai quando o cadastro fecha', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
      expect(store.cadastro()?.fim).not.toBeNull();
      expect(store.chamadaNoPainelLiberar()).toBe(true);
      store.fecharCadastro();
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });

    it('acabou com o cadastro intocado: a marca sai junto', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
      expect(store.cadastro()).toBeNull();
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });

    it('devolver ao painel global: tira a marca, não encerra e guarda o rascunho para o formulário de lá', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      store.consumirPreCadastro(82); // o formulário do painel Liberar pegou
      const rascunho: PreCadastroChamada = { ...PRE, nome: 'Érica L.', consentimento: true, previa: 'https://s3/foto-nova.jpg' };
      store.devolverAoPainelGlobal(rascunho);
      expect(store.chamadaNoPainelLiberar()).toBe(false);
      expect(store.emChamada()?.id).toBe(82);
      expect(api.encerrar).not.toHaveBeenCalled();
      expect(store.preCadastro()).toEqual({ idChamada: 82, dados: rascunho });
    });

    it('devolver ainda chamando (sem cadastro aberto): fica o pré-cadastro original, que abre lá ao conectar', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      store.devolverAoPainelGlobal(null);
      expect(store.chamadaNoPainelLiberar()).toBe(false);
      expect(store.preCadastro()).toEqual({ idChamada: 82, dados: PRE });
      sip.ultima!.atender();
      expect(store.cadastro()?.chamada.id).toBe(82);
    });

    it('devolver com o cadastro concluído não guarda rascunho', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      store.consumirPreCadastro(82);
      await store.cadastrar({
        nome: 'Érica Lima', cpf: null, tipo: 'visita', id_apartamento: 100, consentimento_rosto: false, abrir: false,
        assistido: { nome: false, cpf: false }, foto_nova: false, confirmou_mesma_pessoa: false,
      } as never);
      expect(store.cadastro()?.concluido).toBe(true);
      store.devolverAoPainelGlobal({ ...PRE });
      expect(store.preCadastro()).toBeNull();
    });

    it('parar() tira a marca', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      store.parar();
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });
  });

  describe('Task 7b: vídeo espelhado num segundo <video>', () => {
    const video = () => {
      const v = document.createElement('video');
      (v as unknown as { play: () => Promise<void> }).play = jest.fn(() => Promise.resolve());
      return v;
    };

    it('o espelho recebe o mesmo stream do <video> do painel, acompanha a troca e solta ao sair', () => {
      const principal = video();
      const espelho = video();
      const stream = { id: 'remoto' } as unknown as MediaStream;
      store.registrarMidia(principal, document.createElement('audio'));
      store.espelharVideo(espelho);
      expect(espelho.srcObject ?? null).toBeNull();

      principal.srcObject = stream;
      principal.dispatchEvent(new Event('loadstart'));
      expect(espelho.srcObject).toBe(stream);
      expect(espelho.muted).toBe(true);
      expect(espelho.play).toHaveBeenCalled();

      principal.srcObject = null;
      principal.dispatchEvent(new Event('emptied'));
      expect(espelho.srcObject).toBeNull();

      // Espelho registrado depois que o vídeo já chegou: copia na hora.
      principal.srcObject = stream;
      const outro = video();
      store.espelharVideo(outro);
      expect(outro.srcObject).toBe(stream);

      store.espelharVideo(null);
      expect(outro.srcObject).toBeNull();
      principal.srcObject = { id: 'outro' } as unknown as MediaStream;
      principal.dispatchEvent(new Event('loadstart'));
      expect(outro.srcObject).toBeNull();
    });
  });

  describe('Fix wave A1/A2: a hospedagem é da ligação do painel Liberar, não de qualquer cadastro', () => {
    /** Cadastro de uma chamada de facial anterior (41), com algo digitado, na janela de 5 min depois do fim. */
    async function cadastroVelho() {
      rt.emitir('interfone:chamada', CHAMADA_FACIAL);
      await store.atender(41);
      sip.ultima!.atender();
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
      expect(store.cadastro()?.chamada.id).toBe(41);
    }

    it('guarda o id da ligação hospedada (null enquanto disca) e expõe a chamada e o cadastro dela', async () => {
      const p = store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.idChamadaNoPainelLiberar()).toBeNull();
      await p;
      expect(store.idChamadaNoPainelLiberar()).toBe(82);
      expect(store.chamadaHospedada()?.id).toBe(82);
      expect(store.cadastroHospedado()).toBeNull();
      sip.ultima!.atender();
      expect(store.cadastroHospedado()?.chamada.id).toBe(82);
    });

    it('cadastro velho aberto + a API recusa: a marca sai e o cadastro velho fica como está (não é do painel Liberar)', async () => {
      await cadastroVelho();
      api.ligarFacial.mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'facial_offline' } })) as never,
      );
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.chamadaNoPainelLiberar()).toBe(false);
      expect(store.cadastro()?.chamada.id).toBe(41);
      expect(store.cadastroHospedado()).toBeNull();
    });

    it('cadastro velho aberto + o facial não atendeu: a marca sai e o cadastro velho fica', async () => {
      await cadastroVelho();
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      expect(store.cadastroHospedado()).toBeNull(); // o velho nunca é da ligação hospedada
      sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
      expect(store.chamadaNoPainelLiberar()).toBe(false);
      expect(store.cadastro()?.chamada.id).toBe(41);
    });

    it('cadastro velho com digitação: ao conectar não é trocado sozinho; "Iniciar cadastro" troca (clique do porteiro)', async () => {
      await cadastroVelho();
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      expect(store.cadastro()?.chamada.id).toBe(41);
      expect(store.cadastroHospedado()).toBeNull();
      expect(store.podeIniciarCadastro()).toBe(true);
      store.iniciarCadastro();
      expect(store.cadastroHospedado()?.chamada.id).toBe(82);
      expect(store.preCadastro()).toEqual({ idChamada: 82, dados: PRE }); // o formulário consome ao abrir
    });

    it('A2: devolver com o cadastro concluído e a ligação já encerrada fecha o cadastro (não reaparece no painel global)', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      store.marcarCadastroMexido();
      sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
      await store.cadastrar({
        nome: 'Érica Lima', cpf: null, tipo: 'visita', id_apartamento: 100, consentimento_rosto: false, abrir: false,
        assistido: { nome: false, cpf: false }, foto_nova: false, confirmou_mesma_pessoa: false,
      } as never);
      expect(store.cadastro()?.concluido).toBe(true);
      store.devolverAoPainelGlobal(null);
      expect(store.cadastro()).toBeNull();
      expect(store.chamadaNoPainelLiberar()).toBe(false);
    });

    it('A2: devolver com o cadastro concluído e a ligação ainda em conversa mantém o resultado (vai para o painel global)', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      sip.ultima!.atender();
      await store.cadastrar({
        nome: 'Érica Lima', cpf: null, tipo: 'visita', id_apartamento: 100, consentimento_rosto: false, abrir: true,
        assistido: { nome: false, cpf: false }, foto_nova: false, confirmou_mesma_pessoa: false,
      } as never);
      store.devolverAoPainelGlobal(null);
      expect(store.cadastro()?.concluido).toBe(true);
      expect(store.emChamada()?.id).toBe(82);
    });

    it('devolver zera o id hospedado', async () => {
      await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
      store.devolverAoPainelGlobal(null);
      expect(store.idChamadaNoPainelLiberar()).toBeNull();
      expect(store.chamadaHospedada()).toBeNull();
    });
  });
});

