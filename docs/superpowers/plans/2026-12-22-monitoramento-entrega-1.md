# Monitoramento, entrega 1 (quem é + clique) — plano

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Execução nativa, na mesma sessão (regra do dono: um agente por vez).

**Goal:** a tela diz quem está em cada câmera (facial e webcam) e um clique abre a câmera que melhor mostra o rosto.

**Architecture:** rastros por câmera no navegador; o nome vem do evento do facial (socket) ou de uma busca na coleção do condomínio (API nova, desligada de fábrica). Nenhuma imagem é gravada.

**Tech Stack:** Angular 20 (signals), NestJS, Prisma/MySQL, Rekognition em sa-east-1, three.

**Spec:** `docs/superpowers/specs/2026-12-22-monitoramento-quem-e-design.md`

## Global Constraints

- Rosto ≥ 80 px; 97 = nome; 92 a 97 = "Provável"; dois cadastros diferentes a menos de 2 pontos = "Não identificado".
- 3 consultas por aparição, 2 s entre elas, só com rosto melhor. 500/condomínio/dia e 3.000/dia no total, separados da conferência de fotos.
- JPEG até 200 KB, só em memória; `@SkipAudit`; nunca em log.
- Rastro acaba após 3 s; melhor momento some 60 s depois da saída; evento do facial com mais de 10 s é ignorado.
- O nome nunca abre porta nem bloqueia. Coleção só em sa-east-1; trava de ambiente mantida.
- Nada é publicado sem o ok do dono; o molde do quarto nunca vai para o git.

## Review Focus

- Condomínio com mais de um facial: a tela não sabe qual está mostrando, então o evento não dá nome (T2, T4).
- Duas pessoas se cruzando: o nome não pode pular de uma para a outra (T3).
- Consentimento revogado com o índice atrasado: não mostra o nome (T1).
- Resposta da nuvem que chega depois de a pessoa sair: descartada (T4).
- API antiga, sem a rota nova: a tela continua funcionando e mostra "Pessoa" (T5).

### Task 1: busca na nuvem (API)
**Files:** Create `apps/api/src/app/monitoramento/{identificar.service,identificar.controller,monitoramento.module}.ts` + specs, `prisma/sql/2026-12-22-monitoramento-identificar.sql`; Modify `schema.prisma` (`Condominios.monitoramento_identificar String? VarChar(500)`: null = desligado, `todos`, ou lista `morador:12,pessoa:7` do piloto), `colecao-rekognition.ts` (`buscar(nome, jpeg, limiar = LIMIAR_DUPLICADO)`), `rostos-colecao.service.ts` (`podeSerReconhecida(tipo, id, idCondominio): Promise<boolean>`), `foto-qualidade.service.ts` (`reservarAoVivo(idCondominio): Promise<boolean>`), `app.module.ts`.
**Produces:** `GET condominios/:id/monitoramento/identificar → { ligado }`; `POST … { foto: dataUrl } → { estado: 'certo'|'provavel'|'nao_identificado'|'indisponivel', pessoa?: { chave, nome, unidade, tipo } }`.
- [ ] Testes: desligado não chama a Amazon; 97,1/95/91; ambíguo; mesma pessoa em dois cadastros não é ambíguo; revogado; fora do piloto; teto; outro condomínio 403; morador 403; > 200 KB 400.
- [ ] Implementar, rodar, commit.

### Task 2: aviso do facial (API)
**Files:** Modify `facial.service.ts` (após gravar em `registrarEvento`); Create `facial/aviso-reconhecido.ts` + spec.
**Produces:** socket `acesso:reconhecido` na sala da portaria: `{ id_device, unico, em, pessoa }`, só `origem = 'facial'`, `entrada`/`saida`, até 10 s. Falha nunca atrapalha o registro.
- [ ] Testes, implementar, commit.

### Task 3: rastros (web)
**Files:** Create `monitoramento/rastros.ts` + spec. **Produces:** `class Rastros { ler(camera, rostos, corpos, agora): { chegaram, sairam }; soltar(camera); lista: Rastro[] }`.
- [ ] Testes: mesmo id andando; cruzar; sumir 2 s e voltar; acabar em 3 s; de costas e depois de frente mantém o id.

### Task 4: identidades e melhor rosto (web)
**Files:** Create `monitoramento/{identidades,recorte-rosto,agora-no-local}.ts` + specs. **Produces:** `class Identidades`, `recortarRosto`, `agoraNoLocal(rastros, identidades, cena)`, `melhorCamera(pessoa, atual, agora)`.
- [ ] Testes das regras de consulta, evento do facial, união entre câmeras e troca de câmera em 1,5 s.

### Task 5: tela
**Files:** Create `monitoramento/rosto-painel.component.ts`; Modify página, `visao-3d.component.ts` (saída `pessoa`), `palco-3d.ts` (`pessoaEm(x, y): Ponto | null`), `cena.ts` (`noQuadroDaCamera`).
- [ ] Lista, painel com zoom, clique no 3D (arrastar não conta), Esc, teclado; testes; build; conferência no navegador.
