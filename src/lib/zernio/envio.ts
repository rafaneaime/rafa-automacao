/**
 * O envio pela Zernio: os três verbos que o motor já usa, na forma deles.
 *
 * Tudo aqui foi tirado do mapa v1 publicado por eles (o OpenAPI de
 * `docs.zernio.com/api/openapi`), lido em 07/12/2026, e **não** por simetria
 * com a Meta. Três coisas que a simetria teria errado, cada uma com o seu
 * preço:
 *
 * 1. **O botão de link tem `type: 'url'`, não `web_url`.** A Meta chama de
 *    `web_url`; eles aceitam `[url, postback, phone]`. Copiar o nome da Meta
 *    aqui dá 400, e 400 no envio é DM que não sai.
 * 2. **`accountId` é obrigatório no corpo de todos os três.** A Meta identifica
 *    a conta pelo token; eles pedem o id da conta no espaço deles, que é outro
 *    valor, e o painel só conhece por `contaZernio` vindo da entrega.
 * 3. **Recusa por posse da conversa não se resolve aqui.** No envio da Meta nós
 *    pedimos a posse e reenviamos (`meta/messaging.ts`). O mapa deles diz, com
 *    estas palavras, que numa conexão por Página eles já tentaram o
 *    `take_thread_control` uma vez antes de responder `not_thread_owner`, e que
 *    numa conexão por Instagram Login o `take` responde 400
 *    `platform_not_supported`. Então pedir a posse de novo é uma chamada a mais
 *    para levar a mesma recusa. Quem lê isso em cima explica, como
 *    `painel/entrega.ts` já explica o subcódigo 2534037.
 *
 * O texto vai no campo `message` nos três, e não em `text` como no corpo da
 * Meta. O identificador da conversa é declarado opaco por eles: entra como
 * veio da listagem ou da entrega, e sai escapado no caminho.
 */
import { ErroZernio, zernioPost, type Buscar } from './cliente';
import type { Button } from '../meta/messaging';

/**
 * Um botão na forma deles.
 *
 * `phone` existe no mapa e fica de fora de propósito: é só do Facebook, e este
 * produto não tem de onde produzir um botão de telefone.
 */
export type BotaoZernio =
  | { type: 'url'; title: string; url: string }
  | { type: 'postback'; title: string; payload: string };

/** O mesmo teto de carga do envio pela Meta, para o botão de ação. */
const PAYLOAD_MAXIMO = 1000;

/**
 * Os botões do painel traduzidos para a forma deles.
 *
 * O filtro é o mesmo de `buildMessagePayload`: botão sem link e sem ação não é
 * botão, e carga grande demais a Meta recusa dos dois lados. Link ganha de
 * ação quando os dois vêm, que é a regra que já valia.
 *
 * **Não corta nem limita.** Eles recusam título acima de 20 caracteres e mais
 * de 3 botões, e a Meta recusa o mesmo: cortar aqui mudaria calado o texto que
 * a compradora escreveu, e limitar esconderia dela um botão que ela pôs. A
 * recusa é igual nos dois lados, então o conector não inventa regra que o
 * outro lado não tem.
 */
export function botoesDaZernio(botoes: Button[]): BotaoZernio[] {
  const uteis: BotaoZernio[] = [];
  for (const b of botoes) {
    if (b.url && b.url.length > 0) {
      uteis.push({ type: 'url', title: b.title, url: b.url });
    } else if (b.acao && b.acao.length > 0 && b.acao.length <= PAYLOAD_MAXIMO) {
      uteis.push({ type: 'postback', title: b.title, payload: b.acao });
    }
  }
  return uteis;
}

/**
 * O corpo da mensagem, com os botões só quando há botão.
 *
 * `buttons` tem `minItems: 1` no mapa deles: mandar `[]` é 400, e esse 400
 * cairia justo na automação sem botão, que é a mais comum. Campo ausente é o
 * jeito de dizer "sem botão".
 */
function corpoComBotoes(
  contaZernio: string,
  mensagem: string,
  botoes: Button[],
): Record<string, unknown> {
  const convertidos = botoesDaZernio(botoes);
  return {
    accountId: contaZernio,
    message: mensagem,
    ...(convertidos.length > 0 ? { buttons: convertidos } : {}),
  };
}

