import { VISUAL_EDITOR_SCRIPT_PART_B } from './visualEditScriptPartB';

export const VISUAL_EDITOR_SCRIPT_PART_A = `<script data-ps-visual-editor="1">
(function(){
  if (window.__PS_VISUAL_EDITOR_INSTALLED__) return;
  window.__PS_VISUAL_EDITOR_INSTALLED__ = true;

  var editMode = false;
  var activeTextEl = null;
  var activeTextOld = '';
  var activeTextMeta = null;
  var activeInputEl = null;
  var activeInputOld = '';
  var activeInputMeta = null;
  var hoveredEl = null;
  var pendingImages = new Map();
  var reqCounter = 0;

  var NON_TEXT_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, META: 1, LINK: 1, HEAD: 1,
    HTML: 1, BODY: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, CANVAS: 1,
    VIDEO: 1, AUDIO: 1, IFRAME: 1, SVG: 1, PATH: 1, CIRCLE: 1, RECT: 1,
    LINE: 1, POLYGON: 1, POLYLINE: 1, ELLIPSE: 1, G: 1, DEFS: 1, USE: 1,
    HR: 1, BR: 1, IMG: 1
  };

  var NON_EDITABLE_INPUT_TYPES = {
    button: 1, submit: 1, reset: 1, checkbox: 1, radio: 1, file: 1,
    hidden: 1, image: 1, range: 1, color: 1
  };

  var MULTILINE_TAGS = {
    P: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, FIGCAPTION: 1, DD: 1, TD: 1, TH: 1, DIV: 1
  };

  function isEditableInputEl(el){
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      var t = String(el.getAttribute('type') || 'text').toLowerCase();
      return !NON_EDITABLE_INPUT_TYPES[t];
    }
    return false;
  }

  var styleEl = document.createElement('style');
  styleEl.setAttribute('data-ps-visual-editor-style', '1');
  styleEl.textContent = [
    '[data-ps-edit-mode="on"],',
    '[data-ps-edit-mode="on"] * {',
    '  user-select: text !important;',
    '  -webkit-user-select: text !important;',
    '}',
    '[data-ps-edit-mode="on"] [data-ps-hover="text"] {',
    '  outline: 2px dashed #3b82f6 !important;',
    '  outline-offset: 2px !important;',
    '  cursor: text !important;',
    '  border-radius: 3px;',
    '}',
    '[data-ps-edit-mode="on"] [data-ps-hover="image"] {',
    '  outline: 2.5px solid #10b981 !important;',
    '  outline-offset: 2px !important;',
    '  cursor: pointer !important;',
    '  filter: brightness(0.95) !important;',
    '}',
    '[data-ps-edit-mode="on"] [data-ps-editing="1"] {',
    '  outline: 2px solid #2563eb !important;',
    '  outline-offset: 2px !important;',
    '  background-color: rgba(59, 130, 246, 0.08) !important;',
    '  min-width: 12px;',
    '}',
    '[data-ps-edit-mode="on"] a,',
    '[data-ps-edit-mode="on"] button {',
    '  cursor: text !important;',
    '}'
  ].join('\\n');

  function mountStyle(){
    if (!styleEl.parentNode) {
      (document.head || document.documentElement).appendChild(styleEl);
    }
  }
  mountStyle();

  function normalizeWs(s){
    return String(s || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim();
  }

  function extractCssUrl(bgVal){
    if (!bgVal || bgVal === 'none') return '';
    var m = bgVal.match(/url\\(\\s*['"]?([^'")]+)['"]?\\s*\\)/i);
    return m ? m[1] : '';
  }

  function findBackgroundImageEl(target){
    var el = target && target.nodeType === 1 ? target : (target && target.parentElement);
    var depth = 0;
    while (el && el !== document.body && el !== document.documentElement && depth < 3) {
      if (el.tagName !== 'HTML' && el.tagName !== 'BODY') {
        try {
          var cs = window.getComputedStyle(el);
          var url = extractCssUrl(cs.backgroundImage);
          if (url && !/^data:image\\/svg\\+xml.*gradient/i.test(url)) {
            return { el: el, bgUrl: url };
          }
        } catch (e) {}
      }
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  function isEditableTextEl(el){
    if (!el || el.nodeType !== 1) return false;
    if (NON_TEXT_TAGS[el.tagName]) return false;
    var directText = '';
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3) directText += n.textContent || '';
    }
    if (normalizeWs(directText).length > 0) {
      var hasBlockChild = el.querySelector && el.querySelector('div,section,article,main,header,footer,ul,ol,table,form');
      if (!hasBlockChild || el.childElementCount <= 2) {
        return true;
      }
    }
    if (el.childElementCount === 0 && normalizeWs(el.textContent).length > 0) {
      return true;
    }
    return false;
  }

  function resolveTarget(rawTarget){
    var el = rawTarget && rawTarget.nodeType === 1 ? rawTarget : (rawTarget && rawTarget.parentElement);
    if (!el || el === document.documentElement || el === document.body) return null;

    if (isEditableInputEl(el)) {
      return { kind: 'input', el: el, isBackground: false, bgUrl: '' };
    }
    if (el.tagName === 'IMG') {
      return { kind: 'image', el: el, isBackground: false, bgUrl: '' };
    }
    if (el.tagName === 'PICTURE') {
      var innerImg = el.querySelector('img');
      if (innerImg) return { kind: 'image', el: innerImg, isBackground: false, bgUrl: '' };
    }

    var cur = el;
    var depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 4) {
      if (isEditableInputEl(cur)) {
        return { kind: 'input', el: cur, isBackground: false, bgUrl: '' };
      }
      if (cur.tagName === 'IMG') {
        return { kind: 'image', el: cur, isBackground: false, bgUrl: '' };
      }
      if (isEditableTextEl(cur)) {
        return { kind: 'text', el: cur, isBackground: false, bgUrl: '' };
      }
      cur = cur.parentElement;
      depth++;
    }

    var bgHit = findBackgroundImageEl(el);
    if (bgHit) {
      return { kind: 'image', el: bgHit.el, isBackground: true, bgUrl: bgHit.bgUrl };
    }
    return null;
  }

  function clearHover(){
    if (hoveredEl) {
      hoveredEl.removeAttribute('data-ps-hover');
      hoveredEl = null;
    }
  }

  function computeOccurrenceIndex(el, text){
    var norm = normalizeWs(text);
    var all = document.querySelectorAll(el.tagName);
    var idx = 0;
    for (var i = 0; i < all.length; i++) {
      var cand = all[i];
      if (cand === el) return idx;
      if (normalizeWs(cand.textContent) === norm) idx++;
    }
    return 0;
  }

  function computeInputOccurrenceIndex(el){
    var all = document.querySelectorAll(el.tagName);
    var idx = 0;
    for (var i = 0; i < all.length; i++) {
      var cand = all[i];
      if (cand === el) return idx;
      if (isEditableInputEl(cand) && (cand.getAttribute('name') || '') === (el.getAttribute('name') || '') && (cand.id || '') === (el.id || '')) {
        idx++;
      }
    }
    return 0;
  }

  function commitActiveInput(cancel){
    if (!activeInputEl) return;
    var el = activeInputEl;
    var oldVal = activeInputOld;
    var meta = activeInputMeta;
    activeInputEl = null;
    activeInputOld = '';
    activeInputMeta = null;

    el.removeAttribute('data-ps-editing');
    var newVal = el.value !== undefined ? String(el.value) : '';
    if (cancel) {
      el.value = oldVal;
      return;
    }
    if (newVal !== oldVal) {
      try {
        el.defaultValue = newVal;
        if (el.tagName === 'INPUT') {
          el.setAttribute('value', newVal);
        } else if (el.tagName === 'TEXTAREA') {
          el.textContent = newVal;
        }
      } catch (e) {}
      try {
        parent.postMessage({
          source: 'patchstudio-visual-edit',
          kind: 'input-value',
          isInputField: true,
          oldText: oldVal,
          newText: newVal,
          inputAttrValue: meta ? meta.attrValue : '',
          tagName: meta ? meta.tagName : el.tagName.toLowerCase(),
          id: meta ? meta.id : '',
          inputName: meta ? meta.name : '',
          inputPlaceholder: meta ? meta.placeholder : '',
          inputType: meta ? meta.inputType : '',
          className: meta ? meta.className : '',
          occurrenceIndex: meta ? meta.occurrenceIndex : 0
        }, '*');
      } catch (e) {}
    }
  }

  function startInputEdit(el){
    if (activeInputEl === el) return;
    if (activeTextEl) commitActiveText(false);
    if (activeInputEl) commitActiveInput(false);

    activeInputEl = el;
    activeInputOld = el.value !== undefined ? String(el.value) : '';
    activeInputMeta = {
      tagName: el.tagName.toLowerCase(),
      id: el.id || '',
      name: el.getAttribute('name') || '',
      placeholder: el.getAttribute('placeholder') || '',
      inputType: el.getAttribute('type') || 'text',
      attrValue: el.getAttribute('value') || '',
      className: typeof el.className === 'string' ? el.className : '',
      occurrenceIndex: computeInputOccurrenceIndex(el)
    };
    el.setAttribute('data-ps-editing', '1');
  }
`;

export function buildVisualEditorScript(): string {
  return VISUAL_EDITOR_SCRIPT_PART_A + VISUAL_EDITOR_SCRIPT_PART_B;
}
