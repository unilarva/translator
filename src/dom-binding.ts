// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private implementation of scoped DOM translation and document metadata updates.
 * The binding and its types are re-exported by `@unilarva/translator/dom`.
 * Ordinary translations write text and allowlisted textual attributes, never HTML or URLs.
 *
 * SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
 * SPDX-License-Identifier: Apache-2.0
 *
 * @packageDocumentation
 * @module dom-binding
 * @author Lari Natri
 */

import type {
  TranslationInterpolationValue,
  TranslatorLogger,
  TranslatorLogLevel,
} from "./types.js";
import type { Translator } from "./translator.js";
import { emitTranslatorLog } from "./logging.js";
import { getDataAttributeBase, isUnsafeContentTarget, writePlainText } from "./dom-shared.js";

const DEFAULT_TRANSLATED_ATTRIBUTES = ["title", "aria-label", "placeholder", "alt"] as const;
const OPTIONAL_TRANSLATED_ATTRIBUTES = new Set([
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
]);
const SAFE_TRANSLATED_ATTRIBUTES = new Set([
  ...DEFAULT_TRANSLATED_ATTRIBUTES,
  ...OPTIONAL_TRANSLATED_ATTRIBUTES,
]);

/** Configuration for one scoped translator DOM binding. */
export interface TranslatorDomOptions {
  /**
   * Marker prefix, defaulting to `i18n` (`data-i18n`). Must start with a letter
   * and contain only letters, digits, and hyphens; invalid prefixes throw during binding.
   */
  attributePrefix?: string;
  /** Also update the configured root's owning document's `<html lang>`. Defaults to false. */
  updateDocumentLanguage?: boolean;
  /**
   * Also update `<html dir>` on refresh and registry changes. Defaults to false.
   * Uses the exact active language's metadata, or `ltr` when no direction is registered.
   */
  updateDocumentDirection?: boolean;
  /** Automatically refresh after catalog changes. Defaults to true; disable for manual batching. */
  updateOnCatalogChange?: boolean;
  /**
   * Extra textual attributes accepted by `data-*-attrs`; defaults to none.
   * Only `aria-description`, `aria-placeholder`, `aria-roledescription`, and
   * `aria-valuetext` may extend the default `title`, `aria-label`, `placeholder`,
   * and `alt` set. Names are trimmed and lowercased; unsafe names are logged and ignored.
   */
  additionalTranslatedAttributes?: readonly string[];
  /** Optional synchronous diagnostic sink; absent by default. Logger failures are ignored. */
  logger?: TranslatorLogger;
  /**
   * Optional synchronous renderers, invoked in array order after built-in translations.
   * Defaults to none; the array is copied at binding creation, but extension objects are not.
   * Extensions own their rendering safety and do not run on script/style or template targets.
   */
  extensions?: readonly TranslatorDomExtension[];
}

/** Context supplied to an opt-in DOM extension. */
export interface TranslatorDomExtensionContext {
  /** Translator used by the binding, including its current language and catalog. */
  translator: Translator;
  /** Frozen element-scoped interpolation snapshot, or undefined when none was configured. */
  values?: Readonly<Record<string, TranslationInterpolationValue>>;
  /**
   * Emits a diagnostic with component `dom` through the binding's optional logger.
   * Logger exceptions and rejected promises are ignored.
   *
   * @param level - Diagnostic severity.
   * @param event - Machine-readable event identifier.
   * @param message - Human-readable diagnostic summary.
   * @param details - Optional context, copied and frozen when it is plain data.
   * @param error - Optional original error, retained by identity.
   * @returns Nothing.
   */
  log(
    level: TranslatorLogLevel,
    event: string,
    message: string,
    details?: Readonly<Record<string, unknown>>,
    error?: unknown,
  ): void;
}

