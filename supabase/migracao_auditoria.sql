-- Auditoria de 17/12/2026. Para o banco que já está no ar; pode ser executado mais de uma vez.
-- 1) Funções: search_path fixo, limite de 3 pagamentos pendentes, vencimento no fuso de São Paulo, plano concluído ao zerar
create or replace function calcular_faixa(p date) returns faixa_etaria language sql stable set search_path = public as
$$ select case when p is null then 'geral' when age(p) < interval '10 years' then 'infantil'
   when age(p) < interval '15 years' then 'infanto_juvenil' else 'adulto' end::faixa_etaria $$;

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

-- 2) Políticas: auth.uid() avaliado uma vez por consulta e remoção de políticas duplicadas
do $$ declare t text; begin
  foreach t in array array['matriculas_aluno','sessoes_aula','pagamentos','tarefas_casa','duvidas_aluno'] loop
    execute format('drop policy if exists aluno_ler on %I', t);
    execute format('create policy aluno_ler on %I for select to authenticated using (aluno_id = (select auth.uid()))', t);
  end loop;
end $$;
drop policy if exists proprio_ler on perfis;
create policy proprio_ler on perfis for select to authenticated using (id = (select auth.uid()));
drop policy if exists proprio_editar on perfis;
create policy proprio_editar on perfis for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
drop policy if exists aluno_perguntar on duvidas_aluno;
create policy aluno_perguntar on duvidas_aluno for insert to authenticated with check (
  aluno_id = (select auth.uid()) and status = 'aberta' and resposta_professor is null and respondido_em is null
  and (tarefa_id is null or exists (select 1 from tarefas_casa t where t.id = tarefa_id and t.aluno_id = (select auth.uid())))
  and (sessao_aula_id is null or exists (select 1 from sessoes_aula s where s.id = sessao_aula_id and s.aluno_id = (select auth.uid()))));
drop policy if exists "Leitura publica de ementas" on ementas_pedagogicas;
drop policy if exists "Leitura publica de instrumentos ativos" on instrumentos;
drop policy if exists "Leitura publica de planos ativos" on planos_ofertas;
drop policy if exists "Leitura de pagamentos proprio ou professor" on pagamentos;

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
