# Alarme de plantão que acorda, com "Ciente" — plano de implementação

> Execução: 4 frentes paralelas (subagentes), cada uma no seu worktree, juntadas no branch
> `feat/autonomia-24h`. Nada é publicado; SQL não é aplicado no RDS.

**Spec (autoridade):** `docs/superpowers/specs/2026-12-11-alarme-plantao-ciente-design.md` (abordagem A,
seções 5.1–5.8, testes na seção 8). Leia a spec inteira antes de começar; este plano só fixa o que a spec
deixou para o construtor e as fronteiras entre as frentes.

**Base:** commit `c2f30ac0` (esquema Prisma + SQL já feitos: `Plantao_Alarmes`, `Plantao_Alarmes_Toques`,
`Users_Devices.alarme_versao/alarme_pronto/alarme_critico`). **Ninguém edita `prisma/schema.prisma` nem o
SQL.** Rodar `DATABASE_URL=mysql://x:y@localhost:3306/z npx prisma generate --schema=prisma/schema.prisma`
dentro de `click-cond-web` do próprio worktree antes dos testes (o cliente vai para
`apps/api/src/app/prisma/generated`, ignorado pelo git).

## Decisões do dono (D1–D8) — tomadas pelo controlador com a carta branca da madrugada

- D1 tempos da spec (60 s por pessoa, até 3 pessoas, 3 min de "todos") — aceitos.
- D2 e-mail só no "todos"; o legado (app sem alarme) continua recebendo push + e-mail na hora.
- D3 Ciente exige desbloquear o celular.
- D4 os outros responsáveis veem o nome de quem assumiu.
- D5 **"Porta aberta" NÃO toca como alarme**: continua aviso comum (o `avisar` de hoje). Alarme só para
  pânico, porta violada, voz fora e emergência.
- D6 som próprio gerado por nós (sem licença de terceiros), ~25 s, receita abaixo.
- D7 depois de `esgotado`, só `logger.error`.
- D8 AlarmKit: fora desta leva.
- **Time Sensitive no iPhone:** NÃO adicionar o entitlement em `Click.entitlements` (quebraria a assinatura
  do `fastlane match` até o dono habilitar a capacidade no App ID). O payload já leva
  `interruption-level: time-sensitive`; sem o entitlement o iOS entrega como `active`. Passo do dono.
- Critical Alerts: constante `ALARME_CRITICO_LIBERADO = false` no código.

## Comandos

- API: em `click-cond-web`: `npx jest -c apps/api/jest.config.cts <caminho>`;
  `npx tsc -p apps/api/tsconfig.app.json --noEmit` e `npx tsc -p apps/api/tsconfig.spec.json --noEmit`.
- Console: `npx jest -c apps/portaria-web/jest.config.ts <caminho>`;
  `npx tsc -p apps/portaria-web/tsconfig.app.json --noEmit`.
- App: em `click-cond-app/click-cond-app`: `flutter pub get`, `flutter test <arquivo>`, `flutter analyze <pastas tocadas>`.
- Testes da API usam o banco falso do projeto (procure `MODELOS`/`PADROES`/`RELACOES`); acrescente os
  modelos novos lá quando precisar.

## Fronteira API: frente A (núcleo) × frente B (rotas e console)

A frente A implementa **toda a regra** em `apps/api/src/app/plantao/alarme-plantao.service.ts`
(classe `AlarmePlantaoService`) + `alarme-regras.ts` + `alarme-cargas.ts`. A frente B só chama esta
interface (nos testes dela, mock). Assinaturas exatas:

