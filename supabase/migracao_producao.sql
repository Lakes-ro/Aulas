-- Migração completa e idempotente: alinha um banco já existente ao schema.sql (funções, RLS, permissões, índices).
-- Não apaga dados.

-- 1) Funções
create or replace function eh_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from perfis where id = auth.uid() and papel = 'admin_professor' and ativo) $$;

create or replace function calcular_faixa(p date) returns faixa_etaria language sql stable set search_path = public as
$$ select case when p is null then 'geral' when age(p) < interval '10 years' then 'infantil'
   when age(p) < interval '15 years' then 'infanto_juvenil' else 'adulto' end::faixa_etaria $$;

create or replace function criar_perfil() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into perfis (id, nome, email, whatsapp)
  values (new.id, coalesce(new.raw_user_meta_data->>'nome',''), new.email, new.raw_user_meta_data->>'whatsapp');
  return new;
end $$;

create or replace function checar_bloqueio() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from bloqueios_agenda where inicio < new.data_hora_fim and fim > new.data_hora_inicio)
  then raise exception 'Horário bloqueado na agenda'; end if;
  return new;
end $$;

create or replace function horarios_ocupados(p_de timestamptz, p_ate timestamptz)
returns table (inicio timestamptz, fim timestamptz)
language sql stable security definer set search_path = public as $$
  select data_hora_inicio, data_hora_fim from sessoes_aula
  where status_aula not in ('reagendada_aluno','cancelada_professor') and data_hora_inicio < p_ate and data_hora_fim > p_de
  union all select b.inicio, b.fim from bloqueios_agenda b where b.inicio < p_ate and b.fim > p_de
$$;

create or replace function contratar_plano(p_plano uuid, p_instrumento uuid, p_metodo metodo_pagamento) returns uuid
language plpgsql security definer set search_path = public as $$
declare pl planos_ofertas; c configuracoes_sistema; v_id uuid;
begin
  if not exists (select 1 from perfis where id = auth.uid() and ativo) then raise exception 'Perfil inativo'; end if;
  if (select count(*) from pagamentos where aluno_id = auth.uid() and status in ('pendente','comprovante_enviado')) >= 3
  then raise exception 'Você já tem 3 pagamentos pendentes. Aguarde a confirmação antes de contratar outro plano.'; end if;
  select * into c from configuracoes_sistema where id = 1;
  if (p_metodo = 'pix' and not c.aceita_pix) or (p_metodo = 'dinheiro_presencial' and not c.aceita_dinheiro)
  then raise exception 'Forma de pagamento indisponível'; end if;
  select * into pl from planos_ofertas where id = p_plano and ativo;
  if pl.id is null or (pl.instrumento_id is not null and pl.instrumento_id <> p_instrumento)
     or not exists (select 1 from instrumentos where id = p_instrumento and ativo)
  then raise exception 'Plano ou instrumento indisponível'; end if;
  insert into matriculas_aluno (aluno_id, instrumento_id, plano_oferta_id, total_contratado, valor_contratado)
  values (auth.uid(), p_instrumento, p_plano, pl.total_aulas, pl.preco) returning id into v_id;
  insert into pagamentos (matricula_id, aluno_id, valor, metodo) values (v_id, auth.uid(), pl.preco, p_metodo);
  return v_id;
end $$;

create or replace function reservar_aula(p_matricula uuid, p_inicio timestamptz, p_modalidade modalidade_aula) returns uuid
language plpgsql security definer set search_path = public as $$
declare m matriculas_aluno; c configuracoes_sistema; v_fim timestamptz; l timestamp; lf timestamp;
  v_gap int; v_status status_aula; v_id uuid; v_admin boolean := eh_admin();
