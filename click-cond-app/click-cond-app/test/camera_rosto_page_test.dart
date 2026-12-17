import 'dart:async';
import 'dart:math';

import 'package:camera/camera.dart';
import 'package:click/pages/shared/camera_rosto/camera_rosto_page.dart';
import 'package:click/utils/rosto/dica_rosto.dart';
import 'package:click/utils/rosto/fonte_camera_rosto.dart';
import 'package:click/utils/rosto/prova_de_vida.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Câmera falsa: os quadros entram por [enviar]; capturar devolve x.jpg.
class FonteFalsa implements FonteCameraRosto {
  FonteFalsa({this.lancar = false, this.abertura, this.falhasCaptura = 0});

  final bool lancar;

  /// Quando dado, o primeiro `iniciar` só termina quando ele completar.
  final Completer<void>? abertura;
  int falhasCaptura;
  final _quadros = StreamController<QuadroRosto>.broadcast();
  final inicios = <bool>[];
  int capturas = 0;
  int paradas = 0;
  int definitivos = 0;

  void enviar(QuadroRosto q) => _quadros.add(q);

  /// O detector (ML Kit) falhou.
  void erro() => _quadros.addError(StateError('ML Kit indisponível'));

  @override
  Future<void> iniciar({required bool frontal}) async {
    inicios.add(frontal);
    if (lancar) throw StateError('sem câmera');
    final a = abertura;
    if (a != null && inicios.length == 1) await a.future;
  }

  @override
  Stream<QuadroRosto> get quadros => _quadros.stream;

  @override
  Widget preview() => const ColoredBox(color: Colors.black);

  @override
  Future<XFile> capturar() async {
    capturas++;
    if (falhasCaptura > 0) {
      falhasCaptura--;
      throw StateError('takePicture falhou');
    }
    return XFile('x.jpg');
  }

  @override
  Future<void> parar({bool definitivo = false}) async {
    paradas++;
    if (definitivo) definitivos++;
  }
}

RostoNoQuadro rosto({double yaw = 0, double olhos = 0.9}) => RostoNoQuadro(
    esq: 0.3,
    topo: 0.25,
    larg: 0.4,
    alt: 0.45,
    yaw: yaw,
    pitch: 0,
    olhoEsq: olhos,
    olhoDir: olhos);

QuadroRosto bom({double yaw = 0, double olhos = 0.9}) => QuadroRosto(
    rostos: [rosto(yaw: yaw, olhos: olhos)], brilho: 120, nitidez: 100);

QuadroRosto escuro({double yaw = 0, double olhos = 0.9}) => QuadroRosto(
    rostos: [rosto(yaw: yaw, olhos: olhos)], brilho: 30, nitidez: 100);

const semRosto = QuadroRosto(rostos: [], brilho: 120, nitidez: 100);

/// Random(2) sorteia "virar" (conferido no teste da prova de vida).
Random get sorteioVirar => Random(2);

class Aberta {
  final saidas = <SaidaCameraRosto?>[];
  bool voltou = false;
}

Future<Aberta> abrir(WidgetTester t, CameraRostoPage pagina) async {
  final aberta = Aberta();
  await t.pumpWidget(MaterialApp(
    home: Builder(
      builder: (c) => TextButton(
        onPressed: () async {
          final s = await Navigator.of(c).push<SaidaCameraRosto?>(
              MaterialPageRoute(builder: (_) => pagina));
          aberta.saidas.add(s);
          aberta.voltou = true;
        },
        child: const Text('abrir'),
      ),
    ),
  ));
  await t.tap(find.text('abrir'));
  await t.pumpAndSettle();
  return aberta;
}

Future<void> quadro(WidgetTester t, FonteFalsa f, QuadroRosto q) async {
  f.enviar(q);
  await t.pump();
  await t.pump();
}

