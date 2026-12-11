import 'package:click/pages/plantao/alarme_plantao_page.dart';
import 'package:click/services/firebase_service.dart';
import 'package:click/services/plantao/alarme_plantao.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<String> tocados;
  late List<String> avisos;
  late Map<String, dynamic> vistos;
  late DateTime agora;

  setUp(() {
    tocados = [];
    avisos = [];
    vistos = {};
    agora = DateTime(2026, 12, 11, 3);
    AlarmeNaTela.redefinirParaTeste();
    AlarmePlantao.redefinirParaTeste(
      lerVistos: () => vistos,
      gravarVistos: (v) => vistos = v,
      agora: () => agora,
      meuId: () => '55',
      tocar: ({required int id, required String titulo, required String corpo, int passo = 0}) async =>
          tocados.add('$id|$titulo|$corpo|$passo'),
      avisar: ({required int id, required String titulo, required String corpo}) async => avisos.add('$id|$corpo'),
    );
  });

  tearDown(() {
    AlarmePlantao.redefinirParaTeste();
    AlarmeNaTela.redefinirParaTeste();
  });

  const push = {
    'type': 'plantao_alarme',
    'id': '123',
    'titulo': 'Pânico acionado — Res. Boa Vista',
    'corpo': 'Botão da guarita',
    'motivo': 'alarme',
    'criado_em': '2026-12-11T06:02:11Z',
    'passo': '0',
  };

  test('plantao_alarme toca a notificação e põe o alarme na tela', () async {
    final f = tratarPushDoInterfone(Map<String, dynamic>.from(push));
    expect(f, isNotNull);
    await f;
    expect(tocados, ['123|Pânico acionado — Res. Boa Vista|Botão da guarita|0']);
    final p = AlarmeNaTela.atual.value!;
    expect(p.id, 123);
    expect(p.motivo, 'alarme');
    expect(p.criadoEm, DateTime.utc(2026, 12, 11, 6, 2, 11));
  });

  test('passo "todos" chega à notificação (teto de 3 min)', () async {
    await tratarPushDoInterfone({...push, 'passo': '100'});
    expect(tocados.single.endsWith('|100'), isTrue);
  });

  test('plantao_alarme sem id não faz nada', () async {
    await tratarPushDoInterfone({'type': 'plantao_alarme'});
    expect(tocados, isEmpty);
    expect(AlarmeNaTela.atual.value, isNull);
  });

  test('plantao_alarme_fim vira aviso silencioso e a tela mostra quem cuida', () async {
    await tratarPushDoInterfone(Map<String, dynamic>.from(push));
    await tratarPushDoInterfone({'type': 'plantao_alarme_fim', 'id': '123', 'motivo': 'ciente', 'ciente_nome': 'Carlos'});
    expect(avisos, ['123|Carlos está cuidando']);
    expect(AlarmeNaTela.atual.value!.textoFim, 'Carlos está cuidando');
  });

  test('fim de outro alarme não mexe na tela aberta', () async {
    await tratarPushDoInterfone(Map<String, dynamic>.from(push));
    await tratarPushDoInterfone({'type': 'plantao_alarme_fim', 'id': '9', 'motivo': 'esgotado'});
    expect(avisos, ['9|Ninguém confirmou o alarme. Confira o console.']);
    expect(AlarmeNaTela.atual.value!.textoFim, isNull);
  });

  test('textos do fim por motivo; o corpo do servidor tem precedência', () {
    expect(textoDoFim('passou'), 'Alarme passou para o próximo responsável. Toque para ver');
    expect(textoDoFim('esgotado'), 'Ninguém confirmou o alarme. Confira o console.');
    expect(textoDoFim('cancelado'), 'A causa do alarme sumiu');
    expect(textoDoFim('ciente'), 'Outro responsável está cuidando');
    expect(textoDoFim('resolvido', cienteNome: 'Ana'), 'Visto no console por Ana');
    expect(textoDoFim('ciente', corpo: 'Fulano atendeu a emergência'), 'Fulano atendeu a emergência');
  });

  test('os tipos que já existiam seguem iguais', () async {
    // Fins sem id terminam na hora, sem tocar o alarme.
    expect(tratarPushDoInterfone({'type': 'interfone_fim'}), isNotNull);
    expect(tratarPushDoInterfone({'type': 'interfone_pedido_fim'}), isNotNull);
    // Não são do interfone nem do alarme: null, como antes.
    expect(tratarPushDoInterfone({'type': 'card_portaria'}), isNull);
    expect(tratarPushDoInterfone({'type': 'interfone_perdida'}), isNull);
    expect(tratarPushDoInterfone({'type': 'autorizacao_visitante'}), isNull);
    expect(tratarPushDoInterfone({}), isNull);
    expect(tocados, isEmpty);
    expect(AlarmeNaTela.atual.value, isNull);
  });

  test('toque na notificação / tela cheia abre a tela; Ciente da notificação confirma ao abrir', () {
    AlarmePlantao.abrir(5);
    expect(AlarmeNaTela.atual.value!.id, 5);
    expect(AlarmeNaTela.atual.value!.cienteAoAbrir, isFalse);
    AlarmePlantao.abrir(5, cienteAoAbrir: true);
    expect(AlarmeNaTela.atual.value!.cienteAoAbrir, isTrue);
  });

  test('toque no alerta do iPhone abre a tela pelo id do push', () {
    FirebaseService.instance
        .handleNotificationNavigation(const RemoteMessage(data: {'type': 'plantao_alarme', 'id': '8'}));
    expect(AlarmeNaTela.atual.value!.id, 8);
  });

  group('canal do iPhone prestare/alarme_ios', () {
    late List<String> chamadas;
    late Object? pendente;

    setUp(() {
      chamadas = [];
      pendente = null;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(AlarmePlantao.canalIos, (c) async {
        chamadas.add(c.method);
        return c.method == 'pendente' ? pendente : null;
      });
    });

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(AlarmePlantao.canalIos, null);
    });

    test('nativo chama abrir {id} → a tela do alarme abre', () async {
      await AlarmePlantao.tratarChamadaIos(const MethodCall('abrir', {'id': 31}));
      expect(AlarmeNaTela.atual.value!.id, 31);
    });

    test('abrir pelo canal registrado no iniciar (mensagem do nativo)', () async {
      AlarmePlantao.redefinirParaTeste(ehIos: () => true);
      AlarmePlantao.iniciar();
      const codec = StandardMethodCodec();
      await TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.handlePlatformMessage(
        'prestare/alarme_ios',
        codec.encodeMethodCall(const MethodCall('abrir', {'id': 44})),
        (_) {},
      );
      expect(AlarmeNaTela.atual.value!.id, 44);
      AlarmePlantao.canalIos.setMethodCallHandler(null);
    });

    test('pendente com id abre a tela; null não faz nada', () async {
      AlarmePlantao.redefinirParaTeste(ehIos: () => true);
      await AlarmePlantao.abrirPendenteIos();
      expect(chamadas, ['pendente']);
      expect(AlarmeNaTela.atual.value, isNull);
      pendente = 12;
      await AlarmePlantao.abrirPendenteIos();
      expect(AlarmeNaTela.atual.value!.id, 12);
    });

    test('Android: não pergunta ao canal do iPhone', () async {
      AlarmePlantao.redefinirParaTeste(ehIos: () => false);
      pendente = 12;
      await AlarmePlantao.abrirPendenteIos();
      expect(chamadas, isEmpty);
      expect(AlarmeNaTela.atual.value, isNull);
    });
  });

  group('ordem dos pushes (G2/G3)', () {
    test('fim definitivo e depois o push atrasado do mesmo id: não toca (30 min)', () async {
      await tratarPushDoInterfone({'type': 'plantao_alarme_fim', 'id': '123', 'motivo': 'ciente', 'ciente_nome': 'Bia'});
      await tratarPushDoInterfone(Map<String, dynamic>.from(push));
      expect(tocados, isEmpty);
      expect(AlarmeNaTela.atual.value, isNull);

      agora = agora.add(const Duration(minutes: 31));
      await tratarPushDoInterfone(Map<String, dynamic>.from(push));
      expect(tocados, hasLength(1));
    });

    test('passou não é fim: o "todos" do mesmo id volta a tocar', () async {
      await tratarPushDoInterfone(Map<String, dynamic>.from(push));
      await tratarPushDoInterfone({'type': 'plantao_alarme_fim', 'id': '123', 'motivo': 'passou'});
      expect(AlarmeNaTela.atual.value!.passou, isTrue);
      expect(AlarmeNaTela.atual.value!.textoFim, isNull);
      await tratarPushDoInterfone({...push, 'passo': '100'});
      expect(tocados, hasLength(2));
      expect(AlarmeNaTela.atual.value!.tocando, isTrue);
    });

    test('passou que chega depois do "todos" não silencia o "todos"', () async {
      await tratarPushDoInterfone({...push, 'passo': '100'});
      await tratarPushDoInterfone({'type': 'plantao_alarme_fim', 'id': '123', 'motivo': 'passou'});
      expect(avisos, isEmpty);
      expect(AlarmeNaTela.atual.value!.tocando, isTrue);
    });

    test('fim com ciente_por = eu: "Você está cuidando deste alarme"', () async {
      await tratarPushDoInterfone(Map<String, dynamic>.from(push));
      await tratarPushDoInterfone(
          {'type': 'plantao_alarme_fim', 'id': '123', 'motivo': 'ciente', 'ciente_nome': 'Ana', 'ciente_por': '55'});
      expect(avisos, ['123|$textoVoceCuidando']);
      expect(AlarmeNaTela.atual.value!.textoFim, textoVoceCuidando);
    });

    test('Ciente aceito na tela também bloqueia o push atrasado', () async {
      AlarmePlantao.iniciar();
      AlarmeNaTela.redefinirParaTeste();
      AlarmeNaTela.aoTerminal = AlarmePlantao.registrarFim;
      AlarmeNaTela.encerrar(123, 'Ciente registrado');
      await tratarPushDoInterfone(Map<String, dynamic>.from(push));
      expect(tocados, isEmpty);
    });
  });

  group('partida a frio (G1)', () {
    late List<bool> bloqueio;
    setUp(() {
      bloqueio = [];
      AlarmeNaTela.redefinirParaTeste(sobreBloqueio: (l) async => bloqueio.add(l));
    });

    test('aberto pela tela cheia do alarme: abre a tela antes do FCM', () async {
      await AlarmePlantao.tratarAberturaAFrio(
        lerAbertura: () async => const NotificationAppLaunchDetails(
          true,
          notificationResponse: NotificationResponse(
            notificationResponseType: NotificationResponseType.selectedNotification,
            payload: '{"plantao_alarme":5}',
          ),
        ),
      );
      expect(AlarmeNaTela.atual.value!.id, 5);
      expect(bloqueio.last, isTrue);
    });

    test('sem alarme na abertura: desliga o "sobre o bloqueio" (rede de segurança)', () async {
      await AlarmePlantao.tratarAberturaAFrio(lerAbertura: () async => const NotificationAppLaunchDetails(false));
      expect(AlarmeNaTela.atual.value, isNull);
      expect(bloqueio, [false]);
    });

    test('falha ao ler a abertura também desliga', () async {
      await AlarmePlantao.tratarAberturaAFrio(lerAbertura: () async => throw Exception('plugin'));
      expect(bloqueio, [false]);
    });
  });
}