/** Adds consumer or package-provided element rendering to a DOM binding. */
export interface TranslatorDomExtension {
  /**
   * Non-empty valid CSS element-matching selector. Root-relative `:scope` selectors,
   * including escaped spellings, are rejected when the binding is created.
   */
  selector: string;
  /**
   * Updates a matching element synchronously after built-in rendering.
   * Exceptions are logged and isolated from other extensions. Returned thenables
   * are warned about and observed for rejection, not awaited or canceled on disposal.
   *
   * @param element - Matching non-template, non-script/style element.
   * @param context - Translator, optional interpolation values, and diagnostic sink.
   * @returns Nothing; asynchronous callbacks are unsupported.
   */
  update(element: Element, context: TranslatorDomExtensionContext): void;
}

/** A live, disposable binding between one Translator and one DOM scope. */
export interface TranslatorDomBinding {
  /**
   * Refreshes marked elements and enabled document metadata; no-op after disposal.
   * An element root is included if it matches. Scan matches outside the root when their
   * turn comes are skipped. There is no DOM mutation observer.
   *
   * @param root - Scope to scan, defaulting to the configured root. Need not lie within it;
   * document metadata still belongs to the configured root's document.
   * @returns Nothing.
   * @throws Errors from built-in translation or DOM operations; extension errors are isolated.
   */
  update(root?: ParentNode): void;
  /**
   * Refreshes only one element's markers and matching extensions, not descendants or
   * document metadata. Template targets and disposed bindings are ignored.
   *
   * @param element - Element to update; membership in the configured root is not required.
   * @returns Nothing.
   * @throws Errors from built-in translation or DOM operations; extension errors are isolated.
   */
  updateElement(element: Element): void;
  /**
   * Stores a shallow, frozen copy of enumerable own interpolation values, then updates
   * the element. Values persist across refreshes until cleared; no-op after disposal.
   *
   * @param element - Element receiving the values and immediate refresh.
   * @param values - Non-null, non-array record of interpolation values.
   * @returns Nothing.
   * @throws TypeError if values is not a record while the binding is live.
   * @throws Errors from the immediate built-in refresh; the stored snapshot remains set.
   */
  setValues(
    element: Element,
    values: Readonly<Record<string, TranslationInterpolationValue>>,
  ): void;
  /**
   * Removes stored interpolation values and immediately refreshes the element.
   * No-op after disposal; clearing an element without values still refreshes it.
   *
   * @param element - Element whose values are removed.
   * @returns Nothing.
   * @throws Errors from the immediate built-in refresh.
   */
  clearValues(element: Element): void;
  /**
   * Unsubscribes and makes future binding operations no-ops. Idempotent; does not
   * restore DOM content, remove markers, or cancel consumer extension work.
   *
   * @returns Nothing.
   */
  dispose(): void;
}

/** Built-in marker names derived from one validated prefix. */
interface AttributeNames {
  key: string;
  attrs: string;
  title: string;
  ariaLabel: string;
  placeholder: string;
  alt: string;
}

/** Creates marker names, throwing when the prefix is not a letter-led identifier. */
function createAttributeNames(prefix?: string): AttributeNames {
  const base = getDataAttributeBase(prefix);
  return {
    key: base,
    attrs: `${base}-attrs`,
    title: `${base}-title`,
    ariaLabel: `${base}-aria-label`,
    placeholder: `${base}-placeholder`,
    alt: `${base}-alt`,
  };
}

/** Tests the fixed textual-attribute allowlist, not arbitrary consumer-supplied names. */
function isSafeAttributeName(name: string): boolean {
  return SAFE_TRANSLATED_ATTRIBUTES.has(name);
}

/** Resolves a document scope itself or a node's owner, without requiring a global document. */
function ownerDocument(root: ParentNode): Document | null {
  if (root.nodeType === 9) return root as Document;
  return (root as Node).ownerDocument ?? null;
}

