/** The few things the tests need of Node. Its full types would add globals the plugin must not use. */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
declare module 'node:buffer' {
  export function resolveObjectURL(address: string): Blob | undefined;
}
