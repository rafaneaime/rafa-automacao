/**
 * Itens do menu do painel — versão do PRODUTO BASE.
 *
 * Exportada como `navegacao.ts` na base. Só as telas que existem lá: sem
 * Audiência e sem Leads, que são da Plataforma.
 */
import type { ReactNode } from 'react';
import { IconeChave, IconeClique, IconeGlobo, IconeMegafone, IconePessoas } from './icones';

export type LinkDoPainel = {
  href: string;
  label: string;
  icone: ReactNode;
  caminhos?: readonly string[];
};

export const LINKS_DO_PAINEL: readonly LinkDoPainel[] = [
  { href: '/', label: 'Automações', icone: <IconeMegafone /> },
  { href: '/contatos', label: 'Contatos', icone: <IconePessoas /> },
  { href: '/logs', label: 'Logs', icone: <IconeGlobo /> },
  // A tela que liga o painel ao Claude da pessoa: ela cria a chave aqui e
  // conversa com as próprias automações de lá. Sem item no menu, a tela existe
  // e ninguém acha.
  { href: '/chaves', label: 'Chaves', icone: <IconeClique /> },
  { href: '/configuracao', label: 'Configuração', icone: <IconeChave /> },
];

export type ConviteDeUpgrade = { href: string; label: string };
export const NOME_DO_PAINEL = 'MeuChat';

/** O MEUCHAT nao tem a tela de Atendimento: ver `ATENDIMENTO` em `saude.ts`. */
export const TEM_ATENDIMENTO = false;

/**
 * O caminho da versão simples para a Plataforma.
 *
 * Só existe aqui. A Plataforma já é o destino, e o disparador é o produto
 * gratuito do Fluxo, que sai sem oferta por decisão.
 *
 * Os `utm_` dizem, na página de vendas, que a visita veio de dentro do painel
 * de quem já instalou — o público mais quente que existe para essa oferta.
 *
 * O endereço é `/radar`, conferido no ar. Até 11/12/2026 ele era
 * `/radar-de-compradores`, que nunca existiu no site: quem clicava em Upgrade
 * dentro do painel caía num 404. O endereço de uma página de vendas não é
 * provado por teste nenhum daqui, porque quem publica a página é outro
 * repositório — então mudar este valor pede abrir o endereço antes.
 */
export const CONVITE_DE_UPGRADE: ConviteDeUpgrade | null = {
  href: 'https://adeusmensalidade.com.br/radar?utm_source=meuchat&utm_medium=painel&utm_campaign=upgrade',
  label: 'Upgrade',
};

/**
 * Para onde a faixa de "atualização disponível" manda a pessoa.
 *
 * O MEUCHAT atualiza pelo Sync fork, que e outro caminho do da Plataforma.
 */
export const COMO_ATUALIZAR = 'https://adeus-guia.vercel.app/atualizar-meuchat';

/**
 * Onde a instalação pergunta qual é a versão mais nova.
 *
 * O repositorio publico da base e de onde a propria instalacao foi copiada.
 */
export const ONDE_CONFERIR_VERSAO =
  'https://raw.githubusercontent.com/rafaneaime/rafa-automacao/main/versao.json';
