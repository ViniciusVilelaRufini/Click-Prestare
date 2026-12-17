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

  it('biometria do visitante cadastrado pela portaria virtual: só com o consentimento do próprio visitante, maior de idade; senão só PIN', () => {
    const t = texto(politica());
    // Seção 5 (base legal e coleta) e seção 9 (portaria virtual) dizem a mesma coisa.
    expect(t).toContain('No cadastro feito pela portaria virtual do interfone, a foto é a da câmera do portão e só vai ao terminal quando o próprio visitante autoriza, por voz, o uso do rosto e declara ter 18 anos ou mais; sem isso, o cadastro sai sem foto, só com o PIN');
    expect(t).not.toContain('o envio ao terminal é autorizado pelo morador');
    expect(t).toContain('capturada no cadastro pelo app, pela portaria, pelo próprio terminal ou pela câmera do interfone do portão');
    expect(t).toContain('Quando o morador autoriza, o visitante pode ficar cadastrado no condomínio até o fim do dia com os dados que informou');
    expect(t).toContain('a portaria virtual pergunta ao próprio visitante se ele autoriza o cadastro do rosto');
    expect(t).toContain('sem o sim, o cadastro sai só com o PIN');
    expect(t).toContain('Visitante bloqueado no condomínio não é cadastrado');
  });

  it('documento e empresa ditos à portaria virtual: 90 dias, também na tabela de prazos', () => {
    const t = texto(politica());
    expect(t).toContain('O documento e a empresa que o visitante disser ficam no pedido ao morador também por 90 dias');
    expect(t).toContain('Documento e empresa ditos à portaria virtual do interfone 90 dias, apagados por rotina automática');
  });

  it('fotos com IA: conferência da foto, índice de duplicado e leitura de documento, tudo em São Paulo', () => {
    const t = texto(politica());
    expect(t).toContain('nenhuma imagem de rosto é criada ou alterada por inteligência artificial generativa');
    expect(t).toContain('guardada num índice exclusivo daquele condomínio no Amazon Rekognition, em São Paulo');
    expect(t).toContain('quando o consentimento é revogado');
    expect(t).toContain('Funcionários não entram nesse índice');
    expect(t).toContain('Qwen, executado pela Amazon na região de São Paulo');
    expect(t).toContain('Conferência da foto do rosto, índice de cadastro duplicado e leitura da foto do documento');
  });

  it('data de revisão atualizada no topo, no JSON-LD e no sitemap', () => {
    const html = politica();
    expect(html).toContain('Última atualização: <b>17 de dezembro de 2026</b>');
    expect(html).toContain('"dateModified":"2026-12-17"');
    expect(readFileSync(pub('sitemap.xml'), 'utf8')).toContain(
      '<loc>https://www.prestarecondominios.com.br/politica-de-privacidade.html</loc><lastmod>2026-12-17</lastmod>',
    );
  });
});
