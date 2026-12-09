import { matchesKeyword } from './matching';
import type { NormalizedEvent, CommentEvent, MessageEvent, RespostaDeStory } from './parse-event';
import type { Automation, TipoDeGatilho } from './repo/types';
import type { Button } from './meta/messaging';
import { nextFollowUp } from './automations/follow-up';
import { aplicarVariaveis } from './automations/variaveis';
import { janelaDaEntrega } from './automations/janela';

export const RATE_LIMIT_PER_HOUR = 750;

/**
 * Quantas vezes pedir para seguir antes de entregar assim mesmo.
 *
 * Em 09/10/2026 uma pessoa comentou, recebeu o pedido e clicou quatro vezes em
 * "já estou seguindo" em quinze minutos. O Instagram respondeu `false` nas
 * quatro, e ela foi embora sem o material — dizendo que tinha seguido.
 *
 * Nao da para saber daqui quem estava certo: ela pode ter seguido outro perfil,
 * ter desfeito depois, ou a Meta pode ter demorado a atualizar o campo. O que
 * da para saber e que, nas tres hipoteses, repetir o mesmo pedido pela quarta
 * vez nao ajudou ninguem.
 *
 * Entao a trava vale, e tem fim. Quem insiste tres vezes recebe o conteudo com
 * uma frase que admite a duvida — e o dono do painel ve isso nos Logs.
 */
export const PEDIDOS_ANTES_DE_LIBERAR = 3;

/** Dito na primeira pessoa porque e a conta de quem fala que esta duvidando. */
export const AVISO_SEM_CONFIRMAR =
  'Não consegui confirmar aqui se você já está me seguindo, mas não vou te ' +
  'deixar esperando:';

/**
 * O motivo gravado quando o aviso chegou para uma conta que não está aqui.
 *
 * Constante, e não a frase solta nos dois lugares que a escrevem, porque uma
 * TERCEIRA parte do sistema agora RECONHECE este motivo: a tela de Logs, para
 * dizer qual identificador de conta chegou e qual é o que está guardado. Com a
 * frase repetida, o dia em que alguém melhorar a redação é o dia em que a tela
 * volta a calar — e calada foi como ela passou catorze dias numa instalação de
 * verdade, em 24/11/2026, com a dona olhando "ignorado: conta não conectada"
 * sem ter como saber de qual conta o aviso era.
 */
export const CONTA_NAO_CONECTADA = 'conta não conectada';