/** Resposta pública embaixo do comentário. */
export function respostaPublica(
  postId: string,
  commentId: string | null,
  mensagem: string,
  contaZernio: string,
  chave: string,
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<unknown> {
  return zernioPost(
    `/inbox/comments/${encodeURIComponent(postId)}`,
    chave,
    {
      accountId: contaZernio,
      message: mensagem,
      // Sem ele, a resposta sai no post em vez de embaixo do comentário da
      // pessoa. O mapa deles chama de opcional; para esta automação não é.
      ...(commentId ? { commentId } : {}),
    },
    buscar,
    signal,
  );
}

/**
 * A DM que responde um comentário.
 *
 * Uma por comentário, e dentro de 7 dias — o mesmo que a Meta cobra, dito com
 * as palavras deles. O caminho leva o post e o comentário; o destinatário não
 * entra, porque quem recebe é quem comentou.
 */
export function respostaPrivada(
  postId: string,
  commentId: string,
  texto: string,
  botoes: Button[],
  contaZernio: string,
  chave: string,
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<unknown> {
  return zernioPost(
    `/inbox/comments/${encodeURIComponent(postId)}/${encodeURIComponent(commentId)}/private-reply`,
    chave,
    corpoComBotoes(contaZernio, texto, botoes),
    buscar,
    signal,
  );
}

/**
 * Uma DM na conversa.
 *
 * Medido em 07/12/2026 nesta conta: o `id` que a listagem devolve é igual ao
 * `participantId`, nas 10 conversas lidas, com 15 ou 16 dígitos — é o IGSID da
 * pessoa. Então o IGSID que o painel já tem serve de identificador de conversa
 * **nesta forma de conexão**. Continua entrando como parâmetro, e não montado
 * aqui: o mapa deles manda não supor o formato, e a medição vale para hoje e
 * para o Instagram, não para o que eles ligarem amanhã.
 */
export function enviarDm(
  conversaId: string,
  texto: string,
  botoes: Button[],
  contaZernio: string,
  chave: string,
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<unknown> {
  return zernioPost(
    `/inbox/conversations/${encodeURIComponent(conversaId)}/messages`,
    chave,
    corpoComBotoes(contaZernio, texto, botoes),
    buscar,
    signal,
  );
}

/**
 * Outro aplicativo é o dono da conversa.
 *
 * É a mesma parede do subcódigo 2534037 da Meta, com outro nome: eles
 * respondem 409 com `code: "not_thread_owner"`, e `details.ownerAppId` diz
 * quem é o dono quando a Meta conta.
 *
 * Mede o código, e não o status: 409 ali também é chave de idempotência em
 * processamento, e tratar as duas como a mesma coisa faria o painel explicar
 * posse de conversa para quem só reenviou rápido demais.
 */
const CODIGO_SEM_POSSE = 'not_thread_owner';

export function semPosseDaConversa(erro: unknown): erro is ErroZernio {
  if (!(erro instanceof ErroZernio)) return false;
  let corpo: unknown;
  try {
    corpo = JSON.parse(erro.corpo);
  } catch {
    return false;
  }
  const dados = corpo as { code?: unknown; error?: { code?: unknown } } | null;
  // Os dois lugares aparecem no mapa deles: `code` na raiz e `error.code` nas
  // respostas que embrulham o erro. Ler só um deixaria a parede passar como
  // falha genérica, e aí ninguém sabe o que fazer.
  return dados?.code === CODIGO_SEM_POSSE || dados?.error?.code === CODIGO_SEM_POSSE;
}

/**
 * Quem é o dono da conversa, quando eles contam.
 *
 * Serve para a frase que a pessoa lê: dizer "outra ferramenta é a dona desta
 * conversa" é melhor do que "409", e dizer qual aplicativo é melhor ainda.
 */
export function donoDaConversa(erro: unknown): string | null {
  if (!(erro instanceof ErroZernio)) return null;
  try {
    const corpo = JSON.parse(erro.corpo) as {
      details?: { ownerAppId?: unknown };
      error?: { details?: { ownerAppId?: unknown } };
    } | null;
    const dono = corpo?.details?.ownerAppId ?? corpo?.error?.details?.ownerAppId;
    return typeof dono === 'string' && dono !== '' ? dono : null;
  } catch {
    return null;
  }
}
