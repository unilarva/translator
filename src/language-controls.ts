// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private implementation of the native select and details language controls.
 * The two factories and their types are re-exported by `@unilarva/translator/dom`.
 *
 * SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
 * SPDX-License-Identifier: Apache-2.0
 *
 * @packageDocumentation
 * @module language-controls
 * @author Lari Natri
 */

import type { LanguageInfo, TranslatorLogger } from "./types.js";
import { normalizeLanguageTag, type Translator } from "./translator.js";
import { emitTranslatorLog } from "./logging.js";
import { getDataAttributeBase, isUnsafeContentTarget } from "./dom-shared.js";

/** Configuration for a native select bound to translator language state. */
export interface TranslatorLanguageSelectOptions {
  /** Optional diagnostic sink for ignored invalid option tags; absent by default. Failures are ignored. */
  logger?: TranslatorLogger;
  /**
   * Replace all select children with registry options initially and on registry/manual
   * refreshes, with a temporary option for an unregistered active language. Defaults
   * to true; false preserves consumer-owned options and their labels.
   */
  populate?: boolean;
  /** Generated option label form or formatter. Defaults to native name, then code. */
  label?: TranslatorLanguageLabel;
}

/**
 * Label strategy: `native` uses a non-empty native name or the code; `code` uses the
 * canonical code. A synchronous formatter receives read-only registry metadata, or
 * only `{ code }` for an unregistered active language, and returns plain text,
 * never HTML. Formatter errors propagate from explicit updates
 * and binding creation; translator notifications isolate subscriber failures.
 *
 * @param language - Detached, read-only metadata for the language being labeled.
 * @returns Plain-text label when a formatter is supplied.
 */
export type TranslatorLanguageLabel =
  "native" | "code" | ((language: Readonly<LanguageInfo>) => string);

/** A disposable binding between a Translator and one native language select. */
export interface TranslatorLanguageSelectBinding {
  /**
   * Rebuilds options when population is enabled and selects the first normalized tag
   * matching the active language, adding a temporary active option if unregistered.
   * With population disabled, sets selectedIndex to -1 if none matches.
   * No-op after disposal; consumer DOM edits require an explicit refresh.
   *
   * @returns Nothing.
   * @throws Errors from a custom label formatter or DOM operations.
   */
  update(): void;
  /**
   * Removes subscriptions and the change listener; subsequent updates are no-ops.
   * Idempotent and leaves the current options and selection intact.
   *
   * @returns Nothing.
   */
  dispose(): void;
}

/** Configuration for a details/summary language dropdown binding. */
export interface TranslatorLanguageDetailsOptions {
  /** Optional diagnostic sink for invalid tags or non-button choices; absent by default. Failures are ignored. */
  logger?: TranslatorLogger;
  /**
   * Marker prefix, defaulting to `i18n` (`data-i18n-language-*`). Must start with
   * a letter and contain only letters, digits, and hyphens; invalid prefixes throw.
   */
  attributePrefix?: string;
  /**
   * Replace choice-container children with registry buttons initially and on
   * registry/manual refreshes. Defaults to true; false preserves consumer markup.
   */
  populate?: boolean;
  /** Space-separated className for generated buttons; defaults to no classes. */
  choiceClass?: string;
  /** Generated choice label form or formatter. Defaults to native name, then code. */
  choiceLabel?: TranslatorLanguageLabel;
  /** Summary label form or formatter, including unregistered languages. Defaults to native name, then code. */
  currentLabel?: TranslatorLanguageLabel;
  /**
   * Hide the active choice via `hidden`. Defaults to false, which unhides valid choices.
   * Moves focus to the summary before hiding a focused active choice.
   */
  hideCurrent?: boolean;
}

/** A disposable binding between a Translator and one details language dropdown. */
export interface TranslatorLanguageDetailsBinding {
  /**
   * Rebuilds choices when enabled, then updates summary text, lang, hidden, and
   * aria-current state. Preserves focus by language when rebuilding, falling back
   * to the summary if the focused language disappears. No-op after disposal.
   *
   * @returns Nothing.
   * @throws Errors from custom label formatters or DOM operations.
   */
  update(): void;
  /**
   * Removes subscriptions and the click listener; subsequent updates are no-ops.
   * Idempotent; leaves choices, disclosure state, and rendered attributes intact.
   *
   * @returns Nothing.
   */
  dispose(): void;
}

