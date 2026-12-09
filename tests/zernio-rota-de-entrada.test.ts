import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A rota que recebe as entregas da Zernio.
 *
 * O contrato que estes testes guardam é o mesmo que já vale para a Meta, e por
 * motivos medidos:
 *
 * - **Responde 200 sempre, menos em assinatura inválida.** A Zernio desativa a
 *   inscrição depois de 20 fracassos seguidos. Um 500 por evento que não
 *   interessa derrubaria a conexão inteira por causa de um `post.published`.
 * - **Entrega recusada deixa linha, com o motivo, e sem o corpo.** "Chegou e
 *   foi recusado" e "não chegou nada" mandam olhar lugares opostos; em
 *   02/10/2026 esse silêncio, do lado da Meta, levou horas de investigação ao
 *   portal errado.
 * - **Gravar não derruba a resposta.** Banco fora do ar não pode virar
 *   inscrição desativada.
 */

const SEGREDO = 'segredo-de-webhook-de-teste-com-tamanho';

type Gravada = {
  eventoId: string | null;
  evento: string | null;
  contaZernio: string | null;
  assinaturaOk: boolean;
  motivo: string | null;
  corpo: string | null;
};

const gravadas: Gravada[] = [];
let segredoAtual: string | null = SEGREDO;
/** A amarração da conta: `null` é a conta que ninguém amarrou ainda. */
let igAmarrado: string | null = '17841400271562799';

vi.mock('@/lib/repo/zernio-config', () => ({
  lerSegredo: vi.fn(async () => segredoAtual),
}));

vi.mock('@/lib/repo/zernio-contas', () => ({
  igDaContaZernio: vi.fn(async () => igAmarrado),
}));

/* O motor, espionado: o que importa aqui é SE ele roda, e com qual evento. */
const processados: unknown[] = [];
vi.mock('@/lib/process-event', () => ({
  processEvent: vi.fn(async (evento: unknown) => {
    processados.push(evento);
    return { outcome: 'sent', automationId: 7 };
  }),
}));
vi.mock('@/lib/live-deps', () => ({ liveDeps: {} }));
vi.mock('@/lib/webhook-summary', () => ({ summarizeResults: () => 'resumo' }));

const resultados: { eventoId: string | null; resultado: string }[] = [];
vi.mock('@/lib/repo/zernio-entregas', () => ({
  gravarEntrega: vi.fn(async (entrada: Gravada) => {
    const repetida = gravadas.some(
      (g) => g.eventoId !== null && g.eventoId === entrada.eventoId,
    );
    gravadas.push(entrada);
    return !repetida;
  }),
  marcarResultado: vi.fn(async (eventoId: string | null, resultado: string) => {
    resultados.push({ eventoId, resultado });
  }),
}));

const { POST } = await import('@/app/api/webhooks/zernio/route');

const CONTA = { accountId: 'acc_zern_1', platform: 'instagram', username: 'rneaime' };

function corpoDeMensagem(sobrepor: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: 'evt_1',
    event: 'message.received',
    account: CONTA,
    conversation: { id: 'conv_1', platformConversationId: '17841400000000001', status: 'active' },
    message: {
      id: 'msg_1',
      conversationId: 'conv_1',
      platform: 'instagram',
      platformMessageId: 'aWdfZG1f1',
      direction: 'incoming',
      text: 'oi',
      attachments: [],
      sender: { id: '9988776655', username: 'fulana' },
      sentAt: '2026-12-07T10:00:00Z',
      isRead: false,
    },
    ...sobrepor,
  });
}

function assinar(corpo: string, segredo = SEGREDO): string {
  return createHmac('sha256', segredo).update(corpo, 'utf8').digest('hex');
}

