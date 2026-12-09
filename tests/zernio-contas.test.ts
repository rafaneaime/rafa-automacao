import { describe, expect, it, vi } from 'vitest';
import { contaDaZernio, listarContasDaZernio } from '@/lib/zernio/contas';

/*
 * A amarração entre a conta na Zernio e a conta do Instagram.
 *
 * É o valor que o painel não tem de graça: a entrega do webhook traz o id da
 * conta **na Zernio** e o `@`, e nunca o id da conta no Instagram, que é por
 * onde o motor trabalha. Sem essa amarração gravada antes, nenhuma automação
 * dispara — e amarrar pelo campo errado amarra a conta errada, que é pior do
 * que não amarrar.
 *
 * Os dois campos que parecem servir e não servem estão medidos em 07/12/2026,
 * contra a conta de verdade:
 *
 * - `platformUserId` é o id com escopo do aplicativo **deles**. Veio
 *   `30237328889188040` para uma conta cujo id profissional é
 *   `17841400271562799`. Casar por ele amarra um número que só existe dentro
 *   da Zernio.
 * - nesse endereço o id da conta vem em `_id`, e **não** em `accountId` — que
 *   é o nome que a entrega do webhook usa. Ler só um dos dois deixa metade do
 *   conector sem amarração.
 */

const CHAVE = 'zk_uma_chave_de_verdade_com_tamanho_suficiente_1234';

function responde(corpo: unknown, status = 200) {
  const chamadas: string[] = [];
  const buscar = vi.fn(async (url: string | URL | Request) => {
    chamadas.push(String(url));
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { buscar: buscar as unknown as typeof fetch, chamadas };
}

/** Uma conta como a Zernio devolveu em 07/12/2026, reduzida ao que importa. */
function contaCrua(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: '6b1215497a1abd4af474d71a',
    platform: 'instagram',
    platformUserId: '30237328889188040',
    username: 'rneaime',
    isActive: true,
    needsReconnection: false,
    tokenExpiresAt: '2027-02-05T01:00:00.000Z',
    metadata: {
      instagramScopedId: '17841400271562799',
      profileData: { extraData: { instagramScopedId: '17841400271562799' } },
    },
    ...extra,
  };
}

describe('a conta da Zernio, lida', () => {
  it('amarra pelo id da conta profissional, nunca pelo id com escopo do app deles', () => {
    const conta = contaDaZernio(contaCrua());

    expect(conta?.igUserId).toBe('17841400271562799');
    expect(conta?.igUserId).not.toBe('30237328889188040');
    expect(conta?.contaZernio).toBe('6b1215497a1abd4af474d71a');
    expect(conta?.usuario).toBe('rneaime');
  });

  it('aceita `_id`, `accountId` e `id` como o id da conta na Zernio', () => {
    // `_id` neste endereço, `accountId` na entrega do webhook. O mesmo valor
    // com dois nomes, e a amarração tem de valer para os dois lados.
    expect(contaDaZernio(contaCrua({ _id: undefined, accountId: 'abc123' }))?.contaZernio).toBe('abc123');
    expect(contaDaZernio(contaCrua({ _id: undefined, id: 'def456' }))?.contaZernio).toBe('def456');
  });

  it('sem id da conta profissional, devolve amarração vazia em vez de chutar', () => {
    const conta = contaDaZernio(contaCrua({ metadata: { profileData: {} } }));

    // `platformUserId` continua ali, cheio, e não entra: não amarrar é um
    // aviso na tela; amarrar errado é mensagem na conversa de outra pessoa.
    expect(conta?.igUserId).toBeNull();
    expect(conta?.contaZernio).toBe('6b1215497a1abd4af474d71a');
  });

  it('acha o id na segunda fonte quando a primeira não vem', () => {
    const conta = contaDaZernio(
      contaCrua({
        metadata: {
          profileData: { extraData: { instagramScopedId: '17841400271562799' } },
        },
      }),
    );

    expect(conta?.igUserId).toBe('17841400271562799');
  });

  it('conta sem id na Zernio não vira amarração nenhuma', () => {
    expect(contaDaZernio({ platform: 'instagram', username: 'x' })).toBeNull();
    expect(contaDaZernio(null)).toBeNull();
  });

  it('guarda o estado que a tela precisa dizer', () => {
    const conta = contaDaZernio(
      contaCrua({ isActive: false, needsReconnection: true, platform: 'instagram' }),
    );

    expect(conta?.ativa).toBe(false);
    expect(conta?.precisaReconectar).toBe(true);
    expect(conta?.plataforma).toBe('instagram');
    expect(conta?.tokenVenceEm).toBe('2027-02-05T01:00:00.000Z');
  });

  it('campo ausente não é `false`: sem o estado, a tela não afirma nada', () => {
    const conta = contaDaZernio(
      contaCrua({ isActive: undefined, needsReconnection: undefined, tokenExpiresAt: undefined }),
    );

    expect(conta?.ativa).toBeNull();
    expect(conta?.precisaReconectar).toBeNull();
    expect(conta?.tokenVenceEm).toBeNull();
  });
});

describe('a listagem das contas', () => {
  it('lê o envelope `accounts` e pede a chave no cabeçalho', async () => {
    const { buscar, chamadas } = responde({ accounts: [contaCrua()] });
    const contas = await listarContasDaZernio(CHAVE, buscar);

    expect(contas).toHaveLength(1);
    expect(contas[0].igUserId).toBe('17841400271562799');
    expect(chamadas[0]).toContain('/accounts');
    expect(chamadas[0]).not.toContain(CHAVE);
  });

  it('serve também o envelope `data`, que eles usam em outros endereços', async () => {
    const { buscar } = responde({ data: [contaCrua()] });
    expect(await listarContasDaZernio(CHAVE, buscar)).toHaveLength(1);
  });

  it('traz as contas de outras plataformas, marcadas, em vez de escondê-las', async () => {
    // O espaço pode ter WhatsApp e Facebook conectados. Esconder faria a tela
    // dizer "uma conta" para quem vê três no painel da Zernio.
    const { buscar } = responde({
      accounts: [contaCrua(), contaCrua({ _id: 'outro', platform: 'facebook', metadata: {} })],
    });
    const contas = await listarContasDaZernio(CHAVE, buscar);

    expect(contas.map((c) => c.plataforma)).toEqual(['instagram', 'facebook']);
    expect(contas[1].igUserId).toBeNull();
  });
});
