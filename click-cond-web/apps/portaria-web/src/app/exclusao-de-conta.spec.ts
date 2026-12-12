import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 12/12 (revisão LGPD): a página dizia que o arquivo da foto (rosto e documento) era "Apagado junto
 * com a conta". O bucket é versionado e o role da API não tem s3:DeleteObjectVersion: o DeleteObject
 * só cria o marcador de exclusão e a versão anterior fica recuperável até a regra de 90 dias das
 * versões não correntes. A declaração ao titular (art. 6º VI e art. 9º) precisa dizer isso.
 */
const html = () => readFileSync(join(process.cwd(), 'apps/portaria-web/public/exclusao-de-conta.html'), 'utf8');
const texto = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Texto da linha da tabela que começa com `rotulo`. */
function linha(rotulo: string): string {
  const linhas = html().match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  const achada = linhas.find((l) => texto(l).startsWith(rotulo));
  if (!achada) throw new Error(`linha "${rotulo}" não encontrada`);
  return texto(achada);
}

describe('exclusao-de-conta.html — o que acontece com o arquivo da foto', () => {
  it('diz que o arquivo sai na hora e que a cópia de segurança expira em até 90 dias', () => {
    const l = linha('Arquivo da foto no armazenamento');
    expect(l).toMatch(/apagado na hora/i);
    expect(l).toMatch(/cópias? de segurança/i);
    expect(l).toContain('até 90 dias');
  });

  it('não promete mais que o arquivo some por completo junto com a conta', () => {
    expect(linha('Arquivo da foto no armazenamento')).not.toMatch(/Apagado junto com a conta/);
  });

  // 12/12 (revisão da integração): a varredura diária de órfãos virou opt-in (FOTOS_ORFAS_VARREDURA=on)
  // e nada no deploy liga a variável. A página não pode prometer ao titular uma rotina que pode estar
  // desligada; diz o que vale sempre: o caminho do encarregado.
  it('não promete a rotina diária (a varredura de órfãos só roda se ligada no ambiente)', () => {
    const l = linha('Arquivo da foto no armazenamento');
    expect(l).not.toMatch(/rotina diária/i);
    expect(l).toMatch(/se a remoção falhar na hora[^.]*encarregado/i);
  });

  it('as fotos de visitante também avisam do prazo da cópia de segurança', () => {
    const t = texto(html());
    const i = t.indexOf('Para visitantes, as fotos de rosto e documento');
    expect(i).toBeGreaterThan(0);
    expect(t.slice(i, i + 300)).toMatch(/cópias? de segurança[^.]*até 90 dias/i);
  });
});
