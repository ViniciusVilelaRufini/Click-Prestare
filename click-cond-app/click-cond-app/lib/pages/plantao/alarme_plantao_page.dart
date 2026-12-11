import 'dart:async';

import 'package:click/pages/shared/interfone/tela_chamada.dart';
import 'package:click/services/plantao/alarme_android.dart';
import 'package:click/services/plantao/alarme_nativo.dart';
import 'package:click/services/plantao/alarme_plantao_api.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/log.dart';
import 'package:flutter/material.dart';

/// Prestare Dark (bg-100 e tinta), como a tela de ligação do interfone.
const Color _fundo = Color(0xFF0B0B0B);
const Color _tinta = Color(0xFFFFFFFF);
const Color _tintaSuave = Color(0xFFB8B8B8);
const Color _vermelho = Color(0xFFFF6B6B);

/// Alarme que a tela mostra: o id e o que veio no push enquanto o detalhe
/// não chega da API.
class PedidoAlarme {
  final int id;
  final String titulo;
  final String corpo;
  final String motivo;
  final DateTime? criadoEm;

  /// Passo do push (100 = "todos"). Null: aberto pelo toque, sem push.
  final int? passo;

  /// Veio de um push `plantao_alarme` (o alarme está tocando agora).
  final bool doPush;

  /// Aberto pelo Ciente da notificação: a tela confirma sozinha ao abrir.
  final bool cienteAoAbrir;

  /// Chegou um fim definitivo: o texto que substitui os botões.
  final String? textoFim;

  /// Chegou o `passou`: não é mais a minha vez (sem "Não posso"), mas o
  /// Ciente continua valendo e o alarme pode voltar no "todos".
  final bool passou;

  /// Geração na tela: muda quando o mesmo alarme volta a tocar (State novo).
  final int geracao;

  const PedidoAlarme({
    required this.id,
    this.titulo = '',
    this.corpo = '',
    this.motivo = 'alarme',
    this.criadoEm,
    this.passo,
    this.doPush = false,
    this.cienteAoAbrir = false,
    this.textoFim,
    this.passou = false,
    this.geracao = 0,
  });

  /// O alarme ainda toca para mim (a tela pode ficar sobre o bloqueio).
  bool get tocando => textoFim == null && !passou;

  PedidoAlarme copiar({bool? cienteAoAbrir, String? textoFim, bool? passou, int? geracao}) => PedidoAlarme(
        id: id,
        titulo: titulo,
        corpo: corpo,
        motivo: motivo,
        criadoEm: criadoEm,
        passo: passo,
        doPush: doPush,
        cienteAoAbrir: cienteAoAbrir ?? this.cienteAoAbrir,
        textoFim: textoFim ?? this.textoFim,
        passou: passou ?? this.passou,
        geracao: geracao ?? this.geracao,
      );
}

/// O alarme em curso, desenhado ACIMA do Navigator ([PainelAlarme] no
/// `MaterialApp.builder`), no molde de [ChamadaNaTela].
///
/// Também é o dono do "sobre a tela de bloqueio" (Android): ligado só com um
/// alarme TOCANDO em tela cheia; desliga quando ele sai do estado tocando
/// (ciente, encerrado, passou), quando fecha e quando vira faixa. Não depende
/// do ciclo de vida da página (trocar de alarme não desliga o do novo).
class AlarmeNaTela {
  AlarmeNaTela._();

  static final ValueNotifier<PedidoAlarme?> atual = ValueNotifier<PedidoAlarme?>(null);

  /// Segundo alarme enquanto um já está na tela: faixa "Outro alarme — Ver"
  /// (ele toca pela notificação).
  static final ValueNotifier<PedidoAlarme?> outro = ValueNotifier<PedidoAlarme?>(null);

  /// Com uma chamada do interfone na tela o alarme fica numa faixa no topo;
  /// "Ver" o abre por cima da chamada.
  static final ValueNotifier<bool> expandido = ValueNotifier<bool>(false);

  static bool get ativo => atual.value != null;

  static int _geracao = 0;

  /// Liga/desliga o "sobre o bloqueio" no nativo (trocado no teste).
  static Future<void> Function(bool ligar) sobreBloqueio = AlarmeNativo.sobreBloqueio;

