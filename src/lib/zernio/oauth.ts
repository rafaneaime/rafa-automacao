/**
 * A porta de autorização da Zernio: cadastrar, autorizar, trocar e renovar.
 *
 * Separada do `cliente.ts` de propósito, e por dois motivos. O primeiro é o
 * endereço: as operações da API moram em `api.zernio.com/v1`, e o servidor de
 * autorização mora em `zernio.com/api/oauth`, que é outro host. O segundo é a
 * forma: aqui o corpo é formulário e o erro vem no formato do RFC 6749
 * (`{ error, error_description }`), e não no `ErrorResponse` do resto da API.
 *
 * **Quem cadastra o aplicativo é o painel dela, não nós.** O cadastro deles é
 * aberto (RFC 7591, "no API key and no approval step") e pode ser um por
 * instalação. Então nenhuma credencial nossa viaja no pacote: o `client_id`
 * nasce no primeiro clique no botão, com o endereço de volta daquele painel, e
 * mora no banco dela ao lado do token que ele emitiu.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Buscar } from './cliente';

/** O endereço que eles publicam no `tokenUrl` do mapa da API. */
export const ZERNIO_TOKEN_URL = 'https://zernio.com/api/oauth/token';

/** O cadastro de aplicativo, aberto e sem aprovação (RFC 7591). */
export const ZERNIO_REGISTRO_URL = 'https://zernio.com/api/oauth/register';

/** A tela onde ela entra, escolhe o espaço e aprova. Não é endereço de API. */
export const ZERNIO_AUTORIZAR_URL = 'https://zernio.com/oauth/authorize';

/**
 * O que o botão pede, e nada além.
 *
 * Conferido endereço por endereço do que este painel chama:
 *
 * - `messaging:write` lê a caixa de entrada e manda mensagem, resposta de
 *   comentário e resposta privada;
 * - `accounts:read` lista as contas do espaço dela, que é a amarração;
 * - `automations:write` cadastra o aviso (`/webhooks/settings`);
 * - `posts:read` lista as publicações, que é o seletor do editor de automação.
 *
 * Nada que gaste dinheiro dela (`ads:write`, `money:write`) e nada que publique
 * no nome dela (`posts:write`): a tela de permissão mostra o que foi pedido, e
 * pedir o que não se usa é pedir para ela desconfiar com razão.
 */
export const ESCOPO_DO_PAINEL =
  'messaging:write accounts:read automations:write posts:read';

/** O nome que aparece na tela de permissão dela e na lista de aplicativos. */
export const NOME_DO_APLICATIVO = 'MeuChat';

/** O cadastro deste painel do lado deles. Nada aqui é segredo compartilhado. */
export type ClienteRegistrado = {
  cliente: string;
  /** Serve só para APAGAR o cadastro depois (RFC 7592). Não autentica chamada. */
  tokenDoRegistro: string;
  urlDoRegistro: string;
  /** O endereço de volta que foi cadastrado. Muda de domínio, muda o cadastro. */
  retorno: string;
};

export type TokenDaZernio = {
  acesso: string;
  renovacao: string;
  expiraEm: Date;
  /** O que ela autorizou, nas palavras deles: "messaging:write accounts:read". */
  escopo: string;
};

/**
 * A Zernio recusou a autorização.
 *
 * `precisaReconectar` separa as duas recusas que se parecem e pedem coisas
 * opostas. `invalid_grant` é a autorização dela acabada: não existe tentar de
 * novo, ela precisa clicar no botão outra vez. Qualquer outra é tropeço nosso
 * ou deles, e tentar de novo mais tarde resolve — mandar ela reconectar nesse
 * caso é gastar o trabalho dela com um problema que não é dela.
 *
 * **A mensagem nunca repete o token.** Nem o de acesso, nem o de renovação:
 * quem lê isto em cima registra o erro, e registro é lido por mais gente do que
 * o banco.
 */
export class ErroDeAutorizacao extends Error {
  constructor(
    message: string,
    public motivo: string,
    public precisaReconectar: boolean,
  ) {
    super(message);
    this.name = 'ErroDeAutorizacao';
  }
}

