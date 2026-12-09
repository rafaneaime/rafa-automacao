/**
 * Cadastrar na Zernio o endereço que recebe as entregas desta instalação.
 *
 * Três eventos, e só eles: mensagem recebida, comentário recebido e conversa
 * iniciada. Assinar os 150 eventos que eles oferecem encheria a tabela de
 * entrega que ninguém lê e gastaria a cota de reentrega deles com evento de
 * anúncio e de faturamento.
 *
 * O segredo vai junto no cadastro, e é a cópia dele no banco que confere o
 * HMAC de cada entrega. Por isso o cadastro e a conferência precisam usar o
 * MESMO segredo: quem chama aqui passa o que `garantirSegredo` devolveu, que é
 * idempotente de propósito.
 */
import { zernioGet, zernioPost, zernioPut, type Buscar } from './cliente';

export const EVENTOS_DA_ENTRADA = [
  'message.received',
  'comment.received',
  'conversation.started',
] as const;

/** O nome com que a inscrição aparece no painel da Zernio. Até 50 caracteres. */
export const NOME_DA_INSCRICAO = 'Radar do MeuChat';

export type InscricaoDaZernio = {
  id: string | null;
  url: string;
  eventos: string[];
};

function objeto(valor: unknown): Record<string, unknown> | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

function lista(bruto: unknown): Record<string, unknown>[] {
  if (Array.isArray(bruto)) return bruto as Record<string, unknown>[];
  const alvo = objeto(bruto);
  for (const nome of ['data', 'webhooks', 'items', 'results']) {
    const valor = alvo?.[nome];
    if (Array.isArray(valor)) return valor as Record<string, unknown>[];
  }
  return [];
}

function comoInscricao(bruto: Record<string, unknown>): InscricaoDaZernio | null {
  const url = typeof bruto.url === 'string' ? bruto.url : '';
  if (url === '') return null;
  const id = typeof bruto._id === 'string' ? bruto._id : typeof bruto.id === 'string' ? bruto.id : null;
  const eventos = Array.isArray(bruto.events)
    ? bruto.events.filter((e): e is string => typeof e === 'string')
    : [];
  return { id, url, eventos };
}

/** As inscrições que já existem neste espaço da Zernio. */
export async function listarInscricoes(
  chave: string,
  buscar?: Buscar,
): Promise<InscricaoDaZernio[]> {
  const bruto = await zernioGet('/webhooks/settings', chave, {}, buscar);
  return lista(bruto).flatMap((i) => {
    const inscricao = comoInscricao(i);
    return inscricao ? [inscricao] : [];
  });
}

/**
 * Cadastra o endereço, ou atualiza a inscrição que já existe para ele.
 *
 * Idempotente porque o botão da tela pode ser clicado duas vezes, e porque
 * eles limitam a 50 inscrições por usuário: cadastrar o mesmo endereço a cada
 * clique gastaria o limite com cópias da mesma coisa. A comparação é pelo
 * endereço, que é o que identifica a inscrição desta instalação.
 *
 * **Quando já existe, o segredo e os eventos são regravados.** Sem isso, o
 * botão não teria como consertar a única falha que ele mesmo pode causar: se o
 * segredo daqui mudar e o de lá não (banco restaurado, instalação refeita),
 * toda entrega passa a ser recusada por assinatura e clicar de novo não
 * resolveria nada. Com o `PUT`, clicar de novo é exatamente o conserto.
 */
export async function cadastrarEntrada(
  chave: string,
  url: string,
  segredo: string,
  buscar?: Buscar,
): Promise<{ criada: boolean; inscricao: InscricaoDaZernio | null }> {
  const existentes = await listarInscricoes(chave, buscar);
  const jaTem = existentes.find((i) => i.url === url);

  if (jaTem) {
    if (!jaTem.id) {
      // Sem id não há o que atualizar, e criar outra seria a cópia que a
      // comparação por endereço existe para evitar.
      return { criada: false, inscricao: jaTem };
    }
    await zernioPut(
      '/webhooks/settings',
      chave,
      {
        webhookId: jaTem.id,
        secret: segredo,
        events: [...EVENTOS_DA_ENTRADA],
        isActive: true,
      },
      buscar,
    );
    return { criada: false, inscricao: { ...jaTem, eventos: [...EVENTOS_DA_ENTRADA] } };
  }

  const resposta = await zernioPost(
    '/webhooks/settings',
    chave,
    {
      name: NOME_DA_INSCRICAO,
      url,
      secret: segredo,
      events: [...EVENTOS_DA_ENTRADA],
    },
    buscar,
  );

  const bruto = objeto(resposta);
  const criada = bruto ? comoInscricao(objeto(bruto.data) ?? bruto) : null;
  return { criada: true, inscricao: criada };
}
