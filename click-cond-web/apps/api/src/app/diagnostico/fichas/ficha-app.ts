import { HttpException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ContaEnvioAcesso, MoradoresService, SELECAO_CONTA_ENVIO, jaAcessouApp, modoEnvioAcesso,
} from '../../moradores/moradores.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { DESCRICAO_LOGIN_FALHA_APP, PREFIXO_LOGIN_APP } from '../../auth/mobile-auth.service';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { usuarioTemVinculoEmOutroCondominio } from '../../common/vinculos-usuario.util';
import { calcularIdade } from '../../common/idade.util';
import { INTERFONE_VERSAO_APP } from '../../interfone/interfone-push.service';
import { EnviosService, quandoBrasilia } from '../envios.service';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';
import { PRAZO_CONSULTA_MS, Resultado, comPrazo, diaHora, hora, plural, primeiroNome, textoFalha, unidadeDe, verif } from './ficha-pessoa';

const HORA_MS = 3600_000;
const DIA_MS = 24 * HORA_MS;
const FALHAS_ALERTA = 3;
const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' };
const ROTEIRO = { enviarAcesso: 'enviar-acesso-app-morador', editarMorador: 'editar-morador' } as const;
export const CORPO_TESTE = 'Se você recebeu este aviso, seu celular está pronto para os avisos do condomínio. Não precisa responder.';

/** Nomes da tela Notificações do app (lib/pages/settings/notification_settings.dart). */
const AVISOS: Array<[CampoAviso, string]> = [
  ['notif_encomendas', 'Encomendas'],
  ['notif_comunicados', 'Comunicados'],
  ['notif_ocorrencias', 'Ocorrências'],
  ['notif_visitantes', 'Visitantes'],
];
type CampoAviso = 'notif_encomendas' | 'notif_comunicados' | 'notif_ocorrencias' | 'notif_visitantes';

/** Prioridade dos achados: condomínio > idade/conta/e-mail > nunca entrou > falhas e redefinições > sem celular > avisos > app antigo. */
const P = { condominio: 0, conta: 1, uso: 2, falhas: 3, celular: 4, avisos: 5, antigo: 6 } as const;

type Conta = ContaEnvioAcesso & {
  notif_comunicados: number; notif_encomendas: number; notif_ocorrencias: number; notif_visitantes: number; interfone_receber: number;
};
interface Cadastro {
  tipo: 'morador' | 'funcionario';
  id: number;
  nome: string;
  idUser: number;
  /** Só para saber se existe e comparar com o login; nunca sai da ficha. */
  email: string | null;
  dataNascimento: Date | null;
  rotulo: string;
  textoCadastro: string;
}
interface Aparelho { fcm_token: string; plataforma: string | null; interfone_versao: number | null; voip_token: string | null; created_at: Date | null }
interface Achado { p: number; t: string }

const SELECAO_CONTA = {
  ...SELECAO_CONTA_ENVIO,
  notif_comunicados: true, notif_encomendas: true, notif_ocorrencias: true, notif_visitantes: true, interfone_receber: true,
} as const;

const diaMes = (d: Date | string) =>
  new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const nomePlataforma = (p: string | null | undefined) => {
  const x = String(p ?? '').toLowerCase();
  return x === 'ios' ? 'iPhone' : x === 'android' ? 'Android' : 'celular';
};
const lista = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
/** Texto de exceção para o operador: nunca com e-mail (o `message` do envio traz o login). */
const semEmail = (t: unknown) => String(t ?? '').replace(/[^\s@]+@[^\s@]+/g, 'o e-mail').trim();

/** Operador mínimo para o MoradoresService: só nome e o condomínio da conversa (nunca id de Users). */
function operadorDe(quem: QuemAge, idCondominio: number): JwtPayload {
  return { sub: quem.id ?? 0, nome: quem.nome, id_condominio: idCondominio };
}