void main() {
  testWidgets('mostra a dica do quadro e abre na câmera frontal', (t) async {
    final f = FonteFalsa();
    await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    expect(f.inicios, [true]);
    await quadro(t, f, semRosto);
    expect(find.text('Não achei um rosto'), findsOneWidget);
    await quadro(t, f, escuro());
    expect(find.text('Falta luz'), findsOneWidget);
    await quadro(t, f, bom());
    expect(find.text('Foto boa'), findsOneWidget);
  });

  testWidgets('"Virar câmera" reabre na traseira', (t) async {
    final f = FonteFalsa();
    await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    await t.tap(find.text('Virar câmera'));
    await t.pumpAndSettle();
    expect(f.inicios, [true, false]);
    expect(f.paradas, greaterThanOrEqualTo(1));
  });

  testWidgets(
      'titular: botão escondido; desafio cumprido + quadro bom → '
      'pop(FotoCapturada(provaDeVidaFeita: true))', (t) async {
    final f = FonteFalsa();
    final a = await abrir(
        t, CameraRostoPage(provaDeVida: true, fonte: f, sorteio: sorteioVirar));
    expect(find.text(textoDesafio[Desafio.virar]!), findsOneWidget);
    expect(find.text('Usar esta foto'), findsNothing);

    // Foto boa antes do desafio não captura.
    await quadro(t, f, bom(yaw: 0));
    await quadro(t, f, bom(yaw: 5));
    expect(f.capturas, 0);
    expect(find.text('Usar esta foto'), findsNothing);

    // Virou 18°: cumpriu, mas não captura no mesmo quadro (rosto girando).
    await quadro(t, f, bom(yaw: 18));
    expect(f.capturas, 0);
    // Quadro bom depois, ainda com |yaw| > 10: não captura.
    await quadro(t, f, bom(yaw: 15));
    expect(f.capturas, 0);
    // De frente (|yaw| <= 10) e bom: captura sozinho.
    await quadro(t, f, bom(yaw: 5));
    await t.pumpAndSettle();
    expect(f.capturas, 1);
    expect(a.voltou, isTrue);
    final s = a.saidas.single;
    expect(s, isA<FotoCapturada>());
    expect((s as FotoCapturada).provaDeVidaFeita, isTrue);
    expect(s.arquivo.path, 'x.jpg');
  });

  testWidgets(
      'titular: desafio cumprido e 5 s sem quadro bom → "Usar esta foto" '
      'pede confirmação', (t) async {
    final f = FonteFalsa();
    final a = await abrir(
        t, CameraRostoPage(provaDeVida: true, fonte: f, sorteio: sorteioVirar));
    await quadro(t, f, escuro(yaw: 0));
    await quadro(t, f, escuro(yaw: 20)); // cumpriu, mas está escuro
    expect(f.capturas, 0);
    expect(find.text('Usar esta foto'), findsNothing);

    await t.pump(const Duration(seconds: 4));
    expect(find.text('Usar esta foto'), findsNothing);
    await t.pump(const Duration(seconds: 1));
    expect(find.text('Usar esta foto'), findsOneWidget);

    await t.tap(find.text('Usar esta foto'));
    await t.pumpAndSettle();
    expect(find.text(textoConfirmarFoto), findsOneWidget);
    await t.tap(find.text('USAR MESMO ASSIM'));
    await t.pumpAndSettle();
    expect(f.capturas, 1);
    final s = a.saidas.single as FotoCapturada;
    expect(s.provaDeVidaFeita, isTrue);
  });

  testWidgets('titular: desafio expirado sorteia outro', (t) async {
    final f = FonteFalsa();
    await abrir(
        t, CameraRostoPage(provaDeVida: true, fonte: f, sorteio: Random(2)));
    // Random(2): virar e depois o próximo sorteio do mesmo Random.
    final r = Random(2)..nextInt(2);
    final proximo = Desafio.values[r.nextInt(2)];
    await quadro(t, f, bom());
    await t.pump(const Duration(seconds: 20));
    await quadro(t, f, bom());
    expect(find.text(textoDesafio[proximo]!), findsOneWidget);
    expect(f.capturas, 0);
  });

  testWidgets(
      'terceiro: "Usar esta foto" com dica ruim pede textoConfirmarFoto; '
      '"Cancelar" não captura', (t) async {
    final f = FonteFalsa();
    final a = await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    expect(find.text('Usar esta foto'), findsOneWidget);
    expect(find.text('Pisque os olhos'), findsNothing);
    expect(find.text('Vire o rosto devagar para o lado'), findsNothing);
    await quadro(t, f, escuro());

    await t.tap(find.text('Usar esta foto'));
    await t.pumpAndSettle();
    expect(find.text(textoConfirmarFoto), findsOneWidget);
    await t.tap(find.text('CANCELAR')); // botões do app saem em caixa alta
    await t.pumpAndSettle();
    expect(f.capturas, 0);
    expect(a.voltou, isFalse);

    // Com foto boa, usa direto, sem perguntar e sem prova de vida.
    await quadro(t, f, bom());
    await t.tap(find.text('Usar esta foto'));
    await t.pumpAndSettle();
    expect(find.text(textoConfirmarFoto), findsNothing);
    expect(f.capturas, 1);
    final s = a.saidas.single as FotoCapturada;
    expect(s.provaDeVidaFeita, isFalse);
  });

  testWidgets('terceiro: foto boa não captura sozinha', (t) async {
    final f = FonteFalsa();
    final a = await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    await quadro(t, f, bom());
    await t.pump(const Duration(seconds: 6));
    expect(f.capturas, 0);
    expect(a.voltou, isFalse);
  });

  testWidgets('iniciar lança → pop(CameraIndisponivel)', (t) async {
    final f = FonteFalsa(lancar: true);
    final a = await abrir(t, CameraRostoPage(provaDeVida: true, fonte: f));
    await t.pumpAndSettle();
    expect(a.voltou, isTrue);
    expect(a.saidas.single, isA<CameraIndisponivel>());
  });

  testWidgets('fechar → pop(null) sem capturar', (t) async {
    final f = FonteFalsa();
    final a = await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    await t.tap(find.byTooltip('Fechar'));
    await t.pumpAndSettle();
    expect(a.voltou, isTrue);
    expect(a.saidas.single, isNull);
    expect(f.capturas, 0);
    expect(f.definitivos, 1);
  });

  testWidgets('titular, piscar: captura só num quadro bom depois do que cumpre',
      (t) async {
    final f = FonteFalsa();
    final a = await abrir(
        t, CameraRostoPage(provaDeVida: true, fonte: f, sorteio: Random(1)));
    expect(find.text(textoDesafio[Desafio.piscar]!), findsOneWidget);
    await quadro(t, f, bom(olhos: 0.9));
    await quadro(t, f, bom(olhos: 0.1));
    await quadro(t, f, bom(olhos: 0.95)); // cumpre aqui
    expect(f.capturas, 0);
    await quadro(t, f, bom(olhos: 0.95));
    await t.pumpAndSettle();
    expect(f.capturas, 1);
    expect((a.saidas.single as FotoCapturada).provaDeVidaFeita, isTrue);
  });

  testWidgets('erro no stream do ML Kit → pop(CameraIndisponivel)', (t) async {
    final f = FonteFalsa();
    final a = await abrir(t, CameraRostoPage(provaDeVida: true, fonte: f));
    f.erro();
    await t.pumpAndSettle();
    expect(a.saidas.single, isA<CameraIndisponivel>());
  });

  testWidgets('sair com a confirmação aberta fecha o diálogo e a tela',
      (t) async {
    final f = FonteFalsa();
    final a = await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    await quadro(t, f, escuro());
    await t.tap(find.text('Usar esta foto'));
    await t.pumpAndSettle();
    expect(find.text(textoConfirmarFoto), findsOneWidget);
    f.erro();
    await t.pumpAndSettle();
    expect(a.saidas.single, isA<CameraIndisponivel>());
    expect(find.text(textoConfirmarFoto), findsNothing);
    expect(find.text('abrir'), findsOneWidget); // voltou à tela de origem
    expect(f.capturas, 0);
  });

  testWidgets('"Virar câmera" desabilitado até a primeira abertura terminar',
      (t) async {
    final abertura = Completer<void>();
    final f = FonteFalsa(abertura: abertura);
    await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
    await t.tap(find.text('Virar câmera'));
    await t.pump();
    expect(f.inicios, [true]);
    abertura.complete();
    await t.pumpAndSettle();
    await t.tap(find.text('Virar câmera'));
    await t.pumpAndSettle();
    expect(f.inicios, [true, false]);
  });

  testWidgets('trocar de câmera recomeça o desafio mesmo já cumprido',
      (t) async {
    final f = FonteFalsa();
    final a = await abrir(
        t, CameraRostoPage(provaDeVida: true, fonte: f, sorteio: sorteioVirar));
    await quadro(t, f, escuro(yaw: 0));
    await quadro(t, f, escuro(yaw: 20)); // cumpriu
    expect(find.text('Pronto! Agora olhe para a câmera'), findsOneWidget);
    await t.tap(find.text('Virar câmera'));
    await t.pumpAndSettle();
    expect(find.text(textoDesafio[Desafio.virar]!), findsOneWidget);
    await quadro(t, f, bom(yaw: 0));
    await quadro(t, f, bom(yaw: 0));
    await t.pump(const Duration(seconds: 6));
    expect(f.capturas, 0);
    expect(find.text('Usar esta foto'), findsNothing);
    expect(a.voltou, isFalse);
  });

  testWidgets('captura que falha no titular espera 2 s antes de tentar de novo',
      (t) async {
    final f = FonteFalsa(falhasCaptura: 1);
    final a = await abrir(
        t, CameraRostoPage(provaDeVida: true, fonte: f, sorteio: sorteioVirar));
    await quadro(t, f, escuro(yaw: 0));
    await quadro(t, f, escuro(yaw: 20)); // cumpriu
    await quadro(t, f, bom(yaw: 0)); // tenta e falha
    expect(f.capturas, 1);
    await quadro(t, f, bom(yaw: 0));
    await quadro(t, f, bom(yaw: 0));
    expect(f.capturas, 1); // sem loop
    expect(find.text('Usar esta foto'), findsOneWidget);
    await t.pump(const Duration(seconds: 2));
    await quadro(t, f, bom(yaw: 0));
    await t.pumpAndSettle();
    expect(f.capturas, 2);
    expect(a.saidas.single, isA<FotoCapturada>());
  });

  group('app em segundo plano', () {
    Future<void> ciclo(WidgetTester t, List<AppLifecycleState> estados) async {
      for (final e in estados) {
        t.binding.handleAppLifecycleStateChanged(e);
        await t.pump();
      }
    }

    const paraOFundo = [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
    ];
    const deVolta = [
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ];

    testWidgets('para a câmera no fundo, ignora quadros e reabre na volta',
        (t) async {
      final f = FonteFalsa();
      final a = await abrir(t,
          CameraRostoPage(provaDeVida: true, fonte: f, sorteio: sorteioVirar));
      await quadro(t, f, bom(yaw: 0)); // base do "virar"
      await ciclo(t, paraOFundo);
      expect(f.paradas, 1);
      expect(f.definitivos, 0);
      await quadro(t, f, escuro(yaw: 30)); // ignorado no fundo
      // Timers pausados: o prazo de 20 s não corre no fundo.
      await t.pump(const Duration(seconds: 25));
      await ciclo(t, deVolta);
      await t.pumpAndSettle();
      expect(f.inicios, [true, true]);
      expect(a.voltou, isFalse);
      // O desafio seguiu de onde estava: base 0, virar 20 cumpre.
      await quadro(t, f, escuro(yaw: 20));
      expect(find.text('Pronto! Agora olhe para a câmera'), findsOneWidget);
    });

    testWidgets(
        'inactive durante a abertura (alerta de permissão do iOS) não '
        'para nem sai', (t) async {
      final abertura = Completer<void>();
      final f = FonteFalsa(abertura: abertura);
      final a = await abrir(t, CameraRostoPage(provaDeVida: false, fonte: f));
      await ciclo(t, [AppLifecycleState.inactive]);
      abertura.complete();
      await ciclo(t, [AppLifecycleState.resumed]);
      await t.pumpAndSettle();
      expect(f.paradas, 0);
      expect(f.inicios, [true]);
      expect(a.voltou, isFalse);
      await quadro(t, f, bom());
      expect(find.text('Foto boa'), findsOneWidget);
    });
  });
}