export type ProcessDeps = {
  runConversation?(event: NormalizedEvent, run: () => Promise<ProcessResult>): Promise<ProcessResult>;
  /** Extensões Pro opcionais; a distribuição Base não importa o inbox. */
  captureInbox?(payload: unknown): Promise<void>;
  manualConversation?(accountIgId: string, peer: string): Promise<boolean>;
  findAccount(
    accountIgId: string,
  ): Promise<{ id: number; igUserId: string; accessToken: string } | null>;
  findPublishedAutomations(
    accountId: number,
    trigger: TipoDeGatilho,
  ): Promise<Automation[]>;
  claimDelivery(
    automationId: number,
    igUserId: string,
    commentId: string | null,
    /**
     * A ocasião desta entrega — o post, ou o dia. Ver
     * `lib/automations/janela.ts`, que explica por que ela existe: sem ela a
     * reserva era permanente, e quem já tinha recebido uma automação uma vez
     * nunca mais recebia.
     */
    janela: string,
  ): Promise<boolean>;
  releaseDelivery(
    automationId: number,
    igUserId: string,
    janela: string,
  ): Promise<void>;
  markDelivery(
    automationId: number,
    igUserId: string,
    status: 'sent' | 'error' | 'throttled',
    error: string | null,
  ): Promise<void>;
  countRecentSent(accountId: number): Promise<number>;
  /**
   * Reserva a mensagem recebida pelo `mid`. `false` = já foi processada.
   *
   * A trava de `deliveries` protege a DM original, mas não a continuação da
   * conversa: numa reentrega do Meta, o sistema via a mensagem 1 já enviada,
   * escolhia a 2 e mandava — duas mensagens de uma resposta só, sem erro
   * nenhum aparecer.
   */
  claimMessage(accountId: number, mid: string): Promise<boolean>;
  releaseMessage(accountId: number, mid: string): Promise<void>;
  upsertContact(
    accountId: number,
    igUserId: string,
    username: string | null,
  ): Promise<number>;
  /**
   * Registra a interação no histórico da Plataforma.
   *
   * No produto base isto é um no-op: a tabela de eventos não existe lá. O
   * pipeline chama do mesmo jeito nos dois, e é por isso que este arquivo é
   * byte a byte idêntico nas duas exportações — toda a diferença mora na
   * fiação (`live-deps.ts`). Ver ARCHITECTURE.md §13.
   *
   * `referencia` é o que torna a gravação idempotente: id do comentário ou
   * `mid` da mensagem. Sem ela, uma reentrega do Meta contaria a mesma
   * interação de novo e inflaria o score da pessoa.
   */
  registrarInteracao(dados: {
    accountId: number;
    contactId: number;
    tipo: 'comentario' | 'dm_recebida' | 'dm_enviada' | 'resposta_de_story';
    automationId: number | null;
    referencia: string | null;
    quando: Date;
    /**
     * Detalhe do que aconteceu, para a jornada. Hoje só a resposta de Story
     * usa, guardando de qual Story ela veio — é o que transforma "Respondeu um
     * Story" numa linha em que dá para clicar.
     */
    detalhe?: Record<string, string>;
  }): Promise<void>;
  /**
   * Busca o `@` de quem mandou mensagem, quando ele ainda falta.
   *
   * O webhook de comentário traz o `@`; o de mensagem traz só o id. Enquanto
   * só comentário criava contato isso não aparecia — com a resposta de Story,
   * que chega como mensagem, o painel passou a listar números de 16 dígitos.
   *
   * Opcional de propósito: quem não a implementa continua funcionando igual, e
   * quem implementa não pode deixar uma falha dela atrapalhar a entrega.
   */
  /**
   * A pessoa já segue a conta? `null` quando não dá para saber.
   *
   * Opcional: instalação que não implementa segue mandando a mensagem normal,
   * que é também o que acontece quando a resposta é `null`.
   */
  segueAConta?(igUserId: string, token: string): Promise<boolean | null>;
  /**
   * Nome e arroba já guardados deste contato, para a mensagem chamar a pessoa
   * pelo nome. Opcional: sem ela, o marcador de nome some do texto em vez de
   * sair literal.
   */
  dadosDoContato?(contactId: number): Promise<{ nome: string | null; usuario: string | null }>;
  completarPerfil?(
    contactId: number,
    igUserId: string,
    token: string,
  ): Promise<void>;
  /**
   * `postId` é a publicação do comentário, e vai no fim por compatibilidade.
   *
   * A Meta endereça a resposta pelo comentário sozinho e não usa este valor. A
   * Zernio pede os dois, post e comentário, e sem o post não existe endereço.
   * O motor já tinha a publicação na mão (é a mídia do evento), então passá-la
   * adiante é não jogar fora o que já se sabe — e é opcional para a base, que
   * entrega a função do Meta direto.
   */
  publicReply(
    commentId: string,
    message: string,
    token: string,
    postId?: string | null,
  ): Promise<unknown>;
  privateReply(
    accountIgId: string,
    commentId: string,
    // Quem vai receber a mensagem. O Meta a endereça pelo commentId, então
    // este parâmetro não vai para a API — ele existe porque a fiação precisa
    // saber de quem é a DM antes de despachá-la, e deduzir isso a partir do
    // comentário depois seria consulta a mais e acoplamento à toa.
    fromIgId: string,
    text: string,
    buttons: Button[],
    token: string,
    // Vai no fim, depois do token, porque a base passa a função do Meta direto
    // para cá — e função com menos parâmetros continua servindo. Pôr no meio
    // obrigaria um embrulho só para reordenar argumento.
    //
    // A Plataforma usa isto para gravar de qual automação o link nasceu. Sem
    // ele, a compra que volta pelo link não sabe dizer qual oferta a gerou, e
    // "esta oferta converteu melhor" vira uma pergunta sem resposta.
    automationId: number | null,
    /** A publicação do comentário. Mesma razão do `postId` de `publicReply`. */
    postId?: string | null,
  ): Promise<unknown>;
  sendDm(
    accountIgId: string,
    recipientIgId: string,
    text: string,
    buttons: Button[],
    token: string,
    automationId: number | null,
  ): Promise<unknown>;
  findSentDelivery(
    accountId: number,
    igUserId: string,
  ): Promise<{ id: number; automationId: number } | null>;
  findAutomationById(automationId: number): Promise<Automation | null>;
  sentFollowUps(deliveryId: number): Promise<number[]>;
  claimFollowUp(deliveryId: number, position: number): Promise<boolean>;
  releaseFollowUp(deliveryId: number, position: number): Promise<void>;
  pick<T>(items: T[]): T;
};

