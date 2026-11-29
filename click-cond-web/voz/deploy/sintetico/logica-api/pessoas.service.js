// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/pessoas/pessoas.service.ts (só PessoasService.normalizarDoc).
// Não edite: mude a API e rode `npm run sintetico:preparar`.
export class PessoasService {
    static normalizarDoc(doc) {
        if (!doc)
            return null;
        const limpo = doc.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        return limpo.length > 0 ? limpo : null;
    }
}
