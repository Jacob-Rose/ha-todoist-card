# Project Specification: Home Assistant Todoist "Today" Lovelace Card

Build a custom Home Assistant Lovelace card (`todoist-today-card`) that faithfully replicates Todoist's native **"Today"** view by aggregating tasks across all Todoist projects using Home Assistant's built-in `todo` WebSocket API—with **no external API tokens**, **no YAML REST sensors**, and **no project tab/pill selector bar** cluttering the UI.

---

## 1. Core Architecture & Requirements

- **Card Element Name:** `custom:todoist-today-card`
- **Tech Stack:** Vanilla JavaScript (ES Modules, zero build step required so the single `.js` file works directly in HACS and `/config/www/`) using standard Web Components (`HTMLElement` + Shadow DOM) for easy drop-in hosting on GitHub/HACS.
- **HACS Compatibility:**
  - Include `hacs.json` at the repo root (`{"name": "Todoist Today Card", "render_readme": true, "filename": "todoist-today-card.js"}`).
  - Place the standalone card file at `todoist-today-card.js` at the repository root matching `hacs.json`.
  - Include a clean `README.md` with HACS custom repository installation steps and YAML configuration examples.

---

## 2. Data Fetching & Home Assistant Integration

Do **not** ask the user for a Todoist API token. Use Home Assistant's native `hass` object and WebSocket API:

1. **Auto-Discovery of Todoist Entities:**
   - If `entities` is omitted or set to `auto` (default behavior), automatically discover all active `todo.*` entities belonging to the official `todoist` integration via `hass.callWS({ type: "config/entity_registry/list" })` filtered where `platform === "todoist"` and `disabled_by === null` (falling back to any `todo.*` state in `hass.states` if registry lookup fails).
   - Also allow an optional `entities:` list in YAML so users can explicitly whitelist or exclude specific `todo.*` lists if desired.
2. **Fetching Tasks (`todo/item/list` WebSocket):**
   - For each discovered `todo.*` entity, call:
     ```js
     await this._hass.callWS({
       type: "todo/item/list",
       entity_id: entityId
     });
     ```
   - Filter items to `status === "needs_action"`.
   - Attach the source project's friendly name (from `hass.states[entityId].attributes.friendly_name`) and `entity_id` to each task object so the UI can display a subtle project badge on the right side just like Todoist.
3. **Live Reactivity:**
   - Re-fetch items whenever `hass.states[entityId]` changes for any tracked Todoist entity, on a configurable polling interval (default `60` seconds), and immediately after mutating a task (completing, adding, or rescheduling).
   - Gracefully handle individual entity errors (`try/catch` per entity) so one unavailable list never breaks the entire card.

---

## 3. Date Filtering, Priority Mapping & Grouping Logic (True Todoist "Today" Flow)

Match Todoist's exact "Today" behavior using the browser/HA local timezone:

1. **Include Criteria:**
   - Parse each item's `due` field (`YYYY-MM-DD` all-day string or ISO datetime string `YYYY-MM-DDTHH:MM:SS...`).
   - Include tasks where the local due date is **today** OR **before today (overdue)**. Ignore tasks with no due date or future dates (`> today`).
