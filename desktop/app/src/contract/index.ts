// The UI's contract for desktop code: the model types (apps/ui/src/data/types), the wire types of
// the JFox routes (apps/ui/src/data/http/wire.ts) and the Api error codes, from the generated
// snapshot in ./ui (node scripts/contract-snapshot.mjs --write). Types only: import them with
// `import type`. The runtime helpers the snapshot declares (playableKey, ...) are never called
// from desktop code: nothing of the UI is loaded here.
export type * from './ui/apps/ui/src/data/types/index.js';
export type * from './ui/apps/ui/src/data/http/wire.js';
export type { ApiErrorCode } from './ui/apps/ui/src/data/api.js';
