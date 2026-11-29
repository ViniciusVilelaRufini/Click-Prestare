import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afirmaAvisoAoMorador, falaCurta, nomeFoiDito, visitanteDesistiu } from '../src/ia/cobranca-aviso.js';

test('afirmaAvisoAoMorador: afirmações de aviso ao morador (cenário 10) sim; síndico e futuro não', () => {
  for (const f of [
    'Estou avisando o morador e aguardando a resposta.',
    'Já avisei o morador.',
    'Notifiquei a moradora, um instante.',
    'O morador já foi avisado.',
    'Aguardando a resposta do morador.',
    'Chamei o morador pelo aplicativo.',
    'Avisando a unidade agora.',
  ]) assert.equal(afirmaAvisoAoMorador(f), true, f);
  for (const f of [
    'Avisei o síndico. Ligue 190.',
    'Avisei o síndico, aguardando a resposta.',
    'Estou aguardando a resposta.',
    'Vou avisar o morador, um instante.',
    'Posso avisar o morador pelo aplicativo?',
    'Qual é o seu nome completo?',
    '',
  ]) assert.equal(afirmaAvisoAoMorador(f), false, f);
});

test('nomeFoiDito: pergunta do nome com resposta, ou pergunta do rosto', () => {
  assert.equal(nomeFoiDito([{ papel: 'ia', texto: 'Qual é o seu nome completo?' }]), false);
  assert.equal(nomeFoiDito([{ papel: 'ia', texto: 'Qual é o seu nome completo?' }, { papel: 'visitante', texto: 'Ana Lima' }]), true);
  assert.equal(nomeFoiDito([{ papel: 'visitante', texto: 'Ana Lima' }, { papel: 'ia', texto: 'Para qual unidade?' }]), false);
  assert.equal(nomeFoiDito([{ papel: 'ia', texto: 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.' }]), true);
});

test('visitanteDesistiu: despedida ou desistência do visitante; "não quero" (do rosto) não é desistência', () => {
  for (const f of ['tchau', 'deixa pra lá', 'eu volto depois', 'foi engano', 'não precisa, obrigado', 'desisto']) {
    assert.equal(visitanteDesistiu([{ papel: 'visitante', texto: f }]), true, f);
  }
  for (const f of ['não quero', 'sim', 'bloco A 106']) assert.equal(visitanteDesistiu([{ papel: 'visitante', texto: f }]), false, f);
  assert.equal(visitanteDesistiu([{ papel: 'ia', texto: 'tchau' }]), false, 'só a fala do visitante');
});

test('falaCurta: até 3 palavras', () => {
  assert.equal(falaCurta('a'), true);
  assert.equal(falaCurta('8 x'), true);
  assert.equal(falaCurta('do bloco a'), true);
  assert.equal(falaCurta('cento e seis do bloco'), false);
});

test('prometeAvisoAoMorador: promessa de avisar o morador (e só o morador)', async () => {
  const { prometeAvisoAoMorador } = await import('../src/ia/cobranca-aviso.js');
  for (const f of ['Aguarde um instante, vou avisar o morador.', 'Vou chamar o morador agora.', 'Vou notificar a unidade.'])
    assert.equal(prometeAvisoAoMorador(f), true, f);
  for (const f of ['Vou avisar o síndico.', 'Avisei o morador.', 'Posso avisar o morador?', 'Vou tirar a foto.', ''])
    assert.equal(prometeAvisoAoMorador(f), false, f);
});
