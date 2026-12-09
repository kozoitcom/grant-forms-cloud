const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function page(preview,snapshotExtra={},initialExtra={}){
 const nodes=new Map(),timers=new Map();let next=0,saveCalls=0,pending;
 const el=tag=>{let value='';const node={tagName:tag.toUpperCase(),style:{},children:[],replaceChildren(...x){this.children=x},append(...x){this.children.push(...x)},add(x){this.children.push(x)},events:{},addEventListener(name,fn){this.events[name]=fn;},setAttribute(){}};Object.defineProperty(node,'value',{get:()=>value,set(v){value=v;if(node.type==='file'&&v==='')node.files=[];}});return node;};
 const get=id=>{if(!nodes.has(id))nodes.set(id,el('div'));return nodes.get(id);};
 get('answers').elements={inviteToken:{},revision:{},answersJson:{}};
 const initial={preview,submitted:false,token:'test-token',values:{},...initialExtra,snapshot:{revision:1,title:'test',year:'R8',fields:[],...snapshotExtra}};
 const run=()=>{let ok,fail;return new Proxy({withSuccessHandler(fn){ok=fn;return this},withFailureHandler(fn){fail=fn;return this}},{get(target,name){if(name in target)return target[name];return input=>{if(name==='getRequirementApplicantState')ok(initial);else if(name==='saveRequirementFormDraft'){saveCalls++;pending={ok,fail,input};}};}});};
 const api={};Object.defineProperty(api,'run',{get:run});
 const history={};const ctx={localStorage:{getItem:k=>history[k]||null,setItem:(k,v)=>history[k]=v,removeItem:k=>delete history[k]},window:{addEventListener(){}},document:{getElementById:get,createElement:el},google:{script:api},Option:function(){},setTimeout(fn,ms){const id=++next;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
 vm.createContext(ctx);const html=fs.readFileSync(path.join(__dirname,'../apps-script/RequirementApplicant.html'),'utf8');const script=html.match(/<script>([\s\S]*?)<\/script>/)[1].replace('<?!= initial ?>',JSON.stringify(initial));vm.runInContext(script,ctx);
 return {ctx,history,get,timers,calls:()=>saveCalls,pending:()=>pending};
}
test('preview explains why temporary save is disabled and never sends answers',()=>{const p=page(true);assert(p.get('save-draft-top').disabled);assert(p.get('save-draft-top').textContent.includes('プレビュー'));assert.equal(p.get('save-draft-top').style.cursor,'not-allowed');p.get('save-draft-top').onclick();assert.equal(p.calls(),0);});
test('applicant draft controls recover after timeout and after save error',()=>{const p=page(false);assert.equal(p.get('save-draft-top').disabled,false);p.get('save-draft-top').onclick();assert.equal(p.calls(),1);assert(p.get('save-draft-top').disabled);p.get('save-draft-top').onclick();assert.equal(p.calls(),1);const timeout=[...p.timers.values()].find(t=>t.ms===45000);timeout.fn();assert.equal(p.get('save-draft-top').disabled,false);assert(p.get('draft-status').textContent.includes('入力内容は画面に残っています'));p.get('save-draft-top').onclick();p.pending().fail({message:'test failure'});assert.equal(p.get('save-draft-bottom').disabled,false);p.get('save-draft-bottom').onclick();p.pending().ok({savedFiles:[],savedDocuments:{}});assert(p.get('draft-status').textContent.includes('一時保存しました'));});

test('heading displays fiscal year once even if title repeats it',()=>{const p=page(true,{year:'令和8年度',title:'令和8年度 令和8年度 女性活躍情報公開促進奨励金'});assert.equal(p.get('title').textContent,'令和8年度 女性活躍情報公開促進奨励金');});
test('company field can be corrected by applicant',()=>{const p=page(false,{fields:[{id:'company',label:'会社名',type:'text',enabled:true}]});const input=p.get('fields').children[0].children[1];assert.notEqual(input.readOnly,true);assert.equal(input.maxLength,120);});

test('typing does not auto-save and explicit click saves current input',()=>{const p=page(false,{fields:[{id:'company',label:'会社名',type:'text',enabled:true}]});const input=p.get('fields').children[0].children[1];input.value='手動保存の会社';input.events.input();input.events.change();assert.equal(p.calls(),0);assert.equal(p.timers.size,0);assert(p.get('draft-status').textContent.includes('未保存'));p.get('save-draft-top').onclick();assert.equal(p.calls(),1);p.pending().ok({savedFiles:[],savedDocuments:{}});assert(p.get('draft-status').textContent.includes('一時保存しました'));});



test('saved attachments reappear by name and do not require reattachment after reopening',()=>{
 const fields=[{id:'doc',label:'提出書類',type:'file',enabled:true,required:true}],metadata={name:'saved.pdf',size:100,draft:true};
 const p=page(false,{fields},{savedFiles:['doc'],savedDocuments:{doc:metadata}}),row=p.get('fields').children[0],input=row.children[1],status=row.children[3],replace=row.children[4];
 assert.equal(input.hidden,true);assert.equal(input.required,false);assert(status.textContent.includes('saved.pdf'));replace.onclick();assert.equal(input.hidden,false);
 input.files=[{name:'replacement.pdf',size:200}];input.value='C:\\fakepath\\replacement.pdf';input.events.change();p.get('save-draft-top').onclick();assert.equal(p.pending().input,p.get('answers'));assert([...p.timers.values()].some(t=>t.ms===180000));assert.equal(p.get('submit').disabled,true);
 p.pending().ok({savedFiles:['doc'],savedDocuments:{doc:{name:'replacement.pdf',size:200,draft:true}}});assert(status.textContent.includes('replacement.pdf'));assert.equal(input.hidden,true);assert.equal(p.get('submit').disabled,false);
 const reopened=page(false,{fields},{savedFiles:['doc'],savedDocuments:{doc:{name:'replacement.pdf',size:200,draft:true}}});assert(reopened.get('fields').children[0].children[3].textContent.includes('replacement.pdf'));assert.equal(reopened.get('fields').children[0].children[1].required,false);
});


test('saved company values become local suggestions and can be cleared without changing answers',()=>{
 const p=page(false,{fields:[{id:'company',label:'会社名',type:'text',enabled:true}]});
 const input=p.get('fields').children[0].children[1];input.value='会社A';p.get('save-draft-top').onclick();p.pending().ok({savedFiles:[],savedDocuments:{}});
 assert(p.history['grant-forms-input-history-v1'].includes('会社A'));
 assert.equal(p.get('history_company').children[0].value,'会社A');
 assert.equal(p.ctx.historyFieldKey({type:'text',label:'法人番号'}),'');
 assert.equal(p.ctx.historyFieldKey({type:'text',label:'企業名'}),'company');
 p.get('clear-input-history').onclick();assert.equal(p.get('history_company').children.length,0);assert.equal(input.value,'会社A');
});
