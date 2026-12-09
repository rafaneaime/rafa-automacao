import type { NextRequest } from 'next/server';
import { depois } from '@/lib/depois';
import { liveDeps } from '@/lib/live-deps';
import { processEvent, type ProcessResult } from '@/lib/process-event';
import { readWebhookBody } from '@/lib/webhook-body';
import { summarizeResults } from '@/lib/webhook-summary';
import { conferirAssinatura, formaDaAssinatura } from '@/lib/zernio/assinatura';
import { comoEventoDoPainel, foiRecusada, lerEntrega } from '@/lib/zernio/entrada';
import { lerSegredo } from '@/lib/repo/zernio-config';
import { igDaContaZernio } from '@/lib/repo/zernio-contas';
import { gravarEntrega, marcarResultado } from '@/lib/repo/zernio-entregas';

// node:crypto não existe no Edge, e sem ele não há conferência de HMAC.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A entrada das entregas da Zernio.
 *
 * Mesma disciplina que já vale para a Meta: corpo CRU antes de qualquer parse,
 * porque o HMAC é dos bytes exatos que eles mandaram; grava antes de
 * processar; responde 200 sempre, menos em assinatura inválida.
 *
 * **Esta rota ainda não chama automação nenhuma, de propósito.** Ela recebe,
 * confere, grava e traduz, e é isso. Ligar o motor a uma fonte que nunca
 * entregou nada de verdade seria automação disparando por payload que ninguém
 * viu; o passo seguinte é comparar o que cai aqui com o que está no ar, na
 * tela de medição, e só então ligar.
 *
 * O que falta para ligar, e que a entrega não resolve sozinha: **a entrega não
 * traz o id da conta no Instagram**, só o id dela na Zernio e o @. O motor
 * trabalha por id da conta, então a amarração precisa estar guardada antes —
 * é a `zernio_contas`, e esta rota a consulta para dizer, em cada linha, se o
 * evento tem conta no painel ou se falta amarrar. É também por isso que
 * `comoEventoDoPainel` pede esse id de fora em vez de adivinhar.
 */
export async function POST(request: NextRequest) {
  const corpo = await readWebhookBody(request);
  if (corpo === null) return new Response('Corpo muito grande', { status: 413 });

  const cabecalho = request.headers.get('x-zernio-signature');
  const segredo = await lerSegredo();

  if (!segredo) {
    await registrar({
      eventoId: null,
      evento: null,
      contaZernio: null,
      assinaturaOk: false,
      motivo: 'Erro: nenhum segredo de webhook guardado nesta instalação.',
      corpo: null,
    });
    return new Response('Configuração ausente', { status: 401 });
  }

  if (!conferirAssinatura(corpo, cabecalho, segredo)) {
    /*
     * A recusa descreve a FORMA da assinatura que chegou, nunca o valor.
     *
     * O mapa da API deles nomeia o cabeçalho e diz HMAC-SHA256, mas não diz a
     * codificação. A conferência aceita as quatro formas do mesmo HMAC sobre o
     * corpo; se eles assinarem outra coisa, tudo é recusado, e é esta linha
     * que conta qual era a forma de verdade. Silêncio aqui custou caro em
     * 02/10/2026 do lado da Meta: uma instalação com a lista vazia e a
     * investigação indo parar no portal do provedor.
     */
    await registrar({
      eventoId: null,
      evento: null,
      contaZernio: null,
      assinaturaOk: false,
      motivo: `Erro: assinatura não confere (${formaDaAssinatura(cabecalho)}).`,
      corpo: null,
    });
    return new Response('Assinatura inválida', { status: 401 });
  }

  let payload: unknown = null;
  try {
    payload = JSON.parse(corpo);
  } catch {
    await registrar({
      eventoId: null,
      evento: null,
      contaZernio: null,
      assinaturaOk: true,
      motivo: 'Erro: corpo assinado, mas não é JSON.',
      corpo,
    });
    return new Response('EVENTO RECEBIDO', { status: 200 });
  }

  const leitura = lerEntrega(payload);

  if (foiRecusada(leitura)) {
    await registrar({
      eventoId: lerIdDoEvento(payload),
      evento: lerNomeDoEvento(payload),
      contaZernio: null,
      assinaturaOk: true,
      motivo: leitura.recusada,
      corpo,
    });
    return new Response('EVENTO RECEBIDO', { status: 200 });
  }

  /*
   * De qual conta do painel é este evento.
   *
   * A entrega traz o id da conta na Zernio; o motor trabalha por id da conta
   * no Instagram. Conta não amarrada não é erro da Zernio nem assinatura
   * errada: é um passo que falta do lado de quem instalou, e a linha diz qual,
   * com o nome do botão. Sem esta frase, uma entrega perfeita chegaria e
   * ficaria parada, e a tela mostraria sucesso.
   */
  const igUserId = await igDaContaZernio(leitura.conta.contaZernio);
  const semAmarracao =
    `Conta @${leitura.conta.usuario || leitura.conta.contaZernio} ainda não amarrada a ` +
    'nenhuma conta deste painel. Em Configuração, na conexão pela Zernio, ' +
    'clicar em Amarrar as contas.';

  const primeiraVez = await registrar({
    eventoId: leitura.eventoId,
    evento: lerNomeDoEvento(payload),
    contaZernio: leitura.conta.contaZernio,
    assinaturaOk: true,
    motivo: leitura.amostra
      ? 'Pronto: amostra de teste recebida e conferida.'
      : igUserId
        ? null
        : semAmarracao,
    corpo,
  });

  /*
   * E agora o motor, nas quatro condições que decidem.
   *
   * - **`primeiraVez`**: a gravação deduplica por `evento_id`, que eles
   *   prometem igual em toda reentrega. Reentrega não processa de novo, e é
   *   essa a diferença entre uma DM e cinco.
   *
   *   Gravação que FALHOU também devolve `false`, e também não processa. A
   *   resposta continua 200, porque banco fora do ar não pode virar inscrição
   *   desativada — mas processar sem o registro faria a reentrega seguinte
   *   mandar a segunda DM, e aí o estrago é na conversa de quem comprou.
   * - **amostra**: o teste do portal deles não é interação de ninguém.
   * - **amarração**: sem o id da conta no Instagram o motor não sabe de quem é
   *   o evento, e a linha já diz isso com o nome do botão.
   * - **`comoEventoDoPainel`**: devolve `null` para o que não vira evento —
   *   conversa iniciada, mensagem do próprio dono, comentário cujo autor não
   *   foi avaliado.
   *
   * Depois da resposta, como na Meta: o envio são várias idas à rede, e a
   * Zernio também espera resposta rápida. Ver `src/lib/depois.ts`.
   */
  const evento = igUserId && !leitura.amostra ? comoEventoDoPainel(leitura, igUserId) : null;
  if (primeiraVez && evento) {
    await depois(async () => {
      const resultado = await processEvent(evento, liveDeps);
      await semQuebrar(() =>
        marcarResultado(leitura.eventoId, resumoDoResultado(resultado)),
      );
    });
  }

  return new Response('EVENTO RECEBIDO', { status: 200 });
}

