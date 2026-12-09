import { NextResponse } from 'next/server';
import { isLoggedIn } from '@/lib/auth';
import { iniciarPedido, lerCliente, salvarCliente } from '@/lib/repo/zernio-config';
import {
  enderecoDeAutorizacao,
  ErroDeAutorizacao,
  registrarCliente,
  sortearEstado,
  sortearPkce,
} from '@/lib/zernio/oauth';
import { enderecoDeVolta } from '@/lib/zernio/volta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A ida: o clique em "Conectar pela Zernio".
 *
 * Três coisas acontecem aqui, nesta ordem, e nenhuma pede nada do Rafa:
 *
 * 1. se este painel ainda não é um aplicativo na Zernio, ele se cadastra. O
 *    cadastro deles é aberto (RFC 7591, "no API key and no approval step") e
 *    pode ser um por instalação, então o `client_id` é dela, com o endereço de
 *    volta dela, e mora no banco dela;
 * 2. sorteia o estado e o par do PKCE, e guarda os dois no banco. O
 *    verificador fica lá e nunca entra em endereço: ele é o que prova, na
 *    volta, que quem volta é quem foi;
 * 3. manda ela para a tela de permissão deles, onde ela entra, escolhe o
 *    espaço de trabalho e aprova.
 *
 * O endereço de volta vem do pedido, e não de variável de ambiente, pela mesma
 * razão do cadastro do aviso: endereço fixo mandaria a autorização de toda
 * compradora para o painel de outra pessoa.
 */
export async function GET(request: Request) {
  const destino = new URL('/configuracao', request.url);
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL('/login', request.url), 303);

  const retorno = enderecoDeVolta(request);

  try {
    /*
     * Cadastro novo quando o endereço mudou, e não só quando falta cadastro:
     * eles não têm como ATUALIZAR um cliente ("There is no endpoint to update
     * a client: register a new one"). Painel que ganhou domínio próprio
     * depois da instalação cai exatamente aqui, e sem esta comparação ele
     * mandaria ela para uma autorização recusada por endereço diferente.
     */
    const guardado = await lerCliente();
    let cadastro = guardado;
    if (!cadastro || cadastro.retorno !== retorno) {
      cadastro = await registrarCliente(retorno);
      await salvarCliente(cadastro);
    }

    const estado = sortearEstado();
    const { verificador, desafio } = sortearPkce();
    await iniciarPedido(estado, verificador);

    return NextResponse.redirect(
      enderecoDeAutorizacao({ cliente: cadastro.cliente, retorno, estado, desafio }),
      303,
    );
  } catch (erro) {
    /*
     * Só o nome e o motivo vão para o registro. O token do cadastro (RFC 7592)
     * é parâmetro da gravação que pode ter falhado, e driver de banco repete
     * os parâmetros na mensagem: registrar o erro cru copiaria credencial dela
     * para o log da hospedagem, que é lido por mais gente do que o banco.
     */
    console.error(
      'Não consegui começar a conexão pela Zernio.',
      erro instanceof ErroDeAutorizacao ? erro.motivo : 'motivo desconhecido',
    );
    destino.searchParams.set('zernio', 'conectar-erro');
    return NextResponse.redirect(destino, 303);
  }
}
