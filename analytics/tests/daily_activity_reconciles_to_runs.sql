-- The daily table must account for every verified run, once.
select 1 as mismatch
from (
    select
        (select sum(runs) from {{ ref('daily_activity') }}) as daily_runs,
        (select count(*) from {{ ref('fct_runs') }}) as all_runs
) as t
where coalesce(t.daily_runs, 0) <> t.all_runs
