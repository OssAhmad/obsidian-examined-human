import { build } from 'esbuild';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = resolve(root, 'android/build/assets');
const manifest = await readFile(resolve(root,'android/AndroidManifest.xml'),'utf8');
const version = /android:versionName="(\d+\.\d+\.\d+)"/.exec(manifest)?.[1];
if (!version) throw Error('AndroidManifest.xml must declare a numeric version name.');
await mkdir(dir, {recursive:true});
const options = {absWorkingDir:root, bundle:true, platform:'browser', format:'iife', target:'chrome100',
  minify:true, metafile:true, loader:{'.wasm':'binary','.sql':'text'}};
const analytics = await build({...options, entryPoints:['src/analytics/worker.ts'], write:false});
const shared = {name:'analytics', setup(b) {
  b.onResolve({filter:/^eh:analytics-worker$/}, () => ({path:'worker', namespace:'analytics'}));
  b.onLoad({filter:/.*/, namespace:'analytics'}, () => ({contents:analytics.outputFiles[0].text, loader:'text'}));
}};
const entries = process.argv.includes('--worker') ? ['worker'] : ['app','worker'];
for (const name of entries) {
  const {metafile} = await build({...options, entryPoints:['android/web/'+name+'.ts'], outfile:resolve(dir,name+'.js'),
    plugins:[shared], define:{__EH_APP_VERSION__:JSON.stringify(version),...(name === 'worker' ? {'window.setTimeout':'self.setTimeout','window.clearTimeout':'self.clearTimeout'} : {})}});
  for (const file of Object.keys(metafile.inputs)) {
    if (/obsidian|src\/mcp\/|logger\/persistence\/vault-database/.test(file)) throw Error('Host dependency in Android bundle: '+file);
  }
  if (name==='app' && Object.keys(metafile.inputs).some(path=>path.includes('logger-service.ts') || path.includes('sql-wasm'))) {
    throw Error('Only the worker may load SQLite or the writer.');
  }
}
if (entries.includes('app')) {
  await copyFile(resolve(root,'android/web/index.html'),resolve(dir,'index.html'));
  const css = await Promise.all(['android/web/app.css','styles.css','android/web/obsidian-host.css'].map(n=>readFile(resolve(root,n),'utf8')));
  await writeFile(resolve(dir,'app.css'), css.join('\n'));
  const license = await Promise.all(['LICENSE','THIRD_PARTY_NOTICES.md'].map(n=>readFile(resolve(root,n),'utf8')));
  await writeFile(resolve(dir,'notices.txt'), license.join('\n\n'));
}
