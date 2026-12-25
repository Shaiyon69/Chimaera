/**
 * Chromium never frees a DOMParser document that holds a <video>, so store text is parsed with
 * the tag renamed and gets its real name back in the resulting HTML.
 */
export const INERT_VIDEO_TAG = "x-video";

export const hideVideoTags = (html: string) =>
  html.replace(/<(\/?)video\b/gi, `<$1${INERT_VIDEO_TAG}`);

export const restoreVideoTags = (html: string) =>
  html.replace(/<(\/?)x-video\b/gi, "<$1video");
