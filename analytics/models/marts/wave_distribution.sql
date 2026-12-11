-- Where verified runs end. One row per final wave.
with by_wave as (
    select wave, count(*) as runs, avg(cast(score as double)) as average_score
    from {{ ref('fct_runs') }}
    group by wave
),

total as (
    select sum(runs) as all_runs from by_wave
)

select
    by_wave.wave,
    by_wave.runs,
    by_wave.average_score,
    cast(by_wave.runs as double) / total.all_runs as share_of_runs
from by_wave
cross join total
