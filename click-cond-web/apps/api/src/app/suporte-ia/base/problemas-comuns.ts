/** Base de conhecimento da IA de suporte — problemas comuns na portaria e o que fazer. */
export const BASE_PROBLEMAS_COMUNS = `
# Problemas comuns e o que fazer

## Facial não reconhece a pessoa
Confira nesta ordem:
1. A pessoa está liberada agora? Veja no menu Visitantes (ou Prestadores) o status, o período ("Liberado a partir de" / "Liberado até") e os dias permitidos. Fora do período ou do dia, o facial não abre.
2. Tem foto do rosto? Sem foto não há reconhecimento facial. A foto precisa ser de frente, com boa luz, sem óculos escuros, boné ou máscara.
3. O cadastro já foi para o aparelho? Na ficha aparece "Facial sincr." quando foi enviado; "Facial pend." quando ainda está pendente. Depois de cadastrar, espere cerca de 1 minuto.
4. O aparelho está online? Se o facial ou o agente estiver offline, nenhum cadastro novo chega ao aparelho.
Para liberar agora, use o PIN ("Validar PIN") ou libere manualmente pelo console e abra o portão pelo meio de sempre. Se a foto estiver ruim, tire outra pela "Câmera facial".

## Terminal facial offline
1. Veja se o aparelho está ligado (tela acesa) e com o cabo de rede conectado.
2. Se faltou energia, espere 2 a 3 minutos depois que voltar.
3. Não desligue nem reinicie o aparelho à toa; se continuar offline, chame o atendente: o suporte da Prestare consegue testar a comunicação e reiniciar o aparelho a distância quando o agente está online.

## Agente offline (PC da portaria)
O agente Prestare roda no computador da portaria e faz a ponte entre a nuvem e os aparelhos (facial, catraca).
Quando ele fica offline, cadastros novos e exclusões não chegam aos aparelhos; as entradas ficam guardadas e sobem quando ele volta.
1. Confira se o computador da portaria está ligado. Não desligue esse computador no fim do turno.
2. Confira se ele tem internet (abra um site qualquer nele).
3. Se o computador reiniciou, espere 2 a 3 minutos: o agente sobe sozinho.
4. Se continuar offline, chame o atendente da Prestare.

## Interfone não toca no console
O navegador bloqueia o som até a pessoa clicar na página.
1. Clique uma vez em qualquer lugar do console ou no aviso "Clique para ativar o som do interfone".
2. Deixe o console aberto em uma aba (pode ficar atrás de outras janelas, mas não feche).
3. Confira o volume do computador e da caixa de som ou fone.
4. Se o console ficou muito tempo parado, recarregue a página (F5) e clique na tela de novo.

## Console travado, lento ou com tela em branco
1. Recarregue a página: tecla F5 (ou Ctrl+Shift+R para recarregar sem cache).
2. Confira a internet do computador.
3. Se pediu login de novo, entre com o seu e-mail e senha.
4. Se uma tela continuar mostrando erro, diga em qual tela e o que aparece escrito; se precisar, chame o atendente.
Recarregar não apaga cadastros já salvos.

## PIN do visitante não funciona
A mensagem do "Validar PIN" diz o motivo:
- "Código inválido ou visita não agendada/já encerrada": confira os 6 dígitos; o convite pode ter sido cancelado ou já usado até o fim.
- "O período de validade deste código já expirou": o convite venceu. O morador precisa criar um novo convite no app, ou a portaria libera pela aba "Já cadastrado" com a autorização do morador.
- "ainda não iniciou": o convite começa mais tarde (veja o horário com o morador).
- "Entrada não permitida no dia de hoje": o convite não vale neste dia da semana.
- "bloqueado no condomínio": a pessoa foi bloqueada; não libere sem falar com a administração.
- "não foi autorizada pelo morador ou portaria": falta a autorização; peça ao morador.
Na ficha do visitante, "PIN expirado" mostra que o PIN venceu.

## Morador não recebe a notificação do app
1. Confirme que o morador está cadastrado na unidade certa e já entrou no app Prestare pelo menos uma vez.
2. Peça para ele conferir se as notificações do app estão permitidas no celular e se o app está atualizado.
3. Economia de bateria e modo "não perturbe" podem segurar as notificações; abrir o app atualiza tudo.
4. Se o sistema mostrar "Ninguém da unidade foi avisado" ou "Ninguém tem o app — interfone", ligue para a unidade pelo interfone.
5. Se nenhum morador recebe nada, chame o atendente.

## Cadastro salvo na unidade errada
Encomenda: na linha, "Corrigir unidade". Visitante: abra a ficha e edite o apartamento, ou crie uma "Nova Visita" para a unidade certa.
`;
