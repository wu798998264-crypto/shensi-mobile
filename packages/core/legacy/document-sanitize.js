const ALLOWED_TAGS = new Set([
  "A", "AUDIO", "B", "BLOCKQUOTE", "BR", "CODE", "COL", "COLGROUP", "DD", "DEL", "DIV", "DL", "DT",
  "EM", "FIGCAPTION", "FIGURE", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "I", "IMG", "LI", "OL", "P", "PRE", "S",
  "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD",
  "TR", "U", "UL", "VIDEO",
]);

const GLOBAL_ATTRIBUTES = new Set(["data-align"]);
const TAG_ATTRIBUTES = {
  A: new Set(["href", "title"]),
  AUDIO: new Set(["aria-label", "controls", "data-attachment-path", "preload"]),
  COL: new Set(["data-column-width"]),
  CODE: new Set(["data-language"]),
  DIV: new Set(["class", "data-markdown-table"]),
  FIGURE: new Set(["class", "contenteditable", "data-artifact-id", "data-artifact-status", "data-generation-job-id"]),
  IMG: new Set(["alt", "data-attachment-path", "loading", "src", "title", "style"]),
  TABLE: new Set(["data-resizable-table"]),
  SPAN: new Set(["style", "data-markdown-source", "data-mobile-media", "data-media-source", "contenteditable"]),
  LI: new Set(["data-task"]),
  OL: new Set(["start"]),
  TD: new Set(["colspan", "rowspan", "data-align"]),
  TH: new Set(["colspan", "rowspan", "data-align"]),
  TR: new Set(["data-row-height"]),
  VIDEO: new Set(["aria-label", "controls", "data-attachment-path", "muted", "playsinline", "preload", "src"]),
};

const TAG_CLASSES = {
  DIV: new Set(["markdown-table-wrap"]),
  FIGURE: new Set(["document-image"]),
};

const VOID_TAGS = new Set(["BR", "COL", "HR", "IMG"]);

