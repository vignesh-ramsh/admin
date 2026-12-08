"""Layout breaks in a schema file: pgdb takes them out of `fields` before anything reads it, keeps them as
`schema.layout`, and refuses the shapes the Schema Builder refuses."""

import json

import pytest
from pgdb.model import SchemaError, load_patch_file, load_schema_file

BASE = [
    {"id": "AA01", "name": "code", "type": "STRING", "unique": True},
    {"id": "AA02", "name": "title", "type": "STRING"},
    {"id": "AA03", "name": "notes", "type": "TEXT"},
]


def _write(tmp_path, fields, name="Customer.json", **extra):
    path = tmp_path / name
    path.write_text(json.dumps({"fields": fields, **extra}))
    return path


def test_breaks_become_the_layout_and_never_fields(tmp_path):
    fields = [
        {"break": "tab", "label": "Overview"},
        {"break": "section", "label": "Main", "collapsed": True},
        BASE[0],
        {"break": "column"},
        BASE[1],
        {"break": "tab", "label": "Notes"},
        BASE[2],
    ]
    schema = load_schema_file(_write(tmp_path, fields), plugin="crm")
    assert [f.name for f in schema.fields] == ["code", "title", "notes"]  # no break is a field
    assert schema.layout == (
        {"break": "tab", "label": "Overview"},
        {"break": "section", "label": "Main", "collapsed": True},
        {"field": "code"},
        {"break": "column"},
        {"field": "title"},
        {"break": "tab", "label": "Notes"},
        {"field": "notes"},
    )


def test_a_file_without_breaks_has_no_layout(tmp_path):
    assert load_schema_file(_write(tmp_path, BASE), plugin="crm").layout == ()


@pytest.mark.parametrize(
    "bad, message",
    [
        ({"break": "row"}, "must be one of"),
        ({"break": "tab"}, "needs a label"),
        ({"break": "column", "label": "x"}, "takes only"),
        ({"break": "section", "id": "AA09"}, "takes only"),  # a break never has an id
        ({"break": "section", "collapsed": "yes"}, "true or false"),
        ({"break": "section", "label": "x" * 61}, "at most 60"),
    ],
)
def test_a_malformed_break_is_refused(tmp_path, bad, message):
    with pytest.raises(SchemaError, match=message):
        load_schema_file(_write(tmp_path, [bad, *BASE]), plugin="crm")


def test_at_most_three_column_breaks_per_section(tmp_path):
    col = {"break": "column"}
    ok = [BASE[0], col, BASE[1], col, BASE[2], col, {"id": "AA04", "name": "extra", "type": "STRING"}]
    load_schema_file(_write(tmp_path, ok), plugin="crm")  # three: four columns
    with pytest.raises(SchemaError, match="at most 3 column breaks"):
        load_schema_file(_write(tmp_path, [*ok, col, {"id": "AA05", "name": "more", "type": "STRING"}]), plugin="crm")
    # a new section starts the count again
    again = [*ok, {"break": "section", "label": "Next"}, col, {"id": "AA05", "name": "more", "type": "STRING"}]
    load_schema_file(_write(tmp_path, again), plugin="crm")


def test_two_tabs_with_one_label_are_refused(tmp_path):
    with pytest.raises(SchemaError, match="two tabs"):
        load_schema_file(_write(tmp_path, [{"break": "tab", "label": "Main"}, BASE[0], {"break": "tab", "label": "main"}, BASE[1]]), plugin="crm")


def test_a_patch_cannot_lay_a_table_out(tmp_path):
    path = _write(tmp_path, [{"break": "section", "label": "Extra"}, {"id": "PA01", "name": "loyalty", "type": "INT"}], name="customer.json")
    with pytest.raises(SchemaError, match="patch cannot hold layout breaks"):
        load_patch_file(path, plugin="loyalty")
