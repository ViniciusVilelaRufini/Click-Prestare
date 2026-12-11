import 'dart:convert';
import 'dart:ui';

import 'package:click/services/card_ao_vivo/card_android.dart';
import 'package:click/services/plantao/alarme_plantao_api.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/log.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

/// Alarme de plantão no Android: notificação insistente de tela cheia no
/// canal `plantao_alarme_v1` (uso de áudio "alarme": passa pelo Não Perturbe
/// quando o perfil deixa alarmes) e o aviso silencioso de fim em
/// `plantao_info`.
///
/// Usa o mesmo plugin do card ao vivo ([CardAndroid]): o plugin tem um só
/// par de callbacks de resposta, e o do card repassa para cá o que for do
/// alarme ([idDoPayload]).
class AlarmeAndroid {
  AlarmeAndroid._();

  static const canalAlarme = 'plantao_alarme_v1';
  static const canalInfo = 'plantao_info';
  static const acaoCiente = 'plantao_ciente';
  static const acaoNaoPosso = 'plantao_nao_posso';

  /// `Notification.FLAG_INSISTENT`: o som repete até alguém agir.
  static const flagInsistente = 4;

  /// Passo "todos" da cascata (`PASSO_TODOS` na API).
  static const passoTodos = 100;

  static final FlutterLocalNotificationsPlugin _plugin = FlutterLocalNotificationsPlugin();

  static bool get _suportado => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static final Int64List _vibracao = Int64List.fromList([0, 1200, 600, 1200, 600, 1200]);

  /// Som, importância e vibração de um canal só mudam antes de ele existir:
  /// o id leva a versão (`_v1`) para poder trocar depois.
  static AndroidNotificationChannel get canalDoAlarme => AndroidNotificationChannel(
        canalAlarme,
        'Alarmes do condomínio',
        description: 'Pânico, porta violada, portaria virtual fora do ar e emergência do seu plantão',
        importance: Importance.max,
        sound: const RawResourceAndroidNotificationSound('alarme_plantao'),
        audioAttributesUsage: AudioAttributesUsage.alarm,
        enableVibration: true,
        vibrationPattern: _vibracao,
      );

  static const AndroidNotificationChannel canalDeInfo = AndroidNotificationChannel(
    canalInfo,
    'Avisos de plantão',
    description: 'Quem assumiu o alarme, alarme que passou adiante ou foi encerrado',
    importance: Importance.defaultImportance,
    playSound: false,
    enableVibration: false,
  );

  static Future<void> criarCanais(AndroidFlutterLocalNotificationsPlugin? android) async {
    await android?.createNotificationChannel(canalDoAlarme);
    await android?.createNotificationChannel(canalDeInfo);
  }

  /// Teto do toque neste aparelho: o fim do passo (60 s individual, 3 min no
  /// "todos") com folga. Se o push de fim se perder, o celular não toca para
  /// sempre; a cascata segue no servidor.
  static int duracaoDoToque(int passo) => (passo >= passoTodos ? 185 : 65) * 1000;

  static AndroidNotificationDetails detalhesDoAlarme({required int passo}) => AndroidNotificationDetails(
        canalAlarme,
        'Alarmes do condomínio',
        importance: Importance.max,
        priority: Priority.max,
        category: AndroidNotificationCategory.alarm,
        visibility: NotificationVisibility.public,
        fullScreenIntent: true,
        ongoing: true,
        autoCancel: false,
        sound: const RawResourceAndroidNotificationSound('alarme_plantao'),
        audioAttributesUsage: AudioAttributesUsage.alarm,
        enableVibration: true,
        vibrationPattern: _vibracao,
        additionalFlags: Int32List.fromList([flagInsistente]),
        timeoutAfter: duracaoDoToque(passo),
        color: const Color(0xFFFF6B6B),
        actions: [
          // Ciente abre o app: com a tela de bloqueio segura, o Android pede o
          // desbloqueio antes (decisão D3).
          const AndroidNotificationAction(acaoCiente, 'Ciente', showsUserInterface: true),
          // No "todos" não há próximo: sem "Não posso".
          if (passo < passoTodos) const AndroidNotificationAction(acaoNaoPosso, 'Não posso'),
        ],
      );

  static AndroidNotificationDetails detalhesDoAviso() => const AndroidNotificationDetails(
        canalInfo,
        'Avisos de plantão',
        importance: Importance.defaultImportance,
        priority: Priority.defaultPriority,
        category: AndroidNotificationCategory.status,
        visibility: NotificationVisibility.public,
        playSound: false,
        enableVibration: false,
        autoCancel: true,
      );

