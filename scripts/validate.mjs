import {readFile,access} from 'node:fs/promises';
import {satisfies,valid} from 'semver';
import {parseDocument} from 'yaml';
const root=new URL('../',import.meta.url);
const read=p=>readFile(new URL(p,root),'utf8');
const manifest=JSON.parse(await read('package.json'));
// Packages version independently: each plugin moves on its own release cadence,
// so the check requires a well-formed semver plus a lockfile entry that agrees
// with the manifest, instead of one shared version across the workspace.
// Match DSH's loader: prereleases participate even in a range such as >=0.2.2-rc.2.
const targets=process.argv.length>2?process.argv.slice(2):['0.2.3-alpha.3','0.3.0-alpha.1','0.3.0-rc.1'];
for(const version of targets)if(!valid(version))throw new Error(`Invalid DSH target: ${version}`);
const lock=JSON.parse(await read('package-lock.json'));
if(!valid(manifest.version))throw new Error(`package.json: version must be semver, got ${manifest.version}`);
if(lock.packages['']?.version!==manifest.version)throw new Error(`package-lock.json must record the root version ${manifest.version}`);
const names=new Set();
for (const folder of manifest.workspaces) {
  const pkg=JSON.parse(await read(`${folder}/package.json`));
  if(!valid(pkg.version))throw new Error(`${folder}: version must be semver, got ${pkg.version}`);
  if(lock.packages[folder]?.version!==pkg.version)throw new Error(`${folder}: package-lock.json must record version ${pkg.version}`);
  const range=pkg.engines?.dsh;
  if(typeof range!=='string'||!range.trim())throw new Error(`${folder}: missing engines.dsh`);
  if(lock.packages[folder]?.engines?.dsh!==range)throw new Error(`${folder}: stale engines.dsh in package-lock.json`);
  for(const version of targets){
    if(!satisfies(version,range,{includePrerelease:true}))throw new Error(`${folder}: engines.dsh ${range} excludes DSH ${version}`);
  }
  if(names.has(pkg.name))throw new Error(`Duplicate plugin ${pkg.name}`);
  names.add(pkg.name);
  if(pkg.repository.url!==manifest.repository.url||pkg.repository.directory!==folder)throw new Error(`${folder}: repository metadata mismatch`);
  for (const [name,target] of Object.entries(pkg.exports??{})) if(!target.includes('*'))await access(new URL(`${folder}/${target}`,root));
  const patch=parseDocument(await read(`${folder}/cordis.patch.yml`),{customTags:[{tag:'tag:yaml.org,2002:js',resolve:value=>value}]});
  if(patch.errors.length)throw patch.errors[0];
  const data=patch.toJS();
  if(!Array.isArray(data)||!data.some(item=>Array.isArray(item.insert)))throw new Error(`${folder}: invalid plugin bundle`);
  console.log(`Validated ${pkg.name}@${pkg.version}`);
}
console.log(`DSH version requirements satisfied: ${targets.join(', ')}`);
