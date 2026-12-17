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

  /* ---------- news filter + search ---------- */
  var grid = document.getElementById("newsGrid");
  if (grid) {
    var cards = Array.prototype.slice.call(grid.querySelectorAll("[data-cat]"));
    var buttons = document.querySelectorAll(".fbtn[data-filter]");
    var searchInput = document.getElementById("newsSearch");
    var empty = document.getElementById("newsEmpty");
    var activeFilter = "all";
    function apply() {
      var q = searchInput ? searchInput.value.trim().toLowerCase() : "";
      var visible = 0;
      cards.forEach(function (card) {
        var cats = (card.getAttribute("data-cat") || "").split(",").map(function (s) { return s.trim(); });
        var matchCat = activeFilter === "all" || cats.indexOf(activeFilter) !== -1;
        var matchQ = !q || (card.getAttribute("data-search") || "").indexOf(q) !== -1;
        var show = matchCat && matchQ;
        card.style.display = show ? "" : "none";
        if (show) visible++;
      });
      if (empty) empty.style.display = visible === 0 ? "block" : "none";
    }
    buttons.forEach(function (b) {
      b.addEventListener("click", function () {
        buttons.forEach(function (x) { x.classList.remove("active"); });
        b.classList.add("active");
        activeFilter = b.getAttribute("data-filter");
        apply();
      });
    });
    if (searchInput) searchInput.addEventListener("input", apply);
    /* deep-link: news.html?cat=Academics... */
    var params = new URLSearchParams(window.location.search);
    var wanted = params.get("cat");
    if (wanted) {
      buttons.forEach(function (b) {
        if (b.getAttribute("data-filter") === wanted) {
          buttons.forEach(function (x) { x.classList.remove("active"); });
          b.classList.add("active");
          activeFilter = wanted;
        }
      });
      apply();
    }
  }

  /* ---------- gallery lightbox ---------- */
  var galItems = Array.prototype.slice.call(document.querySelectorAll(".gal-item"));
  var lb = document.getElementById("lightbox");
  if (lb && galItems.length) {
    var lbImg = document.getElementById("lbImg");
    var lbCap = document.getElementById("lbCap");
    var lbCount = document.getElementById("lbCount");
    var idx = 0;
    function openLb(i) {
      idx = i;
      var item = galItems[idx];
      var img = item.querySelector("img");
      lbImg.src = img.getAttribute("data-full") || img.src;
      lbImg.alt = img.alt || "";
      var cap = item.querySelector("figcaption");
      lbCap.textContent = cap ? cap.textContent.trim() : (img.alt || "");
      lbCount.textContent = (idx + 1) + " / " + galItems.length;
      lb.classList.add("open");
      document.body.style.overflow = "hidden";
    }
    function closeLb() {
      lb.classList.remove("open");
      document.body.style.overflow = "";
    }
    function step(d) {
      idx = (idx + d + galItems.length) % galItems.length;
      openLb(idx);
    }
    galItems.forEach(function (item, i) {
      item.addEventListener("click", function () { openLb(i); });
    });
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

  /* ---------- enquiry form (mailto compose) ---------- */
  var form = document.getElementById("enquiryForm");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = document.getElementById("fName").value.trim();
      var phone = document.getElementById("fPhone").value.trim();
      var topic = document.getElementById("fTopic").value;
      var msg = document.getElementById("fMsg").value.trim();
      var subject = encodeURIComponent(topic + " — St. Joseph's SSS Naggalama website enquiry");
      var body = encodeURIComponent(
        "Name: " + name + "\nPhone: " + phone + "\nTopic: " + topic + "\n\n" + msg
      );
      window.location.href = "mailto:naggalamast@gmail.com?subject=" + subject + "&body=" + body;
      form.reset();
      var ok = document.getElementById("formOk");
      if (ok) ok.classList.add("show");
    });
  }

  /* ---------- footer year ---------- */
  var yr = document.getElementById("yr");
  if (yr) yr.textContent = new Date().getFullYear();
})();
