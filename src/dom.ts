// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Public `@unilarva/translator/dom` entry point for scoped translation bindings,
 * native language controls, and opt-in Intl and rich-text DOM extensions.
 * Ordinary translations write text and allowlisted textual attributes, never HTML or URLs.
 *
 * SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
 * SPDX-License-Identifier: Apache-2.0
 *
 * @packageDocumentation
 * @module dom
 * @author Lari Natri
 */

export { bindTranslator } from "./dom-binding.js";
export type {
  TranslatorDomBinding,
  TranslatorDomExtension,
  TranslatorDomExtensionContext,
  TranslatorDomOptions,
} from "./dom-binding.js";
export { bindLanguageDetails, bindLanguageSelect } from "./language-controls.js";
export type {
  TranslatorLanguageDetailsBinding,
  TranslatorLanguageDetailsOptions,
  TranslatorLanguageLabel,
  TranslatorLanguageLabelText,
  TranslatorLanguageSelectBinding,
  TranslatorLanguageSelectOptions,
} from "./language-controls.js";
export { intlDomExtension } from "./intl-dom.js";
export type { IntlDomExtensionOptions } from "./intl-dom.js";
export { richTextDomExtension } from "./rich-text-dom.js";
export type {
  RichTextDomExtensionOptions,
  RichTextTagRenderer,
  RichTextTagRendererContext,
} from "./rich-text-dom.js";