begin
  perform pg_advisory_xact_lock(1);
  select * into m from matriculas_aluno where id = p_matricula for update;
  if m.id is null or not (v_admin or exists (select 1 from perfis where id = auth.uid() and id = m.aluno_id and ativo))
  then raise exception 'Matrícula não encontrada'; end if;
  select * into c from configuracoes_sistema where id = 1;
  select p_inicio + make_interval(mins => duracao_padrao_min) into v_fim from instrumentos where id = m.instrumento_id;
  l := p_inicio at time zone 'America/Sao_Paulo'; lf := v_fim at time zone 'America/Sao_Paulo';
  select intervalo_min into v_gap from disponibilidade_professor
  where ativo and dia_semana = extract(dow from l) and l::date = lf::date and hora_inicio <= l::time and hora_fim >= lf::time;
  if not v_admin then
    if v_gap is null then raise exception 'Fora da disponibilidade'; end if;
    if p_inicio < now() + make_interval(hours => c.antecedencia_minima_horas) then raise exception 'Antecedência insuficiente'; end if;
  end if;
  if exists (select 1 from sessoes_aula where status_aula not in ('reagendada_aluno','cancelada_professor')
    and data_hora_inicio < v_fim + make_interval(mins => coalesce(v_gap,0))
    and data_hora_fim > p_inicio - make_interval(mins => coalesce(v_gap,0)))
  then raise exception 'Horário indisponível'; end if;
  if m.status = 'ativa' then
    if m.aulas_restantes <= (select count(*) from sessoes_aula where matricula_id = m.id and status_aula = 'confirmada') then raise exception 'Sem aulas restantes'; end if;
    if l::date > m.data_expiracao then raise exception 'Plano vence antes desta data'; end if;
    v_status := 'confirmada';
  elsif m.status = 'pausada'
    and exists (select 1 from pagamentos where matricula_id = m.id and status in ('pendente','comprovante_enviado'))
    and (select count(*) from sessoes_aula where matricula_id = m.id and status_aula = 'reservada_aguardando_pgto') < m.total_contratado
  then v_status := 'reservada_aguardando_pgto';
  else raise exception 'Matrícula sem saldo para reservar';
  end if;
  insert into sessoes_aula (matricula_id, aluno_id, instrumento_id, data_hora_inicio, data_hora_fim, modalidade, status_aula, roteiro_aula)
  values (m.id, m.aluno_id, m.instrumento_id, p_inicio, v_fim, p_modalidade, v_status,
    case when exists (select 1 from sessoes_aula where matricula_id = m.id and status_aula not in ('reagendada_aluno','cancelada_professor'))
    then '[]'::jsonb else c.roteiro_aula_inicial end)
  returning id into v_id;
  update pagamentos set sessao_aula_id = v_id
  where matricula_id = m.id and sessao_aula_id is null and v_status = 'reservada_aguardando_pgto';
  return v_id;
end $$;

create or replace function reagendar_aula(p_sessao uuid, p_novo_inicio timestamptz) returns uuid
language plpgsql security definer set search_path = public as $$
declare s sessoes_aula; v_horas int;
begin
  select * into s from sessoes_aula where id = p_sessao for update;
  if s.id is null or not (s.aluno_id = auth.uid() or eh_admin()) then raise exception 'Aula não encontrada'; end if;
  if s.status_aula <> 'confirmada' then raise exception 'Só aulas confirmadas podem ser reagendadas'; end if;
  select p.antecedencia_reagendar_horas into v_horas from matriculas_aluno m
  join planos_ofertas p on p.id = m.plano_oferta_id where m.id = s.matricula_id;
  if not eh_admin() and now() > s.data_hora_inicio - make_interval(hours => v_horas)
  then raise exception 'Prazo para reagendar encerrado'; end if;
  update sessoes_aula set status_aula = 'reagendada_aluno' where id = s.id; 
  return reservar_aula(s.matricula_id, p_novo_inicio, s.modalidade);
end $$;

create or replace function encerrar_aula(p_sessao uuid, p_status status_aula) returns void
language plpgsql security definer set search_path = public as $$
declare s sessoes_aula;
begin
  if not eh_admin() then raise exception 'Sem permissão'; end if;
  select * into s from sessoes_aula where id = p_sessao for update;
  if s.id is null or p_status not in ('concluida','falta_sem_reposicao','cancelada_professor')
     or not (s.status_aula = 'confirmada' or (s.status_aula = 'reservada_aguardando_pgto' and p_status = 'cancelada_professor'))
  then raise exception 'Mudança de status inválida'; end if;
  update sessoes_aula set status_aula = p_status where id = s.id;
  if p_status in ('concluida','falta_sem_reposicao') then
    update matriculas_aluno set aulas_restantes = aulas_restantes - 1 where id = s.matricula_id;
    update matriculas_aluno set status = 'concluida' where id = s.matricula_id and aulas_restantes = 0;
  end if;
