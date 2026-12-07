"""admin._impact: the row-level facts behind the Schema Builder's migration review.

The planning tests are pure. The SQL test runs the generated statements against a
real PostgreSQL when ARC_TEST_PG_DSN is set (a scratch database; the test
creates and drops one table in it) and is skipped otherwise.
"""

import os

import pytest

from admin import _impact


def _live(**over):
    base = {"type": "STRING", "length": 100, "precision": None, "scale": None, "reqd": False, "unique": False, "ref_table": None, "options": None}
    return {**base, **over}


REGISTRY = [
    _live(id="F1", name="email"),
    _live(id="F2", name="code", length=100),
    _live(id="F3", name="amount", type="DECIMAL", precision=12, scale=2),
    _live(id="F4", name="status", type="SELECT", options='["Active","Gone"]'),
    _live(id="F5", name="notes", type="TEXT"),
    _live(id="F6", name="qty", type="STRING"),
]


def test_nothing_to_report_for_an_unchanged_draft():
    draft = [{"id": r["id"], "name": r["name"], "type": r["type"]} for r in REGISTRY]
    plan = _impact.build_plan(REGISTRY, draft)
    assert plan.aggregate.keys == []
    assert plan.duplicate_fields == []
    assert plan.option_fields == ["F4"]


def test_each_kind_of_change_asks_for_its_own_count():
    draft = [
        {"id": "F1", "name": "email", "type": "STRING", "required": True, "unique": True, "length": 100},
        {"id": "F2", "name": "code", "type": "STRING", "length": 20},
        {"id": "F3", "name": "amount", "type": "DECIMAL", "precision": 10, "scale": 1},
        {"id": "F4", "name": "status", "type": "SELECT", "options": ["Active"]},
        # F5 dropped
        {"id": "F6", "name": "qty", "type": "INT"},
    ]
    plan = _impact.build_plan(REGISTRY, draft)
    keys = set(plan.aggregate.keys)
    assert ("F1", "blank") in keys
    assert plan.duplicate_fields == ["F1"]
    assert ("F2", "too_long") in keys
    assert ("F3", "rounded") in keys and ("F3", "overflow") in keys
    assert ("F5", "filled") in keys
    assert ("F6", "unconvertible") in keys
    # placeholders are numbered in the order the parameters were added
    assert plan.aggregate.sql("t").count("$") == len(plan.aggregate.params)


def test_identifiers_come_from_the_live_table_only():
    draft = [{"id": "F1", "name": 'x"; DROP TABLE y; --', "type": "STRING", "required": True, "length": "20"}]
    plan = _impact.build_plan(REGISTRY, draft)
    sql = plan.aggregate.sql("t")
    assert "DROP TABLE" not in sql
    assert '"email"' in sql


def test_unknown_unique_together_columns_are_ignored():
    plan = _impact.build_plan(REGISTRY, [], [{"key": "k", "fields": ["email", "nope"]}, {"key": "ok", "fields": ["email"]}])
    assert list(plan.groups) == ["ok"]


DSN = os.environ.get("ARC_TEST_PG_DSN")


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_generated_sql_runs_and_counts_correctly():
    import asyncio

    import asyncpg

    async def run():
        conn = await asyncpg.connect(DSN)
        try:
            await conn.execute('DROP TABLE IF EXISTS "impact_t"')
            await conn.execute(
                'CREATE TABLE "impact_t" (id serial, "email" text, "code" varchar(100), "amount" numeric(12,2), '
                '"status" text, "notes" text, "qty" text)'
            )
            await conn.execute(
                'INSERT INTO "impact_t" ("email","code","amount","status","notes","qty") VALUES '
                "('a@x.io','abcdefghijklmnopqrstuvwxyz',12.34,'Active','n','12'),"
                "('a@x.io','short',1234567890.5,'Gone',NULL,'12,40'),"
                "(NULL,'x',1.5,'Active','',''),"
                "('',NULL,NULL,NULL,'z','7')"
            )
            draft = [
                {"id": "F1", "name": "email", "type": "STRING", "required": True, "unique": True, "length": 100},
                {"id": "F2", "name": "code", "type": "STRING", "length": 20},
                {"id": "F3", "name": "amount", "type": "DECIMAL", "precision": 10, "scale": 1},
                {"id": "F4", "name": "status", "type": "SELECT", "options": ["Active"]},
                {"id": "F6", "name": "qty", "type": "INT"},
            ]
            plan = _impact.build_plan(REGISTRY, draft, [{"key": "u", "fields": ["email", "status"]}])
            row = list((await conn.fetch(plan.aggregate.sql("impact_t"), *plan.aggregate.params))[0].values())
            counts = {k: row[i + 1] for i, k in enumerate(plan.aggregate.keys)}
            assert row[0] == 4
            assert counts[("F1", "blank")] == 2  # NULL and ''
            assert counts[("F2", "too_long")] == 1
            assert counts[("F3", "rounded")] == 1  # only 12.34 loses a decimal
            assert counts[("F3", "overflow")] == 1  # 1234567890.5 >= 10^9
            assert counts[("F5", "filled")] == 2  # 'n' and 'z' ('' and NULL are not filled)
            assert counts[("F6", "unconvertible")] == 1  # '12,40'
            total_sql, example_sql = _impact.duplicates_sql("impact_t", ["email"])
            assert await conn.fetchval(total_sql) == 2
            assert [r["v"] for r in await conn.fetch(example_sql)] == ["a@x.io"]
            usage = {r["v"]: r["n"] for r in await conn.fetch(_impact.option_usage_sql("impact_t", "status"))}
            assert usage == {"Active": 2, "Gone": 1}
            assert [r["v"] for r in await conn.fetch(_impact.unconvertible_examples_sql("impact_t", "qty"), _impact.CONVERT_PATTERNS["INT"])] == ["12,40"]
            assert [r["v"] for r in await conn.fetch(_impact.too_long_examples_sql("impact_t", "code"), 20)] == ["abcdefghijklmnopqrstuvwxyz"]
        finally:
            await conn.execute('DROP TABLE IF EXISTS "impact_t"')
            await conn.close()

    asyncio.run(run())


def test_a_patch_is_judged_only_on_its_own_fields():
    draft = [{"id": "F1", "name": "email", "type": "STRING", "required": True, "length": 100}]
    whole = _impact.build_plan(REGISTRY, draft)
    # judged as the whole table, every other live field looks dropped
    assert ("F5", "filled") in set(whole.aggregate.keys)
    scoped = _impact.build_plan(REGISTRY, draft, scope_ids={"F1"})
    assert set(scoped.aggregate.keys) == {("F1", "blank")}
    assert list(scoped.names) == ["F1"]
    # a field the patch drops is named explicitly
    dropped = _impact.build_plan(REGISTRY, draft, scope_ids={"F1", "F5"})
    assert ("F5", "filled") in set(dropped.aggregate.keys)
