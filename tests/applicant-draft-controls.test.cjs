const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function page(preview,snapshotExtra={},initialExtra={}){
 const nodes=new Map(),timers=new Map();let next=0,saveCalls=0,pending;
 const el=tag=>{let value='';const node={tagName:tag.toUpperCase(),style:{},children:[],replaceChildren(...x){this.children=x},append(...x){this.children.push(...x)},add(x){this.children.push(x)},events:{},addEventListener(name,fn){this.events[name]=fn;},setAttribute(){}};Object.defineProperty(node,'value',{get:()=>value,set(v){value=v;if(node.type==='file'&&v==='')node.files=[];}});return node;};
 const get=id=>{if(!nodes.has(id))nodes.set(id,el('div'));return nodes.get(id);};
 get('answers').elements={inviteToken:{},revision:{},answersJson:{},removedDocumentsJson:{}};
 const initial={preview,submitted:false,token:'test-token',values:{},...initialExtra,snapshot:{revision:1,title:'test',year:'R8',fields:[],...snapshotExtra}};
 const run=()=>{let ok,fail;return new Proxy({withSuccessHandler(fn){ok=fn;return this},withFailureHandler(fn){fail=fn;return this}},{get(target,name){if(name in target)return target[name];return input=>{if(name==='getRequirementApplicantState')ok(initial);else if(name==='saveRequirementFormDraft'){saveCalls++;pending={ok,fail,input};}};}});};
 const api={};Object.defineProperty(api,'run',{get:run});
 const history={};const ctx={confirm:()=>true,localStorage:{getItem:k=>history[k]||null,setItem:(k,v)=>history[k]=v,removeItem:k=>delete history[k]},window:{addEventListener(){}},document:{getElementById:get,createElement:el},google:{script:api},Option:function(){},setTimeout(fn,ms){const id=++next;timers.set(id,{fn,ms});return id;},clearTimeout(id){timers.delete(id);}};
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
test('office rows restore, add, total, remove and serialize into manual drafts',()=>{
 const saved=JSON.stringify([{name:'東京支店',address:'東京都',workers:3}]),p=page(false,{fields:[{id:'office',label:'都内事業所',type:'office_list',enabled:true,officeMaxRows:20}]},{values:{office:saved}});
 const row=p.get('fields').children[0],hidden=row.children[1],rows=row.children[3],add=row.children[4],total=row.children[5];
 assert.equal(rows.children.length,1);assert.equal(total.textContent,'労働者数の合計：3人');
 add.onclick();assert.equal(JSON.parse(hidden.value).length,2);
 const second=rows.children[1];for(const [index,value]of [[1,'第二支店'],[2,'大阪府'],[3,'5']]){const input=second.children[index].children[1];input.value=value;input.events.input();}
 assert.equal(total.textContent,'労働者数の合計：8人');
 p.get('save-draft-top').onclick();assert.equal(JSON.parse(JSON.parse(p.get('answers').elements.answersJson.value).office).length,2);
 rows.children[0].children[4].onclick();assert.equal(total.textContent,'労働者数の合計：5人');
});
test('office section renders as a single frame while keeping saved values and field names',()=>{
 const fields=[{id:'head',label:'登記上の本店所在地',type:'text',enabled:true,officeSection:true},{id:'same',label:'本店と同じ',type:'checkbox',enabled:true,officeSection:true,sameAsHeadOffice:true}];
 const p=page(false,{fields},{values:{head:'東京都江東区',same:'true'}}),root=p.get('fields');assert.equal(root.children.length,1);
 const group=root.children[0];assert.equal(group.children[0].textContent,'本店・事業所情報');assert.equal(group.children[1].children[1].value,'東京都江東区');assert.equal(group.children[2].children[1].checked,true);
 p.get('save-draft-top').onclick();assert.equal(JSON.parse(p.get('answers').elements.answersJson.value).head,'東京都江東区');
});
test('worker counts are three dropdowns in one row and preserve saved and large values',()=>{
 const fields=['total','male','female'].map((role,index)=>({id:role,label:role,type:'number',enabled:true,officeSection:true,genderRole:role,genderTotalField:'total',required:true}));
 const p=page(false,{fields},{values:{total:'3',male:'2',female:'1'}}),group=p.get('fields').children[0],line=group.children[1];assert.equal(line.children.length,3);assert(line.style.cssText.includes('repeat(3'));
 const male=line.children[1].children[3];assert.equal(male.tagName,'SELECT');assert.equal(male.value,'2');male.value='1';male.events.change();p.get('save-draft-top').onclick();assert.equal(JSON.parse(p.get('answers').elements.answersJson.value).male,'1');
 male.value='custom';male.events.change();const custom=line.children[1].children[4];custom.value='1200';custom.events.input();assert.equal(line.children[1].children[1].value,'1200');
});

test('replacement hides old filename and deletion can be undone before explicit save',()=>{
 const fields=[{id:'doc',label:'提出書類',type:'file',enabled:true,required:true}],p=page(false,{fields},{savedFiles:['doc'],savedDocuments:{doc:{name:'old.pdf',draft:true,size:100}}}),row=p.get('fields').children[0],status=row.children[3];
 row.children[4].onclick();assert(!status.textContent.includes('old.pdf'));row.children[5].onclick();assert(status.textContent.includes('old.pdf'));
 row.children[6].onclick();assert(status.textContent.includes('削除予定'));assert.equal(row.children[1].required,true);row.children[7].onclick();assert(status.textContent.includes('old.pdf'));
 row.children[6].onclick();p.get('save-draft-top').onclick();assert.equal(p.get('answers').elements.removedDocumentsJson.value,'["doc"]');
 p.pending().ok({savedFiles:[],savedDocuments:{}});assert(!status.textContent.includes('old.pdf'));assert.equal(row.children[6].hidden,true);assert.equal(row.children[1].required,true);
});
test('applicant email is editable and included in manual drafts',()=>{
 const p=page(false,{fields:[{id:'email',label:'メールアドレス',type:'email',enabled:true}]},{values:{email:'original@example.test'}}),input=p.get('fields').children[0].children[1];
 assert.notEqual(input.readOnly,true);input.value='changed@example.test';input.events.input();p.get('save-draft-top').onclick();assert.equal(JSON.parse(p.get('answers').elements.answersJson.value).email,'changed@example.test');
});
test('employee names and roles restore and support row addition deletion and manual saving',()=>{
 const fields=[{id:'staff',label:'従業員情報',type:'employee_list',enabled:true}],p=page(false,{fields},{values:{staff:JSON.stringify([{name:'山田 太郎',position:'部長'}])}}),wrap=p.get('fields').children[0].children[2],list=wrap.children[3],add=wrap.children[4];
 assert.equal(list.children[0].children[1].children[1].value,'山田 太郎');assert.equal(list.children[0].children[2].children[1].value,'部長');
 add.onclick();const second=list.children[1];second.children[1].children[1].value='佐藤 花子';second.children[1].children[1].events.input();second.children[2].children[1].value='役職なし';second.children[2].children[1].events.input();
 p.get('save-draft-top').onclick();assert.equal(JSON.parse(JSON.parse(p.get('answers').elements.answersJson.value).staff).length,2);
 list.children[0].children[3].onclick();assert.equal(JSON.parse(wrap.children[1].value)[0].name,'佐藤 花子');
});
test('employee counts precede names and retain saved values after moving from office information',()=>{
 const fields=[{id:'staff',label:'従業員名・役職',type:'employee_list',enabled:true},{id:'address',label:'登記上の本店所在地',type:'text',enabled:true,officeSection:true},{id:'total',label:'登記上の本店の労働者数',type:'number',enabled:true,officeSection:true,genderRole:'total'},{id:'male',label:'男性',type:'number',enabled:true,officeSection:true,genderRole:'male',genderTotalField:'total'},{id:'female',label:'女性',type:'number',enabled:true,officeSection:true,genderRole:'female',genderTotalField:'total'}];
 const p=page(false,{fields},{values:{total:'3',male:'2',female:'1',address:'東京都',staff:'[{"name":"山田","position":"部長"}]'}}),groups=p.get('fields').children;
 assert.equal(groups[0].children[0].textContent,'従業員情報');assert.equal(groups[1].children[0].textContent,'本店・事業所情報');assert.equal(groups[0].children[1].children.length,3);assert.equal(groups[1].children.length,2);
 p.get('save-draft-top').onclick();const saved=JSON.parse(p.get('answers').elements.answersJson.value);assert.equal(saved.total,'3');assert.equal(saved.male,'2');assert.equal(saved.female,'1');assert.equal(JSON.parse(saved.staff)[0].name,'山田');
});
