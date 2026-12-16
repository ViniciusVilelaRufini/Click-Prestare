import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FacialService } from '../../facial/facial.service';
import { AgentBridgeService } from '../../facial/agent-bridge.service';
import { SuporteService } from '../../suporte/suporte.service';
import { CategoriaPessoa } from '../../facial/access-rules.util';
import { capacidadeCredencial, pinDaVisitaParaFacial } from '../../facial/credencial-facial.util';
import {
  CredenciaisFacialRepo,
  CredencialAtiva,
  MARCA_QR_NAO_GRAVADO,
  idsAlheiosDoDevice,
} from '../../facial/credenciais-facial.repo';
import {
  contextoVisita,
  dentroDoCondominio,
  escolherVisita,
  liberaNoTerminal,
  vigenteParaEntrada,
} from '../../facial/escolha-visita.util';
import { pessoasMigrationEnabled } from '../../common/pessoas-migration.util';
import { Alvo, ContextoFicha, CorrecaoOferecida, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao } from '../diagnostico.tipos';
import {
  PRAZO_CONSULTA_MS,
  Resultado,
  comPrazo,
  diaHora,
  porQueVisitaNaoVale,
  primeiroNome,
  textoFalha,
  unidadeDe,
  verif,
} from './ficha-pessoa';

const ROTEIRO = { novaVisitaVisitante: 'nova-visita-visitante', novaVisitaPrestador: 'nova-visita-prestador' } as const;

const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' };

/** O PIN nunca sai inteiro: só os 2 últimos dígitos. */
const finalDoPin = (pin: string | null | undefined) => String(pin ?? '').trim().slice(-2);
const comFinal = (pin: string | null | undefined) => (String(pin ?? '').trim() ? ` (PIN terminado em ${finalDoPin(pin)})` : '');
const soDigitos = (doc: unknown) => String(doc ?? '').replace(/\D/g, '');

type EstadoPin = 'gravada' | 'erro' | 'conflito' | 'nenhuma' | 'nao_precisa';

interface DeviceFicha {
  id: number;
  id_condominio: number;
  nome: string;
  tipo: string;
  fabricante: string | null;
  sentido: string | null;
  qr_no_facial: string | null;
  ids_alheios: string | null;
}

interface OndeDeveEstar {
  liberaEntrada: boolean;
  dentro: boolean;
  categoria: CategoriaPessoa;
}

interface PinNoTerminal {
  device: DeviceFicha;
  estado: EstadoPin;
  /** Gravada, mas o cartão (QR) não entrou neste aparelho. */
  qrNaoGravado?: boolean;
  /** Por que não precisa (texto curto). */
  porque?: string;
}

/** O que a parte de cada tipo de cadastro entrega ao núcleo comum. */
interface Perfil {
  rotulo: string;
  nome: string;
  /** Pessoas.id quando é o cadastro novo (o único em que o PIN vai ao facial). */
  idPessoa: number | null;
  visitaV: Verificacao;
  achados: string[];
  extras: CorrecaoOferecida[];
  /** Visita valendo agora, com o PIN que vai ao facial (null = nenhum). */
  pin: string | null;
  /** Onde o PIN deve estar (mesma conta do syncPessoa): a visita escolhida libera a entrada / a pessoa está dentro. */
  onde: OndeDeveEstar | null;
  ehPrestador: boolean;
  /** Filtro do convite (sempre junto com o condomínio). Vazio = não dá para ligar convite à pessoa. */
  filtroConvite: Array<Record<string, unknown>>;
}

/**
 * Ficha F2 — PIN, QR e convite. Só lê; a única correção que age (`regravar_pin`) é o `syncPessoa` de
 * sempre, com o lock e as travas dele. A visita que vale e o PIN que vai ao facial são os do sync
 * (`escolherVisita` + `pinDaVisitaParaFacial`); o estado no terminal é o de `Facial_Credenciais`.
 */
