import 'dart:async';
import 'dart:convert';

import 'package:click/pages/shared/interfone/controles_chamada.dart';
import 'package:click/pages/shared/interfone/tela_chamada.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/services/interfone/interfone_chamadas.dart';
import 'package:click/services/interfone/sip_voz.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_callkit_incoming/entities/entities.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

class _SessaoFalsa implements SessaoVoz {
  final StreamController<String> _c = StreamController<String>.broadcast();
  String _estado = 'conectando';
  bool encerrada = false;
  bool? mudoLigado;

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
    if (encerrada) return;
    encerrada = true;
    mudar('encerrada');
  }

  @override
  void mudo(bool ligado) => mudoLigado = ligado;

  @override
  Future<void> altoFalante(bool ligado) async => altoFalantes.add(ligado);

  final List<bool> altoFalantes = [];
}

const _entrada = {
  'id': 41,
  'token': 't',
  'wss': 'wss://voz.prestarecondominios.com.br:8089/ws',
  'sip_uri': 'sip:entrar@voz.prestarecondominios.com.br',
  'ice': [],
};

bool mudoLigadoNaTela(WidgetTester tester) =>
    tester.widget<BotaoRedondoChamada>(find.byKey(const Key('interfone-mudo'))).ligado;

bool altoFalanteNaTela(WidgetTester tester) =>
    tester.widget<BotaoRedondoChamada>(find.byKey(const Key('interfone-alto-falante'))).ligado;

Future<void> deslizarAteOFim(WidgetTester tester) async {
  await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(1000, 0));
  await tester.pumpAndSettle();
}

Map<String, dynamic> _estado(String tipo) => {
      'id': 41,
      'tipo': tipo,
      'estado': 'chamando',
      'resultado': null,
      'unidade': 'Bloco A · Apto 106',
      'portao': 'Portão social',
      'foto_url': null,
      'atendida_por_mim': false,
      ...visitanteNoEstado,
    };