/** Checks native HTML elements without depending on the caller's window realm. */
function isNativeElement(element: Element, name: string): boolean {
  return element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName === name;
}

/** Finds the native disclosure that owns an element, ignoring foreign-namespace lookalikes. */
function owningDetails(element: Element): Element | null {
  for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
    if (isNativeElement(ancestor, "details")) return ancestor;
  }
  return null;
}

/** Normalizes consumer-owned choices without changing their markup. */
function normalizeChoiceLanguage(language: string, logger: TranslatorLogger | null): string | null {
  try {
    return normalizeLanguageTag(language);
  } catch (error) {
    emitTranslatorLog(
      logger,
      "warn",
      "dom",
      "invalid-language-choice",
      "Ignoring a language choice with an invalid language tag.",
      { language },
      error,
    );
    return null;
  }
}

/** Resolves a plain-text language label, allowing synchronous consumer formatting. */
function languageLabel(
  language: Readonly<LanguageInfo>,
  format: TranslatorLanguageLabel = "native",
): string {
  if (typeof format === "function") return format(language);
  return format === "code" ? language.code : language.nativeName || language.code;
}

/** Owns subscriptions and the control listener, not DOM rendering or restoration. */
function startLanguageControl(
  translator: Translator,
  element: HTMLElement,
  eventType: "change" | "click",
  handleInteraction: (event: Event) => void,
  populate: () => void,
  renderSelection: () => void,
): { update(): void; dispose(): void } {
  let disposed = false;
  let unsubscribeLanguage: (() => void) | undefined;
  let unsubscribeLanguages: (() => void) | undefined;
  let listening = false;

  const updateSelection = (): void => {
    if (!disposed) renderSelection();
  };
  const update = (): void => {
    if (disposed) return;
    populate();
    // A formatter or focus handler may dispose the binding during population.
    updateSelection();
  };
  const listener = (event: Event): void => {
    if (!disposed) handleInteraction(event);
  };
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (listening) element.removeEventListener(eventType, listener);
    unsubscribeLanguage?.();
    unsubscribeLanguages?.();
  };

  try {
    unsubscribeLanguage = translator.subscribe(updateSelection);
    unsubscribeLanguages = translator.subscribeLanguages(update);
    listening = true;
    element.addEventListener(eventType, listener);
    update();
  } catch (error) {
    dispose();
    throw error;
  }
  return { update, dispose };
}

/**
 * Binds a native single-select control to active-language and registry changes.
 * Populates registry options by default and synchronizes selection immediately.
 * With population enabled, an unregistered active language gets a temporary option
 * formatted with only `{ code }` metadata; it does not create a registry entry.
 * Change events normalize non-empty option values and activate valid tags, even
 * when not registered. Invalid tags are logged and ignored; the control is not disabled.
 *
 * @param translator - Translator supplying active language and selectable registry.
 * @param select - Native HTML select, including one from another window; multiple is unsupported.
 * @param options - Population, label, and diagnostic settings; defaults to generated native-name labels.
 * @returns Live select binding; disposal does not restore original options.
 * @throws TypeError if the control is not a native single select or the logger is not a function.
 * @throws Errors from initial label formatting or DOM operations; setup is cleaned up before rethrowing.
 */
export function bindLanguageSelect(
  translator: Translator,
  select: HTMLSelectElement,
  options: TranslatorLanguageSelectOptions = {},
): TranslatorLanguageSelectBinding {
  if (!select || !isNativeElement(select, "select")) {
    throw new TypeError("bindLanguageSelect: select must be a native select element");
  }
  if (select.multiple) {
    throw new TypeError(
      "bindLanguageSelect: multiple selects are not supported; use a single-select control",
    );
  }
  const logger = options.logger ?? null;
  if (logger !== null && typeof logger !== "function") {
    throw new TypeError("bindLanguageSelect: logger must be a function when provided");
  }
  const populate = options.populate ?? true;
  let temporaryOption: HTMLOptionElement | null = null;

  /** Reconciles the temporary active option and selects the first canonical match. */
  const renderSelection = (): void => {
    const active = translator.getLanguage();
    if (temporaryOption && temporaryOption.value !== active) {
      temporaryOption.remove();
      temporaryOption = null;
    }
    let selectedIndex = [...select.options].findIndex(
      option =>
        option.value.trim() !== "" && normalizeChoiceLanguage(option.value, logger) === active,
    );
    if (selectedIndex === -1 && populate) {
      const option = select.ownerDocument.createElement("option");
      option.value = active;
      option.textContent = languageLabel({ code: active }, options.label);
      option.lang = active;
      select.append(option);
      temporaryOption = option;
      selectedIndex = option.index;
    }
    select.selectedIndex = selectedIndex;
  };

  /** Replaces owned options with plain-text registry entries in registration order. */
  const populateOptions = (): void => {
    if (!populate) return;
    const fragment = select.ownerDocument.createDocumentFragment();
    for (const language of translator.getLanguages()) {
      const option = select.ownerDocument.createElement("option");
      option.value = language.code;
      option.textContent = languageLabel(language, options.label);
      option.lang = language.code;
      fragment.append(option);
    }
    select.replaceChildren(fragment);
    temporaryOption = null;
  };

  /** Activates a valid non-empty selected tag without requiring registry membership. */
  const handleChange = (): void => {
    const rawLanguage = select.value.trim();
    const language = rawLanguage ? normalizeChoiceLanguage(rawLanguage, logger) : null;
    if (language) translator.setLanguage(language);
  };

  return startLanguageControl(
    translator,
    select,
    "change",
    handleChange,
    populateOptions,
    renderSelection,
  );
}