2. **Priority Detection & Color Rings:**
   - Check item metadata for priority (`item.priority`, `item.labels`, or any priority indicator exposed by the `todo` item payload—mapping Todoist's API scale where `4` = P1 Urgent, `3` = P2 High, `2` = P3 Medium, `1` = P4 Normal, as well as string/tag forms like `p1`/`p2`/`p3` if present).
   - Render Todoist-style circular checkbox rings (`18px` circle, `2px` border, subtle tinted fill on hover) colored by priority:
     - **Priority 1 (Urgent):** `#d1453b` (Red)
     - **Priority 2 (High):** `#eb8909` (Orange)
     - **Priority 3 (Medium):** `#246fe0` (Blue)
     - **Priority 4 (Normal / Default):** `var(--secondary-text-color)` (Muted gray)
3. **Two Distinct Sections (Just Like Todoist):**
   - **Section 1: `Overdue`** (only rendered if there is at least 1 overdue task)
     - Header displays `Overdue` on the left and a subtle `Reschedule` action button on the right (reschedules all overdue tasks to today via `todo/item/update`).
     - Tasks sorted chronologically (oldest overdue first), with overdue date badges highlighted in red (`#d1453b` / `var(--error-color)`).
   - **Section 2: `Today`** (e.g., `Dec 13 · Today · Sunday`)
     - Displays all tasks due today, sorted by due time (timed tasks first in chronological order), then by priority (P1 -> P4), followed by all-day tasks.
     - Timed tasks show a compact clock/time badge (e.g., `5:00 PM`).
   - **Empty State ("Inbox Zero / All Clear"):** When both Overdue and Today are empty, display a clean, calm completion message (e.g., *"All clear for today"*).

---

## 4. UI / UX Design (Todoist Aesthetic)

Design the card inside Shadow DOM using Home Assistant CSS variables (`--ha-card-background`, `--primary-text-color`, `--secondary-text-color`, `--divider-color`, `--primary-color`) so it seamlessly adapts to both Light and Dark themes:

- **No Project Tab/Pill Selector Bar:** All projects merge directly into the unified Overdue and Today sections.
- **Task Row Layout (Single Clean Row per Task):**
  - **Left:** Circular Todoist-style checkbox (`18px` circle) styled with the task's **priority color ring** (red/orange/blue/gray) and a matching checkmark preview on hover. Checking it immediately optimistic-updates the row (strikethrough + smooth fade-out) and calls:
    ```js
    await this._hass.callService("todo", "update_item", {
      entity_id: task.entity_id,
      item: task.uid || task.summary,
      status: "completed"
    });
    ```
  - **Center:**
    - Task title (`summary`), plus optional truncated description/notes line underneath if `description` exists and `show_description: true`.
    - Metadata sub-row: Due date/time chip (red if overdue, green/accent if today with time) + recurrence icon if applicable.
  - **Right:** Subtle, muted project label (`# ProjectName`) aligned to the right edge, matching Todoist's Today layout.
- **Inline `+ Add task` Row at Bottom:**
  - Clicking `+ Add task` expands a compact inline input box right inside the card:
    - Text input for task title.
    - Dropdown selector to pick target project (defaults to `todo.inbox` if available, or first configured list).
    - Submit button (`Add task`) calls `todo.add_item` with `due_date` set to today's `YYYY-MM-DD` (or `due_datetime` if a time is provided) and `Cancel` collapses the input.

---

## 5. Card Configuration & Visual Editor (`getConfigElement`)

Support both YAML configuration and Home Assistant's visual card editor (`static getConfigElement()` and `static getStubConfig()`):

```yaml
type: custom:todoist-today-card
title: Today
entities: auto              # 'auto' to pull all active Todoist lists, or a list of todo.* entity IDs
include_overdue: true       # Show Overdue section above Today (default: true)
show_project_tag: true      # Show project name on right side of each row (default: true)
show_description: true      # Show task description below summary if present (default: true)
show_add_task: true         # Show inline '+ Add task' button at bottom (default: true)
default_add_entity: ""      # Optional default todo.* entity for quick-add (defaults to Inbox)
compact: false              # Tighter row padding for dense dashboards (default: false)
```

---

## 6. Deliverables Required from Claude

1. `todoist-today-card.js` — Complete, self-contained ES module implementing `<todoist-today-card>` and its visual editor `<todoist-today-card-editor>`, registered via `customElements.define` and `window.customCards.push(...)`.
2. `hacs.json` — Properly configured HACS metadata file.
3. `README.md` — Concise documentation covering features, HACS installation, YAML options, and troubleshooting.
