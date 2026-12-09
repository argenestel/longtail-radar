// @arcium-hq/client does `import anchor from '@anchor-lang/core'`, but Anchor's ESM/browser builds have no default export.
// This shim gives it the namespace as the default, without changing anything else.
import * as anchor from '@anchor-lang/core'
export * from '@anchor-lang/core'
export default anchor
