# Todoist Today Card

A Home Assistant Lovelace card that recreates Todoist's **Today** view. It shows overdue tasks and today's tasks from all of your Todoist projects in one list, using Home Assistant's built-in Todoist integration.

- You don't need an API token, REST sensors or YAML templates. It reads from the native `todo.*` entities.
- It finds every Todoist list automatically. You can also choose which lists to include or exclude.
- An **Overdue** section has a one-click **Reschedule** to today, followed by a **Today** section.
- Checkboxes are colored by priority (P1 red, P2 orange, P3 blue, P4 gray), and completing a task fades it out immediately.
- An inline **+ Add task** row creates tasks due today, with an optional time.
- It works in light and dark themes and has a visual editor.
- With optional Todoist API access, it hides tasks assigned to other people and shows real priority colors and recurrence icons. The token can stay on the Home Assistant server.

## Requirements

- The official [Todoist integration](https://www.home-assistant.io/integrations/todoist/) is set up. It creates one `todo.*` entity per Todoist project.
- Home Assistant 2024.1 or newer.

## Installation

### HACS (custom repository)

1. Open **HACS → ⋮ (top right) → Custom repositories**.
2. Add `https://github.com/Jacob-Rose/ha-todoist-card` with the category **Dashboard** (called "Lovelace" in older HACS versions).
3. Search for **Todoist Today Card**, install it, and reload your browser when asked.

### Manual

1. Copy `todoist-today-card.js` to `/config/www/todoist-today-card.js`.
2. Go to **Settings → Dashboards → ⋮ → Resources → Add resource**:
   - URL: `/local/todoist-today-card.js`
   - Type: **JavaScript module**
3. Hard-refresh your browser.

## Configuration

Add the card from the card picker (search for "Todoist Today"), or use YAML:

```yaml
type: custom:todoist-today-card
title: Today
show_title: true            # Show the title header (and task count)
entities: auto              # 'auto' = all enabled Todoist lists, or a list of todo.* entity IDs
exclude_entities: []        # todo.* lists to hide (applies to auto-discovery too)
include_overdue: true       # Show the Overdue section above Today
show_project_tag: true      # Show "# Project" on the right of each row
show_description: true      # Show the first line of a task's description
show_add_task: true         # Show the inline "+ Add task" row
default_add_entity: ""      # List that new tasks go to by default (defaults to Inbox)
compact: false              # Tighter rows for dense dashboards
max_height: ""              # e.g. 400px or 50vh; the task list scrolls past this
refresh_interval: 60        # Seconds between background refreshes (min 10)
todoist_rest_command: ""    # Optional, recommended. See "Hiding tasks assigned to others" below
todoist_token: ""           # Optional alternative (token visible in dashboard config)
hide_others_tasks: true     # With a token: hide tasks assigned to someone else
```

| Option | Default | Description |
|---|---|---|
| `title` | `Today` | Card header text. |
| `show_title` | `true` | Show the header (title and task count). `title: ""` also hides it. |
| `entities` | `auto` | `auto`, or a list of `todo.*` entity IDs. |
| `exclude_entities` | `[]` | Lists to leave out. |
| `include_overdue` | `true` | Show overdue tasks. |
| `show_project_tag` | `true` | Show the project name on each row. |
| `show_description` | `true` | Show the description line under the title. |
| `show_add_task` | `true` | Show the quick-add row. |
| `default_add_entity` | Inbox | List that the quick-add selects by default. |
| `compact` | `false` | Use denser row padding. |
| `max_height` | none | Cap the task list's height (`400`, `400px`, `50vh`, …); it scrolls when there are more tasks. In a Sections dashboard you can also resize the card in its Layout tab: the list fills the height you set and scrolls. |
| `refresh_interval` | `60` | Polling interval in seconds. |
| `todoist_rest_command` | none | Name of a `rest_command` that calls the Todoist API, so the token stays on the server (recommended). Takes priority over `todoist_token`. |
| `todoist_token` | none | Todoist API token used directly from the browser. Simpler, but visible in the dashboard config. |
| `hide_others_tasks` | `true` | When Todoist API access is set up, hide tasks assigned to another collaborator. |

### Examples

Only show two projects:

```yaml
type: custom:todoist-today-card
entities:
  - todo.inbox
  - todo.work
```

Show everything except one project:

```yaml
type: custom:todoist-today-card
exclude_entities:
  - todo.groceries
```

## Hiding tasks assigned to others

Home Assistant's Todoist integration doesn't pass through who a task is assigned to, or its priority or recurrence. In shared projects, the card therefore shows every task, including tasks assigned to other people. To fix that, give the card read access to the Todoist API. It then:

- hides tasks assigned to someone else (unassigned tasks and tasks assigned to you are still shown),
- colors checkboxes by the task's real priority,
- shows ↻ on recurring tasks.

Completing, adding and rescheduling tasks still go through Home Assistant. The card only reads from Todoist (`GET /api/v1/user` and `GET /api/v1/tasks`), on the same refresh interval as the card.

First, get your token from Todoist: **Settings → Integrations → Developer → API token**. Then choose one of these two options.

### Option A: token stays on the server (recommended)

Home Assistant makes the Todoist request itself, so the token never reaches the browser or the dashboard config.

1. Add to `secrets.yaml` (include the word `Bearer` and the space after it):

   ```yaml
   todoist_bearer: "Bearer 0123456789abcdef0123456789abcdef01234567"
   ```

2. Add to `configuration.yaml`:

   ```yaml
   rest_command:
     todoist_api:
       url: "https://api.todoist.com/api/v1/{{ path }}"
       method: get
       headers:
         Authorization: !secret todoist_bearer
   ```

3. Restart Home Assistant. Under **Developer tools → Actions**, `rest_command.todoist_api` should now appear.
4. Point the card at it:

   ```yaml
   type: custom:todoist-today-card
   todoist_rest_command: todoist_api
   ```

Anyone who can sign in to your Home Assistant could run this action and read your Todoist tasks. They can't see the token itself, and the action is GET-only, so it can't change anything in Todoist.

### Option B: token in the card (quick)

```yaml
type: custom:todoist-today-card
todoist_token: 0123456789abcdef0123456789abcdef01234567
```

> **Security note:** Lovelace stores card settings in plain text and doesn't support `!secret`. Anyone who can open this dashboard's editor or raw configuration can read the token, and the token gives full access to your Todoist account. Prefer Option A.

If both are set, `todoist_rest_command` is used. If the Todoist lookup fails, the card shows a small error and falls back to showing every task.

## How it works

- **Discovery:** the card reads the entity registry for enabled `todo.*` entities on the `todoist` platform. If the registry can't be read (for example, for non-admin users), it falls back to every `todo.*` entity.
- **Fetching:** the card calls `todo/item/list` once per list and keeps only incomplete items that are due today or earlier. If one list fails, the others still load.
- **Refreshing:** the card reloads when a tracked list's state changes, every `refresh_interval` seconds, and right after you complete, add or reschedule a task.
- **Sorting:** overdue tasks run oldest first. Today's tasks with a time come first in time order, followed by all-day tasks sorted by priority.
- **Dates:** "today" is based on the browser's local timezone.

## Known limitations

Without Todoist API access (`todoist_rest_command` or `todoist_token`), the card is limited by what Home Assistant's `todo` API exposes:

- **Assignees:** tasks assigned to other people in shared projects are shown.
- **Priority:** every task shows the gray P4 ring.
- **Recurrence icon:** it isn't shown. Completing a recurring task still works: Todoist moves it to its next date.

Always:

- **Sync delay:** changes made in the Todoist app appear after the integration's next poll, which is about once a minute.

## Troubleshooting

- **"Custom element doesn't exist: todoist-today-card"**: the resource isn't loaded. Check that it is registered as a **JavaScript module**, then hard-refresh or clear the browser cache. On the companion app, clear the frontend cache.
- **"No Todoist lists found"**: check that the Todoist integration is set up and that its `todo.*` entities are enabled. If you aren't an admin, set `entities:` to a list of entity IDs.
- **Non-Todoist lists such as the Shopping List appear**: registry lookup failed and the card fell back to every `todo.*` entity. Use `entities:` or `exclude_entities:`.
- **"Couldn't load: todo.xyz"**: that list returned an error. Check **Settings → System → Logs** for Todoist errors.
- **Other people's tasks still show:** set up Todoist API access (see above). A task created in the last few seconds may show briefly before the next lookup.
- **"rest_command.todoist_api not found"**: the `rest_command` block isn't loaded. Check `configuration.yaml`, then restart Home Assistant (reloading YAML isn't enough the first time).
- **"Todoist rejected the token in rest_command…"**: the value in `secrets.yaml` must be `"Bearer <token>"`, with the word Bearer, a space, then the token.
- **Tasks land in the wrong project**: set `default_add_entity: todo.<your_inbox>`.