@Injectable()
export class FichaConvite implements Ficha {
  readonly id = 'convite' as const;
  readonly alvos: TipoAlvo[] = ['pessoa', 'visitante'];
  private readonly logger = new Logger(FichaConvite.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly facial: FacialService,
    private readonly suporte: SuporteService,
    private readonly agente: AgentBridgeService,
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
    const idCondominio = ctx.idCondominio;
    // Independentes do cadastro: correm em paralelo desde já.
    const pDevices = comPrazo(() => this.devices(idCondominio), PRAZO_CONSULTA_MS);
    const pCond = comPrazo(
      () => this.prisma.condominios.findFirst({ where: { id: idCondominio }, select: { qr_app_habilitado: true } }) as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    const pAgente = comPrazo(() => this.agente.agenteFalaCredencial(idCondominio), PRAZO_CONSULTA_MS);
    const pEstado = comPrazo(() => this.suporte.estado(idCondominio), PRAZO_CONSULTA_MS);

    let perfil: Perfil | ResultadoFicha;
    let alvoEfetivo: Alvo | undefined;
    if (alvo.tipo === 'visitante') {
      perfil = await this.perfilVisitante(idCondominio, alvo.id);
      if (!('visitaV' in perfil) && perfil.verificacoes[0]?.estado === 'problema') {
        // O id veio de um candidato `pessoa` com o tipo errado: tenta Pessoas (sempre no condomínio da conversa).
        const alt = await this.perfilPessoa(idCondominio, alvo.id);
        if ('visitaV' in alt) {
          perfil = alt;
          alvoEfetivo = { tipo: 'pessoa', id: alvo.id };
        }
      }
    } else {
      perfil = await this.perfilPessoa(idCondominio, alvo.id);
    }
    if (!('visitaV' in perfil)) return perfil;

    const r = await this.concluir(idCondominio, perfil, pDevices, pCond, pAgente, pEstado);
    return alvoEfetivo ? { ...r, alvo: alvoEfetivo } : r;
  }

  // ---------------------------------------------------------------- consultas

  private devices(idCondominio: number): Promise<DeviceFicha[]> {
    // Os mesmos terminais do syncPessoa: faciais ativos do condomínio.
    return this.prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio, ativo: 1, tipo: 'facial' },
      select: {
        id: true, id_condominio: true, nome: true, tipo: true, fabricante: true, sentido: true, qr_no_facial: true, ids_alheios: true,
      },
      orderBy: { id: 'asc' },
    }) as unknown as Promise<DeviceFicha[]>;
  }

  private semCadastro(rCad: Resultado<unknown>, texto: string): ResultadoFicha {
    return {
      rotulo: '',
      verificacoes: [
        rCad.ok
          ? verif('cadastro', 'Cadastro', 'problema', texto)
          : verif('cadastro', 'Cadastro', 'nao_verificado', textoFalha(rCad, 'ler o cadastro')),
      ],
      achados: rCad.ok ? [texto] : [],
      correcoes: [ESCALAR],
    };
  }

  private renovar(ehPrestador: boolean): CorrecaoOferecida {
    return {
      codigo: 'renovar_visita',
      titulo: 'Fazer uma nova visita (passo a passo)',
      autonomia: 'guia',
      roteiroId: ehPrestador ? ROTEIRO.novaVisitaPrestador : ROTEIRO.novaVisitaVisitante,
    };
  }

  // ---------------------------------------------------------------- pessoa (Pessoas + Visitas)

  private async perfilPessoa(idCondominio: number, id: number): Promise<Perfil | ResultadoFicha> {
    const rCad = await comPrazo(
      () =>
        this.prisma.pessoas.findFirst({
          where: { id, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, doc_identificacao: true, tipo_pessoa: true, bloqueado: true,
            visitas: {
              where: { id_condominio: idCondominio },
              select: {
                id: true, liberado: true, bloqueado: true, data_hora_inicio: true, data_hora_termino: true,
                data_entrada: true, data_saida: true, dias_semana: true, auth_status: true, auth_solicitado_em: true,
                auth_respondido_em: true, auth_respondido_por: true, created_at: true, updated_at: true, is_prestador: true,
                codigo_acesso: true,
                apartamento: { select: { bloco: true, apto: true } },
              },
              orderBy: { id: 'desc' },
              take: 50,
            },
          },
        }) as unknown as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) return this.semCadastro(rCad, 'Não achei essa pessoa neste condomínio.');
    const p = rCad.valor;
    const nome = primeiroNome(p.nome);
    const visitas: any[] = (p.visitas ?? []).map((x: any) => ({ ...x, pessoa: { bloqueado: p.bloqueado } }));
    const vagas = await comPrazo(() => this.facial.vagasVigentesComPrazoRemoto(visitas), PRAZO_CONSULTA_MS);
    const vctx = contextoVisita(Date.now(), vagas.ok ? vagas.valor : undefined);
    const bloqueado = p.bloqueado === 1;
    // A mesma escolha do syncPessoa (resolverVisitaAtivaPessoa): é dela que sai o PIN do facial.
    const escolhida = bloqueado ? null : escolherVisita(visitas, vctx);
    const referencia = escolhida ?? visitas[0] ?? null;
    const unidade = unidadeDe(referencia?.apartamento?.bloco, referencia?.apartamento?.apto);
    const ehPrestador = referencia ? referencia.is_prestador === 1 : p.tipo_pessoa === 'prestador';
    const achados: string[] = [];
    const extras: CorrecaoOferecida[] = [];
    const pin = escolhida ? pinDaVisitaParaFacial(escolhida) : null;

    let visitaV: Verificacao;
    if (bloqueado) {
      visitaV = verif('visita', 'Visita e PIN', 'problema', 'Está bloqueado no condomínio; nenhum PIN vale. Só o síndico desbloqueia.');
      achados.push(`${nome} está bloqueado no condomínio, por isso o PIN não abre. Só o síndico desbloqueia.`);
    } else if (escolhida) {
      const codigo = String(escolhida.codigo_acesso ?? '').trim();
      const dentro = dentroDoCondominio(escolhida, vctx.agora) && !liberaNoTerminal(escolhida, vctx);
      if (pin) {
        let t: string;
        if (dentro) t = `Está dentro do condomínio; o PIN terminado em ${finalDoPin(pin)} vale para sair.`;
        else if (!vigenteParaEntrada(escolhida, vctx)) {
          t = `A visita começa em ${diaHora(escolhida.data_hora_inicio)}; o PIN terminado em ${finalDoPin(pin)} já vai ao facial, que só libera a partir do início.`;
        } else {
          t = `Visita valendo agora${escolhida.data_hora_termino ? ` até ${diaHora(escolhida.data_hora_termino)}` : ''}, com PIN terminado em ${finalDoPin(pin)}.`;
        }
        visitaV = verif('visita', 'Visita e PIN', 'ok', t);
      } else if (!codigo) {
        visitaV = verif('visita', 'Visita e PIN', 'alerta', 'A visita vale agora, mas não tem PIN.');
        achados.push(`A visita de ${nome} vale agora, mas não tem PIN; a entrada é pelo rosto, interfone ou portaria.`);
      } else {
        visitaV = verif('visita', 'Visita e PIN', 'alerta',
          `A visita vale agora, mas o PIN terminado em ${finalDoPin(codigo)} não tem o formato do facial (6 dígitos, sem zero no início), por isso não é gravado nos faciais.`);
        achados.push(`O PIN de ${nome} não tem o formato do facial (6 dígitos, sem zero no início), por isso não é gravado nos faciais.`);
      }
    } else if (!referencia) {
      visitaV = verif('visita', 'Visita e PIN', 'problema', 'Não tem visita cadastrada, então não há PIN.');
      achados.push(`${nome} não tem visita cadastrada, então não há PIN. Para entrar, faça uma nova visita.`);
      extras.push(this.renovar(ehPrestador));
    } else {
      const r = porQueVisitaNaoVale(referencia, vctx);
      const t = `${r.texto.replace(/\.$/, '')}${comFinal(referencia.codigo_acesso)}.`;
      visitaV = verif('visita', 'Visita e PIN', 'problema', t);
      achados.push(r.vencida ? `${t} O PIN não abre mais; para ${nome} entrar, faça uma nova visita.` : `${t} Por isso o PIN não abre agora.`);
      if (r.vencida) extras.push(this.renovar(ehPrestador));
    }

    const cpf = soDigitos(p.doc_identificacao);
    const filtroConvite: Array<Record<string, unknown>> = [];
    if (cpf.length === 11) filtroConvite.push({ cpf });
    // Com a migração ligada, `Convites_Visita.id_visitante` guarda o id de Visitas (ver convites.service).
    if (pessoasMigrationEnabled(this.prisma) && visitas.length) filtroConvite.push({ id_visitante: { in: visitas.map((x) => Number(x.id)) } });

    return {
      rotulo: unidade ? `${p.nome} — ${unidade}` : p.nome,
      nome,
      idPessoa: p.id,
      visitaV,
      achados,
      extras,
      pin,
      onde: escolhida
        ? {
            liberaEntrada: liberaNoTerminal(escolhida, vctx),
            dentro: dentroDoCondominio(escolhida, vctx.agora),
            categoria: escolhida.is_prestador === 1 ? 'prestador' : 'visitante',
          }
        : null,
      ehPrestador,
      filtroConvite,
    };
  }

  // ---------------------------------------------------------------- visitante (tabela Visitantes, legado)

  private async perfilVisitante(idCondominio: number, id: number): Promise<Perfil | ResultadoFicha> {
    const rCad = await comPrazo(
      () =>
        this.prisma.visitantes.findFirst({
          where: { id, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, doc_identificacao: true, is_prestador: true,
            data_hora_inicio: true, data_hora_termino: true, data_entrada: true, data_saida: true,
            liberado: true, bloqueado: true, dias_semana: true, codigo_acesso: true,
            apartamento: { select: { bloco: true, apto: true } },
          },
        }) as unknown as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) return this.semCadastro(rCad, 'Não achei esse visitante neste condomínio.');
    const v = rCad.valor;
    const nome = primeiroNome(v.nome);
    const ehPrestador = v.is_prestador === 1;
    const unidade = unidadeDe(v.apartamento?.bloco, v.apartamento?.apto);
    const achados: string[] = [];
    const extras: CorrecaoOferecida[] = [];
    const fim = comFinal(v.codigo_acesso);

    let visitaV: Verificacao;
    if (v.bloqueado === 1) {
      visitaV = verif('visita', 'Visita e PIN', 'problema', 'Está bloqueado no condomínio; o PIN não vale. Só o síndico desbloqueia.');
      achados.push(`${nome} está bloqueado no condomínio, por isso o PIN não abre. Só o síndico desbloqueia.`);
    } else {
      // Janela, dia e "está dentro": a regra do syncVisitante (autorizacaoVisitanteAgora).
      let a: ReturnType<FacialService['autorizacaoVisitanteAgora']> | null = null;
      try {
        a = this.facial.autorizacaoVisitanteAgora(v);
      } catch {
        a = null;
      }
      if (!a) {
        visitaV = verif('visita', 'Visita e PIN', 'nao_verificado', 'Não consegui conferir a visita agora.');
      } else if (a.autorizado) {
        const t = String(v.codigo_acesso ?? '').trim()
          ? `Visita valendo agora${v.data_hora_termino ? ` até ${diaHora(v.data_hora_termino)}` : ''}${fim}.`
          : 'A visita vale agora, mas não tem PIN.';
        visitaV = verif('visita', 'Visita e PIN', String(v.codigo_acesso ?? '').trim() ? 'ok' : 'alerta', t);
      } else if (v.liberado !== 1 || v.data_saida) {
        const t = `${v.data_saida ? 'A visita já teve a saída registrada' : 'A visita não está liberada'}${fim}.`;
        visitaV = verif('visita', 'Visita e PIN', 'problema', t);
        achados.push(`${t} Para ${nome} entrar de novo, faça uma nova visita.`);
        extras.push(this.renovar(ehPrestador));
      } else if (!a.dentroJanela && v.data_hora_inicio && Date.now() < new Date(v.data_hora_inicio).getTime()) {
        const t = `A visita só começa em ${diaHora(v.data_hora_inicio)}${fim}.`;
        visitaV = verif('visita', 'Visita e PIN', 'problema', t);
        achados.push(`${t} Até lá o PIN não abre.`);
      } else if (!a.dentroJanela) {
        const t = `A visita venceu em ${diaHora(v.data_hora_termino)}${fim}.`;
        visitaV = verif('visita', 'Visita e PIN', 'problema', t);
        achados.push(`${t} O PIN não abre mais; para ${nome} entrar, faça uma nova visita.`);
        extras.push(this.renovar(ehPrestador));
      } else {
        const t = `Hoje não é um dia permitido para essa visita${fim}.`;
        visitaV = verif('visita', 'Visita e PIN', 'problema', t);
        achados.push(`Hoje não é um dia permitido para a visita de ${nome}, por isso o PIN não abre.`);
      }
    }

    const cpf = soDigitos(v.doc_identificacao);
    const filtroConvite: Array<Record<string, unknown>> = [];
    if (cpf.length === 11) filtroConvite.push({ cpf });
    // Sem a migração, `id_visitante` guarda o id de Visitantes.
    if (!pessoasMigrationEnabled(this.prisma)) filtroConvite.push({ id_visitante: v.id });

    return {
      rotulo: unidade ? `${v.nome} — ${unidade}` : v.nome,
      nome,
      idPessoa: null,
      visitaV,
      achados,
      extras,
      pin: null,
      onde: null,
      ehPrestador,
      filtroConvite,
    };
  }

  // ---------------------------------------------------------------- núcleo comum

  /**
   * Estado do PIN em cada facial do condomínio, pelo que `Facial_Credenciais` diz que gravamos (a mesma
   * leitura do sync). Só olha os terminais em que o PIN deve estar: aceita senha (`cap.senha`), aceita
   * a categoria da visita e, para quem está dentro sem entrada liberada, é leitor de saída ou auto.
   */
  private async estadosDoPin(
    idCondominio: number,
    idPessoa: number,
    pin: string,
    onde: OndeDeveEstar,
    devices: DeviceFicha[],
  ): Promise<PinNoTerminal[]> {
    const repo = new CredenciaisFacialRepo(this.prisma);
    const [ativas, conflitos] = await Promise.all([
      repo.ativasDaPessoa(idPessoa, idCondominio),
      repo.conflitosDaPessoa(idPessoa, idCondominio),
    ]);
    const { liberaEntrada, dentro, categoria } = onde;
    const out: PinNoTerminal[] = [];
    // Categorias de todos os aparelhos que gravam senha, em paralelo (fora do laço sequencial).
    const comSenha = devices.filter((d) => capacidadeCredencial(d).senha);
    const categorias = new Map(await Promise.all(
      comSenha.map(async (d) => [d.id, await comPrazo(() => this.facial.categoriasPermitidasNoDispositivo(d), PRAZO_CONSULTA_MS)] as const),
    ));
    for (const d of devices) {
      if (!capacidadeCredencial(d).senha) continue;
      const conflito = idsAlheiosDoDevice(d).has(pin) || conflitos.has(`${d.id}|${pin}`);
      if (conflito) {
        out.push({ device: d, estado: 'conflito' });
        continue;
      }
      const sentidoSai = d.sentido === 'saida' || !d.sentido || d.sentido === 'auto';
      if (!liberaEntrada && !(dentro && sentidoSai)) {
        out.push({ device: d, estado: 'nao_precisa', porque: 'é só de entrada e a pessoa já está dentro' });
        continue;
      }
      const rCat = categorias.get(d.id)!;
      if (rCat.ok && !this.facial.categoriaAutorizada(rCat.valor, categoria)) {
        out.push({ device: d, estado: 'nao_precisa', porque: `não aceita ${categoria}` });
        continue;
      }
      const c: CredencialAtiva | undefined = ativas.find((x) => x.idDevice === d.id && x.idNoAparelho === pin);
      if (!c) out.push({ device: d, estado: 'nenhuma' });
      else if (c.status === 'gravada') out.push({ device: d, estado: 'gravada', qrNaoGravado: c.erro === MARCA_QR_NAO_GRAVADO });
      else out.push({ device: d, estado: 'erro' });
    }
    return out;
  }

  private textoPinNoTerminal(t: PinNoTerminal): string {
    switch (t.estado) {
      case 'gravada':
        return `${t.device.nome}: gravado${t.qrNaoGravado ? ' (o QR não entrou)' : ''}`;
      case 'erro':
        return `${t.device.nome}: com erro (a gravação não foi confirmada)`;
      case 'conflito':
        return `${t.device.nome}: em conflito (o número já é de outro usuário cadastrado direto no aparelho)`;
      case 'nenhuma':
        return `${t.device.nome}: não gravado`;
      default:
        return `${t.device.nome}: não precisa (${t.porque})`;
    }
  }

  private async concluir(
    idCondominio: number,
    pf: Perfil,
    pDevices: Promise<Resultado<DeviceFicha[]>>,
    pCond: Promise<Resultado<any>>,
    pAgente: Promise<Resultado<boolean | null>>,
    pEstado: Promise<Resultado<Awaited<ReturnType<SuporteService['estado']>>>>,
  ): Promise<ResultadoFicha> {
    const { nome } = pf;
    const achados = [...pf.achados];
    const verificacoes: Verificacao[] = [pf.visitaV];
    const [rDevices, rCond, rAgente, rEstado] = await Promise.all([pDevices, pCond, pAgente, pEstado]);
    const devices = rDevices.ok ? rDevices.valor ?? [] : null;
    const pin = pf.pin;
    const cadastroNovo = pf.idPessoa != null;

    // 2. PIN em cada terminal
    let terminais: PinNoTerminal[] | null = null;
    const T = 'PIN nos faciais';
    if (!cadastroNovo) {
      verificacoes.push(verif('pin_terminal', T, 'nao_se_aplica', 'Neste cadastro (modelo antigo de visitante), o PIN não é gravado nos faciais.'));
    } else if (!pin) {
      verificacoes.push(verif('pin_terminal', T, 'nao_se_aplica', 'Sem visita com PIN valendo, não há PIN para gravar nos faciais.'));
    } else if (!devices) {
      verificacoes.push(verif('pin_terminal', T, 'nao_verificado', textoFalha(rDevices as any, 'ler os faciais')));
    } else {
      const rT = await comPrazo(() => this.estadosDoPin(idCondominio, pf.idPessoa!, pin, pf.onde!, devices), PRAZO_CONSULTA_MS);
      if (!rT.ok) {
        verificacoes.push(verif('pin_terminal', T, 'nao_verificado', textoFalha(rT, 'ler o PIN gravado nos faciais')));
      } else if (!rT.valor.length) {
        verificacoes.push(verif('pin_terminal', T, 'nao_se_aplica', 'Nenhum facial do condomínio aceita PIN.'));
      } else {
        terminais = rT.valor;
        const ruim = terminais.some((t) => t.estado === 'conflito' || t.estado === 'erro' || t.estado === 'nenhuma');
        verificacoes.push(verif('pin_terminal', T, ruim ? 'problema' : 'ok', terminais.map((t) => this.textoPinNoTerminal(t)).join('; ') + '.'));
        const nomes = (e: EstadoPin) => terminais!.filter((t) => t.estado === e).map((t) => t.device.nome).join(', ');
        if (nomes('conflito')) {
          achados.push(
            `Em ${nomes('conflito')}, o número do PIN de ${nome} já é de outro usuário cadastrado direto no aparelho (pelo instalador); ` +
              'o sistema não grava nem apaga esse usuário. Chame um atendente.',
          );
        }
        if (nomes('erro')) achados.push(`A gravação do PIN de ${nome} não foi confirmada em ${nomes('erro')}.`);
        if (nomes('nenhuma')) achados.push(`O PIN de ${nome} não está gravado em ${nomes('nenhuma')}.`);
      }
    }

    // 3. agente declara credencial_facial
    const A = 'Programa da portaria e PIN';
    const versao = rEstado.ok ? rEstado.valor?.agente?.versao ?? null : null;
    const agenteOffline = rEstado.ok && rEstado.valor?.agente?.online === false;
    const declara = rAgente.ok ? rAgente.valor : null;
    const comVersao = versao ? ` (versão ${versao})` : '';
    if (!cadastroNovo) {
      verificacoes.push(verif('agente_pin', A, 'nao_se_aplica', 'Neste cadastro o PIN não vai ao facial.'));
    } else if (agenteOffline) {
      verificacoes.push(verif('agente_pin', A, 'problema', 'O programa da portaria (no computador) está fora do ar.'));
      achados.push('O programa da portaria (no computador) está fora do ar; sem ele o PIN não chega ao facial.');
    } else if (declara === true) {
      verificacoes.push(verif('agente_pin', A, 'ok', `O programa da portaria grava PIN e QR no facial${comVersao}.`));
    } else if (declara === false) {
      verificacoes.push(verif('agente_pin', A, 'problema', `O programa da portaria${comVersao} é antigo e não grava PIN no facial.`));
      achados.push('O programa da portaria está desatualizado e não grava PIN no facial. Chame um atendente.');
    } else {
      verificacoes.push(verif('agente_pin', A, 'nao_verificado', 'Não sei se o programa da portaria grava PIN: ele não informou nos últimos 15 minutos.'));
    }

    // 4. convite
    verificacoes.push(await this.verificarConvite(idCondominio, pf, achados));

    // 5. QR (só informa)
    const Q = 'QR';
    if (!devices || !rCond.ok) {
      verificacoes.push(verif('qr', Q, 'nao_verificado', 'Não consegui ler a configuração do QR agora.'));
    } else {
      const partes: string[] = [];
      const faciais = devices.map((d) => `${d.nome} ${declara === false || !capacidadeCredencial(d).qr ? 'não lê' : 'lê'}`);
      if (faciais.length) partes.push(`QR no facial: ${faciais.join('; ')}.`);
      const semQr = (terminais ?? []).filter((t) => t.estado === 'gravada' && t.qrNaoGravado).map((t) => t.device.nome);
      if (semQr.length) partes.push(`O QR desta visita não entrou em ${semQr.join(', ')}; o sistema tenta de novo sozinho.`);
      partes.push(
        rCond.valor?.qr_app_habilitado
          ? 'O QR do app está ligado: o PIN lido como QR no leitor não abre; digitado continua valendo.'
          : 'O QR do app está desligado.',
      );
      verificacoes.push(verif('qr', Q, 'ok', partes.join(' ')));
    }

    // correções
    const correcoes: CorrecaoOferecida[] = [];
    const conflito = !!terminais?.some((t) => t.estado === 'conflito');
    const faltando = !!terminais?.some((t) => t.estado === 'erro' || t.estado === 'nenhuma');
    const precisam = (terminais ?? []).filter((t) => t.estado !== 'nao_precisa');
    const tudoGravado = precisam.length > 0 && precisam.every((t) => t.estado === 'gravada');
    const agenteOk = declara === true && !agenteOffline;
    if (cadastroNovo && pin && faltando && !conflito && agenteOk) {
      const idPessoa = pf.idPessoa!;
      const onde = pf.onde!;
      const devs = devices!;
      correcoes.push({
        codigo: 'regravar_pin',
        titulo: 'Regravar o PIN no facial',
        autonomia: 'sozinha',
        executar: (quem: QuemAge) => this.regravar(idCondominio, idPessoa, nome, pin, onde, devs, quem),
      });
    }
    correcoes.push(...pf.extras);
    // "Mesmo assim não abre": visita valendo e o PIN gravado onde deve estar, com o agente certo.
    const naoAbreMesmoGravado = !!pin && tudoGravado && agenteOk && !conflito;
    if (naoAbreMesmoGravado) {
      achados.push(`O PIN de ${nome} está gravado em todos os faciais em que deve abrir. Se mesmo assim não abre, chame um atendente.`);
    }
    const temProblema = verificacoes.some((x) => x.estado === 'problema');
    if (conflito || declara === false || agenteOffline || naoAbreMesmoGravado || (temProblema && !correcoes.length)) {
      correcoes.push(ESCALAR);
    }

    return { rotulo: pf.rotulo, verificacoes, achados, correcoes };
  }

  private async verificarConvite(idCondominio: number, pf: Perfil, achados: string[]): Promise<Verificacao> {
    const C = 'Convite do app';
    if (!pf.filtroConvite.length) {
      return verif('convite', C, 'nao_se_aplica', 'Sem CPF no cadastro, não consigo ligar um convite do app a esta pessoa.');
    }
    const r = await comPrazo(
      () =>
        this.prisma.convites_Visita.findFirst({
          where: { id_condominio: idCondominio, OR: pf.filtroConvite },
          // Nada de nome, CPF ou foto: só o estado e as datas.
          select: { id: true, status: true, expira_em: true, created_at: true, preenchido_em: true, respondido_em: true },
          orderBy: { id: 'desc' },
        }) as unknown as Promise<any>,
      PRAZO_CONSULTA_MS,
    );
    if (!r.ok) return verif('convite', C, 'nao_verificado', textoFalha(r, 'ler o convite'));
    const c = r.valor;
    if (!c) return verif('convite', C, 'nao_se_aplica', 'Não achei convite do app para esta pessoa.');
    const semVisita = !pf.pin && pf.visitaV.estado !== 'ok';
    const expirado = (c.status === 'aguardando' || c.status === 'preenchido') && new Date(c.expira_em).getTime() < Date.now();
    if (expirado) {
      if (semVisita) achados.push(`O convite de ${pf.nome} venceu sem o morador confirmar; o morador precisa mandar um convite novo pelo app.`);
      return verif('convite', C, 'alerta', `O último convite venceu em ${diaHora(c.expira_em)} sem ser confirmado.`);
    }
    switch (c.status) {
      case 'confirmado':
        return verif('convite', C, 'ok', `O morador confirmou o convite${c.respondido_em ? ` em ${diaHora(c.respondido_em)}` : ''}.`);
      case 'preenchido':
        if (semVisita) achados.push(`${pf.nome} preencheu o convite, mas o morador ainda não confirmou no app; só depois disso sai a visita com PIN.`);
        return verif('convite', C, 'alerta', `A pessoa preencheu o convite; falta o morador confirmar no app (até ${diaHora(c.expira_em)}).`);
      case 'recusado':
        if (semVisita) achados.push(`O morador recusou o convite de ${pf.nome}.`);
        return verif('convite', C, 'alerta', `O morador recusou o convite${c.respondido_em ? ` em ${diaHora(c.respondido_em)}` : ''}.`);
      case 'aguardando':
        return verif('convite', C, 'ok', `O convite espera a pessoa preencher (vale até ${diaHora(c.expira_em)}).`);
      default:
        return verif('convite', C, 'nao_verificado', 'Não entendi o estado do convite.');
    }
  }

  private async regravar(
    idCondominio: number,
    idPessoa: number,
    nome: string,
    pin: string,
    onde: OndeDeveEstar,
    devices: DeviceFicha[],
    quem: QuemAge,
  ): Promise<{ ok: boolean; texto: string }> {
    this.logger.log(`Regravando PIN no facial (pessoa ${idPessoa}) a pedido de ${quem.tipo}`);
    const fim = finalDoPin(pin);
    let r: any;
    try {
      r = await this.facial.syncPessoa(idPessoa);
    } catch {
      return { ok: false, texto: 'Não consegui regravar o PIN agora: algum facial não respondeu. O sistema tenta de novo sozinho.' };
    }
    if (r?.skipped) {
      if (r.reason === 'no_facial_devices') return { ok: false, texto: 'Não regravei: o condomínio não tem facial ativo.' };
      if (r.reason === 'integration_disabled' || r.reason === 'no_db') {
        return { ok: false, texto: 'Não regravei: a gravação no facial está indisponível agora.' };
      }
      return { ok: false, texto: `Não regravei: o cadastro de ${nome} mudou e o PIN não pode ir ao facial agora.` };
    }
    if (r?.ok && (r?.removed || r?.syncState === 'revoked' || r?.syncState === 'inactive')) {
      return { ok: false, texto: `Não regravei: ${nome} não tem visita valendo agora, então o PIN não vai ao facial.` };
    }
    // O resultado vale pelo que ficou gravado em cada facial, não só pelo retorno do sync.
    const rT = await comPrazo(() => this.estadosDoPin(idCondominio, idPessoa, pin, onde, devices), PRAZO_CONSULTA_MS);
    if (!rT.ok) {
      return r?.ok
        ? { ok: true, texto: `Regravei o PIN terminado em ${fim} de ${nome} nos faciais. Peça para digitar de novo em 1 minuto.` }
        : { ok: false, texto: 'Não consegui confirmar a gravação do PIN agora. O sistema tenta de novo sozinho.' };
    }
    const nomes = (pred: (t: PinNoTerminal) => boolean) => rT.valor.filter(pred).map((t) => t.device.nome).join(', ');
    const emConflito = nomes((t) => t.estado === 'conflito');
    const pendentes = nomes((t) => t.estado === 'erro' || t.estado === 'nenhuma');
    if (emConflito) {
      return { ok: false, texto: `Não regravei em ${emConflito}: o número do PIN já é de outro usuário no aparelho. Chame um atendente.` };
    }
    if (pendentes) {
      return { ok: false, texto: `Tentei regravar o PIN terminado em ${fim}, mas ${pendentes} ainda não confirmou. O sistema tenta de novo sozinho.` };
    }
    return { ok: true, texto: `Regravei o PIN terminado em ${fim} de ${nome} nos faciais. Peça para digitar de novo em 1 minuto.` };
  }
}
