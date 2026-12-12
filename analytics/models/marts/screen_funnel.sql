-- Screen views per day and screen, with each screen's share of that day's views.
with views as (
    select occurred_date, screen, count(*) as views
    from {{ ref('stg_client_events') }}
    where event_name = 'screen_view'
    group by occurred_date, screen
),

totals as (
    select occurred_date, sum(views) as day_views
    from views
    group by occurred_date
)

select
    views.occurred_date,
    views.screen,
    views.views,
    cast(views.views as double) / totals.day_views as share_of_day
from views
inner join totals on totals.occurred_date = views.occurred_date
