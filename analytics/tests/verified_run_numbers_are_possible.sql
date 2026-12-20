-- A verified run cannot have a negative score, no ticks, more than 20 minutes of ticks (the API's
-- cap, 72,000), a wave below 1, or held an input for more ticks than the run lasted.
-- A bot score, when there is one, is 0 to 100.
select run_id
from {{ ref('stg_verified_runs') }}
where score < 0
   or wave < 1
   or ticks < 1
   or ticks > 72000
   or thrust_ticks < 0 or thrust_ticks > ticks
   or fire_ticks < 0 or fire_ticks > ticks
   or turn_ticks < 0 or turn_ticks > ticks
   or replay_ms < 0
   or bot_score < 0 or bot_score > 100