/**
 * Ficha F3 — conta do app e avisos do morador (ou do funcionário da equipe do app). Só lê; as correções
 * que chegam à pessoa (link de nova senha, aviso de teste) são `confirmar` e passam pelo EnviosService
 * (teto, lock e registro). Ao modelo: nome e unidade, nunca e-mail, login ou telefone.
 */
@Injectable()
export class FichaApp implements Ficha {
  readonly id = 'app' as const;
  readonly alvos: TipoAlvo[] = ['morador', 'funcionario'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly moradores: MoradoresService,
    private readonly notifications: NotificationsService,
    private readonly envios: EnviosService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    if (alvo.id == null || !this.alvos.includes(alvo.tipo)) {
      return {
        rotulo: '',
        verificacoes: [verif('cadastro', 'Cadastro', 'nao_verificado', 'Não sei qual cadastro verificar.')],
        achados: [],
        correcoes: [ESCALAR],
      };
    }
    const idCond = ctx.idCondominio;
    const ehMorador = alvo.tipo === 'morador';
    const rCad = await comPrazo(() => this.cadastro(idCond, alvo.tipo as Cadastro['tipo'], alvo.id!), PRAZO_CONSULTA_MS);
    if (!rCad.ok || !rCad.valor) {
      const texto = `Não achei esse ${ehMorador ? 'morador' : 'funcionário'} neste condomínio.`;
      return {
        rotulo: '',
        verificacoes: [rCad.ok ? verif('cadastro', 'Cadastro', 'problema', texto) : verif('cadastro', 'Cadastro', 'nao_verificado', textoFalha(rCad, 'ler o cadastro'))],
        achados: rCad.ok ? [texto] : [],
        correcoes: [ESCALAR],
      };
    }
    const c = rCad.valor;
    const nome = primeiroNome(c.nome);
    const verificacoes: Verificacao[] = [verif('cadastro', 'Cadastro', 'ok', c.textoCadastro)];
    const achados: Achado[] = [];
    const achar = (p: number, t: string) => achados.push({ p, t });

    // 2. idade (só morador): Cláusula 8.3, mesma regra do "Enviar acesso".
    let menor = false;
    if (ehMorador) {
      if (!c.dataNascimento) {
        verificacoes.push(verif('idade', 'Idade', 'problema', 'Sem data de nascimento o acesso ao app não pode ser enviado.'));
        achar(P.conta, `${nome} está sem data de nascimento no cadastro; sem ela o acesso ao app não pode ser enviado.`);
      } else if (calcularIdade(c.dataNascimento) < 18) {
        menor = true;
        verificacoes.push(verif('idade', 'Idade', 'nao_se_aplica', 'Menor de 18 não tem conta no app; o acesso é pelo responsável (Cláusula 8.3).'));
      } else {
        verificacoes.push(verif('idade', 'Idade', 'ok', 'Maior de idade.'));
      }
    }
    if (menor) {
      const t = 'Menor de 18: sem conta no app.';
      for (const [codigo, titulo] of [
        ['email', 'E-mail'], ['conta', 'Conta do app'], ['uso', 'Uso do app'], ['condominio', 'Condomínio'],
        ['login_falhas', 'Senha errada'], ['redefinicoes', 'Nova senha'], ['aparelhos', 'Celulares'], ['avisos', 'Avisos'],
      ]) verificacoes.push(verif(codigo, titulo, 'nao_se_aplica', t));
      return {
        rotulo: c.rotulo,
        verificacoes,
        achados: [`${nome} é menor de 18 e não tem conta no app; o acesso é pelo responsável (Cláusula 8.3).`],
        correcoes: [],
      };
    }

    // Consultas independentes, em paralelo.
    const desde24h = new Date(Date.now() - DIA_MS);
    const alvoPush = { tipo: 'usuario' as const, id: c.idUser };
    const pConta = comPrazo(
      async () => (c.idUser ? ((await this.prisma.users.findUnique({ where: { id: c.idUser }, select: SELECAO_CONTA })) as unknown as Conta | null) : null),
      PRAZO_CONSULTA_MS,
    );
    const pCond = comPrazo(
      () => this.prisma.condominios.findUnique({ where: { id: idCond }, select: { nome: true, ativo: true, aprovado_em: true } }),
      PRAZO_CONSULTA_MS,
    );
    const pAparelhos = comPrazo(
      async () =>
        (c.idUser
          ? await this.prisma.users_Devices.findMany({
            where: { id_user: c.idUser },
            select: { fcm_token: true, plataforma: true, interfone_versao: true, voip_token: true, created_at: true },
            orderBy: { created_at: 'asc' },
            take: 20,
          })
          : []) as Aparelho[],
      PRAZO_CONSULTA_MS,
    );
    const pFalhas = comPrazo(
      () =>
        this.prisma.auditLog.count({
          where: {
            id_condominio: idCond, acao: 'LOGIN_FALHA', autor_tipo: 'user', autor_id: c.idUser, modulo: 'auth',
            descricao: DESCRICAO_LOGIN_FALHA_APP, created_at: { gte: desde24h },
          },
        }),
      PRAZO_CONSULTA_MS,
    );
    const pUltLogin = comPrazo(
      () =>
        this.prisma.auditLog.findFirst({
          where: {
            id_condominio: idCond, acao: 'LOGIN', autor_tipo: 'user', autor_id: c.idUser, modulo: 'auth',
            descricao: { startsWith: PREFIXO_LOGIN_APP }, created_at: { gte: new Date(Date.now() - 90 * DIA_MS) },
          },
          orderBy: { created_at: 'desc' },
          select: { created_at: true },
        }),
      PRAZO_CONSULTA_MS,
    );
    const pTetoLink = ehMorador
      ? comPrazo(() => this.envios.liberadoEm('link_senha', { tipo: 'morador', id: c.id }, idCond), PRAZO_CONSULTA_MS)
      : Promise.resolve<Resultado<Date | null>>({ ok: true, valor: null });
    const pTetoPush = comPrazo(
      async () => {
        const libera = await this.envios.liberadoEm('push_teste', alvoPush, idCond);
        return { libera, ultimo: libera ? await this.envios.ultimoEnviado('push_teste', alvoPush, idCond) : null };
      },
      PRAZO_CONSULTA_MS,
    );

    const rConta = await pConta;
    const conta = rConta.ok ? rConta.valor : null;
    const login = String(conta?.login ?? '').trim();
    const temConta = !!conta && !!login && !!conta.password;

    // Dependem da conta: caminho do "Enviar acesso" e redefinições (inclusive a do login de portaria, outro id).
    const pModo = ehMorador && temConta
      ? comPrazo(async () => {
        const [outroCondominio, portaria] = await Promise.all([
          usuarioTemVinculoEmOutroCondominio(this.prisma as any, c.idUser, idCond),
          this.prisma.funcionarios_Portaria.count({ where: { login } }),
        ]);
        return modoEnvioAcesso(conta, { outroCondominio, loginDePortaria: portaria > 0 });
      }, PRAZO_CONSULTA_MS)
      : Promise.resolve<Resultado<'link' | 'senha' | null>>({ ok: true, valor: null });
    const pRedef = comPrazo(async () => {
      const ors: Array<{ papel: string; id_conta: number }> = [];
      if (c.idUser) ors.push({ papel: 'morador', id_conta: c.idUser });
      if (!ehMorador && login) {
        const p = await this.prisma.funcionarios_Portaria.findFirst({ where: { login, id_condominio: idCond }, select: { id: true } });
        if (p) ors.push({ papel: 'funcionario', id_conta: p.id });
      }
      if (!ors.length) return [];
      return this.prisma.redefinicoes_Senha.findMany({
        where: { OR: ors, criado_em: { gte: desde24h } },
        orderBy: { criado_em: 'desc' },
        select: { criado_em: true, usado_em: true, expira_em: true },
        take: 20,
      });
    }, PRAZO_CONSULTA_MS);

    const [rCond, rAparelhos, rFalhas, rUltLogin, rTetoLink, rTetoPush, rModo, rRedef] = await Promise.all([
      pCond, pAparelhos, pFalhas, pUltLogin, pTetoLink, pTetoPush, pModo, pRedef,
    ]);

    // 3. e-mail (só morador), sem mostrar.
    if (ehMorador) {
      if (c.email) {
        verificacoes.push(verif('email', 'E-mail', 'ok', 'Tem e-mail no cadastro.'));
      } else {
        verificacoes.push(verif('email', 'E-mail', 'problema', 'Sem e-mail no cadastro, o acesso ao app não pode ser enviado.'));
        achar(P.conta, `${nome} está sem e-mail no cadastro; sem ele o acesso ao app não pode ser enviado.`);
      }
    }

    // 4. conta
    const loginEhEmail = login.includes('@');
    const loginEhDoCadastro = !!c.email && login.toLowerCase() === c.email.trim().toLowerCase();
    let vConta: Verificacao;
    if (!rConta.ok) {
      vConta = verif('conta', 'Conta do app', 'nao_verificado', textoFalha(rConta, 'ler a conta do app'));
    } else if (!temConta) {
      vConta = verif('conta', 'Conta do app', 'problema', 'Ainda não tem acesso ao app.');
      achar(P.conta, `${nome} ainda não tem acesso ao app.`);
    } else if (!loginEhEmail) {
      vConta = verif('conta', 'Conta do app', 'alerta', 'Tem conta no app, mas o login não é um e-mail.');
      if (ehMorador) achar(P.conta, `O login de ${nome} no app não é um e-mail; o link de nova senha não pode ser enviado.`);
    } else if (ehMorador && !loginEhDoCadastro) {
      vConta = verif('conta', 'Conta do app', 'alerta', 'Tem conta no app. O login é o e-mail do cadastro: não.');
      achar(P.conta, `O login de ${nome} no app não é o e-mail do cadastro; no "Esqueci a senha", ${nome} precisa digitar o e-mail com que entra no app.`);
    } else {
      vConta = verif('conta', 'Conta do app', 'ok', `Tem conta no app. O login é o e-mail do cadastro: ${loginEhDoCadastro ? 'sim' : 'não'}.`);
    }
    verificacoes.push(vConta);

    // 5. uso
    const jaEntrou = temConta && jaAcessouApp(conta);
    if (!rConta.ok) {
      verificacoes.push(verif('uso', 'Uso do app', 'nao_verificado', 'Não consegui ler a conta do app.'));
    } else if (!temConta) {
      verificacoes.push(verif('uso', 'Uso do app', 'nao_se_aplica', 'Sem conta no app.'));
    } else if (jaEntrou) {
      verificacoes.push(verif('uso', 'Uso do app', 'ok', 'Já entrou no app.'));
    } else {
      verificacoes.push(verif('uso', 'Uso do app', 'alerta', 'Nunca entrou no app.'));
      achar(P.uso, `${nome} tem conta mas nunca entrou no app.`);
    }

    // 6. condomínio
    const cond = rCond.ok ? rCond.valor : null;
    if (!rCond.ok || !cond) {
      verificacoes.push(verif('condominio', 'Condomínio', 'nao_verificado', rCond.ok ? 'Não achei o condomínio.' : textoFalha(rCond, 'ler o condomínio')));
    } else if (Number(cond.ativo) === 1) {
      verificacoes.push(verif('condominio', 'Condomínio', 'ok', 'O condomínio está ativo.'));
    } else if (!cond.aprovado_em) {
      verificacoes.push(verif('condominio', 'Condomínio', 'problema', 'O condomínio está em análise; ninguém entra no app até a Prestare ativar.'));
      achar(P.condominio, 'O condomínio está em análise; ninguém entra no app até a Prestare ativar. Chame um atendente.');
    } else {
      verificacoes.push(verif('condominio', 'Condomínio', 'problema', 'O condomínio está desativado; ninguém entra no app.'));
      achar(P.condominio, 'O condomínio está desativado; ninguém entra no app. Chame um atendente.');
    }

    // 7. senha errada no app (24 h) + último login (90 dias)
    const ultLogin = rUltLogin.ok && rUltLogin.valor ? ` Último login no app em ${diaHora(rUltLogin.valor.created_at)}.` : rUltLogin.ok ? ' Nenhum login no app nos últimos 90 dias.' : '';
    if (!rFalhas.ok) {
      verificacoes.push(verif('login_falhas', 'Senha errada', 'nao_verificado', textoFalha(rFalhas, 'contar as tentativas de login')));
    } else if (rFalhas.valor >= FALHAS_ALERTA) {
      verificacoes.push(verif('login_falhas', 'Senha errada', 'alerta', `${plural(rFalhas.valor, 'tentativa', 'tentativas')} com senha errada no app nas últimas 24 h.${ultLogin}`));
      achar(P.falhas, `${nome} errou a senha ${plural(rFalhas.valor, 'vez', 'vezes')} no app nas últimas 24 h.`);
    } else {
      const n = rFalhas.valor ? `${plural(rFalhas.valor, 'tentativa', 'tentativas')} com senha errada no app nas últimas 24 h` : 'Nenhuma senha errada no app nas últimas 24 h';
      verificacoes.push(verif('login_falhas', 'Senha errada', 'ok', `${n} (um e-mail digitado errado não aparece aqui).${ultLogin}`));
    }

    // 8. pedidos de nova senha (24 h)
    if (!rRedef.ok) {
      verificacoes.push(verif('redefinicoes', 'Nova senha', 'nao_verificado', textoFalha(rRedef, 'ler os pedidos de nova senha')));
    } else if (!rRedef.valor.length) {
      verificacoes.push(verif('redefinicoes', 'Nova senha', 'ok', 'Nenhum pedido de nova senha nas últimas 24 h.'));
    } else {
      const u = rRedef.valor[0];
      const agora = Date.now();
      const situacao = u.usado_em
        ? 'já foi usado'
        : new Date(u.expira_em).getTime() > agora
          ? `ainda vale até as ${hora(u.expira_em)}`
          : 'venceu sem ser usado';
      const n = plural(rRedef.valor.length, 'pedido', 'pedidos');
      const usado = !!u.usado_em;
      verificacoes.push(verif('redefinicoes', 'Nova senha', usado ? 'ok' : 'alerta',
        `${n} de nova senha nas últimas 24 h; o último (às ${hora(u.criado_em)}) ${situacao}.`));
      if (!usado) achar(P.falhas, `${nome} pediu nova senha nas últimas 24 h e o último link ${situacao}.`);
    }

    // 9. celulares
    let nAparelhos = 0;
    const plataformas: string[] = [];
    if (!rAparelhos.ok) {
      verificacoes.push(verif('aparelhos', 'Celulares', 'nao_verificado', textoFalha(rAparelhos, 'ler os celulares')));
    } else if (rConta.ok && !temConta && !rAparelhos.valor.length) {
      verificacoes.push(verif('aparelhos', 'Celulares', 'nao_se_aplica', 'Sem conta no app.'));
    } else {
      const devs = rAparelhos.valor;
      const tokens = new Set(devs.map((d) => d.fcm_token));
      const soEmUsers = !!String(conta?.fcm_token ?? '').trim() && !tokens.has(String(conta!.fcm_token));
      nAparelhos = devs.length + (soEmUsers ? 1 : 0);
      if (!nAparelhos) {
        verificacoes.push(verif('aparelhos', 'Celulares', 'problema', 'Nenhum celular registrado para avisos.'));
        achar(P.celular, `${nome} não tem celular registrado para avisos: peça para abrir o app, entrar na conta e permitir as notificações.`);
      } else {
        const partes: string[] = [];
        let antigos = 0;
        let iphoneSemVoip = 0;
        for (const d of devs) {
          const plat = nomePlataforma(d.plataforma);
          plataformas.push(plat);
          const extra: string[] = [];
          if (d.created_at) extra.push(`registrado em ${diaMes(d.created_at)}`);
          if ((d.interfone_versao ?? 0) < INTERFONE_VERSAO_APP) {
            antigos++;
            extra.push('app sem o interfone');
          } else {
            extra.push(`interfone v${d.interfone_versao}`);
            if (plat === 'iPhone' && !d.voip_token) {
              iphoneSemVoip++;
              extra.push('recebe a chamada do interfone como aviso, não como ligação');
            }
          }
          partes.push(`${plat} (${extra.join(', ')})`);
        }
        if (soEmUsers) partes.push('celular (registro anterior à atualização do app)');
        let texto = `${plural(nAparelhos, 'celular', 'celulares')}: ${partes.join('; ')}.`;
        if (antigos) achar(P.antigo, `O app de ${nome} está desatualizado em ${plural(antigos, 'celular', 'celulares')}: atualize o app na loja.`);
        if (iphoneSemVoip) achar(P.antigo, `No iPhone de ${nome}, a chamada do interfone chega como aviso, não como ligação.`);
        const tp = rTetoPush.ok ? rTetoPush.valor : null;
        if (tp?.libera) {
          texto += tp.ultimo
            ? ` Aviso de teste enviado ${quandoBrasilia(tp.ultimo)}; libera ${quandoBrasilia(tp.libera)}.`
            : ` O condomínio chegou ao teto de envios da hora; o aviso de teste libera ${quandoBrasilia(tp.libera)}.`;
        }
        verificacoes.push(verif('aparelhos', 'Celulares', antigos || iphoneSemVoip ? 'alerta' : 'ok', texto));
      }
    }

    // 10. avisos desligados no app
    if (!rConta.ok) {
      verificacoes.push(verif('avisos', 'Avisos', 'nao_verificado', 'Não consegui ler as preferências do app.'));
    } else if (!conta) {
      verificacoes.push(verif('avisos', 'Avisos', 'nao_se_aplica', 'Sem conta no app.'));
    } else {
      const desligados = AVISOS.filter(([campo]) => Number(conta[campo] ?? 1) === 0).map(([, n]) => n);
      if (Number(conta.interfone_receber ?? 1) === 0) desligados.push('Receber chamadas do portão');
      if (desligados.length) {
        verificacoes.push(verif('avisos', 'Avisos', 'alerta', `Desligado no app: ${lista(desligados)}.`));
        achar(P.avisos, `${nome} desligou no app: ${lista(desligados)}. Só ${nome} religa: no app, em Notificações.`);
      } else {
        verificacoes.push(verif('avisos', 'Avisos', 'ok', 'Todos os avisos estão ligados no app.'));
      }
    }

    // Funcionário da equipe: sem link pelo operador (R4); só a orientação.
    if (!ehMorador && temConta) {
      achar(P.falhas, `Para criar uma senha nova, ${nome} usa "Esqueci a senha" na tela de entrada do app.`);
    }

    // ---------------------------------------------------------------- correções
    const correcoes: CorrecaoOferecida[] = [];
    const maior = ehMorador ? !!c.dataNascimento : true;
    /** Botões que ficaram de fora porque o caminho do link ou os envios anteriores não puderam ser lidos. */
    const semConferir: string[] = [];
    const linkPossivel = ehMorador && maior && temConta && loginEhEmail && jaEntrou;
    if (linkPossivel && (!rModo.ok || !rTetoLink.ok)) semConferir.push(`"Enviar link de nova senha a ${nome}"`);
    if (nAparelhos > 0 && !rTetoPush.ok) semConferir.push(`"Mandar aviso de teste ao celular de ${nome}"`);
    if (semConferir.length) {
      verificacoes.push(verif('envios', 'Envios', 'nao_verificado',
        `Não consegui conferir os envios anteriores; por isso ${semConferir.join(' e ')} não ${semConferir.length === 1 ? 'aparece' : 'aparecem'} agora. Tente de novo em instantes.`));
    }
    if (linkPossivel && rModo.ok && rModo.valor === 'link' && rTetoLink.ok) {
      if (!rTetoLink.valor) {
        correcoes.push({
          codigo: 'enviar_link_senha',
          titulo: `Enviar link de nova senha a ${nome}`,
          autonomia: 'confirmar',
          executar: (quem) => this.enviarLink(ctx, quem, c.id, nome),
        });
      } else {
        vConta.texto += ` O link de nova senha libera ${quandoBrasilia(rTetoLink.valor)}.`;
      }
    }
    if (ehMorador && maior && c.email && rConta.ok && (!temConta || (rConta.ok && !jaEntrou))) {
      correcoes.push({ codigo: 'enviar_acesso', titulo: 'Enviar o acesso ao app (passo a passo)', autonomia: 'guia', roteiroId: ROTEIRO.enviarAcesso });
    }
    if (ehMorador && (!c.email || !c.dataNascimento)) {
      correcoes.push({ codigo: 'editar_cadastro', titulo: 'Completar o cadastro (passo a passo)', autonomia: 'guia', roteiroId: ROTEIRO.editarMorador });
    }
    if (nAparelhos > 0 && rTetoPush.ok && !rTetoPush.valor.libera) {
      const condNome = String(cond?.nome ?? '').trim() || 'Condomínio';
      correcoes.push({
        codigo: 'push_teste',
        titulo: `Mandar aviso de teste ao celular de ${nome}`,
        autonomia: 'confirmar',
        executar: (quem) => this.pushTeste(ctx, quem, c, nome, condNome),
      });
    }
    if (verificacoes.some((x) => x.estado === 'problema' || x.estado === 'nao_verificado')) correcoes.push(ESCALAR);

    return {
      rotulo: c.rotulo,
      verificacoes,
      achados: achados.sort((a, b) => a.p - b.p).map((a) => a.t),
      correcoes,
    };
  }

