import { describe, expect, it, vi } from 'vitest';
import { ErroZernio, zernioGet } from '@/lib/zernio/cliente';
import {
  lerSentido,
  listarConversas,
  listarMensagens,
  listarPostsComentados,
} from '@/lib/zernio/leitura';

/*
 * A leitura pela Zernio, sem rede.
 *
 * O teste que mais importa aqui é o do vocabulário: em 04/12 quase reportei
 * "0 mensagens recebidas" numa conta cheia delas, porque supus `inbound` e o
 * que eles escrevem é `incoming`. Contar errado para baixo é o erro que
 * ninguém percebe, então o sentido desconhecido tem nome próprio.
 */

const CHAVE = 'zk_uma_chave_de_verdade_com_tamanho_suficiente_1234';

function responde(corpo: unknown, status = 200) {
  const chamadas: { url: string; autorizacao: string | null }[] = [];
  const buscar = vi.fn(async (url: string | URL | Request, opcoes?: RequestInit) => {
    const cabecalhos = new Headers(opcoes?.headers);
    chamadas.push({ url: String(url), autorizacao: cabecalhos.get('authorization') });
    return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { buscar: buscar as unknown as typeof fetch, chamadas };
}

describe('a porta da Zernio', () => {
  it('manda a chave no cabeçalho, e nunca no endereço', async () => {
    const { buscar, chamadas } = responde({ data: [] });
    await zernioGet('/inbox/conversations', CHAVE, { platform: 'instagram' }, buscar);

    expect(chamadas[0].autorizacao).toBe(`Bearer ${CHAVE}`);
    expect(chamadas[0].url).not.toContain(CHAVE);
    expect(chamadas[0].url).toContain('platform=instagram');
  });

  it('não põe na URL o parâmetro que ninguém informou', async () => {
    const { buscar, chamadas } = responde({ data: [] });
    await zernioGet('/inbox/conversations', CHAVE, { platform: undefined, limit: 10 }, buscar);

    expect(chamadas[0].url).not.toContain('platform');
    expect(chamadas[0].url).toContain('limit=10');
  });

  it('erro vira ErroZernio com status e corpo, sem repetir a chave', async () => {
    const { buscar } = responde({ error: 'sem permissão' }, 403);
    const erro = await zernioGet('/inbox/conversations', CHAVE, {}, buscar).catch((e) => e);

    expect(erro).toBeInstanceOf(ErroZernio);
    expect((erro as ErroZernio).status).toBe(403);
    expect((erro as ErroZernio).corpo).toContain('sem permissão');
    expect((erro as ErroZernio).message).not.toContain(CHAVE);
  });

  it('resposta que não é JSON falha dizendo isso, e não estoura no parse', async () => {
    const { buscar } = responde('<html>manutenção</html>');
    const erro = await zernioGet('/inbox/conversations', CHAVE, {}, buscar).catch((e) => e);

    expect(erro).toBeInstanceOf(ErroZernio);
    expect((erro as ErroZernio).message).toContain('não é JSON');
  });
});

describe('o sentido da mensagem', () => {
  it('traduz o que eles escrevem', () => {
    expect(lerSentido('incoming')).toBe('recebida');
    expect(lerSentido('outgoing')).toBe('enviada');
  });

  it('não chuta: o que não reconhece tem nome próprio', () => {
    // `inbound` é justamente o palpite que já me fez contar zero recebida numa
    // conta cheia delas. Ele não pode virar "enviada" calado.
    for (const valor of ['inbound', 'outbound', '', null, undefined, 7]) {
      expect(lerSentido(valor)).toBe('desconhecida');
    }
  });
});

describe('as conversas', () => {
  it('lê o envelope com o nome que vier', async () => {
    const { buscar } = responde({
      conversations: [
        { id: 'c1', platform: 'instagram', participant: { username: 'fulana' }, updatedAt: '2026-12-07T10:00:00Z' },
      ],
    });
    const conversas = await listarConversas(CHAVE, { plataforma: 'instagram' }, buscar);

    expect(conversas).toEqual([
      {
        id: 'c1',
        plataforma: 'instagram',
        pessoa: 'fulana',
        conta: '',
        atualizadaEm: '2026-12-07T10:00:00Z',
        quantasMensagens: 0,
        ultimaMensagem: '',
      },
    ]);
  });

  it('diz de qual conta é cada conversa, porque a listagem traz o espaço inteiro', async () => {
    /*
     * A documentação deles diz, nestas palavras, que a listagem devolve as
     * conversas de "all connected messaging accounts in a single API call".
     * Numa tela de comparação isso é a diferença entre conferir uma caixa de
     * entrada e conferir uma mistura de duas.
     */
    const { buscar } = responde({
      data: [
        {
          id: '17841400000000001',
          platform: 'instagram',
          accountId: 'acc_1',
          accountUsername: 'rneaime',
          participantName: 'Fulana',
          lastMessage: 'oi, quanto custa?',
          updatedTime: '2026-12-07T10:00:00Z',
        },
        { id: 'c2', accountId: 'acc_2' },
      ],
    });
    const conversas = await listarConversas(CHAVE, {}, buscar);

    expect(conversas[0]).toMatchObject({
      conta: 'rneaime',
      pessoa: 'Fulana',
      ultimaMensagem: 'oi, quanto custa?',
      atualizadaEm: '2026-12-07T10:00:00Z',
    });
    // Sem o @, o id da conta já distingue uma conta da outra.
    expect(conversas[1].conta).toBe('acc_2');
  });

  it('mostra a hora da conversa, e não a do registro deles', async () => {
    /*
     * Medido em 07/12 numa conta de verdade: uma conversa veio com `updatedAt`
     * 22:42 e `updatedTime` 18:10, e a mensagem mais nova dentro dela era de
     * 18:10. `updatedAt` é o registro deles sendo tocado; quem lê a tela
     * entende "a pessoa escreveu às 22:42", que não aconteceu.
     */
    const { buscar } = responde({
      data: [{
        id: 'c1',
        updatedAt: '2026-12-06T01:42:19Z',
        updatedTime: '2026-12-06T21:10:04Z',
      }],
    });
    const conversas = await listarConversas(CHAVE, {}, buscar);

    expect(conversas[0].atualizadaEm).toBe('2026-12-06T21:10:04Z');
  });

  it('conta as mensagens que vieram dentro da conversa', async () => {
    const { buscar } = responde({
      data: [{ id: 'c1', messages: [{ id: 'm1' }, { id: 'm2' }] }],
    });
    const conversas = await listarConversas(CHAVE, {}, buscar);

    // A primeira passada lia zero aqui porque não procurava por `messages`.
    expect(conversas[0].quantasMensagens).toBe(2);
  });

  it('descarta a conversa sem id em vez de inventar uma', async () => {
    const { buscar } = responde({ data: [{ platform: 'instagram' }, { id: 'c2' }] });
    const conversas = await listarConversas(CHAVE, {}, buscar);

    expect(conversas.map((c) => c.id)).toEqual(['c2']);
  });
});

describe('as mensagens', () => {
  it('lê o texto do campo que eles usam, e o sentido de cada uma', async () => {
    const { buscar, chamadas } = responde({
      messages: [
        { id: 'm1', direction: 'incoming', message: 'oi, quanto custa?', createdAt: '2026-12-07T09:00:00Z' },
        { id: 'm2', direction: 'outgoing', message: 'oi! te explico' },
      ],
    });
    const mensagens = await listarMensagens(CHAVE, 'c1', {}, buscar);

    expect(chamadas[0].url).toContain('/inbox/conversations/c1/messages');
    expect(mensagens).toEqual([
      { id: 'm1', sentido: 'recebida', texto: 'oi, quanto custa?', quando: '2026-12-07T09:00:00Z' },
      { id: 'm2', sentido: 'enviada', texto: 'oi! te explico', quando: null },
    ]);
  });

  it('pede as mais recentes, porque o padrão deles devolve 2022', async () => {
    /*
     * Medido em 07/12 numa conta de verdade: uma conversa atualizada no dia
     * anterior respondeu as cinco primeiras mensagens de janeiro de 2022,
     * porque o padrão deles é `asc`. Quem pedir "as mensagens" querendo o que
     * acabou de chegar leria quatro anos atrás, com a resposta cheia, e não
     * desconfiaria.
     */
    const { buscar, chamadas } = responde({ messages: [] });
    await listarMensagens(CHAVE, 'c1', {}, buscar);
    expect(chamadas[0].url).toContain('sortOrder=desc');

    const antigas = responde({ messages: [] });
    await listarMensagens(CHAVE, 'c1', { ordem: 'antigas' }, antigas.buscar);
    expect(antigas.chamadas[0].url).toContain('sortOrder=asc');
  });

  it('escapa o id da conversa, que é opaco de propósito', async () => {
    const { buscar, chamadas } = responde({ messages: [] });
    await listarMensagens(CHAVE, 'conversa/com barra', {}, buscar);

    expect(chamadas[0].url).toContain('conversa%2Fcom%20barra');
  });
});

describe('os posts comentados', () => {
  it('lê a contagem quando ela vem, e conta quando não vem', async () => {
    const { buscar } = responde({
      data: [
        { postId: 'p1', commentCount: 12, createdAt: '2026-12-01T08:00:00Z' },
        { id: 'p2', comments: [{ id: 'k1' }] },
      ],
    });
    const posts = await listarPostsComentados(CHAVE, {}, buscar);

    expect(posts).toEqual([
      { postId: 'p1', quantosComentarios: 12, quando: '2026-12-01T08:00:00Z' },
      { postId: 'p2', quantosComentarios: 1, quando: null },
    ]);
  });
});
