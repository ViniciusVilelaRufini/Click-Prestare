import 'package:click/services/plantao/alarme_android.dart';
import 'package:click/services/plantao/alarme_nativo.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('canais', () {
    test('alarme: id com versão, importância máxima, som próprio e uso de áudio alarme', () {
      final c = AlarmeAndroid.canalDoAlarme;
      expect(c.id, 'plantao_alarme_v1');
      expect(c.name, 'Alarmes do condomínio');
      expect(c.importance, Importance.max);
      expect(c.audioAttributesUsage, AudioAttributesUsage.alarm);
      expect((c.sound as RawResourceAndroidNotificationSound).sound, 'alarme_plantao');
      expect(c.enableVibration, isTrue);
      expect(c.vibrationPattern, isNotNull);
    });

    test('info: importância padrão e sem som', () {
      final c = AlarmeAndroid.canalDeInfo;
      expect(c.id, 'plantao_info');
      expect(c.name, 'Avisos de plantão');
      expect(c.importance, Importance.defaultImportance);
      expect(c.playSound, isFalse);
    });
  });

  group('notificação do alarme', () {
    final d = AlarmeAndroid.detalhesDoAlarme(passo: 0);

    test('canal do alarme, categoria alarme, tela cheia e som insistente (flag 4)', () {
      expect(d.channelId, 'plantao_alarme_v1');
      expect(d.category, AndroidNotificationCategory.alarm);
      expect(d.fullScreenIntent, isTrue);
      expect(d.audioAttributesUsage, AudioAttributesUsage.alarm);
      expect(d.additionalFlags, isNotNull);
      expect(d.additionalFlags!.toList(), [4]);
      expect(d.importance, Importance.max);
      expect(d.priority, Priority.max);
      expect(d.visibility, NotificationVisibility.public);
    });

    test('fixa: não sai com o toque nem com o arrastar', () {
      expect(d.ongoing, isTrue);
      expect(d.autoCancel, isFalse);
    });

    test('Ciente abre o app (desbloqueio); Não posso roda em segundo plano', () {
      final acoes = d.actions!;
      expect(acoes.map((a) => a.id), [AlarmeAndroid.acaoCiente, AlarmeAndroid.acaoNaoPosso]);
      expect(acoes[0].title, 'Ciente');
      expect(acoes[0].showsUserInterface, isTrue);
      expect(acoes[1].title, 'Não posso');
      expect(acoes[1].showsUserInterface, isFalse);
    });

    test('no "todos" (passo 100) só Ciente: não há próximo', () {
      final acoes = AlarmeAndroid.detalhesDoAlarme(passo: 100).actions!;
      expect(acoes.map((a) => a.id), [AlarmeAndroid.acaoCiente]);
    });

    test('para sozinha no fim do passo: 1 min no individual, 3 min no "todos"', () {
      expect(AlarmeAndroid.detalhesDoAlarme(passo: 0).timeoutAfter, 65 * 1000);
      expect(AlarmeAndroid.detalhesDoAlarme(passo: 2).timeoutAfter, 65 * 1000);
      expect(AlarmeAndroid.detalhesDoAlarme(passo: 100).timeoutAfter, 185 * 1000);
    });

    test('aviso silencioso no canal de info, sem botões', () {
      final a = AlarmeAndroid.detalhesDoAviso();
      expect(a.channelId, 'plantao_info');
      expect(a.playSound, isFalse);
      expect(a.ongoing, isFalse);
      expect(a.actions, isNull);
    });
  });

  group('id e payload', () {
    test('id da notificação derivado do id do alarme e fora da faixa do card', () {
      expect(AlarmeAndroid.idDaNotificacao(1), AlarmeAndroid.idDaNotificacao(1));
      expect(AlarmeAndroid.idDaNotificacao(1), isNot(AlarmeAndroid.idDaNotificacao(2)));
      expect(AlarmeAndroid.idDaNotificacao(1), greaterThan(1000000000));
      expect(AlarmeAndroid.idDaNotificacao(1), lessThan(1 << 31));
    });

    test('payload do alarme ida e volta; payload do card não é do alarme', () {
      expect(AlarmeAndroid.idDoPayload(AlarmeAndroid.payload(42)), 42);
      expect(AlarmeAndroid.idDoPayload('{"id_cartao":1,"id_pedido":2}'), isNull);
      expect(AlarmeAndroid.idDoPayload(null), isNull);
      expect(AlarmeAndroid.idDoPayload('lixo'), isNull);
    });
  });

  group('MethodChannel prestare/alarme', () {
    late List<MethodCall> chamadas;
    setUp(() {
      chamadas = [];
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('prestare/alarme'), (c) async {
        chamadas.add(c);
        if (c.method == 'pedirDesbloqueio') return true;
        if (c.method == 'estado') return {'notificacoes': true, 'telaCheia': false, 'canal': true};
        return null;
      });
    });
    tearDown(() {
      debugDefaultTargetPlatformOverride = null;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('prestare/alarme'), null);
    });

    test('liga e desliga o "sobre a tela de bloqueio"', () async {
      await AlarmeNativo.sobreBloqueio(true);
      await AlarmeNativo.sobreBloqueio(false);
      expect(chamadas.map((c) => '${c.method}:${c.arguments}'), ['sobreBloqueio:true', 'sobreBloqueio:false']);
    });

    test('pede o desbloqueio e lê o estado das permissões', () async {
      expect(await AlarmeNativo.pedirDesbloqueio(), isTrue);
      final e = await AlarmeNativo.estado();
      expect(e.notificacoes, isTrue);
      expect(e.telaCheia, isFalse);
      expect(e.canal, isTrue);
      expect(e.pronto, isFalse);
    });

    test('fora do Android não chama o nativo e não trava o Ciente', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      await AlarmeNativo.sobreBloqueio(true);
      expect(await AlarmeNativo.pedirDesbloqueio(), isTrue);
      expect(chamadas, isEmpty);
    });

    test('nativo antigo sem o canal: não lança', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('prestare/alarme'), null);
      await AlarmeNativo.sobreBloqueio(true);
      expect(await AlarmeNativo.pedirDesbloqueio(), isTrue);
    });
  });
}
