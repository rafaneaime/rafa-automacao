import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { analisarSql, motivoDestrutivo } from '@/lib/sql-statements';

/*
 * A conexão pela Zernio é credencial de quem comprou: fica no banco dela,
 * trocável pelo painel, e nunca volta para a tela. Estes testes existem para
 * que continue assim — a chave inteira não pode aparecer em HTML, em URL, nem
 * em redirecionamento.
 */
const CHAVE = 'zk_uma_chave_de_verdade_com_tamanho_suficiente_1234';

const m = vi.hoisted(() => ({
  logado: true,
  conexao: vi.fn(async () => ({
    temChave: true,
    chaveFinal: '1234',
    espaco: 'espaco-da-compradora',
    atualizadoEm: null as Date | null,
    comoConectou: 'chave' as 'chave' | 'botao' | 'nenhuma',
    escopo: '',
  })),
  salvarChave: vi.fn(async (_chave: string, _espaco: string) => {}),
  apagarConexao: vi.fn(async () => {}),
}));

vi.mock('@/lib/auth', () => ({
  isLoggedIn: async () => m.logado,
  requirePanelSession: async () => {},
}));
vi.mock('@/lib/repo/zernio-config', () => ({
  lerConexao: m.conexao,
  lerChave: async () => CHAVE,
  salvarChave: m.salvarChave,
  apagarConexao: m.apagarConexao,
  /*
   * Esta instalação é das que conectaram pela chave colada: não tem token, e é
   * a chave que vai. O caminho do token tem testes próprios em
   * `zernio-token.test.ts`; aqui o que se guarda é que a tela e a rota da chave
   * continuam iguais depois do botão existir.
   */
  lerToken: async () => null,
  reivindicarRenovacao: async () => null,
  guardarTokenRenovado: async () => true,
  liberarRenovacao: async () => {},
}));
import { SecaoDaZernio } from '@/app/(painel)/configuracao/zernio';
import { POST } from '@/app/api/painel/zernio/route';

/*
 * A seção é renderizada direto, e não pela página: `renderToStaticMarkup` é
 * síncrono e não espera componente assíncrono filho. Que a página chame a
 * seção está preso no teste de baixo, lendo a fonte.
 */
const tela = async (zernio?: string) =>
  renderToStaticMarkup(await SecaoDaZernio({ resultado: zernio }));

