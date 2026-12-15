-- =====================================================================
-- Premios Gerenciales Claro Honduras 2026
-- Script para Supabase (SQL Editor). Se puede ejecutar más de una vez.
-- Crea tablas propias con prefijo "premios_" sin tocar las existentes.
-- IMPORTANTE: antes de ejecutar, reemplace __CLAVE_PANEL__ (al final) por la clave
-- del enlace secreto del panel. No suba a GitHub el script con la clave real.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Tablas
-- ---------------------------------------------------------------------
create table if not exists public.premios_juegos (
  id                  uuid primary key default gen_random_uuid(),
  codigo              text not null unique,
  estado              text not null default 'lobby'
                      check (estado in ('lobby','votando','cerrada','revelado','empate','empate_final','final')),
  categoria_actual    int,
  ronda               int not null default 0,
  es_desempate        boolean not null default false,
  candidatos          uuid[],
  ronda_inicio        timestamptz,
  ronda_segundos      int not null default 45,
  segundos_votacion   int not null default 45,
  segundos_desempate  int not null default 30,
  votos_ronda         int not null default 0,
  resultados          jsonb,
  ganador_id          uuid,
  creado              timestamptz not null default now()
);

create table if not exists public.premios_jugadores (
  id          uuid primary key default gen_random_uuid(),
  juego_id    uuid not null references public.premios_juegos(id) on delete cascade,
  nombre      text not null,
  nombre_norm text not null,
  activo      boolean not null default true,
  creado      timestamptz not null default now()
);
create unique index if not exists premios_jugadores_nombre_activo
  on public.premios_jugadores (juego_id, nombre_norm) where activo;

create table if not exists public.premios_tokens (
  jugador_id uuid primary key references public.premios_jugadores(id) on delete cascade,
  token      uuid not null unique default gen_random_uuid()
);

create table if not exists public.premios_admin (
  juego_id uuid primary key references public.premios_juegos(id) on delete cascade,
  pin_hash text not null
);

create table if not exists public.premios_categorias (
  juego_id    uuid not null references public.premios_juegos(id) on delete cascade,
  orden       int  not null,
  emoji       text not null,
  nombre      text not null,
  descripcion text not null,
  primary key (juego_id, orden)
);

create table if not exists public.premios_votos (
  id              bigserial primary key,
  juego_id        uuid not null references public.premios_juegos(id) on delete cascade,
  ronda           int  not null,
  categoria_orden int  not null,
  votante_id      uuid not null references public.premios_jugadores(id) on delete cascade,
  votado_id       uuid not null references public.premios_jugadores(id) on delete cascade,
  creado          timestamptz not null default now(),
  unique (juego_id, ronda, votante_id)
);

create table if not exists public.premios_ganadores (
  juego_id        uuid not null references public.premios_juegos(id) on delete cascade,
  categoria_orden int  not null,
  jugador_id      uuid references public.premios_jugadores(id) on delete set null,
  nombre          text not null,
  votos           int  not null default 0,
  decidido_por    text not null default 'votos',
  creado          timestamptz not null default now(),
  primary key (juego_id, categoria_orden)
);

-- ---------------------------------------------------------------------
-- Seguridad: lectura pública solo de lo necesario; escritura solo por funciones
-- Los votos individuales (quién votó por quién) NO son legibles.
-- ---------------------------------------------------------------------
alter table public.premios_juegos     enable row level security;
alter table public.premios_jugadores  enable row level security;
alter table public.premios_tokens     enable row level security;
alter table public.premios_admin      enable row level security;
alter table public.premios_categorias enable row level security;
alter table public.premios_votos      enable row level security;
alter table public.premios_ganadores  enable row level security;

drop policy if exists premios_lectura on public.premios_juegos;
create policy premios_lectura on public.premios_juegos     for select to anon, authenticated using (true);
drop policy if exists premios_lectura on public.premios_jugadores;
create policy premios_lectura on public.premios_jugadores  for select to anon, authenticated using (true);
drop policy if exists premios_lectura on public.premios_categorias;
create policy premios_lectura on public.premios_categorias for select to anon, authenticated using (true);
drop policy if exists premios_lectura on public.premios_ganadores;
create policy premios_lectura on public.premios_ganadores  for select to anon, authenticated using (true);

revoke insert, update, delete, truncate on
  public.premios_juegos, public.premios_jugadores, public.premios_categorias, public.premios_ganadores
  from anon, authenticated;
revoke all on public.premios_tokens, public.premios_admin, public.premios_votos from anon, authenticated;

-- Tiempo real
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['premios_juegos','premios_jugadores','premios_ganadores'] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;
      end;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Funciones auxiliares
