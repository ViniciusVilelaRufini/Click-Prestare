import 'dart:async';

import 'package:camera/camera.dart';
import 'package:click/utils/rosto/fonte_camera_rosto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';

const frontal = CameraDescription(
    name: '1',
    lensDirection: CameraLensDirection.front,
    sensorOrientation: 270);

class ControleFalso extends CameraController {
  ControleFalso(CameraDescription d, this.inicializar)
      : super(d, ResolutionPreset.high, enableAudio: false);

  final Future<void> Function() inicializar;
  int dispostos = 0;
  int streams = 0;

  @override
  Future<void> initialize() => inicializar();

  @override
  Future<void> startImageStream(onLatestImageAvailable onAvailable) async =>
      streams++;

  @override
  Future<void> stopImageStream() async {}

  @override
  Future<void> dispose() async {
    dispostos++;
    await super.dispose();
  }
}

class DetectorFalso extends FaceDetector {
  DetectorFalso() : super(options: FaceDetectorOptions());
  int fechados = 0;

  @override
  Future<void> close() async => fechados++;
}

/// Monta a fonte com câmera, controle e detector falsos.
class Bancada {
  Bancada({
    Future<List<CameraDescription>> Function()? cameras,
    Future<void> Function()? inicializar,
  }) {
    fonte = FonteCameraMlKit(
      cameras: cameras ?? () async => [frontal],
      criarControle: (d) {
        final c = ControleFalso(d, inicializar ?? () async {});
        controles.add(c);
        return c;
      },
      criarDetector: () {
        final d = DetectorFalso();
        detectores.add(d);
        return d;
      },
    );
  }

  late final FonteCameraMlKit fonte;
  final controles = <ControleFalso>[];
  final detectores = <DetectorFalso>[];
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('abre, manda quadros e parar libera controle e detector', () async {
    final b = Bancada();
    await b.fonte.iniciar(frontal: true);
    expect(b.controles.single.streams, 1);
    expect(b.detectores, hasLength(1));
    await b.fonte.parar();
    expect(b.controles.single.dispostos, 1);
    expect(b.detectores.single.fechados, 1);
  });

  test('sem a câmera pedida → lança, sem criar controle', () async {
    final b = Bancada();
    await expectLater(
        b.fonte.iniciar(frontal: false), throwsA(isA<CameraException>()));
    expect(b.controles, isEmpty);
  });

  test('permissão negada no initialize → descarta o controle e relança',
      () async {
    final b = Bancada(
        inicializar: () async =>
            throw CameraException('CameraAccessDenied', 'negada'));
    await expectLater(
        b.fonte.iniciar(frontal: true),
        throwsA(isA<CameraException>()
            .having((e) => e.code, 'code', 'CameraAccessDenied')));
    expect(b.controles.single.dispostos, 1);
    expect(b.detectores, isEmpty);
  });

  test('parar durante availableCameras → nada é criado', () async {
    final cameras = Completer<List<CameraDescription>>();
    final b = Bancada(cameras: () => cameras.future);
    final abrindo = b.fonte.iniciar(frontal: true);
    await Future<void>.delayed(Duration.zero);
    await b.fonte.parar();
    cameras.complete([frontal]);
    await expectLater(abrindo, throwsA(isA<IniciarCancelado>()));
    expect(b.controles, isEmpty);
    expect(b.detectores, isEmpty);
  });

  test('parar durante initialize → o controle novo é descartado', () async {
    final init = Completer<void>();
    final b = Bancada(inicializar: () => init.future);
    final abrindo = b.fonte.iniciar(frontal: true);
    await Future<void>.delayed(Duration.zero);
    expect(b.controles, hasLength(1));
    await b.fonte.parar();
    init.complete();
    await expectLater(abrindo, throwsA(isA<IniciarCancelado>()));
    expect(b.controles.single.dispostos, 1);
    expect(b.controles.single.streams, 0);
    expect(b.detectores, isEmpty);
  });

  test('parar definitivo fecha o stream de quadros e não reabre', () async {
    final b = Bancada();
    var fechou = false;
    b.fonte.quadros.listen((_) {}, onDone: () => fechou = true);
    await b.fonte.iniciar(frontal: true);
    await b.fonte.parar(definitivo: true);
    await Future<void>.delayed(Duration.zero);
    expect(fechou, isTrue);
    await expectLater(
        b.fonte.iniciar(frontal: true), throwsA(isA<StateError>()));
  });
}
