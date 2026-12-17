import { ForbiddenException, Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PREFIXOS_FOTO_MORADOR, StorageService } from '../common/storage/storage.service';
import type { FacialService } from '../facial/facial.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { idUsuarioDoToken } from '../auth/usuario-do-token.util';
import { usuarioTemVinculoEmOutroCondominio } from '../common/vinculos-usuario.util';

/**
 * Versão do texto de privacidade vigente.
 *
 * Trocou o texto de forma relevante, troca isto: quem aceitou a versão
 * anterior vê a tela de novo. Sem versão, "aceitei" é uma afirmação sobre um
 * texto que ninguém sabe mais qual era.
 *
 * 2026-11: portaria virtual do interfone (voz do visitante processada pela AWS nos EUA). C06
 * (12/12): o comentário dizia que a biometria desse visitante era "autorizada pelo morador" — é o
 * próprio visitante quem autoriza, por voz (política, seções 5 e 9). A declaração colhida pela voz
 * grava a versão das perguntas que ele ouviu (VERSAO_PERGUNTAS_CONSENTIMENTO do serviço de voz),
 * não esta.
 */
export const POLITICA_VERSAO = '2026-11';

export type TipoConsentimento = 'privacidade' | 'biometria';

/**
 * `Moradores.face_sync_error` da linha cuja biometria o operador revogou naquele condomínio. A recusa
 * global não é gravada (é do titular), então é esta marca que impede o `syncMorador` e o
 * `syncReservaArea` de matricular o rosto de novo ali até uma nova resposta do titular (`registrar`,
 * que a limpa: "sim" libera, "não" vira recusa global). Com ela, `pendentes` pede o aceite de novo.
 * `face_sync_status` segue `'revoked'` para as telas.
 */
export const REVOGADO_PELO_OPERADOR = 'revogado_pelo_operador';

/**
 * Último registro de biometria de cada titular (a regra de `autorizouBiometria`), numa consulta só.
 * Só leitura. Quem não tem registro não entra no mapa (conta como não autorizado). Lança se a
 * leitura falhar: quem chama decide se o aviso cai ou não.
 */
export async function lerBiometriaAutorizada(
  prisma: Pick<PrismaService, 'consentimentos'>,
  ids: Array<number | null | undefined>,
): Promise<Map<number, boolean>> {
  const unicos = [...new Set(ids.filter((v): v is number => v != null).map(Number))];
  const out = new Map<number, boolean>();
  if (unicos.length === 0) return out;
  const rows = await prisma.consentimentos.findMany({
    where: { id_user: { in: unicos }, tipo: 'biometria' },
    orderBy: [{ registrado_em: 'desc' }, { id: 'desc' }],
    select: { id_user: true, aceito: true },
  });
  // id_user é anulável (prova guardada de conta excluída), mas o filtro por `in` nunca devolve NULL.
  for (const r of rows) if (r.id_user != null && !out.has(r.id_user)) out.set(r.id_user, r.aceito === 1);
  return out;
}

/**
 * Consentimento LGPD do titular.
 *
 * Tabela append-only: a revogação é um registro novo, nunca a edição do
 * anterior (Art. 8º, §5º). O estado atual é a linha mais recente por
 * (usuário, tipo).
 */
@Injectable()
export class ConsentimentosService {
  private readonly logger = new Logger(ConsentimentosService.name);
  /**
   * Quanto a requisição de revogação espera a remoção dos rostos antes de responder
   * 'pending_removal' e deixar o resto em segundo plano (ver revogarBiometria). Folga para os 60 s
   * do ALB. Campo de instância para os testes.
   */
  esperaRespostaRevogacaoMs = 20_000;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(
      forwardRef(() => {
        // Lazy require em tempo de execução para evitar TDZ por import circular
        const { FacialService } = require('../facial/facial.service');
        return FacialService;
      }),
    )
    private readonly facial: FacialService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  /** Avisa a coleção de rostos que o morador saiu (sem lançar; dublês antigos do FacialService não têm o método). */
  private avisarColecaoRemover(idMorador: number): void {
    try {
      if (typeof this.facial?.avisarPessoaMudou === 'function') {
        this.facial.avisarPessoaMudou('morador', Number(idMorador), { excluido: true });
      }
    } catch (e: any) {
      this.logger.warn(`Coleção de rostos não avisada da revogação do morador ${idMorador}: ${e?.name ?? 'Error'}`);
    }
  }

