-- Runs the server replayed and accepted. Facts, because the numbers come from the replay.
select
    event_id,
    run_id,
    occurred_at,
    occurred_date,
    ranked,
    score,
    wave,
    ticks,
    thrust_ticks,
    fire_ticks,
    turn_ticks,
    replay_ms,
    bot_score
from {{ ref('stg_events') }}
where kind = 'run_verified'
