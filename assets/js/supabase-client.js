/* Naggalama backend client (public side)
   - Loads Supabase JS from CDN only when config.js is filled in.
   - If not configured (or offline), the static site works exactly as before.
   - Dynamic content (published articles/photos, announcements, settings)
     replaces/augments the static fallbacks automatically. */
(function () {
  "use strict";
  var cfg = window.NAG_BK_CONFIG || {};
  var configured = !!(cfg.supabaseUrl && cfg.supabaseAnonKey &&
                     cfg.supabaseUrl.indexOf("YOUR_") !== 0);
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
  window.NaggalamaBackend = { configured: configured, client: null, articleHref: articleHref, staticArticleSlugs: STATIC_ARTICLE_SLUGS };

  function loadSupabase() {
    return new Promise(function (resolve, reject) {
      if (window.supabase) return resolve(window.supabase);
      var s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
      s.onload = function () { resolve(window.supabase); };
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  }
  function safePublicUrl(value) {
    var s = String(value || "").trim();
    if (!s || /[\\\u0000-\u001f]/.test(s) || /^\/\//.test(s)) return false;
    if (/^https:\/\//i.test(s)) return true;
    return !/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^\\/.test(s);
  }
  function sanitize(html) {
    var tpl = document.createElement("template");
    tpl.innerHTML = html || "";
    var allowed = { p:1, br:1, h2:1, h3:1, h4:1, strong:1, b:1, em:1, i:1, u:1, ul:1, ol:1, li:1, blockquote:1, a:1, img:1, figure:1, figcaption:1, hr:1, table:1, thead:1, tbody:1, tr:1, th:1, td:1, sub:1, sup:1, code:1, pre:1 };
    var blocked = { script:1, style:1, iframe:1, object:1, embed:1, form:1, input:1, button:1, textarea:1, select:1, svg:1, math:1, template:1, link:1, meta:1 };
    function safeUrl(value, image) {
      var s = String(value || "").trim();
      if (!s || /[\\\u0000-\u001f]/.test(s) || /^\/\//.test(s)) return false;
      if (/^(https?):/i.test(s)) return /^https:/i.test(s) || !image && /^http:/i.test(s);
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
          if (!keep || name === "href" && !safeUrl(a.value, false) || name === "src" && !safeUrl(a.value, true)) n.removeAttribute(a.name);
        });
        if (tag === "img") n.setAttribute("loading", "lazy");
        if (tag === "a" && n.getAttribute("target") === "_blank") n.setAttribute("rel", "noopener noreferrer");
      });
    }
    clean(tpl.content);
    return tpl.innerHTML;
  }
  window.NaggalamaBackend.sanitize = sanitize;
  window.NaggalamaBackend.esc = esc;
  window.NaggalamaBackend.fmtDate = fmtDate;

  /* ---------- announcements bar ---------- */
  function showAnnouncement(a) {
    if (!a) return;
    var bar = document.createElement("div");
    bar.className = "announce-bar";
    bar.innerHTML = '<span class="announce-tag">' + esc(a.kind || "Notice") + "</span><span>" +
      esc(a.title) + (a.body ? " — " + esc(String(a.body).replace(/<[^>]*>/g, "").slice(0, 160)) : "") + "</span>";
    var header = document.querySelector(".site-header");
    if (header && header.parentNode) header.parentNode.insertBefore(bar, header.nextSibling);
  }

  /* ---------- dynamic news ---------- */
  function articleCard(a) {
    var img = safePublicUrl(a.featured_image_url) ? a.featured_image_url : "assets/img/web/Logo-1.jpg";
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
  function renderNews(articles, authoritative) {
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
    if (!authoritative) {
      var publishedSlugs = {};
      rows.forEach(function (a) { publishedSlugs[a.slug] = true; });
      staticNewsCards.forEach(function (card) { if (!card.slug || !publishedSlugs[card.slug]) output.push(card.html); });
    }
    grid.innerHTML = output.join("");
    var filterbar = document.querySelector(".filterbar");
    var search = filterbar && filterbar.querySelector(".searchbox");
    if (filterbar && search) {
      Array.prototype.slice.call(filterbar.querySelectorAll("button[data-filter]")).forEach(function (b) { b.remove(); });
      var cats = [];
      rows.forEach(function (a) { if (a.category && cats.indexOf(a.category) === -1) cats.push(a.category); });
      if (!authoritative) staticNewsCards.forEach(function (a) { if (a.category && cats.indexOf(a.category) === -1) cats.push(a.category); });
      var all = document.createElement("button"); all.type = "button"; all.className = "fbtn active"; all.setAttribute("data-filter", "all"); all.textContent = "All News";
      filterbar.insertBefore(all, search);
      cats.forEach(function (cat) {
        var b = document.createElement("button"); b.type = "button"; b.className = "fbtn"; b.setAttribute("data-filter", cat); b.textContent = cat;
        filterbar.insertBefore(b, search);
      });
    }
    window.dispatchEvent(new CustomEvent("news-rendered"));
  }

  /* ---------- dynamic gallery ---------- */
  function renderGallery(grid, photos, albums, replaceStatic) {
    if (!grid || !photos.length) return;
    var albById = {};
    (albums || []).forEach(function (a) { albById[a.id] = a; });
    if (replaceStatic) grid.querySelectorAll(":scope > .gal-item:not([data-backend-photo])").forEach(function (item) { item.remove(); });
    grid.querySelectorAll("[data-backend-photo]").forEach(function (item) { item.remove(); });
    var html = photos.map(function (p) {
      var alb = p.album_id ? albById[p.album_id] : null;
      var slug = alb ? alb.slug : "campus";
      var url = p.public_url || p.storage_path || "";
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

  /* ---------- settings: contact details ---------- */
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
    var socials = (map.socials || {}).value || {};
    var labels = { facebook: "Facebook", x: "X (Twitter)", instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn", whatsapp: "WhatsApp" };
    Object.keys(labels).forEach(function (network) {
      document.querySelectorAll('a[aria-label="' + labels[network] + '"]').forEach(function (a) {
        if (socials[network] && /^https:\/\//i.test(socials[network])) { a.href = socials[network]; a.style.display = ""; }
        else { a.removeAttribute("href"); a.style.display = "none"; }
      });
    });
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

  /* ---------- enquiry submit (used by contact form) ---------- */
  window.NaggalamaBackend.submitEnquiry = function (payload) {
    if (!window.NaggalamaBackend.client) return Promise.reject(new Error("backend not configured"));
    return window.NaggalamaBackend.client.functions.invoke("submit-enquiry", { body: payload }).then(function (r) {
      if (r.error) throw new Error(r.error.message || "We could not save your enquiry.");
      if (!r.data || r.data.ok !== true) throw new Error(r.data && r.data.error || "We could not save your enquiry.");
      return r.data;
    });
  };

  function init() {
    if (!configured) return;
    loadSupabase().then(function (sb) {
      var client = sb.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
      var settingsMap = {};
      window.NaggalamaBackend.client = client;
      window.NaggalamaBackend.ready = true;
      window.dispatchEvent(new CustomEvent("backend-ready"));

      var settingsReady = client.from("site_settings").select("key,value").then(function (r) {
        if (!r.error) {
          (r.data || []).forEach(function (row) { settingsMap[row.key] = row; });
          applySettings(settingsMap);
        }
        return settingsMap;
      });

      settingsReady.then(function () {
        client.from("announcements")
          .select("title,body,kind")
          .eq("is_published", true)
          .or("starts_at.is.null,starts_at.lte." + new Date().toISOString())
          .or("expires_at.is.null,expires_at.gt." + new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(1)
          .then(function (r) {
            var enabled = !settingsMap.homepage || !settingsMap.homepage.value || settingsMap.homepage.value.announcement_bar !== false;
            if (enabled && (r.data || []).length) showAnnouncement(r.data[0]);
          });

        if (document.getElementById("newsGrid")) {
          client.from("articles")
            .select("slug,title,excerpt,category,author_name,featured_image_url,published_at,created_at")
            .eq("status", "published")
            .order("published_at", { ascending: false, nullsFirst: false })
            .limit(100)
            .then(function (r) {
              if (!r.error) renderNews(r.data || [], !!(settingsMap.content_migrated && settingsMap.content_migrated.value && settingsMap.content_migrated.value.articles));
            });
        }
      });

      var galGrid = document.querySelector(".gal-grid");
      if (galGrid) settingsReady.then(function () {
        Promise.all([
          client.from("gallery_photos").select("id,title,caption,description,storage_path,album_id,sort_order")
            .eq("is_published", true).eq("status", "published").order("sort_order"),
          client.from("gallery_albums").select("id,slug,name").eq("is_published", true)
        ]).then(function (res) {
          if (!res[0].error && (res[0].data || []).length) {
            var photos = res[0].data.map(function (p) {
              p.public_url = client.storage.from("public-media").getPublicUrl(p.storage_path).data.publicUrl;
              return p;
            });
            var homeGrid = document.getElementById("homeGalleryGrid");
            if (homeGrid) {
              var selectedIds = settingsMap.homepage && settingsMap.homepage.value && settingsMap.homepage.value.featured_photo_ids;
              if (Array.isArray(selectedIds) && selectedIds.length) {
                var byId = {}; photos.forEach(function (p) { byId[p.id] = p; });
                var selected = selectedIds.map(function (id) { return byId[id]; }).filter(Boolean);
                renderGallery(homeGrid, selected, res[1].data || [], true);
              }
            } else renderGallery(galGrid, photos, res[1].data || [], false);
          }
        });
      });
    }).catch(function () { /* offline / not configured: static fallback remains */ });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
