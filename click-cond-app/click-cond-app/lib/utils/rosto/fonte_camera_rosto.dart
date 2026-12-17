import 'dart:async';
import 'dart:io' show Platform;

import 'package:camera/camera.dart';
import 'package:click/utils/rosto/dica_rosto.dart';
import 'package:click/utils/rosto/luz_nitidez.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show DeviceOrientation;
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';

/// De onde a tela da câmera do rosto tira o preview, os quadros analisados
/// e a foto. A implementação real é [FonteCameraMlKit]; os testes usam uma
/// falsa.
abstract class FonteCameraRosto {
  /// Abre a câmera (frontal ou traseira) e começa a mandar quadros.
  /// Lança quando não há essa câmera, não há permissão ou a câmera não abre.
  Future<void> iniciar({required bool frontal});

  /// Quadros analisados. Um erro no stream quer dizer que o detector (ML
  /// Kit) não funciona neste aparelho.
  Stream<QuadroRosto> get quadros;

  Widget preview();

  Future<XFile> capturar();

  /// Fecha a câmera (dá para [iniciar] de novo). Com [definitivo], a fonte
  /// acaba: o stream [quadros] fecha e [iniciar] passa a lançar.
  Future<void> parar({bool definitivo = false});
}

/// O [FonteCameraRosto.iniciar] foi atropelado por um `parar` (tela fechou
/// ou o app foi para o fundo enquanto a câmera abria). Não é falta de câmera.
class IniciarCancelado implements Exception {
  const IniciarCancelado();
}

/// `camera` + ML Kit, tudo no aparelho: o quadro não sai do celular.
class FonteCameraMlKit implements FonteCameraRosto {
  /// Os parâmetros existem para os testes.
  FonteCameraMlKit({
    Future<List<CameraDescription>> Function()? cameras,
    CameraController Function(CameraDescription)? criarControle,
    FaceDetector Function()? criarDetector,
  })  : _cameras = cameras ?? availableCameras,
        _criarControle = criarControle ?? _controlePadrao,
        _criarDetector = criarDetector ?? _detectorPadrao;

  static CameraController _controlePadrao(CameraDescription camera) =>
      CameraController(
        camera,
        ResolutionPreset.high,
        enableAudio: false,
        imageFormatGroup: Platform.isAndroid
            ? ImageFormatGroup.nv21
            : ImageFormatGroup.bgra8888,
      );

  static FaceDetector _detectorPadrao() => FaceDetector(
        options: FaceDetectorOptions(
          enableClassification: true,
          performanceMode: FaceDetectorMode.fast,
        ),
      );

  final Future<List<CameraDescription>> Function() _cameras;
  final CameraController Function(CameraDescription) _criarControle;
  final FaceDetector Function() _criarDetector;

  /// No máximo 5 análises por segundo.
  static const intervaloMinimo = Duration(milliseconds: 200);

  static const _orientacoes = {
    DeviceOrientation.portraitUp: 0,
    DeviceOrientation.landscapeLeft: 90,
    DeviceOrientation.portraitDown: 180,
    DeviceOrientation.landscapeRight: 270,
  };

  final _quadros = StreamController<QuadroRosto>.broadcast();
  final _relogio = Stopwatch();
  CameraController? _controle;
  CameraDescription? _camera;
  FaceDetector? _detector;
  Duration? _ultimaAnalise;
  bool _ocupado = false;
  bool _detectorJaFuncionou = false;

  /// Cada `parar` muda a geração: um `iniciar` que estava esperando
  /// (câmeras, initialize) percebe que foi atropelado e descarta o que abriu.
  int _geracao = 0;
  bool _encerrada = false;

  @override
  Stream<QuadroRosto> get quadros => _quadros.stream;

  @override
  Future<void> iniciar({required bool frontal}) async {
    if (_encerrada) throw StateError('fonte da câmera encerrada');
    await parar();
    final geracao = _geracao;
    final cameras = await _cameras();
    if (geracao != _geracao) throw const IniciarCancelado();
    final direcao =
        frontal ? CameraLensDirection.front : CameraLensDirection.back;
    final camera = cameras.where((c) => c.lensDirection == direcao).firstOrNull;
    if (camera == null) {
      throw CameraException('semCamera', 'Sem câmera ${direcao.name}');
    }
    final controle = _criarControle(camera);
    try {
      // Permissão negada também cai aqui (CameraException).
      await controle.initialize();
    } catch (_) {
      await controle.dispose();
      rethrow;
    }
    if (geracao != _geracao) {
      await controle.dispose();
      throw const IniciarCancelado();
    }
    _controle = controle;
    _camera = camera;
    _detector = _criarDetector();
    _detectorJaFuncionou = false;
    _ultimaAnalise = null;
    _relogio
      ..reset()
      ..start();
    await controle.startImageStream(_aoQuadro);
    // Um `parar` durante o startImageStream já levou controle e detector.
    if (geracao != _geracao) throw const IniciarCancelado();
  }

  @override
  Widget preview() {
    final c = _controle;
    if (c == null || !c.value.isInitialized) {
      return const ColoredBox(color: Colors.black);
    }
    return CameraPreview(c);
  }

