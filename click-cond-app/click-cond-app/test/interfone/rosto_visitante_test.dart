import 'dart:async';
import 'dart:convert';

import 'package:click/pages/shared/interfone/controles_chamada.dart';
import 'package:click/pages/shared/interfone/rosto_visitante.dart';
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

/// Foto centrada no rosto do visitante (30/11): o morador só vê a foto que
/// irá ao facial quando ela é o rosto aprovado (ou a do cadastro); enquanto a
/// API procura o rosto, "Aguardando o rosto do visitante…" e a caixa do
/// consentimento fica desligada; "Tirar foto agora" pede a foto já.

Widget _app(Widget filho) => MaterialApp(
      theme: ThemeData.dark(),
      home: Scaffold(body: Center(child: SizedBox(width: 360, child: SingleChildScrollView(child: filho)))),
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  tearDown(ApiClient.restaurarPadroes);

  group('SugestaoVisitante.rostoStatus', () {
    test('lê procurando / encontrado / sem_rosto; outro valor ou ausente: null', () {
      SugestaoVisitante s(Object? v) => SugestaoVisitante.fromJson({'nome': 'Érica', 'rosto_status': v});
      expect(s('procurando').rostoStatus, 'procurando');
      expect(s('encontrado').rostoStatus, 'encontrado');
      expect(s('sem_rosto').rostoStatus, 'sem_rosto');
      expect(s('xyz').rostoStatus, isNull);
      expect(SugestaoVisitante.fromJson({'nome': 'Érica'}).rostoStatus, isNull);
    });

    test('podeConsentirRosto: com a foto do rosto; sem ela só a API antiga (sem rosto_status)', () {
      expect(const SugestaoVisitante(rostoStatus: 'encontrado', fotoRostoUrl: 'https://s3/r.jpg').podeConsentirRosto, isTrue);
      expect(const SugestaoVisitante(rostoStatus: 'procurando').podeConsentirRosto, isFalse);
      expect(const SugestaoVisitante(rostoStatus: 'sem_rosto').podeConsentirRosto, isFalse);
      expect(const SugestaoVisitante().podeConsentirRosto, isTrue);
    });
  });

  group('InterfoneApi.tirarFoto', () {
    late List<http.Request> pedidos;

    void responder(http.Response Function(http.Request r) fn) {
      pedidos = [];
      ApiClient.tokenProvider = () => 'sessao-morador';
      ApiClient.client = MockClient((r) async {
        pedidos.add(r);
        return fn(r);
      });
    }

    test('POST na rota do contrato; ok ou o motivo', () async {
      responder((_) => http.Response(jsonEncode({'ok': true}), 200));
      final r = await InterfoneApi.tirarFoto(41);
      expect(pedidos.single.method, 'POST');
      expect(pedidos.single.url.path, '/api/interfone/app/chamadas/41/tirar-foto');
      expect(r.ok, isTrue);
      expect(r.motivo, isNull);

      responder((_) => http.Response(jsonEncode({'ok': false, 'motivo': 'de_lado'}), 200));
      final recusa = await InterfoneApi.tirarFoto(41);
      expect(recusa.ok, isFalse);
      expect(recusa.motivo, 'de_lado');
    });

    test('erro HTTP ou sem rede: ok false, nunca lança', () async {
      responder((_) => http.Response(jsonEncode({'statusCode': 403, 'message': 'Acesso negado'}), 403));
      expect((await InterfoneApi.tirarFoto(41)).ok, isFalse);
      responder((_) => throw Exception('sem rede'));
      final r = await InterfoneApi.tirarFoto(41);
      expect(r.ok, isFalse);
      expect(r.motivo, 'sem conexão');
    });
  });

  group('mensagemDaFotoDoRosto', () {
    test('motivos da API em português; desconhecido vira a mensagem genérica', () {
      expect(mensagemDaFotoDoRosto('sem_rosto'), contains('olhar para a câmera'));
      expect(mensagemDaFotoDoRosto('mais_de_um'), contains('Mais de uma pessoa'));
      expect(mensagemDaFotoDoRosto('rosto_pequeno'), contains('perto'));
      expect(mensagemDaFotoDoRosto('de_lado'), contains('de frente'));
      expect(mensagemDaFotoDoRosto('escuro'), contains('escura'));
      expect(mensagemDaFotoDoRosto('borrado'), contains('borrada'));
      expect(mensagemDaFotoDoRosto('aguarde'), contains('instante'));
      expect(mensagemDaFotoDoRosto('sem conexão'), contains('Sem conexão'));
      expect(mensagemDaFotoDoRosto('qualquer_coisa'), 'Não foi possível tirar a foto. Tente de novo.');
      expect(mensagemDaFotoDoRosto(null), 'Não foi possível tirar a foto. Tente de novo.');
      for (final m in ['fora_do_centro', 'sem_camera', 'limite', 'chamada_nao_atendida', 'atendida_por_outro', 'indisponivel', 'falhou']) {
        expect(mensagemDaFotoDoRosto(m), isNot(contains('_')), reason: m);
      }
    });
  });

  group('BlocoVisitanteOuvido — rosto do visitante', () {
    late bool consentimento;
    late int tiradas;
    late int achados;
    late Completer<ResultadoTirarFoto>? pendente;
    late ResultadoTirarFoto resposta;

    setUp(() {
      consentimento = false;
      tiradas = 0;
      achados = 0;
      pendente = null;
      resposta = const ResultadoTirarFoto(ok: true);
    });

    Widget bloco(SugestaoVisitante s, {bool comBotao = true}) => _app(StatefulBuilder(
          builder: (context, setState) => BlocoVisitanteOuvido(
            sugestao: s,
            nome: TextEditingController(text: 'Érica Vilela'),
            aoEditarNome: () {},
            consentimentoRosto: consentimento,
            aoMudarConsentimento: (v) => setState(() => consentimento = v),
            aoTirarFoto: comBotao
                ? () {
                    tiradas++;
                    return pendente?.future ?? Future.value(resposta);
                  }
                : null,
            aoAcharRosto: () => achados++,
          ),
        ));

    bool caixaLigada(WidgetTester tester) => tester.widget<Checkbox>(find.byType(Checkbox)).onChanged != null;

    testWidgets('procurando, sem foto: "Aguardando o rosto do visitante…", sem imagem, caixa desligada e o botão', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', rostoStatus: 'procurando')));
      expect(find.text('Aguardando o rosto do visitante…'), findsOneWidget);
      expect(find.byKey(const Key('visitante-foto-rosto')), findsNothing);
      expect(find.text('A foto será tirada ao cadastrar.'), findsNothing);
      expect(caixaLigada(tester), isFalse);
      await tester.tap(find.text('Visitante autorizou o rosto'));
      await tester.pump();
      expect(consentimento, isFalse);
      expect(find.byKey(const Key('visitante-tirar-foto')), findsOneWidget);
      expect(find.text('Tirar foto agora'), findsOneWidget);
    });

    testWidgets('rosto encontrado: a miniatura do recorte e a caixa ligada; sem o botão', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        rostoStatus: 'encontrado',
        fotoRostoUrl: 'https://s3/interfone/rosto/1.jpg',
      )));
      expect(find.byKey(const Key('visitante-foto-rosto')), findsOneWidget);
      expect(find.text('Aguardando o rosto do visitante…'), findsNothing);
      expect(caixaLigada(tester), isTrue);
      await tester.tap(find.text('Visitante autorizou o rosto'));
      await tester.pump();
      expect(consentimento, isTrue);
      expect(find.byKey(const Key('visitante-tirar-foto')), findsNothing);
    });

    testWidgets('sem_rosto: pede para olhar para a câmera, caixa desligada e o botão', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', rostoStatus: 'sem_rosto')));
      expect(find.text('Não foi possível pegar o rosto — peça para olhar para a câmera'), findsOneWidget);
      expect(find.text('Aguardando o rosto do visitante…'), findsNothing);
      expect(caixaLigada(tester), isFalse);
      expect(find.byKey(const Key('visitante-tirar-foto')), findsOneWidget);
    });

    testWidgets('caixa marcada antes e o rosto sumiu (cadastro trocou): aparece desmarcada', (tester) async {
      consentimento = true;
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', rostoStatus: 'sem_rosto')));
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isFalse);
    });

    testWidgets('"Tirar foto agora": chama a rota, mostra "Rosto encontrado" e pede o estado novo', (tester) async {
      pendente = Completer<ResultadoTirarFoto>();
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', rostoStatus: 'procurando')));
      await tester.tap(find.byKey(const Key('visitante-tirar-foto')));
      await tester.pump();
      expect(tiradas, 1);
      expect(find.text('Tirando foto…'), findsOneWidget);
      // Segundo toque enquanto tira: nada.
      await tester.tap(find.byKey(const Key('visitante-tirar-foto')));
      await tester.pump();
      expect(tiradas, 1);
      pendente!.complete(const ResultadoTirarFoto(ok: true));
      await tester.pump();
      await tester.pump();
      expect(find.text('Rosto encontrado'), findsOneWidget);
      expect(achados, 1);
    });

    testWidgets('"Tirar foto agora" recusado: o motivo em português, sem código da API', (tester) async {
      resposta = const ResultadoTirarFoto(ok: false, motivo: 'de_lado');
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', rostoStatus: 'sem_rosto')));
      await tester.tap(find.byKey(const Key('visitante-tirar-foto')));
      await tester.pump();
      await tester.pump();
      expect(find.text(mensagemDaFotoDoRosto('de_lado')), findsOneWidget);
      expect(find.textContaining('de_lado'), findsNothing);
      expect(achados, 0);
    });

    testWidgets('API antiga (sem rosto_status): como antes — caixa ligada e "a foto será tirada ao cadastrar"', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela')));
      expect(caixaLigada(tester), isTrue);
      expect(find.text('A foto será tirada ao cadastrar.'), findsOneWidget);
      expect(find.byKey(const Key('visitante-tirar-foto')), findsNothing);
      expect(find.text('Aguardando o rosto do visitante…'), findsNothing);
    });

    testWidgets('sem o callback do botão (bloco desabilitado): sem o botão', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', rostoStatus: 'procurando'), comBotao: false));
      expect(find.byKey(const Key('visitante-tirar-foto')), findsNothing);
      expect(find.text('Aguardando o rosto do visitante…'), findsOneWidget);
    });

    testWidgets('rosto já cadastrado: nada de aguardando nem botão', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        rostoStatus: 'procurando',
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela', temRosto: true),
      )));
      expect(find.text('Rosto já cadastrado'), findsOneWidget);
      expect(find.text('Aguardando o rosto do visitante…'), findsNothing);
      expect(find.byKey(const Key('visitante-tirar-foto')), findsNothing);
    });
  });

  group('TelaChamada — "Tirar foto agora" na chamada', () {
    late _SessaoFalsa sessao;
    late List<String> rotas;
    late List<Object?> corposCadastro;
    late Map<String, dynamic> sugestao;

    setUp(() {
      sessao = _SessaoFalsa();
      rotas = [];
      corposCadastro = [];
      sugestao = {'nome': 'Érica Vilela', 'tem_cpf': false, 'foto_rosto_url': null, 'rosto_status': 'procurando'};
      ApiClient.tokenProvider = () => 'sessao';
      ApiClient.client = MockClient((r) async {
        rotas.add('${r.method} ${r.url.path}');
        if (r.url.path.endsWith('/atender')) return http.Response(jsonEncode(_entrada), 201);
        if (r.url.path.endsWith('/tirar-foto')) {
          // A API aprovou o rosto: o próximo estado traz o recorte.
          sugestao = {...sugestao, 'foto_rosto_url': 'https://s3/interfone/rosto/1.jpg', 'rosto_status': 'encontrado'};
          return http.Response(jsonEncode({'ok': true}), 200);
        }
        if (r.url.path.endsWith('/cadastrar-e-abrir')) {
          corposCadastro.add(jsonDecode(r.body));
          return http.Response(jsonEncode({'ok': true, 'aberto': true, 'id_visita': 900}), 200);
        }
        return http.Response(
          jsonEncode({
            'id': 41,
            'tipo': 'facial_unidade',
            'estado': 'atendida',
            'unidade': 'Bloco A · Apto 106',
            'portao': 'Portão social',
            'foto_url': null,
            'atendida_por_mim': true,
            'escuta': 'ouvindo',
            'sugestao': sugestao,
          }),
          200,
        );
      });
      InterfoneChamadas.redefinirParaTeste();
    });

    Future<void> abrir(WidgetTester tester) async {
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
                  conectar: (DadosEntrada d, RTCVideoRenderer? v) async => sessao,
                  pedirMicrofone: () async => true,
                  criarVideo: () async => null,
                  encerrarTelaNativa: (_) async {},
                  marcarConectada: (_) async {},
                  sincronizarMudo: (_, __) async {},
                  prepararSessao: () async {},
                  esperaAoFechar: const Duration(seconds: 3),
                  compartilhar: (_) async {},
                  nomeDoCondominio: () => 'Residencial Boa Vista',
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
      sessao.mudar('em_chamada');
      await tester.pump();
      await tester.pump();
    }

    Future<void> encerrar(WidgetTester tester) async {
      await tester.ensureVisible(find.text('Encerrar'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Encerrar'));
      await tester.pumpAndSettle();
    }

    testWidgets('procurando → toque → POST tirar-foto, estado relido e a miniatura do rosto aparece', (tester) async {
      await abrir(tester);
      expect(find.text('Aguardando o rosto do visitante…'), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('visitante-tirar-foto')));
      await tester.tap(find.byKey(const Key('visitante-tirar-foto')));
      await tester.pump();
      await tester.pump();
      await tester.pump();
      expect(rotas, contains('POST /api/interfone/app/chamadas/41/tirar-foto'));
      expect(find.byKey(const Key('visitante-foto-rosto')), findsOneWidget);
      expect(find.text('Aguardando o rosto do visitante…'), findsNothing);
      await encerrar(tester);
    });

    testWidgets('sem rosto aprovado o cadastro vai sem consentimento do rosto', (tester) async {
      sugestao = {...sugestao, 'rosto_status': 'sem_rosto'};
      await abrir(tester);
      await tester.ensureVisible(find.byKey(const Key('deslizar-polegar')));
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(1000, 0));
      await tester.pumpAndSettle();
      expect((corposCadastro.single as Map)['consentimento_rosto'], isFalse);
      await encerrar(tester);
    });
  });
}

const _entrada = {
  'id': 41,
  'token': 't',
  'wss': 'wss://voz.prestarecondominios.com.br:8089/ws',
  'sip_uri': 'sip:entrar@voz.prestarecondominios.com.br',
  'ice': [],
};

class _SessaoFalsa implements SessaoVoz {
  final StreamController<String> _c = StreamController<String>.broadcast();
  String _estado = 'conectando';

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
  void encerrar() => mudar('encerrada');

  @override
  void mudo(bool ligado) {}

  @override
  Future<void> altoFalante(bool ligado) async {}
}
