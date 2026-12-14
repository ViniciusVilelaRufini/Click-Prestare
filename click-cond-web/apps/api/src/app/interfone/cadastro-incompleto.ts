import { temFotoDeRosto } from '../common/foto-registro.util';

/**
 * IA completa o cadastro (14/12, desenho docs/superpowers/specs/2026-12-14-ia-completa-cadastro-design.md):
 * a régua ÚNICA do que falta no cadastro de uma Pessoa reaproveitada — a mesma que o
 * InterfoneCadastroService.cadastrar usa para dar a foto e o CPF depois que o morador autoriza, a que o
 * esperados_hoje usa para a IA dizer o que falta e a que a API falsa do sintético usa (transpilada pelo
 * `npm run sintetico:preparar` do voz). Pura: sem Prisma, sem Nest, só a dependência pura da foto.
 *
 * A IA só diz "falta" o que o servidor vai de fato completar ao ser autorizado.
 */
export type FaltaNoCadastro = 'foto' | 'cpf';

/** Resposta do esperados_hoje sobre o cadastro (nunca nome, documento, foto, unidade nem id). */
export type SituacaoDoCadastro = { achado: true; falta: FaltaNoCadastro[] };

export interface PessoaDoCadastro {
  foto_pessoa?: string | null;
  doc_identificacao?: string | null;
}

/** A Pessoa está sem documento (nulo ou vazio, como a busca da homônima trata)? */
export function pessoaSemDocumento(p: PessoaDoCadastro | null | undefined): boolean {
  return !String(p?.doc_identificacao ?? '').trim();
}

/**
 * Foto: o nome completo bate (nomeCompletoBate do cadastro: nunca pela tolerância, nunca a do documento
 * só dito à IA), a Pessoa não tem foto que sirva de rosto e não tem visita aberta em outra unidade (o rosto de quem está no
 * portão passaria a valer nas visitas dela).
 */
export function faltaFoto(e: { pessoa: PessoaDoCadastro | null | undefined; nomeCompletoBate: boolean; visitaAberta: boolean }): boolean {
  return !!e.pessoa && e.nomeCompletoBate && !temFotoDeRosto(e.pessoa) && !e.visitaAberta;
}

/**
 * CPF que a reaproveitada pode ganhar no cadastro (desenho item 3): sem documento, com o nome completo
 * batendo e nunca a achada só pelos sobrenomes (essa veio pelo documento, então já tem um).
 */
export function podeGanharCpf(e: { pessoa: PessoaDoCadastro | null | undefined; nomeCompletoBate: boolean; porSobrenomes?: boolean }): boolean {
  return !!e.pessoa && e.nomeCompletoBate && !e.porSobrenomes && pessoaSemDocumento(e.pessoa);
}

/**
 * O que falta (na ordem foto, cpf). `cpf` só quando nenhum documento foi dito nesta consulta: o dito já vai
 * no pedido e o cadastro o grava (se for CPF válido e de ninguém).
 */
export function faltaNoCadastro(e: {
  pessoa: PessoaDoCadastro | null | undefined;
  nomeCompletoBate: boolean;
  visitaAberta: boolean;
  documentoDito: boolean;
}): FaltaNoCadastro[] {
  const falta: FaltaNoCadastro[] = [];
  if (faltaFoto(e)) falta.push('foto');
  if (!e.documentoDito && podeGanharCpf(e)) falta.push('cpf');
  return falta;
}
