export const VISUAL_EDITOR_SCRIPT_PART_B = `
  function commitActiveText(cancel){
    if (!activeTextEl) return;
    var el = activeTextEl;
    var oldText = activeTextOld;
    var meta = activeTextMeta;
    activeTextEl = null;
    activeTextOld = '';
    activeTextMeta = null;

    el.removeAttribute('data-ps-editing');
    el.removeAttribute('contenteditable');
    if (meta && meta.hadTabIndex === false) {
      el.removeAttribute('tabindex');
    }

    var newText = el.innerText !== undefined ? el.innerText : (el.textContent || '');
    if (cancel) {
      el.textContent = oldText;
      return;
    }

    if (normalizeWs(newText) !== normalizeWs(oldText)) {
      try {
        parent.postMessage({
          source: 'patchstudio-visual-edit',
          kind: 'text',
          oldText: oldText,
          newText: newText,
          tagName: meta ? meta.tagName : el.tagName.toLowerCase(),
          id: meta ? meta.id : '',
          className: meta ? meta.className : '',
          occurrenceIndex: meta ? meta.occurrenceIndex : 0,
          parentTextSnippet: meta ? meta.parentTextSnippet : ''
        }, '*');
      } catch (e) {}
    }
  }

  function startTextEdit(el){
    if (activeTextEl === el) return;
    if (activeInputEl) commitActiveInput(false);
    if (activeTextEl) commitActiveText(false);

    var oldText = el.innerText !== undefined ? el.innerText : (el.textContent || '');
    var parentEl = el.parentElement;
    activeTextEl = el;
    activeTextOld = oldText;
    activeTextMeta = {
      tagName: el.tagName.toLowerCase(),
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className : '',
      occurrenceIndex: computeOccurrenceIndex(el, oldText),
      parentTextSnippet: parentEl ? normalizeWs(parentEl.textContent).slice(0, 140) : '',
      hadTabIndex: el.hasAttribute('tabindex')
    };

    try {
      el.setAttribute('contenteditable', 'plaintext-only');
    } catch (e) {
      el.setAttribute('contenteditable', 'true');
    }
    el.setAttribute('data-ps-editing', '1');
    el.focus();

    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      var sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (e) {}
  }

  document.addEventListener('mousemove', function(e){
    if (!editMode) return;
    if ((activeTextEl && activeTextEl.contains(e.target)) || (activeInputEl && activeInputEl === e.target)) {
      clearHover();
      return;
    }
    var resolved = resolveTarget(e.target);
    if (!resolved) {
      clearHover();
      return;
    }
    var hoverKind = resolved.kind === 'input' ? 'text' : resolved.kind;
    if (hoveredEl !== resolved.el) {
      clearHover();
      hoveredEl = resolved.el;
      hoveredEl.setAttribute('data-ps-hover', hoverKind);
    }
  }, true);

  document.addEventListener('mouseleave', function(){
    clearHover();
  }, true);

  document.addEventListener('focusin', function(e){
    if (!editMode) return;
    if (isEditableInputEl(e.target)) {
      clearHover();
      startInputEdit(e.target);
    }
  }, true);

  document.addEventListener('click', function(e){
    if (!editMode) return;
    if (activeTextEl && activeTextEl.contains(e.target)) {
      e.stopPropagation();
      return;
    }
    var resolved = resolveTarget(e.target);
    if (!resolved) return;

    if (resolved.kind === 'input') {
      clearHover();
      startInputEdit(resolved.el);
      // Allow native focus & cursor editing inside inputs/textareas
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    if (resolved.kind === 'image') {
      if (activeInputEl) commitActiveInput(false);
      if (activeTextEl) commitActiveText(false);
      var el = resolved.el;
      var requestId = 'imgreq_' + Date.now() + '_' + (++reqCounter);
      pendingImages.set(requestId, { el: el, isBackground: resolved.isBackground });
      var src = resolved.isBackground ? '' : (el.getAttribute('src') || el.currentSrc || '');
      var origSrc = resolved.isBackground ? '' : (el.getAttribute('data-ps-orig-src') || '');
      var origBg = resolved.isBackground ? (el.getAttribute('data-ps-orig-bg') || '') : '';

      try {
        parent.postMessage({
          source: 'patchstudio-visual-edit',
          kind: 'image-click',
          requestId: requestId,
          isBackground: resolved.isBackground,
          src: src,
          originalSrc: origSrc,
          bgCssUrl: resolved.bgUrl,
          originalBgCssUrl: origBg,
          alt: el.getAttribute('alt') || '',
          tagName: el.tagName.toLowerCase()
        }, '*');
      } catch (err) {}
    } else if (resolved.kind === 'text') {
      clearHover();
      startTextEdit(resolved.el);
    }
  }, true);

  document.addEventListener('keydown', function(e){
    if (activeInputEl) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        var escInput = activeInputEl;
        commitActiveInput(true);
        try { escInput && escInput.blur(); } catch (err) {}
      } else if (e.key === 'Enter' && activeInputEl.tagName === 'INPUT') {
        e.preventDefault();
        e.stopPropagation();
        var curInput = activeInputEl;
        commitActiveInput(false);
        try { curInput.blur(); } catch (err) {}
      }
      return;
    }
    if (!activeTextEl) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      commitActiveText(true);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      if (!MULTILINE_TAGS[activeTextEl.tagName]) {
        e.preventDefault();
        e.stopPropagation();
        commitActiveText(false);
      }
    }
  }, true);

  document.addEventListener('blur', function(e){
    if (activeInputEl && e.target === activeInputEl) {
      commitActiveInput(false);
    } else if (activeTextEl && e.target === activeTextEl) {
      commitActiveText(false);
    }
  }, true);

  document.addEventListener('submit', function(e){
    if (!editMode) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function broadcastToChildFrames(msg){
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      try {
        if (frames[i].contentWindow) {
          frames[i].contentWindow.postMessage(msg, '*');
        }
      } catch (e) {}
    }
  }

  window.addEventListener('message', function(event){
    var data = event.data;
    if (!data) return;

    if (data.source === 'patchstudio-visual-edit' && event.source !== window && event.source !== window.parent) {
      if (data.kind === 'ready') {
        try {
          event.source.postMessage({ source: 'patchstudio-host', type: 'set-edit-mode', enabled: editMode }, '*');
        } catch (e) {}
        return;
      }
      try {
        parent.postMessage(data, '*');
      } catch (e) {}
      return;
    }

    if (data.source !== 'patchstudio-host') return;
    if (data.type === 'set-edit-mode') {
      editMode = Boolean(data.enabled);
      mountStyle();
      document.documentElement.setAttribute('data-ps-edit-mode', editMode ? 'on' : 'off');
      if (!editMode) {
        clearHover();
        if (activeInputEl) commitActiveInput(false);
        if (activeTextEl) commitActiveText(false);
      }
      broadcastToChildFrames(data);
    } else if (data.type === 'apply-image') {
      var entry = pendingImages.get(data.requestId);
      if (entry && entry.el) {
        if (entry.isBackground) {
          entry.el.style.backgroundImage = 'url("' + data.dataUrl + '")';
        } else {
          entry.el.removeAttribute('srcset');
          entry.el.setAttribute('src', data.dataUrl);
        }
        pendingImages.delete(data.requestId);
      } else {
        broadcastToChildFrames(data);
      }
    }
  });

  try {
    parent.postMessage({ source: 'patchstudio-visual-edit', kind: 'ready' }, '*');
  } catch (e) {}
})();
</script>`;
