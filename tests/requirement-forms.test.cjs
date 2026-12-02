const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../apps-script/RequirementForms.js'),'utf8');
const id='11111111-1111-1111-1111-111111111111';
const field=(extra={})=>({id:'company',label:'会社名',type:'text',required:true,enabled:true,options:[],...extra});
function harness(){
 let next=0,admin=true;const props={},files=new Map();
 const iter=items=>{let i=0;return {hasNext:()=>i<items.length,next:()=>items[i++]}};
 const root={getId:()=> 'root',createFile(name,text){const f={id:'file'+(++next),name,text,getId(){return this.id},getName(){return this.name},getBlob(){return {getDataAsString:()=>this.text}},setContent(text){this.text=text;}};files.set(f.id,f);return f;},getFiles:()=>iter([...files.values()]),getFilesByName:name=>iter([...files.values()].filter(f=>f.name===name))};
 const ctx={Date,JSON,console,accumulateSubmittedCompany_(invite,record){invite.companyId='ledger-test';},requireGrantAdmin_(){if(!admin)throw Error('admin');},PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>props[k]=v,getProperties:()=>props})},DriveApp:{createFolder:()=>root,getFolderById:()=>root,getFileById:id=>files.get(id)},Utilities:{getUuid:()=>id},MimeType:{PLAIN_TEXT:'text/plain'},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},materialBatch_:()=>({manifest:{state:'completed'}})};vm.createContext(ctx);vm.runInContext(source,ctx);return {ctx,props,files,setAdmin:x=>admin=x};
}
test('schema fields reject duplicate IDs, bad options, circular or missing conditions',()=>{const {ctx}=harness();for(const fields of [[field(),field()],[field({type:'select'})],[field({condition:{field:'missing',equals:'x'}})],[field({id:'bad-id'})]])assert.throws(()=>ctx.requirementFields_(fields));assert.equal(ctx.requirementFields_([field(),field({id:'birth',label:'生年月日',type:'date'})]).length,2);});
test('answer validation enforces conditional required fields, choices, dates and disabled retention',()=>{const {ctx}=harness();const fields=ctx.requirementFields_([field(),field({id:'branch',label:'支店',condition:{field:'company',equals:'yes'}}),field({id:'old',enabled:false}),field({id:'choice',type:'select',required:false,options:['a','b']}),field({id:'birth',type:'date',required:false})]);assert.throws(()=>ctx.requirementAnswers_(fields,{company:'yes'}));assert.throws(()=>ctx.requirementAnswers_(fields,{company:'no',choice:'z'}));assert.throws(()=>ctx.requirementAnswers_(fields,{company:'no',birth:'2025-02-30'}));const result=ctx.requirementAnswers_(fields,{company:'no',old:'past'});assert(!('old'in result));assert(!('branch'in result));});
test('draft revision conflict and published field removal are rejected',()=>{const {ctx}=harness();let d=ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});assert.equal(d.revision,1);ctx.publishRequirementForm({id,revision:1,scope:'future'});assert.throws(()=>ctx.saveRequirementForm({...d,fields:[]}));assert.throws(()=>ctx.saveRequirementForm({...d,revision:0}));d=ctx.saveRequirementForm({...d,fields:[field({enabled:false})]});assert.equal(d.revision,2);assert.equal(d.published.revision,1);});
test('future publication preserves invitations; pending publication updates only older snapshots',()=>{const {ctx,files}=harness();let d=ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});ctx.publishRequirementForm({id,revision:1,scope:'future'});const base=[...files.values()].find(f=>f.name.includes('-v1-'));const invite={grant:'schema:'+id,requirementBaseId:base.id};d=ctx.saveRequirementForm({...d,fields:[field(),field({id:'birth',label:'生年月日',type:'date'})]});ctx.publishRequirementForm({id,revision:2,scope:'future'});assert.equal(ctx.resolveRequirementSnapshot_(invite).revision,1);ctx.publishRequirementForm({id,revision:2,scope:'pending'});assert.equal(ctx.resolveRequirementSnapshot_(invite).revision,2);});
test('company-only publication validates target and never changes general published form',()=>{const {ctx,props}=harness();let d=ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});ctx.publishRequirementForm({id,revision:1,scope:'future'});d=ctx.saveRequirementForm({...d,fields:[field(),field({id:'birth',label:'生年月日'})]});const key='GRANT_INVITE_'+'a'.repeat(43);props[key]=JSON.stringify({grant:'schema:'+id,expiresAt:Date.now()+100000});ctx.publishRequirementForm({id,revision:2,scope:'company',historyId:key});assert.equal(ctx.getRequirementForm(id).published.revision,1);assert.equal(ctx.resolveRequirementSnapshot_(JSON.parse(props[key])).revision,2);props[key]=JSON.stringify({grant:'schema:'+id,receipt:'submitted',expiresAt:Date.now()+100000});assert.throws(()=>ctx.publishRequirementForm({id,revision:2,scope:'company',historyId:key}));});
test('admin endpoints deny callers before storage, and missing AI configuration fails clearly',()=>{const {ctx,setAdmin}=harness();assert.throws(()=>ctx.analyzeRequirementMaterial({}),/未設定/);setAdmin(false);for(const [fn,arg] of [['listRequirementForms'],['getRequirementForm',id],['saveRequirementForm',{}],['publishRequirementForm',{}],['analyzeRequirementMaterial',{}]])assert.throws(()=>ctx[fn](arg),/admin/);});
test('answer drafts survive definition updates and keep hidden historical values',()=>{const {ctx,files}=harness();let invite={grant:'schema:'+id};ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>{invite=v;};let snapshot={revision:1,fields:[field(),field({id:'birth',label:'生年月日',required:false})]};ctx.resolveRequirementSnapshot_=()=>snapshot;ctx.saveRequirementAnswerDraft({token:'token',revision:1,answers:{company:'テスト会社',birth:'2000-01-01',unknown:'discard'}});snapshot={revision:2,fields:[field(),field({id:'newField',label:'追加項目',required:false})]};assert.throws(()=>ctx.saveRequirementAnswerDraft({token:'token',revision:1,answers:{}}),/更新/);ctx.saveRequirementAnswerDraft({token:'token',revision:2,answers:{company:'テスト会社',newField:'追加回答'}});const stored=JSON.parse(files.get(invite.answerDraftId).text);assert.equal(stored.answers.birth,'2000-01-01');assert.equal(stored.answers.newField,'追加回答');assert(!('unknown'in stored.answers));});
test('submission stores definition and answers once and respects invitation identity',()=>{const {ctx,props,files}=harness();let invite={grant:'schema:'+id,company:'テスト会社',email:'qa@example.test'};ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>{invite=v;};const snapshot={revision:1,title:'テスト',fields:[field()]};ctx.resolveRequirementSnapshot_=()=>snapshot;const folder={getUrl:()=> 'https://drive.google.com/drive/folders/test',createFile(name,text){const file=files.get('record');file.text=text;return file;}};ctx.DriveApp.createFolder=()=>({getId:()=> 'root',createFolder:()=>folder});ctx.DriveApp.getFolderById=()=>({createFolder:()=>folder});props.REQUIREMENT_STORE_ID='root';files.set('record',{getId:()=> 'record',getBlob(){return {getDataAsString:()=>this.text}}});assert.throws(()=>ctx.submitRequirementApplication({inviteToken:'token',revision:1,answersJson:JSON.stringify({company:'長'.repeat(121)})}),/120文字/);const first=ctx.submitRequirementApplication({inviteToken:'token',revision:1,answersJson:JSON.stringify({company:'修正した会社名'})});assert.equal(first.receipt,id);assert.equal(invite.receipt,id);assert.equal(props['REQUIREMENT_RESPONSE_'+id],'record');assert.equal(ctx.submitRequirementApplication({inviteToken:'token',revision:1,answersJson:JSON.stringify({company:'テスト会社'})}).receipt,id);});
test('applicant state refreshes definitions and excludes internal evidence and target metadata',()=>{const {ctx}=harness();ctx.readGrantInvitation_=()=>({grant:'schema:'+id});ctx.readApplicantInvitationPrefill_=()=>({company:'test'});ctx.resolveRequirementSnapshot_=()=>({revision:4,title:'test',year:'R8',fields:[field({source:'private-sample-name',target:'admin-only'})]});const state=ctx.getRequirementApplicantState('token');assert.equal(state.snapshot.revision,4);assert(!('source'in state.snapshot.fields[0]));assert(!('target'in state.snapshot.fields[0]));});
test('schema preview URL changes with saved revision to prevent stale previews',()=>{const {ctx}=harness();ctx.saveRequirementForm({title:'テスト',year:'R8',fields:[field()],batchIds:[]});vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps-script/ApplicantForms.js'),'utf8'),ctx);ctx.ScriptApp={getService:()=>({getUrl:()=> 'https://script.google.com/macros/s/test/exec'})};const result=ctx.getApplicantFormPreview({grant:'schema:'+id});assert(result.url.includes('&preview=1&v=1'));});
test('AI service retries temporary 503 errors with bounded backoff and returns a recovered response',()=>{const {ctx}=harness();const codes=[503,503,200],waits=[];let calls=0;ctx.UrlFetchApp={fetch:()=>({getResponseCode:()=>codes[calls++]})};ctx.Utilities.sleep=ms=>waits.push(ms);const result=ctx.requirementAiFetch_('https://example.test',{});assert(result);assert.equal(calls,3);assert.equal(waits.length,2);assert(waits[0]>=2000&&waits[0]<2500);assert(waits[1]>=4000&&waits[1]<4500);});
test('AI service stops after three unavailable responses and does not retry quota or authorization errors',()=>{for(const code of [503,429,403,400]){const {ctx}=harness();let calls=0;ctx.UrlFetchApp={fetch:()=>{calls++;return {getResponseCode:()=>code}}};ctx.Utilities.sleep=()=>{};assert.throws(()=>ctx.requirementAiFetch_('https://example.test',{}),new RegExp('HTTP '+code));assert.equal(calls,code===503?3:1);}});
test('OpenAI settings never return the key and do not reuse or alter Gemini settings',()=>{const {ctx,props,setAdmin}=harness();props.GEMINI_API_KEY='legacy-key';props.GRANT_AI_MODEL='gemini-test';assert.equal(ctx.getRequirementAiStatus().configured,false);const secret='sk-'+ 'x'.repeat(40);const result=ctx.saveOpenAiRequirementSettings({key:secret,model:'gpt-6.1-terra'});assert.equal(props.OPENAI_API_KEY,secret);assert(!JSON.stringify(result).includes(secret));assert.equal(result.provider,'openai');assert.equal(props.GEMINI_API_KEY,'legacy-key');ctx.saveOpenAiRequirementSettings({key:'',model:'gpt-6.1-terra'});assert.equal(props.OPENAI_API_KEY,secret);assert.throws(()=>ctx.saveOpenAiRequirementSettings({key:'bad',model:'gpt-6.1-terra'}));setAdmin(false);assert.throws(()=>ctx.saveOpenAiRequirementSettings({key:secret}),/admin/);assert.throws(()=>ctx.authorizeGrantAiConnection(),/admin/);});
test('Responses payload supports PDF and Office with strict schema and no stored response',()=>{const {ctx}=harness();ctx.Utilities.base64Encode=()=> 'ZmFrZQ==';for(const extension of ['pdf','docx','xlsx']){const body=ctx.openAiRequirementPayload_({name:'sample.'+extension,role:'blank',documentTitle:'様式'},{getBytes:()=>[1]},'gpt-6.1-terra');assert.equal(body.store,false);assert.equal(body.model,'gpt-6.1-terra');assert.equal(body.text.format.strict,true);assert.equal(body.input[0].content[1].filename,'sample.'+extension);assert(body.input[0].content[1].file_data.startsWith('data:application/'));assert(!JSON.stringify(body).includes('GEMINI'));}});
test('Responses parser rejects incomplete and refusal output and validates returned fields',()=>{const {ctx}=harness();assert.throws(()=>ctx.parseOpenAiRequirements_(JSON.stringify({status:'incomplete',output:[]})),/完了/);assert.throws(()=>ctx.parseOpenAiRequirements_(JSON.stringify({status:'completed',output:[{content:[{type:'refusal'}]}]})),/拒否/);const result=ctx.parseOpenAiRequirements_(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({fields:[field()],warnings:['図形は原本確認']})}]}]}));assert.equal(result.fields[0].label,'会社名');assert.equal(result.warnings[0],'図形は原本確認');});
test('material analysis requires explicit OpenAI consent and only calls api.openai.com',()=>{const {ctx}=harness();ctx.saveOpenAiRequirementSettings({key:'sk-'+ 'x'.repeat(40),model:'gpt-6.1-terra'});let calls=0;ctx.materialBatch_=()=>({manifest:{state:'completed',files:[{fileId:'material',name:'sample.pdf',role:'blank',documentTitle:'様式'}]}});ctx.DriveApp.getFileById=()=>({getBlob:()=>({getBytes:()=>[37,80,68,70]})});ctx.Utilities.base64Encode=()=> 'ZmFrZQ==';ctx.UrlFetchApp={fetch:(url,options)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');assert(options.headers.Authorization.startsWith('Bearer sk-'));assert(!options.headers['x-goog-api-key']);return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({fields:[field()],warnings:[]})}]}]})};}};assert.throws(()=>ctx.analyzeRequirementMaterial({batchId:'batch',index:0,consent:true}),/OpenAI/);assert.equal(calls,0);const result=ctx.analyzeRequirementMaterial({batchId:'batch',index:0,consent:true,provider:'openai'});assert.equal(calls,1);assert.equal(result.provider,'openai');assert(result.fields[0].source.includes('sample.pdf'));});

test('Word submission validates document format and preserves extensions',()=>{
 const {ctx}=harness();const f=field({type:'file_word'});
 assert.equal(ctx.requirementFields_([f])[0].type,'file_word');
 const blob=name=>({getName:()=>name,copyBlob(){return this},setContentType(){return this}});
 ctx.Utilities.unzip=()=>['[Content_Types].xml','word/document.xml'].map(name=>({getName:()=>name}));
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.docx'),[80,75,3,4]),'docx');
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.doc'),[208,207,17,224,161,177,26,225]),'doc');
 ctx.Utilities.unzip=()=>[{getName:()=> 'xl/workbook.xml'}];
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('renamed.docx'),[80,75,3,4]));
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('test.pdf'),[37,80,68,70,45]));
 assert.throws(()=>ctx.requirementUploadExtension_(field({type:'file'}),blob('test.docx'),[80,75,3,4]));
 assert.equal(ctx.requirementUploadExtension_(field({type:'file'}),blob('test.pdf'),[37,80,68,70,45]),'pdf');
});

