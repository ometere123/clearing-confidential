/** Encode a 32-byte SHA-256 root as two zero-extended 128-bit big-endian field scalars. */
export declare function splitSha256RootInto128BitFields(root: Uint8Array): [Uint8Array, Uint8Array];
/** Decode two canonical zero-extended 128-bit field scalars into one 32-byte SHA-256 root. */
export declare function join128BitFieldsIntoSha256Root(highField: Uint8Array, lowField: Uint8Array): Uint8Array;
