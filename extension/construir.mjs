// Quita los tipos de TypeScript con Node (sin dependencias) y arma el .xpi.
import { stripTypeScriptTypes } from 'node:module';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, join } from 'node:path';

const raiz = import.meta.dirname;
const salida = join(raiz, 'build');
rmSync(salida, { recursive: true, force: true });
mkdirSync(salida);
for (const f of readdirSync(join(raiz, 'src'))) {
  // 'var' de facto: los subscripts comparten ámbito y no deben chocar al recargar.
  const js = stripTypeScriptTypes(readFileSync(join(raiz, 'src', f), 'utf8'))
    .replace(/^(const|let|class) (\w+)/gm, (_, k, n) => (k === 'class' ? `var ${n} = class ${n}` : `var ${n}`));
  writeFileSync(join(salida, basename(f, '.ts') + '.js'), js);
}
cpSync(join(raiz, 'manifest.json'), join(salida, 'manifest.json'));
const xpi = join(raiz, '..', 'lector-bilingue.xpi');
rmSync(xpi, { force: true });
execFileSync('zip', ['-qr', xpi, '.'], { cwd: salida });
console.log(xpi);