Map<String, dynamic> visitanteNoEstado = {};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late _SessaoFalsa sessao;
  late List<String> rotas;
  late List<String> encerradasNativas;
  late bool atenderConflito;
  late String tipo;
  late Map<String, dynamic> respostaAbrir;
  late Map<String, dynamic> respostaCadastro;
  late int statusCadastro;
  late List<Object?> corposCadastro;
  late List<bool> mudosNoSistema;
  late List<String> compartilhados;

  setUp(() {
    sessao = _SessaoFalsa();
    rotas = [];
    encerradasNativas = [];
    atenderConflito = false;
    tipo = 'facial_unidade';
    respostaAbrir = {'ok': true};
    respostaCadastro = {'ok': true, 'aberto': true, 'id_visita': 900};
    statusCadastro = 201;
    corposCadastro = [];
    mudosNoSistema = [];
    compartilhados = [];
    visitanteNoEstado = {};
    ApiClient.tokenProvider = () => 'sessao';
    ApiClient.client = MockClient((r) async {
      rotas.add('${r.method} ${r.url.path}');
      if (r.url.path.endsWith('/atender')) {
        return atenderConflito
            ? http.Response(jsonEncode({'motivo': 'ja_atendida'}), 409)
            : http.Response(jsonEncode(_entrada), 201);
      }
      if (r.url.path.endsWith('/abrir')) return http.Response(jsonEncode(respostaAbrir), 201);
      if (r.url.path.endsWith('/cadastrar-e-abrir')) {
        corposCadastro.add(jsonDecode(r.body));
        return http.Response(jsonEncode(respostaCadastro), statusCadastro);
      }
      return http.Response(jsonEncode(_estado(tipo)), 200);
    });
    InterfoneChamadas.redefinirParaTeste();
  });

  tearDown(ApiClient.restaurarPadroes);

  Future<void> abrir(WidgetTester tester, {DadosEntrada? jaConectado, bool microfone = true, VoidCallback? aoFechar}) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
              builder: (_) => TelaChamada(
                id: 41,
                jaConectado: jaConectado,
                tipoInicial: jaConectado == null ? null : 'unidade_portaria',
                conectar: (DadosEntrada d, RTCVideoRenderer? v) async => sessao,
                pedirMicrofone: () async => microfone,
                criarVideo: () async => null,
                encerrarTelaNativa: (uuid) async => encerradasNativas.add(uuid),
                marcarConectada: (_) async {},
                sincronizarMudo: (uuid, m) async => mudosNoSistema.add(m),
                prepararSessao: () async {},
                esperaAoFechar: const Duration(seconds: 3),
                compartilhar: (texto) async => compartilhados.add(texto),
                nomeDoCondominio: () => 'Residencial Boa Vista',
                aoFechar: aoFechar,
              ),
            )),
            child: const Text('abrir'),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('abrir'));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('chamada do facial mostra ABRIR PORTÃO e abre', (tester) async {
    await abrir(tester);
    expect(rotas, contains('POST /api/interfone/chamadas/41/atender'));
    expect(find.text('PORTÃO SOCIAL'), findsOneWidget);
    expect(find.text('Bloco A · Apto 106'), findsOneWidget);
    expect(find.byKey(const Key('deslizar-polegar')), findsOneWidget);

    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    // Solto no meio não abre.
    await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(80, 0));
    await tester.pumpAndSettle();
    expect(rotas.where((r) => r.endsWith('/abrir')), isEmpty);
    await deslizarAteOFim(tester);
    expect(rotas.where((r) => r.endsWith('/abrir')), hasLength(1));
    expect(find.text('Portão aberto'), findsOneWidget);
    expect(find.byIcon(PhosphorIcons.checkCircle), findsOneWidget);

    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
    expect(sessao.encerrada, isTrue);
    expect(find.byType(TelaChamada), findsNothing);
    expect(encerradasNativas, [uuidDaChamada(41)]);
  });

  testWidgets('abrir recusado mostra o motivo em texto (não o código da API)', (tester) async {
    respostaAbrir = {'ok': false, 'motivo': 'falha_ao_abrir'};
    await abrir(tester);
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    await deslizarAteOFim(tester);
    expect(find.text('Não foi possível abrir o portão.'), findsOneWidget);
    expect(find.byIcon(PhosphorIcons.checkCircle), findsNothing);
    expect(find.textContaining('falha_ao_abrir'), findsNothing);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('chamada da portaria para a unidade não mostra ABRIR PORTÃO', (tester) async {
    tipo = 'portaria_unidade';
    await abrir(tester);
    expect(find.byKey(const Key('deslizar-polegar')), findsNothing);
    expect(find.text('Abrir portão'), findsNothing);
    expect(find.text('PORTARIA'), findsOneWidget);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('409 mostra "Já atendida em outro aparelho" e fecha', (tester) async {
    atenderConflito = true;
    await abrir(tester);
    expect(find.text('Já atendida em outro aparelho'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
    expect(find.byType(TelaChamada), findsNothing);
  });

  testWidgets('sem microfone não atende', (tester) async {
    await abrir(tester, microfone: false);
    expect(rotas.where((r) => r.endsWith('/atender')), isEmpty);
    expect(find.textContaining('Sem acesso ao microfone'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('ligando para a portaria: entra direto e avisa quando ninguém atende', (tester) async {
    tipo = 'unidade_portaria';
    await abrir(tester, jaConectado: DadosEntrada.fromJson(_entrada));
    expect(rotas.where((r) => r.endsWith('/atender')), isEmpty);
    expect(find.byKey(const Key('deslizar-polegar')), findsNothing);
    expect(find.text('CHAMANDO A PORTARIA…'), findsOneWidget);
    sessao.mudar('encerrada');
    await tester.pump();
    await tester.pump();
    expect(find.text('A portaria não atendeu'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
    expect(find.byType(TelaChamada), findsNothing);
  });

  testWidgets('Encerrar no sistema (CallKit) desliga a conversa', (tester) async {
    await abrir(tester);
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    InterfoneChamadas.registrarTela(99, () {}); // outra chamada não interfere
    await InterfoneChamadas.tratarEvento(CallEventActionCallEnded(CallKitParams(id: uuidDaChamada(41))));
    await tester.pumpAndSettle();
    expect(sessao.encerrada, isTrue);
    expect(find.byType(TelaChamada), findsNothing);
  });

  testWidgets('Mudo do app avisa o CallKit; Mudo do CallKit muda a conversa', (tester) async {
    await abrir(tester);
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    expect(mudoLigadoNaTela(tester), isFalse);
    await tester.tap(find.text('Mudo'));
    await tester.pump();
    expect(sessao.mudoLigado, isTrue);
    expect(mudosNoSistema, [true]);
    expect(mudoLigadoNaTela(tester), isTrue);

    await InterfoneChamadas.tratarEvento(CallEventActionCallToggleMute(uuidDaChamada(41), false));
    await tester.pump();
    expect(sessao.mudoLigado, isFalse);
    expect(mudoLigadoNaTela(tester), isFalse);
    // O Mudo que veio do sistema não volta para ele.
    expect(mudosNoSistema, [true]);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('Mudo do CallKit antes de a tela existir vale quando a sessão chega', (tester) async {
    // O Mudo chega enquanto o app abre, antes do registrarTela.
    await InterfoneChamadas.tratarEvento(CallEventActionCallToggleMute(uuidDaChamada(41), true));
    await abrir(tester);
    expect(mudoLigadoNaTela(tester), isTrue);
    expect(sessao.mudoLigado, isTrue);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('Mudo do app antes de conectar vale quando a sessão chega', (tester) async {
    final chegou = Completer<SessaoVoz>();
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: TelaChamada(
        id: 41,
        conectar: (DadosEntrada d, RTCVideoRenderer? v) => chegou.future,
        pedirMicrofone: () async => true,
        criarVideo: () async => null,
        encerrarTelaNativa: (_) async {},
        marcarConectada: (_) async {},
        sincronizarMudo: (_, __) async {},
        prepararSessao: () async {},
      ),
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Mudo'));
    await tester.pump();
    expect(sessao.mudoLigado, isNull);
    chegou.complete(sessao);
    await tester.pumpAndSettle();
    expect(sessao.mudoLigado, isTrue);
  });

  testWidgets('chamada do facial liga o alto-falante ao conectar', (tester) async {
    await abrir(tester);
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    expect(sessao.altoFalantes, [true]);
    expect(altoFalanteNaTela(tester), isTrue);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  test('nome do portão: modelo ou IP do aparelho vira "Portão"; nome de gente fica', () {
    for (final n in ['INTELBRAS SS 3530 MF FACE W (.175)', 'Hikvision DS-K1T671', 'Facial 192.168.0.175', '  ', '']) {
      expect(nomeDoPortao(n), 'Portão', reason: n);
    }
    for (final n in ['Entrada social', 'Portão 2', 'Garagem (fundos)', 'Bloco 12']) {
      expect(nomeDoPortao(n), n);
    }
  });

  testWidgets('novo desenho: vídeo em largura toda, em todo o espaço livre, selo AO VIVO, portão e unidade sobre o vídeo', (tester) async {
    await abrir(tester);
    final tela = tester.getSize(find.byType(TelaChamada));
    final video = tester.getRect(find.byKey(const Key('interfone-video')));
    expect(video.width, tela.width);
    expect(video.height, greaterThan(tela.height * 0.6));
    // Sem vazio embaixo: o deslizar fica junto ao fim da tela, e nada fica fora.
    final deslizar = tester.getRect(find.byType(DeslizarParaAbrir));
    expect(tela.height - deslizar.bottom, inInclusiveRange(0, 40));
    // Antes do vídeo: placeholder escuro com aviso (não quadro claro).
    expect(find.text('Conectando vídeo…'), findsOneWidget);
    expect(find.text('CONECTANDO…'), findsOneWidget);
    // Portão e unidade dentro do vídeo (rodapé).
    expect(video.contains(tester.getCenter(find.text('PORTÃO SOCIAL'))), isTrue);
    expect(video.contains(tester.getCenter(find.text('Bloco A · Apto 106'))), isTrue);

    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    expect(find.text('AO VIVO'), findsOneWidget);
    expect(find.text('00:00'), findsOneWidget);
    expect(video.contains(tester.getCenter(find.text('AO VIVO'))), isTrue);
    // Botões redondos abaixo do vídeo, deslizar abaixo dos botões.
    final encerrar = tester.getCenter(find.text('Encerrar'));
    expect(encerrar.dy, greaterThan(video.bottom));
    expect(tester.getCenter(find.byKey(const Key('deslizar-polegar'))).dy, greaterThan(encerrar.dy));
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('a tela é escura mesmo com o app no tema claro', (tester) async {
    await abrir(tester);
    final fundo = tester.widget<Scaffold>(find.descendant(of: find.byType(TelaChamada), matching: find.byType(Scaffold))).backgroundColor;
    expect(fundo, isNotNull);
    expect(fundo!.computeLuminance(), lessThan(0.05));
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('⤢ alterna entre preencher e imagem inteira', (tester) async {
    final h = tester.ensureSemantics();
    await abrir(tester);
    expect(find.bySemanticsLabel('Mostrar a imagem inteira'), findsOneWidget);
    await tester.tap(find.byKey(const Key('interfone-ajuste-video')));
    await tester.pump();
    expect(find.bySemanticsLabel('Preencher a tela'), findsOneWidget);
    await tester.tap(find.byKey(const Key('interfone-ajuste-video')));
    await tester.pump();
    expect(find.bySemanticsLabel('Mostrar a imagem inteira'), findsOneWidget);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
    h.dispose();
  });

  test('ajuste do vídeo: preencher é cover, imagem inteira é contain', () {
    expect(ajusteDoVideo(preencher: true), RTCVideoViewObjectFit.RTCVideoViewObjectFitCover);
    expect(ajusteDoVideo(preencher: false), RTCVideoViewObjectFit.RTCVideoViewObjectFitContain);
  });

  testWidgets('ligação para a portaria: sem "Conectando vídeo…" e sem ⤢', (tester) async {
    tipo = 'unidade_portaria';
    await abrir(tester, jaConectado: DadosEntrada.fromJson(_entrada));
    expect(find.text('Conectando vídeo…'), findsNothing);
    expect(find.byKey(const Key('interfone-ajuste-video')), findsNothing);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('sem vídeo: botões na base, abaixo do bloco do destino, e o estado aparece', (tester) async {
    tipo = 'unidade_portaria';
    await abrir(tester, jaConectado: DadosEntrada.fromJson(_entrada));
    tester.view.physicalSize = const Size(390 * 3, 844 * 3);
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.text('Chamando…'), findsOneWidget);
    final titulo = tester.getBottomLeft(find.text('PORTARIA')).dy;
    final encerrar = tester.getCenter(find.byKey(const Key('interfone-encerrar'))).dy;
    expect(encerrar, greaterThan(844 * 0.7));
    expect(encerrar, greaterThan(titulo));
    expect(tester.getTopLeft(find.byKey(const Key('interfone-mudo'))).dy, greaterThan(titulo));
    sessao.mudar('em_chamada');
    await tester.pump();
    expect(find.text('00:00'), findsWidgets);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('faixa do visitante aparece só quando a chamada traz o nome', (tester) async {
    await abrir(tester);
    expect(find.byType(FaixaVisitante), findsNothing);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();

    sessao = _SessaoFalsa();
    visitanteNoEstado = {'visitante_nome': 'Érica Vilela', 'visitante_motivo': 'amigo do morador'};
    await abrir(tester);
    expect(find.text('Érica Vilela · amigo do morador'), findsOneWidget);
    expect(
      tester.getCenter(find.byType(FaixaVisitante)).dy,
      lessThan(tester.getCenter(find.text('Encerrar')).dy),
    );
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('faixa do visitante pelo push, antes do estado chegar', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: TelaChamada(
        id: 41,
        tipoInicial: 'facial_unidade',
        visitanteInicial: 'Érica Vilela',
        motivoInicial: 'entrega',
        conectar: (DadosEntrada d, RTCVideoRenderer? v) async => sessao,
        pedirMicrofone: () async => true,
        criarVideo: () async => null,
        encerrarTelaNativa: (_) async {},
        marcarConectada: (_) async {},
        sincronizarMudo: (_, __) async {},
        prepararSessao: () async {},
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Érica Vilela · entrega'), findsOneWidget);
    await tester.tap(find.text('Encerrar'));
    await tester.pump();
  });

  testWidgets('com leitor de tela, Abrir portão é botão com confirmação', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => MediaQuery(
          data: MediaQuery.of(context).copyWith(accessibleNavigation: true),
          child: TelaChamada(
            id: 41,
            tipoInicial: 'facial_unidade',
            conectar: (DadosEntrada d, RTCVideoRenderer? v) async => sessao,
            pedirMicrofone: () async => true,
            criarVideo: () async => null,
            encerrarTelaNativa: (_) async {},
            marcarConectada: (_) async {},
            sincronizarMudo: (_, __) async {},
            prepararSessao: () async {},
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const Key('deslizar-polegar')), findsNothing);
    await tester.tap(find.text('Abrir portão'));
    await tester.pump();
    await tester.tap(find.text('Abrir'));
    await tester.pumpAndSettle();
    expect(rotas, contains('POST /api/interfone/chamadas/41/abrir'));
    expect(find.text('Portão aberto'), findsOneWidget);
    await tester.tap(find.text('Encerrar'));
    await tester.pump();
  });

  testWidgets('chamada da portaria não liga o alto-falante sozinha', (tester) async {
    tipo = 'portaria_unidade';
    await abrir(tester);
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    expect(sessao.altoFalantes, isEmpty);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
  });

  testWidgets('Encerrar em "Conectando…" devolve a chamada (recusar)', (tester) async {
    await abrir(tester);
    expect(find.text('CONECTANDO…'), findsOneWidget);
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
    expect(rotas, contains('POST /api/interfone/chamadas/41/recusar'));
    expect(find.byType(TelaChamada), findsNothing);
    expect(encerradasNativas, [uuidDaChamada(41)]);
  });

  testWidgets('Encerrar depois de conversar não recusa', (tester) async {
    await abrir(tester);
    sessao.mudar('em_chamada');
    await tester.pump();
    await tester.pump();
    await tester.tap(find.text('Encerrar'));
    await tester.pumpAndSettle();
    expect(rotas.where((r) => r.endsWith('/recusar')), isEmpty);
  });

  testWidgets('sem microfone recusa a chamada', (tester) async {
    await abrir(tester, microfone: false);
    expect(rotas, contains('POST /api/interfone/chamadas/41/recusar'));
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('409 não recusa (a chamada não é deste aparelho)', (tester) async {
    atenderConflito = true;
    await abrir(tester);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
    expect(rotas.where((r) => r.endsWith('/recusar')), isEmpty);
  });

  group('ligarParaPortaria', () {
    late Completer<http.Response> resposta;
    late int pedidos;

    setUp(() {
      resposta = Completer<http.Response>();
      pedidos = 0;
      ChamadaNaTela.redefinirParaTeste();
      ApiClient.client = MockClient((r) async {
        if (r.url.path.endsWith('/ligar-portaria')) {
          pedidos++;
          return resposta.future;
        }
        return http.Response('{}', 500);
      });
    });

    tearDown(ChamadaNaTela.redefinirParaTeste);

    Future<BuildContext> montar(WidgetTester tester) async {
      late BuildContext ctx;
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (c) {
        ctx = c;
        return const SizedBox();
      }))));
      return ctx;
    }

    testWidgets('toque duplo faz um pedido só', (tester) async {
      final ctx = await montar(tester);
      await tester.runAsync(() async {
        final a = ligarParaPortaria(ctx, 7, pedirMicrofone: () async => true);
        final b = ligarParaPortaria(ctx, 7, pedirMicrofone: () async => true);
        await Future<void>.delayed(const Duration(milliseconds: 10));
        resposta.complete(http.Response(jsonEncode({'motivo': 'em_andamento'}), 409));
        await a;
        await b;
      });
      await tester.pump();
      expect(pedidos, 1);
      expect(find.text('Você já tem uma ligação em andamento.'), findsOneWidget);
    });

    testWidgets('dá certo: a chamada vai para a tela', (tester) async {
      final ctx = await montar(tester);
      resposta.complete(http.Response(jsonEncode(_entrada), 201));
      await tester.runAsync(
          () => ligarParaPortaria(ctx, 7, unidade: 'Bloco A · Apto 106', pedirMicrofone: () async => true));
      expect(ChamadaNaTela.atual.value?.id, 41);
      expect(ChamadaNaTela.atual.value?.tipo, 'unidade_portaria');
      // Com a chamada na tela, outro toque não liga de novo.
      await tester.runAsync(() => ligarParaPortaria(ctx, 7, pedirMicrofone: () async => true));
      expect(pedidos, 1);
    });
  });

  testWidgets('tela baixa: rola e o ENCERRAR continua alcançável', (tester) async {
    tester.view.physicalSize = const Size(320 * 3, 480 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: TelaChamada(
        id: 41,
        tipoInicial: 'facial_unidade',
        conectar: (DadosEntrada d, RTCVideoRenderer? v) async => sessao,
        pedirMicrofone: () async => true,
        criarVideo: () async => null,
        encerrarTelaNativa: (_) async {},
        marcarConectada: (_) async {},
        sincronizarMudo: (_, __) async {},
        prepararSessao: () async {},
      ),
    ));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.ensureVisible(find.text('Encerrar'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Encerrar'));
    await tester.pump();
    expect(sessao.encerrada, isTrue);
  });


  group('cadastro do visitante ouvido pela IA', () {
    const sugestaoErica = {
      'nome': 'Érica Vilela',
      'cpf_mascarado': '***.***.**8-52',
      'tem_cpf': true,
      'cadastro': null,
    };

    int consultasDoEstado() => rotas.where((r) => r == 'GET /api/interfone/chamadas/41').length;

    Future<void> emConversa(WidgetTester tester) async {
      sessao.mudar('em_chamada');
      await tester.pump();
      await tester.pump();
    }

    Future<void> esperarConsulta(WidgetTester tester) async {
      await tester.pump(const Duration(seconds: 3));
      await tester.pump();
      await tester.pump();
    }

    Future<void> encerrar(WidgetTester tester) async {
      await tester.ensureVisible(find.text('Encerrar'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Encerrar'));
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
    }

    /// Com PIN, Encerrar deixa o resumo; "Fechar" tira a tela.
    Future<void> encerrarComResumo(WidgetTester tester) async {
      await tester.ensureVisible(find.text('Encerrar'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Encerrar'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('interfone-resumo')), findsOneWidget);
      await tester.tap(find.byKey(const Key('interfone-fechar')));
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
    }

    testWidgets('com o visitante ouvido o vídeo encolhe (~40%) e os botões seguem à vista', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      final tela = tester.getSize(find.byType(TelaChamada));
      final video = tester.getRect(find.byKey(const Key('interfone-video')));
      expect(video.height, closeTo(tela.height * 0.4, tela.height * 0.05));
      expect(tester.getBottomLeft(find.text('Encerrar')).dy, lessThan(tela.height));
      // Bloco entre os botões e o deslizar.
      final bloco = tester.getRect(find.byType(BlocoVisitanteOuvido));
      expect(bloco.top, greaterThan(tester.getCenter(find.text('Encerrar')).dy));
      expect(tester.getTopLeft(find.byKey(const Key('deslizar-polegar'))).dy, greaterThan(bloco.bottom - 1));
      await encerrar(tester);
    });

    testWidgets('selo "IA ouvindo" quando o estado traz a escuta', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo'};
      await abrir(tester);
      expect(find.text('IA ouvindo'), findsOneWidget);
      // O selo fica sobre o vídeo, no rodapé, junto do nome do portão.
      final video = tester.getRect(find.byKey(const Key('interfone-video')));
      final selo = tester.getCenter(find.text('IA ouvindo'));
      expect(video.contains(selo), isTrue);
      expect(selo.dy, greaterThan(tester.getCenter(find.text('PORTÃO SOCIAL')).dy));
      expect(selo.dy, lessThan(tester.getCenter(find.text('Encerrar')).dy));
      // Sem nome ouvido, o deslizar é o de sempre.
      expect(find.text('Deslize para abrir'), findsOneWidget);
      expect(find.byType(BlocoVisitanteOuvido), findsNothing);
      await encerrar(tester);
    });

    testWidgets('escuta indisponível e encerrada', (tester) async {
      visitanteNoEstado = {'escuta': 'indisponivel'};
      await abrir(tester);
      expect(find.text('Escuta indisponível'), findsOneWidget);
      await encerrar(tester);

      sessao = _SessaoFalsa();
      visitanteNoEstado = {'escuta': 'encerrada'};
      await abrir(tester);
      expect(find.text('Escuta encerrada'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('sem escuta não mostra selo', (tester) async {
      await abrir(tester);
      expect(find.byType(SeloEscuta), findsNothing);
      await encerrar(tester);
    });

    testWidgets('em conversa o estado é consultado a cada ~3 s e a sugestão aparece', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo'};
      await abrir(tester);
      expect(consultasDoEstado(), 1);
      // Antes da conversa não consulta de novo.
      await esperarConsulta(tester);
      expect(consultasDoEstado(), 1);

      await emConversa(tester);
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await esperarConsulta(tester);
      expect(consultasDoEstado(), 2);
      expect(find.text('VISITANTE (ouvido pela IA — confira)'), findsOneWidget);
      expect(tester.widget<TextField>(find.byKey(const Key('visitante-nome'))).controller!.text, 'Érica Vilela');
      expect(find.text('CPF ***.***.**8-52'), findsOneWidget);
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isFalse);
      expect(find.text('Deslize para abrir e cadastrar'), findsOneWidget);

      await esperarConsulta(tester);
      expect(consultasDoEstado(), 3);
      await encerrar(tester);
      final depois = consultasDoEstado();
      await tester.pump(const Duration(seconds: 10));
      expect(consultasDoEstado(), depois);
    });

    testWidgets('ligação para a portaria não fica consultando o estado', (tester) async {
      tipo = 'unidade_portaria';
      await abrir(tester, jaConectado: DadosEntrada.fromJson(_entrada));
      await emConversa(tester);
      await esperarConsulta(tester);
      await esperarConsulta(tester);
      expect(consultasDoEstado(), 1);
      await encerrar(tester);
    });

    testWidgets('o nome digitado pelo morador não é sobrescrito por sugestão nova', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await tester.enterText(find.byKey(const Key('visitante-nome')), 'Érica Vilela Souza');
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {...sugestaoErica, 'nome': 'Érika Vilella'},
      };
      await esperarConsulta(tester);
      expect(tester.widget<TextField>(find.byKey(const Key('visitante-nome'))).controller!.text, 'Érica Vilela Souza');
      await encerrar(tester);
    });

    testWidgets('sem edição, sugestão nova atualiza o nome', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {...sugestaoErica, 'nome': 'Érica Vilela Souza'},
      };
      await esperarConsulta(tester);
      expect(tester.widget<TextField>(find.byKey(const Key('visitante-nome'))).controller!.text, 'Érica Vilela Souza');
      await encerrar(tester);
    });

    testWidgets('deslizar com sugestão abre e cadastra (nome, CPF ouvido, consentimento)', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Visitante autorizou o rosto'));
      await tester.tap(find.text('Visitante autorizou o rosto'));
      await tester.pump();
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
      expect(rotas, contains('POST /api/interfone/app/chamadas/41/cadastrar-e-abrir'));
      expect(rotas.where((r) => r.endsWith('/abrir')), isEmpty);
      expect(corposCadastro.single, {
        'nome': 'Érica Vilela',
        'usar_cpf_ouvido': true,
        'consentimento_rosto': true,
        'cpf_mascarado': '***.***.**8-52',
        'validade': 'hoje',
        'tipo': 'visita',
      });
      expect(find.text('Portão aberto · Érica Vilela cadastrado(a)'), findsOneWidget);
      expect(find.byIcon(PhosphorIcons.checkCircle), findsOneWidget);
      // Cadastrado: o bloco sai e o próximo deslizar só abre.
      expect(find.byType(BlocoVisitanteOuvido), findsNothing);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await deslizarAteOFim(tester);
      expect(rotas.where((r) => r.endsWith('/abrir')), hasLength(1));
      expect(corposCadastro, hasLength(1));
      await encerrar(tester);
    });

    testWidgets('sem CPF ouvido manda usar_cpf_ouvido false; só hoje: sem PIN na tela e fecha ao encerrar', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {'nome': 'Érica Vilela', 'cpf_mascarado': null, 'tem_cpf': false, 'cadastro': null},
      };
      respostaCadastro = {'ok': true, 'aberto': true, 'id_visita': 900, 'pin': '4821'};
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
      expect(corposCadastro.single, {
        'nome': 'Érica Vilela',
        'usar_cpf_ouvido': false,
        'consentimento_rosto': false,
        'validade': 'hoje',
        'tipo': 'visita',
      });
      // Refinamentos 30/11: "Só hoje" não oferece o PIN (só semana/sempre, sem rosto).
      expect(find.text('Portão aberto · Érica Vilela cadastrado(a)'), findsOneWidget);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsNothing);
      await encerrar(tester);
    });

    testWidgets('R-cpf3: a API recusa liberar a pessoa (nao_permitido): texto genérico, nunca "bloqueado"', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'foto_url': 'https://s3/p.jpg'},
        },
      };
      respostaCadastro = {'ok': false, 'aberto': false, 'motivo': 'nao_permitido', 'mensagem': 'Não é possível liberar esta pessoa pelo app.'};
      await abrir(tester);
      await emConversa(tester);
      expect(find.textContaining('BLOQUEADO'), findsNothing);
      expect(find.byKey(const Key('visitante-foto')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
      expect(find.text('Não é possível liberar esta pessoa pelo app.'), findsOneWidget);
      expect(find.byIcon(PhosphorIcons.checkCircle), findsNothing);
      expect(find.textContaining('bloquead'), findsNothing);
      await encerrar(tester);
    });

    testWidgets('cadastrou mas o portão não abriu: diz os dois', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': true, 'aberto': false, 'motivo_abrir': 'aguarde', 'id_visita': 900};
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
      expect(
        find.text('Érica Vilela cadastrado(a), mas o portão não abriu: Aguarde alguns segundos para abrir de novo.'),
        findsOneWidget,
      );
      expect(find.byIcon(PhosphorIcons.checkCircle), findsNothing);
      // Já cadastrado: tentar de novo só abre.
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('cadastro indisponível: avisa e o próximo deslizar só abre', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': false, 'aberto': false, 'motivo': 'cadastro_indisponivel'};
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
      expect(find.text('Cadastro indisponível agora. Deslize de novo para só abrir o portão.'), findsOneWidget);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await deslizarAteOFim(tester);
      expect(rotas.where((r) => r.endsWith('/abrir')), hasLength(1));
      await encerrar(tester);
    });

    Future<void> deslizarComSugestao(WidgetTester tester) async {
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
    }

    /// R-entrega: "Esperava uma entrega?" → "Sim, esperava" (libera o deslizar de entrega).
    Future<void> confirmarEntrega(WidgetTester tester) async {
      expect(find.text('Esperava uma entrega?'), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('entrega-esperava')));
      await tester.tap(find.byKey(const Key('entrega-esperava')));
      await tester.pump();
    }

    testWidgets('R-entrega: sem o "Sim, esperava", o deslizar de entrega não abre', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {'nome': null, 'tem_cpf': false, 'tipo': 'entrega', 'empresa': 'iFood', 'entrega_esperada': {'estabelecimento': 'iFood'}},
      };
      respostaCadastro = {'ok': true, 'aberto': true};
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Pedido esperado no Delivery: iFood'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect(corposCadastro, isEmpty);
      expect(rotas.where((r) => r.endsWith('/abrir')), isEmpty);
      await confirmarEntrega(tester);
      expect(find.text('Esperava uma entrega?'), findsNothing);
      await deslizarComSugestao(tester);
      expect(corposCadastro, hasLength(1));
      await encerrar(tester);
    });

    testWidgets('cadastro falhou por erro desconhecido (500): avisa e o próximo deslizar só abre', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'message': 'Internal server error'};
      statusCadastro = 500;
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      expect(find.text('Não foi possível cadastrar o visitante. Deslize de novo para só abrir o portão.'), findsOneWidget);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect(rotas.where((r) => r.endsWith('/abrir')), hasLength(1));
      expect(corposCadastro, hasLength(1));
      await encerrar(tester);
    });

    testWidgets('cadastro falhou por motivo da chamada (atendida_por_outro): também cai para só abrir', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': false, 'aberto': false, 'motivo': 'atendida_por_outro'};
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      expect(find.textContaining('Deslize de novo para só abrir o portão.'), findsOneWidget);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('cadastro em andamento: continua no modo cadastro', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': false, 'aberto': false, 'motivo': 'cadastro_em_andamento'};
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      expect(find.text('Cadastro em andamento. Aguarde alguns segundos.'), findsOneWidget);
      expect(find.text('Deslize para abrir e cadastrar'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('"Só abrir, sem cadastrar": tira o cadastro desta chamada e o deslizar só abre', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      final link = find.text('Só abrir, sem cadastrar');
      expect(link, findsOneWidget);
      // Logo abaixo do deslizar.
      expect(tester.getTopLeft(link).dy, greaterThan(tester.getBottomLeft(find.byKey(const Key('deslizar-polegar'))).dy));
      await tester.ensureVisible(link);
      await tester.tap(link);
      await tester.pump();
      expect(find.byType(BlocoVisitanteOuvido), findsNothing);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      expect(find.text('Só abrir, sem cadastrar'), findsNothing);
      // Sugestão nova não traz o cadastro de volta.
      await esperarConsulta(tester);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect(rotas.where((r) => r.endsWith('/abrir')), hasLength(1));
      expect(corposCadastro, isEmpty);
      await encerrar(tester);
    });

    testWidgets('a API recusou liberar (nao_permitido): some o "Só abrir, sem cadastrar" e fica só o motivo', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': false, 'aberto': false, 'motivo': 'nao_permitido'};
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Só abrir, sem cadastrar'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect(find.text('Não é possível liberar esta pessoa pelo app.'), findsOneWidget);
      expect(find.text('Só abrir, sem cadastrar'), findsNothing);
      expect(rotas.where((r) => r.endsWith('/abrir')), isEmpty);
      await encerrar(tester);
    });

    testWidgets('CPF ouvido descartado e rosto sem foto: o morador fica sabendo', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': true, 'aberto': true, 'id_visita': 900, 'cpf_descartado': true, 'rosto': 'sem_foto'};
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      expect(find.textContaining('Portão aberto · Érica Vilela cadastrado(a)'), findsOneWidget);
      expect(find.textContaining('Cadastrado só com o nome (o CPF ouvido expirou)'), findsOneWidget);
      expect(find.textContaining('Cadastrado sem rosto: não foi possível tirar a foto'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('sem escuta, a consulta para depois de 7 leituras seguidas sem escuta na conversa (~20 s: a escuta demora a montar)', (tester) async {
      await abrir(tester);
      await emConversa(tester);
      for (var i = 0; i < 7; i++) {
        await esperarConsulta(tester);
      }
      expect(consultasDoEstado(), 8);
      await esperarConsulta(tester);
      await esperarConsulta(tester);
      expect(consultasDoEstado(), 8);
      await encerrar(tester);
    });

    testWidgets('depois do cadastro feito a consulta para', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      final depois = consultasDoEstado();
      await esperarConsulta(tester);
      await esperarConsulta(tester);
      expect(consultasDoEstado(), depois);
      await encerrar(tester);
    });

    testWidgets('cadastro achado: "Já cadastrado: <nome>" com a foto, sem campo de nome; validade fica; deslize para liberar; liberado(a)', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'nome': 'Erika Vilella',
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'foto_url': 'https://s3/p.jpg', 'bloqueado': false},
        },
      };
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Já cadastrado: Érica Vilela'), findsOneWidget);
      expect(find.byKey(const Key('visitante-foto')), findsOneWidget);
      expect(find.byKey(const Key('visitante-nome')), findsNothing);
      expect(find.text('Ouvido: Erika Vilella'), findsOneWidget);
      // Sem rosto no cadastro: a caixa continua; a validade é a da visita.
      expect(find.text('Visitante autorizou o rosto'), findsOneWidget);
      expect(find.text('Só hoje'), findsOneWidget);
      expect(find.text('Deslize para liberar Érica'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect((corposCadastro.single as Map)['nome'], 'Érica Vilela');
      expect((corposCadastro.single as Map).containsKey('usar_visita_vigente'), isFalse);
      expect(find.text('Portão aberto · Érica Vilela liberado(a)'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('cadastro achado depois de o morador digitar: vale o nome do cadastro (o campo sai)', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await tester.enterText(find.byKey(const Key('visitante-nome')), 'Érica V. Souza');
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela Souza', 'bloqueado': false},
        },
      };
      await esperarConsulta(tester);
      expect(find.byKey(const Key('visitante-nome')), findsNothing);
      expect(find.text('Já cadastrado: Érica Vilela Souza'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect((corposCadastro.single as Map)['nome'], 'Érica Vilela Souza');
      await encerrar(tester);
    });

    testWidgets('rosto já cadastrado: sem a caixa e nada de rosto vai na chamada', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'foto_rosto_url': 'https://s3/rosto.jpg',
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'bloqueado': false, 'tem_rosto': true},
        },
      };
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Rosto já cadastrado'), findsOneWidget);
      expect(find.byType(Checkbox), findsNothing);
      await deslizarComSugestao(tester);
      expect((corposCadastro.single as Map)['consentimento_rosto'], isFalse);
      await encerrar(tester);
    });

    testWidgets('validade escolhida e motivo ouvido vão no cadastro', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {...sugestaoErica, 'motivo': 'entregar um documento', 'tipo': 'visita'},
      };
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Motivo: entregar um documento'), findsOneWidget);
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
      expect(corposCadastro.single, {
        'nome': 'Érica Vilela',
        'usar_cpf_ouvido': true,
        'consentimento_rosto': false,
        'cpf_mascarado': '***.***.**8-52',
        'validade': 'semana',
        'tipo': 'visita',
        'motivo': 'entregar um documento',
      });
      await encerrar(tester);
    });

    testWidgets('com PIN: "Enviar PIN" compartilha a mensagem com condomínio e validade, sem CPF', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 900,
        'pin': '4821',
        'validade_ate': DateTime(2026, 12, 6, 23, 59, 59).toIso8601String(),
      };
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
      expect(find.text('Portão aberto · Érica Vilela cadastrado(a) · PIN 4821'), findsOneWidget);
      final enviar = find.byKey(const Key('interfone-enviar-pin'));
      expect(enviar, findsOneWidget);
      expect(find.text('ENVIAR PIN'), findsOneWidget);
      await tester.ensureVisible(enviar);
      await tester.tap(enviar);
      await tester.pump();
      expect(compartilhados, [
        'Seu código de acesso ao Residencial Boa Vista é 4821. Vale até 06/12. Digite no leitor do portão.',
      ]);
      expect(compartilhados.single.contains('8-52'), isFalse);
      await encerrarComResumo(tester);
    });

    testWidgets('sem PIN na resposta: sem "Enviar PIN"', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsNothing);
      await encerrar(tester);
    });

    testWidgets('entrega: bloco ENTREGA · iFood, abre sem cadastrar ninguém', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          'nome': null,
          'cpf_mascarado': null,
          'tem_cpf': false,
          'cadastro': null,
          'tipo': 'entrega',
          'empresa': 'iFood',
          'motivo': 'entregar um pedido',
        },
      };
      respostaCadastro = {'ok': true, 'aberto': true};
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('ENTREGA · iFood'), findsOneWidget);
      expect(find.byType(TextField), findsNothing);
      expect(find.byType(Checkbox), findsNothing);
      expect(find.text('Só hoje'), findsNothing);
      expect(find.text('Só abrir, sem cadastrar'), findsNothing);
      expect(find.text('Deslize para abrir para a entrega'), findsOneWidget);
      await confirmarEntrega(tester);
      await deslizarComSugestao(tester);
      expect(corposCadastro.single, {
        'nome': '',
        'usar_cpf_ouvido': false,
        'consentimento_rosto': false,
        'tipo': 'entrega',
        'motivo': 'entregar um pedido',
      });
      expect(rotas.where((r) => r.endsWith('/abrir')), isEmpty);
      expect(find.text('Portão aberto para a entrega · iFood'), findsOneWidget);
      expect(find.byIcon(PhosphorIcons.checkCircle), findsOneWidget);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsNothing);
      // Feito: o bloco sai e o próximo deslizar só abre.
      expect(find.byType(BlocoEntregaOuvida), findsNothing);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect(rotas.where((r) => r.endsWith('/abrir')), hasLength(1));
      expect(corposCadastro, hasLength(1));
      await encerrar(tester);
    });

    testWidgets('entrega sem empresa e falha: avisa e o próximo deslizar só abre', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {'nome': null, 'tem_cpf': false, 'tipo': 'entrega', 'empresa': null},
      };
      respostaCadastro = {'ok': false, 'aberto': false, 'motivo': 'chamada_nao_atendida'};
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('ENTREGA · entregador'), findsOneWidget);
      await confirmarEntrega(tester);
      await deslizarComSugestao(tester);
      expect(
        find.text('A chamada não está mais em conversa. Deslize de novo para só abrir o portão.'),
        findsOneWidget,
      );
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('entrega que abriu mas o portão falhou: diz o motivo do portão', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {'nome': null, 'tem_cpf': false, 'tipo': 'entrega', 'empresa': 'Rappi'},
      };
      respostaCadastro = {'ok': true, 'aberto': false, 'motivo_abrir': 'aguarde'};
      await abrir(tester);
      await emConversa(tester);
      await confirmarEntrega(tester);
      await deslizarComSugestao(tester);
      expect(
        find.text('O portão não abriu para a entrega: Aguarde alguns segundos para abrir de novo.'),
        findsOneWidget,
      );
      expect(find.byIcon(PhosphorIcons.checkCircle), findsNothing);
      await encerrar(tester);
    });

    testWidgets('"Não é entrega": volta ao modo visita nesta chamada (nome, rosto, validade, abrir e cadastrar)', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {'nome': null, 'tem_cpf': false, 'tipo': 'entrega', 'empresa': 'iFood', 'motivo': 'trazer um pacote'},
      };
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Não é entrega'));
      await tester.tap(find.text('Não é entrega'));
      await tester.pump();
      expect(find.byType(BlocoEntregaOuvida), findsNothing);
      expect(find.byType(BlocoVisitanteOuvido), findsOneWidget);
      expect(find.text('Só hoje'), findsOneWidget);
      expect(find.text('Visitante autorizou o rosto'), findsOneWidget);
      expect(find.text('Deslize para abrir e cadastrar'), findsOneWidget);
      // A sugestão seguinte continua dizendo entrega: o morador já decidiu.
      await esperarConsulta(tester);
      expect(find.byType(BlocoVisitanteOuvido), findsOneWidget);
      await tester.enterText(find.byKey(const Key('visitante-nome')), 'Carlos Souza');
      await deslizarComSugestao(tester);
      expect(corposCadastro.single, {
        'nome': 'Carlos Souza',
        'usar_cpf_ouvido': false,
        'consentimento_rosto': false,
        'validade': 'hoje',
        'tipo': 'visita',
        'motivo': 'trazer um pacote',
      });
      await encerrar(tester);
    });

    Future<void> cadastrarComPin(WidgetTester tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 900,
        'pin': '482193',
        'validade_ate': DateTime(2026, 12, 6, 23, 59, 59).toIso8601String(),
      };
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
    }

    /// Como [cadastrarComPin], sem trocar o estado da chamada que o teste montou.
    Future<void> cadastrarComPinMantendoEstado(WidgetTester tester) async {
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 900,
        'pin': '482193',
        'validade_ate': DateTime(2026, 12, 6, 23, 59, 59).toIso8601String(),
      };
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
    }

    void esperarResumo(WidgetTester tester) {
      expect(find.byType(TelaChamada), findsOneWidget);
      expect(find.text('Visitante cadastrado · PIN 482193 · vale até 06/12'), findsOneWidget);
      expect(find.byKey(const Key('interfone-video')), findsNothing);
      expect(find.text('Encerrar'), findsNothing);
      expect(find.text('Mudo'), findsNothing);
      expect(find.byKey(const Key('deslizar-polegar')), findsNothing);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsOneWidget);
      expect(find.byKey(const Key('interfone-fechar')), findsOneWidget);
    }

    testWidgets('com PIN, a chamada termina e a tela fica no resumo com "Enviar PIN" e "Fechar"', (tester) async {
      await cadastrarComPin(tester);
      sessao.mudar('encerrada');
      await tester.pump();
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      esperarResumo(tester);
      // O CallKit é encerrado ao entrar no resumo (a ligação acabou).
      expect(encerradasNativas, [uuidDaChamada(41)]);
      await tester.tap(find.byKey(const Key('interfone-enviar-pin')));
      await tester.pump();
      expect(compartilhados, [
        'Seu código de acesso ao Residencial Boa Vista é 482193. Vale até 06/12. Digite no leitor do portão.',
      ]);
      await tester.tap(find.byKey(const Key('interfone-fechar')));
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
      // Sem endCall repetido ao desmontar.
      expect(encerradasNativas, [uuidDaChamada(41)]);
    });

    testWidgets('com PIN, o morador toca Encerrar: também fica no resumo', (tester) async {
      await cadastrarComPin(tester);
      await tester.ensureVisible(find.text('Encerrar'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Encerrar'));
      await tester.pump();
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      expect(sessao.encerrada, isTrue);
      esperarResumo(tester);
      await tester.tap(find.byKey(const Key('interfone-fechar')));
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
    });

    testWidgets('resumo: o voltar do Android é o "Fechar" (tela como rota)', (tester) async {
      await cadastrarComPin(tester);
      sessao.mudar('encerrada');
      await tester.pump();
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      esperarResumo(tester);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
      expect(find.text('abrir'), findsOneWidget);
    });

    testWidgets('resumo: o voltar do Android é o "Fechar" (tela por cima do app, PainelChamada)', (tester) async {
      var fechou = 0;
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 900,
        'pin': '482193',
        'validade_ate': DateTime(2026, 12, 6, 23, 59, 59).toIso8601String(),
      };
      await abrir(tester, aoFechar: () => fechou++);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
      // Ainda em chamada: o voltar não fecha nada (como antes).
      expect(ChamadaNaTela.consumirVoltar(), isFalse);
      expect(fechou, 0);
      sessao.mudar('encerrada');
      await tester.pump();
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('interfone-resumo')), findsOneWidget);
      // O observador do app (main.dart) consome o voltar e a tela fecha pelo aoFechar.
      expect(ChamadaNaTela.consumirVoltar(), isTrue);
      expect(fechou, 1);
    });

    testWidgets('"Enviar PIN" usa o condomínio da chamada quando o estado traz', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica, 'condominio': 'Condomínio Jardim Azul'};
      await cadastrarComPinMantendoEstado(tester);
      await tester.ensureVisible(find.byKey(const Key('interfone-enviar-pin')));
      await tester.tap(find.byKey(const Key('interfone-enviar-pin')));
      await tester.pump();
      expect(compartilhados, [
        'Seu código de acesso ao Condomínio Jardim Azul é 482193. Vale até 06/12. Digite no leitor do portão.',
      ]);
      await encerrarComResumo(tester);
    });

    testWidgets('validade_ate null: resumo e PIN mostram a validade escolhida sem data', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {'ok': true, 'aberto': true, 'id_visita': 900, 'pin': '482193', 'validade_ate': null};
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Sempre que vier'));
      await tester.tap(find.text('Sempre que vier'));
      await tester.pump();
      await deslizarComSugestao(tester);
      expect(find.text('Portão aberto · Érica Vilela cadastrado(a) · PIN 482193'), findsOneWidget);
      sessao.mudar('encerrada');
      await tester.pump();
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      expect(find.text('Visitante cadastrado · PIN 482193 · vale sempre que vier'), findsOneWidget);
      await tester.tap(find.byKey(const Key('interfone-enviar-pin')));
      await tester.pump();
      expect(compartilhados, [
        'Seu código de acesso ao Residencial Boa Vista é 482193. Vale sempre que vier. Digite no leitor do portão.',
      ]);
      await tester.tap(find.byKey(const Key('interfone-fechar')));
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
    });

    testWidgets('sem PIN, a chamada termina e a tela fecha como antes', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await deslizarComSugestao(tester);
      sessao.mudar('encerrada');
      await tester.pump();
      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();
      expect(find.byType(TelaChamada), findsNothing);
    });

    testWidgets('semana com o rosto enviado neste cadastro: sem PIN na tela e fecha ao encerrar', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 900,
        'pin': '482193',
        'rosto': 'enviado',
        'validade_ate': DateTime(2026, 12, 6, 23, 59, 59).toIso8601String(),
      };
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Visitante autorizou o rosto'));
      await tester.tap(find.text('Visitante autorizou o rosto'));
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
      expect(find.text('Portão aberto · Érica Vilela cadastrado(a)'), findsOneWidget);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsNothing);
      await encerrar(tester);
    });

    testWidgets('sempre que vier, cadastro achado que já tem rosto: liberado(a), sem PIN', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'bloqueado': false, 'tem_rosto': true},
        },
      };
      respostaCadastro = {'ok': true, 'aberto': true, 'id_visita': 900, 'pin': '482193', 'rosto': 'cadastrado'};
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Sempre que vier'));
      await tester.tap(find.text('Sempre que vier'));
      await tester.pump();
      await deslizarComSugestao(tester);
      expect(find.text('Portão aberto · Érica Vilela liberado(a)'), findsOneWidget);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsNothing);
      await encerrar(tester);
    });

    testWidgets('semana, cadastro achado sem rosto: liberado(a) com o PIN e o resumo fica', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'bloqueado': false},
        },
      };
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 900,
        'pin': '482193',
        'rosto': null,
        'validade_ate': DateTime(2026, 12, 6, 23, 59, 59).toIso8601String(),
      };
      await abrir(tester);
      await emConversa(tester);
      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      await deslizarComSugestao(tester);
      expect(find.text('Portão aberto · Érica Vilela liberado(a) · PIN 482193'), findsOneWidget);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsOneWidget);
      await encerrarComResumo(tester);
    });

    testWidgets('visita vigente: sem validade, "Visita válida hoje até 23:59", deslize para abrir; reaproveita sem PIN e fecha', (tester) async {
      final agora = DateTime.now();
      final ate = DateTime(agora.year, agora.month, agora.day, 23, 59);
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'cadastro': {
            'encontrado': true,
            'nome': 'Érica Vilela',
            'bloqueado': false,
            'visita_vigente': {'ate': ate.toUtc().toIso8601String()},
          },
        },
      };
      respostaCadastro = {
        'ok': true,
        'aberto': true,
        'id_visita': 300,
        'pin': '424242',
        'reaproveitada': true,
        'rosto': null,
        'validade_ate': ate.toUtc().toIso8601String(),
      };
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Já cadastrado: Érica Vilela'), findsOneWidget);
      expect(find.text('Visita válida hoje até 23:59'), findsOneWidget);
      expect(find.text('Só hoje'), findsNothing);
      expect(find.text('Esta semana'), findsNothing);
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await deslizarComSugestao(tester);
      expect(corposCadastro.single, {
        'nome': 'Érica Vilela',
        'usar_cpf_ouvido': true,
        'consentimento_rosto': false,
        'cpf_mascarado': '***.***.**8-52',
        'tipo': 'visita',
        'usar_visita_vigente': true,
      });
      expect(find.text('Portão aberto · Érica Vilela'), findsOneWidget);
      expect(find.byKey(const Key('interfone-enviar-pin')), findsNothing);
      await encerrar(tester);
    });

    testWidgets('visita vigente sem data: "Visita válida sem data"', (tester) async {
      visitanteNoEstado = {
        'escuta': 'ouvindo',
        'sugestao': {
          ...sugestaoErica,
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'bloqueado': false, 'visita_vigente': {'ate': null}},
        },
      };
      await abrir(tester);
      await emConversa(tester);
      expect(find.text('Visita válida sem data'), findsOneWidget);
      await encerrar(tester);
    });

    testWidgets('nome apagado: pede o nome e não chama a API', (tester) async {
      visitanteNoEstado = {'escuta': 'ouvindo', 'sugestao': sugestaoErica};
      await abrir(tester);
      await emConversa(tester);
      await tester.enterText(find.byKey(const Key('visitante-nome')), '   ');
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await deslizarAteOFim(tester);
      expect(corposCadastro, isEmpty);
      expect(find.text('Informe o nome do visitante.'), findsOneWidget);
      await encerrar(tester);
    });
  });

  test('validade da visita vigente: dd/mm HH:mm, hoje até HH:mm ou sem data', () {
    final agora = DateTime(2026, 11, 27, 14, 5);
    expect(textoDaVisitaVigente(DateTime(2026, 11, 27, 18, 0), agora: agora), 'Visita válida hoje até 18:00');
    expect(textoDaVisitaVigente(DateTime(2026, 12, 4, 23, 59), agora: agora), 'Visita válida até 04/12 23:59');
    expect(textoDaVisitaVigente(null, agora: agora), 'Visita válida sem data');
  });

  test('mensagens do cadastro: todo motivo vira texto em pt-BR', () {
    expect(mensagemDoCadastro('pessoa_bloqueada'), 'Não é possível liberar esta pessoa pelo app.');
    expect(mensagemDoCadastro('nao_permitido'), 'Não é possível liberar esta pessoa pelo app.');
    expect(mensagemDoCadastro('nome_obrigatorio'), 'Informe o nome do visitante.');
    expect(mensagemDoCadastro('cadastro_em_andamento'), 'Cadastro em andamento. Aguarde alguns segundos.');
    expect(mensagemDoCadastro('cadastro_indisponivel'), 'Cadastro indisponível agora. Deslize de novo para só abrir o portão.');
    expect(mensagemDoCadastro('chamada_nao_atendida'), 'A chamada não está mais em conversa.');
    expect(mensagemDoCadastro('atendida_por_outro'), 'Outra pessoa atendeu esta chamada.');
    expect(mensagemDoCadastro('sem conexão'), 'Sem conexão. Tente de novo.');
    expect(mensagemDoCadastro('codigo_novo'), 'Não foi possível cadastrar o visitante.');
    expect(mensagemDoCadastro(null), 'Não foi possível cadastrar o visitante.');
  });

  test('mensagens das recusas', () {
    expect(mensagemDaRecusa('ja_atendida'), 'Já atendida em outro aparelho');
    expect(mensagemDaRecusa('encerrada'), 'A chamada já terminou');
    expect(mensagemDaRecusa('portaria_indisponivel'), 'Portaria indisponível agora');
    expect(mensagemDaRecusa(null), 'Não foi possível entrar na chamada');
    expect(mensagemDaRecusa('em_andamento'), 'Você já tem uma ligação em andamento.');
    expect(mensagemDaRecusa('indisponivel'), 'Interfone indisponível no momento.');
    expect(mensagemDaRecusa('modulo_desligado'), 'O interfone não está ligado neste condomínio.');
  });

  test('mensagens do abrir: todo motivo da API vira texto em pt-BR', () {
    expect(mensagemDoAbrir('chamada_nao_encontrada'), 'A chamada já terminou.');
    expect(mensagemDoAbrir('chamada_nao_atendida'), 'A chamada não está mais em conversa.');
    expect(mensagemDoAbrir('atendida_por_outro'), 'Outra pessoa atendeu esta chamada.');
    expect(mensagemDoAbrir('sem_portao'), 'Esta chamada não tem portão para abrir.');
    expect(mensagemDoAbrir('indisponivel'), 'Abertura do portão indisponível agora.');
    expect(mensagemDoAbrir('falha_ao_abrir'), 'Não foi possível abrir o portão.');
    expect(mensagemDoAbrir('chamada_expirada'), 'A chamada já terminou.');
    expect(mensagemDoAbrir('aguarde'), 'Aguarde alguns segundos para abrir de novo.');
    expect(mensagemDoAbrir('modulo_desligado'), 'O interfone não está ligado neste condomínio.');
    expect(mensagemDoAbrir('sem conexão'), 'Sem conexão. Tente de novo.');
    expect(mensagemDoAbrir('codigo_novo'), 'Não foi possível abrir o portão.');
    expect(mensagemDoAbrir(null), 'Não foi possível abrir o portão.');
  });

  test('ICE do contrato vira um servidor por URL no sip_ua', () {
    final ice = SipVoz.iceDoSipUa(const [
      ServidorIce(urls: ['stun:a:3478']),
      ServidorIce(urls: ['turn:a:3478?transport=udp', 'turn:a:3478?transport=tcp'], username: 'u', credential: 'c'),
    ]);
    expect(ice, [
      {'urls': 'stun:a:3478'},
      {'urls': 'turn:a:3478?transport=udp', 'username': 'u', 'credential': 'c'},
      {'urls': 'turn:a:3478?transport=tcp', 'username': 'u', 'credential': 'c'},
    ]);
  });

}
