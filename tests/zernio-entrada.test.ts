import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { cadastrarEntrada, EVENTOS_DA_ENTRADA } from '@/lib/zernio/webhook';
import {
  assinarCorpo,
  conferirAssinatura,
  formaDaAssinatura,
} from '@/lib/zernio/assinatura';
import {
  comoEventoDoPainel,
  foiRecusada,
  lerEntrega,
  type EntradaDaZernio,
} from '@/lib/zernio/entrada';

/*
 * A entrada pela Zernio: assinatura e tradução, sem rede e sem banco.
 *
 * Dois testes aqui existem por causa de erro cometido, não por completude:
 * `inbound` como sentido (04/12) e `isOwnAccount` ausente virando "não é o
 * dono", que faria a automação responder ao próprio dono.
 */

const SEGREDO = 'um-segredo-de-webhook-com-tamanho-de-verdade';
const CONTA = { accountId: 'acc_zern_1', id: 'acc_zern_1', platform: 'instagram', username: 'rneaime' };

function mensagem(sobrepor: Record<string, unknown> = {}) {
  return {
    id: 'evt_1',
    event: 'message.received',
    account: CONTA,
    conversation: {
      id: 'conv_interno_1',
      platformConversationId: '17841400000000001',
      status: 'active',
    },
    message: {
      id: 'msg_1',
      conversationId: 'conv_interno_1',
      platform: 'instagram',
      platformMessageId: 'aWdfZG1f1',
      direction: 'incoming',
      text: 'oi, quanto custa?',
      attachments: [],
      sender: { id: '9988776655', username: 'fulana' },
      sentAt: '2026-12-07T10:00:00Z',
      isRead: false,
      ...sobrepor,
    },
    timestamp: '2026-12-07T10:00:01Z',
  };
}

function comentario(autor: Record<string, unknown>) {
  return {
    id: 'evt_2',
    event: 'comment.received',
    account: CONTA,
    comment: {
      id: 'comentario_1',
      postId: null,
      platformPostId: '18000000000000001',
      platform: 'instagram',
      text: 'quero',
      author: { id: '1122334455', ...autor },
      createdAt: '2026-12-07T11:00:00Z',
      isReply: false,
      parentCommentId: null,
    },
    post: { id: null },
    timestamp: '2026-12-07T11:00:01Z',
  };
}

function soEntrada(payload: unknown): EntradaDaZernio {
  const leitura = lerEntrega(payload);
  if (foiRecusada(leitura)) throw new Error(`recusada: ${leitura.recusada}`);
  return leitura;
}

describe('a assinatura da entrega', () => {
  const corpo = JSON.stringify(mensagem());
  const mac = createHmac('sha256', SEGREDO).update(corpo, 'utf8').digest();

  it('aceita as quatro formas do mesmo HMAC, porque eles não dizem a codificação', () => {
    for (const forma of [
      mac.toString('hex'),
      `sha256=${mac.toString('hex')}`,
      mac.toString('base64'),
      `v1,${mac.toString('base64')}`,
    ]) {
      expect(conferirAssinatura(corpo, forma, SEGREDO)).toBe(true);
    }
  });

  it('recusa segredo errado, corpo mexido e cabeçalho ausente', () => {
    expect(conferirAssinatura(corpo, mac.toString('hex'), 'outro-segredo')).toBe(false);
    expect(conferirAssinatura(`${corpo} `, mac.toString('hex'), SEGREDO)).toBe(false);
    expect(conferirAssinatura(corpo, null, SEGREDO)).toBe(false);
    expect(conferirAssinatura(corpo, '   ', SEGREDO)).toBe(false);
    expect(conferirAssinatura(corpo, mac.toString('hex'), '')).toBe(false);
  });

  it('assinarCorpo devolve hexadecimal sem prefixo', () => {
    expect(assinarCorpo(corpo, SEGREDO)).toBe(mac.toString('hex'));
    expect(assinarCorpo(corpo, SEGREDO)).not.toContain('=');
  });

  it('a recusa descreve a forma do que chegou, e nunca o valor nem o segredo', () => {
    const recado = formaDaAssinatura(`sha256=${mac.toString('hex')}`);
    expect(recado).toContain('prefixo "sha256="');
    expect(recado).toContain('64 caracteres');
    expect(recado).toContain('hexadecimal');
    expect(recado).not.toContain(mac.toString('hex'));
    expect(recado).not.toContain(SEGREDO);

    expect(formaDaAssinatura(mac.toString('base64'))).toContain('base64');
    expect(formaDaAssinatura(null)).toBe('sem cabeçalho de assinatura');
    expect(formaDaAssinatura('  ')).toBe('cabeçalho de assinatura vazio');
  });
});