/** Detects the scope pseudo-class without confusing quoted values or escaped punctuation. */
function hasScopeSelector(selector: string): boolean {
  const tokens =
    /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\(?:[\da-f]{1,6}\s?|[\s\S])|:((?:[\w-]|\\(?:[\da-f]{1,6}\s?|[\s\S]))+)/gi;
  for (const match of selector.matchAll(tokens)) {
    if (!match[1]) continue;
    const name = match[1].replace(/\\([\da-f]{1,6})\s?|\\([\s\S])/gi, (_, hex, character) =>
      hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : character,
    );
    if (name.toLowerCase() === "scope") return true;
  }
  return false;
}

/**
 * Binds text-only translation markers and optional extensions under a DOM root.
 * Performs an immediate refresh, then refreshes on language and, by default, catalog
 * changes. Newly inserted or edited DOM markers require an explicit update.
 *
 * @remarks
 * `data-i18n` supplies the text key; explicit `-title`, `-aria-label`, `-placeholder`,
 * and `-alt` markers supply independent attribute keys. `data-i18n-attrs` is a
 * comma/whitespace-separated allowlisted attribute list using the text key;
 * explicit attribute keys take precedence. Keys are trimmed; empty keys are ignored.
 * A shared list without a non-empty text key is ignored and warns via the optional logger.
 * Text rendering preserves matching plain text but replaces child markup. Document metadata
 * is only assigned when it differs. Template elements/descendants are skipped; script/style
 * targets accept textual attributes but not content or extensions.
 * Prefixes are configurable. Missing keys and interpolation follow translator policy.
 * Refreshes are not transactional: earlier DOM writes remain if a later lookup fails.
 * Initial refresh failure removes subscriptions before rethrowing.
 *
 * @param translator - Translator supplying lookup, language, and catalog events.
 * @param root - Document, element, or other queryable DOM scope; an element root is included.
 * @param options - Marker, document metadata, diagnostics, and extension configuration;
 * defaults to standard `i18n` markers, catalog refreshes, and no document metadata writes.
 * @returns Live binding with explicit refresh, element values, and idempotent disposal.
 * @throws TypeError for a non-function logger or malformed extension selector/update member.
 * @throws Error for an invalid prefix, invalid CSS selector, or `:scope` extension selector.
 * @throws Errors from initial built-in translation or DOM operations, including the
 * translator's throwing missing-key policy; extension update errors are logged instead.
 */
