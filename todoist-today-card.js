/**
 * Todoist Today Card for Home Assistant
 * A Lovelace card that recreates Todoist's "Today" view, built on Home Assistant's
 * native `todo` entities. Needs no API tokens and has no build step.
 *
 * https://github.com/Jacob-Rose/ha-todoist-card
 */

const CARD_VERSION = "1.3.0";

const PRIORITY_COLORS = {
  1: "#d1453b",
  2: "#eb8909",
  3: "#246fe0",
  4: "var(--secondary-text-color)",
};
const OVERDUE_COLOR = "var(--error-color, #d1453b)";
const TODAY_COLOR = "#058527";

const DEFAULT_CONFIG = {
  title: "Today",
  show_title: true,
  entities: "auto",
  exclude_entities: [],
  include_overdue: true,
  show_project_tag: true,
  show_description: true,
  show_add_task: true,
  default_add_entity: "",
  compact: false,
  max_height: "",
  refresh_interval: 60,
  todoist_rest_command: "",
  todoist_token: "",
  hide_others_tasks: true,
};

const TODOIST_API = "https://api.todoist.com/api/v1";

// ---------------------------------------------------------------------------
// Pure helpers (date handling, priority, sorting)
// ---------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, "0");

/** Local calendar date key, YYYY-MM-DD. */
export function dateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Parse a todo item's `due` value.
 * Returns null when there is no due date or it cannot be parsed. Otherwise returns
 * { key: "YYYY-MM-DD" (local), date: Date, hasTime: boolean }.
 */
export function parseDue(due) {
  if (!due || typeof due !== "string") return null;
  const allDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
  if (allDay) {
    const date = new Date(+allDay[1], +allDay[2] - 1, +allDay[3]);
    return { key: due, date, hasTime: false };
  }
  // ISO datetime, with or without an offset. Without an offset JS treats it as local time.
  const date = new Date(due.includes("T") ? due : due.replace(" ", "T"));
  if (isNaN(date.getTime())) return null;
  return { key: dateKey(date), date, hasTime: true };
}

/** Normalize any priority indicator to Todoist UI scale: 1 (urgent) .. 4 (normal). */
export function getPriority(item) {
  const fromString = (s) => {
    const m = /^p([1-4])$/i.exec(String(s).trim());
    return m ? +m[1] : null;
  };
  const fromApiNumber = (n) => (n >= 1 && n <= 4 ? 5 - n : null); // API: 4 = P1

  const candidates = [item.priority, item.attributes?.priority];
  for (const p of candidates) {
    if (p === undefined || p === null || p === "") continue;
    if (typeof p === "number") {
      const v = fromApiNumber(p);
      if (v) return v;
    } else {
      const s = fromString(p);
      if (s) return s;
      if (/^[1-4]$/.test(String(p).trim())) return fromApiNumber(+p);
    }
  }
  const labels = item.labels || item.attributes?.labels;
  if (Array.isArray(labels)) {
    for (const l of labels) {
      const v = fromString(l);
      if (v) return v;
    }
  }
  return 4;
}

export function isRecurring(item) {
  return Boolean(
    item.is_recurring ||
      item.recurring ||
      item.due_is_recurring ||
      item.rrule ||
      item.due_string?.match?.(/\bevery\b/i)
  );
}

/**
 * Split items into overdue and today groups and sort both.
 * `items` must already carry `_due` (the result of parseDue).
 */
export function groupAndSort(items, now = new Date()) {
  const today = dateKey(now);
  const overdue = [];
  const todays = [];
  for (const it of items) {
    if (!it._due) continue;
    if (it._due.key < today) overdue.push(it);
    else if (it._due.key === today) todays.push(it);
  }
  overdue.sort(
    (a, b) =>
      a._due.date - b._due.date ||
      a._priority - b._priority ||
      a.summary.localeCompare(b.summary)
  );
  todays.sort((a, b) => {
    if (a._due.hasTime !== b._due.hasTime) return a._due.hasTime ? -1 : 1;
    if (a._due.hasTime && a._due.date - b._due.date) return a._due.date - b._due.date;
    return a._priority - b._priority || a.summary.localeCompare(b.summary);
  });
  return { overdue, today: todays };
}

const escapeHtml = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

/** Turn a max_height value into a CSS length: 400 -> "400px", "50vh" stays, empty/0 -> "". */
export function normalizeHeight(v) {
  if (v === undefined || v === null) return "";
  const s = String(v).trim();
  if (!s || s === "0" || s === "none") return "";
  return /^\d+(\.\d+)?$/.test(s) ? `${s}px` : s;
}

const fmtTime = (d, locale) =>
  d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

function fmtOverdue(due, now, locale) {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  let label;
  if (due.key === dateKey(yesterday)) label = "Yesterday";
  else
    label = due.date.toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      ...(due.date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    });
  return due.hasTime ? `${label} ${fmtTime(due.date, locale)}` : label;
}

