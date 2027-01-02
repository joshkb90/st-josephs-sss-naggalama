/* Activity log display model — pure helpers shared by the Activity Logs page
   and the dashboard Recent Activity panel.
   Audit records keep actor_uid for audit integrity; this model only maps the
   stored identifier to a staff display name for display. */
(function (root) {
  "use strict";

  var UNKNOWN_ACTOR = "Unknown staff member";
  var SYSTEM_ACTOR = "System";

  function cleanText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === "function") return value.toDate();
    if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
    if (value instanceof Date) return value;
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function defaultFormatDate(value) {
    var d = toDate(value);
    return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  }

  /* Build one reusable map of staff UID -> registered name from a single
     teachers query result. Blank names are never stored. */
  function buildStaffLookup(rows) {
    var lookup = {};
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || typeof row.id !== "string") return;
      var name = cleanText(row.display_name) || cleanText(row.email);
      if (name) lookup[row.id] = name;
    });
    return lookup;
  }

  function resolveActorName(actorUid, lookup) {
    var uid = cleanText(actorUid);
    if (!uid) return SYSTEM_ACTOR;
    var name = lookup && typeof lookup === "object" ? cleanText(lookup[uid]) : "";
    return name || UNKNOWN_ACTOR;
  }

  function targetText(entry) {
    var entity = cleanText(entry && entry.entity);
    var id = cleanText(entry && entry.entity_id);
    if (entity && id) return entity + "/" + id;
    return entity || id;
  }

  function actorSpan(entry, lookup) {
    return '<span class="activity-actor">' + esc(resolveActorName(entry && entry.actor_uid, lookup)) + "</span>";
  }

  function renderActivityList(rows, lookup, formatDate) {
    rows = Array.isArray(rows) ? rows : [];
    var fmt = typeof formatDate === "function" ? formatDate : defaultFormatDate;
    if (!rows.length) return '<div class="empty">No activity logged yet.</div>';
    return '<ul class="activity-list">' + rows.map(function (entry) {
      entry = entry || {};
      var action = cleanText(entry.action) || "Activity";
      var target = targetText(entry);
      return '<li><strong class="activity-action">' + esc(action) + "</strong> · " + actorSpan(entry, lookup) +
        (target ? ' · <span class="activity-target">' + esc(target) + "</span>" : "") +
        ' · <span class="activity-date">' + esc(fmt(entry.created_at)) + "</span></li>";
    }).join("") + "</ul>";
  }

  function renderRecentActivity(items, lookup, formatDate) {
    items = Array.isArray(items) ? items : [];
    var fmt = typeof formatDate === "function" ? formatDate : defaultFormatDate;
    if (!items.length) return "<p class='muted'>No activity yet.</p>";
    return '<ul class="activity-list">' + items.map(function (entry) {
      entry = entry || {};
      var action = cleanText(entry.action) || "Activity";
      return '<li><strong class="activity-action">' + esc(action) + "</strong> · " + actorSpan(entry, lookup) +
        ' · <span class="activity-date">' + esc(fmt(entry.created_at)) + "</span></li>";
    }).join("") + "</ul>";
  }

  root.NaggalamaActivity = {
    UNKNOWN_ACTOR: UNKNOWN_ACTOR,
    SYSTEM_ACTOR: SYSTEM_ACTOR,
    buildStaffLookup: buildStaffLookup,
    resolveActorName: resolveActorName,
    renderActivityList: renderActivityList,
    renderRecentActivity: renderRecentActivity
  };
})(typeof window !== "undefined" ? window : globalThis);
