import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

/**
 * Interfone pelo app — rotas do console (portaria e síndico). Contrato em
 * docs/superpowers/plans/2026-11-27-interfone-pelo-app.md ("Contrato da API").
 */

/**
 * `facial_portaria`: o visitante discou a portaria no facial (portaria autônoma) — tem portão e vídeo, sem unidade.
 * `portaria_facial`: o porteiro ligou do console para o facial do portão — tem portão e vídeo.
 */
export type TipoChamada = 'facial_unidade' | 'facial_portaria' | 'portaria_unidade' | 'unidade_portaria' | 'portaria_facial';
/** `portaria`: a chamada nasceu na portaria (facial_portaria), não veio da unidade. */
export type MotivoPortaria = 'nao_atendeu' | 'recusou' | 'sem_app' | 'portaria' | null;

/** Chamadas de facial: têm portão para abrir e vídeo do visitante. */
export const TIPOS_COM_PORTAO: readonly TipoChamada[] = ['facial_unidade', 'facial_portaria', 'portaria_facial'];
export function temPortao(tipo: TipoChamada | null | undefined): boolean {
  return !!tipo && TIPOS_COM_PORTAO.includes(tipo);
}
export type ResultadoChamada =
  | 'atendida_morador'
  | 'atendida_portaria'
  | 'atendida_central'
  /** A conversa ficou com a portaria virtual (IA da central Prestare). */
  | 'atendida_ia'
  | 'nao_atendida'
  | 'recusada'
  | 'falha'
  | 'cancelada';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Resposta de todo "atender"/"ligar": o suficiente para entrar na chamada por WebRTC. */
export interface DadosEntrada {
  id: number;
  token: string;
  wss: string;
  sip_uri: string;
  ice: IceServer[];
}

/** Evento `interfone:chamada` (Socket.IO, sala dos porteiros do condomínio). */
export interface EventoChamada {
  id: number;
  tipo: TipoChamada;
  unidade: string;
  motivo: MotivoPortaria;
  morador_nome: string | null;
  foto_url: string | null;
  /** Nome do facial que chamou (a faixa recolhida mostra); null/ausente em chamada sem portão. */
  portao?: string | null;
}

/** Item de `GET /interfone/portaria/hoje` (o do histórico do app + a unidade). */
export interface ChamadaHoje {
  id: number;
  tipo: TipoChamada;
  inicio: string;
  resultado: ResultadoChamada | null;
  atendida_por_nome: string | null;
  foto_url: string | null;
  porta_aberta: boolean;
  /** Quem abriu o portão nesta chamada (null se não abriu ou se a API não informou). */
  porta_aberta_por_nome?: string | null;
  unidade: string;
  /** Unidade da chamada, para ligar de volta (null: sem unidade). */
  id_apartamento?: number | null;
  /** Estado atual da chamada (a API manda no item de hoje): reconcilia o toque quando um `interfone:fim` se perde. */
  estado?: EstadoChamada;
  /** Resumo da conversa com a portaria virtual (null: a chamada não passou pela IA; apagado depois de 90 dias). */
  ia_resumo?: string | null;
}

/** `ia`: a chamada está com a portaria virtual (a central Prestare), fora do toque deste console. */
export type EstadoChamada = 'chamando' | 'portaria' | 'ia' | 'atendida' | 'encerrada';

export interface ResultadoAbrir {
  ok: boolean;
  motivo?: string;
}

/** Facial que o console pode chamar (`GET /interfone/portaria/faciais`). `registrado`: conectado à central agora. */
export interface FacialParaLigar {
  id: number;
  nome: string;
  registrado: boolean;
}

/** Faixa da agenda da portaria (0 = domingo; fim pode ser "24:00"). Quem edita é a Prestare, no CRM. */
export interface FaixaAgendaPortaria {
  dia_semana: number;
  inicio: string;
  fim: string;
  destino: 'local' | 'central';
}