const ICONS = {
  calendar:
    '<svg viewBox="0 0 12 12" aria-hidden="true"><path fill="currentColor" d="M9.5 1h-7A1.5 1.5 0 0 0 1 2.5v7A1.5 1.5 0 0 0 2.5 11h7A1.5 1.5 0 0 0 11 9.5v-7A1.5 1.5 0 0 0 9.5 1zM2 2.5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 .5.5V4H2V2.5zM9.5 10h-7a.5.5 0 0 1-.5-.5V5h8v4.5a.5.5 0 0 1-.5.5z"/></svg>',
  clock:
    '<svg viewBox="0 0 12 12" aria-hidden="true"><path fill="currentColor" d="M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1zm0 9a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm.5-6.5h-1v3l2.6 1.5.5-.8-2.1-1.3V3.5z"/></svg>',
  repeat:
    '<svg viewBox="0 0 12 12" aria-hidden="true"><path fill="currentColor" d="M2.5 6A3.5 3.5 0 0 1 8.6 3.6L7.5 4.7H10.5V1.7L9.3 2.9A4.5 4.5 0 0 0 1.5 6h1zm7 0a3.5 3.5 0 0 1-6.1 2.4l1.1-1.1H1.5v3l1.2-1.2A4.5 4.5 0 0 0 10.5 6h-1z"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11.23 13.7l-2.15-2a.55.55 0 0 0-.74-.01l.03-.03a.46.46 0 0 0 0 .68L11.24 15l5.4-5.01a.45.45 0 0 0 0-.68l.02.03a.55.55 0 0 0-.73 0l-4.7 4.35z"/></svg>',
  plus:
    '<svg viewBox="0 0 13 13" aria-hidden="true"><path fill="currentColor" d="M6 6V.5a.5.5 0 0 1 1 0V6h5.5a.5.5 0 1 1 0 1H7v5.5a.5.5 0 1 1-1 0V7H.5a.5.5 0 0 1 0-1H6z"/></svg>',
  done:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.2-4-4 1.4-1.4 2.6 2.6 5.6-5.6 1.4 1.4-7 7z"/></svg>',
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const STYLES = `
  :host { display: block; height: 100%; }
  /* Fill the height the dashboard gives us (Sections view row sizing); the task list
     takes whatever is left after the header and "Add task", and scrolls. */
  ha-card { overflow: hidden; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; }
  .wrap { padding: 16px 16px 8px; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
  .compact .wrap { padding: 12px 12px 4px; }
  header, .adder { flex: none; }
  .list { flex: 0 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
    scrollbar-width: thin; scrollbar-color: var(--scrollbar-thumb-color, var(--divider-color)) transparent; }
  .list::-webkit-scrollbar { width: 6px; }
  .list::-webkit-scrollbar-thumb { background: var(--scrollbar-thumb-color, var(--divider-color)); border-radius: 3px; }
  .list > section:first-child { margin-top: 0; }
  .list .sec-head { position: sticky; top: 0; z-index: 1;
    background: var(--ha-card-background, var(--card-background-color, #fff)); }
  header { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; }
  header h1 { margin: 0; font-size: 1.4em; font-weight: 700; color: var(--primary-text-color); }
  header .count { color: var(--secondary-text-color); font-size: 0.85em; display: inline-flex; align-items: center; gap: 4px; }
  header .count svg { width: 14px; height: 14px; color: ${TODAY_COLOR}; }

  section { margin-top: 12px; }
  .sec-head { display: flex; align-items: center; justify-content: space-between;
    padding: 4px 0; border-bottom: 1px solid var(--divider-color); }
  .sec-head h2 { margin: 0; font-size: 0.92em; font-weight: 700; color: var(--primary-text-color); }
  .sec-head h2 .sub { font-weight: 400; color: var(--secondary-text-color); }
  .link-btn { background: none; border: none; padding: 2px 4px; margin: 0; cursor: pointer;
    color: var(--primary-color); font: inherit; font-size: 0.85em; border-radius: 4px; }
  .link-btn:hover { background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
  .link-btn[disabled] { opacity: 0.5; cursor: default; }

  ul { list-style: none; margin: 0; padding: 0; }
  li.task { display: flex; align-items: flex-start; gap: 10px; padding: 9px 0;
    border-bottom: 1px solid var(--divider-color);
    transition: opacity .35s ease, max-height .35s ease, padding .35s ease;
    max-height: 200px; overflow: hidden; }
  .compact li.task { padding: 5px 0; gap: 8px; }
  li.task.completing .summary { text-decoration: line-through; color: var(--secondary-text-color); }
  li.task.removing { opacity: 0; max-height: 0; padding-top: 0; padding-bottom: 0; border-bottom-width: 0; }

  .check { --c: var(--secondary-text-color); flex: none; width: 18px; height: 18px; margin-top: 1px;
    border-radius: 50%; border: 2px solid var(--c); box-sizing: border-box; padding: 0;
    background: color-mix(in srgb, var(--c) 8%, transparent);
    cursor: pointer; display: grid; place-items: center; color: var(--c); position: relative; }
  .check svg { width: 18px; height: 18px; opacity: 0; transition: opacity .15s; position: absolute; }
  .check:hover { background: color-mix(in srgb, var(--c) 18%, transparent); }
  .check:hover svg { opacity: 1; }
  .check:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  li.completing .check { background: var(--c); color: var(--ha-card-background, var(--card-background-color, #fff)); }
  li.completing .check svg { opacity: 1; }

  .body { flex: 1; min-width: 0; }
  .summary { color: var(--primary-text-color); font-size: 0.95em; line-height: 1.35; word-wrap: break-word; }
  .desc { color: var(--secondary-text-color); font-size: 0.8em; margin-top: 2px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta { display: flex; align-items: center; gap: 6px; margin-top: 3px; font-size: 0.78em; }
  .chip { display: inline-flex; align-items: center; gap: 3px; }
  .chip svg { width: 12px; height: 12px; }
  .chip.overdue { color: ${OVERDUE_COLOR}; }
  .chip.today { color: ${TODAY_COLOR}; }
  .chip.repeat { color: var(--secondary-text-color); }

  .project { flex: none; max-width: 35%; color: var(--secondary-text-color); font-size: 0.75em;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; text-align: right; }

  .empty { text-align: center; padding: 28px 8px 20px; color: var(--secondary-text-color); }
  .empty svg { width: 40px; height: 40px; color: ${TODAY_COLOR}; opacity: .85; }
  .empty .big { color: var(--primary-text-color); font-weight: 600; margin-top: 8px; }
  .empty .small { font-size: 0.85em; margin-top: 2px; }

  .status { font-size: 0.8em; color: var(--secondary-text-color); padding: 6px 0; }
  .error { font-size: 0.8em; color: var(--error-color, #d1453b); padding: 6px 0; }

  .add-row { display: flex; align-items: center; gap: 10px; padding: 10px 0 8px; cursor: pointer;
    color: var(--secondary-text-color); background: none; border: none; font: inherit; font-size: 0.92em; width: 100%; text-align: left; }
  .add-row .plus { width: 18px; height: 18px; display: grid; place-items: center; border-radius: 50%; color: var(--primary-color); }
  .add-row .plus svg { width: 13px; height: 13px; }
  .add-row:hover { color: var(--primary-color); }
  .add-row:hover .plus { background: var(--primary-color); color: var(--text-primary-color, #fff); }

  form.add { border: 1px solid var(--divider-color); border-radius: 10px; padding: 10px; margin: 10px 0 8px; }
  form.add input, form.add select { font: inherit; color: var(--primary-text-color); background: transparent; }
  form.add .title-in { width: 100%; border: none; outline: none; font-size: 0.95em; font-weight: 600; padding: 2px 0 8px; box-sizing: border-box; }
  form.add .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  form.add .time-in, form.add select { border: 1px solid var(--divider-color); border-radius: 6px; padding: 4px 6px; font-size: 0.82em; }
  form.add select option { background: var(--card-background-color, #fff); color: var(--primary-text-color); }
  form.add .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px;
    border-top: 1px solid var(--divider-color); padding-top: 10px; }
  .btn { font: inherit; font-size: 0.85em; font-weight: 600; border-radius: 6px; padding: 6px 12px; cursor: pointer; border: none; }
  .btn.secondary { background: color-mix(in srgb, var(--secondary-text-color) 15%, transparent); color: var(--primary-text-color); }
  .btn.primary { background: #dc4c3e; color: #fff; }
  .btn.primary[disabled] { opacity: .5; cursor: default; }
`;

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

class TodoistTodayCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { ...DEFAULT_CONFIG };
    this._hass = null;
    this._entities = []; // resolved entity ids
    this._discovered = false;
    this._discovering = null;
    this._items = []; // flattened needs_action items with metadata
    this._errors = {}; // entity_id -> message
    this._loaded = false;
    this._fetching = false;
    this._refetchQueued = false;
    this._stateSig = "";
    this._timer = null;
    this._hidden = new Map(); // key -> expiry ms (optimistically completed/rescheduled)
    this._addOpen = false;
    this._busy = false;
    this._toast = "";
    this._built = false;
    // Optional Todoist API enrichment (assignee, priority, recurrence)
    this._meta = null; // Map task id -> { responsible_uid, priority, labels, recurring }
    this._metaAt = 0;
    this._metaPromise = null;
    this._myUid = null;
    this._todoistError = "";
    this._token = "";
  }

  // ----- Lovelace API -----

  static getConfigElement() {
    return document.createElement("todoist-today-card-editor");
  }

  static getStubConfig() {
    return { title: "Today", entities: "auto" };
  }

  setConfig(config) {
    if (!config) throw new Error("Invalid configuration");
    let entities = config.entities ?? "auto";
    if (typeof entities === "string" && entities !== "auto") entities = [entities];
    if (Array.isArray(entities)) {
      entities = entities
        .map((e) => (typeof e === "string" ? e : e?.entity))
        .filter(Boolean);
      for (const e of entities) {
        if (!e.startsWith("todo.")) throw new Error(`"${e}" is not a todo.* entity`);
      }
      if (entities.length === 0) entities = "auto";
    }
    this._config = { ...DEFAULT_CONFIG, ...config, entities };
    this._config.exclude_entities = [].concat(this._config.exclude_entities || []);
    this._config.refresh_interval = Math.max(10, Number(this._config.refresh_interval) || 60);
    // rest_command (token kept server-side) takes precedence over a token in the card config
    const restCmd = String(this._config.todoist_rest_command || "").trim().replace(/^rest_command\./, "");
    const token = String(this._config.todoist_token || "").trim();
    this._restCmd = restCmd;
    const source = restCmd ? `cmd:${restCmd}` : token ? `tok:${token}` : "";
    if (source !== this._token) {
      this._token = source;
      this._meta = null;
      this._metaAt = 0;
      this._myUid = null;
      this._todoistError = "";
    }
    this._config.max_height = normalizeHeight(this._config.max_height);
    this._discovered = false;
    this._stateSig = "";
    this._built = false;
    if (this.isConnected) this._startTimer();
    if (this._hass) this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  getCardSize() {
    return 2 + Math.min(10, this._visibleCount());
  }

  getGridOptions() {
    return { columns: 12, min_columns: 4, rows: "auto", min_rows: 2 };
  }

  connectedCallback() {
    this._startTimer();
    if (this._hass) this._update(true);
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
  }

  _startTimer() {
    clearInterval(this._timer);
    this._timer = setInterval(() => this._fetch(), this._config.refresh_interval * 1000);
  }

  // ----- Data -----

  async _discover() {
    const hass = this._hass;
    const cfg = this._config;
    let list;
    if (Array.isArray(cfg.entities)) {
      list = cfg.entities;
    } else {
      try {
        const reg = await hass.callWS({ type: "config/entity_registry/list" });
        list = reg
          .filter(
            (e) =>
              e.platform === "todoist" &&
              e.entity_id.startsWith("todo.") &&
              e.disabled_by === null
          )
          .map((e) => e.entity_id);
      } catch (err) {
        console.warn("todoist-today-card: entity registry lookup failed, falling back", err);
        list = Object.keys(hass.states).filter((id) => id.startsWith("todo."));
      }
    }
    const exclude = new Set(cfg.exclude_entities);
    this._entities = list.filter((id) => !exclude.has(id));
    this._discovered = true;
  }

  _computeSig() {
    return this._entities
      .map((id) => {
        const s = this._hass.states[id];
        return s ? `${id}:${s.state}:${s.last_updated}` : `${id}:missing`;
      })
      .join("|");
  }

  async _update(force = false) {
    if (!this._hass) return;
    if (!this._built) this._build();
    if (!this._discovered) {
      if (!this._discovering) {
        this._discovering = this._discover().finally(() => (this._discovering = null));
      }
      await this._discovering;
      force = true;
    }
    const sig = this._computeSig();
    if (force || sig !== this._stateSig) {
      this._stateSig = sig;
      this._fetch();
    }
  }

  async _fetch() {
    if (!this._hass || !this._discovered) return;
    if (this._fetching) {
      this._refetchQueued = true;
      return;
    }
    this._fetching = true;
    try {
      const hass = this._hass;
      const errors = {};
      const metaSync = this._syncTodoist();
      const results = await Promise.all(
        this._entities.map(async (entityId) => {
          const st = hass.states[entityId];
          if (!st || st.state === "unavailable") {
            if (!st) errors[entityId] = "entity not found";
            else errors[entityId] = "unavailable";
            return [];
          }
          try {
            const res = await hass.callWS({ type: "todo/item/list", entity_id: entityId });
            const project = st.attributes?.friendly_name || entityId.replace(/^todo\./, "");
            return (res?.items || [])
              .filter((it) => it.status === "needs_action")
              .map((it) => ({
                ...it,
                summary: it.summary ?? "",
                entity_id: entityId,
                project,
                _key: `${entityId}|${it.uid ?? it.summary}`,
                _due: parseDue(it.due),
                _priority: getPriority(it),
                _recurring: isRecurring(it),
              }));
          } catch (err) {
            errors[entityId] = err?.message || String(err);
            return [];
          }
        })
      );
      this._items = results.flat();
      this._errors = errors;
      await metaSync;
      // A task we have no Todoist data for yet (just created, or reassigned) could be
      // someone else's: refresh the lookup before showing it.
      if (this._meta && this._items.some((it) => it.uid && !this._meta.has(String(it.uid)))) {
        await this._syncTodoist(10000);
      }
      this._loaded = true;
      this._renderList();
    } finally {
      this._fetching = false;
      if (this._refetchQueued) {
        this._refetchQueued = false;
        this._fetch();
      }
    }
  }

  /**
   * Pull task metadata HA doesn't expose (assignee, priority, recurrence) straight
   * from the Todoist API. Only runs when `todoist_token` is set. `minAge` throttles calls.
   */
  _syncTodoist(minAge = 15000) {
    if (!this._token) return Promise.resolve();
    if (this._metaPromise) return this._metaPromise;
    if (this._metaAt && Date.now() - this._metaAt < minAge) return Promise.resolve();
    const token = this._token;
    const get = (path) => this._todoistGet(path);
    this._metaPromise = (async () => {
      try {
        if (!this._myUid) this._myUid = String((await get("user")).id);
        const meta = new Map();
        let cursor = null;
        for (let page = 0; page < 50; page++) {
          const q = new URLSearchParams({ limit: "200" });
          if (cursor) q.set("cursor", cursor);
          const data = await get(`tasks?${q}`);
          for (const t of data.results || []) {
            meta.set(String(t.id), {
              responsible_uid: t.responsible_uid ? String(t.responsible_uid) : null,
              priority: t.priority,
              labels: t.labels || [],
              recurring: Boolean(t.due?.is_recurring),
            });
          }
          cursor = data.next_cursor;
          if (!cursor) break;
        }
        if (token !== this._token) return; // config changed mid-flight
        this._meta = meta;
        this._todoistError = "";
      } catch (err) {
        if (token !== this._token) return;
        this._todoistError = err?.message || String(err);
        console.warn("todoist-today-card: Todoist API lookup failed", err);
      } finally {
        this._metaAt = Date.now();
        this._metaPromise = null;
      }
    })();
    return this._metaPromise;
  }

  /**
   * GET a Todoist API v1 path (e.g. "user", "tasks?limit=200"). Goes through the
   * configured rest_command when set, so the token stays on the HA server; otherwise
   * calls Todoist directly from the browser with `todoist_token`.
   */
  async _todoistGet(path) {
    if (this._restCmd) {
      let res;
      try {
        res = await this._hass.callWS({
          type: "call_service",
          domain: "rest_command",
          service: this._restCmd,
          service_data: { path },
          return_response: true,
        });
      } catch (err) {
        const msg = err?.message || String(err);
        if (/not found/i.test(msg) || err?.code === "not_found") {
          throw new Error(`rest_command.${this._restCmd} not found (check configuration.yaml and restart Home Assistant)`);
        }
        throw new Error(`rest_command.${this._restCmd} failed: ${msg}`);
      }
      const r = res?.response ?? res;
      if (r?.status === 401 || r?.status === 403) {
        throw new Error(`Todoist rejected the token in rest_command.${this._restCmd} (secrets.yaml value must start with "Bearer ")`);
      }
      if (!r || r.status >= 400) throw new Error(`Todoist API error ${r?.status ?? "?"} via rest_command.${this._restCmd}`);
      if (!r.content || typeof r.content !== "object") {
        throw new Error(`rest_command.${this._restCmd} didn't return JSON (check its url)`);
      }
      return r.content;
    }
    const tok = String(this._config.todoist_token || "").trim();
    const res = await fetch(`${TODOIST_API}/${path}`, {
      headers: { Authorization: `Bearer ${tok}` },
    });
    if (res.status === 401 || res.status === 403) throw new Error("Todoist token was rejected");
    if (!res.ok) throw new Error(`Todoist API error ${res.status}`);
    return res.json();
  }

  /** Apply Todoist API metadata: drop tasks assigned to others, fill in priority/recurrence. */
  _enrich(items) {
    if (!this._meta) return items;
    const hideOthers = this._config.hide_others_tasks !== false;
    const out = [];
    for (const it of items) {
      const m = it.uid != null ? this._meta.get(String(it.uid)) : undefined;
      if (!m) {
        out.push(it);
        continue;
      }
      if (hideOthers && m.responsible_uid && m.responsible_uid !== this._myUid) continue;
      out.push({
        ...it,
        _priority: getPriority({ priority: m.priority, labels: m.labels }),
        _recurring: m.recurring || it._recurring,
      });
    }
    return out;
  }

  _groups() {
    const now = Date.now();
    for (const [k, exp] of this._hidden) if (exp < now) this._hidden.delete(k);
    const items = this._enrich(this._items).filter((it) => !this._hidden.has(it._key));
    const g = groupAndSort(items, new Date());
    if (!this._config.include_overdue) g.overdue = [];
    return g;
  }

  _visibleCount() {
    if (!this._loaded) return 0;
    const g = this._groups();
    return g.overdue.length + g.today.length;
  }

  // ----- Actions -----

  _findItem(key) {
    return this._items.find((it) => it._key === key);
  }

  async _complete(key, li) {
    const task = this._findItem(key);
    if (!task || li.classList.contains("completing")) return;
    li.classList.add("completing");
    this._hidden.set(key, Date.now() + 30000);
    const started = Date.now();
    const removeTimer = setTimeout(() => li.classList.add("removing"), 450);
    try {
      await this._hass.callService("todo", "update_item", {
        entity_id: task.entity_id,
        item: task.uid || task.summary,
        status: "completed",
      });
      // Let the strikethrough and fade finish before re-rendering the list
      await new Promise((r) => setTimeout(r, Math.max(0, 850 - (Date.now() - started))));
    } catch (err) {
      clearTimeout(removeTimer);
      this._hidden.delete(key);
      this._showToast(`Couldn't complete "${task.summary}": ${err?.message || err}`);
    }
    this._fetch();
  }

  async _rescheduleOverdue(btn) {
    const { overdue } = this._groups();
    if (!overdue.length) return;
    btn.disabled = true;
    const todayStr = dateKey(new Date());
    const failures = [];
    await Promise.all(
      overdue.map(async (task) => {
        const data = { entity_id: task.entity_id, item: task.uid || task.summary };
        if (task._due.hasTime) {
          const d = task._due.date;
          data.due_datetime = `${todayStr} ${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
        } else {
          data.due_date = todayStr;
        }
        try {
          await this._hass.callService("todo", "update_item", data);
        } catch (err) {
          failures.push(task.summary);
        }
      })
    );
    if (failures.length) this._showToast(`Couldn't reschedule: ${failures.join(", ")}`);
    btn.disabled = false;
    this._fetch();
  }

  _defaultAddEntity() {
    const cfg = this._config.default_add_entity;
    if (cfg && this._entities.includes(cfg)) return cfg;
    if (cfg && this._hass?.states[cfg]) return cfg;
    if (this._entities.includes("todo.inbox")) return "todo.inbox";
    const inbox = this._entities.find(
      (id) => (this._hass?.states[id]?.attributes?.friendly_name || "").toLowerCase() === "inbox"
    );
    return inbox || this._entities[0] || "";
  }

  async _addTask(form) {
    const title = form.querySelector(".title-in").value.trim();
    const time = form.querySelector(".time-in").value;
    const entity = form.querySelector("select").value;
    if (!title || !entity) return;
    const todayStr = dateKey(new Date());
    const data = { entity_id: entity, item: title };
    if (time) data.due_datetime = `${todayStr} ${time}:00`;
    else data.due_date = todayStr;
    const submit = form.querySelector(".btn.primary");
    submit.disabled = true;
    try {
      await this._hass.callService("todo", "add_item", data);
      form.querySelector(".title-in").value = "";
      form.querySelector(".time-in").value = "";
      form.querySelector(".title-in").focus();
      this._fetch();
    } catch (err) {
      this._showToast(`Couldn't add task: ${err?.message || err}`);
    } finally {
      submit.disabled = !form.querySelector(".title-in").value.trim();
    }
  }

  _showToast(msg) {
    this._toast = msg;
    this._renderList();
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this._toast = "";
      this._renderList();
    }, 6000);
  }

  // ----- Rendering -----

  _build() {
    const c = this._config;
    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <ha-card class="${c.compact ? "compact" : ""}">
        <div class="wrap">
          ${c.title && c.show_title !== false ? `<header><h1>${escapeHtml(c.title)}</h1><span class="count"></span></header>` : ""}
          <div class="list"${c.max_height ? ` style="max-height:${escapeHtml(c.max_height)}"` : ""}><div class="status">Loading tasks…</div></div>
          <div class="adder"></div>
        </div>
      </ha-card>`;
    this.shadowRoot.querySelector(".list").addEventListener("click", (ev) => {
      const check = ev.target.closest(".check");
      if (check) {
        const li = check.closest("li.task");
        this._complete(li.dataset.key, li);
        return;
      }
      const resched = ev.target.closest(".reschedule");
      if (resched) this._rescheduleOverdue(resched);
    });
    this._built = true;
    this._addOpen = false;
    this._renderAdder();
    if (this._loaded) this._renderList();
  }

  _renderTask(task, overdue) {
    const c = this._config;
    const locale = this._hass?.locale?.language || this._hass?.language || undefined;
    const color = PRIORITY_COLORS[task._priority];
    const now = new Date();
    let chip = "";
    if (overdue) {
      chip = `<span class="chip overdue">${ICONS.calendar}${escapeHtml(fmtOverdue(task._due, now, locale))}</span>`;
    } else if (task._due.hasTime) {
      chip = `<span class="chip today">${ICONS.clock}${escapeHtml(fmtTime(task._due.date, locale))}</span>`;
    }
    const repeat = task._recurring ? `<span class="chip repeat" title="Recurring">${ICONS.repeat}</span>` : "";
    const desc =
      c.show_description && task.description
        ? `<div class="desc">${escapeHtml(task.description.split("\n")[0])}</div>`
        : "";
    const meta = chip || repeat ? `<div class="meta">${chip}${repeat}</div>` : "";
    const project = c.show_project_tag
      ? `<div class="project" title="${escapeHtml(task.project)}"># ${escapeHtml(task.project)}</div>`
      : "";
    return `
      <li class="task" data-key="${escapeHtml(task._key)}">
        <button class="check" style="--c:${color}" aria-label="Complete ${escapeHtml(task.summary)}">${ICONS.check}</button>
        <div class="body">
          <div class="summary">${escapeHtml(task.summary)}</div>
          ${desc}${meta}
        </div>
        ${project}
      </li>`;
  }

  _renderList() {
    if (!this._built) return;
    const root = this.shadowRoot;
    const list = root.querySelector(".list");
    const { overdue, today } = this._groups();
    const total = overdue.length + today.length;
    const count = root.querySelector("header .count");
    if (count) count.innerHTML = total ? `${total} task${total === 1 ? "" : "s"}` : "";

    const errorIds = Object.keys(this._errors).filter((id) => this._errors[id] !== "unavailable");
    let html = "";
    if (this._toast) html += `<div class="error">${escapeHtml(this._toast)}</div>`;

    if (this._entities.length === 0) {
      html += `<div class="status">No Todoist lists found. Set up the Todoist integration, or list <code>todo.*</code> entities under <code>entities:</code>.</div>`;
    } else if (total === 0) {
      html += `
        <div class="empty">
          ${ICONS.done}
          <div class="big">All clear for today</div>
          <div class="small">Enjoy the rest of your day.</div>
        </div>`;
    } else {
      if (overdue.length) {
        html += `
          <section class="overdue">
            <div class="sec-head"><h2>Overdue</h2><button class="link-btn reschedule">Reschedule</button></div>
            <ul>${overdue.map((t) => this._renderTask(t, true)).join("")}</ul>
          </section>`;
      }
      if (today.length) {
        const now = new Date();
        const locale = this._hass?.locale?.language || this._hass?.language || undefined;
        const md = now.toLocaleDateString(locale, { month: "short", day: "numeric" });
        const wd = now.toLocaleDateString(locale, { weekday: "long" });
        html += `
          <section class="today">
            <div class="sec-head"><h2>${escapeHtml(md)} <span class="sub">· Today · ${escapeHtml(wd)}</span></h2></div>
            <ul>${today.map((t) => this._renderTask(t, false)).join("")}</ul>
          </section>`;
      }
    }
    if (this._todoistError) {
      html += `<div class="error">${escapeHtml(this._todoistError)}. Tasks assigned to others aren't being filtered.</div>`;
    }
    if (errorIds.length) {
      html += `<div class="error">Couldn't load: ${errorIds.map(escapeHtml).join(", ")}</div>`;
    }
    const scroll = list.scrollTop;
    list.innerHTML = html;
    list.scrollTop = scroll;
    this._renderAdderOptions();
  }

  _renderAdder() {
    const adder = this.shadowRoot.querySelector(".adder");
    if (!adder) return;
    if (!this._config.show_add_task) {
      adder.innerHTML = "";
      return;
    }
    if (!this._addOpen) {
      adder.innerHTML = `<button class="add-row"><span class="plus">${ICONS.plus}</span>Add task</button>`;
      adder.querySelector(".add-row").addEventListener("click", () => {
        this._addOpen = true;
        this._renderAdder();
      });
      return;
    }
    adder.innerHTML = `
      <form class="add" autocomplete="off">
        <input class="title-in" type="text" placeholder="Task name" aria-label="Task name" />
        <div class="row">
          <input class="time-in" type="time" aria-label="Time (optional)" title="Time (optional)" />
          <select aria-label="Project"></select>
        </div>
        <div class="actions">
          <button type="button" class="btn secondary cancel">Cancel</button>
          <button type="submit" class="btn primary" disabled>Add task</button>
        </div>
      </form>`;
    const form = adder.querySelector("form");
    const title = form.querySelector(".title-in");
    const submit = form.querySelector(".btn.primary");
    title.addEventListener("input", () => (submit.disabled = !title.value.trim()));
    // Keep HA's dashboard keyboard shortcuts from firing while typing
    form.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Escape") {
        this._addOpen = false;
        this._renderAdder();
      }
    });
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this._addTask(form);
    });
    form.querySelector(".cancel").addEventListener("click", () => {
      this._addOpen = false;
      this._renderAdder();
    });
    this._renderAdderOptions(true);
    title.focus();
  }

  _renderAdderOptions(forceDefault = false) {
    const select = this.shadowRoot.querySelector("form.add select");
    if (!select || !this._hass) return;
    const current = forceDefault ? this._defaultAddEntity() : select.value || this._defaultAddEntity();
    const ids = [...this._entities];
    const def = this._config.default_add_entity;
    if (def && !ids.includes(def) && this._hass.states[def]) ids.unshift(def);
    const sig = ids.join("|");
    if (select.dataset.sig !== sig) {
      select.innerHTML = ids
        .map((id) => {
          const name = this._hass.states[id]?.attributes?.friendly_name || id;
          return `<option value="${escapeHtml(id)}"># ${escapeHtml(name)}</option>`;
        })
        .join("");
      select.dataset.sig = sig;
    }
    if (current && ids.includes(current)) select.value = current;
  }
}

