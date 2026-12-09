import { describe, expect, it } from 'vitest';
import { contaZernioDaCredencial, credencialDaZernio } from '@/lib/zernio/credencial';

/*
 * A marca que viaja no lugar do token da Meta.
 *
 * O motor repassa `accessToken` aos três verbos sem olhar o conteúdo. Para a
 * conta da Zernio não existe token da Meta, e o que vai nesse campo é
 * `zernio:<id da conta lá>`. Quem decide por onde o envio sai lê esta marca —
 * então ela tem de ser reconhecível sem ambiguidade, e nunca reconhecida num
 * token de verdade.
 */

describe('a marca da conta da Zernio', () => {
  it('vai e volta', () => {
    const marca = credencialDaZernio('6b1215497a1abd4af474d71a');

    expect(marca).toBe('zernio:6b1215497a1abd4af474d71a');
    expect(contaZernioDaCredencial(marca)).toBe('6b1215497a1abd4af474d71a');
  });

  it('token da Meta não é marca, nos dois formatos que existem', () => {
    // `IGAA` é o token do login do Instagram; `EAA`, o de usuário do sistema.
    expect(contaZernioDaCredencial('IGAAumtokendeverdade')).toBeNull();
    expect(contaZernioDaCredencial('EAAtokendosistema')).toBeNull();
  });

  it('nada, vazio e marca pela metade não viram conta', () => {
    // Metade de uma marca montaria um endereço terminado em barra, e a Zernio
    // responde outra coisa nele: a lista, em vez da conversa.
    expect(contaZernioDaCredencial('zernio:')).toBeNull();
    expect(contaZernioDaCredencial('zernio:   ')).toBeNull();
    expect(contaZernioDaCredencial('')).toBeNull();
    expect(contaZernioDaCredencial(null)).toBeNull();
    expect(contaZernioDaCredencial(undefined)).toBeNull();
  });

  it('a marca não é reconhecida no meio do texto, só no começo', () => {
    // Um token que por acidente contenha a palavra não pode virar conta da
    // Zernio: o envio sairia pela porta errada com a credencial da outra.
    expect(contaZernioDaCredencial('IGAAzernio:6b12')).toBeNull();
  });
});
