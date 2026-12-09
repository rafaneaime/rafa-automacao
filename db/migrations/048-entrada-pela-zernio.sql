-- A entrada pela Zernio: o segredo da assinatura e o que chegou por ela.
--
-- O segredo NAO e credencial de ninguem num provedor: o painel sorteia ele,
-- manda para a Zernio ao cadastrar o webhook e usa a copia daqui para conferir
-- o HMAC de cada entrega. Ele nunca aparece em tela e nunca sai do banco.
-- Fica junto da chave, na mesma linha unica, porque e a mesma conexao.
alter table zernio_config add column if not exists segredo text;

-- O que a Zernio entregou, antes de qualquer processamento.
--
-- Tabela propria, e nao a `webhook_events`, porque aquela e a das entregas da
-- Meta e a tela de Logs a apresenta como tal: misturar duas origens na mesma
-- lista faz a pessoa procurar na Meta um aviso que veio da Zernio.
--
-- `evento_id` e unico porque e exatamente o que eles prometem: o mesmo id em
-- toda reentrega automatica e em toda reentrega pedida a mao. Deduplicar por
-- ele e a diferenca entre contar uma interacao e contar cinco.
--
-- `corpo` guarda o payload so quando a assinatura confere. Entrega recusada
-- deixa a LINHA, com o motivo e a forma da assinatura que chegou, e nao o
-- corpo: corpo nao autenticado e deposito de lixo de terceiro, e "chegou e foi
-- recusado" ja e o diagnostico que se precisa ler.
create table if not exists zernio_entregas (
  id            serial primary key,
  evento_id     text unique,
  evento        text,
  conta_zernio  text,
  assinatura_ok boolean not null,
  motivo        text,
  corpo         text,
  recebido_em   timestamptz not null default now()
);

create index if not exists zernio_entregas_recebido_em_idx
  on zernio_entregas (recebido_em desc);
