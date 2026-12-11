// Emit a site index, not a proof that every implicit rule has been inferred.
// node verification/invariants/inventory.mjs > sites.ndjson
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {fileURLToPath} from "node:url";
const cwd=fileURLToPath(new URL("../../",import.meta.url));
const tracked=execFileSync("git",["ls-files","-z","apps","packages","plugins","migrations"],{cwd,encoding:"utf8",maxBuffer:64<<20}).split("\0").filter(Boolean);
const counts={}, files=new Set();
function emit(path,line,kind) {
  counts[kind]=(counts[kind]??0)+1; files.add(path);
  console.log(JSON.stringify({path,line,kind}));
}
let scanned=0;
for(const path of tracked) {
  if(/^(?:apps|packages|plugins)\//.test(path) && /\.[cm]?[jt]sx?$/.test(path) && !/(?:^|\/)(?:dist|build|node_modules|public|fixtures?|tests?)\//.test(path) && !/\.(?:test|spec|d)\.tsx?$/.test(path)) {
    scanned++;
    const source=ts.createSourceFile(path,readFileSync(cwd+path,"utf8"),ts.ScriptTarget.Latest,true);
    function visit(node) {
      const kind=ts.isThrowStatement(node)?"throw"
        :ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&
          ["requireValue","invariant","assert","assertNever"].includes(node.expression.text)
            ?node.expression.text:null;
      if(kind) emit(path,source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,kind);
      ts.forEachChild(node,visit);
    }
    visit(source);
  } else if(/^migrations\/[^/]+\.sql$/.test(path)){
    scanned++;
    // SQL lexeme hits only; not a parser or schema after all migrations.
    const text=readFileSync(cwd+path,"utf8");
    for (const [idx,line] of text.split("\n").entries()) {
      const body=line.replace(/--.*$/,"");
      for(const [kind,pattern] of [["sql-check",/\bCHECK\s*\(/ig],
        ["sql-unique",/\bUNIQUE\b/ig],["sql-reference",/\bREFERENCES\b/ig],
        ["sql-trigger",/\bCREATE\s+(?:CONSTRAINT\s+)?TRIGGER\b/ig]])
        for(const _hit of body.matchAll(pattern)) emit(path,idx+1,kind);
    }
  }
}
console.error(JSON.stringify({scanned,filesWithHits:files.size,counts}));
