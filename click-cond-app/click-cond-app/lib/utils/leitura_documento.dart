/// Leitura do documento (RG, CNH, CIN) pela IA no cadastro de dependente: a
/// regra "preencher só o vazio", igual à do console.
///
/// O que o morador já digitou nunca é sobrescrito; valor lido diferente vira só
/// um aviso de divergência. O campo de documento do app aceita RG, CPF ou
/// Certidão (só letras e dígitos): vai o CPF, ou o RG quando não há CPF.
library;

/// Textos abaixo de cada campo (os mesmos do console).
const String textoLidoDocumento = 'lido do documento — confira';
const String textoLidoDocumentoBaixa = 'lido do documento — confira com atenção';
const String textoDivergeDocumento = 'o documento diz outro valor — confira';

/// Ordem fixa dos campos do formulário.
const List<String> camposDocumento = ['nome', 'documento', 'nascimento'];

const Map<String, String> _rotuloResumo = {
  'nome': 'nome',
  'documento': 'documento',
  'nascimento': 'data de nascimento',
};

/// Espelho de `{ leitura, confianca }` de `POST condominios/:id/documento/ler`.
class LeituraDocumento {
  const LeituraDocumento({
    this.tipo,
    this.nome,
    this.cpf,
    this.nascimento,
    this.rg,
    this.orgaoEmissor,
    this.confianca = const {},
  });

  final String? tipo, nome, cpf, nascimento, rg, orgaoEmissor; // nascimento AAAA-MM-DD
  final Map<String, String> confianca;

  factory LeituraDocumento.fromJson(Map<String, dynamic> j) {
    final l = j['leitura'] is Map ? j['leitura'] as Map : const {};
    final c = j['confianca'] is Map ? j['confianca'] as Map : const {};
    String? texto(dynamic v) => v is String && v.trim().isNotEmpty ? v.trim() : null;
    return LeituraDocumento(
      tipo: texto(l['tipo']),
      nome: texto(l['nome']),
      cpf: texto(l['cpf']),
      nascimento: texto(l['nascimento']),
      rg: texto(l['rg']),
      orgaoEmissor: texto(l['orgao_emissor']),
      confianca: {
        for (final e in c.entries)
          if (e.key is String && e.value is String) e.key as String: e.value as String,
      },
    );
  }

  /// Nada que o cadastro use (nome, documento ou data de nascimento).
  bool get vazia => camposDocumento.every((c) => _valorLido(c, this) == null);
}

class PreenchimentoDocumento {
  const PreenchimentoDocumento({
    this.nome,
    this.documento,
    this.nascimento,
    this.preenchidos = const {},
    this.divergentes = const {},
    this.baixaConfianca = const {},
  });

  /// Só os campos que estavam vazios. nascimento em dd/MM/yyyy.
  final String? nome, documento, nascimento;

  /// 'nome' | 'documento' | 'nascimento'. baixaConfianca: dos preenchidos, os lidos com dúvida.
  final Set<String> preenchidos, divergentes, baixaConfianca;
}

final RegExp _letraOuDigito = RegExp(r'[\p{L}\p{N}]', unicode: true);

/// Vazio é o que não tem letra nem dígito.
bool _vazio(String? v) => !_letraOuDigito.hasMatch(v ?? '');

String _alfanumerico(String v) => v.replaceAll(RegExp(r'[^a-zA-Z0-9]'), '');

String? _cpf(LeituraDocumento l) {
  final d = (l.cpf ?? '').replaceAll(RegExp(r'\D'), '');
  return d.length == 11 ? d : null;
}

String? _rg(LeituraDocumento l) {
  final a = _alfanumerico(l.rg ?? '');
  return a.isEmpty ? null : a;
}

String? _nascimentoBr(String? iso) {
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch((iso ?? '').trim());
  return m == null ? null : '${m[3]}/${m[2]}/${m[1]}';
}

/// Valor lido já no formato do campo do app; null quando não há o que usar.
String? _valorLido(String campo, LeituraDocumento l) {
  switch (campo) {
    case 'nome':
      return _vazio(l.nome) ? null : l.nome!.replaceAll(RegExp(r'\s+'), ' ').trim();
    case 'documento':
      return _cpf(l) ?? _rg(l);
    case 'nascimento':
      return _nascimentoBr(l.nascimento);
  }
  return null;
}

/// Chave da confiança que vale para o campo (o documento herda a do CPF ou a do RG).
String _chaveConfianca(String campo, LeituraDocumento l) {
  if (campo == 'documento') return _cpf(l) != null ? 'cpf' : 'rg';
  return campo;
}

const Map<String, String> _semAcento = {
  'á': 'a', 'à': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a',
  'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
  'í': 'i', 'ì': 'i', 'î': 'i', 'ï': 'i',
  'ó': 'o', 'ò': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o',
  'ú': 'u', 'ù': 'u', 'û': 'u', 'ü': 'u',
  'ç': 'c', 'ñ': 'n',
};

String _nomeComparavel(String v) => v
    .toLowerCase()
    .split('')
    .map((ch) => _semAcento[ch] ?? ch)
    .join()
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

bool _iguais(String campo, String atual, String lido, LeituraDocumento l) {
  switch (campo) {
    case 'documento':
      // O documento digitado pode ser o CPF ou o RG da mesma pessoa.
      final a = _alfanumerico(atual).toUpperCase();
      return a == lido.toUpperCase() || a == (_cpf(l) ?? '') || a == (_rg(l) ?? '').toUpperCase();
    case 'nascimento':
      return atual.trim() == lido;
    default:
      return _nomeComparavel(atual) == _nomeComparavel(lido);
  }
}

PreenchimentoDocumento aplicarLeituraDocumento({
  required String nomeAtual,
  required String documentoAtual,
  required String nascimentoAtual,
  required LeituraDocumento leitura,
}) {
  final atuais = {'nome': nomeAtual, 'documento': documentoAtual, 'nascimento': nascimentoAtual};
  final valores = <String, String>{};
  final preenchidos = <String>{}, divergentes = <String>{}, baixa = <String>{};
  for (final campo in camposDocumento) {
    final lido = _valorLido(campo, leitura);
    if (lido == null) continue;
    final atual = atuais[campo]!;
    if (_vazio(atual)) {
      valores[campo] = lido;
      preenchidos.add(campo);
      if (leitura.confianca[_chaveConfianca(campo, leitura)] == 'baixa') baixa.add(campo);
    } else if (!_iguais(campo, atual, lido, leitura)) {
      divergentes.add(campo);
    }
  }
  return PreenchimentoDocumento(
    nome: valores['nome'],
    documento: valores['documento'],
    nascimento: valores['nascimento'],
    preenchidos: preenchidos,
    divergentes: divergentes,
    baixaConfianca: baixa,
  );
}

String resumoLeituraDocumento(PreenchimentoDocumento p) {
  final campos = camposDocumento.where(p.preenchidos.contains).toList();
  if (campos.isEmpty) return 'Nada a preencher: os campos já estavam preenchidos.';
  return 'Preenchido do documento: ${campos.map((c) => _rotuloResumo[c]).join(', ')} — confira.';
}