describe('a tradução da entrega', () => {
  it('lê a mensagem recebida, com a conversa opaca e a da plataforma separadas', () => {
    const entrada = soEntrada(mensagem());
    expect(entrada).toMatchObject({
      tipo: 'mensagem',
      eventoId: 'evt_1',
      conversaId: 'conv_interno_1',
      conversaDaPlataforma: '17841400000000001',
      de: '9988776655',
      deUsuario: 'fulana',
      texto: 'oi, quanto custa?',
      sentido: 'recebida',
      amostra: false,
    });
    expect(entrada.conta).toEqual({
      contaZernio: 'acc_zern_1',
      usuario: 'rneaime',
      plataforma: 'instagram',
    });
  });

  it('recusa o que não interessa, dizendo o motivo', () => {
    for (const [payload, pedaco] of [
      [{ ...mensagem(), event: 'post.published' }, 'evento ignorado'],
      [{ ...mensagem(), event: undefined }, 'sem o campo event'],
      [{ ...mensagem(), id: undefined }, 'sem id para deduplicar'],
      [{ ...mensagem(), account: undefined }, 'sem conta identificada'],
      [{ ...mensagem(), message: undefined }, 'sem o objeto message'],
      ['isto não é objeto', 'não é um objeto'],
    ] as [unknown, string][]) {
      const leitura = lerEntrega(payload);
      expect(foiRecusada(leitura)).toBe(true);
      if (foiRecusada(leitura)) expect(leitura.recusada).toContain(pedaco);
    }
  });

  it('conta sem @ não passa: é por ele que a conta da Zernio se amarra à do painel', () => {
    const leitura = lerEntrega({ ...mensagem(), account: { accountId: 'acc_zern_1', platform: 'instagram' } });
    expect(foiRecusada(leitura)).toBe(true);
  });
});

describe('da entrega para o evento do motor', () => {
  it('mensagem recebida vira evento de mensagem na conta informada', () => {
    const evento = comoEventoDoPainel(soEntrada(mensagem()), '17841999');
    expect(evento).toEqual({
      kind: 'message',
      accountIgId: '17841999',
      fromId: '9988776655',
      text: 'oi, quanto custa?',
      mid: 'aWdfZG1f1',
      story: null,
    });
  });

  it('figurinha e foto são mensagem, mesmo sem texto', () => {
    const entrada = soEntrada(
      mensagem({ text: null, attachments: [{ type: 'image', url: 'https://cdn/x.jpg' }] }),
    );
    expect(entrada).toMatchObject({ texto: '', quantosAnexos: 1 });
    expect(comoEventoDoPainel(entrada, '17841999')).toMatchObject({ kind: 'message', text: '' });
  });

  it('mensagem sem texto e sem anexo não vira evento', () => {
    const entrada = soEntrada(mensagem({ text: null, attachments: [] }));
    expect(comoEventoDoPainel(entrada, '17841999')).toBeNull();
  });

  it('o que não é `incoming` não conta como recebida', () => {
    // `inbound` é o palpite de 04/12. Se ele virar "recebida" calado, uma
    // mudança de vocabulário deles passa como interação de verdade; se virar
    // "enviada" calado, a conta cheia de mensagens aparece vazia.
    for (const direcao of ['outgoing', 'inbound', 'IN', '', null]) {
      const entrada = soEntrada(mensagem({ direction: direcao }));
      expect(entrada.tipo === 'mensagem' && entrada.sentido).not.toBe('recebida');
      expect(comoEventoDoPainel(entrada, '17841999')).toBeNull();
    }
  });

  it('amostra de teste não é interação de ninguém', () => {
    const entrada = soEntrada({ ...mensagem(), test: true });
    expect(entrada.amostra).toBe(true);
    expect(comoEventoDoPainel(entrada, '17841999')).toBeNull();
  });

  it('comentário de visitante vira evento de comentário', () => {
    const entrada = soEntrada(comentario({ username: 'joao', isOwnAccount: false }));
    expect(comoEventoDoPainel(entrada, '17841999')).toEqual({
      kind: 'comment',
      accountIgId: '17841999',
      commentId: 'comentario_1',
      text: 'quero',
      fromId: '1122334455',
      fromUsername: 'joao',
      mediaId: '18000000000000001',
    });
  });

  it('comentário do próprio dono não vira evento, e ausente não é "não é o dono"', () => {
    const doDono = soEntrada(comentario({ username: 'rneaime', isOwnAccount: true }));
    expect(comoEventoDoPainel(doDono, '17841999')).toBeNull();

    // A documentação deles diz que ausente significa "não avaliado", nunca
    // "não é a conta". Tratar como visitante é responder a si mesmo.
    const naoAvaliado = soEntrada(comentario({ username: 'joao' }));
    expect(naoAvaliado.tipo === 'comentario' && naoAvaliado.doProprioDono).toBeNull();
    expect(comoEventoDoPainel(naoAvaliado, '17841999')).toBeNull();
  });

  it('conversa iniciada é lida, mas não vira evento: o texto vem na mensagem', () => {
    const entrada = soEntrada({
      id: 'evt_3',
      event: 'conversation.started',
      account: CONTA,
      conversation: {
        id: 'conv_interno_2',
        platformConversationId: '17841400000000002',
        participantUsername: 'maria',
        status: 'active',
      },
      timestamp: '2026-12-07T12:00:00Z',
    });
    expect(entrada).toMatchObject({
      tipo: 'conversa-iniciada',
      conversaId: 'conv_interno_2',
      pessoa: 'maria',
    });
    expect(comoEventoDoPainel(entrada, '17841999')).toBeNull();
  });
});

