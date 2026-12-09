/**
 * Amarrar as contas: uma passada que lê o espaço da Zernio e grava o par.
 *
 * Roda a pedido, por botão, e é idempotente: rodar de novo atualiza o `@` e a
 * plataforma e não duplica nada. Precisa rodar outra vez quando a pessoa
 * conecta uma conta nova na Zernio, e é por isso que o resultado conta quantas
 * ficaram de fora — a tela diz isso em vez de deixar o silêncio parecer
 * sucesso.
 */
import { falaPelaMeta } from '../meta/dialeto';
import { findAccountByIgId, saveAccount } from '../repo/accounts';
import { amarrarConta } from '../repo/zernio-contas';
import type { Buscar } from './cliente';
import { listarContasDaZernio, type ContaDaZernio } from './contas';
import { credencialDaZernio } from './credencial';

export type ResultadoDaAmarracao = {
  /** Quantas contas ficaram amarradas nesta passada. */
  amarradas: number;
  /** Quantas contas passaram a existir no painel por causa desta passada. */
  criadas: number;
  /**
   * As contas que já estão conectadas pela Meta neste painel.
   *
   * Elas ficam como estão. Instalação que funciona não muda de porta sozinha,
   * e trocar a credencial da Meta pela marca da Zernio num clique derrubaria a
   * conexão que está entregando — por um botão que a pessoa clicou para
   * organizar nomes.
   */
  jaPelaMeta: string[];
  /**
   * As contas do Instagram que a Zernio não soube identificar.
   *
   * O `@` delas, para a tela poder nomear o que não entrou. Acontece em conta
   * recém-conectada, antes de a Zernio ler o perfil: a correção é esperar e
   * rodar de novo, não mexer em nada.
   */
  semId: string[];
  /** Contas de outras plataformas no mesmo espaço. Não têm o que amarrar. */
  foraDoInstagram: number;
};

export async function amarrarContasDaZernio(
  chave: string,
  opcoes: {
    buscar?: Buscar;
    listar?: (chave: string, buscar?: Buscar) => Promise<ContaDaZernio[]>;
    gravar?: typeof amarrarConta;
    acharConta?: typeof findAccountByIgId;
    salvarConta?: typeof saveAccount;
  } = {},
): Promise<ResultadoDaAmarracao> {
  const listar = opcoes.listar ?? listarContasDaZernio;
  const gravar = opcoes.gravar ?? amarrarConta;
  const acharConta = opcoes.acharConta ?? findAccountByIgId;
  const salvarConta = opcoes.salvarConta ?? saveAccount;

  const contas = await listar(chave, opcoes.buscar);
  const resultado: ResultadoDaAmarracao = {
    amarradas: 0,
    criadas: 0,
    jaPelaMeta: [],
    semId: [],
    foraDoInstagram: 0,
  };

  for (const conta of contas) {
    if (conta.plataforma !== 'instagram') {
      resultado.foraDoInstagram += 1;
      continue;
    }
    if (!conta.igUserId) {
      resultado.semId.push(conta.usuario || conta.contaZernio);
      continue;
    }
    await gravar({
      contaZernio: conta.contaZernio,
      igUserId: conta.igUserId,
      usuario: conta.usuario || null,
      plataforma: conta.plataforma,
    });
    resultado.amarradas += 1;

    /*
     * A conta também nasce no painel, porque o motor trabalha por conta: sem
     * linha em `accounts` não há automação, não há contato e não há entrega
     * para amarrar o evento. É aqui que ela nasce porque este é o momento em
     * que o painel soube que a conta existe.
     *
     * Três casos, e os três decididos:
     *
     * - **não existe**: cria, com a marca da Zernio no lugar do token e sem
     *   data de validade — quem renova é a Zernio.
     * - **existe pela Zernio**: atualiza a marca e o `@`. Reconectar lá muda o
     *   id, e a marca velha apontaria para uma conta que não responde mais.
     * - **existe pela Meta**: não toca. Trocar a credencial da Meta pela marca
     *   derrubaria uma conexão que está entregando, por causa de um clique
     *   para organizar nomes. A tela diz que ela continua pela Meta.
     */
    const existente = await acharConta(conta.igUserId);
    if (existente && falaPelaMeta(existente.dialeto)) {
      resultado.jaPelaMeta.push(conta.usuario || conta.igUserId);
      continue;
    }
    await salvarConta(
      conta.igUserId,
      conta.usuario || null,
      credencialDaZernio(conta.contaZernio),
      null,
      'zernio',
    );
    if (!existente) resultado.criadas += 1;
  }

  return resultado;
}
