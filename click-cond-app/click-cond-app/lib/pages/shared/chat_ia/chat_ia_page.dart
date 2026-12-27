import 'dart:convert';
import 'dart:io' as io;
import 'dart:ui' show ImageFilter;

import 'package:click/controllers/controller_generic.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';
import 'package:speech_to_text/speech_to_text.dart';

import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import 'anexo_ia.dart';
import 'resposta_formatada.dart';
import 'telas_app.dart';

/// PRESTARE IA — assistente do condomínio.
///
/// Consulta em linguagem natural (atas, funcionários, visitantes, cobranças) e
/// executa ações com confirmação. O escopo dos dados é aplicado no backend pelo
/// papel do usuário; aqui só se renderiza a conversa e os cards.
///
/// É uma página EMPURRADA, não aba: antes vivia dentro da ilha de navegação da
/// home, que ficava sobre o campo de digitar e não deixava caminho de volta.
class ChatIaPage extends StatefulWidget {
  const ChatIaPage({super.key});

  @override
  State<ChatIaPage> createState() => _ChatIaPageState();
}

class _ChatMessage {
  final String texto;
  final bool isUser;

  /// Quando presente, a bolha vem acompanhada do card de confirmação.
  /// Nada foi gravado ainda: só o toque em Confirmar executa.
  final AcaoPendenteIa? acao;

  /// Dados do anexo (foto ou PDF) caso o usuário tenha enviado.
  final Map<String, dynamic>? anexo;

  /// Estado do card: null = aguardando, texto = resultado já resolvido.
  String? resultado;
  bool resolvidaComSucesso = false;
  bool confirmando = false;

  _ChatMessage(this.texto, this.isUser, {this.acao, this.anexo});
}

class _ChatIaPageState extends State<ChatIaPage> {
  final TextEditingController _msgController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();
  final FocusNode _campoFoco = FocusNode();

  final List<_ChatMessage> _mensagens = [];
  bool _isSending = false;

  /// Anexo selecionado aguardando envio ({nome, mime_type, base64, path, is_image, tamanho_kb})
  Map<String, dynamic>? _anexoPendente;

  /// Conversa aberta. `null` = conversa nova, ainda sem nada gravado: o id
  /// chega na primeira resposta do backend.
  String? _conversaId;

  /// Muda a cada "Nova conversa" e a cada conversa aberta. Resposta (da IA ou
  /// do histórico) que volta com outra geração é descartada: antes ela caía
  /// na conversa nova e amarrava a conversa nova ao id da antiga.
  int _geracao = 0;

  List<ConversaIa> _conversas = [];
  bool _carregandoConversas = false;
  String? _erroConversas;

  final SpeechToText _speech = SpeechToText();
  bool _speechPronto = false;
  bool _ouvindo = false;

  // Sugestões iniciais adaptadas ao papel do usuário.
  /// Sugestões da tela vazia, cada uma com o ícone do assunto.
  List<(String, IconData)> get _sugestoes {
    final tipo = getUserType();
    if (tipo == 'sindico') {
      return [
        ('Quantos visitantes entraram hoje?', PhosphorIcons.userPlus),
        ('O que foi decidido na última ata?', PhosphorIcons.fileText),
        ('Quem são os funcionários do condomínio?', PhosphorIcons.identificationBadge),
      ];
    }
    return [
      ('Quais visitas estão agendadas para o meu apartamento?', PhosphorIcons.calendarCheck),
      ('O que foi decidido na última assembleia?', PhosphorIcons.usersThree),
      ('Quem trabalha na portaria?', PhosphorIcons.identificationBadge),
    ];
  }

  /// Ações da grade "FAÇA POR MIM": título, apoio, ícone e o pedido que vai
  /// para a conversa (null = abre o menu de anexo da conta).
  List<(String, String, IconData, String?)> get _acoes {
    if (getUserType() == 'sindico') {
      return [
        ('Comunicado', 'Para os moradores', PhosphorIcons.megaphone, 'Quero criar um comunicado'),
        ('Manutenção', 'Programada', PhosphorIcons.wrench, 'Quero agendar uma manutenção programada'),
        ('Abrir', 'Ocorrência', PhosphorIcons.warningCircle, 'Quero abrir uma ocorrência'),
        ('Mudança', 'Agendar', PhosphorIcons.truck, 'Quero agendar uma mudança'),
      ];
    }
    // Equipe não tem apartamento: reserva e conta pessoal a IA recusa. Só o
    // que ela aceita para funcionário.
    if (getUserType() == 'funcionario') {
      return [
        ('Liberar', 'Visitante', PhosphorIcons.userPlus, 'Quero liberar um visitante'),
        ('Abrir', 'Ocorrência', PhosphorIcons.warningCircle, 'Quero abrir uma ocorrência'),
        ('Comunicado', 'Para os moradores', PhosphorIcons.megaphone, 'Quero criar um comunicado'),
        ('Manutenção', 'Programada', PhosphorIcons.wrench, 'Quero agendar uma manutenção programada'),
      ];
    }
    return [
      ('Reservar', 'Área social', PhosphorIcons.calendarBlank, 'Quero reservar uma área social'),
      ('Abrir', 'Ocorrência', PhosphorIcons.warningCircle, 'Quero abrir uma ocorrência'),
      ('Liberar', 'Visitante', PhosphorIcons.userPlus, 'Quero liberar um visitante'),
      ('Ler conta', 'Foto ou PDF', PhosphorIcons.fileText, null),
    ];
  }

