/* Gallery management for the Firebase staff portal.
   Uploads go through the Cloudflare Worker signed-upload route, replacements
   and deletions go through the authorized Worker cleanup routes, and private
   drafts are previewed as authenticated blobs (no shareable signed URLs). */
(function () {
  "use strict";
  window.NaggalamaGalleryAdmin = {
    init: function (api) {
      var $ = function (id) { return document.getElementById(id); };
      var dz = $("dropzone"), fileInput = $("fileInput"), grid = $("photoGrid");
      if (!dz || !fileInput || !grid) return;
      var photos = [], albums = [], previewUrls = [], renderGeneration = 0;
      var isAdmin = ["owner", "admin"].indexOf(api.profile.role) >= 0;
      var isEditor = ["owner", "admin", "editor"].indexOf(api.profile.role) >= 0;
      var uid = api.user.uid;
      // managed_by is management ownership; uploaded_by stays the uploader and
      // Cloudinary folder attribution. Existing staff draft permissions remain
      // based on uploaded_by.
      function managesPhoto(p) { return !!p && p.managed_by === uid; }
      function uploadedByUser(p) { return !!p && p.uploaded_by === uid; }

      function extension(file) {
        var m = String(file.name || "").toLowerCase().match(/\.(jpe?g|png|webp)$/);
        return m ? "." + (m[1] === "jpeg" ? "jpg" : m[1]) : "";
      }
      function validFile(file) {
        if (["image/jpeg", "image/png", "image/webp"].indexOf(file.type) < 0 || file.size > 8 * 1024 * 1024) {
          api.toast("Choose a JPEG, PNG or WebP image up to 8 MB.", true); return false;
        }
        return true;
      }
      function canEditPhoto(p) {
        var owner = uploadedByUser(p) || managesPhoto(p);
        var editableStatuses = ["draft", "changes_requested", "rejected"];
        return isAdmin || (owner && p.is_published !== true && editableStatuses.indexOf(p.status) >= 0);
      }
      function revokePreviews() {
        previewUrls.forEach(function (url) { try { URL.revokeObjectURL(url); } catch (e) {} });
        previewUrls = [];
      }
      function albumOptions(selected) {
        return '<option value="">No album</option>' + albums.map(function (a) {
          return '<option value="' + api.esc(a.id) + '"' + (a.id === selected ? " selected" : "") + ">" + api.esc(a.name) + (a.is_published ? "" : " (draft)") + "</option>";
        }).join("");
      }
      function controls(p) {
        var owner = uploadedByUser(p) || managesPhoto(p);
        var canEdit = canEditPhoto(p);
        var canSubmit = owner && ["draft", "changes_requested", "rejected"].indexOf(p.status) >= 0;
        var canDelete = isAdmin || (owner && p.is_published !== true
          && ["draft", "changes_requested", "rejected", "archived", "deletion_failed"].indexOf(p.status) >= 0);
        var canReplace = isAdmin || (owner && p.is_published !== true
          && ["draft", "changes_requested", "rejected"].indexOf(p.status) >= 0);
        var canRestore = isAdmin || (owner && p.status === "archived");
        var out = '<div class="actions">';
        if (canEdit) out += '<button class="btn btn-primary btn-sm" data-act="save" data-id="' + p.id + '">Save details</button>';
        if (canSubmit) out += '<button class="btn btn-outline btn-sm" data-act="submit" data-id="' + p.id + '">Submit</button>';
        if (isAdmin && ["submitted", "under_review"].indexOf(p.status) >= 0) out += '<button class="btn btn-gold btn-sm" data-act="approve" data-id="' + p.id + '">Approve</button>';
        if (isAdmin && (p.status === "approved" || (api.profile.role === "owner" && p.is_published !== true))) out += '<label style="display:flex;align-items:center;gap:.4em;flex-basis:100%;font-size:.8rem"><input type="checkbox" id="consent-' + p.id + '" style="width:auto"> School permission and consent confirmed for students shown</label><button class="btn btn-gold btn-sm" data-act="publish" data-id="' + p.id + '">Publish</button>';
        if (isAdmin && p.status === "published") out += '<button class="btn btn-outline btn-sm" data-act="unpublish" data-id="' + p.id + '">Unpublish</button>';
        if (canReplace) out += '<input type="file" accept="image/jpeg,image/png,image/webp" data-replace="' + p.id + '" hidden><button class="btn btn-outline btn-sm" data-act="replace" data-id="' + p.id + '">Replace photo</button>';
        if (canEdit && p.status !== "archived" && p.is_published !== true) out += '<button class="btn btn-outline btn-sm" data-act="up" data-id="' + p.id + '" aria-label="Move photo earlier">↑</button><button class="btn btn-outline btn-sm" data-act="down" data-id="' + p.id + '" aria-label="Move photo later">↓</button>';
        if (canEdit && ["draft", "changes_requested", "rejected"].indexOf(p.status) >= 0) out += '<button class="btn btn-outline btn-sm" data-act="archive" data-id="' + p.id + '">Archive</button>';
        if (canRestore && p.status === "archived") out += '<button class="btn btn-outline btn-sm" data-act="restore" data-id="' + p.id + '">Restore</button>';
        if (p.status === "published" && p.is_published === true) out += '<button class="btn btn-outline btn-sm" data-act="copy" data-id="' + p.id + '">Copy image URL</button>';
        if (canDelete) out += '<button class="btn btn-danger btn-sm" data-act="delete" data-id="' + p.id + '">Delete</button>';
        return out + "</div>";
      }
      function viewUrl(p) {
        if (p.status === "published" && p.is_published === true) return api.imageDeliveryUrl(p.id);
        return api.previewImageObjectUrl(p.id);
      }
      function render() {
        var generation = ++renderGeneration;
        if (!photos.length) { revokePreviews(); grid.removeAttribute("aria-busy"); grid.innerHTML = '<div class="empty">No photographs yet. Upload approved school photographs to begin.</div>'; return; }
        Promise.all(photos.map(function (p) { return viewUrl(p).catch(function () { return ""; }); })).then(function (urls) {
          if (generation !== renderGeneration) { urls.forEach(function (u) { if (u && u.indexOf("blob:") === 0) URL.revokeObjectURL(u); }); return; }
          revokePreviews();
          previewUrls = urls.filter(function (u) { return u && u.indexOf("blob:") === 0; });
          grid.removeAttribute("aria-busy");
          grid.innerHTML = photos.map(function (p, i) {
            var canEdit = canEditPhoto(p);
            return '<div class="thumb-card"><img src="' + api.esc(urls[i]) + '" alt="' + api.esc(p.caption || p.title || "School photograph") + '" loading="lazy"><div class="tb">' +
              '<div style="margin:0 0 .5em">' + api.esc(p.title || "Untitled") + ' · <span class="chip">' + api.esc(p.status) + "</span></div>" +
              (canEdit ? '<div class="field"><label for="title-' + p.id + '">Title</label><input id="title-' + p.id + '" maxlength="180" value="' + api.esc(p.title || "") + '"></div>' +
              '<div class="field"><label for="cap-' + p.id + '">Caption</label><input id="cap-' + p.id + '" maxlength="300" value="' + api.esc(p.caption || "") + '"></div>' +
              '<div class="field"><label for="desc-' + p.id + '">Description</label><textarea id="desc-' + p.id + '" rows="2" maxlength="1000">' + api.esc(p.description || "") + "</textarea></div>" +
              '<div class="field"><label for="alb-' + p.id + '">Album</label><select id="alb-' + p.id + '">' + albumOptions(p.album_id) + "</select></div>" : "") + controls(p) + "</div></div>";
          }).join("");
          grid.querySelectorAll("button[data-act]").forEach(function (b) {
            b.addEventListener("click", function () { act(b.dataset.act, b.dataset.id); });
          });
          grid.querySelectorAll("input[data-replace]").forEach(function (f) {
            f.addEventListener("change", function () { if (f.files && f.files[0]) replacePhoto(f.dataset.replace, f.files[0]); f.value = ""; });
          });
        });
      }
      function load() {
        if (api.skeleton) api.skeleton(grid, "thumbs", 6, "Loading photographs…");
        Promise.all([api.listAlbums(), api.listGallery()]).then(function (res) {
          albums = res[0].sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); });
          photos = res[1].sort(function (a, b) {
            var order = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
            if (order !== 0) return order;
            var at = a.created_at && a.created_at.toMillis ? a.created_at.toMillis() : 0;
            var bt = b.created_at && b.created_at.toMillis ? b.created_at.toMillis() : 0;
            return bt - at;
          });
          render();
        }).catch(function (e) {
          var message = e.message || "Photographs could not be loaded. Reload the page and try again.";
          if (api.loadError) api.loadError(grid, message); else api.toast(message, true);
        });
      }
      function saveMeta(id) {
        return api.saveGalleryRecord(null, {
          title: ($("title-" + id).value || "").trim() || "School photograph",
          caption: ($("cap-" + id).value || "").trim(),
          description: ($("desc-" + id).value || "").trim(),
          album_id: $("alb-" + id).value || null
        }, id);
      }
      function act(action, id) {
        var photo = photos.find(function (p) { return p.id === id; });
        if (!photo) return;
        if (action === "save") {
          saveMeta(id).then(function () { api.toast("Photo details saved."); load(); })
            .catch(function (e) { api.toast(e.message || "Photo details could not be saved.", true); });
          return;
        }
        if (action === "copy") {
          api.imageDeliveryUrl(id).then(function (url) {
            if (navigator.clipboard) return navigator.clipboard.writeText(url).then(function () { api.toast("Image URL copied."); });
            prompt("Image URL", url);
          }).catch(function (e) { api.toast(e.message || "The image URL is not available.", true); });
          return;
        }
        if (action === "delete") {
          if (!confirm("Delete this photograph permanently? The Cloudinary image and gallery record are removed together.")) return;
          api.deleteSchoolImage(id, photo.public_id).then(function (result) {
            api.toast(result.auditLogged === false
              ? "Photograph deleted, but its activity record could not be saved."
              : "Photograph deleted.", result.auditLogged === false);
            load();
          }).catch(function (e) { api.toast(e.message || "The photograph could not be deleted.", true); });
          return;
        }
        if (action === "submit") {
          api.submitGalleryRecord(id).then(function () { api.toast("Submitted for approval."); load(); })
            .catch(function (e) { api.toast(e.message || "The photograph could not be submitted.", true); });
          return;
        }
        if (action === "approve") {
          api.reviewGalleryRecord(id, "approve", "").then(function () { api.toast("Photograph approved."); load(); })
            .catch(function (e) { api.toast(e.message || "The photograph could not be approved.", true); });
          return;
        }
        if (action === "unpublish") {
          api.reviewGalleryRecord(id, "unpublish", "").then(function () { api.toast("Photograph unpublished."); load(); })
            .catch(function (e) { api.toast(e.message || "The photograph could not be unpublished.", true); });
          return;
        }
        if (action === "publish") {
          var consent = $("consent-" + id);
          if (!consent || !consent.checked) return api.toast("Confirm school permission and student consent before publishing.", true);
          var saveMetadata = $("title-" + id) ? saveMeta(id) : Promise.resolve();
          saveMetadata.then(function () {
            return api.publishGalleryRecord(id, true);
          }).then(function () { api.toast("Photograph published."); load(); })
            .catch(function (e) { api.toast(e.message || "The photograph could not be published.", true); });
          return;
        }
        if (action === "archive" || action === "restore") {
          if (isAdmin) {
            api.reviewGalleryRecord(id, action === "archive" ? "archive" : "restore", "").then(function () {
              api.toast(action === "archive" ? "Photograph archived." : "Photograph restored."); load();
            }).catch(function (e) { api.toast(e.message || "The photograph could not be updated.", true); });
          } else {
            api.setGalleryStatus(id, action === "archive" ? "archived" : "draft").then(function () {
              api.toast(action === "archive" ? "Photograph archived." : "Photograph restored."); load();
            }).catch(function (e) { api.toast(e.message || "The photograph could not be updated.", true); });
          }
          return;
        }
        if (action === "up" || action === "down") {
          var index = photos.findIndex(function (p) { return p.id === id; });
          var swapIndex = action === "up" ? index - 1 : index + 1;
          if (swapIndex < 0 || swapIndex >= photos.length) return;
          var current = photos[index], other = photos[swapIndex];
          var currentOrder = Number(current.sort_order) || index;
          var otherOrder = Number(other.sort_order) || swapIndex;
          var nextOrder = currentOrder === otherOrder ? (action === "up" ? currentOrder - 1 : currentOrder + 1) : otherOrder;
          var otherNext = currentOrder === otherOrder ? otherOrder : currentOrder;
          Promise.all([api.setGallerySortOrder(current.id, nextOrder), api.setGallerySortOrder(other.id, otherNext)])
            .then(function () { load(); })
            .catch(function (e) { api.toast(e.message || "The photo order could not be saved.", true); });
          return;
        }
        if (action === "replace") {
          var input = grid.querySelector('input[data-replace="' + id + '"]');
          if (input) input.click();
        }
      }
      function replacePhoto(id, file) {
        var photo = photos.find(function (p) { return p.id === id; });
        if (!photo) return;
        if (!validFile(file)) return;
        api.toast("Uploading replacement photograph…");
        api.uploadSchoolImage(file, "gallery", id).then(function (upload) {
          return api.replaceSchoolImage(id, photo.public_id, upload);
        }).then(function (result) {
          var message = result.cleanupRequired
            ? "Photograph replaced. The old asset needs administrator cleanup."
            : "Photograph replaced.";
          if (result.auditLogged === false) message += " The activity record could not be saved.";
          api.toast(message, result.auditLogged === false);
          if (result.cleanupRequired && isAdmin) api.toast("Old asset cleanup is pending — use Retry failed cleanups.", true);
          load();
        }).catch(function (e) { api.toast(e.message || "The replacement failed.", true); load(); });
      }
      function uploadFiles(files) {
        var list = Array.prototype.slice.call(files || []);
        if (!list.length || list.length > 20) return api.toast("Choose between 1 and 20 photographs at a time.", true);
        if (!list.every(validFile)) return;
        var original = dz.innerHTML;
        var auditFailure = false;
        dz.textContent = "Uploading photographs…";
        var work = Promise.resolve();
        list.forEach(function (file) {
          work = work.then(function () {
            var title = String(file.name || "School photograph").replace(/\.[^.]+$/, "").slice(0, 180) || "School photograph";
            return api.uploadSchoolImage(file, "gallery").then(function (upload) {
              return api.saveGalleryRecord(upload, { title: title }, null);
            }).then(function (result) {
              if (result.auditLogged === false) auditFailure = true;
            });
          });
        });
        work.then(function () {
          api.toast(list.length + " photograph(s) saved as private drafts." +
            (auditFailure ? " The activity record could not be saved." : ""), auditFailure);
          load();
        })
          .catch(function (e) { api.toast("Upload failed: " + (e.message || "please try again."), true); load(); })
          .finally(function () { dz.innerHTML = original; });
      }
      if (!isAdmin) {
        var adminOnly = document.createElement("p");
        adminOnly.className = "muted";
        adminOnly.textContent = "Editors can manage content, but only Owners and Administrators can retry failed asset cleanup.";
        dz.parentNode.insertBefore(adminOnly, dz.nextSibling);
      } else {
        var cleanupWrap = document.createElement("div");
        cleanupWrap.className = "panel";
        cleanupWrap.innerHTML = '<p class="muted" style="margin:0 0 .6em">Administrator recovery: retry Cloudinary cleanup for images whose record or old asset failed to delete.</p><button class="btn btn-outline btn-sm" id="cleanupImagesBtn" type="button">Retry failed cleanups</button>';
        grid.parentNode.insertBefore(cleanupWrap, grid);
        $("cleanupImagesBtn").addEventListener("click", function () {
          var btn = this; btn.disabled = true; btn.textContent = "Cleaning up…";
          api.cleanupSchoolImages().then(function (result) {
            var message = "Cleanup finished: " + (result.processed || 0) + " processed, " + (result.remaining || 0) + " remaining.";
            if (result.auditLogged === false) message += " Its activity record could not be saved.";
            api.toast(message, result.auditLogged === false);
            load();
          }).catch(function (e) { api.toast(e.message || "Cleanup could not run.", true); })
            .finally(function () { btn.disabled = false; btn.textContent = "Retry failed cleanups"; });
        });
      }
      dz.addEventListener("click", function () { fileInput.click(); });
      fileInput.addEventListener("change", function () { uploadFiles(fileInput.files); fileInput.value = ""; });
      ["dragover", "dragenter"].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add("drag"); }); });
      ["dragleave", "drop"].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove("drag"); }); });
      dz.addEventListener("drop", function (e) { uploadFiles(e.dataTransfer.files); });
      load();
    }
  };
})();