  // ---------------------------------------------------------------- consultas

  private async cadastro(idCond: number, tipo: Cadastro['tipo'], id: number): Promise<Cadastro | null> {
    if (tipo === 'morador') {
      const m: any = await this.prisma.moradores.findFirst({
        where: { id, id_condominio: idCond },
        select: { id: true, nome: true, bloco: true, apartamento: true, id_user: true, email: true, data_nascimento: true },
      });
      if (!m) return null;
      const unidade = unidadeDe(m.bloco, m.apartamento);
      return {
        tipo, id: m.id, nome: m.nome, idUser: Number(m.id_user) || 0, email: String(m.email ?? '').trim() || null,
        dataNascimento: m.data_nascimento ?? null,
        rotulo: unidade ? `${m.nome} — ${unidade}` : m.nome,
        textoCadastro: `Morador cadastrado${unidade ? ` na unidade ${unidade}` : ''}.`,
      };
    }
    const f: any = await this.prisma.funcionarios.findFirst({
      where: { id, id_condominio: idCond },
      select: { id: true, nome: true, funcao: true, id_user: true, email: true },
    });
    if (!f) return null;
    const funcao = String(f.funcao ?? '').trim();
    return {
      tipo, id: f.id, nome: f.nome, idUser: Number(f.id_user) || 0, email: String(f.email ?? '').trim() || null, dataNascimento: null,
      rotulo: `${f.nome} — funcionário${funcao ? ` (${funcao})` : ''}`,
      textoCadastro: `Funcionário da equipe do app${funcao ? ` (${funcao})` : ''}.`,
    };
  }