-- ---------------------------------------------------------------------
create or replace function public.premios_norm(t text)
returns text language sql immutable as $$
  select translate(lower(regexp_replace(trim(coalesce(t,'')), '\s+', ' ', 'g')),
                   'áéíóúüñàèìòù', 'aeiouunaeiou')
$$;

create or replace function public.premios_ahora()
returns timestamptz language sql stable as $$ select now() $$;

create or replace function public.premios_admin_id(p_codigo text, p_pin text)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_hash text;
begin
  select g.id, a.pin_hash into v_id, v_hash
    from premios_juegos g join premios_admin a on a.juego_id = g.id
   where g.codigo = p_codigo;
  if v_id is null or v_hash <> crypt(coalesce(p_pin, ''), v_hash) then
    perform pg_sleep(1);
    raise exception 'PIN_INVALIDO';
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Funciones de los gerentes
-- ---------------------------------------------------------------------
create or replace function public.premios_unirse(p_codigo text, p_nombre text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_juego premios_juegos; v_nombre text; v_id uuid; v_token uuid;
begin
  v_nombre := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  if length(v_nombre) < 2 or length(v_nombre) > 40 then raise exception 'NOMBRE_INVALIDO'; end if;
  select * into v_juego from premios_juegos where codigo = p_codigo;
  if not found then raise exception 'JUEGO_NO_EXISTE'; end if;
  if v_juego.estado = 'final' then raise exception 'JUEGO_TERMINADO'; end if;
  if (select count(*) from premios_jugadores where juego_id = v_juego.id and activo) >= 60 then
    raise exception 'SALA_LLENA';
  end if;
  begin
    insert into premios_jugadores (juego_id, nombre, nombre_norm)
    values (v_juego.id, v_nombre, premios_norm(v_nombre)) returning id into v_id;
  exception when unique_violation then
    raise exception 'NOMBRE_DUPLICADO';
  end;
  insert into premios_tokens (jugador_id) values (v_id) returning token into v_token;
  return json_build_object('jugador_id', v_id, 'nombre', v_nombre, 'token', v_token);
end $$;

create or replace function public.premios_yo(p_token uuid)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v record;
begin
  select j.id, j.nombre, j.activo, j.juego_id, g.ronda into v
    from premios_tokens t
    join premios_jugadores j on j.id = t.jugador_id
    join premios_juegos g on g.id = j.juego_id
   where t.token = p_token;
  if not found then return null; end if;
  return json_build_object(
    'id', v.id, 'nombre', v.nombre, 'activo', v.activo, 'juego_id', v.juego_id,
    'ya_voto', exists (select 1 from premios_votos where votante_id = v.id and juego_id = v.juego_id and ronda = v.ronda));
end $$;

create or replace function public.premios_votar(p_token uuid, p_votado uuid)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_yo premios_jugadores; v_j premios_juegos; v_votos int; v_activos int;
begin
  select j.* into v_yo from premios_tokens t join premios_jugadores j on j.id = t.jugador_id where t.token = p_token;
  if not found or not v_yo.activo then raise exception 'JUGADOR_INVALIDO'; end if;
  select * into v_j from premios_juegos where id = v_yo.juego_id for update;
  if v_j.estado <> 'votando' then raise exception 'VOTACION_CERRADA'; end if;
  if now() > v_j.ronda_inicio + make_interval(secs => v_j.ronda_segundos + 2) then raise exception 'TIEMPO_AGOTADO'; end if;
  if p_votado = v_yo.id then raise exception 'AUTOVOTO'; end if;
  if not exists (select 1 from premios_jugadores where id = p_votado and juego_id = v_j.id and activo) then
    raise exception 'CANDIDATO_INVALIDO';
  end if;
  if v_j.es_desempate and not (p_votado = any (coalesce(v_j.candidatos, '{}'))) then
    raise exception 'CANDIDATO_INVALIDO';
  end if;
  begin
    insert into premios_votos (juego_id, ronda, categoria_orden, votante_id, votado_id)
    values (v_j.id, v_j.ronda, v_j.categoria_actual, v_yo.id, p_votado);
  exception when unique_violation then
    raise exception 'YA_VOTASTE';
  end;
  select count(*) into v_votos   from premios_votos     where juego_id = v_j.id and ronda = v_j.ronda;
  select count(*) into v_activos from premios_jugadores where juego_id = v_j.id and activo;
  update premios_juegos
     set votos_ronda = v_votos,
         estado = case when v_votos >= v_activos then 'cerrada' else estado end
   where id = v_j.id;
  return json_build_object('ok', true);
end $$;

create or replace function public.premios_cerrar_si_vencio(p_codigo text)
returns void language sql security definer set search_path = public, extensions as $$
  update premios_juegos set estado = 'cerrada'
   where codigo = p_codigo and estado = 'votando'
     and now() >= ronda_inicio + make_interval(secs => ronda_segundos);
$$;

-- ---------------------------------------------------------------------
-- Funciones de la presentadora (requieren la clave del enlace secreto)
-- ---------------------------------------------------------------------
create or replace function public.premios_admin_login(p_codigo text, p_pin text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
begin
  perform premios_admin_id(p_codigo, p_pin);
  return true;
end $$;

create or replace function public.premios_admin_iniciar(p_codigo text, p_pin text, p_orden int)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  if not exists (select 1 from premios_categorias where juego_id = v_id and orden = p_orden) then
    raise exception 'CATEGORIA_INVALIDA';
  end if;
  if (select count(*) from premios_jugadores where juego_id = v_id and activo) < 2 then
    raise exception 'POCOS_JUGADORES';
  end if;
  delete from premios_ganadores where juego_id = v_id and categoria_orden = p_orden;
  update premios_juegos
     set estado = 'votando', categoria_actual = p_orden, ronda = ronda + 1,
         es_desempate = false, candidatos = null, ronda_inicio = now(),
         ronda_segundos = segundos_votacion, votos_ronda = 0, resultados = null, ganador_id = null
   where id = v_id;
end $$;

create or replace function public.premios_admin_cerrar(p_codigo text, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  update premios_juegos set estado = 'cerrada' where id = v_id and estado = 'votando';
end $$;

create or replace function public.premios_admin_revelar(p_codigo text, p_pin text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_j premios_juegos; v_res jsonb; v_max int; v_top uuid[]; v_nombre text;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  select * into v_j from premios_juegos where id = v_id for update;
  if v_j.estado <> 'cerrada' then raise exception 'ESTADO_INVALIDO'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('jugador_id', x.votado_id, 'nombre', x.nombre, 'votos', x.n)
                            order by x.n desc, x.nombre), '[]'::jsonb),
         max(x.n)
    into v_res, v_max
    from (select v.votado_id, p.nombre, count(*)::int as n
            from premios_votos v join premios_jugadores p on p.id = v.votado_id
           where v.juego_id = v_id and v.ronda = v_j.ronda
           group by v.votado_id, p.nombre) x;

  if v_max is null then raise exception 'SIN_VOTOS'; end if;

  select array_agg(y.votado_id) into v_top
    from (select votado_id, count(*)::int as n from premios_votos
           where juego_id = v_id and ronda = v_j.ronda group by votado_id) y
   where y.n = v_max;

  if array_length(v_top, 1) = 1 then
    select nombre into v_nombre from premios_jugadores where id = v_top[1];
    insert into premios_ganadores (juego_id, categoria_orden, jugador_id, nombre, votos, decidido_por)
    values (v_id, v_j.categoria_actual, v_top[1], v_nombre, v_max,
            case when v_j.es_desempate then 'desempate' else 'votos' end)
    on conflict (juego_id, categoria_orden) do update
      set jugador_id = excluded.jugador_id, nombre = excluded.nombre, votos = excluded.votos,
          decidido_por = excluded.decidido_por, creado = now();
    update premios_juegos set estado = 'revelado', resultados = v_res, ganador_id = v_top[1] where id = v_id;
  else
    update premios_juegos
       set estado = case when v_j.es_desempate then 'empate_final' else 'empate' end,
           resultados = v_res, candidatos = v_top
     where id = v_id;
  end if;
  return v_res::json;
end $$;

create or replace function public.premios_admin_desempate(p_codigo text, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  update premios_juegos
     set estado = 'votando', ronda = ronda + 1, es_desempate = true, ronda_inicio = now(),
         ronda_segundos = segundos_desempate, votos_ronda = 0, resultados = null, ganador_id = null
   where id = v_id and estado = 'empate';
  if not found then raise exception 'ESTADO_INVALIDO'; end if;
end $$;

create or replace function public.premios_admin_elegir(p_codigo text, p_pin text, p_jugador uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_j premios_juegos; v_nombre text; v_votos int;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  select * into v_j from premios_juegos where id = v_id for update;
  if v_j.estado not in ('empate', 'empate_final') or not (p_jugador = any (coalesce(v_j.candidatos, '{}'))) then
    raise exception 'ESTADO_INVALIDO';
  end if;
  select nombre into v_nombre from premios_jugadores where id = p_jugador;
  select coalesce(max((e->>'votos')::int), 0) into v_votos
    from jsonb_array_elements(coalesce(v_j.resultados, '[]'::jsonb)) e
   where (e->>'jugador_id')::uuid = p_jugador;
  insert into premios_ganadores (juego_id, categoria_orden, jugador_id, nombre, votos, decidido_por)
  values (v_id, v_j.categoria_actual, p_jugador, v_nombre, v_votos, 'presentadora')
  on conflict (juego_id, categoria_orden) do update
    set jugador_id = excluded.jugador_id, nombre = excluded.nombre, votos = excluded.votos,
        decidido_por = excluded.decidido_por, creado = now();
  update premios_juegos set estado = 'revelado', ganador_id = p_jugador where id = v_id;
end $$;

create or replace function public.premios_admin_final(p_codigo text, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  update premios_juegos set estado = 'final' where id = v_id;
end $$;

create or replace function public.premios_admin_renombrar(p_codigo text, p_pin text, p_jugador uuid, p_nombre text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid; v_nombre text;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  v_nombre := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  if length(v_nombre) < 2 or length(v_nombre) > 40 then raise exception 'NOMBRE_INVALIDO'; end if;
  begin
    update premios_jugadores set nombre = v_nombre, nombre_norm = premios_norm(v_nombre)
     where id = p_jugador and juego_id = v_id;
  exception when unique_violation then
    raise exception 'NOMBRE_DUPLICADO';
  end;
  update premios_ganadores set nombre = v_nombre where juego_id = v_id and jugador_id = p_jugador;
end $$;

create or replace function public.premios_admin_quitar(p_codigo text, p_pin text, p_jugador uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  update premios_jugadores set activo = false where id = p_jugador and juego_id = v_id;
end $$;

create or replace function public.premios_admin_reiniciar(p_codigo text, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_id uuid;
begin
  v_id := premios_admin_id(p_codigo, p_pin);
  delete from premios_votos     where juego_id = v_id;
  delete from premios_ganadores where juego_id = v_id;
  delete from premios_jugadores where juego_id = v_id;
  update premios_juegos
     set estado = 'lobby', categoria_actual = null, ronda = 0, es_desempate = false, candidatos = null,
         ronda_inicio = null, ronda_segundos = segundos_votacion, votos_ronda = 0,
         resultados = null, ganador_id = null
   where id = v_id;
end $$;

-- Permisos de ejecución
revoke all on function public.premios_admin_id(text, text) from public, anon, authenticated;
grant execute on function
  public.premios_ahora(),
  public.premios_unirse(text, text),
  public.premios_yo(uuid),
  public.premios_votar(uuid, uuid),
  public.premios_cerrar_si_vencio(text),
  public.premios_admin_login(text, text),
  public.premios_admin_iniciar(text, text, int),
  public.premios_admin_cerrar(text, text),
  public.premios_admin_revelar(text, text),
  public.premios_admin_desempate(text, text),
  public.premios_admin_elegir(text, text, uuid),
  public.premios_admin_final(text, text),
  public.premios_admin_renombrar(text, text, uuid, text),
  public.premios_admin_quitar(text, text, uuid),
  public.premios_admin_reiniciar(text, text)
to anon, authenticated;

-- ---------------------------------------------------------------------
-- Datos iniciales: juego, clave del panel y las 8 categorías
-- ---------------------------------------------------------------------
insert into public.premios_juegos (codigo) values ('GERENCIA2026') on conflict (codigo) do nothing;

insert into public.premios_admin (juego_id, pin_hash)
select id, extensions.crypt('__CLAVE_PANEL__', extensions.gen_salt('bf'))
  from public.premios_juegos where codigo = 'GERENCIA2026'
on conflict (juego_id) do update set pin_hash = excluded.pin_hash;

insert into public.premios_categorias (juego_id, orden, emoji, nombre, descripcion)
select g.id, c.orden, c.emoji, c.nombre, c.descripcion
  from public.premios_juegos g,
       (values
         (1, '🔥', 'El gerente más intenso',            'Lo quiere todo "para ayer".'),
         (2, '📚', 'El más estudioso',                  'El primero en terminar los cursos y sacar los certificados.'),
         (3, '🎙️', 'El rey o la reina de los audios',   'Sus audios duran más de dos minutos.'),
         (4, '⏰', '"Dame 5 minutitos"',                'Sus 5 minutos siempre terminan siendo una hora.'),
         (5, '🦉', 'El búho del correo',                'Responde correos a medianoche o en fin de semana.'),
         (6, '🎉', 'El alma de la fiesta',              'Anima cualquier reunión.'),
         (7, '🛟', 'El salvavidas',                     'A quien todos llaman cuando hay un problema.'),
         (8, '💖', 'El corazón del equipo',             'Siempre está pendiente de los demás.')
       ) as c(orden, emoji, nombre, descripcion)
 where g.codigo = 'GERENCIA2026'
on conflict (juego_id, orden) do update
  set emoji = excluded.emoji, nombre = excluded.nombre, descripcion = excluded.descripcion;
