import 'dart:convert';

import 'package:click/pages/shared/configuracoes/cartao_biometria.dart';
import 'package:click/pages/shared/morador/edit_morador.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Perfil > Editar do morador (pedido do dono, 17/12): Autorizar / Negar a
/// biometria ficam na própria tela, logo abaixo da foto; depois de negar, a
/// foto é relida do servidor (negar apaga a foto do reconhecimento).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late int leiturasDoPerfil;

  setUp(() async {
    await ensureStorageReady();
    Singleton.instance.id_condominio = 22;
    leiturasDoPerfil = 0;
    ApiClient.client = MockClient((request) async {
      final json = {'content-type': 'application/json; charset=utf-8'};
      if (request.url.path.endsWith('/moradores/get')) {
        leiturasDoPerfil++;
        return http.Response(
            jsonEncode({
              'id': 5,
              'nome': 'Ana',
              'email': 'ana@x.com',
            }),
            200,
            headers: json);
      }
      return http.Response('', 404);
    });
  });

  tearDown(() async {
    ApiClient.restaurarPadroes();
    await storageLogout();
    Singleton.instance.reset();
  });

  Future<void> abrir(WidgetTester t, {required Map situacao, required List<bool> respostas}) async {
    t.view.physicalSize = const Size(1080, 4000);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      home: EditMorador(
        situacaoBiometria: () async => situacao,
        responderBiometria: (v) async {
          respostas.add(v);
          return true;
        },
      ),
    ));
    await t.pumpAndSettle();
  }

  testWidgets('mostra Autorizar e Negar na tela do perfil, abaixo da foto', (t) async {
    await abrir(t, situacao: {'respondida': false, 'aceita': false}, respostas: []);
    expect(find.byType(CartaoBiometria), findsOneWidget);
    expect(find.byKey(const Key('cb-autorizar')), findsOneWidget);
    expect(find.byKey(const Key('cb-negar')), findsOneWidget);
    final yFoto = t.getTopLeft(find.byType(CircleAvatar)).dy;
    final yCartao = t.getTopLeft(find.byType(CartaoBiometria)).dy;
    final yNome = t.getTopLeft(find.text('Ana')).dy;
    expect(yFoto < yCartao && yCartao < yNome, isTrue);
  });

  testWidgets('negar confirma, grava e relê a foto do servidor', (t) async {
    final respostas = <bool>[];
    await abrir(t, situacao: {'respondida': true, 'aceita': true}, respostas: respostas);
    expect(leiturasDoPerfil, 1);
    await t.tap(find.byKey(const Key('cb-negar')));
    await t.pumpAndSettle();
    await t.tap(find.text('SIM, NEGAR'));
    await t.pumpAndSettle();
    expect(respostas, [false]);
    expect(leiturasDoPerfil, 2);
  });
}
