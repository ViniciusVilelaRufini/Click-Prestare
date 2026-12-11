import 'package:click/utils/log.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// O que o Android deixa o alarme fazer (MainActivity.kt, canal
/// `prestare/alarme`, método `estado`).
class EstadoAlarmeAndroid {
  /// Notificações do app liberadas.
  final bool notificacoes;

  /// Android 14+: `canUseFullScreenIntent` (antes do 14 é sempre true).
  final bool telaCheia;

  /// Canal "Alarmes do condomínio" não silenciado (importância > nenhuma).
  final bool canal;

  const EstadoAlarmeAndroid({required this.notificacoes, required this.telaCheia, required this.canal});

  bool get pronto => notificacoes && telaCheia && canal;
}

/// Ponte com o MainActivity para o alarme de plantão (só Android; nas outras
/// plataformas não faz nada e não lança).
///
/// O "sobre a tela de bloqueio" (`setShowWhenLocked`/`setTurnScreenOn`) fica
/// ligado só enquanto a tela do alarme está aberta: fixo na activity, o app
/// inteiro ficaria acima da tela de bloqueio.
class AlarmeNativo {
  AlarmeNativo._();

  static const _canal = MethodChannel('prestare/alarme');

  static bool get _android => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static Future<void> sobreBloqueio(bool ligar) async {
    if (!_android) return;
    try {
      await _canal.invokeMethod<void>('sobreBloqueio', ligar);
    } catch (e) {
      logDebug('[Plantão] sobre o bloqueio: ${e.runtimeType}');
    }
  }

  /// Ciente exige o celular desbloqueado (decisão D3): com a tela do alarme
  /// por cima do bloqueio, pede o desbloqueio ao sistema. True = desbloqueado.
  ///
  /// Sem o canal nativo (falha) devolve true: sem ele a tela também não fica
  /// por cima do bloqueio, então quem a vê já desbloqueou.
  static Future<bool> pedirDesbloqueio() async {
    if (!_android) return true;
    try {
      return await _canal.invokeMethod<bool>('pedirDesbloqueio') ?? false;
    } on MissingPluginException {
      return true;
    } catch (e) {
      logDebug('[Plantão] desbloqueio: ${e.runtimeType}');
      return true;
    }
  }

  static const _desconhecido = EstadoAlarmeAndroid(notificacoes: false, telaCheia: false, canal: false);

  static Future<EstadoAlarmeAndroid> estado() async {
    const tudoOk = EstadoAlarmeAndroid(notificacoes: true, telaCheia: true, canal: true);
    if (!_android) return tudoOk;
    try {
      final m = await _canal.invokeMapMethod<String, dynamic>('estado');
      if (m == null) return _desconhecido;
      return EstadoAlarmeAndroid(
        notificacoes: m['notificacoes'] != false,
        telaCheia: m['telaCheia'] != false,
        canal: m['canal'] != false,
      );
    } catch (e) {
      logDebug('[Plantão] estado: ${e.runtimeType}');
      // Sem saber, o app não se declara pronto: melhor o console pedir para
      // conferir do que prometer um alarme que talvez não toque.
      return _desconhecido;
    }
  }
}
