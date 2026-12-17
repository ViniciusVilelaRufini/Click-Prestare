import 'dart:convert';

import 'package:click/pages/shared/morador/new_morador.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _foto = 'data:image/jpeg;base64,/9j/AA';

String _leitura({String? nome = 'Lia Souza', String? cpf, String? rg = '12.345.678-9', String? nascimento = '2015-03-10'}) =>
    jsonEncode({
      'leitura': {'tipo': 'rg', 'nome': nome, 'cpf': cpf, 'nascimento': nascimento, 'rg': rg, 'orgao_emissor': 'SSP/SP'},
      'confianca': {'nome': 'alta', 'rg': 'baixa', 'nascimento': 'alta'},
    });

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final pedidos = <Map<String, dynamic>>[];
  var resposta = _leitura();

  setUp(() async {
    await ensureStorageReady();
    storageMorador({
      'token': 'token-morador',
      'user': {'id': 7, 'nome': 'Ana'},
    });
    Singleton.instance.id_condominio = 22;
    Singleton.instance.id_apartamento = 10;
    Singleton.instance.apto_tipo = 'Proprietário';
    pedidos.clear();
    resposta = _leitura();
    ApiClient.client = MockClient((req) async {
      pedidos.add({'path': req.url.path, 'body': jsonDecode(req.body)});
      return http.Response(resposta, 200, headers: {'content-type': 'application/json; charset=utf-8'});
    });
  });

  tearDown(() async {
    ApiClient.restaurarPadroes();
    await storageLogout();
    Singleton.instance.reset();
  });

  Future<void> abrir(WidgetTester tester, {String tipo = 'Membro', Future<String?> Function()? foto}) async {
    tester.view.physicalSize = const Size(2400, 6000); // fonte de teste é larga
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: NewMorador(
        isEdit: false,
        apto: '101',
        bloco: 'A',
        tipo: tipo,
        id_apto: '10',
        escolherFotoDocumento: foto ?? () async => _foto,
      ),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> lerDocumento(WidgetTester tester) async {
    await tester.ensureVisible(find.byKey(const Key('btn-ler-documento')));
    await tester.tap(find.byKey(const Key('btn-ler-documento')));
    await tester.pumpAndSettle();
  }

  List<String> textosDosCampos(WidgetTester tester) =>
      tester.widgetList<TextField>(find.byType(TextField)).map((t) => t.controller?.text ?? '').toList();

  testWidgets('proprietário: lê, preenche nome, documento (RG) e nascimento, destaca e não mexe na foto de rosto',
      (tester) async {
    await abrir(tester);
    expect(find.byKey(const Key('btn-ler-documento')), findsOneWidget);
    await lerDocumento(tester);

    expect(pedidos, hasLength(1));
    expect(pedidos.single['path'], endsWith('/condominios/22/documento/ler'));
    expect(pedidos.single['body'], {'imagem': _foto, 'id_apartamento': 10});

    final textos = textosDosCampos(tester);
    expect(textos, containsAll(['Lia Souza', '123456789', '10/03/2015']));
    expect(find.byKey(const Key('lido-doc-nome')), findsOneWidget);
    expect(find.byKey(const Key('lido-doc-documento')), findsOneWidget);
    expect(find.byKey(const Key('lido-doc-nascimento')), findsOneWidget);
    expect(find.text('lido do documento — confira com atenção'), findsOneWidget); // documento veio do RG em dúvida
    expect(find.byKey(const Key('resumo-ler-documento')), findsOneWidget);
    expect(find.text('Preenchido do documento: nome, documento, data de nascimento — confira.'), findsOneWidget);

    // Nascimento passou por _onDataNascimentoChanged: 2015 → menor de idade.
    expect(tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, 'Menor de idade')).value, isTrue);

    // A foto de rosto segue a padrão: o documento nunca vira imageFile.
    final avatar = tester.widget<CircleAvatar>(find.byType(CircleAvatar).first);
    expect(avatar.backgroundImage, isA<AssetImage>());
  });

  testWidgets('campo já digitado não é sobrescrito: vira divergente; editar tira o destaque', (tester) async {
    await abrir(tester);
    final nome = find.byType(TextField).at(2); // bloco, apto, nome
    await tester.enterText(nome, 'Outra Pessoa');
    await tester.pump();
    await lerDocumento(tester);

    expect(textosDosCampos(tester), contains('Outra Pessoa'));
    expect(textosDosCampos(tester), isNot(contains('Lia Souza')));
    expect(find.byKey(const Key('diverge-doc-nome')), findsOneWidget);
    expect(find.text('o documento diz outro valor — confira'), findsOneWidget);

    await tester.enterText(nome, 'Outra Pessoa da Silva');
    await tester.pump();
    expect(find.byKey(const Key('diverge-doc-nome')), findsNothing);
    expect(find.byKey(const Key('lido-doc-documento')), findsOneWidget);
  });

  testWidgets('inquilino não vê o botão; cadastro de proprietário/inquilino também não', (tester) async {
    Singleton.instance.apto_tipo = 'Inquilino';
    await abrir(tester);
    expect(find.byKey(const Key('btn-ler-documento')), findsNothing);

    Singleton.instance.apto_tipo = 'Proprietário';
    await abrir(tester, tipo: 'Inquilino');
    expect(find.byKey(const Key('btn-ler-documento')), findsNothing);
  });

  testWidgets('cancelar a foto não chama a API', (tester) async {
    await abrir(tester, foto: () async => null);
    await lerDocumento(tester);
    expect(pedidos, isEmpty);
    expect(find.byKey(const Key('resumo-ler-documento')), findsNothing);
  });
}
