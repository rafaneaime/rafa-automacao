/**
 * A amarração gravada: conta na Zernio ⟷ conta do Instagram.
 *
 * Quem lê isto é a entrada do webhook, que recebe `conta_zernio` e precisa do
 * id do Instagram para o motor trabalhar, e a tela, que precisa mostrar o que
 * está amarrado e o que não está.
 *
 * Nenhuma credencial passa por aqui: o id da conta na Zernio e o id da conta
 * profissional não são segredo, e a chave continua só na `zernio_config`.
 */
import { sql } from '../db';

export type AmarracaoDaZernio = {
  contaZernio: string;
  igUserId: string;
  usuario: string | null;
  plataforma: string;
  amarradoEm: Date;
};

type Linha = {
  conta_zernio: string;
  ig_user_id: string;
  usuario: string | null;
  plataforma: string;
  amarrado_em: Date;
};

function paraAmarracao(l: Linha): AmarracaoDaZernio {
  return {
    contaZernio: l.conta_zernio,
    igUserId: l.ig_user_id,
    usuario: l.usuario,
    plataforma: l.plataforma,
    amarradoEm: l.amarrado_em,
  };
}

/**
 * De qual conta do Instagram é esta conta da Zernio.
 *
 * `null` é "não amarrada", e é um estado normal: a entrega chega antes de
 * alguém ter amarrado, e o que ela faz nesse caso é registrar o motivo. Painel
 * que ainda não aplicou a migração cai no mesmo lugar, em vez de responder 500
 * para a Zernio — 500 repetido desativa a inscrição deles do outro lado.
 */
export async function igDaContaZernio(contaZernio: string): Promise<string | null> {
  try {
    const linhas = (await sql`
      select ig_user_id from zernio_contas where conta_zernio = ${contaZernio}
    `) as { ig_user_id: string }[];
    return linhas[0]?.ig_user_id ?? null;
  } catch {
    return null;
  }
}

export async function listarAmarracoes(): Promise<AmarracaoDaZernio[]> {
  try {
    const linhas = (await sql`
      select conta_zernio, ig_user_id, usuario, plataforma, amarrado_em
      from zernio_contas order by amarrado_em desc
    `) as Linha[];
    return linhas.map(paraAmarracao);
  } catch {
    return [];
  }
}

/**
 * Grava a amarração de uma conta.
 *
 * Reconectar a conta na Zernio cria outro id lá, e aí existem duas linhas
 * apontando para a mesma conta do Instagram. É o certo: a entrega que vier com
 * o id antigo continua sendo reconhecida, em vez de virar "conta
 * desconhecida" para uma conta que a pessoa nunca desconectou.
 *
 * O `@` e a plataforma são atualizados a cada passada, porque mudam do lado
 * deles e a tela mostra os dois.
 */
export async function amarrarConta(conta: {
  contaZernio: string;
  igUserId: string;
  usuario: string | null;
  plataforma: string;
}): Promise<void> {
  await sql`
    insert into zernio_contas (conta_zernio, ig_user_id, usuario, plataforma)
    values (${conta.contaZernio}, ${conta.igUserId}, ${conta.usuario}, ${conta.plataforma})
    on conflict (conta_zernio) do update set
      ig_user_id = excluded.ig_user_id,
      usuario = excluded.usuario,
      plataforma = excluded.plataforma,
      amarrado_em = now()
  `;
}