export type ProcessResult =
  | { outcome: 'ignored'; reason: string }
  | { outcome: 'sent'; automationId: number }
  | { outcome: 'duplicate'; automationId: number }
  | { outcome: 'throttled'; automationId: number }
  | { outcome: 'error'; automationId: number; error: string };

/**
 * Registrar histórico não pode impedir a automação de funcionar. Se a gravação
 * falhar, a DM já saiu ou vai sair do mesmo jeito — perder um evento é ruim,
 * segurar a entrega por causa de telemetria é muito pior.
 */
async function semQuebrar(
  registrar: () => Promise<void>,
): Promise<void> {
  try {
    await registrar();
  } catch (erro) {
    console.error('Falha ao registrar a interação; seguindo.', erro);
  }
}

/**
 * Qual automação responde este comentário.
 *
 * Quem amarrou uma automação a UM post escolheu aquele post de propósito, e
 * espera que ela mande nele. Antes a lista vinha por id e a mais antiga ganhava:
 * uma automação de "todos os posts" criada meses atrás roubava o comentário de
 * uma campanha nova, e a pessoa recebia o link errado sem ninguém entender por
 * quê — o painel registrava disparo com sucesso, da automação errada.
 *
 * Então a do post vem primeiro. Entre duas do mesmo alcance, a mais antiga
 * continua ganhando: é o que já acontecia, e mudar isso mexeria em automações
 * que funcionam hoje.
 */
function findMatch(
  automations: Automation[],
  text: string,
  mediaId: string | null,
): Automation | undefined {
  const casa = (a: Automation) =>
    (a.mediaId === null || a.mediaId === mediaId) &&
    matchesKeyword(text, a.keywords, a.matchMode);

  return (
    automations.find((a) => a.mediaId !== null && casa(a)) ??
    automations.find(casa)
  );
}

