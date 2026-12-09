/**
 * O que chega pelo webhook da Zernio, lido uma vez e nomeado aqui.
 *
 * Esta camada só traduz. Ela não decide nada, não grava nada e não chama
 * automação nenhuma: o motor continua recebendo `NormalizedEvent`, igual ao
 * que recebe da Meta, e quem monta esse evento precisa informar de qual conta
 * do painel ele é — porque **a entrega da Zernio não carrega o id da conta no
 * Instagram**, e inventar esse id é o jeito de responder na conta errada.
 *
 * Três coisas que o mapa da API deles obriga a tratar, e que um leitor
 * apressado erra:
 *
 * 1. `direction` é `incoming`/`outgoing`. Supor `inbound` já quase me fez
 *    reportar zero mensagem recebida numa conta cheia delas, em 04/12. A
 *    tradução vive em `leitura.ts`, uma vez, e é reaproveitada aqui.
 * 2. `isOwnAccount` no comentário tem três estados, não dois: a documentação
 *    deles diz, com estas palavras, que ausente significa "não avaliado,
 *    nunca 'não é a conta'". Virar `false` por omissão é tratar a própria
 *    resposta do dono como comentário de visitante, e responder a si mesmo.
 * 3. `test: true` chega em amostra pedida por `POST /v1/webhooks/test`, com
 *    ids de enfeite. Amostra não é interação de ninguém.
 */
import { lerSentido, type Sentido } from './leitura';
import type { NormalizedEvent } from '../parse-event';

export type ContaDaEntrega = {
  /** O id da conta na Zernio. Não é o id da conta no Instagram. */
  contaZernio: string;
  /** O @ da conta, como a Zernio reporta. */
  usuario: string;
  plataforma: string;
};

export type MensagemRecebidaDaZernio = {
  tipo: 'mensagem';
  conta: ContaDaEntrega;
  /** O id do evento, igual em toda reentrega. É por ele que se deduplica. */
  eventoId: string;
  /** Opaco: só vale repassado como veio. */
  conversaId: string;
  /**
   * O id da conversa na plataforma. No Instagram é o IGSID da pessoa, e é o
   * mesmo `id` que a listagem devolve.
   */
  conversaDaPlataforma: string | null;
  mensagemDaPlataforma: string | null;
  de: string;
  deUsuario: string | null;
  texto: string;
  sentido: Sentido;
  quando: string | null;
  quantosAnexos: number;
  amostra: boolean;
};

export type ComentarioRecebidoDaZernio = {
  tipo: 'comentario';
  conta: ContaDaEntrega;
  eventoId: string;
  comentarioId: string;
  postDaPlataforma: string | null;
  autor: string;
  autorUsuario: string | null;
  texto: string;
  /** `null` é "a Zernio não avaliou", e não "não é o dono". */
  doProprioDono: boolean | null;
  quando: string | null;
  amostra: boolean;
};

export type ConversaIniciadaDaZernio = {
  tipo: 'conversa-iniciada';
  conta: ContaDaEntrega;
  eventoId: string;
  conversaId: string;
  conversaDaPlataforma: string | null;
  pessoa: string | null;
  quando: string | null;
  amostra: boolean;
};

export type EntradaDaZernio =
  | MensagemRecebidaDaZernio
  | ComentarioRecebidoDaZernio
  | ConversaIniciadaDaZernio;

/** O que não dá para ler, e por quê. O motivo vai para a tela de Logs. */
export type EntradaRecusada = { recusada: string };

export type LeituraDaEntrega = EntradaDaZernio | EntradaRecusada;

export function foiRecusada(leitura: LeituraDaEntrega): leitura is EntradaRecusada {
  return 'recusada' in leitura;
}

const EVENTOS_QUE_INTERESSAM = [
  'message.received',
  'comment.received',
  'conversation.started',
];

function objeto(valor: unknown): Record<string, unknown> | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor !== '' ? valor : null;
}

function quando(alvo: Record<string, unknown>, ...nomes: string[]): string | null {
  for (const nome of nomes) {
    const valor = texto(alvo[nome]);
    if (valor) return valor;
  }
  return null;
}

/** Três estados: o campo pode faltar, e faltar não é `false`. */
function talvezSim(valor: unknown): boolean | null {
  return typeof valor === 'boolean' ? valor : null;
}

function lerConta(bruto: Record<string, unknown>): ContaDaEntrega | null {
  const conta = objeto(bruto.account);
  if (!conta) return null;
  // `accountId` é o campo canônico; `id` carrega o mesmo valor e fica por
  // compatibilidade, então vale como segunda chance e não como outro dado.
  const contaZernio = texto(conta.accountId) ?? texto(conta.id);
  const usuario = texto(conta.username);
  if (!contaZernio || !usuario) return null;
  return { contaZernio, usuario, plataforma: texto(conta.platform) ?? '' };
}

