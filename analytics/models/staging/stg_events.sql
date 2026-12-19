-- Every lake row once. Firehose delivers at least once, so a record can arrive twice with the same
-- event_id; keep the first. Adds a real timestamp and its UTC day.
with source as (
    select * from {{ source('lake', 'events') }}
),

ranked as (
    select
        *,
        row_number() over (partition by event_id order by occurred_ms) as delivery_rank
    from source
)

select
    event_id,
    schema_version,
    kind,
    {{ epoch_ms_to_ts('occurred_ms') }} as occurred_at,
    cast({{ epoch_ms_to_ts('occurred_ms') }} as date) as occurred_date,
    event_name,
    screen,
    mode,
    code,
    run_id,
    ranked,
    score,
    wave,
    ticks,
    thrust_ticks,
    fire_ticks,
    turn_ticks,
    replay_ms,
    bot_score
from ranked
where delivery_rank = 1
