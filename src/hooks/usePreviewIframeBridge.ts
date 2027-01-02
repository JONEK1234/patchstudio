import { RefObject, useEffect } from 'react';
import { PreviewConsoleEntry } from '../types';
import { VisualImageEditPayload, VisualTextEditPayload } from '../utils/visualEditEngine';

interface UsePreviewIframeBridgeParams {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  editModeRef: RefObject<boolean>;
  visualEditDirtyRef: RefObject<boolean>;
  pendingImagePayloadRef: RefObject<Omit<VisualImageEditPayload, 'dataUrl' | 'fileName' | 'mimeType'> | null>;
  imageInputRef: RefObject<HTMLInputElement | null>;
  sendEditModeToIframe: (active: boolean) => void;
  setEditCount: (fn: (c: number) => number) => void;
  setConsoleOpen: (open: boolean) => void;
  onLog: (entry: PreviewConsoleEntry) => void;
  onVisualTextEdit?: (payload: VisualTextEditPayload) => void;
}

export function usePreviewIframeBridge({
  iframeRef,
  editModeRef,
  visualEditDirtyRef,
  pendingImagePayloadRef,
  imageInputRef,
  sendEditModeToIframe,
  setEditCount,
  setConsoleOpen,
  onLog,
  onVisualTextEdit,
}: UsePreviewIframeBridgeParams): void {
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as {
        source?: string;
        level?: 'log' | 'warn' | 'error';
        message?: string;
        kind?: 'ready' | 'text' | 'input-value' | 'image-click';
        oldText?: string;
        newText?: string;
        isInputField?: boolean;
        inputName?: string;
        inputPlaceholder?: string;
        inputType?: string;
        inputAttrValue?: string;
        tagName?: string;
        id?: string;
        className?: string;
        occurrenceIndex?: number;
        parentTextSnippet?: string;
        requestId?: string;
        isBackground?: boolean;
        src?: string;
        originalSrc?: string;
        bgCssUrl?: string;
        originalBgCssUrl?: string;
        alt?: string;
      };
      if (!data) return;
      const frameWin = iframeRef.current?.contentWindow;
      if (frameWin && event.source && event.source !== frameWin) return;

      if (data.source === 'patchstudio-visual-edit') {
        if (data.kind === 'ready') {
          sendEditModeToIframe(Boolean(editModeRef.current));
          return;
        }
        if (
          (data.kind === 'text' || data.kind === 'input-value') &&
          typeof data.oldText === 'string' &&
          typeof data.newText === 'string'
        ) {
          visualEditDirtyRef.current = true;
          setEditCount((c) => c + 1);
          onVisualTextEdit?.({
            oldText: data.oldText,
            newText: data.newText,
            isInputField: data.kind === 'input-value' || Boolean(data.isInputField),
            inputName: data.inputName,
            inputPlaceholder: data.inputPlaceholder,
            inputType: data.inputType,
            inputAttrValue: data.inputAttrValue,
            tagName: data.tagName,
            id: data.id,
            className: data.className,
            occurrenceIndex: data.occurrenceIndex,
            parentTextSnippet: data.parentTextSnippet,
          });
          return;
        }
        if (data.kind === 'image-click' && data.requestId) {
          pendingImagePayloadRef.current = {
            requestId: data.requestId,
            isBackground: Boolean(data.isBackground),
            src: data.src || '',
            originalSrc: data.originalSrc || '',
            bgCssUrl: data.bgCssUrl || '',
            originalBgCssUrl: data.originalBgCssUrl || '',
            alt: data.alt || '',
            tagName: data.tagName,
          };
          imageInputRef.current?.click();
          return;
        }
        return;
      }

      if (data.source !== 'patchstudio-preview' || !data.message) return;
      onLog({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        level: data.level || 'log',
        message: data.message,
        timestamp: Date.now(),
      });
      if (data.level === 'error') {
        setConsoleOpen(true);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    iframeRef,
    editModeRef,
    visualEditDirtyRef,
    pendingImagePayloadRef,
    imageInputRef,
    onLog,
    onVisualTextEdit,
    sendEditModeToIframe,
    setConsoleOpen,
    setEditCount,
  ]);
}
