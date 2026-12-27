# 3D por condomínio, entrega 1: protegido, como módulo — Implementation Plan

> Executar em sequência nesta sessão (superpowers:executing-plans). O dono aprovou o projeto e pediu para seguir sem pausas.

**Goal:** cada condomínio com o módulo contratado abre o próprio molde 3D em produção, e ninguém mais o vê.

**Architecture:** o molde (cena, malha, textura) fica em `moldes-3d/<id>/` no bucket privado e só sai pela API, com a
conferência do Monitoramento mais o módulo. O CRM liga o módulo e envia o molde. O console troca entre "Câmeras" e "3D".

**Tech Stack:** NestJS + Prisma + S3, Angular (console e CRM), Jest.

**Spec:** `docs/superpowers/specs/2026-12-27-monitoramento-3d-por-condominio-design.md`

## Global Constraints
- Módulo nasce desligado (`Condominios.monitoramento_3d` TINYINT 0). SQL só acrescenta e vai ANTES do deploy.
- Nada do quarto do dono no git nem em endereço público. Nenhuma variável nova no EB.
- Desligar o módulo esconde e guarda; não apaga o molde.
- Trocar de botão nunca derruba as câmeras nem os avisos.

## Review Focus
- Molde enviado pela metade (falha no meio): o condomínio continua com o anterior ou sem nenhum, nunca com mistura.
- Arquivo que não é molde (JSON torto, número infinito, índice fora da malha): recusado com frase clara.
- Porteiro com o último botão "3D" salvo e módulo desligado depois: abre em Câmeras.
- API fora do ar: a tela segue com as câmeras, sem erro na cara do porteiro.
- Sair da tela com o molde baixando: nada fica preso na memória (endereços temporários liberados).

### Task 1: API — guardar e entregar o molde
**Files:** `prisma/schema.prisma`, `prisma/sql/2026-12-27-monitoramento-3d.sql`, `common/storage/storage.service.ts`,
`monitoramento/molde3d/{molde.ts,molde3d.service.ts,molde3d.controller.ts,molde3d.spec.ts}`, `monitoramento.module.ts`.
**Produces:** `lerMolde(body): { cena, malha: Buffer, textura: Buffer }` (lança 400);
`Molde3dService.{clientes, definirContratado, salvar, remover, abrir, arquivo, apagarDoCondominio}`;
`StorageService.gravarObjeto(key, corpo, tipo)`; `GET condominios/:id/monitoramento/3d` → `{ contratado, cena, versao }`;
`GET .../3d/:versao/(malha|textura)`.
- Cada envio grava em `moldes-3d/<id>/<versao>/`; `atual.json` (cena + versão) é gravado por último e é o que vale.
- [ ] Testes: outro condomínio 403; morador 403; sem módulo `{contratado:false, cena:null}` e arquivo 404; envio que falha na
  textura não troca o atual; molde torto 400; remover apaga tudo. Rodar, ver falhar, implementar, ver passar, commitar.

### Task 2: CRM — ligar o módulo e enviar o molde
**Files:** `crm/crm-monitoramento-3d.controller.ts`, `crm.module.ts`, `common/limite-corpo.ts`, `crm-condominios.service.ts` (purga);
CRM web: `monitoramento-3d.service.ts`, `tabs/crm-monitoramento-3d.component.{ts,html,spec.ts}`, rota e menu.
**Consumes:** `Molde3dService`.
- [ ] Testes: guard de administrador na rota; purga chama `apagarDoCondominio` depois do delete; tela liga, envia os 3 arquivos
  reconhecidos pelo conteúdo e mostra o erro da API. Implementar, passar, commitar.

### Task 3: Console — botões Câmeras e 3D
**Files:** `monitoramento/molde-do-local.ts` (busca e endereços temporários), `monitoramento-page.component.{ts,html,spec.ts}`,
`visao-3d.component.ts`, `palco-3d.ts`.
- [ ] Testes: sem módulo não há botões; com módulo há, e o último escolhido volta; no 3D os quadros das câmeras continuam na
  página (o 3D usa a imagem deles); câmera clicada no 3D volta para Câmeras; contratado sem molde mostra "ainda não foi
  montado"; endereços temporários liberados ao sair. Implementar, passar, conferir no navegador, commitar.

### Task 4: Publicar
- [ ] Suítes da API, do console e do CRM verdes; SQL no RDS; push master e main; deploy verde.
- [ ] Ligar o módulo no Boa Vista, enviar o molde; conferir com login, e que sem login dá 401.