/**
 * Cadastra este painel como aplicativo na Zernio.
 *
 * Uma vez por instalação, no primeiro clique no botão. O endereço de volta vem
 * de quem chama, que o monta a partir do pedido que chegou: endereço fixo aqui
 * mandaria a autorização de toda compradora para o painel de outra pessoa.
 *
 * Cliente público de propósito. O `client_secret` que eles devolvem para
 * cliente confidencial "is never checked: do not rely on it" -- guardar um
 * segredo que não vale nada no banco de quem comprou seria só mais uma coisa
 * para vazar. O que protege a troca é o PKCE, que eles exigem de todo cliente.
 */
export async function registrarCliente(
  retorno: string,
  buscar: Buscar = fetch,
): Promise<ClienteRegistrado> {
  if (!enderecoDeVoltaValido(retorno)) {
    throw new ErroDeAutorizacao(
      'O endereço de volta deste painel não é um endereço https válido.',
      'retorno_invalido',
      false,
    );
  }

  const resposta = await buscar(ZERNIO_REGISTRO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: NOME_DO_APLICATIVO,
      redirect_uris: [retorno],
      token_endpoint_auth_method: 'none',
      // `refresh_token` junto porque o acesso vale 1 hora: sem ele a conexão
      // dela morreria no fim da primeira hora e o botão pareceria quebrado.
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: ESCOPO_DO_PAINEL,
    }),
  });

  const lido = comoJson(await resposta.text());

  if (!resposta.ok) {
    const motivo = typeof lido?.error === 'string' ? lido.error : `http_${resposta.status}`;
    throw new ErroDeAutorizacao(
      `A Zernio recusou o cadastro deste painel (${motivo}).`,
      motivo,
      // Cadastro recusado é problema nosso ou deles, não autorização dela
      // acabada: mandar ela clicar de novo não conserta endereço errado.
      false,
    );
  }

  const cliente = lido?.client_id;
  const tokenDoRegistro = lido?.registration_access_token;
  const urlDoRegistro = lido?.registration_client_uri;
  if (typeof cliente !== 'string' || cliente === '') {
    throw new ErroDeAutorizacao(
      'A Zernio cadastrou sem devolver o identificador do aplicativo.',
      'resposta_estranha',
      false,
    );
  }

  return {
    cliente,
    tokenDoRegistro: typeof tokenDoRegistro === 'string' ? tokenDoRegistro : '',
    urlDoRegistro: typeof urlDoRegistro === 'string' ? urlDoRegistro : '',
    retorno,
  };
}

/**
 * O par do PKCE: o verificador, que fica no banco, e o desafio, que vai na URL.
 *
 * Eles exigem S256 de todo cliente. O verificador é o segredo que, na troca,
 * prova que quem volta é quem foi -- e é por isso que ele nunca entra em
 * endereço nenhum: endereço vai para o histórico do navegador dela e para o
 * registro de acesso deles.
 */
export function sortearPkce(): { verificador: string; desafio: string } {
  const verificador = randomBytes(32).toString('base64url');
  return {
    verificador,
    desafio: createHash('sha256').update(verificador).digest('base64url'),
  };
}

/** Um valor sorteado para o `state`, que amarra a volta à ida. */
export function sortearEstado(): string {
  return randomBytes(16).toString('base64url');
}

