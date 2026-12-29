import * as nodeModule from 'node:module';

/** Points `@devvit/web/server` at the fake for every module imported after this one. */
const fake = new URL('./fakeDevvit.ts', import.meta.url).href;
const NAME = '@devvit/web/server';

type Next = (specifier: string, context: unknown) => unknown;
const m = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: Next) => unknown }) => void;
  register: (specifier: string, options?: unknown) => void;
};
if (m.registerHooks) {
  m.registerHooks({ resolve: (s, c, next) => (s === NAME ? { url: fake, shortCircuit: true, format: 'module-typescript' } : next(s, c)) });
} else {
  const hook = `export async function resolve(s, c, next) { return s === ${JSON.stringify(NAME)} ? { url: ${JSON.stringify(fake)}, shortCircuit: true } : next(s, c); }`;
  m.register(`data:text/javascript,${encodeURIComponent(hook)}`);
}
