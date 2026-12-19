// What the extension's page scripts leave on a page's `globalThis`: the kit (src/kit/pagekit.js), the
// carrier's adapter (src/content/carriers/*.js) and the field-key reader (src/content/field-key.js).
// Declarations only. Each exists where its script ran, so each is optional.
import type { RaterKit, PageAdapterSource, FieldKeyReader } from './types.js';

declare global {
  var __raterKit: RaterKit | undefined;
  var __raterAdapter: PageAdapterSource | undefined;
  var __raterFieldKey: FieldKeyReader | undefined;
}
