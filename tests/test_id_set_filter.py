"""`id in (...)` / `id not in (...)` on a table: relay cannot cast the system id column, so the admin backend takes
those two operators out of the filters and applies them as its own clause. No database needed."""

from uuid import uuid4

from admin._pagination import split_id_sets


def test_no_id_condition_is_left_alone():
    filters = {"name": {"in": ["a", "b"]}, "id": {"eq": uuid4()}}
    kept, (where, params) = split_id_sets("shop", filters)
    assert kept is filters and where == "" and params == []
    assert split_id_sets("shop", None) == (None, ("", []))
    assert split_id_sets("shop", {}) == ({}, ("", []))


def test_id_in_becomes_an_any_clause_and_leaves_the_other_filters():
    a, b = uuid4(), uuid4()
    kept, (where, params) = split_id_sets("shop", {"id": {"in": [a, b]}, "name": {"in": ["x"]}})
    assert kept == {"name": {"in": ["x"]}}  # `in` on any other column still goes through relay
    assert where == '("shop"."id" = ANY($1::uuid[]))'
    assert params == [[a, b]]


def test_id_not_in_and_a_second_operator_on_id():
    a, b = uuid4(), uuid4()
    kept, (where, params) = split_id_sets("shop", {"id": {"not_in": [a], "ne": b}})
    assert kept == {"id": {"ne": b}}  # the rest of the id condition stays in the filters
    assert where == '("shop"."id" <> ALL($1::uuid[]))'
    assert params == [[a]]


def test_in_and_not_in_together_number_their_parameters_apart():
    a, b = uuid4(), uuid4()
    kept, (where, params) = split_id_sets("shop", {"id": {"in": [a, b], "not_in": [b]}})
    assert kept == {}
    assert where == '("shop"."id" = ANY($1::uuid[])) AND ("shop"."id" <> ALL($2::uuid[]))'
    assert params == [[a, b], [b]]
