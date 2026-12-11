import 'dart:convert';

import 'package:click/utils/api_client.dart';
import 'package:click/utils/api_config.dart';
import 'package:click/utils/log.dart';

/// Versão do alarme de plantão que este app registra (`alarme_versao` no
/// POST /users/update-fcm-token). 0 (app antigo) = o servidor manda só o aviso
/// comum; 1 = este app toca o alarme insistente e mostra a tela com Ciente.
const int kAlarmeVersaoApp = 1;

/// Alarme como a API devolve em GET /plantao/alarmes/:id.
class AlarmeDetalhe {
  final int id;

  /// `alarme` (Guarita), `voz_fora`, `emergencia` ou `teste`.
  final String motivo;
  final String titulo;
  final String corpo;
  final String condominio;
  final DateTime? criadoEm;

  /// `tocando`, `ciente` ou `encerrado`.
  final String estado;
  final String? cienteNome;
  final String? encerradoMotivo;
  final bool souAlvoAgora;
  final int repeticoes;

  const AlarmeDetalhe({
    required this.id,
    required this.motivo,
    required this.titulo,
    this.corpo = '',
    this.condominio = '',
    this.criadoEm,
    required this.estado,
    this.cienteNome,
    this.encerradoMotivo,
    this.souAlvoAgora = false,
    this.repeticoes = 0,
  });

  factory AlarmeDetalhe.fromJson(Map<String, dynamic> j) => AlarmeDetalhe(
        id: _int(j['id']) ?? 0,
        motivo: '${j['motivo'] ?? 'alarme'}',
        titulo: '${j['titulo'] ?? ''}',
        corpo: '${j['corpo'] ?? ''}',
        condominio: '${j['condominio'] ?? ''}',
        criadoEm: DateTime.tryParse('${j['criado_em'] ?? ''}'),
        estado: '${j['estado'] ?? ''}',
        cienteNome: _texto(j['ciente_nome']),
        encerradoMotivo: _texto(j['encerrado_motivo']),
        souAlvoAgora: j['sou_alvo_agora'] == true || '${j['sou_alvo_agora']}' == '1',
        repeticoes: _int(j['repeticoes']) ?? 0,
      );
}

/// A tela do alarme sai quando a API diz que ele já não toca (alguém deu
/// Ciente, o console viu, esgotou ou a causa sumiu).
bool deveFecharAlarme(String estado) => estado != 'tocando';

enum TipoResultadoAlarme { ok, jaCiente, naoEAVez, encerrado, semSessao, proibido, naoExiste, teto, falha }

class ResultadoAlarme {
  final TipoResultadoAlarme tipo;

  /// Quem já assumiu (409 `ja_ciente`).
  final String? cienteNome;

  /// Id do alarme de teste criado.
  final int? id;

  const ResultadoAlarme(this.tipo, {this.cienteNome, this.id});
}

/// O que a tela mostra depois de Ciente / Não posso.
String textoDoResultado(ResultadoAlarme r) => switch (r.tipo) {
      TipoResultadoAlarme.ok => 'Ciente registrado. Os outros responsáveis foram avisados.',
      TipoResultadoAlarme.jaCiente => '${r.cienteNome ?? 'Outro responsável'} já está cuidando',
      TipoResultadoAlarme.encerrado || TipoResultadoAlarme.naoExiste => 'Alarme encerrado',
      TipoResultadoAlarme.semSessao => 'Entre no app para confirmar',
      TipoResultadoAlarme.proibido => 'Este alarme não está mais com você',
      TipoResultadoAlarme.naoEAVez => 'O alarme já passou para outro responsável',
      TipoResultadoAlarme.teto => 'Muitos testes seguidos. Tente de novo mais tarde.',
      TipoResultadoAlarme.falha => 'Sem resposta do servidor. Tente de novo.',
    };

/// Quem é o usuário no plantão (GET /plantao/meu-plantao).
class MeuPlantao {
  final bool responsavel;
  final bool alarmes;
  const MeuPlantao({required this.responsavel, required this.alarmes});
}