export const safeDocumentLink = (value = "") => {
  const source = String(value).trim();
  if (/[\u0000-\u0020\u007f]/.test(source.replaceAll(" ", ""))) return false;
  if (/^(https?:|mailto:)/i.test(source)) {
    try { const url = new URL(source); return ["https:", "http:", "mailto:"].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
  }
  if (/^(#|\/(?!\/))/.test(source)) return !source.includes("\\");
  return safeDocumentAttachmentPath(source);
};

export const safeDocumentAttachmentPath = (value = "") => {
  const source = String(value).trim().replaceAll("\\", "/");
  if (!source || source.startsWith("/") || /[:<>"|?*#\u0000-\u001f\u007f]/.test(source)) return false;
  let decoded; try { decoded = decodeURIComponent(source); } catch { return false; }
  if (decoded !== source) return safeDocumentAttachmentPath(decoded);
  const parts = source.split("/");
  return parts.every((part) => part && part !== "." && part !== "..") && parts[0].toLowerCase() !== ".shensi";
};

const safeInlineColorStyle = (value = "") => {
  const declarations = String(value || "").split(";").map((part) => part.trim()).filter(Boolean);
  const safe = [];
  for (const declaration of declarations) {
    const match = declaration.match(/^(color|background-color)\s*:\s*(#[0-9a-f]{3,8}|rgba?\(\s*[\d. %]+(?:\s*,\s*[\d. %]+){2,3}\s*\)|transparent)$/iu);
    if (!match) continue;
    safe.push(`${match[1].toLowerCase()}: ${match[2].toLowerCase()}`);
  }
  return safe.join("; ");
};

const normalizedAttributeValue = (tag, name, value) => {
  if (name.startsWith("on") || name === "srcdoc" || name === "src" || !(GLOBAL_ATTRIBUTES.has(name) || TAG_ATTRIBUTES[tag]?.has(name))) return null;
  if (name === "style") {
    if (tag === "IMG") {
      const width = value.split(';').map(part => part.trim()).map(part => part.match(/^width\s*:\s*(\d{1,3}(?:\.\d{1,2})?)%$/i)).find(Boolean)?.[1];
      return width && Number(width) >= 5 && Number(width) <= 100 ? `width: ${Number(width)}%; height: auto` : null;
    }
    const safeStyle = tag === "SPAN" ? safeInlineColorStyle(value) : "";
    return safeStyle || null;
  }
  if (name === "href" && !safeDocumentLink(value)) return null;
  if (["data-attachment-path", "data-mobile-media"].includes(name) && !safeDocumentAttachmentPath(value)) return null;
  if (["data-markdown-source", "data-media-source"].includes(name) && (value.length > 16384 || !/^!?\[/.test(value) || value.includes("\u0000"))) return null;
  if (name === "data-language" && (value.length > 100 || /[\u0000-\u001f\u007f]/.test(value))) return null;
  if (name === "data-task" && !["true", "false"].includes(value)) return null;
  if (name === "start" && (!/^-?\d{1,9}$/.test(value))) return null;
  if (["data-artifact-id", "data-generation-job-id"].includes(name) && !/^[A-Za-z0-9:_-]{1,180}$/.test(value)) return null;
  if (name === "data-artifact-status" && !["planned", "queued", "submitting", "running", "polling", "downloading", "cancel_requested", "complete", "retry_required", "reconciliation_required", "waiting_credentials", "waiting_storage", "cancelled", "failed"].includes(value)) return null;
  if (name === "class") {
    const classes = value.split(/\s+/).filter((className) => TAG_CLASSES[tag]?.has(className));
    return classes.length ? [...new Set(classes)].join(" ") : null;
  }
  if (name === "contenteditable" && value !== "false") return null;
  if (name === "loading" && !["eager", "lazy"].includes(value)) return null;
  if (name === "preload" && !["auto", "metadata", "none"].includes(value)) return null;
  if (["colspan", "rowspan"].includes(name)) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 20) return null;
  }
  if (name === "data-column-width") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 64 || number > 1600) return null;
  }
  if (name === "data-row-height") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 28 || number > 1200) return null;
  }
  if (["data-markdown-table", "data-resizable-table"].includes(name) && value !== "true") return null;
  return value;
};

const sanitizeElement = (element) => {
  const tag = element.tagName;
  if (!ALLOWED_TAGS.has(tag)) {
    element.replaceWith(...Array.from(element.childNodes));
    return;
  }
  for (const attribute of Array.from(element.attributes)) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value;
    const normalized = normalizedAttributeValue(tag, name, value);
    if (normalized == null) element.removeAttribute(attribute.name);
    else if (normalized !== value) element.setAttribute(attribute.name, normalized);
  }
  if (tag === "A" && element.hasAttribute("href")) element.setAttribute("rel", "noreferrer");
};

export const sanitizedDocumentTemplate = (html = "", documentRef = globalThis.document) => {
  const template = documentRef.createElement("template");
  template.innerHTML = String(html ?? "");
  sanitizeDocumentFragment(template.content);
  return template;
};

// Used on an inert copy of the editor. Never clean the live editing tree:
// doing so would alter native undo, selections and hydrated media.
export const sanitizeDocumentFragment = (fragment) => {
  if (fragment?.nodeType !== 11) throw new TypeError("Expected a detached document fragment");
  // A static reverse traversal still cleans children before unwrapping their
  // parent, without per-element child arrays or a depth-limited JS call stack.
  const elements = fragment.querySelectorAll("*");
  for (let index = elements.length - 1; index >= 0; index--) sanitizeElement(elements[index]);
  return fragment;
};

export const decodeAttributeEntities = (value = "") => String(value)
  .replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/gi, (match, hexadecimal, decimal) => {
    const codePoint = Number.parseInt(hexadecimal || decimal, hexadecimal ? 16 : 10);
    try { return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : ""; } catch { return ""; }
  })
  .replace(/&(amp|quot|apos|lt|gt);/gi, (match, entity) => ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" })[entity.toLowerCase()]);

const escapeAttributeValue = (value = "") => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll('"', "&quot;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");

const tagEndIndex = (source, start) => {
  let quote = "";
  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === quote) quote = "";
      continue;
    }
    if (character === '"' || character === "'") quote = character;
    else if (character === ">") return index;
  }
  return -1;
};

const parseSafeAttributes = (tag, source = "", normalize = normalizedAttributeValue) => {
  const attributes = new Map();
  let cursor = 0;
  while (cursor < source.length) {
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    if (cursor >= source.length || source[cursor] === "/") break;
    const nameStart = cursor;
    while (cursor < source.length && !/[\s=/>]/.test(source[cursor])) cursor += 1;
    const name = source.slice(nameStart, cursor).toLowerCase();
    if (!name) { cursor += 1; continue; }
    while (/\s/.test(source[cursor] || "")) cursor += 1;
    let value = "";
    if (source[cursor] === "=") {
      cursor += 1;
      while (/\s/.test(source[cursor] || "")) cursor += 1;
      const quote = source[cursor] === '"' || source[cursor] === "'" ? source[cursor++] : "";
      const valueStart = cursor;
      if (quote) {
        while (cursor < source.length && source[cursor] !== quote) cursor += 1;
        if (cursor >= source.length) break;
        value = source.slice(valueStart, cursor);
        cursor += 1;
      } else {
        while (cursor < source.length && !/[\s>]/.test(source[cursor])) cursor += 1;
        value = source.slice(valueStart, cursor);
      }
    }
    if (attributes.has(name)) continue;
    const normalized = normalize(tag, name, decodeAttributeEntities(value));
    if (normalized != null) attributes.set(name, normalized);
  }
  return attributes;
};

