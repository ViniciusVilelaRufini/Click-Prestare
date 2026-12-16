import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FacialService } from '../../facial/facial.service';
import { moradorSemUnidade } from '../../facial/morador-sem-unidade.util';
import {
  ConsentimentosService,
  REVOGADO_PELO_OPERADOR,
  lerBiometriaAutorizada,
} from '../../consentimentos/consentimentos.service';
import { SuporteService } from '../../suporte/suporte.service';
import { calcularIdade, temTermoResponsavel } from '../../common/idade.util';
import { FotoQualidadeService, TEXTO_MOTIVO_FOTO, VereditoFoto } from '../foto-qualidade.service';
import { MotivoRosto } from '../../interfone/foto-rosto';
import {
  Alvo, ContextoFicha, CorrecaoOferecida, EstadoVerificacao, Ficha, QuemAge, ResultadoFicha, TipoAlvo, Verificacao,
} from '../diagnostico.tipos';

/** Prazo de cada consulta da ficha (banco, estado dos aparelhos). Estourou → `nao_verificado`. */
export const PRAZO_CONSULTA_MS = 4_000;
/**
 * Teto da avaliação da foto inteira (ler os bytes + converter + Rekognition). O Rekognition já tem
 * 6 s dentro do avaliador; este teto só impede que a leitura do arquivo segure a ficha.
 */
export const PRAZO_FOTO_MS = 8_000;
const JANELA_TENTATIVAS_MS = 24 * 3600_000;
const JANELA_NAO_IDENTIFICADO_MS = 2 * 3600_000;
const LIMITE_HISTORICO = 100;
const ROTEIRO_FOTO_MORADOR = 'cadastrar-foto-facial-morador';

/** Frase curta do achado por motivo (a verificação usa TEXTO_MOTIVO_FOTO). */
const ACHADO_FOTO: Record<MotivoRosto, string> = {
  sem_rosto: 'A foto do cadastro não mostra um rosto',
  mais_de_um: 'A foto do cadastro tem mais de uma pessoa',
  rosto_pequeno: 'Na foto do cadastro o rosto está pequeno demais',
  fora_do_centro: 'Na foto do cadastro o rosto está fora do centro ou cortado',
  de_lado: 'A foto está de lado',
  escuro: 'A foto está escura',
  borrado: 'A foto está borrada',
};

/** Por que o rosto saiu dos faciais (`face_sync_error` com `face_sync_status='revoked'`). */
const MOTIVO_RETIRADO: Record<string, string> = {
  [REVOGADO_PELO_OPERADOR]: 'a biometria foi revogada pelo condomínio',
  menor_de_idade: 'é menor de idade sem o termo do responsável',
  sem_unidade: 'o morador ficou sem unidade',
};

type Resultado<T> = { ok: true; valor: T } | { ok: false; motivo: 'prazo' | 'erro' };

/** Nunca lança: erro ou estouro do prazo viram `{ ok: false }`. */
async function comPrazo<T>(fn: () => Promise<T>, ms: number): Promise<Resultado<T>> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<'prazo'>((res) => {
    relogio = setTimeout(() => res('prazo'), ms);
  });
  try {
    const r = await Promise.race([Promise.resolve().then(fn), prazo]);
    if (r === 'prazo') return { ok: false, motivo: 'prazo' };
    return { ok: true, valor: r as T };
  } catch {
    return { ok: false, motivo: 'erro' };
  } finally {
    if (relogio) clearTimeout(relogio);
  }
}

const textoFalha = (r: { motivo: 'prazo' | 'erro' }, oQue: string) =>
  r.motivo === 'prazo' ? `Não consegui ${oQue}: demorou demais.` : `Não consegui ${oQue} agora.`;

const hora = (d: Date) =>
  new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

const primeiroNome = (nome: string) => String(nome ?? '').trim().split(/\s+/)[0] || 'a pessoa';
const unidadeDe = (m: { bloco?: string | null; apartamento?: string | null }) =>
  [m.bloco, m.apartamento].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ');
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

const verif = (codigo: string, titulo: string, estado: EstadoVerificacao, texto: string): Verificacao =>
  ({ codigo, titulo, estado, texto });

