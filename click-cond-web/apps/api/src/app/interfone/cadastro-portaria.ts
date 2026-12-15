import { BadRequestException } from '@nestjs/common';
import { cpfValido } from '../common/documento.util';

/** Corpo de `POST interfone/portaria/chamadas/:id/cadastro` (o porteiro que atendeu cadastra o visitante). */
export interface CadastroPortariaCorpo {
  nome: string;
  /** Só dígitos (11, com dígito verificador válido); null quando não informado. */
  cpf: string | null;
  tipo: 'visita' | 'servico' | 'entrega';
  /** Obrigatório em `facial_portaria`; em `facial_unidade` vale a unidade da chamada. */
  id_apartamento: number | null;
  consentimento_rosto: boolean;
  /** "Cadastrar e abrir portão". */
  abrir: boolean;
  /** Campos que vieram da sugestão da escuta e o porteiro manteve. */
  assistido: { nome: boolean; cpf: boolean };
  /** A foto foi tirada neste formulário (só ela pode entrar na Pessoa reaproveitada). */
  foto_nova: boolean;
  /** "Conferi: é a mesma pessoa da foto do cadastro" (exigido para trocar a foto existente). */
  confirmou_mesma_pessoa: boolean;
  /**
   * Pedido do dono (02/12): a Pessoa JÁ cadastrada que o porteiro escolheu na lista do nome. O cadastro reaproveita
   * ESSA Pessoa (do mesmo condomínio, senão 403) e o CPF dela fica como está (o console não reenvia o mascarado).
   */
  id_pessoa?: number;
  /** Só `tipo: 'entrega'`: o porteiro escolheu onde registrar (vale sobre a empresa dita). Ausente = automático. */
  destino_entrega?: 'delivery' | 'encomenda';
}

const TIPOS: readonly string[] = ['visita', 'servico', 'entrega'];
const NOME_MIN = 2;
const NOME_MAX = 120;

function erro(motivo: string, message: string): BadRequestException {
  return new BadRequestException({ statusCode: 400, motivo, message });
}

/** Valida o corpo antes de qualquer consulta: 400 `{ motivo }`. O CPF nunca vai na mensagem. */
export function validarCadastroPortaria(body: unknown): CadastroPortariaCorpo {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const nome = typeof o['nome'] === 'string' ? o['nome'].trim() : '';
  if (nome.length < NOME_MIN || nome.length > NOME_MAX) throw erro('nome_obrigatorio', 'Informe o nome do visitante.');

  let cpf: string | null = null;
  const cpfBruto = o['cpf'];
  if (cpfBruto !== undefined && cpfBruto !== null && cpfBruto !== '') {
    const digitos = typeof cpfBruto === 'string' ? cpfBruto.replace(/\D/g, '') : '';
    if (!digitos || !cpfValido(digitos)) throw erro('cpf_invalido', 'CPF inválido.');
    cpf = digitos;
  }

  const tipo = o['tipo'];
  if (typeof tipo !== 'string' || !TIPOS.includes(tipo)) throw erro('tipo_invalido', 'Tipo de visitante inválido.');

  let idApartamento: number | null = null;
  const apto = o['id_apartamento'];
  if (apto !== undefined && apto !== null) {
    if (typeof apto !== 'number' || !Number.isInteger(apto) || apto <= 0) throw erro('id_apartamento', 'Unidade inválida.');
    idApartamento = apto;
  }

  let idPessoa: number | null = null;
  const pessoa = o['id_pessoa'];
  if (pessoa !== undefined && pessoa !== null) {
    if (typeof pessoa !== 'number' || !Number.isInteger(pessoa) || pessoa <= 0) throw erro('id_pessoa', 'Cadastro escolhido inválido.');
    idPessoa = pessoa;
  }

  let destino: 'delivery' | 'encomenda' | null = null;
  const dest = o['destino_entrega'];
  if (dest !== undefined && dest !== null) {
    if (dest !== 'delivery' && dest !== 'encomenda') throw erro('destino_entrega', 'Escolha Delivery ou Encomenda.');
    destino = dest;
  }

  const assistido = (o['assistido'] && typeof o['assistido'] === 'object' ? o['assistido'] : {}) as Record<string, unknown>;
  return {
    nome,
    cpf,
    tipo: tipo as CadastroPortariaCorpo['tipo'],
    id_apartamento: idApartamento,
    consentimento_rosto: o['consentimento_rosto'] === true,
    abrir: o['abrir'] === true,
    assistido: { nome: assistido['nome'] === true, cpf: assistido['cpf'] === true },
    foto_nova: o['foto_nova'] === true,
    confirmou_mesma_pessoa: o['confirmou_mesma_pessoa'] === true,
    ...(idPessoa ? { id_pessoa: idPessoa } : {}),
    ...(destino ? { destino_entrega: destino } : {}),
  };
}
