/**
 * A conexão pela Zernio desta instalação.
 *
 * Mesma regra da `ia-config`: a chave sai daqui só para quem vai falar com a
 * Zernio. Toda leitura de tela usa `lerConexao`, que devolve **se existe**
 * chave e os quatro últimos caracteres — nunca a chave. Quem precisa dela de
 * verdade chama `lerChave`, e o nome existe para que ninguém a use sem
 * perceber.
 *
 * A chave é de quem comprou, no banco de quem comprou. Nenhuma credencial
 * nossa entra aqui, nem como valor padrão (`ARCHITECTURE.md` §15).
 */
import { randomBytes } from 'node:crypto';
import { sql } from '../db';
import type { ClienteRegistrado, TokenDaZernio } from '../zernio/oauth';

/** O par guardado. `expiraEm` nulo é painel que gravou antes desta coluna existir. */
export type TokenGuardado = {
  acesso: string;
  renovacao: string;
  expiraEm: Date | null;
  escopo: string;
};

type LinhaDoToken = {
  token: string | null;
  token_renovacao: string | null;
  token_expira_em: Date | string | null;
  escopo: string | null;
};

export type ConexaoZernio = {
  temChave: boolean;
  chaveFinal: string;
  /** O espaço de trabalho dela na Zernio. Vazio enquanto ninguém conectou. */
  espaco: string;
  atualizadoEm: Date | null;
  /**
   * Como esta instalação está conectada.
   *
   * A tela precisa disto, e não de `temChave`: quem conectou pelo botão não tem
   * chave guardada e está conectada do mesmo jeito. Ramificar na chave oferecia
   * o campo de colar a chave a quem já tinha conectado.
   */
  comoConectou: 'chave' | 'botao' | 'nenhuma';
  /** O que ela autorizou no botão, nas palavras deles. Vazio na chave colada. */
  escopo: string;
};

type Linha = {
  chave: string | null;
  chave_final: string | null;
  espaco: string | null;
  atualizado_em: Date | null;
  token?: string | null;
  escopo?: string | null;
};

const PADRAO: ConexaoZernio = {
  temChave: false,
  chaveFinal: '',
  espaco: '',
  atualizadoEm: null,
  comoConectou: 'nenhuma',
  escopo: '',
};

export async function lerConexao(): Promise<ConexaoZernio> {
  try {
    const linhas = (await sql`select * from zernio_config where id = 1`) as Linha[];
    const l = linhas[0];
    if (!l) return PADRAO;
    return {
      temChave: Boolean(l.chave),
      chaveFinal: l.chave_final ?? '',
      espaco: l.espaco ?? '',
      atualizadoEm: l.atualizado_em,
      // A chave vem primeiro de propósito: ela é a conexão que está no ar hoje,
      // e as duas colunas nunca deveriam estar cheias ao mesmo tempo.
      comoConectou: l.chave ? 'chave' : l.token ? 'botao' : 'nenhuma',
      escopo: l.escopo ?? '',
    };
  } catch {
    // Painel que ainda não aplicou a migração abre sem a conexão, não quebrado.
    return PADRAO;
  }
}

/** A única porta para a chave. Quem chama isto está prestes a falar com a Zernio. */
export async function lerChave(): Promise<string | null> {
  const linhas = (await sql`select chave from zernio_config where id = 1`) as {
    chave: string | null;
  }[];
  return linhas[0]?.chave ?? null;
}

/**
 * Guarda a chave e os quatro últimos caracteres.
 *
 * Os quatro últimos existem para a pessoa reconhecer qual chave está lá sem
 * que o painel precise mostrar a chave, e sem que ela precise confiar na
 * memória para saber se trocou.
 */
export async function salvarChave(chave: string, espaco: string): Promise<void> {
  await sql`update zernio_config set chave = ${chave}, chave_final = ${chave.slice(-4)},
    espaco = ${espaco || null}, atualizado_em = now() where id = 1`;
}

/**
 * Desconectar é apagar as duas conexões: sem elas, nenhuma chamada sai daqui.
 *
 * Os dois campos juntos, e não só a chave: deixar o token no banco faria o
 * painel seguir falando com a Zernio depois de a dona ter clicado em
 * Desconectar, o que é o contrário do que a tela prometeu.
 *
 * Isto não revoga a autorização no lado deles, e não deve: revogar é na conta
 * dela, pela tela deles, e um painel não tira acesso de uma conta que não é
 * dele. Aqui o painel só deixa de ter credencial.
 */
