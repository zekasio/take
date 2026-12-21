declare module 'lz4js' {
  export function decompress(data: Uint8Array, options?: { outputSize?: number }): Uint8Array;
  export function compress(data: Uint8Array): Uint8Array;
}
