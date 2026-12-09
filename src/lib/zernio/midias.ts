/**
 * As publicações da conta, para o seletor do editor de automação.
 *
 * Existe porque a tela do editor é o **mesmo arquivo** em todos os pacotes, e
 * ela não pode importar nada da Zernio: o pacote base não leva o conector, e o
 * import quebraria o build de quem comprou o MeuChat. Então a tela chama este
 * gancho sempre, e quem não tem a Zernio recebe a versão vazia, que devolve
 * `null`.
 *
 * `null` quer dizer "esta conta não é da Zernio, siga pela Meta". É diferente
 * de lista vazia, que é "é da Zernio e ela não tem publicação".
 */
import type { Media } from '../meta/media';
import { credencialDaConexao } from './conexao';
import { contaZernioDaCredencial } from './credencial';
import { listarPostsDaConta } from './leitura';

export async function midiasPelaZernio(conta: {
  accessToken: string;
}): Promise<Media[] | null> {
  const contaZernio = contaZernioDaCredencial(conta.accessToken);
  if (!contaZernio) return null;

  const chave = await credencialDaConexao();
  /*
   * Conta que fala pela Zernio e conexão ausente: isso é erro, e erro que a
   * tela mostra. Devolver lista vazia aqui diria "você não tem publicação" para
   * quem tem o perfil cheio delas, e o conserto ficaria invisível.
   *
   * O texto não nomeia a chave: quem conectou pelo botão não tem chave nenhuma
   * para guardar, e mandar ela procurar uma é mandar ela procurar o que não
   * existe. "Refazer a conexão" é verdade nos dois casos.
   */
  if (!chave) {
    throw new Error(
      'Esta conta fala pela Zernio e o painel está sem a conexão. ' +
        'Abra Configuração, na conexão pela Zernio, e refaça a conexão.',
    );
  }

  const posts = await listarPostsDaConta(contaZernio, chave);
  return posts.map((p) => ({ id: p.id, caption: p.legenda, type: p.tipo }));
}