test('field stages persist multiple selections, allow empty selection and default older fields',()=>{const {ctx}=harness();assert.equal(ctx.requirementFields_([field()])[0].stages.join(','),'application');assert.equal(ctx.requirementFields_([field({stages:['application','results']})])[0].stages.join(','),'application,results');assert.equal(ctx.requirementFields_([field({stages:[]})])[0].stages.length,0);assert.throws(()=>ctx.requirementFields_([field({stages:['unknown']})]));let d=ctx.saveRequirementForm({title:'test',year:'R8',fields:[field({stages:['implementation','results']})],batchIds:[]});assert.equal(ctx.getRequirementForm(d.id).fields[0].stages.join(','),'implementation,results');});

test('preview layout saves order and reversible removal without publishing, rejects stale or incomplete changes',()=>{
 const {ctx}=harness();const d=ctx.saveRequirementForm({title:'test',year:'R8',fields:[field(),field({id:'address',label:'住所'})],batchIds:[]});
 ctx.publishRequirementForm({id:d.id,revision:1,scope:'future'});
 const input={id:d.id,revision:1,order:['address','company'],disabled:['company']};
 assert.equal(ctx.saveRequirementPreviewLayout(input).revision,2);
 const saved=ctx.getRequirementForm(d.id);assert.equal(saved.fields[0].id,'address');assert.equal(saved.fields[1].enabled,false);assert.equal(saved.published.fields[0].id,'company');assert.equal(saved.published.fields[0].enabled,true);
 assert.throws(()=>ctx.saveRequirementPreviewLayout(input));
 assert.throws(()=>ctx.saveRequirementPreviewLayout({...input,revision:2,order:['company']}));
 ctx.saveRequirementPreviewLayout({...input,revision:2,disabled:[]});assert.equal(ctx.getRequirementForm(d.id).fields[1].enabled,true);
});

