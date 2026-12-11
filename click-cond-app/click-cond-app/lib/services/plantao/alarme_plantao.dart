import 'package:click/pages/plantao/alarme_plantao_page.dart';
import 'package:click/services/card_ao_vivo/card_android.dart';
import 'package:click/services/plantao/alarme_android.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const textoVoceCuidando = 'Você está cuidando deste alarme';

/// Texto do aviso que substitui o alarme quando chega o `plantao_alarme_fim`.
/// O servidor pode mandar o próprio `corpo`; sem ele, o texto sai do motivo.
String textoDoFim(String? motivo, {String? cienteNome, String? corpo}) {
  final doServidor = corpo?.trim() ?? '';
  if (doServidor.isNotEmpty) return doServidor;
  return switch (motivo) {
    'ciente' => '${cienteNome ?? 'Outro responsável'} está cuidando',
    'passou' => 'Alarme passou para o próximo responsável. Toque para ver',
    'esgotado' => 'Ninguém confirmou o alarme. Confira o console.',
    'resolvido' => 'Visto no console${cienteNome == null ? '' : ' por $cienteNome'}',
    'cancelado' => 'A causa do alarme sumiu',
    _ => 'Alarme encerrado',
  };
}

/// Entrada dos pushes do alarme de plantão (`plantao_alarme` e
/// `plantao_alarme_fim`, roteados por `tratarPushDoInterfone`) e das
/// respostas da notificação do Android.
///
/// Roda também no isolate de segundo plano do FCM (Android com o app
/// fechado): lá só a notificação conta; a tela ([AlarmeNaTela]) não tem
/// quem a desenhe e a tela cheia do sistema abre o app, que mostra a tela
/// pelo toque/tela cheia ([abrir]).
class AlarmePlantao {
  AlarmePlantao._();

  static Future<void> Function({required int id, required String titulo, required String corpo, int passo}) _tocar =
      AlarmeAndroid.mostrar;
  static Future<void> Function({required int id, required String titulo, required String corpo}) _avisar =
      AlarmeAndroid.avisoSilencioso;

  /// Ponte com o AppDelegate do iPhone (frente iOS): o nativo chama `abrir`
  /// ({"id": int}) quando o usuário toca num aviso local do alarme, e o Dart
  /// pergunta `pendente` (id ou null) quando a sessão está pronta.
  static const MethodChannel canalIos = MethodChannel('prestare/alarme_ios');

  static bool Function() _ehIos = _ehIosPadrao;
  static bool _ehIosPadrao() => !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  // ── Memória por id (também no isolate de 2º plano, via local_storage) ──
  // O FCM não garante ordem: um `plantao_alarme` atrasado depois do fim não
  // toca de novo (30 min), e um `passou` que chega depois do push do "todos"
  // não silencia o "todos".

  /// Por quanto tempo um fim definitivo bloqueia o mesmo id.
  static const Duration janelaFim = Duration(minutes: 30);

  static Map<String, dynamic> Function() _lerVistos = plantaoAlarmesVistos;
  static void Function(Map<String, dynamic>) _gravarVistos = gravarPlantaoAlarmesVistos;
  static DateTime Function() _agora = DateTime.now;
  static String Function() _meuId = getUserId;

  static Map<String, dynamic> _vistos() {
    final agora = _agora().millisecondsSinceEpoch;
    final v = <String, dynamic>{};
    try {
      _lerVistos().forEach((k, e) {
        // Só o que ainda importa (1 h).
        if (e is Map && agora - ((e['em'] as num?) ?? 0) < 3600000) v[k] = Map<String, dynamic>.from(e);
      });
    } catch (_) {}
    return v;
  }

