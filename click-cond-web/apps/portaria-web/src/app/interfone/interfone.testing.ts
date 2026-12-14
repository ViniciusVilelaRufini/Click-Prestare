import { signal } from '@angular/core';
import { of } from 'rxjs';
import type {
  ChamadaHoje,
  CorpoCadastro,
  DadosEntrada,
  EventoChamada,
  FacialParaLigar,
  RespostaCadastro,
  RespostaFoto,
  PessoaParaCadastro,
  RespostaPessoaCpf,
} from './interfone.api';
import type { EstadoSessao, FimSessao, SessaoVoz } from './sip-voz';

export const DADOS_ENTRADA: DadosEntrada = {
  id: 41,
  token: 'tok-voz',
  wss: 'wss://voz.prestarecondominios.com.br:8089/ws',
  sip_uri: 'sip:entrar@voz.prestarecondominios.com.br',
  ice: [{ urls: ['stun:voz.prestarecondominios.com.br:3478'] }],
};

export const CHAMADA_FACIAL: EventoChamada = {
  id: 41,
  tipo: 'facial_unidade',
  unidade: 'Bloco A · Apto 106',
  motivo: 'nao_atendeu',
  morador_nome: null,
  foto_url: 'https://s3/foto.jpg',
  portao: 'Portão Social',
};

export const CHAMADA_MORADOR: EventoChamada = {
  id: 42,
  tipo: 'unidade_portaria',
  unidade: 'Bloco B · Apto 201',
  motivo: null,
  morador_nome: 'Ana Souza',
  foto_url: null,
  portao: null,
};

/** Visitante discou a portaria no facial (portaria autônoma): sem unidade, com portão e vídeo. */
export const CHAMADA_PORTARIA: EventoChamada = {
  id: 43,
  tipo: 'facial_portaria',
  unidade: '',
  motivo: 'portaria',
  morador_nome: null,
  foto_url: 'https://s3/foto-portaria.jpg',
  portao: 'Portaria',
};

/** Faciais do condomínio que o console pode chamar (GET interfone/portaria/faciais). */
export const FACIAIS_LIGAR: FacialParaLigar[] = [
  { id: 13, nome: 'Garagem', registrado: false },
  { id: 12, nome: 'Facial principal', registrado: true },
];

export const HOJE: ChamadaHoje[] = [
  {
    id: 30, tipo: 'facial_unidade', inicio: '2026-11-27T13:00:00.000Z', resultado: 'atendida_morador',
    atendida_por_nome: 'Ana Souza', foto_url: null, porta_aberta: true, unidade: 'Bloco A · Apto 106',
    id_apartamento: 100, porta_aberta_por_nome: 'Ana Souza',
  },
];

export class InterfoneApiStub {
  atender = jest.fn(() => of({ ...DADOS_ENTRADA }));
  ligar = jest.fn((id: number) => of({ ...DADOS_ENTRADA, id: 50 + id }));
  ligarFacial = jest.fn((id: number) => of({ ...DADOS_ENTRADA, id: 70 + id }));
  faciaisParaLigar = jest.fn(() => of([...FACIAIS_LIGAR]));
  abrir = jest.fn(() => of({ ok: true }));
  encerrar = jest.fn(() => of({ ok: true }));
  encerrarAoSair = jest.fn();
  cadastrar = jest.fn((_id: number, _corpo: CorpoCadastro) => of({ ok: true, id_visita: 1, pin: null, aberto: null } as RespostaCadastro));
  foto = jest.fn((_id: number) => of({ ok: true, foto_url: 'https://s3/foto-nova.jpg' } as RespostaFoto));
  pararEscuta = jest.fn((_id: number) => of({ ok: true }));
  pessoaPeloCpf = jest.fn((_id: number, _cpf: string, _nome: string) => of({ encontrada: false } as RespostaPessoaCpf));
  pessoasParaCadastro = jest.fn((_id: number, _q: string) => of([] as PessoaParaCadastro[]));
  hoje = jest.fn(() => of([...HOJE]));
  dia = jest.fn(() => of([] as ChamadaHoje[]));
  config = jest.fn();
  salvarConfig = jest.fn();
  ramais = jest.fn();
  salvarRamais = jest.fn();
  faciais = jest.fn();
  salvarFacial = jest.fn();
  novaSenhaFacial = jest.fn();
  listaTelefonica = jest.fn();
  monitores = jest.fn();
  criarMonitor = jest.fn();
  removerMonitor = jest.fn();
}

