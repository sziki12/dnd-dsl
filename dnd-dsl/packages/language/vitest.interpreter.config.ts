/*
 * Opt-in harness: runs the REAL backend LangiumInterpreterService against worlds parsed by
 * the language package. Backend Jest cannot load langium (ESM), so this is the only place
 * interpreter behaviour can be unit-tested. Everything is resolved against the backend
 * mirror (src/dnd-language) and the backend's langium, so there is a single langium instance.
 *
 *   npx vitest run --config vitest.interpreter.config.ts
 *
 * Needs `node copy-files.cjs` to have run after any change under packages/language/src.
 * Files are *.interp.ts so the normal `vitest run` never picks them up.
 */
import { defineConfig } from 'vitest/config';
import path from 'node:path';

const backend = path.resolve(__dirname, '../../../dnd-dsl-backend').split(path.sep).join('/');
const langium = `${backend}/node_modules/langium/lib`;

export default defineConfig({
    resolve: {
        alias: [
            { find: /^@dnd-language\/(.*)$/, replacement: `${backend}/src/dnd-language/language/src/$1` },
            { find: /^@dnd-cli\/(.*)$/, replacement: `${backend}/src/dnd-language/cli/src/$1` },
            { find: /^langium\/(test|node|lsp|grammar|generate)$/, replacement: `${langium}/$1/index.js` },
            { find: /^langium$/, replacement: `${langium}/index.js` },
        ],
    },
    test: {
        deps: { interopDefault: true },
        include: ['test-interpreter/**/*.interp.ts'],
        // Measures the backend services the harness drives; the language code is covered by the normal suite.
        coverage: {
            provider: 'v8',
            allowExternal: true,
            include: [`${backend}/src/**/*.ts`],
            exclude: [`${backend}/src/dnd-language/**`, '**/*.spec.ts'],
            reporter: ['text-summary', 'html', 'json'],
            reportsDirectory: 'coverage-interpreter',
        },
    },
});