export function bindTranslator(
  translator: Translator,
  root: ParentNode,
  options: TranslatorDomOptions = {},
): TranslatorDomBinding {
  const names = createAttributeNames(options.attributePrefix);
  const logger = options.logger ?? null;
  if (logger !== null && typeof logger !== "function") {
    throw new TypeError("bindTranslator: logger must be a function when provided");
  }
  const extensions = [...(options.extensions ?? [])];
  for (const extension of extensions) {
    if (!extension || typeof extension.selector !== "string" || !extension.selector.trim()) {
      throw new TypeError("bindTranslator: extension selector must be a non-empty string");
    }
    if (typeof extension.update !== "function") {
      throw new TypeError("bindTranslator: extension update must be a function");
    }
    if (hasScopeSelector(extension.selector)) {
      throw new Error(
        "bindTranslator: extension selectors must not use :scope; use element-matching classes or data attributes instead",
      );
    }
    try {
      root.querySelectorAll(extension.selector);
      ownerDocument(root)?.createElement("span").matches(extension.selector);
    } catch {
      throw new Error(`bindTranslator: invalid extension selector: ${extension.selector}`);
    }
  }
  /** Routes extension and binding diagnostics through the isolated DOM logger. */
  const log = (
    level: TranslatorLogLevel,
    event: string,
    message: string,
    details?: Readonly<Record<string, unknown>>,
    error?: unknown,
  ): void => emitTranslatorLog(logger, level, "dom", event, message, details, error);
  const elementValues = new WeakMap<
    Element,
    Readonly<Record<string, TranslationInterpolationValue>>
  >();
  // Marker strings usually stay fixed across language changes, but cache by raw value to allow edits.
  const sharedAttributeCache = new WeakMap<Element, { raw: string; requested: string[] }>();
  const allowedAttributes = new Set<string>(DEFAULT_TRANSLATED_ATTRIBUTES);
  for (const rawName of options.additionalTranslatedAttributes ?? []) {
    const name = rawName.trim().toLowerCase();
    if (!isSafeAttributeName(name)) {
      log(
        "warn",
        "invalid-dom-attribute",
        `Unsafe translated attribute is not allowed: ${name || "(empty)"}`,
        { attribute: name },
      );
      continue;
    }
    allowedAttributes.add(name);
  }

  const builtInSelector = [
    names.key,
    names.attrs,
    names.title,
    names.ariaLabel,
    names.placeholder,
    names.alt,
  ]
    .map(name => `[${name}]`)
    .join(",");
  const selector = [builtInSelector, ...extensions.map(extension => extension.selector)].join(",");
  let disposed = false;

  /** Excludes template markup from live translation rendering. */
  const isTemplateElement = (element: Element): boolean => element.closest("template") !== null;

  /** Translates an attribute key and avoids redundant attribute writes. */
  const setTranslatedAttribute = (
    element: Element,
    attribute: string,
    key: string,
    values: Readonly<Record<string, TranslationInterpolationValue>> | undefined,
  ): void => {
    const translated = translator.translateKey(key, { values });
    if (element.getAttribute(attribute) !== translated) element.setAttribute(attribute, translated);
  };

  /** Applies safe built-in markers, then isolates each matching extension's failures. */
  const updateElement = (element: Element): void => {
    if (disposed || isTemplateElement(element)) return;
    const values = elementValues.get(element);
    const unsafeTarget = isUnsafeContentTarget(element);
    if (unsafeTarget) {
      log(
        "warn",
        "unsafe-dom-target",
        "Skipping content translation and extensions on script/style elements.",
        { element: element.localName, namespace: element.namespaceURI },
      );
    }

    if (element.matches(builtInSelector)) {
      const key = element.getAttribute(names.key)?.trim() ?? "";
      const explicitAttributes = new Set<string>();
      const explicitMarkers: ReadonlyArray<readonly [string, string]> = [
        [names.title, "title"],
        [names.ariaLabel, "aria-label"],
        [names.placeholder, "placeholder"],
        [names.alt, "alt"],
      ];
      for (const [marker, attribute] of explicitMarkers) {
        const attributeKey = element.getAttribute(marker)?.trim();
        if (!attributeKey) continue;
        explicitAttributes.add(attribute);
        setTranslatedAttribute(element, attribute, attributeKey, values);
      }

      const sharedAttributes = element.getAttribute(names.attrs);
      if (sharedAttributes !== null) {
        if (!key) {
          log(
            "warn",
            "invalid-dom-marker",
            `${names.attrs} requires a non-empty ${names.key} translation key.`,
          );
        } else {
          let cached = sharedAttributeCache.get(element);
          if (!cached || cached.raw !== sharedAttributes) {
            cached = {
              raw: sharedAttributes,
              requested: sharedAttributes
                .split(/[\s,]+/)
                .map(name => name.trim().toLowerCase())
                .filter((name, index, all) => name.length > 0 && all.indexOf(name) === index),
            };
            sharedAttributeCache.set(element, cached);
          }
          const requested = cached.requested;
          for (const attribute of requested) {
            if (explicitAttributes.has(attribute)) continue;
            if (!allowedAttributes.has(attribute) || !isSafeAttributeName(attribute)) {
              log(
                "warn",
                "invalid-dom-attribute",
                `Translated attribute is not allowed: ${attribute}`,
                { attribute },
              );
              continue;
            }
            setTranslatedAttribute(element, attribute, key, values);
          }
        }
      }

      if (key && !unsafeTarget) {
        writePlainText(element, translator.translateKey(key, { values }));
      }
    }

    if (unsafeTarget) return;
    for (const extension of extensions) {
      if (disposed) return;
      if (!element.matches(extension.selector)) continue;
      try {
        const result: unknown = extension.update(element, { translator, values, log });
        if (
          result !== null &&
          (typeof result === "object" || typeof result === "function") &&
          typeof (result as PromiseLike<unknown>).then === "function"
        ) {
          log(
            "warn",
            "async-dom-extension",
            "DOM extensions must update synchronously; a returned thenable cannot be managed by the binding lifecycle.",
            { selector: extension.selector },
          );
          // Observe rejections without pretending asynchronous work belongs to this lifecycle.
          void Promise.resolve(result).catch(error => {
            log(
              "error",
              "dom-extension-failed",
              "An asynchronous translator DOM extension failed.",
              { selector: extension.selector },
              error,
            );
          });
        }
      } catch (error) {
        log(
          "error",
          "dom-extension-failed",
          "A translator DOM extension failed to update an element.",
          { selector: extension.selector },
          error,
        );
      }
    }
  };

  /** Synchronizes opted-in metadata on the configured root's document only. */
  const updateDocument = (): void => {
    if (disposed || (!options.updateDocumentLanguage && !options.updateDocumentDirection)) return;
    const html = ownerDocument(root)?.documentElement;
    if (!html) return;
    const language = translator.getLanguage();
    if (options.updateDocumentLanguage && html.lang !== language) html.lang = language;
    if (options.updateDocumentDirection) {
      const direction =
        translator.getLanguages().find(info => info.code === language)?.direction ?? "ltr";
      // The reflected dir getter can hide noncanonical attribute casing.
      if (html.getAttribute("dir") !== direction) html.dir = direction;
    }
  };

  /** Includes a matching element root before scanning descendants and updating metadata. */
  const update = (updateRoot: ParentNode = root): void => {
    if (disposed) return;
    if (updateRoot.nodeType === 1) {
      const rootElement = updateRoot as Element;
      if (rootElement.matches(selector)) updateElement(rootElement);
    }
    updateRoot.querySelectorAll(selector).forEach(element => {
      // Earlier renders can remove matches from this static list. The scope itself may be detached.
      if (updateRoot.contains(element)) updateElement(element);
    });
    updateDocument();
  };

  const unsubscribeLanguage = translator.subscribe(() => update());
  const unsubscribeCatalog =
    options.updateOnCatalogChange !== false
      ? translator.subscribeCatalog(() => update())
      : undefined;
  const unsubscribeRegistry = options.updateDocumentDirection
    ? translator.subscribeLanguages(updateDocument)
    : undefined;
  // A failed initial render must not leave a live binding that the caller cannot dispose.
  try {
    update();
  } catch (error) {
    disposed = true;
    unsubscribeLanguage();
    unsubscribeCatalog?.();
    unsubscribeRegistry?.();
    throw error;
  }

  /** Detaches and freezes caller values before refreshing their element. */
  const setValues = (
    element: Element,
    values: Readonly<Record<string, TranslationInterpolationValue>>,
  ): void => {
    if (disposed) return;
    if (values === null || typeof values !== "object" || Array.isArray(values)) {
      throw new TypeError("Translator DOM values must be a record");
    }
    const snapshot: Record<string, TranslationInterpolationValue> = Object.create(null);
    for (const [name, value] of Object.entries(values)) snapshot[name] = value;
    elementValues.set(element, Object.freeze(snapshot));
    updateElement(element);
  };

  /** Drops an element's snapshot and rerenders with translator-default interpolation. */
  const clearValues = (element: Element): void => {
    if (disposed) return;
    elementValues.delete(element);
    updateElement(element);
  };

  return {
    update,
    updateElement,
    setValues,
    clearValues,
    /** Ends this binding's subscriptions without reverting rendered DOM. */
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribeLanguage();
      unsubscribeCatalog?.();
      unsubscribeRegistry?.();
    },
  };
}
