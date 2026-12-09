/**
 * As contas conectadas no espaço da Zernio, e a amarração com o Instagram.
 *
 * A entrega do webhook diz de qual conta **na Zernio** o evento é
 * (`6b1215...`) e o `@` dela. O motor do painel trabalha por id da conta no
 * Instagram (`17841...`), e esse id a entrega não traz. Então a amarração tem
 * de estar gravada antes do primeiro evento, e é daqui que ela sai.
 *
 * Medido em 07/12/2026 contra a conta de verdade, e os dois achados mandam no
 * código abaixo:
 *
 * - **`platformUserId` não serve.** Veio `30237328889188040` para a conta cujo
 *   id profissional é `17841400271562799`: é o id com escopo do aplicativo
 *   deles, que muda de aplicativo para aplicativo. O que atravessa é
 *   `metadata.instagramScopedId`.
 * - **aqui o id da conta vem em `_id`**, e na entrega do webhook vem em
 *   `accountId`. Mesmo valor, dois nomes, e os dois são lidos.
 */
import { zernioGet, type Buscar } from './cliente';

export type ContaDaZernio = {
  /** O id da conta no espaço da Zernio. É por ele que a entrega se identifica. */
  contaZernio: string;
  plataforma: string;
  /** O `@`, como a Zernio reporta. Vazio quando ela não diz. */
  usuario: string;
  /**
   * O id da conta profissional do Instagram, o mesmo que o painel usa.
   *
   * `null` é "não deu para amarrar", e nunca um palpite: a tela mostra a conta
   * sem amarração e quem está na frente dela decide. Amarrar errado é a
   * automação de uma conta respondendo na conversa de outra.
   */
  igUserId: string | null;
  /** Três estados: faltar o campo não é `false`. */
  ativa: boolean | null;
  precisaReconectar: boolean | null;
  tokenVenceEm: string | null;
};

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor : '';
}

function objeto(valor: unknown): Record<string, unknown> {
  return valor !== null && typeof valor === 'object' ? (valor as Record<string, unknown>) : {};
}

function talvezSim(valor: unknown): boolean | null {
  return typeof valor === 'boolean' ? valor : null;
}

/**
 * A lista que veio, seja qual for o nome do envelope.
 *
 * Mesma razão de `leitura.ts`: a Zernio responde ora com o nome do recurso,
 * ora com `data`, conforme o endereço, e supor um fez uma resposta cheia ser
 * lida como vazia na primeira passada.
 */
function naLista(bruto: unknown, nome: string): unknown[] {
  if (Array.isArray(bruto)) return bruto;
  const envelope = objeto(bruto);
  for (const chave of [nome, 'data', 'items', 'results']) {
    if (Array.isArray(envelope[chave])) return envelope[chave] as unknown[];
  }
  return [];
}

/**
 * O id da conta profissional, nas duas fontes que a Zernio devolve.
 *
 * `metadata.instagramScopedId` é a documentada; a de dentro de `profileData`
 * carrega o mesmo valor e fica como segunda chance, não como outro dado. Fora
 * dessas duas, nada: nenhum outro campo da resposta é esse id.
 */
function idDaContaProfissional(conta: Record<string, unknown>): string | null {
  const meta = objeto(conta.metadata);
  const direto = texto(meta.instagramScopedId);
  if (direto) return direto;
  const extra = objeto(objeto(meta.profileData).extraData);
  return texto(extra.instagramScopedId) || null;
}

/** Uma conta da resposta deles, ou `null` se não há nem id para identificá-la. */
export function contaDaZernio(bruto: unknown): ContaDaZernio | null {
  if (bruto === null || typeof bruto !== 'object') return null;
  const conta = bruto as Record<string, unknown>;

  // `_id` neste endereço, `accountId` na entrega. O terceiro, `id`, é o que
  // eles mandam por compatibilidade em parte das respostas.
  const contaZernio = texto(conta._id) || texto(conta.accountId) || texto(conta.id);
  if (!contaZernio) return null;

  return {
    contaZernio,
    plataforma: texto(conta.platform),
    usuario: texto(conta.username),
    igUserId: idDaContaProfissional(conta),
    ativa: talvezSim(conta.isActive),
    precisaReconectar: talvezSim(conta.needsReconnection),
    tokenVenceEm: texto(conta.tokenExpiresAt) || null,
  };
}

/**
 * Todas as contas do espaço, de todas as plataformas.
 *
 * As de fora do Instagram vêm na lista, marcadas e sem amarração, em vez de
 * serem escondidas: o espaço pode ter WhatsApp e Facebook conectados, e uma
 * tela que mostra uma conta para quem vê três no painel da Zernio é uma tela
 * que ninguém acredita.
 */
export async function listarContasDaZernio(chave: string, buscar?: Buscar): Promise<ContaDaZernio[]> {
  const bruto = await zernioGet('/accounts', chave, {}, buscar);
  return naLista(bruto, 'accounts').flatMap((item) => {
    const conta = contaDaZernio(item);
    return conta ? [conta] : [];
  });
}
