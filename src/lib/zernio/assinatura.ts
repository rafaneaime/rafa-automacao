/**
 * A assinatura das entregas da Zernio.
 *
 * Eles mandam `X-Zernio-Signature` quando a inscrição tem segredo, e dizem no
 * mapa da API que é HMAC-SHA256 sobre o corpo. **O que eles não dizem é a
 * codificação**: nem se vem em hexadecimal ou base64, nem se vem com prefixo.
 * Então esta conferência aceita as quatro formas do MESMO HMAC sobre os mesmos
 * bytes: hexadecimal cru, `sha256=` com hexadecimal, base64 cru e `v1,` com
 * base64.
 *
 * Aceitar quatro codificações não afrouxa nada. Qualquer uma delas continua
 * exigindo o segredo para ser produzida; o que varia é só o alfabeto em que o
 * mesmo número é escrito. O que de fato protege é o HMAC ser calculado sobre
 * os bytes CRUS, antes de qualquer parse, e a comparação ser de tempo
 * constante.
 *
 * Se a Zernio assinar outra coisa que não o corpo (por exemplo id e hora mais
 * o corpo, como o padrão Standard Webhooks que eles usam em OUTRO endereço, o
 * de conversões de anúncio), esta conferência reprova tudo. Reprovar tudo é
 * barulhento e visível na tela de Logs; aceitar o que não confere seria o
 * contrário. Por isso a recusa registra a FORMA do que chegou, que é o que
 * diz qual é a codificação de verdade sem guardar segredo nenhum.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** O HMAC do corpo, em hexadecimal, sem prefixo. */
export function assinarCorpo(corpo: string, segredo: string): string {
  return createHmac('sha256', segredo).update(corpo, 'utf8').digest('hex');
}

function iguaisEmTempoConstante(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  // timingSafeEqual estoura se os tamanhos diferem, e o tamanho não é segredo.
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * As formas em que o mesmo HMAC pode ter vindo escrito.
 *
 * A lista é fechada de propósito: nada aqui aceita assinatura vazia, e o
 * prefixo é comparado junto, não removido na entrada.
 */
function formasEsperadas(corpo: string, segredo: string): string[] {
  const mac = createHmac('sha256', segredo).update(corpo, 'utf8').digest();
  const hex = mac.toString('hex');
  const base64 = mac.toString('base64');
  return [hex, `sha256=${hex}`, base64, `v1,${base64}`];
}

export function conferirAssinatura(
  corpo: string,
  cabecalho: string | null,
  segredo: string,
): boolean {
  if (!cabecalho || !segredo) return false;
  const recebida = cabecalho.trim();
  if (recebida === '') return false;

  let confere = false;
  for (const esperada of formasEsperadas(corpo, segredo)) {
    // Sem atalho: as quatro são comparadas sempre, para o tempo da resposta
    // não contar qual codificação chegou.
    if (iguaisEmTempoConstante(recebida, esperada)) confere = true;
  }
  return confere;
}

/**
 * Como descrever no registro uma assinatura que não conferiu.
 *
 * Nunca o valor e nunca o segredo: só o tamanho e o alfabeto, que é o
 * suficiente para saber se chegou hexadecimal de 64, base64 de 44, ou um
 * formato que ninguém previu. É este recado que resolve a dúvida da
 * codificação na primeira entrega de verdade.
 */
export function formaDaAssinatura(cabecalho: string | null): string {
  if (cabecalho === null) return 'sem cabeçalho de assinatura';
  const valor = cabecalho.trim();
  if (valor === '') return 'cabeçalho de assinatura vazio';

  const prefixo = /^[A-Za-z0-9_-]+[=,]/.exec(valor)?.[0] ?? '';
  const corpo = valor.slice(prefixo.length);

  let alfabeto = 'desconhecido';
  if (/^[0-9a-f]+$/.test(corpo)) alfabeto = 'hexadecimal';
  else if (/^[0-9A-Fa-f]+$/.test(corpo)) alfabeto = 'hexadecimal maiúsculo';
  else if (/^[A-Za-z0-9+/]+={0,2}$/.test(corpo)) alfabeto = 'base64';
  else if (/^[A-Za-z0-9_-]+={0,2}$/.test(corpo)) alfabeto = 'base64url';

  const comPrefixo = prefixo === '' ? 'sem prefixo' : `prefixo "${prefixo}"`;
  return `${comPrefixo}, ${corpo.length} caracteres, alfabeto ${alfabeto}`;
}
