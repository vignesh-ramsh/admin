"""admin._plugin_meta: a plugin's title, description and logo for the Health page."""

import asyncio
from types import SimpleNamespace

import pytest

from admin import _health, _plugin_meta


@pytest.fixture
def plugins(tmp_path, monkeypatch):
    monkeypatch.setattr(_plugin_meta, "plugin_dir", lambda plugin: tmp_path / plugin)
    monkeypatch.setattr(_health, "plugin_dir", lambda plugin: tmp_path / plugin)

    def make(name, toml="", **files):
        folder = tmp_path / name
        folder.mkdir(exist_ok=True)
        (folder / "plugin.toml").write_text(f'[plugin]\nname = "{name}"\nversion = "1.2.3"\n{toml}')
        for filename, content in files.items():
            (folder / filename.replace("__", ".")).write_bytes(content)
        return folder

    return make


def test_title_and_description_come_from_plugin_toml_or_the_name(plugins):
    plugins("payroll_management")
    meta = _plugin_meta.read("payroll_management")
    assert (meta.title, meta.description, meta.logo) == ("Payroll Management", "", None)
    plugins("filer", 'title = "Files"\ndescription = "Stores and serves\\nfiles"\n')
    meta = _plugin_meta.read("filer")
    assert (meta.title, meta.description) == ("Files", "Stores and serves files")
    plugins("long", 'title = "A title that is far too long"\n')
    assert _plugin_meta.read("long").title == "A title that is far"


def test_a_missing_or_broken_plugin_toml_leaves_the_defaults(plugins, tmp_path):
    (tmp_path / "broken").mkdir()
    (tmp_path / "broken" / "plugin.toml").write_text("this is not toml [")
    assert _plugin_meta.read("broken").title == "Broken"
    assert _plugin_meta.read("absent").title == "Absent"


def test_the_logo_is_found_by_the_plugins_own_name_first_then_logo(plugins):
    folder = plugins("filer", logo__png=b"generic", filer__svg=b"<svg/>")
    assert _plugin_meta.find_logo("filer") == folder / "filer.svg"
    (folder / "filer.svg").unlink()
    assert _plugin_meta.find_logo("filer") == folder / "logo.png"
    assert _plugin_meta.find_logo("nothing_here") is None


def test_a_logo_that_is_too_big_a_wrong_type_or_a_link_is_never_used(plugins, tmp_path):
    folder = plugins("big", big__png=b"x" * (_plugin_meta.LOGO_MAX_BYTES + 1), logo__gif=b"GIF89a", logo__txt=b"hi")
    assert _plugin_meta.find_logo("big") is None
    outside = tmp_path / "secret.png"
    outside.write_bytes(b"not mine")
    (folder / "logo.png").symlink_to(outside)
    assert _plugin_meta.find_logo("big") is None


def test_a_card_carries_title_description_and_a_logo_version_not_the_picture(plugins):
    folder = plugins("filer", 'title = "Files"\ndescription = "Stores files"\n', filer__png=b"png")
    plugins("hr")

    class Healthy:
        async def health(self):
            return {"ok": True}

    cap = lambda plugin: SimpleNamespace(plugin=plugin, instance=Healthy())
    kernel = SimpleNamespace(capabilities=lambda: {"filer": cap("filer"), "hr": cap("hr")})
    cards = {c["capability"]: c for c in asyncio.run(_health.collect(kernel))["plugins"]}
    assert cards["filer"]["title"] == "Files" and cards["filer"]["description"] == "Stores files"
    assert cards["filer"]["logo"] == (folder / "filer.png").stat().st_mtime_ns
    assert cards["filer"]["logo_icon"] is False  # a picture is shown as it is
    assert cards["hr"]["title"] == "Hr" and cards["hr"]["logo"] is None and cards["hr"]["logo_icon"] is False


def test_an_svg_logo_is_flagged_as_an_icon_for_the_page_to_tint(plugins):
    plugins("pgdb", pgdb__svg=b"<svg/>")

    class Healthy:
        async def health(self):
            return {"ok": True}

    kernel = SimpleNamespace(capabilities=lambda: {"pgdb": SimpleNamespace(plugin="pgdb", instance=Healthy())})
    card = asyncio.run(_health.collect(kernel))["system"][0]
    assert card["logo"] is not None and card["logo_icon"] is True
