/* Naggalama Admin Portal controller — Firebase Authentication + Cloud Firestore.
   Permissions are enforced by Firestore Security Rules and the Cloudflare
   Worker; the interface only hides actions the signed-in role cannot use.
   Public self-registration is intentionally not offered. */
(function () {
  "use strict";
  var page = document.body.getAttribute("data-page") || "";
  var $ = function (id) { return document.getElementById(id); };
  var profile = null;
  var user = null;
  var fs = null, authApi = null, cloudApi = null, backendApi = null, firebaseApp = null;
  var activityApi = window.NaggalamaActivity || null;
  var staffNameLookupPromise = null;
  var PAGE_ROLES = {
    staff: ["owner", "admin"],
    settings: ["owner", "admin"],
    activity: ["owner", "admin"],
    enquiries: ["owner", "admin"],
    approvals: ["owner", "admin"]
  };

  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === "function") return value.toDate();
    if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
    if (value instanceof Date) return value;
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  var fmtDate = function (value) {
    var d = toDate(value);
    return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  };
  function millis(value) { var d = toDate(value); return d ? d.getTime() : 0; }
  function sanitizeArticle(html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = html || "";
    var allowed = { p: 1, br: 1, h2: 1, h3: 1, h4: 1, strong: 1, b: 1, em: 1, i: 1, u: 1, ul: 1, ol: 1, li: 1, blockquote: 1, a: 1, img: 1, figure: 1, figcaption: 1, hr: 1, table: 1, thead: 1, tbody: 1, tr: 1, th: 1, td: 1, sub: 1, sup: 1, code: 1, pre: 1 };
    var blocked = { script: 1, style: 1, iframe: 1, object: 1, embed: 1, form: 1, input: 1, button: 1, textarea: 1, select: 1, svg: 1, math: 1, template: 1, link: 1, meta: 1 };
    function safeUrl(value, image) {
      var s = String(value || "").trim();
      if (!s || /[\\\u0000-\u001f]/.test(s) || /^\/\//.test(s)) return false;
      if (/^(https?):/i.test(s)) return /^https:/i.test(s) || (!image && /^http:/i.test(s));
      if (/^(mailto:|tel:)/i.test(s)) return !image;
      return !/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^\\/.test(s);
    }
    function clean(parent) {
      Array.prototype.slice.call(parent.childNodes).forEach(function (n) {
        if (n.nodeType === 8) { n.remove(); return; }
        if (n.nodeType !== 1) return;
        var tag = n.tagName.toLowerCase();
        if (blocked[tag]) { n.remove(); return; }
        clean(n);
        if (!allowed[tag]) { while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n); n.remove(); return; }
        Array.prototype.slice.call(n.attributes).forEach(function (a) {
          var name = a.name.toLowerCase();
          var keep = (tag === "a" && (name === "href" || name === "target" || name === "title")) ||
            (tag === "img" && (name === "src" || name === "alt" || name === "title" || name === "width" || name === "height")) ||
            ((tag === "td" || tag === "th") && (name === "colspan" || name === "rowspan"));
          if (!keep || (name === "href" && !safeUrl(a.value, false)) || (name === "src" && !safeUrl(a.value, true))) n.removeAttribute(a.name);
        });
        if (tag === "img") n.setAttribute("loading", "lazy");
        if (tag === "a" && n.getAttribute("target") === "_blank") n.setAttribute("rel", "noopener noreferrer");
      });
    }
    clean(tpl.content);
    return tpl.innerHTML;
  }
  function toast(msg, err) {
    var t = $("toast"); if (!t) return;
    t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
    setTimeout(function () { t.classList.remove("show"); }, 4200);
  }
  function notice(msg, kind) {
    var n = document.createElement("div");
    n.className = "notice notice-" + (kind || "warn");
    n.textContent = msg;
    var top = document.querySelector(".admin-top");
    var card = document.querySelector(".login-card");
    if (top) top.parentNode.insertBefore(n, top.nextSibling);
    else if (card) card.insertBefore(n, card.querySelector("form") || null);
    else document.body.insertBefore(n, document.body.firstChild);
  }
  function skeletonMarkup(kind, count, label) {
    var out = '<span class="sr-only">' + esc(label || "Loading…") + "</span>";
    var n = count || 3, i;
    if (kind === "thumbs") {
      for (i = 0; i < n; i++) out += '<div class="skeleton-thumb" aria-hidden="true"><span class="skeleton skeleton-img"></span><div class="skeleton-body"><span class="skeleton skeleton-text"></span><span class="skeleton skeleton-text short"></span></div></div>';
      return out;
    }
    if (kind === "lines") {
      for (i = 0; i < n; i++) out += '<span class="skeleton skeleton-line' + (i === n - 1 ? " short" : "") + '" aria-hidden="true"></span>';
      return out;
    }
    for (i = 0; i < n; i++) out += '<div class="skeleton-panel" aria-hidden="true"><span class="skeleton skeleton-title"></span><span class="skeleton skeleton-text"></span><span class="skeleton skeleton-text short"></span><div class="skeleton-row"><span class="skeleton skeleton-pill"></span><span class="skeleton skeleton-pill"></span></div></div>';
    return out;
  }
  function showLoading(el, kind, count, label) {
    if (!el) return;
    el.setAttribute("aria-busy", "true");
    el.innerHTML = skeletonMarkup(kind, count, label);
  }
  function finishLoading(el) {
    if (el) el.removeAttribute("aria-busy");
  }
  function showLoadError(el, message) {
    if (!el) return;
    el.removeAttribute("aria-busy");
    el.innerHTML = '<div class="load-error" role="alert">' + esc(message || "This content could not be loaded. Reload the page and try again.") + "</div>";
  }
  function getStaffNameLookup() {
    if (!activityApi) return Promise.resolve({});
    if (!staffNameLookupPromise) {
      // One shared teachers query resolves every activity actor on the page.
      staffNameLookupPromise = fs.listTeachers().then(function (rows) {
        return activityApi.buildStaffLookup(rows);
      }).catch(function () { return {}; });
    }
    return staffNameLookupPromise;
  }
  function roleLabel(r) {
    return {
      owner: "Owner",
      admin: "Administrator",
      editor: "Editor"
    }[r] || r || "";
  }
  function authErrorMessage(error) {
    var code = error && error.code ? String(error.code) : "";
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/i.test(code)) {
      return "Sign-in failed. Check your email and password, or ask the school administrator for a new invitation.";
    }
    if (/operation-not-allowed/i.test(code)) return "Email/password sign-in is disabled in Firebase Authentication.";
    if (/unauthorized-domain/i.test(code)) return "This website's domain is not authorized in Firebase Authentication.";
    if (/invalid-api-key|api-key-not-valid|project-not-found/i.test(code)) return "Firebase Authentication is not configured correctly for this website.";
    if (/too-many-requests/i.test(code)) return "Too many sign-in attempts. Wait a few minutes and try again.";
    if (/network-request-failed/i.test(code)) return "The sign-in service could not be reached. Check your internet connection and try again.";
    if (/user-disabled/i.test(code)) return "This staff account has been disabled. Contact the school administrator.";
    return "Sign-in could not be completed. Check your connection and try again. If it continues, contact the portal administrator.";
  }
  function reportAuthFailure(operation, error) {
    var code = error && error.code ? String(error.code).replace(/[^A-Za-z0-9/_-]/g, "").slice(0, 80) : "unknown";
    var rawName = error && error.name ? String(error.name) : "";
    var name = /^[A-Za-z][A-Za-z0-9]*$/.test(rawName) ? rawName : "Error";
    console.error("[Naggalama portal] " + operation + " failed (" + name + "/" + code + ").");
  }
  function reportLoginRedirect(reason) {
    var allowedReasons = [
      "SESSION_MISSING", "ROLE_MISSING", "PROFILE_MISSING", "PROFILE_INACTIVE",
      "PROFILE_ROLE_MISMATCH", "OWNER_OWNERSHIP_MISMATCH"
    ];
    var safeReason = allowedReasons.indexOf(reason) >= 0 ? reason : "ROLE_MISSING";
    console.warn("[Naggalama portal] Temporary diagnostic: redirecting to login.", { reason: safeReason });
  }
  function reportSignInStage(lastSuccessfulStage, failingStage) {
    var allowedStages = [
      "login-form-validated", "firebase-services", "input-validation",
      "firebase-authentication", "forced-id-token-refresh", "verification-services",
      "token-claims", "staff-profile-read", "owner-ownership-read",
      "staff-role-validation", "role-rejection-signout", "sign-in-complete",
      "ROLE_MISSING", "PROFILE_MISSING", "PROFILE_INACTIVE",
      "PROFILE_ROLE_MISMATCH", "OWNER_OWNERSHIP_MISMATCH"
    ];
    var safeStage = function (stage) {
      return allowedStages.indexOf(stage) >= 0 ? stage : "unknown-stage";
    };
    console.warn("[Naggalama portal] Temporary sign-in stage diagnostic.", {
      lastSuccessfulStage: safeStage(lastSuccessfulStage),
      failingStage: safeStage(failingStage)
    });
  }
  function prepareLoginPage() {
    if (page !== "login") return;
    var form = $("loginForm");
    if (form) form.addEventListener("submit", function (event) {
      event.preventDefault();
    }, true);
    if (window.location.search || window.location.hash) {
      try {
        window.history.replaceState(null, document.title, window.location.pathname);
      } catch (error) {
        reportAuthFailure("login URL cleanup", error);
      }
    }
  }
  function isOwner() { return profile && profile.role === "owner"; }
  function isAdmin() { return profile && ["owner", "admin"].indexOf(profile.role) >= 0; }
  function isEditor() { return profile && ["owner", "admin", "editor"].indexOf(profile.role) >= 0; }
  function canCreateContent() { return isEditor(); }
  // Management ownership (managed_by) is separate from creator attribution.
  // Existing staff draft permissions still follow creator fields unchanged.
  function managesContent(record) { return !!(record && record.managed_by === user.uid); }
  function createdByUser(record, field) { return !!(record && record[field] === user.uid); }
  function slugify(s) {
    return String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "article";
  }
  function statusChip(st) {
    var cls = st === "published" ? "green" : (st === "draft" ? "" : (st === "archived" || st === "rejected" ? "red" : "gold"));
    return '<span class="chip ' + cls + '">' + esc(st) + "</span>";
  }
  var NAV_GROUPS = [
    { label: "Overview", items: [
      ["index.html", "Dashboard", "dashboard", "dash"],
      ["notifications.html", "Notifications", "notifications", "notifications"]
    ] },
    { label: "Content", items: [
      ["articles.html", "Articles", "articles", "articles"],
      ["gallery.html", "Gallery", "gallery", "gallery"],
      ["albums.html", "Albums", "albums", "albums"],
      ["announcements.html", "Announcements", "announcements", "announce"]
    ] },
    { label: "Administration", items: [
      ["approvals.html", "Content Approvals", "approvals", "approve", ["owner", "admin"]],
      ["enquiries.html", "Contact Enquiries", "enquiries", "mail", ["owner", "admin"]],
      ["staff.html", "Staff Management", "staff", "staff", ["owner", "admin"]],
      ["activity.html", "Activity Logs", "activity", "log", ["owner", "admin"]],
      ["settings.html", "Website Settings", "settings", "gear", ["owner", "admin"]]
    ] },
    { label: "Account", items: [
      ["profile.html", "My Profile", "profile", "user"],
      ["../index.html", "View Public Website", "public", "public"]
    ] }
  ];
  var ICON = {
    dash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
    articles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/></svg>',
    gallery: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
    albums: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
    announce: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>',
    approve: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>',
    staff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    log: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M4.2 4.2l2.8 2.8M17 17l2.8 2.8M1 12h4M19 12h4M4.2 19.8l2.8-2.8M17 7l2.8-2.8"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    notifications: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>',
    public: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>'
  };
  function isMobileNav() { return !!(window.matchMedia && window.matchMedia("(max-width:960px)").matches); }
  function setSidebarOpen(open, restoreFocus) {
    var side = $("adminSidebar"), overlay = $("adminNavOverlay"), toggle = $("adminMenuToggle");
    if (!side) return;
    var visible = !!open && isMobileNav();
    side.classList.toggle("open", visible);
    document.body.classList.toggle("admin-nav-open", visible);
    if (overlay) overlay.classList.toggle("open", visible);
    if (toggle) {
      toggle.setAttribute("aria-expanded", visible ? "true" : "false");
      toggle.setAttribute("aria-label", visible ? "Close navigation menu" : "Open navigation menu");
      if (restoreFocus && visible === false) toggle.focus();
    }
  }
  var drawerBound = false;
  function ensureDrawerControls() {
    if (!$("adminMenuToggle")) {
      var top = document.querySelector(".admin-top");
      if (top) {
        var btn = document.createElement("button");
        btn.type = "button"; btn.id = "adminMenuToggle"; btn.className = "admin-menu-toggle";
        btn.setAttribute("aria-controls", "adminSidebar");
        btn.setAttribute("aria-expanded", "false");
        btn.setAttribute("aria-label", "Open navigation menu");
        btn.innerHTML = ICON.menu;
        top.insertBefore(btn, top.firstChild);
      }
    }
    if (!$("adminNavOverlay")) {
      var ov = document.createElement("div");
      ov.id = "adminNavOverlay"; ov.className = "admin-overlay";
      document.body.appendChild(ov);
    }
    if (!drawerBound) {
      drawerBound = true;
      var toggle = $("adminMenuToggle");
      if (toggle) toggle.addEventListener("click", function () {
        var side = $("adminSidebar");
        setSidebarOpen(!(side && side.classList.contains("open")));
      });
      var overlay = $("adminNavOverlay");
      if (overlay) overlay.addEventListener("click", function () { setSidebarOpen(false, true); });
      document.addEventListener("keydown", function (e) {
        var side = $("adminSidebar");
        if (e.key === "Escape" && side && side.classList.contains("open")) setSidebarOpen(false, true);
      });
      window.addEventListener("resize", function () { if (!isMobileNav()) setSidebarOpen(false); });
    }
  }
  function renderSidebar() {
    var side = $("adminSidebar"); if (!side) return;
    var navHtml = NAV_GROUPS.map(function (group) {
      var links = group.items.filter(function (n) {
        return !n[4] || n[4].indexOf(profile.role) >= 0;
      }).map(function (n) {
        var active = page === n[2];
        return '<a href="' + n[0] + '"' + (active ? ' class="active" aria-current="page"' : "") + ">" + (ICON[n[3]] || "") + "<span>" + n[1] + "</span>" +
          (n[2] === "notifications" ? '<span id="noticeCount" class="side-badge" style="display:none"></span>' : "") + "</a>";
      }).join("");
      if (!links) return "";
      return '<div class="side-group-label">' + group.label + "</div>" + links;
    }).join("");
    var displayName = profile ? (profile.display_name || profile.email) : "";
    var email = profile ? (profile.email || "") : "";
    var avatar = displayName ? displayName.trim().charAt(0).toUpperCase() : "S";
    side.innerHTML =
      '<div class="brandbox"><img src="../assets/img/web/Logo-1.jpg" alt="St. Joseph\'s SSS Naggalama crest"><div><div class="bname">St. Joseph&rsquo;s SSS Naggalama</div><div class="brole">Staff Portal &middot; ' +
      esc(roleLabel(profile ? profile.role : "")) + '</div></div></div>' +
      '<div class="sidebar-scroll"><nav class="side-nav" aria-label="Staff portal navigation">' + navHtml + '</nav></div>' +
      '<div class="side-foot"><div class="side-user"><span class="side-user-avatar" aria-hidden="true">' + esc(avatar) + '</span><span class="side-user-text"><span class="side-user-name">' + esc(displayName) + '</span><span class="side-user-role">' + esc(email) + '</span></span></div><button class="side-logout" id="logoutBtn" type="button">' + ICON.logout + 'Log out</button></div>';
    ensureDrawerControls();
    setSidebarOpen(false);
    side.querySelectorAll(".side-nav a").forEach(function (link) {
      link.addEventListener("click", function () { setSidebarOpen(false); });
    });
    var lo = $("logoutBtn");
    if (lo) lo.addEventListener("click", function () {
      lo.disabled = true;
      authApi.signOut().then(function () { window.location.href = "login.html"; })
        .catch(function (e) { toast((e && e.message) || "Could not sign out. Please try again.", true); lo.disabled = false; });
    });
    if (fs) fs.listOwnNotifications(100).then(function (items) {
      var badge = $("noticeCount");
      var unread = items.filter(function (n) { return !n.read_at; }).length;
      if (badge && unread) { badge.textContent = unread > 99 ? "99+" : String(unread); badge.style.display = ""; }
    }).catch(function () {});
  }

  var controllers = {
    dashboard: function () {
      if (!profile) return;
      function settle(promise) {
        return Promise.resolve(promise).then(function (items) {
          return { ok: true, items: items || [] };
        }, function () {
          return { ok: false, items: null };
        });
      }
      function renderStat(id, stat) {
        var el = $(id); if (!el) return;
        if (stat && stat.state === "ready") {
          el.textContent = String(stat.value);
          el.classList.remove("stat-error");
        } else {
          el.textContent = "Unavailable";
          el.classList.toggle("stat-error", !!stat && stat.state === "error");
        }
      }
      var grid = $("dashboardStats");
      if (grid) grid.setAttribute("aria-busy", "true");
      var articlesPromise = fs.listStaffRecords("articles");
      var galleryPromise = fs.listStaffRecords("gallery");
      var albumsPromise = fs.listStaffRecords("gallery_albums");
      var teachersPromise = isAdmin() ? fs.listTeachers() : Promise.resolve({ restricted: true });
      var enquiriesPromise = isAdmin() ? fs.listEnquiries() : Promise.resolve({ restricted: true });
      Promise.all([
        settle(articlesPromise),
        settle(galleryPromise),
        settle(albumsPromise),
        isAdmin() ? settle(teachersPromise) : Promise.resolve({ restricted: true }),
        isAdmin() ? settle(enquiriesPromise) : Promise.resolve({ restricted: true })
      ]).then(function (res) {
        var compute = window.NaggalamaDashboard && window.NaggalamaDashboard.computeDashboardStats;
        if (!compute) {
          ["statPublished", "statDrafts", "statPending", "statPhotos", "statAlbums", "statStaff", "statEnquiries"].forEach(function (id) {
            renderStat(id, { state: "error" });
          });
          if (grid) grid.setAttribute("aria-busy", "false");
          return;
        }
        var stats = compute({
          articles: res[0], gallery: res[1], albums: res[2],
          teachers: res[3], enquiries: res[4]
        }, profile.role);
        renderStat("statPublished", stats.published);
        renderStat("statDrafts", stats.drafts);
        renderStat("statPending", stats.pending);
        renderStat("statPhotos", stats.photos);
        renderStat("statAlbums", stats.albums);
        renderStat("statStaff", stats.staff);
        renderStat("statEnquiries", stats.enquiries);
        var errorBox = $("dashboardError");
        if (errorBox) {
          if (stats.errors && stats.errors.length) {
            errorBox.textContent = "Some dashboard figures could not be loaded: " + stats.errors.join(", ") + ". Reload the page to try again.";
            errorBox.style.display = "";
          } else {
            errorBox.textContent = "";
            errorBox.style.display = "none";
          }
        }
        if (grid) grid.setAttribute("aria-busy", "false");
      });
      if (isAdmin()) {
        fs.listAuditLogs(8).then(function (items) {
          return getStaffNameLookup().then(function (lookup) {
            $("recentActivity").innerHTML = activityApi
              ? activityApi.renderRecentActivity(items, lookup, fmtDate)
              : "<p class='muted'>Activity could not be loaded.</p>";
          });
        }).catch(function () { $("recentActivity").innerHTML = "<p class='muted'>Activity could not be loaded.</p>"; });
      } else {
        $("recentActivity").innerHTML = "<p class='muted'>Activity logs are available to Administrators and Owners.</p>";
      }
      fs.listStaffRecords("announcements").then(function (items) {
        items = items.sort(function (a, b) { return millis(b.created_at) - millis(a.created_at); }).slice(0, 5);
        $("recentAnnounce").innerHTML = items.length
          ? "<ul>" + items.map(function (x) { return "<li>" + esc(x.title) + " " + statusChip(x.is_published ? "published" : "draft") + "</li>"; }).join("") + "</ul>"
          : "<p class='muted'>No announcements yet.</p>";
      }).catch(function () { $("recentAnnounce").innerHTML = "<p class='muted'>Announcements could not be loaded.</p>"; });
      fs.listOwnNotifications(5).then(function (items) {
        $("recentNotifications").innerHTML = items.length
          ? "<ul>" + items.map(function (n) { return "<li>" + esc(n.message || "Notification") + " · " + fmtDate(n.created_at) + (n.read_at ? "" : " <strong>(new)</strong>") + "</li>"; }).join("") + "</ul>"
          : "<p class='muted'>Notifications will appear here when an authorized system workflow is enabled.</p>";
      }).catch(function () { $("recentNotifications").innerHTML = "<p class='muted'>Notifications could not be loaded.</p>"; });
    },

    articles: function () {
      var listEl = $("articleList"), formEl = $("articleFormWrap"), statusFilter = "all";
      var editingId = null, cached = [];
      $("newArticleBtn").hidden = !canCreateContent();
      if (!canCreateContent()) $("newArticleBtn").setAttribute("aria-hidden", "true");
      function load() {
        showLoading(listEl, "cards", 3, "Loading articles…");
        fs.listStaffRecords("articles").then(function (rows) {
          cached = rows.sort(function (a, b) { return millis(b.updated_at || b.created_at) - millis(a.updated_at || a.created_at); });
          var shown = statusFilter === "all" ? cached : cached.filter(function (a) { return a.status === statusFilter; });
          if (!shown.length) { listEl.innerHTML = '<div class="empty">No articles in this view yet.</div>'; finishLoading(listEl); return; }
          listEl.innerHTML = shown.map(function (a) {
            var creatorOwned = createdByUser(a, "author_id");
            var own = managesContent(a) || creatorOwned;
            var canEdit = isAdmin() || (own && ["draft", "changes_requested", "rejected"].indexOf(a.status) >= 0);
            var canSubmit = own && ["draft", "changes_requested", "rejected"].indexOf(a.status) >= 0;
            var canDelete = isAdmin() || (own && ["draft", "rejected", "archived"].indexOf(a.status) >= 0);
            var canArchive = isAdmin() || (isEditor() && own && ["draft", "changes_requested", "rejected"].indexOf(a.status) >= 0);
            return '<div class="panel" style="display:flex;gap:1em;align-items:flex-start;flex-wrap:wrap;justify-content:space-between">' +
              '<div style="min-width:220px;flex:1"><strong>' + esc(a.title) + "</strong> " + statusChip(a.status) +
              '<div style="font-size:.85rem;color:var(--grey)">' + esc(a.category || "") + " · " + esc(a.slug || "") + " · " + fmtDate(a.updated_at) + "</div></div>" +
              '<div class="actions" style="margin-top:0">' +
              '<button class="btn btn-outline btn-sm" data-act="preview" data-id="' + a.id + '">Preview</button>' +
              (isEditor() ? '<button class="btn btn-outline btn-sm" data-act="history" data-id="' + a.id + '">History</button>' : "") +
              (canEdit ? '<button class="btn btn-outline btn-sm" data-act="edit" data-id="' + a.id + '">Edit</button>' : "") +
              (canSubmit ? '<button class="btn btn-primary btn-sm" data-act="submit" data-id="' + a.id + '">Submit for approval</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(a.status) >= 0 ? '<button class="btn btn-gold btn-sm" data-act="approve" data-id="' + a.id + '">Approve</button>' : "") +
              (isAdmin() && (a.status === "approved" || (isOwner() && a.status !== "published")) ? '<button class="btn btn-primary btn-sm" data-act="publish" data-id="' + a.id + '">Publish</button>' : "") +
              (isAdmin() && a.status === "published" ? '<button class="btn btn-outline btn-sm" data-act="unpublish" data-id="' + a.id + '">Unpublish</button>' : "") +
              (canArchive && a.status !== "archived" ? '<button class="btn btn-outline btn-sm" data-act="archive" data-id="' + a.id + '">Archive</button>' : (isEditor() && own && a.status === "archived" ? '<button class="btn btn-outline btn-sm" data-act="restore" data-id="' + a.id + '">Restore</button>' : "")) +
              (canDelete ? '<button class="btn btn-danger btn-sm" data-act="delete" data-id="' + a.id + '">Delete</button>' : "") +
              "</div></div>";
          }).join("");
          finishLoading(listEl);
          listEl.querySelectorAll("button[data-act]").forEach(function (b) {
            b.addEventListener("click", function () { act(b.getAttribute("data-act"), b.getAttribute("data-id")); });
          });
        }).catch(function (e) { showLoadError(listEl, e.message || "Articles could not be loaded. Reload the page and try again."); });
      }
      function act(action, id) {
        if (action === "edit") return openEditor(id);
        if (action === "preview") return preview(id);
        if (action === "history") return showHistory(id);
        if (action === "delete" && !confirm("Delete this article permanently? This cannot be undone.")) return;
        var run;
        if (action === "submit") run = fs.submitArticle(id);
        else if (action === "delete") run = fs.deleteArticle(id);
        else if (action === "approve") run = fs.moderateArticle(id, "approve");
        else if (action === "publish") run = fs.moderateArticle(id, "publish");
        else if (action === "unpublish") run = fs.moderateArticle(id, "unpublish");
        else if (action === "archive") run = fs.moderateArticle(id, "archive");
        else if (action === "restore") run = fs.moderateArticle(id, "restore");
        if (!run) return;
        run.then(function () { toast("Article updated."); load(); })
          .catch(function (e) { toast(e.message || "The article could not be updated.", true); });
      }
      function preview(id) {
        var article = cached.find(function (a) { return a.id === id; });
        if (!article) return toast("Article not found. Reload the list.", true);
        $("previewBody").innerHTML = "<h2>" + esc(article.title) + '</h2><div class="article-body">' + sanitizeArticle(article.content || "") + "</div>";
        $("previewModal").classList.add("open");
      }
      function showHistory(id) {
        var article = cached.find(function (a) { return a.id === id; });
        if (!article) return toast("Article not found. Reload the list.", true);
        fs.listArticleRevisions(id).then(function (revisions) {
          var body = revisions.length ? revisions.map(function (revision, index) {
            return "<details" + (index === 0 ? " open" : "") + '><summary>Saved ' + esc(fmtDate(revision.created_at)) +
              " · " + esc(revision.edited_by || "Staff") + "</summary><div class=\"article-body\">" +
              sanitizeArticle(revision.content || "") + "</div></details>";
          }).join("") : '<p class="muted">No saved revisions are available for this article.</p>';
          $("previewBody").innerHTML = "<h2>Revision history: " + esc(article.title) + "</h2>" + body;
          $("previewModal").classList.add("open");
        }).catch(function (error) { toast(error.message || "Revision history could not be loaded.", true); });
      }
      $("previewClose").addEventListener("click", function () { $("previewModal").classList.remove("open"); });
      function openEditor(id) {
        if (!canCreateContent()) return toast("Your staff role cannot edit content.", true);
        editingId = id || null;
        formEl.style.display = "";
        var ed = $("rtEditor");
        if (!id) {
          $("afTitle").value = ""; $("afSlug").value = ""; $("afExcerpt").value = ""; $("afFeat").value = ""; ed.innerHTML = "";
          formEl.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        var article = cached.find(function (a) { return a.id === id; });
        if (!article) return toast("Article not found. Reload the list.", true);
        $("afTitle").value = article.title || ""; $("afSlug").value = article.slug || "";
        $("afCategory").value = article.category || "Uncategorized"; $("afExcerpt").value = article.excerpt || "";
        $("afFeat").value = article.featured_image_url || ""; ed.innerHTML = sanitizeArticle(article.content || "");
        formEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      $("newArticleBtn").addEventListener("click", function () { openEditor(null); });
      $("afTitle").addEventListener("input", function () { if (!editingId) $("afSlug").value = slugify(this.value); });
      document.querySelectorAll(".toolbar button[data-cmd]").forEach(function (b) {
        b.addEventListener("click", function () {
          var cmd = b.getAttribute("data-cmd");
          if (cmd === "link") {
            var u = prompt("Link URL (https://, mailto:, or a site path):");
            if (u && /^(https:\/\/|mailto:|tel:|\/?assets\/|\.\.?\/|#)/i.test(u.trim())) document.execCommand("createLink", false, u.trim());
            else if (u) toast("Use a secure web link or a site path.", true);
          } else if (cmd === "image") {
            var iu = prompt("Image URL (use a published gallery image or a site image path):");
            if (iu && /^(https:\/\/|\/?assets\/|\.\.?\/)/i.test(iu.trim())) document.execCommand("insertImage", false, iu.trim());
            else if (iu) toast("Use a secure image URL or a site image path.", true);
          } else if (cmd === "formatBlock") document.execCommand(cmd, false, b.getAttribute("data-val"));
          else document.execCommand(cmd, false, null);
          $("rtEditor").focus();
        });
      });
      $("artFilter").addEventListener("change", function () { statusFilter = this.value; load(); });
      function save(submitAfter) {
        if (!canCreateContent()) return toast("Your staff role cannot edit content.", true);
        var title = $("afTitle").value.trim();
        if (!title) return toast("Title is required.", true);
        var payload = {
          title: title, slug: slugify($("afSlug").value || title),
          category: $("afCategory").value || "Uncategorized", excerpt: $("afExcerpt").value.trim(),
          featured_image_url: $("afFeat").value.trim(), content: $("rtEditor").innerHTML || "<p></p>"
        };
        if (payload.content.replace(/<[^>]*>/g, "").trim().length === 0) return toast("Write some article content before saving.", true);
        fs.saveArticle(payload, editingId).then(function (saved) {
          var id = editingId || saved.id;
          return fs.addArticleRevision(id, payload).then(function () { return true; }).catch(function (error) {
            console.error("[Naggalama portal] Article revision could not be saved (" + (error && error.code || "unknown") + ").");
            return false;
          }).then(function (revisionSaved) {
            return (submitAfter ? fs.submitArticle(id) : Promise.resolve()).then(function () { return revisionSaved; });
          }).then(function (revisionSaved) {
            toast(revisionSaved
              ? (submitAfter ? "Saved and submitted for approval." : "Article saved.")
              : (submitAfter ? "Article submitted, but its revision was not recorded." : "Article saved, but its revision was not recorded."), !revisionSaved);
            formEl.style.display = "none"; editingId = null; load();
          });
        }).catch(function (e) { toast(e.message || "The article could not be saved.", true); });
      }
      $("saveDraftBtn").addEventListener("click", function () { save(false); });
      $("submitBtn").addEventListener("click", function () { save(true); });
      load();
    },

    approvals: function () {
      function load() {
        showLoading($("approvalList"), "cards", 2, "Loading submissions…");
        showLoading($("myActivity"), "lines", 3, "Loading review activity…");
        Promise.all([
          fs.listStaffRecords("articles"),
          fs.listStaffRecords("gallery")
        ]).then(function (res) {
          var arts = res[0].filter(function (a) { return ["submitted", "under_review"].indexOf(a.status) >= 0; })
            .sort(function (a, b) { return millis(a.updated_at) - millis(b.updated_at); });
          var pics = res[1].filter(function (p) { return p.status === "submitted"; })
            .sort(function (a, b) { return millis(a.created_at) - millis(b.created_at); });
          var html = "";
          if (!arts.length && !pics.length) html = '<div class="empty">Nothing is waiting for review.</div>';
          arts.forEach(function (a) {
            html += '<div class="panel"><strong>' + esc(a.title) + "</strong> " + statusChip(a.status) +
              '<div style="font-size:.85rem;color:var(--grey);margin:.4em 0 1em">' + esc(a.category || "") + " · updated " + fmtDate(a.updated_at) + "</div>" +
              '<div style="display:flex;gap:.5em;flex-wrap:wrap"><input type="text" placeholder="Reviewer note (optional)" id="note-' + a.id + '" style="flex:1;min-width:200px;border:1.5px solid var(--sky);border-radius:10px;padding:.55em .9em">' +
              (a.status === "submitted" ? '<button class="btn btn-outline btn-sm" data-kind="article" data-act="under_review" data-id="' + a.id + '">Start review</button>' : "") +
              '<button class="btn btn-gold btn-sm" data-kind="article" data-act="approve" data-id="' + a.id + '">Approve</button>' +
              '<button class="btn btn-primary btn-sm" data-kind="article" data-act="publish" data-id="' + a.id + '">Approve &amp; publish</button>' +
              '<button class="btn btn-outline btn-sm" data-kind="article" data-act="changes_requested" data-id="' + a.id + '">Request changes</button>' +
              '<button class="btn btn-danger btn-sm" data-kind="article" data-act="rejected" data-id="' + a.id + '">Reject</button></div></div>';
          });
          pics.forEach(function (p) {
            html += '<div class="panel"><strong>Photo: ' + esc(p.caption || p.title || "Untitled") + "</strong> " + statusChip(p.status) +
              '<div style="margin:.6em 0"><img data-preview-id="' + p.id + '" style="max-height:160px;max-width:100%;border-radius:10px" alt="' + esc(p.caption || p.title || "Submitted photograph") + '"></div>' +
              '<div style="display:flex;gap:.5em;flex-wrap:wrap"><input type="text" placeholder="Reviewer note (optional)" id="note-' + p.id + '" style="flex:1;min-width:200px;border:1.5px solid var(--sky);border-radius:10px;padding:.55em .9em">' +
              '<button class="btn btn-gold btn-sm" data-kind="photo" data-act="approve" data-id="' + p.id + '">Approve</button>' +
              '<button class="btn btn-outline btn-sm" data-kind="photo" data-act="changes_requested" data-id="' + p.id + '">Request changes</button>' +
              '<button class="btn btn-danger btn-sm" data-kind="photo" data-act="rejected" data-id="' + p.id + '">Reject</button></div></div>';
          });
          $("approvalList").innerHTML = html;
          finishLoading($("approvalList"));
          $("approvalList").querySelectorAll("button[data-act]").forEach(function (b) {
            b.addEventListener("click", function () { review(b.getAttribute("data-kind"), b.getAttribute("data-act"), b.getAttribute("data-id")); });
          });
          pics.forEach(function (p) {
            cloudApi.previewImageObjectUrl(p.id).then(function (url) {
              var img = $("approvalList").querySelector('[data-preview-id="' + p.id + '"]');
              if (img && url) img.src = url;
            }).catch(function () {});
          });
        }).catch(function (e) {
          showLoadError($("approvalList"), e.message || "Submissions could not be loaded. Reload the page and try again.");
        });
        fs.listRecentApprovalComments(15).then(function (items) {
          $("myActivity").innerHTML = items.length
            ? "<ul>" + items.map(function (c) { return "<li><strong>" + esc(c.action) + "</strong> · " + fmtDate(c.created_at) + (c.note ? " — “" + esc(c.note) + "”" : "") + "</li>"; }).join("") + "</ul>"
            : "<p class='muted'>No review activity yet.</p>";
          finishLoading($("myActivity"));
        }).catch(function (e) { showLoadError($("myActivity"), e.message || "Review activity could not be loaded. Reload the page and try again."); });
      }
      function review(kind, action, id) {
        var noteEl = $("note-" + id);
        var note = noteEl ? noteEl.value.trim() : "";
        var run;
        if (kind === "article") {
          if (action === "publish") {
            run = fs.moderateArticle(id, "approve", note).then(function () { return fs.moderateArticle(id, "publish", note); });
          } else if (action === "approve") run = fs.moderateArticle(id, "approve", note);
          else if (action === "rejected") run = fs.moderateArticle(id, "reject", note);
          else if (action === "changes_requested") run = fs.moderateArticle(id, "request_changes", note);
          else if (action === "under_review") run = fs.moderateArticle(id, "under_review", note);
        } else {
          if (action === "approve") run = fs.reviewGalleryRecord(id, "approve", note);
          else if (action === "rejected") run = fs.reviewGalleryRecord(id, "reject", note);
          else if (action === "changes_requested") run = fs.reviewGalleryRecord(id, "request_changes", note);
          else if (action === "under_review") run = fs.reviewGalleryRecord(id, "under_review", note);
        }
        if (!run) return;
        run.then(function () {
          toast("Recorded: " + action.replace(/_/g, " ") + ".");
          load();
        }).catch(function (e) { toast(e.message || "The review could not be saved.", true); });
      }
      load();
    },

    gallery: function () {
      if (!window.NaggalamaGalleryAdmin) return toast("Gallery tools could not be loaded. Refresh the page and try again.", true);
      window.NaggalamaGalleryAdmin.init({
        user: user, profile: profile, toast: toast, esc: esc,
        skeleton: showLoading, loadError: showLoadError, finishLoading: finishLoading,
        listGallery: function () { return fs.listStaffRecords("gallery"); },
        listAlbums: function () { return fs.listStaffRecords("gallery_albums"); },
        saveGalleryRecord: fs.saveGalleryRecord,
        submitGalleryRecord: fs.submitGalleryRecord,
        reviewGalleryRecord: fs.reviewGalleryRecord,
        publishGalleryRecord: fs.publishGalleryRecord,
        setGalleryStatus: fs.setGalleryStatus,
        setGallerySortOrder: fs.setGallerySortOrder,
        uploadSchoolImage: cloudApi.uploadSchoolImage,
        deleteSchoolImage: cloudApi.deleteSchoolImage,
        replaceSchoolImage: cloudApi.replaceSchoolImage,
        cleanupSchoolImages: cloudApi.cleanupSchoolImages,
        previewImageObjectUrl: cloudApi.previewImageObjectUrl,
        imageDeliveryUrl: cloudApi.imageDeliveryUrl
      });
    },

    notifications: function () {
      function load() {
        showLoading($("notificationList"), "cards", 2, "Loading notifications…");
        fs.listOwnNotifications(100).then(function (rows) {
          $("notificationList").innerHTML = rows.length ? rows.map(function (n) {
            var href = typeof n.href === "string" && /^(https:\/\/|\/(?!\/)|[a-z0-9_-]+\.html)/i.test(n.href) ? n.href : "";
            return '<div class="panel" style="display:flex;gap:1em;justify-content:space-between;align-items:center;flex-wrap:wrap">' +
              '<div><strong>' + esc(n.message || "Notification") + '</strong><div style="color:var(--grey);font-size:.85rem">' + fmtDate(n.created_at) + (n.read_at ? " · Read" : " · New") + "</div></div>" +
              '<div class="actions" style="margin:0">' + (href ? '<a class="btn btn-outline btn-sm" href="' + esc(href) + '">Open</a>' : "") +
              (!n.read_at ? '<button class="btn btn-primary btn-sm" data-id="' + n.id + '">Mark read</button>' : "") + "</div></div>";
          }).join("") : '<div class="empty">Notifications will appear here when an authorized system workflow is enabled.</div>';
          finishLoading($("notificationList"));
          $("notificationList").querySelectorAll("button[data-id]").forEach(function (b) {
            b.addEventListener("click", function () {
              fs.markNotificationRead(b.dataset.id).then(load).catch(function (e) { toast(e.message || "The notification could not be updated.", true); });
            });
          });
        }).catch(function (e) { showLoadError($("notificationList"), e.message || "Notifications could not be loaded. Reload the page and try again."); });
      }
      load();
    },

    albums: function () {
      var editing = null, cachedAlbums = [];
      $("newAlbumBtn").hidden = !canCreateContent();
      if (!canCreateContent()) $("alFormWrap").hidden = true;
      function load() {
        showLoading($("albumList"), "cards", 2, "Loading albums…");
        fs.listStaffRecords("gallery_albums").then(function (rows) {
          cachedAlbums = rows.sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); });
          $("albumList").innerHTML = cachedAlbums.length ? cachedAlbums.map(function (a) {
            var status = a.status || (a.is_published ? "published" : "draft");
            var editorOwned = managesContent(a) || createdByUser(a, "created_by");
            var editorDraft = editorOwned && ["draft", "changes_requested", "rejected"].indexOf(status) >= 0;
            var canEdit = isAdmin() || editorDraft;
            var canDelete = isAdmin() || (editorOwned && status !== "published");
            return '<div class="panel" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:1em"><div><strong>' + esc(a.name) + "</strong> " +
              statusChip(status) +
              '<div style="font-size:.85rem;color:var(--grey)">' + esc(a.description || "") + "</div></div>" +
              '<div class="actions" style="margin-top:0">' + (canEdit ? '<button class="btn btn-outline btn-sm" data-act="edit" data-id="' + a.id + '">Edit</button>' : "") +
              (editorDraft ? '<button class="btn btn-outline btn-sm" data-act="submit" data-id="' + a.id + '">Submit for approval</button>' : "") +
              (isAdmin() && status === "submitted" ? '<button class="btn btn-outline btn-sm" data-act="under_review" data-id="' + a.id + '">Start review</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(status) >= 0 ? '<button class="btn btn-gold btn-sm" data-act="approve" data-id="' + a.id + '">Approve</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(status) >= 0 ? '<button class="btn btn-outline btn-sm" data-act="request_changes" data-id="' + a.id + '">Request changes</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(status) >= 0 ? '<button class="btn btn-danger btn-sm" data-act="reject" data-id="' + a.id + '">Reject</button>' : "") +
              (isAdmin() && status === "approved" || isOwner() && status !== "published" ? '<button class="btn btn-gold btn-sm" data-act="publish" data-id="' + a.id + '">Publish</button>' : "") +
              (isAdmin() && status === "published" ? '<button class="btn btn-outline btn-sm" data-act="unpublish" data-id="' + a.id + '">Unpublish</button>' : "") +
              (canDelete ? '<button class="btn btn-danger btn-sm" data-act="delete" data-id="' + a.id + '">Delete</button>' : "") + "</div></div>";
          }).join("") : '<div class="empty">No albums yet.</div>';
          finishLoading($("albumList"));
          $("albumList").querySelectorAll("button[data-act]").forEach(function (b) {
            b.addEventListener("click", function () { act(b.getAttribute("data-act"), b.getAttribute("data-id")); });
          });
        }).catch(function (e) { showLoadError($("albumList"), e.message || "Albums could not be loaded. Reload the page and try again."); });
      }
      function act(action, id) {
        if (!canCreateContent()) return toast("Your staff role cannot manage albums.", true);
        if (action === "edit") {
          var album = cachedAlbums.find(function (a) { return a.id === id; });
          if (!album) return toast("Album not found. Reload the list.", true);
          editing = id; $("alName").value = album.name || ""; $("alDesc").value = album.description || ""; $("alFormWrap").style.display = "";
          return;
        }
        if (action === "delete" && !confirm("Delete this album? Photos in it will stay in the gallery unfiled.")) return;
        var current = cachedAlbums.find(function (a) { return a.id === id; });
        if (!current) return;
        var workflow = action === "submit" ? fs.submitGalleryAlbum(id)
          : ["under_review", "approve", "unpublish", "request_changes", "reject"].indexOf(action) >= 0
            ? fs.reviewGalleryAlbum(id, action)
            : action === "publish" ? fs.publishGalleryAlbum(id) : null;
        if (workflow) {
          workflow.then(function () { toast("Album workflow updated."); load(); })
            .catch(function (e) { toast(e.message || "The album could not be updated.", true); });
          return;
        }
        fs.deleteGalleryAlbum(id).then(function () { toast("Album deleted."); load(); })
          .catch(function (e) { toast(e.message || "The album could not be deleted.", true); });
      }
      $("newAlbumBtn").addEventListener("click", function () { editing = null; $("alName").value = ""; $("alDesc").value = ""; $("alFormWrap").style.display = ""; });
      $("saveAlbumBtn").addEventListener("click", function () {
        if (!canCreateContent()) return toast("Your staff role cannot manage albums.", true);
        var name = $("alName").value.trim(); if (!name) return toast("Name is required.", true);
        var payload = { name: name, description: $("alDesc").value.trim(), slug: slugify(name) };
        var run = editing ? fs.updateGalleryAlbum(editing, payload) : fs.createGalleryAlbum(payload);
        run.then(function () { toast("Album saved."); $("alFormWrap").style.display = "none"; load(); })
          .catch(function (e) { toast(e.message || "The album could not be saved.", true); });
      });
      load();
    },

    announcements: function () {
      var editing = null, cached = [];
      $("newAnnBtn").hidden = !canCreateContent();
      if (!canCreateContent()) $("anFormWrap").hidden = true;
      function load() {
        showLoading($("annList"), "cards", 2, "Loading announcements…");
        fs.listStaffRecords("announcements").then(function (rows) {
          cached = rows.sort(function (a, b) { return millis(b.created_at) - millis(a.created_at); });
          $("annList").innerHTML = cached.length ? cached.map(function (a) {
            var status = a.status || (a.is_published ? "published" : "draft");
            var editorOwned = managesContent(a) || createdByUser(a, "created_by");
            var editorDraft = editorOwned && ["draft", "changes_requested", "rejected"].indexOf(status) >= 0;
            var canEdit = isAdmin() || editorDraft;
            var canDelete = isAdmin() || (editorOwned && status !== "published");
            return '<div class="panel" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:1em"><div><strong>' + esc(a.title) + "</strong> " +
              '<span class="chip">' + esc(a.kind || "notice") + "</span> " + statusChip(status) +
              '<div style="font-size:.85rem;color:var(--grey)">' + esc(a.body || "") + "</div></div>" +
              '<div class="actions" style="margin-top:0">' + (canEdit ? '<button class="btn btn-outline btn-sm" data-act="edit" data-id="' + a.id + '">Edit</button>' : "") +
              (editorDraft ? '<button class="btn btn-outline btn-sm" data-act="submit" data-id="' + a.id + '">Submit for approval</button>' : "") +
              (isAdmin() && status === "submitted" ? '<button class="btn btn-outline btn-sm" data-act="under_review" data-id="' + a.id + '">Start review</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(status) >= 0 ? '<button class="btn btn-gold btn-sm" data-act="approve" data-id="' + a.id + '">Approve</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(status) >= 0 ? '<button class="btn btn-outline btn-sm" data-act="request_changes" data-id="' + a.id + '">Request changes</button>' : "") +
              (isAdmin() && ["submitted", "under_review"].indexOf(status) >= 0 ? '<button class="btn btn-danger btn-sm" data-act="reject" data-id="' + a.id + '">Reject</button>' : "") +
              (isAdmin() && status === "approved" || isOwner() && status !== "published" ? '<button class="btn btn-gold btn-sm" data-act="publish" data-id="' + a.id + '">Publish</button>' : "") +
              (isAdmin() && status === "published" ? '<button class="btn btn-outline btn-sm" data-act="unpublish" data-id="' + a.id + '">Unpublish</button>' : "") +
              (canDelete ? '<button class="btn btn-danger btn-sm" data-act="delete" data-id="' + a.id + '">Delete</button>' : "") + "</div></div>";
          }).join("") : '<div class="empty">No announcements yet.</div>';
          finishLoading($("annList"));
          $("annList").querySelectorAll("button[data-act]").forEach(function (b) {
            b.addEventListener("click", function () { act(b.getAttribute("data-act"), b.getAttribute("data-id")); });
          });
        }).catch(function (e) { showLoadError($("annList"), e.message || "Announcements could not be loaded. Reload the page and try again."); });
      }
      function act(action, id) {
        if (!canCreateContent()) return toast("Your staff role cannot manage announcements.", true);
        if (action === "edit") {
          var a = cached.find(function (x) { return x.id === id; });
          if (!a) return toast("Announcement not found. Reload the list.", true);
          editing = id; $("anTitle").value = a.title || ""; $("anBody").value = a.body || ""; $("anKind").value = a.kind || "notice";
          var starts = toDate(a.starts_at), expires = toDate(a.expires_at);
          $("anStart").value = starts ? new Date(starts.getTime() - starts.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
          $("anExpire").value = expires ? new Date(expires.getTime() - expires.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
          $("anFormWrap").style.display = "";
          return;
        }
        if (action === "delete" && !confirm("Delete this announcement?")) return;
        var workflow = action === "submit" ? fs.submitAnnouncement(id)
          : ["under_review", "approve", "unpublish", "request_changes", "reject"].indexOf(action) >= 0
            ? fs.reviewAnnouncement(id, action)
            : action === "publish" ? fs.publishAnnouncement(id) : null;
        if (workflow) {
          workflow.then(function () { toast("Announcement workflow updated."); load(); })
            .catch(function (e) { toast(e.message || "The announcement could not be updated.", true); });
          return;
        }
        fs.deleteAnnouncement(id).then(function () { toast("Announcement deleted."); load(); })
          .catch(function (e) { toast(e.message || "The announcement could not be deleted.", true); });
      }
      $("newAnnBtn").addEventListener("click", function () {
        editing = null; $("anTitle").value = ""; $("anBody").value = ""; $("anStart").value = ""; $("anExpire").value = ""; $("anFormWrap").style.display = "";
      });
      $("saveAnnBtn").addEventListener("click", function () {
        if (!canCreateContent()) return toast("Your staff role cannot manage announcements.", true);
        var title = $("anTitle").value.trim(); if (!title) return toast("Title is required.", true);
        if (title.length > 180 || $("anBody").value.trim().length < 1 || $("anBody").value.length > 3000) return toast("Keep the title under 180 characters and message under 3,000 characters.", true);
        if ($("anStart").value && $("anExpire").value && new Date($("anExpire").value) <= new Date($("anStart").value)) return toast("Expiry must be after the start date.", true);
        var payload = {
          title: title, body: $("anBody").value.trim(), kind: $("anKind").value,
          starts_at: $("anStart").value ? new Date($("anStart").value) : null,
          expires_at: $("anExpire").value ? new Date($("anExpire").value) : null
        };
        fs.saveAnnouncement(payload, editing).then(function () {
          toast("Announcement saved."); $("anFormWrap").style.display = "none"; editing = null; load();
        }).catch(function (e) { toast(e.message || "The announcement could not be saved.", true); });
      });
      load();
    },

    enquiries: function () {
      var cached = [], staff = [];
      function loadStaff() {
        if (!isAdmin()) return Promise.resolve();
        return fs.listTeachers().then(function (rows) { staff = rows.filter(function (t) { return t.is_active === true; }); });
      }
      function render() {
        var q = ($("enqSearch").value || "").toLowerCase(), st = $("enqStatus").value, from = $("enqFrom").value;
        var rows = cached.filter(function (e) {
          if (st !== "all" && e.status !== st) return false;
          var created = toDate(e.created_at);
          if (from && (!created || created.toISOString().slice(0, 10) < from)) return false;
          if (q && ((e.name || "") + (e.email || "") + (e.phone || "") + (e.topic || "") + (e.message || "")).toLowerCase().indexOf(q) === -1) return false;
          return true;
        });
        $("enqList").innerHTML = rows.length ? rows.map(function (e) {
          return '<div class="panel"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6em"><strong>' + esc(e.name) + "</strong> " +
            statusChip(e.status) + '<span style="color:var(--grey);font-size:.85rem">' + fmtDate(e.created_at) + "</span></div>" +
            '<div style="font-size:.88rem;color:var(--grey)">' + esc(e.topic || "") + (e.phone ? " · " + esc(e.phone) : "") + (e.email ? ' · <a href="mailto:' + esc(e.email) + '">' + esc(e.email) + "</a>" : "") + "</div>" +
            "<p style='margin:.6em 0'>" + esc(e.message) + "</p>" +
            '<textarea id="notes-' + e.id + '" rows="2" maxlength="5000" placeholder="Internal notes" style="width:100%;border:1.5px solid var(--sky);border-radius:10px;padding:.55em .9em">' + esc(e.internal_notes || "") + "</textarea>" +
            '<div style="display:flex;gap:.6em;flex-wrap:wrap;margin-top:.7em;align-items:center">' +
            (isAdmin() ? '<select id="assign-' + e.id + '" style="border:1.5px solid var(--sky);border-radius:10px;padding:.5em .8em"><option value="">Unassigned</option>' +
            staff.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === e.assigned_to ? " selected" : "") + ">" + esc(s.display_name || s.email) + "</option>"; }).join("") + "</select>" : "") +
            '<button class="btn btn-primary btn-sm" data-act="save" data-id="' + e.id + '">Save</button>' +
            '<button class="btn btn-gold btn-sm" data-act="resolved" data-id="' + e.id + '">Mark resolved</button>' +
            '<button class="btn btn-outline btn-sm" data-act="pending" data-id="' + e.id + '">Mark pending</button>' +
            '<button class="btn btn-outline btn-sm" data-act="archived" data-id="' + e.id + '">Archive</button>' +
            (isAdmin() ? '<button class="btn btn-danger btn-sm" data-act="delete" data-id="' + e.id + '">Delete</button>' : "") + "</div></div>";
        }).join("") : (cached.length ? '<div class="empty">No enquiries match your filters.</div>' : '<div class="empty">No enquiries yet.</div>');
        finishLoading($("enqList"));
        $("enqList").querySelectorAll("button[data-act]").forEach(function (b) {
          b.addEventListener("click", function () { act(b.getAttribute("data-act"), b.getAttribute("data-id")); });
        });
      }
      function load() {
        showLoading($("enqList"), "cards", 2, "Loading enquiries…");
        loadStaff().then(function () {
          return fs.listEnquiries();
        }).then(function (rows) { cached = rows; render(); })
          .catch(function (e) { showLoadError($("enqList"), e.message || "Enquiries could not be loaded. Reload the page and try again."); });
      }
      function act(action, id) {
        if (action === "delete" && !confirm("Delete this enquiry permanently?")) return;
        if (action === "delete") {
          fs.deleteEnquiry(id).then(function () { toast("Enquiry deleted."); load(); })
            .catch(function (e) { toast(e.message || "The enquiry could not be deleted.", true); });
          return;
        }
        var notesEl = $("notes-" + id), assignEl = $("assign-" + id);
        var updates = { internal_notes: notesEl ? notesEl.value.trim() : "" };
        if (isAdmin()) updates.assigned_to = assignEl ? assignEl.value || null : null;
        if (action !== "save") updates.status = action;
        fs.updateEnquiry(id, updates).then(function () {
          toast("Enquiry updated."); load();
        }).catch(function (e) { toast(e.message || "The enquiry could not be updated.", true); });
      }
      ["enqSearch", "enqStatus", "enqFrom"].forEach(function (id) {
        $(id).addEventListener("input", render); $(id).addEventListener("change", render);
      });
      load();
    },

    staff: function () {
      var invite = $("inviteStaffBtn");
      var staffRole = $("staffRole");
      var ownershipTransferBound = false;
      var assignableRoles = isOwner() ? ["admin", "editor"] : ["editor"];
      staffRole.innerHTML = assignableRoles.map(function (role) {
        return '<option value="' + role + '">' + esc(roleLabel(role)) + "</option>";
      }).join("");
      if (invite) invite.addEventListener("click", function () {
        var email = $("staffEmail").value.trim(), name = $("staffName").value.trim(), role = $("staffRole").value;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2) return toast("Enter a valid staff name and email address.", true);
        invite.disabled = true; invite.textContent = "Sending invitation…";
        backendApi.inviteStaffMember({ email: email, displayName: name, role: role }).then(function (result) {
          toast(result.auditLogged === false
            ? "Invitation sent, but its activity record could not be saved."
            : "Staff invitation sent to " + email + ".", result.auditLogged === false);
          $("staffName").value = ""; $("staffEmail").value = ""; loadStaff();
        }).catch(function (e) {
          toast(e.message || "The invitation could not be sent.", true);
        }).finally(function () { invite.disabled = false; invite.textContent = "Send invitation"; });
      });
      function showOwnershipStatus(message) {
        var status = $("ownershipStatus");
        status.textContent = message;
        status.hidden = false;
      }
      function withRecentOwnerAuth(passwordField, button, work) {
        var password = $(passwordField).value;
        if (!password) return toast("Enter your current password to continue.", true);
        button.disabled = true;
        authApi.reauthenticateCurrentUser(password).then(work).catch(function (error) {
          toast(error.message || "The ownership operation could not be completed.", true);
        }).finally(function () {
          $(passwordField).value = "";
          button.disabled = false;
        });
      }
      function loadOwnershipTransfer() {
        if (!isOwner()) return;
        var panel = $("ownershipPanel");
        panel.hidden = false;
        if (!ownershipTransferBound) {
        $("ownershipStartBtn").addEventListener("click", function () {
          var recipientUid = $("ownershipRecipient").value;
          var confirmation = $("ownershipStartConfirmation").value.trim();
          if (!recipientUid) return toast("Select an active Administrator.", true);
          if (confirmation !== "INITIATE OWNERSHIP TRANSFER") return toast("Type the requested confirmation exactly.", true);
          withRecentOwnerAuth("ownershipStartPassword", $("ownershipStartBtn"), function () {
            return backendApi.initiateOwnershipTransfer({
              recipientUid: recipientUid, confirmation: confirmation
            }).then(function (result) {
              $("ownershipStart").hidden = true;
              $("ownershipComplete").hidden = false;
              $("ownershipPendingDescription").textContent =
                "Handover " + result.transferId + " is pending for " + result.recipientUid +
                " and expires at " + new Date(result.expiresAt).toLocaleString() + ".";
              $("ownershipCompleteBtn").dataset.transferId = result.transferId;
              showOwnershipStatus("Initiation recorded. Complete the handover within the expiry window.");
            });
          });
        });
        $("ownershipCompleteBtn").addEventListener("click", function () {
          var confirmation = $("ownershipCompleteConfirmation").value.trim();
          if (confirmation !== "COMPLETE OWNERSHIP TRANSFER") return toast("Type the requested confirmation exactly.", true);
          withRecentOwnerAuth("ownershipCompletePassword", $("ownershipCompleteBtn"), function () {
            return backendApi.completeOwnershipTransfer({
              transferId: $("ownershipCompleteBtn").dataset.transferId,
              confirmation: confirmation
            }).then(function (result) {
              toast(result.claimsSynced
                ? "Ownership transferred. Your account is now an Administrator."
                : "Ownership transferred. The new Owner must sign in and retry claim synchronization.", !result.claimsSynced);
              return user.getIdToken(true).then(function () { window.location.reload(); });
            });
          });
        });
        $("ownershipRepairBtn").addEventListener("click", function () {
          var confirmation = $("ownershipRepairConfirmation").value.trim();
          if (confirmation !== "REPAIR OWNERSHIP CLAIMS") return toast("Type the requested confirmation exactly.", true);
          withRecentOwnerAuth("ownershipRepairPassword", $("ownershipRepairBtn"), function () {
            return backendApi.reconcileOwnershipTransfer({
              transferId: $("ownershipRepairBtn").dataset.transferId,
              confirmation: confirmation
            }).then(function () {
              $("ownershipReconcile").hidden = true;
              showOwnershipStatus("Ownership claim synchronization is complete.");
              toast("The previous Owner's Administrator claim was synchronized.");
            });
          });
        });
        ownershipTransferBound = true;
        }
        backendApi.getOwnershipTransferStatus().then(function (state) {
          if (state.pending) {
            $("ownershipStart").hidden = true;
            $("ownershipComplete").hidden = false;
            $("ownershipCompleteBtn").dataset.transferId = state.transferId;
            $("ownershipPendingDescription").textContent =
              "Handover " + state.transferId + " is pending for " + state.recipientUid +
              " and expires at " + new Date(state.expiresAt).toLocaleString() + ".";
            showOwnershipStatus("A handover is pending. Complete it or allow it to expire.");
          } else if (state.claimSyncPending) {
            $("ownershipStart").hidden = true;
            $("ownershipReconcile").hidden = false;
            $("ownershipRepairBtn").dataset.transferId = state.transferId;
            $("ownershipReconcileDescription").textContent =
              "The previous Owner's claim still needs synchronization. Previous account: " + state.previousOwnerUid + ".";
            showOwnershipStatus("Ownership has transferred; finish the recorded claim repair.");
          }
        }).catch(function (error) {
          showOwnershipStatus(error.message || "Ownership status could not be loaded.");
        });
      }
      function loadStaff() {
        showLoading($("staffList"), "cards", 2, "Loading staff…");
        fs.listTeachers().then(function (rows) {
          var recipient = $("ownershipRecipient");
          if (isOwner() && recipient) {
            var admins = rows.filter(function (row) { return row.role === "admin" && row.is_active === true && row.id !== user.uid; });
            recipient.innerHTML = '<option value="">Select an active Administrator</option>' +
              admins.map(function (row) {
                return '<option value="' + esc(row.id) + '">' + esc(row.display_name || row.email) + "</option>";
              }).join("");
            if (!admins.length) recipient.innerHTML = '<option value="">No eligible Administrator is available</option>';
          }
          $("staffList").innerHTML = rows.sort(function (a, b) { return millis(a.created_at) - millis(b.created_at); }).map(function (p) {
            var self = p.id === user.uid;
            var legacyRole = !["owner", "admin", "editor"].includes(p.role);
            var canManage = !self && (isOwner() ? p.role !== "owner" : p.role === "editor");
            var roleOptions = isOwner() ? ["admin", "editor"] : ["editor"];
            var legacyOption = legacyRole
              ? '<option value="' + esc(p.role) + '" selected disabled>Legacy role — reassign explicitly</option>'
              : "";
            return '<div class="panel" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:1em;align-items:center"><div><strong>' + esc(p.display_name || p.email) + '</strong> <span style="color:var(--grey);font-size:.88rem">' + esc(p.email) + "</span>" +
              '<div style="font-size:.85rem">' + esc(legacyRole ? "Legacy role: " + p.role : roleLabel(p.role)) + (p.is_active ? "" : ' · <span style="color:var(--danger);font-weight:800">deactivated</span>') + "</div></div>" +
              '<div style="display:flex;gap:.6em;align-items:center">' +
              (canManage ? '<select id="role-' + p.id + '" style="border:1.5px solid var(--sky);border-radius:10px;padding:.55em .8em">' +
              legacyOption + roleOptions.map(function (role) { return '<option value="' + role + '"' + (role === p.role ? " selected" : "") + ">" + esc(roleLabel(role)) + "</option>"; }).join("") + "</select>" +
              '<button class="btn btn-primary btn-sm" data-act="role" data-id="' + p.id + '">' + (legacyRole ? "Reassign role" : "Save role") + "</button>" +
              (!legacyRole ? '<button class="btn btn-outline btn-sm" data-act="toggle" data-id="' + p.id + '">' + (p.is_active ? "Deactivate" : "Activate") + "</button>" : "") : "") +
              "</div></div>";
          }).join("") || '<div class="empty">No staff profiles.</div>';
          finishLoading($("staffList"));
          $("staffList").querySelectorAll("button[data-act]").forEach(function (b) {
            b.addEventListener("click", function () {
              var id = b.getAttribute("data-id"), action = b.getAttribute("data-act");
              var target = rows.find(function (r) { return r.id === id; });
              if (!target) return;
              var work = action === "role"
                ? backendApi.updateStaffMember({ uid: id, role: $("role-" + id).value })
                : backendApi.updateStaffMember({ uid: id, isActive: !(target.is_active === true) });
              b.disabled = true;
              work.then(function (result) {
                var actionLabel = action === "role" ? "Role updated." : (target.is_active ? "Staff access revoked." : "Staff access restored.");
                toast(result.auditLogged === false
                  ? actionLabel.replace(/\.$/, "") + ", but its activity record could not be saved."
                  : actionLabel, result.auditLogged === false);
                loadStaff();
              }).catch(function (e) {
                toast(e.message || "The staff account could not be updated.", true);
                b.disabled = false;
              });
            });
          });
          loadOwnershipTransfer();
        }).catch(function (e) { showLoadError($("staffList"), e.message || "Staff records could not be loaded. Reload the page and try again."); });
      }
      loadStaff();
    },

    activity: function () {
      showLoading($("activityList"), "lines", 5, "Loading activity…");
      if (!activityApi) {
        showLoadError($("activityList"), "Activity could not be loaded. Reload the page and try again.");
        return;
      }
      Promise.all([
        fs.listAuditLogs(150),
        getStaffNameLookup()
      ]).then(function (res) {
        $("activityList").innerHTML = activityApi.renderActivityList(res[0], res[1], fmtDate);
        finishLoading($("activityList"));
      }).catch(function (e) { showLoadError($("activityList"), e.message || "Activity could not be loaded. Reload the page and try again."); });
    },

    settings: function () {
      var saveButton = $("saveSettingsBtn"), featuredReady = false, settingsReady = false, featuredLoaded = false, selectedPhotos = [];
      saveButton.disabled = true;
      function updateSaveAvailability() { saveButton.disabled = !(featuredReady && settingsReady); }
      showLoading($("featuredPhotoList"), "lines", 4, "Loading published photographs…");
      fs.getPublicSettings().then(function (map) {
        var c = (map.contact || {}).value || {}, s = (map.socials || {}).value || {}, h = (map.homepage || {}).value || {}, f = (map.footer || {}).value || {};
        [["phone", c.phone], ["email", c.email], ["address", c.address], ["hours", c.hours],
          ["facebook", s.facebook], ["x", s.x], ["instagram", s.instagram], ["tiktok", s.tiktok], ["linkedin", s.linkedin], ["whatsapp", s.whatsapp],
          ["hero-image", h.hero_image], ["welcome-text", h.welcome_text], ["life-title", h.life_title], ["life-text", h.life_text], ["footer-text", f.text]].forEach(function (v) {
          var el = $("set-" + v[0]); if (el) el.value = v[1] || "";
        });
        $("set-announcement").checked = h.announcement_bar !== false;
        selectedPhotos = Array.isArray(h.featured_photo_ids) ? h.featured_photo_ids : [];
        settingsReady = true; updateSaveAvailability();
        fs.listPublished("gallery", 200).then(function (photos) {
          featuredLoaded = true;
          $("featuredPhotoList").innerHTML = photos.map(function (photo) {
            var label = photo.caption || photo.title || "Untitled photograph";
            return '<label class="featured-photo-option"><input class="home-featured-photo" type="checkbox" value="' + esc(photo.id) + '"' + (selectedPhotos.indexOf(photo.id) >= 0 ? " checked" : "") + "><span>" + esc(label) + "</span></label>";
          }).join("") || '<p class="muted">Publish photographs in Gallery Management to choose them here.</p>';
          finishLoading($("featuredPhotoList"));
          $("featuredPhotoList").querySelectorAll(".home-featured-photo").forEach(function (box) {
            box.addEventListener("change", function () {
              if (this.checked && $("featuredPhotoList").querySelectorAll(".home-featured-photo:checked").length > 6) { this.checked = false; toast("Choose up to six featured photographs.", true); }
            });
          });
          featuredReady = true; updateSaveAvailability();
        }).catch(function () {
          showLoadError($("featuredPhotoList"), "Published photographs could not be loaded. Existing selections will be kept.");
          featuredReady = true; updateSaveAvailability();
        });
      }).catch(function (e) { showLoadError($("featuredPhotoList"), e.message || "Settings could not be loaded. Reload the page and try again."); });
      saveButton.addEventListener("click", function () {
        var phone = $("set-phone").value.trim(), email = $("set-email").value.trim();
        var hero = $("set-hero-image").value.trim();
        if (!/^\+?[0-9 ()-]{7,40}$/.test(phone)) return toast("Enter a valid school telephone number.", true);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast("Enter a valid school email address.", true);
        if (hero && !/^(https:\/\/|\/?assets\/)/i.test(hero)) return toast("Hero image must be a secure URL or an image inside the site assets folder.", true);
        var socials = {}, socialError = "";
        ["facebook", "x", "instagram", "tiktok", "linkedin", "whatsapp"].forEach(function (k) {
          var val = $("set-" + k).value.trim();
          if (val && !/^https:\/\//i.test(val)) socialError = k + " link must begin with https://";
          socials[k] = val;
        });
        if (socialError) return toast(socialError, true);
        var featuredPhotoIds = featuredLoaded
          ? Array.prototype.map.call($("featuredPhotoList").querySelectorAll(".home-featured-photo:checked"), function (box) { return box.value; })
          : selectedPhotos;
        if (featuredPhotoIds.length > 6) return toast("Choose up to six featured photographs.", true);
        var values = {
          contact: { phone: phone, email: email, address: $("set-address").value.trim(), hours: $("set-hours").value.trim() },
          socials: socials,
          homepage: {
            hero_image: hero, welcome_text: $("set-welcome-text").value.trim(),
            life_title: $("set-life-title").value.trim(), life_text: $("set-life-text").value.trim(),
            featured_photo_ids: featuredPhotoIds, announcement_bar: $("set-announcement").checked
          },
          footer: { text: $("set-footer-text").value.trim() }
        };
        saveButton.disabled = true;
        Promise.all(Object.keys(values).map(function (key) { return fs.updateSiteSetting(key, values[key]); }))
          .then(function () { toast("Settings saved. Public site updates automatically."); })
          .catch(function (e) { toast(e.message || "Settings could not be saved.", true); })
          .finally(function () { updateSaveAvailability(); });
      });
    },

    profile: function () {
      $("pfName").value = profile.display_name || "";
      $("pfEmail").value = profile.email;
      $("pfRole").textContent = roleLabel(profile.role);
      $("saveProfileBtn").addEventListener("click", function () {
        var name = $("pfName").value.trim();
        fs.updateOwnStaffProfile(name).then(function () {
          profile.display_name = name; toast("Profile saved."); renderSidebar();
        }).catch(function (e) { toast(e.message || "The profile could not be saved.", true); });
      });
    }
  };

  function bindLogin() {
    var form = $("loginForm");
    if (!form) return;
    authApi.getSession().then(function (session) {
      if (session && session.role) {
        window.location.replace("index.html");
        return;
      }
      document.body.classList.remove("auth-pending");
    }).catch(function (error) {
      document.body.classList.remove("auth-pending");
      reportAuthFailure("session restore", error);
      var err = $("loginError");
      if (err) {
        err.textContent = authErrorMessage(error);
        err.style.display = "";
      }
    });
    var passInput = $("loginPass"), toggle = $("loginPassToggle");
    if (toggle && passInput) {
      toggle.addEventListener("click", function () {
        var show = passInput.type === "password";
        passInput.type = show ? "text" : "password";
        toggle.setAttribute("aria-pressed", show ? "true" : "false");
        toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
      });
    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var email = $("loginEmail").value.trim(), pass = $("loginPass").value;
      var btn = $("loginBtn"), err = $("loginError");
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        err.textContent = "Enter a valid school email address.";
        err.style.display = ""; $("loginEmail").focus(); return;
      }
      if (!pass) {
        err.textContent = "Enter your password.";
        err.style.display = ""; passInput.focus(); return;
      }
      btn.disabled = true; btn.textContent = "Signing in…"; err.style.display = "none";
      var signInStage = "login-form-validated";
      var lastSuccessfulSignInStage = "login-form-validated";
      authApi.signIn(email, pass, function (stage) {
        lastSuccessfulSignInStage = signInStage;
        signInStage = stage;
      }).then(function () {
        btn.textContent = "Signed in. Opening portal…";
        window.location.href = "index.html";
      }).catch(function (error) {
        reportAuthFailure("sign-in", error);
        reportSignInStage(lastSuccessfulSignInStage, signInStage);
        err.textContent = authErrorMessage(error);
        err.style.display = ""; btn.disabled = false; btn.textContent = "Sign in";
      });
    });
  }

  function bindPasswordReset() {
    var form = $("activateForm");
    if (!form) return;
    var btn = $("activateBtn"), err = $("activateError"), ok = $("activateOk");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var email = $("activateEmail").value.trim();
      err.style.display = "none"; ok.style.display = "none";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = "Enter the school email address for your staff account."; err.style.display = ""; return; }
      btn.disabled = true; btn.textContent = "Sending…";
      firebaseApp.getFirebaseServices().then(function (services) {
        return services.authSdk.sendPasswordResetEmail(services.auth, email);
      }).then(function () {
        ok.textContent = "If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.";
        ok.style.display = "";
      }).catch(function () {
        // Avoid account enumeration: show the same message for every outcome.
        ok.textContent = "If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.";
        ok.style.display = "";
      }).finally(function () { btn.disabled = false; btn.textContent = "Send reset link"; });
    });
  }

  function boot() {
    if (page === "login" && window.location.protocol === "file:") {
      document.body.classList.remove("auth-pending");
      var loginError = $("loginError");
      if (loginError) {
        loginError.textContent = "Do not open this page directly as a file. Start a local HTTP server and open http://localhost:8000/admin/login.html.";
        loginError.style.display = "";
      }
      var loginButton = $("loginBtn");
      if (loginButton) loginButton.disabled = true;
      return;
    }
    var failingStage = "module-import";
    var lastSuccessfulStage = "document-ready";
    Promise.all([
      import("../../assets/js/firebase/firebase-app.mjs"),
      import("../../assets/js/firebase/auth-service.mjs"),
      import("../../assets/js/firebase/firestore-service.mjs"),
      import("../../assets/js/firebase/cloudinary-service.mjs"),
      import("../../assets/js/firebase/backend-service.mjs")
    ]).then(function (mods) {
      firebaseApp = mods[0]; authApi = mods[1]; fs = mods[2]; cloudApi = mods[3]; backendApi = mods[4];
      lastSuccessfulStage = "firebase-modules-loaded";
      failingStage = "firebase-configuration-check";
      if (page === "login") { bindLogin(); return; }
      if (page === "activate") { bindPasswordReset(); return; }
      if (!firebaseApp.isFirebaseConfigured()) {
        notice("Firebase is not configured yet. Fill in assets/js/firebase/config.js with the school's Firebase web settings. No fake login is offered.", "warn");
        document.body.classList.remove("auth-pending");
        return;
      }
      lastSuccessfulStage = "firebase-configured";
      failingStage = "session-verification";
      return authApi.getSession(function (stage) {
        if (failingStage !== "session-verification") lastSuccessfulStage = failingStage;
        failingStage = stage;
      }).then(function (session) {
        lastSuccessfulStage = "session-verification";
        failingStage = "session-result-check";
        if (!session || !session.role) {
          reportLoginRedirect(session
            ? (session.diagnosticReason || "ROLE_MISSING")
            : authApi.getSessionFailureReason({ hasUser: false }));
          window.location.href = "login.html";
          return;
        }
        user = {
          uid: session.user.uid, id: session.user.uid,
          email: session.user.email || "", displayName: session.user.displayName || session.user.email || ""
        };
        failingStage = "staff-profile-loading";
        return fs.getOwnTeacherProfile().then(function (record) {
          lastSuccessfulStage = "staff-profile-loaded";
          failingStage = "staff-profile-validation";
          console.error("[Naggalama portal] Temporary dashboard profile lookup diagnostic.", {
            stage: "dashboard-profile-lookup",
            profileIsNull: record === null
          });
          var profileFailureReason = !record ? "PROFILE_MISSING"
            : record.is_active !== true ? "PROFILE_INACTIVE"
              : record.role !== session.role ? "PROFILE_ROLE_MISMATCH" : null;
          if (profileFailureReason) {
            notice("Your staff profile is missing or deactivated. Ask the administrator to activate your account.", "err");
            failingStage = "profile-mismatch-signout";
            return authApi.signOut().then(function () {
              reportLoginRedirect(profileFailureReason);
              window.location.href = "login.html";
            });
          }
          profile = {
            id: user.uid, uid: user.uid, role: record.role,
            display_name: record.display_name || user.displayName || user.email,
            email: record.email || user.email
          };
          lastSuccessfulStage = "staff-profile-verified";
          if (PAGE_ROLES[page] && PAGE_ROLES[page].indexOf(profile.role) < 0) {
            notice("Your staff role does not have access to this page.", "warn");
            setTimeout(function () { window.location.href = "index.html"; }, 1200);
            return;
          }
          failingStage = "sidebar-render";
          document.body.classList.remove("auth-pending");
          renderSidebar();
          lastSuccessfulStage = "sidebar-rendered";
          var fn = controllers[page];
          if (fn) {
            failingStage = "dashboard-controller-startup";
            fn();
            lastSuccessfulStage = "dashboard-controller-started";
          }
        });
      });
    }).catch(function (error) {
      document.body.classList.remove("auth-pending");
      reportAuthFailure("portal initialization", error);
      console.warn("[Naggalama portal] Temporary initialization stage diagnostic.", {
        lastSuccessfulStage: typeof lastSuccessfulStage === "string" ? lastSuccessfulStage : "module-import",
        failingStage: typeof failingStage === "string" ? failingStage : "module-import"
      });
      notice(authErrorMessage(error), "err");
    });
  }

  prepareLoginPage();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
