import 'dart:convert';

import 'package:click/services/biometric_auth_service.dart';
import 'package:click/services/firebase_service.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/segredos_sessao.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _Cofre implements SecureStorageInterface {
  final Map<String, String> dados = {};

  @override
  Future<void> write({required String key, required String? value}) async {
    if (value == null) {
      dados.remove(key);
    } else {
      dados[key] = value;
    }
  }

  @override
  Future<String?> read({required String key}) async => dados[key];

  @override
  Future<void> delete({required String key}) async => dados.remove(key);

  @override
  Future<Map<String, String>> readAll() async => Map.of(dados);
}

/// Espelho de `camposDoAlarme` (click-cond-web/apps/api/src/app/auth/alarme-aparelho.util.ts): campo
/// ausente ou inválido é IGNORADO em silêncio pela API, e o aparelho fica com `alarme_versao = 0` (só aviso comum).
Map<String, int> camposQueAApiGrava(Map<String, dynamic> corpo) {
  int? flag(Object? x) => x == true || x == 1 ? 1 : (x == false || x == 0 ? 0 : null);
  final v = corpo['alarme_versao'];
  return {
    if (v is int && v >= 0 && v <= 99) 'alarme_versao': v,
    if (flag(corpo['alarme_pronto']) != null) 'alarme_pronto': flag(corpo['alarme_pronto'])!,
    if (flag(corpo['alarme_critico']) != null) 'alarme_critico': flag(corpo['alarme_critico'])!,
  };
}

/// `ehIos` de alarme-cargas.ts: decide entre a carga do iPhone (apns) e a do Android (só dados).
bool apiTrataComoIos(Object? plataforma) => '${plataforma ?? ''}'.toLowerCase() == 'ios';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final sessaoCardOriginal = FirebaseService.instance.definirSessaoCard;
  final alarmeProntoOriginal = FirebaseService.instance.alarmePronto;
  late List<Map<String, dynamic>> corpos;

  setUp(() async {
    SegredosSessao.armazenamento = _Cofre();
    await ensureStorageReady();
    storageMorador({
      'token': 'sessao',
      'user': {'id': 1, 'nome': 'Ana'},
    });
    corpos = [];
    ApiClient.client = MockClient((r) async {
      if (r.url.path.endsWith('/update-fcm-token')) corpos.add(jsonDecode(r.body) as Map<String, dynamic>);
      return http.Response('{}', 200);
    });
    FirebaseService.instance.definirSessaoCard = (_, __) async {};
  });

  tearDown(() async {
    ApiClient.restaurarPadroes();
    debugDefaultTargetPlatformOverride = null;
    FirebaseService.instance
      ..definirSessaoCard = sessaoCardOriginal
      ..alarmePronto = alarmeProntoOriginal;
    await storageLogout();
  });

  for (final pronto in [true, false]) {
    test('Android: a API grava alarme_versao 1 e alarme_pronto ${pronto ? 1 : 0}; carga do Android', () async {
      FirebaseService.instance.alarmePronto = () async => pronto;
      await FirebaseService.instance.registrarNoServidor('fcm-1');
      final c = corpos.single;
      expect(camposQueAApiGrava(c), {'alarme_versao': 1, 'alarme_pronto': pronto ? 1 : 0});
      expect(apiTrataComoIos(c['plataforma']), isFalse);
    });
  }

  test('iPhone: plataforma reconhecida como iOS pela API (carga com apns)', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    FirebaseService.instance.alarmePronto = () async => true;
    await FirebaseService.instance.registrarNoServidor('fcm-ios');
    final c = corpos.single;
    expect(apiTrataComoIos(c['plataforma']), isTrue);
    expect(camposQueAApiGrava(c), {'alarme_versao': 1, 'alarme_pronto': 1});
  });
}
