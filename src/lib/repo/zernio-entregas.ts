/**
 * O que a Zernio entregou, gravado antes de qualquer processamento.
 *
 * A gravação vem primeiro pelo mesmo motivo que vale para a Meta: se algo
 * quebrar depois, a entrega está salva, e a tela mostra que ela chegou. E
 * "chegou e foi recusada" e "não chegou nada" são diagnósticos opostos, então
 * a entrega recusada também deixa linha — com o motivo, sem o corpo.
 */
import { sql } from '../db';

export type EntregaDaZernio = {
  id: number;
  eventoId: string | null;
  evento: string | null;
  contaZernio: string | null;
  assinaturaOk: boolean;
  /** O que aconteceu na chegada: assinatura, leitura, amarração. */
  motivo: string | null;
  /** O que o motor fez depois. `null` é "não passou pelo motor". */
  resultado: string | null;
  recebidoEm: Date;
};

type Linha = {
  id: number;
  evento_id: string | null;
  evento: string | null;
  conta_zernio: string | null;
  assinatura_ok: boolean;
  motivo: string | null;
  resultado: string | null;
  recebido_em: Date;
};

/**
 * Grava a chegada. Devolve `false` quando este evento já estava gravado.
 *
 * A deduplicação é por `evento_id`, que é o que eles prometem igual em toda
 * reentrega, automática ou pedida a mão. `on conflict do nothing` deixa a
 * segunda chegada passar sem erro e sem contar de novo.
 */
export async function gravarEntrega(entrada: {
  eventoId: string | null;
  evento: string | null;
  contaZernio: string | null;
  assinaturaOk: boolean;
  motivo: string | null;
  corpo: string | null;
}): Promise<boolean> {
  const linhas = (await sql`
    insert into zernio_entregas
      (evento_id, evento, conta_zernio, assinatura_ok, motivo, corpo)
    values (${entrada.eventoId}, ${entrada.evento}, ${entrada.contaZernio},
            ${entrada.assinaturaOk}, ${entrada.motivo}, ${entrada.corpo})
    on conflict (evento_id) do nothing
    returning id`) as { id: number }[];
  return linhas.length > 0;
}

/**
 * O que o motor fez com esta entrega, gravado depois da resposta.
 *
 * Coluna separada do `motivo` de propósito: motivo é a chegada (assinatura,
 * leitura, amarração) e resultado é o que aconteceu depois (automação casou,
 * ninguém casou, já tinha recebido). Escrever um em cima do outro apagaria
 * justamente a linha que diz se a entrega chegou boa.
 *
 * Entrega sem `evento_id` não é marcada: sem id não há linha para achar, e um
 * `update` sem `where` confiável marcaria a entrega de outra pessoa.
 */
export async function marcarResultado(
  eventoId: string | null,
  resultado: string,
): Promise<void> {
  if (!eventoId) return;
  await sql`
    update zernio_entregas set resultado = ${resultado}
    where evento_id = ${eventoId}`;
}

/** As últimas entregas, para a tela de medição. Sem o corpo. */
export async function ultimasEntregas(limite = 25): Promise<EntregaDaZernio[]> {
  const linhas = (await sql`
    select id, evento_id, evento, conta_zernio, assinatura_ok, motivo, resultado, recebido_em
    from zernio_entregas
    order by recebido_em desc
    limit ${limite}`) as Linha[];

  return linhas.map((l) => ({
    id: l.id,
    eventoId: l.evento_id,
    evento: l.evento,
    contaZernio: l.conta_zernio,
    assinaturaOk: l.assinatura_ok,
    motivo: l.motivo,
    resultado: l.resultado,
    recebidoEm: l.recebido_em,
  }));
}