  static void _anotar(int id, Map<String, dynamic> campos) {
    try {
      final v = _vistos();
      final e = Map<String, dynamic>.from((v['$id'] as Map?) ?? const {});
      e.addAll(campos);
      e['em'] = _agora().millisecondsSinceEpoch;
      v['$id'] = e;
      _gravarVistos(v);
    } catch (e) {
      debugPrint('[Plantão] memória: ${e.runtimeType}');
    }
  }

  /// O alarme [id] teve fim definitivo há menos de [janelaFim]?
  static bool encerradoRecentemente(int id) {
    final e = _vistos()['$id'];
    final fim = e is Map ? e['fim'] as num? : null;
    return fim != null && _agora().millisecondsSinceEpoch - fim < janelaFim.inMilliseconds;
  }

  static int _ultimoPasso(int id) {
    final e = _vistos()['$id'];
    return e is Map ? ((e['passo'] as num?)?.toInt() ?? -1) : -1;
  }

  /// Fim definitivo (push de fim, Ciente aceito, vigia).
  static void registrarFim(int id) => _anotar(id, {'fim': _agora().millisecondsSinceEpoch});

  /// Liga as respostas da notificação do Android e o canal do iPhone à tela
  /// (app principal).
  static void iniciar() {
    AlarmeAndroid.aoResponderEmPrimeiroPlano =
        (id, acao) => abrir(id, cienteAoAbrir: acao == AlarmeAndroid.acaoCiente);
    AlarmeNaTela.aoTerminal = registrarFim;
    if (_ehIos()) canalIos.setMethodCallHandler(tratarChamadaIos);
  }

