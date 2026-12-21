"""A UUID column that is not a reference: its value is checked before it reaches the database. No database needed."""

from types import SimpleNamespace
from uuid import UUID

import pytest

from admin._coerce import CoercionError, coerce_filters, coerce_row, coerce_value

GOOD = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
FIELD = SimpleNamespace(name="external_id", type="UUID")
SCHEMA = SimpleNamespace(fields=[SimpleNamespace(name="external_id", type="UUID", is_column=lambda: True)], system_fields=[])


def test_a_uuid_string_becomes_a_uuid_and_an_empty_one_becomes_none():
    assert coerce_value(FIELD, GOOD) == UUID(GOOD)
    assert coerce_value(FIELD, f"  {GOOD.upper()} ") == UUID(GOOD)  # spaces and case do not matter
    assert coerce_value(FIELD, "") is None and coerce_value(FIELD, None) is None


def test_a_malformed_uuid_is_a_bad_value_naming_the_field():
    with pytest.raises(CoercionError, match="'external_id'.*not a valid ID"):
        coerce_value(FIELD, "not-a-uuid")


def test_rows_and_filters_go_through_the_same_check():
    assert coerce_row(SCHEMA, {"external_id": GOOD})["external_id"] == UUID(GOOD)
    assert coerce_filters(SCHEMA, {"external_id": {"eq": GOOD}})["external_id"]["eq"] == UUID(GOOD)
    assert coerce_filters(SCHEMA, {"external_id": {"in": [GOOD]}})["external_id"]["in"] == [UUID(GOOD)]
    with pytest.raises(CoercionError):
        coerce_filters(SCHEMA, {"external_id": {"eq": "nope"}})


@pytest.mark.parametrize(
    "field_type, sentence",
    [
        ("INT", "'qty' is not a valid whole number."),
        ("BIGINT", "'qty' is not a valid whole number."),
        ("FLOAT", "'qty' is not a valid number."),
        ("DECIMAL", "'qty' is not a valid number."),
        ("DATE", "'qty' is not a valid date."),
        ("TIME", "'qty' is not a valid time."),
        ("DATETIME", "'qty' is not a valid date and time."),
        ("UUID", "'qty' is not a valid ID."),
        ("JSON", "'qty' is not valid JSON."),
    ],
)
def test_an_http_caller_gets_the_same_answer_pgdb_gives(field_type, sentence):
    with pytest.raises(CoercionError) as caught:
        coerce_value(SimpleNamespace(name="qty", type=field_type), "s3cret")
    error = caught.value
    assert (error.http_status, error.http_code, error.public_message) == (422, "invalid_value", sentence)
    assert error.http_extra == {"field": "qty"}
    assert "s3cret" in str(error)  # the import row report shows what was in the file