  @override
  Future<XFile> capturar() async {
    final c = _controle;
    if (c == null) throw StateError('câmera fechada');
    if (c.value.isStreamingImages) await c.stopImageStream();
    try {
      return await c.takePicture();
    } catch (_) {
      // Volta a analisar para a pessoa poder tentar de novo.
      if (!c.value.isStreamingImages) await c.startImageStream(_aoQuadro);
      rethrow;
    }
  }

  @override
  Future<void> parar({bool definitivo = false}) async {
    _geracao++;
    if (definitivo) _encerrada = true;
    final c = _controle;
    final d = _detector;
    _controle = null;
    _detector = null;
    _relogio.stop();
    if (c != null) {
      try {
        if (c.value.isStreamingImages) await c.stopImageStream();
      } catch (_) {}
      await c.dispose();
    }
    if (d != null) {
      try {
        await d.close();
      } catch (_) {}
    }
    if (definitivo && !_quadros.isClosed) await _quadros.close();
  }

  /// Quanto o buffer precisa girar (horário) para ficar em pé.
  int _rotacao(CameraController c, CameraDescription camera) {
    if (!Platform.isAndroid) return camera.sensorOrientation;
    final aparelho = _orientacoes[c.value.deviceOrientation] ?? 0;
    return camera.lensDirection == CameraLensDirection.front
        ? (camera.sensorOrientation + aparelho) % 360
        : (camera.sensorOrientation - aparelho + 360) % 360;
  }

  Future<void> _aoQuadro(CameraImage img) async {
    if (_ocupado) return; // o anterior ainda roda: descarta
    final agora = _relogio.elapsed;
    final ultima = _ultimaAnalise;
    if (ultima != null && agora - ultima < intervaloMinimo) return;
    final c = _controle;
    final camera = _camera;
    final detector = _detector;
    if (c == null || camera == null || detector == null) return;
    _ocupado = true;
    _ultimaAnalise = agora;
    try {
      final rotacao = _rotacao(c, camera);
      final plano = img.planes.first;
      final entrada = InputImage.fromBytes(
        bytes: plano.bytes,
        metadata: InputImageMetadata(
          size: Size(img.width.toDouble(), img.height.toDouble()),
          rotation: InputImageRotationValue.fromRawValue(rotacao) ??
              InputImageRotation.rotation0deg,
          format: Platform.isAndroid
              ? InputImageFormat.nv21
              : InputImageFormat.bgra8888,
          bytesPerRow: plano.bytesPerRow,
        ),
      );
      final faces = await detector.processImage(entrada);
      if (!identical(detector, _detector)) return; // câmera trocada/fechada
      _detectorJaFuncionou = true;
      if (!_quadros.isClosed) _quadros.add(_quadro(img, rotacao, faces));
    } catch (e) {
      // Falha antes de qualquer análise boa: o ML Kit não funciona aqui.
      // Depois disso, um quadro ruim é só descartado.
      // Erro de um detector já fechado (troca de câmera) não conta.
      if (!_detectorJaFuncionou &&
          identical(detector, _detector) &&
          !_quadros.isClosed) {
        _quadros.addError(e);
      }
    } finally {
      _ocupado = false;
    }
  }

  QuadroRosto _quadro(CameraImage img, int rotacao, List<Face> faces) {
    // No Android o ML Kit devolve a caixa no quadro já endireitado; no iOS,
    // no quadro como veio (que o plugin já entrega em pé).
    final girar = Platform.isAndroid ? rotacao : 0;
    final deitado = girar == 90 || girar == 270;
    final largura = (deitado ? img.height : img.width).toDouble();
    final altura = (deitado ? img.width : img.height).toDouble();
    final rostos = [
      for (final f in faces)
        RostoNoQuadro(
          esq: f.boundingBox.left / largura,
          topo: f.boundingBox.top / altura,
          larg: f.boundingBox.width / largura,
          alt: f.boundingBox.height / altura,
          yaw: f.headEulerAngleY,
          pitch: f.headEulerAngleX,
          olhoEsq: f.leftEyeOpenProbability,
          olhoDir: f.rightEyeOpenProbability,
        ),
    ];
    final principal = rostoPrincipal(rostos);
    if (principal == null) return QuadroRosto(rostos: rostos);

    // Brilho e nitidez no recorte do rosto, no plano Y (ou na luminância
    // do BGRA), reduzido para 64 px como no console.
    final plano = img.planes.first;
    final recorte = recorteCinzaReduzido(
      plano.bytes,
      largura: img.width,
      altura: img.height,
      bytesPorLinha: plano.bytesPerRow,
      bytesPorPixel: Platform.isAndroid ? 1 : 4,
      caixa: fracaoNoBufferBruto(girar, (
        esq: principal.esq,
        topo: principal.topo,
        larg: principal.larg,
        alt: principal.alt,
      )),
    );
    if (recorte == null) return QuadroRosto(rostos: rostos);
    return QuadroRosto(
      rostos: rostos,
      brilho: brilhoMedio(recorte.y, recorte.largura, recorte.altura, passo: 1),
      nitidez: nitidezLaplaciano(recorte.y, recorte.largura, recorte.altura,
          passo: 1),
    );
  }
}