export interface ConfigInterfone {
  contratado: boolean;
  ativo: boolean;
  toque_apto_s: number;
  transferir: boolean;
  toque_portaria_s: number;
  /** Central Prestare contratada (liga no CRM). */
  central_contratada?: boolean;
  /** Com a central, "Transferir para a portaria" é do contrato: o síndico não muda. */
  transferir_travado?: boolean;
  /** Agenda da central (só leitura no console). */
  agenda?: FaixaAgendaPortaria[];
}

/** O que o síndico grava. Com a central contratada o `transferir` não vai (a API ignora). */
export interface ConfigInterfoneEdicao {
  ativo: boolean;
  toque_apto_s: number;
  transferir?: boolean;
  toque_portaria_s: number;
}

export interface RamalUnidade {
  id_apartamento: number;
  unidade: string;
  ramal: string | null;
  sugestao: string | null;
  conflito: boolean;
}

export interface FacialInterfone {
  id: number;
  nome: string;
  modelo: string | null;
  habilitado: boolean;
  blocos: string[] | null;
  dtmf: string | null;
  conta: string;
  senha: string | null;
  servidor: string;
  porta: number;
  registrado: boolean;
  registrado_em: string | null;
  /** Intelbras: dá para mandar o Agente Local gravar conta SIP e lista telefônica no aparelho. */
  config_automatica?: boolean;
  /**
   * Toca para: ids dos logins de portaria que recebem as chamadas deste facial no console; null/ausente = todos.
   * A API já tira quem foi excluído ou desativado.
   */
  porteiros?: number[] | null;
}

/** Responsável de plantão (mesmo contrato de `GET|PUT /interfone/config/responsaveis`). */
export interface ResponsavelEntrada {
  id_user: number;
  papel: string;
  ordem: number;
  emergencia: boolean;
  condominio: boolean;
  sem_resposta: boolean;
  alarmes: boolean;
  /** Dias da semana em que atende, "0123456" (0 = domingo). */
  dias: string;
  hora_inicio: string | null;
  hora_fim: string | null;
  ativo: boolean;
}
export interface ResponsavelConfig extends ResponsavelEntrada {
  nome: string;
  /** Perdeu o vínculo com o condomínio depois de salvo (a API não o chama e recusa salvar com ele). Opcional: API antiga não manda. */
  sem_vinculo?: boolean;
  /** Alarme de plantão no celular da pessoa. Opcional: API antiga não manda. */
  alarme_estado?: EstadoAlarmeResponsavel;
}
export interface ConfigResponsaveis {
  usando_padrao: boolean;
  itens: ResponsavelConfig[];
  padrao: { idUser: number; nome: string; papel: string; alarme_estado?: EstadoAlarmeResponsavel }[];
}
/** De `Users_Devices`: alarme pronto, falta permissão no celular, só app antigo (aviso comum) ou sem app. */
export type EstadoAlarmeResponsavel = 'pronto' | 'falta_permissao' | 'app_antigo' | 'sem_app';

/** Alarme de plantão das últimas 24 h (`GET /interfone/plantao/alarmes-do-dia`), com quem foi tocado. */
export interface AlarmeDoDia {
  id: number;
  motivo: 'alarme' | 'voz_fora' | 'emergencia' | 'teste';
  titulo: string;
  corpo: string;
  condominio: string;
  criado_em: string;
  estado: 'tocando' | 'ciente' | 'encerrado';
  ciente_nome: string | null;
  encerrado_motivo: string | null;
  repeticoes: number;
  toques: { id_user: number; nome: string | null; passo: number; canal: string; resultado: string; criado_em: string }[];
}
export interface CandidatoResponsavel {
  id_user: number;
  nome: string;
  papel_sugerido: 'sindico' | 'funcionario' | 'morador';
  unidade: string | null;
}

/** Login de portaria ativo do condomínio (`GET /interfone/porteiros`), para o "Toca para" de cada facial. */
export interface PorteiroInterfone {
  id: number;
  nome: string;
  login: string;
}

/**
 * Resposta de "Configurar automaticamente": falha do aparelho vem como `ok:false` com o motivo.
 * `erro:'sip_de_outro_servidor'` = o facial já usa a conta SIP de `servidor_atual` (o console pergunta antes de forçar).
 */
