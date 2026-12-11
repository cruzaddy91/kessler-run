-- Each kind carries its own fields and none of the other's. A mismatch means a producer bug.
select event_id
from {{ ref('stg_events') }}
where (kind = 'client_event'
       and (event_name is null or run_id is not null or score is not null))
   or (kind = 'run_verified'
       and (run_id is null or ranked is null or score is null or event_name is not null or screen is not null))
   or (event_name = 'screen_view' and screen is null)
   or (event_name = 'run_start' and mode is null)
   or (event_name = 'submit_failed' and code is null)
