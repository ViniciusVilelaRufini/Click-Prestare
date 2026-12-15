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
import { CHAMADA_FACIAL, CHAMADA_MORADOR, InterfoneApiStub, RealtimeStub, SipVozFalso, ToqueFalso } from './interfone.testing';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });
const PRE: PreCadastroChamada = { nome: 'Érica Lima', cpf: null, id_apartamento: 100, tipo: 'visita' };

/** Spec 15/12 (Delivery, abordagem B): a ligação ao facial hospedada também pelo "Entregador chegou" do Delivery. */
describe('InterfoneStore — ligação ao facial hospedada pelo Delivery', () => {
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
    jest.useRealTimers();
    store?.parar();
    TestBed.resetTestingModule();
  });

  /** Liga do Delivery e o facial atende. */
  async function emConversaNoDelivery() {
    await store.ligarFacialNoDelivery(12, 'Facial principal');
    sip.ultima!.atender();
  }

  it('hospeda desde a discagem com dono "delivery"; chamadaNoPainelLiberar continua false', async () => {
    const p = store.ligarFacialNoDelivery(12, 'Facial principal');
    expect(store.discando()).toBe(true);
    expect(store.donoDaHospedagem()).toBe('delivery');
    expect(store.chamadaNoPainelLiberar()).toBe(false);
    expect(store.idChamadaNoPainelLiberar()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull();
    await p;
    expect(api.ligarFacial).toHaveBeenCalledWith(12);
    expect(store.emChamada()).toMatchObject({ id: 82, tipo: 'portaria_facial', portao: 'Facial principal', saindo: true });
    expect(store.chamadaHospedada()?.id).toBe(82);
    expect(store.idChamadaHospedadaParaVinculo()).toBe(82);
    expect(store.chamadaNoPainelLiberar()).toBe(false);
    expect(store.idChamadaNoPainelLiberar()).toBeNull();
    expect(store.preCadastro()).toBeNull();
    expect(store.cadastroHospedado()).toBeNull(); // só abre quando conecta
  });

  it('ao conectar, abre o cadastro escondido (sem pré-cadastro) e o nome ouvido pela IA chega', async () => {
    await store.ligarFacialNoDelivery(12, 'Facial principal');
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Carlos' }); // antes de conectar: fica pendente
    sip.ultima!.atender();
    expect(store.cadastroHospedado()).toMatchObject({ chamada: { id: 82 }, concluido: false });
    expect(store.preCadastro()).toBeNull();
    expect(store.podeIniciarCadastro()).toBe(false);
    expect(store.nomeOuvidoHospedado()).toBe('Carlos');
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Carlos Souza' });
    expect(store.nomeOuvidoHospedado()).toBe('Carlos Souza');
  });

  it('sem sugestão, o nome ouvido é null', async () => {
    await emConversaNoDelivery();
    expect(store.nomeOuvidoHospedado()).toBeNull();
  });

  it('com o interfone ocupado não liga nem hospeda', async () => {
    await store.ligar(10, 'Bloco A · Apto 101');
    await store.ligarFacialNoDelivery(12, 'Facial principal');
    expect(api.ligarFacial).not.toHaveBeenCalled();
    expect(store.donoDaHospedagem()).toBeNull();
  });

  it('recusa da API ou ninguém atendeu: a hospedagem sai', async () => {
    api.ligarFacial.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'facial_offline' } })) as never,
    );
    await store.ligarFacialNoDelivery(12, 'Facial principal');
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.erro()).toBe('O facial não está conectado à central agora.');

    await store.ligarFacialNoDelivery(12, 'Facial principal');
    expect(store.donoDaHospedagem()).toBe('delivery');
    sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.cadastro()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull();
  });

  it('a ligação terminou: o cadastro escondido fica (vínculo) mesmo intocado; vence em 5 min sem aviso', async () => {
    jest.useFakeTimers();
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    expect(store.emChamada()).toBeNull();
    expect(store.cadastroHospedado()?.fim).not.toBeNull();
    expect(store.donoDaHospedagem()).toBe('delivery');
    expect(store.chamadaHospedada()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBe(82);
    jest.advanceTimersByTime(5 * 60_000);
    expect(store.cadastro()).toBeNull();
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull();
    expect(store.aviso()).toBeNull();
  });

  it('terminada e outra chamada tocando: o cadastro escondido não sai (não cobre o ATENDER do painel global)', async () => {
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    rt.emitir('interfone:chamada', CHAMADA_MORADOR);
    expect(store.tocando()).toHaveLength(1);
    expect(store.cadastroHospedado()?.chamada.id).toBe(82);
    expect(store.idChamadaHospedadaParaVinculo()).toBe(82);
  });

  it('outra chamada atendida pelo painel global não vira a hospedada', async () => {
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await store.atender(41);
    sip.ultima!.atender();
    expect(store.emChamada()?.id).toBe(41);
    expect(store.cadastro()?.chamada.id).toBe(41);
    expect(store.chamadaHospedada()).toBeNull();
    expect(store.cadastroHospedado()).toBeNull();
    expect(store.nomeOuvidoHospedado()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull();
    expect(store.donoDaHospedagem()).toBeNull();
  });

  it('devolver com a ligação viva: dono null, a chamada continua, o cadastro escondido sai sem parar a escuta', async () => {
    await emConversaNoDelivery();
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Carlos' });
    store.devolverAoPainelGlobal(null);
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.emChamada()?.id).toBe(82);
    expect(store.chamadaHospedada()).toBeNull();
    expect(api.encerrar).not.toHaveBeenCalled();
    expect(api.pararEscuta).not.toHaveBeenCalled();
    expect(store.cadastro()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull();
    // O "Iniciar cadastro" do painel global abre o cadastro com o que a IA já ouviu.
    expect(store.podeIniciarCadastro()).toBe(true);
    store.iniciarCadastro();
    expect(store.cadastro()).toMatchObject({ chamada: { id: 82 }, sugestao: { nome: 'Carlos' } });
    expect(store.donoDaHospedagem()).toBeNull();
  });

  it('devolver depois do fim: o cadastro escondido sai (não aparece no painel global)', async () => {
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    store.devolverAoPainelGlobal(null);
    expect(store.cadastro()).toBeNull();
    expect(store.donoDaHospedagem()).toBeNull();
  });

  it('devolver ainda discando: ao conectar a ligação é do painel global, sem cadastro aberto', async () => {
    const p = store.ligarFacialNoDelivery(12, 'Facial principal');
    store.devolverAoPainelGlobal(null);
    await p;
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.chamadaHospedada()).toBeNull();
    sip.ultima!.atender();
    expect(store.cadastro()).toBeNull();
    expect(store.podeIniciarCadastro()).toBe(true);
  });

  it('concluirHospedagemDelivery com a ligação viva: zera o cadastro escondido, não encerra e não reabre', async () => {
    await emConversaNoDelivery();
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Carlos' });
    store.concluirHospedagemDelivery();
    expect(store.cadastro()).toBeNull();
    expect(store.emChamada()?.id).toBe(82);
    expect(api.encerrar).not.toHaveBeenCalled();
    expect(store.donoDaHospedagem()).toBe('delivery'); // o vídeo continua no Delivery até devolver
    expect(store.chamadaHospedada()?.id).toBe(82);
    expect(store.nomeOuvidoHospedado()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull(); // a mesma ligação não vincula duas entregas
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Outro' });
    expect(store.cadastro()).toBeNull();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.cadastro()).toBeNull();
  });

  it('M10: registrou com a ligação viva e devolveu: o "Iniciar cadastro" do painel global tem o nome que a IA ouviu', async () => {
    await emConversaNoDelivery();
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Carlos' });
    store.concluirHospedagemDelivery();
    store.devolverAoPainelGlobal(null);
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.cadastro()).toBeNull();
    store.iniciarCadastro();
    expect(store.cadastro()).toMatchObject({ chamada: { id: 82 }, sugestao: { nome: 'Carlos' } });
  });

  it('M10: o que a IA ouve depois do registro também chega ao painel global', async () => {
    await emConversaNoDelivery();
    store.concluirHospedagemDelivery();
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Marcos' });
    store.devolverAoPainelGlobal(null);
    store.iniciarCadastro();
    expect(store.cadastro()?.sugestao.nome).toBe('Marcos');
  });

  it('I1: tirarFotoNoDelivery tira a foto da ligação hospedada pelo Delivery', async () => {
    await emConversaNoDelivery();
    const r = await store.tirarFotoNoDelivery();
    expect(api.foto).toHaveBeenCalledWith(82);
    expect(r).toMatchObject({ ok: true });
  });

  it('I1: tirarFotoNoDelivery não fotografa a chamada de outro cadastro aberto nem sem ligação do Delivery', async () => {
    expect(await store.tirarFotoNoDelivery()).toBeNull();
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await store.atender(41);
    sip.ultima!.atender();
    store.marcarCadastroMexido();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    await emConversaNoDelivery();
    expect(store.cadastro()?.chamada.id).toBe(41);
    expect(await store.tirarFotoNoDelivery()).toBeNull();
    expect(api.foto).not.toHaveBeenCalled();
  });

  it('I1: depois do registro (cadastro escondido fechado) não tira foto', async () => {
    await emConversaNoDelivery();
    store.concluirHospedagemDelivery();
    expect(await store.tirarFotoNoDelivery()).toBeNull();
    expect(api.foto).not.toHaveBeenCalled();
  });

  it('concluirHospedagemDelivery depois do fim: a hospedagem sai', async () => {
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    store.concluirHospedagemDelivery();
    expect(store.cadastro()).toBeNull();
    expect(store.donoDaHospedagem()).toBeNull();
  });

  it('concluirHospedagemDelivery não mexe na hospedagem do Liberar', async () => {
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    sip.ultima!.atender();
    store.concluirHospedagemDelivery();
    expect(store.cadastroHospedado()?.chamada.id).toBe(82);
    expect(store.chamadaNoPainelLiberar()).toBe(true);
  });

  it('cadastro de outra chamada com digitação: não é trocado; quando ele fecha, o escondido abre com o que a IA ouviu', async () => {
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await store.atender(41);
    sip.ultima!.atender();
    store.marcarCadastroMexido();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });

    await emConversaNoDelivery();
    expect(store.cadastro()?.chamada.id).toBe(41);
    expect(store.cadastroHospedado()).toBeNull();
    expect(store.chamadaHospedada()?.id).toBe(82);
    expect(store.idChamadaHospedadaParaVinculo()).toBe(82); // viva
    rt.emitir('interfone:sugestao', { id: 82, nome: 'Carlos' });
    expect(store.nomeOuvidoHospedado()).toBeNull();

    store.fecharCadastro(); // o porteiro fechou o cadastro da 41 no painel global
    expect(store.cadastroHospedado()).toMatchObject({ chamada: { id: 82 } });
    expect(store.nomeOuvidoHospedado()).toBe('Carlos');
  });

  it('cadastro escondido terminado + o Liberar liga: o escondido sai (nunca aparece no painel global)', async () => {
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    await store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(store.donoDaHospedagem()).toBe('liberar');
    expect(store.cadastro()).toBeNull();
  });

  it('a ligação comum (tela Interfone) com o escondido terminado: ele continua escondido e vinculável', async () => {
    await emConversaNoDelivery();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
    await store.ligar(10, 'Bloco A · Apto 101');
    expect(store.cadastroHospedado()?.chamada.id).toBe(82);
    expect(store.idChamadaHospedadaParaVinculo()).toBe(82);
    expect(store.chamadaHospedada()).toBeNull();
  });

  it('o Liberar continua com dono "liberar"', async () => {
    const p = store.ligarFacialComCadastro(12, 'Facial principal', PRE);
    expect(store.donoDaHospedagem()).toBe('liberar');
    await p;
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull(); // só o Delivery vincula
    store.devolverAoPainelGlobal(null);
    expect(store.donoDaHospedagem()).toBeNull();
  });

  it('parar() tira a hospedagem do Delivery', async () => {
    await emConversaNoDelivery();
    store.parar();
    expect(store.donoDaHospedagem()).toBeNull();
    expect(store.idChamadaHospedadaParaVinculo()).toBeNull();
  });
});