// ---------------------------------------------------------------------------
// Visual editor
// ---------------------------------------------------------------------------

const EDITOR_LABELS = {
  title: "Title",
  show_title: "Show title",
  entities: "Todoist lists (leave empty to discover all automatically)",
  exclude_entities: "Exclude lists",
  default_add_entity: "Default list for new tasks (defaults to Inbox)",
  include_overdue: "Show Overdue section",
  show_project_tag: "Show project name",
  show_description: "Show task description",
  show_add_task: "Show “Add task” button",
  compact: "Compact rows",
  max_height: "Max list height (e.g. 400px or 50vh; scrolls past this, empty = no limit)",
  refresh_interval: "Refresh interval",
  todoist_rest_command: "rest_command name for Todoist (recommended: keeps the token on the server)",
  todoist_token: "Todoist API token (simpler but visible in dashboard config)",
  hide_others_tasks: "Hide tasks assigned to others",
};

const EDITOR_SCHEMA = [
  { name: "title", selector: { text: {} } },
  {
    name: "entities",
    selector: { entity: { multiple: true, filter: { domain: "todo" } } },
  },
  {
    name: "exclude_entities",
    selector: { entity: { multiple: true, filter: { domain: "todo" } } },
  },
  { name: "default_add_entity", selector: { entity: { filter: { domain: "todo" } } } },
  {
    type: "grid",
    name: "",
    schema: [
      { name: "show_title", selector: { boolean: {} } },
      { name: "include_overdue", selector: { boolean: {} } },
      { name: "show_project_tag", selector: { boolean: {} } },
      { name: "show_description", selector: { boolean: {} } },
      { name: "show_add_task", selector: { boolean: {} } },
      { name: "compact", selector: { boolean: {} } },
    ],
  },
  { name: "max_height", selector: { text: {} } },
  {
    name: "refresh_interval",
    selector: { number: { min: 10, max: 3600, step: 5, mode: "box", unit_of_measurement: "s" } },
  },
  { name: "todoist_rest_command", selector: { text: {} } },
  { name: "todoist_token", selector: { text: { type: "password" } } },
  { name: "hide_others_tasks", selector: { boolean: {} } },
];

