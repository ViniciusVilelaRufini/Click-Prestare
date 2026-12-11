import 'package:click/services/plantao/alarme_nativo.dart';
import 'package:click/utils/log.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

/// O alarme toca de verdade neste aparelho? `pronto` vai para a API
/// (`alarme_pronto`) e o console avisa o síndico; `faltas` e `observacoes`
/// aparecem no "Testar alarme".
class ProntidaoAlarme {
  final bool pronto;

  /// O que falta liberar (cada item impede o alarme de acordar).
  final List<String> faltas;

  /// Limites que nenhum ajuste do app resolve.
  final List<String> observacoes;

  const ProntidaoAlarme({required this.pronto, this.faltas = const [], this.observacoes = const []});
}

const textoFaltaNotificacoes = 'Notificações do Prestare desligadas';
const textoFaltaTelaCheia = 'Tela cheia desligada: libere "notificações em tela cheia" para o Prestare';
const textoFaltaCanal = 'Canal "Alarmes do condomínio" silenciado nas notificações do Prestare';
const textoFaltaAlertaSom = 'iPhone: alertas ou sons do Prestare desligados em Ajustes > Notificações';
const textoFaltaTimeSensitive = 'iPhone: Time Sensitive desligado em Ajustes > Notificações > Prestare';
const textoSilencioTotalAndroid = 'Em "silêncio total" (Não Perturbe sem alarmes) nada toca.';
const textoBateriaAndroid =
    'Se o celular economiza bateria de forma agressiva, deixe o Prestare "Sem restrição" de bateria.';
const textoChaveSilencioIos = 'Com a chave de silêncio ligada o iPhone só vibra.';

ProntidaoAlarme prontidaoAndroid(EstadoAlarmeAndroid e) => ProntidaoAlarme(
      pronto: e.pronto,
      faltas: [
        if (!e.notificacoes) textoFaltaNotificacoes,
        if (!e.telaCheia) textoFaltaTelaCheia,
        if (!e.canal) textoFaltaCanal,
      ],
      observacoes: const [textoSilencioTotalAndroid, textoBateriaAndroid],
    );

/// iPhone: notificações liberadas com alerta e som, e Time Sensitive não
/// desligado pelo usuário (sem o entitlement o iOS informa "não suportado":
/// conta como ok, a entrega vira `active` — decisão do controlador).
ProntidaoAlarme prontidaoIos({
  required bool autorizado,
  bool alertaESom = true,
  required bool timeSensitiveDesligado,
}) =>
    ProntidaoAlarme(
      pronto: autorizado && alertaESom && !timeSensitiveDesligado,
      faltas: [
        if (!autorizado) textoFaltaNotificacoes,
        if (autorizado && !alertaESom) textoFaltaAlertaSom,
        if (timeSensitiveDesligado) textoFaltaTimeSensitive,
      ],
      observacoes: const [textoChaveSilencioIos],
    );

/// Lê o estado no aparelho. Nunca lança; sem saber, não se declara pronto.
Future<ProntidaoAlarme> prontidaoDoAlarme() async {
  try {
    if (kIsWeb) return const ProntidaoAlarme(pronto: false);
    if (defaultTargetPlatform == TargetPlatform.android) return prontidaoAndroid(await AlarmeNativo.estado());
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      final s = await FirebaseMessaging.instance.getNotificationSettings();
      return prontidaoIos(
        autorizado: s.authorizationStatus == AuthorizationStatus.authorized ||
            s.authorizationStatus == AuthorizationStatus.provisional,
        alertaESom: s.alert != AppleNotificationSetting.disabled && s.sound != AppleNotificationSetting.disabled,
        timeSensitiveDesligado: s.timeSensitive == AppleNotificationSetting.disabled,
      );
    }
  } catch (e) {
    logDebug('[Plantão] prontidão: ${e.runtimeType}');
  }
  return const ProntidaoAlarme(pronto: false);
}

Future<bool> alarmeProntoNoAparelho() async => (await prontidaoDoAlarme()).pronto;
