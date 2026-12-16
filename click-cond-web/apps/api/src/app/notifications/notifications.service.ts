import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { promoverAparelhoMaisRecente } from './aparelho-principal.util';
import { mensagemDoAlarme, CargaAlarme, CargaFimAlarme, OpcoesAlarme } from '../plantao/alarme-cargas';

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);
  private enabled = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    try {
      // 1) Tenta credenciais via env (FIREBASE_SERVICE_ACCOUNT_JSON em base64 ou JSON puro).
      const envCred = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      if (envCred && envCred.trim().length > 0) {
        let parsed: admin.ServiceAccount;
        try {
          const raw = envCred.trim().startsWith('{')
            ? envCred
            : Buffer.from(envCred, 'base64').toString('utf-8');
          parsed = JSON.parse(raw);
        } catch {
          this.logger.warn('FIREBASE_SERVICE_ACCOUNT_JSON inválido. Notificações push desativadas.');
          return;
        }
        admin.initializeApp({ credential: admin.credential.cert(parsed) });
        this.enabled = true;
        this.logger.log('Firebase Admin SDK inicializado (env credentials).');
        return;
      }

      // 2) Arquivo de credencial FORA da pasta servida: dist/assets é público na
      // raiz do site (main.ts), então o antigo assets/firebase-service-account.json
      // ia no pacote e ficava a um bypass de filtro de ser baixado.
      const caminhoCred = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
      if (!caminhoCred) {
        this.logger.warn(
          'Notificações push desativadas (defina FIREBASE_SERVICE_ACCOUNT_JSON ou FIREBASE_SERVICE_ACCOUNT_PATH).',
        );
        return;
      }
      const serviceAccountPath = path.resolve(caminhoCred);
      const pastaPublica = path.resolve(__dirname, 'assets') + path.sep;
      if (serviceAccountPath.startsWith(pastaPublica)) {
        this.logger.warn(
          'FIREBASE_SERVICE_ACCOUNT_PATH aponta para a pasta pública assets/. Notificações push desativadas.',
        );
        return;
      }
      if (!fs.existsSync(serviceAccountPath)) {
        this.logger.warn(`Notificações push desativadas (${serviceAccountPath} ausente).`);
        return;
      }

      admin.initializeApp({ credential: admin.credential.cert(serviceAccountPath) });
      this.enabled = true;
      this.logger.log('Firebase Admin SDK inicializado (file credentials).');
    } catch (error: any) {
      this.logger.warn(`Notificações push desativadas: ${error?.message ?? error}`);
    }
  }

  /**
   * Envia para TODOS os aparelhos do dono deste token, não só para ele.
   *
   * Os pontos de envio espalhados pelo sistema passam o `Users.fcm_token`, que
   * guarda um token só — quem tinha dois celulares na mesma conta recebia
   * apenas no último que abriu o app. Em vez de mudar os ~20 chamadores, o
   * fan-out acontece aqui: o token recebido identifica o usuário em
   * `Users_Devices` e a notificação sai para todos os aparelhos dele.
   *
   * Se o token não estiver na tabela (aparelho que ainda não reabriu o app
   * desde a migração), envia só para ele — nunca menos do que o comportamento
   * anterior.
   */
  async sendPushNotification(
    token: string,
    title: string,
    body: string,
    data?: any,
  ) {
    if (!this.enabled) return null;
    if (!token) return null;

    const destinos = await this.tokensDoMesmoDono(token);
    const resultados = await Promise.all(
      destinos.map((t) => this.enviarParaToken(t, title, body, data)),
    );
    // Devolve o primeiro envio bem-sucedido: o contrato antigo era "string do
    // message id ou null", e há chamadores que só checam se deu certo.
    return resultados.find((r) => r !== null) ?? null;
  }

  /**
   * Envia um push e devolve o ERRO do FCM em vez de engoli-lo.
   *
   * O caminho normal registra a falha no log e segue — o que é certo para o
   * uso real, e péssimo para diagnóstico: "não chegou a notificação" pode ser
   * credencial, token morto, APNs não configurado ou app errado no Firebase, e
   * todos são silenciosos do lado de fora. Aqui a resposta volta ao chamador.
   */
  async enviarDiagnostico(token: string, title: string, body: string) {
    if (!this.enabled) {
      return { ok: false, etapa: 'firebase', erro: 'Firebase Admin desativado (credencial ausente ou inválida)' };
    }
    try {
      const id = await admin.messaging().send(this.alertaDeDiagnostico(token, title, body));
      return { ok: true, messageId: id };
    } catch (error: any) {
      return {
        ok: false,
        etapa: 'envio',
        codigo: error?.errorInfo?.code ?? error?.code ?? null,
        erro: error?.message ?? String(error),
      };
    }
  }

  /** Payload do `enviarDiagnostico` (alerta com som, prioridade alta); `data` só quando vier. */
  private alertaDeDiagnostico(token: string, title: string, body: string, data?: Record<string, string>): admin.messaging.Message {
    return {
      notification: { title, body },
      token,
      ...(data ? { data } : {}),
      apns: {
        headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
        payload: { aps: { sound: 'default' } },
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'high_importance_channel',
          sound: 'default',
          priority: 'high',
          defaultSound: true,
          defaultVibrateTimings: true,
        },
      },
    };
  }

  /**
   * Aparelhos de um usuário: `Users_Devices` dele mais o `Users.fcm_token` (aparelho que ainda não
   * reabriu o app desde a tabela), sem repetir. `plataforma` nula quando o token só existe em Users.
   */
  private async aparelhosDoUsuario(idUser: number): Promise<Array<{ token: string; plataforma: string | null }>> {
    if (!idUser || !this.prisma?.isConnected) return [];
    const [devices, user] = await Promise.all([
      this.prisma.users_Devices.findMany({ where: { id_user: idUser }, select: { fcm_token: true, plataforma: true } }),
      this.prisma.users.findUnique({ where: { id: idUser }, select: { fcm_token: true } }),
    ]);
    const vistos = new Set<string>();
    const out: Array<{ token: string; plataforma: string | null }> = [];
    for (const d of devices ?? []) {
      if (!d.fcm_token || vistos.has(d.fcm_token)) continue;
      vistos.add(d.fcm_token);
      out.push({ token: d.fcm_token, plataforma: d.plataforma ?? null });
    }
    if (user?.fcm_token && !vistos.has(user.fcm_token)) out.push({ token: user.fcm_token, plataforma: null });
    return out;
  }

  /**
   * Push comum para todos os aparelhos de um usuário (pelo id, não pelo token). Token morto sai da
   * tabela (`enviarParaToken`). `aparelhos` = quantos tokens havia; `entregues` = quantos o FCM aceitou.
   */
  async enviarParaUsuario(
    idUser: number,
    titulo: string,
    corpo: string,
    data?: Record<string, string>,
  ): Promise<{ aparelhos: number; entregues: number }> {
    let aparelhos: Array<{ token: string }> = [];
    try {
      aparelhos = await this.aparelhosDoUsuario(idUser);
    } catch (e) {
      this.logger.warn(`Não foi possível listar aparelhos do usuário: ${(e as any)?.message ?? e}`);
      return { aparelhos: 0, entregues: 0 };
    }
    if (!this.enabled || aparelhos.length === 0) return { aparelhos: aparelhos.length, entregues: 0 };
    const r = await Promise.all(aparelhos.map((a) => this.enviarParaToken(a.token, titulo, corpo, data)));
    return { aparelhos: aparelhos.length, entregues: r.filter((x) => x !== null).length };
  }

  /**
   * Teste de aviso pedido pelo operador (IA de diagnóstico): aparelho por aparelho, com o payload do
   * `enviarDiagnostico` e `data.type='teste_aviso'`. Token que o FCM não reconhece sai da tabela
   * (`esquecerToken`) e volta 'morto'; Firebase desligado devolve 'desligado' sem enviar. O
   * `diagnosticarPush` do próprio usuário não muda.
   */
  async testarAparelhosDoUsuario(
    idUser: number,
    titulo: string,
    corpo: string,
  ): Promise<Array<{ plataforma: string | null; resultado: 'ok' | 'morto' | 'falha' | 'desligado' }>> {
    let aparelhos: Array<{ token: string; plataforma: string | null }> = [];
    try {
      aparelhos = await this.aparelhosDoUsuario(idUser);
    } catch (e) {
      this.logger.warn(`Não foi possível listar aparelhos do usuário: ${(e as any)?.message ?? e}`);
      return [];
    }
    if (!this.enabled) return aparelhos.map((a) => ({ plataforma: a.plataforma, resultado: 'desligado' as const }));
    return Promise.all(
      aparelhos.map(async (a) => {
        try {
          await admin.messaging().send(this.alertaDeDiagnostico(a.token, titulo, corpo, { type: 'teste_aviso' }));
          return { plataforma: a.plataforma, resultado: 'ok' as const };
        } catch (error) {
          const code = (error as any)?.errorInfo?.code ?? '';
          if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
            await this.esquecerToken(a.token);
            return { plataforma: a.plataforma, resultado: 'morto' as const };
          }
          this.logger.warn(`Falha no teste de aviso: ${(error as any)?.message ?? error}`);
          return { plataforma: a.plataforma, resultado: 'falha' as const };
        }
      }),
    );
  }

  /**
   * Push comum para UM aparelho (sem o fan-out de `sendPushNotification`).
   * O card ao vivo decide aparelho por aparelho quem recebe card e quem
   * recebe o push comum; mandar para todos duplicaria o aviso.
   */
  async enviarParaAparelho(token: string, title: string, body: string, data?: Record<string, string>) {
    if (!this.enabled || !token) return null;
    return this.enviarParaToken(token, title, body, data);
  }

  /**
   * Push só de dados, prioridade alta, para o app montar a notificação por
   * conta própria (card ao vivo no Android). Sem bloco `notification`: com
   * ele o Android exibiria uma notificação do sistema por cima da do app.
   */
  async enviarDados(
    token: string,
    data: Record<string, string>,
    ttlMs: number = 5 * 60 * 1000,
  ): Promise<'ok' | 'morto' | 'falha' | 'desligado'> {
    if (!this.enabled) return 'desligado';
    if (!token) return 'falha';
    try {
      await admin.messaging().send({ token, data, android: { priority: 'high', ttl: ttlMs } });
      return 'ok';
    } catch (error) {
      const code = (error as any)?.errorInfo?.code ?? '';
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
        await this.esquecerToken(token);
        return 'morto';
      }
      this.logger.warn(`Falha ao enviar push de dados: ${(error as any)?.message ?? error}`);
      return 'falha';
    }
  }

  /**
   * Push do alarme de plantão (ou o fim dele) para UM aparelho já escolhido pela cascata: sem o
   * fan-out de `sendPushNotification`. A carga sai de `plantao/alarme-cargas.ts`. Token morto sai da
   * tabela, como nos outros envios.
   */
  async enviarAlarme(
    token: string,
    plataforma: string | null | undefined,
    carga: CargaAlarme | CargaFimAlarme,
    opcoes: OpcoesAlarme = {},
  ): Promise<'ok' | 'morto' | 'falha' | 'desligado'> {
    if (!this.enabled) return 'desligado';
    if (!token) return 'falha';
    try {
      await admin.messaging().send(mensagemDoAlarme(token, plataforma, carga, opcoes));
      return 'ok';
    } catch (error) {
      const code = (error as any)?.errorInfo?.code ?? '';
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
        await this.esquecerToken(token);
        return 'morto';
      }
      this.logger.warn(`Falha ao enviar o alarme de plantão: ${(error as any)?.message ?? error}`);
      return 'falha';
    }
  }

  private async tokensDoMesmoDono(token: string): Promise<string[]> {
    if (!this.prisma?.isConnected) return [token];
    try {
      const device = await this.prisma.users_Devices.findUnique({
        where: { fcm_token: token },
        select: { id_user: true },
      });
      if (!device) return [token];

      // Usuário sem nenhum aparelho registrado não chega aqui (device acima).
      // Users.fcm_token nulo com aparelho registrado era sobra do logout
      // antigo, que anulava o principal mesmo quando outro aparelho seguia
      // logado: o aparelho mais recente vira o principal em vez de todos os
      // aparelhos serem apagados (F4). O logout de hoje apaga a linha do
      // aparelho que saiu.
      const user = await this.prisma.users.findUnique({
        where: { id: device.id_user },
        select: { fcm_token: true },
      });
      if (!user) return [];
      if (!user.fcm_token) {
        user.fcm_token = await promoverAparelhoMaisRecente(this.prisma, device.id_user);
        if (!user.fcm_token) return [];
      }

      const devices = await this.prisma.users_Devices.findMany({
        where: { id_user: device.id_user },
        select: { fcm_token: true },
      });
      const tokens = devices.map((d) => d.fcm_token).filter(Boolean);
      return tokens.length > 0 ? tokens : [user.fcm_token];
    } catch (e) {
      this.logger.warn(`Não foi possível listar aparelhos: ${(e as any)?.message ?? e}`);
      return [token];
    }
  }

  private async enviarParaToken(
    token: string,
    title: string,
    body: string,
    data?: any,
  ): Promise<string | null> {
    try {
      return await admin.messaging().send({
        notification: { title, body },
        token,
        data: data || {},
        // Sem estes blocos o FCM manda o padrão: no iOS, alerta sem som e
        // sujeito a ser adiado pelo sistema; no Android, prioridade normal,
        // que o Doze segura enquanto a tela está apagada. Um aviso de visita
        // na portaria não pode chegar meia hora depois.
        apns: {
          headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
          payload: { aps: { sound: 'default' } },
        },
        android: {
          priority: 'high',
          notification: {
            channelId: 'high_importance_channel',
            sound: 'default',
            priority: 'high',
            defaultSound: true,
            defaultVibrateTimings: true,
          },
        },
      });
    } catch (error) {
      const code = (error as any)?.errorInfo?.code ?? '';
      // Token que o FCM já não reconhece (app desinstalado, token expirado):
      // sai da tabela, senão fica sujando toda tentativa futura de envio.
      if (
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      ) {
        await this.esquecerToken(token);
        return null;
      }
      this.logger.warn(`Falha ao enviar push: ${(error as any)?.message ?? error}`);
      return null;
    }
  }

  private async esquecerToken(token: string) {
    if (!this.prisma?.isConnected) return;
    try {
      const dono = await this.prisma.users_Devices.findUnique({
        where: { fcm_token: token },
        select: { id_user: true },
      });
      await this.prisma.users_Devices.deleteMany({ where: { fcm_token: token } });
      await this.prisma.users.updateMany({
        where: { fcm_token: token },
        data: { fcm_token: null },
      });
      // F4: o outro aparelho do mesmo usuário assume o lugar do token morto.
      if (dono?.id_user) await promoverAparelhoMaisRecente(this.prisma, dono.id_user);
      this.logger.log('Token de push inválido removido.');
    } catch (e) {
      this.logger.warn(`Não foi possível remover token inválido: ${(e as any)?.message ?? e}`);
    }
  }

  async sendToTopic(topic: string, title: string, body: string, data?: any) {
    if (!this.enabled) return null;
    try {
      const response = await admin.messaging().send({
        notification: { title, body },
        topic,
        data: data || {},
      });
      return response;
    } catch (error) {
      this.logger.warn(`Falha ao enviar push para tópico ${topic}: ${(error as any)?.message ?? error}`);
      return null;
    }
  }

  async sendWhatsApp(phone: string, text: string) {
    const instanceId = process.env.Z_API_INSTANCE_ID;
    const token = process.env.Z_API_TOKEN;
    const clientToken = process.env.Z_API_CLIENT_TOKEN;

    if (!instanceId || !token) {
      this.logger.warn('Z-API credentials (Z_API_INSTANCE_ID / Z_API_TOKEN) missing. WhatsApp notification skipped.');
      return null;
    }

    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.length > 0 && !cleanPhone.startsWith('55') && cleanPhone.length <= 11) {
      cleanPhone = '55' + cleanPhone;
    }

    if (cleanPhone.length < 10) {
      this.logger.warn(`Invalid phone number format for WhatsApp: ${phone}`);
      return null;
    }

    try {
      const url = `https://api.z-api.io/instances/${instanceId}/token/${token}/send-text`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(clientToken ? { 'Client-Token': clientToken } : {}),
        },
        body: JSON.stringify({
          phone: cleanPhone,
          message: text,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.warn(`Z-API WhatsApp send error status ${response.status}: ${errorText}`);
        return null;
      }

      const resData = await response.json();
      this.logger.log(`WhatsApp notification sent to ${cleanPhone} successfully.`);
      return resData;
    } catch (error: any) {
      this.logger.error(`Failed to send WhatsApp message via Z-API: ${error?.message ?? error}`);
      return null;
    }
  }
}
