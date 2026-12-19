/* St. Joseph's SSS Naggalama — site behaviour */
(function () {
  "use strict";

  /* ---------- sticky header shadow + back-to-top ---------- */
  var header = document.querySelector(".site-header");
  var toTop = document.getElementById("toTop");
  function onScroll() {
    var y = window.scrollY || document.documentElement.scrollTop;
    if (header) header.classList.toggle("scrolled", y > 8);
    if (toTop) toTop.classList.toggle("show", y > 600);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  if (toTop) {
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  /* ---------- mobile navigation ---------- */
  var toggle = document.getElementById("navToggle");
  var panel = document.getElementById("mobilePanel");
  if (toggle && panel) {
    toggle.addEventListener("click", function () {
      var open = panel.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    panel.addEventListener("click", function (e) {
      if (e.target.closest("a")) panel.classList.remove("open");
    });
  }

  /* ---------- reveal on scroll (subtle) ---------- */
  var revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && revealEls.length) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add("in");
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px -40px 0px" });
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("in"); });
  }

  /* ---------- news filter + search (re-runnable after dynamic render) ---------- */
  var newsFilterInitDone = false;
  var activeNewsFilter = "all";
  function initNewsFilter() {
    var grid = document.getElementById("newsGrid");
    if (!grid) return;
    var filterbar = document.querySelector(".filterbar");
    var searchInput = document.getElementById("newsSearch");
    var empty = document.getElementById("newsEmpty");
    if (!filterbar) return;
    function apply() {
      var cards = Array.prototype.slice.call(grid.querySelectorAll("[data-cat]"));
      var q = searchInput ? searchInput.value.trim().toLowerCase() : "";
      var visible = 0;
      cards.forEach(function (card) {
        var cats = (card.getAttribute("data-cat") || "").split(",").map(function (s) { return s.trim(); });
        var matchCat = activeNewsFilter === "all" || cats.indexOf(activeNewsFilter) !== -1;
        var matchQ = !q || (card.getAttribute("data-search") || "").indexOf(q) !== -1;
        var show = matchCat && matchQ;
        card.style.display = show ? "" : "none";
        if (show) visible++;
      });
      if (empty) empty.style.display = visible === 0 ? "block" : "none";
    }
    if (!newsFilterInitDone) {
      filterbar.addEventListener("click", function (e) {
        var b = e.target.closest("button[data-filter]");
        if (!b) return;
        activeNewsFilter = b.getAttribute("data-filter") || "all";
        initNewsFilter();
      });
      if (searchInput) searchInput.addEventListener("input", apply);
      /* deep-link: news.html?cat=Academics... */
      var params = new URLSearchParams(window.location.search);
      var wanted = params.get("cat");
      if (wanted) activeNewsFilter = wanted;
      newsFilterInitDone = true;
    }
    var buttons = Array.prototype.slice.call(filterbar.querySelectorAll("button[data-filter]"));
    if (activeNewsFilter !== "all" && !buttons.some(function (b) { return b.getAttribute("data-filter") === activeNewsFilter; })) activeNewsFilter = "all";
    buttons.forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-filter") === activeNewsFilter); });
    apply();
  }
  initNewsFilter();
  window.addEventListener("news-rendered", initNewsFilter);

  /* ---------- gallery album filter ---------- */
  var galleryFilterBound = false;
  function initGalleryFilters() {
    var filter = document.getElementById("galFilter");
    if (!filter) return;
    if (!galleryFilterBound) {
      filter.addEventListener("click", function (e) {
        var b = e.target.closest("button[data-album]");
        if (!b) return;
        filter.querySelectorAll("button[data-album]").forEach(function (x) { x.classList.toggle("active", x === b); });
        var want = b.getAttribute("data-album");
        document.querySelectorAll(".gal-item[data-album]").forEach(function (item) {
          item.style.display = (want === "all" || item.getAttribute("data-album") === want) ? "" : "none";
        });
        window.dispatchEvent(new CustomEvent("gallery-filtered"));
      });
      galleryFilterBound = true;
    }
  }
  initGalleryFilters();
  window.addEventListener("gallery-rendered", initGalleryFilters);

  /* ---------- gallery lightbox ---------- */
  var galItems = Array.prototype.slice.call(document.querySelectorAll(".gal-item"));
  var lb = document.getElementById("lightbox");
  if (lb && galItems.length) {
    var lbImg = document.getElementById("lbImg");
    var lbCap = document.getElementById("lbCap");
    var lbCount = document.getElementById("lbCount");
    var idx = 0;
    var lbList = galItems;
    function visibleItems() {
      return galItems.filter(function (i) { return i.style.display !== "none"; });
    }
    function openLb(i) {
      lbList = visibleItems();
      if (!lbList.length) lbList = galItems;
      idx = ((i % lbList.length) + lbList.length) % lbList.length;
      var item = lbList[idx];
      var img = item.querySelector("img");
      lbImg.src = img.getAttribute("data-full") || img.src;
      lbImg.alt = img.alt || "";
      var cap = item.querySelector("figcaption");
      lbCap.textContent = cap ? cap.textContent.trim() : (img.alt || "");
      lbCount.textContent = (idx + 1) + " / " + lbList.length;
      lb.classList.add("open");
      document.body.style.overflow = "hidden";
    }
    function closeLb() {
      lb.classList.remove("open");
      document.body.style.overflow = "";
    }
    function step(d) {
      openLb(idx + d);
    }
    function bindGalleryItems() {
      galItems = Array.prototype.slice.call(document.querySelectorAll(".gal-item"));
      galItems.forEach(function (item) {
        if (item.dataset.lbBound) return;
        item.dataset.lbBound = "1";
        item.addEventListener("click", function () {
          openLb(visibleItems().indexOf(item));
        });
      });
    }
    bindGalleryItems();
    window.addEventListener("gallery-rendered", bindGalleryItems);
    document.getElementById("lbClose").addEventListener("click", closeLb);
    document.getElementById("lbPrev").addEventListener("click", function () { step(-1); });
    document.getElementById("lbNext").addEventListener("click", function () { step(1); });
    lb.addEventListener("click", function (e) { if (e.target === lb) closeLb(); });
    document.addEventListener("keydown", function (e) {
      if (!lb.classList.contains("open")) return;
      if (e.key === "Escape") closeLb();
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    });
  }

  /* ---------- enquiry form (backend-connected, mailto fallback) ---------- */
  var form = document.getElementById("enquiryForm");
  if (form) {
    var submitBtn = form.querySelector('button[type="submit"]');
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = document.getElementById("fName").value.trim();
      var phone = document.getElementById("fPhone").value.trim();
      var email = document.getElementById("fEmail").value.trim();
      var topic = document.getElementById("fTopic").value;
      var msg = document.getElementById("fMsg").value.trim();
      var ok = document.getElementById("formOk");
      var error = document.getElementById("formError");
      var trap = document.getElementById("fWebsite");
      if (ok) ok.classList.remove("show");
      if (error) { error.classList.remove("show"); error.textContent = ""; }
      function done() {
        form.reset();
        if (ok) ok.classList.add("show");
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Send Enquiry"; }
      }
      function failed(message) {
        if (error) { error.textContent = message; error.classList.add("show"); }
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Send Enquiry"; }
      }
      var backend = window.NaggalamaBackend || {};
      if (((backend.configured && backend.ready) || backend.workerConfigured) && backend.submitEnquiry) {
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Sending…"; }
        backend.submitEnquiry({ name: name, phone: phone || null, email: email || null, topic: topic, message: msg, website: trap ? trap.value : "" })
          .then(function () { done(); })
          .catch(function (err) { failed(err && err.message ? err.message : "We could not save your enquiry. Please email the school office directly."); });
      } else {
        failed("The online enquiry service is not connected yet, so your message has not been sent. Please email naggalamast@gmail.com or call +256 414 376935.");
      }
    });
  }

  /* ---------- footer year ---------- */
  var yr = document.getElementById("yr");
  if (yr) yr.textContent = new Date().getFullYear();
})();
