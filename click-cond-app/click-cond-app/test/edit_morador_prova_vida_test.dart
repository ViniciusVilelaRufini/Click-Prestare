import 'dart:convert';
import 'dart:io';

import 'package:camera/camera.dart' show XFile;
import 'package:click/pages/shared/morador/edit_morador.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/foto_rosto.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/pages/singleton.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Perfil > Editar do morador: `prova_vida` só vai quando a foto mudou nesta
/// tela (editar o telefone não mexe na marca da foto que já está lá).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<Map<String, dynamic>> enviados;
  late File jpeg;

  setUp(() async {
    await ensureStorageReady();
    Singleton.instance.id_condominio = 22;
    enviados = [];
    final dir = Directory.systemTemp.createTempSync('edit_morador_prova');
    jpeg = File('${dir.path}/selfie.jpg')
      ..writeAsBytesSync([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0xFF, 0xD9]);
    ApiClient.client = MockClient((request) async {
      final json = {'content-type': 'application/json; charset=utf-8'};
      if (request.url.path.endsWith('/moradores/get')) {
        return http.Response(
            jsonEncode({'id': 5, 'nome': 'Ana', 'email': 'ana@x.com'}), 200,
            headers: json);
      }
      if (request.url.path.endsWith('/moradores/update')) {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        enviados.add(body['morador'] as Map<String, dynamic>);
        return http.Response(
            jsonEncode({
              'token': 't',
              'user': {'id': 5, 'nome': 'Ana'}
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

  Future<void> abrirESalvar(WidgetTester t, {FotoRosto? foto}) async {
    t.view.physicalSize = const Size(1080, 4000);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    await t.pumpWidget(
        MaterialApp(home: EditMorador(escolherFoto: (_) async => foto)));
    await t.pumpAndSettle();
    if (foto != null) {
      await t.tap(find.byIcon(PhosphorIcons.camera).first);
      await t.pumpAndSettle();
    }
    await t.tap(find.byIcon(PhosphorIcons.floppyDisk));
    // O botão gira enquanto salva e a mensagem de sucesso tem animação:
    // pumpAndSettle não assenta, então avança o relógio aos poucos.
    for (var i = 0; i < 10; i++) {
      await t.pump(const Duration(milliseconds: 200));
    }
  }

  testWidgets('sem trocar a foto não manda prova_vida', (t) async {
    await abrirESalvar(t);
    expect(enviados, hasLength(1));
    expect(enviados.single.containsKey('prova_vida'), isFalse);
  });

  testWidgets('selfie com prova de vida manda "feita"', (t) async {
    await abrirESalvar(t,
        foto: FotoRosto(XFile(jpeg.path), provaDeVidaFeita: true));
    expect(enviados.single['prova_vida'], 'feita');
    expect(enviados.single['photo'], startsWith('data:image/jpeg;base64,'));
  });

  testWidgets('foto da galeria (sem prova) manda "sem_prova"', (t) async {
    await abrirESalvar(t,
        foto: FotoRosto(XFile(jpeg.path), provaDeVidaFeita: false));
    expect(enviados.single['prova_vida'], 'sem_prova');
  });
}