  /** Expõe o PrismaService para os controllers do módulo quando necessário */
  get prismaClient(): PrismaService {
    return this.prisma;
  }

  private idDoUsuario(user: JwtPayload): number {
    // Users.id real: no token da portaria-web o `sub` é o id do operador em
    // Funcionarios_Portaria, e as rotas "do próprio usuário" revogavam a
    // biometria (e tiravam o rosto do terminal) do morador de mesmo número.
    const id = idUsuarioDoToken(user);
    if (!id) throw new ForbiddenException('Sessão sem usuário.');
    return id;
  }

  /** Último registro de um tipo, ou null se nunca houve. */
  private async ultimo(idUser: number, tipo: TipoConsentimento) {
    return this.prisma.consentimentos.findFirst({
      where: { id_user: idUser, tipo },
      orderBy: { registrado_em: 'desc' },
    });
  }

  /**
   * O que falta aceitar. O app chama no login e no bootstrap — este segundo
   * porque quem entra por auto-login nunca passa pela tela de login e, sem
   * ele, jamais veria o aceite.
   */
  async pendentes(user: JwtPayload) {
    const s = await this.situacaoBiometria(this.idDoUsuario(user));
    return {
      precisaAceitar: s.precisaAceitar,
      versao: POLITICA_VERSAO,
      biometria: { respondida: s.respondida, aceita: s.aceita },
    };
  }

  /**
   * A regra do `pendentes`, por Users.id (a IA de diagnóstico consulta a situação de outra pessoa):
   * `precisaAceitar` = o app vai mostrar a tela de aceite no próximo login/bootstrap.
   */
  async situacaoBiometria(
    idUser: number,
  ): Promise<{ precisaAceitar: boolean; respondida: boolean; aceita: boolean; revogadaPeloOperador: boolean }> {
    const privacidade = await this.ultimo(idUser, 'privacidade');

    // Só o aceite de privacidade bloqueia. A biometria é opcional por
    // exigência do Art. 8º, §3º (consentimento livre): se recusá-la impedisse
    // o uso do app, seria condição de uso, não consentimento.
    const biometria = await this.ultimo(idUser, 'biometria');

    // Biometria revogada pelo operador em algum condomínio: o aceite global segue 1, mas o rosto só
    // volta com uma nova resposta do titular — então a tela de aceite precisa aparecer (o app só a
    // mostra com precisaAceitar). A resposta, sim ou não, passa a valer e tira a marca (registrar).
    const revogadaPeloOperador =
      (await this.prisma.moradores.count({
        where: { id_user: idUser, face_sync_error: REVOGADO_PELO_OPERADOR },
      })) > 0;

    const precisaAceitar =
      !privacidade ||
      privacidade.aceito !== 1 ||
      privacidade.versao !== POLITICA_VERSAO ||
      revogadaPeloOperador;

    return {
      precisaAceitar,
      // Perguntamos de novo quando a versão muda, mas sem bloquear.
      respondida: !revogadaPeloOperador && !!biometria && biometria.versao === POLITICA_VERSAO,
      aceita: !revogadaPeloOperador && biometria?.aceito === 1,
      revogadaPeloOperador,
    };
  }