test('API-free basic workflow requires admin and completed materials and returns editable starting fields',()=>{
 const {ctx}=harness();ctx.materialBatch_=()=>({manifest:{state:'completed',grant:'',files:[{role:'guidelines'},{role:'sample',documentTitle:'組織図'},{role:'blank',documentTitle:'組織図'},{role:'sample',documentTitle:'削除済み',deletedAt:'now'}]}});
 const result=ctx.getBasicRequirementFields('batch');assert(result.fields.some(f=>f.id==='company'));assert.equal(result.fields.filter(f=>f.label==='組織図').length,1);assert(!result.fields.some(f=>f.label==='削除済み'));assert(result.message.includes('本文は解析していません'));
 ctx.materialBatch_=()=>({manifest:{state:'uploading'}});assert.throws(()=>ctx.getBasicRequirementFields('batch'));
 ctx.requireGrantAdmin_=()=>{throw Error('denied')};assert.throws(()=>ctx.getBasicRequirementFields('batch'),/denied/);
});

test('Excel submission accepts spreadsheets and rejects renamed Word documents',()=>{
 const {ctx}=harness(),f=field({type:'file_excel'}),blob=name=>({getName:()=>name,copyBlob(){return this},setContentType(){return this}});
 assert.equal(ctx.requirementFields_([f])[0].type,'file_excel');
 ctx.Utilities.unzip=()=>['[Content_Types].xml','xl/workbook.xml'].map(name=>({getName:()=>name}));
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.xlsx'),[80,75,3,4]),'xlsx');
 assert.equal(ctx.requirementUploadExtension_(f,blob('test.xls'),[208,207,17,224,161,177,26,225]),'xls');
 ctx.Utilities.unzip=()=>['[Content_Types].xml','word/document.xml'].map(name=>({getName:()=>name}));
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('renamed.xlsx'),[80,75,3,4]));
 assert.throws(()=>ctx.requirementUploadExtension_(f,blob('test.doc'),[208,207,17,224,161,177,26,225]));
});

