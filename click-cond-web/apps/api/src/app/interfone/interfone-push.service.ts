import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../common/storage/storage.service';
import { APNS_TOPICO_VOIP, ApnsClient, tokenMorto } from '../card-ao-vivo/apns.client';
import { CardAoVivoService, tipoDoPedidoPortao } from '../card-ao-vivo/card-ao-vivo.service';
import { carregarChaveApns } from '../card-ao-vivo/apns-chave';
import { mascararDocumentosNoTexto } from './documento-no-texto';
import { SELO_CONVITE_HOJE, motivoComSelo } from './selo-convite';

/** Versão mínima do interfone no app para receber o toque (VoIP/dados). */
export const INTERFONE_VERSAO_APP = 1;
/**
 * Versão do interfone no app que tem a tela do pedido do portão (Autorizar/Negar). Só decide o
 * push do pedido; o toque das chamadas continua com INTERFONE_VERSAO_APP.
 */
export const INTERFONE_VERSAO_PEDIDO = 2;
/**
 * Versão do interfone no app cuja tela do pedido avisa que Autorizar também CADASTRA o visitante até
 * 23:59 (e manda o rosto ao facial). A v2 diz "Abre o portão uma vez": o pedido da portaria virtual
 * só nasce com `cadastrar = 1` quando todo aparelho que recebe a tela tem esta versão (revisão final, I2).
 */
export const INTERFONE_VERSAO_CADASTRO = 3;
/**
 * R-versao (auditoria 30/11): versão do interfone no app que mostra a escuta do jeito novo (sugestão
 * revelada só com o nome batendo, foto ao vivo, "Esperava uma entrega?"). A API só liga a escuta, a
 * caça do rosto e a sugestão para o morador quando o aparelho que ATENDEU tem esta versão.
 */
export const INTERFONE_VERSAO_ESCUTA = 4;
/**
 * Validade do VoIP push: o toque máximo no apartamento é 60 s. Depois disso o
 * APNs descarta em vez de entregar atrasado (todo VoIP push vira ligação no
 * CallKit, mesmo de chamada que já acabou).
 */
export const VOIP_EXPIRACAO_S = 60;

export interface DadosToque {
  tipo: string;
  unidade: string;
  portao: string;
  condominio: string;
}

/** Emergência toca o responsável mesmo com o interfone desligado (ele aceitou estar na lista). */
export interface OpcoesToque {
  ignorarPreferencia?: boolean;
}

/** O que o push `interfone_pedido` leva (o app mostra sem consultar a API). */
export interface DadosPedidoPush {
  id_chamada: number;
  unidade: string;
  condominio: string;
  portao: string;
  nome: string;
  motivo: string | null;
  tipo: string;
  /** Link assinado da foto do visitante; null sem foto. */
  foto_url: string | null;
  /**
   * Portaria virtual: autorizar também cadastra o visitante até 23:59 (o app avisa antes de o morador
   * autorizar), com o documento e a empresa que o visitante disse. Só vai aos moradores da unidade.
   */
  cadastrar?: boolean;
  documento?: string | null;
  empresa?: string | null;
  /** O visitante autorizou o rosto no facial (app v3 mostra "só com o PIN" quando false). */
  consentimento_rosto?: boolean | null;
  /**
   * C16 (12/12): convite de hoje conferido pelo documento — campo próprio (`esperado` nos dados), nunca
   * texto no motivo. O texto do aviso o leva só por este campo.
   */
  esperado_hoje?: boolean;
  /**
   * Só no servidor (não vai ao celular): o que o card ao vivo precisa para abrir no lugar do aviso.
   * Ausente = só o aviso, como antes.
   */
  card?: {
    bloco: string | null;
    apto: string | null;
    idCondominio: number | null;
    solicitadoEm: Date;
    /** Foto da chamada como está guardada (chave do bucket ou URL). */
    fotoOrigem: string | null;
  };
}

const TITULO_PEDIDO: Record<string, string> = {
  visita: 'Visita no portão',
  entrega: 'Entrega no portão',
  servico: 'Prestador no portão',
  outro: 'Pedido no portão',
};

