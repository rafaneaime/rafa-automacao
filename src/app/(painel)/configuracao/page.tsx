import { headers } from 'next/headers';
import { falaPelaMeta } from '@/lib/meta/dialeto';
import { WEBHOOK_FIELDS } from '@/lib/meta/subscribe';
import {
  credencialPresente,
  estadoDaIntegracao,
  fraseDeTudoConfigurado,
  integracoesDoPainel,
  type EstadoDaIntegracao,
  type IdDaIntegracao,
} from '@/lib/painel/saude';
import { TEM_ATENDIMENTO } from '@/lib/painel/navegacao';
import { Cartao, Chip, Secao, Vazio } from '@/lib/painel/ui';
import { SecaoDaZernio } from '@/lib/gancho-da-zernio';
import type { Account } from '@/lib/repo/types';
import { ConectarBotao } from './conectar-botao';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CARD = 'rounded-lg border border-linha-forte p-4';
const VALOR = 'mt-1 block break-all rounded bg-papel p-2 font-mono text-xs';

const ROTULOS_DOS_ESTADOS: Record<EstadoDaIntegracao, string> = {
  configurado: 'Configurado',
  faltando: 'Faltando',
  opcional: 'Opcional',
};

const CORES_DOS_ESTADOS: Record<EstadoDaIntegracao, string> = {
  configurado: 'bg-subindo-tenue text-subindo-forte',
  faltando: 'bg-caindo-tenue text-caindo-forte',
  opcional: 'bg-frio-tenue text-tinta-media',
};

type LinhasDoResumo = {
  contatos: string;
  automacoes: string;
  disparos: string;
  periodo: string;
};

