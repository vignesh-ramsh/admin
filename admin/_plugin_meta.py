"""admin._plugin_meta: what people see for a plugin on the Health page: its title, its description and its logo.

  * title and description come from the plugin's own `plugin.toml` (`[plugin] title`, `description`). A plugin
    without a title gets one made from its name (`payroll_management` -> `Payroll Management`), at most 20
    characters (arc.registry.default_title).
  * the logo is a picture in the plugin's own root folder: `<plugin>.svg|png|jpg|jpeg|webp`, or `logo.<same>`
    when there is none by that name. Only a plain file of an allowed type, no bigger than 256 KB, that really lives
    inside that plugin's folder is ever served (no link to somewhere else, no `..`).
"""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path

from arc import registry

from admin._paths import plugin_dir

LOGO_EXTENSIONS = {
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}
LOGO_MAX_BYTES = 256 * 1024


@dataclass(frozen=True)
class PluginMeta:
    title: str
    description: str
    logo: Path | None


def find_logo(plugin: str) -> Path | None:
    """The plugin's logo file, or None. A name given by the plugin itself wins over the generic `logo`."""
    root = plugin_dir(plugin)
    try:
        resolved_root = root.resolve()
    except OSError:
        return None
    for stem in (plugin, "logo"):
        for extension in LOGO_EXTENSIONS:
            candidate = root / f"{stem}{extension}"
            try:
                if candidate.is_symlink() or not candidate.is_file():
                    continue
                if not candidate.resolve().is_relative_to(resolved_root):
                    continue
                if candidate.stat().st_size > LOGO_MAX_BYTES:
                    continue
            except OSError:
                continue
            return candidate
    return None


def read(plugin: str) -> PluginMeta:
    """Title, description and logo for `plugin`; an unreadable plugin.toml leaves the defaults."""
    section: dict = {}
    try:
        with (plugin_dir(plugin) / "plugin.toml").open("rb") as handle:
            section = tomllib.load(handle).get("plugin", {})
    except (OSError, tomllib.TOMLDecodeError):
        pass
    return PluginMeta(
        title=registry.clean_title(section.get("title"), plugin),
        description=registry.clean_description(section.get("description")),
        logo=find_logo(plugin),
    )
