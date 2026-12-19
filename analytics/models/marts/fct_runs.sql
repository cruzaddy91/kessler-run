-- One row per verified run, with lengths in seconds and input shares of the run's own ticks.
select
    run_id,
    occurred_at,
    occurred_date,
    ranked,
    score,
    wave,
    ticks,
    cast(ticks as double) / 60 as seconds,
    cast(thrust_ticks as double) / ticks as thrust_share,
    cast(fire_ticks as double) / ticks as fire_share,
    cast(turn_ticks as double) / ticks as turn_share,
    replay_ms,
    bot_score,
    -- Null when the run had too little input to judge, or was recorded before Phase 4d.
    bot_score >= {{ var('bot_flag_at') }} as bot_flagged
from {{ ref('stg_verified_runs') }}