const ESCALAR: CorrecaoOferecida = { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' };

/** Linha de Moradores com só o que a ficha lê (nada de CPF, e-mail ou telefone). */
interface MoradorFicha {
  id: number;
  id_condominio: number | null;
  nome: string;
  bloco: string | null;
  apartamento: string | null;
  id_user: number;
  data_nascimento: Date | null;
  extra2: string | null;
  foto_pessoa: string | null;
  face_sync_status: string | null;
  face_sync_error: string | null;
}

/**
 * Ficha F1 — pessoa e acesso pelo facial. Só lê; a única correção que age (`regravar_rosto`) usa o
 * `syncMorador` de sempre, com o lock e as travas de consentimento/idade/unidade dele.
 * Critérios de "pode ter rosto no facial" iguais aos do `syncMoradorComLock` (mesmos helpers).
 */
@Injectable()
export class FichaPessoa implements Ficha {
  readonly id = 'pessoa' as const;
  readonly alvos: TipoAlvo[] = ['morador', 'visitante', 'pessoa', 'prestador'];
  private readonly logger = new Logger(FichaPessoa.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly facial: FacialService,
    private readonly consentimentos: ConsentimentosService,
    private readonly suporte: SuporteService,
    private readonly fotos: FotoQualidadeService,
  ) {}

  async conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> {
    if (alvo.tipo === 'morador' && alvo.id != null) return this.conferirMorador(ctx, alvo.id);
    return {
      rotulo: '',
      verificacoes: [verif('cadastro', 'Cadastro', 'nao_verificado', 'Ainda não sei verificar esse tipo de cadastro.')],
      achados: [],
      correcoes: [ESCALAR],
    };
  }

  private async conferirMorador(ctx: ContextoFicha, idMorador: number): Promise<ResultadoFicha> {
    const idCondominio = ctx.idCondominio;

    // Independentes do cadastro: correm em paralelo desde já.
    const pEstado = comPrazo(() => this.suporte.estado(idCondominio), PRAZO_CONSULTA_MS);
    const pDesconhecidos = comPrazo(
      () =>
        this.prisma.acessos_Facial.findMany({
          where: {
            id_condominio: idCondominio,
            tipo_pessoa: 'desconhecido',
            tipo_dispositivo: 'facial',
            timestamp: { gte: new Date(Date.now() - JANELA_NAO_IDENTIFICADO_MS) },
            // Só rosto: QR/tag/PIN não identificados não dizem nada sobre o rosto do morador.
            OR: [{ origem: 'facial' }, { origem: null }],
          },
          select: { timestamp: true },
          orderBy: { timestamp: 'desc' },
          take: 200,
        }) as Promise<Array<{ timestamp: Date }>>,
      PRAZO_CONSULTA_MS,
    );

    // 1. cadastro
    const rCad = await comPrazo(
      () =>
        this.prisma.moradores.findFirst({
          where: { id: idMorador, id_condominio: idCondominio },
          select: {
            id: true, id_condominio: true, nome: true, bloco: true, apartamento: true, id_user: true,
            data_nascimento: true, extra2: true, foto_pessoa: true, face_sync_status: true, face_sync_error: true,
          },
        }) as Promise<MoradorFicha | null>,
      PRAZO_CONSULTA_MS,
    );
    if (!rCad.ok || !rCad.valor) {
      return {
        rotulo: '',
        verificacoes: [
          rCad.ok
            ? verif('cadastro', 'Cadastro', 'problema', 'Não achei esse morador neste condomínio.')
            : verif('cadastro', 'Cadastro', 'nao_verificado', textoFalha(rCad, 'ler o cadastro')),
        ],
        achados: rCad.ok ? ['Não achei esse morador neste condomínio.'] : [],
        correcoes: [ESCALAR],
      };
    }
    const m = rCad.valor;
    const nome = primeiroNome(m.nome);
    const unidade = unidadeDe(m);
    const rotulo = unidade ? `${m.nome} — ${unidade}` : m.nome;

    // Achados por prioridade (menor = causa mais provável).
    const achados: Array<{ p: number; t: string }> = [];
    const achar = (p: number, t: string) => achados.push({ p, t });
    const verificacoes: Verificacao[] = [];

    const rSemUnidade = await comPrazo(() => moradorSemUnidade(this.prisma as any, m), PRAZO_CONSULTA_MS);
    let cadastroOk = false;
    if (!rSemUnidade.ok) {
      verificacoes.push(verif('cadastro', 'Cadastro', 'nao_verificado', textoFalha(rSemUnidade, 'conferir a unidade')));
    } else if (rSemUnidade.valor) {
      verificacoes.push(verif('cadastro', 'Cadastro', 'problema', 'O morador está sem unidade, por isso o rosto não vai ao facial.'));
      achar(0, `${nome} está sem unidade no cadastro, por isso o rosto não vai ao facial.`);
    } else {
      cadastroOk = true;
      verificacoes.push(verif('cadastro', 'Cadastro', 'ok', `Morador cadastrado${unidade ? ` na unidade ${unidade}` : ''}.`));
    }

    // 2. idade (mesma regra do syncMoradorComLock)
    let idadeOk = false;
    if (!m.data_nascimento) {
      verificacoes.push(verif('idade', 'Idade', 'problema', 'Sem data de nascimento, o rosto não vai ao facial.'));
      achar(2, `${nome} está sem data de nascimento no cadastro, por isso o rosto não vai ao facial.`);
    } else if (calcularIdade(m.data_nascimento) < 18) {
      if (temTermoResponsavel(m.extra2)) {
        idadeOk = true;
        verificacoes.push(verif('idade', 'Idade', 'ok', 'Menor de idade, com o termo do responsável aceito.'));
      } else {
        verificacoes.push(verif('idade', 'Idade', 'problema', 'É menor de idade e o responsável ainda não aceitou o termo da biometria no app.'));
        achar(2, `${nome} é menor de idade e o responsável ainda não aceitou o termo da biometria no app.`);
      }
    } else {
      idadeOk = true;
      verificacoes.push(verif('idade', 'Idade', 'ok', 'Maior de idade.'));
    }

    // 3. consentimento (marca do operador primeiro, como no sync)
    let consentimentoOk = false;
    if (m.face_sync_error === REVOGADO_PELO_OPERADOR) {
      verificacoes.push(verif('consentimento', 'Biometria', 'problema',
        'A biometria foi revogada pelo condomínio; só volta quando o morador aceitar de novo no app.'));
      achar(1, `A biometria de ${nome} foi revogada pelo condomínio; só volta quando ${nome} aceitar de novo no app.`);
    } else {
      const rAut = await comPrazo(() => this.consentimentos.autorizouBiometria(m.id_user), PRAZO_CONSULTA_MS);
      if (!rAut.ok) {
        verificacoes.push(verif('consentimento', 'Biometria', 'nao_verificado', textoFalha(rAut, 'conferir o aceite da biometria')));
      } else if (rAut.valor) {
        consentimentoOk = true;
        verificacoes.push(verif('consentimento', 'Biometria', 'ok', 'O morador aceitou a biometria no app.'));
      } else {
        // Só para a frase: recusou (último registro "não") ou nunca respondeu.
        const rUlt = await comPrazo(() => lerBiometriaAutorizada(this.prisma, [m.id_user]), PRAZO_CONSULTA_MS);
        const recusou = rUlt.ok && rUlt.valor.get(m.id_user) === false;
        if (recusou) {
          verificacoes.push(verif('consentimento', 'Biometria', 'problema',
            'O morador recusou a biometria no app; só ele pode mudar isso no app.'));
          achar(1, `${nome} recusou a biometria no app, por isso o rosto não vai ao facial. Só ${nome} pode mudar isso no app.`);
        } else {
          verificacoes.push(verif('consentimento', 'Biometria', 'problema', 'Aguardando o morador aceitar a biometria no app.'));
          achar(1, `${nome} ainda não aceitou a biometria no app, por isso o rosto não vai ao facial.`);
        }
      }
    }

    // 4. foto — só com cadastro, idade e consentimento ok (sem isso a foto nem vai ao Rekognition)
    const podeTerRosto = cadastroOk && idadeOk && consentimentoOk;
    let foto: VereditoFoto | null = null;
    if (!podeTerRosto) {
      verificacoes.push(verif('foto', 'Foto', 'nao_se_aplica', 'Não conferi a foto: sem o que falta acima, o rosto não vai ao facial.'));
    } else {
      const rFoto = await comPrazo(() => this.fotos.avaliar(m.foto_pessoa), PRAZO_FOTO_MS);
      foto = rFoto.ok ? rFoto.valor : { estado: 'nao_verificado', motivo: rFoto.motivo === 'prazo' ? 'demorou demais' : 'deu erro' };
      if (foto.estado === 'boa') {
        verificacoes.push(verif('foto', 'Foto', 'ok', 'A foto do cadastro está boa para o facial.'));
      } else if (foto.estado === 'sem_foto') {
        verificacoes.push(verif('foto', 'Foto', 'problema', 'O morador está sem foto no cadastro.'));
        achar(3, `${nome} está sem foto no cadastro. Precisa tirar uma foto de frente.`);
      } else if (foto.estado === 'ruim') {
        verificacoes.push(verif('foto', 'Foto', 'problema', `A foto não serve: ${TEXTO_MOTIVO_FOTO[foto.motivo]}.`));
        achar(3, `${ACHADO_FOTO[foto.motivo]}, por isso o facial pode não reconhecer. Precisa de uma foto nova, de frente.`);
      } else {
        verificacoes.push(verif('foto', 'Foto', 'nao_verificado', `Não consegui conferir a foto: ${foto.motivo}.`));
      }
    }

    // 5. gravação no facial
    const status = m.face_sync_status ?? null;
    if (status === 'synced') {
      verificacoes.push(verif('gravacao', 'Gravação no facial', 'ok', 'O rosto está gravado nos faciais.'));
    } else if (status === 'pending') {
      verificacoes.push(verif('gravacao', 'Gravação no facial', 'problema', 'O rosto ainda não chegou ao facial (gravação pendente).'));
      if (podeTerRosto) achar(4, `O rosto de ${nome} ainda não chegou ao facial.`);
    } else if (status === 'error') {
      verificacoes.push(verif('gravacao', 'Gravação no facial', 'problema', 'O facial recusou a foto na gravação.'));
      if (podeTerRosto) achar(4, `O facial recusou a foto de ${nome} na gravação.`);
    } else if (status === 'revoked') {
      const motivo = MOTIVO_RETIRADO[m.face_sync_error ?? ''];
      verificacoes.push(verif('gravacao', 'Gravação no facial', 'problema',
        `O rosto foi retirado dos faciais${motivo ? ` porque ${motivo}` : ''}.`));
      // Motivo já resolvido (ex.: ganhou unidade) e o rosto não voltou.
      if (podeTerRosto) achar(4, `O rosto de ${nome} foi retirado dos faciais e ainda não voltou.`);
    } else if (!m.foto_pessoa) {
      verificacoes.push(verif('gravacao', 'Gravação no facial', 'nao_se_aplica', 'Sem foto, não há rosto para gravar.'));
    } else {
      verificacoes.push(verif('gravacao', 'Gravação no facial', 'problema', 'O rosto ainda não foi gravado nos faciais.'));
      if (podeTerRosto) achar(4, `O rosto de ${nome} ainda não foi gravado nos faciais.`);
    }

    // 6. aparelhos e agente
    const rEstado = await pEstado;
    let agenteOffline = false;
    let semFacialNoAr = false;
    if (!rEstado.ok) {
      verificacoes.push(verif('aparelhos', 'Faciais e agente', 'nao_verificado', textoFalha(rEstado, 'ver os aparelhos')));
    } else {
      const est = rEstado.valor;
      agenteOffline = est.agente?.online === false;
      const faciais = (est.aparelhos ?? []).filter((a) => a.tipo === 'facial' && a.ativo);
      const fora = faciais.filter((a) => a.online === false);
      semFacialNoAr = faciais.length === 0 || fora.length === faciais.length;
      const problemas: string[] = [];
      if (agenteOffline) problemas.push('o agente da portaria (programa no computador) está fora do ar');
      if (fora.length) problemas.push(`fora do ar: ${fora.map((a) => a.nome).join(', ')}`);
      if (!faciais.length) {
        verificacoes.push(verif('aparelhos', 'Faciais e agente', 'alerta', 'O condomínio não tem facial ativo cadastrado.'));
      } else if (problemas.length) {
        const t = problemas.join('; ');
        verificacoes.push(verif('aparelhos', 'Faciais e agente', 'problema', t.charAt(0).toUpperCase() + t.slice(1) + '.'));
      } else {
        verificacoes.push(verif('aparelhos', 'Faciais e agente', 'ok', 'Os faciais e o agente estão no ar.'));
      }
      if (agenteOffline) achar(5, 'O agente da portaria (programa no computador) está fora do ar; sem ele o facial não recebe o rosto.');
      for (const a of fora) achar(5, `O facial ${a.nome} está fora do ar.`);
    }

    // 7. tentativas (só contagem e horário)
    const desde24h = Date.now() - JANELA_TENTATIVAS_MS;
    const [rHist, rDesc] = await Promise.all([
      comPrazo(() => this.facial.listAcessosPessoa('morador', m.id, LIMITE_HISTORICO), PRAZO_CONSULTA_MS),
      pDesconhecidos,
    ]);
    let naoIdentificados = 0;
    const partes: string[] = [];
    let alerta = false;
    if (rHist.ok) {
      const ev = (rHist.valor as any[]).filter(
        (a) => a.id_condominio === idCondominio && new Date(a.timestamp).getTime() >= desde24h,
      );
      const liberadas = ev.filter((a) => a.evento !== 'negado');
      const negadas = ev.filter((a) => a.evento === 'negado');
      const baixa = negadas.filter((a) => /baixa confian/i.test(String(a.observacao ?? '')));
      if (!ev.length) {
        partes.push('Nenhuma tentativa de ' + nome + ' no facial nas últimas 24 h.');
      } else {
        const lib = liberadas.length
          ? `${plural(liberadas.length, 'liberada', 'liberadas')} (última às ${hora(liberadas[0].timestamp)})`
          : 'nenhuma liberada';
        let neg = 'nenhuma negada';
        if (negadas.length) {
          const motivo = String(negadas[0].observacao ?? '').trim();
          neg = `${plural(negadas.length, 'negada', 'negadas')} (última às ${hora(negadas[0].timestamp)}${motivo ? `: ${motivo}` : ''})`;
          alerta = true;
        }
        partes.push(`Nas últimas 24 h: ${lib} e ${neg}.`);
      }
      if (baixa.length) {
        achar(6, `O facial negou ${nome} por baixa confiança ${plural(baixa.length, 'vez', 'vezes')} nas últimas 24 h.`);
      }
    } else {
      partes.push(textoFalha(rHist, 'ler o histórico de acessos'));
    }
    if (rDesc.ok) {
      naoIdentificados = rDesc.valor.length;
      if (naoIdentificados) {
        alerta = true;
        partes.push(
          `Nas últimas 2 h, os faciais registraram ${plural(naoIdentificados, 'rosto não identificado', 'rostos não identificados')} ` +
            `(último às ${hora(rDesc.valor[0].timestamp)}); pode ser ${nome} ou outra pessoa.`,
        );
      }
    } else {
      partes.push('Não consegui contar os rostos não identificados.');
    }
    const estadoTent: EstadoVerificacao = !rHist.ok ? 'nao_verificado' : alerta ? 'alerta' : 'ok';
    verificacoes.push(verif('tentativas', 'Tentativas', estadoTent, partes.join(' ')));

    // Correções
    const correcoes: CorrecaoOferecida[] = [];
    const fotoServe = !!foto && foto.estado !== 'ruim' && foto.estado !== 'sem_foto';
    const precisaRegravar = status !== 'synced' || naoIdentificados > 0;
    const aparelhoPermite = !agenteOffline && !semFacialNoAr;
    if (podeTerRosto && fotoServe && precisaRegravar && aparelhoPermite) {
      if (status === 'synced') {
        achar(7, `O rosto de ${nome} está gravado, mas houve rosto não identificado nas últimas 2 h; regravar pode ajudar.`);
      }
      correcoes.push({
        codigo: 'regravar_rosto',
        titulo: 'Regravar o rosto no facial',
        autonomia: 'sozinha',
        executar: (quem: QuemAge) => this.regravar(m.id, nome, quem),
      });
    }
    if (foto && (foto.estado === 'ruim' || foto.estado === 'sem_foto')) {
      correcoes.push({
        codigo: 'foto_no_balcao',
        titulo: 'Tirar a foto agora (passo a passo)',
        autonomia: 'guia',
        roteiroId: ROTEIRO_FOTO_MORADOR,
      });
    }
    correcoes.push(ESCALAR);

    return {
      rotulo,
      verificacoes,
      achados: achados.sort((a, b) => a.p - b.p).map((a) => a.t),
      correcoes,
    };
  }

  private async regravar(idMorador: number, nome: string, quem: QuemAge): Promise<{ ok: boolean; texto: string }> {
    this.logger.log(`Regravando rosto do morador ${idMorador} (pedido por ${quem.tipo})`);
    const r: any = await this.facial.syncMorador(idMorador);
    if (r?.ok && r?.status === 'synced') {
      return { ok: true, texto: `Regravei o rosto de ${nome} nos faciais. Peça para tentar de novo em 1 minuto.` };
    }
    if (r?.skipped) {
      if (r.reason === 'no_facial_devices') return { ok: false, texto: 'Não regravei: o condomínio não tem facial ativo.' };
      if (r.reason === 'integration_disabled' || r.reason === 'no_db') {
        return { ok: false, texto: 'Não regravei: a gravação no facial está indisponível agora.' };
      }
      return { ok: false, texto: `Não regravei: o cadastro de ${nome} mudou e o rosto não pode ir ao facial agora.` };
    }
    if (r?.status === 'error') {
      return { ok: false, texto: `O facial recusou a foto de ${nome}. Precisa de uma foto nova, de frente.` };
    }
    return { ok: false, texto: `Não consegui gravar agora: algum facial não respondeu. O sistema tenta de novo sozinho.` };
  }
}
