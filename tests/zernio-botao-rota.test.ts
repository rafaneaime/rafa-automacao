import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/*
 * O botão "Conectar pela Zernio", do lado de fora: as duas rotas e a tela.
 *
 * A ida e a volta são o mesmo pedido partido em dois, e o que os amarra está no
 * banco dela: o `estado` prova que a volta é desta ida, e o verificador do PKCE
 * prova que quem volta é quem foi. Estes testes guardam os dois, e guardam
 * também o que não pode aparecer: código, token e verificador nunca entram em
 * URL nem em registro.
 *
 * O endereço de volta é montado a partir do pedido que chegou, nunca de
 * variável de ambiente. Endereço fixo mandaria a autorização de toda
 * compradora para o painel de outra pessoa -- a mesma razão que já vale para o
 * cadastro do aviso.
 */

const CODIGO = 'late_code_que_volta_no_navegador';
const VERIFICADOR = 'verificador_guardado_no_banco_dela_123456789';
const CLIENTE = 'late_cid_do_painel_dela';
const RETORNO = 'https://painel.test/api/painel/zernio/retorno';

const m = vi.hoisted(() => ({
  logado: true,
  lerCliente: vi.fn<() => Promise<{
    cliente: string;
    tokenDoRegistro: string;
    urlDoRegistro: string;
    retorno: string;
  } | null>>(),
  salvarCliente: vi.fn<(c: unknown) => Promise<void>>(),
  iniciarPedido: vi.fn<(estado: string, verificador: string) => Promise<void>>(),
  consumirPedido: vi.fn<(estado: string) => Promise<string | null>>(),
  salvarToken: vi.fn<(t: unknown, espaco: string) => Promise<void>>(),
  registrarCliente: vi.fn<(retorno: string) => Promise<{
    cliente: string;
    tokenDoRegistro: string;
    urlDoRegistro: string;
    retorno: string;
  }>>(),
  trocarCodigo: vi.fn<(p: {
    codigo: string;
    verificador: string;
    cliente: string;
    retorno: string;
  }) => Promise<{ acesso: string; renovacao: string; expiraEm: Date; escopo: string }>>(),
  conexao: vi.fn(async () => ({
    temChave: false,
    chaveFinal: '',
    espaco: '',
    atualizadoEm: null as Date | null,
    comoConectou: 'nenhuma' as 'chave' | 'botao' | 'nenhuma',
    escopo: '',
  })),
}));

vi.mock('@/lib/auth', () => ({
  isLoggedIn: async () => m.logado,
  requirePanelSession: async () => {},
}));
vi.mock('@/lib/repo/zernio-config', () => ({
  lerConexao: m.conexao,
  lerChave: async () => null,
  lerToken: async () => null,
  salvarChave: async () => {},
  apagarConexao: async () => {},
  reivindicarRenovacao: async () => null,
  guardarTokenRenovado: async () => true,
  liberarRenovacao: async () => {},
  garantirSegredo: async () => 'segredo',
  lerCliente: m.lerCliente,
  salvarCliente: m.salvarCliente,
  iniciarPedido: m.iniciarPedido,
  consumirPedido: m.consumirPedido,
  salvarToken: m.salvarToken,
}));
vi.mock('@/lib/repo/zernio-contas', () => ({
  listarAmarracoes: async () => [],
}));
/*
 * Do `oauth` só a rede é dublada. O PKCE e o montador do endereço são os de
 * verdade: é justamente a relação entre o verificador guardado e o desafio que
 * foi para a URL que estes testes precisam conferir.
 */
vi.mock('@/lib/zernio/oauth', async (original) => ({
  ...(await original<typeof import('@/lib/zernio/oauth')>()),
  registrarCliente: m.registrarCliente,
  trocarCodigo: m.trocarCodigo,
}));

import { SecaoDaZernio } from '@/app/(painel)/configuracao/zernio';
import { GET as conectar } from '@/app/api/painel/zernio/conectar/route';
import { GET as retorno } from '@/app/api/painel/zernio/retorno/route';
import { ESCOPO_DO_PAINEL } from '@/lib/zernio/oauth';

const CADASTRO = {
  cliente: CLIENTE,
  tokenDoRegistro: 'late_rat_do_cadastro',
  urlDoRegistro: 'https://zernio.com/api/oauth/register/x',
  retorno: RETORNO,
};

const TOKEN = {
  acesso: 'late_at_novo',
  renovacao: 'late_rt_novo',
  expiraEm: new Date('2026-12-08T12:00:00Z'),
  escopo: ESCOPO_DO_PAINEL,
};

const destino = (r: Response) => new URL(r.headers.get('location')!);
const pedidoDeIda = (host = 'https://painel.test') =>
  new Request(`${host}/api/painel/zernio/conectar`);