/** O que o motor fez, numa linha, para a tela de Entregas. */
function resumoDoResultado(resultado: ProcessResult): string {
  if (resultado.outcome === 'sent') {
    return `Pronto: automação ${resultado.automationId} respondeu.`;
  }
  if (resultado.outcome === 'ignored') return `Nada a fazer: ${resultado.reason}.`;
  if (resultado.outcome === 'duplicate') {
    return `Nada a fazer: esta pessoa já recebeu a automação ${resultado.automationId}.`;
  }
  if (resultado.outcome === 'throttled') {
    return `Segurado pelo limite por hora, na automação ${resultado.automationId}.`;
  }
  return `Erro: ${summarizeResults([resultado])}`;
}

/** Marcar o resultado é diagnóstico: não pode derrubar o que já foi entregue. */
async function semQuebrar(trabalho: () => Promise<void>): Promise<void> {
  try {
    await trabalho();
  } catch (erro) {
    console.error(
      'Não consegui marcar o resultado da entrega da Zernio.',
      erro instanceof Error ? erro.name : 'erro desconhecido',
    );
  }
}

/**
 * Gravar não pode derrubar a resposta.
 *
 * Se o banco estiver fora, um 500 faz a Zernio reentregar a mesma falha e, aos
 * 20 fracassos seguidos, desativar a inscrição. Falha de gravação vai para o
 * registro do servidor, com o nome do erro e nunca o erro inteiro: o segredo e
 * a chave viajam em chamadas por perto, e cliente de banco repete parâmetro em
 * mensagem de erro.
 */
async function registrar(entrada: Parameters<typeof gravarEntrega>[0]): Promise<boolean> {
  try {
    return await gravarEntrega(entrada);
  } catch (erro) {
    console.error(
      'Não consegui gravar a entrega da Zernio.',
      erro instanceof Error ? erro.name : 'erro desconhecido',
    );
    // Não gravou é "não processa": ver a nota das quatro condições acima.
    return false;
  }
}

function lerNomeDoEvento(payload: unknown): string | null {
  const bruto = payload as Record<string, unknown> | null;
  const nome = bruto && typeof bruto.event === 'string' ? bruto.event : null;
  return nome && nome !== '' ? nome : null;
}

function lerIdDoEvento(payload: unknown): string | null {
  const bruto = payload as Record<string, unknown> | null;
  const id = bruto && typeof bruto.id === 'string' ? bruto.id : null;
  return id && id !== '' ? id : null;
}
