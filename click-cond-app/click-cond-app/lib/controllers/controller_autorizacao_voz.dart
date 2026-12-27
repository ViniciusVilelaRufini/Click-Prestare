import 'dart:convert';

import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/api_config.dart';

const String textoLimiteAvisoVisita = 'Limite diário de avisos por voz atingido. Preencha à mão.';
const String textoErroAvisoVisita = 'Não deu para ler o aviso agora. Preencha à mão.';

/// O que a API entendeu do aviso do morador. É só um rascunho: nada foi
/// autorizado, quem autoriza é o formulário quando o morador confirma.
class RascunhoAutorizacao {
  const RascunhoAutorizacao({
    this.nome,
    this.parentesco,
    this.prestador = false,
    this.inicio,
    this.termino,
    this.idApartamento,
    this.apto,
    this.bloco,
    this.avisos = const [],
  });

  final String? nome, parentesco, inicio, termino, apto, bloco; // datas em dd/MM/yyyy HH:mm
  final bool prestador;

  /// Unidade do próprio morador que ele citou; null = a que está aberta no app.
  final int? idApartamento;
  final List<String> avisos;

  factory RascunhoAutorizacao.fromJson(Map<String, dynamic> j) {
    String? texto(dynamic v) => v is String && v.trim().isNotEmpty ? v.trim() : null;
    final u = j['unidade'] is Map ? j['unidade'] as Map : const {};
    final id = u['id_apartamento'];
    return RascunhoAutorizacao(
      nome: texto(j['nome']),
      parentesco: texto(j['parentesco']),
      prestador: j['tipo'] == 'prestador',
      inicio: texto(j['inicio']),
      termino: texto(j['termino']),
      idApartamento: id is int && id > 0 ? id : null,
      apto: texto(u['apto']),
      bloco: texto(u['bloco']),
      avisos: [
        if (j['avisos'] is List)
          for (final a in j['avisos'] as List)
            if (texto(a) != null) texto(a)!,
      ],
    );
  }
}

/// `POST condominios/:id/autorizacao-por-voz/interpretar`. `rascunho` null com
/// `erro` null: a API não achou uma visita na frase ([aviso] diz por quê, se souber).
Future<({RascunhoAutorizacao? rascunho, String? aviso, String? erro})> apiInterpretarAvisoVisita(String texto) async {
  final url = ApiConfig.buildUri('/condominios/${Singleton.instance.id_condominio}/autorizacao-por-voz/interpretar');
  try {
    final res = await ApiClient.post(url, body: jsonEncode({'texto': texto}));
    if (res.statusCode == 429) return (rascunho: null, aviso: null, erro: textoLimiteAvisoVisita);
    if (res.statusCode < 200 || res.statusCode >= 300) return (rascunho: null, aviso: null, erro: textoErroAvisoVisita);
    final corpo = jsonDecode(utf8.decode(res.bodyBytes));
    if (corpo is! Map<String, dynamic>) return (rascunho: null, aviso: null, erro: textoErroAvisoVisita);
    final r = RascunhoAutorizacao.fromJson(corpo);
    if (corpo['entendeu'] == true) return (rascunho: r, aviso: null, erro: null);
    return (rascunho: null, aviso: r.avisos.firstOrNull, erro: null);
  } catch (_) {
    return (rascunho: null, aviso: null, erro: textoErroAvisoVisita);
  }
}