const pedidoDeVolta = (parametros: Record<string, string>) =>
  new Request(`https://painel.test/api/painel/zernio/retorno?${new URLSearchParams(parametros)}`);

beforeEach(() => {
  m.logado = true;
  m.lerCliente.mockReset().mockResolvedValue(CADASTRO);
  m.salvarCliente.mockReset().mockResolvedValue(undefined);
  m.iniciarPedido.mockReset().mockResolvedValue(undefined);
  m.consumirPedido.mockReset().mockResolvedValue(VERIFICADOR);
  m.salvarToken.mockReset().mockResolvedValue(undefined);
  m.registrarCliente.mockReset().mockResolvedValue(CADASTRO);
  m.trocarCodigo.mockReset().mockResolvedValue(TOKEN);
});

describe('a ida: o clique no botão', () => {
  it('manda para o login quem não está logado, e não cadastra nada', async () => {
    m.logado = false;
    const r = await conectar(pedidoDeIda());
    expect(destino(r).pathname).toBe('/login');
    expect(m.registrarCliente).not.toHaveBeenCalled();
    expect(m.iniciarPedido).not.toHaveBeenCalled();
  });

  it('no primeiro clique, cadastra o aplicativo com o endereço deste painel', async () => {
    m.lerCliente.mockResolvedValue(null);

    await conectar(pedidoDeIda());

    expect(m.registrarCliente).toHaveBeenCalledWith(RETORNO);
    expect(m.salvarCliente).toHaveBeenCalledWith(CADASTRO);
  });

  it('no segundo clique, não cadastra de novo', async () => {
    await conectar(pedidoDeIda());
    expect(m.registrarCliente).not.toHaveBeenCalled();
  });

  it('painel que ganhou domínio próprio cadastra de novo, com o endereço novo', async () => {
    /*
     * Eles não têm como ATUALIZAR um cliente ("register a new one"). Sem esta
     * comparação, o painel que trocou de domínio mandaria ela para uma
     * autorização que a Zernio recusa por endereço de volta diferente, e a
     * tela diria "erro" sem ninguém poder consertar pelo painel.
     */
    await conectar(pedidoDeIda('https://meuchat.com.br'));

    expect(m.registrarCliente).toHaveBeenCalledWith(
      'https://meuchat.com.br/api/painel/zernio/retorno',
    );
  });

  it('guarda o pedido e manda ela para a tela deles, com o desafio do verificador', async () => {
    const r = await conectar(pedidoDeIda());

    const [estado, verificador] = m.iniciarPedido.mock.calls[0];
    const url = destino(r);
    expect(url.origin + url.pathname).toBe('https://zernio.com/oauth/authorize');
    expect(url.searchParams.get('state')).toBe(estado);
    expect(url.searchParams.get('client_id')).toBe(CLIENTE);
    expect(url.searchParams.get('redirect_uri')).toBe(RETORNO);
    expect(url.searchParams.get('scope')).toBe(ESCOPO_DO_PAINEL);
    // O que amarra os dois lados: o desafio que foi na URL é o hash do
    // verificador que ficou no banco. Verificador na URL não protegeria nada.
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verificador).digest('base64url'),
    );
    expect(url.toString()).not.toContain(verificador);
  });

  it('cadastro recusado volta como palavra na tela, sem o token do cadastro no registro', async () => {
    m.lerCliente.mockResolvedValue(null);
    m.registrarCliente.mockRejectedValue(new Error(`recusou com ${CADASTRO.tokenDoRegistro}`));
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});

    const r = await conectar(pedidoDeIda());

    const registrado = erros.mock.calls.map((c) => c.join(' ')).join('\n');
    erros.mockRestore();
    const url = destino(r);
    expect(url.pathname).toBe('/configuracao');
    expect(url.searchParams.get('zernio')).toBe('conectar-erro');
    expect(registrado).not.toContain(CADASTRO.tokenDoRegistro);
    expect(m.iniciarPedido).not.toHaveBeenCalled();
  });
});