  /** Conta do cadastro, relida no condomínio da conversa na hora de agir (nunca o id que veio de fora). */
  private async idUserAgora(idCond: number, c: Cadastro): Promise<number | null> {
    const r: any = c.tipo === 'morador'
      ? await this.prisma.moradores.findFirst({ where: { id: c.id, id_condominio: idCond }, select: { id_user: true } })
      : await this.prisma.funcionarios.findFirst({ where: { id: c.id, id_condominio: idCond }, select: { id_user: true } });
    return Number(r?.id_user) || null;
  }

  // ---------------------------------------------------------------- correções

  private enviarLink(ctx: ContextoFicha, quem: QuemAge, idMorador: number, nome: string): Promise<{ ok: boolean; texto: string }> {
    const idCond = ctx.idCondominio;
    return this.envios.enviar('link_senha', { tipo: 'morador', id: idMorador }, { ...ctx, quem }, async () => {
      const m: any = await this.prisma.moradores.findFirst({ where: { id: idMorador, id_condominio: idCond }, select: { id_user: true } });
      if (!m?.id_user) return { resultado: 'falhou', texto: 'Não achei esse morador neste condomínio.' };
      try {
        await this.moradores.enviarLinkAcesso(idMorador, idCond, operadorDe(quem, idCond));
      } catch (e) {
        // Recusa do serviço (caminho da senha inicial, teto de 3 por hora, e-mail diferente...): o motivo, sem e-mail.
        if (e instanceof HttpException) {
          return { resultado: 'falhou', texto: semEmail(e.message) || 'Não consegui enviar o link agora.', idUser: m.id_user };
        }
        throw e;
      }
      // O `message` do serviço traz o login: nunca vai ao modelo nem à execução gravada.
      return { resultado: 'enviado', texto: `Link de nova senha enviado ao e-mail de acesso de ${nome}; ele vale 30 minutos.`, idUser: m.id_user };
    });
  }