/// Rotas do alarme de plantão (`PlantaoAppController` na API).
///
/// Todas com `skip401Handling`: a tela do alarme fica por cima do app e um
/// 401 aqui vira "Entre no app para confirmar", sem apagar a sessão por
/// baixo dela (a cascata segue no servidor de qualquer jeito).
class AlarmePlantaoApi {
  AlarmePlantaoApi._();

  static Future<AlarmeDetalhe?> detalhe(int id) async {
    try {
      final r = await ApiClient.get(ApiConfig.buildUri('/plantao/alarmes/$id'), skip401Handling: true);
      final j = _decodificar(r.body);
      if (r.statusCode < 200 || r.statusCode >= 300 || j is! Map) return null;
      return AlarmeDetalhe.fromJson(Map<String, dynamic>.from(j));
    } catch (e) {
      logDebug('[Plantão] detalhe: ${e.runtimeType}');
      return null;
    }
  }

  static Future<ResultadoAlarme> ciente(int id) => _acao('/plantao/alarmes/$id/ciente');

  static Future<ResultadoAlarme> naoPosso(int id) => _acao('/plantao/alarmes/$id/nao-posso');

  /// "Testar alarme": a API cria um alarme `teste` só para este usuário.
  static Future<ResultadoAlarme> teste() => _acao('/plantao/alarmes/teste');

  static Future<MeuPlantao?> meuPlantao() async {
    try {
      final r = await ApiClient.get(ApiConfig.buildUri('/plantao/meu-plantao'), skip401Handling: true);
      final j = _decodificar(r.body);
      if (r.statusCode < 200 || r.statusCode >= 300 || j is! Map) return null;
      return MeuPlantao(responsavel: j['responsavel'] == true, alarmes: j['alarmes'] == true);
    } catch (e) {
      logDebug('[Plantão] meu-plantao: ${e.runtimeType}');
      return null;
    }
  }

  static Future<ResultadoAlarme> _acao(String caminho) async {
    try {
      final r = await ApiClient.post(ApiConfig.buildUri(caminho), skip401Handling: true)
          .timeout(const Duration(seconds: 15));
      return resultadoDaResposta(r.statusCode, r.body);
    } catch (e) {
      logDebug('[Plantão] $caminho: ${e.runtimeType}');
      return const ResultadoAlarme(TipoResultadoAlarme.falha);
    }
  }

  /// Mapa das respostas da spec (5.4): 200 ok; 409 `ja_ciente` (+ nome) ou
  /// `nao_e_a_vez`; 410 encerrado; 401; 403; 404; 429 teto.
  static ResultadoAlarme resultadoDaResposta(int status, String body) {
    final j = _decodificar(body);
    Map? corpo = j is Map ? j : null;
    // O Nest põe o objeto da exceção em `message`.
    if (corpo != null && corpo['message'] is Map) corpo = corpo['message'] as Map;
    if (status >= 200 && status < 300) {
      return ResultadoAlarme(TipoResultadoAlarme.ok, id: _int(corpo?['id']));
    }
    switch (status) {
      case 409:
        return corpo?['motivo'] == 'ja_ciente'
            ? ResultadoAlarme(TipoResultadoAlarme.jaCiente, cienteNome: _texto(corpo?['ciente_nome']))
            : const ResultadoAlarme(TipoResultadoAlarme.naoEAVez);
      case 410:
        return const ResultadoAlarme(TipoResultadoAlarme.encerrado);
      case 401:
        return const ResultadoAlarme(TipoResultadoAlarme.semSessao);
      case 403:
        return const ResultadoAlarme(TipoResultadoAlarme.proibido);
      case 404:
        return const ResultadoAlarme(TipoResultadoAlarme.naoExiste);
      case 429:
        return const ResultadoAlarme(TipoResultadoAlarme.teto);
      default:
        return const ResultadoAlarme(TipoResultadoAlarme.falha);
    }
  }
}

Object? _decodificar(String body) {
  try {
    return jsonDecode(body);
  } catch (_) {
    return null;
  }
}

int? _int(Object? v) => v is int ? v : int.tryParse('${v ?? ''}');

String? _texto(Object? v) {
  if (v == null) return null;
  final t = '$v'.trim();
  return t.isEmpty ? null : t;
}
