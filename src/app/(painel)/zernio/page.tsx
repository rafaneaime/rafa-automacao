import { dataHora } from '@/lib/painel/datas';
import { credencialDaConexao } from '@/lib/zernio/conexao';
import { ultimasEntregas, type EntregaDaZernio } from '@/lib/repo/zernio-entregas';
import { lerCaixaDeEntrada } from '@/lib/zernio/leitura';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * O que a Zernio devolve para esta conta, para comparar lado a lado.
 *
 * Tela de medição, não de trabalho: ela existe para abrir ao lado da caixa de
 * entrada do Instagram e conferir se a mesma conversa aparece dos dois lados,
 * com o mesmo texto e na mesma ordem. Por isso não entra no menu ainda — o
 * menu viaja para pacotes que não levam esta tela, e link para página que não
 * existe é 404 na mão de quem comprou.
 */

const CARD = 'rounded-lg border border-linha-forte p-4';

/**
 * Data e hora no fuso de quem lê, pela função que o painel já tinha.
 *
 * Esta tela nasceu formatando a data à mão, e a hora saiu três horas adiante:
 * a Vercel roda em UTC, e `toLocaleString('pt-BR')` sem fuso herda o fuso do
 * servidor. Uma mensagem das 22h17 de 06/12 aparecia como 01h17 de 07/12 —
 * dia errado junto com a hora errada. O painel já tinha `dataHora` exatamente
 * para isso, com o mesmo erro documentado de uma vez anterior, e esta tela não
 * chamava ela.
 *
 * O que sobra aqui é só o que a `dataHora` não trata: valor ausente e data que
 * não dá para converter. A Zernio responde data em texto e o banco devolve
 * `timestamptz` já convertido, então as duas formas chegam.
 */
function quando(valor: string | Date | null): string {
  if (!valor) return 'sem data';
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return typeof valor === 'string' ? valor : 'sem data';
  return dataHora(d);
}

/**
 * As entregas que a Zernio empurrou para cá.
 *
 * Fica separado da leitura por consulta de propósito: são as duas pontas que
 * precisam bater. A consulta diz o que existe lá; a entrega diz o que chegou
 * aqui sozinho. Uma cheia com a outra vazia é o diagnóstico mais útil desta
 * tela, e é por isso que a lista aparece mesmo sem nenhuma linha.
 */
async function entregas(): Promise<{ lista: EntregaDaZernio[]; recado: string | null }> {
  try {
    return { lista: await ultimasEntregas(25), recado: null };
  } catch (erro) {
    return {
      lista: [],
      recado:
        'Erro: não consegui ler as entregas gravadas. ' +
        (erro instanceof Error ? erro.name : 'motivo desconhecido') + '.',
    };
  }
}

export default async function ZernioPage() {
  const chave = await credencialDaConexao();

  if (!chave) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-xl font-semibold">Leitura pela Zernio</h1>
        {/*
          O texto não manda colar a chave: quem conectou pelo botão não tem
          chave nenhuma, e a própria tela de Configuração mostra qual das duas
          conexões este painel usa.
        */}
        <p className={`${CARD} text-sm`}>
          Este painel está sem a conexão pela Zernio. Abra Configuração, na
          conexão pela Zernio, e conecte.
        </p>
      </div>
    );
  }

  let conversas: Awaited<ReturnType<typeof lerCaixaDeEntrada>>['conversas'] = [];
  let posts: Awaited<ReturnType<typeof lerCaixaDeEntrada>>['posts'] = [];
  let recado: string | null = null;

  try {
    const caixa = await lerCaixaDeEntrada(chave, { limite: 25 });
    conversas = caixa.conversas;
    posts = caixa.posts;
  } catch (erro) {
    // O nome do erro, nunca o erro inteiro: a chave viaja no cabeçalho da
    // chamada que falhou, e mensagem de erro de cliente HTTP às vezes repete
    // o pedido.
    recado =
      'Erro: não consegui ler pela Zernio agora. ' +
      (erro instanceof Error ? erro.name : 'motivo desconhecido') + '.';
  }

  const recebidas = await entregas();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">Leitura pela Zernio</h1>
      <p className="text-sm text-tinta-fraca">
        O que o conector da Zernio devolve. Abra a caixa de entrada do
        Instagram ao lado e compare: a mesma conversa tem de aparecer nos dois,
        com o mesmo texto. A lista é do espaço inteiro na Zernio, e não da
        conta ligada a este painel, então cada linha diz de qual conta ela é.
      </p>

      {recado && <p className={`${CARD} text-sm`}>{recado}</p>}

      <section className={CARD}>
        <h2 className="mb-3 font-medium">
          Conversas ({conversas.length})
        </h2>
        {conversas.length === 0 ? (
          <p className="text-sm text-tinta-media">
            Nenhuma conversa devolvida. Isso tanto pode ser conta sem DM quanto
            conta sem permissão de mensagens: confira na Zernio qual área a
            conta concedeu.
          </p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {conversas.map((c) => (
              <li key={c.id} className="rounded bg-papel p-2">
                <strong>{c.pessoa || 'sem nome'}</strong>
                <span className="text-tinta-fraca">
                  {' '}· na conta {c.conta || 'não informada'} ·{' '}
                  {c.plataforma || 'plataforma não informada'} ·{' '}
                  {quando(c.atualizadaEm)}
                </span>
                {c.ultimaMensagem && (
                  <div className="text-tinta-media">{c.ultimaMensagem}</div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={CARD}>
        <h2 className="mb-3 font-medium">
          Entregas recebidas pela Zernio ({recebidas.lista.length})
        </h2>
        {recebidas.recado && <p className="mb-3 text-sm">{recebidas.recado}</p>}
        {recebidas.lista.length === 0 ? (
          <p className="text-sm text-tinta-media">
            Nenhuma entrega gravada. Com a lista de conversas acima cheia e esta
            vazia, a leitura funciona e o aviso na hora não: confira em
            Configuração se este painel está cadastrado na Zernio.
          </p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {recebidas.lista.map((e) => (
              <li key={e.id} className="rounded bg-papel p-2">
                <strong>{e.evento ?? 'evento não informado'}</strong>
                <span className="text-tinta-fraca">
                  {' '}· {e.assinaturaOk ? 'assinatura conferida' : 'assinatura recusada'} ·{' '}
                  {quando(e.recebidoEm)}
                </span>
                {e.motivo && <div className="text-tinta-media">{e.motivo}</div>}
                {/*
                  Duas linhas diferentes de propósito: a de cima é a chegada, e
                  esta é o que o motor fez depois. Vazia quer dizer que não
                  passou pelo motor — e aí a linha de cima diz por quê.
                */}
                {e.resultado && <div className="text-tinta-media">{e.resultado}</div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={CARD}>
        <h2 className="mb-3 font-medium">Posts com comentário ({posts.length})</h2>
        {posts.length === 0 ? (
          <p className="text-sm text-tinta-media">Nenhum post comentado devolvido.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {posts.map((p) => (
              <li key={p.postId} className="rounded bg-papel p-2">
                <code className="font-mono text-xs">{p.postId}</code>
                <span className="text-tinta-fraca">
                  {' '}· {p.quantosComentarios} comentário(s) ·{' '}
                  {quando(p.quando)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
