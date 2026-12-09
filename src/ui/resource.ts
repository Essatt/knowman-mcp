import html from '../../ui/research.html' with { type: 'text' }

export const UI_APP_URI = 'ui://knowman/app.html'
export const UI_APP_MIME = 'text/html;profile=mcp-app'

export function readUiAppResource() {
  return { contents: [{ uri: UI_APP_URI, mimeType: UI_APP_MIME, text: html, _meta: { ui: {
    csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
    prefersBorder: false,
  } } }] }
}