function pedido(campos: Record<string, string>) {
  return new Request('https://painel.test/api/painel/zernio', {
    method: 'POST',
    body: new URLSearchParams(campos),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
}
const destino = (r: Response) => new URL(r.headers.get('location')!);

beforeEach(() => {
  m.logado = true;
  m.salvarChave.mockClear();
  m.apagarConexao.mockClear();
  m.conexao.mockResolvedValue({
    temChave: true,
    chaveFinal: '1234',
    espaco: 'espaco-da-compradora',
    atualizadoEm: null,
    comoConectou: 'chave',
    escopo: '',
  });
});

describe('a migração da conexão', () => {
  it('cria a tabela e a linha única, sem tocar no que existe', () => {
    const fonte = readFileSync('db/migrations/047-conexao-pela-zernio.sql', 'utf8');
    const comandos = analisarSql(fonte);
    expect(comandos.map((c) => motivoDestrutivo(c.codigo)).filter(Boolean)).toEqual([]);
    expect(fonte).toContain('create table if not exists zernio_config');
    expect(fonte).toContain('on conflict (id) do nothing');
  });

  it('não traz chave nenhuma como valor padrão', () => {
    const fonte = readFileSync('db/migrations/047-conexao-pela-zernio.sql', 'utf8');
    expect(fonte).not.toMatch(/default\s+'[A-Za-z0-9_]{12,}'/);
  });
});

describe('a tela de configuração', () => {
  it('mostra os quatro últimos, e nunca a chave', async () => {
    const html = await tela();
    expect(html).toContain('1234');
    expect(html).not.toContain(CHAVE);
    expect(html).toContain('Desconectar');
  });

  it('oferece o campo de colar quando não há conexão nenhuma', async () => {
    m.conexao.mockResolvedValue({
      temChave: false,
      chaveFinal: '',
      espaco: '',
      atualizadoEm: null,
      comoConectou: 'nenhuma',
      escopo: '',
    });
    const html = await tela();
    expect(html).toContain('Guardar a chave');
    expect(html).toContain('name="chave"');
    expect(html).not.toContain('Desconectar');
  });

  /*
   * Conectada pelo botão não tem chave guardada, e a tela precisa dizer que
   * está conectada do mesmo jeito. Sem isto ela oferece o campo de colar a
   * chave a quem já conectou -- e esconde os botões de cadastrar o painel e
   * amarrar as contas, que são justamente os passos seguintes dela.
   */
  it('conectada pelo botão, diz como está conectada e não pede chave', async () => {
    m.conexao.mockResolvedValue({
      temChave: false,
      chaveFinal: '',
      espaco: 'espaco-da-compradora',
      atualizadoEm: null,
      comoConectou: 'botao',
      escopo: 'messaging:write accounts:read',
    });

    const html = await tela();

    expect(html).toContain('Conectado pelo botão');
    expect(html).not.toContain('name="chave"');
    expect(html).not.toContain('Guardar a chave');
  });

  it('conectada pelo botão, os botões de cadastrar e amarrar continuam na tela', async () => {
    m.conexao.mockResolvedValue({
      temChave: false,
      chaveFinal: '',
      espaco: '',
      atualizadoEm: null,
      comoConectou: 'botao',
      escopo: 'messaging:write',
    });

    const html = await tela();

    expect(html).toContain('Cadastrar este painel na Zernio');
    expect(html).toContain('Amarrar as contas');
  });

  it('diz a palavra do resultado, sem depender de cor', async () => {
    expect(await tela('chave-salva')).toContain('Pronto');
    expect(await tela('chave-estranha')).toContain('Erro');
    expect(await tela('erro')).toContain('Erro');
  });

  it('é a página de configuração que chama a seção, pelo gancho', () => {
    const fonte = readFileSync('src/app/(painel)/configuracao/page.tsx', 'utf8');
    // Pelo gancho, nunca pelo arquivo da seção: é a substituição que mantém a
    // página igual no pacote que não leva a Zernio.
    expect(fonte).toContain("from '@/lib/gancho-da-zernio'");
    expect(fonte).toContain('<SecaoDaZernio');
    expect(fonte).not.toContain('configuracao/zernio');
  });
});

describe('a rota que guarda a chave', () => {
  it('manda para o login quem não está logado, e não grava nada', async () => {
    m.logado = false;
    const r = await POST(pedido({ acao: 'chave', chave: CHAVE }));
    expect(destino(r).pathname).toBe('/login');
    expect(m.salvarChave).not.toHaveBeenCalled();
  });

  it('guarda a chave e o espaço, e volta dizendo só o resultado', async () => {
    const r = await POST(pedido({ acao: 'chave', chave: CHAVE, espaco: 'meu-espaco' }));
    expect(m.salvarChave).toHaveBeenCalledWith(CHAVE, 'meu-espaco');
    const url = destino(r);
    expect(url.pathname).toBe('/configuracao');
    expect(url.searchParams.get('zernio')).toBe('chave-salva');
    expect(url.toString()).not.toContain(CHAVE);
  });

  it('recusa o que não parece chave, sem gravar', async () => {
    for (const chave of ['curta', 'chave com espaco no meio dela aqui']) {
      m.salvarChave.mockClear();
      const r = await POST(pedido({ acao: 'chave', chave }));
      expect(destino(r).searchParams.get('zernio')).toBe('chave-estranha');
      expect(m.salvarChave).not.toHaveBeenCalled();
    }
  });

  it('apaga a conexão inteira quando pedem para desconectar', async () => {
    // Chave e token, os dois: desconectar deixando o token no banco faria o
    // painel seguir falando com a Zernio depois de ela ter desconectado.
    const r = await POST(pedido({ acao: 'apagar' }));
    expect(m.apagarConexao).toHaveBeenCalled();
    expect(destino(r).searchParams.get('zernio')).toBe('desconectado');
  });

  it('não deixa a falha do banco virar texto na URL nem no registro', async () => {
    // O driver repete os parâmetros da consulta na mensagem, e a chave é um
    // deles: é assim que ela vazaria para o log da hospedagem.
    m.salvarChave.mockRejectedValueOnce(new Error(`falhou gravando ${CHAVE}`));
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await POST(pedido({ acao: 'chave', chave: CHAVE }));
    const registrado = erros.mock.calls.map((c) => c.join(' ')).join('\n');
    erros.mockRestore();
    const url = destino(r);
    expect(url.searchParams.get('zernio')).toBe('erro');
    expect(url.toString()).not.toContain(CHAVE);
    expect(registrado).not.toContain(CHAVE);
  });
});
