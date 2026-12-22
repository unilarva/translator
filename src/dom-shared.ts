// SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private marker prefix and content-target rules shared by the DOM binding
 * and language controls.
 *
 * SPDX-FileCopyrightText: 2020-2026 Lari Natri <lari.natri@iki.fi>
 * SPDX-License-Identifier: Apache-2.0
 *
 * @packageDocumentation
 * @module dom-shared
 * @author Lari Natri
 */

/** Returns the shared marker base without altering the caller's validated prefix. */
export function getDataAttributeBase(prefix: string): string {
  if (!/^[a-z][a-z0-9-]*$/i.test(prefix)) {
    throw new Error("attributePrefix must contain only letters, digits, and hyphens");
  }
  return `data-${prefix}`;
}

/** Script/style text is executable content even when assigned through textContent. */
export function isUnsafeContentTarget(element: Element): boolean {
  return /^(script|style)$/i.test(element.localName);
}
