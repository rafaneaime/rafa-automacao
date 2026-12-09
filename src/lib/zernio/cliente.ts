/**
 * A porta HTTP da Zernio.
 *
 * Autenticação por `Authorization: Bearer`, e não por parâmetro na URL como a
 * Meta: a chave nunca entra em endereço, porque endereço vai para registro de
 * acesso, para histórico e para mensagem de erro.
 *
 * `buscar` entra por parâmetro para que todo caminho seja testável sem rede.
 */

export const ZERNIO_BASE = 'https://api.zernio.com/v1';

export class ErroZernio extends Error {
  constructor(
    message: string,
    public status: number,
    public corpo: string,
  ) {
    super(message);
    this.name = 'ErroZernio';
  }
}

export type Buscar = typeof fetch;

/**
 * Uma leitura na Zernio.
 *
 * Devolve o corpo já em JSON. Erro vira `ErroZernio` com o status e o corpo,
 * e **a mensagem nunca repete a chave**: quem lê isso em cima registra o
 * erro, e registro é lido por mais gente do que o banco.
 */
export async function zernioGet(
  caminho: string,
  chave: string,
  parametros: Record<string, string | number | undefined> = {},
  buscar: Buscar = fetch,
  signal?: AbortSignal,
): Promise<unknown> {
  const url = new URL(`${ZERNIO_BASE}${caminho}`);
  for (const [nome, valor] of Object.entries(parametros)) {
    if (valor !== undefined && valor !== '') url.searchParams.set(nome, String(valor));
  }

  const resposta = await buscar(url, {
    headers: { Authorization: `Bearer ${chave}`, Accept: 'application/json' },
    signal,
  });

  const texto = await resposta.text();
  if (!resposta.ok) {
    throw new ErroZernio(
      `A Zernio recusou ${caminho} com ${resposta.status}.`,
      resposta.status,
      texto.slice(0, 500),
    );
  }

  return comoJson(texto, caminho, resposta.status);
}

/**
 * Uma escrita na Zernio.
 *
 * Mesmo contrato do `zernioGet`: a chave no cabeçalho, erro com status e corpo,
 * mensagem que não repete a chave. O corpo vai em JSON porque é o que todos os
 * endereços que este projeto usa aceitam.
 */
export function zernioPost(
  caminho: string,
  chave: string,
  corpo: unknown,
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<unknown> {
  return zernioEscreve('POST', caminho, chave, corpo, buscar, signal);
}

/** Uma alteração na Zernio. Mesmo contrato do `zernioPost`. */
export function zernioPut(
  caminho: string,
  chave: string,
  corpo: unknown,
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<unknown> {
  return zernioEscreve('PUT', caminho, chave, corpo, buscar, signal);
}

async function zernioEscreve(
  metodo: 'POST' | 'PUT',
  caminho: string,
  chave: string,
  corpo: unknown,
  buscar: Buscar = fetch,
  signal?: AbortSignal,
): Promise<unknown> {
  const resposta = await buscar(`${ZERNIO_BASE}${caminho}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${chave}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(corpo),
    signal,
  });

  const texto = await resposta.text();
  if (!resposta.ok) {
    throw new ErroZernio(
      `A Zernio recusou ${caminho} com ${resposta.status}.`,
      resposta.status,
      texto.slice(0, 500),
    );
  }

  // Resposta vazia é resposta: 204 e corpo em branco não são erro de JSON.
  if (texto.trim() === '') return null;
  return comoJson(texto, caminho, resposta.status);
}

function comoJson(texto: string, caminho: string, status: number): unknown {
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    throw new ErroZernio(
      `A Zernio devolveu em ${caminho} algo que não é JSON.`,
      status,
      texto.slice(0, 200),
    );
  }
}
