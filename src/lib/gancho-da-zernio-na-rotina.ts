/**
 * O fio entre a rotina diária e a conexão pela Zernio.
 *
 * Existe para que `src/app/api/cron/refresh-token/route.ts` seja o mesmo
 * arquivo em todos os pacotes. A rotina é da base: ela renova o token da Meta
 * em toda instalação. Enquanto houve pacote sem a Zernio, importar
 * `@/lib/zernio/conexao` direto de lá mandava para o repositório de destino uma
 * rotina sem o módulo de que ela depende, e o `npm run build` falhava na conta
 * de quem instalasse; era a versão vazia deste arquivo que fechava esse buraco.
 *
 * Em 09/12/2026 o conector entrou também no pacote gratuito e a versão vazia
 * foi removida: hoje todo pacote que leva a rotina leva a Zernio. O gancho
 * fica porque continua sendo o ponto único de importação, e é aqui que a
 * substituição volta a ser declarada se algum pacote futuro deixar de levar o
 * conector.
 *
 * Gancho próprio, e não o `gancho-da-zernio.tsx`, por dois motivos: aquele é da
 * tela de configuração, e passar a rotina por ele arrastaria a tela inteira
 * para dentro do pacote da rotina. Ver ARCHITECTURE.md seção 13.
 */
export { manterConexaoDaZernio } from '@/lib/zernio/conexao';

/*
 * O tipo viaja junto de propósito. Quem testa a rotina precisa tipar o dobro da
 * função, e o único módulo que existe em TODOS os pacotes é este. Sem o tipo
 * aqui, o teste da rotina teria de importar `@/lib/zernio/conexao`, que é
 * exatamente o que o gancho existe para evitar.
 */
export type { EstadoDaManutencao } from '@/lib/zernio/conexao';
