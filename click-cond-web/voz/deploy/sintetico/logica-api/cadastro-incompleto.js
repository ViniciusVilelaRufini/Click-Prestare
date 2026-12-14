// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/cadastro-incompleto.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
import { temFotoDeRosto } from './foto-registro.util.js';
/** A Pessoa está sem documento (nulo ou vazio, como a busca da homônima trata)? */
export function pessoaSemDocumento(p) {
    return !String(p?.doc_identificacao ?? '').trim();
}
/**
 * Foto: o nome completo bate (nomeCompletoBate do cadastro: nunca pela tolerância, nunca a do documento
 * só dito à IA), a Pessoa não tem foto que sirva de rosto e não tem visita aberta em outra unidade (o rosto de quem está no
 * portão passaria a valer nas visitas dela).
 */
export function faltaFoto(e) {
    return !!e.pessoa && e.nomeCompletoBate && !temFotoDeRosto(e.pessoa) && !e.visitaAberta;
}
/**
 * CPF que a reaproveitada pode ganhar no cadastro (desenho item 3): sem documento, com o nome completo
 * batendo e nunca a achada só pelos sobrenomes (essa veio pelo documento, então já tem um).
 */
export function podeGanharCpf(e) {
    return !!e.pessoa && e.nomeCompletoBate && !e.porSobrenomes && pessoaSemDocumento(e.pessoa);
}
/**
 * O que falta (na ordem foto, cpf). `cpf` só quando nenhum documento foi dito nesta consulta: o dito já vai
 * no pedido e o cadastro o grava (se for CPF válido e de ninguém).
 */
export function faltaNoCadastro(e) {
    const falta = [];
    if (faltaFoto(e))
        falta.push('foto');
    if (!e.documentoDito && podeGanharCpf(e))
        falta.push('cpf');
    return falta;
}
