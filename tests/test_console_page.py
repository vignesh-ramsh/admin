"""The console's own page is for Superusers: anybody else used to get an empty console with an error in it."""

from pathlib import Path
from unittest.mock import MagicMock, call

import admin


def test_only_a_superuser_gets_the_console(monkeypatch):
    monkeypatch.setattr(Path, "is_dir", lambda self: True)  # whether or not it is built here
    kernel = MagicMock(project_root=None)
    admin.register(kernel)
    gateway = kernel.get.return_value
    assert call("admin", roles=["Superuser"]) in gateway.protect_spa.call_args_list