export async function apagarConexao(): Promise<void> {
  await sql`update zernio_config set chave = null, chave_final = null, espaco = null,
    token = null, token_renovacao = null, token_expira_em = null, escopo = null,
    renovando_ate = null, atualizado_em = now() where id = 1`;
}

/**
 * O par de tokens de quem conectou pelo botão, ou nada.
 *
 * Nada é a resposta normal hoje: quem está no ar conectou pela chave colada, e
 * esta coluna fica vazia. É o `credencialDaConexao` que escolhe entre os dois,
 * e é ele, não cada chamada, que sabe desta diferença.
 */
export async function lerToken(): Promise<TokenGuardado | null> {
  try {
    const linhas = (await sql`select token, token_renovacao, token_expira_em, escopo
      from zernio_config where id = 1`) as LinhaDoToken[];
    const l = linhas[0];
    if (!l?.token || !l.token_renovacao) return null;
    return {
      acesso: l.token,
      renovacao: l.token_renovacao,
      expiraEm: l.token_expira_em ? new Date(l.token_expira_em) : null,
      escopo: l.escopo ?? '',
    };
  } catch {
    // Painel que ainda não aplicou a migração não tem as colunas. Sem token,
    // a conexão é a chave colada, que é o que ele já usa.
    return null;
  }
}

/** O par que acabou de ser autorizado. Apaga a chave colada: a conexão agora é esta. */
export async function salvarToken(t: TokenDaZernio, espaco: string): Promise<void> {
  await sql`update zernio_config set token = ${t.acesso}, token_renovacao = ${t.renovacao},
    token_expira_em = ${t.expiraEm}, escopo = ${t.escopo}, renovando_ate = null,
    chave = null, chave_final = null, espaco = ${espaco || null}, atualizado_em = now()
    where id = 1`;
}

/**
 * Reserva a renovação para esta chamada, ou devolve nada.
 *
 * O de renovação sai daqui só para quem ganhou a reserva, e é isso que faz o
 * dono ser único: duas chamadas simultâneas, uma renova e a outra segue com o
 * token que ainda está valendo. A reserva vence sozinha para que uma instância
 * que morreu no meio não deixe a renovação travada para sempre.
 */
export async function reivindicarRenovacao(validadeSegundos = 30): Promise<string | null> {
  const linhas = (await sql`update zernio_config
    set renovando_ate = now() + make_interval(secs => ${validadeSegundos})
    where id = 1 and token_renovacao is not null
      and (renovando_ate is null or renovando_ate < now())
    returning token_renovacao`) as { token_renovacao: string | null }[];
  return linhas[0]?.token_renovacao ?? null;
}

/**
 * Guarda o par novo, e só se a linha ainda tiver o de renovação que foi mandado.
 *
 * O `where` é a trava, e ela vale a conexão dela: a Zernio revoga a autorização
 * inteira quando um de renovação já substituído volta depois de o substituto ter
 * sido usado. Sobrescrever aqui plantaria exatamente esse token velho no banco,
 * e a conta dela cairia horas depois, longe da causa.
 *
 * `false` quer dizer que outra chamada já gravou a dela. Não é erro: é a
 * resposta certa, e quem chamou segue com o token que tem na mão.
 */
export async function guardarTokenRenovado(
  anterior: string,
  novo: TokenDaZernio,
): Promise<boolean> {
  const linhas = (await sql`update zernio_config set token = ${novo.acesso},
    token_renovacao = ${novo.renovacao}, token_expira_em = ${novo.expiraEm},
    escopo = ${novo.escopo}, renovando_ate = null, atualizado_em = now()
    where id = 1 and token_renovacao = ${anterior}
    returning id`) as { id: number }[];
  return linhas.length > 0;
}

/**
 * O cadastro deste painel como aplicativo na Zernio, ou nada.
 *
 * Nada é a resposta de todo painel que nunca clicou no botão, e também a de
 * quem ainda não aplicou a migração: nos dois casos a conexão é a chave colada,
 * que é o que ele já usa.
 */
