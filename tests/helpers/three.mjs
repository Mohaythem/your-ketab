// In the page, "three" is found through the import map in web/index.html; a module imported by a test finds the same
// file this way. Import this before the module that needs it.
import { registerHooks } from 'node:module';

const three = new URL('../../web/vendor/three/three.module.min.js', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') return { url: three, format: 'module', shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