async function runSend(
  automation: Automation,
  igUserId: string,
  send: () => Promise<number>,
  deps: ProcessDeps,
  janela: string,
): Promise<ProcessResult> {
  try {
    const dispatched = await send();
    if (dispatched === 0) {
      // Automação publicada sem texto de DM: nada foi de fato enviado, mesmo
      // sem erro do Meta. Marcar 'sent' aqui enganaria o painel (Logs e
      // Contatos mostrariam sucesso para uma mensagem que nunca saiu) e
      // travaria a pessoa pra sempre via o unique constraint de dedup.
      // Solta a reserva primeiro (enquanto o status ainda é 'pending', que é
      // a condição que releaseDelivery apaga) e só então tenta marcar o
      // erro, para que uma nova tentativa funcione assim que o operador
      // preencher a DM.
      await deps.releaseDelivery(automation.id, igUserId, janela);
      const error = 'automação publicada sem texto de DM';
      await deps.markDelivery(automation.id, igUserId, 'error', error);
      return { outcome: 'error', automationId: automation.id, error };
    }
    await deps.markDelivery(automation.id, igUserId, 'sent', null);
    return { outcome: 'sent', automationId: automation.id };
  } catch (error) {
    // Solta a reserva: sem isso, um token expirado bloquearia essa pessoa
    // para sempre, mesmo depois de o problema ser corrigido.
    await deps.releaseDelivery(automation.id, igUserId, janela);
    return {
      outcome: 'error',
      automationId: automation.id,
      error: String(error),
    };
  }
}

type Account = { id: number; igUserId: string; accessToken: string };

type GuardsOk = {
  ok: true;
  account: Account;
  automation: Automation;
  contactId: number;
  /** A ocasião desta entrega, decidida junto da reserva e usada para soltá-la. */
  janela: string;
};
type GuardsFail = { ok: false; result: ProcessResult };

/**
 * Sequência de guardas compartilhada por comentário e DM:
 * anti-loop -> conta -> automação -> claim (dedup) -> rate limit -> upsertContact.
 * Preserva essa ordem exatamente; qualquer early-return já é o ProcessResult final.
 */
async function runGuards(
  opts: {
    fromId: string;
    accountIgId: string;
    ignoredSelfReason: string;
    /**
     * Em ordem de preferência. Uma resposta de Story procura primeiro uma
     * automação feita para Story e, não achando, cai na de DM — que é o que já
     * acontecia antes deste campo existir. Sem essa queda, quem hoje responde
     * resposta de Story com uma automação de DM veria ela parar de funcionar
     * do nada.
     */
    triggers: TipoDeGatilho[];
    text: string;
    mediaId: string | null;
    commentId: string | null;
    username: string | null;
  },
  deps: ProcessDeps,
): Promise<GuardsOk | GuardsFail> {
  if (opts.fromId === opts.accountIgId) {
    return { ok: false, result: { outcome: 'ignored', reason: opts.ignoredSelfReason } };
  }

  const account = await deps.findAccount(opts.accountIgId);
  if (!account) {
    return { ok: false, result: { outcome: 'ignored', reason: CONTA_NAO_CONECTADA } };
  }

  let automation: Automation | undefined;
  for (const trigger of opts.triggers) {
    const automations = await deps.findPublishedAutomations(account.id, trigger);
    automation = findMatch(automations, opts.text, opts.mediaId);
    if (automation) break;
  }
  if (!automation) {
    return { ok: false, result: { outcome: 'ignored', reason: 'nenhuma automação casou' } };
  }

  // A ocasião: o post do comentário, o Story da resposta, o dia quando não há
  // nem um nem outro.
  //
  // Uma automação de **DM** nunca usa a mídia como ocasião, mesmo quando a
  // mensagem veio de um Story. Ela sempre entregou uma vez por dia, e mudar
  // isso de lado faria quem responde dois Stories seus num dia passar a receber
  // duas DMs — mudança de comportamento em automação que ninguém pediu para
  // mexer. Quem quiser uma entrega por Story cria uma automação de Story.
  const janela = janelaDaEntrega(
    automation.triggerType === 'dm' ? null : opts.mediaId,
    new Date(),
  );
  const claimed = await deps.claimDelivery(
    automation.id,
    opts.fromId,
    opts.commentId,
    janela,
  );
  if (!claimed) {
    return { ok: false, result: { outcome: 'duplicate', automationId: automation.id } };
  }

  if ((await deps.countRecentSent(account.id)) >= RATE_LIMIT_PER_HOUR) {
    await deps.markDelivery(
      automation.id,
      opts.fromId,
      'throttled',
      `limite de ${RATE_LIMIT_PER_HOUR} envios por hora atingido`,
    );
    return { ok: false, result: { outcome: 'throttled', automationId: automation.id } };
  }

  const contactId = await deps.upsertContact(account.id, opts.fromId, opts.username);

  return { ok: true, account, automation, contactId, janela };
}

