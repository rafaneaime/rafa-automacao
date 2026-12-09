/**
 * Fiação do pipeline — versão do PRODUTO BASE.
 *
 * Este arquivo é exportado como `live-deps.ts` na base, via a substituição
 * declarada em `distribuicao.json`. Ver `ARCHITECTURE.md` §13.
 *
 * A diferença para a versão da Plataforma é uma só: lá, `sendDm` e
 * `privateReply` são embrulhados para trocar a URL do botão por um link
 * rastreado. Aqui o botão vai com o link fixo que a pessoa digitou.
 *
 * Mantenha os dois em sincronia. Qualquer dependência nova do pipeline precisa
 * entrar nos dois arquivos, senão a base quebra no build do aluno.
 */
import type { ProcessDeps } from './process-event';
import { acharContaPorToken, findAccountByIgId } from './repo/accounts';
import { falaPelaMeta, hostDoDialeto, hostProvavelDoToken } from './meta/dialeto';
import { findPublishedAutomations, getAutomation } from './repo/automations';
import {
  claimDelivery,
  releaseDelivery,
  markDelivery,
  countRecentSent,
} from './repo/deliveries';
import { dadosDoContato, faltaUsername, gravarPerfilSeAusente, upsertContact } from './repo/contacts';
import { getPerfilDaConversa, segueAConta } from './meta/profile';
import { claimMessage, releaseMessage } from './repo/processed-messages';
import { publicReply, privateReply, sendDm } from './meta/messaging';
import {
  findSentDelivery,
  sentFollowUps,
  claimFollowUp,
  releaseFollowUp,
} from './repo/follow-ups';

/** Igual à da Plataforma, e pelo mesmo motivo. Ver `live-deps.ts`. */
async function hostDaConta(accountIgId: string | null, token: string): Promise<string> {
  const conta = accountIgId ? await findAccountByIgId(accountIgId) : await acharContaPorToken(token);
  if (!conta) return hostProvavelDoToken(token);
  if (!falaPelaMeta(conta.dialeto)) {
    /*
     * Este pacote não leva o conector da Zernio, então nenhuma conta dele é
     * conectada por lá — a tela que guarda a chave nem existe aqui. Se um
     * banco chegar com esse dialeto (painel que já foi Plataforma e voltou,
     * por exemplo), estourar com nome é o certo: a alternativa seria chamar a
     * Meta com uma credencial que não é da Meta.
     */
    throw new Error(
      `A conta ${conta.igUserId} está marcada como conectada pela Zernio, ` +
        'e este painel não tem o conector dela.',
    );
  }
  return hostDoDialeto(conta.dialeto);
}

export const liveDeps: ProcessDeps = {
  async findAccount(igUserId) {
    const account = await findAccountByIgId(igUserId);
    if (!account) return null;
    return {
      id: account.id,
      igUserId: account.igUserId,
      accessToken: account.accessToken,
    };
  },
  findPublishedAutomations,
  claimDelivery,
  releaseDelivery,
  markDelivery,
  countRecentSent,
  claimMessage,
  releaseMessage,
  upsertContact,
  // Uma consulta ao banco por mensagem, e uma à Meta só na primeira vez que
  // aquele contato aparece sem `@`.
  segueAConta: (igUserId, token) => segueAConta(igUserId, token, hostProvavelDoToken(token)),
  async dadosDoContato(contactId) {
    const contato = await dadosDoContato(contactId);
    return { nome: contato?.nome ?? null, usuario: contato?.username ?? null };
  },
  async completarPerfil(contactId, igUserId, token) {
    if (!(await faltaUsername(contactId))) return;
    await gravarPerfilSeAusente(
      contactId,
      await getPerfilDaConversa(igUserId, token, hostProvavelDoToken(token)),
    );
  },
  // No-op de propósito. A tabela de eventos é da Plataforma e não existe na
  // instalação base; o pipeline chama isto do mesmo jeito nos dois lados, e é
  // isso que mantém process-event.ts idêntico. Ver ARCHITECTURE.md §13.
  registrarInteracao: async () => {},
  async publicReply(commentId, message, token) {
    return publicReply(commentId, message, token, await hostDaConta(null, token));
  },
  // O fromIgId existe para a Plataforma saber de quem e a DM antes de
  // despachar. A base nao rastreia link, entao ignora e repassa o resto.
  async privateReply(accountIgId, commentId, _fromIgId, text, buttons, token) {
    return privateReply(accountIgId, commentId, text, buttons, token, await hostDaConta(accountIgId, token));
  },
  /*
   * `sendDm` do Meta já teve menos parâmetros do que a dependência declara, e
   * por isso era repassado direto. Hoje o sexto dele é a automação — que ele
   * ignora, e existe só para as duas assinaturas baterem — e o sétimo é o
   * endereço da API. Repassar direto mandaria um número no lugar da URL e
   * derrubaria toda DM desta instalação. Por isso o embrulho, mesmo sem link
   * rastreado para carimbar.
   */
  async sendDm(accountIgId, recipientIgId, text, buttons, token) {
    return sendDm(accountIgId, recipientIgId, text, buttons, token, null, await hostDaConta(accountIgId, token));
  },
  findSentDelivery,
  findAutomationById: getAutomation,
  sentFollowUps,
  claimFollowUp,
  releaseFollowUp,
  // Resposta rotativa: sorteia entre as variações para não parecer robô.
  pick: (items) => items[Math.floor(Math.random() * items.length)],
};