```ts
export type MotivoAlarme = 'alarme' | 'voz_fora' | 'emergencia' | 'teste';
export type EstadoAlarme = 'tocando' | 'ciente' | 'encerrado';
export interface AlarmeDetalhe {
  id: number; motivo: MotivoAlarme; titulo: string; corpo: string; condominio: string;
  criado_em: string;            // ISO
  estado: EstadoAlarme; ciente_nome: string | null; encerrado_motivo: string | null;
  sou_alvo_agora: boolean; repeticoes: number;
}
export interface AlarmeDoDia extends AlarmeDetalhe {
  toques: Array<{ id_user: number; nome: string | null; passo: number; canal: string; resultado: string; criado_em: string }>;
}
export type Negado = { ok: false; motivo: 'nao_existe' | 'proibido' | 'encerrado' | 'ja_ciente' | 'nao_e_a_vez' | 'teto' | 'nao_responsavel'; ciente_nome?: string | null };

class AlarmePlantaoService {
  acionar(e: { idCondominio: number; motivo: Exclude<MotivoAlarme, 'teste'>; chave: string; titulo: string; corpo: string;
               origem?: { tipo: 'guarita_alerta' | 'chamada'; id: number } }, agora?: Date)
    : Promise<'tocando' | 'legado' | 'absorvido' | 'sem_responsavel' | 'erro'>;
  rodada(agora?: Date): Promise<void>;                       // laço de TICK_MS, com executarComLock
  detalhe(id: number, idUser: number): Promise<AlarmeDetalhe | Negado>;          // nao_existe | proibido
  ciente(id: number, idUser: number): Promise<{ ok: true } | Negado>;            // proibido | ja_ciente(+nome) | encerrado | nao_existe
  naoPosso(id: number, idUser: number): Promise<{ ok: true } | Negado>;          // nao_e_a_vez | proibido | encerrado | nao_existe
  abertosDoUsuario(idUser: number, agora?: Date): Promise<AlarmeDetalhe[]>;      // últimas 24 h em que foi alcançado
  teste(idUser: number, agora?: Date): Promise<{ ok: true; id: number } | Negado>; // nao_responsavel | teto (3/h)
  meuPlantao(idUser: number): Promise<{ responsavel: boolean; alarmes: boolean }>;
  doDia(idCondominio: number, agora?: Date): Promise<AlarmeDoDia[]>;             // console: alarmes das últimas 24 h
  resolverPorOrigem(tipo: 'guarita_alerta', id: number, quem: string): Promise<void>;
  cancelarPorChave(idCondominio: number, chave: string, texto: string): Promise<void>;
}
```

"Pode ver/confirmar" (403 fora disso) = está em `Plantao_Alarmes_Toques` do alarme **ou** é síndico atual
do condomínio (`Sindicos`/`is_sindico = 1`, como `ResponsaveisService` já verifica). O `teste` cria
`motivo = 'teste'` só para o próprio usuário, sem cascata (toca só ele, encerra `esgotado` após o
primeiro passo).

### Frente A — núcleo (`feat/alarme-api`)

Arquivos: `plantao/alarme-regras.ts`, `plantao/alarme-cargas.ts`, `plantao/alarme-plantao.service.ts`
(+ specs), `notifications/notifications.service.ts` (`enviarAlarme`, ttl opcional em `enviarDados`),
`plantao/alerta-plantao.service.ts` (vira fachada: `avisar` chama `acionar` para os motivos de alarme e
cai no legado de hoje se `acionar` lançar; **"porta aberta" (D5) continua no caminho de hoje**),
`plantao/vigia-voz.service.ts` (batimento volta → `cancelarPorChave`), `guarita/guarita-eventos.service.ts`
(`marcarVisto` → `resolverPorOrigem`; passar `origem` no aviso), central (`central.service.ts`, visto →
`resolverPorOrigem`), `interfone/interfone-ia-alerta.service.ts` e `interfone-ia.service.ts`
(emergência: `PASSO_ESPERA` com chamada; responsável atendeu → ciente automático `origem = chamada`),
`plantao/plantao.module.ts` (providers/exports; o laço inicia em `onModuleInit` com `setInterval(TICK_MS)`
e para em `onModuleDestroy`, no molde de `vigia-voz.service.ts`). Testes: toda a lista "Unitários (API)"
da spec seção 8, menos "Registro do aparelho".

### Frente B — rotas, registro do aparelho e console (`feat/alarme-rotas`)

- `plantao/plantao-app.controller.ts` (`@Controller('plantao')`, `@UseGuards(UsuarioAppGuard)`, molde de
  `interfone/interfone-app.controller.ts`): as 6 rotas da spec 5.4. Mapeamento: `nao_existe`→404,
  `proibido`/`nao_responsavel`→403, `ja_ciente`→409 `{motivo, ciente_nome}`, `nao_e_a_vez`→409,
  `encerrado`→410, `teto`→429. Registrar o controller em `plantao.module.ts` (só a linha `controllers`).