export async function lerCliente(): Promise<ClienteRegistrado | null> {
  try {
    const linhas = (await sql`select cliente, cliente_token, cliente_url, cliente_retorno
      from zernio_config where id = 1`) as {
      cliente: string | null;
      cliente_token: string | null;
      cliente_url: string | null;
      cliente_retorno: string | null;
    }[];
    const l = linhas[0];
    if (!l?.cliente) return null;
    return {
      cliente: l.cliente,
      tokenDoRegistro: l.cliente_token ?? '',
      urlDoRegistro: l.cliente_url ?? '',
      retorno: l.cliente_retorno ?? '',
    };
  } catch {
    return null;
  }
}

/** Guarda o cadastro que a Zernio acabou de aceitar para este painel. */
export async function salvarCliente(c: ClienteRegistrado): Promise<void> {
  await sql`update zernio_config
    set cliente = ${c.cliente}, cliente_token = ${c.tokenDoRegistro || null},
      cliente_url = ${c.urlDoRegistro || null}, cliente_retorno = ${c.retorno},
      atualizado_em = now()
    where id = 1`;
}

/**
 * Abre o pedido de autorização: guarda o estado e o verificador do PKCE.
 *
 * Um pedido por painel, o mais novo manda. Guardar vários não serviria a nada:
 * quem clica duas vezes vai concluir a última ida, e o código deles vale 10
 * minutos de qualquer jeito.
 */
export async function iniciarPedido(
  estado: string,
  verificador: string,
  validadeSegundos = 600,
): Promise<void> {
  await sql`update zernio_config
    set pedido_estado = ${estado}, pedido_verificador = ${verificador},
      pedido_expira_em = now() + make_interval(secs => ${validadeSegundos})
    where id = 1`;
}

/**
 * Entrega o verificador do pedido que casa com este estado, uma vez só.
 *
 * Duas coisas num comando, de propósito. A leitura vem de ANTES da limpeza,
 * dentro de um `with`: `update ... returning pedido_verificador` devolveria o
 * valor NOVO da coluna, que acabou de virar nulo -- o pedido seria apagado e a
 * troca sairia sem verificador, falhando com `invalid_grant` sem causa visível.
 *
 * E a limpeza acontece junto com a entrega, para que a volta valha uma vez só:
 * sem isso, um endereço de volta repetido (histórico, botão de voltar, aba
 * duplicada) tentaria trocar o mesmo código outra vez.
 */
export async function consumirPedido(estado: string): Promise<string | null> {
  const linhas = (await sql`with antes as (
      select pedido_verificador as verificador from zernio_config
      where id = 1 and pedido_estado = ${estado} and pedido_expira_em > now()
    ), limpo as (
      update zernio_config
      set pedido_estado = null, pedido_verificador = null, pedido_expira_em = null
      where id = 1 and exists (select 1 from antes)
      returning 1
    )
    select verificador from antes`) as { verificador: string | null }[];
  return linhas[0]?.verificador ?? null;
}

/** Devolve a reserva sem mexer no token: a renovação falhou e a próxima pode tentar. */
export async function liberarRenovacao(): Promise<void> {
  await sql`update zernio_config set renovando_ate = null where id = 1`;
}

/**
 * O segredo com que a Zernio assina as entregas.
 *
 * Diferente da chave: a chave é dela, criada no painel da Zernio; este segredo
 * é sorteado aqui, mandado para lá quando o webhook é cadastrado, e serve só
 * para conferir o HMAC de cada entrega. Não aparece em tela nenhuma, não entra
 * em registro, e não é credencial de ninguém em provedor nenhum.
 */
export async function lerSegredo(): Promise<string | null> {
  try {
    const linhas = (await sql`select segredo from zernio_config where id = 1`) as {
      segredo: string | null;
    }[];
    return linhas[0]?.segredo ?? null;
  } catch {
    // Painel que ainda não aplicou a migração não tem a coluna. Sem segredo,
    // nenhuma entrega é aceita, que é o lado certo para errar.
    return null;
  }
}

/**
 * O segredo que já existe, ou um novo sorteado agora.
 *
 * Idempotente de propósito: trocar o segredo a cada chamada invalidaria a
 * inscrição que já está na Zernio, e as entregas passariam a ser recusadas sem
 * ninguém ter mexido em nada.
 */
export async function garantirSegredo(): Promise<string> {
  const atual = await lerSegredo();
  if (atual) return atual;
  const novo = randomBytes(32).toString('hex');
  await sql`update zernio_config set segredo = ${novo}, atualizado_em = now() where id = 1`;
  return novo;
}
