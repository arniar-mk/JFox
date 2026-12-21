// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The types the JFox routes answer with (spec M8 Appendix B and C). The one definition is
// the UI's (apps/ui/src/data/types and data/http/wire.ts); the backend reads it through
// the generated declaration snapshot in ../contract/, so that a change of the UI's types
// fails `pnpm check:contract` and then the backend's type check.
export type * from '../contract/index.js';
