import 'dart:convert';
import 'dart:io';

import 'package:click/pages/plantao/alarme_plantao_page.dart';
import 'package:click/services/firebase_service.dart';
import 'package:click/services/plantao/alarme_plantao.dart';
import 'package:click/services/plantao/alarme_plantao_api.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_test/flutter_test.dart';

/// Contrato API → app do alarme de plantão com as cargas e respostas REAIS da API, gravadas por
/// `click-cond-web/apps/api/src/app/plantao/contrato-app-fixtures.spec.ts` em `test/plantao/fixtures/`.
Map<String, dynamic> _fixture(String nome) =>
    jsonDecode(File('test/plantao/fixtures/$nome').readAsStringSync()) as Map<String, dynamic>;

/// O `data` do FCM como o app recebe: só strings.
Map<String, dynamic> _dados(String nome) => Map<String, dynamic>.from(_fixture(nome)['data'] as Map);

const _motivosFim = ['ciente', 'passou', 'esgotado', 'resolvido', 'cancelado'];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<String> tocados;
  late List<String> avisos;
  var vistos = <String, dynamic>{};

  setUp(() {
    tocados = [];
    avisos = [];
    vistos = <String, dynamic>{};
    AlarmeNaTela.redefinirParaTeste();
    AlarmePlantao.redefinirParaTeste(
      tocar: ({required int id, required String titulo, required String corpo, int passo = 0}) async =>
          tocados.add('$id|$titulo|$corpo|$passo'),
      avisar: ({required int id, required String titulo, required String corpo}) async => avisos.add('$id|$corpo'),
      // Memória de fins por id (G3) isolada por teste: todos usam o alarme 123.
      lerVistos: () => vistos,
      gravarVistos: (m) => vistos = Map<String, dynamic>.from(m),
    );
  });

  tearDown(() {
    AlarmePlantao.redefinirParaTeste();
    AlarmeNaTela.redefinirParaTeste();
  });

  group('push de alarme', () {
    test('data do FCM é só string (Android e iPhone)', () {
      for (final f in ['push_alarme_android.json', 'push_alarme_ios.json']) {
        for (final v in _dados(f).values) {
          expect(v, isA<String>(), reason: f);
        }
      }
      for (final m in _motivosFim) {
        for (final f in ['push_fim_${m}_android.json', 'push_fim_${m}_ios.json']) {
          for (final v in _dados(f).values) {
            expect(v, isA<String>(), reason: f);
          }
        }
      }
    });

    test('Android: toca com título, corpo e passo do push e abre a tela', () async {
      await tratarPushDoInterfone(_dados('push_alarme_android.json'));
      expect(tocados, ['123|Pânico acionado — Res. Boa Vista|Botão de pânico da guarita|0']);
      final p = AlarmeNaTela.atual.value!;
      expect(p.id, 123);
      expect(p.titulo, 'Pânico acionado — Res. Boa Vista');
      expect(p.corpo, 'Botão de pânico da guarita');
      expect(p.motivo, 'alarme');
      expect(p.criadoEm, DateTime.utc(2026, 12, 11, 6, 2, 11));
      expect(p.textoFim, isNull);
    });

    test('Android: passo "todos" chega como 100', () async {
      await tratarPushDoInterfone(_dados('push_alarme_android_todos.json'));
      expect(tocados.single, endsWith('|100'));
    });

    test('iPhone (app aberto): o data do push abre a tela pelo id', () async {
      await tratarPushDoInterfone(_dados('push_alarme_ios.json'));
      final p = AlarmeNaTela.atual.value!;
      expect(p.id, 123);
      expect(p.motivo, 'alarme');
      expect(p.criadoEm, DateTime.utc(2026, 12, 11, 6, 2, 11));
    });
  });

  group('push de fim', () {
    for (final m in _motivosFim) {
      for (final plat in ['android', 'ios']) {
        test('$m ($plat): o aviso usa o corpo do servidor', () async {
          final d = _dados('push_fim_${m}_$plat.json');
          await tratarPushDoInterfone(d);
          expect(avisos, ['123|${d['corpo']}']);
        });
      }
    }

    test('ciente: quem NÃO confirmou vê "Fulano está cuidando" na tela', () async {
      await tratarPushDoInterfone(_dados('push_alarme_android.json'));
      await tratarPushDoInterfone(_dados('push_fim_ciente_android.json'));
      expect(AlarmeNaTela.atual.value!.textoFim, 'Ana Souza está cuidando');
    });

    test('ciente: o fim traz ciente_por (id de quem confirmou) como texto', () {
      // O app hoje não lê o ciente_por: quem confirmou vê o próprio nome em 3ª pessoa. Corrigido pelo
      // implementador no branch feat/alarme-app ("Você está cuidando"); aqui só o formato do campo.
      expect(_dados('push_fim_ciente_android.json')['ciente_por'], '7');
      expect(_dados('push_fim_ciente_ios.json')['ciente_por'], '7');
      expect(_dados('push_fim_esgotado_android.json')['ciente_por'], '');
    });

    for (final m in ['esgotado', 'resolvido', 'cancelado']) {
      test('$m encerra a tela aberta com o texto do servidor', () async {
        await tratarPushDoInterfone(_dados('push_alarme_android.json'));
        final d = _dados('push_fim_${m}_android.json');
        await tratarPushDoInterfone(d);
        expect(AlarmeNaTela.atual.value!.textoFim, d['corpo']);
      });
    }

    // 'passou' tratado como terminal: corrigido pelo implementador no branch feat/alarme-app.
    test('passou não encerra a tela: o alarme segue tocando no servidor e volta no "todos"', () async {
      await tratarPushDoInterfone(_dados('push_alarme_android.json'));
      await tratarPushDoInterfone(_dados('push_fim_passou_android.json'));
      // O som para (aviso silencioso), mas a tela continua com o Ciente.
      expect(avisos, ['123|Alarme passou para o próximo responsável. Toque para ver.']);
      expect(AlarmeNaTela.atual.value!.textoFim, isNull);
      // No passo "todos" o mesmo alarme volta a tocar e a tela segue confirmável.
      await tratarPushDoInterfone(_dados('push_alarme_android_todos.json'));
      expect(tocados.last, endsWith('|100'));
      expect(AlarmeNaTela.atual.value!.textoFim, isNull);
    });
  });

  group('toque na notificação do servidor (iPhone)', () {
    test('toque no alerta do alarme abre a tela pelo id do data', () {
      FirebaseService.instance.handleNotificationNavigation(RemoteMessage(data: _dados('push_alarme_ios.json')));
      expect(AlarmeNaTela.atual.value!.id, 123);
    });

    for (final m in _motivosFim) {
      test('toque no alerta do fim ($m) abre a tela do alarme ("Toque para ver")', () {
        // O fim do iPhone é um alerta do servidor (gcm.message_id, sem categoria): o AppDelegate o passa ao
        // firebase_messaging, que entrega o toque ao Flutter aqui.
        FirebaseService.instance.handleNotificationNavigation(RemoteMessage(data: _dados('push_fim_${m}_ios.json')));
        expect(AlarmeNaTela.atual.value?.id, 123);
      });
    }
  });

  group('respostas das rotas', () {
    final r = _fixture('respostas_rotas.json');
    ResultadoAlarme res(String k) {
      final e = r[k] as Map<String, dynamic>;
      return AlarmePlantaoApi.resultadoDaResposta(e['status'] as int, jsonEncode(e['body']));
    }

    test('detalhe: todos os campos da API viram o modelo', () {
      final d = AlarmeDetalhe.fromJson(Map<String, dynamic>.from((r['detalhe_200'] as Map)['body'] as Map));
      expect(d.id, 123);
      expect(d.motivo, 'alarme');
      expect(d.titulo, 'Pânico acionado');
      expect(d.corpo, 'Botão de pânico da guarita');
      expect(d.condominio, 'Res. Boa Vista');
      expect(d.criadoEm, DateTime.utc(2026, 12, 11, 6, 2, 11));
      expect(d.estado, 'tocando');
      expect(d.cienteNome, isNull);
      expect(d.encerradoMotivo, isNull);
      expect(d.souAlvoAgora, isTrue);
      expect(d.repeticoes, 2);
      expect(deveFecharAlarme(d.estado), isFalse);
    });

    test('detalhe com ciente: a tela troca por "Fulano está cuidando"', () {
      final d = AlarmeDetalhe.fromJson(Map<String, dynamic>.from((r['detalhe_ciente_200'] as Map)['body'] as Map));
      expect(deveFecharAlarme(d.estado), isTrue);
      expect(d.souAlvoAgora, isFalse);
      expect(textoDoEstado(d), 'Ana Souza está cuidando');
    });

    test('lista de abertos é uma lista de detalhes', () {
      final l = (r['abertos_200'] as Map)['body'] as List;
      expect(AlarmeDetalhe.fromJson(Map<String, dynamic>.from(l.single as Map)).id, 123);
    });

    test('meu-plantao: booleanos', () {
      final b = (r['meu_plantao_200'] as Map)['body'] as Map;
      expect(b['responsavel'], isTrue);
      expect(b['alarmes'], isTrue);
    });

    test('Ciente e Não posso', () {
      expect(res('ciente_200').tipo, TipoResultadoAlarme.ok);
      final ja = res('ciente_409_ja_ciente');
      expect(ja.tipo, TipoResultadoAlarme.jaCiente);
      expect(ja.cienteNome, 'Ana Souza');
      expect(textoDoResultado(ja), 'Ana Souza já está cuidando');
      final semNome = res('ciente_409_ja_ciente_sem_nome');
      expect(semNome.tipo, TipoResultadoAlarme.jaCiente);
      expect(semNome.cienteNome, isNull);
      expect(res('ciente_410').tipo, TipoResultadoAlarme.encerrado);
      expect(res('ciente_403').tipo, TipoResultadoAlarme.proibido);
      expect(res('ciente_404').tipo, TipoResultadoAlarme.naoExiste);
      expect(res('nao_posso_200').tipo, TipoResultadoAlarme.ok);
      expect(res('nao_posso_409').tipo, TipoResultadoAlarme.naoEAVez);
      expect(res('nao_posso_410').tipo, TipoResultadoAlarme.encerrado);
    });

    test('Testar alarme', () {
      final ok = res('teste_200');
      expect(ok.tipo, TipoResultadoAlarme.ok);
      expect(ok.id, 124);
      expect(res('teste_403').tipo, TipoResultadoAlarme.proibido);
      expect(res('teste_429').tipo, TipoResultadoAlarme.teto);
    });
  });
}
