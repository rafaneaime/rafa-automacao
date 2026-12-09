-- A conexao pela Zernio feita por botao, e nao por chave colada.
--
-- Mesma linha unica da `zernio_config`, porque e a MESMA conexao vista de
-- outra porta: ou esta instalacao tem a chave que a dona colou, ou tem o par
-- de tokens que ela autorizou no botao. As duas colunas convivem de proposito
-- -- instalacao que ja esta no ar segue pela chave, sem migrar nada.
--
-- `token` vale 1 hora. `token_renovacao` vale 30 dias e e TROCADO a cada uso:
-- o mapa deles diz "Every refresh returns a new refresh token and retires the
-- one you sent". Guardar o novo par e obrigatorio, e guardar o par ERRADO
-- revoga a autorizacao dela ("Refresh token reused; authorization revoked").
--
-- `renovando_ate` existe so para isso: e a reserva que faz uma chamada so
-- renovar por vez. Sem ela, duas chamadas simultaneas gravariam uma em cima da
-- outra e a conexao morreria depois, longe da causa.
alter table zernio_config add column if not exists token text;
alter table zernio_config add column if not exists token_renovacao text;
alter table zernio_config add column if not exists token_expira_em timestamptz;
alter table zernio_config add column if not exists renovando_ate timestamptz;

-- O que ela autorizou, nas palavras deles. Serve para a tela dizer o que o
-- painel pode fazer na conta dela, e para o diagnostico de um 403 que vier
-- depois: escopo de menos e tela de permissao, nao defeito de codigo.
alter table zernio_config add column if not exists escopo text;
