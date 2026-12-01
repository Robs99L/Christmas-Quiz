-- Only sanitized live state is readable from the browser. All writes use RPCs.
create schema if not exists quiz_private;
create extension if not exists pgcrypto with schema extensions;
revoke all on schema quiz_private from public, anon, authenticated;
alter default privileges in schema quiz_private revoke execute on functions from public;

create table if not exists quiz_private.settings (
  id boolean primary key default true check (id),
  session_id uuid not null default gen_random_uuid(),
  title text not null default 'OPS & PXP Christmas Quiz 2026',
  phase text not null default 'lobby' check (phase in ('lobby','question','locked','reveal','ranking')),
  position integer not null default 0 check (position between 0 and 13),
  deadline timestamptz,
  finalists uuid[] not null default '{}',
  player_url text not null default '',
  qr_url text,
  config_hash text not null default '',
  password_hash text not null default ''
);
insert into quiz_private.settings(id) values (true) on conflict do nothing;
create table if not exists quiz_private.questions (
  id text primary key, position integer not null unique check (position between 1 and 13),
  body jsonb not null, revealed boolean not null default false
);
create table if not exists quiz_private.players (
  id uuid primary key default gen_random_uuid(), token_hash text not null unique,
  name text not null check (char_length(name) between 1 and 40),
  team text not null check (team in ('Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services','OPS-Operations Efficiency','OPS-IE&P')),
  joined_at timestamptz not null default clock_timestamp(), points integer not null default 0
);
create table if not exists quiz_private.answers (
  question_id text not null references quiz_private.questions(id),
  player_id uuid not null references quiz_private.players(id) on delete cascade,
  value jsonb not null, submitted_at timestamptz not null default clock_timestamp(),
  manual_correct boolean, correct boolean, points integer not null default 0,
  estimate_rank integer, difference numeric,
  primary key (question_id, player_id)
);
create table if not exists quiz_private.admin_sessions (
  token_hash text primary key, expires_at timestamptz not null
);
create table if not exists quiz_private.rate_limits (
  bucket text primary key, attempts integer not null, expires_at timestamptz not null
);
create table if not exists public.quiz_live (
  id boolean primary key default true check (id),
  control_revision bigint not null default 0,
  snapshot jsonb not null default '{}'
);
insert into public.quiz_live(id) values (true) on conflict do nothing;
alter table public.quiz_live enable row level security;
drop policy if exists quiz_read_live on public.quiz_live;
create policy quiz_read_live on public.quiz_live for select to anon, authenticated using (true);
revoke all on public.quiz_live from anon, authenticated;
grant select on public.quiz_live to anon, authenticated;
alter table quiz_private.settings enable row level security;
alter table quiz_private.questions enable row level security;
alter table quiz_private.players enable row level security;
alter table quiz_private.answers enable row level security;
alter table quiz_private.admin_sessions enable row level security;
alter table quiz_private.rate_limits enable row level security;

create or replace function quiz_private.hash(p_token text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex');
$$;
create or replace function quiz_private.failure(p_message text, p_status integer default 400) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('error',p_message,'status',p_status);
$$;
create or replace function quiz_private.normalized(p_text text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(normalize(p_text, NFKC)), '\s+', ' ', 'g'));
$$;
create or replace function quiz_private.is_admin(p_token text) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from quiz_private.admin_sessions where token_hash=quiz_private.hash(p_token) and expires_at>clock_timestamp());
$$;
create or replace function quiz_private.is_player(p_id uuid,p_token text) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from quiz_private.players where id=p_id and token_hash=quiz_private.hash(p_token));
$$;
create or replace function quiz_private.throttled(p_action text,p_limit integer,p_seconds integer) returns boolean
language plpgsql set search_path = '' as $$
declare v_ip text; v_count integer;
begin
  v_ip := coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-forwarded-for','unknown');
  insert into quiz_private.rate_limits as r(bucket,attempts,expires_at)
  values(p_action||':'||v_ip,1,clock_timestamp()+make_interval(secs=>p_seconds))
  on conflict(bucket) do update set
    attempts=case when r.expires_at<=clock_timestamp() then 1 else r.attempts+1 end,
    expires_at=case when r.expires_at<=clock_timestamp() then excluded.expires_at else r.expires_at end
  returning attempts into v_count;
  return v_count>p_limit;
