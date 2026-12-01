import 'dart:async';
import 'dart:convert';

import 'package:click/pages/shared/interfone/tela_chamada.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/services/interfone/interfone_chamadas.dart';
import 'package:click/services/interfone/sip_voz.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _Sessao implements SessaoVoz {
  final StreamController<String> _c = StreamController<String>.broadcast();
  String _estado = 'conectando';
  final List<bool> altoFalantes = [];

  void mudar(String e) {
    _estado = e;
    _c.add(e);
  }

  @override
  Stream<String> get estado => _c.stream;
  @override
  String get estadoAtual => _estado;
  @override
  final ValueNotifier<bool> temVideo = ValueNotifier<bool>(false);
  @override
  void encerrar() {
    if (_estado == 'encerrada') return;
    mudar('encerrada');
  }

  @override
  void mudo(bool ligado) {}
  @override
  Future<void> altoFalante(bool ligado) async => altoFalantes.add(ligado);
}

const _entrada = {
  'id': 41,
  'token': 't',
  'wss': 'wss://voz/ws',
  'sip_uri': 'sip:entrar@voz',
  'ice': [],
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<String> rotas;
  late _Sessao sessao;

  setUp(() {
    rotas = [];
    sessao = _Sessao();
    ApiClient.tokenProvider = () => 's';
    ApiClient.client = MockClient((r) async {
      rotas.add('${r.method} ${r.url.path}');
      if (r.url.path.endsWith('/abrir')) return http.Response(jsonEncode({'ok': true}), 201);
      return http.Response(
          jsonEncode({
            'id': 41,
            'tipo': 'unidade_facial',
            'estado': 'chamando',
            'unidade': 'Bloco A · Apto 106',
            'portao': 'Facial principal',
          }),
          200);
    });
    InterfoneChamadas.redefinirParaTeste();
    ChamadaNaTela.redefinirParaTeste();
  });

  tearDown(() {
    ApiClient.restaurarPadroes();
    ChamadaNaTela.redefinirParaTeste();
  });

  testWidgets('ligar para o portão: tela com vídeo, oferta normal (recvonly), alto-falante e deslizar para abrir', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final conectados = <DadosEntrada>[];
    await tester.pumpWidget(MaterialApp(
      home: TelaChamada(
        id: 41,
        jaConectado: DadosEntrada.fromJson(_entrada),
        tipoInicial: 'unidade_facial',
        tituloInicial: 'Facial principal',
        conectar: (DadosEntrada d, RTCVideoRenderer? v) async {
          conectados.add(d);
          return sessao;
        },
        pedirMicrofone: () async => true,
        criarVideo: () async => null,
        encerrarTelaNativa: (_) async {},
        marcarConectada: (_) async {},
        sincronizarMudo: (_, __) async {},
        prepararSessao: () async {},
        esperaAoFechar: const Duration(milliseconds: 10),
      ),
    ));
    await tester.pumpAndSettle();
    // Entra direto (sem atender) e com a oferta normal (o servidor não renegocia o facial).
    expect(rotas.where((r) => r.endsWith('/atender')), isEmpty);
    expect(conectados.single.videoSendrecv, isFalse);
    // Layout com vídeo do facial (não o de voz da portaria).
    expect(find.byKey(const Key('interfone-video')), findsOneWidget);
    expect(find.text('FACIAL PRINCIPAL'), findsOneWidget);
    expect(find.byKey(const Key('interfone-ajuste-video')), findsOneWidget);
    expect(find.byKey(const Key('deslizar-polegar')), findsOneWidget);

    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    expect(find.text('AO VIVO'), findsOneWidget);
    expect(sessao.altoFalantes, [true]);

    await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(1000, 0));
    await tester.pumpAndSettle();
    expect(rotas, contains('POST /api/interfone/chamadas/41/abrir'));
    expect(find.text('Portão aberto'), findsOneWidget);

    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  test('facial_offline vira texto legível', () {
    expect(mensagemDaRecusa('facial_offline'), 'O portão está desconectado agora.');
  });

  group('ligarParaPortao', () {
    late Completer<http.Response> resposta;
    late List<Object?> corpos;

    setUp(() {
      resposta = Completer<http.Response>();
      corpos = [];
      ApiClient.client = MockClient((r) async {
        if (r.url.path.endsWith('/ligar-portao')) {
          corpos.add(jsonDecode(r.body));
          return resposta.future;
        }
        return http.Response('{}', 500);
      });
    });

    Future<BuildContext> montar(WidgetTester tester) async {
      late BuildContext ctx;
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (c) {
        ctx = c;
        return const SizedBox();
      }))));
      return ctx;
    }

    testWidgets('dá certo: a chamada vai para a tela como unidade_facial com a oferta normal', (tester) async {
      final ctx = await montar(tester);
      resposta.complete(http.Response(jsonEncode(_entrada), 201));
      await tester.runAsync(() => ligarParaPortao(ctx, 7,
          idFacial: 5, nomeFacial: 'Facial principal', unidade: 'Bloco A · Apto 106', pedirMicrofone: () async => true));
      expect(corpos.single, {'id_apartamento': 7, 'id_facial': 5});
      final p = ChamadaNaTela.atual.value!;
      expect(p.id, 41);
      expect(p.tipo, 'unidade_facial');
      expect(p.portao, 'Facial principal');
      expect(p.jaConectado!.videoSendrecv, isFalse);
    });

    testWidgets('facial desconectado (409): avisa e não abre a tela', (tester) async {
      final ctx = await montar(tester);
      resposta.complete(http.Response(jsonEncode({'motivo': 'facial_offline'}), 409));
      await tester.runAsync(() => ligarParaPortao(ctx, 7, idFacial: 5, pedirMicrofone: () async => true));
      await tester.pump();
      expect(ChamadaNaTela.ativa, isFalse);
      expect(find.text('O portão está desconectado agora.'), findsOneWidget);
    });

    testWidgets('sem microfone não liga', (tester) async {
      final ctx = await montar(tester);
      await tester.runAsync(() => ligarParaPortao(ctx, 7, idFacial: 5, pedirMicrofone: () async => false));
      await tester.pump();
      expect(corpos, isEmpty);
      expect(find.textContaining('Sem acesso ao microfone'), findsOneWidget);
    });
  });
}
