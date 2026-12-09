/**
 * A versão sem Zernio do gancho da tela de configuração.
 *
 * Entra no lugar de `gancho-da-zernio.tsx` nos pacotes que não levam a
 * conexão pela Zernio, declarada em `distribuicao.json`. Não desenha nada, e é
 * isso que permite a tela de configuração ser o mesmo arquivo nos dois lados.
 */
import type { Media } from '@/lib/meta/media';

export async function SecaoDaZernio(_: { resultado?: string }) {
  return null;
}

/**
 * `null` é "esta conta não é da Zernio, siga pela Meta".
 *
 * No pacote sem conector nenhuma conta é da Zernio, então é sempre `null` — e
 * a tela do editor segue pelo caminho da Meta, como sempre fez.
 */
export async function midiasPelaZernio(_: { accessToken: string }): Promise<Media[] | null> {
  return null;
}
