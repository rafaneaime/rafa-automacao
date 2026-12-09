/**
 * Ler o Instagram pela Zernio: conversas, mensagens e posts comentados.
 *
 * De propósito, o pedaço do conector que não depende de webhook nenhum: é
 * consulta, dá para abrir no painel e comparar com a caixa de entrada do
 * Instagram lado a lado.
 *
 * **O vocabulário deles é traduzido aqui, uma vez.** Em 04/12 quase reportei
 * "0 mensagens recebidas" numa conta cheia delas porque supus `inbound`, e o
 * que a Zernio escreve é `incoming`. Por isso o sentido desconhecido vira
 * `desconhecida` em vez de cair num dos dois lados: contar errado para baixo é
 * o erro que ninguém percebe.
 */
import { zernioGet, type Buscar } from './cliente';

export type Sentido = 'recebida' | 'enviada' | 'desconhecida';

export type MensagemDaZernio = {
  id: string;
  sentido: Sentido;
  texto: string;
  quando: string | null;
};

export type ConversaDaZernio = {
  id: string;
  plataforma: string;
  /** Como a pessoa aparece do outro lado. Vazio quando a Zernio não diz. */
  pessoa: string;
  /**
   * O @ da conta de quem é esta conversa.
   *
   * A listagem deles devolve as conversas de **todas** as contas conectadas no
   * espaço, de uma vez. Sem este campo na tela, duas contas conectadas no
   * mesmo espaço viram uma lista só, e comparar com a caixa de entrada de uma
   * delas acusaria diferença que não existe.
   */
  conta: string;
  /**
   * O instante da última mensagem, pelo relógio da plataforma.
   *
   * `updatedTime` vem antes de `updatedAt` de propósito, e a ordem foi medida:
   * numa conversa de 07/12, `updatedAt` dizia 22:42 e `updatedTime` dizia
   * 18:10 — e a mensagem mais nova dentro dela era de 18:10. `updatedAt` é o
   * registro deles sendo tocado (sincronização, leitura, o que seja), não o
   * que aconteceu na conversa. Mostrar o deles é dizer que a pessoa escreveu
   * numa hora em que ela não escreveu.
   */
  atualizadaEm: string | null;
  quantasMensagens: number;
  /** O texto da última mensagem, que é o que se compara de olho. */
  ultimaMensagem: string;
};

export type PostComentadoDaZernio = {
  postId: string;
  quantosComentarios: number;
  quando: string | null;
};

/** Uma publicação da conta, do jeito que o seletor do editor precisa. */
export type PostDaZernio = {
  /** O id da plataforma, o mesmo que chega em `platformPostId` na entrega. */
  id: string;
  legenda: string | null;
  tipo: string | null;
  quando: string | null;
};

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor : '';
}

function quando(objeto: Record<string, unknown>, ...nomes: string[]): string | null {
  for (const nome of nomes) {
    const valor = objeto[nome];
    if (typeof valor === 'string' && valor !== '') return valor;
  }
  return null;
}

/**
 * A lista que veio, seja qual for o nome do envelope.
 *
 * A Zernio responde ora com `data`, ora com `conversations`, ora com
 * `messages`, conforme o endpoint. Procurar pelo nome em vez de supor um é o
 * que impediu, na primeira passada, uma conversa cheia de mensagens ser lida
 * como vazia.
 */
function lista(bruto: unknown, ...nomes: string[]): Record<string, unknown>[] {
  if (Array.isArray(bruto)) return bruto as Record<string, unknown>[];
  const objeto = (bruto ?? {}) as Record<string, unknown>;
  for (const nome of [...nomes, 'data', 'items', 'results']) {
    const valor = objeto[nome];
    if (Array.isArray(valor)) return valor as Record<string, unknown>[];
  }
  return [];
}

/** `incoming` e `outgoing` são o que a Zernio escreve; o resto não é adivinhado. */
export function lerSentido(valor: unknown): Sentido {
  if (valor === 'incoming') return 'recebida';
  if (valor === 'outgoing') return 'enviada';
  return 'desconhecida';
}

function pessoaDa(conversa: Record<string, unknown>): string {
  const participante = (conversa.participant ?? conversa.contact ?? {}) as Record<string, unknown>;
  return (
    texto(participante.username) ||
    texto(participante.name) ||
    texto(conversa.participantName) ||
    texto(conversa.name) ||
    ''
  );
}