describe('o cadastro da inscrição na Zernio', () => {
  const URL_DO_PAINEL = 'https://painel.test/api/webhooks/zernio';

  function responde(respostas: unknown[]) {
    const chamadas: { url: string; metodo: string; corpo: unknown }[] = [];
    let i = 0;
    const buscar = vi.fn(async (url: string | URL | Request, opcoes?: RequestInit) => {
      chamadas.push({
        url: String(url),
        metodo: opcoes?.method ?? 'GET',
        corpo: opcoes?.body ? JSON.parse(String(opcoes.body)) : null,
      });
      const corpo = respostas[Math.min(i++, respostas.length - 1)];
      return new Response(JSON.stringify(corpo), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    return { buscar: buscar as unknown as typeof fetch, chamadas };
  }

  it('assina só os três eventos que a entrada entende', async () => {
    const { buscar, chamadas } = responde([{ data: [] }, { data: { _id: 'wh_1', url: URL_DO_PAINEL } }]);
    const { criada } = await cadastrarEntrada('zk_chave', URL_DO_PAINEL, 'segredo', buscar);

    expect(criada).toBe(true);
    expect(chamadas[1].metodo).toBe('POST');
    expect(chamadas[1].corpo).toMatchObject({
      url: URL_DO_PAINEL,
      secret: 'segredo',
      events: [...EVENTOS_DA_ENTRADA],
    });
    // Assinar os 150 eventos deles encheria a tabela de entrega que ninguém lê.
    expect((chamadas[1].corpo as { events: string[] }).events).toHaveLength(3);
  });

  it('endereço já cadastrado não cria cópia: eles limitam a 50 inscrições', async () => {
    const { buscar, chamadas } = responde([
      { data: [{ _id: 'wh_1', url: URL_DO_PAINEL, events: ['message.received'] }] },
      { data: { _id: 'wh_1' } },
    ]);
    const { criada, inscricao } = await cadastrarEntrada('zk_chave', URL_DO_PAINEL, 'segredo', buscar);

    expect(criada).toBe(false);
    expect(inscricao?.id).toBe('wh_1');
    expect(chamadas.some((c) => c.metodo === 'POST')).toBe(false);
  });

  it('clicar de novo regrava o segredo, que é o conserto de assinatura recusada', async () => {
    /*
     * A falha que isto conserta: o segredo daqui muda e o de lá não (banco
     * restaurado, instalação refeita), e toda entrega passa a ser recusada por
     * assinatura. Sem o PUT, o botão não teria como arrumar o que ele mesmo
     * causou, e a pessoa ficaria com a lista de entregas vazia para sempre.
     */
    const { buscar, chamadas } = responde([
      { data: [{ _id: 'wh_1', url: URL_DO_PAINEL, events: ['message.received'] }] },
      { data: { _id: 'wh_1' } },
    ]);
    const { inscricao } = await cadastrarEntrada('zk_chave', URL_DO_PAINEL, 'segredo-novo', buscar);

    const put = chamadas.find((c) => c.metodo === 'PUT');
    expect(put?.corpo).toMatchObject({
      webhookId: 'wh_1',
      secret: 'segredo-novo',
      events: [...EVENTOS_DA_ENTRADA],
      isActive: true,
    });
    // E os eventos passam a ser os três, mesmo que a inscrição antiga tivesse
    // só um: o comentário não pode ficar de fora porque alguém cadastrou antes.
    expect(inscricao?.eventos).toEqual([...EVENTOS_DA_ENTRADA]);
  });

  it('inscrição sem id não vira cópia nem PUT às cegas', async () => {
    const { buscar, chamadas } = responde([{ data: [{ url: URL_DO_PAINEL }] }]);
    const { criada } = await cadastrarEntrada('zk_chave', URL_DO_PAINEL, 'segredo', buscar);

    expect(criada).toBe(false);
    expect(chamadas).toHaveLength(1);
  });

  it('inscrição de outro endereço não conta como a desta instalação', async () => {
    const { buscar } = responde([
      { data: [{ _id: 'wh_outro', url: 'https://painel-de-outra-pessoa.test/api/webhooks/zernio' }] },
      { data: { _id: 'wh_2', url: URL_DO_PAINEL } },
    ]);
    const { criada } = await cadastrarEntrada('zk_chave', URL_DO_PAINEL, 'segredo', buscar);

    expect(criada).toBe(true);
  });

  it('a chave vai no cabeçalho, nunca no endereço', async () => {
    const { buscar, chamadas } = responde([{ data: [] }, { data: {} }]);
    await cadastrarEntrada('zk_chave_secreta_de_verdade', URL_DO_PAINEL, 'segredo', buscar);

    for (const chamada of chamadas) {
      expect(chamada.url).not.toContain('zk_chave_secreta_de_verdade');
    }
  });
});
