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

  it('biometria do visitante cadastrado pela portaria virtual: foto da câmera do portão, autorizada pelo morador, até o fim do dia', () => {
    const t = texto(politica());
    // Seção 5 (base legal e coleta) e seção 9 (portaria virtual) dizem a mesma coisa.
    expect(t).toContain('No cadastro feito pela portaria virtual do interfone, a foto é a da câmera do portão e o envio ao terminal é autorizado pelo morador que recebe a visita, ao aceitar o pedido no app');
    expect(t).toContain('capturada no cadastro pelo app, pela portaria, pelo próprio terminal ou pela câmera do interfone do portão');
    expect(t).toContain('Quando o morador autoriza, o visitante pode ficar cadastrado no condomínio até o fim do dia com os dados que informou e a foto tirada pela câmera do portão, que vai aos terminais de reconhecimento facial para a entrada nesse período');
    expect(t).toContain('Visitante bloqueado no condomínio não é cadastrado');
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
