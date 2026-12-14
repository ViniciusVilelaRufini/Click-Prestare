// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/aviso-ia.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
// Avisos da portaria (API → serviço de voz) que a IA recebe como [sistema]. Função pura: o visitante
// sintético (voz/deploy/sintetico) usa a cópia gerada por `npm run sintetico:preparar`.
/**
 * Aviso `[sistema]` para a IA quando o morador responde (ou o pedido expira). Nada do morador além
 * da mensagem que ele escreveu para quem está no portão.
 */
export function textoAvisoIa(r) {
    const msg = mensagemComoDado(r.mensagem);
    const junto = (t) => (msg ? `${t} ${msg}` : t);
    if (r.estado === 'autorizado' && r.ja_entrou)
        return junto('O morador autorizou; a pessoa já entrou pelo convite. Despeça-se e encerre.');
    if (r.estado === 'autorizado') {
        return junto(r.portao_aberto
            ? 'O morador autorizou e o portão foi aberto. Diga para a pessoa entrar e encerre.'
            : // Ciclos 14/12 (item 4): sem o "não avise de novo", a IA mandava outro avisar_morador e o morador autorizava em loop.
                'O morador autorizou, mas o portão não abriu. Peça para tentar o leitor ou aguardar o morador; não avise o morador de novo.');
    }
    if (r.estado === 'negado')
        return junto('O morador não autorizou.');
    if (r.estado === 'expirado')
        return 'O pedido expirou sem resposta.';
    return msg || null;
}
/**
 * Auditoria 30/11: a mensagem livre do morador entra na conversa da IA marcada como DADO — no fim do
 * aviso, depois das instruções, como `[mensagem do morador]: "…"` —, sem aspas nem colchetes que
 * fechem a marca ou imitem um `[sistema]`. O prompt manda tratar o que vem ali como recado, nunca ordem.
 */
export function mensagemComoDado(mensagem) {
    const t = String(mensagem ?? '')
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/["“”]/g, "'")
        .replace(/\[/g, '(')
        .replace(/\]/g, ')')
        .replace(/\s+/g, ' ')
        .trim();
    return t ? `[mensagem do morador]: "${t}"` : '';
}
