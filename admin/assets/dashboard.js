/* Dashboard statistics model — pure calculations shared with the portal.
   Each query result is an object: { ok: true, items: [...] }, { ok: false } or { restricted: true }.
   A failed query is never shown as a zero count. */
(function (root) {
  "use strict";

  function countBy(items, predicate) {
    return (items || []).filter(predicate).length;
  }

  function part(result, label, errors) {
    if (!result) {
      errors.push(label);
      return { state: "error", items: null };
    }
    if (result.restricted) return { state: "restricted", items: null };
    if (!result.ok) {
      errors.push(label);
      return { state: "error", items: null };
    }
    return { state: "ready", items: Array.isArray(result.items) ? result.items : [] };
  }

  function fromPart(source, predicate) {
    if (source.state !== "ready") return { state: source.state, value: null };
    return { state: "ready", value: countBy(source.items, predicate) };
  }

  function computeDashboardStats(results, role) {
    results = results || {};
    var errors = [];
    var isAdmin = role === "owner" || role === "admin";

    var articles = part(results.articles, "Articles", errors);
    var gallery = part(results.gallery, "Gallery images", errors);
    var albums = part(results.albums, "Albums", errors);
    var teachers = isAdmin ? part(results.teachers, "Active staff accounts", errors) : { state: "restricted", items: null };
    var enquiries = isAdmin ? part(results.enquiries, "Pending enquiries", errors) : { state: "restricted", items: null };

    var published = fromPart(articles, function (a) { return a.status === "published"; });
    var drafts = fromPart(articles, function (a) { return a.status === "draft"; });

    var pending;
    if (articles.state === "error" || gallery.state === "error") {
      pending = { state: "error", value: null };
      if (errors.indexOf("Pending approvals") === -1) errors.push("Pending approvals");
    } else if (articles.state === "restricted" || gallery.state === "restricted") {
      pending = { state: "restricted", value: null };
    } else {
      pending = {
        state: "ready",
        value: countBy(articles.items, function (a) { return ["submitted", "under_review"].indexOf(a.status) >= 0; })
          + countBy(gallery.items, function (p) { return p.status === "submitted"; })
      };
    }

    var photos = gallery.state === "ready"
      ? { state: "ready", value: gallery.items.length }
      : { state: gallery.state, value: null };
    var albumCount = albums.state === "ready"
      ? { state: "ready", value: albums.items.length }
      : { state: albums.state, value: null };
    var staff = fromPart(teachers, function (t) { return t.is_active === true; });
    var pendingEnquiries = fromPart(enquiries, function (e) { return e.status === "pending"; });

    return {
      published: published,
      drafts: drafts,
      pending: pending,
      photos: photos,
      albums: albumCount,
      staff: staff,
      enquiries: pendingEnquiries,
      errors: errors
    };
  }

  root.NaggalamaDashboard = {
    computeDashboardStats: computeDashboardStats
  };
})(typeof window !== "undefined" ? window : globalThis);
