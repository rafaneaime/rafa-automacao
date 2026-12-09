/**
 * A credencial da conexão desta instalação, agora.
 *
 * Uma porta só para quem vai falar com a Zernio, e ela resolve sozinha qual das
 * duas conexões existe:
 *
 * - **chave colada**, que é o que está no ar hoje e não vence;
 * - **token do botão**, que vence em 1 hora e se renova com o de renovação.
 *
 * Quem chama não escolhe e não precisa saber: pede a credencial e recebe uma
 * que vale. É por aqui que a instalação antiga continua funcionando sem migrar
 * nada, e a nova nasce pelo botão.
 *
 * Diferente da `credencial.ts`, que é a MARCA que viaja no lugar do token da
 * Meta dentro do motor. Esta é o segredo de verdade, e só sai para quem está
 * prestes a falar com eles.
 */
import {
  guardarTokenRenovado,
  lerChave,
  lerCliente,
  lerToken,
  liberarRenovacao,
  reivindicarRenovacao,
  type TokenGuardado,
} from '../repo/zernio-config';
import { ErroDeAutorizacao, renovarToken, type TokenDaZernio } from './oauth';

/**
 * Quanto antes do vencimento a renovação começa.
 *
 * Dez minutos, e o número tem função: quem perde a reserva da renovação segue
 * com o token que tem na mão, e esses dez minutos são a garantia de que ele
 * ainda vale. Margem curta transformaria disputa de reserva em chamada com
 * token vencido.
 */
export const MARGEM_DE_RENOVACAO_MS = 10 * 60 * 1000;

export type Ferramentas = {
  agora: () => number;
  lerChave: () => Promise<string | null>;
  lerToken: () => Promise<TokenGuardado | null>;
  reivindicarRenovacao: (validadeSegundos?: number) => Promise<string | null>;
  guardarTokenRenovado: (anterior: string, novo: TokenDaZernio) => Promise<boolean>;
  liberarRenovacao: () => Promise<void>;
  renovar: (renovacao: string) => Promise<TokenDaZernio>;
};

const PADRAO: Ferramentas = {
  agora: () => Date.now(),
  lerChave,
  lerToken,
  reivindicarRenovacao,
  guardarTokenRenovado,
  liberarRenovacao,
  /*
   * O identificador do aplicativo vem do banco dela, e não de variável de
   * ambiente: não existe um aplicativo nosso compartilhado entre painéis. Cada
   * instalação cadastra o dela no primeiro clique no botão, e o identificador
   * mora ao lado do token que ele emitiu. Variável de ambiente aqui estaria
   * vazia em toda instalação que ninguém configurou, e a renovação morreria
   * dias depois do botão, longe da causa.
   */
  renovar: async (renovacao) => {
    const cadastro = await lerCliente();
    return renovarToken(renovacao, cadastro?.cliente ?? '');
  },
};

/** A fiação de produção, exportada para que ela mesma tenha teste. */
export const FERRAMENTAS_DA_CONEXAO = PADRAO;

export async function credencialDaConexao(f: Ferramentas = PADRAO): Promise<string | null> {
  const token = await f.lerToken();
  if (!token) return f.lerChave();

  // Sem hora de vencer, trata como vencido: renovar à toa custa uma chamada,
  // e seguir com um token morto custa a resposta que ela esperava.
  const folga = token.expiraEm ? token.expiraEm.getTime() - f.agora() : 0;
  if (folga > MARGEM_DE_RENOVACAO_MS) return token.acesso;

  const renovacao = await f.reivindicarRenovacao();
  if (!renovacao) {
    /*
     * Outra chamada está renovando. Com folga, o token da mão ainda vale e é o
     * que vai -- é para isso que a margem existe. Sem folga, ele é 401 na
     * certa, e quem ganhou a reserva grava o novo na mesma linha: ler de novo é
     * o caminho mais curto até o token que presta.
     */
    if (folga > 0) return token.acesso;
    const agora = await f.lerToken();
    return agora?.acesso ?? null;
  }

  let novo: TokenDaZernio;
  try {
    novo = await f.renovar(renovacao);
  } catch (erro) {
    // A reserva precisa voltar, senão uma falha de rede deixa a renovação
    // parada até a reserva vencer, e as chamadas desse intervalo saem com o
    // token velho sem ninguém ter pedido isso.
    await f.liberarRenovacao();
    throw erro;
  }

  await f.guardarTokenRenovado(renovacao, novo);
  return novo.acesso;
}

/** O que a manutenção diária fez com a conexão. Vira palavra na resposta da rotina. */
export type EstadoDaManutencao =
  | 'sem-token'
  | 'renovada'
  | 'ocupada'
  | 'precisa-reconectar'
  | 'falhou';

/**
 * Mantém a conexão pelo botão viva, uma vez por dia.
 *
 * Renova mesmo com o token ainda bom, e isso é o ponto: o de renovação vale 30
 * dias, então o que mantém a conexão de pé num painel parado é passar por aqui
 * todo dia. Esperar a margem de dez minutos aqui seria renovar só quando já há
 * movimento, e painel parado é exatamente o caso que esta função protege.
 *
 * **Nunca estoura.** Ela é chamada pela mesma rotina que renova o token da
 * Meta, e derrubar a renovação da Meta por causa da Zernio trocaria um defeito
 * por dois. O que acontece volta como palavra, para a resposta da rotina dizer.
 */
export async function manterConexaoDaZernio(
  f: Ferramentas = PADRAO,
): Promise<EstadoDaManutencao> {
  const token = await f.lerToken();
  if (!token) return 'sem-token';

  const renovacao = await f.reivindicarRenovacao();
  if (!renovacao) return 'ocupada';

  try {
    const novo = await f.renovar(renovacao);
    await f.guardarTokenRenovado(renovacao, novo);
    return 'renovada';
  } catch (erro) {
    await f.liberarRenovacao();
    const precisa = erro instanceof ErroDeAutorizacao && erro.precisaReconectar;
    /*
     * O registro diz o motivo, nunca o token. Reconectar é trabalho da dona do
     * painel, e é por isso que os dois casos são palavras diferentes: um pede
     * ela, o outro pede só esperar a próxima passada.
     */
    console.warn(
      '[zernio] a renovação da conexão falhou:',
      erro instanceof ErroDeAutorizacao ? erro.motivo : 'motivo desconhecido',
    );
    return precisa ? 'precisa-reconectar' : 'falhou';
  }
}
