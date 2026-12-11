{#- Milliseconds since the epoch to a timestamp. The lake stores bigint ms so no engine has to parse
    a date string; each engine needs its own function to turn it back. -#}
{% macro epoch_ms_to_ts(column) -%}
  {{ return(adapter.dispatch('epoch_ms_to_ts', 'kessler_analytics')(column)) }}
{%- endmacro %}

{% macro athena__epoch_ms_to_ts(column) -%}
  cast(from_unixtime(cast({{ column }} as double) / 1000) as timestamp)
{%- endmacro %}

{% macro duckdb__epoch_ms_to_ts(column) -%}
  make_timestamp(cast({{ column }} as bigint) * 1000)
{%- endmacro %}
