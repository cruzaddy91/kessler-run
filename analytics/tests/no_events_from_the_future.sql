-- The server clock stamps every record, so a timestamp more than a day ahead means a clock fault.
select event_id
from {{ ref('stg_events') }}
where occurred_at > cast(current_timestamp as timestamp) + interval '1' day