const pedido = (corpo: string, assinatura?: string) =>
  new Request('https://painel.test/api/webhooks/zernio', {
    method: 'POST',
    headers: assinatura ? { 'x-zernio-signature': assinatura } : {},
    body: corpo,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;

describe('a rota de entrada da Zernio', () => {
  beforeEach(() => {
    gravadas.length = 0;
    processados.length = 0;
    resultados.length = 0;
    segredoAtual = SEGREDO;
    igAmarrado = '17841400271562799';
  });

  /*
   * O motor roda, e roda uma vez só.
   *
   * As quatro condições estão na rota, e as três que seguram são as que
   * importam: reentrega (o mesmo `evento_id`), amostra do portal deles e conta
   * não amarrada. A primeira é a diferença entre uma DM e cinco; as outras
   * duas são automação disparando por evento que não é de ninguém.
   */
  it('entrega de conta amarrada vai ao motor, com o id da conta do painel', async () => {
    const corpo = corpoDeMensagem();
    await POST(pedido(corpo, assinar(corpo)));

    expect(processados).toHaveLength(1);
    expect(processados[0]).toMatchObject({
      kind: 'message',
      accountIgId: '17841400271562799',
      fromId: '9988776655',
      text: 'oi',
    });
    // O resultado do motor volta para a linha da entrega, em coluna própria:
    // "chegou boa" e "o motor fez o quê" são perguntas diferentes.
    expect(resultados).toEqual([
      { eventoId: 'evt_1', resultado: 'Pronto: automação 7 respondeu.' },
    ]);
  });

  it('reentrega do mesmo evento não processa de novo', async () => {
    const corpo = corpoDeMensagem();
    await POST(pedido(corpo, assinar(corpo)));
    await POST(pedido(corpo, assinar(corpo)));

    expect(gravadas).toHaveLength(2);
    expect(processados).toHaveLength(1);
  });

  it('conta não amarrada não vai ao motor', async () => {
    igAmarrado = null;
    const corpo = corpoDeMensagem();
    await POST(pedido(corpo, assinar(corpo)));

    expect(processados).toHaveLength(0);
  });

  it('amostra de teste do portal deles não vira interação de ninguém', async () => {
    const corpo = corpoDeMensagem({ test: true });
    await POST(pedido(corpo, assinar(corpo)));

    expect(gravadas[0].motivo).toContain('amostra de teste');
    expect(processados).toHaveLength(0);
  });

  it('entrega assinada de conta amarrada é gravada sem motivo, e responde 200', async () => {
    const corpo = corpoDeMensagem();
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(200);
    expect(gravadas).toHaveLength(1);
    expect(gravadas[0]).toMatchObject({
      eventoId: 'evt_1',
      evento: 'message.received',
      contaZernio: 'acc_zern_1',
      assinaturaOk: true,
      motivo: null,
      corpo,
    });
  });

  /*
   * Conta não amarrada é o estado em que a entrega está perfeita e nada
   * acontece: assinatura confere, corpo lido, e o motor não sabe de quem é o
   * evento. A linha tem de dizer isso com o nome do botão, senão a tela mostra
   * entrega entregue e a automação segue muda sem explicação.
   */
  it('conta não amarrada: grava 200 com o motivo que nomeia o botão', async () => {
    igAmarrado = null;
    const corpo = corpoDeMensagem();
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(200);
    expect(gravadas[0].assinaturaOk).toBe(true);
    expect(gravadas[0].motivo).toContain('não amarrada');
    expect(gravadas[0].motivo).toContain('Amarrar as contas');
    // O @ da conta entra para a pessoa saber QUAL conta falta amarrar.
    expect(gravadas[0].motivo).toContain('rneaime');
    // O corpo continua guardado: a entrega é legítima, só não tem dono aqui.
    expect(gravadas[0].corpo).toBe(corpo);
  });

  it('assinatura que não confere: 401, linha com a forma, e sem o corpo', async () => {
    const corpo = corpoDeMensagem();
    const resposta = await POST(pedido(corpo, assinar(corpo, 'outro-segredo')));

    expect(resposta.status).toBe(401);
    expect(gravadas).toHaveLength(1);
    expect(gravadas[0].assinaturaOk).toBe(false);
    expect(gravadas[0].motivo).toContain('assinatura não confere');
    // A forma é o que resolve a dúvida da codificação na primeira entrega de
    // verdade; o valor e o segredo não entram.
    expect(gravadas[0].motivo).toContain('64 caracteres');
    expect(gravadas[0].motivo).not.toContain(SEGREDO);
    expect(gravadas[0].corpo).toBeNull();
  });

  it('corpo de origem não autenticada não é guardado', async () => {
    const corpo = JSON.stringify({ segredo: 'de terceiro' });
    await POST(pedido(corpo, 'naoconfere'));

    expect(gravadas[0].corpo).toBeNull();
  });

  it('sem segredo guardado: 401, e a linha diz isso', async () => {
    segredoAtual = null;
    const corpo = corpoDeMensagem();
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(401);
    expect(gravadas[0].motivo).toContain('segredo');
    expect(gravadas[0].corpo).toBeNull();
  });

  it('sem cabeçalho de assinatura: 401', async () => {
    const corpo = corpoDeMensagem();
    const resposta = await POST(pedido(corpo));

    expect(resposta.status).toBe(401);
    expect(gravadas[0].motivo).toContain('sem cabeçalho');
  });

  it('corpo assinado que não é JSON: 200, com o motivo', async () => {
    const corpo = '<html>manutenção</html>';
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(200);
    expect(gravadas[0].motivo).toContain('não é JSON');
  });

  it('evento que não interessa: 200, e a linha diz qual era', async () => {
    // Um 500 aqui gastaria a escada de reentrega deles e, aos 20 fracassos
    // seguidos, desativaria a inscrição por causa de um evento de publicação.
    const corpo = JSON.stringify({ id: 'evt_9', event: 'post.published', account: CONTA });
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(200);
    expect(gravadas[0].motivo).toContain('evento ignorado: post.published');
    expect(gravadas[0].evento).toBe('post.published');
  });

  it('amostra de teste é conferida e dita por escrito', async () => {
    const corpo = corpoDeMensagem({ test: true });
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(200);
    expect(gravadas[0].motivo).toContain('amostra de teste');
  });

  it('o mesmo evento duas vezes: as duas respondem 200', async () => {
    // A deduplicação é do banco, por `evento_id`. A rota não pode tratar
    // "já estava gravado" como falha: reentrega é normal, e um erro aqui faria
    // a Zernio reentregar de novo, para sempre.
    const corpo = corpoDeMensagem();
    const assinatura = assinar(corpo);

    expect((await POST(pedido(corpo, assinatura))).status).toBe(200);
    expect((await POST(pedido(corpo, assinatura))).status).toBe(200);
  });

  it('falha ao gravar não derruba a resposta', async () => {
    const { gravarEntrega } = await import('@/lib/repo/zernio-entregas');
    vi.mocked(gravarEntrega).mockRejectedValueOnce(new Error('banco fora do ar'));

    const corpo = corpoDeMensagem();
    const resposta = await POST(pedido(corpo, assinar(corpo)));

    expect(resposta.status).toBe(200);
  });
});
