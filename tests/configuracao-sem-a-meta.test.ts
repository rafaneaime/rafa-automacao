import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/*
 * Quem conecta pela Zernio não tem `VERIFY_TOKEN`: essa variável existe só
 * para o webhook do portal da Meta, que esse caminho não usa.
 *
 * Até 09/12/2026 a tela de Configuração lia a variável por `required()`, que
 * estoura quando falta — e é justamente esta tela que guarda o botão
 * "Conectar pela Zernio". Então a instalação pelo caminho novo não chegava ao
 * botão: a tela caía antes de desenhar a seção.
 *
 * A própria página já tinha a regra escrita, no comentário da guarda do banco:
 * ela não pode cair por falta de credencial, porque é a tela que existe para
 * contar que a instalação está incompleta. Toda credencial aqui é lida por
 * `credencialPresente`; só esta furava.
 */
const m = vi.hoisted(() => ({
  contas: [] as {
    id: number;
    igUserId: string;
    username: string | null;
    accessToken: string;
    tokenExpiresAt: Date | null;
    dialeto: 'instagram' | 'unificado' | 'zernio';
  }[],
}));

const conta = (dialeto: 'instagram' | 'unificado' | 'zernio') => ({
  id: 1,
  igUserId: '17841400271562799',
  username: 'conta_da_pessoa',
  accessToken: dialeto === 'zernio' ? 'zernio:abc' : 'IGAAtoken',
  tokenExpiresAt: null,
  dialeto,
});

vi.mock('next/headers', () => ({
  headers: async () => new Map([['host', 'painel.exemplo.com']]),
}));
vi.mock('@/lib/repo/accounts', () => ({ listarContas: async () => m.contas }));
vi.mock('@/lib/repo/contacts', () => ({
  resumirBanco: async () => null,
  resumoEmLinhas: () => null,
}));
vi.mock('@/lib/gancho-da-zernio', () => ({
  SecaoDaZernio: () => 'aqui-fica-o-botao-da-zernio',
}));

import Pagina from '@/app/(painel)/configuracao/page';

const tela = async () =>
  renderToStaticMarkup(await Pagina({ searchParams: Promise.resolve({}) }));

const ANTES = { ...process.env };

beforeEach(() => {
  // O deploy cria o banco sozinho, então ele existe mesmo na instalação nova.
  process.env.DATABASE_URL = 'postgres://exemplo/nao-sera-aberto';
  process.env.PANEL_PASSWORD = 'senha-do-painel';
  delete process.env.VERIFY_TOKEN;
  delete process.env.IG_APP_SECRET;
  m.contas = [conta('zernio')];
});

afterEach(() => {
  process.env = { ...ANTES };
});

describe('Configuração numa instalação que não passou pela Meta', () => {
  it('desenha a tela e chega no botão da Zernio', async () => {
    const html = await tela();
    expect(html).toContain('aqui-fica-o-botao-da-zernio');
  });

  it('não ensina o webhook do portal da Meta a quem não tem app lá', async () => {
    expect(await tela()).not.toContain('Webhook no portal do Meta');
  });

  /*
   * E o contrário continua valendo: instalação que já roda pela Meta precisa
   * daqueles dois valores na tela para reconectar. Tirar a seção de todo mundo
   * consertaria o caminho novo quebrando o antigo, que está no ar.
   */
  it('com o app da Meta configurado, continua mostrando os dois valores', async () => {
    process.env.VERIFY_TOKEN = 'palavra-que-a-pessoa-inventou';
    const html = await tela();
    expect(html).toContain('Webhook no portal do Meta');
    expect(html).toContain('palavra-que-a-pessoa-inventou');
    expect(html).toContain('https://painel.exemplo.com/api/webhook');
  });
});

/*
 * A Saúde da instalação cobra `IG_APP_SECRET` com a palavra "Faltando" e a
 * frase "As notificações são recusadas". Numa conta da Zernio as duas coisas
 * são falsas: quem assina a entrega é a Zernio, e a chave da Meta não tem onde
 * ser usada. O precedente está escrito no próprio arquivo da saúde, sobre o
 * Atendimento: linha dizendo "faltando" manda a pessoa procurar o que ela não
 * comprou.
 *
 * Então a linha sai da lista em vez de mudar de palavra — assim nenhum texto
 * novo chega ao comprador para dizer o que já era verdade.
 */
describe('Saúde da instalação conectada pela Zernio', () => {
  it('não cobra a assinatura da Meta de quem não fala com a Meta', async () => {
    const html = await tela();
    expect(html).not.toContain('Assinatura do Meta');
    expect(html).not.toContain('As notificações são recusadas');
  });

  it.each(['instagram', 'unificado'] as const)(
    'conta pelo dialeto %s continua cobrando a assinatura',
    async (dialeto) => {
      m.contas = [conta(dialeto)];
      expect(await tela()).toContain('Assinatura do Meta');
    },
  );

  // Instalação que migrou pode ter as duas. Uma conta da Meta parada por falta
  // de assinatura não pode ficar muda porque a outra conta é da Zernio.
  it('com uma conta de cada, continua cobrando', async () => {
    m.contas = [conta('zernio'), { ...conta('instagram'), id: 2 }];
    expect(await tela()).toContain('Assinatura do Meta');
  });

  it('com a chave presente, aparece configurada mesmo na Zernio', async () => {
    process.env.IG_APP_SECRET = 'chave-secreta-do-app';
    expect(await tela()).toContain('Assinatura do Meta');
  });
});
