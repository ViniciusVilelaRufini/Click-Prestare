import 'dart:convert';

import 'package:click/pages/shared/interfone/historico_interfone.dart';
import 'package:click/pages/sindico/list_condominiums.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/cond_cache.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _json = {'content-type': 'application/json; charset=utf-8'};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late bool ativo;
  late Object? painel;
  late int statusPainel;

  setUp(() async {
    await ensureStorageReady();
    ativo = true;
    statusPainel = 200;
    painel = {
      'faciais': [
        {'id': 5, 'nome': 'Facial principal', 'conectado': true},
      ],
      'portaria_online': true,
      'pendentes': [],
      'nao_atendidas_novas': 0,
    };
    ApiClient.client = MockClient((r) async {
      final path = r.url.path;
      if (path.endsWith('/moradores/list-condominios')) {
        return http.Response(
            jsonEncode([
              {'id': 22, 'nome': 'Residencial Teste', 'apto_id': 7, 'apto': '106', 'apto_bloco': 'A', 'saldo': '0'},
            ]),
            200,
            headers: _json);
      }
      if (path.contains('dashboard/summary')) return http.Response(jsonEncode({'packages': 1}), 200, headers: _json);
      if (path.contains('moradores/get')) return http.Response('{}', 200, headers: _json);
      if (path.endsWith('/interfone/disponivel')) return http.Response(jsonEncode({'ativo': ativo}), 200, headers: _json);
      if (path.endsWith('/interfone/painel')) return http.Response(jsonEncode(painel), statusPainel, headers: _json);
      return http.Response('[]', 200, headers: _json);
    });
    storageMorador({'token': 't', 'user': {'id': 4, 'nome': 'Mora'}});
  });

  tearDown(() async {
    ApiClient.restaurarPadroes();
    await storageLogout();
    Singleton.instance.reset();
    CondCache.clear();
  });

  Future<void> abrir(WidgetTester tester, {double largura = 400}) async {
    tester.view.physicalSize = Size(largura * 3, 2400 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const MaterialApp(home: ListCondomiums()));
    await tester.pumpAndSettle();
  }

  testWidgets('módulo ligado: INTERFONE no lugar de ENCOMENDAS, com "Facial conectado"', (tester) async {
    await abrir(tester);
    expect(find.text('INTERFONE'), findsOneWidget);
    expect(find.text('Facial conectado'), findsOneWidget);
    expect(find.text('1 aguardando retirada'), findsNothing);
    await tester.tap(find.text('INTERFONE'));
    await tester.pumpAndSettle();
    final page = tester.widget<HistoricoInterfonePage>(find.byType(HistoricoInterfonePage));
    expect(page.idApartamento, 7);
  });

  testWidgets('com não atendidas: "2 não atendidas"', (tester) async {
    painel = {'faciais': [], 'portaria_online': true, 'pendentes': [], 'nao_atendidas_novas': 2};
    await abrir(tester);
    expect(find.text('2 não atendidas'), findsOneWidget);
  });

  testWidgets('facial desconectado e nada novo: "Ligar para o portão"', (tester) async {
    painel = {
      'faciais': [
        {'id': 5, 'nome': 'F', 'conectado': false},
      ],
      'portaria_online': true,
      'pendentes': [],
      'nao_atendidas_novas': 0,
    };
    await abrir(tester);
    expect(find.text('Ligar para o portão'), findsOneWidget);
  });

  testWidgets('sem a API nova (painel 404): "Chamadas e portão"', (tester) async {
    statusPainel = 404;
    painel = {};
    await abrir(tester);
    expect(find.text('INTERFONE'), findsOneWidget);
    expect(find.text('Chamadas e portão'), findsOneWidget);
  });

  testWidgets('módulo desligado: mantém ENCOMENDAS', (tester) async {
    ativo = false;
    await abrir(tester);
    expect(find.text('INTERFONE'), findsNothing);
    expect(find.text('ENCOMENDAS'), findsWidgets);
    expect(find.text('1 aguardando retirada'), findsOneWidget);
  });

  testWidgets('tela estreita (360): sem overflow', (tester) async {
    painel = {'faciais': [], 'portaria_online': true, 'pendentes': [], 'nao_atendidas_novas': 120};
    await abrir(tester, largura: 360);
    expect(tester.takeException(), isNull);
    expect(find.text('120 não atendidas'), findsOneWidget);
  });
}
