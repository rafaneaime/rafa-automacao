-- O cadastro deste painel como aplicativo na Zernio, e o pedido em andamento.
--
-- Cada instalacao cadastra o aplicativo DELA, e isso nao e desenho nosso: o
-- mapa deles diz que o cadastro e aberto (RFC 7591, "no API key and no
-- approval step") e pode ser "once per app (or per install...)". Por isso aqui
-- nao entra credencial nossa nenhuma, nem como padrao: o `cliente` nasce no
-- primeiro clique no botao, com o endereco de volta deste painel.
--
-- `cliente_retorno` guarda o endereco que FOI cadastrado, e nao e repeticao:
-- eles nao tem como atualizar um cliente ("There is no endpoint to update a
-- client: register a new one"). Dominio proprio depois da instalacao muda o
-- endereco de volta, e sem esta coluna o painel seguiria mandando ela para uma
-- autorizacao que eles recusam, sem ninguem saber por que.
alter table zernio_config add column if not exists cliente text;
alter table zernio_config add column if not exists cliente_token text;
alter table zernio_config add column if not exists cliente_url text;
alter table zernio_config add column if not exists cliente_retorno text;

-- O pedido de autorizacao que esta no ar agora, de uma vez so.
--
-- `pedido_estado` volta da Zernio pelo navegador dela, e e o que prova que a
-- volta e da ida que este painel comecou. `pedido_verificador` e o segredo do
-- PKCE, obrigatorio para todo cliente deles ("S256, required for every
-- client"): ele fica aqui e nunca vai para a URL, senao nao protege nada.
--
-- Vence sozinho porque o codigo deles vence em 10 minutos: pedido esquecido
-- aberto para sempre seria um estado antigo valendo como se fosse de agora.
alter table zernio_config add column if not exists pedido_estado text;
alter table zernio_config add column if not exists pedido_verificador text;
alter table zernio_config add column if not exists pedido_expira_em timestamptz;
