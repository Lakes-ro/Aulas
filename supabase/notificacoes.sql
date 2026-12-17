-- Gama Class: notificações (idempotente). Rode depois de schema.sql ou de migracao_producao.sql.
-- Se rodar migracao_producao.sql de novo, rode este arquivo outra vez (aquela migração apaga as políticas).
-- Nenhum segredo fica neste arquivo: o segredo do webhook é gerado aqui, no banco, e as chaves VAPID
-- são geradas pela Edge Function "enviar-push" na primeira chamada.

create extension if not exists pg_net with schema extensions;

create table if not exists notificacoes (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references perfis on delete cascade,
  titulo text not null,
  corpo text not null default '',
  destino text,                      -- 'p:<aba>' painel do professor, 'a:<aba>' área do aluno
  lida boolean not null default false,
  criado_em timestamptz not null default now()
);
create index if not exists notificacoes_usuario_idx on notificacoes (usuario_id, criado_em desc);

create table if not exists push_inscricoes (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references perfis on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  criado_em timestamptz not null default now()
);
create index if not exists push_inscricoes_usuario_idx on push_inscricoes (usuario_id);

-- Só a Edge Function (service_role) e as funções do banco enxergam esta tabela
create table if not exists segredos_push (chave text primary key, valor text not null);
insert into segredos_push (chave, valor)
values ('webhook', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (chave) do nothing;
insert into segredos_push (chave, valor)
values ('url_funcao', 'https://utztbehvzgnbwlavhoch.supabase.co/functions/v1/enviar-push')
on conflict (chave) do nothing;

alter table notificacoes enable row level security;
alter table push_inscricoes enable row level security;
alter table segredos_push enable row level security;

drop policy if exists propria_ler on notificacoes;
drop policy if exists propria_marcar on notificacoes;
create policy propria_ler on notificacoes for select to authenticated using (usuario_id = (select auth.uid()));
create policy propria_marcar on notificacoes for update to authenticated
  using (usuario_id = (select auth.uid())) with check (usuario_id = (select auth.uid()));

revoke all on notificacoes, push_inscricoes, segredos_push from anon, authenticated;
grant select on notificacoes to authenticated;
grant update (lida) on notificacoes to authenticated;
grant select, delete on push_inscricoes to service_role;
grant select, insert on segredos_push to service_role;

-- Tempo real: o app escuta INSERT em notificacoes (a RLS limita a quem é dono)
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notificacoes') then
    alter publication supabase_realtime add table notificacoes;
  end if;
end $$;

-- Funções internas (não executáveis pelo app)
create or replace function notificar(p_usuario uuid, p_titulo text, p_corpo text, p_destino text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into notificacoes (usuario_id, titulo, corpo, destino) values (p_usuario, p_titulo, p_corpo, p_destino);
end $$;

create or replace function notificar_professores(p_titulo text, p_corpo text, p_destino text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into notificacoes (usuario_id, titulo, corpo, destino)
  select id, p_titulo, p_corpo, p_destino from perfis where papel = 'admin_professor' and ativo;
end $$;

create or replace function nome_curto(p_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(nome), ''), 'Um aluno') from perfis where id = p_id $$;

create or replace function nt_pagamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_nome text := nome_curto(new.aluno_id); v_val text := 'R$ ' || replace(to_char(new.valor, 'FM999990.00'), '.', ',');
begin
  if tg_op = 'INSERT' then
    perform notificar_professores('Novo pagamento',
      v_nome || ' gerou um pagamento de ' || v_val || case when new.metodo = 'pix' then ' (Pix).' else ' (dinheiro).' end, 'p:financeiro');
  elsif new.status = 'comprovante_enviado' then
    perform notificar_professores('Comprovante recebido', v_nome || ' enviou o comprovante de ' || v_val || '.', 'p:financeiro');
  elsif new.status = 'pago' then
    perform notificar(new.aluno_id, 'Pagamento confirmado', 'Seu pagamento de ' || v_val || ' foi confirmado.', 'a:aulas');
  elsif new.status = 'cancelado' then
    perform notificar(new.aluno_id, 'Pagamento recusado', 'Seu pagamento de ' || v_val || ' não foi aceito. Fale com o professor.', 'a:financeiro');
  end if;
  return new;
end $$;

-- Reagendar = a aula antiga vira reagendada_aluno e nasce uma nova (por isso o INSERT cobre as duas situações).
-- Recusar pagamento cancela a aula reservada: quem avisa o aluno é o pagamento, não a aula.
create or replace function nt_sessao() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_nome text := nome_curto(new.aluno_id);
  v_quando text := to_char(new.data_hora_inicio at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI');
begin
  if tg_op = 'INSERT' then
    if new.status_aula = 'confirmada' then
      perform notificar_professores('Nova aula marcada', v_nome || ' marcou aula para ' || v_quando || '.', 'p:agenda');
    end if;
  elsif new.status_aula = 'reagendada_aluno' then
    perform notificar_professores('Aula reagendada', v_nome || ' liberou o horário de ' || v_quando || '.', 'p:agenda');
  elsif new.status_aula = 'cancelada_professor' and old.status_aula = 'confirmada' then
    perform notificar(new.aluno_id, 'Aula cancelada',
      'Sua aula de ' || v_quando || ' foi cancelada pelo professor. Seu crédito foi mantido: escolha um novo horário.', 'a:aulas');
  end if;
  return new;
end $$;

create or replace function nt_duvida() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform notificar_professores('Nova dúvida', nome_curto(new.aluno_id) || ': ' || left(new.pergunta, 90), 'p:duvidas');
  elsif old.resposta_professor is null and new.resposta_professor is not null then
    perform notificar(new.aluno_id, 'O professor respondeu', left(new.resposta_professor, 110), 'a:duvidas');
  end if;
  return new;
end $$;

create or replace function nt_tarefa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform notificar(new.aluno_id, 'Nova tarefa', new.titulo, 'a:tarefas');
  elsif new.dificuldade_sinalizada and not old.dificuldade_sinalizada then
    perform notificar_professores('Aluno com dificuldade', nome_curto(new.aluno_id) || ' pediu ajuda em: ' || new.titulo, 'p:duvidas');
  end if;
  return new;
end $$;

drop trigger if exists nt_pagamento_ins on pagamentos;
create trigger nt_pagamento_ins after insert on pagamentos for each row execute function nt_pagamento();
drop trigger if exists nt_pagamento_upd on pagamentos;
create trigger nt_pagamento_upd after update of status on pagamentos for each row
  when (old.status is distinct from new.status) execute function nt_pagamento();

drop trigger if exists nt_sessao_ins on sessoes_aula;
create trigger nt_sessao_ins after insert on sessoes_aula for each row execute function nt_sessao();
drop trigger if exists nt_sessao_upd on sessoes_aula;
create trigger nt_sessao_upd after update of status_aula on sessoes_aula for each row
  when (old.status_aula is distinct from new.status_aula) execute function nt_sessao();

drop trigger if exists nt_duvida_ins on duvidas_aluno;
create trigger nt_duvida_ins after insert on duvidas_aluno for each row execute function nt_duvida();
drop trigger if exists nt_duvida_upd on duvidas_aluno;
create trigger nt_duvida_upd after update of resposta_professor on duvidas_aluno for each row
  when (old.resposta_professor is distinct from new.resposta_professor) execute function nt_duvida();

drop trigger if exists nt_tarefa_ins on tarefas_casa;
create trigger nt_tarefa_ins after insert on tarefas_casa for each row execute function nt_tarefa();
drop trigger if exists nt_tarefa_upd on tarefas_casa;
create trigger nt_tarefa_upd after update of dificuldade_sinalizada on tarefas_casa for each row
  when (old.dificuldade_sinalizada is distinct from new.dificuldade_sinalizada) execute function nt_tarefa();

-- Cada notificação nova dispara o push (app fechado). Falha no envio nunca desfaz a operação original.
create or replace function enviar_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_seg text;
begin
  select valor into v_url from segredos_push where chave = 'url_funcao';
  select valor into v_seg from segredos_push where chave = 'webhook';
  if v_url is null or v_seg is null then return new; end if;
  if not exists (select 1 from push_inscricoes where usuario_id = new.usuario_id) then return new; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-segredo', v_seg),
    body := jsonb_build_object('id', new.id, 'titulo', new.titulo, 'corpo', new.corpo, 'destino', new.destino, 'usuario_id', new.usuario_id),
    timeout_milliseconds := 5000);
  return new;
exception when others then
  return new;
end $$;
drop trigger if exists notificacao_push on notificacoes;
create trigger notificacao_push after insert on notificacoes for each row execute function enviar_push();

-- Funções chamadas pelo app
create or replace function chave_push_publica() returns text
language sql stable security definer set search_path = public as $$
  select valor from segredos_push where chave = 'vapid_public' $$;

create or replace function registrar_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Endpoint inválido'; end if;
  insert into push_inscricoes (usuario_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create or replace function remover_push(p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from push_inscricoes where endpoint = p_endpoint and usuario_id = auth.uid();
end $$;

create or replace function testar_notificacao() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  perform notificar(auth.uid(), 'Aviso de teste', 'Se você ouviu o som ou sentiu a vibração, está tudo certo.', null);
end $$;

revoke execute on function notificar(uuid, text, text, text), notificar_professores(text, text, text), nome_curto(uuid),
  nt_pagamento(), nt_sessao(), nt_duvida(), nt_tarefa(), enviar_push(),
  chave_push_publica(), registrar_push(text, text, text), remover_push(text), testar_notificacao()
  from public, anon, authenticated;
grant execute on function chave_push_publica(), registrar_push(text, text, text), remover_push(text), testar_notificacao() to authenticated;

notify pgrst, 'reload schema';
