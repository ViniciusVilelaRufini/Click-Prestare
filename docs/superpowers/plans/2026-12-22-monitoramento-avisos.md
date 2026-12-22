# Avisos do Monitoramento: plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (execução nativa, sem subagentes).

**Goal:** o Monitoramento avisa o porteiro de pessoa em área fechada, alguém parado, câmera sem imagem e carona.
**Architecture:** API guarda câmeras e decide avisos; agente lê eventos das câmeras IP; console lê facial/webcam e mostra avisos.
**Tech Stack:** NestJS + Prisma/MySQL, Node puro (agente), Angular.
**Spec:** docs/superpowers/specs/2026-12-22-monitoramento-avisos-design.md

## Global Constraints
- Sem dependência nova, sem download, sem publicar, sem tocar no banco de produção.
- Senha de câmera nunca vai ao navegador nem a log. Foto nunca no audit_logs (`@SkipAudit`).
- Tolerância 15 min; parado 30 a 1800 s (120); sem imagem 2 min; silêncio 30 min; carona 12 s; retenção 30 dias.

## Review Focus
- Grade da área em branco ou inválida: não avisa.
- Faixa 22:00–06:00 atravessa a meia-noite; área que fecha 24:00 ou 02:00.
- Dois consoles e duas réplicas com a mesma situação: um aviso só.
- Câmera com IP errado ou senha errada: agente segue atendendo portas; tela mostra "sem imagem".
- API antiga (rotas inexistentes, 404): console não mostra erro nem insiste.

### Task 1: regras puras (API)
Files: `avisos/regras.ts` + spec.
- [ ] `areaFechada(horarios: string|null, agora: Date): { desde: string|null } | null` (null = aberta, na tolerância ou sem grade)
- [ ] `dentroDaFaixa(de: string, ate: string, agora: Date): boolean`
- [ ] `textoDoAviso(tipo, dados): string`

### Task 2: tabelas, câmeras e avisos (API)
Files: `prisma/schema.prisma`, `prisma/sql/2026-12-22-monitoramento-avisos.sql`, `avisos/cameras.service.ts`,
`avisos/avisos.service.ts`, `avisos/avisos-nucleo.module.ts`, specs.
- [ ] `CamerasService.listar/criar/editar/remover/paraAgente(idCondominio)`
- [ ] `AvisosService.leitura(idCondominio, idCamera, Leitura): Promise<{ aviso: number|null; quer_foto: boolean }>`
- [ ] `AvisosService.foto/listar/resolver/expurgar`

### Task 3: rotas (API)
Files: `avisos/avisos.controller.ts` (console), `facial/agent.controller.ts` (poll + leitura/foto do agente), specs.

### Task 4: agente
Files: `src/drivers/camera-ip.js`, `src/core/cameras.js`, `src/core/capacidades.js`, `src/index.js`, testes com servidor falso.
- [ ] `lerEventos(marca, buffer) -> { eventos: [{ tipo: 'pessoa'|'cruzou', ativo: true|false|null }], resto }`
- [ ] `criarCameras({ enviarLeitura, enviarFoto, driver, agora })` com `atualizar(lista)`, `achar(id)`, `parar()`

### Task 5: avisos no console
Files: `monitoramento/avisos/{avisos.service,avisos-monitoramento.component}.ts`, `shell/shell.component.ts`, specs.

### Task 6: vigia fora da página e cadastro das câmeras
Files: `monitoramento/avisos/{vigia.service,relogio-vigia,cameras-avisos.component}.ts`, `fonte-facial.ts` (só agente local),
`monitoramento-page.component.{ts,html}`, specs.

### Task 7: pessoa duplicada na lista da webcam
Files: `rastros.ts` + spec. Reproduzir primeiro.

### Task 8: conferência
Suítes, lint, tipos, build, fluxo de ponta a ponta com câmera simulada, tela no navegador, revisão do diff, memória.