  /// Ícone de traço numa moldura amarela — o mesmo visual dos módulos do
  /// GERENCIAR.
  Widget _moldura(BuildContext context, IconData icone, {double lado = 36, double tamanho = 18}) {
    return Container(
      width: lado,
      height: lado,
      alignment: Alignment.center,
      decoration: BoxDecoration(border: Border.all(color: AppColors.brand, width: 1.5)),
      child: Icon(icone, size: tamanho, color: AppColors.textPrimary(context)),
    );
  }

  Widget _rotuloSecao(BuildContext context, String texto) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: Text(
        texto,
        style: AppTypography.label(context).copyWith(
          color: AppColors.textTertiary(context),
          letterSpacing: 11 * 0.18,
        ),
      ),
    );
  }

  /// Cartão da grade "FAÇA POR MIM", no estilo dos atalhos do início.
  Widget _cartaoAcao(BuildContext context, (String, String, IconData, String?) acao) {
    final (titulo, apoio, icone, pedido) = acao;
    return Expanded(
      child: Material(
        key: const ValueKey('ia-acao'),
        color: AppColors.surface(context),
        shape: Border.fromBorderSide(BorderSide(color: AppColors.border(context))),
        child: InkWell(
          onTap: () => pedido == null ? _abrirMenuAnexo() : _enviar(pedido),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 64),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  _moldura(context, icone),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        // Em tela estreita ou fonte grande o título encolhe
                        // em vez de virar "MANUTENÇ…"; o apoio quebra linha.
                        FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            titulo.toUpperCase(),
                            maxLines: 1,
                            style: AppTypography.label(context).copyWith(
                              color: AppColors.textPrimary(context),
                              fontWeight: FontWeight.w600,
                              fontSize: 12,
                            ),
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(apoio, style: AppTypography.tiny(context)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// Linha da lista "PERGUNTE": o texto quebra linha, nunca é cortado.
  Widget _linhaPergunta(BuildContext context, String texto, IconData icone) {
    return InkWell(
      onTap: () => _enviar(texto),
      // A chave fica no conteúdo: as linhas são irmãs na mesma coluna e uma
      // chave igual nelas quebraria a lista.
      child: Padding(
        key: const ValueKey('ia-pergunta'),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        child: Row(
          children: [
            _moldura(context, icone, lado: 32, tamanho: 16),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                texto,
                style: AppTypography.body(context).copyWith(color: AppColors.textPrimary(context)),
              ),
            ),
            const SizedBox(width: 8),
            Icon(PhosphorIcons.caretRight, size: 16, color: AppColors.textTertiary(context)),
          ],
        ),
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    _campoFoco.addListener(() {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _msgController.dispose();
    _scrollController.dispose();
    _campoFoco.dispose();
    _speech.stop();
    super.dispose();
  }

  // ==========================================================================
  // Conversas
  // ==========================================================================

  Future<void> _carregarConversas() async {
    setState(() {
      _carregandoConversas = true;
      _erroConversas = null;
    });
    try {
      final lista = await apiListarConversasIa();
      if (!mounted) return;
      setState(() {
        _conversas = lista;
        _carregandoConversas = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _erroConversas = e.toString();
        _carregandoConversas = false;
      });
    }
  }

  void _novaConversa() {
    setState(() {
      _geracao++;
      _mensagens.clear();
      _conversaId = null;
      _isSending = false;
    });
  }

  Future<void> _abrirConversa(ConversaIa conversa) async {
    final geracao = ++_geracao;
    setState(() {
      _mensagens.clear();
      _conversaId = conversa.id;
      _isSending = true;
    });
    try {
      final msgs = await apiAbrirConversaIa(conversa.id);
      if (!mounted || geracao != _geracao) return;
      setState(() {
        _mensagens.addAll(msgs.map((m) => _ChatMessage(m.texto, m.isUser)));
        _isSending = false;
      });
      _scrollToBottom();
    } catch (e) {
      if (!mounted || geracao != _geracao) return;
      setState(() => _isSending = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString()), backgroundColor: AppColors.error),
      );
    }
  }

  Future<void> _apagarConversa(ConversaIa conversa) async {
    final confirmou = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Apagar conversa'),
        content: Text('"${conversa.titulo}" será apagada. Não dá para desfazer.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text('Cancelar'.toUpperCase()),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text('Apagar'.toUpperCase(), style: TextStyle(color: AppColors.error)),
          ),
        ],
      ),
    );
    if (confirmou != true) return;

    // Otimista na lista; se o servidor recusar, a conversa volta.
    final antes = List<ConversaIa>.from(_conversas);
    setState(() => _conversas.removeWhere((c) => c.id == conversa.id));
    try {
      await apiApagarConversaIa(conversa.id);
      if (_conversaId == conversa.id && mounted) _novaConversa();
    } catch (e) {
      if (!mounted) return;
      setState(() => _conversas = antes);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString()), backgroundColor: AppColors.error),
      );
    }
  }

  // ==========================================================================
  // Voz
  // ==========================================================================

  /// Liga/desliga o ditado. O texto reconhecido cai no campo e o envio segue
  /// manual: numa IA que executa ações, transcrição errada não pode virar
  /// pedido enviado sozinho.
  Future<void> _alternarVoz() async {
    if (_ouvindo) {
      await _speech.stop();
      if (mounted) setState(() => _ouvindo = false);
      return;
    }

    if (!_speechPronto) {
      _speechPronto = await _speech.initialize();
    }
    if (!_speechPronto) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
              'Não consegui usar o microfone. Verifique a permissão nas configurações.'),
        ),
      );
      return;
    }

    // A permissão do microfone pode ter ficado aberta enquanto a pessoa saía
    // da tela: sem tela, não liga o reconhecimento.
    if (!mounted) return;
    // O SpeechToText é um só para o app inteiro (ver services/ditado.dart): os
    // ouvintes são desta tela a cada ditado, não os da primeira que o iniciou.
    _speech.statusListener = (s) {
      // 'done'/'notListening' chegam também por silêncio ou timeout.
      if (!mounted) return;
      if (s == 'done' || s == 'notListening') setState(() => _ouvindo = false);
    };
    _speech.errorListener = (_) {
      if (mounted) setState(() => _ouvindo = false);
    };
    setState(() => _ouvindo = true);
    await _speech.listen(
      localeId: 'pt_BR',
      listenOptions: SpeechListenOptions(partialResults: true),
      onResult: (r) {
        _msgController.text = r.recognizedWords;
        _msgController.selection = TextSelection.fromPosition(
          TextPosition(offset: _msgController.text.length),
        );
      },
    );
    if (!mounted) _speech.stop();
  }

  // ==========================================================================
  // Anexos (Câmera / Galeria / Arquivo)
  // ==========================================================================

  /// O tipo do anexo sai dos bytes (ver anexo_ia.dart), não do nome do arquivo.
  Future<void> _processarArquivo(String caminho, String nome) async {
    try {
      final file = io.File(caminho);
      if (!await file.exists()) return;
      final bytes = await file.readAsBytes();
      if (bytes.lengthInBytes > kMaxAnexoIaBytes) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('O arquivo é muito grande (máximo 5 MB).'),
            backgroundColor: AppColors.error,
          ),
        );
        return;
      }
      // O tipo vale pelos bytes, como na API: um GIF ou HEIC da galeria com
      // rótulo de JPEG seria recusado lá de qualquer jeito.
      final mimeType = mimeAceitoAnexoIa(bytes);
      if (mimeType == null) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(kMsgAnexoIaRecusado),
            backgroundColor: AppColors.error,
          ),
        );
        return;
      }
      final base64String = base64Encode(bytes);
      final isImage = mimeType.startsWith('image/');
      final tamanhoKb = (bytes.lengthInBytes / 1024).round();

      setState(() {
        _anexoPendente = {
          'nome': nome,
          'mime_type': mimeType,
          'base64': base64String,
          'path': caminho,
          'is_image': isImage,
          'tamanho_kb': tamanhoKb,
        };
      });
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Erro ao carregar anexo: $e'),
          backgroundColor: AppColors.error,
        ),
      );
    }
  }

  Future<void> _capturarFotoCamera() async {
    try {
      final picker = ImagePicker();
      final picked = await picker.pickImage(
        source: ImageSource.camera,
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 85,
      );
      if (picked != null) {
        await _processarArquivo(picked.path, picked.name);
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Erro na câmera: $e'), backgroundColor: AppColors.error),
      );
    }
  }

  Future<void> _selecionarFotoGaleria() async {
    try {
      final picker = ImagePicker();
      final picked = await picker.pickImage(
        source: ImageSource.gallery,
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 85,
      );
      if (picked != null) {
        await _processarArquivo(picked.path, picked.name);
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Erro na galeria: $e'), backgroundColor: AppColors.error),
      );
    }
  }

  Future<void> _selecionarDocumento() async {
    try {
      final result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: kExtensoesAnexoIa,
      );
      if (result != null && result.files.isNotEmpty && result.files.single.path != null) {
        final f = result.files.single;
        await _processarArquivo(f.path!, f.name);
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Erro ao selecionar arquivo: $e'), backgroundColor: AppColors.error),
      );
    }
  }

  Future<void> _abrirMenuAnexo() async {
    _campoFoco.unfocus();
    showModalBottomSheet(
      context: context,
      backgroundColor: AppColors.surface(context),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.zero),
      ),
      builder: (ctx) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 40,
                  height: 3,
                  margin: const EdgeInsets.only(bottom: 16),
                  decoration: BoxDecoration(
                    color: AppColors.border(context)
                  ),
                ),
                Text(
                  'Anexar Conta / Fatura'.toUpperCase(),
                  style: AppTypography.headline(context).copyWith(fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 6),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: Text(
                    'Tire uma foto ou selecione o PDF da sua conta de luz, água, internet ou boleto para a IA identificar.',
                    textAlign: TextAlign.center,
                    style: AppTypography.caption(context),
                  ),
                ),
                const SizedBox(height: 16),
                ListTile(
                  leading: Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.accentGhost(context),
                    ),
                    child: Icon(PhosphorIcons.camera, color: AppColors.primary),
                  ),
                  title: Text('Tirar foto com a câmera', style: AppTypography.body(context)),
                  subtitle: Text('Capture a conta de luz, água ou boleto', style: AppTypography.tiny(context)),
                  onTap: () {
                    Navigator.pop(ctx);
                    _capturarFotoCamera();
                  },
                ),
                ListTile(
                  leading: Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.info.withValues(alpha: 0.12),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(PhosphorIcons.image, color: AppColors.info),
                  ),
                  title: Text('Escolher da galeria', style: AppTypography.body(context)),
                  subtitle: Text('Selecione uma foto da sua galeria', style: AppTypography.tiny(context)),
                  onTap: () {
                    Navigator.pop(ctx);
                    _selecionarFotoGaleria();
                  },
                ),
                ListTile(
                  leading: Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.warning.withValues(alpha: 0.12),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(PhosphorIcons.filePdf, color: AppColors.warning),
                  ),
                  title: Text('Selecionar documento / PDF', style: AppTypography.body(context)),
                  subtitle: Text('Arquivo PDF ou imagem da fatura', style: AppTypography.tiny(context)),
                  onTap: () {
                    Navigator.pop(ctx);
                    _selecionarDocumento();
                  },
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _enviar([String? textoSugerido]) async {
    final texto = (textoSugerido ?? _msgController.text).trim();
    final anexo = _anexoPendente;
    if ((texto.isEmpty && anexo == null) || _isSending) return;

    // Fecha o teclado ao enviar.
    _campoFoco.unfocus();
    if (_ouvindo) {
      _speech.stop();
      _ouvindo = false;
    }

    final textoEnvio = texto.isNotEmpty
        ? texto
        : (anexo != null ? 'Identifique e processe este documento/fatura.' : '');

    setState(() {
      _mensagens.add(_ChatMessage(textoEnvio, true, anexo: anexo));
      _isSending = true;
      _msgController.clear();
      _anexoPendente = null;
    });
    _scrollToBottom();

    final geracao = _geracao;
    final resposta = await apiPerguntarChatIa(
      textoEnvio,
      conversaId: _conversaId,
      arquivo: anexo != null
          ? {
              'nome': anexo['nome'],
              'mime_type': anexo['mime_type'],
              'base64': anexo['base64'],
            }
          : null,
    );

    // Trocou de conversa (ou abriu uma nova) enquanto a IA respondia: a
    // resposta é da conversa antiga e fica só no histórico dela.
    if (!mounted || geracao != _geracao) return;
    setState(() {
      _mensagens.add(_ChatMessage(resposta.texto, false, acao: resposta.acao));
      _isSending = false;
      // Conversa nova: o backend gerou o id e as próximas perguntas seguem nela.
      _conversaId ??= resposta.conversaId;
    });
    _scrollToBottom();
  }

  Future<void> _confirmarAcao(_ChatMessage msg) async {
    final acao = msg.acao;
    if (acao == null || acao.id == null || msg.confirmando || msg.resultado != null) return;

    setState(() => msg.confirmando = true);
    try {
      final mensagem = await apiConfirmarAcaoChatIa(acao.id!);
      if (!mounted) return;
      setState(() {
        msg.resultado = mensagem;
        msg.resolvidaComSucesso = true;
        msg.confirmando = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        // Sem marcar como resolvida: o backend devolve a proposta ao estado
        // pendente quando a execução falha, então dá para tentar de novo.
        msg.confirmando = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString()), backgroundColor: AppColors.error),
      );
    }
    _scrollToBottom();
  }

  void _cancelarAcao(_ChatMessage msg) {
    setState(() {
      msg.resultado = 'Cancelado.';
      msg.resolvidaComSucesso = false;
    });
  }

  /// Executa o efeito de um botão do card. Tudo aqui acontece só no app —
  /// nenhum destes efeitos escreve no servidor.
  Future<void> _acionarBotao(AcaoBotao botao) async {
    switch (botao.efeito) {
      case 'copiar':
        await Clipboard.setData(ClipboardData(text: botao.valor));
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('${botao.rotulo.replaceFirst('Copiar ', '')} copiado!'),
            backgroundColor: AppColors.success,
            duration: const Duration(seconds: 2),
          ),
        );
        break;

      case 'abrir_url':
        final uri = Uri.tryParse(botao.valor);
        if (uri == null) return;
        await launchUrl(uri, mode: LaunchMode.externalApplication);
        break;

      case 'abrir_tela':
        final tela = telaPorChave(botao.valor);
        if (tela == null) {
          // Chave que este build do app não conhece (backend mais novo).
          if (!mounted) return;
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Abra essa tela pelo menu do aplicativo.'),
            ),
          );
          return;
        }
        if (!mounted) return;
        Navigator.push(context, MaterialPageRoute(builder: (_) => tela));
        break;
    }
  }

  IconData _iconeBotao(String efeito) {
    switch (efeito) {
      case 'copiar':
        return PhosphorIcons.copy;
      case 'abrir_url':
        return PhosphorIcons.arrowSquareOut;
      default:
        return PhosphorIcons.arrowRight;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: _scaffoldKey,
      backgroundColor: AppColors.bg(context),
      // A lista só é buscada ao abrir a gaveta: não faz sentido pagar uma
      // requisição por mensagem enviada.
      onDrawerChanged: (aberta) {
        if (aberta) _carregarConversas();
      },
      drawer: _buildDrawerConversas(context),
      // Sem AppBar: o topo é uma caixa de vidro dentro do Stack, igual ao
      // campo de digitar e à ilha de navegação da home. Uma AppBar comum é
      // opaca e a conversa pararia numa borda dura em vez de sumir atrás dela.
      // Stack (e não Column): as duas caixas precisam FLUTUAR sobre a conversa
      // para o desfoque ter o que desfocar. Empilhadas fora dela, o vidro
      // ficaria sobre o fundo chapado do Scaffold e não apareceria.
      body: SafeArea(
        child: Stack(
          children: [
            Positioned.fill(
              child: _mensagens.isEmpty
                  ? _buildEmptyState(context)
                  : ListView.builder(
                      controller: _scrollController,
                      // Arrastar a conversa fecha o teclado — no iPhone era o
                      // único gesto que faltava para dispensá-lo.
                      keyboardDismissBehavior:
                          ScrollViewKeyboardDismissBehavior.onDrag,
                      // Folga em cima e embaixo. A de baixo é MENOR que a
                      // altura do campo (~80): no fim da conversa a última
                      // bolha encosta por baixo do vidro, que assim sempre tem
                      // o que desfocar. Com folga maior, o campo ficava sobre
                      // espaço vazio e virava uma faixa branca chapada.
                      padding: const EdgeInsets.fromLTRB(
                        AppSpacing.lg,
                        84,
                        AppSpacing.lg,
                        72,
                      ),
                      itemCount: _mensagens.length + (_isSending ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (_isSending && index == _mensagens.length) {
                          return _buildTypingBubble(context);
                        }
                        return _buildBubble(context, _mensagens[index]);
                      },
                    ),
            ),
            Positioned(
              left: 0,
              right: 0,
              top: 0,
              child: _buildTopBar(context),
            ),
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              child: _buildInput(context),
            ),
          ],
        ),
      ),
    );
  }

  /// Cabeçalho no padrão das telas. Flutua sobre a conversa (a lista tem folga
  /// no topo), então precisa ser opaco: pintado com o fundo da tela, para as
  /// mensagens roladas sumirem por baixo em vez de aparecerem atrás do título.
  Widget _buildTopBar(BuildContext context) {
    return ColoredBox(
      color: AppColors.bg(context),
      child: _barraDoTopo(context),
    );
  }

  Widget _barraDoTopo(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        AppSpacing.sm,
      ),
      // Mesmo cabeçalho das outras telas: sobre o fundo, título em caixa
      // alta e traço fino embaixo (antes era um bloco preto sólido).
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 8),
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: AppColors.border(context))),
        ),
        // Stack, não Row: são dois botões à esquerda e um à direita, então o
        // vão entre eles não tem o mesmo meio que a barra. Num Expanded o
        // título centraliza no vão e sai visivelmente deslocado.
        child: Stack(
          alignment: Alignment.center,
          children: [
            Row(
              children: [
                if (Navigator.canPop(context))
                  _acaoTopo(
                    icon: PhosphorIcons.caretLeft,
                    tooltip: 'Voltar',
                    onTap: () => Navigator.pop(context),
                  ),
                const SizedBox(width: AppSpacing.xs),
                _acaoTopo(
                  icon: PhosphorIcons.chatCircleDots,
                  tooltip: 'Conversas',
                  onTap: () => _scaffoldKey.currentState?.openDrawer(),
                ),
                const Spacer(),
                _acaoTopo(
                  icon: PhosphorIcons.notePencil,
                  tooltip: 'Nova conversa',
                  onTap: _novaConversa,
                ),
              ],
            ),
            // Folga lateral para o título nunca encostar nos botões; o
            // IgnorePointer deixa o toque passar para o que estiver embaixo.
            IgnorePointer(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 96),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    'PRESTARE IA',
                    style: AppTypography.title(context).copyWith(
                      color: AppColors.textPrimary(context),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Botão quadrado com traço fino — o mesmo `.iconbtn` das ações do topo da
  /// home (`_buildHeaderActions` em list_condominiums.dart).
  Widget _acaoTopo({
    required IconData icon,
    required String tooltip,
    required VoidCallback onTap,
  }) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.tag),
        onTap: onTap,
        child: Tooltip(
          message: tooltip,
          child: Container(
            width: 36,
            height: 36,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: AppColors.surface(context),
              border: Border.all(color: AppColors.border(context)),
            ),
            child: Icon(icon, color: AppColors.textPrimary(context), size: 18),
          ),
        ),
      ),
    );
  }

  /// Lateral de conversas passadas.
  Widget _buildDrawerConversas(BuildContext context) {
    return Drawer(
      backgroundColor: AppColors.bg(context),
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                  AppSpacing.lg, AppSpacing.lg, AppSpacing.lg, AppSpacing.sm),
              child: Row(
                children: [
                  Icon(PhosphorIcons.chatCircleDots,
                      color: AppColors.primary, size: 20),
                  const SizedBox(width: AppSpacing.sm),
                  Expanded(
                    child: Text('Conversas'.toUpperCase(),
                        style: AppTypography.headline(context)),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg),
              child: OutlinedButton.icon(
                onPressed: () {
                  Navigator.pop(context);
                  _novaConversa();
                },
                icon: const Icon(PhosphorIcons.notePencil, size: 18),
                label: Text('Nova conversa'.toUpperCase()),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.primary,
                  minimumSize: const Size.fromHeight(44),
                  side: BorderSide(color: AppColors.primary.withValues(alpha: 0.4)),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.zero),
                ),
              ),
            ),
            const SizedBox(height: AppSpacing.md),
            Expanded(child: _buildListaConversas(context)),
          ],
        ),
      ),
    );
  }

  Widget _buildListaConversas(BuildContext context) {
    if (_carregandoConversas) {
      return Center(
        child: SizedBox(
          height: 22,
          width: 22,
          child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primary),
        ),
      );
    }
    if (_erroConversas != null) {
      return Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(PhosphorIcons.cloudSlash,
                color: AppColors.textTertiary(context), size: 36),
            const SizedBox(height: AppSpacing.sm),
            Text(_erroConversas!,
                textAlign: TextAlign.center,
                style: AppTypography.caption(context)),
            const SizedBox(height: AppSpacing.md),
            TextButton(
              onPressed: _carregarConversas,
              child: Text('Tentar de novo'.toUpperCase()),
            ),
          ],
        ),
      );
    }
    if (_conversas.isEmpty) {
      return Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Center(
          child: Text(
            'Nenhuma conversa ainda. O que você perguntar fica salvo aqui.',
            textAlign: TextAlign.center,
            style: AppTypography.caption(context),
          ),
        ),
      );
    }
    // Mesma linguagem dos cards do app (_MenuRow da home): superfície
    // arredondada, ícone em quadrado com fundo da cor primária, título e
    // apoio embaixo.
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(
          AppSpacing.lg, 0, AppSpacing.lg, AppSpacing.lg),
      itemCount: _conversas.length,
      separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.sm),
      itemBuilder: (_, i) {
        final c = _conversas[i];
        final aberta = c.id == _conversaId;
        return Material(
          color: aberta
              ? AppColors.primary.withValues(alpha: 0.10)
              : AppColors.surface(context),
          borderRadius: BorderRadius.zero,
          child: InkWell(
            onTap: () {
              Navigator.pop(context);
              if (!aberta) _abrirConversa(c);
            },
            borderRadius: BorderRadius.zero,
            child: Container(
              padding: const EdgeInsets.symmetric(
                  horizontal: AppSpacing.md, vertical: AppSpacing.md),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.zero,
                border: Border.all(
                  color: aberta
                      ? AppColors.primary.withValues(alpha: 0.35)
                      : Colors.transparent,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: AppColors.primary.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.zero,
                    ),
                    child: Icon(PhosphorIcons.chatCircleText,
                        color: AppColors.primary, size: 20),
                  ),
                  const SizedBox(width: AppSpacing.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          c.titulo,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.bodyMedium(context),
                        ),
                        const SizedBox(height: 2),
                        // Texto único: em Row, data + contagem estouravam a
                        // largura da gaveta em títulos de duas linhas.
                        Text(
                          [
                            _dataRelativa(c.ultimaEm),
                            if (c.total > 0) '${c.total} mensagens',
                          ].where((s) => s.isNotEmpty).join(' • '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.tiny(context)
                              .copyWith(color: AppColors.textTertiary(context)),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'Apagar',
                    icon: Icon(PhosphorIcons.trash,
                        size: 18, color: AppColors.textTertiary(context)),
                    onPressed: () => _apagarConversa(c),
                    splashRadius: 20,
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  String _dataRelativa(DateTime? d) {
    if (d == null) return '';
    final local = d.toLocal();
    final agora = DateTime.now();
    final dias = DateTime(agora.year, agora.month, agora.day)
        .difference(DateTime(local.year, local.month, local.day))
        .inDays;
    String pad(int n) => n.toString().padLeft(2, '0');
    if (dias == 0) return 'Hoje às ${pad(local.hour)}:${pad(local.minute)}';
    if (dias == 1) return 'Ontem às ${pad(local.hour)}:${pad(local.minute)}';
    if (dias < 7) return 'Há $dias dias';
    return '${pad(local.day)}/${pad(local.month)}/${local.year}';
  }

  /// Tela vazia: cabeçalho compacto, o que a IA faz ("FAÇA POR MIM") e o
  /// que dá para perguntar ("PERGUNTE").
  Widget _buildEmptyState(BuildContext context) {
    final acoes = _acoes;
    final perguntas = _sugestoes;
    return ListView(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      // Embaixo, espaço do campo de digitar (que flutua sobre a lista): sem
      // isso a última pergunta ficava escondida atrás dele.
      padding: const EdgeInsets.fromLTRB(AppSpacing.lg, 84, AppSpacing.lg, 128),
      children: [
        const SizedBox(height: AppSpacing.lg),
        Row(
          children: [
            _moldura(context, PhosphorIcons.sparkle, lado: 48, tamanho: 24),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // "PRESTARE IA" já está na barra do topo.
                  Text('COMO POSSO AJUDAR?', style: AppTypography.headline(context)),
                  const SizedBox(height: 2),
                  Text('Pergunte ou peça para eu resolver.', style: AppTypography.caption(context)),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpacing.xxl),
        _rotuloSecao(context, 'FAÇA POR MIM'),
        // IntrinsicHeight + stretch: os dois cartões da linha ficam da mesma
        // altura quando um apoio quebra em duas linhas.
        for (var i = 0; i < acoes.length; i += 2) ...[
          if (i > 0) const SizedBox(height: 8),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [_cartaoAcao(context, acoes[i]), const SizedBox(width: 8), _cartaoAcao(context, acoes[i + 1])],
            ),
          ),
        ],
        const SizedBox(height: AppSpacing.xxl),
        _rotuloSecao(context, 'PERGUNTE'),
        Material(
          color: AppColors.surface(context),
          shape: Border.fromBorderSide(BorderSide(color: AppColors.border(context))),
          child: Column(
            children: [
              for (var i = 0; i < perguntas.length; i++) ...[
                if (i > 0)
                  Divider(height: 1, thickness: 1, indent: 56, color: AppColors.border(context)),
                _linhaPergunta(context, perguntas[i].$1, perguntas[i].$2),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildBubble(BuildContext context, _ChatMessage msg) {
    final isMe = msg.isUser;
    return Align(
      alignment: isMe ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: AppSpacing.md),
        constraints: BoxConstraints(
          // Bolha com card de confirmação precisa de mais largura: são linhas
          // rótulo/valor mais dois botões lado a lado.
          maxWidth: MediaQuery.of(context).size.width * (msg.acao != null ? 0.92 : 0.78),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!isMe) ...[
              Icon(PhosphorIcons.sparkle,
                  color: AppColors.primary, size: 18),
              const SizedBox(width: AppSpacing.sm),
            ],
            Flexible(
              child: Container(
                padding: const EdgeInsets.symmetric(
                    horizontal: 14, vertical: 10),
                decoration: BoxDecoration(
                  color: isMe ? AppColors.primary : AppColors.surface(context),
                  borderRadius: BorderRadius.zero,
                  border: isMe
                      ? null
                      : Border.all(color: AppColors.border(context)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (isMe && msg.anexo != null) ...[
                      ClipRRect(
                        borderRadius: BorderRadius.zero,
                        child: msg.anexo!['is_image'] == true && msg.anexo!['path'] != null
                            ? Image.file(
                                io.File(msg.anexo!['path']),
                                height: 140,
                                width: double.infinity,
                                fit: BoxFit.cover,
                              )
                            : Container(
                                padding: const EdgeInsets.all(10),
                                decoration: BoxDecoration(
                                  color: AppColors.onPrimary.withValues(alpha: 0.2),
                                  borderRadius: BorderRadius.zero,
                                ),
                                child: Row(
                                  children: [
                                    Icon(PhosphorIcons.filePdf, color: AppColors.onPrimary, size: 24),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        msg.anexo!['nome'] ?? 'Fatura Anexada',
                                        style: TextStyle(
                                          color: AppColors.onPrimary,
                                          fontWeight: FontWeight.bold,
                                          fontSize: 13,
                                        ),
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                      ),
                      const SizedBox(height: 8),
                    ],
                    // A resposta vem em markdown; sem o renderizador os
                    // asteriscos de **negrito** apareciam crus na tela.
                    // A do usuário é texto puro e não precisa passar por isso.
                    isMe
                        ? Text(
                            msg.texto,
                            style: AppTypography.body(context)
                                .copyWith(color: AppColors.onPrimary),
                          )
                        : RespostaFormatada(
                            texto: msg.texto,
                            estilo: AppTypography.body(context).copyWith(
                              color: AppColors.textPrimary(context),
                            ),
                          ),
                    if (msg.acao != null) ...[
                      const SizedBox(height: AppSpacing.md),
                      _buildCardAcao(context, msg),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Card de confirmação: mostra os dados que o assistente resolveu e só
  /// executa depois do toque. Enquanto ninguém confirma, nada foi gravado.
  Widget _buildCardAcao(BuildContext context, _ChatMessage msg) {
    final acao = msg.acao!;
    final resolvido = msg.resultado != null;

    return Container(
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: AppColors.bg(context),
        borderRadius: BorderRadius.zero,
        border: Border.all(
          color: resolvido
              ? (msg.resolvidaComSucesso
                  ? AppColors.success
                  : AppColors.border(context))
              : AppColors.primary.withValues(alpha: acao.confirmavel ? 0.4 : 0.25),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                resolvido
                    ? (msg.resolvidaComSucesso
                        ? PhosphorIcons.checkCircle
                        : PhosphorIcons.xCircle)
                    // Confirmável pede decisão; informativo é só atalho.
                    : (acao.confirmavel
                        ? PhosphorIcons.warningCircle
                        : (acao.tipo == 'pagamento'
                            ? PhosphorIcons.creditCard
                            : PhosphorIcons.arrowRight)),
                size: 18,
                color: resolvido
                    ? (msg.resolvidaComSucesso
                        ? AppColors.success
                        : AppColors.textTertiary(context))
                    : AppColors.primary,
              ),
              const SizedBox(width: AppSpacing.sm),
              Flexible(
                child: Text(
                  acao.titulo,
                  style: AppTypography.captionMedium(context)
                      .copyWith(color: AppColors.textPrimary(context)),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          ...acao.itens.map(
            (i) => Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 92,
                    child: Text('${i.rotulo}:',
                        style: AppTypography.caption(context)),
                  ),
                  Expanded(
                    child: Text(
                      i.valor,
                      style: AppTypography.captionMedium(context)
                          .copyWith(color: AppColors.textPrimary(context)),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          if (resolvido)
            Text(
              msg.resultado!,
              style: AppTypography.caption(context).copyWith(
                color: msg.resolvidaComSucesso
                    ? AppColors.success
                    : AppColors.textTertiary(context),
              ),
            )
          else if (acao.confirmavel)
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed:
                        msg.confirmando ? null : () => _cancelarAcao(msg),
                    child: Text('Cancelar'.toUpperCase(),
                        style: AppTypography.caption(context)),
                  ),
                ),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: ElevatedButton(
                    onPressed:
                        msg.confirmando ? null : () => _confirmarAcao(msg),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.brand,
                      foregroundColor: AppColors.onBrand,
                    ),
                    child: msg.confirmando
                        ? SizedBox(
                            height: 16,
                            width: 16,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: AppColors.onBrand),
                          )
                        : const Text('Confirmar'),
                  ),
                ),
              ],
            )
          else
            // Card informativo: atalhos que agem só no app (copiar, abrir
            // link, abrir tela). Empilhados porque os rótulos são longos.
            ...acao.botoes.map(
              (b) => Padding(
                padding: const EdgeInsets.only(bottom: AppSpacing.xs),
                child: SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    onPressed: () => _acionarBotao(b),
                    icon: Icon(_iconeBotao(b.efeito), size: 16, color: AppColors.onBrand),
                    label: Text(b.rotulo.toUpperCase(),
                        style: AppTypography.caption(context)
                            .copyWith(color: AppColors.onBrand)),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.brand,
                      foregroundColor: AppColors.onBrand,
                      alignment: Alignment.centerLeft,
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildTypingBubble(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: AppSpacing.md),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          color: AppColors.surface(context),
          borderRadius: BorderRadius.zero,
          border: Border.all(color: AppColors.border(context)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: AppColors.primary,
              ),
            ),
            const SizedBox(width: AppSpacing.sm),
            Text('Pensando...', style: AppTypography.caption(context)),
          ],
        ),
      ),
    );
  }

  Widget _buildAnexoPreview(BuildContext context) {
    if (_anexoPendente == null) return const SizedBox.shrink();
    final isImage = _anexoPendente!['is_image'] == true;
    final path = _anexoPendente!['path'] as String?;
    final nome = _anexoPendente!['nome'] ?? 'Arquivo';
    final kb = _anexoPendente!['tamanho_kb'] ?? 0;

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.surface(context),
        borderRadius: BorderRadius.zero,
        border: Border.all(color: AppColors.primary.withValues(alpha: 0.35), width: 1.5),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.zero,
            child: isImage && path != null
                ? Image.file(
                    io.File(path),
                    width: 38,
                    height: 38,
                    fit: BoxFit.cover,
                  )
                : Container(
                    width: 38,
                    height: 38,
                    color: AppColors.warning.withValues(alpha: 0.15),
                    child: Icon(PhosphorIcons.filePdf, color: AppColors.warning, size: 22),
                  ),
          ),
          const SizedBox(width: 10),
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  nome,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTypography.caption(context).copyWith(fontWeight: FontWeight.bold),
                ),
                Text(
                  '$kb KB • Fatura pronta para envio',
                  style: AppTypography.tiny(context).copyWith(color: AppColors.primary),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          GestureDetector(
            onTap: () => setState(() => _anexoPendente = null),
            child: Container(
              padding: const EdgeInsets.all(4),
              decoration: BoxDecoration(
                color: AppColors.border(context).withValues(alpha: 0.5),
                shape: BoxShape.circle,
              ),
              child: Icon(PhosphorIcons.x, size: 14, color: AppColors.textPrimary(context)),
            ),
          ),
        ],
      ),
    );
  }

  /// Campo flutuante moderno — borda nítida de alto contraste no light mode
  /// e visual elegante com destaque suave de foco.
  Widget _buildInput(BuildContext context) {
    final isFocused = _campoFoco.hasFocus;
    const raio = 0.0;

    final Color bgColor = AppColors.surface(context);

    final Color borderColor = isFocused
        ? AppColors.primary
        : (AppColors.border(context)); // Borda perfeitamente visível e nítida no light mode

    final double borderWidth = isFocused ? 1.5 : 1.2;

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        AppSpacing.lg,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildAnexoPreview(context),
          Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(raio),
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(raio),
              clipBehavior: Clip.antiAlias,
              child: BackdropFilter(
                filter: ImageFilter.blur(sigmaX: 12, sigmaY: 12),
                child: Container(
                  decoration: BoxDecoration(
                    color: bgColor,
                    borderRadius: BorderRadius.circular(raio),
                    border: Border.all(
                      color: borderColor,
                      width: borderWidth,
                    ),
                  ),
                  padding: const EdgeInsets.fromLTRB(AppSpacing.sm, 6, 6, 6),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      // Botão de Anexo (Foto / Arquivo / PDF)
                      GestureDetector(
                        onTap: _isSending ? null : _abrirMenuAnexo,
                        child: Container(
                          padding: const EdgeInsets.all(8),
                          decoration: const BoxDecoration(
                            color: Colors.transparent,
                            shape: BoxShape.circle,
                          ),
                          child: Icon(
                            PhosphorIcons.paperclip,
                            color: _anexoPendente != null
                                ? AppColors.primary
                                : AppColors.textTertiary(context),
                            size: 22,
                          ),
                        ),
                      ),
                      const SizedBox(width: 2),
                      Expanded(
                        child: TextField(
                          controller: _msgController,
                          focusNode: _campoFoco,
                          textCapitalization: TextCapitalization.sentences,
                          textInputAction: TextInputAction.send,
                          minLines: 1,
                          maxLines: 4,
                          style: AppTypography.body(context),
                          onSubmitted: (_) => _enviar(),
                          decoration: InputDecoration(
                            hintText: _anexoPendente != null
                                ? 'Descreva a fatura (ou envie)'
                                : 'Pergunte algo',
                            hintStyle: AppTypography.body(context)
                                .copyWith(color: AppColors.textTertiary(context)),
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            filled: false,
                            isDense: true,
                            contentPadding:
                                const EdgeInsets.symmetric(vertical: 12),
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      // Ditado: enche o campo, não envia. Quem revisa é o usuário.
                      GestureDetector(
                        onTap: _isSending ? null : _alternarVoz,
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: _ouvindo
                                ? AppColors.error.withValues(alpha: 0.15)
                                : Colors.transparent,
                          ),
                          child: Icon(
                            _ouvindo ? PhosphorIcons.microphoneFill : PhosphorIcons.microphone,
                            color: _ouvindo ? AppColors.error : AppColors.primary,
                            size: 22,
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      // Só habilita com texto ou anexo; vazio fica apagado.
                      ValueListenableBuilder<TextEditingValue>(
                        valueListenable: _msgController,
                        builder: (context, valor, _) {
                          final podeEnviar = !_isSending &&
                              (valor.text.trim().isNotEmpty ||
                                  _anexoPendente != null);
                          return GestureDetector(
                            key: const ValueKey('chat_ia_enviar'),
                            onTap: podeEnviar ? () => _enviar() : null,
                            // Ação principal da tela: amarelo da marca quando
                            // há o que enviar; sem isso, apagado e sem toque.
                            child: Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: podeEnviar
                                    ? AppColors.brand
                                    : (_isSending
                                        ? AppColors.brand.withValues(alpha: 0.5)
                                        : AppColors.border(context)),
                              ),
                              child: Icon(PhosphorIcons.paperPlaneRight,
                                  color: podeEnviar || _isSending
                                      ? AppColors.onBrand
                                      : AppColors.textTertiary(context),
                                  size: 20),
                            ),
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