/** Derives language-control marker names and selectors from a validated prefix. */
function createLanguageAttributeNames(prefix: string): {
  current: string;
  options: string;
  choice: string;
  currentSelector: string;
  optionsSelector: string;
  choiceSelector: string;
} {
  const base = getDataAttributeBase(prefix);
  const current = `${base}-language-current`;
  const options = `${base}-language-options`;
  const choice = `${base}-language`;
  return {
    current,
    options,
    choice,
    currentSelector: `[${current}]`,
    optionsSelector: `[${options}]`,
    choiceSelector: `[${choice}]`,
  };
}

/**
 * Binds a native details/summary language dropdown and refreshes it immediately.
 * Requires exactly one direct-child native summary, one owned `data-i18n-language-current`
 * marker inside it, and one separate owned `data-i18n-language-options` container.
 * Markers in nested details and foreign namespaces do not belong to this control;
 * script/style current or container targets are rejected. The prefix is configurable.
 *
 * @remarks
 * Generated choices are native `type="button"` elements in registry order. With
 * population disabled, consumer choices must be owned native buttons inside the
 * container with a valid `data-i18n-language` tag. Disabled choices cannot be activated.
 * Valid clicks prevent the button's default action, set the language, close the disclosure,
 * and focus the summary, including for unregistered tags. Consumer buttons should still use
 * `type="button"` to avoid form submission before binding or after disposal.
 * Active language changes update labels and choice state without rebuilding; registry/manual
 * updates may rebuild. DOM mutations are not observed.
 * An unregistered active summary uses the same label strategy with only `{ code }`
 * metadata, falling back to its code unless a custom formatter is supplied.
 *
 * @param translator - Translator supplying language state and registry metadata.
 * @param details - Native HTML details element, including one from another window.
 * @param options - Marker, population, label, visibility, and diagnostic settings;
 * defaults to `i18n` markers, generated native-name labels, and visible active choices.
 * @returns Live dropdown binding; disposal does not restore consumer markup.
 * @throws TypeError if details is not native HTML details or logger is not a function.
 * @throws Error for an invalid prefix or invalid/ambiguous required control structure.
 * @throws Errors from initial label formatting or DOM operations; installed listeners
 * and subscriptions are removed before an initial refresh failure is rethrown.
 */