end $$;

create or replace function enviar_comprovante(p_pagamento uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update pagamentos set comprovante_url = p_path, status = 'comprovante_enviado'
  where id = p_pagamento and aluno_id = auth.uid() and metodo = 'pix'
    and status in ('pendente','comprovante_enviado') and p_path like auth.uid()::text || '/%';
  if not found then raise exception 'Não foi possível anexar o comprovante'; end if;
end $$;

create or replace function decidir_pagamento(p_pagamento uuid, p_aprovar boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g pagamentos;
begin
  if not eh_admin() then raise exception 'Sem permissão'; end if;
  select * into g from pagamentos where id = p_pagamento for update;
  if g.id is null or g.status not in ('pendente','comprovante_enviado') then raise exception 'Pagamento já decidido'; end if;
  update pagamentos set status = case when p_aprovar then 'pago' else 'cancelado' end::status_pagamento,
    confirmado_em = case when p_aprovar then now() end where id = g.id;
  update sessoes_aula set status_aula = case when p_aprovar then 'confirmada' else 'cancelada_professor' end::status_aula
  where matricula_id = g.matricula_id and status_aula = 'reservada_aguardando_pgto';
  if p_aprovar then
    update matriculas_aluno m set status = 'ativa', aulas_restantes = m.total_contratado,
      data_expiracao = (now() at time zone 'America/Sao_Paulo')::date + p.validade_dias
    from planos_ofertas p where m.id = g.matricula_id and p.id = m.plano_oferta_id;
  end if;
end $$;

create or replace function sinalizar_tarefa(p_tarefa uuid, p_checklist jsonb, p_dificuldade boolean) returns void
language sql security definer set search_path = public as
$$ update tarefas_casa set checklist_itens = p_checklist, dificuldade_sinalizada = p_dificuldade
   where id = p_tarefa and aluno_id = auth.uid() $$;

create or replace function admin_definir_perfil(p_id uuid, p_papel papel_usuario, p_ativo boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Sem permissão'; end if;
  update perfis set papel = p_papel, ativo = p_ativo where id = p_id;
end $$;

create or replace function contratar_e_reservar(p_plano uuid, p_instrumento uuid, p_metodo metodo_pagamento,
  p_inicio timestamptz, p_modalidade modalidade_aula) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_mat uuid;
begin
  v_mat := contratar_plano(p_plano, p_instrumento, p_metodo);
  perform reservar_aula(v_mat, p_inicio, p_modalidade);
  return (select id from pagamentos where matricula_id = v_mat);
end $$;

revoke execute on all functions in schema public from public, anon;
revoke execute on function criar_perfil(), checar_bloqueio() from authenticated;
grant execute on function eh_admin(), calcular_faixa(date), horarios_ocupados(timestamptz,timestamptz),
  contratar_plano(uuid,uuid,metodo_pagamento), contratar_e_reservar(uuid,uuid,metodo_pagamento,timestamptz,modalidade_aula),
  reservar_aula(uuid,timestamptz,modalidade_aula), reagendar_aula(uuid,timestamptz), encerrar_aula(uuid,status_aula),
  enviar_comprovante(uuid,text), decidir_pagamento(uuid,boolean), sinalizar_tarefa(uuid,jsonb,boolean),
  admin_definir_perfil(uuid,papel_usuario,boolean) to authenticated;

-- 2) Políticas (remove todas as atuais, inclusive duplicadas, e recria) e permissões de tabela
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;
do $$ declare t text; begin
  foreach t in array array['configuracoes_sistema','perfis','instrumentos','planos_ofertas','matriculas_aluno',
    'disponibilidade_professor','bloqueios_agenda','sessoes_aula','anotacoes_aula','pagamentos','ementas_pedagogicas','tarefas_casa','duvidas_aluno'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy admin_total on %I for all to authenticated using (eh_admin()) with check (eh_admin())', t);
  end loop;
  foreach t in array array['matriculas_aluno','sessoes_aula','pagamentos','tarefas_casa','duvidas_aluno'] loop
    execute format('create policy aluno_ler on %I for select to authenticated using (aluno_id = (select auth.uid()))', t);
  end loop;
end $$;

revoke all on anotacoes_aula from anon;
create policy publico_ler on configuracoes_sistema for select using (true);
revoke select on configuracoes_sistema from anon;
grant select (id, nome_escola) on configuracoes_sistema to anon;
create policy publico_ler on instrumentos for select using (ativo);
create policy publico_ler on planos_ofertas for select using (ativo);
create policy logado_ler on disponibilidade_professor for select to authenticated using (ativo);
create policy logado_ler on ementas_pedagogicas for select using (true);
create policy proprio_ler on perfis for select to authenticated using (id = (select auth.uid()));
create policy proprio_editar on perfis for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke update on perfis from anon, authenticated;
grant update (nome, whatsapp, data_nascimento, responsavel_nome, responsavel_whatsapp) on perfis to authenticated;
create policy aluno_perguntar on duvidas_aluno for insert to authenticated with check (
  aluno_id = (select auth.uid()) and status = 'aberta' and resposta_professor is null and respondido_em is null
  and (tarefa_id is null or exists (select 1 from tarefas_casa t where t.id = tarefa_id and t.aluno_id = (select auth.uid())))
  and (sessao_aula_id is null or exists (select 1 from sessoes_aula s where s.id = sessao_aula_id and s.aluno_id = (select auth.uid()))));

-- Permissões de tabela: a RLS decide as linhas; aqui se decide quais operações existem.
-- Em projetos novos o Supabase não concede nada automaticamente ao app, então tudo é explícito.
revoke all on all tables in schema public from anon, authenticated;
grant select on instrumentos, planos_ofertas, ementas_pedagogicas to anon;
grant select (id, nome_escola) on configuracoes_sistema to anon;
grant select on configuracoes_sistema, perfis, perfis_com_faixa, instrumentos, planos_ofertas, matriculas_aluno,
  disponibilidade_professor, bloqueios_agenda, sessoes_aula, anotacoes_aula, pagamentos, ementas_pedagogicas,
  tarefas_casa, duvidas_aluno to authenticated;
-- Escrita direta só onde o app precisa (a RLS limita ao professor ou ao dono). Pagamentos, matrículas e aulas só mudam por funções.
grant insert, update, delete on instrumentos, planos_ofertas, disponibilidade_professor, bloqueios_agenda,
  ementas_pedagogicas, anotacoes_aula, tarefas_casa to authenticated;
grant insert, update on configuracoes_sistema, duvidas_aluno to authenticated;
grant update (nome, whatsapp, data_nascimento, responsavel_nome, responsavel_whatsapp) on perfis to authenticated;


-- 3) Índices nas chaves estrangeiras
create index if not exists duvidas_aluno_aluno_id_idx on duvidas_aluno (aluno_id);
create index if not exists duvidas_aluno_sessao_aula_id_idx on duvidas_aluno (sessao_aula_id);
create index if not exists duvidas_aluno_tarefa_id_idx on duvidas_aluno (tarefa_id);
create index if not exists matriculas_aluno_instrumento_id_idx on matriculas_aluno (instrumento_id);
create index if not exists matriculas_aluno_plano_oferta_id_idx on matriculas_aluno (plano_oferta_id);
create index if not exists pagamentos_aluno_id_idx on pagamentos (aluno_id);
create index if not exists pagamentos_sessao_aula_id_idx on pagamentos (sessao_aula_id);
create index if not exists planos_ofertas_instrumento_id_idx on planos_ofertas (instrumento_id);
create index if not exists sessoes_aula_instrumento_id_idx on sessoes_aula (instrumento_id);
create index if not exists sessoes_aula_matricula_id_idx on sessoes_aula (matricula_id);
create index if not exists tarefas_casa_aluno_id_idx on tarefas_casa (aluno_id);
create index if not exists tarefas_casa_sessao_aula_id_idx on tarefas_casa (sessao_aula_id);
