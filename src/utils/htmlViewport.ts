export type HtmlViewportMode = 'mobile' | 'desktop';

export const DESKTOP_VIRTUAL_WIDTH = 1280;

const MOBILE_VIEWPORT_META =
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';

const DESKTOP_VIEWPORT_META = `<meta name="viewport" content="width=${DESKTOP_VIRTUAL_WIDTH}, initial-scale=1">`;

const MOBILE_GUARD_STYLE = `<style data-ps-viewport-mode="mobile">
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; overflow-x: hidden; }
body { margin: 0; max-width: 100vw; overflow-x: clip; }
img, video, canvas, iframe { max-width: 100%; }
</style>`;

/**
 * Ensures any HTML document renders crisply like a real mobile browser in `mobile` mode
 * (no weird zoomed-out or overflowing pages on iPhone/Android), or displays the true
 * full-width desktop layout in `desktop` mode.
 */
export function prepareHtmlForViewportMode(
  rawHtml: string,
  mode: HtmlViewportMode
): string {
  if (!rawHtml || !rawHtml.trim()) return rawHtml;

  let html = rawHtml;
  const targetMeta = mode === 'mobile' ? MOBILE_VIEWPORT_META : DESKTOP_VIEWPORT_META;

  // Replace existing viewport meta if present; otherwise inject inside <head>
  const viewportMetaRe = /<meta\b[^>]*\bname\s*=\s*["']viewport["'][^>]*>/i;
  if (viewportMetaRe.test(html)) {
    html = html.replace(viewportMetaRe, targetMeta);
  } else if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${targetMeta}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${targetMeta}</head>`);
  } else {
    html = `<!doctype html><html lang="it"><head><meta charset="UTF-8">${targetMeta}</head><body>${html}</body></html>`;
  }

  // Strip any previously injected guard style
  html = html.replace(/<style\b[^>]*data-ps-viewport-mode=["'][^"']*["'][^>]*>[\s\S]*?<\/style>\s*/gi, '');

  if (mode === 'mobile') {
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `${MOBILE_GUARD_STYLE}\n</head>`);
    } else if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${MOBILE_GUARD_STYLE}`);
    }
  }

  return html;
}
