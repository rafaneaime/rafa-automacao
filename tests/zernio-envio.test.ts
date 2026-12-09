import { describe, expect, it, vi } from 'vitest';
import { ErroZernio } from '@/lib/zernio/cliente';
import {
  botoesDaZernio,
  donoDaConversa,
  enviarDm,
  respostaPrivada,
  respostaPublica,
  semPosseDaConversa,
} from '@/lib/zernio/envio';

/*
 * O envio pela Zernio, sem rede.
 *
 * O teste que mais importa aqui é o do nome do botão de link. A Meta chama de
 * `web_url` e eles chamam de `url`; os dois corpos são parecidos o bastante
 * para alguém copiar o da Meta e o 400 só aparecer na primeira DM de verdade,
 * que é a pior hora para descobrir.
 */

const CHAVE = 'zk_uma_chave_de_verdade_com_tamanho_suficiente_1234';
const CONTA = '507f1f77bcf86cd799439011';

function responde(corpo: unknown = { success: true }, status = 200) {
  const chamadas: {
    url: string;
    metodo: string | undefined;
    autorizacao: string | null;
    corpo: Record<string, unknown>;
  }[] = [];
  const buscar = vi.fn(async (url: string | URL | Request, opcoes?: RequestInit) => {
    const cabecalhos = new Headers(opcoes?.headers);
    chamadas.push({
      url: String(url),
      metodo: opcoes?.method,
      autorizacao: cabecalhos.get('authorization'),
      corpo: JSON.parse(String(opcoes?.body ?? '{}')) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { buscar: buscar as unknown as typeof fetch, chamadas };
}

describe('os botões na forma da Zernio', () => {
  it('link vira `url`, e não `web_url`, que é o nome da Meta', () => {
    expect(botoesDaZernio([{ title: 'Pegar o link', url: 'https://exemplo.com' }])).toEqual([
      { type: 'url', title: 'Pegar o link', url: 'https://exemplo.com' },
    ]);
  });

  it('ação vira postback com a carga no `payload`', () => {
    expect(botoesDaZernio([{ title: 'Já sigo', acao: 'JA_SIGO' }])).toEqual([
      { type: 'postback', title: 'Já sigo', payload: 'JA_SIGO' },
    ]);
  });

  it('link ganha quando vêm os dois, como já valia na Meta', () => {
    expect(
      botoesDaZernio([{ title: 'Abrir', url: 'https://exemplo.com', acao: 'IGNORADO' }]),
    ).toEqual([{ type: 'url', title: 'Abrir', url: 'https://exemplo.com' }]);
  });

  it('botão sem link e sem ação não é botão, e carga grande demais fica fora', () => {
    expect(
      botoesDaZernio([
        { title: 'Nada' },
        { title: 'Vazio', url: '' },
        { title: 'Grande', acao: 'x'.repeat(1001) },
      ]),
    ).toEqual([]);
  });

  it('não corta título nem limita a quantidade: a recusa é dos dois lados', () => {
    // Cortar aqui mudaria calado o texto que a compradora escreveu, e eles
    // recusam título acima de 20 caracteres igual à Meta.
    const titulo = 'um titulo bem maior que vinte caracteres';
    const quatro = Array.from({ length: 4 }, (_, i) => ({
      title: titulo,
      url: `https://exemplo.com/${i}`,
    }));
    const saida = botoesDaZernio(quatro);
    expect(saida).toHaveLength(4);
    expect(saida[0]).toMatchObject({ title: titulo });
  });
});

describe('a DM pela Zernio', () => {
  it('manda a chave no cabeçalho e o texto em `message`', async () => {
    const { buscar, chamadas } = responde();
    await enviarDm('17841400000000001', 'oi! te explico', [], CONTA, CHAVE, buscar);

    expect(chamadas[0].metodo).toBe('POST');
    expect(chamadas[0].autorizacao).toBe(`Bearer ${CHAVE}`);
    expect(chamadas[0].url).not.toContain(CHAVE);
    expect(chamadas[0].url).toContain('/inbox/conversations/17841400000000001/messages');
    // `message`, não `text`: o corpo da Meta usa `text` e o deles não.
    expect(chamadas[0].corpo).toEqual({ accountId: CONTA, message: 'oi! te explico' });
  });

  it('sem botão útil, `buttons` não vai no corpo — nem como lista vazia', async () => {
    // `minItems: 1` no mapa deles: `buttons: []` é 400, e esse 400 cairia na
    // automação sem botão, que é a mais comum de todas.
    const { buscar, chamadas } = responde();
    await enviarDm('c1', 'texto', [{ title: 'Nada' }], CONTA, CHAVE, buscar);

    expect('buttons' in chamadas[0].corpo).toBe(false);
  });

  it('com botão, manda os dois campos juntos na mesma mensagem', async () => {
    const { buscar, chamadas } = responde();
    await enviarDm(
      'c1',
      'tá aqui',
      [{ title: 'Abrir', url: 'https://exemplo.com/a' }],
      CONTA,
      CHAVE,
      buscar,
    );

    expect(chamadas[0].corpo).toEqual({
      accountId: CONTA,
      message: 'tá aqui',
      buttons: [{ type: 'url', title: 'Abrir', url: 'https://exemplo.com/a' }],
    });
  });

  it('escapa o id da conversa, que é opaco de propósito', async () => {
    const { buscar, chamadas } = responde();
    await enviarDm('conversa/com barra', 'oi', [], CONTA, CHAVE, buscar);

    expect(chamadas[0].url).toContain('conversa%2Fcom%20barra');
  });

  it('erro deles vira ErroZernio com status e corpo, sem repetir a chave', async () => {
    const { buscar } = responde({ error: 'sem saldo' }, 402);
    const erro = await enviarDm('c1', 'oi', [], CONTA, CHAVE, buscar).catch((e) => e);

    expect(erro).toBeInstanceOf(ErroZernio);
    expect((erro as ErroZernio).status).toBe(402);
    expect((erro as ErroZernio).message).not.toContain(CHAVE);
  });
});

describe('as respostas de comentário', () => {
  it('a pública leva o comentário, para não sair solta no post', async () => {
    const { buscar, chamadas } = responde();
    await respostaPublica('post1', 'com1', 'te mandei no direct', CONTA, CHAVE, buscar);

    expect(chamadas[0].url).toContain('/inbox/comments/post1');
    expect(chamadas[0].corpo).toEqual({
      accountId: CONTA,
      message: 'te mandei no direct',
      commentId: 'com1',
    });
  });

  it('sem comentário, o campo não vai — e aí a resposta é do post', async () => {
    const { buscar, chamadas } = responde();
    await respostaPublica('post1', null, 'oi', CONTA, CHAVE, buscar);

    expect('commentId' in chamadas[0].corpo).toBe(false);
  });

  it('a privada monta o caminho com o post e o comentário, e aceita botão', async () => {
    const { buscar, chamadas } = responde();
    await respostaPrivada(
      'post1',
      'com1',
      'tá aqui o link',
      [{ title: 'Pegar', url: 'https://exemplo.com/b' }],
      CONTA,
      CHAVE,
      buscar,
    );

    expect(chamadas[0].url).toContain('/inbox/comments/post1/com1/private-reply');
    expect(chamadas[0].corpo).toEqual({
      accountId: CONTA,
      message: 'tá aqui o link',
      buttons: [{ type: 'url', title: 'Pegar', url: 'https://exemplo.com/b' }],
    });
  });
});

describe('a conversa que é de outro aplicativo', () => {
  const erroCom = (corpo: unknown, status = 409) =>
    new ErroZernio('recusado', status, JSON.stringify(corpo));

  it('reconhece a recusa por posse nos dois lugares em que eles põem o código', () => {
    expect(semPosseDaConversa(erroCom({ code: 'not_thread_owner' }))).toBe(true);
    expect(semPosseDaConversa(erroCom({ error: { code: 'not_thread_owner' } }))).toBe(true);
  });

  it('não confunde com o outro 409, que é chave de idempotência', () => {
    // Explicar posse de conversa para quem só reenviou rápido demais manda a
    // compradora desconectar ferramenta nenhuma por um erro que passa sozinho.
    expect(semPosseDaConversa(erroCom({ code: 'idempotency_conflict' }))).toBe(false);
  });

  it('não quebra com corpo que não é JSON, nem com erro de outro tipo', () => {
    expect(semPosseDaConversa(new ErroZernio('recusado', 409, '<html>502</html>'))).toBe(false);
    expect(semPosseDaConversa(new Error('rede caiu'))).toBe(false);
  });

  it('diz qual aplicativo é o dono, quando eles contam', () => {
    expect(
      donoDaConversa(erroCom({ code: 'not_thread_owner', details: { ownerAppId: '123456' } })),
    ).toBe('123456');
    expect(donoDaConversa(erroCom({ code: 'not_thread_owner' }))).toBeNull();
    expect(donoDaConversa(new Error('rede caiu'))).toBeNull();
  });
});