export default async function ConfiguracaoPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parametros = (await searchParams) ?? {};
  const resultadoDaZernio = String(parametros.zernio ?? '');
  const bancoInformado = credencialPresente(process.env.DATABASE_URL);
  let bancoOperacional = bancoInformado;
  let account: Account | null = null;
  let contas: Account[] = [];
  let linhasResumo: LinhasDoResumo | null = null;

  if (bancoInformado) {
    try {
      // O import também fica dentro da guarda: `db.ts` cria o cliente Neon no
      // carregamento. URL ausente ou inválida não pode derrubar justamente a
      // tela que existe para contar que a instalação está incompleta.
      const [{ listarContas }, { resumirBanco, resumoEmLinhas }] =
        await Promise.all([
          import('@/lib/repo/accounts'),
          import('@/lib/repo/contacts'),
        ]);
      /*
       * Todas, e não só a primeira: a cobrança da assinatura da Meta mais
       * abaixo depende do dialeto das contas, e a mesma instalação pode ter
       * uma conta antiga da Meta e uma nova da Zernio. A ordem é a mesma de
       * `getFirstAccount`, então a conta mostrada é a de antes.
       */
      contas = await listarContas();
      account = contas[0] ?? null;
      const resumo = account ? await resumirBanco(account.id) : null;
      linhasResumo = resumo ? resumoEmLinhas(resumo) : null;
    } catch {
      bancoOperacional = false;
      account = null;
      contas = [];
      linhasResumo = null;
    }
  }

  const presentes: Record<IdDaIntegracao, boolean> = {
    instagram: account !== null,
    banco: bancoOperacional,
    senha_painel: credencialPresente(process.env.PANEL_PASSWORD),
    assinatura_meta: credencialPresente(process.env.IG_APP_SECRET),
    endereco_app: credencialPresente(process.env.APP_URL),
    hotmart: credencialPresente(process.env.HOTMART_HOTTOK),
    segredo_cron: credencialPresente(process.env.CRON_SECRET),
    // Lido aqui, e nao de `inboxEnabled`: aquele modulo so viaja no Radar, e
    // esta tela viaja nos quatro produtos. O `trim` e a mesma armadilha do
    // menu — valor colado a mao na hospedagem sai com espaco, e um espaco
    // sobrando faz a tela dizer que esta ligado enquanto nada e guardado.
    atendimento: process.env.RADAR_INBOX_ENABLED?.trim() === 'true',
  };
  /*
   * Cobra quando alguma conta fala com a Meta, e também quando a chave já está
   * posta: instalação que configurou está no caminho antigo, e some a linha
   * dela seria esconder o que ela precisa conferir. Instalação nova, sem conta
   * e sem chave, ainda não escolheu caminho — e o caminho que oferecemos agora
   * é a Zernio, então ela não começa cobrando chave de aplicativo na Meta.
   */
  const cobraAssinaturaDaMeta =
    contas.some((conta) => falaPelaMeta(conta.dialeto)) ||
    credencialPresente(process.env.IG_APP_SECRET);
  const estados = integracoesDoPainel(
    TEM_ATENDIMENTO,
    cobraAssinaturaDaMeta,
  ).map((integracao) => ({
    integracao,
    estado: estadoDaIntegracao(integracao, presentes[integracao.id]),
  }));
  const tudoConfigurado = estados.every(
    ({ estado }) => estado === 'configurado',
  );
  const host = (await headers()).get('host') ?? 'localhost:3000';
  const protocolo = host.startsWith('localhost') ? 'http' : 'https';
  const callbackUrl = `${protocolo}://${host}/api/webhook`;

  /*
   * Lida como toda credencial desta tela, e não por `env.verifyToken()`: o
   * `required()` estoura quando falta, e quem conecta pela Zernio não tem esta
   * variável — ela serve só ao webhook do portal da Meta. A tela que guarda o
   * botão de conectar não pode cair por faltar o valor do outro caminho.
   */
  const verifyToken = (process.env.VERIFY_TOKEN ?? '').trim();

  const diasRestantes = account?.tokenExpiresAt
    ? Math.round(
        (new Date(account.tokenExpiresAt).getTime() - Date.now()) / 86_400_000,
      )
    : null;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">Configuração</h1>

      <section className={CARD}>
        <h2 className="mb-3 font-medium">Conta</h2>
        {account ? (
          <div className="text-sm">
            <p>
              Conectada como{' '}
              <strong>{account.username ? `@${account.username}` : account.igUserId}</strong>
            </p>
            <label className="mt-3 block text-tinta-fraca">
              Identificador desta conta no Instagram
              <code className={VALOR}>{account.igUserId}</code>
            </label>
            <p className="mt-3 text-tinta-fraca">
              Token válido por mais {diasRestantes ?? '?'} dias. A renovação é
              automática, todo dia, quando faltarem menos de 10.
            </p>
          </div>
        ) : (
          <p className="text-sm text-tinta-media">
            Nenhuma conta conectada. Cole o token gerado no portal do Meta no
            campo abaixo e clique em conectar — o token curto será trocado por
            um de 60 dias.
          </p>
        )}
        <ConectarBotao />
      </section>

      {linhasResumo && (
        <section className={CARD}>
          <h2 className="mb-1 font-medium">Seus dados</h2>
          <p className="mb-4 text-sm text-tinta-fraca">
            Uma conferência rápida do banco desta conta.
          </p>

          <div className="grid gap-3 sm:grid-cols-3">
            <p className="rounded bg-papel p-3 text-sm font-medium">
              {linhasResumo.contatos}
            </p>
            <p className="rounded bg-papel p-3 text-sm font-medium">
              {linhasResumo.automacoes}
            </p>
            <p className="rounded bg-papel p-3 text-sm font-medium">
              {linhasResumo.disparos}
            </p>
          </div>

          <p className="mt-4 text-sm text-tinta-media">{linhasResumo.periodo}</p>
          <p className="mt-2 text-sm text-tinta-fraca">
            Estes números vêm do banco. Se você atualizou o sistema e eles continuam
            aqui, nenhum dado foi perdido.
          </p>
        </section>
      )}

      {verifyToken && (
        <section className={CARD}>
          <h2 className="mb-1 font-medium">Webhook no portal do Meta</h2>
          <p className="mb-3 text-sm text-tinta-fraca">
            Em developers.facebook.com, produto Webhooks, objeto Instagram. Cole
            os dois valores abaixo e assine os campos listados.
          </p>

          <label className="block text-sm text-tinta-fraca">
            Callback URL
            <code className={VALOR}>{callbackUrl}</code>
          </label>

          <label className="mt-3 block text-sm text-tinta-fraca">
            Verify Token
            <code className={VALOR}>{verifyToken}</code>
          </label>

          <label className="mt-3 block text-sm text-tinta-fraca">
            Campos assinados
            <code className={VALOR}>{WEBHOOK_FIELDS}</code>
          </label>

          {protocolo === 'http' && (
            <p className="mt-3 text-sm text-interessado-forte">
              Você está em localhost. O Meta exige HTTPS público — faça o deploy
              na Vercel e volte aqui para copiar a URL de produção.
            </p>
          )}
        </section>
      )}

      {bancoOperacional && <SecaoDaZernio resultado={resultadoDaZernio} />}

      <Secao
        titulo="Saúde da instalação"
        descricao="O que está ligado nesta cópia e o que deixa de funcionar quando falta."
      >
        {tudoConfigurado ? (
          <Vazio compacto>{fraseDeTudoConfigurado(TEM_ATENDIMENTO)}</Vazio>
        ) : (
          <div className="grid gap-3">
            {estados.map(({ integracao, estado }) => (
              <Cartao key={integracao.id} destaque={estado === 'faltando'} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">{integracao.nome}</h3>
                  <Chip cor={CORES_DOS_ESTADOS[estado]}>
                    {ROTULOS_DOS_ESTADOS[estado]}
                  </Chip>
                </div>
                {estado !== 'configurado' && (
                  <p className="mt-2 text-sm">{integracao.seFaltar}</p>
                )}
              </Cartao>
            ))}
          </div>
        )}
      </Secao>
    </div>
  );
}
