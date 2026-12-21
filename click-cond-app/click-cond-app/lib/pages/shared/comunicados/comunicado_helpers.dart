// Regras puras do comunicado por bloco/unidade (recorte, anexos, ciência e
// leitura) e as chamadas das rotas novas. Campo ausente na resposta (API
// antiga) = comportamento de sempre: sem selo, sem recorte, sem botão.

import 'dart:convert';

import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/api_config.dart';

enum AlvoComunicado { todos, blocos, unidades }

const kMaxAnexosComunicado = 5;
const kMaxBytesAnexoComunicado = 10 * 1024 * 1024;

/// O corpo da API comporta ~26 MB em base64: a soma dos novos por envio fica em 25 MB.
const kMaxBytesEnvioComunicado = 25 * 1024 * 1024;

const kMsgMaxAnexos = 'Anexe no máximo $kMaxAnexosComunicado arquivos.';
const kMsgTipoAnexo = 'Anexo deve ser PDF ou imagem.';
const kMsgTamanhoAnexo = 'Anexo acima de 10 MB.';
const kMsgSomaAnexos = 'Os anexos juntos passam de 25 MB.';

/// Extensões oferecidas no seletor de arquivos.
const kExtensoesAnexoComunicado = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];

const _mimePorExtensao = {
  'pdf': 'application/pdf',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'png': 'image/png',
  'webp': 'image/webp',
};

/// Selo "Não lido": só quando a API diz `lido == false` (ausente = sem selo).
bool mostraSeloNaoLido(dynamic item) => item is Map && item['lido'] == false;

/// Texto do recorte ("Todo o condomínio", "Bloco A", "3 unidades") vindo da API.
String textoRecorte(dynamic item) {
  if (item is! Map) return '';
  final v = item['destinos_resumo'];
  return v is String ? v.trim() : '';
}

/// URLs da coluna `anexos` (separadas por ';'). Ausente/vazia = nenhuma.
List<String> anexosDaString(dynamic anexos) {
  if (anexos is! String) return const [];
  return anexos.split(';').map((p) => p.trim()).where((p) => p.isNotEmpty).toList();
}

/// Nome legível do anexo: último trecho do caminho, sem a assinatura.
String nomeDoAnexo(String url, int indice) {
  final caminho = url.split('?').first.split('#').first;
  final ultimo = caminho.split('/').last;
  var nome = ultimo;
  try {
    nome = Uri.decodeComponent(ultimo);
  } catch (_) {
    // mantém cru
  }
  return nome.trim().isEmpty ? 'Anexo ${indice + 1}' : nome.trim();
}

bool _verdadeiro(dynamic v) => v == true || v == 1 || v == '1';

/// O comunicado pede "Li e estou ciente".
bool exigeCiencia(dynamic item) => item is Map && _verdadeiro(item['exige_ciencia']);

/// Botão "Li e estou ciente": só com `exige_ciencia` e `ciente == false`.
bool mostraBotaoCiencia(dynamic item) => exigeCiencia(item) && (item as Map)['ciente'] == false;

int _int(dynamic v) => v is int ? v : int.tryParse('${v ?? ''}') ?? 0;

/// "Lido por X de Y unidades" (+ " · N ciente(s)" quando pede ciência). Sem leitura = vazio.
String textoLeitura(dynamic leitura, {bool comCiencia = false}) {
  if (leitura is! Map) return '';
  final total = _int(leitura['unidades_total']);
  final leram = _int(leitura['unidades_leram']);
  final cientes = _int(leitura['unidades_cientes']);
  final base = 'Lido por $leram de $total ${total == 1 ? 'unidade' : 'unidades'}';
  if (!comCiencia) return base;
  return '$base · $cientes ${cientes == 1 ? 'ciente' : 'cientes'}';
}

/// Alvo vindo da API; ausente ou desconhecido = todos.
AlvoComunicado alvoDaApi(dynamic alvo) {
  if (alvo == 'blocos') return AlvoComunicado.blocos;
  if (alvo == 'unidades') return AlvoComunicado.unidades;
  return AlvoComunicado.todos;
}

