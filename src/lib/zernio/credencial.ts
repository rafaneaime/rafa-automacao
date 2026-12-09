/**
 * A credencial de uma conta que fala pela Zernio.
 *
 * O motor recebe a conta e repassa `accessToken` aos três verbos de envio, sem
 * olhar o conteúdo. Para a Meta esse valor é o token. Para a Zernio **não
 * existe token**: o que identifica a conta é o id dela no espaço da Zernio, e o
 * segredo é a chave, que mora na `zernio_config` e sai só pela função que vai
 * falar com eles.
 *
 * Então o campo guarda uma **marca**: `zernio:<id da conta lá>`. Ela não é
 * segredo e não é credencial da Meta — é um endereço de porta. Duas coisas
 * saem de graça com ela, e foi por isso que esta forma foi escolhida:
 *
 * - todo lugar que tem a conta na mão tem por onde ela fala, sem consulta
 *   nova;
 * - `acharContaPorToken` continua funcionando, e é dele que depende a resposta
 *   pública a comentário, que recebe só o comentário e a credencial.
 *
 * **A marca nunca pode chegar na Meta.** Quem decide é o `live-deps`, lendo a
 * marca antes de qualquer chamada, e isso é teste e não comentário.
 */

/** O prefixo que distingue a marca de um token da Meta. */
export const MARCA_DA_ZERNIO = 'zernio:';

export function credencialDaZernio(contaZernio: string): string {
  return `${MARCA_DA_ZERNIO}${contaZernio}`;
}

/**
 * O id da conta na Zernio, ou `null` quando a credencial é da Meta.
 *
 * `null` é a resposta normal: a maioria das contas fala com a Meta. Marca sem
 * id depois dos dois pontos também devolve `null`, porque metade de uma marca
 * não é uma conta — e seguir com ela montaria um endereço terminado em barra,
 * que a Zernio responde com a lista de outra coisa.
 */
export function contaZernioDaCredencial(credencial: string | null | undefined): string | null {
  if (typeof credencial !== 'string' || !credencial.startsWith(MARCA_DA_ZERNIO)) return null;
  const conta = credencial.slice(MARCA_DA_ZERNIO.length).trim();
  return conta.length > 0 ? conta : null;
}