export interface ResultadoConfigFacial {
  ok: boolean;
  erro?: string;
  servidor_atual?: string;
  /** Ficou trabalho (prazo ou lote): clicar de novo continua de onde parou. */
  parcial?: boolean;
  restantes?: number;
  /** Números que o instalador já cadastrou à mão no facial (não mexidos). */
  conflitos?: string[];
  avisos?: string[];
}

/** Estado do facial no cartão de Terminais ("Usar como interfone"). A senha SIP nunca vem aqui. */
export interface EstadoInterfoneFacial {
  id: number;
  nome: string;
  interfone: boolean;
  conectado: boolean;
  conectado_em: string | null;
  /** O aparelho pode ser configurado sozinho pelo Agente Local (flag do condomínio + agente novo + Intelbras/Dahua). */
  config_automatica: boolean;
  /** Quando a cópia de segurança foi guardada; null = sem cópia (sem "Desfazer"). */
  copia_em: string | null;
  conta: string;
  servidor: string;
  porta: number;
  tem_senha: boolean;
}

export interface EstadoFaciaisInterfone {
  contratado: boolean;
  config_automatica: boolean;
  faciais: EstadoInterfoneFacial[];
}

export type ResultadoCopiaFacial =
  | { ok: true; copia_em: string; mantida: boolean; avisos: string[] }
  | { ok: false; erro: string };

export type ResultadoDesfazerFacial =
  | { ok: true; parcial: boolean; restantes: number; avisos: string[] }
  | { ok: false; erro: string };

export interface FacialInterfoneEdicao {
  habilitado: boolean;
  blocos: string[] | null;
  dtmf: string | null;
  /** null = todos os porteiros; lista = só esses logins (salvaguarda: nenhum online → todos). */
  porteiros?: number[] | null;
}

/**
 * Monitor IP da unidade. O contrato só fixa as rotas (`GET|POST /interfone/monitores`, `DELETE .../:id`); os campos
 * seguem os do facial (conta/senha/servidor/porta para o instalador).
 */
export interface MonitorInterfone {
  id: number;
  id_apartamento: number;
  unidade?: string | null;
  nome: string;
  conta: string;
  senha: string | null;
  servidor?: string | null;
  porta?: number | null;
  registrado?: boolean;
}

export interface NovoMonitor {
  id_apartamento: number;
  nome: string;
}

// ===== Cadastro na ligação (escuta da IA) =====

/** Estado da escuta da IA na chamada atendida por este porteiro (evento `interfone:escuta`, sala porteiro:<id>). */
export type EstadoEscuta = 'ouvindo' | 'indisponivel' | 'encerrada';
export const ESTADOS_ESCUTA: readonly EstadoEscuta[] = ['ouvindo', 'indisponivel', 'encerrada'];

export interface EventoEscuta {
  id: number;
  estado: EstadoEscuta;
}

/** Evento `interfone:sugestao`: o que a IA ouviu (o CPF já vem com 11 dígitos e dígito verificador válido). */
export interface EventoSugestao {
  id: number;
  nome?: string;
  cpf?: string;
  /** Empresa de entrega ouvida (texto de `EMPRESAS_ENTREGA`). */
  empresa?: string;
  /** Unidade falada, só quando a API achou exatamente uma. */
  unidade?: { id_apartamento: number; rotulo: string };
}

/** O que a IA ouviu na ligação (acumulado: a primeira confirmada de cada campo fica, salvo nova fala igual). */
export interface SugestaoOuvida {
  nome?: string;
  cpf?: string;
  empresa?: string;
  unidade?: { id_apartamento: number; rotulo: string };
}