  /**
   * Grava o aceite. Sempre INSERT — nunca UPDATE.
   *
   * `privacidade: false` também é gravado: a recusa é um fato com
   * consequência (o app desloga) e precisa constar no histórico.
   */
  async registrar(user: JwtPayload, dados: { privacidade: boolean; biometria: boolean }) {
    const idUser = this.idDoUsuario(user);
    const registrado_em = new Date();

    await this.prisma.consentimentos.createMany({
      data: [
        {
          id_user: idUser,
          tipo: 'privacidade',
          versao: POLITICA_VERSAO,
          aceito: dados.privacidade ? 1 : 0,
          registrado_em,
        },
        {
          id_user: idUser,
          tipo: 'biometria',
          versao: POLITICA_VERSAO,
          aceito: dados.biometria ? 1 : 0,
          registrado_em,
        },
      ],
    });

    // A resposta do titular, posterior à revogação do operador, passa a valer nos cadastros que ele
    // tinha revogado (R5b): "sim" desbloqueia; "não" vira a recusa global gravada acima, que bloqueia
    // em todo condomínio até um novo "sim". Sem a marca, a tela de aceite não é pedida a cada login.
    await this.prisma.moradores.updateMany({
      where: { id_user: idUser, face_sync_error: REVOGADO_PELO_OPERADOR },
      data: { face_sync_error: null },
    });

    this.logger.log(
      `Consentimento ${POLITICA_VERSAO} do usuário ${idUser}: ` +
        `privacidade=${dados.privacidade}, biometria=${dados.biometria}`,
    );

    // Aceite de biometria sobe o rosto na hora, sem esperar o ciclo de 30–60 min. Não bloqueia a
    // resposta e nunca faz o registro falhar. Revogação não envia nada.
    if (dados.biometria) void this.enviarRostosAposAceite(idUser);

    return { ok: true, versao: POLITICA_VERSAO };
  }

  /**
   * Tela "Reconhecimento facial" do app (Task 9, 16/12): o titular autoriza ou revoga só a biometria,
   * a qualquer momento, sem regravar a privacidade (o `registrar` grava as duas juntas e só roda na tela
   * de aceite, que só aparece quando o app vai perguntar).
   *
   * - `true`: grava o aceite (append-only), tira a marca de revogação do operador (a resposta nova do
   *   titular passa a valer, como no `registrar`) e sobe os rostos em segundo plano.
   * - `false`: a mesma revogação do titular de `POST /consentimentos/revogar-biometria` (recusa global,
   *   rosto fora dos faciais, foto apagada do banco e do storage).
   */
  async responderBiometria(user: JwtPayload, aceito: boolean): Promise<{ ok: true; aceita: boolean }> {
    const idUser = this.idDoUsuario(user);
    if (!aceito) {
      await this.revogarBiometria(user);
      return { ok: true, aceita: false };
    }

    await this.prisma.consentimentos.create({
      data: { id_user: idUser, tipo: 'biometria', versao: POLITICA_VERSAO, aceito: 1, registrado_em: new Date() },
    });
    await this.prisma.moradores.updateMany({
      where: { id_user: idUser, face_sync_error: REVOGADO_PELO_OPERADOR },
      data: { face_sync_error: null },
    });
    this.logger.log(`Biometria ${POLITICA_VERSAO} autorizada pelo usuário ${idUser} na tela Reconhecimento facial.`);
    void this.enviarRostosAposAceite(idUser);
    return { ok: true, aceita: true };
  }