async function processComment(
  event: CommentEvent,
  deps: ProcessDeps,
): Promise<ProcessResult> {
  const guards = await runGuards(
    {
      fromId: event.fromId,
      accountIgId: event.accountIgId,
      ignoredSelfReason: 'comentário da própria conta',
      triggers: ['comment'],
      text: event.text,
      mediaId: event.mediaId,
      commentId: event.commentId,
      username: event.fromUsername,
    },
    deps,
  );
  if (!guards.ok) return guards.result;

  const { account, automation, contactId, janela } = guards;
  const publicStep = automation.steps.find((s) => s.kind === 'public_reply');
  const dmStep = automation.steps.find((s) => s.kind === 'dm');

  await semQuebrar(() =>
    deps.registrarInteracao({
      accountId: account.id,
      contactId,
      tipo: 'comentario',
      automationId: automation.id,
      referencia: event.commentId,
      quando: new Date(),
    }),
  );

  const resultado = await runSend(
    automation,
    event.fromId,
    async () => {
      if (publicStep && publicStep.variants.length > 0) {
        await deps.publicReply(
          event.commentId,
          deps.pick(publicStep.variants),
          account.accessToken,
          // A publicação do comentário. A Meta não usa; a Zernio endereça por
          // ela. Ver o `postId` em `ProcessDeps`.
          event.mediaId,
        );
      }
      // Só a DM conta como "mensagem entregue": a resposta pública é
      // opcional (o editor deixa vazio de propósito), mas esta é uma
      // automação comentário→DM — sem a DM não houve entrega nenhuma.
      if (dmStep && dmStep.variants.length > 0) {
        await deps.privateReply(
          account.igUserId,
          event.commentId,
          event.fromId,
          // O webhook de comentário traz o arroba de quem comentou, e é com
          // ele que a pessoa é chamada quando a mensagem pede o nome.
          aplicarVariaveis(deps.pick(dmStep.variants), { usuario: event.fromUsername }),
          dmStep.buttons,
          account.accessToken,
          automation.id,
          event.mediaId,
        );
        return 1;
      }
      return 0;
    },
    deps,
    janela,
  );

  if (resultado.outcome === 'sent') {
    await semQuebrar(() =>
      deps.registrarInteracao({
        accountId: account.id,
        contactId,
        tipo: 'dm_enviada',
        automationId: automation.id,
        referencia: `${event.commentId}-resposta`,
        quando: new Date(),
      }),
    );
  }

  return resultado;
}