// Dependency inspection, not rendering: legacy src/poster and URL fragments
// must survive inspection even though they are forbidden in rendered markup.
export function documentHtmlReferences(html = "") {
  const source = String(html), references = [];
  const fields = new Set(['data-attachment-path', 'data-mobile-media', 'data-media-source', 'data-markdown-source', 'src', 'poster', 'href']);
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor); if (start < 0) break;
    if (source.startsWith('<!--', start)) { const end = source.indexOf('-->', start + 4); cursor = end < 0 ? source.length : end + 3; continue; }
    const end = tagEndIndex(source, start); if (end < 0) break;
    cursor = end + 1;
    const token = source.slice(start, end + 1).match(/^<\s*([A-Za-z][A-Za-z0-9:-]*)\b([\s\S]*?)>$/);
    if (!token) continue;
    const tag = token[1].toUpperCase();
    if (['SCRIPT', 'STYLE', 'PRE', 'CODE', 'TEXTAREA'].includes(tag)) {
      const close = new RegExp('</\\s*' + tag + '\\s*>', 'ig'); close.lastIndex = cursor;
      const match = close.exec(source); cursor = match ? close.lastIndex : source.length; continue;
    }
    if (!['A', 'IMG', 'VIDEO', 'AUDIO', 'SOURCE', 'SPAN'].includes(tag)) continue;
    for (const [name, value] of parseSafeAttributes(tag, token[2], (_, name, value) => fields.has(name) ? value : null)) references.push({name, value});
  }
  return references;
}

const sanitizeWithoutDom = (html = "") => {
  const source = String(html ?? "");
  // Dense rich text repeats the same tags thousands of times. Memoize only
  // exact tokens within this call; unique/large attributes remain bounded and
  // still take the original validation path. Malformed tokens are never cached.
  const tags = new Map();
  const remember = (token, safe) => { if (tags.size < 128 && token.length <= 512) tags.set(token, safe);return safe; };
  let output = "";
  let cursor = 0;
  while (cursor < source.length) {
    const tagStart = source.indexOf("<", cursor);
    if (tagStart < 0) return output + source.slice(cursor);
    output += source.slice(cursor, tagStart);
    if (source.startsWith("<!--", tagStart)) {
      const commentEnd = source.indexOf("-->", tagStart + 4);
      cursor = commentEnd < 0 ? source.length : commentEnd + 3;
      continue;
    }
    const tagEnd = tagEndIndex(source, tagStart);
    if (tagEnd < 0) return `${output}&lt;${source.slice(tagStart + 1)}`;
    const token = source.slice(tagStart, tagEnd + 1);
    const cached = tags.get(token);
    if (cached !== undefined) { output += cached;cursor = tagEnd + 1;continue; }
    const parsed = token.match(/^<\s*(\/?)\s*([A-Za-z][A-Za-z0-9:-]*)\b([\s\S]*?)>$/);
    if (!parsed) {
      output += "&lt;";
      cursor = tagStart + 1;
      continue;
    }
    const closing = Boolean(parsed[1]);
    const tag = parsed[2].toUpperCase();
    cursor = tagEnd + 1;
    if (!ALLOWED_TAGS.has(tag)) { remember(token, "");continue; }
    const tagName = tag.toLowerCase();
    if (closing) {
      output += remember(token, VOID_TAGS.has(tag) ? "" : `</${tagName}>`);
      continue;
    }
    const attributes = parseSafeAttributes(tag, parsed[3]);
    if (tag === "A" && attributes.has("href")) attributes.set("rel", "noreferrer");
    const serializedAttributes = [...attributes.entries()]
      .map(([name, value]) => ` ${name}="${escapeAttributeValue(value)}"`).join("");
    output += remember(token, `<${tagName}${serializedAttributes}>`);
  }
  return output;
};

export const sanitizeDocumentHtml = (html = "") => {
  if (globalThis.document?.createElement) return sanitizedDocumentTemplate(html, globalThis.document).innerHTML;
  return sanitizeWithoutDom(html);
};
