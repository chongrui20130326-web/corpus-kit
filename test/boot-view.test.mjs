import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ui/app.js', import.meta.url),'utf8');
const tree = vm.runInNewContext(source.slice(source.indexOf('const TAB_TREE ='),source.indexOf('const viewIn =')) + '\nTAB_TREE');
const bootSource = source.slice(source.indexOf('async function boot()'),source.indexOf('/* ------------------------------ 导入与进度'));
async function refresh(savedView, books = [{id:'book',title:'书籍',scenes:0}], failBook = false) {
  const switched = [];
  const nodes = new Map(); const node = (id) => {if(!nodes.has(id))nodes.set(id,{value:'',innerHTML:'',addEventListener(){}});return nodes.get(id)};
  const context = { TAB_TREE:tree, state:{}, $:node, esc:String, fetch:async()=>({json:async()=>books}), localStorage:{getItem:()=>null},sessionStorage:{getItem:()=>savedView},location:{search:''},URLSearchParams,loadBook:async()=>{if(failBook)throw Error('book load failed')},switchView:(v)=>switched.push(v),pollJobs(){},loadGatewayModels(){} };
  for(const match of bootSource.matchAll(/\b(setup\w+)\(\);/g))context[match[1]]=()=>{};
  try {await vm.runInNewContext('(' + bootSource + ')', context)();} catch(error){if(!failBook)throw error;}
  return switched;
}
test('refresh restores each existing navigation page including clean and number',async()=>{
  const views = new Set(); const collect=(nodes)=>{for(const node of nodes){views.add(node.view);if(node.children)collect(node.children)}};collect(tree);
  for(const view of views) assert.ok((await refresh(view)).includes(view), '未恢复页面：'+view);
});
test('refresh shows a page even with an empty library or a failed book request',async()=>{
  assert.ok((await refresh('clean',[])).includes('clean'));
  assert.ok((await refresh('clean',undefined,true)).includes('clean'));
});
test('refresh falls back to workflow for stale or unknown navigation values',async()=>{
  for(const view of [null,'scenes','cards','does-not-exist'])assert.ok((await refresh(view)).includes('pipeline'));
});