test('removed fields retain identity but cannot be enabled or staged',()=>{const {ctx}=harness();const f=ctx.requirementFields_([field({removed:true,enabled:true,stages:['application']})])[0];assert.equal(f.removed,true);assert.equal(f.enabled,false);assert.equal(f.stages.length,0);});



test('resubmission updates one response and folder, retains attachments, rejects stale writes and retries safely',()=>{
 const {ctx,props,files}=harness();let invite={grant:'schema:'+id,company:'会社',email:'qa@example.test'},folders=0,next=0;const ledger=[];
 const iter=items=>{let i=0;return {hasNext:()=>i<items.length,next:()=>items[i++]}};
 const folder={getId:()=> 'submission',getUrl:()=> 'https://drive.google.com/drive/folders/submission',isTrashed:()=>false,
 createFile(name,text){if(typeof name==='object'){text=name.bytes;name=name.name;}const file={id:'submission-file-'+(++next),name,text,trashed:false,getId(){return this.id},getName(){return this.name},getSize(){return this.text.length},isTrashed(){return this.trashed},setTrashed(v){this.trashed=v},setName(v){this.name=v},setContent(v){this.text=v},getBlob(){return {getDataAsString:()=>this.text}}};files.set(file.id,file);return file;},
 getFilesByName:name=>iter([...files.values()].filter(f=>!f.trashed&&f.name===name))};
 ctx.DriveApp.getFolderById=key=>key==='submission'?folder:{createFolder(){folders++;return folder}};props.GRANT_SUBMISSION_FOLDER_ID='destination';
 ctx.readGrantInvitation_=()=>({...invite});ctx.writeGrantInvitation_=(_,v)=>{invite=v};ctx.accumulateSubmittedCompany_=(_,r)=>ledger.push(r);
 const snapshot={revision:1,title:'助成金',fields:[field(),field({id:'doc',label:'書類',type:'file'}),field({id:'keep',label:'別紙',type:'file'})]};ctx.resolveRequirementSnapshot_=()=>snapshot;
 const blob=()=>({bytes:[37,80,68,70,45],name:'source.pdf',getName(){return this.name},getBytes(){return this.bytes},setName(v){this.name=v;return this},copyBlob(){return blob()}});
 const submit=(version,request,company,uploads={})=>ctx.submitRequirementApplication({inviteToken:'token',revision:1,submissionVersion:version,submissionRequestId:request,answersJson:JSON.stringify({company}),...uploads});
 const first=submit(0,'first','初回',{upload_doc:blob(),upload_keep:blob()});const jsonId=props['REQUIREMENT_RESPONSE_'+id],originalDoc=JSON.parse(files.get(jsonId).text).documents.doc.fileId;
 const second=submit(1,'second','更新',{upload_doc:blob()});assert.equal(first.receipt,second.receipt);assert.equal(folders,1);assert.equal(second.submissionVersion,2);assert.equal(props['REQUIREMENT_RESPONSE_'+id],jsonId);assert.equal(JSON.parse(files.get(jsonId).text).values.company,'更新');assert.equal(files.get(originalDoc).trashed,true);assert.equal([...files.values()].filter(f=>!f.trashed&&f.name==='書類.pdf').length,1);assert.equal([...files.values()].filter(f=>!f.trashed&&f.name==='別紙.pdf').length,1);assert.equal([...files.values()].filter(f=>!f.trashed&&f.name==='入力内容.json').length,1);assert.equal(ledger.length,2);assert.notEqual(ledger[0].receipt,ledger[1].receipt);
 assert.equal(submit(1,'second','重複').submissionVersion,2);assert.equal(ledger.length,2);assert.throws(()=>submit(1,'stale','古い画面'),/別の画面/);
 ctx.readApplicantInvitationPrefill_=()=>({company:'初期'});assert.equal(ctx.requirementApplicantValues_(invite).company,'更新');
 invite.answerDraftId='draft';files.set('draft',{getBlob:()=>({getDataAsString:()=>JSON.stringify({updatedAt:'2000-01-01',answers:{company:'古い下書き'}})})});assert.equal(ctx.requirementApplicantValues_(invite).company,'更新');
});

