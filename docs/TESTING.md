# Estratégia de testes

Objetivo: um teste verde precisa significar que o comportamento está certo. Nenhuma suíte consegue ser "100% confiável" por declaração, então a confiança aqui é **medida** em camadas, cada uma pegando um tipo diferente de falsa segurança.

## Camadas

| Camada | O que garante | Onde | Comando |
|---|---|---|---|
| 1. Toda prova tem asserção | Um teste que roda sem verificar nada falha | `tests/setup/env.ts` (`expect.hasAssertions()`) | `pnpm test` |
| 2. Scanner dos testes | Sem tautologia (`expect(x).toBe(x)`), constante (`expect(true)`), teste focado/pulado, espera fixa, teste que só tem asserção fraca (`toBeDefined`, `toBeTruthy`), nem `vi.mock` de módulo interno sem motivo escrito | `tests/unit/test-quality.test.ts` | `pnpm test` |
| 3. Teste de mutação | Os testes **pegam bugs de verdade**: o Stryker quebra o código de propósito (troca `<` por `<=`, remove um `if`, inverte um booleano) e exige que algum teste falhe. Mutante que sobrevive é um buraco nos testes | `stryker.config.json` | `pnpm test:mutation` |
| 4. Banco real | Integração roda contra Postgres de verdade (Testcontainers), com a role restrita `app_runtime` e a RLS ligada, não contra mocks | `tests/integration`, `tests/tenant-isolation.test.ts` | `pnpm test` |
| 5. Cadeia real de autorização | Os middlewares de `lib/safe-action.ts` executam de verdade (só a sessão e o host são simulados) | `tests/integration/safe-action-gates.test.ts` | `pnpm test` |
| 6. Navegador real | Fluxos críticos com sessão real, em pt/en, claro/escuro | `tests/e2e` | `pnpm exec playwright test` |
| 7. Guardas de arquitetura | Regras que dependiam de disciplina viram teste (ex.: nunca usar o `prisma` cru em modelo de tenant; `cancelBooking` só dentro do serviço; todo serviço externo declarado no DPA) | `tests/unit/authz-architecture.test.ts`, `tests/unit/legal-subprocessors.test.ts` | `pnpm test` |

## Regras para escrever um teste

1. **Valor esperado concreto.** Compare com um número, texto ou objeto que você sabe estar certo por outro caminho (cálculo à mão, vetor oficial de uma RFC, exemplo da Receita), nunca com o resultado da própria função.
2. **Prove que o teste falha sem a correção.** Antes de confiar em um teste novo, estrague o código de propósito e veja o teste ficar vermelho. Se ele continua verde, ele não prova nada.
3. **Execute a coisa real.** Não teste só as funções que ela chama. A falha de `customerActionClient` (todo cliente final recusado) ficou invisível porque os testes exercitavam apenas as peças por baixo.
4. **Dois usuários no mesmo tenant.** Teste de isolamento entre negócios não basta: sempre inclua um segundo usuário do mesmo negócio que não pode ver o dado do primeiro.
5. **Sem espera fixa.** Nada de `waitForTimeout`: espere por uma condição (`expect.poll`, `toBeVisible`).
6. **Mock só de E/S.** Simule sessão, relógio, rede. Não simule a regra que você quer testar. Todo `vi.mock` de módulo interno entra na lista de exceções do scanner, com o motivo.
7. **Banco: leia pelo escopo certo.** O `prisma` cru obedece à RLS e não enxerga linhas sem contexto de tenant. Use `runWithTenant` ou `runWithPlatformScope`.

## Teste de mutação

O Stryker quebra o código de propósito (troca `<` por `<=`, remove um `if`, inverte um booleano, apaga uma regra) e exige que algum teste falhe. Mutante que **sobrevive** é um buraco real: ou falta teste, ou o código tem uma peça que não faz nada.

| Comando | O que mede | Banco | Tempo |
|---|---|---|---|
| `pnpm test:mutation` | módulos puros, com os testes de `vitest.mutation.config.ts` | não | cerca de 1,5 min |
| `pnpm test:mutation:integration` | módulos que só têm prova com Postgres real (`authz`, `db`, `safe-action`) | sim (Testcontainers) | cerca de 3 min |
| `pnpm test:mutation:all` | os dois | | |

Nota mínima: **95%** (abaixo disso o comando falha). Estado em 2026-11-30: **100%** nos dois conjuntos (cerca de 1.160 mutantes mortos, nenhum sobrevivente).

Módulos medidos: permissões (matriz inteira), regras de dinheiro (taxa de cancelamento e cupom), isolamento por tenant (`tenant-scope`, `db`, `safe-action`, `authz`), host e roteamento (`tenant-host`, `proxy`), token de upload, horários e sobreposição de reservas (`dates`), conflito de horário (`slot-conflict`), sanitização de erro e de log, CNPJ, e as guardas de produção do banco.

### Mutante equivalente

Alguns mutantes mudam o código sem mudar o comportamento (por exemplo, apagar uma checagem que outra linha já faz). Em vez de aceitar a nota baixa, **prefira simplificar o código** para a redundância sumir. Só quando a peça é necessária, marque com `// Stryker disable next-line <mutador>: equivalente. <por quê>`, sempre com a razão e depois de verificar que é mesmo equivalente.

### O que a medição já achou no código (não só nos testes)

- `isAppRole("constructor")` devolvia `true` (`in` em vez de `Object.hasOwn`).
- Um `%` malformado numa URL de banco lançava erro no boot da guarda.
- O erro inesperado ia **cru** para o log, e o sanitizador deixava o valor depois de `password=`.
- Os campos `cardNumber`, `creditCard`, `apiKey` e `apiSecret` nunca eram redigidos pelo nome (comparação com maiúsculas contra chave em minúsculas).
- O padrão de cartão nunca disparava (o de telefone consumia os dígitos antes), e o de telefone apagava os números de linha da pilha de erro.
- `updateManyAndReturn` e o `update` de um `upsert` podiam mover um registro para outro tenant no código (só a RLS do banco segurava).
- O `createBooking` deixava a mensagem crua "deadlock detected" chegar ao cliente final quando a corrida de reserva terminava em deadlock, e um teste de concorrência falhava de vez em quando por isso.
