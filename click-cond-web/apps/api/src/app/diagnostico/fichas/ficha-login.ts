import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService } from '../../auth/auth.service';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, Ficha, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';

/** Prazo de cada consulta (trava, auditoria). Estourou → `nao_verificado`. */
export const PRAZO_CONSULTA_MS = 4_000;
/** Janela de falhas contadas. */
const JANELA_FALHAS_MS = 24 * 3_600_000;
/** A partir de tantas falhas na janela o achado vira alerta. */
const FALHAS_ALERTA = 3;
const DESCRICAO_BLOQUEIO = 'Login bloqueado por excesso de tentativas';

type Resultado<T> = { ok: true; valor: T } | { ok: false };

/** Nunca lança: erro ou estouro do prazo viram `{ ok: false }`. */
async function comPrazo<T>(fn: () => Promise<T>, ms: number): Promise<Resultado<T>> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<'prazo'>((res) => {
    relogio = setTimeout(() => res('prazo'), ms);
  });
  try {
    const r = await Promise.race([Promise.resolve().then(fn), prazo]);
    return r === 'prazo' ? { ok: false } : { ok: true, valor: r as T };
  } catch {
    return { ok: false };
  } finally {
    if (relogio) clearTimeout(relogio);
  }
}

const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Chamar um atendente', autonomia: 'escalar' };

const hora = (d: Date | string) =>
  new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const dataHora = (d: Date | string) =>
  `${new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })} às ${hora(d)}`;

