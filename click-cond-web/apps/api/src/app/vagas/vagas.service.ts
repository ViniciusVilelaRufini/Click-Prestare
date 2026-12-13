import { comRostoOuCredencial, pessoasDasVisitasComCredencial } from '../facial/credenciais-facial.repo';
import {
  BadRequestException, Injectable, NotFoundException, Optional, ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FacialService } from '../facial/facial.service';
import { pessoasMigrationEnabled } from '../common/pessoas-migration.util';
import { gerarPinUnicoVisita, visitaParaNovaPassagem } from '../common/visita-passagem.util';
import { parseLocalTimeToUTC } from '../visitantes/visitantes.service';
import { assertPrazoVagaVisitante, vagaVencida, whereOutraVagaVigenteDoVisitante, whereVagaVigente } from './vaga-vigente.util';

/**
 * Versão canônica (portaria-web) do módulo de Vagas — mesma regra de negócio
 * de `MobileAuthService` (VAGAS), mas parametrizada por `id_apartamento` em
 * vez de resolver o morador a partir do JWT: aqui é o operador da portaria
 * gerenciando a vaga de QUALQUER apartamento, não o morador a própria.
 */
@Injectable()
export class VagasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly facial: FacialService,
    // Auditoria do encerramento automático da visita vencida (visitaParaNovaPassagem). Global.
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  private async resolveApartamento(idCondominio: number, idApartamento: number) {
    const apto = await this.prisma.apartamentos.findFirst({
      where: { id: Number(idApartamento), id_condominio: Number(idCondominio) },
    });
    if (!apto) throw new NotFoundException('Apartamento não encontrado neste condomínio.');
    return apto;
  }

  /** Moradores vinculados ao apto pelo par (bloco, apto) — mesmo critério usado no app. */
  private async moradoresDoApto(apto: { id_condominio: number; bloco: string | null; apto: string | null }) {
    return this.prisma.moradores.findMany({
      where: { id_condominio: apto.id_condominio, bloco: apto.bloco, apartamento: apto.apto },
      select: { id: true, nome: true, tipo: true },
    });
  }

  private mapVaga(v: any) {
    return {
      id: v.id,
      tipo_ocupacao: v.tipo_ocupacao,
      id_morador_titular: v.id_morador_titular,
      id_veiculo: v.id_veiculo,
      id_visitante: v.id_visitante,
      id_visita: v.id_visita ?? null,
      id_morador_beneficiario: v.id_morador_beneficiario,
      placa: v.placa ?? v.veiculo?.placa ?? null,
      inicio: v.inicio,
      fim: v.fim,
      // Cedida a visitante com o prazo já passado: não ocupa mais a vaga, só
      // aparece na lista para o porteiro revogar.
      vencida: vagaVencida(v),
      titular_nome: v.titular?.nome ?? null,
      ocupante_nome:
        v.tipo_ocupacao === 'visitante'
          ? (v.visita?.pessoa?.nome ?? v.visitante?.nome ?? null)
          : v.tipo_ocupacao === 'inquilino'
            ? v.beneficiario?.nome ?? null
            : v.titular?.nome ?? null,
    };
  }

  async list(idCondominio: number, idApartamento: number) {
    const apto = await this.resolveApartamento(idCondominio, idApartamento);
    const moradores = await this.moradoresDoApto(apto);
    const moradorIds = moradores.map((m) => m.id);

    const [vagas, veiculosProprios] = await Promise.all([
      this.prisma.vagas.findMany({
        where: { id_apartamento: apto.id, ativo: 1 },
        include: {
          veiculo: true,
          visitante: true,
          visita: { include: { pessoa: true } },
          beneficiario: true,
          titular: true,
        },
        orderBy: { created_at: 'desc' },
      }),
      moradorIds.length
        ? this.prisma.veiculos.findMany({
          where: { id_morador: { in: moradorIds }, ativo: 1 },
          orderBy: { created_at: 'desc' },
        })
        : Promise.resolve([]),
    ]);

    const proprios = veiculosProprios.map((v) => ({
      id: null,
      tipo_ocupacao: 'proprio',
      id_morador_titular: v.id_morador,
      id_veiculo: v.id,
      id_visitante: null,
      id_visita: null,
      id_morador_beneficiario: null,
      placa: v.placa ?? null,
      inicio: null,
      fim: null,
      vencida: false,
      titular_nome: moradores.find((m) => m.id === v.id_morador)?.nome ?? null,
      ocupante_nome: v.marca_modelo ?? null,
    }));

    const todas = [...proprios, ...vagas.map((v) => this.mapVaga(v))];
    return {
      qtd_vagas: apto.qtd_vagas ?? 0,
      ocupadas: todas.filter((v) => !v.vencida).length,
      vagas: todas,
      moradores,
    };
  }

  /**
   * Beneficiários possíveis: visitantes do apto + moradores tipo Inquilino.
   *
   * Read-only nesta rodada de migração: `liberar()` (abaixo) continua
   * resolvendo `id_visitante` contra `Visitantes` incondicionalmente — fica
   * para uma rodada futura decidir o novo contrato de escrita. Só a leitura
   * migra aqui.
   */
  async beneficiarios(idCondominio: number, idApartamento: number) {
    const apto = await this.resolveApartamento(idCondominio, idApartamento);

    if (pessoasMigrationEnabled(this.prisma)) {
      const [visitasRaw, moradores] = await Promise.all([
        this.prisma.visitas.findMany({
          where: { id_apartamento: apto.id, is_visitante: 1 },
          select: {
            data_hora_termino: true,
            pessoa: { select: { id: true, nome: true, doc_identificacao: true, foto_pessoa: true } },
          },
          orderBy: { created_at: 'desc' },
        }),
        this.moradoresDoApto(apto),
      ]);

      // `Pessoas` já é deduplicada por identidade (@@unique([id_condominio,
      // doc_identificacao])) — diferente do legado, não precisa da heurística
      // de doc/nome/foto: uma pessoa só aparece uma vez, então dedup por
      // `pessoa.id` basta. A primeira visita (a mais recente) dá o término que
      // o console sugere como prazo da vaga — é a visita que `liberar` usa.
      const pessoasUnicas = new Map<
        number,
        { id: number; nome: string; doc_identificacao: string | null; foto_pessoa: string | null; termino: Date | null }
      >();
      for (const v of visitasRaw) {
        const p = v.pessoa;
        if (p && !pessoasUnicas.has(p.id)) pessoasUnicas.set(p.id, { ...p, termino: v.data_hora_termino ?? null });
      }
      const visitantesUnicos = Array.from(pessoasUnicas.values()).sort((a, b) =>
        (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'),
      );

      const inquilinos = moradores.filter((m) => (m.tipo ?? '').toLowerCase().includes('inquilino'));
      return {
        visitantes: visitantesUnicos.map((v) => ({
          id: v.id,
          nome: v.nome,
          doc_identificacao: v.doc_identificacao,
          tem_foto: !!(v.foto_pessoa && v.foto_pessoa.trim() !== ''),
          termino: v.termino,
        })),
        inquilinos: inquilinos.map((i) => ({ id: i.id, nome: i.nome })),
      };
    }

    const [visitantesRaw, moradores] = await Promise.all([
      this.prisma.visitantes.findMany({
        where: { id_apartamento: apto.id, is_visitante: 1 },
        select: {
          id: true, nome: true, doc_identificacao: true, foto_pessoa: true, created_at: true, data_hora_termino: true,
        },
        orderBy: { created_at: 'desc' },
      }),
      this.moradoresDoApto(apto),
    ]);

    const mapUnicos = new Map<string, typeof visitantesRaw[0]>();
    for (const v of visitantesRaw) {
      const doc = (v.doc_identificacao ?? '').trim();
      const nome = (v.nome ?? '').trim().toLowerCase();
      const key = doc ? `doc:${doc}` : `nome:${nome}`;
      if (!mapUnicos.has(key)) {
        mapUnicos.set(key, v);
      } else {
        const existente = mapUnicos.get(key)!;
        const existenteTemFoto = !!(existente.foto_pessoa && existente.foto_pessoa.trim() !== '');
        const novoTemFoto = !!(v.foto_pessoa && v.foto_pessoa.trim() !== '');
        if (!existenteTemFoto && novoTemFoto) {
          mapUnicos.set(key, v);
        }
      }
    }

    const visitantesUnicos = Array.from(mapUnicos.values()).sort((a, b) =>
      (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'),
    );

    const inquilinos = moradores.filter((m) => (m.tipo ?? '').toLowerCase().includes('inquilino'));
    return {
      visitantes: visitantesUnicos.map((v) => ({
        id: v.id,
        nome: v.nome,
        doc_identificacao: v.doc_identificacao,
        tem_foto: !!(v.foto_pessoa && v.foto_pessoa.trim() !== ''),
        termino: v.data_hora_termino ?? null,
      })),
      inquilinos: inquilinos.map((i) => ({ id: i.id, nome: i.nome })),
    };
  }

  async liberar(idCondominio: number, idApartamento: number, body: any) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const apto = await this.resolveApartamento(idCondominio, idApartamento);
    const moradores = await this.moradoresDoApto(apto);
    const moradorIds = moradores.map((m) => m.id);

    const idTitular = Number(body?.id_morador_titular) || null;
    if (!idTitular || !moradorIds.includes(idTitular)) {
      throw new BadRequestException('Selecione o morador titular (deste apartamento) da vaga.');
    }

    const tipo = (body?.tipo ?? '').toString();
    if (tipo !== 'visitante' && tipo !== 'inquilino') {
      throw new BadRequestException('Tipo de liberação inválido.');
    }

    // Mesma regra do app: o carro tem de ser de um morador DESTE apartamento, neste condomínio —
    // senão a vaga (e a placa devolvida em mapVaga) apontava para veículo de outra unidade/condomínio.
    // Conferido antes do ramo de visitante, que já grava.
    const idVeiculo = Number(body?.id_veiculo) || null;
    if (idVeiculo) {
      const veiculo = moradorIds.length
        ? await this.prisma.veiculos.findFirst({
            where: { id: idVeiculo, id_condominio: apto.id_condominio, id_morador: { in: moradorIds } },
            select: { id: true },
          })
        : null;
      if (!veiculo) throw new BadRequestException('Veículo não encontrado neste apartamento.');
    }

    const [ativas, veiculosProprios] = await Promise.all([
      this.prisma.vagas.count({ where: { id_apartamento: apto.id, ativo: 1, ...whereVagaVigente() } }),
      moradorIds.length
        ? this.prisma.veiculos.count({ where: { id_morador: { in: moradorIds }, ativo: 1 } })
        : Promise.resolve(0),
    ]);
    if (ativas + veiculosProprios >= (apto.qtd_vagas ?? 0)) {
      throw new BadRequestException('Não há vagas livres neste apartamento.');
    }

    // O app manda data local sem fuso ("2026-09-23T10:00:00.000"); o servidor
    // roda em UTC e `new Date()` lia isso como UTC — janela 3h adiantada.
    const inicio = body?.inicio ? parseLocalTimeToUTC(body.inicio) : null;
    const fim = body?.fim ? parseLocalTimeToUTC(body.fim) : null;
    // Vaga de visitante sem prazo nunca vencia (whereVagaVigente trata `fim`
    // nulo como vigente): ocupava a cota até alguém revogar e dava usos
    // ilimitados no terminal. String inválida vira "agora" no parse e cai aqui.
    if (tipo === 'visitante') assertPrazoVagaVisitante(inicio, fim);
    const placa = body?.placa ? body.placa.toString().toUpperCase().trim() : null;

    let idVisitante: number | null = null;
    let idVisita: number | null = null;
    let idBeneficiario: number | null = null;

    if (tipo === 'visitante') {
      const idAlvo = Number(body?.id_visita ?? body?.id_pessoa ?? body?.id_visitante) || null;
      if (!idAlvo) throw new BadRequestException('Selecione um visitante cadastrado.');

      let visitaEncontrada: any = null;
      let visitanteLegado: any = null;

      if (pessoasMigrationEnabled(this.prisma)) {
        visitaEncontrada = await this.prisma.visitas.findFirst({
          where: {
            id_apartamento: apto.id,
            OR: [{ id: idAlvo }, { id_pessoa: idAlvo }],
          },
          orderBy: { created_at: 'desc' },
        });
        if (!visitaEncontrada) {
          visitanteLegado = await this.prisma.visitantes.findFirst({
            where: { id: idAlvo, id_apartamento: apto.id },
          });
        }
      } else {
        visitanteLegado = await this.prisma.visitantes.findFirst({
          where: { id: idAlvo, id_apartamento: apto.id },
        });
        if (!visitanteLegado) {
          visitaEncontrada = await this.prisma.visitas.findFirst({
            where: {
              id_apartamento: apto.id,
              OR: [{ id: idAlvo }, { id_pessoa: idAlvo }],
            },
            orderBy: { created_at: 'desc' },
          });
        }
      }

      if (!visitaEncontrada && !visitanteLegado) {
        throw new BadRequestException('Visitante não encontrado neste apartamento.');
      }

      if (visitaEncontrada) {
        // Regressões 11/12 (ponto 15): o bloqueio da Pessoa também barra (o portão negaria).
        const pessoaDaVisita = visitaEncontrada.id_pessoa
          ? await this.prisma.pessoas.findUnique({
              where: { id: Number(visitaEncontrada.id_pessoa) },
              select: { bloqueado: true },
            })
          : null;
        if (visitaEncontrada.bloqueado === 1 || pessoaDaVisita?.bloqueado === 1) {
          throw new BadRequestException(
            'Este visitante está bloqueado pela portaria. Fale com a portaria antes de liberar a vaga.',
          );
        }
        // Visita encerrada vira uma nova e pessoa dentro é recusada: zerar
        // entrada/saída aqui apagava a passagem do histórico da portaria.
        idVisita = await visitaParaNovaPassagem(this.prisma, visitaEncontrada, { auditoria: this.auditoria });
        const pin =
          (idVisita === visitaEncontrada.id && visitaEncontrada.codigo_acesso) ||
          (await gerarPinUnicoVisita(this.prisma, { idCondominio: visitaEncontrada.id_condominio }));
        await this.prisma.visitas.update({
          where: { id: idVisita },
          data: {
            liberado: 1,
            codigo_acesso: pin,
            ...(inicio ? { data_hora_inicio: inicio } : {}),
            ...(fim ? { data_hora_termino: fim } : {}),
          },
        });
      } else if (visitanteLegado) {
        // Junções 11/12: o visitante legado bloqueado também é recusado (antes só o caminho Pessoas/Visitas barrava).
        if (Number(visitanteLegado.bloqueado ?? 0) === 1) {
          throw new BadRequestException(
            'Este visitante está bloqueado pela portaria. Fale com a portaria antes de liberar a vaga.',
          );
        }
        idVisitante = visitanteLegado.id;
        // Segurança 11/12 (E7/A4): CSPRNG e sem colisão com outra visita aberta (era Math.random sem conferir).
        const pin =
          visitanteLegado.codigo_acesso ||
          (await gerarPinUnicoVisita(this.prisma, { idCondominio: visitanteLegado.id_condominio }));
        await this.prisma.visitantes.update({
          where: { id: visitanteLegado.id },
          data: {
            liberado: 1,
            data_entrada: null,
            data_saida: null,
            codigo_acesso: pin,
            ...(inicio ? { data_hora_inicio: inicio } : {}),
            ...(fim ? { data_hora_termino: fim } : {}),
          },
        });
      }
    } else {
      idBeneficiario = Number(body?.id_morador_beneficiario) || null;
      if (!idBeneficiario || !moradorIds.includes(idBeneficiario)) {
        throw new BadRequestException('Selecione um inquilino deste apartamento.');
      }
    }

    const vaga = await this.prisma.vagas.create({
      data: {
        id_condominio: apto.id_condominio,
        id_apartamento: apto.id,
        id_morador_titular: idTitular,
        tipo_ocupacao: tipo,
        id_visitante: idVisitante,
        id_visita: idVisita,
        id_morador_beneficiario: idBeneficiario,
        id_veiculo: idVeiculo,
        placa,
        inicio,
        fim,
      },
      include: {
        veiculo: true,
        visitante: true,
        visita: { include: { pessoa: true } },
        beneficiario: true,
        titular: true,
      },
    });

    const idParaSync = idVisita ?? idVisitante;
    if (idParaSync) {
      this.facial
        .syncVisitante(idParaSync)
        .catch((err) =>
          console.error('[vagas] falha ao sincronizar facial do visitante', idParaSync, err?.message),
        );
    }

    return this.mapVaga(vaga);
  }

  async revogar(idCondominio: number, idApartamento: number, id: number) {
    if (!this.prisma.isConnected) throw new ServiceUnavailableException('Banco de dados indisponível.');
    const apto = await this.resolveApartamento(idCondominio, idApartamento);
    const vaga = await this.prisma.vagas.findFirst({
      where: { id: Number(id), id_apartamento: apto.id, ativo: 1 },
    });
    if (!vaga) throw new BadRequestException('Vaga não encontrada.');

    // Revoga a vaga E o crachá/PIN por trás dela na mesma transação: sem isto
    // o rosto/PIN da Visita continuava liberando a portaria mesmo com a vaga
    // marcada como revogada — o botão "revogar" mentia para o morador.
    // Exceção: o mesmo visitante tem OUTRA vaga vigente (cedida de novo, na
    // mesma visita). Revogar esta — vencida, por exemplo — não pode tirar o
    // acesso daquela: só a vaga vira ativo=0.
    // Vaga já vencida também não mexe: ela não dá mais acesso, e o liberado/PIN
    // atual da visita pode ser de uma autorização nova (Solicitar depois do
    // prazo reaproveita a mesma visita ainda não usada).
    const whereOutra = vaga.tipo_ocupacao === 'visitante' ? whereOutraVagaVigenteDoVisitante(vaga) : null;
    const mexeNoVisitante =
      vaga.tipo_ocupacao === 'visitante' &&
      !vagaVencida(vaga) &&
      (!whereOutra || (await this.prisma.vagas.count({ where: whereOutra })) === 0);

    const updates: any[] = [this.prisma.vagas.update({ where: { id: vaga.id }, data: { ativo: 0 } })];
    if (mexeNoVisitante && vaga.id_visita) {
      // PIN/QR no facial: quem só tem o usuário do PIN no aparelho também fica pendente.
      const comCredencial = await pessoasDasVisitasComCredencial(this.prisma, [vaga.id_visita]);
      updates.push(
        this.prisma.visitas.update({
          where: { id: vaga.id_visita },
          data: { liberado: 0, codigo_acesso: null },
        }),
        // N1 (11/12): rosto a reconciliar marcado na mesma transação (o retry de pendentes refaz).
        this.prisma.pessoas.updateMany({
          where: { ...comRostoOuCredencial(comCredencial), visitas: { some: { id: vaga.id_visita } } },
          data: { face_sync_status: 'pending' },
        }),
      );
    } else if (mexeNoVisitante && vaga.id_visitante) {
      updates.push(
        this.prisma.visitantes.update({
          where: { id: vaga.id_visitante },
          data: { liberado: 0, codigo_acesso: null, face_sync_status: 'pending' },
        }),
      );
    }
    await this.prisma.$transaction(updates);

    const idParaSync = vaga.id_visita ?? vaga.id_visitante;
    if (mexeNoVisitante && idParaSync) {
      this.facial
        .syncVisitante(idParaSync)
        .catch((err) =>
          console.error('[vagas] falha ao reconciliar facial do visitante', idParaSync, err?.message),
        );
    }

    return { ok: true };
  }
}