  private pushTeste(ctx: ContextoFicha, quem: QuemAge, c: Cadastro, nome: string, condNome: string): Promise<{ ok: boolean; texto: string }> {
    return this.envios.enviar('push_teste', { tipo: 'usuario', id: c.idUser }, { ...ctx, quem }, async () => {
      const idUser = await this.idUserAgora(ctx.idCondominio, c);
      if (!idUser || idUser !== c.idUser) {
        return { resultado: 'falhou', texto: 'O cadastro mudou ou não está mais neste condomínio; confira de novo.' };
      }
      const r = await this.notifications.testarAparelhosDoUsuario(idUser, `${condNome}: aviso de teste`, CORPO_TESTE);
      return { ...textoDoTeste(r, nome), idUser };
    });
  }
}

/** Resultado do aviso de teste para o operador (nunca token ou e-mail). Usado também pela ficha do interfone. */
export function textoDoTeste(
  r: Array<{ plataforma: string | null; resultado: 'ok' | 'morto' | 'falha' | 'desligado' }>,
  nome: string,
): { resultado: 'enviado' | 'sem_aparelho' | 'falhou'; texto: string } {
  if (!r.length) return { resultado: 'sem_aparelho', texto: `${nome} não tem celular registrado para avisos.` };
  if (r.every((x) => x.resultado === 'desligado')) {
    return { resultado: 'falhou', texto: 'O envio de avisos está desligado no servidor agora; chame um atendente.' };
  }
  const ok = r.filter((x) => x.resultado === 'ok').length;
  const mortos = r.filter((x) => x.resultado === 'morto');
  const partes = [ok ? `Enviado a ${plural(ok, 'celular', 'celulares')}; pergunte se chegou.` : 'O aviso não saiu para nenhum celular.'];
  if (mortos.length === 1) {
    const plat = nomePlataforma(mortos[0].plataforma);
    partes.push(`Um celular${plat !== 'celular' ? ` (${plat})` : ''} não está mais registrado: peça para abrir o app e entrar de novo.`);
  } else if (mortos.length > 1) {
    partes.push(`${mortos.length} celulares não estão mais registrados: peça para abrir o app e entrar de novo.`);
  }
  if (r.some((x) => String(x.plataforma ?? '').toLowerCase() === 'ios')) {
    partes.push('Atenção: o toque do interfone no iPhone usa outro caminho; se o aviso chega e a chamada não, chame um atendente.');
  }
  return { resultado: ok ? 'enviado' : 'falhou', texto: partes.join(' ') };
}
