import { describe, expect, it, vi } from 'vitest';
import { amarrarContasDaZernio } from '@/lib/zernio/amarrar';
import type { ContaDaZernio } from '@/lib/zernio/contas';
import type { Account } from '@/lib/repo/types';

/*
 * A passada que amarra as contas, sem rede e sem banco.
 *
 * O que ela não pode fazer: gravar um par que não se mediu. Conta que a Zernio
 * ainda não identificou sai contada e nomeada, para a tela poder dizer
 * "rode de novo", em vez de ficar de fora em silêncio — silêncio aqui é
 * automação que nunca dispara e ninguém sabe por quê.
 */

const CHAVE = 'zk_uma_chave_de_verdade_com_tamanho_suficiente_1234';

function conta(extra: Partial<ContaDaZernio> = {}): ContaDaZernio {
  return {
    contaZernio: '6b1215497a1abd4af474d71a',
    plataforma: 'instagram',
    usuario: 'rneaime',
    igUserId: '17841400271562799',
    ativa: true,
    precisaReconectar: false,
    tokenVenceEm: null,
    ...extra,
  };
}

/** Uma conta do painel, como o repositório devolve. */
function contaDoPainel(dialeto: 'instagram' | 'unificado' | 'zernio', token: string): Account {
  return {
    id: 1,
    igUserId: '17841400271562799',
    username: 'rneaime',
    accessToken: token,
    tokenExpiresAt: null,
    dialeto,
  };
}

/** Nenhuma conta no painel, e nada é gravado: o padrão dos testes de forma. */
const semContas = {
  acharConta: async () => null,
  salvarConta: vi.fn(async () => contaDoPainel('zernio', 'zernio:x')),
};

describe('amarrar as contas da Zernio', () => {
  it('grava o par de cada conta do Instagram identificada', async () => {
    const gravar = vi.fn(async () => {});
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta()],
      gravar,
      ...semContas,
    });

    expect(resultado).toMatchObject({ amarradas: 1, semId: [], foraDoInstagram: 0 });
    expect(gravar).toHaveBeenCalledWith({
      contaZernio: '6b1215497a1abd4af474d71a',
      igUserId: '17841400271562799',
      usuario: 'rneaime',
      plataforma: 'instagram',
    });
  });

  it('conta sem id identificado não é gravada, e sai nomeada', async () => {
    const gravar = vi.fn(async () => {});
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta({ igUserId: null })],
      gravar,
      ...semContas,
    });

    expect(gravar).not.toHaveBeenCalled();
    expect(resultado.amarradas).toBe(0);
    expect(resultado.semId).toEqual(['rneaime']);
  });

  it('sem `@` nenhum, nomeia pelo id da Zernio: a tela não pode mostrar vazio', async () => {
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta({ igUserId: null, usuario: '' })],
      gravar: async () => {},
      ...semContas,
    });

    expect(resultado.semId).toEqual(['6b1215497a1abd4af474d71a']);
  });

  it('conta de outra plataforma é contada, não amarrada', async () => {
    const gravar = vi.fn(async () => {});
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta({ plataforma: 'whatsapp', igUserId: null }), conta()],
      gravar,
      ...semContas,
    });

    expect(resultado).toMatchObject({ amarradas: 1, semId: [], foraDoInstagram: 1 });
    expect(gravar).toHaveBeenCalledTimes(1);
  });

  it('espaço vazio devolve zero, sem erro: ninguém conectou ainda', async () => {
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [],
      gravar: async () => {},
      ...semContas,
    });

    expect(resultado).toEqual({
      amarradas: 0,
      criadas: 0,
      jaPelaMeta: [],
      semId: [],
      foraDoInstagram: 0,
    });
  });
});

/*
 * A conta também nasce no painel, porque o motor trabalha por conta: sem linha
 * em `accounts` o evento chega e não existe automação para casar.
 *
 * O caso que mais importa aqui é o terceiro: conta que já fala com a Meta não
 * muda de porta por causa de um clique. Trocar o token dela pela marca da
 * Zernio derrubaria uma conexão que está entregando.
 */
describe('a conta que nasce no painel', () => {
  it('não existia: cria com a marca da Zernio, sem data de validade', async () => {
    const salvarConta = vi.fn(async () => contaDoPainel('zernio', 'zernio:x'));
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta()],
      gravar: async () => {},
      acharConta: async () => null,
      salvarConta,
    });

    expect(resultado.criadas).toBe(1);
    expect(salvarConta).toHaveBeenCalledWith(
      '17841400271562799',
      'rneaime',
      'zernio:6b1215497a1abd4af474d71a',
      null,
      'zernio',
    );
  });

  it('já existia pela Zernio: atualiza a marca e não conta como criada', async () => {
    const salvarConta = vi.fn(async () => contaDoPainel('zernio', 'zernio:novo'));
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta({ contaZernio: 'conta_nova_depois_de_reconectar' })],
      gravar: async () => {},
      acharConta: async () => contaDoPainel('zernio', 'zernio:conta_velha'),
      salvarConta,
    });

    expect(resultado.criadas).toBe(0);
    expect(resultado.jaPelaMeta).toEqual([]);
    expect(salvarConta).toHaveBeenCalledWith(
      '17841400271562799',
      'rneaime',
      'zernio:conta_nova_depois_de_reconectar',
      null,
      'zernio',
    );
  });

  it('já existia pela Meta: não toca na conta, e diz qual é', async () => {
    const salvarConta = vi.fn(async () => contaDoPainel('zernio', 'zernio:x'));
    const resultado = await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta()],
      gravar: async () => {},
      acharConta: async () => contaDoPainel('instagram', 'IGAAtokenqueestafuncionando'),
      salvarConta,
    });

    expect(salvarConta).not.toHaveBeenCalled();
    expect(resultado.jaPelaMeta).toEqual(['rneaime']);
    expect(resultado.criadas).toBe(0);
    // A amarração em si acontece: o par continua sendo útil para a tela e para
    // a linha de entrega dizer de qual conta o evento é.
    expect(resultado.amarradas).toBe(1);
  });

  it('o mesmo vale para o login unificado, que também é da Meta', async () => {
    const salvarConta = vi.fn(async () => contaDoPainel('zernio', 'zernio:x'));
    await amarrarContasDaZernio(CHAVE, {
      listar: async () => [conta()],
      gravar: async () => {},
      acharConta: async () => contaDoPainel('unificado', 'EAAtokendosistema'),
      salvarConta,
    });

    expect(salvarConta).not.toHaveBeenCalled();
  });
});
