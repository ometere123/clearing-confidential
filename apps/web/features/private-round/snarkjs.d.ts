declare module "snarkjs" {
  export const groth16: {
    fullProve(input: Record<string, string | string[]>, wasm: string | Uint8Array, zkey: string | Uint8Array): Promise<{ proof: any; publicSignals: string[] }>;
    verify(key: any, publicSignals: string[], proof: any): Promise<boolean>;
  };
}