/// Corpo de `comunicado` no insert/update. Só os destinatários do alvo
/// escolhido. Na edição, recorte e anexos só vão quando mexidos (a API não
/// mexe no que não veio).
Map<String, dynamic> montarPayloadComunicado({
  int? id,
  required String titulo,
  required String descricao,
  required AlvoComunicado alvo,
  required List<String> blocos,
  required List<int> unidades,
  required bool exigeCiencia,
  required List<String> docs,
  bool incluirRecorte = true,
  bool incluirAnexos = true,
}) {
  final p = <String, dynamic>{
    'id': id ?? -1,
    'titulo': titulo.trim(),
    'descricao': descricao,
  };
  if (incluirRecorte) {
    p['alvo'] = alvo.name;
    if (alvo == AlvoComunicado.blocos) p['blocos'] = [...blocos];
    if (alvo == AlvoComunicado.unidades) p['unidades'] = [...unidades];
  }
  p['exige_ciencia'] = exigeCiencia ? 1 : 0;
  if (incluirAnexos) p['docs'] = [...docs];
  return p;
}

/// Mesmas mensagens da API, antes de enviar.
String? conferirDestinatarios(AlvoComunicado alvo, List<String> blocos, List<int> unidades) {
  if (alvo == AlvoComunicado.blocos && blocos.isEmpty) return 'Escolha pelo menos um bloco.';
  if (alvo == AlvoComunicado.unidades && unidades.isEmpty) return 'Escolha pelo menos uma unidade.';
  return null;
}

/// Blocos para escolher: só os com nome (nada de "(sem bloco)").
List<String> blocosOferecidos(dynamic blocos) {
  if (blocos is! List) return const [];
  return blocos.whereType<String>().map((b) => b.trim()).where((b) => b.isNotEmpty).toList();
}

/// Tipo do anexo pela extensão; null = recusado.
String? mimeDoAnexo(String nome) {
  final partes = nome.toLowerCase().split('.');
  if (partes.length < 2) return null;
  return _mimePorExtensao[partes.last];
}

/// Confere os arquivos escolhidos antes de ler/enviar. `jaNaLista` = anexos
/// já no formulário (gravados + novos); `bytesNovos` = soma dos novos já
/// escolhidos (os gravados não sobem de novo). Primeiro problema ou null.
String? conferirAnexosEscolhidos(List<({String nome, int bytes})> arquivos, int jaNaLista, int bytesNovos) {
  if (jaNaLista + arquivos.length > kMaxAnexosComunicado) return kMsgMaxAnexos;
  var soma = bytesNovos;
  for (final a in arquivos) {
    if (mimeDoAnexo(a.nome) == null) return kMsgTipoAnexo;
    if (a.bytes > kMaxBytesAnexoComunicado) return kMsgTamanhoAnexo;
    soma += a.bytes;
  }
  if (soma > kMaxBytesEnvioComunicado) return kMsgSomaAnexos;
  return null;
}

/// Confere um anexo já lido (web, quando o seletor não deu o tamanho antes de
/// carregar): [bytes] do arquivo e [somaAntes] dos novos já lidos. Mesmas mensagens.
String? erroTamanhoLido(int bytes, int somaAntes) {
  if (bytes > kMaxBytesAnexoComunicado) return kMsgTamanhoAnexo;
  if (somaAntes + bytes > kMaxBytesEnvioComunicado) return kMsgSomaAnexos;
  return null;
}

/// Sem número (resposta 2xx sem o JSON esperado) = só "Lembrete enviado.".
String mensagemLembrete(int? enviados) =>
    enviados == null ? 'Lembrete enviado.' : 'Lembrete enviado para $enviados pessoa(s).';

class UnidadeDestino {
  final int idApto;
  final String rotulo;
  final String? bloco;
  const UnidadeDestino({required this.idApto, required this.rotulo, this.bloco});
}

/// Unidades que a busca mostra (pelo rótulo, sem caixa). Busca vazia = todas.
List<UnidadeDestino> unidadesVisiveis(List<UnidadeDestino> unidades, String busca) {
  final termo = busca.trim().toLowerCase();
  if (termo.isEmpty) return unidades;
  return unidades.where((u) => u.rotulo.toLowerCase().contains(termo)).toList();
}

/// Um "Marcar bloco X" por bloco das unidades, na ordem em que aparecem. Bloco
/// comparado sem caixa e sem espaço sobrando (mesma regra da API); o nome
/// exibido é o primeiro cadastrado. Unidade sem bloco não entra.
List<({String bloco, List<int> ids})> blocosDasUnidades(List<UnidadeDestino> unidades) {
  final nomes = <String, String>{};
  final ids = <String, List<int>>{};
  for (final u in unidades) {
    final nome = (u.bloco ?? '').trim().replaceAll(RegExp(r'\s+'), ' ');
    if (nome.isEmpty) continue;
    final chave = nome.toLowerCase();
    nomes.putIfAbsent(chave, () => nome);
    ids.putIfAbsent(chave, () => []).add(u.idApto);
  }
  return [for (final k in nomes.keys) (bloco: nomes[k]!, ids: ids[k]!)];
}