  /// Fim definitivo registrado na tela (o [AlarmePlantao] lembra o id para
  /// não tocar de novo com um push atrasado).
  static void Function(int id)? aoTerminal;

  static bool? _bloqueioEnviado;
  static bool _escutando = false;

  static void _escutar() {
    if (_escutando) return;
    _escutando = true;
    atual.addListener(sincronizarBloqueio);
    expandido.addListener(sincronizarBloqueio);
    ChamadaNaTela.atual.addListener(sincronizarBloqueio);
  }

  static bool get _bloqueioDesejado {
    final p = atual.value;
    if (p == null || !p.tocando) return false;
    return !ChamadaNaTela.ativa || expandido.value;
  }

  /// Manda ao nativo o estado desejado. [forcar]: manda mesmo sem mudança
  /// (rede de segurança: o MainActivity pode ter ligado sozinho na abertura).
  static void sincronizarBloqueio({bool forcar = false}) {
    final quero = _bloqueioDesejado;
    if (!forcar && _bloqueioEnviado == quero) return;
    _bloqueioEnviado = quero;
    unawaited(sobreBloqueio(quero).catchError((Object _) {}));
  }

  static void _nova(PedidoAlarme p) {
    _geracao++;
    expandido.value = false;
    atual.value = p.copiar(geracao: _geracao);
  }

  static void mostrar(PedidoAlarme p) {
    _escutar();
    final agora = atual.value;
    if (agora == null) {
      try {
        FocusManager.instance.primaryFocus?.unfocus();
      } catch (_) {}
      _nova(p);
      return;
    }
    if (agora.id == p.id) {
      // O mesmo alarme voltou a tocar (fase "todos" depois do passou, ou
      // push novo depois de um fim local): tela limpa, com Ciente.
      if (p.doPush && !agora.tocando) {
        _nova(p);
      } else if (p.cienteAoAbrir && !agora.cienteAoAbrir) {
        // Ciente da notificação com a tela aberta: a mesma página confirma.
        atual.value = agora.copiar(cienteAoAbrir: true);
      }
      return;
    }
    // Outro alarme: o que está na tela fica (um Ciente em curso não se
    // perde); o novo vira faixa. Ciente tocado na notificação do outro o traz
    // para a frente.
    if (p.cienteAoAbrir) {
      outro.value = agora.tocando ? agora : null;
      _nova(p);
      return;
    }
    if (outro.value?.id == p.id && !p.doPush) return;
    outro.value = p;
  }

  /// "Ver" na faixa do outro alarme: troca os dois de lugar.
  static void verOutro() {
    final o = outro.value;
    if (o == null) return;
    final a = atual.value;
    outro.value = (a != null && a.tocando) ? a : null;
    _nova(o);
  }

  /// Fim definitivo do alarme [id]: a tela troca os botões pelo texto.
  static void encerrar(int id, String texto) {
    aoTerminal?.call(id);
    final p = atual.value;
    if (p != null && p.id == id) {
      atual.value = p.copiar(textoFim: texto);
    } else if (outro.value?.id == id) {
      outro.value = null;
    }
  }

  /// `passou`: não é mais a minha vez, mas o alarme segue (Ciente vale).
  static void passou(int id) {
    final p = atual.value;
    if (p != null && p.id == id && p.textoFim == null) atual.value = p.copiar(passou: true);
  }

  static void fechar(int id) {
    if (atual.value?.id != id) return;
    final o = outro.value;
    outro.value = null;
    expandido.value = false;
    if (o != null) {
      _nova(o);
    } else {
      atual.value = null;
    }
  }

  static void expandir() => expandido.value = true;

  /// Voltar do Android com o alarme na tela: o alarme fica. Por cima da
  /// chamada, o voltar recolhe o alarme para a faixa.
  static bool consumirVoltar() {
    if (!ativo) return false;
    if (ChamadaNaTela.ativa) {
      if (!expandido.value) return false;
      expandido.value = false;
      return true;
    }
    return true;
  }

  @visibleForTesting
  static void redefinirParaTeste({Future<void> Function(bool ligar)? sobreBloqueio}) {
    atual.value = null;
    outro.value = null;
    expandido.value = false;
    _bloqueioEnviado = null;
    aoTerminal = null;
    AlarmeNaTela.sobreBloqueio = sobreBloqueio ?? (bool _) async {};
  }
}

