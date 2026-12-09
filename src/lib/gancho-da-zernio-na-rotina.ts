/**
 * A versão sem Zernio do gancho da rotina diária.
 *
 * Entra no lugar de `gancho-da-zernio-na-rotina.ts` nos pacotes que não levam a
 * conexão pela Zernio, declarada em `distribuicao.json`.
 *
 * `'sem-token'` é a MESMA palavra que a função de verdade devolve na instalação
 * que não conectou pelo botão. Então a resposta da rotina é igual nos dois
 * pacotes, e quem lê o JSON dela não precisa saber se esta instalação tem a
 * Zernio: não há caso novo a tratar, há a mesma palavra de sempre.
 */
/**
 * As MESMAS palavras de `EstadoDaManutencao` em `src/lib/zernio/conexao.ts`.
 *
 * Repetidas aqui porque este arquivo não pode importar aquele: ele existe
 * justamente nos pacotes onde aquele não está. A repetição tem guarda em
 * `tests/distribuicao.test.ts`, que reprova se as duas listas se separarem.
 *
 * O tipo precisa ser o mesmo, e não só a palavra devolvida: um tipo mais
 * estreito aqui faz o `tsc` do pacote recusar teste que vale na fonte, e o
 * sintoma aparece longe, na exportação.
 */
export type EstadoDaManutencao =
  | 'sem-token'
  | 'renovada'
  | 'ocupada'
  | 'precisa-reconectar'
  | 'falhou';

export async function manterConexaoDaZernio(): Promise<EstadoDaManutencao> {
  return 'sem-token';
}
