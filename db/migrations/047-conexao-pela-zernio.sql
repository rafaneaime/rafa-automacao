-- A conexão pela Zernio desta instalação: a chave de quem instalou.
--
-- A Zernio é um conector para o Instagram, não um canal novo e não um motor de
-- automação: os eventos continuam `instagram.*` e a lógica continua no painel
-- de quem comprou. O que ela resolve é o aplicativo na Meta, que deixa de ser
-- necessário porque as permissões já estão aprovadas no aplicativo dela.
--
-- Uma linha só, `id = 1` fixo, pelo mesmo motivo da `ia_config`: a segunda
-- linha que ninguém sabe de onde veio faria duas telas discordarem sobre qual
-- valor vale.
--
-- A chave fica no banco, e não numa variável de ambiente, porque quem comprou
-- precisa trocá-la **pelo painel**, sem redeploy — e porque ela é dela, não
-- nossa (ARCHITECTURE.md §15). Ela nunca volta para a tela: o painel mostra
-- que existe uma chave guardada e os quatro últimos caracteres.
--
-- `espaco` é o identificador do espaço de trabalho na Zernio. Fica aqui porque
-- cada compradora tem o próprio, e é por ele que a chave dela é emitida. Nulo
-- enquanto ninguém conectou.
create table if not exists zernio_config (
  id            integer primary key default 1 check (id = 1),
  chave         text,
  chave_final   text,
  espaco        text,
  atualizado_em timestamptz not null default now()
);
insert into zernio_config (id) values (1) on conflict (id) do nothing;