export function lerEntrega(payload: unknown): LeituraDaEntrega {
  const bruto = objeto(payload);
  if (!bruto) return { recusada: 'corpo não é um objeto' };

  const evento = texto(bruto.event);
  if (!evento) return { recusada: 'entrega sem o campo event' };
  if (!EVENTOS_QUE_INTERESSAM.includes(evento)) {
    return { recusada: `evento ignorado: ${evento}` };
  }

  const eventoId = texto(bruto.id);
  if (!eventoId) return { recusada: `evento ${evento} sem id para deduplicar` };

  const conta = lerConta(bruto);
  if (!conta) return { recusada: `evento ${evento} sem conta identificada` };

  const amostra = bruto.test === true;

  if (evento === 'message.received') {
    const mensagem = objeto(bruto.message);
    if (!mensagem) return { recusada: 'message.received sem o objeto message' };
    const conversa = objeto(bruto.conversation);

    const conversaId = texto(mensagem.conversationId) ?? (conversa ? texto(conversa.id) : null);
    const remetente = objeto(mensagem.sender);
    const de = remetente ? texto(remetente.id) : null;
    if (!conversaId || !de) {
      return { recusada: 'message.received sem conversa ou sem remetente' };
    }

    const anexos = Array.isArray(mensagem.attachments) ? mensagem.attachments.length : 0;

    return {
      tipo: 'mensagem',
      conta,
      eventoId,
      conversaId,
      conversaDaPlataforma: conversa ? texto(conversa.platformConversationId) : null,
      mensagemDaPlataforma: texto(mensagem.platformMessageId),
      de,
      deUsuario: remetente ? texto(remetente.username) ?? texto(remetente.name) : null,
      // Texto nulo é mensagem: figurinha, foto e áudio chegam sem texto, e
      // descartar isso já deixou automação sem palavra-chave muda.
      texto: texto(mensagem.text) ?? '',
      sentido: lerSentido(mensagem.direction),
      quando: quando(mensagem, 'sentAt', 'createdAt'),
      quantosAnexos: anexos,
      amostra,
    };
  }

  if (evento === 'comment.received') {
    const comentario = objeto(bruto.comment);
    if (!comentario) return { recusada: 'comment.received sem o objeto comment' };

    const autorBruto = objeto(comentario.author);
    const comentarioId = texto(comentario.id);
    const autor = autorBruto ? texto(autorBruto.id) : null;
    if (!comentarioId || !autor) {
      return { recusada: 'comment.received sem id do comentário ou do autor' };
    }

    return {
      tipo: 'comentario',
      conta,
      eventoId,
      comentarioId,
      postDaPlataforma: texto(comentario.platformPostId),
      autor,
      autorUsuario: autorBruto ? texto(autorBruto.username) ?? texto(autorBruto.name) : null,
      texto: texto(comentario.text) ?? '',
      doProprioDono: autorBruto ? talvezSim(autorBruto.isOwnAccount) : null,
      quando: quando(comentario, 'createdAt'),
      amostra,
    };
  }

  const conversa = objeto(bruto.conversation);
  if (!conversa) return { recusada: 'conversation.started sem o objeto conversation' };
  const conversaId = texto(conversa.id);
  if (!conversaId) return { recusada: 'conversation.started sem id de conversa' };

  return {
    tipo: 'conversa-iniciada',
    conta,
    eventoId,
    conversaId,
    conversaDaPlataforma: texto(conversa.platformConversationId),
    pessoa: texto(conversa.participantUsername) ?? texto(conversa.participantName),
    quando: quando(bruto, 'timestamp'),
    amostra,
  };
}

/**
 * A mesma interação, na forma que o motor já entende.
 *
 * `accountIgId` vem de fora porque a entrega não traz: quem chama precisa ter
 * resolvido de qual conta do painel é esta conta da Zernio. Devolve `null`
 * quando a entrega não é uma interação de alguém — amostra de teste, mensagem
 * que nós mesmos enviamos, sentido que eles não escreveram como esperado, ou
 * comentário do próprio dono.
 */
export function comoEventoDoPainel(
  entrada: EntradaDaZernio,
  accountIgId: string,
): NormalizedEvent | null {
  if (entrada.amostra) return null;

  if (entrada.tipo === 'mensagem') {
    // Só o que a pessoa mandou. `enviada` é o nosso próprio envio voltando, e
    // `desconhecida` é vocabulário que eles mudaram sem avisar: nos dois casos
    // contar como recebida inventaria interação.
    if (entrada.sentido !== 'recebida') return null;
    if (entrada.texto === '' && entrada.quantosAnexos === 0) return null;
    return {
      kind: 'message',
      accountIgId,
      fromId: entrada.de,
      text: entrada.texto,
      mid: entrada.mensagemDaPlataforma,
      story: null,
    };
  }

  if (entrada.tipo === 'comentario') {
    // `null` é "não avaliado", e aí não dá para afirmar que é de visitante.
    // Deixar passar seria a automação respondendo ao próprio dono.
    if (entrada.doProprioDono !== false) return null;
    return {
      kind: 'comment',
      accountIgId,
      commentId: entrada.comentarioId,
      text: entrada.texto,
      fromId: entrada.autor,
      fromUsername: entrada.autorUsuario,
      mediaId: entrada.postDaPlataforma,
    };
  }

  // Conversa iniciada não é mensagem: o texto vem no `message.received` que
  // acompanha. Virar evento aqui contaria a mesma interação duas vezes.
  return null;
}
