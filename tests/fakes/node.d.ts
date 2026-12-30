/** The one thing the tests need of Node. Its full types would add globals the plugin must not use. */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