describe('a volta: o que a Zernio devolve no navegador', () => {
  it('manda para o login quem não está logado, e não troca nada', async () => {
    m.logado = false;
    const r = await retorno(pedidoDeVolta({ code: CODIGO, state: 'e' }));
    expect(destino(r).pathname).toBe('/login');
    expect(m.trocarCodigo).not.toHaveBeenCalled();
  });

  it('troca o código pelo token do pedido e guarda a conexão', async () => {
    const r = await retorno(pedidoDeVolta({ code: CODIGO, state: 'estado-desta-ida' }));

    expect(m.consumirPedido).toHaveBeenCalledWith('estado-desta-ida');
    expect(m.trocarCodigo).toHaveBeenCalledWith({
      codigo: CODIGO,
      verificador: VERIFICADOR,
      cliente: CLIENTE,
      // O MESMO endereço da ida: eles conferem, e diferença aqui vira
      // `invalid_grant` sem dizer qual dos dois estava errado.
      retorno: RETORNO,
    });
    expect(m.salvarToken).toHaveBeenCalled();
    expect(destino(r).searchParams.get('zernio')).toBe('conectado');
  });

  it('ela clicou em recusar: diz isso, e não tenta trocar nada', async () => {
    const r = await retorno(
      pedidoDeVolta({ error: 'access_denied', error_description: 'User denied' }),
    );

    expect(m.trocarCodigo).not.toHaveBeenCalled();
    expect(destino(r).searchParams.get('zernio')).toBe('autorizacao-negada');
  });

  it('volta sem código, ou sem estado, não troca nada', async () => {
    const voltasTortas: Record<string, string>[] = [{ state: 'e' }, { code: CODIGO }, {}];
    for (const parametros of voltasTortas) {
      m.trocarCodigo.mockClear();
      const r = await retorno(pedidoDeVolta(parametros));
      expect(m.trocarCodigo).not.toHaveBeenCalled();
      expect(destino(r).searchParams.get('zernio')).toBe('autorizacao-estranha');
    }
  });

  it('estado que não casa com o pedido guardado não vira troca', async () => {
    /*
     * É a guarda contra autorização plantada: sem ela, um endereço montado por
     * outra pessoa faria este painel trocar um código que não é desta ida e
     * passar a falar pela conta de quem montou o endereço.
     */
    m.consumirPedido.mockResolvedValue(null);

    const r = await retorno(pedidoDeVolta({ code: CODIGO, state: 'estado-de-outra-pessoa' }));

    expect(m.trocarCodigo).not.toHaveBeenCalled();
    expect(destino(r).searchParams.get('zernio')).toBe('autorizacao-vencida');
  });

  it('troca recusada manda ela clicar de novo, sem o código em URL nem em registro', async () => {
    const { ErroDeAutorizacao } = await import('@/lib/zernio/oauth');
    m.trocarCodigo.mockRejectedValue(
      new ErroDeAutorizacao(`recusou ${CODIGO}`, 'invalid_grant', true),
    );
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});

    const r = await retorno(pedidoDeVolta({ code: CODIGO, state: 'estado-desta-ida' }));

    const registrado = erros.mock.calls.map((c) => c.join(' ')).join('\n');
    erros.mockRestore();
    const url = destino(r);
    expect(url.searchParams.get('zernio')).toBe('autorizacao-vencida');
    expect(url.toString()).not.toContain(CODIGO);
    expect(registrado).not.toContain(CODIGO);
    expect(m.salvarToken).not.toHaveBeenCalled();
  });

  it('tropeço nosso ou deles não manda ela reconectar à toa', async () => {
    const { ErroDeAutorizacao } = await import('@/lib/zernio/oauth');
    m.trocarCodigo.mockRejectedValue(
      new ErroDeAutorizacao('o servidor deles caiu', 'http_503', false),
    );
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});

    const r = await retorno(pedidoDeVolta({ code: CODIGO, state: 'estado-desta-ida' }));
    erros.mockRestore();

    expect(destino(r).searchParams.get('zernio')).toBe('conectar-erro');
  });

  it('o token nunca entra na URL de volta', async () => {
    const r = await retorno(pedidoDeVolta({ code: CODIGO, state: 'estado-desta-ida' }));
    const url = destino(r).toString();
    expect(url).not.toContain(TOKEN.acesso);
    expect(url).not.toContain(TOKEN.renovacao);
    expect(url).not.toContain(VERIFICADOR);
  });
});

describe('a tela, antes de conectar', () => {
  const tela = async (zernio?: string) =>
    renderToStaticMarkup(await SecaoDaZernio({ resultado: zernio }));

  it('oferece o botão, e o botão aponta para a ida', async () => {
    const html = await tela();
    expect(html).toContain('/api/painel/zernio/conectar');
    expect(html).toContain('Conectar pela Zernio');
  });

  it('o campo de colar a chave continua lá, como alternativa', async () => {
    // Quem já tem chave, ou prefere chave, não perde o caminho: o botão é
    // oferta, não troca de regime.
    const html = await tela();
    expect(html).toContain('name="chave"');
  });

  it('cada resultado da autorização diz a palavra, sem depender de cor', async () => {
    expect(await tela('conectado')).toContain('Pronto');
    expect(await tela('autorizacao-negada')).toContain('não');
    expect(await tela('autorizacao-vencida')).toContain('de novo');
    expect(await tela('autorizacao-estranha')).toContain('Erro');
    expect(await tela('conectar-erro')).toContain('Erro');
  });
});
