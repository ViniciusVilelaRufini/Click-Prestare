import 'package:click/utils/leitura_documento.dart';
import 'package:flutter_test/flutter_test.dart';

LeituraDocumento _leitura(Map<String, dynamic> leitura, [Map<String, dynamic> confianca = const {}]) =>
    LeituraDocumento.fromJson({'leitura': leitura, 'confianca': confianca});

void main() {
  test('preenche só o vazio; RG quando não há CPF; data em dd/MM/yyyy', () {
    final l = LeituraDocumento.fromJson({
      'leitura': {
        'tipo': 'rg',
        'nome': 'Lia Souza',
        'cpf': null,
        'nascimento': '2015-03-10',
        'rg': '12.345.678-9',
        'orgao_emissor': 'SSP/SP',
      },
      'confianca': {'nome': 'alta', 'rg': 'baixa'},
    });
    expect(l.tipo, 'rg');
    expect(l.orgaoEmissor, 'SSP/SP');
    expect(l.confianca, {'nome': 'alta', 'rg': 'baixa'});
    final p = aplicarLeituraDocumento(nomeAtual: '', documentoAtual: '', nascimentoAtual: '', leitura: l);
    expect(p.nome, 'Lia Souza');
    expect(p.documento, '123456789');
    expect(p.nascimento, '10/03/2015');
    expect(p.preenchidos, {'nome', 'documento', 'nascimento'});
    expect(p.divergentes, isEmpty);
    // A dúvida do RG vale para o documento que veio dele.
    expect(p.baixaConfianca, {'documento'});
  });

  test('CPF tem prioridade sobre o RG e vai só com dígitos', () {
    final l = _leitura({'cpf': '52998224725', 'rg': 'MG-12.345.678'}, {'cpf': 'baixa'});
    final p = aplicarLeituraDocumento(nomeAtual: '', documentoAtual: ' ', nascimentoAtual: '', leitura: l);
    expect(p.documento, '52998224725');
    expect(p.preenchidos, {'documento'});
    expect(p.baixaConfianca, {'documento'});

    final soRg = _leitura({'rg': 'MG-12.345.678'});
    expect(aplicarLeituraDocumento(nomeAtual: '', documentoAtual: '', nascimentoAtual: '', leitura: soRg).documento,
        'MG12345678');
  });

  test('nunca sobrescreve; diferente vira divergente', () {
    final l = _leitura({'nome': 'Lia Souza', 'cpf': '52998224725', 'nascimento': '2015-03-10'});
    final p = aplicarLeituraDocumento(
      nomeAtual: 'Outra Pessoa',
      documentoAtual: '52998224725',
      nascimentoAtual: '11/03/2015',
      leitura: l,
    );
    expect(p.nome, isNull);
    expect(p.documento, isNull);
    expect(p.nascimento, isNull);
    expect(p.preenchidos, isEmpty);
    expect(p.divergentes, {'nome', 'nascimento'});
    expect(p.baixaConfianca, isEmpty);
  });

  test('igual sem acento, caixa ou espaços não diverge; documento já com o RG do mesmo papel também não', () {
    final l = _leitura({'nome': 'Lia Conceição', 'cpf': '52998224725', 'rg': '12.345.678-9', 'nascimento': '2015-03-10'});
    final p = aplicarLeituraDocumento(
      nomeAtual: '  LIA   conceicao ',
      documentoAtual: '123456789',
      nascimentoAtual: '10/03/2015',
      leitura: l,
    );
    expect(p.preenchidos, isEmpty);
    expect(p.divergentes, isEmpty);
  });

  test('resumo', () {
    final l = _leitura({'nome': 'Lia Souza', 'rg': '12.345.678-9', 'nascimento': '2015-03-10'});
    final p = aplicarLeituraDocumento(nomeAtual: '', documentoAtual: '', nascimentoAtual: '', leitura: l);
    expect(resumoLeituraDocumento(p), 'Preenchido do documento: nome, documento, data de nascimento — confira.');
    final so = aplicarLeituraDocumento(nomeAtual: 'Lia Souza', documentoAtual: '', nascimentoAtual: '1', leitura: l);
    expect(resumoLeituraDocumento(so), 'Preenchido do documento: documento — confira.');
    final nada = aplicarLeituraDocumento(nomeAtual: 'Lia', documentoAtual: 'X1', nascimentoAtual: '01/01/2000', leitura: l);
    expect(resumoLeituraDocumento(nada), 'Nada a preencher: os campos já estavam preenchidos.');
  });

  test('vazia: sem nome, documento nem data utilizáveis (só órgão emissor ou tipo conta como vazia)', () {
    expect(LeituraDocumento.fromJson({}).vazia, isTrue);
    expect(LeituraDocumento.fromJson({'leitura': null}).vazia, isTrue);
    expect(_leitura({'tipo': 'rg', 'orgao_emissor': 'SSP/SP'}).vazia, isTrue);
    expect(_leitura({'nome': '  ', 'rg': '-./', 'nascimento': 'ontem'}).vazia, isTrue);
    expect(_leitura({'nome': 'Lia Souza'}).vazia, isFalse);
    expect(_leitura({'rg': '123'}).vazia, isFalse);
    expect(_leitura({'nascimento': '2015-03-10'}).vazia, isFalse);
  });

  test('fromJson tolera tipos errados', () {
    final l = LeituraDocumento.fromJson({
      'leitura': {'nome': 12, 'cpf': true, 'nascimento': '2015-03-10'},
      'confianca': {'nome': 'baixa', 'cpf': 3},
    });
    expect(l.nome, isNull);
    expect(l.cpf, isNull);
    expect(l.nascimento, '2015-03-10');
    expect(l.confianca, {'nome': 'baixa'});
  });
}
