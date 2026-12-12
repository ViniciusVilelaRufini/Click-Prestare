/// Término ("Válido até") do prestador cadastrado pelo morador. A API
/// (prestadores.service.ts terminoDoPrestador) recebe `data_hora_termino`,
/// exige data futura e limita a 365 dias; sem término, o morador ganha 1 ano.
enum OpcaoTermino { hoje, semana, mes, ano }

const Map<OpcaoTermino, String> rotulosOpcaoTermino = {
  OpcaoTermino.hoje: 'Hoje',
  OpcaoTermino.semana: '1 semana',
  OpcaoTermino.mes: '1 mês',
  OpcaoTermino.ano: '1 ano',
};

DateTime fimDoDia(DateTime d) => DateTime(d.year, d.month, d.day, 23, 59, 59);

DateTime terminoRapido(OpcaoTermino opcao, DateTime agora) {
  switch (opcao) {
    case OpcaoTermino.hoje:
      return fimDoDia(agora);
    case OpcaoTermino.semana:
      return fimDoDia(DateTime(agora.year, agora.month, agora.day + 7));
    case OpcaoTermino.mes:
      return fimDoDia(DateTime(agora.year, agora.month + 1, agora.day));
    case OpcaoTermino.ano:
      // 364 dias + fim do dia: fica abaixo do teto de 365 dias da API.
      return fimDoDia(DateTime(agora.year, agora.month, agora.day + 364));
  }
}

DateTime terminoPadraoPrestador(DateTime agora) => terminoRapido(OpcaoTermino.ano, agora);

DateTime limitarTermino(DateTime termino, DateTime agora) {
  final teto = terminoRapido(OpcaoTermino.ano, agora);
  return termino.isAfter(teto) ? teto : termino;
}

String _dois(int n) => n.toString().padLeft(2, '0');

String formatarTermino(DateTime d) => '${_dois(d.day)}/${_dois(d.month)}/${d.year}';

DateTime? lerTermino(dynamic valor) {
  final s = valor?.toString().trim() ?? '';
  if (s.isEmpty || s == 'null') return null;
  return DateTime.tryParse(s)?.toLocal();
}

String terminoParaApi(DateTime termino) => termino.toUtc().toIso8601String();

/// Texto do card/lista: "Válido até dd/MM/yyyy" ou "Venceu em dd/MM/yyyy".
String? textoTerminoPrestador(dynamic valor, {DateTime? agora}) {
  final t = lerTermino(valor);
  if (t == null) return null;
  final ref = agora ?? DateTime.now();
  return t.isAfter(ref) ? 'Válido até ${formatarTermino(t)}' : 'Venceu em ${formatarTermino(t)}';
}