/** A tela de autorização dela, com tudo o que o mapa deles pede. */
export function enderecoDeAutorizacao({
  cliente,
  retorno,
  estado,
  desafio,
  escopo = ESCOPO_DO_PAINEL,
}: {
  cliente: string;
  retorno: string;
  estado: string;
  desafio: string;
  escopo?: string;
}): string {
  const url = new URL(ZERNIO_AUTORIZAR_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', cliente);
  url.searchParams.set('redirect_uri', retorno);
  url.searchParams.set('scope', escopo);
  url.searchParams.set('state', estado);
  url.searchParams.set('code_challenge', desafio);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/**
 * Troca o código que voltou no navegador pelo par de tokens.
 *
 * O `redirect_uri` tem de ser o MESMO da ida: eles conferem, e diferença aqui
 * vira `invalid_grant` sem dizer qual dos dois estava errado. O código vale 10
 * minutos e é de uso único.
 */
export function trocarCodigo(
  pedido: { codigo: string; verificador: string; cliente: string; retorno: string },
  buscar: Buscar = fetch,
  agora: number = Date.now(),
): Promise<TokenDaZernio> {
  return pedirToken(
    new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: pedido.cliente,
      code: pedido.codigo,
      redirect_uri: pedido.retorno,
      code_verifier: pedido.verificador,
    }),
    pedido.cliente,
    // Aqui `invalid_grant` é o contrário do que é na renovação: código gasto,
    // vencido ou PKCE que não casou não têm o que tentar de novo sozinho, e
    // clicar no botão outra vez é exatamente o conserto.
    { oQue: 'a autorização', reconectarEm: 'invalid_grant' },
    buscar,
    agora,
  );
}

/**
 * Troca o de renovação por um par novo.
 *
 * Cliente público: vai o `client_id` e nada mais, pelo mesmo motivo do
 * cadastro. O identificador vem do banco dela, porque é lá que ele nasceu.
 */
export function renovarToken(
  renovacao: string,
  cliente: string,
  buscar: Buscar = fetch,
  agora: number = Date.now(),
): Promise<TokenDaZernio> {
  return pedirToken(
    new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: cliente,
      refresh_token: renovacao,
    }),
    cliente,
    { oQue: 'a renovação', reconectarEm: 'invalid_grant' },
    buscar,
    agora,
  );
}

/**
 * O pedido ao endereço de token, igual para as duas trocas.
 *
 * **Nada do corpo entra na mensagem do erro.** Código, verificador e token de
 * renovação são todos parâmetros deste formulário, e quem chama em cima
 * registra o erro: registro é lido por mais gente e guardado por mais tempo do
 * que o banco dela.
 */
async function pedirToken(
  corpo: URLSearchParams,
  cliente: string,
  comoChamar: { oQue: string; reconectarEm: string },
  buscar: Buscar,
  agora: number,
): Promise<TokenDaZernio> {
  if (!cliente) {
    throw new ErroDeAutorizacao(
      'O identificador do aplicativo deste painel na Zernio não está guardado.',
      'cliente_nao_configurado',
      false,
    );
  }

  const resposta = await buscar(ZERNIO_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: corpo.toString(),
  });

  const lido = comoJson(await resposta.text());

  if (!resposta.ok) {
    const motivo = typeof lido?.error === 'string' ? lido.error : `http_${resposta.status}`;
    throw new ErroDeAutorizacao(
      `A Zernio recusou ${comoChamar.oQue} (${motivo}).`,
      motivo,
      motivo === comoChamar.reconectarEm,
    );
  }

  const acesso = lido?.access_token;
  const nova = lido?.refresh_token;
  const segundos = lido?.expires_in;
  if (typeof acesso !== 'string' || typeof nova !== 'string' || typeof segundos !== 'number') {
    throw new ErroDeAutorizacao(
      `A Zernio devolveu ${comoChamar.oQue} sem o par de tokens.`,
      'resposta_estranha',
      false,
    );
  }

  return {
    acesso,
    renovacao: nova,
    expiraEm: new Date(agora + segundos * 1000),
    escopo: typeof lido?.scope === 'string' ? lido.scope : '',
  };
}

/**
 * Endereço de volta que eles aceitam: https, ou localhost para quem desenvolve.
 *
 * Conferido aqui, antes de gastar o pedido: eles limitam a 5 cadastros por
 * minuto por endereço de rede, e cadastro recusado conta.
 */
function enderecoDeVoltaValido(retorno: string): boolean {
  let url: URL;
  try {
    url = new URL(retorno);
  } catch {
    return false;
  }
  if (url.hash !== '' || url.username !== '' || url.password !== '') return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function comoJson(texto: string): Record<string, unknown> | null {
  try {
    const lido = JSON.parse(texto) as unknown;
    return lido !== null && typeof lido === 'object' ? (lido as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