// Continuação da conversa: a pessoa respondeu, e a resposta dela abriu a janela
// de 24h do Meta. É o único momento em que podemos mandar mais mensagens.
// Devolve null quando não há follow-up pendente, e aí o fluxo normal por
// palavra-chave assume.
async function tentarFollowUp(
  event: MessageEvent,
  account: { id: number; igUserId: string; accessToken: string },
  deps: ProcessDeps,
): Promise<ProcessResult | null> {
  const delivery = await deps.findSentDelivery(account.id, event.fromId);
  if (!delivery) return null;

  const automation = await deps.findAutomationById(delivery.automationId);
  if (!automation || automation.status !== 'published') return null;

  const enviados = await deps.sentFollowUps(delivery.id);
  const passo = nextFollowUp(automation, enviados);
  if (!passo) return null;

  /*
   * Seguir é condição, não convite.
   *
   * O Instagram só conta se a pessoa segue depois que ela **escreve** para a
   * conta. Quem comentou ainda não escreveu, então na hora do comentário não
   * há o que perguntar. Mas quando ela responde a DM, ela escreveu — e aí dá.
   * O desenho que funciona é esse: a primeira DM pede uma resposta, e é na
   * resposta que o conteúdo sai ou o follow é cobrado.
   *
   * Enquanto não seguir, **toda** resposta dela recebe o pedido, e a sequência
   * fica intacta esperando. Uma versão anterior mandava o pedido uma vez só e
   * liberava o conteúdo na insistência; isso fazia do follow um pedido de
   * favor, e quem desenha a automação queria uma condição. A escolha é de quem
   * vende, não nossa.
   *
   * O que continua valendo: `null` não é "não segue". Quando o Instagram não
   * responde, a sequência corre normalmente — a pessoa não paga por um limite
   * que é nosso.
   */
  const passoNaoSegue = automation.steps.find((s) => s.kind === 'dm_nao_segue');
  // Cada pedido ja feito ocupa uma posicao negativa, que posicao de passo
  // nunca usa. E assim que a contagem sobrevive entre uma mensagem e outra.
  const pedidosFeitos = enviados.filter((posicao) => posicao < 0).length;
  let semConfirmar = false;
  if (automation.exigirSeguir && passoNaoSegue && passoNaoSegue.variants.length > 0 && deps.segueAConta) {
    const segue = await deps.segueAConta(event.fromId, account.accessToken).catch(() => null);
    if (segue === false && pedidosFeitos >= PEDIDOS_ANTES_DE_LIBERAR) {
      semConfirmar = true;
    } else if (segue === false) {
      // O teto por hora vale aqui também: o pedido é mensagem como as outras.
      if ((await deps.countRecentSent(account.id)) >= RATE_LIMIT_PER_HOUR) {
        return { outcome: 'throttled', automationId: automation.id };
      }
      // A reserva conta a tentativa e, de quebra, impede que a reentrega do
      // mesmo clique peca duas vezes.
      if (!(await deps.claimFollowUp(delivery.id, -(pedidosFeitos + 1)))) {
        return { outcome: 'duplicate', automationId: automation.id };
      }
      const contactId = await deps.upsertContact(account.id, event.fromId, null);
      try {
        await deps.sendDm(
          account.igUserId,
          event.fromId,
          aplicarVariaveis(deps.pick(passoNaoSegue.variants), await quemE(contactId, deps)),
          passoNaoSegue.buttons,
          account.accessToken,
          automation.id,
        );
        await semQuebrar(() =>
          deps.registrarInteracao({
            accountId: account.id,
            contactId,
            tipo: 'dm_enviada',
            automationId: automation.id,
            referencia: `seguir-${delivery.id}-${event.mid ?? Date.now()}`,
            quando: new Date(),
          }),
        );
        return { outcome: 'sent', automationId: automation.id };
      } catch (erro) {
        await deps.releaseFollowUp(delivery.id, -(pedidosFeitos + 1));
        return { outcome: 'error', automationId: automation.id, error: String(erro) };
      }
    }
  }

  if ((await deps.countRecentSent(account.id)) >= RATE_LIMIT_PER_HOUR) {
    return { outcome: 'throttled', automationId: automation.id };
  }

  const reservou = await deps.claimFollowUp(delivery.id, passo.position);
  if (!reservou) {
    // Claim perdido: outra invocação concorrente já está mandando este
    // follow-up agora. Devolver null aqui cairia no casamento por
    // palavra-chave e podia mandar uma segunda mensagem pela mesma pessoa —
    // por isso o outcome tem que ser duplicate, não null.
    return { outcome: 'duplicate', automationId: automation.id };
  }

  // Só aqui, depois da reserva: a pessoa vai mesmo receber a mensagem, então
  // vale a consulta. É também o momento em que o last_seen_at dela é
  // atualizado, coisa que antes não acontecia para quem só respondia.
  const contactId = await deps.upsertContact(account.id, event.fromId, null);

  await semQuebrar(() =>
    deps.registrarInteracao({
      accountId: account.id,
      contactId,
      tipo: 'dm_recebida',
      automationId: automation.id,
      referencia: event.mid,
      quando: new Date(),
    }),
  );

  try {
    const texto = aplicarVariaveis(
      deps.pick(passo.variants.filter((v) => v.trim().length > 0)),
      await quemE(contactId, deps),
    );
    await deps.sendDm(
      account.igUserId,
      event.fromId,
      // O aviso vai na mesma mensagem, e nao numa segunda: a segunda cairia
      // fora da janela de 24h do Meta e falharia com erro #10.
      semConfirmar ? `${AVISO_SEM_CONFIRMAR}\n\n${texto}` : texto,
      passo.buttons,
      account.accessToken,
      automation.id,
    );

    await semQuebrar(() =>
      deps.registrarInteracao({
        accountId: account.id,
        contactId,
        tipo: 'dm_enviada',
        automationId: automation.id,
        referencia: `fu-${delivery.id}-${passo.position}`,
        quando: new Date(),
      }),
    );

    return { outcome: 'sent', automationId: automation.id };
  } catch (error) {
    await deps.releaseFollowUp(delivery.id, passo.position);
    return { outcome: 'error', automationId: automation.id, error: String(error) };
  }
}