export async function listarConversas(
  chave: string,
  opcoes: { plataforma?: string; limite?: number } = {},
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<ConversaDaZernio[]> {
  const bruto = await zernioGet(
    '/inbox/conversations',
    chave,
    { platform: opcoes.plataforma, limit: opcoes.limite },
    buscar,
    signal,
  );

  return lista(bruto, 'conversations').flatMap((c) => {
    const id = texto(c.id) || texto(c.conversationId);
    if (!id) return [];
    const mensagens = lista(c, 'messages');
    return [{
      id,
      plataforma: texto(c.platform),
      pessoa: pessoaDa(c),
      conta: texto(c.accountUsername) || texto(c.accountId),
      atualizadaEm: quando(c, 'updatedTime', 'lastMessageAt', 'updatedAt', 'createdAt'),
      quantasMensagens: mensagens.length,
      ultimaMensagem: texto(c.lastMessage),
    }];
  });
}

/**
 * As mensagens de uma conversa, **as mais recentes primeiro**.
 *
 * A ordem é pedida de propósito. O padrão deles é `asc`, do mais antigo para o
 * mais novo, estilo conversa — e numa conta de verdade isso devolve 2022.
 * Medido em 07/12: uma conversa atualizada ontem respondeu as cinco primeiras
 * mensagens de janeiro de 2022. Quem pedir "as mensagens" querendo saber o que
 * acabou de chegar leria quatro anos atrás e não desconfiaria, porque a
 * resposta vem cheia.
 *
 * A documentação deles diz que o Instagram honra a ordem pedida entre páginas,
 * e que a resposta traz `sortOrderApplied` com o que foi aplicado de fato.
 */
export async function listarMensagens(
  chave: string,
  conversaId: string,
  opcoes: { limite?: number; ordem?: 'recentes' | 'antigas' } = {},
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<MensagemDaZernio[]> {
  const bruto = await zernioGet(
    `/inbox/conversations/${encodeURIComponent(conversaId)}/messages`,
    chave,
    {
      limit: opcoes.limite,
      sortOrder: opcoes.ordem === 'antigas' ? 'asc' : 'desc',
    },
    buscar,
    signal,
  );

  return lista(bruto, 'messages').flatMap((m) => {
    const id = texto(m.id) || texto(m.messageId);
    if (!id) return [];
    return [{
      id,
      sentido: lerSentido(m.direction),
      // `message` é onde o texto vem; `text` fica como segunda chance porque
      // é o nome que o resto do mundo usa e custa nada aceitar.
      texto: texto(m.message) || texto(m.text),
      quando: quando(m, 'createdAt', 'sentAt', 'timestamp'),
    }];
  });
}

export async function listarPostsComentados(
  chave: string,
  opcoes: { limite?: number } = {},
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<PostComentadoDaZernio[]> {
  const bruto = await zernioGet(
    '/inbox/comments',
    chave,
    { limit: opcoes.limite },
    buscar,
    signal,
  );

  return lista(bruto, 'posts', 'comments').flatMap((p) => {
    const postId = texto(p.postId) || texto(p.id);
    if (!postId) return [];
    const contagem = p.commentCount ?? p.commentsCount;
    return [{
      postId,
      quantosComentarios: typeof contagem === 'number' ? contagem : lista(p, 'comments').length,
      quando: quando(p, 'createdAt', 'updatedAt', 'timestamp'),
    }];
  });
}

/**
 * As publicações da conta, como o editor de automação precisa delas.
 *
 * Não é a lista de posts comentados: esta lê o que existe na plataforma,
 * inclusive o que nunca passou pela Zernio, e é ela que serve ao seletor de
 * publicação do editor. O id que ela devolve é **o id da plataforma**, o mesmo
 * que a entrega do comentário traz em `platformPostId` — é o que faz a
 * automação casar com o post certo.
 *
 * `limite` acima de 100 é 400 do lado deles, e não um corte silencioso.
 */
export async function listarPostsDaConta(
  contaZernio: string,
  chave: string,
  opcoes: { limite?: number } = {},
  buscar?: Buscar,
  signal?: AbortSignal,
): Promise<PostDaZernio[]> {
  const bruto = await zernioGet(
    `/accounts/${encodeURIComponent(contaZernio)}/posts`,
    chave,
    { limit: Math.min(opcoes.limite ?? 50, 100) },
    buscar,
    signal,
  );

  return lista(bruto, 'posts').flatMap((p) => {
    const id = texto(p.id);
    if (!id) return [];
    return [{
      id,
      legenda: texto(p.message) || null,
      tipo: texto(p.mediaType) || null,
      quando: quando(p, 'createdTime', 'createdAt'),
    }];
  });
}

/** O que a tela mostra de uma vez: conversas do Instagram e posts comentados. */
export async function lerCaixaDeEntrada(
  chave: string,
  opcoes: { limite?: number } = {},
  buscar?: Buscar,
): Promise<{
  conversas: ConversaDaZernio[];
  posts: PostComentadoDaZernio[];
}> {
  const [conversas, posts] = await Promise.all([
    listarConversas(chave, { plataforma: 'instagram', limite: opcoes.limite }, buscar),
    listarPostsComentados(chave, { limite: opcoes.limite }, buscar),
  ]);
  return { conversas, posts };
}
