/**
 * O fio entre a tela de configuração e a conexão pela Zernio.
 *
 * Existe para que `src/app/(painel)/configuracao/page.tsx` seja o mesmo
 * arquivo em todos os pacotes: ela renderiza `<SecaoDaZernio />` sempre.
 * Enquanto o conector foi só dos pacotes pagos, quem não o levava recebia uma
 * versão vazia deste arquivo, que não desenhava nada.
 *
 * Em 09/12/2026 o conector entrou também no pacote gratuito e a versão vazia
 * foi removida: hoje todo pacote que leva esta tela leva a seção, e um teste
 * em `tests/pacote-disparador.test.ts` trava isso. O gancho fica porque
 * continua sendo o ponto único de importação. Ver ARCHITECTURE.md seção 13.
 */
export { SecaoDaZernio } from '@/app/(painel)/configuracao/zernio';
export { midiasPelaZernio } from '@/lib/zernio/midias';