test('failed attachment replacement restores prior files',()=>{
 const {ctx,files}=harness();const old={getId:()=> 'old',isTrashed:()=>false,trashed:false,setTrashed(v){this.trashed=v}};files.set('old',old);const created={getId:()=> 'new',trashed:false,setTrashed(v){this.trashed=v},setName(){throw Error('rename failed')}};
 const folder={createFile:()=>created,getFilesByName:()=>({hasNext:()=>false})};assert.throws(()=>ctx.replaceGrantSubmissionFiles_(folder,[{key:'doc',name:'書類.pdf',blob:{setName(){return this}},previous:{fileId:'old'}}]),/rename failed/);assert.equal(old.trashed,false);assert.equal(created.trashed,true);
});



test('free guideline extraction uses only matching text and never calls paid AI',()=>{
 const {ctx}=harness();ctx.UrlFetchApp={fetch(){throw Error('network must not be called for pasted text')}};
 const result=ctx.analyzeGuidelineWithoutPaidAi({text:'申請書には企業名と住所を記入します。誓約書を提出してください。事業計画書は対象者のみ提出。説明の記載です。'});
 assert.equal(result.provider,'rules');assert.equal(result.paidAiUsed,false);assert(result.fields.some(f=>f.id==='company'));assert(result.fields.some(f=>f.label==='誓約書'));assert(result.fields.every(f=>f.required===false));assert(!result.fields.some(f=>f.id==='email'));assert.throws(()=>ctx.guidelineFieldsFromText_('短い'));
});
test('free PDF extraction contacts only Google and trashes temporary converted document',()=>{
 const {ctx}=harness();let trashed=false;ctx.ScriptApp={getOAuthToken:()=> 'token'};ctx.DriveApp.getFileById=()=>({setTrashed(v){trashed=v}});let requests=0;
 ctx.UrlFetchApp={fetch(url){assert(url.startsWith('https://www.googleapis.com/drive/'));requests++;return requests===1?{getResponseCode:()=>200,getContentText:()=>JSON.stringify({id:'temporary',mimeType:'application/vnd.google-apps.document'})}:{getResponseCode:()=>200,getContentText:()=> '募集要項には企業名と住所と誓約書の提出についての説明が記載されています。'};}};
 assert(ctx.guidelineDriveText_('pdf-id').includes('企業名'));assert.equal(requests,2);assert.equal(trashed,true);
 ctx.UrlFetchApp={fetch(){return {getResponseCode:()=>403}}};assert.throws(()=>ctx.guidelineDriveText_('pdf-id'),/貼り付け/);
});