  /// Partida a frio pela tela cheia/toque do alarme (Android): abre a tela
  /// do alarme ANTES do init do FCM (registro, token: segundos na rede ruim),
  /// para a home nunca ficar sozinha sobre o bloqueio. No fim, sem alarme na
  /// tela, desliga o "sobre o bloqueio" que o MainActivity possa ter ligado.
  static Future<void> tratarAberturaAFrio({
    @visibleForTesting Future<NotificationAppLaunchDetails?> Function()? lerAbertura,
  }) async {
    try {
      if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
        final ler = lerAbertura ??
            () async {
              await CardAndroid.iniciar();
              return FlutterLocalNotificationsPlugin().getNotificationAppLaunchDetails();
            };
        final d = await ler().timeout(const Duration(seconds: 5));
        final r = d?.notificationResponse;
        if (d?.didNotificationLaunchApp == true && r != null && AlarmeAndroid.idDoPayload(r.payload) != null) {
          AlarmeAndroid.respostaEmPrimeiroPlano(r);
        }
      }
    } catch (e) {
      debugPrint('[Plantão] abertura: ${e.runtimeType}');
    } finally {
      AlarmeNaTela.sincronizarBloqueio(forcar: true);
    }
  }

  @visibleForTesting
  static Future<void> tratarChamadaIos(MethodCall c) async {
    if (c.method != 'abrir') return;
    final a = c.arguments;
    final id = a is Map ? int.tryParse('${a['id'] ?? ''}') : int.tryParse('${a ?? ''}');
    if (id != null) abrir(id);
  }

  /// Alarme tocado no iPhone com o app fechado: o nativo guarda o id até o
  /// Dart perguntar (sessão pronta). Nunca lança; fora do iPhone não faz nada.
  static Future<void> abrirPendenteIos() async {
    if (!_ehIos()) return;
    try {
      final v = await canalIos.invokeMethod<Object?>('pendente');
      final id = v is int ? v : int.tryParse('${v ?? ''}');
      if (id != null) abrir(id);
    } catch (e) {
      debugPrint('[Plantão] pendente iOS: ${e.runtimeType}');
    }
  }

  /// Push `plantao_alarme`: toca e mostra a tela. Nunca lança.
  static Future<void> mostrar(Map<String, dynamic> data) async {
    final id = int.tryParse('${data['id'] ?? ''}');
    if (id == null || id <= 0) return;
    String texto(String chave) => '${data[chave] ?? ''}'.trim();
    // Fim definitivo já recebido: push atrasado, não toca.
    if (encerradoRecentemente(id)) return;
    final titulo = texto('titulo').isEmpty ? 'Alarme do condomínio' : texto('titulo');
    final passo = int.tryParse(texto('passo')) ?? 0;
    _anotar(id, {'passo': passo});
    try {
      await _tocar(id: id, titulo: titulo, corpo: texto('corpo'), passo: passo);
    } catch (e) {
      debugPrint('[Plantão] tocar: ${e.runtimeType}');
    }
    AlarmeNaTela.mostrar(PedidoAlarme(
      id: id,
      titulo: titulo,
      corpo: texto('corpo'),
      motivo: texto('motivo').isEmpty ? 'alarme' : texto('motivo'),
      criadoEm: DateTime.tryParse(texto('criado_em')),
      passo: passo,
      doPush: true,
    ));
  }

  /// Push `plantao_alarme_fim`: o alarme vira aviso silencioso e a tela
  /// aberta mostra quem está cuidando. Nunca lança.
  static Future<void> aoFim(Map<String, dynamic> data) async {
    final id = int.tryParse('${data['id'] ?? ''}');
    if (id == null || id <= 0) return;
    final motivo = data['motivo']?.toString();
    final nome = '${data['ciente_nome'] ?? ''}'.trim();
    final cientePor = '${data['ciente_por'] ?? ''}'.trim();
    final souEu = cientePor.isNotEmpty && cientePor == _meuId().trim();
    final passou = motivo == 'passou';
    // `passou` não é fim: se o "todos" (passo 100) já chegou, ele manda.
    if (passou && _ultimoPasso(id) >= AlarmeAndroid.passoTodos) return;
    final texto = souEu
        ? textoVoceCuidando
        : textoDoFim(motivo, cienteNome: nome.isEmpty ? null : nome, corpo: data['corpo']?.toString());
    if (!passou) registrarFim(id);
    try {
      await _avisar(id: id, titulo: 'Alarme de plantão', corpo: texto);
    } catch (e) {
      debugPrint('[Plantão] aviso: ${e.runtimeType}');
    }
    if (passou) {
      AlarmeNaTela.passou(id);
    } else {
      AlarmeNaTela.encerrar(id, texto);
    }
  }

  /// Toque na notificação, tela cheia que abriu o app, Ciente da notificação
  /// (Android) ou toque no alerta do iPhone: abre a tela do alarme, que lê o
  /// estado na API.
  static void abrir(int id, {bool cienteAoAbrir = false}) {
    if (id <= 0) return;
    AlarmeNaTela.mostrar(PedidoAlarme(id: id, cienteAoAbrir: cienteAoAbrir));
  }

  /// Toque no alerta do iPhone (`onMessageOpenedApp`).
  static void abrirPeloAviso(Map<String, dynamic> data) {
    final id = int.tryParse('${data['id'] ?? ''}');
    if (id != null) abrir(id);
  }

  @visibleForTesting
  static void redefinirParaTeste({
    Future<void> Function({required int id, required String titulo, required String corpo, int passo})? tocar,
    Future<void> Function({required int id, required String titulo, required String corpo})? avisar,
    bool Function()? ehIos,
    Map<String, dynamic> Function()? lerVistos,
    void Function(Map<String, dynamic>)? gravarVistos,
    DateTime Function()? agora,
    String Function()? meuId,
  }) {
    _ehIos = ehIos ?? _ehIosPadrao;
    _lerVistos = lerVistos ?? plantaoAlarmesVistos;
    _gravarVistos = gravarVistos ?? gravarPlantaoAlarmesVistos;
    _agora = agora ?? DateTime.now;
    _meuId = meuId ?? getUserId;
    _tocar = tocar ?? AlarmeAndroid.mostrar;
    _avisar = avisar ?? AlarmeAndroid.avisoSilencioso;
  }
}
