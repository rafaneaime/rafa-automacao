import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analisarSql, motivoDestrutivo } from '@/lib/sql-statements';

/*
 * O botão "Conectar pela Zernio", do lado de dentro.
 *
 * O que torna este caminho possível está escrito no mapa deles: o cadastro de
 * aplicativo é ABERTO (RFC 7591, "no API key and no approval step") e pode ser
 * "once per app (or per install...)". Então ninguém cadastra nada à mão: o
 * painel de quem comprou se cadastra sozinho, com o endereço dela, e guarda o
 * `client_id` no banco dela. Nenhuma credencial nossa viaja no pacote.
 *
 * Três coisas que estes testes guardam, e nenhuma é detalhe:
 *
 * - **PKCE é obrigatório para todo cliente** ("S256, required for every
 *   client"). O desafio é o hash do verificador, e o verificador nunca sai do
 *   banco dela: sem isso quem interceptar o código autoriza no lugar dela;
 * - **o pedido é de uma vez só**. O `estado` volta da Zernio pelo navegador, e
 *   é ele que diz que a volta é da ida que este painel começou;
 * - **o escopo pedido é o que o painel usa**, conferido endereço por endereço
 *   no mapa deles. Escopo de menos vira 403 semanas depois, numa tela que
 *   ninguém ligou com o botão.
 */

const banco = vi.hoisted(() => ({
  sql: vi.fn(async (..._args: unknown[]) => [] as unknown[]),
}));
vi.mock('@/lib/db', () => ({
  sql: Object.assign(banco.sql, {
    transaction: (consultas: Promise<unknown>[]) => Promise.all(consultas),
  }),
}));

import {
  consumirPedido,
  iniciarPedido,
  lerCliente,
  salvarCliente,
} from '@/lib/repo/zernio-config';
import {
  enderecoDeAutorizacao,
  ErroDeAutorizacao,
  ESCOPO_DO_PAINEL,
  registrarCliente,
  sortearPkce,
  trocarCodigo,
  ZERNIO_AUTORIZAR_URL,
  ZERNIO_REGISTRO_URL,
  ZERNIO_TOKEN_URL,
} from '@/lib/zernio/oauth';
import { FERRAMENTAS_DA_CONEXAO } from '@/lib/zernio/conexao';

const consulta = (n = 0) => (banco.sql.mock.calls[n][0] as TemplateStringsArray).join('?');
const valores = (n = 0) => banco.sql.mock.calls[n].slice(1);

const RETORNO = 'https://painel-da-compradora.vercel.app/api/painel/zernio/retorno';
const CLIENTE = 'late_cid_do_painel_dela';
const TOKEN_DO_REGISTRO = 'late_rat_para_apagar_o_cadastro';
const VERIFICADOR = 'verificador_de_mentira_com_tamanho_de_verdade_123456';
const CODIGO = 'late_code_que_volta_no_navegador';

/*
 * `buscar` recebe os argumentos tipados para que a leitura da chamada seja
 * conferida pelo compilador: mock sem tipo deixa `calls[0][1]` virar `any`, e
 * um `any` aqui aceitaria qualquer coisa como corpo enviado.
 */
function resposta(corpo: unknown, status = 200) {
  return vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify(corpo), { status }));
}

const endereco = (buscar: { mock: { calls: unknown[][] } }) => String(buscar.mock.calls[0][0]);
const corpoEnviado = (buscar: { mock: { calls: unknown[][] } }) =>
  String((buscar.mock.calls[0][1] as RequestInit).body);

beforeEach(() => {
  banco.sql.mockClear();
  banco.sql.mockResolvedValue([]);
});

