// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/common/documento.util.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
/**
 * Só os dígitos de um documento. "453.466.488-53" → "45346648853".
 *
 * A senha inicial de morador e funcionário é o CPF, e ela vai por e-mail para
 * a pessoa digitar no login. Com a máscara, o que chega é
 * "453.466.488-53" — quem digita erra o ponto ou o traço e não entra. O
 * documento é gravado como veio do formulário (às vezes com máscara, às vezes
 * sem), então normalizar aqui garante que a senha seja sempre a mesma coisa,
 * independente de como foi digitado no cadastro.
 *
 * Devolve string vazia para nulo/indefinido, para o chamador cair no `||`
 * do valor padrão.
 */
export function somenteDigitos(valor) {
    if (valor === null || valor === undefined)
        return '';
    return String(valor).replace(/\D/g, '');
}
const soDigitos = somenteDigitos;
/** CPF pelos dígitos verificadores (rejeita sequências repetidas como 111.111.111-11). */
export function cpfValido(valor) {
    const cpf = soDigitos(valor);
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf))
        return false;
    for (const tamanho of [9, 10]) {
        let soma = 0;
        for (let i = 0; i < tamanho; i++)
            soma += Number(cpf[i]) * (tamanho + 1 - i);
        const digito = ((soma * 10) % 11) % 10;
        if (digito !== Number(cpf[tamanho]))
            return false;
    }
    return true;
}
/** CNPJ pelos dígitos verificadores. */
export function cnpjValido(valor) {
    const cnpj = soDigitos(valor);
    if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj))
        return false;
    const calc = (base) => {
        const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        const soma = pesos.reduce((acc, p, i) => acc + Number(base[i]) * p, 0);
        const resto = soma % 11;
        return resto < 2 ? 0 : 11 - resto;
    };
    return calc(cnpj.slice(0, 12)) === Number(cnpj[12]) && calc(cnpj.slice(0, 13)) === Number(cnpj[13]);
}
/**
 * Erro do documento informado, ou null se ok. 11 dígitos = CPF e 14 = CNPJ,
 * ambos com dígito verificador. Outros tamanhos (RG, passaporte) e vazio passam.
 */
export function erroDocumento(valor) {
    const d = soDigitos(valor);
    if (d.length === 11 && !cpfValido(d))
        return 'CPF inválido. Confira os números digitados.';
    if (d.length === 14 && !cnpjValido(d))
        return 'CNPJ inválido. Confira os números digitados.';
    return null;
}
/**
 * Instante (ms) de uma data de visita só para comparar início × término: aceita ISO/"YYYY-MM-DD HH:mm"
 * e o brasileiro "dd/MM/yyyy[ HH:mm[:ss]]" (os dois no mesmo referencial). Vazio = null; ilegível = NaN.
 */
export function instanteDaVisita(valor) {
    if (valor == null || valor === '')
        return null;
    if (valor instanceof Date)
        return valor.getTime();
    const s = String(valor).trim();
    const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (br) {
        const [, d, m, a, h, mi, se] = br;
        const dt = new Date(Date.UTC(+a, +m - 1, +d, +(h ?? 0), +(mi ?? 0), +(se ?? 0)));
        // 31/02 rola para março: data impossível é ilegível.
        if (dt.getUTCDate() !== +d || dt.getUTCMonth() !== +m - 1)
            return NaN;
        return dt.getTime() + 3 * 3600 * 1000;
    }
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (iso) {
        const [, a, m, d, h, mi, se] = iso;
        return Date.UTC(+a, +m - 1, +d, +(h ?? 0), +(mi ?? 0), +(se ?? 0)) + 3 * 3600 * 1000;
    }
    return Date.parse(s);
}
/**
 * Regras de uma visita vindas de qualquer cliente (web ou app): documento
 * CPF/CNPJ com dígito válido e término depois do início. Datas no formato
 * local "YYYY-MM-DDTHH:mm" (ou ISO) — só comparadas entre si.
 */
export function erroVisita(dto) {
    const erroDoc = erroDocumento(dto.doc_identificacao);
    if (erroDoc)
        return erroDoc;
    // Segurança 11/12 (E5): "dd/MM/yyyy" dava NaN no Date.parse e a conferência era pulada sem aviso.
    const ini = instanteDaVisita(dto.data_hora_inicio);
    const fim = instanteDaVisita(dto.data_hora_termino);
    if (Number.isNaN(ini))
        return 'Data de início inválida.';
    if (Number.isNaN(fim))
        return 'Data de término inválida.';
    if (ini != null && fim != null && fim <= ini) {
        return '"Liberado até" precisa ser depois de "Liberado a partir de".';
    }
    return null;
}
/**
 * Documento como as listas do console o devolvem (`***.***.*88-52`): a tela de
 * edição reenvia o que recebeu, e gravar isso apagaria o CPF de verdade. Valor
 * com `*` nunca é documento digitado — quem edita trata como "não mudou".
 */
export function ehDocumentoMascarado(valor) {
    return typeof valor === 'string' && valor.includes('*');
}
/** Mínimo de dígitos para a busca olhar o documento (menos que isso varreria o cadastro todo). */
export const MIN_DIGITOS_BUSCA_DOCUMENTO = 3;
/**
 * Textos a procurar no campo de documento para um termo de busca. A lista sai
 * mascarada, então o operador só acha pelo CPF no servidor: os dígitos do
 * termo (sem ponto/traço) e, como o cadastro pode estar gravado com máscara,
 * o mesmo prefixo formatado ("453466" → "453.466"). Vazio se o termo tem
 * menos de 3 dígitos.
 */
export function termosBuscaDocumento(busca) {
    const d = somenteDigitos(busca);
    if (d.length < MIN_DIGITOS_BUSCA_DOCUMENTO)
        return [];
    const formatado = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join('.') + (d.length > 9 ? `-${d.slice(9, 11)}` : '');
    return [...new Set([d, formatado])];
}