/// Hospeda a [AlarmePlantaoPage] por cima do app inteiro. Não cobre a
/// chamada do interfone em curso: aí aparece uma faixa no topo com "Ver".
class PainelAlarme extends StatelessWidget {
  final Widget? child;

  /// Monta a tela do alarme (trocado no teste).
  final Widget Function(PedidoAlarme p, VoidCallback fechar) construir;

  const PainelAlarme({super.key, required this.child, this.construir = _construirPadrao});

  static Widget _construirPadrao(PedidoAlarme p, VoidCallback fechar) =>
      AlarmePlantaoPage(key: ValueKey<String>('${p.id}-${p.geracao}'), pedido: p, aoFechar: fechar);

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: Listenable.merge([AlarmeNaTela.atual, AlarmeNaTela.outro, AlarmeNaTela.expandido, ChamadaNaTela.atual]),
      builder: (context, _) {
        final p = AlarmeNaTela.atual.value;
        final o = AlarmeNaTela.outro.value;
        final faixa = p != null && ChamadaNaTela.ativa && !AlarmeNaTela.expandido.value;
        final telaCheia = p != null && !faixa;
        final mq = MediaQuery.maybeOf(context);
        Widget baixo = ExcludeSemantics(
          excluding: telaCheia,
          child: TickerMode(enabled: !telaCheia, child: child ?? const SizedBox.shrink()),
        );
        // A faixa sobre a chamada reserva o espaço dela (o SafeArea da tela da
        // chamada desce), em vez de cobrir o selo e o ajuste do vídeo. O
        // MediaQuery está sempre aqui para o Navigator não ser recriado.
        if (mq != null) {
          baixo = MediaQuery(
            data: faixa ? mq.copyWith(padding: mq.padding.copyWith(top: mq.padding.top + FaixaAlarme.altura)) : mq,
            child: baixo,
          );
        }
        return Stack(
          fit: StackFit.expand,
          children: [
            baixo,
            if (telaCheia)
              Positioned.fill(
                child: FocusScope(
                  autofocus: true,
                  child: Overlay.wrap(
                    key: ValueKey<String>('alarme-${p.id}-${p.geracao}'),
                    child: construir(p, () => AlarmeNaTela.fechar(p.id)),
                  ),
                ),
              ),
            if (faixa)
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                child: FaixaAlarme(texto: p.titulo.isEmpty ? 'Alarme do condomínio' : p.titulo, aoVer: AlarmeNaTela.expandir),
              )
            else if (telaCheia && o != null)
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                child: FaixaAlarme(
                  texto: 'Outro alarme: ${o.titulo.isEmpty ? 'Alarme do condomínio' : o.titulo}',
                  aoVer: AlarmeNaTela.verOutro,
                ),
              ),
          ],
        );
      },
    );
  }
}

/// Faixa no topo: alarme recolhido durante uma chamada do interfone, ou um
/// segundo alarme enquanto outro está na tela.
class FaixaAlarme extends StatelessWidget {
  final String texto;
  final VoidCallback aoVer;
  const FaixaAlarme({super.key, required this.texto, required this.aoVer});

