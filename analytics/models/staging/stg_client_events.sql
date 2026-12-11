-- What the browser reported. Claims, not facts: the server never checked them.
select
    event_id,
    occurred_at,
    occurred_date,
    event_name,
    screen,
    mode,
    code
from {{ ref('stg_events') }}
where kind = 'client_event'
