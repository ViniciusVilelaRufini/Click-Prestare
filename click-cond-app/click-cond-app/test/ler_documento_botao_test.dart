import 'dart:async';

import 'package:click/utils/leitura_documento.dart';
import 'package:click/widgets/ler_documento_botao.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

typedef _Res = ({LeituraDocumento? leitura, String? erro});

Widget _app(Widget filho) => MaterialApp(home: Scaffold(body: filho));

final _cheia = LeituraDocumento.fromJson({
  'leitura': {'nome': 'Lia Souza', 'nascimento': '2015-03-10'},
  'confianca': {},
});
final _vazia = LeituraDocumento.fromJson({
  'leitura': {'tipo': 'rg', 'orgao_emissor': 'SSP/SP'},
  'confianca': {},
});

void main() {
  testWidgets('botão: Lendo documento… enquanto espera; leitura vazia mostra aviso e não chama aoLer', (tester) async {
    final resposta = Completer<_Res>();
    final lidas = <LeituraDocumento>[];
    final enviadas = <String>[];
    await tester.pumpWidget(_app(LerDocumentoBotao(
      escolherFoto: () async => 'data:image/jpeg;base64,AA',
      ler: (d) {
        enviadas.add(d);
        return resposta.future;
      },
      aoLer: lidas.add,
    )));
    expect(find.text('Ler documento'), findsOneWidget);

    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pump();
    expect(find.text('Lendo documento…'), findsOneWidget);
    expect(enviadas, ['data:image/jpeg;base64,AA']);

    // Toque repetido durante a leitura é ignorado.
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pump();
    expect(enviadas, hasLength(1));

    resposta.complete((leitura: _vazia, erro: null));
    await tester.pumpAndSettle();
    expect(find.text('Ler documento'), findsOneWidget);
    expect(find.text('Não consegui ler o documento. Tente outra foto ou preencha à mão.'), findsOneWidget);
    expect(lidas, isEmpty);
  });

  testWidgets('leitura com dados chama aoLer e não mostra aviso', (tester) async {
    final lidas = <LeituraDocumento>[];
    await tester.pumpWidget(_app(LerDocumentoBotao(
      escolherFoto: () async => 'data:image/jpeg;base64,AA',
      ler: (_) async => (leitura: _cheia, erro: null),
      aoLer: lidas.add,
    )));
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
    expect(lidas, [_cheia]);
    expect(find.byKey(const Key('aviso-ler-documento')), findsNothing);
  });

  testWidgets('erro da API vira aviso (429 com o texto do limite)', (tester) async {
    await tester.pumpWidget(_app(LerDocumentoBotao(
      escolherFoto: () async => 'data:image/jpeg;base64,AA',
      ler: (_) async => (leitura: null, erro: 'Limite diário de leituras atingido. Preencha à mão.'),
      aoLer: (_) => fail('não devia chamar aoLer'),
    )));
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
    expect(find.text('Limite diário de leituras atingido. Preencha à mão.'), findsOneWidget);
  });

  testWidgets('cancelar a foto não chama ler', (tester) async {
    var leu = 0;
    await tester.pumpWidget(_app(LerDocumentoBotao(
      escolherFoto: () async => null,
      ler: (_) async {
        leu++;
        return (leitura: _cheia, erro: null);
      },
      aoLer: (_) => fail('não devia chamar aoLer'),
    )));
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
    expect(leu, 0);
    expect(find.text('Ler documento'), findsOneWidget);
    expect(find.byKey(const Key('aviso-ler-documento')), findsNothing);
  });

  testWidgets('nova tentativa limpa o aviso anterior', (tester) async {
    var vez = 0;
    await tester.pumpWidget(_app(LerDocumentoBotao(
      escolherFoto: () async => 'data:image/jpeg;base64,AA',
      ler: (_) async => (vez++ == 0) ? (leitura: _vazia, erro: null) : (leitura: _cheia, erro: null),
      aoLer: (_) {},
    )));
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('aviso-ler-documento')), findsOneWidget);
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('aviso-ler-documento')), findsNothing);
  });

  testWidgets('escolherFoto que lança mostra o aviso genérico e libera o botão', (tester) async {
    await tester.pumpWidget(_app(LerDocumentoBotao(
      escolherFoto: () async => throw Exception('câmera falhou'),
      ler: (_) async => (leitura: _cheia, erro: null),
      aoLer: (_) => fail('não devia chamar aoLer'),
    )));
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
    expect(find.text('Não deu para ler o documento. Preencha à mão.'), findsOneWidget);
    expect(find.text('Ler documento'), findsOneWidget);
  });
}
