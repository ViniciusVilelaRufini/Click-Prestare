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
  FonteFalsa({this.lancar = false});

  final bool lancar;
  final _quadros = StreamController<QuadroRosto>.broadcast();
  final inicios = <bool>[];
  int capturas = 0;
  int paradas = 0;

  void enviar(QuadroRosto q) => _quadros.add(q);

  @override
  Future<void> iniciar({required bool frontal}) async {
    inicios.add(frontal);
    if (lancar) throw StateError('sem câmera');
  }

  @override
  Stream<QuadroRosto> get quadros => _quadros.stream;

  @override
  Widget preview() => const ColoredBox(color: Colors.black);

  @override
  Future<XFile> capturar() async {
    capturas++;
    return XFile('x.jpg');
  }

  @override
  Future<void> parar() async => paradas++;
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
final sorteioVirar = Random(2);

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

    // Virou 18°: cumpriu; o quadro está bom, então captura sozinho.
    await quadro(t, f, bom(yaw: 18));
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
    expect(f.paradas, greaterThanOrEqualTo(1));
  });
}