  /** Envia o rosto de cada cadastro de morador do usuário; qualquer falha vira só log. */
  private async enviarRostosAposAceite(idUser: number): Promise<void> {
    try {
      const moradores = await this.prisma.moradores.findMany({
        where: { id_user: idUser },
        select: { id: true, face_sync_status: true },
      });
      for (const m of moradores) {
        try {
          // Cadastrado antes do aceite (foto sem avaliação, `sem_base`): avalia a foto e envia recortada.
          // Já `synced` (re-aceite por política nova): reenvio simples, sem virar avaliação em massa.
          if (m.face_sync_status !== 'synced') await this.facial.syncDepoisDeFotoNova('morador', m.id);
          else await this.facial.syncMorador(m.id);
        } catch (e: any) {
          this.logger.warn(`Envio do rosto do morador ${m.id} após o aceite falhou: ${e?.message ?? e}`);
        }
      }
    } catch (e: any) {
      this.logger.warn(`Envio dos rostos após o aceite do usuário ${idUser} falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * Último registro de biometria de cada titular (mesma regra de `autorizouBiometria`).
   * Só leitura. Quem não tem registro não entra no mapa (conta como não autorizado).
   */
  async biometriaAutorizadaPorUsuario(ids: number[]): Promise<Map<number, boolean>> {
    return lerBiometriaAutorizada(this.prisma, ids);
  }

  /**
   * C11 (12/12): depois de gravar a declaração de biometria de um terceiro, reavalia o rosto dele nos
   * terminais na hora — revogar tem de tirar o rosto (art. 8º §5º e 18 IX); antes era só um INSERT e
   * o rosto seguia abrindo o portão. A fonte vem explícita da tela porque o par (tipo 'prestador', id)
   * pode ser de Prestadores_servico ou de Pessoas. Só mexe em cadastro do condomínio da rota. Nunca
   * lança: a declaração já está gravada e o tick de sincronização re-tenta.
   */
  async sincronizarRostoDoTerceiro(
    idCondominio: number,
    fonte: 'prestador_servico' | 'pessoa',
    idPessoa: number,
  ): Promise<void> {
    try {
      if (!this.prisma.isConnected || !Number.isInteger(idPessoa) || idPessoa <= 0) return;
      if (fonte === 'prestador_servico') {
        const p = await this.prisma.prestadores_servico.findUnique({ where: { id: idPessoa }, select: { id_condominio: true } });
        if (p?.id_condominio !== idCondominio) return;
        await this.facial.syncPrestadorServico(idPessoa);
      } else if (fonte === 'pessoa') {
        const p = await this.prisma.pessoas.findUnique({ where: { id: idPessoa }, select: { id_condominio: true } });
        if (p?.id_condominio !== idCondominio) return;
        await this.facial.syncPessoa(idPessoa);
      }
    } catch (e: any) {
      this.logger.warn(`Rosto do terceiro ${fonte} ${idPessoa} não ressincronizado agora (o tick re-tenta): ${e?.message ?? e}`);
    }
  }

  /**
   * Revoga o consentimento de biometria facial do titular.
   *
   * 1. Grava novo registro append-only com `aceito: 0`.
   * 2. Localiza todos os moradores vinculados ao usuário.
   * 3. Chama `facial.unsyncMorador` para cada morador com face_id.
   * 4. Se todos os aparelhos removeram com sucesso: face_id = null, face_sync_status = 'revoked'.
   * 5. Se algum aparelho falhou (offline): face_sync_status = 'pending_removal' (preserva face_id para retry).
   * 6. Os passos 3–5 que passarem de `esperaRespostaRevogacaoMs` terminam em segundo plano e a resposta
   *    sai com status 'pending_removal' (a recusa e a marca do operador já estão gravadas).
   *
   * Com `idCondominio` (operador): age só nos moradores desse condomínio, não grava a recusa (1), só
   * limpa a foto em Users se a conta não é de outro condomínio e só apaga do storage a foto que mais
   * nada referencia. Cada linha desse condomínio recebe `REVOGADO_PELO_OPERADOR` em face_sync_error:
   * o rosto não é matriculado de novo ali até um novo aceite de biometria do titular.
   */
  async revogarBiometria(target: JwtPayload | number, operadorNome?: string, idCondominio?: number) {
    const idUser = typeof target === 'number' ? target : this.idDoUsuario(target);
    const registrado_em = new Date();
    // Operador (síndico/portaria) só administra o cadastro do condomínio dele. A recusa global e os
    // cadastros de outros condomínios são do titular (POST /consentimentos/revogar-biometria).
    const escopo = idCondominio != null ? Number(idCondominio) : null;

    // 1. Histórico LGPD: novo registro com aceito = 0 — só na revogação do próprio titular.
    if (escopo == null) {
      await this.prisma.consentimentos.create({
        data: {
          id_user: idUser,
          tipo: 'biometria',
          versao: POLITICA_VERSAO,
          aceito: 0,
          registrado_em,
        },
      });
    }

    this.logger.log(
      `Biometria facial revogada para usuário ${idUser}` +
        (escopo != null ? ` no condomínio ${escopo}` : '') +
        ` por ${operadorNome ?? 'próprio titular'}.`,
    );

    // 2. Localiza moradores vinculados
    const moradores = await this.prisma.moradores.findMany({
      where: { id_user: idUser, ...(escopo != null && { id_condominio: escopo }) },
    });

    let allRemoved = true;
    const fotos = new Set<string>();
    // Operador: sem recusa global, a marca na linha é o que impede o recadastro do rosto aqui (R5b).
    const marcaOperador = escopo != null ? REVOGADO_PELO_OPERADOR : null;
    // Uma linha: remove o rosto (se houver) e grava o estado final. Devolve false se a remoção não
    // chegou a todos os aparelhos (fica 'pending_removal' para o retry).
    const revogarLinha = async (m: any): Promise<boolean> => {
      if (m.foto_pessoa) fotos.add(m.foto_pessoa);
      if (m.face_id && m.id_condominio) {
        const ok = await this.facial.unsyncMorador(m.id, m.face_id, m.id_condominio);
        if (ok) {
          await this.prisma.moradores.update({
            where: { id: m.id },
            data: {
              face_id: null,
              face_sync_status: 'revoked',
              face_sync_error: marcaOperador,
              foto_pessoa: null,
            },
          });
          return true;
        }
        await this.marcarRemocaoPendente(m.id, marcaOperador);
        return false;
      }
      if (marcaOperador) {
        // Sem rosto no aparelho: a foto (se houver) sai do banco e a linha fica bloqueada mesmo assim.
        await this.prisma.moradores.update({
          where: { id: m.id },
          data: { foto_pessoa: null, face_sync_status: 'revoked', face_sync_error: marcaOperador },
        });
      } else if (m.foto_pessoa) {
        // Foto guardada mas nunca enrolada (sem face_id): sai do banco também.
        await this.prisma.moradores.update({ where: { id: m.id }, data: { foto_pessoa: null } });
      }
      // I1a (revisão final da Entrega C): a coleção de rostos não depende de face_id (indexa pela varredura e pelos
      // sync, mesmo sem o rosto ter chegado ao terminal). Sem unsync, ninguém a avisaria: remove na hora.
      this.avisarColecaoRemover(m.id);
      return true;
    };
    // A marca vai ANTES da remoção (Q1): um sync em voo da mesma pessoa relê a linha antes de
    // enfileirar o update e, vendo a marca, segue para a remoção em vez de devolver o rosto. Gravada
    // aqui, na requisição, junto com a recusa: o que vem depois pode terminar em segundo plano.
    for (const m of moradores) {
      if (m.foto_pessoa) fotos.add(m.foto_pessoa);
      if (marcaOperador && (m.face_id || m.foto_pessoa)) {
        await this.prisma.moradores.update({ where: { id: m.id }, data: { face_sync_error: marcaOperador } });
      }
    }

    // Remoção sob o lock de cada morador + limpeza das fotos. Cada linha pode esperar até 30 s pela
    // vaga do lock e, em sequência, 2–3 linhas passavam dos 60 s do ALB (504). A requisição espera só
    // `esperaRespostaRevogacaoMs`; passou disso, responde 'pending_removal' e o resto termina em
    // segundo plano (a recusa/marca já gravadas e o 'pending_removal' das linhas cobrem a falha).
    const processar = async (): Promise<boolean> => {
      for (const m of moradores) {
        if (typeof this.facial.comLockDoMorador !== 'function') {
          if (!(await revogarLinha(m))) allRemoved = false;
          continue;
        }
        // Com o lock do morador (Q1): um 1º enroll em voo só grava o face_id no fim do sync; relida
        // dentro do lock, a linha já traz o rosto que ele mandou, e a remoção o tira.
        const r = await this.facial.comLockDoMorador(m.id, async () => {
          const atual = await this.prisma.moradores.findUnique({ where: { id: m.id } });
          return atual ? revogarLinha(atual) : true;
        });
        if (!r.obtido) {
          // Sync da mesma pessoa segurou o lock além da espera: não dá para confirmar a remoção. Fica
          // pendente (com a marca/recusa já gravada, o sync em voo e o tickSyncRetry removem).
          await this.marcarRemocaoPendente(m.id, marcaOperador);
          allRemoved = false;
        } else if (!r.valor) {
          allRemoved = false;
        }
      }

      // O banco só guardava o LINK: o objeto (public-read) seguia no storage para quem já tinha a URL.
      // Users.photo/profile_image recebem a mesma URL no cadastro; apagado o objeto, apontariam para nada.
      if (fotos.size > 0) {
        const urls = [...fotos];
        // Revogação só deste condomínio: Users é global — se a conta também é de outro condomínio, a foto
        // dela fica como está; se é só daqui, sai como na revogação do titular.
        const limparConta =
          escopo == null || !(await usuarioTemVinculoEmOutroCondominio(this.prisma as any, idUser, escopo));
        if (limparConta) {
          await this.prisma.users.updateMany({ where: { id: idUser, photo: { in: urls } }, data: { photo: null } });
          await this.prisma.users.updateMany({ where: { id: idUser, profile_image: { in: urls } }, data: { profile_image: null } });
        }
        for (const url of urls) {
          if (escopo != null) {
            // A mesma URL pode seguir na conta ou no cadastro de outro condomínio: aí fica no storage.
            // Os cadastros daqui já foram zerados acima.
            const [naConta, emOutroCadastro] = await Promise.all([
              this.prisma.users.count({ where: { id: idUser, OR: [{ photo: url }, { profile_image: url }] } }),
              this.prisma.moradores.count({ where: { foto_pessoa: url } }),
            ]);
            if (naConta + emOutroCadastro > 0) continue;
          }
          await this.storage?.deleteUrl(url, PREFIXOS_FOTO_MORADOR).catch(() => false);
        }
      }

      return allRemoved;
    };
    const emAndamento = processar();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const prazo = new Promise<'prazo'>((ok) => {
      timer = setTimeout(() => ok('prazo'), this.esperaRespostaRevogacaoMs);
      (timer as any)?.unref?.();
    });
    const terminou = await Promise.race([emAndamento, prazo]).finally(() => clearTimeout(timer));
    if (terminou === 'prazo') {
      emAndamento.catch((e: any) =>
        this.logger.warn(`Revogação de biometria do usuário ${idUser} (segundo plano) falhou: ${e?.message ?? e}`),
      );
      this.logger.warn(
        `Revogação de biometria do usuário ${idUser}: remoção segue em segundo plano (passou de ${this.esperaRespostaRevogacaoMs} ms)`,
      );
    }

    return {
      ok: true,
      revogado: true,
      status: terminou === true ? 'revoked' : 'pending_removal',
    };
  }

  /** Remoção que não chegou a todos os aparelhos: mantém o face_id para o retry e tira a foto. */
  private async marcarRemocaoPendente(idMorador: number, marcaOperador: string | null) {
    await this.prisma.moradores.update({
      where: { id: idMorador },
      data: {
        face_sync_status: 'pending_removal',
        face_sync_error: marcaOperador ?? 'device_offline_pending_retry',
        foto_pessoa: null,
      },
    });
  }

  /**
   * O titular autorizou o uso da biometria facial?
   *
   * É isto que faz a caixa da tela valer alguma coisa. Uma caixa de
   * consentimento que o sistema ignora é PIOR que caixa nenhuma: produz
   * aparência de conformidade sem a substância.
   *
   * Responde `false` quando não há registro — ausência de consentimento não é
   * consentimento. Vale para qualquer versão aceita: quem autorizou na versão
   * anterior e ainda não respondeu a nova continua autorizado, porque revogar
   * exige ato do titular, não passagem do tempo.
   */
  async autorizouBiometria(idUser: number): Promise<boolean> {
    if (!idUser) return false;
    const ultimo = await this.ultimo(idUser, 'biometria');
    return ultimo?.aceito === 1;
  }
}
