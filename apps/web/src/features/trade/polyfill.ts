// Node globals the Solana libraries (anchor, the SDK decoders) expect. Imported first by the chain chunk only.
import { Buffer } from 'buffer';

const g = globalThis as { Buffer?: unknown };
g.Buffer ??= Buffer;