@Injectable()
export class FichaLogin implements Ficha {
  readonly id = 'login' as const;
  readonly alvos: TipoAlvo[] = ['porteiro'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    const nao = (texto: string): ResultadoFicha => ({
      rotulo: 'Login do porteiro',
      verificacoes: [{ codigo: 'porteiro', titulo: 'Porteiro', estado: 'nao_verificado', texto }],
      achados: [texto],
      correcoes: [ESCALAR],
    });
    if (alvo.id == null) return nao('Não achei esse porteiro neste condomínio.');

    const pf = await comPrazo(
      () => this.prisma.funcionarios_Portaria.findFirst({
        where: { id: alvo.id as number, id_condominio: ctx.idCondominio },
        select: { id: true, nome: true, login: true, ativo: true, turno: true },
      }),
      PRAZO_CONSULTA_MS,
    );
    if (!pf.ok) return nao('Não consegui consultar o cadastro do porteiro agora; tente de novo em instantes.');
    const func = pf.valor;
    if (!func) return nao('Não achei esse porteiro neste condomínio.');

    const desde = new Date(Date.now() - JANELA_FALHAS_MS);
    const autor = { id_condominio: ctx.idCondominio, autor_id: func.id, autor_tipo: 'funcionario_portaria' };
    const [trava, falhas, ultimo] = await Promise.all([
      comPrazo(() => this.auth.loginTravado(func.login), PRAZO_CONSULTA_MS),
      comPrazo(
        () => this.prisma.auditLog.count({
          where: { ...autor, acao: 'LOGIN_FALHA', created_at: { gte: desde }, NOT: { descricao: DESCRICAO_BLOQUEIO } },
        }),
        PRAZO_CONSULTA_MS,
      ),
      comPrazo(
        () => this.prisma.auditLog.findFirst({
          where: { ...autor, acao: 'LOGIN' },
          orderBy: { created_at: 'desc' },
          select: { created_at: true },
        }),
        PRAZO_CONSULTA_MS,
      ),
    ]);

    const verificacoes: Verificacao[] = [];
    const achados: string[] = [];
    const correcoes: CorrecaoOferecida[] = [];
    let problema = false;
    let semVerificar = false;

    // Cadastro ativo
    if (func.ativo !== 1) {
      problema = true;
      verificacoes.push({ codigo: 'ativo', titulo: 'Cadastro ativo', estado: 'problema', texto: 'O cadastro está desativado pelo síndico; por isso o login não entra.' });
      achados.push('Este porteiro foi desativado pelo síndico, por isso não consegue entrar.');
      correcoes.push({
        codigo: 'reativar', titulo: 'Como reativar o porteiro', autonomia: 'guia', soSindico: true, roteiroId: 'ativar-desativar-porteiro',
      });
    } else {
      verificacoes.push({ codigo: 'ativo', titulo: 'Cadastro ativo', estado: 'ok', texto: 'O cadastro está ativo.' });
    }

    // Trava por tentativas
    let travado = false;
    if (!trava.ok || trava.valor === null) {
      semVerificar = true;
      verificacoes.push({ codigo: 'trava', titulo: 'Login travado', estado: 'nao_verificado', texto: 'Não consegui verificar se o login está travado.' });
    } else if (trava.valor) {
      travado = true;
      problema = true;
      verificacoes.push({ codigo: 'trava', titulo: 'Login travado', estado: 'problema', texto: 'O login está travado por excesso de tentativas erradas.' });
      achados.push('O login está travado por excesso de tentativas de senha; ele destrava sozinho depois de um tempo, ou o síndico pode destravar agora.');
      correcoes.push({
        codigo: 'destravar_login', titulo: 'Destravar o login do porteiro', autonomia: 'confirmar', soSindico: true,
        executar: async () => {
          try {
            const ok = await this.auth.destravarLogin(func.login);
            return ok
              ? { ok: true, texto: 'Login destravado. O porteiro já pode tentar entrar de novo.' }
              : { ok: false, texto: 'O login já não estava travado.' };
          } catch {
            return { ok: false, texto: 'Não consegui destravar o login agora.' };
          }
        },
      });
    } else {
      verificacoes.push({ codigo: 'trava', titulo: 'Login travado', estado: 'ok', texto: 'O login não está travado.' });
    }

    // Falhas nas últimas 24 h
    let falhasRecentes = 0;
    if (!falhas.ok) {
      semVerificar = true;
      verificacoes.push({ codigo: 'falhas', titulo: 'Tentativas erradas (24 h)', estado: 'nao_verificado', texto: 'Não consegui contar as tentativas erradas.' });
    } else {
      falhasRecentes = falhas.valor;
      if (falhasRecentes >= FALHAS_ALERTA) {
        verificacoes.push({ codigo: 'falhas', titulo: 'Tentativas erradas (24 h)', estado: 'alerta', texto: `Houve ${falhasRecentes} tentativas com senha errada nas últimas 24 horas.` });
      } else {
        verificacoes.push({
          codigo: 'falhas', titulo: 'Tentativas erradas (24 h)', estado: 'ok',
          texto: falhasRecentes ? `Houve ${falhasRecentes} tentativa(s) com senha errada nas últimas 24 horas.` : 'Nenhuma tentativa errada nas últimas 24 horas.',
        });
      }
    }

    // Último acesso
    if (!ultimo.ok) {
      semVerificar = true;
      verificacoes.push({ codigo: 'ultimo_acesso', titulo: 'Último acesso', estado: 'nao_verificado', texto: 'Não consegui consultar o último acesso.' });
    } else if (ultimo.valor?.created_at) {
      verificacoes.push({ codigo: 'ultimo_acesso', titulo: 'Último acesso', estado: 'ok', texto: `Entrou pela última vez em ${dataHora(ultimo.valor.created_at)}.` });
    } else {
      verificacoes.push({ codigo: 'ultimo_acesso', titulo: 'Último acesso', estado: 'nao_se_aplica', texto: 'Não há acesso registrado deste porteiro.' });
    }

    // Turno (só informativo)
    verificacoes.push(
      func.turno
        ? { codigo: 'turno', titulo: 'Turno', estado: 'ok', texto: `Turno cadastrado: ${func.turno}.` }
        : { codigo: 'turno', titulo: 'Turno', estado: 'nao_se_aplica', texto: 'Nenhum turno cadastrado.' },
    );

    // Esqueci a senha: só orientação, não é correção
    if (func.ativo === 1 && !travado && falhasRecentes > 0) {
      achados.push("Se ele esqueceu a senha, peça para usar 'Esqueci minha senha' na tela de login.");
    }

    if (problema || semVerificar) correcoes.push(ESCALAR);

    return { rotulo: `Login de ${func.nome}`, verificacoes, achados, correcoes };
  }
}