/** RealtimeService falso: guarda os ouvintes e deixa o teste emitir eventos. */
export class RealtimeStub {
  readonly conectado = signal(true);
  readonly ouvintes = new Map<string, Set<(d: any) => void>>();
  on = jest.fn((ev: string, cb: (d: any) => void) => {
    if (!this.ouvintes.has(ev)) this.ouvintes.set(ev, new Set());
    this.ouvintes.get(ev)!.add(cb);
    return () => this.ouvintes.get(ev)?.delete(cb);
  });
  connect = jest.fn(() => null);
  disconnect = jest.fn();
  emitir(ev: string, dados: unknown) {
    this.ouvintes.get(ev)?.forEach((cb) => cb(dados));
  }
  total(ev: string): number {
    return this.ouvintes.get(ev)?.size ?? 0;
  }
}

/** Sessão SIP falsa: o teste decide quando a outra ponta atende e quando a chamada acaba. */
export class SessaoFalsa implements SessaoVoz {
  estado: EstadoSessao = 'conectando';
  encerrar = jest.fn(() => this.acabar({ atendida: this.estado === 'em_chamada', causa: 'Terminated' }));
  mudo = jest.fn();
  private ouvEstado: ((e: EstadoSessao) => void)[] = [];
  private ouvFim: ((f: FimSessao) => void)[] = [];
  aoEstado(cb: (e: EstadoSessao) => void) { this.ouvEstado.push(cb); }
  aoEncerrar(cb: (f: FimSessao) => void) { this.ouvFim.push(cb); }
  atender() {
    this.estado = 'em_chamada';
    this.ouvEstado.forEach((cb) => cb('em_chamada'));
  }
  acabar(fim: FimSessao) {
    if (this.estado === 'encerrada') return;
    this.estado = 'encerrada';
    this.ouvEstado.forEach((cb) => cb('encerrada'));
    this.ouvFim.forEach((cb) => cb(fim));
  }
}

export class SipVozFalso {
  ultima: SessaoFalsa | null = null;
  preparar = jest.fn(() => Promise.resolve({}));
  entrar = jest.fn(async () => {
    this.ultima = new SessaoFalsa();
    return this.ultima;
  });
}

export class ToqueFalso {
  tocando = false;
  readonly bloqueado = signal(false);
  tocar = jest.fn(() => { this.tocando = true; });
  parar = jest.fn(() => { this.tocando = false; });
  preparar = jest.fn();
  desbloquear = jest.fn(() => this.bloqueado.set(false));
  descartar = jest.fn();
}

/**
 * `window.matchMedia` falso pela largura da janela: `(min-width: Npx)` casa quando a largura é >= N. Guarda os
 * ouvintes `change` para o teste virar a largura com a página aberta.
 */
export function larguraFalsa(largura: number) {
  let atual = largura;
  const consultas: { min: number; ouvintes: Set<(e: { matches: boolean }) => void> }[] = [];
  const casa = (min: number) => atual >= min;
  window.matchMedia = jest.fn((query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity);
    const c = { min, ouvintes: new Set<(e: { matches: boolean }) => void>() };
    consultas.push(c);
    return {
      media: query,
      get matches() { return casa(min); },
      addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => c.ouvintes.add(cb),
      removeEventListener: (_: string, cb: (e: { matches: boolean }) => void) => c.ouvintes.delete(cb),
    };
  }) as unknown as typeof window.matchMedia;
  return {
    virar(nova: number) {
      atual = nova;
      consultas.forEach((c) => c.ouvintes.forEach((cb) => cb({ matches: casa(c.min) })));
    },
    ouvintes: () => consultas.reduce((n, c) => n + c.ouvintes.size, 0),
  };
}