async function processMessage(
  event: MessageEvent,
  deps: ProcessDeps,
): Promise<ProcessResult> {
  if (event.fromId === event.accountIgId) {
    return { outcome: 'ignored', reason: 'mensagem da própria conta' };
  }

  const account = await deps.findAccount(event.accountIgId);
  if (!account) return { outcome: 'ignored', reason: CONTA_NAO_CONECTADA };

  // Depois do anti-loop, para o próprio eco não ocupar uma reserva. Sem `mid`
  // (payload antigo ou malformado) segue sem a proteção, que é o
  // comportamento de antes — melhor que recusar a mensagem.
  if (event.mid && !(await deps.claimMessage(account.id, event.mid))) {
    return { outcome: 'duplicate', automationId: 0 };
  }

  // Consumir o mid também durante tomada manual: retomar não reproduz o que
  // o humano já recebeu, mesmo se a Meta reentregar a mensagem depois.
  try {
    if (await deps.manualConversation?.(event.accountIgId, event.fromId)) {
      return { outcome: 'ignored', reason: 'conversa em atendimento manual ou encerrada' };
    }
  } catch (error) {
    // Não consumir a mensagem se nem foi possível consultar a tomada manual.
    if (event.mid) await deps.releaseMessage(account.id, event.mid);
    throw error;
  }

  const resultadoDaMensagem = await processarMensagem(event, account, deps);

  // Falha solta a reserva: sem isso, a reentrega seguinte seria recusada como
  // duplicata e a pessoa nunca receberia a continuação.
  if (event.mid && resultadoDaMensagem.outcome === 'error') {
    await deps.releaseMessage(account.id, event.mid);
  }

  return resultadoDaMensagem;
}

/**
 * Só campos preenchidos: chave com string vazia vira coluna vazia na jornada,
 * e "Respondeu um Story →" sem destino é pior que "Respondeu um Story".
 */
function detalheDoStory(story: RespostaDeStory): Record<string, string> {
  const detalhe: Record<string, string> = {};
  if (story.id) detalhe.storyId = story.id;
  if (story.url) detalhe.storyUrl = story.url;
  return detalhe;
}

