import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const pub = (p: string) => join(process.cwd(), 'apps/portaria-web/public', p);
const politica = () => readFileSync(pub('politica-de-privacidade.html'), 'utf8');
const texto = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Portaria virtual do interfone (IA de voz da central): o que a LGPD pede que a política diga. */
describe('política de privacidade: portaria virtual', () => {
  it('diz que a voz do visitante é processada pela AWS nos Estados Unidos (Amazon Bedrock) para a conversa', () => {
    const t = texto(politica());
    expect(t).toContain('Portaria virtual do interfone.');
    expect(t).toContain('a voz do visitante é processada pela Amazon Web Services nos Estados Unidos, no Amazon Bedrock, para a conversa acontecer');
    expect(t).toContain('Portaria virtual do interfone: conversa por voz com o visitante no portão Estados Unidos');
    expect(t).toContain('portaria virtual do interfone (Bedrock nos Estados Unidos)');
  });

  it('transcrição e resumo por 90 dias, para a segurança do condomínio, também na tabela de prazos', () => {
    const t = texto(politica());
    expect(t).toContain('a transcrição e o resumo do atendimento, por 90 dias, para a segurança do condomínio');
    expect(t).toContain('Transcrição e resumo das conversas da portaria virtual do interfone 90 dias, apagados por rotina automática');
    expect(t).toContain('A classificação do atendimento (normal, suspeita ou urgente) fica guardada depois desse prazo');
  });

  it('a IA não toma decisões de acesso nem revela dados de moradores', () => {
    const t = texto(politica());
    expect(t).toContain('a portaria virtual não toma decisões de acesso');
    expect(t).toContain('não informa ao visitante nomes, telefones nem se há alguém na unidade');
  });

  it('data de revisão atualizada no topo, no JSON-LD e no sitemap', () => {
    const html = politica();
    expect(html).toContain('Última atualização: <b>28 de novembro de 2026</b>');
    expect(html).toContain('"dateModified":"2026-11-28"');
    expect(readFileSync(pub('sitemap.xml'), 'utf8')).toContain(
      '<loc>https://www.prestarecondominios.com.br/politica-de-privacidade.html</loc><lastmod>2026-11-28</lastmod>',
    );
  });
});
