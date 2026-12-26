"""Sorting a list by several columns: what a request may ask for, and that paging through the result shows every row once.

The paging test runs the real `cursor_page` against a scratch PostgreSQL (ARC_TEST_PG_DSN; skipped otherwise)."""

import asyncio
import os
import random
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from itertools import product
from types import SimpleNamespace

import pytest

import arc
from admin._pagination import MAX_SORT_COLUMNS, PaginationError, cursor_page, encode_cursor, parse_order_by
from admin._views import ViewError, normalize_query

DSN = os.environ.get("ARC_TEST_PG_DSN")
TABLE = "_t_multi_sort"
TYPES = {"id": "UUID", "city": "TEXT", "score": "INT", "pay": "DECIMAL", "seen": "DATETIME"}
FIELDS = {n: SimpleNamespace(name=n, type=t, primary_key=n == "id", is_column=lambda: True) for n, t in TYPES.items()}
SCHEMA = SimpleNamespace(table=TABLE, columns_by_name=FIELDS, all_fields=lambda: list(FIELDS.values()))


def test_a_sort_order_is_read_in_the_order_given():
    assert parse_order_by(["city", "-score"]) == [("city", False), ("score", True)]
    assert parse_order_by([]) == parse_order_by(None) == [("id", False)]


@pytest.mark.parametrize("order", [["city", "-city"], [f"c{i}" for i in range(MAX_SORT_COLUMNS + 1)]])
def test_a_repeated_column_or_too_many_are_refused(order):
    with pytest.raises(PaginationError) as exc:
        parse_order_by(order)
    assert exc.value.http_code == "bad_order_by"


def test_a_view_keeps_its_sort_columns_in_order():
    assert normalize_query(SCHEMA, {"order_by": ["city", "-score"]})["order_by"] == ["city", "-score"]
    for bad in (["city", "nope"], ["city", "city"]):
        with pytest.raises(ViewError):
            normalize_query(SCHEMA, {"order_by": bad})


def test_a_cursor_from_another_sort_order_is_refused(monkeypatch):
    monkeypatch.setattr(arc, "pgdb", SimpleNamespace(ref_columns=lambda: {}), raising=False)
    for cursor in (encode_cursor("Pune", "x"), encode_cursor(["Pune"], "x")):
        with pytest.raises(PaginationError):
            asyncio.run(cursor_page(TABLE, SCHEMA, fields=["id"], order_by=[("city", False), ("score", True)], after=cursor, with_total=False))


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_paging_shows_every_row_once_in_order(monkeypatch):
    import asyncpg

    async def run():
        conn = await asyncpg.connect(DSN)

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        monkeypatch.setattr(arc, "relay", SimpleNamespace(sql=sql), raising=False)
        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(ref_columns=lambda: {}), raising=False)
        try:
            await conn.execute(f'CREATE TEMP TABLE "{TABLE}" (id uuid primary key default gen_random_uuid(), city text, score int, pay numeric, seen timestamptz)')
            # Few distinct values, so most rows tie, and NULLs (and an empty string) in every sort column.
            rnd, day = random.Random(7), datetime(2026, 1, 1, 9, 30, 0, 123456, tzinfo=timezone.utc)
            await conn.executemany(
                f'INSERT INTO "{TABLE}" (city, score, pay, seen) VALUES ($1, $2, $3, $4)',
                [
                    (rnd.choice([None, "", "Pune", "Chennai"]), rnd.choice([None, 1, 2]), rnd.choice([None, Decimal("1.10"), Decimal("9")]), rnd.choice([None, day, day + timedelta(microseconds=1)]))
                    for _ in range(120)
                ],
            )

            async def check(sorts):
                order = ", ".join(f'"{c}" {"DESC" if d else "ASC"}' for c, d in [*sorts, ("id", sorts[-1][1])])
                expected = [r["id"] for r in await conn.fetch(f'SELECT id FROM "{TABLE}" ORDER BY {order}')]
                seen, after = [], None
                while True:
                    rows, after, _ = await cursor_page(TABLE, SCHEMA, fields=["id"], order_by=sorts, after=after, limit=7, with_total=False)
                    seen += [r["id"] for r in rows]
                    if after is None or len(seen) > len(expected):
                        break
                assert seen == expected, sorts

            for columns in (["city"], ["city", "score"], ["score", "seen", "city"], ["pay", "city", "score", "seen"]):
                for directions in product([False, True], repeat=len(columns)):
                    await check(list(zip(columns, directions, strict=True)))
            await check([("city", False), ("id", True)])
        finally:
            await conn.close()

    asyncio.run(run())