test('free guideline rules classify application, results and shared documents from section context',()=>{
 const {ctx}=harness();const r=ctx.guidelineFieldsFromText_('申請に必要な書類\n企業名を記入します。\n申請書と誓約書を提出してください。\n実績報告に必要な書類\n企業名を記入します。\n実績報告書と誓約書を提出してください。\n実施状況を確認できる資料を提出してください。');
 assert.deepEqual(Array.from(r.fields.find(f=>f.id==='company').stages),['application','results']);assert.deepEqual(Array.from(r.fields.find(f=>f.id==='document_applicationForm').stages),['application']);assert.deepEqual(Array.from(r.fields.find(f=>f.id==='document_resultsReport').stages),['results']);assert(r.fields.find(f=>f.id==='document_pledge').stages.includes('results'));
});

test('reviewed FY2026 workation corporate profile returns exactly ten application documents in agreed order',()=>{
 const {ctx}=harness();const text='令和８年度\nワーケーション勤務\n導入奨励金\n１ 支給申請 提出書類一覧表\n申請書、事業所一覧、誓約書、雇用保険関係書類、労働条件通知書、就業規則、テレワークに関する規定、会社案内、履歴事項全部証明書、納税証明書\n個人事業主の開業届、住民票記載事項証明書、委任状、水道光熱費の領収書\n２ 実績報告 提出書類一覧表';
 const result=ctx.guidelineFieldsFromText_(text),application=result.fields.filter(f=>f.stages.includes('application')),reports=result.fields.filter(f=>f.stages.includes('results'));
 assert.equal(application.length,10);assert.deepEqual(Array.from(application,f=>f.id),['document_applicationForm','document_officeList','document_pledge','document_employmentInsurance','document_employmentContract','document_workRules','document_teleworkRules','document_companyGuide','document_registry','document_taxCertificate']);assert(application.every(f=>f.type==='file'));assert(!application.some(f=>/個人|委任状|水道|所在地確認/.test(f.label)));assert.equal(application[4].required,false);assert.equal(application[5].required,false);assert.equal(application[6].required,false);assert.equal(reports.length,7);assert(reports.some(f=>f.id==='document_resultsOfficeList'));assert(!reports.some(f=>f.id==='document_applicationForm'));assert(!result.fields.some(f=>f.id==='bankAccount'));
 const other=ctx.guidelineFieldsFromText_('別の助成金の募集要項です。申請書には企業名と住所を記載してください。説明を確認してください。');assert(other.fields.some(f=>f.id==='company'));assert(other.fields.filter(f=>f.type==='file').length<10);
});


test('inline preview authorizes administrators, preserves stage and never renders an invitation',()=>{
 const {ctx,setAdmin}=harness();let params;ctx.requirementPage_=input=>{params=input;return {getContent:()=>'<html>rendered preview</html>'}};
 const result=ctx.getRequirementInlinePreview({grant:'schema:'+id,stage:'results'});assert.equal(result.html,'<html>rendered preview</html>');assert.equal(params.stage,'results');assert.equal(params.preview,'1');assert(!params.invite);assert.throws(()=>ctx.getRequirementInlinePreview({grant:'schema:'+id,stage:'invalid'}));setAdmin(false);assert.throws(()=>ctx.getRequirementInlinePreview({grant:'schema:'+id,stage:'results'}),/admin/);
});
