"""The lake contract across the repo: Glue columns in Terraform must equal the API's columns."""

from __future__ import annotations

import re

from conftest import REPO_ROOT

from kessler_api import lake

LAKE_TF = (REPO_ROOT / "infra" / "lake" / "main.tf").read_text()
API_TF = (REPO_ROOT / "infra" / "api" / "main.tf").read_text()


def test_glue_columns_equal_the_api_columns_in_order() -> None:
    block = LAKE_TF[LAKE_TF.index("events_columns = [") :]
    block = block[: block.index("\n  ]")]
    found = re.findall(r'\{ name = "([a-z_]+)", type = "([a-z]+)" \}', block)
    assert found == list(lake.COLUMNS.items())


def test_the_partition_is_dt_and_matches_the_firehose_prefix() -> None:
    assert 'partition_keys {\n    name = "dt"' in LAKE_TF
    assert "events/dt=!{timestamp:yyyy-MM-dd}/" in LAKE_TF
    assert re.search(
        r'"storage\.location\.template"\s+= "s3://\$\{aws_s3_bucket\.lake\.bucket\}/events/dt=\$\$\{dt\}/"', LAKE_TF
    )


def test_the_api_may_only_put_records_on_the_one_stream() -> None:
    block = API_TF[API_TF.index('sid       = "Lake"') :]
    block = block[: block.index("}")]
    assert 'actions   = ["firehose:PutRecord"]' in block
    assert "firehose:*" not in API_TF and "PutRecordBatch" not in API_TF


def test_the_lake_bucket_is_private_and_encrypted() -> None:
    for needle in ("block_public_policy     = true", 'sse_algorithm = "AES256"', "aws:SecureTransport"):
        assert needle in LAKE_TF


def test_both_glue_tables_use_the_one_column_list() -> None:
    assert LAKE_TF.count("for_each = local.events_columns") == 2


def test_the_raw_table_reads_json_from_the_prefix_the_api_writes() -> None:
    block = LAKE_TF[LAKE_TF.index('resource "aws_glue_catalog_table" "events_raw"') :]
    block = block[: block.index("# --- Delivery")]
    assert "org.openx.data.jsonserde.JsonSerDe" in block
    assert "events-raw/dt=" in block
    assert lake.S3Sink.PREFIX == "events-raw"


def test_firehose_is_off_by_default_so_a_free_plan_account_applies() -> None:
    variables = (REPO_ROOT / "infra" / "lake" / "variables.tf").read_text()
    block = variables[variables.index('variable "enable_firehose"') :]
    assert "default     = false" in block.split("}")[0] + "}"
    assert "count       = var.enable_firehose ? 1 : 0" in LAKE_TF


def test_the_api_may_only_write_the_raw_prefix_of_the_lake_bucket() -> None:
    block = API_TF[API_TF.index('sid       = "LakeRaw"') :]
    block = block[: block.index("\n    }")]
    assert 'actions   = ["s3:PutObject"]' in block
    assert "/events-raw/*" in block
    assert "s3:*" not in API_TF and "GetObject" not in API_TF