/// Rótulo do "marcar todas": com busca ativa, diz que marca só as visíveis.
String rotuloMarcarTodas(int visiveis, {required bool comBusca}) {
  if (!comBusca) return 'Marcar todas';
  return visiveis == 1 ? 'Marcar a 1 visível' : 'Marcar as $visiveis visíveis';
}

// ---------------------------------------------------------------- rotas

const _kFalhaConexao = 'Falha de comunicação com o servidor. Verifique sua conexão.';

String? _erroDe(int status, String body) => ResultadoApi.daResposta(status, body).mensagem;

/// "Li e estou ciente" do morador.
Future<ResultadoApi> apiCienciaComunicado(int id) async {
  try {
    final res = await ApiClient.post(ApiConfig.buildUri('/comunicados/ciencia'),
        body: jsonEncode({'id': id}), encoding: utf8);
    return ResultadoApi.daResposta(res.statusCode, res.body);
  } catch (_) {
    return const ResultadoApi.falha(_kFalhaConexao);
  }
}

/// Painel de leitura: {unidades_total, unidades_leram, unidades_cientes, leram, faltam}.
Future<({Map<String, dynamic>? dados, String? erro})> apiLeiturasComunicado(int id) async {
  try {
    final res = await ApiClient.get(ApiConfig.buildUri('/comunicados/leituras', {'id': '$id'}));
    if (res.statusCode == 200) {
      final parsed = jsonDecode(utf8.decode(res.bodyBytes));
      if (parsed is Map<String, dynamic>) return (dados: parsed, erro: null);
      return (dados: null, erro: null);
    }
    return (dados: null, erro: _erroDe(res.statusCode, res.body));
  } catch (_) {
    return (dados: null, erro: _kFalhaConexao);
  }
}

/// Push "Você ainda não leu" a quem falta. 409/400 trazem a mensagem da API.
/// `ok` com `enviados` nulo: a API respondeu 2xx sem o JSON esperado (enviado, sem número).
Future<({bool ok, int? enviados, String? erro})> apiLembreteComunicado(int id) async {
  try {
    final res = await ApiClient.post(ApiConfig.buildUri('/comunicados/lembrete'),
        body: jsonEncode({'id': id}), encoding: utf8);
    if (res.statusCode >= 200 && res.statusCode < 300) {
      int? enviados;
      try {
        final parsed = jsonDecode(utf8.decode(res.bodyBytes));
        if (parsed is Map && parsed['enviados'] != null) enviados = _int(parsed['enviados']);
      } catch (_) {
        // corpo vazio ou fora do JSON: o lembrete saiu mesmo assim
      }
      return (ok: true, enviados: enviados, erro: null);
    }
    return (ok: false, enviados: null, erro: _erroDe(res.statusCode, res.body));
  } catch (_) {
    return (ok: false, enviados: null, erro: _kFalhaConexao);
  }
}

/// Blocos e unidades do condomínio para o seletor de destinatários.
Future<({List<String> blocos, List<UnidadeDestino> unidades, String? erro})> apiDestinosComunicado() async {
  try {
    final res = await ApiClient.get(ApiConfig.buildUri(
        '/comunicados/destinos', {'id_condominio': Singleton.instance.id_condominio.toString()}));
    if (res.statusCode == 200) {
      final parsed = jsonDecode(utf8.decode(res.bodyBytes));
      if (parsed is! Map) return (blocos: const <String>[], unidades: const <UnidadeDestino>[], erro: null);
      final unidades = <UnidadeDestino>[];
      for (final u in (parsed['unidades'] is List ? parsed['unidades'] as List : const [])) {
        if (u is! Map) continue;
        final id = _int(u['id_apto']);
        if (id <= 0) continue;
        final bloco = u['bloco'] is String && (u['bloco'] as String).trim().isNotEmpty ? (u['bloco'] as String).trim() : null;
        unidades.add(UnidadeDestino(idApto: id, rotulo: '${u['rotulo'] ?? ''}'.trim(), bloco: bloco));
      }
      return (blocos: blocosOferecidos(parsed['blocos']), unidades: unidades, erro: null);
    }
    return (
      blocos: const <String>[],
      unidades: const <UnidadeDestino>[],
      erro: _erroDe(res.statusCode, res.body) ?? 'Não foi possível carregar os blocos e unidades.',
    );
  } catch (_) {
    return (blocos: const <String>[], unidades: const <UnidadeDestino>[], erro: _kFalhaConexao);
  }
}