/** Corpo de `POST interfone/portaria/chamadas/:id/cadastro` (= `CadastroPortariaCorpo` da API). */
export interface CorpoCadastro {
  nome: string;
  /** Só dígitos; null quando não informado. */
  cpf: string | null;
  tipo: 'visita' | 'servico' | 'entrega';
  /** Obrigatório em `facial_portaria`; em `facial_unidade` vale a unidade da chamada. */
  id_apartamento: number | null;
  consentimento_rosto: boolean;
  /** "Cadastrar e abrir portão". */
  abrir: boolean;
  /** Campos enviados com o valor que a IA sugeriu. */
  assistido: { nome: boolean; cpf: boolean };
  /** A foto foi tirada neste formulário (só ela pode entrar no cadastro encontrado). */
  foto_nova: boolean;
  /**
   * "Conferi: é a mesma pessoa da foto do cadastro" (para trocar a foto existente) ou, depois da recusa
   * `cpf_de_outra_pessoa`, o "É a mesma pessoa" do CPF digitado (produção 01/12, chamada 185).
   */
  confirmou_mesma_pessoa: boolean;
  /**
   * Pedido do dono (02/12): a Pessoa já cadastrada escolhida na lista do nome — a API reaproveita ESSA Pessoa.
   * Só vai quando há escolha (com ela, `cpf` vai null: o mascarado nunca é enviado).
   */
  id_pessoa?: number;
  /** Só com `tipo: 'entrega'` e `abrir`: Delivery (comida) ou Encomenda (pacote). */
  destino_entrega?: 'delivery' | 'encomenda';
}

/** Resposta do cadastro (= `RespostaCadastroPortaria` da API). */
export type RespostaCadastro =
  | { ok: true; id_visita: number | null; pin: string | null; aberto: boolean | null; motivo_abrir?: string }
  | {
      ok: false;
      motivo: 'pessoa_bloqueada' | 'chamada_nao_atendida' | 'atendida_por_outro' | 'chamada_expirada' | 'sem_portao' | 'unidade_obrigatoria';
    }
  /**
   * Produção 01/12 (chamada 185): o CPF é de outra Pessoa do condomínio, com outro nome. `dica_nome` é o nome dela
   * mascarado ("V******* V. R."); reenviar com `confirmou_mesma_pessoa: true` usa essa Pessoa.
   */
  | { ok: false; motivo: 'cpf_de_outra_pessoa'; dica_nome: string };

export interface RespostaFoto {
  ok: boolean;
  motivo?: string;
  foto_url?: string | null;
}

/** "Cadastro encontrado" pelo CPF (= resposta de POST portaria/chamadas/:id/pessoa-pelo-cpf). */
export type RespostaPessoaCpf =
  | { encontrada: false }
  | { encontrada: true; nome: string; foto_url: string | null; bloqueado: boolean; nome_bate: boolean };

/** Pessoa já cadastrada no condomínio (= GET portaria/chamadas/:id/pessoas?q=): o CPF só vem mascarado. */
export interface PessoaParaCadastro {
  id: number;
  nome: string;
  tipo: 'visitante' | 'prestador';
  foto_url: string | null;
  cpf_mascarado: string | null;
  bloqueado: boolean;
  /** Unidade da visita mais recente (sugestão para o porteiro). */
  ultima_unidade: { id: number; rotulo: string } | null;
}