- Registro do aparelho: `auth/mobile-auth.controller.ts` + `mobile-auth.service.ts` aceitam e gravam
  `alarme_versao` (int ≥ 0), `alarme_pronto` (0/1), `alarme_critico` (0/1) no mesmo POST que já leva
  `interfone_versao`; ausentes = não mexe (app antigo).
- Console (portaria-web): na seção "Responsáveis de plantão" de
  `configuracoes/interfone/interfone-config.component.*`, por responsável: "Alarme: pronto" /
  "Alarme: falta permissão no celular" / "App antigo: só aviso comum" / "Sem app". A API que já lista os
  responsáveis (`ResponsaveisService.listar`/controller do console) passa a devolver
  `alarme_estado: 'pronto' | 'falta_permissao' | 'app_antigo' | 'sem_app'` (de `Users_Devices`: algum
  aparelho com `alarme_versao>=1 && alarme_pronto=1` → pronto; `alarme_versao>=1` → falta_permissao;
  algum aparelho → app_antigo; nenhum → sem_app). E uma lista "Alarmes de hoje" (rota do console
  `GET .../plantao/alarmes-do-dia` no controller do console que já existe para responsáveis, chamando
  `AlarmePlantaoService.doDia`), com linha do tempo simples (quem tocou, quando, quem deu Ciente).
  Tema Prestare Dark, como o resto da seção.

## Frente C1 — app Flutter + Android (`feat/alarme-app`)

Spec 5.7 (rotear o push, Android, tela `AlarmePlantaoPage`, "Testar alarme", registro com
`alarme_versao: 1`, `alarme_pronto`). Constante `kAlarmeVersaoApp = 1`. Rotas da API exatamente as da
spec 5.4 (`/plantao/...`). Arquivos novos em `lib/services/plantao/` e `lib/pages/plantao/` (ou o padrão
de pastas que o app já usa). Android nativo: MethodChannel `prestare/alarme` no `MainActivity.kt`; som
`android/app/src/main/res/raw/alarme_plantao.ogg`. Não mexer em `ios/` (é da frente C2), exceto o que o
Flutter exigir automaticamente. Não subir versão do `pubspec.yaml` (o controlador decide).

## Frente C2 — iPhone nativo (`feat/alarme-ios`)

Spec 5.7 parte iPhone: categoria `PLANTAO_ALARME` no `AppDelegate.swift` com ações `CIENTE`
(`.authenticationRequired`) e `NAO_POSSO`; handler nativo em `userNotificationCenter(_:didReceive:)` que
repassa ao `super` o que não é desta categoria; POST na API com a sessão do Keychain (mover o helper
`ler()`/`post(...)` de `CardIntents.swift` para um arquivo compartilhado pelos dois alvos, sem quebrar o
widget); som `ios/Runner/alarme_plantao.caf` incluído no bundle (project.pbxproj). Sem entitlement novo
(ver decisões). Sem Mac: validar o que der (sintaxe por leitura cuidadosa, `plutil` não existe no
Windows); escrever no relatório o que só a bancada/Xcode confirma.

## Som (D6) — receita comum

```
ffmpeg -f lavfi -i "sine=frequency=880:duration=0.25,apad=pad_dur=0.1" -f lavfi -i "sine=frequency=660:duration=0.25,apad=pad_dur=0.4" \
  -filter_complex "[0][1]concat=n=2:v=0:a=1,aloop=loop=24:size=2e9,atrim=0:25,volume=0.9" <saída>
```
Android: `.ogg` (libvorbis). iPhone: `.caf` (`-c:a pcm_s16le -ar 22050 -ac 1`, < 30 s).

## Regras de todas as frentes

- Responder/escrever em pt-BR; comentários curtos no estilo do código existente.
- TDD: teste falhando primeiro. Commits pequenos no próprio branch, terminando com
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Nada de push, deploy, SQL no banco, Docker ou banco local. Não criar subagentes.
- Não mudar o comportamento de quem tem app antigo (`alarme_versao = 0`): recebe exatamente o de hoje.
- A IA nunca abre o portão; o alarme não abre nada.