end;
$$;
create or replace function quiz_private.player_rows() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'team',team,'points',points,'rank',r) order by points desc,name,id),'[]')
  from (select p.*,rank() over(order by points desc) r from quiz_private.players p) t;
$$;
create or replace function quiz_private.team_rows() returns jsonb
language sql stable set search_path = '' as $$
  with names as (
    select name, ord from unnest(array['Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services','OPS-Operations Efficiency','OPS-IE&P']) with ordinality t(name,ord)
  ), totals as (
    select n.name,n.ord,count(p.id)::integer count,coalesce(sum(p.points),0)::integer total,
      case when count(p.id)=0 then 0::numeric else sum(p.points)::numeric/count(p.id) end average
    from names n left join quiz_private.players p on p.team=n.name group by n.name,n.ord
  ), ranked as (select *,rank() over(order by average desc) r from totals)
  select jsonb_agg(jsonb_build_object('name',name,'count',count,'total',total,'average',average,'rank',r) order by average desc,ord) from ranked;
$$;
create or replace function quiz_private.results(p_question text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'playerId',a.player_id,'name',p.name,'team',p.team,'value',a.value,
    'rank',a.estimate_rank,'difference',a.difference,'points',a.points,'correct',a.correct
  )) order by a.estimate_rank,a.player_id),'[]')
  from quiz_private.answers a join quiz_private.players p on p.id=a.player_id where a.question_id=p_question;
$$;
create or replace function quiz_private.snapshot() returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_players jsonb; v_results jsonb;
begin
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  v_players:=quiz_private.player_rows();
  v_results:=case when q.revealed and q.body->>'type' in ('number','tiebreaker') then quiz_private.results(q.id) else '[]'::jsonb end;
  return jsonb_build_object(
    'sessionId',s.session_id,'title',s.title,'phase',s.phase,'questionNumber',s.position,'regularQuestionCount',12,
    'question',case when q.id is null then null when q.revealed then q.body-'acceptedAnswers' else q.body-array['correctAnswer','acceptedAnswers','explanation'] end,
    'deadline',case when s.deadline is null then null else floor(extract(epoch from s.deadline)*1000) end,
    'serverTime',floor(extract(epoch from clock_timestamp())*1000),
    'playerCount',jsonb_array_length(v_players),'answerCount',(select count(*) from quiz_private.answers where question_id=q.id),
    'eligibleCount',case when q.body->>'type'='tiebreaker' then cardinality(s.finalists) else jsonb_array_length(v_players) end,
    'teams',quiz_private.team_rows(),
    'topPlayers',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(v_players) limit 10) t),
    'correctCount',case when q.revealed then (select count(*) from quiz_private.answers where question_id=q.id and (correct or points>0)) else null end,
    'estimateResults',(select coalesce(jsonb_agg(value),'[]') from (select value from jsonb_array_elements(v_results) limit 10) t),
    'qrUrl',s.qr_url,'playerUrl',s.player_url
  );
end;
$$;
create or replace function quiz_private.publish(p_control boolean default false) returns void
language sql set search_path = '' as $$
  update public.quiz_live set snapshot=quiz_private.snapshot(),control_revision=control_revision+case when p_control then 1 else 0 end where id;
$$;
create or replace function quiz_private.expire() returns void
language plpgsql set search_path = '' as $$
begin
  if exists(select 1 from quiz_private.settings where id and phase='question' and deadline<=clock_timestamp()) then
    perform 1 from quiz_private.settings where id for update;
    update quiz_private.settings set phase='locked' where id and phase='question' and deadline<=clock_timestamp();
    if found then perform quiz_private.publish(true); end if;
  end if;