  /// Faixa própria (acima de 1 bilhão): o card ao vivo usa o `id_cartao` do
  /// servidor, que é pequeno.
  static int idDaNotificacao(int idAlarme) => 1500000000 + (idAlarme.abs() % 500000000);

  static String payload(int idAlarme) => jsonEncode({'plantao_alarme': idAlarme});

  /// Id do alarme se a notificação for do alarme; null para as do card.
  static int? idDoPayload(String? payload) {
    if (payload == null || payload.isEmpty) return null;
    try {
      final m = jsonDecode(payload);
      if (m is! Map) return null;
      final id = m['plantao_alarme'];
      return id is int ? id : int.tryParse('${id ?? ''}');
    } catch (_) {
      return null;
    }
  }

  /// Toca o alarme (notificação insistente de tela cheia). Nunca lança.
  static Future<void> mostrar({required int id, required String titulo, required String corpo, int passo = 0}) async {
    if (!_suportado) return;
    try {
      await CardAndroid.iniciar();
      await _plugin.show(
        id: idDaNotificacao(id),
        title: titulo,
        body: corpo,
        notificationDetails: NotificationDetails(android: detalhesDoAlarme(passo: passo)),
        payload: payload(id),
      );
    } catch (e) {
      logDebug('[Plantão] alarme não exibido: $e');
    }
  }

  /// Troca o alarme por um aviso silencioso ("Fulano está cuidando"). O toque
  /// nele abre a tela do alarme. Nunca lança.
  static Future<void> avisoSilencioso({required int id, required String titulo, required String corpo}) async {
    if (!_suportado) return;
    try {
      await CardAndroid.iniciar();
      final n = idDaNotificacao(id);
      // Cancelar antes: o `show` no mesmo id com outro canal não para o som
      // insistente em todas as versões.
      await _plugin.cancel(id: n);
      await _plugin.show(
        id: n,
        title: titulo,
        body: corpo,
        notificationDetails: NotificationDetails(android: detalhesDoAviso()),
        payload: payload(id),
      );
    } catch (e) {
      logDebug('[Plantão] aviso não exibido: $e');
    }
  }

  static Future<void> cancelar(int id) async {
    if (!_suportado) return;
    try {
      await CardAndroid.iniciar();
      await _plugin.cancel(id: idDaNotificacao(id));
    } catch (e) {
      logDebug('[Plantão] cancelar: $e');
    }
  }

  /// Toque no alarme, tela cheia que abriu o app ou Ciente (app aberto
  /// depois do desbloqueio). Definido pelo app ([AlarmePlantao.iniciar]).
  static void Function(int idAlarme, String? acao)? aoResponderEmPrimeiroPlano;

  /// Chamado pelo callback de primeiro plano do plugin (o do card).
  static void respostaEmPrimeiroPlano(NotificationResponse r) {
    final id = idDoPayload(r.payload);
    if (id == null) return;
    if (r.actionId == acaoNaoPosso) {
      respostaAlarmeSegundoPlano(r);
      return;
    }
    aoResponderEmPrimeiroPlano?.call(id, r.actionId);
  }
}

/// Texto do aviso depois do "Não posso" tocado na notificação.
String textoDepoisDoNaoPosso(ResultadoAlarme r) =>
    r.tipo == TipoResultadoAlarme.ok ? 'Você passou o alarme para o próximo responsável.' : textoDoResultado(r);

/// "Não posso" tocado na notificação, sem abrir o app (isolate de segundo
/// plano ou app aberto). Quem disse que não pode não precisa ouvir o alarme:
/// o aviso silencioso entra no lugar qualquer que seja a resposta; a
/// cascata segue no servidor.
@pragma('vm:entry-point')
Future<void> respostaAlarmeSegundoPlano(NotificationResponse r) async {
  if (r.actionId != AlarmeAndroid.acaoNaoPosso) return;
  final id = AlarmeAndroid.idDoPayload(r.payload);
  if (id == null) return;
  DartPluginRegistrant.ensureInitialized();
  try {
    await ensureStorageReady().timeout(const Duration(seconds: 5));
  } catch (_) {}
  final res = await AlarmePlantaoApi.naoPosso(id);
  await AlarmeAndroid.avisoSilencioso(id: id, titulo: 'Alarme de plantão', corpo: textoDepoisDoNaoPosso(res));
}