/**
 * 14/12: o VoIP push certamente não chegou ao iPhone? HTTP de erro (inclui token
 * morto) ou status 0 de quem nem enviou ('sem-chave', 'rede' nas duas
 * tentativas). Status 0 'timeout'/'fechado' é desconhecido: o APNs pode ter
 * aceitado — não conta como "não saiu".
 */
export function voipNaoSaiu(r: { status: number; motivo?: string }): boolean {
  if (r.status === 200) return false;
  if (r.status !== 0) return true;
  return r.motivo === 'sem-chave' || r.motivo === 'rede';
}

interface Aparelho {
  id_user: number;
  fcm_token: string;
  plataforma: string | null;
  voip_token: string | null;
  interfone_versao: number;
}

/**
 * Push do interfone. O toque é por push (o app não fica registrado na
 * central): iPhone com app novo → VoIP push (PushKit → CallKit); Android com
 * app novo → FCM só de dados, alta prioridade (o app monta a tela de
 * ligação); app antigo → push comum pedindo para atualizar.
 *
 * Nunca lança: falha de push vira "não tocou" e o núcleo decide (portaria).
 */
@Injectable()
export class InterfonePushService {
  private readonly logger = new Logger(InterfonePushService.name);
  /** Público para os testes trocarem por um falso. */
  apns: Pick<ApnsClient, 'enviar'>;
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly cardAoVivo?: CardAoVivoService,
  ) {
    this.apns = new ApnsClient(() => carregarChaveApns(this.storage));
  }

  /**
   * Toca nos aparelhos dos usuários (exceto quem desligou o interfone).
   * iPhone com app novo sem token VoIP recebe alerta "Toque para atender";
   * "Atualize o app" fica só para quem tem o app sem interfone (versão 0).
   * `tocou` = aparelhos em que o toque saiu (VoIP 200 / dados 'ok' / alerta do
   * iPhone sem token VoIP, como antes);
   * `semApp` = aparelhos com app sem interfone, que receberam o push comum;
   * `alerta` (14/12) = iPhones que receberam só o alerta "Toque para atender"
   * (sem token VoIP, ou VoIP que não saiu). O de reserva NÃO entra em
   * `tocou`/`ids`: a chamada segue para a portaria como antes da reserva.
   */
  async tocar(
    idChamada: number,
    idsUsuarios: number[],
    dados: DadosToque,
    opcoes?: OpcoesToque,
  ): Promise<{ tocou: number; semApp: number; ids: number[]; alerta: number }> {
    let tocou = 0;
    let semApp = 0;
    let alerta = 0;
    const tocaram = new Set<number>();
    try {
      const alvos = await this.aparelhos(idsUsuarios, !opcoes?.ignorarPreferencia);
      const id = String(idChamada);
      const conteudo = { type: 'interfone_chamada', id, ...dados };
      const expiracao = Math.floor(this.agora() / 1000) + VOIP_EXPIRACAO_S;
      // Alerta comum com os dados da chamada: tocar abre o app na chamada.
      const alertaDaChamada = (fcmToken: string) =>
        this.notifications.enviarParaAparelho(
          fcmToken,
          dados.tipo === 'portaria_unidade' ? 'A portaria está chamando' : 'Visitante chamando no portão',
          'Toque para atender.',
          conteudo,
        );
      await Promise.all(
        alvos.map(async (a) => {
          try {
            const plataforma = (a.plataforma ?? '').toLowerCase();
            const versao = a.interfone_versao ?? 0;
            if (plataforma === 'ios' && a.voip_token && versao >= INTERFONE_VERSAO_APP) {
              // Chaves no topo junto de um `aps` mínimo: o app lê do topo ou de `data`.
              const r = await this.apns.enviar(a.voip_token, { aps: {}, ...conteudo }, 10, {
                topico: APNS_TOPICO_VOIP,
                tipo: 'voip',
                expiracao,
              });
              if (r.status === 200) {
                tocou++;
                tocaram.add(a.id_user);
              } else {
                if (tokenMorto(r)) {
                  await this.prisma.users_Devices
                    .updateMany({ where: { voip_token: a.voip_token }, data: { voip_token: null } })
                    .catch(() => undefined);
                } else if (r.status !== 0) {
                  this.logger.warn(`APNs recusou o VoIP da chamada ${idChamada}: ${r.status} ${r.motivo ?? ''}`);
                }
                // 14/12: antes o iPhone ficava sem NADA nesta chamada. VoIP que
                // certamente não saiu (HTTP de erro, token morto, sem chave, rede
                // nas duas tentativas) → alerta comum no lugar. Timeout/fechado
                // sem resposta: o APNs pode ter aceitado, fica sem reserva.
                if (voipNaoSaiu(r)) {
                  if (await alertaDaChamada(a.fcm_token)) alerta++;
                  this.logger.warn(
                    `Interfone: VoIP da chamada ${idChamada} não saiu no aparelho do usuário ${a.id_user} (${r.status} ${r.motivo ?? ''}); alerta comum no lugar.`,
                  );
                }
              }
            } else if (plataforma === 'ios' && versao >= INTERFONE_VERSAO_APP) {
              // App novo sem token VoIP (PushKit ainda não registrou): alerta
              // comum com os dados da chamada; tocar abre o app na chamada.
              if (await alertaDaChamada(a.fcm_token)) {
                tocou++;
                alerta++;
                tocaram.add(a.id_user);
              }
            } else if (plataforma === 'android' && versao >= INTERFONE_VERSAO_APP) {
              if ((await this.notifications.enviarDados(a.fcm_token, conteudo)) === 'ok') {
                tocou++;
                tocaram.add(a.id_user);
              }
            } else {
              semApp++;
              await this.notifications.enviarParaAparelho(
                a.fcm_token,
                dados.tipo === 'portaria_unidade' ? 'A portaria está chamando' : 'Visitante chamando no portão',
                'Atualize o app para atender pelo celular.',
                { type: 'interfone_perdida', id },
              );
            }
          } catch (e: any) {
            this.logger.warn(`Interfone: toque no aparelho do usuário ${a.id_user} falhou: ${e?.message ?? e}`);
          }
        }),
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: toque da chamada ${idChamada} falhou: ${e?.message ?? e}`);
    }
    return { tocou, semApp, ids: [...tocaram].sort((x, y) => x - y), alerta };
  }

  /**
   * Usuários que o toque alcançaria (aparelho com o interfone novo: Android
   * v1+, iPhone v1+ com token VoIP ou, sem ele, pelo alerta), sem mandar nada. Serve para decidir "sem
   * app" sem esperar o APNs.
   */
  async podemTocar(idsUsuarios: number[], opcoes?: OpcoesToque): Promise<number[]> {
    try {
      const alvos = await this.aparelhos(idsUsuarios, !opcoes?.ignorarPreferencia);
      const ok = new Set<number>();
      for (const a of alvos) {
        const plataforma = (a.plataforma ?? '').toLowerCase();
        if ((a.interfone_versao ?? 0) < INTERFONE_VERSAO_APP) continue;
        if (plataforma === 'android' || plataforma === 'ios') ok.add(a.id_user);
      }
      return [...ok].sort((x, y) => x - y);
    } catch {
      return [];
    }
  }

  /**
   * Usuários que o pedido do portão alcançaria com a tela de Autorizar/Negar (Android ou iPhone com
   * interfone_versao >= INTERFONE_VERSAO_PEDIDO), sem mandar nada. A portaria virtual não cria pedido
   * que ninguém consegue responder (o app antigo só recebe "Atualize o app"). Nunca lança.
   */
  async podemReceberPedido(idsUsuarios: number[]): Promise<number[]> {
    try {
      const alvos = await this.aparelhos(idsUsuarios, true);
      const ok = new Set<number>();
      for (const a of alvos) {
        const plataforma = (a.plataforma ?? '').toLowerCase();
        if ((a.interfone_versao ?? 0) < INTERFONE_VERSAO_PEDIDO) continue;
        if (plataforma === 'android' || plataforma === 'ios') ok.add(a.id_user);
      }
      return [...ok].sort((x, y) => x - y);
    } catch {
      return [];
    }
  }

  /**
   * O pedido pode cadastrar? true só quando há aparelho que recebe a tela do pedido (Android/iPhone,
   * interfone_versao >= INTERFONE_VERSAO_PEDIDO, interfone ligado) e TODOS eles têm a
   * INTERFONE_VERSAO_CADASTRO — quem tem a v2 autorizaria lendo "Abre o portão uma vez". Aparelho
   * sem a tela (v0/v1) só recebe "Atualize o app" e não autoriza: não conta. Sem mandar nada; nunca
   * lança (na dúvida, false: o pedido só abre uma vez).
   */
  async todosCadastram(idsUsuarios: number[]): Promise<boolean> {
    try {
      const comTela = (await this.aparelhos(idsUsuarios, true)).filter(
        (a) => ['android', 'ios'].includes((a.plataforma ?? '').toLowerCase()) && (a.interfone_versao ?? 0) >= INTERFONE_VERSAO_PEDIDO,
      );
      return comTela.length > 0 && comTela.every((a) => (a.interfone_versao ?? 0) >= INTERFONE_VERSAO_CADASTRO);
    } catch {
      return false;
    }
  }

  /**
   * Para o toque nos outros aparelhos (atendida em outro lugar, visitante
   * desligou). Android: dados `interfone_fim`. iPhone: nada — o app consulta o
   * estado enquanto toca (outro VoIP push abriria OUTRA ligação no CallKit).
   */
  async fim(idChamada: number, idsUsuarios: number[]): Promise<void> {
    try {
      const alvos = await this.aparelhos(idsUsuarios, false);
      const dados = { type: 'interfone_fim', id: String(idChamada) };
      await Promise.all(
        alvos
          .filter((a) => (a.plataforma ?? '').toLowerCase() === 'android' && (a.interfone_versao ?? 0) >= INTERFONE_VERSAO_APP)
          .map((a) => this.notifications.enviarDados(a.fcm_token, dados).catch(() => undefined)),
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: fim da chamada ${idChamada} falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * Pedido do portão aos moradores da unidade (exceto quem desligou o interfone). App com a tela do
   * pedido (interfone_versao >= INTERFONE_VERSAO_PEDIDO), Android e iPhone: alerta com os dados
   * `interfone_pedido` (com o app aberto ele abre a tela de Autorizar/Negar; fechado, o toque no aviso abre).
   * Nunca VoIP: não é ligação. App antigo (sem a tela) → alerta comum, sem tipo, pedindo para
   * atualizar. `ids` = usuários em que o pedido saiu num app com a tela; `alcance` = aparelhos
   * alcançados (com a tela / antigos).
   */
  async pedido(
    idPedido: number,
    idsUsuarios: number[],
    dados: DadosPedidoPush,
  ): Promise<{ ids: number[]; alcance: { apps: number; antigos: number } }> {
    const saiu = new Set<number>();
    const alcance = { apps: 0, antigos: 0 };
    try {
      const alvos = await this.aparelhos(idsUsuarios, true);
      // Auditoria 01/12 B13: documento dito no motivo não vai inteiro ao celular (o telefone fica).
      const motivo = mascararDocumentosNoTexto(dados.motivo) ?? '';
      const conteudo: Record<string, string> = {
        type: 'interfone_pedido',
        id: String(idPedido),
        id_chamada: String(dados.id_chamada),
        unidade: dados.unidade ?? '',
        condominio: dados.condominio ?? '',
        portao: dados.portao ?? '',
        nome: dados.nome ?? '',
        // C16 (12/12): o app das lojas não lê `esperado` — a tela do pedido mostra o motivo com o selo do servidor.
        motivo: motivoComSelo(motivo, dados.esperado_hoje === true) ?? '',
        ...(dados.esperado_hoje === true ? { motivo_sem_selo: motivo } : {}),
        tipo: dados.tipo ?? '',
        foto_url: dados.foto_url ?? '',
        // Dados do FCM são texto: 'true' | 'false'.
        cadastrar: dados.cadastrar === true ? 'true' : 'false',
        documento: dados.documento ?? '',
        empresa: dados.empresa ?? '',
        consentimento_rosto: typeof dados.consentimento_rosto === 'boolean' ? String(dados.consentimento_rosto) : '',
        esperado: dados.esperado_hoje === true ? 'true' : 'false',
      };
      const titulo = TITULO_PEDIDO[dados.tipo] ?? TITULO_PEDIDO['outro'];
      // Revisão 12/12: o selo vem antes do nome — o motivo ditado (entre parênteses, no fim) não chega a ele.
      const selo = dados.esperado_hoje === true ? `${SELO_CONVITE_HOJE}: ` : '';
      const texto = `${selo}${dados.nome} pede para entrar${motivo ? ` (${motivo})` : ''}. Toque para responder.`;
      const antigo = `Visitante no portão: ${dados.nome}. Atualize o app Prestare para responder.`;
      // Card ao vivo (12/12): app que desenha o card do portão (card_versao >= 3) recebe o card com
      // AUTORIZAR/NEGAR no lugar do aviso; o aviso de hoje é a reserva dele (sem confirmação em 10 s
      // ou abertura que falha). Os outros aparelhos seguem abaixo, como antes.
      const comCard = await this.abrirCardDoPedido(idPedido, alvos, dados, { titulo, corpo: texto, dados: conteudo });
      for (const a of alvos) {
        if (!comCard.has(a.fcm_token)) continue;
        saiu.add(a.id_user);
        alcance.apps++;
      }
      await Promise.all(
        alvos.filter((a) => !comCard.has(a.fcm_token)).map(async (a) => {
          try {
            const plataforma = (a.plataforma ?? '').toLowerCase();
            const comTela = (a.interfone_versao ?? 0) >= INTERFONE_VERSAO_PEDIDO;
            if (comTela && (plataforma === 'android' || plataforma === 'ios')) {
              // Alerta com os dados nos dois: no Android, push só de dados com o app em segundo plano ou
              // fechado roda num isolate sem navegador e a tela não abre; o alerta o sistema mostra, e o
              // toque abre a tela (handleNotificationNavigation). Com o app aberto, o onMessage abre direto.
              if (await this.notifications.enviarParaAparelho(a.fcm_token, titulo, texto, conteudo)) {
                saiu.add(a.id_user);
                alcance.apps++;
              }
            } else if (await this.notifications.enviarParaAparelho(a.fcm_token, 'Interfone', antigo)) {
              // App sem a tela do pedido (interfone v1 ou sem interfone): só o aviso, sem tipo.
              alcance.antigos++;
            }
          } catch (e: any) {
            this.logger.warn(`Interfone: pedido ${idPedido} no aparelho do usuário ${a.id_user} falhou: ${e?.message ?? e}`);
          }
        }),
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: push do pedido ${idPedido} falhou: ${e?.message ?? e}`);
    }
    return { ids: [...saiu].sort((x, y) => x - y), alcance };
  }

  /** Abre o card ao vivo do pedido; devolve os tokens que ficaram com ele. Nunca lança. */
  private async abrirCardDoPedido(
    idPedido: number,
    alvos: Aparelho[],
    dados: DadosPedidoPush,
    reserva: { titulo: string; corpo: string; dados: Record<string, string> },
  ): Promise<Set<string>> {
    if (!this.cardAoVivo || !dados.card || !alvos.length) {
      // Teste real 14/12: o card não saiu sem rastro; isto separa "sem o serviço" de "o aparelho não desenha".
      if (alvos.length) this.logger.warn(`Interfone: pedido ${idPedido} sem card (${!this.cardAoVivo ? 'sem o serviço do card' : 'sem dados do card'})`);
      return new Set();
    }
    try {
      return await this.cardAoVivo.abrirPortao(
        {
          id: idPedido,
          nome: dados.nome ?? '',
          tipoTexto: tipoDoPedidoPortao(dados.tipo),
          bloco: dados.card.bloco,
          apto: dados.card.apto,
          solicitadoEm: dados.card.solicitadoEm,
          idCondominio: dados.card.idCondominio,
          fotoOrigem: dados.card.fotoOrigem,
        },
        [...new Set(alvos.map((a) => a.id_user))],
        reserva,
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: card do pedido ${idPedido} não abriu (vai o aviso): ${e?.message ?? e}`);
      return new Set();
    }
  }

  /**
   * Fecha a tela do pedido nos outros celulares (alguém respondeu ou o pedido expirou): dados
   * `interfone_pedido_fim` nos aparelhos com a tela do pedido, Android e iPhone (no iPhone chega com
   * o app aberto; fechado, a tela consulta o estado ao abrir).
   */
  async pedidoFim(idPedido: number, idsUsuarios: number[]): Promise<void> {
    try {
      const alvos = await this.aparelhos(idsUsuarios, false);
      const dados = { type: 'interfone_pedido_fim', id: String(idPedido) };
      await Promise.all(
        alvos
          .filter((a) => ['android', 'ios'].includes((a.plataforma ?? '').toLowerCase()) && (a.interfone_versao ?? 0) >= INTERFONE_VERSAO_PEDIDO)
          .map((a) => this.notifications.enviarDados(a.fcm_token, dados).catch(() => undefined)),
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: fim do pedido ${idPedido} falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * 14/12 (spec 2026-12-14-ia-convite-pin): o convidado entrou pelo PIN do convite (a portaria virtual conferiu) — os
   * moradores só ficam sabendo; não há o que responder. Aviso simples, sem `type`: com o app aberto, o tipo do pedido
   * abriria a tela do pedido sozinho para algo já resolvido.
   */
  async entrouPeloConvite(idsUsuarios: number[], nome: string, idPedido: number): Promise<void> {
    try {
      // Revisão final 14/12 (minor 12): aviso, não toque — vai também a quem desligou o interfone.
      const alvos = await this.aparelhos(idsUsuarios, false);
      const quem = (nome || '').trim() || 'O convidado';
      await Promise.all(
        alvos.map((a) => this.notifications.enviarParaAparelho(a.fcm_token, 'Entrada pelo convite', `${quem} entrou pelo PIN do convite.`).catch(() => undefined)),
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: aviso da entrada pelo convite (pedido ${idPedido}) falhou: ${e?.message ?? e}`);
    }
  }

  /** Push comum "Chamada perdida do portão às HH:MM". */
  async perdida(idChamada: number, idsUsuarios: number[], hora: string): Promise<void> {
    try {
      const alvos = await this.aparelhos(idsUsuarios, true);
      const dados = { type: 'interfone_perdida', id: String(idChamada) };
      await Promise.all(
        alvos.map((a) =>
          this.notifications
            .enviarParaAparelho(a.fcm_token, 'Interfone', `Chamada perdida do portão às ${hora}`, dados)
            .catch(() => undefined),
        ),
      );
    } catch (e: any) {
      this.logger.warn(`Interfone: aviso de chamada perdida ${idChamada} falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * Aparelhos dos usuários, um por token. Usuário deslogado (Users.fcm_token
   * null) fica de fora, como no resto dos pushes; quem ainda não tem registro
   * em Users_Devices recebe no token antigo (tratado como app sem interfone).
   */
  private async aparelhos(idsUsuarios: number[], soQuemRecebe: boolean): Promise<Aparelho[]> {
    const ids = [...new Set(idsUsuarios.filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) return [];
    const usuarios: { id: number; fcm_token: string | null }[] = await this.prisma.users.findMany({
      where: { id: { in: ids }, ...(soQuemRecebe ? { interfone_receber: 1 } : {}) },
      select: { id: true, fcm_token: true },
    });
    const ativos = usuarios.filter((u) => !!u.fcm_token);
    if (!ativos.length) return [];
    const registros: Aparelho[] = await this.prisma.users_Devices.findMany({
      where: { id_user: { in: ativos.map((u) => u.id) } },
      select: { id_user: true, fcm_token: true, plataforma: true, voip_token: true, interfone_versao: true },
    });
    const vistos = new Set<string>();
    const alvos: Aparelho[] = [];
    for (const u of ativos) {
      const doUsuario = registros.filter((a) => a.id_user === u.id && a.fcm_token);
      if (!doUsuario.length) {
        doUsuario.push({ id_user: u.id, fcm_token: u.fcm_token as string, plataforma: null, voip_token: null, interfone_versao: 0 });
      }
      for (const a of doUsuario) {
        if (vistos.has(a.fcm_token)) continue;
        vistos.add(a.fcm_token);
        alvos.push(a);
      }
    }
    return alvos;
  }
}
