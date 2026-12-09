/**
 * Data e hora como quem lê espera: no fuso de São Paulo.
 *
 * A Vercel roda em UTC, e `toLocaleString('pt-BR')` sem fuso herda o do
 * servidor. A compra da @soydaniellebarbosa, das 9h33 da manhã, aparecia no
 * painel como 12h33. Três horas em cima de "quando isso aconteceu" bastam para
 * a jornada não bater com a Hotmart, com o Instagram, nem com a memória de
 * quem estava lá.
 *
 * O fuso é fixo, e não o do navegador: o painel é de uma pessoa só, que vende
 * no Brasil, e é assim que ela lê a própria agenda. Se um dia atender fuso de
 * cliente, isto vira configuração — e continua sendo aqui.
 *
 * **Toda data que aparece na tela passa por aqui.** Ter o arquivo não impediu
 * o defeito de voltar: em 07/12/2026 havia quatro telas formatando à mão sem
 * fuso — a da Zernio, o atendimento, as ações do contato e o resumo do banco.
 * `tests/datas-com-fuso.test.ts` é quem reprova a próxima.
 */
const FUSO = 'America/Sao_Paulo';

export function dataHora(valor: Date | string | number): string {
  return new Date(valor).toLocaleString('pt-BR', { timeZone: FUSO });
}

export function dataCurta(valor: Date | string | number): string {
  return new Date(valor).toLocaleDateString('pt-BR', { timeZone: FUSO });
}

/**
 * Dia, mês e hora, sem o ano: a forma que cabe numa lista de conversas.
 *
 * Mora aqui junto das outras, e não na tela que precisou dela, porque foi
 * assim que o defeito se espalhou: cada tela escrevendo o seu `toLocaleString`
 * e esquecendo o fuso.
 */
export function dataHoraCurta(valor: Date | string | number): string {
  return new Date(valor).toLocaleString('pt-BR', {
    timeZone: FUSO,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
