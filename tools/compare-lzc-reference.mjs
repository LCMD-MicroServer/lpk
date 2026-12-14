#!/usr/bin/env node
// Development-only oracle. Production indexing never imports lzc-cli.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { lintEntries } from './catalog.mjs';
const [referenceRoot, corpusFile, reportPath] = process.argv.slice(2);
if (!reportPath) throw Error('Usage: node tools/compare-lzc-reference.mjs lzc-package-root corpus.json report.json');
const { LpkBuild } = await import(pathToFileURL(join(resolve(referenceRoot),'lib/app/lpk_build.js')).href);
const version = JSON.parse(readFileSync(join(referenceRoot,'package.json'),'utf8')).version;
const corpus = JSON.parse(readFileSync(corpusFile,'utf8')).filter(entry=>!entry.fetchError).map(entry=>({...entry,packageYaml:entry.packageYaml || null}));
const cases = JSON.parse(readFileSync('tests/fixtures/lzc-lint-cases.json','utf8'));
async function compare(entries) {
  const reference = [];
  const start = performance.now();
  for (const entry of entries) {
    const dir = mkdtempSync(join(tmpdir(),'lpk-lzc-reference-'));
    try {
      if (entry.packageYaml !== null) writeFileSync(join(dir,'package.yml'),entry.packageYaml);
      writeFileSync(join(dir,'lzc-manifest.yml'),entry.manifestYaml);
      writeFileSync(join(dir,'lzc-build.yml'),'manifest: ./lzc-manifest.yml\n');
      try {
        const warnings = await new LpkBuild(dir,'lzc-build.yml').lint({silent:true});
        reference.push({accepted:true,warnings:warnings.map(warning=>warning.code)});
      } catch(error) {reference.push({accepted:false,reason:String(error)});}
    } finally {rmSync(dir,{recursive:true,force:true});}
  }
  const referenceMs = Math.round((performance.now()-start)*100)/100;
  const current=[];
  for(let index=0;index<entries.length;index+=30)current.push(...lintEntries(entries.slice(index,index+30).map(entry=>({...entry,repo:entry.repo || entry.name}))));
  const differences=entries.flatMap((entry,index)=>current[index]===reference[index].accepted?[]:[{name:entry.name,repo:entry.repo,rev:entry.rev,reference:reference[index],rustAccepted:current[index]}]);
  return {count:entries.length,referenceMs,referenceAccepted:reference.filter(result=>result.accepted).length,rustAccepted:current.filter(Boolean).length,agreement:entries.length-differences.length,differences,reference};
}
const report={recordedAt:new Date().toISOString(),referenceVersion:version,scope:'project lint pass/fail for supported default-root inputs; warning text is not a rejection rule',catalog:await compare(corpus),edgeCases:await compare(cases)};
// Persist oracle judgments for offline regression tests, including permissive cases.
writeFileSync('tests/fixtures/lzc-lint-cases.json',JSON.stringify(cases.map((entry,index)=>({...entry,accepted:report.edgeCases.reference[index].accepted})),null,2)+'\n');
writeFileSync(reportPath,JSON.stringify({...report,catalog:{...report.catalog,reference:undefined},edgeCases:{...report.edgeCases,reference:undefined}},null,2)+'\n');
console.log(JSON.stringify({...report,catalog:{...report.catalog,reference:undefined},edgeCases:{...report.edgeCases,reference:undefined}},null,2));
if(report.catalog.differences.length||report.edgeCases.differences.length)process.exitCode=1;