class TodoistTodayCardEditor extends HTMLElement {
  constructor() {
    super();
    this._config = {};
    this._hass = null;
    this._form = null;
  }

  setConfig(config) {
    this._config = config || {};
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
    else this._render();
  }

  async connectedCallback() {
    // ha-form is lazy-loaded by HA; make sure it is defined before using it.
    if (!customElements.get("ha-form") && window.loadCardHelpers) {
      try {
        const helpers = await window.loadCardHelpers();
        const card = await helpers.createCardElement({ type: "entities", entities: [] });
        await card.constructor.getConfigElement?.();
      } catch (_) {
        /* best effort */
      }
    }
    this._render();
  }

  _formData() {
    const c = { ...DEFAULT_CONFIG, ...this._config };
    return {
      ...c,
      entities: Array.isArray(c.entities) ? c.entities : [],
      exclude_entities: [].concat(c.exclude_entities || []),
    };
  }

  _render() {
    if (!this._hass || !customElements.get("ha-form")) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => EDITOR_LABELS[s.name] ?? s.name;
      this._form.addEventListener("value-changed", (ev) => this._changed(ev.detail.value));
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.schema = EDITOR_SCHEMA;
    this._form.data = this._formData();
  }

  _changed(value) {
    const config = { ...this._config, ...value, type: this._config.type || "custom:todoist-today-card" };
    config.entities = Array.isArray(value.entities) && value.entities.length ? value.entities : "auto";
    if (!config.exclude_entities?.length) delete config.exclude_entities;
    if (!config.default_add_entity) delete config.default_add_entity;
    if (!config.todoist_token) delete config.todoist_token;
    if (!config.todoist_rest_command) delete config.todoist_rest_command;
    if (!config.max_height) delete config.max_height;
    // Drop keys equal to defaults to keep YAML tidy
    for (const k of Object.keys(DEFAULT_CONFIG)) {
      if (k === "title" || k === "entities") continue;
      if (config[k] === DEFAULT_CONFIG[k]) delete config[k];
    }
    this._config = config;
    this.dispatchEvent(
      new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true })
    );
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

if (!customElements.get("todoist-today-card")) {
  customElements.define("todoist-today-card", TodoistTodayCard);
}
if (!customElements.get("todoist-today-card-editor")) {
  customElements.define("todoist-today-card-editor", TodoistTodayCardEditor);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "todoist-today-card")) {
  window.customCards.push({
    type: "todoist-today-card",
    name: "Todoist Today Card",
    description: "Todoist's Today view (overdue and today's tasks across all projects) built on HA todo entities.",
    preview: true,
    documentationURL: "https://github.com/Jacob-Rose/ha-todoist-card",
  });
}

console.info(
  `%c TODOIST-TODAY-CARD %c v${CARD_VERSION} `,
  "color:#fff;background:#dc4c3e;font-weight:700;border-radius:3px 0 0 3px",
  "color:#dc4c3e;background:#fff;border:1px solid #dc4c3e;border-radius:0 3px 3px 0"
);
