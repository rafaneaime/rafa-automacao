import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analisarSql, motivoDestrutivo } from '@/lib/sql-statements';

/*
 * O token da conexão pela Zernio, e por que ele precisa de dono único.
 *
 * A chave colada nunca vencia. O token do botão vence em 1 hora, e o de
 * renovação vale 30 dias e é TROCADO a cada uso — o mapa deles diz, em letra:
 * "Every refresh returns a new refresh token and retires the one you sent".
 *
 * Daí o perigo que estes testes guardam, que também está escrito lá: mandar um
 * de renovação já substituído, DEPOIS que o substituto foi usado, "revokes the
 * whole grant" e a compradora precisa autorizar de novo. Ou seja: uma gravação
 * perdida no banco não custa uma renovação, custa a conexão dela.
 *
 * Por isso duas coisas são testadas aqui e não são detalhe:
 *
 * - a renovação é reivindicada antes de falar com eles (dono único), e quem
 *   perde a disputa segue com o token que ainda está valendo;
 * - a gravação só vale se a linha ainda tiver o MESMO de renovação que foi
 *   mandado. Se outra já gravou, a minha é descartada em vez de sobrescrever.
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
  guardarTokenRenovado,
  liberarRenovacao,
  reivindicarRenovacao,
} from '@/lib/repo/zernio-config';
import { ErroDeAutorizacao, renovarToken, ZERNIO_TOKEN_URL } from '@/lib/zernio/oauth';
import {
  credencialDaConexao,
  manterConexaoDaZernio,
  MARGEM_DE_RENOVACAO_MS,
} from '@/lib/zernio/conexao';

const consulta = (n = 0) => (banco.sql.mock.calls[n][0] as TemplateStringsArray).join('?');
const valores = (n = 0) => banco.sql.mock.calls[n].slice(1);

const RENOVACAO = 'late_rt_de_antes_0000';
const ACESSO = 'late_at_de_antes_0000';

function respostaDoToken(corpo: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(corpo), { status }));
}

beforeEach(() => {
  banco.sql.mockClear();
  banco.sql.mockResolvedValue([]);
});

describe('a migração do token', () => {
  const fonte = () => readFileSync('db/migrations/051-token-da-zernio.sql', 'utf8');

  it('só acrescenta colunas, e roda duas vezes sem reclamar', () => {
    const comandos = analisarSql(fonte());
    expect(comandos.length).toBeGreaterThan(0);
    expect(comandos.map((c) => motivoDestrutivo(c.codigo)).filter(Boolean)).toEqual([]);
    expect(
      comandos.every((c) => /alter table zernio_config add column if not exists/i.test(c.codigo)),
    ).toBe(true);
  });

  it('não traz credencial nenhuma como valor padrão', () => {
    // Mesma regra da chave (ARCHITECTURE.md §15): nenhuma credencial nossa
    // entra no banco de quem comprou, nem como padrão.
    expect(fonte()).not.toMatch(/default\s+'(late_|[A-Za-z0-9_]{12,})/);
  });
});

describe('a renovação na Zernio', () => {
  it('pede pelo formulário que eles documentam, no endereço deles', async () => {
    const buscar = respostaDoToken({
      access_token: 'late_at_novo',
      refresh_token: 'late_rt_novo',
      expires_in: 3600,
      scope: 'messaging:write',
    });

    await renovarToken(RENOVACAO, 'late_cid_nosso', buscar);

    const [endereco, pedido] = buscar.mock.calls[0] as unknown as [string, RequestInit];
    expect(endereco).toBe(ZERNIO_TOKEN_URL);
    expect((pedido.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    const corpo = new URLSearchParams(String(pedido.body));
    expect(corpo.get('grant_type')).toBe('refresh_token');
    expect(corpo.get('client_id')).toBe('late_cid_nosso');
    expect(corpo.get('refresh_token')).toBe(RENOVACAO);
  });

  it('devolve o par novo e a hora de vencer, contada do que eles mandaram', async () => {
    const buscar = respostaDoToken({
      access_token: 'late_at_novo',
      refresh_token: 'late_rt_novo',
      expires_in: 3600,
      scope: 'messaging:write accounts:read',
    });

    const token = await renovarToken(RENOVACAO, 'late_cid_nosso', buscar, 1_000_000);

    expect(token).toEqual({
      acesso: 'late_at_novo',
      renovacao: 'late_rt_novo',
      expiraEm: new Date(1_000_000 + 3600 * 1000),
      escopo: 'messaging:write accounts:read',
    });
  });

  it('diz que precisa reconectar quando o de renovação morreu, sem repetir o token', async () => {
    const buscar = respostaDoToken(
      { error: 'invalid_grant', error_description: 'Refresh token reused; authorization revoked' },
      400,
    );

    const erro = await renovarToken(RENOVACAO, 'late_cid_nosso', buscar).catch((e) => e);

    expect(erro).toBeInstanceOf(ErroDeAutorizacao);
    expect((erro as ErroDeAutorizacao).motivo).toBe('invalid_grant');
    expect((erro as ErroDeAutorizacao).precisaReconectar).toBe(true);
    // O registro é lido por mais gente do que o banco.
    expect(String(erro)).not.toContain(RENOVACAO);
  });

  it('tropeço de rede não vira pedido de reconectar', async () => {
    // Reconectar é trabalho dela, na mão. Mandar ela fazer isso porque a rede
    // caiu por um segundo é gastar a paciência dela com o nosso problema.
    const buscar = respostaDoToken({ error: 'server_error' }, 500);

    const erro = await renovarToken(RENOVACAO, 'late_cid_nosso', buscar).catch((e) => e);

    expect((erro as ErroDeAutorizacao).precisaReconectar).toBe(false);
  });
});

describe('a reserva da renovação', () => {
  it('entrega o de renovação a uma chamada só, e marca até quando', async () => {
    banco.sql.mockResolvedValueOnce([{ token_renovacao: RENOVACAO }]);

    const meu = await reivindicarRenovacao(30);

    expect(meu).toBe(RENOVACAO);
    expect(consulta()).toMatch(/update zernio_config\s+set renovando_ate/i);
    expect(consulta()).toMatch(/renovando_ate is null or renovando_ate < now\(\)/i);
    expect(valores()).toContain(30);
  });

  it('devolve nada quando outra chamada já reservou', async () => {
    banco.sql.mockResolvedValueOnce([]);

    expect(await reivindicarRenovacao(30)).toBeNull();
  });

  it('a gravação só vale se a linha ainda tiver o de renovação que foi mandado', async () => {
    banco.sql.mockResolvedValueOnce([{ id: 1 }]);

    const guardou = await guardarTokenRenovado(RENOVACAO, {
      acesso: 'late_at_novo',
      renovacao: 'late_rt_novo',
      expiraEm: new Date(0),
      escopo: 'messaging:write',
    });

    expect(guardou).toBe(true);
    expect(consulta()).toMatch(/where id = 1 and token_renovacao = \?/i);
    expect(valores()).toContain(RENOVACAO);
  });

  it('corrida perdida não sobrescreve o que a outra gravou', async () => {
    // Sobrescrever aqui é o que revoga o acesso dela mais tarde: a linha
    // ficaria com um de renovação já substituído, e o substituto já usado.
    banco.sql.mockResolvedValueOnce([]);

    const guardou = await guardarTokenRenovado(RENOVACAO, {
      acesso: 'late_at_novo',
      renovacao: 'late_rt_novo',
      expiraEm: new Date(0),
      escopo: '',
    });

    expect(guardou).toBe(false);
  });

  it('liberar a reserva deixa a próxima tentar, e não mexe no token', async () => {
    await liberarRenovacao();

    expect(consulta()).toMatch(/set renovando_ate = null/i);
    expect(consulta()).not.toMatch(/token =/i);
  });
});

describe('a credencial do momento', () => {
  const vencendoEm = (ms: number) => ({
    acesso: ACESSO,
    renovacao: RENOVACAO,
    expiraEm: new Date(1_000_000 + ms),
    escopo: 'messaging:write',
  });

  function ferramentas(sobre: Partial<Parameters<typeof credencialDaConexao>[0]> = {}) {
    return {
      agora: () => 1_000_000,
      lerChave: vi.fn(async () => 'zk_a_chave_colada_de_hoje_1234'),
      lerToken: vi.fn(async () => vencendoEm(60 * 60 * 1000)),
      reivindicarRenovacao: vi.fn(async () => RENOVACAO),
      guardarTokenRenovado: vi.fn(async () => true),
      liberarRenovacao: vi.fn(async () => {}),
      renovar: vi.fn(async () => vencendoEm(60 * 60 * 1000)),
      ...sobre,
    };
  }

  it('sem token, é a chave colada que vale', async () => {
    // A instalação que já está no ar não muda de credencial por causa disto.
    const f = ferramentas({ lerToken: vi.fn(async () => null) });

    expect(await credencialDaConexao(f)).toBe('zk_a_chave_colada_de_hoje_1234');
    expect(f.reivindicarRenovacao).not.toHaveBeenCalled();
  });

  it('token com folga vai como está, sem pedir nada a ninguém', async () => {
    const f = ferramentas({ lerToken: vi.fn(async () => vencendoEm(MARGEM_DE_RENOVACAO_MS + 1)) });

    expect(await credencialDaConexao(f)).toBe(ACESSO);
    expect(f.renovar).not.toHaveBeenCalled();
  });

  it('perto de vencer, renova com o de renovação reservado e guarda o par novo', async () => {
    const novo = {
      acesso: 'late_at_novo',
      renovacao: 'late_rt_novo',
      expiraEm: new Date(2_000_000),
      escopo: 'messaging:write',
    };
    const f = ferramentas({
      lerToken: vi.fn(async () => vencendoEm(MARGEM_DE_RENOVACAO_MS - 1)),
      renovar: vi.fn(async () => novo),
    });

    expect(await credencialDaConexao(f)).toBe('late_at_novo');
    expect(f.renovar).toHaveBeenCalledWith(RENOVACAO);
    expect(f.guardarTokenRenovado).toHaveBeenCalledWith(RENOVACAO, novo);
  });

  it('quem perde a reserva segue com o token que ainda está valendo', async () => {
    // É por isso que a renovação começa dez minutos antes: quem perde a
    // disputa tem dez minutos de token bom na mão, e não precisa esperar.
    const f = ferramentas({
      lerToken: vi.fn(async () => vencendoEm(MARGEM_DE_RENOVACAO_MS - 1)),
      reivindicarRenovacao: vi.fn(async () => null),
    });

    expect(await credencialDaConexao(f)).toBe(ACESSO);
    expect(f.renovar).not.toHaveBeenCalled();
  });

  it('token já vencido e reserva perdida: lê de novo, que é onde o novo está', async () => {
    /*
     * O painel acordando depois de um tempo parado cai aqui: o token morreu e
     * duas chamadas chegam juntas. Quem perde a reserva não pode seguir com o
     * token morto -- isso é um 401 garantido, e o aviso dela não é respondido.
     * Quem ganhou acabou de gravar o novo na mesma linha.
     */
    const renovado = {
      acesso: 'late_at_da_outra_chamada',
      renovacao: 'late_rt_da_outra_chamada',
      expiraEm: new Date(2_000_000),
      escopo: 'messaging:write',
    };
    const lerToken = vi
      .fn<() => Promise<typeof renovado | null>>()
      .mockResolvedValueOnce(vencendoEm(-1))
      .mockResolvedValueOnce(renovado);
    const f = ferramentas({ lerToken, reivindicarRenovacao: vi.fn(async () => null) });

    expect(await credencialDaConexao(f)).toBe('late_at_da_outra_chamada');
    expect(lerToken).toHaveBeenCalledTimes(2);
  });

  it('renovação que falhou libera a reserva, para a próxima poder tentar', async () => {
    const f = ferramentas({
      lerToken: vi.fn(async () => vencendoEm(MARGEM_DE_RENOVACAO_MS - 1)),
      renovar: vi.fn(async () => {
        throw new ErroDeAutorizacao('a Zernio recusou a renovação.', 'server_error', false);
      }),
    });

    await expect(credencialDaConexao(f)).rejects.toBeInstanceOf(ErroDeAutorizacao);
    expect(f.liberarRenovacao).toHaveBeenCalled();
    expect(f.guardarTokenRenovado).not.toHaveBeenCalled();
  });

  /*
   * A rotina diária é o que mantém a conexão viva num painel parado.
   *
   * O de renovação vale 30 dias. Painel sem movimento nenhum por um mês
   * acordaria desconectado, e a compradora descobriria isso quando uma
   * automação não respondesse. Renovando todo dia, a janela nunca se fecha.
   *
   * E ela nunca estoura: a rotina também renova o token da Meta, e derrubar a
   * renovação da Meta por causa da Zernio seria trocar um defeito por dois.
   */
  it('a manutenção diária não faz nada quando a conexão é a chave colada', async () => {
    const f = ferramentas({ lerToken: vi.fn(async () => null) });

    expect(await manterConexaoDaZernio(f)).toBe('sem-token');
    expect(f.renovar).not.toHaveBeenCalled();
  });

  it('a manutenção diária renova mesmo com o token ainda bom, para a janela não fechar', async () => {
    const f = ferramentas({ lerToken: vi.fn(async () => vencendoEm(50 * 60 * 1000)) });

    expect(await manterConexaoDaZernio(f)).toBe('renovada');
    expect(f.renovar).toHaveBeenCalledWith(RENOVACAO);
  });

  it('autorização acabada vira um aviso, e não um erro que derruba a rotina', async () => {
    const f = ferramentas({
      renovar: vi.fn(async () => {
        throw new ErroDeAutorizacao('acabou.', 'invalid_grant', true);
      }),
    });

    expect(await manterConexaoDaZernio(f)).toBe('precisa-reconectar');
    expect(f.liberarRenovacao).toHaveBeenCalled();
  });

  it('tropeço de rede na manutenção diária também não estoura', async () => {
    const f = ferramentas({
      renovar: vi.fn(async () => {
        throw new ErroDeAutorizacao('caiu.', 'server_error', false);
      }),
    });

    expect(await manterConexaoDaZernio(f)).toBe('falhou');
  });
});
