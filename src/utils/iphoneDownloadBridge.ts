import { safeJsonForInlineScript } from './iphoneDownload';

/**
 * Generates an ES5-safe runtime script injected into HTML previews, fullscreen viewer,
 * and exported single-file HTML pages so downloads (images, canvas, blobs, <a download>)
 * work reliably on iPhone Safari, and sandboxed localStorage persists across reloads.
 */
export function buildIphoneDownloadBridgeScript(options: {
  hosted: boolean;
  persistedStorage?: Record<string, string>;
}): string {
  const { hosted, persistedStorage } = options;
  const seedJson = hosted ? safeJsonForInlineScript(persistedStorage || {}) : 'null';

  return `<script data-ps-iphone-bridge="1">
(function(){
  if (window.__psIphoneBridgeLoaded) return;
  window.__psIphoneBridgeLoaded = true;

  var HOSTED = ${hosted ? 'true' : 'false'};
  var MAX_DL_BYTES = 25 * 1024 * 1024;
  var IS_IOS = /iPad|iPhone|iPod/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  var SEED_LS = ${seedJson};

  // Optional persistent localStorage bridge when sandboxed srcdoc forbids native localStorage
  if (HOSTED && SEED_LS) {
    function createSyncedStorage(initialData) {
      var data = Object.create(null);
      try {
        var keys = Object.keys(initialData || {});
        for (var i = 0; i < keys.length; i++) {
          data[keys[i]] = String(initialData[keys[i]]);
        }
      } catch (e) {}
      function sync(op, key, value) {
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ source: 'patchstudio-app-storage', op: op, key: key, value: value }, '*');
          }
        } catch (e) {}
      }
      return {
        getItem: function(k){ k = String(k); return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function(k, v){ k = String(k); v = String(v); data[k] = v; sync('set', k, v); },
        removeItem: function(k){ k = String(k); delete data[k]; sync('remove', k); },
        clear: function(){ data = Object.create(null); sync('clear'); },
        key: function(i){ return Object.keys(data)[i] || null; },
        get length(){ return Object.keys(data).length; }
      };
    }
    try { window.localStorage.getItem('__ps_probe'); }
    catch (e) {
      try { Object.defineProperty(window, 'localStorage', { value: createSyncedStorage(SEED_LS), configurable: true }); } catch (_) {}
    }
    try { window.sessionStorage.getItem('__ps_probe'); }
    catch (e) {
      var sdata = Object.create(null);
      try {
        Object.defineProperty(window, 'sessionStorage', {
          value: {
            getItem: function(k){ k = String(k); return Object.prototype.hasOwnProperty.call(sdata, k) ? sdata[k] : null; },
            setItem: function(k, v){ sdata[String(k)] = String(v); },
            removeItem: function(k){ delete sdata[String(k)]; },
            clear: function(){ sdata = Object.create(null); },
            key: function(i){ return Object.keys(sdata)[i] || null; },
            get length(){ return Object.keys(sdata).length; }
          },
          configurable: true
        });
      } catch (_) {}
    }
  }

  // Keep a bounded registry of blob URLs -> Blob so synchronous URL.revokeObjectURL right after a.click() never breaks downloads
  var blobMap = Object.create(null);
  var blobOrder = [];
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    var origCreate = URL.createObjectURL.bind(URL);
    var origRevoke = typeof URL.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : null;
    URL.createObjectURL = function(obj) {
      var url = origCreate(obj);
      try {
        if (obj && typeof obj.size === 'number' && typeof obj.slice === 'function' && obj.size <= MAX_DL_BYTES) {
          blobMap[url] = obj;
          blobOrder.push(url);
          if (blobOrder.length > 40) {
            var old = blobOrder.shift();
            if (old) delete blobMap[old];
          }
        }
      } catch (e) {}
      return url;
    };
    if (origRevoke) {
      URL.revokeObjectURL = function(url) {
        setTimeout(function() {
          try { delete blobMap[url]; } catch (e) {}
          try { origRevoke(url); } catch (e) {}
        }, 20000);
      };
    }
  }

  function guessExt(mime) {
    var m = String(mime || '').split(';')[0].trim().toLowerCase();
    var map = {
      'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
      'image/svg+xml': 'svg', 'text/html': 'html', 'text/css': 'css', 'application/json': 'json',
      'text/plain': 'txt', 'text/csv': 'csv', 'application/pdf': 'pdf', 'application/zip': 'zip',
      'video/mp4': 'mp4', 'audio/mpeg': 'mp3'
    };
    return map[m] || '';
  }

  function inferName(rawName, mime) {
    var n = String(rawName || '').trim().replace(/[\\\\/:*?"<>|]+/g, '_');
    var ext = guessExt(mime);
    if (!n) return ext ? ('download.' + ext) : 'download.bin';
    if (!/\\.[a-z0-9]{2,5}$/i.test(n) && ext) return n + '.' + ext;
    return n;
  }

  function blobToDataUrl(blob, cb) {
    try {
      var fr = new FileReader();
      fr.onload = function(){ cb(typeof fr.result === 'string' ? fr.result : ''); };
      fr.onerror = function(){ cb(''); };
      fr.readAsDataURL(blob);
    } catch (e) {
      cb('');
    }
  }

  function showStandaloneIosSheet(dataUrl, blob, filename, mime) {
    var old = document.getElementById('__ps_ios_dl_sheet');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var wrap = document.createElement('div');
    wrap.id = '__ps_ios_dl_sheet';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.68);display:flex;align-items:flex-end;justify-content:center;padding:12px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;';
    var card = document.createElement('div');
    card.style.cssText = 'width:100%;max-width:420px;background:#13161C;color:#F8FAFC;border:1px solid #2A3140;border-radius:18px;padding:16px;box-sizing:border-box;box-shadow:0 20px 50px rgba(0,0,0,0.5);';
    var title = document.createElement('div');
    title.textContent = 'Salva file';
    title.style.cssText = 'font-size:15px;font-weight:600;margin-bottom:4px;';
    var sub = document.createElement('div');
    sub.textContent = filename;
    sub.style.cssText = 'font-size:12px;color:#94A3B8;word-break:break-all;margin-bottom:12px;';
    card.appendChild(title);
    card.appendChild(sub);

    if (String(mime || '').indexOf('image/') === 0 && dataUrl) {
      var img = document.createElement('img');
      img.src = dataUrl;
      img.alt = filename;
      img.style.cssText = 'display:block;max-width:100%;max-height:220px;object-fit:contain;margin:0 auto 10px;border-radius:10px;background:#0C0E12;border:1px solid #242A36;';
      var hint = document.createElement('div');
      hint.textContent = 'Puoi anche tenere premuta la foto e toccare "Aggiungi a Foto".';
      hint.style.cssText = 'font-size:11px;color:#94A3B8;text-align:center;margin-bottom:12px;';
      card.appendChild(img);
      card.appendChild(hint);
    }

    var btns = document.createElement('div');
    btns.style.cssText = 'display:flex;flex-direction:column;gap:8px;';

    if (navigator.share && blob) {
      var shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.textContent = 'Salva in Foto / File';
      shareBtn.style.cssText = 'width:100%;padding:12px;border:0;border-radius:12px;background:#10B981;color:#fff;font-size:14px;font-weight:600;';
      shareBtn.onclick = function() {
        try {
          var f = new File([blob], filename, { type: String(mime || blob.type || 'application/octet-stream').split(';')[0] });
          navigator.share({ files: [f], title: filename }).catch(function(){});
        } catch (e) {}
      };
      btns.appendChild(shareBtn);
    }

    var dlLink = document.createElement('a');
    dlLink.textContent = 'Scarica dal browser';
    dlLink.download = filename;
    dlLink.setAttribute('data-ps-native-dl', '1');
    dlLink.href = dataUrl || (blob ? URL.createObjectURL(blob) : '#');
    dlLink.style.cssText = 'display:block;text-align:center;width:100%;padding:12px;border-radius:12px;background:#2563EB;color:#fff;font-size:14px;font-weight:600;text-decoration:none;box-sizing:border-box;';
    btns.appendChild(dlLink);

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Chiudi';
    closeBtn.style.cssText = 'width:100%;padding:10px;border:1px solid #2A3140;border-radius:12px;background:transparent;color:#CBD5E1;font-size:13px;font-weight:500;';
    closeBtn.onclick = function(){ if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    btns.appendChild(closeBtn);

    card.appendChild(btns);
    wrap.appendChild(card);
    wrap.onclick = function(ev){ if (ev.target === wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    (document.body || document.documentElement).appendChild(wrap);
  }

  function deliverDownload(href, rawDownloadName) {
    var safeHref = String(href || '').trim();
    if (!safeHref || safeHref === '#' || safeHref.indexOf('javascript:') === 0) return false;

    var sendToHost = function(dataUrl, mime, sizeBytes, fallbackUrl) {
      var fname = inferName(rawDownloadName, mime);
      if (HOSTED && window.parent && window.parent !== window) {
        try {
          window.parent.postMessage({
            source: 'patchstudio-download',
            filename: fname,
            mimeType: mime || 'application/octet-stream',
            dataUrl: dataUrl || '',
            fallbackUrl: fallbackUrl || '',
            sizeBytes: sizeBytes || 0
          }, '*');
          return true;
        } catch (e) {}
      }
      if (IS_IOS) {
        var b = null;
        if (safeHref.indexOf('blob:') === 0 && blobMap[safeHref]) {
          b = blobMap[safeHref];
        } else if (dataUrl && dataUrl.indexOf('data:') === 0) {
          try {
            var ci = dataUrl.indexOf(',');
            var hd = dataUrl.slice(0, ci);
            var bd = dataUrl.slice(ci + 1);
            var mt = (/^data:([^;,]+)/i.exec(hd) || [])[1] || mime || 'application/octet-stream';
            if (/;base64/i.test(hd)) {
              var bin = atob(bd);
              var arr = new Uint8Array(bin.length);
              for (var k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
              b = new Blob([arr], { type: mt });
            } else {
              b = new Blob([decodeURIComponent(bd)], { type: mt });
            }
          } catch (e) {}
        }
        showStandaloneIosSheet(dataUrl, b, fname, mime);
        return true;
      }
      return false;
    };

    if (safeHref.indexOf('data:') === 0) {
      var mimeMatch = /^data:([^;,]+)/i.exec(safeHref);
      var dMime = mimeMatch && mimeMatch[1] ? mimeMatch[1] : 'application/octet-stream';
      return sendToHost(safeHref, dMime, Math.round(safeHref.length * 0.75), '');
    }

    if (safeHref.indexOf('blob:') === 0) {
      var knownBlob = blobMap[safeHref];
      if (knownBlob) {
        var bMime = knownBlob.type || 'application/octet-stream';
        blobToDataUrl(knownBlob, function(du) {
          sendToHost(du, bMime, knownBlob.size || 0, '');
        });
        return true;
      }
      if (typeof fetch === 'function') {
        fetch(safeHref).then(function(r){ return r.blob(); }).then(function(b){
          if (b.size > MAX_DL_BYTES) return;
          blobToDataUrl(b, function(du){
            sendToHost(du, b.type || 'application/octet-stream', b.size || 0, '');
          });
        }).catch(function(){});
        return true;
      }
      return false;
    }

    // Remote/relative URL with explicit download attribute
    if (HOSTED && window.parent && window.parent !== window) {
      if (typeof fetch === 'function') {
        fetch(safeHref).then(function(r){
          if (!r.ok) throw new Error('status');
          return r.blob();
        }).then(function(b){
          if (b.size > MAX_DL_BYTES) {
            sendToHost('', b.type || '', b.size, safeHref);
            return;
          }
          blobToDataUrl(b, function(du){
            sendToHost(du, b.type || 'application/octet-stream', b.size || 0, safeHref);
          });
        }).catch(function(){
          sendToHost('', '', 0, safeHref);
        });
        return true;
      }
      return sendToHost('', '', 0, safeHref);
    }
    return false;
  }

  // Intercept detached programmatic <a download> .click() calls (used by most "Scarica foto" buttons)
  var origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function() {
    try {
      if (!this.getAttribute('data-ps-native-dl') && this.hasAttribute('download')) {
        var href = this.getAttribute('href') || this.href || '';
        var dlName = this.getAttribute('download') || '';
        if ((HOSTED || IS_IOS) && (href.indexOf('data:') === 0 || href.indexOf('blob:') === 0 || HOSTED)) {
          if (deliverDownload(href, dlName)) return;
        }
      }
    } catch (e) {}
    return origAnchorClick.apply(this, arguments);
  };

  // Intercept real DOM clicks on <a download>
  document.addEventListener('click', function(ev) {
    var node = ev.target;
    while (node && node.tagName !== 'A') node = node.parentNode;
    if (!node || node.getAttribute('data-ps-native-dl')) return;
    if (!node.hasAttribute('download')) return;
    var href = node.getAttribute('href') || node.href || '';
    if (!href || href === '#' || href.indexOf('javascript:') === 0) return;
    if (HOSTED || IS_IOS) {
      if (deliverDownload(href, node.getAttribute('download') || '')) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }
  }, true);

  // Intercept window.open(data: or blob:) image/file saves
  var origOpen = window.open;
  if (typeof origOpen === 'function') {
    window.open = function(url) {
      try {
        var s = String(url || '');
        if ((HOSTED || IS_IOS) && (s.indexOf('data:image/') === 0 || s.indexOf('data:application/') === 0 || s.indexOf('blob:') === 0)) {
          if (deliverDownload(s, '')) return null;
        }
      } catch (e) {}
      return origOpen.apply(window, arguments);
    };
  }
})();
</script>`;
}
