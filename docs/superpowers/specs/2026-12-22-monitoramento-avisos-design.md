# Monitoramento: avisar na hora

**Estado:** caminho escolhido pelo dono em 22/12/2026, com autorização para seguir até o código testado.
Publicar, alterar o banco de produção e baixar arquivos continuam pedindo o ok dele.

## Para quê

Quem tem câmera em condomínio grava e olha depois. O Monitoramento passa a chamar o porteiro quando algo pede ação:
poucos avisos, cada um com foto e o que fazer.

```
⚠ 23:42  Pessoa na Piscina (fechada desde 22:00)
[foto]   [Está tudo certo]  [Registrar ocorrência]
```

Dá certo se o porteiro confia no aviso. Dá errado se ele toca toda hora: na dúvida, não avisa.

## Caminhos considerados

1. **Avisar na hora** (escolhido): regras simples, avisos raros, sem depender de saber quem é a pessoa.
2. **Investigar depois** (linha do tempo e busca): exige gravar pessoas o dia todo; mais risco de LGPD e custo.
3. **Mapa 3D como tela principal**: bonito para vender, mas exige um molde por condomínio.

Onde a imagem é analisada:

- **Na própria câmera IP** (escolhido): Intelbras/Dahua e Hikvision já detectam pessoa e mandam o evento pela rede. O
  agente do condomínio escuta 24 h, sem navegador aberto e sem pesar no PC.
- **No console** (só terminal facial e webcam): continua valendo com o porteiro em outra tela; para com o console fechado.
- Na nuvem: vídeo saindo do condomínio o dia todo. Descartado (custo, internet, LGPD).

## Regras

| Aviso | Quando | Padrão |
|---|---|---|
| Pessoa em área fechada | Pessoa vista na câmera ligada a uma área social, fora da grade de horários, com 15 min de tolerância depois de fechar. Área sem horário cadastrado nunca avisa. | ligado quando a câmera tem área |
| Alguém parado | Pessoa na câmera sem interrupção por `parado_seg` (30 a 1800 s), dentro da faixa de horário da regra | desligado; 120 s, 22:00 às 06:00 |
| Câmera sem imagem | 2 min sem resposta. Fecha sozinho quando volta. | ligado para câmera IP |
| Carona | Câmera IP com linha de cruzamento apontada para uma passagem: em 12 s, houve acesso liberado no facial ligado a ela e cruzaram mais pessoas do que acessos | desligado; experimental |

- Um aviso aberto por câmera e tipo. A mesma situação só atualiza a hora do aviso aberto.
- "Está tudo certo" e "Registrar ocorrência" silenciam câmera + tipo por 30 min.
- Aberto e sem leitura nova há 30 min: a próxima leitura encerra como "sem resposta" e abre outro.
- A hora que vale é a do servidor, no fuso de Brasília. Quem lê manda durações, não horários.

## Peças

**API** (`apps/api/src/app/monitoramento/avisos/`), única dona das regras:
- `Monitoramento_Cameras`: tipo `ip`, `facial` ou `webcam` (no máximo uma de cada das duas últimas por condomínio), nome,
  marca, endereço, canal, usuário, senha cifrada (`encryptSecret`), área, facial da passagem, regras, estado.
- `Monitoramento_Avisos`: câmera, tipo, texto, foto, datas, quem resolveu e como, ocorrência gerada. `chave_aberta` única
  impede aviso duplicado com duas réplicas ou dois consoles.
- Leitura recebida: `{ pessoa, ha_ms, cruzou?, sem_imagem_ms? }`; resposta: `{ aviso, quer_foto }`. A foto só sobe quando
  um aviso nasceu.
- Console: portaria e síndico veem e resolvem; só síndico cadastra câmera e muda regra. A senha nunca volta ao navegador.
- Agente: só o token do condomínio inteiro. As câmeras vão no poll só para quem declara `cameras`, com teto de 800 ms.
- `monitoramento:aviso` na sala da portaria; o console também consulta a cada 60 s (rede de segurança e síndico).
- Retenção de 30 dias para aviso e foto. A ocorrência leva uma cópia da foto e segue a regra dela.

**Agente** (`src/core/cameras.js`, `src/drivers/camera-ip.js`): um ouvinte por câmera, reconexão com espera crescente,
presença com 10 s de tolerância, foto pela própria câmera, `/liveview?camera=ID` e `/snapshot?camera=ID` no servidor local.
Falha de câmera nunca atrasa comando de porta.

**Console**: avisos com som em qualquer tela (`avisos-monitoramento.component`), vigia do facial e da webcam fora da
página (`vigia.service`, 1 leitura por segundo, relógio em worker para não dormir com a aba escondida), seção "Câmeras e
avisos" e histórico na página do Monitoramento.

## Fora desta entrega

Nome da pessoa no aviso, aviso no celular do síndico, vídeo da câmera IP fora do computador do agente, animais, gravação.

## Limites que o cliente precisa saber

- Na câmera IP, a detecção de pessoa (e a linha, para carona) é ligada na instalação, na tela da própria câmera.
- "Parado" na câmera IP mede presença contínua de alguém, não da mesma pessoa. Portão com fluxo constante avisaria à toa:
  por isso a regra nasce desligada e só à noite.
- Carona só foi testada com aparelho simulado.