async function processarMensagem(
  event: MessageEvent,
  account: Account,
  deps: ProcessDeps,
): Promise<ProcessResult> {
  const followUp = await tentarFollowUp(event, account, deps);
  if (followUp) return followUp;

  const guards = await runGuards(
    {
      fromId: event.fromId,
      accountIgId: event.accountIgId,
      ignoredSelfReason: 'mensagem da própria conta',
      triggers: event.story ? ['story_reply', 'dm'] : ['dm'],
      text: event.text,
      // O Story faz para a resposta o que o post faz para o comentário: ele é
      // a ocasião. Sem isso, quem respondesse dois Stories no mesmo dia
      // receberia a automação uma vez só — e a reserva do dia anterior calaria
      // o Story de hoje. Ver `lib/automations/janela.ts`.
      mediaId: event.story?.id ?? null,
      commentId: null,
      username: null,
    },
    deps,
  );
  if (!guards.ok) return guards.result;

  const { automation, contactId, janela } = guards;
  const dmStep = automation.steps.find((s) => s.kind === 'dm');

  /*
   * A mensagem de quem ainda não segue.
   *
   * Só é consultada quando a automação tem esse texto escrito — ninguém paga
   * uma chamada à Meta por um recurso que não configurou. E só `false` troca a
   * mensagem: `null` é "não deu para saber", e nesse caso a pessoa recebe o que
   * pediu. Segurar o link por uma dúvida nossa seria cobrar dela o nosso limite.
   */
  const passoNaoSegue = automation.steps.find((s) => s.kind === 'dm_nao_segue');
  const segue = automation.exigirSeguir && passoNaoSegue && passoNaoSegue.variants.length > 0 && deps.segueAConta
    ? await deps.segueAConta(event.fromId, account.accessToken).catch(() => null)
    : null;
  const passoDaVez = segue === false && passoNaoSegue ? passoNaoSegue : dmStep;

  // Quem chega por mensagem chega sem `@`. Buscar agora, uma vez por contato.
  await semQuebrar(async () => {
    await deps.completarPerfil?.(contactId, event.fromId, account.accessToken);
  });

  await semQuebrar(() =>
    deps.registrarInteracao({
      accountId: account.id,
      contactId,
      tipo: event.story ? 'resposta_de_story' : 'dm_recebida',
      automationId: automation.id,
      referencia: event.mid,
      quando: new Date(),
      ...(event.story ? { detalhe: detalheDoStory(event.story) } : {}),
    }),
  );

  const resultado = await runSend(
    automation,
    event.fromId,
    async () => {
      if (passoDaVez && passoDaVez.variants.length > 0) {
        await deps.sendDm(
          account.igUserId,
          event.fromId,
          aplicarVariaveis(deps.pick(passoDaVez.variants), await quemE(contactId, deps)),
          // O botão com o link mora no passo da DM normal. Quem ainda não segue
          // recebe o pedido sem o link — é essa a diferença entre os dois.
          passoDaVez.kind === 'dm' ? passoDaVez.buttons : [],
          account.accessToken,
          automation.id,
        );
        return 1;
      }
      return 0;
    },
    deps,
    janela,
  );

  if (resultado.outcome === 'sent') {
    await semQuebrar(() =>
      deps.registrarInteracao({
        accountId: account.id,
        contactId,
        tipo: 'dm_enviada',
        automationId: automation.id,
        referencia: event.mid ? `${event.mid}-resposta` : null,
        quando: new Date(),
      }),
    );
  }

  return resultado;
}

/** Melhor esforço: sem resposta, a mensagem sai sem o nome, nunca com erro. */
async function quemE(
  contactId: number,
  deps: ProcessDeps,
): Promise<{ nome: string | null; usuario: string | null }> {
  if (!deps.dadosDoContato) return { nome: null, usuario: null };
  try {
    return await deps.dadosDoContato(contactId);
  } catch {
    return { nome: null, usuario: null };
  }
}

export function processEvent(
  event: NormalizedEvent,
  deps: ProcessDeps,
): Promise<ProcessResult> {
  const run = () => event.kind === 'comment'
    ? processComment(event, deps)
    : processMessage(event, deps);
  return deps.runConversation ? deps.runConversation(event, run) : run();
}