export function bindLanguageDetails(
  translator: Translator,
  details: HTMLDetailsElement,
  options: TranslatorLanguageDetailsOptions = {},
): TranslatorLanguageDetailsBinding {
  if (!details || !isNativeElement(details, "details")) {
    throw new TypeError("bindLanguageDetails: details must be a native details element");
  }
  const logger = options.logger ?? null;
  if (logger !== null && typeof logger !== "function") {
    throw new TypeError("bindLanguageDetails: logger must be a function when provided");
  }
  const names = createLanguageAttributeNames(options.attributePrefix ?? "i18n");
  const summaries = [...details.children].filter(element => isNativeElement(element, "summary"));
  /** Rejects nested disclosures and foreign-namespace marker lookalikes. */
  const owned = (element: Element): boolean =>
    owningDetails(element) === details && element.namespaceURI === "http://www.w3.org/1999/xhtml";
  const currents = [...details.querySelectorAll<HTMLElement>(names.currentSelector)].filter(owned);
  const containers = [...details.querySelectorAll<HTMLElement>(names.optionsSelector)].filter(
    owned,
  );
  const summary = summaries[0] as HTMLElement | undefined;
  const current = currents[0];
  const choices = containers[0];
  if (
    summaries.length !== 1 ||
    currents.length !== 1 ||
    containers.length !== 1 ||
    !summary ||
    !current ||
    !choices ||
    !summary.contains(current) ||
    summary.contains(choices) ||
    choices.contains(summary) ||
    isUnsafeContentTarget(current) ||
    isUnsafeContentTarget(choices)
  ) {
    throw new Error(
      `bindLanguageDetails: details must contain <summary>, ${names.currentSelector}, and ${names.optionsSelector}; require one direct-child summary with its current marker and one separate choice container owned by this control; script/style markers are not allowed`,
    );
  }
  const populate = options.populate ?? true;
  const hideCurrent = options.hideCurrent ?? false;

  /** Reads focus from the control's document or shadow root rather than a global document. */
  const activeElement = (): Element | null => {
    const root = details.getRootNode();
    return "activeElement" in root ? (root as Document | ShadowRoot).activeElement : null;
  };

  /** Validates choice ownership and native button semantics before normalizing its tag. */
  const choiceLanguage = (choice: Element): string | null => {
    if (!choices.contains(choice) || owningDetails(choice) !== details) return null;
    if (!isNativeElement(choice, "button")) {
      emitTranslatorLog(
        logger,
        "warn",
        "dom",
        "invalid-language-choice",
        "Ignoring a language choice that is not a native button.",
        { element: choice.localName },
      );
      return null;
    }
    return normalizeChoiceLanguage(choice.getAttribute(names.choice) ?? "", logger);
  };

  /** Replaces owned buttons while retaining focus by language where possible. */
  const populateChoices = (): void => {
    if (!populate) return;
    const focused = activeElement();
    const focusedLanguage =
      focused && focused.hasAttribute(names.choice) ? choiceLanguage(focused) : null;
    const fragment = details.ownerDocument.createDocumentFragment();
    for (const language of translator.getLanguages()) {
      const button = details.ownerDocument.createElement("button");
      button.type = "button";
      button.setAttribute(names.choice, language.code);
      button.lang = language.code;
      button.textContent = languageLabel(language, options.choiceLabel);
      if (options.choiceClass) button.className = options.choiceClass;
      fragment.append(button);
    }
    choices.replaceChildren(fragment);
    // Rebuilt nodes lose focus; recover the semantic choice, not the removed node identity.
    if (focusedLanguage) {
      const replacement = [...choices.querySelectorAll<HTMLElement>(names.choiceSelector)].find(
        choice => choice.getAttribute(names.choice) === focusedLanguage,
      );
      (replacement ?? summary).focus();
    }
  };

  /** Refreshes the summary and valid choices, moving focus before hiding an active choice. */
  const renderSelection = (): void => {
    const active = translator.getLanguage();
    const info = translator.getLanguages().find(language => language.code === active) ?? {
      code: active,
    };
    current.textContent = languageLabel(info, options.currentLabel);
    current.lang = active;
    choices.querySelectorAll<HTMLElement>(names.choiceSelector).forEach(choice => {
      const language = choiceLanguage(choice);
      if (!language) return;
      const selected = language === active;
      if (hideCurrent && selected && activeElement() === choice) summary.focus();
      choice.hidden = hideCurrent && selected;
      if (selected) choice.setAttribute("aria-current", "true");
      else choice.removeAttribute("aria-current");
    });
  };

  /** Delegates choice clicks, activates valid enabled buttons, and closes the disclosure. */
  const handleClick = (event: Event): void => {
    const rawTarget = event.target as unknown as {
      closest?: Element["closest"];
      parentElement?: Element | null;
    } | null;
    // Text-node targets lack closest(); duck typing also works across window realms.
    const target =
      typeof rawTarget?.closest === "function"
        ? (rawTarget as Element)
        : (rawTarget?.parentElement ?? null);
    if (!target) return;
    const choice = target.closest<HTMLElement>(names.choiceSelector);
    if (!choice || (choice as HTMLButtonElement).disabled) return;
    const language = choiceLanguage(choice);
    if (!language) return;
    event.preventDefault();
    translator.setLanguage(language);
    details.open = false;
    summary.focus();
  };

  return startLanguageControl(
    translator,
    details,
    "click",
    handleClick,
    populateChoices,
    renderSelection,
  );
}
