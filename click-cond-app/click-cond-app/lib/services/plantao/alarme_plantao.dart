import 'package:click/pages/plantao/alarme_plantao_page.dart';
import 'package:click/services/plantao/alarme_android.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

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

  /// Liga as respostas da notificação do Android e o canal do iPhone à tela
  /// (app principal).
  static void iniciar() {
    AlarmeAndroid.aoResponderEmPrimeiroPlano =
        (id, acao) => abrir(id, cienteAoAbrir: acao == AlarmeAndroid.acaoCiente);
    if (_ehIos()) canalIos.setMethodCallHandler(tratarChamadaIos);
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
    final titulo = texto('titulo').isEmpty ? 'Alarme do condomínio' : texto('titulo');
    try {
      await _tocar(id: id, titulo: titulo, corpo: texto('corpo'), passo: int.tryParse(texto('passo')) ?? 0);
    } catch (e) {
      debugPrint('[Plantão] tocar: ${e.runtimeType}');
    }
    AlarmeNaTela.mostrar(PedidoAlarme(
      id: id,
      titulo: titulo,
      corpo: texto('corpo'),
      motivo: texto('motivo').isEmpty ? 'alarme' : texto('motivo'),
      criadoEm: DateTime.tryParse(texto('criado_em')),
    ));
  }

  /// Push `plantao_alarme_fim`: o alarme vira aviso silencioso e a tela
  /// aberta mostra quem está cuidando. Nunca lança.
  static Future<void> aoFim(Map<String, dynamic> data) async {
    final id = int.tryParse('${data['id'] ?? ''}');
    if (id == null || id <= 0) return;
    final nome = '${data['ciente_nome'] ?? ''}'.trim();
    final texto = textoDoFim(
      data['motivo']?.toString(),
      cienteNome: nome.isEmpty ? null : nome,
      corpo: data['corpo']?.toString(),
    );
    try {
      await _avisar(id: id, titulo: 'Alarme de plantão', corpo: texto);
    } catch (e) {
      debugPrint('[Plantão] aviso: ${e.runtimeType}');
    }
    AlarmeNaTela.encerrar(id, texto);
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
  }) {
    _ehIos = ehIos ?? _ehIosPadrao;
    _tocar = tocar ?? AlarmeAndroid.mostrar;
    _avisar = avisar ?? AlarmeAndroid.avisoSilencioso;
  }
}
