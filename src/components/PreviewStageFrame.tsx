import { RefObject, memo, useEffect, useRef, useState } from 'react';
import { PreviewViewport } from '../types';
import { DESKTOP_VIRTUAL_WIDTH } from '../utils/htmlViewport';

interface PreviewStageFrameProps {
  viewport: PreviewViewport;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  iframeKey: string;
  title: string;
  srcDoc: string;
  onLoad: () => void;
  children?: React.ReactNode;
}

const TARGET_WIDTH: Record<PreviewViewport, number> = {
  desktop: DESKTOP_VIRTUAL_WIDTH,
  tablet: 768,
  mobile: 390,
};

/**
 * Renders the preview iframe at realistic browser dimensions:
 * - On phones/tablets, `Desktop` scales a crisp 1280px canvas smoothly to fit.
 * - On phones, `Mobile` renders edge-to-edge without wasted frame padding.
 * - On desktop screens, `Mobile` / `Tablet` show clean centered device frames.
 */
export const PreviewStageFrame = memo(function PreviewStageFrame({
  viewport,
  iframeRef,
  iframeKey,
  title,
  srcDoc,
  onLoad,
  children,
}: PreviewStageFrameProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setStageSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isCompactHost = stageSize.width > 0 && stageSize.width < 640;
  const targetWidth = TARGET_WIDTH[viewport];
  const shouldScale =
    viewport !== 'mobile' && stageSize.width > 0 && stageSize.width < targetWidth;
  const scale = shouldScale ? stageSize.width / targetWidth : 1;
  const scaledHeight =
    shouldScale && stageSize.height > 0 ? Math.ceil(stageSize.height / scale) : undefined;

  const isEdgeMobile = viewport === 'mobile' && isCompactHost;
  const containerWidth = isEdgeMobile
    ? '100%'
    : viewport === 'desktop'
      ? '100%'
      : `${targetWidth}px`;

  return (
    <div
      ref={stageRef}
      className={`flex-1 min-h-0 flex items-stretch justify-center overflow-hidden ${
        isEdgeMobile ? 'p-0' : 'p-2 sm:p-3'
      }`}
    >
      <div
        style={{ width: containerWidth, maxWidth: '100%' }}
        className={`relative h-full min-h-0 bg-white dark:bg-[#0D1118] overflow-hidden ${
          isEdgeMobile
            ? 'rounded-none border-0'
            : viewport !== 'desktop'
              ? 'rounded-xl border border-slate-300/90 dark:border-[#2A3140] shadow-xl'
              : 'rounded-lg border border-slate-200/90 dark:border-[#1E232E]'
        }`}
      >
        {children}
        {shouldScale ? (
          <iframe
            ref={iframeRef}
            key={iframeKey}
            title={title}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
            onLoad={onLoad}
            style={{
              width: `${targetWidth}px`,
              height: scaledHeight ? `${scaledHeight}px` : '100%',
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
            className="block border-0 bg-white"
          />
        ) : (
          <iframe
            ref={iframeRef}
            key={iframeKey}
            title={title}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
            onLoad={onLoad}
            className="block w-full h-full border-0 bg-white"
          />
        )}
      </div>
    </div>
  );
});
