import { NextResponse } from 'next/server';
import { isLoggedIn } from '@/lib/auth';
import { consumirPedido, lerCliente, salvarToken } from '@/lib/repo/zernio-config';
import { ErroDeAutorizacao, trocarCodigo } from '@/lib/zernio/oauth';
import { enderecoDeVolta } from '@/lib/zernio/volta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A volta: a Zernio devolve o navegador dela para cá.
 *
 * Vem `code`, `state` e `iss` na URL -- ou `error`, se ela recusou. O código
 * vale 10 minutos, é de uso único, e só vira token aqui dentro: ele não entra
 * em redirecionamento, em tela nem em registro.
 *
 * **O `state` é a trava, e ela vale a conta dela.** Sem conferir que a volta é
 * da ida que este painel começou, um endereço montado por outra pessoa faria o
 * painel trocar um código que não é desta ida e passar a falar pela conta de
 * quem montou o endereço. A conferência é o `consumirPedido`, que entrega o
 * verificador do PKCE uma vez só e para um estado só.
 */
export async function GET(request: Request) {
  const destino = new URL('/configuracao', request.url);
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL('/login', request.url), 303);

  const volta = (palavra: string) => {
    destino.searchParams.set('zernio', palavra);
    return NextResponse.redirect(destino, 303);
  };

  const parametros = new URL(request.url).searchParams;
  const recusa = parametros.get('error');
  if (recusa) {
    /*
     * Recusa dela é resposta, não defeito: a tela diz isso com outras
     * palavras de propósito, para ela não ficar procurando o que consertar.
     */
    return volta(recusa === 'access_denied' ? 'autorizacao-negada' : 'autorizacao-erro');
  }

  const codigo = parametros.get('code');
  const estado = parametros.get('state');
  if (!codigo || !estado) return volta('autorizacao-estranha');

  try {
    const verificador = await consumirPedido(estado);
    // Estado que não casa, ou pedido vencido: nada a trocar. É o mesmo recado
    // nos dois casos porque o conserto é o mesmo -- clicar no botão de novo.
    if (!verificador) return volta('autorizacao-vencida');

    const cadastro = await lerCliente();
    if (!cadastro) return volta('conectar-erro');

    const token = await trocarCodigo({
      codigo,
      verificador,
      cliente: cadastro.cliente,
      retorno: enderecoDeVolta(request),
    });

    /*
     * O espaço de trabalho fica vazio aqui: a troca devolve token e escopo, e
     * não o nome do espaço. Ele aparece na tela quando ela amarra as contas,
     * que é o passo seguinte -- inventar um nome agora seria escrever na tela
     * dela uma coisa que ninguém mediu.
     */
    await salvarToken(token, '');
    return volta('conectado');
  } catch (erro) {
    const motivo = erro instanceof ErroDeAutorizacao ? erro.motivo : 'motivo desconhecido';
    // Só o motivo. O código e os tokens são parâmetros das chamadas que podem
    // ter falhado, e registro é lido por mais gente do que o banco dela.
    console.error('Não consegui concluir a conexão pela Zernio.', motivo);
    const precisa = erro instanceof ErroDeAutorizacao && erro.precisaReconectar;
    return volta(precisa ? 'autorizacao-vencida' : 'conectar-erro');
  }
}