end;
$$;
create or replace function quiz_private.score(p_question text) returns void
language plpgsql set search_path = '' as $$
declare q jsonb;
begin
  select body into q from quiz_private.questions where id=p_question;
  if q->>'type' in ('number','tiebreaker') then
    with ranked as (
      select player_id,abs((value#>>'{}')::numeric-(q->>'correctAnswer')::numeric) d,
        rank() over(order by abs((value#>>'{}')::numeric-(q->>'correctAnswer')::numeric)) r
      from quiz_private.answers where question_id=p_question
    ) update quiz_private.answers a set estimate_rank=t.r,difference=t.d,
      points=case when q->>'type'='tiebreaker' then 0 else greatest(0,6-t.r)::integer end,correct=null
      from ranked t where a.question_id=p_question and a.player_id=t.player_id;
  else
    update quiz_private.answers a set correct=case when q->>'type'='multiple-choice' then a.value=q->'correctAnswer'
      else coalesce(a.manual_correct,exists(select 1 from jsonb_array_elements(jsonb_build_array(q->'correctAnswer')||coalesce(q->'acceptedAnswers','[]')) candidate(value)
        where quiz_private.normalized(candidate.value#>>'{}')=quiz_private.normalized(a.value#>>'{}'))) end
      where a.question_id=p_question;
    update quiz_private.answers set points=case when correct then case when q->>'type'='text' then 5 else 3 end else 0 end where question_id=p_question;
  end if;
  update quiz_private.players p set points=coalesce((select sum(a.points) from quiz_private.answers a
    join quiz_private.questions q on q.id=a.question_id and q.revealed where a.player_id=p.id),0) where true;
end;
$$;
create or replace function quiz_private.admin_snapshot() returns jsonb
language plpgsql stable set search_path = '' as $$
declare s quiz_private.settings; q jsonb; v_questions jsonb; v_answers jsonb;
begin
  select * into s from quiz_private.settings where id;
  select body into q from quiz_private.questions where position=s.position;
  select coalesce(jsonb_agg(body||jsonb_build_object('revealed',revealed,'answered',(select count(*) from quiz_private.answers a where a.question_id=t.id)) order by position),'[]')
    into v_questions from quiz_private.questions t;
  select coalesce(jsonb_agg(jsonb_build_object('playerId',a.player_id,'value',a.value,'override',a.manual_correct,
    'submittedAt',floor(extract(epoch from a.submitted_at)*1000),'name',p.name,'team',p.team) order by submitted_at),'[]')
    into v_answers from quiz_private.answers a join quiz_private.players p on p.id=a.player_id where a.question_id=q->>'id';
  return quiz_private.snapshot()||jsonb_build_object('question',q,'players',quiz_private.player_rows(),'questions',v_questions,'answers',v_answers,'finalists',to_jsonb(s.finalists));
end;
$$;

create or replace function public.quiz_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform quiz_private.expire();
  return (select snapshot||jsonb_build_object('serverTime',floor(extract(epoch from clock_timestamp())*1000)) from public.quiz_live where id);
end;
$$;
create or replace function public.quiz_join(p_name text,p_team text,p_join_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; v_id uuid; v_name text;
begin
  if p_join_token is null or p_join_token!~'^[a-f0-9]{64}$' then return quiz_private.failure('Invalid registration token.'); end if;
  perform 1 from quiz_private.settings where id for update;
  select * into s from quiz_private.settings where id;
  select id into v_id from quiz_private.players where token_hash=quiz_private.hash(p_join_token);
  if v_id is not null then return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id); end if;
  if s.phase<>'lobby' then return quiz_private.failure('Registration is closed. Registered players can still reconnect.',409); end if;
  v_name:=regexp_replace(btrim(p_name),'\s+',' ','g');
  if v_name is null or char_length(v_name) not between 1 and 40 or v_name~'[[:cntrl:]]' then return quiz_private.failure('Please enter a name with 1 to 40 characters.'); end if;
  if p_team is null or not(p_team=any(array['Polarix','OPS-Procurement','OPS-Production','OPS-Supply Chain','OPS-Services','OPS-Operations Efficiency','OPS-IE&P'])) then return quiz_private.failure('Please select exactly one of the seven teams.'); end if;
  if (select count(*) from quiz_private.players)>=300 then return quiz_private.failure('Registration is full. Please contact the host.',409); end if;
  if quiz_private.throttled('join',350,60) then return quiz_private.failure('Too many attempts. Please try again later.',429); end if;
  insert into quiz_private.players(name,team,token_hash) values(v_name,p_team,quiz_private.hash(p_join_token)) returning id into v_id;
  perform quiz_private.publish();
  return jsonb_build_object('id',v_id,'token',p_join_token,'sessionId',s.session_id);
end;
$$;
create or replace function public.quiz_me(p_player_id uuid,p_player_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; p quiz_private.players; a quiz_private.answers; v_rank bigint;
begin
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  select * into p from quiz_private.players where id=p_player_id;
  select * into a from quiz_private.answers where question_id=q.id and player_id=p_player_id;
  select 1+count(*) into v_rank from quiz_private.players where points>p.points;
  return jsonb_build_object('id',p.id,'name',p.name,'team',p.team,'points',p.points,'rank',v_rank,'questionId',q.id,
    'eligible',coalesce(q.body->>'type'<>'tiebreaker',true) or p.id=any(s.finalists),
    'answer',case when a.player_id is not null then jsonb_build_object('value',a.value,'submittedAt',floor(extract(epoch from a.submitted_at)*1000)) else null end,
    'result',case when q.revealed and a.player_id is not null then jsonb_strip_nulls(jsonb_build_object('value',a.value,'points',a.points,'correct',a.correct,'rank',a.estimate_rank,'difference',a.difference)) else null end);
end;
$$;
create or replace function public.quiz_answer(p_player_id uuid,p_player_token text,p_question_id text,p_value jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q jsonb; v_old jsonb; v_text text; v_number numeric;
begin
  if not quiz_private.is_player(p_player_id,p_player_token) then return quiz_private.failure('Your player registration has expired. Please join again.',401); end if;
  perform 1 from quiz_private.settings where id for update;
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id;
  select body into q from quiz_private.questions where position=s.position;
  -- A retry can acknowledge an already saved identical answer even after locking.
  select value into v_old from quiz_private.answers where question_id=p_question_id and player_id=p_player_id;
  if found then
    if v_old=p_value then return jsonb_build_object('ok',true,'value',v_old); end if;
    return quiz_private.failure('Your answer has already been saved and cannot be changed.',409);
  end if;
  if s.phase<>'question' or q->>'id' is distinct from p_question_id or s.deadline<=clock_timestamp() then return quiz_private.failure('Answers for this question are already locked.',409); end if;
  if q->>'type'='tiebreaker' and not(p_player_id=any(s.finalists)) then return quiz_private.failure('This round is for selected finalists only.',403); end if;
  if q->>'type' in ('multiple-choice','number','tiebreaker') then
    if jsonb_typeof(p_value) is distinct from 'number' then return quiz_private.failure('Please enter a valid number.'); end if;
    v_number:=(p_value#>>'{}')::numeric;
    if abs(v_number)>9007199254740991 then return quiz_private.failure('This number is too large.'); end if;
    if q->>'type'='multiple-choice' and (v_number<>trunc(v_number) or v_number<0 or v_number>=jsonb_array_length(q->'options')) then return quiz_private.failure('Please choose a valid answer.'); end if;
  else
    v_text:=btrim(p_value#>>'{}');
    if jsonb_typeof(p_value) is distinct from 'string' or v_text is null or char_length(v_text) not between 1 and 200 then return quiz_private.failure('Please enter an answer with 1 to 200 characters.'); end if;
    p_value:=to_jsonb(v_text);
  end if;
  insert into quiz_private.answers(question_id,player_id,value) values(p_question_id,p_player_id,p_value);
  perform quiz_private.publish();
  return jsonb_build_object('ok',true,'value',p_value);
end;
$$;
create or replace function public.quiz_admin_login(p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hash text; v_token text;
begin
  if quiz_private.throttled('login',10,600) then return quiz_private.failure('Too many attempts. Please try again later.',429); end if;
  select password_hash into v_hash from quiz_private.settings where id;
  if p_password is null or v_hash='' or extensions.crypt(p_password,v_hash) is distinct from v_hash then return quiz_private.failure('The password is incorrect.',401); end if;
  delete from quiz_private.admin_sessions where expires_at<=clock_timestamp();
  v_token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into quiz_private.admin_sessions(token_hash,expires_at) values(quiz_private.hash(v_token),clock_timestamp()+interval '12 hours');
  return jsonb_build_object('token',v_token,'expiresAt',floor(extract(epoch from clock_timestamp()+interval '12 hours')*1000));
end;
$$;
create or replace function public.quiz_admin_logout(p_admin_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  delete from quiz_private.admin_sessions where token_hash=quiz_private.hash(p_admin_token);
  return jsonb_build_object('ok',true);
end;
$$;
create or replace function public.quiz_admin_state(p_admin_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not quiz_private.is_admin(p_admin_token) then return quiz_private.failure('Please sign in as the host.',401); end if;
  perform quiz_private.expire();
  return quiz_private.admin_snapshot();
end;
$$;
create or replace function public.quiz_admin_action(p_admin_token text,p_action text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s quiz_private.settings; q quiz_private.questions; v_finalists uuid[]; v_question text; v_correct boolean;
begin
  if not quiz_private.is_admin(p_admin_token) then return quiz_private.failure('Please sign in as the host.',401); end if;
  perform 1 from quiz_private.settings where id for update;
  perform quiz_private.expire();
  select * into s from quiz_private.settings where id;
  select * into q from quiz_private.questions where position=s.position;
  if p_action='next' then
    if s.phase not in ('lobby','reveal','ranking') then return quiz_private.failure('Please lock answers and reveal the answer first.',409); end if;
    if s.position>=12 then return quiz_private.failure('All twelve questions are complete. You can now start the tiebreaker.',409); end if;
    select * into q from quiz_private.questions where position=s.position+1;
    if q.id is null then return quiz_private.failure('The question bank has not been installed.',503); end if;
    update quiz_private.settings set position=s.position+1,phase='question',deadline=clock_timestamp()+make_interval(secs=>(q.body->>'durationSeconds')::integer),finalists='{}' where id;
  elsif p_action='lock' then
    if s.phase<>'question' then return quiz_private.failure('No question is currently open.',409); end if;
    update quiz_private.settings set phase='locked' where id;
  elsif p_action='reveal' then
    if s.phase not in ('locked','reveal','ranking') or q.id is null then return quiz_private.failure('Please lock answers first.',409); end if;
    update quiz_private.questions set revealed=true where id=q.id;
    perform quiz_private.score(q.id);
    update quiz_private.settings set phase='reveal' where id;
  elsif p_action='ranking' then
    if s.phase not in ('reveal','ranking') then return quiz_private.failure('Please reveal the answer first.',409); end if;
    update quiz_private.settings set phase='ranking' where id;
  elsif p_action='tiebreaker' then
    if s.position<>12 or not q.revealed or s.phase not in ('reveal','ranking') then return quiz_private.failure('The tiebreaker is available after revealing question 12.',409); end if;
    if jsonb_typeof(p_payload->'finalists') is distinct from 'array' then return quiz_private.failure('Please select at least one valid finalist.'); end if;
    begin select array_agg(distinct value::uuid) into v_finalists from jsonb_array_elements_text(p_payload->'finalists');
    exception when invalid_text_representation then return quiz_private.failure('Please select valid finalists.'); end;
    if coalesce(cardinality(v_finalists),0)=0 or exists(select 1 from unnest(v_finalists) f where not exists(select 1 from quiz_private.players where id=f)) then return quiz_private.failure('Please select at least one valid finalist.'); end if;
    select * into q from quiz_private.questions where position=13;
    update quiz_private.settings set position=13,phase='question',deadline=clock_timestamp()+make_interval(secs=>(q.body->>'durationSeconds')::integer),finalists=v_finalists where id;
  elsif p_action='review' then
    v_question:=p_payload->>'questionId';
    if s.phase not in ('locked','reveal','ranking') or not exists(select 1 from quiz_private.questions where id=v_question and body->>'type'='text') then return quiz_private.failure('Text answers can be reviewed after submissions are locked.',409); end if;
    if not(p_payload ? 'correct') or jsonb_typeof(p_payload->'correct') not in ('boolean','null') then return quiz_private.failure('Invalid answer correction.'); end if;
    v_correct:=case when jsonb_typeof(p_payload->'correct')='boolean' then (p_payload->>'correct')::boolean else null end;
    update quiz_private.answers set manual_correct=v_correct where question_id=v_question and player_id::text=p_payload->>'playerId';
    if not found then return quiz_private.failure('Invalid answer correction.'); end if;
    if exists(select 1 from quiz_private.questions where id=v_question and revealed) then perform quiz_private.score(v_question); end if;
  elsif p_action='settings' then
    if p_payload ? 'playerUrl' then
      if jsonb_typeof(p_payload->'playerUrl')<>'string' or length(p_payload->>'playerUrl')>500 or (p_payload->>'playerUrl'<>'' and p_payload->>'playerUrl'!~'^https?://[^/@]+') then return quiz_private.failure('Please enter a valid player URL.'); end if;
      update quiz_private.settings set player_url=p_payload->>'playerUrl' where id;
    end if;
    if p_payload ? 'qrDataUrl' then
      if p_payload->>'qrDataUrl' is not null and (length(p_payload->>'qrDataUrl')>1500000 or p_payload->>'qrDataUrl'!~'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$') then return quiz_private.failure('Please use a PNG, JPG or WebP file up to 1 MB.'); end if;
      update quiz_private.settings set qr_url=p_payload->>'qrDataUrl' where id;
    end if;
  elsif p_action='reset' then
    if p_payload->>'confirm' is distinct from 'RESET' then return quiz_private.failure('Please type RESET to reset the quiz.'); end if;
    delete from quiz_private.answers where true;
    delete from quiz_private.players where true;
    update quiz_private.questions set revealed=false where true;
    update quiz_private.settings set session_id=gen_random_uuid(),phase='lobby',position=0,deadline=null,finalists='{}',qr_url=null,player_url='' where id;
  else return quiz_private.failure('Unknown action.');
  end if;
  perform quiz_private.publish(true);
  return quiz_private.admin_snapshot();
end;
$$;

revoke all on all tables in schema quiz_private from public,anon,authenticated;
revoke all on all functions in schema quiz_private from public,anon,authenticated;
revoke all on function public.quiz_state(),public.quiz_join(text,text,text),public.quiz_me(uuid,text),public.quiz_answer(uuid,text,text,jsonb),public.quiz_admin_login(text),public.quiz_admin_logout(text),public.quiz_admin_state(text),public.quiz_admin_action(text,text,jsonb) from public;
grant execute on function public.quiz_state(),public.quiz_join(text,text,text),public.quiz_me(uuid,text),public.quiz_answer(uuid,text,text,jsonb),public.quiz_admin_login(text),public.quiz_admin_logout(text),public.quiz_admin_state(text),public.quiz_admin_action(text,text,jsonb) to anon,authenticated;
do $$ begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='quiz_live') then
    alter publication supabase_realtime add table public.quiz_live;
  end if;
end $$;
select quiz_private.publish(true);
notify pgrst,'reload schema';
