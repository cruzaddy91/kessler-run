-- One row per UTC day that has any activity: verified runs and what the browser reported.
with runs as (
    select
        occurred_date,
        count(*) as runs,
        sum(case when ranked then 1 else 0 end) as ranked_runs,
        avg(cast(score as double)) as average_score,
        max(score) as best_score,
        avg(cast(wave as double)) as average_wave,
        sum(ticks) as total_ticks
    from {{ ref('fct_runs') }}
    group by occurred_date
),

events as (
    select
        occurred_date,
        sum(case when event_name = 'screen_view' then 1 else 0 end) as screen_views,
        sum(case when event_name = 'run_start' then 1 else 0 end) as run_starts,
        sum(case when event_name = 'submit_failed' then 1 else 0 end) as submit_failures
    from {{ ref('stg_client_events') }}
    group by occurred_date
),

days as (
    select occurred_date from runs
    union
    select occurred_date from events
)

select
    days.occurred_date,
    coalesce(runs.runs, 0) as runs,
    coalesce(runs.ranked_runs, 0) as ranked_runs,
    runs.average_score,
    runs.best_score,
    runs.average_wave,
    coalesce(runs.total_ticks, 0) as total_ticks,
    coalesce(events.screen_views, 0) as screen_views,
    coalesce(events.run_starts, 0) as run_starts,
    coalesce(events.submit_failures, 0) as submit_failures
from days
left join runs on runs.occurred_date = days.occurred_date
left join events on events.occurred_date = days.occurred_date
