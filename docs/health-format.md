# Health report format

What a capability's `async def health() -> dict` may return so the Health page can show a proper card for it.
The kernel only reads `ok`; everything else is optional and is read by `admin_health_report` (`admin/_health.py`).

```json
{
  "ok": true,
  "status": "ok",
  "checks": [
    {"label": "Leave accrual", "status": "ok", "detail": "Last ran 2 h ago", "ms": 12},
    {"label": "Fiscal year",   "status": "warning", "detail": "Closes in 9 days"}
  ],
  "metrics": [
    {"label": "Active employees", "value": 231, "unit": "people", "hint": "As of today"}
  ]
}
```

| Key | Meaning |
|---|---|
| `ok` | `false` means the capability is down. The only key the kernel (`arc.health.all_ok`) reads. |
| `status` | `ok`, `warning` or `down`. Default: `down` if `ok` is false, otherwise the worst of the checks. |
| `summary` | Not shown any more: the line under a plugin's name is its `description` in `plugin.toml`, so a plugin says what it is in one place. Leave it out. |
| `checks[]` | Things that are fine or not. `label`, `status` (`ok`/`warning`/`down`), `detail` (text), optional `ms`. |
| `metrics[]` | Figures with no verdict. `label`, `value` (text, number, boolean or null), optional `unit` and `hint`. |

Rules
- A check's `status` is the plugin's own judgement; the page never decides what healthy means.
- Keep `detail` short and in plain words. Never put secrets or stack traces in a report; it is shown to admins as is.
- Return quickly. A capability that has not answered in 5 s is shown as down.
- At most 50 checks and 50 metrics per report; text is cut at 500 characters.

A report in any other shape still works. `ok` and `error` give the status (an `error` becomes a "Health check" down check), and the
other keys become metrics, so a plugin that has not changed still gets a card. A capability with no `health()` is listed as
"No checks".

## Endpoint

`GET /api/v1/admin.admin_health_report` (Superuser) returns:

```json
{
  "checked_at": "2026-12-07T10:00:00+00:00",
  "framework": {"name": "ARC", "version": "0.1.6"},
  "status": "ok",
  "overall": "warning",
  "system": [ /* card per framework capability */ ],
  "plugins": [ /* card per other capability */ ]
}
```

`status` is the worst status among the framework capabilities (`gateway`, `lineup`, `pgdb`, `redix`, `admin`, `relay`, listed in that order, so the admin console sits next to Redix); `overall` also
counts the plugins. Each card is
`{capability, plugin, title, description, logo, version, branch, status, summary, checks[], metrics[], standard, reported, ms, raw}`:
`reported` is false when the capability has no `health()`, `standard` is false when the card was built from a legacy report,
`ms` is how long the call took, and `raw` is what `health()` returned.

`admin_health` (the old passthrough of `arc.health.check()`) is unchanged; the classic UI still reads it.

`title` and `description` come from the plugin's own `plugin.toml` (a title made from the plugin's name when it has none,
at most 20 characters). `logo` is a version number when the plugin has a logo file in its root folder
(`<name>.svg|png|jpg|jpeg|webp`, else `logo.<same>`, at most 256 KB) and null when it has none; the page loads the
picture from `get_plugin_logo?plugin=<name>&v=<logo>`. `logo_icon` is true when that file is an SVG: the page draws an
SVG as a one-colour icon in the status colour (green, yellow or red), so make it a simple outline on a transparent
background (the Lucide icons the services use are exactly that); a png, jpg or webp is shown as it is.
