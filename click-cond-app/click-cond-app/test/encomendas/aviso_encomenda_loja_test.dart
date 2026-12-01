import 'dart:convert';

import 'package:click/controllers/controller_encomendas.dart';
import 'package:click/pages/shared/encomendas/list_encomendas.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Dono 01/12: o "a chegar" sem loja informada ia como "Correios" (padrão do
/// seletor) e a API gravava "iFood" quando o campo faltava. Sem loja → vazio.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('lojaDoAviso', () {
    test('sem escolha, "Não informar" ou "Outro" → null', () {
      expect(lojaDoAviso(null), isNull);
      expect(lojaDoAviso(''), isNull);
      expect(lojaDoAviso('   '), isNull);
      expect(lojaDoAviso('Não informar'), isNull);
      expect(lojaDoAviso('Outro'), isNull);
    });

    test('loja escolhida vai como está', () {
      expect(lojaDoAviso('Mercado Livre'), 'Mercado Livre');
      expect(lojaDoAviso(' iFood '), 'iFood');
    });
  });

  group('diálogo "Aviso de Encomenda"', () {
    late List<Map<String, dynamic>> enviados;

    setUp(() {
      enviados = [];
      Singleton.instance.id_condominio = 11;
      Singleton.instance.apartamento = '106';
      Singleton.instance.bloco = 'A';
      ApiClient.client = MockClient((req) async {
        if (req.method == 'POST' && req.url.path.endsWith('/encomendas/cadastrar')) {
          enviados.add(jsonDecode(req.body) as Map<String, dynamic>);
          return http.Response('{"id": 1}', 201);
        }
        return http.Response('[]', 200);
      });
      storageMorador({
        'token': 't',
        'user': {'id': 1, 'nome': 'Ana'},
      });
    });

    tearDown(() async {
      ApiClient.restaurarPadroes();
      await storageLogout();
      Singleton.instance.reset();
    });

    Future<void> abrirDialogo(WidgetTester tester) async {
      await tester.pumpWidget(const MaterialApp(home: ListEncomendas()));
      await tester.pumpAndSettle();
      final ctx = tester.element(find.byType(ListEncomendas));
      (tester.state(find.byType(ListEncomendas)) as dynamic).openAddEncomenda(ctx);
      await tester.pumpAndSettle();
    }

    testWidgets('sem escolher a loja: nada pré-selecionado e recebido_de vai nulo', (tester) async {
      await abrirDialogo(tester);
      expect(find.text('Aviso de Encomenda'), findsOneWidget);
      // O seletor não começa em "Correios".
      expect(find.text('Correios'), findsNothing);

      await tester.enterText(find.byType(TextFormField).first, 'Fone de ouvido');
      await tester.tap(find.text('Cadastrar'));
      await tester.pumpAndSettle();

      expect(enviados, hasLength(1));
      expect(enviados.single.containsKey('recebido_de'), isTrue);
      expect(enviados.single['recebido_de'], isNull);
      expect(enviados.single['descricao'], 'Fone de ouvido');
    });

    testWidgets('escolhendo a loja: vai a escolhida', (tester) async {
      await abrirDialogo(tester);
      await tester.enterText(find.byType(TextFormField).first, 'Livro');
      await tester.tap(find.byType(DropdownButtonFormField<String?>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Mercado Livre').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cadastrar'));
      await tester.pumpAndSettle();

      expect(enviados.single['recebido_de'], 'Mercado Livre');
    });
  });
}
