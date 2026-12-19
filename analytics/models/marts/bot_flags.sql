-- One row per UTC day with verified runs: how many could be judged, and how many of those were flagged.
select
    occurred_date,
    count(*) as runs,
    count(bot_score) as judged_runs,
    sum(case when bot_flagged then 1 else 0 end) as flagged_runs,
    cast(sum(case when bot_flagged then 1 else 0 end) as double) / nullif(count(bot_score), 0) as flag_rate
from {{ ref('fct_runs') }}
group by occurred_date