describe('a migração do cadastro do aplicativo', () => {
  const fonte = () => readFileSync('db/migrations/052-cliente-da-zernio.sql', 'utf8');

  it('só acrescenta colunas, e roda duas vezes sem reclamar', () => {
    const comandos = analisarSql(fonte());
    expect(comandos.length).toBeGreaterThan(0);
    expect(comandos.map((c) => motivoDestrutivo(c.codigo)).filter(Boolean)).toEqual([]);
    expect(
      comandos.every((c) => /alter table zernio_config add column if not exists/i.test(c.codigo)),
    ).toBe(true);
  });

  it('não traz credencial nenhuma como valor padrão', () => {
    // ARCHITECTURE.md §15: nem o identificador do aplicativo vem de fábrica.
    // Cada instalação cadastra o dela, e é esse o ponto deste caminho.
    expect(fonte()).not.toMatch(/default\s+'(late_|[A-Za-z0-9_]{12,})/);
  });
});

describe('o escopo que o botão pede', () => {
  /*
   * Conferido no mapa deles, endereço por endereço do que este painel chama:
   *
   * - `/inbox/conversations`, `/inbox/comments` e os envios: messaging:write;
   * - `/accounts` (a amarração): accounts:read;
   * - `/webhooks/settings` (cadastrar este painel): automations:write;
   * - `/accounts/{id}/posts` (o seletor de publicação do editor): posts:read.
   *
   * O último é o que se esquece: sem ele o editor de automação abre e o
   * seletor de publicação devolve 403, longe de qualquer tela que fale da
   * Zernio.
   */
  it('cobre os quatro grupos que o painel usa, e nada além', () => {
    expect(ESCOPO_DO_PAINEL.split(' ').sort()).toEqual([
      'accounts:read',
      'automations:write',
      'messaging:write',
      'posts:read',
    ]);
  });

  it('não pede nada que gaste dinheiro dela nem publique no nome dela', () => {
    for (const proibido of ['ads:write', 'money:write', 'posts:write', 'commerce:write']) {
      expect(ESCOPO_DO_PAINEL).not.toContain(proibido);
    }
  });
});

describe('o cadastro do aplicativo na Zernio', () => {
  it('cadastra como cliente público, com o endereço de volta deste painel', async () => {
    const buscar = resposta(
      {
        client_id: CLIENTE,
        registration_access_token: TOKEN_DO_REGISTRO,
        registration_client_uri: `https://zernio.com/api/oauth/register/${CLIENTE}`,
      },
      201,
    );

    const cadastrado = await registrarCliente(RETORNO, buscar);

    expect(endereco(buscar)).toBe(ZERNIO_REGISTRO_URL);
    const corpo = JSON.parse(corpoEnviado(buscar)) as Record<string, unknown>;
    expect(corpo.redirect_uris).toEqual([RETORNO]);
    // Cliente público de propósito: o `client_secret` que eles devolvem "is
    // never checked: do not rely on it", então guardar segredo nenhum é mais
    // honesto do que guardar um que não vale nada.
    expect(corpo.token_endpoint_auth_method).toBe('none');
    expect(corpo.grant_types).toContain('refresh_token');
    expect(corpo.scope).toBe(ESCOPO_DO_PAINEL);
    expect(String(corpo.client_name)).not.toBe('');

    expect(cadastrado).toEqual({
      cliente: CLIENTE,
      tokenDoRegistro: TOKEN_DO_REGISTRO,
      urlDoRegistro: `https://zernio.com/api/oauth/register/${CLIENTE}`,
      retorno: RETORNO,
    });
  });

  it('recusa endereço de volta que não seja desta instalação', async () => {
    // O endereço vem do pedido que chegou, e não de variável de ambiente: um
    // endereço fixo mandaria a autorização de toda compradora para o painel de
    // outra pessoa. Esta guarda é a que impede que isso passe calado.
    const buscar = resposta({}, 201);
    for (const torto of ['', 'nao-e-endereco', 'javascript:alert(1)']) {
      await expect(registrarCliente(torto, buscar)).rejects.toThrow(ErroDeAutorizacao);
    }
    expect(buscar).not.toHaveBeenCalled();
  });

  it('a recusa deles vira motivo, sem repetir o token do cadastro', async () => {
    const buscar = resposta(
      { error: 'invalid_redirect_uri', error_description: 'Redirect URI not allowed' },
      400,
    );

    await expect(registrarCliente(RETORNO, buscar)).rejects.toMatchObject({
      motivo: 'invalid_redirect_uri',
      // Cadastro recusado não é autorização dela acabada: mandar ela clicar de
      // novo não conserta um endereço errado nosso.
      precisaReconectar: false,
    });
  });

  it('resposta sem identificador é resposta estranha, não cadastro bom', async () => {
    const buscar = resposta({ registration_access_token: TOKEN_DO_REGISTRO }, 201);
    await expect(registrarCliente(RETORNO, buscar)).rejects.toMatchObject({
      motivo: 'resposta_estranha',
    });
  });
});

describe('o PKCE', () => {
  it('o desafio é o hash do verificador, como eles exigem', () => {
    const { verificador, desafio } = sortearPkce();
    expect(desafio).toBe(createHash('sha256').update(verificador).digest('base64url'));
  });

  it('o verificador é longo e não precisa de escape em URL', () => {
    const { verificador } = sortearPkce();
    expect(verificador.length).toBeGreaterThanOrEqual(43);
    expect(verificador).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('cada pedido sorteia um par novo', () => {
    expect(sortearPkce().verificador).not.toBe(sortearPkce().verificador);
  });
});

describe('o endereço para onde o botão manda ela', () => {
  const montado = () =>
    new URL(
      enderecoDeAutorizacao({
        cliente: CLIENTE,
        retorno: RETORNO,
        estado: 'estado-desta-ida',
        desafio: 'desafio-desta-ida',
      }),
    );

  it('é a tela de autorização deles, com o que o mapa pede', () => {
    const url = montado();
    expect(`${url.origin}${url.pathname}`).toBe(ZERNIO_AUTORIZAR_URL);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(CLIENTE);
    expect(url.searchParams.get('redirect_uri')).toBe(RETORNO);
    expect(url.searchParams.get('scope')).toBe(ESCOPO_DO_PAINEL);
    expect(url.searchParams.get('state')).toBe('estado-desta-ida');
    expect(url.searchParams.get('code_challenge')).toBe('desafio-desta-ida');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('não leva o verificador no endereço', () => {
    // O verificador é o segredo que prova, na troca, que quem volta é quem
    // foi. No endereço ele iria para o histórico do navegador dela e para o
    // registro de acesso deles, e o PKCE não protegeria mais nada.
    const { verificador, desafio } = sortearPkce();
    const url = enderecoDeAutorizacao({
      cliente: CLIENTE,
      retorno: RETORNO,
      estado: 'e',
      desafio,
    });
    expect(url).not.toContain(verificador);
  });
});

describe('a troca do código pelo token', () => {
  it('manda o formulário que eles documentam, com o verificador', async () => {
    const buscar = resposta({
      access_token: 'late_at_novo',
      refresh_token: 'late_rt_novo',
      expires_in: 3600,
      scope: ESCOPO_DO_PAINEL,
    });

    const token = await trocarCodigo(
      { codigo: CODIGO, verificador: VERIFICADOR, cliente: CLIENTE, retorno: RETORNO },
      buscar,
      1_000_000,
    );

    expect(endereco(buscar)).toBe(ZERNIO_TOKEN_URL);
    const corpo = new URLSearchParams(corpoEnviado(buscar));
    expect(corpo.get('grant_type')).toBe('authorization_code');
    expect(corpo.get('client_id')).toBe(CLIENTE);
    expect(corpo.get('code')).toBe(CODIGO);
    expect(corpo.get('code_verifier')).toBe(VERIFICADOR);
    // Tem de ser o MESMO endereço da ida: eles conferem, e diferença aqui vira
    // `invalid_grant` sem dizer qual dos dois estava errado.
    expect(corpo.get('redirect_uri')).toBe(RETORNO);
    expect(corpo.get('client_secret')).toBeNull();

    expect(token).toEqual({
      acesso: 'late_at_novo',
      renovacao: 'late_rt_novo',
      expiraEm: new Date(1_000_000 + 3600 * 1000),
      escopo: ESCOPO_DO_PAINEL,
    });
  });

  it('código gasto ou vencido manda ela clicar de novo', async () => {
    // Aqui `invalid_grant` é o contrário do que é na renovação: não há o que
    // tentar de novo sozinho, e clicar no botão outra vez é exatamente o
    // conserto.
    const buscar = resposta(
      { error: 'invalid_grant', error_description: 'Authorization code already used' },
      400,
    );

    await expect(
      trocarCodigo({ codigo: CODIGO, verificador: VERIFICADOR, cliente: CLIENTE, retorno: RETORNO }, buscar),
    ).rejects.toMatchObject({ motivo: 'invalid_grant', precisaReconectar: true });
  });

  it('a mensagem do erro nunca repete o código nem o verificador', async () => {
    const buscar = resposta({ error: 'invalid_request' }, 400);
    const erro = await trocarCodigo(
      { codigo: CODIGO, verificador: VERIFICADOR, cliente: CLIENTE, retorno: RETORNO },
      buscar,
    ).catch((e: Error) => e);

    expect(String(erro)).not.toContain(CODIGO);
    expect(String(erro)).not.toContain(VERIFICADOR);
  });
});

describe('o cadastro guardado no banco dela', () => {
  it('guarda identificador, token do cadastro e o endereço que foi cadastrado', async () => {
    await salvarCliente({
      cliente: CLIENTE,
      tokenDoRegistro: TOKEN_DO_REGISTRO,
      urlDoRegistro: 'https://zernio.com/api/oauth/register/x',
      retorno: RETORNO,
    });

    expect(consulta()).toMatch(/update zernio_config\s+set cliente =/i);
    expect(valores()).toContain(CLIENTE);
    // O endereço cadastrado fica junto porque é ele que diz quando o cadastro
    // envelheceu: eles não têm como ATUALIZAR um cliente ("There is no
    // endpoint to update a client: register a new one"), então domínio novo
    // pede cadastro novo, e sem esta coluna isso passaria calado.
    expect(valores()).toContain(RETORNO);
  });

  it('painel sem a migração não tem cadastro, e isso não é erro', async () => {
    banco.sql.mockRejectedValueOnce(new Error('column "cliente" does not exist'));
    await expect(lerCliente()).resolves.toBeNull();
  });

  it('linha sem identificador também não é cadastro', async () => {
    banco.sql.mockResolvedValueOnce([{ cliente: null, cliente_retorno: null }]);
    await expect(lerCliente()).resolves.toBeNull();
  });
});

describe('o pedido de autorização em andamento', () => {
  it('guarda o estado e o verificador com hora de vencer', async () => {
    await iniciarPedido('estado-desta-ida', VERIFICADOR, 600);

    expect(consulta()).toMatch(/update zernio_config\s+set pedido_estado =/i);
    expect(consulta()).toMatch(/make_interval/i);
    expect(valores()).toContain('estado-desta-ida');
    expect(valores()).toContain(VERIFICADOR);
  });

  it('entrega o verificador uma vez só, e só para o estado que voltou', async () => {
    banco.sql.mockResolvedValueOnce([{ verificador: VERIFICADOR }]);
    await expect(consumirPedido('estado-desta-ida')).resolves.toBe(VERIFICADOR);

    const sql = consulta();
    expect(sql).toMatch(/pedido_estado = \?/i);
    expect(sql).toMatch(/pedido_expira_em > now\(\)/i);
    /*
     * A leitura vem de ANTES da limpeza, e é por isso que ela está num `with`.
     * `update ... returning pedido_verificador` devolveria o valor NOVO da
     * coluna, que acabou de virar nulo: o pedido seria apagado e a troca
     * ficaria sem verificador, falhando com `invalid_grant` sem motivo visível.
     */
    expect(sql).toMatch(/^\s*with /i);
    expect(sql).toMatch(/set pedido_estado = null/i);
  });

  it('estado que não casa não entrega nada', async () => {
    banco.sql.mockResolvedValueOnce([]);
    await expect(consumirPedido('estado-de-outra-ida')).resolves.toBeNull();
  });
});

describe('a renovação depois do botão', () => {
  it('pega o identificador do aplicativo no banco dela, não em variável de ambiente', async () => {
    /*
     * Não existe um aplicativo nosso compartilhado: cada instalação cadastra o
     * dela. Uma variável de ambiente aqui estaria vazia em toda instalação que
     * ninguém configurou, e a renovação morreria dias depois do botão, longe
     * da causa.
     */
    banco.sql.mockResolvedValueOnce([{ cliente: CLIENTE, cliente_retorno: RETORNO }]);
    const buscar = resposta({
      access_token: 'a',
      refresh_token: 'r',
      expires_in: 3600,
      scope: ESCOPO_DO_PAINEL,
    });
    const antes = globalThis.fetch;
    globalThis.fetch = buscar as unknown as typeof fetch;
    try {
      await FERRAMENTAS_DA_CONEXAO.renovar('late_rt_de_antes');
    } finally {
      globalThis.fetch = antes;
    }

    expect(new URLSearchParams(corpoEnviado(buscar)).get('client_id')).toBe(CLIENTE);
  });

  it('sem cadastro no banco, a renovação diz o que falta em vez de pedir reconexão', async () => {
    banco.sql.mockResolvedValueOnce([]);
    await expect(FERRAMENTAS_DA_CONEXAO.renovar('late_rt_de_antes')).rejects.toMatchObject({
      motivo: 'cliente_nao_configurado',
      precisaReconectar: false,
    });
  });
});
