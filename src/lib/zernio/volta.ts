/**
 * O endereço de volta da autorização, num lugar só.
 *
 * Arquivo próprio para uma linha porque as duas rotas precisam dela IGUAL: a
 * ida manda este endereço na autorização e a volta manda o mesmo na troca, e a
 * Zernio confere que são o mesmo ("Must equal the one sent to
 * /oauth/authorize"). Repetido nos dois arquivos, qualquer diferença viraria
 * `invalid_grant` sem dizer qual dos dois estava errado.
 *
 * Montado a partir do pedido que chegou, nunca de variável de ambiente: quem
 * instala não configura domínio nenhum, e um endereço fixo mandaria a
 * autorização de toda compradora para o painel de outra pessoa.
 */
export const CAMINHO_DE_VOLTA = '/api/painel/zernio/retorno';

export function enderecoDeVolta(request: Request): string {
  return new URL(CAMINHO_DE_VOLTA, request.url).toString();
}
