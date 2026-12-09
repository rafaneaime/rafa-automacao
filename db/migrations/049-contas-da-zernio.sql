-- Qual conta do Instagram e cada conta conectada na Zernio.
--
-- A entrega do webhook traz o id da conta NA ZERNIO (24 caracteres) e o @, e
-- nunca o id da conta no Instagram (17841...), que e por onde o motor trabalha.
-- Sem esta amarracao gravada antes do primeiro evento, a entrega chega, e
-- automacao nenhuma dispara.
--
-- Tabela propria, e nao uma coluna em `accounts`, porque a amarracao e um fato
-- do espaco na Zernio e existe ANTES de haver conta conectada no painel: a
-- compradora que entra pela Zernio nao tem token da Meta, e a linha de
-- `accounts` dela nasce depois, no fluxo de conectar. Guardar aqui deixa a
-- leitura e a tela funcionarem nesse meio do caminho, em vez de exigir uma
-- linha falsa em `accounts` para nao perder o dado.
--
-- `ig_user_id` e o id da conta profissional, medido em 07/12/2026 em
-- `metadata.instagramScopedId`. NAO e o `platformUserId` deles, que tem escopo
-- do aplicativo e muda de aplicativo para aplicativo.
--
-- Sem indice unico em `ig_user_id` de proposito: reconectar a conta na Zernio
-- cria outro id la, e as duas linhas apontando para a mesma conta do Instagram
-- e o certo -- a entrega antiga continua sendo reconhecida.
create table if not exists zernio_contas (
  conta_zernio  text primary key,
  ig_user_id    text not null,
  usuario       text,
  plataforma    text not null default 'instagram',
  amarrado_em   timestamptz not null default now()
);

create index if not exists zernio_contas_ig_user_id_idx
  on zernio_contas (ig_user_id);
