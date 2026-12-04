-- Participantes cadastrados pela moderação (pessoas sem aparelho).
--
-- A identidade de quem joga é `members.id`. `members.user_id` é só a sessão de
-- navegador vinculada a ela: um cadastro manual não tem nenhuma. Nenhum usuário
-- é criado no Auth e o moderador não "vira" essa pessoa.

alter table dominacao.members alter column user_id drop not null;
alter table dominacao.members
  add column manual boolean generated always as (user_id is null) stored;
alter table dominacao.members
  add constraint only_players_without_device check (user_id is not null or kind = 'player');
grant select (manual) on dominacao.members to authenticated;

-- Liderança SEM aparelho de uma equipe da sala. Única porta pela qual o
-- moderador age por uma equipe.
create function dominacao.manual_captain(p_room uuid, p_team uuid) returns dominacao.members
language plpgsql set search_path = '' as $$
declare
  captain dominacao.members;
begin
  select * into captain from dominacao.members
  where room_id = p_room and team_id = p_team and is_captain;
  if not found then perform dominacao.fail('team_not_found'); end if;
  if not captain.manual then perform dominacao.fail('captain_has_device'); end if;
  return captain;
end;
$$;

-- O identificador vem do formulário: um formulário é uma pessoa. Reenviar (toque
-- repetido, resposta perdida ou nova tentativa) nunca duplica; nomes iguais em
-- formulários diferentes são pessoas diferentes.
create function dominacao.cmd_add_manual(room dominacao.rooms, me dominacao.members, args jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  new_id uuid := dominacao.arg_uuid(args, 'memberId');
  new_name text := dominacao.clean_text(args ->> 'name', 18);
  chosen uuid := case when args ->> 'teamId' is null then null else dominacao.arg_uuid(args, 'teamId') end;
  existing dominacao.members;
  chosen_size int;
  smallest int;
begin
  perform dominacao.require_moderator(me);
  perform dominacao.require_status(room, 'lobby', 'factories', 'playing');
  if new_id is null then perform dominacao.fail('bad_arguments'); end if;
  if new_name = '' then perform dominacao.fail('name_required'); end if;

  select * into existing from dominacao.members where id = new_id;
  if found then
    if existing.room_id <> room.id or not existing.manual then perform dominacao.fail('bad_arguments'); end if;
    update dominacao.members set name = new_name, look = dominacao.clean_look(args -> 'look') where id = new_id;
    return jsonb_build_object('memberId', new_id, 'name', new_name, 'again', true);
  end if;

  if (select count(*) from dominacao.members where room_id = room.id and kind = 'player') >= 60 then
    perform dominacao.fail('room_full');
  end if;

  if room.status = 'lobby' then
    if chosen is not null then perform dominacao.fail('bad_arguments'); end if;
  else
    -- Depois do sorteio nada é redistribuído: o moderador escolhe o destino,
    -- com o mesmo critério de equilíbrio de quem chega atrasado.
    if chosen is null then perform dominacao.fail('team_required'); end if;
    with sizes as (
      select t.id, count(m.id)::int as size from dominacao.teams t
      left join dominacao.members m on m.team_id = t.id
      where t.room_id = room.id group by t.id
    )
    select (select size from sizes where id = chosen), min(size) into chosen_size, smallest from sizes;
    if chosen_size is null then perform dominacao.fail('team_not_found'); end if;
    if chosen_size > smallest then perform dominacao.fail('unbalanced_team'); end if;
  end if;

  insert into dominacao.members (id, room_id, user_id, kind, name, look, team_id)
  values (new_id, room.id, null, 'player', new_name, dominacao.clean_look(args -> 'look'), chosen);
  return jsonb_build_object('memberId', new_id, 'name', new_name, 'teamId', chosen);
end;
$$;

create function dominacao.cmd_edit_manual(room dominacao.rooms, me dominacao.members, args jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  target uuid := dominacao.arg_uuid(args, 'memberId');
  new_name text := dominacao.clean_text(args ->> 'name', 18);
begin
  perform dominacao.require_moderator(me);
  perform dominacao.require_status(room, 'lobby', 'factories', 'playing');
  if new_name = '' then perform dominacao.fail('name_required'); end if;
  -- Quem tem aparelho cuida do próprio mascote.
  update dominacao.members set name = new_name, look = dominacao.clean_look(args -> 'look')
  where room_id = room.id and id = target and manual;
  if not found then perform dominacao.fail('member_not_found'); end if;
  return jsonb_build_object('memberId', target, 'name', new_name);
end;
$$;

-- Remoção: como antes, e agora também de um cadastro manual que já está numa
-- equipe, enquanto a partida não começou (não há rodada apontando para ele).
create or replace function dominacao.cmd_remove_member(room dominacao.rooms, me dominacao.members, args jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  target dominacao.members;
  successor uuid;
begin
  perform dominacao.require_moderator(me);
  select * into target from dominacao.members
  where room_id = room.id and id = dominacao.arg_uuid(args, 'memberId');
  if not found or target.kind = 'moderator' then perform dominacao.fail('member_not_found'); end if;

  if target.team_id is not null then
    -- Com aparelho, só sai refazendo a divisão; depois de começar, ninguém sai.
    if not target.manual or room.status <> 'factories' then perform dominacao.fail('member_in_team'); end if;
    -- Preferência para quem tem aparelho; entre iguais, quem chegou antes.
    select id into successor from dominacao.members
    where team_id = target.team_id and id <> target.id order by manual, joined_at, id limit 1;
    if successor is null then perform dominacao.fail('team_would_be_empty'); end if;
  end if;

  delete from dominacao.members where id = target.id;
  if target.is_captain then
    update dominacao.members set is_captain = true where id = successor;
  end if;
  return jsonb_build_object('name', target.name, 'kind', target.kind, 'manual', target.manual,
                            'newCaptainId', case when target.is_captain then successor end);
end;
$$;

-- ---------- Espionagem ----------

-- Regra única, para o capitão no próprio aparelho ou para o moderador em nome de
-- um capitão sem aparelho. Quem chama já validou a identidade. Sem grant.
create function dominacao.spy_as(room dominacao.rooms, captain dominacao.members, p_number int, p_actor uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  permit dominacao.spy_grants;
  secret dominacao.case_contents;
begin
  select * into permit from dominacao.spy_grants
  where room_id = room.id and round_number = room.round_number
    and team_id = captain.team_id and member_id = captain.id;
  if not found then perform dominacao.fail('spy_not_authorized'); end if;

  if permit.status = 'used' then
    if permit.case_number is distinct from p_number then perform dominacao.fail('spy_already_used'); end if;
    select * into secret from dominacao.case_contents where room_id = room.id and number = p_number;
    return jsonb_build_object('ok', true, 'number', secret.number, 'kind', secret.kind,
                              'amount', secret.amount, 'repeated', true);
  end if;

  perform dominacao.require_stage(room, 'preparation');
  if permit.status <> 'active' then perform dominacao.fail('spy_not_authorized'); end if;
  if not exists (select 1 from dominacao.cases
                 where room_id = room.id and number = p_number and state = 'available') then
    perform dominacao.fail('case_unavailable');
  end if;
  select * into secret from dominacao.case_contents where room_id = room.id and number = p_number;
  update dominacao.spy_grants set status = 'used', case_number = p_number, used_at = now() where id = permit.id;
  perform dominacao.publish(room.id, 'spy_used', p_actor, jsonb_build_object('teamId', captain.team_id));
  return jsonb_build_object('ok', true, 'number', secret.number, 'kind', secret.kind,
                            'amount', secret.amount, 'repeated', false);
end;
$$;

create or replace function dominacao.spy(p_room uuid, p_number int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  room dominacao.rooms;
  me dominacao.members;
begin
  if uid is null then perform dominacao.fail('unauthenticated'); end if;
  select * into room from dominacao.rooms where id = p_room for update;
  if not found then perform dominacao.fail('not_member'); end if;
  select * into me from dominacao.members where room_id = p_room and user_id = uid;
  if not found then perform dominacao.fail('not_member'); end if;
  perform dominacao.require_captain(me);
  return dominacao.spy_as(room, me, p_number, me.id);
end;
$$;

create function dominacao.spy_for(p_room uuid, p_team uuid, p_number int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  room dominacao.rooms;
  me dominacao.members;
begin
  if uid is null then perform dominacao.fail('unauthenticated'); end if;
  select * into room from dominacao.rooms where id = p_room for update;
  if not found then perform dominacao.fail('not_member'); end if;
  select * into me from dominacao.members where room_id = p_room and user_id = uid;
  if not found then perform dominacao.fail('not_member'); end if;
  perform dominacao.require_moderator(me);
  return dominacao.spy_as(room, dominacao.manual_captain(p_room, p_team), p_number, me.id);
end;
$$;

-- Consultas feitas em nome de quem não tem aparelho, só para o moderador. As de
-- quem tem aparelho continuam visíveis apenas para a própria pessoa.
create function dominacao.manual_spies(p_room uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me dominacao.members;
begin
  select * into me from dominacao.members where id = dominacao.my_member_id(p_room);
  if not found then perform dominacao.fail('not_member'); end if;
  perform dominacao.require_moderator(me);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'teamId', g.team_id, 'round', g.round_number, 'number', s.number,
             'kind', s.kind, 'amount', s.amount) order by g.round_number), '[]')
    from dominacao.spy_grants g
    join dominacao.members m on m.id = g.member_id and m.manual
    join dominacao.case_contents s on s.room_id = g.room_id and s.number = g.case_number
    where g.room_id = p_room and g.status = 'used');
end;
$$;

create function public.dc_spy_for(p_room uuid, p_team uuid, p_number int) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select dominacao.spy_for(p_room, p_team, p_number);
$$;

create function public.dc_manual_spies(p_room uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select dominacao.manual_spies(p_room);
$$;

-- ---------- Despachante e estado (redefinidos com os acréscimos) ----------

create or replace function dominacao.run_command(p_room uuid, p_command_id uuid, p_type text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  room dominacao.rooms;
  me dominacao.members;
  actor dominacao.members;  -- em nome de quem a decisão de liderança é aplicada
  previous dominacao.commands;
  args jsonb := coalesce(p_args, '{}');
  data jsonb;
  response jsonb;
begin
  if uid is null then perform dominacao.fail('unauthenticated'); end if;
  if p_command_id is null or p_type is null then perform dominacao.fail('bad_arguments'); end if;

  select * into room from dominacao.rooms where id = p_room for update;
  if not found then perform dominacao.fail('not_member'); end if;
  select * into me from dominacao.members where room_id = p_room and user_id = uid;
  if not found then perform dominacao.fail('not_member'); end if;

  select * into previous from dominacao.commands where user_id = uid and command_id = p_command_id;
  if found then
    if previous.room_id <> p_room or previous.type <> p_type then perform dominacao.fail('command_reused'); end if;
    return previous.result || '{"repeated": true}';
  end if;

  -- Autorização por papel ANTES de olhar os argumentos. Cada comando ainda
  -- confere o próprio papel, a etapa e o alvo.
  actor := me;
  if p_type in ('add_manual', 'edit_manual', 'set_entries', 'remove_member', 'form_teams', 'reset_teams', 'assign_member', 'set_captain',
                'set_economy', 'start_match', 'start_battle', 'record_battle', 'register_combo', 'undo_combo',
                'close_preparation', 'undo_pick', 'reveal', 'register_special', 'undo_special', 'open_review',
                'back_to_interference', 'confirm_payment', 'next_round', 'end_match') then
    perform dominacao.require_moderator(me);
  elsif p_type in ('set_factory', 'select_representative', 'pick_case') then
    -- O moderador só decide por uma equipe cuja liderança não tem aparelho.
    -- A sessão continua sendo a dele; para os demais, `teamId` é ignorado.
    if me.kind = 'moderator' and args ? 'teamId' then
      actor := dominacao.manual_captain(p_room, dominacao.arg_uuid(args, 'teamId'));
    else
      perform dominacao.require_captain(me);
    end if;
  end if;

  data := case p_type
    when 'add_manual' then dominacao.cmd_add_manual(room, me, args)
    when 'edit_manual' then dominacao.cmd_edit_manual(room, me, args)
    when 'set_look' then dominacao.cmd_set_look(room, me, args)
    when 'set_entries' then dominacao.cmd_set_entries(room, me, args)
    when 'remove_member' then dominacao.cmd_remove_member(room, me, args)
    when 'form_teams' then dominacao.cmd_form_teams(room, me, args)
    when 'reset_teams' then dominacao.cmd_reset_teams(room, me, args)
    when 'assign_member' then dominacao.cmd_assign_member(room, me, args)
    when 'set_captain' then dominacao.cmd_set_captain(room, me, args)
    when 'set_factory' then dominacao.cmd_set_factory(room, actor, args)
    when 'set_economy' then dominacao.cmd_set_economy(room, me, args)
    when 'start_match' then dominacao.cmd_start_match(room, me, args)
    when 'select_representative' then dominacao.cmd_select_representative(room, actor, args)
    when 'start_battle' then dominacao.cmd_start_battle(room, me, args)
    when 'record_battle' then dominacao.cmd_record_battle(room, me, args)
    when 'register_combo' then dominacao.cmd_register_combo(room, me, args)
    when 'undo_combo' then dominacao.cmd_undo_combo(room, me, args)
    when 'close_preparation' then dominacao.cmd_close_preparation(room, me, args)
    when 'pick_case' then dominacao.cmd_pick_case(room, actor, args)
    when 'undo_pick' then dominacao.cmd_undo_pick(room, me, args)
    when 'reveal' then dominacao.cmd_reveal(room, me, args)
    when 'register_special' then dominacao.cmd_register_special(room, me, args)
    when 'undo_special' then dominacao.cmd_undo_special(room, me, args)
    when 'open_review' then dominacao.cmd_open_review(room, me, args)
    when 'back_to_interference' then dominacao.cmd_back_to_interference(room, me, args)
    when 'confirm_payment' then dominacao.cmd_confirm_payment(room, me, args)
    when 'next_round' then dominacao.cmd_next_round(room, me, args)
    when 'end_match' then dominacao.cmd_end_match(room, me, args)
    else null
  end;
  if data is null then perform dominacao.fail('unknown_command'); end if;
  if actor.id <> me.id then data := data || '{"byModerator": true}'; end if;

  response := jsonb_build_object('ok', true, 'revision', dominacao.publish(p_room, p_type, me.id, data));
  insert into dominacao.commands (user_id, command_id, room_id, type, result)
  values (uid, p_command_id, p_room, p_type, response);
  return response;
end;
$$;

create or replace function public.dc_snapshot(p_code text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  room record;
  my_id uuid;
begin
  select r.id, r.code, r.status, r.stage, r.round_number, r.total_chocolates, r.initial_per_team, r.bank,
         r.entries_open, r.revision
  into room from dominacao.rooms r where r.code = upper(btrim(coalesce(p_code, '')));
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_member');
  end if;
  my_id := dominacao.my_member_id(room.id);

  return jsonb_build_object(
    'ok', true,
    'room', jsonb_build_object(
      'id', room.id, 'code', room.code, 'status', room.status, 'stage', room.stage,
      'round', room.round_number, 'maxRounds', 15, 'totalChocolates', room.total_chocolates,
      'initialPerTeam', room.initial_per_team, 'bank', room.bank, 'entriesOpen', room.entries_open,
      'revision', room.revision),
    'me', (select jsonb_build_object('memberId', m.id, 'kind', m.kind, 'teamId', m.team_id, 'isCaptain', m.is_captain)
           from dominacao.members m where m.id = my_id),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'name', m.name, 'look', m.look, 'teamId', m.team_id,
        'isCaptain', m.is_captain, 'battles', m.battles, 'manual', m.manual) order by m.joined_at, m.id)
      from dominacao.members m where m.room_id = room.id), '[]'),
    'teams', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'slot', t.slot, 'name', t.factory_name, 'model', t.factory_model,
        'background', t.factory_background, 'ready', t.ready, 'balance', t.balance) order by t.slot)
      from dominacao.teams t where t.room_id = room.id), '[]'),
    'roundTeams', coalesce((select jsonb_agg(jsonb_build_object(
        'teamId', rt.team_id, 'startBalance', rt.start_balance, 'representativeId', rt.representative_id,
        'battlePlace', rt.battle_place, 'playPosition', rt.play_position, 'caseNumber', rt.case_number,
        'blocked', rt.blocked, 'bonus', rt.bonus) order by rt.play_position nulls last, rt.team_id)
      from dominacao.round_teams rt where rt.room_id = room.id and rt.round_number = room.round_number), '[]'),
    'cases', coalesce((select jsonb_agg(jsonb_build_object(
        'number', c.number, 'state', c.state, 'openedRound', c.opened_round,
        'kind', c.revealed_kind, 'amount', c.revealed_amount) order by c.number)
      from dominacao.cases c where c.room_id = room.id), '[]'),
    'powers', coalesce((select jsonb_agg(jsonb_build_object(
        'teamId', p.team_id, 'category', p.category, 'power', p.power, 'targetTeamId', p.target_team_id)
        order by p.seq)
      from dominacao.power_uses p where p.room_id = room.id and p.round_number = room.round_number), '[]'),
    'bonusCardsUsed', jsonb_build_object(
      'plus2', (select count(*) from dominacao.power_uses p where p.room_id = room.id and p.power = 'plus2'),
      'plus4', (select count(*) from dominacao.power_uses p where p.room_id = room.id and p.power = 'plus4')),
    'spy', coalesce((select jsonb_agg(jsonb_build_object('teamId', s.team_id, 'status', s.status))
      from dominacao.spy_status(room.id, room.round_number) s), '[]'),
    'settlement', case when room.stage in ('interference', 'review') then
      coalesce((select jsonb_agg(jsonb_build_object(
          'teamId', s.team_id, 'startBalance', s.start_balance, 'caseNumber', s.case_number,
          'caseKind', s.case_kind, 'caseAmount', s.case_amount, 'delta', s.delta, 'effective', s.effective,
          'blocked', s.blocked, 'bonus', s.bonus, 'finalBalance', s.final_balance))
        from dominacao.settlement(room.id, room.round_number) s), '[]') end,
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
        'round', p.round_number, 'teamId', p.team_id, 'startBalance', p.start_balance,
        'caseNumber', p.case_number, 'caseKind', p.case_kind, 'caseAmount', p.case_amount,
        'delta', p.delta, 'effective', p.effective, 'blocked', p.blocked, 'bonus', p.bonus,
        'finalBalance', p.final_balance) order by p.round_number, p.team_id)
      from dominacao.payments p where p.room_id = room.id), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'revision', e.revision, 'round', e.round_number, 'type', e.type, 'data', e.data,
        'at', e.created_at) order by e.id desc)
      from (select ev.id, ev.revision, ev.round_number, ev.type, ev.data, ev.created_at
            from dominacao.events ev where ev.room_id = room.id order by ev.id desc limit 60) e), '[]')
  );
end;
$$;

-- Funções novas nascem abertas: revoga e libera uma a uma.
revoke execute on function
  dominacao.manual_captain(uuid, uuid),
  dominacao.cmd_add_manual(dominacao.rooms, dominacao.members, jsonb),
  dominacao.cmd_edit_manual(dominacao.rooms, dominacao.members, jsonb),
  dominacao.spy_as(dominacao.rooms, dominacao.members, int, uuid),
  dominacao.spy_for(uuid, uuid, int),
  dominacao.manual_spies(uuid),
  public.dc_spy_for(uuid, uuid, int),
  public.dc_manual_spies(uuid)
from public, anon, authenticated;

grant execute on function
  dominacao.spy_for(uuid, uuid, int),
  dominacao.manual_spies(uuid),
  public.dc_spy_for(uuid, uuid, int),
  public.dc_manual_spies(uuid)
to authenticated;
