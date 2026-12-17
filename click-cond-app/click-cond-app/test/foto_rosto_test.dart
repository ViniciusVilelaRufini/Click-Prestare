import 'package:click/utils/foto_rosto.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';

/// Monta uma tela com um botão que chama getFotoRosto e guarda o resultado.
Future<List<FotoRosto?>> montar(
  WidgetTester t, {
  required String? origem,
  required List<ImageSource> pedidos,
  bool titular = false,
}) async {
  final resultados = <FotoRosto?>[];
  await t.pumpWidget(MaterialApp(
    home: Builder(
      builder: (c) => TextButton(
        onPressed: () async {
          resultados.add(await getFotoRosto(
            c,
            titular: titular,
            escolher: (_) async => origem,
            picker: (src) async {
              pedidos.add(src);
              return XFile('escolhida.jpg');
            },
          ));
        },
        child: const Text('foto'),
      ),
    ),
  ));
  await t.tap(find.text('foto'));
  await t.pumpAndSettle();
  return resultados;
}

void main() {
  testWidgets('galeria → FotoRosto(provaDeVidaFeita: false)', (t) async {
    final pedidos = <ImageSource>[];
    final r =
        await montar(t, origem: 'galeria', pedidos: pedidos, titular: true);
    expect(pedidos, [ImageSource.gallery]);
    expect(r.single!.arquivo.path, 'escolhida.jpg');
    expect(r.single!.provaDeVidaFeita, isFalse);
  });

  // A câmera de verdade (plugin `camera`) responde pelo canal abaixo.
  const canalCamera = MethodChannel('plugins.flutter.io/camera');
  void respostaDaCamera(Future<Object?> Function(MethodCall) h) =>
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(canalCamera, h);
  tearDown(() => TestDefaultBinaryMessengerBinding
      .instance.defaultBinaryMessenger
      .setMockMethodCallHandler(canalCamera, null));

  for (final caso in <String, Future<Object?> Function(MethodCall)>{
    'aparelho sem câmera': (_) async => <Object>[],
    'câmera recusada': (_) async =>
        throw PlatformException(code: 'CameraAccessDenied'),
  }.entries) {
    testWidgets(
        'câmera indisponível (${caso.key}) → cai no picker da câmera e '
        'provaDeVidaFeita false', (t) async {
      respostaDaCamera(caso.value);
      final pedidos = <ImageSource>[];
      final r =
          await montar(t, origem: 'camera', pedidos: pedidos, titular: true);
      expect(pedidos, [ImageSource.camera]);
      expect(r.single!.arquivo.path, 'escolhida.jpg');
      expect(r.single!.provaDeVidaFeita, isFalse);
    });
  }

  testWidgets('fechar o diálogo → null, sem abrir câmera nem picker',
      (t) async {
    final pedidos = <ImageSource>[];
    final r = await montar(t, origem: null, pedidos: pedidos);
    expect(pedidos, isEmpty);
    expect(r, [null]);
    expect(find.byType(TextButton), findsOneWidget); // nenhuma tela nova
  });
}
