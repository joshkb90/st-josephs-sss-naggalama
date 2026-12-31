/* St. Joseph's SSS Naggalama — public site Firebase client.
   - Reads published content from Cloud Firestore using the public web config.
   - Loads published gallery images through the Cloudflare Worker delivery route.
   - Sends contact enquiries to the Worker /enquiries endpoint (never direct Firestore).
   - If Firebase or the Worker is not configured/unavailable, the static fallback
     content on every page remains exactly as before. */
(function () {
  "use strict";
  var STATIC_ARTICLE_SLUGS = {
    "269-2": 1,
    "290-2": 1,
    "academic-conference-held-at-st-josephs-sss-naggalama-on-25th-june-2025": 1,
    "academic-excellence-at-naggalama": 1,
    "annual-academic-conference-held-on-16th-july-2025": 1,
    "headmistress-speech-on-st-josephs-day-and-59th-school-anniversary-celebrations-held-on-saturday-14th-march-2026": 1,
    "hello-world": 1,
    "implementation-of-new-curriculum-at-naggalama": 1,
    "new-curriculum-takes-centre-stage": 1,
    "new-curriculum-takes-centre-stage-2": 1,
    "outstanding-performance-st-joseph-naggalama-ss-shines-in-2025-uce-results": 1,
    "project-based-education": 1,
    "robotics-at-st-josephs-sss-naggalama-hands-on-learning-that-shapes-tomorrows-innovators": 1,
    "school-parenting-at-st-josephs-sss-naggalama": 1,
    "shaping-future-leaders-at-st-josephs-ss-naggalama": 1,
    "sports-and-co-curricula-activities-at-naggalama": 1,
    "sports-day-success-at-st-josephs-sss-naggalama": 1,
    "st-josephs-day-and-58th-school-anniversary-celebrations-held-on-saturday-15th-march-2025": 1,
    "st-josephs-naggalama-concludes-a-spectacular-2026-sports-season": 1,
    "st-josephs-sss-naggalama-dedicates-s-6-candidates-the-emperyeans-to-god-in-solemn-blessing-mass-ahead-of-uace-exams": 1,
    "st-josephs-sss-naggalama-sends-36-students-who-excelled-to-university-on-government-sponsorship": 1,
    "swearing-in-ceremony-of-student-leaders-at-st-josephs-naggalama-2026": 1,
    "the-african-union-summit-mock-debate-2025": 1,
    "the-battle-for-house-supremacy-is-on": 1,
    "the-school-debate-team-shines-in-nairobi": 1,
    "the-second-inter-university-symposium-and-exhibition-2025": 1,
    "the-st-kizito-victory-party": 1,
    "the-sun-sets-for-the-benedict-pauline-cabinet-and-rises-for-the-john-mary-noeline-cabinet": 1,
    "uganda-martyrs-day-celebration-at": 1
  };
  function articleHref(slug) {
    var s = slug == null ? "" : String(slug);
    if (/^[a-z0-9][a-z0-9-]*$/.test(s) && Object.prototype.hasOwnProperty.call(STATIC_ARTICLE_SLUGS, s)) {
      return "articles/" + encodeURIComponent(s) + ".html";
    }
    return "article.html?slug=" + encodeURIComponent(s);
  }
  var cfg = window.NAG_BK_FIREBASE_CONFIG || {};
  var hasFirebase = !!(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId
    && String(cfg.apiKey).indexOf("YOUR_") !== 0);
  var workerUrl = String(cfg.workerUrl || "").replace(/\/$/, "");
  if (workerUrl.indexOf("YOUR_") !== -1) workerUrl = "";
  var SDK_VERSION = "13.5.1";
  var CDN = "https://www.gstatic.com/firebasejs/" + SDK_VERSION;
  var servicesPromise = null;

  // Page-to-feature map: only pages with live backend content load Firebase.
  // Static pages keep the staff link, article helpers and Worker enquiry stub.
  function publicPageName() {
    var path = "";
    try { path = String((window.location && window.location.pathname) || ""); } catch (e) {}
    if (!path || path.charAt(path.length - 1) === "/") return "index.html";
    var file = path.split("/").pop().toLowerCase();
    if (!file || file.indexOf(".") === -1) return "index.html";
    return file;
  }
  var PAGE_FEATURES = {
    "index.html": { firebase: true, settings: ["contact", "socials", "footer", "homepage"], homepage: true, announcements: true, news: false, gallery: true },
    "news.html": { firebase: true, settings: ["contact", "socials", "footer"], homepage: false, announcements: true, news: true, gallery: false },
    "gallery.html": { firebase: true, settings: ["contact", "socials", "footer"], homepage: false, announcements: true, news: false, gallery: true },
    "article.html": { firebase: true, settings: ["contact", "socials", "footer"], homepage: false, announcements: true, news: false, gallery: false }
  };
  var pageName = publicPageName();
  var features = PAGE_FEATURES[pageName] || { firebase: false, settings: [], homepage: false, announcements: false, news: false, gallery: false };
  function loadSdk(name) {
    return Promise.resolve().then(function () { return import(CDN + "/" + name); });
  }

  function addStaffPortalLink() {
    var topbar = document.querySelector(".topbar .wrap");
    if (!topbar || topbar.querySelector(".tb-staff-portal")) return;
    var right = topbar.querySelector(".tb-right");
    if (!right) {
      right = document.createElement("span");
      right.className = "tb-right";
      topbar.appendChild(right);
    }
    if (!document.currentScript || !document.currentScript.src) return;
    var link = document.createElement("a");
    link.className = "tb-item tb-staff-portal";
    link.href = new URL("../../../admin/login.html", document.currentScript.src).href;
    link.setAttribute("aria-label", "Staff Portal sign in");
    var icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    var person = document.createElementNS("http://www.w3.org/2000/svg", "path");
    person.setAttribute("d", "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2");
    var head = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    head.setAttribute("cx", "12");
    head.setAttribute("cy", "7");
    head.setAttribute("r", "4");
    icon.appendChild(person);
    icon.appendChild(head);
    var label = document.createElement("span");
    label.textContent = "Staff Portal";
    link.appendChild(icon);
    link.appendChild(label);
    right.appendChild(link);
  }

  addStaffPortalLink();

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === "function") return value.toDate();
    if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  function normalize(data) {
    var out = {};
    Object.keys(data || {}).forEach(function (key) {
      var value = data[key];
      out[key] = value && typeof value.toDate === "function" ? value.toDate().toISOString()
        : value && typeof value === "object" && typeof value.seconds === "number" && typeof value.nanoseconds === "number" ? new Date(value.seconds * 1000).toISOString()
          : value;
    });
    return out;
  }
  function fmtDate(value) {
    var d = toDate(value);
    return d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
  }
  function safeUrl(value, image) {
    var s = String(value || "").trim();
    if (!s || /[\\\u0000-\u001f]/.test(s) || /^\/\//.test(s)) return false;
    if (/^(https?):/i.test(s)) return /^https:/i.test(s) || (!image && /^http:/i.test(s));
    if (/^(mailto:|tel:)/i.test(s)) return !image;
    return !/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^\\/.test(s);
  }
  // SEC-08: sanitize administrator-created article HTML with an allow-list
  // before inserting it into the page. Scripts, event handlers and unsafe URLs
  // are removed; permitted article formatting is preserved.
  function sanitize(html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = html || "";
    var allowed = { p: 1, br: 1, h2: 1, h3: 1, h4: 1, strong: 1, b: 1, em: 1, i: 1, u: 1, ul: 1, ol: 1, li: 1, blockquote: 1, a: 1, img: 1, figure: 1, figcaption: 1, hr: 1, table: 1, thead: 1, tbody: 1, tr: 1, th: 1, td: 1, sub: 1, sup: 1, code: 1, pre: 1 };
    var blocked = { script: 1, style: 1, iframe: 1, object: 1, embed: 1, form: 1, input: 1, button: 1, textarea: 1, select: 1, svg: 1, math: 1, template: 1, link: 1, meta: 1 };
    function clean(parent) {
      Array.prototype.slice.call(parent.childNodes).forEach(function (n) {
        if (n.nodeType === 8) { n.remove(); return; }
        if (n.nodeType !== 1) return;
        var tag = n.tagName.toLowerCase();
        if (blocked[tag]) { n.remove(); return; }
        clean(n);
        if (!allowed[tag]) {
          while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n);
          n.remove();
          return;
        }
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

  function submitEnquiry(payload) {
    if (!workerUrl) return Promise.reject(new Error("The online enquiry service is not connected yet. Please email naggalamast@gmail.com or call +256 414 376935."));
    return fetch(workerUrl + "/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({
        name: payload.name, email: payload.email || "", phone: payload.phone || "",
        topic: payload.topic || "", message: payload.message, website: payload.website || ""
      })
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (result) {
        if (!response.ok || result.ok !== true) {
          throw new Error(result.error || "We could not save your enquiry. Please email the school office directly.");
        }
        return result;
      });
    });
  }

  var backend = {
    configured: hasFirebase,
    ready: false,
    sdkReady: false,
    firebaseStatus: hasFirebase ? (features.firebase ? "initializing" : "static") : "unconfigured",
    pageName: pageName,
    features: features,
    workerConfigured: !!workerUrl,
    workerStatus: workerUrl ? "configured" : "unconfigured",
    lastSuccessfulRead: null,
    lastError: null,
    errorCount: 0,
    errors: [],
    sanitize: sanitize,
    articleHref: articleHref,
    staticArticleSlugs: STATIC_ARTICLE_SLUGS,
    esc: esc,
    fmtDate: fmtDate,
    submitEnquiry: submitEnquiry,
    readyPromise: null,
    loadArticle: function (slug) {
      if (!backend.readyPromise) return Promise.reject(new Error("The live article service is not configured yet."));
      return backend.readyPromise.then(function (ctx) {
        var q = ctx.firestoreSdk.query(ctx.firestoreSdk.collection(ctx.db, "articles"),
          ctx.firestoreSdk.where("status", "==", "published"),
          ctx.firestoreSdk.where("slug", "==", slug),
          ctx.firestoreSdk.limit(5));
        return observeFirebaseRead("article/" + slug, ctx.firestoreSdk.getDocs(q)).then(function (snapshot) {
          var found = snapshot.docs.map(function (doc) { return normalize(doc.data()); })
            .filter(function (a) { return a.status === "published"; })[0];
          if (!found) throw new Error("This article could not be found.");
          return found;
        });
      });
    }
  };
  window.NaggalamaBackend = backend;

  function updateBackendNotice() {
    if (!document.body) return;
    var messages = [];
    if (backend.firebaseStatus === "unconfigured") {
      messages.push("Live school content is not configured; saved content is shown.");
    } else if (backend.firebaseStatus === "degraded") {
      messages.push("Live school content could not be loaded; saved content is shown.");
    }
    if (!backend.workerConfigured) messages.push("Online enquiries and portal media services are not connected.");
    var notice = document.getElementById("backendStatusNotice");
    if (!messages.length) {
      if (notice) notice.remove();
      return;
    }
    if (!notice) {
      notice = document.createElement("div");
      notice.id = "backendStatusNotice";
      notice.className = "backend-status-banner";
      notice.setAttribute("role", "status");
      notice.setAttribute("aria-live", "polite");
      var header = document.querySelector(".site-header");
      if (header && header.parentNode) header.parentNode.insertBefore(notice, header);
      else document.body.insertBefore(notice, document.body.firstChild);
    }
    notice.textContent = messages.join(" ");
  }

  function reportFirebaseFailure(operation, error) {
    var detail = {
      operation: operation,
      code: error && error.code ? String(error.code) : "unknown",
      message: error && error.message ? String(error.message).slice(0, 300) : "Unknown Firebase error."
    };
    backend.firebaseStatus = "degraded";
    backend.lastError = detail;
    backend.errorCount += 1;
    backend.errors.push(detail);
    if (backend.errors.length > 10) backend.errors.shift();
    console.error("[Naggalama Firebase] " + operation + " failed (" + detail.code + "): " + detail.message);
    window.dispatchEvent(new CustomEvent("backend-status-change", {
      detail: { firebaseStatus: backend.firebaseStatus, workerStatus: backend.workerStatus, lastError: detail }
    }));
    updateBackendNotice();
  }

  function observeFirebaseRead(operation, promise) {
    return Promise.resolve(promise).then(function (value) {
      backend.lastSuccessfulRead = operation;
      if (!backend.errorCount) backend.firebaseStatus = "connected";
      window.dispatchEvent(new CustomEvent("backend-status-change", {
        detail: { firebaseStatus: backend.firebaseStatus, workerStatus: backend.workerStatus }
      }));
      updateBackendNotice();
      return value;
    }).catch(function (error) {
      reportFirebaseFailure(operation, error);
      throw error;
    });
  }

  updateBackendNotice();

  function init() {
    if (!hasFirebase || !features.firebase) return;
    servicesPromise = Promise.all([
      loadSdk("firebase-app.js"),
      loadSdk("firebase-firestore.js")
    ]).then(function (mods) {
      var appSdk = mods[0], firestoreSdk = mods[1];
      var app = appSdk.getApps().find(function (item) { return item.name === "naggalama-web"; }) ||
        appSdk.initializeApp({
          apiKey: cfg.apiKey, authDomain: cfg.authDomain, projectId: cfg.projectId,
          storageBucket: cfg.storageBucket || "", messagingSenderId: cfg.messagingSenderId || "", appId: cfg.appId
        }, "naggalama-web");
      var db = firestoreSdk.getFirestore(app);
      if (cfg.useEmulators) firestoreSdk.connectFirestoreEmulator(db, cfg.firestoreEmulatorHost || "127.0.0.1", cfg.firestoreEmulatorPort || 8080);
      return { db: db, firestoreSdk: firestoreSdk };
    });
    backend.readyPromise = servicesPromise;

    servicesPromise.then(function (ctx) {
      backend.ready = true;
      // SDK readiness is separate from successful Firestore network reads.
      backend.sdkReady = true;
      backend.firebaseStatus = "sdk-ready";
      updateBackendNotice();
      window.dispatchEvent(new CustomEvent("backend-ready"));
      var fs = ctx.firestoreSdk, db = ctx.db;

      var settingsMap = {};
      function readSettings() {
        var keys = features.settings;
        return Promise.all(keys.map(function (key) {
          return observeFirebaseRead("site_settings/" + key, fs.getDoc(fs.doc(db, "site_settings", key))).then(function (snap) {
            if (snap.exists()) settingsMap[key] = snap.data();
          }).catch(function () { return null; });
        }));
      }
      function showAnnouncement(a) {
        if (!a) return;
        var bar = document.createElement("div");
        bar.className = "announce-bar";
        bar.innerHTML = '<span class="announce-tag">' + esc(a.kind || "Notice") + "</span><span>" +
          esc(a.title) + (a.body ? " — " + esc(String(a.body).replace(/<[^>]*>/g, "").slice(0, 160)) : "") + "</span>";
        var header = document.querySelector(".site-header");
        if (header && header.parentNode) header.parentNode.insertBefore(bar, header.nextSibling);
      }
      function applySettings(map) {
        var c = (map.contact || {}).value || {};
        if (c.phone) {
          document.querySelectorAll('a[href^="tel:"]').forEach(function (a) {
            a.setAttribute("href", "tel:" + c.phone.replace(/\s+/g, ""));
            if (a.textContent.indexOf("+256") === 0) a.textContent = c.phone;
          });
        }
        if (c.email) {
          document.querySelectorAll('a[href="mailto:naggalamast@gmail.com"]').forEach(function (a) {
            a.setAttribute("href", "mailto:" + c.email);
            if (a.textContent.indexOf("@") > -1) a.textContent = c.email;
          });
        }
        if (c.address) {
          var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          var node;
          while ((node = walker.nextNode())) {
            if (/Kayunga Road/i.test(node.nodeValue) && /Kampala/i.test(node.nodeValue)) {
              node.nodeValue = node.nodeValue.replace(/Kayunga Road\s*[·,]\s*40km from Kampala/gi, c.address);
            }
          }
        }
        if (c.hours) document.querySelectorAll(".tb-hours").forEach(function (el) {
          var nodes = Array.prototype.filter.call(el.childNodes, function (n) { return n.nodeType === 3; });
          if (nodes.length) nodes[nodes.length - 1].nodeValue = " " + c.hours;
          else el.appendChild(document.createTextNode(" " + c.hours));
        });
        // Only override the static social links when an administrator has
        // saved a socials setting. An empty database must keep the existing
        // links on the public pages.
        var socialsSetting = map.socials && map.socials.value;
        if (socialsSetting && typeof socialsSetting === "object") {
          var labels = { facebook: "Facebook", x: "X (Twitter)", instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn", whatsapp: "WhatsApp" };
          Object.keys(labels).forEach(function (network) {
            document.querySelectorAll('a[aria-label="' + labels[network] + '"]').forEach(function (a) {
              if (socialsSetting[network] && /^https:\/\//i.test(socialsSetting[network])) { a.href = socialsSetting[network]; a.style.display = ""; }
              else { a.removeAttribute("href"); a.style.display = "none"; }
            });
          });
        }
        var footer = (map.footer || {}).value || {};
        if (footer.text) document.querySelectorAll(".footer-brand p").forEach(function (p) { p.textContent = footer.text; });
        var home = (map.homepage || {}).value || {};
        if (home.hero_image && /^(https:\/\/|\/?assets\/)/i.test(home.hero_image)) {
          var imageUrl = home.hero_image.replace(/["\\()]/g, "");
          document.documentElement.style.setProperty("--hero-image", 'url("' + imageUrl + '")');
        }
        if (home.welcome_text) { var welcome = document.getElementById("homeWelcomeText"); if (welcome) welcome.textContent = home.welcome_text; }
        if (home.life_title) { var lifeTitle = document.getElementById("homeLifeTitle"); if (lifeTitle) lifeTitle.textContent = home.life_title; }
        if (home.life_text) { var lifeText = document.getElementById("homeLifeText"); if (lifeText) lifeText.textContent = home.life_text; }
        window.dispatchEvent(new CustomEvent("site-settings-ready", { detail: map }));
      }

      function articleCard(a) {
        var img = safeUrl(a.featured_image_url, true) ? a.featured_image_url : "assets/img/web/Logo-1.jpg";
        var date = fmtDate(a.published_at || a.created_at);
        var cat = a.category || "Uncategorized";
        var href = articleHref(a.slug);
        return '<article class="post-card" data-cat="' + esc(cat) + '" data-search="' +
          esc((a.title + " " + (a.excerpt || "") + " " + cat).toLowerCase()) + '">' +
          '<a class="ph" href="' + href + '"><img src="' + esc(img) + '" alt="' + esc(a.title) + '" loading="lazy"></a>' +
          '<div class="pb"><span class="chip">' + esc(cat) + "</span>" +
          '<h3><a href="' + href + '">' + esc(a.title) + "</a></h3>" +
          '<p class="ex">' + esc(a.excerpt || "") + "</p>" +
          '<div class="post-meta"><span>' + date + "</span><span>" + esc(a.author_name || "St. Joseph's SS Naggalama") + "</span></div></div></article>";
      }
      var staticNewsCards = null;
      function renderNews(articles) {
        var grid = document.getElementById("newsGrid");
        if (!grid) return;
        if (staticNewsCards === null) {
          staticNewsCards = Array.prototype.map.call(grid.querySelectorAll(":scope > .post-card"), function (card) {
            var href = card.querySelector("a[href]");
            var match = href && href.getAttribute("href").match(/(?:^|\/)articles\/([^/.]+)\.html(?:$|\?)/);
            return { slug: match ? match[1] : "", html: card.outerHTML, category: card.getAttribute("data-cat") || "Uncategorized" };
          });
        }
        var rows = articles || [];
        var output = rows.map(articleCard);
        var publishedSlugs = {};
        rows.forEach(function (a) { publishedSlugs[a.slug] = true; });
        staticNewsCards.forEach(function (card) { if (!card.slug || !publishedSlugs[card.slug]) output.push(card.html); });
        grid.innerHTML = output.join("");
        var filterbar = document.querySelector(".filterbar");
        var search = filterbar && filterbar.querySelector(".searchbox");
        if (filterbar && search) {
          Array.prototype.slice.call(filterbar.querySelectorAll("button[data-filter]")).forEach(function (b) { b.remove(); });
          var cats = [];
          rows.forEach(function (a) { if (a.category && cats.indexOf(a.category) === -1) cats.push(a.category); });
          staticNewsCards.forEach(function (a) { if (a.category && cats.indexOf(a.category) === -1) cats.push(a.category); });
          var all = document.createElement("button"); all.type = "button"; all.className = "fbtn active"; all.setAttribute("data-filter", "all"); all.textContent = "All News";
          filterbar.insertBefore(all, search);
          cats.forEach(function (cat) {
            var b = document.createElement("button"); b.type = "button"; b.className = "fbtn"; b.setAttribute("data-filter", cat); b.textContent = cat;
            filterbar.insertBefore(b, search);
          });
        }
        window.dispatchEvent(new CustomEvent("news-rendered"));
      }
      function renderGallery(grid, photos, albums, replaceStatic) {
        if (!grid || !photos.length) return;
        var albById = {};
        (albums || []).forEach(function (a) { albById[a.id] = a; });
        if (replaceStatic) grid.querySelectorAll(":scope > .gal-item:not([data-backend-photo])").forEach(function (item) { item.remove(); });
        grid.querySelectorAll("[data-backend-photo]").forEach(function (item) { item.remove(); });
        var html = photos.map(function (p) {
          var alb = p.album_id ? albById[p.album_id] : null;
          var slug = alb ? alb.slug : "campus";
          var url = p.public_url || "";
          var cap = p.caption || p.title || "";
          return '<figure class="gal-item" style="margin:0" data-backend-photo="' + esc(p.id) + '" data-album="' + esc(slug) + '">' +
            '<img src="' + esc(url) + '" data-full="' + esc(url) + '" alt="' + esc(cap) + '" loading="lazy" title="' + esc(p.description || cap) + '">' +
            "<figcaption>" + esc(cap) + (p.description ? '<span class="muted" style="display:block;font-size:.84rem">' + esc(p.description) + "</span>" : "") + "</figcaption></figure>";
        }).join("");
        var live = document.createElement("div"); live.innerHTML = html;
        while (live.firstElementChild) grid.appendChild(live.firstElementChild);
        var filter = document.getElementById("galFilter");
        if (filter) {
          var names = {};
          filter.querySelectorAll("button[data-album]").forEach(function (b) {
            if (b.getAttribute("data-album") !== "all") names[b.getAttribute("data-album")] = b.textContent;
          });
          (albums || []).forEach(function (a) { names[a.slug] = a.name; });
          filter.innerHTML = '<button class="fbtn active" type="button" data-album="all">All Photos</button>' + Object.keys(names).map(function (slug) {
            return '<button class="fbtn" type="button" data-album="' + esc(slug) + '">' + esc(names[slug]) + "</button>";
          }).join("");
        }
        window.dispatchEvent(new CustomEvent("gallery-rendered"));
      }

      readSettings().then(function () {
        applySettings(settingsMap);
        // Announcements (site-wide on backend-enabled pages)
        if (features.announcements) observeFirebaseRead("announcements", fs.getDocs(fs.query(fs.collection(db, "announcements"), fs.where("is_published", "==", true), fs.limit(20))))
          .then(function (snap) {
            var now = Date.now();
            var items = snap.docs.map(function (d) { return normalize(d.data()); }).filter(function (a) {
              var starts = toDate(a.starts_at), expires = toDate(a.expires_at);
              return (!starts || starts.getTime() <= now) && (!expires || expires.getTime() > now);
            }).sort(function (a, b) { return (toDate(b.created_at) || 0) - (toDate(a.created_at) || 0); });
            var enabled = !(features.homepage && settingsMap.homepage && settingsMap.homepage.value && settingsMap.homepage.value.announcement_bar === false);
            if (enabled && items.length) showAnnouncement(items[0]);
          }).catch(function () {});
        // Published articles (merged with static fallback cards)
        if (features.news && document.getElementById("newsGrid")) {
          observeFirebaseRead("articles", fs.getDocs(fs.query(fs.collection(db, "articles"), fs.where("status", "==", "published"), fs.limit(100))))
            .then(function (snap) {
              var rows = snap.docs.map(function (d) { return normalize(d.data()); })
                .filter(function (a) { return a.status === "published"; })
                .sort(function (a, b) { return (toDate(b.published_at || b.created_at) || 0) - (toDate(a.published_at || a.created_at) || 0); });
              if (rows.length) renderNews(rows);
            }).catch(function () {});
        }
        // Published gallery images (requires Worker URL for signed delivery)
        var galGrid = document.getElementById("homeGalleryGrid") || document.querySelector(".gal-grid");
        if (features.gallery && galGrid && workerUrl) {
          Promise.all([
            observeFirebaseRead("gallery", fs.getDocs(fs.query(fs.collection(db, "gallery"), fs.where("status", "==", "published"), fs.where("is_published", "==", true), fs.limit(200)))),
            observeFirebaseRead("gallery_albums", fs.getDocs(fs.query(fs.collection(db, "gallery_albums"), fs.where("is_published", "==", true), fs.limit(100))))
          ]).then(function (res) {
            var photos = res[0].docs.map(function (d) { var data = normalize(d.data()); data.id = d.id; return data; })
              .filter(function (p) { return p.status === "published" && p.is_published === true; })
              .sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); })
              .map(function (p) { p.public_url = workerUrl + "/media/public/" + encodeURIComponent(p.id); return p; });
            var albums = res[1].docs.map(function (d) { var data = normalize(d.data()); data.id = d.id; return data; });
            if (!photos.length) return;
            var homeGrid = document.getElementById("homeGalleryGrid");
            if (homeGrid) {
              var selectedIds = settingsMap.homepage && settingsMap.homepage.value && settingsMap.homepage.value.featured_photo_ids;
              if (Array.isArray(selectedIds) && selectedIds.length) {
                var byId = {}; photos.forEach(function (p) { byId[p.id] = p; });
                var selected = selectedIds.map(function (id) { return byId[id]; }).filter(Boolean);
                renderGallery(homeGrid, selected, albums, true);
              }
            } else renderGallery(galGrid, photos, albums, false);
          }).catch(function () {});
        }
      }).catch(function (error) { reportFirebaseFailure("public content initialization", error); });
    }).catch(function (error) { reportFirebaseFailure("Firebase initialization", error); });
  }

  // Start immediately so backend.readyPromise is available to inline page
  // scripts (article.html) in the same tick; SDK loading itself is async.
  if (hasFirebase && features.firebase) {
    try { init(); } catch (error) { reportFirebaseFailure("Firebase initialization", error); }
  } else {
    updateBackendNotice();
  }
})();