  /// Altura da faixa abaixo da área segura do topo.
  static const double altura = 56;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: _vermelho,
      child: SafeArea(
        bottom: false,
        child: Container(
          height: FaixaAlarme.altura,
          padding: const EdgeInsets.fromLTRB(16, 0, 8, 0),
          child: Row(
            children: [
              const Icon(Icons.notifications_active, color: _fundo),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  texto,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: _fundo, fontWeight: FontWeight.w700, fontSize: 15),
                ),
              ),
              TextButton(
                onPressed: aoVer,
                style: TextButton.styleFrom(foregroundColor: _fundo),
                child: const Text('Ver', style: TextStyle(fontWeight: FontWeight.w700)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

const textoPassouNaTela = 'O alarme passou para o próximo responsável. Você ainda pode confirmar.';

/// Texto depois do "Não posso" aceito: no "todos" (passo 100) não há próximo.
String textoDoNaoPosso(int? passo) => (passo ?? 0) >= 100
    ? 'Você saiu deste alarme; os outros responsáveis continuam sendo chamados.'
    : 'Você passou o alarme para o próximo responsável.';

/// Ícone por motivo: pânico, porta, central de voz, emergência, teste.
IconData iconeDoAlarme(String motivo, String titulo) {
  final t = titulo.toLowerCase();
  switch (motivo) {
    case 'voz_fora':
      return Icons.headset_off;
    case 'emergencia':
      return Icons.emergency;
    case 'teste':
      return Icons.notifications_active;
  }
  if (t.contains('pânico') || t.contains('panico')) return Icons.sos;
  if (t.contains('porta') || t.contains('portão') || t.contains('portao')) return Icons.door_front_door;
  return Icons.warning_amber_rounded;
}

/// Texto da tela quando o alarme já não toca, a partir do detalhe da API.
String textoDoEstado(AlarmeDetalhe d) {
  if (d.estado == 'ciente') return '${d.cienteNome ?? 'Outro responsável'} está cuidando';
  return switch (d.encerradoMotivo) {
    'esgotado' => 'Ninguém confirmou o alarme. Confira o console.',
    'resolvido' => 'Visto no console',
    'cancelado' => 'A causa do alarme sumiu',
    _ => 'Alarme encerrado',
  };
}

String _hora(DateTime? t) {
  if (t == null) return '';
  final l = t.toLocal();
  return '${l.hour.toString().padLeft(2, '0')}:${l.minute.toString().padLeft(2, '0')}';
}

/// Tela do alarme de plantão: Ciente (grande) e Não posso (só para o alvo
/// da vez). Vigia o estado na API a cada 2 s e troca os botões por "Fulano
/// está cuidando" quando outro assume ou o alarme acaba.
class AlarmePlantaoPage extends StatefulWidget {
  final PedidoAlarme pedido;
  final VoidCallback aoFechar;
  final Future<AlarmeDetalhe?> Function(int id) consultar;
  final Future<ResultadoAlarme> Function(int id) ciente;
  final Future<ResultadoAlarme> Function(int id) naoPosso;
  final Future<bool> Function() desbloquear;
  final Future<void> Function(int id) pararSom;
  final Future<void> Function(int id, String texto) avisar;
  final Duration intervalo;

  /// Teto da vigia: a cascata inteira dura até ~6 min.
  final Duration vigiaMaxima;

  const AlarmePlantaoPage({
    super.key,
    required this.pedido,
    required this.aoFechar,
    this.consultar = _consultarPadrao,
    this.ciente = AlarmePlantaoApi.ciente,
    this.naoPosso = AlarmePlantaoApi.naoPosso,
    this.desbloquear = AlarmeNativo.pedirDesbloqueio,
    this.pararSom = AlarmeAndroid.cancelar,
    this.avisar = _avisarPadrao,
    this.intervalo = const Duration(seconds: 2),
    this.vigiaMaxima = const Duration(minutes: 8),
  });

  /// Aberto pela tela cheia com o app frio, o cache da sessão pode não ter
  /// subido ainda.
  static Future<AlarmeDetalhe?> _consultarPadrao(int id) async {
    try {
      await ensureStorageReady().timeout(const Duration(seconds: 5));
    } catch (_) {}
    return AlarmePlantaoApi.detalhe(id);
  }

  static Future<void> _avisarPadrao(int id, String texto) =>
      AlarmeAndroid.avisoSilencioso(id: id, titulo: 'Alarme de plantão', corpo: texto);

  @override
  State<AlarmePlantaoPage> createState() => AlarmePlantaoPageState();
}

@visibleForTesting
class AlarmePlantaoPageState extends State<AlarmePlantaoPage> {
  AlarmeDetalhe? _detalhe;

  /// O alarme já não toca para mim: texto no lugar dos botões.
  String? _final;

  /// Aviso abaixo dos botões (sem sessão, sem rede, não é a vez).
  String? _aviso;
  bool _enviando = false;
  bool _naoPossoEscondido = false;
  Timer? _vigia;
  bool _consultando = false;
  late final DateTime _inicio;

  @override
  void initState() {
    super.initState();
    _inicio = DateTime.now();
    _final = widget.pedido.textoFim;
    unawaited(_consultar());
    _vigia = Timer.periodic(widget.intervalo, (_) => _consultar());
    if (widget.pedido.cienteAoAbrir) WidgetsBinding.instance.addPostFrameCallback((_) => _ciente());
  }

  @override
  void didUpdateWidget(AlarmePlantaoPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final fim = widget.pedido.textoFim;
    if (fim != null && _final == null) {
      _vigia?.cancel();
      setState(() => _final = fim);
    }
    if (widget.pedido.cienteAoAbrir && !oldWidget.pedido.cienteAoAbrir) _ciente();
  }

  @override
  void dispose() {
    _vigia?.cancel();
    super.dispose();
  }

  Future<void> _consultar() async {
    if (_final != null || _consultando) return;
    if (DateTime.now().difference(_inicio) > widget.vigiaMaxima) {
      _vigia?.cancel();
      return;
    }
    _consultando = true;
    try {
      final d = await widget.consultar(widget.pedido.id);
      if (!mounted || d == null || _final != null) return;
      setState(() => _detalhe = d);
      if (deveFecharAlarme(d.estado)) _encerrar(textoDoEstado(d));
    } catch (e) {
      logDebug('[Plantão] vigia: ${e.runtimeType}');
    } finally {
      _consultando = false;
    }
  }

  /// O alarme já não toca para mim. Para o som e registra o fim no estado
  /// global (que desliga o "sobre o bloqueio") mesmo com a página já fora da
  /// árvore: um Ciente aceito nunca deixa o celular tocando.
  void _encerrar(String texto) {
    _vigia?.cancel();
    unawaited(widget.pararSom(widget.pedido.id));
    AlarmeNaTela.encerrar(widget.pedido.id, texto);
    if (mounted) setState(() => _final = texto);
  }

  Future<void> _ciente() async {
    if (_enviando || _final != null) return;
    setState(() {
      _enviando = true;
      _aviso = null;
    });
    // Ciente exige o celular desbloqueado (D3).
    if (!await widget.desbloquear()) {
      if (mounted) {
        setState(() {
          _enviando = false;
          _aviso = 'Desbloqueie o celular para confirmar.';
        });
      }
      return;
    }
    final r = await widget.ciente(widget.pedido.id);
    switch (r.tipo) {
      case TipoResultadoAlarme.ok:
      case TipoResultadoAlarme.jaCiente:
      case TipoResultadoAlarme.encerrado:
      case TipoResultadoAlarme.naoExiste:
      case TipoResultadoAlarme.proibido:
        // Antes do `mounted`: a página pode ter saído no meio (outro alarme).
        _encerrar(textoDoResultado(r));
      default:
        break;
    }
    if (!mounted) return;
    setState(() => _enviando = false);
    switch (r.tipo) {
      case TipoResultadoAlarme.ok:
      case TipoResultadoAlarme.jaCiente:
      case TipoResultadoAlarme.encerrado:
      case TipoResultadoAlarme.naoExiste:
      case TipoResultadoAlarme.proibido:
        break;
      case TipoResultadoAlarme.semSessao:
        // Acordado e sem sessão: o som para aqui; a cascata segue no servidor.
        unawaited(widget.avisar(widget.pedido.id, textoDoResultado(r)));
        setState(() => _aviso = textoDoResultado(r));
      default:
        setState(() => _aviso = textoDoResultado(r));
    }
  }

  Future<void> _naoPosso() async {
    if (_enviando || _final != null) return;
    setState(() {
      _enviando = true;
      _aviso = null;
    });
    final r = await widget.naoPosso(widget.pedido.id);
    if (!mounted) return;
    setState(() => _enviando = false);
    switch (r.tipo) {
      case TipoResultadoAlarme.ok:
        _encerrar(textoDoNaoPosso(widget.pedido.passo));
      case TipoResultadoAlarme.naoEAVez:
        setState(() {
          _naoPossoEscondido = true;
          _aviso = textoDoResultado(r);
        });
      case TipoResultadoAlarme.encerrado:
      case TipoResultadoAlarme.naoExiste:
      case TipoResultadoAlarme.proibido:
        _encerrar(textoDoResultado(r));
      default:
        setState(() => _aviso = textoDoResultado(r));
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _detalhe;
    final p = widget.pedido;
    final titulo = (d?.titulo.isNotEmpty ?? false) ? d!.titulo : (p.titulo.isEmpty ? 'Alarme do condomínio' : p.titulo);
    final corpo = (d?.corpo.isNotEmpty ?? false) ? d!.corpo : p.corpo;
    final motivo = d?.motivo ?? p.motivo;
    final condominio = d?.condominio ?? '';
    final hora = _hora(d?.criadoEm ?? p.criadoEm);
    final repeticoes = d?.repeticoes ?? 0;
    final mostraNaoPosso = (d?.souAlvoAgora ?? false) && !_naoPossoEscondido && !p.passou;
    final linha = [condominio, hora].where((s) => s.isNotEmpty).join(' · ');

    return Material(
      color: _fundo,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 32, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (ChamadaNaTela.ativa)
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton.icon(
                    onPressed: () => AlarmeNaTela.expandido.value = false,
                    style: TextButton.styleFrom(foregroundColor: _tinta),
                    icon: const Icon(Icons.arrow_back),
                    label: const Text('Voltar à chamada'),
                  ),
                ),
              const Spacer(),
              Icon(iconeDoAlarme(motivo, titulo), size: 88, color: _final == null ? _vermelho : _tintaSuave),
              const SizedBox(height: 24),
              Text(
                titulo,
                textAlign: TextAlign.center,
                style: const TextStyle(color: _tinta, fontSize: 26, fontWeight: FontWeight.w700, height: 1.2),
              ),
              if (corpo.isNotEmpty) ...[
                const SizedBox(height: 12),
                Text(corpo, textAlign: TextAlign.center, style: const TextStyle(color: _tinta, fontSize: 17)),
              ],
              if (linha.isNotEmpty) ...[
                const SizedBox(height: 12),
                Text(linha, textAlign: TextAlign.center, style: const TextStyle(color: _tintaSuave, fontSize: 15)),
              ],
              if (repeticoes > 0) ...[
                const SizedBox(height: 8),
                Text(
                  'Repetiu $repeticoes ${repeticoes == 1 ? 'vez' : 'vezes'}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: _tintaSuave, fontSize: 15),
                ),
              ],
              const Spacer(),
              if (_final != null) ...[
                Text(
                  _final!,
                  key: const Key('alarme-final'),
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: _tinta, fontSize: 20, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 24),
                _botao('Fechar', widget.aoFechar, principal: false),
              ] else ...[
                _botao('Ciente — vou verificar', _enviando ? null : _ciente, principal: true),
                if (mostraNaoPosso) ...[
                  const SizedBox(height: 12),
                  _botao('Não posso agora', _enviando ? null : _naoPosso, principal: false),
                ],
                if (p.passou && _aviso == null) ...[
                  const SizedBox(height: 16),
                  const Text(
                    textoPassouNaTela,
                    key: Key('alarme-passou'),
                    textAlign: TextAlign.center,
                    style: TextStyle(color: _tintaSuave, fontSize: 15),
                  ),
                ],
                if (_aviso != null) ...[
                  const SizedBox(height: 16),
                  Text(
                    _aviso!,
                    key: const Key('alarme-aviso'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: _tinta, fontSize: 16),
                  ),
                  if (_aviso == textoDoResultado(const ResultadoAlarme(TipoResultadoAlarme.semSessao))) ...[
                    const SizedBox(height: 12),
                    _botao('Fechar', widget.aoFechar, principal: false),
                  ],
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _botao(String texto, VoidCallback? acao, {required bool principal}) {
    final estilo = principal
        ? ElevatedButton.styleFrom(
            backgroundColor: _tinta,
            foregroundColor: _fundo,
            disabledBackgroundColor: _tintaSuave,
            minimumSize: const Size.fromHeight(64),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            textStyle: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700),
          )
        : OutlinedButton.styleFrom(
            foregroundColor: _tinta,
            side: const BorderSide(color: _tintaSuave),
            minimumSize: const Size.fromHeight(52),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
          );
    return principal
        ? ElevatedButton(onPressed: acao, style: estilo, child: Text(texto))
        : OutlinedButton(onPressed: acao, style: estilo, child: Text(texto));
  }
}