@Injectable({ providedIn: 'root' })
export class InterfoneApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${API_BASE}/interfone`;

  // ===== Portaria (login de porteiro) =====

  atender(id: number): Observable<DadosEntrada> {
    return this.http.post<DadosEntrada>(`${this.base}/portaria/chamadas/${id}/atender`, {});
  }

  ligar(idApartamento: number): Observable<DadosEntrada> {
    return this.http.post<DadosEntrada>(`${this.base}/portaria/ligar`, { id_apartamento: idApartamento });
  }

  abrir(id: number): Observable<ResultadoAbrir> {
    return this.http.post<ResultadoAbrir>(`${this.base}/portaria/chamadas/${id}/abrir`, {});
  }

  /** Liga do console para um facial do condomínio (o porteiro fala com quem está no portão). */
  ligarFacial(idFacial: number): Observable<DadosEntrada> {
    return this.http.post<DadosEntrada>(`${this.base}/portaria/ligar-facial`, { id_facial: idFacial });
  }

  /** Faciais que o console pode chamar, com o estado na central. */
  faciaisParaLigar(): Observable<FacialParaLigar[]> {
    return this.http.get<FacialParaLigar[]>(`${this.base}/portaria/faciais`);
  }

  encerrar(id: number): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}/portaria/chamadas/${id}/encerrar`, {});
  }

  /**
   * O mesmo encerrar, disparado no `pagehide` (F5, fechar a aba): o HttpClient não sobrevive ao
   * descarregamento da página; o `fetch` com `keepalive` sim. Vai pela mesma origem (`/api` do site, que o
   * CloudFront/Amplify repassa à API; no dev, o proxy do ng serve), não pelo API_BASE absoluto: cross-origin
   * com Authorization pediria preflight, que o keepalive não garante. Nunca lança.
   */
  encerrarAoSair(id: number): void {
    const token = this.auth.token;
    try {
      void fetch(`/api/interfone/portaria/chamadas/${id}/encerrar`, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: '{}',
      }).catch(() => undefined);
    } catch {
      /* sem fetch: o serviço de voz encerra pelo tempo */
    }
  }

  /** "Cadastrar" / "Cadastrar e abrir portão": só o porteiro que atendeu; sem abrir, até 5 min depois do fim. */
  cadastrar(id: number, corpo: CorpoCadastro): Observable<RespostaCadastro> {
    return this.http.post<RespostaCadastro>(`${this.base}/portaria/chamadas/${id}/cadastro`, corpo);
  }

  /** Tira a foto do rosto pelo facial da chamada (atendida) e devolve a foto nova da chamada. */
  foto(id: number): Observable<RespostaFoto> {
    return this.http.post<RespostaFoto>(`${this.base}/portaria/chamadas/${id}/foto`, {});
  }

  /** "Cadastro encontrado": nome e foto da Pessoa do condomínio com esse CPF. */
  pessoaPeloCpf(id: number, cpf: string, nome: string): Observable<RespostaPessoaCpf> {
    return this.http.post<RespostaPessoaCpf>(`${this.base}/portaria/chamadas/${id}/pessoa-pelo-cpf`, { cpf, nome });
  }

  /** Pessoas já cadastradas cujo nome casa com `q` (até 6), para o porteiro escolher no cadastro da chamada. */
  pessoasParaCadastro(id: number, q: string): Observable<PessoaParaCadastro[]> {
    return this.http.get<PessoaParaCadastro[]>(`${this.base}/portaria/chamadas/${id}/pessoas`, { params: { q } });
  }

  pararEscuta(id: number): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}/portaria/chamadas/${id}/escuta/parar`, {});
  }

  /** Chamadas de hoje. 403/404 = módulo desligado para esta sessão (o painel some). */
  hoje(): Observable<ChamadaHoje[]> {
    return this.http.get<ChamadaHoje[]>(`${this.base}/portaria/hoje`);
  }

  /** Chamadas de um dia anterior (AAAA-MM-DD, até 30 dias atrás). Só leitura, sem atualização ao vivo. */
  dia(data: string): Observable<ChamadaHoje[]> {
    return this.http.get<ChamadaHoje[]>(`${this.base}/portaria/dia`, { params: { data } });
  }

  // ===== Síndico =====

  config(): Observable<ConfigInterfone> {
    return this.http.get<ConfigInterfone>(`${this.base}/config`);
  }

  salvarConfig(c: ConfigInterfoneEdicao): Observable<ConfigInterfone> {
    return this.http.put<ConfigInterfone>(`${this.base}/config`, c);
  }

  ramais(): Observable<RamalUnidade[]> {
    return this.http.get<RamalUnidade[]>(`${this.base}/ramais`);
  }

  salvarRamais(lista: { id_apartamento: number; ramal: string | null }[]): Observable<RamalUnidade[]> {
    return this.http.put<RamalUnidade[]>(`${this.base}/ramais`, lista);
  }

  faciais(): Observable<FacialInterfone[]> {
    return this.http.get<FacialInterfone[]>(`${this.base}/faciais`);
  }

  /** Logins de portaria ativos do condomínio (para escolher para quem cada facial toca). */
  porteiros(): Observable<PorteiroInterfone[]> {
    return this.http.get<PorteiroInterfone[]>(`${this.base}/porteiros`);
  }

  responsaveis(): Observable<ConfigResponsaveis> {
    return this.http.get<ConfigResponsaveis>(`${this.base}/config/responsaveis`);
  }

  /** Alarmes de plantão das últimas 24 h do condomínio (só síndico). */
  alarmesDoDia(): Observable<AlarmeDoDia[]> {
    return this.http.get<AlarmeDoDia[]>(`${this.base}/plantao/alarmes-do-dia`);
  }

  candidatosResponsaveis(): Observable<CandidatoResponsavel[]> {
    return this.http.get<CandidatoResponsavel[]>(`${this.base}/config/responsaveis/candidatos`);
  }

  /** Troca a lista inteira; lista vazia volta ao padrão (síndicos). */
  salvarResponsaveis(itens: ResponsavelEntrada[]): Observable<ConfigResponsaveis> {
    return this.http.put<ConfigResponsaveis>(`${this.base}/config/responsaveis`, itens);
  }

  salvarFacial(id: number, dto: FacialInterfoneEdicao): Observable<FacialInterfone> {
    return this.http.put<FacialInterfone>(`${this.base}/faciais/${id}`, dto);
  }

  /** A API devolve só a senha nova. */
  novaSenhaFacial(id: number): Observable<{ senha: string }> {
    return this.http.post<{ senha: string }>(`${this.base}/faciais/${id}/nova-senha`, {});
  }

  /** Agente Local grava a conta SIP e a lista telefônica no facial Intelbras. */
  configurarFacial(id: number, forcar = false): Observable<ResultadoConfigFacial> {
    return this.http.post<ResultadoConfigFacial>(`${this.base}/faciais/${id}/configurar`, { forcar });
  }

  // ===== "Usar como interfone" (cartão do facial em Configurações → Terminais) =====

  /** Estado de cada facial (interfone, conectado, cópia, configuração automática). Sem a senha SIP. */
  estadoFaciais(): Observable<EstadoFaciaisInterfone> {
    return this.http.get<EstadoFaciaisInterfone>(`${this.base}/faciais/estado`);
  }

  /** Passo 1: marca o facial como interfone e cria a conta SIP. */
  usarFacial(id: number): Observable<EstadoInterfoneFacial> {
    return this.http.post<EstadoInterfoneFacial>(`${this.base}/faciais/${id}/usar`, {});
  }

  /** Passo 2a: cópia de segurança da configuração do aparelho (sem ela a API não aplica nada). */
  copiaFacial(id: number): Observable<ResultadoCopiaFacial> {
    return this.http.post<ResultadoCopiaFacial>(`${this.base}/faciais/${id}/copia`, {});
  }

  /** "Desfazer": reaplica a cópia no aparelho; `parcial` = clique de novo (o console repete sozinho). */
  desfazerFacial(id: number): Observable<ResultadoDesfazerFacial> {
    return this.http.post<ResultadoDesfazerFacial>(`${this.base}/faciais/${id}/desfazer`, {});
  }

  /** "Remover do interfone": só desmarca (não mexe no aparelho). */
  removerDoInterfone(id: number): Observable<EstadoInterfoneFacial> {
    return this.http.post<EstadoInterfoneFacial>(`${this.base}/faciais/${id}/remover-interfone`, {});
  }

  /** Senha SIP só para a área de transferência (nunca mostrada na tela). */
  senhaFacial(id: number): Observable<{ senha: string }> {
    return this.http.post<{ senha: string }>(`${this.base}/faciais/${id}/senha`, {});
  }

  /** CSV no modelo da Intelbras. Vem como blob: a rota exige o token, então não dá para abrir por link. */
  listaTelefonica(id: number): Observable<Blob> {
    return this.http.get(`${this.base}/faciais/${id}/lista-telefonica.csv`, { responseType: 'blob' });
  }

  monitores(): Observable<MonitorInterfone[]> {
    return this.http.get<MonitorInterfone[]>(`${this.base}/monitores`);
  }

  criarMonitor(dto: NovoMonitor): Observable<MonitorInterfone> {
    return this.http.post<MonitorInterfone>(`${this.base}/monitores`, dto);
  }

  removerMonitor(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`${this.base}/monitores/${id}`);
  }
}
