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
