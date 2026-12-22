// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private marker naming, content-target rules, and plain-text rendering
 * shared by the DOM binding, language controls, and extensions.
 *
 * SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
 * SPDX-License-Identifier: Apache-2.0
 *
 * @packageDocumentation
 * @module dom-shared
 * @author Lari Natri
 */

/** Defaults and validates the prefix, then builds the marker base without normalizing it. */
export function getDataAttributeBase(attributePrefix?: string): string {
  const prefix = attributePrefix ?? "i18n";
  if (!/^[a-z][a-z0-9-]*$/i.test(prefix)) {
    throw new Error("attributePrefix must contain only letters, digits, and hyphens");
  }
  return `data-${prefix}`;
}

/** Script/style text is executable content even when assigned through textContent. */
export function isUnsafeContentTarget(element: Element): boolean {
  return /^(script|style)$/i.test(element.localName);
}

/** Preserves matching plain text, but replaces markup even when its visible text matches. */
export function writePlainText(element: Element, text: string): void {
  const child = element.firstChild;
  if (
    (child === null && text === "") ||
    (child?.nodeType === 3 && child.nextSibling === null && child.nodeValue === text)
  ) {
    return;
  }
  element.textContent = text;
}
