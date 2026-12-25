import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const root = path.dirname(fileURLToPath(import.meta.url));
const work = fs.mkdtempSync(path.join(root, 'scratch-'));
const join = (...args) => path.join(work, ...args);
const read = p => fs.readFileSync(p, 'utf8');
const json = p => JSON.parse(read(p));
const write = (p,x) => fs.writeFileSync(p,typeof x==='string'?x:JSON.stringify(x,null,2)+'\n');
const home = join('house');
const env = { ...process.env, HOME:home, USERPROFILE:home, XDG_CONFIG_HOME:home, APPDATA:home, LOCALAPPDATA:home };
const bin = (tool,filename) => path.join(root,'node_modules/@knolo',tool,'bin',filename+'.mjs');
const cli = bin('cli','knolo'), box = bin('box','knolo-box'), mcp = bin('mcp','knolo-mcp');
const exec = (script,...args)=>execFileSync(process.execPath,[script,...args],{env,cwd:work,timeout:25000,encoding:'utf8',windowsHide:true});
const rules = json(path.join(root,'rules.json'));
assert.deepEqual(rules.map(x=>x.id),['balance','bounds','returns','triage']);
const conf = join('config.json');
const image = join('export','skills.v5');
const policy = join('policy.json');
const sha256 = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function compile(){
  for(const d of [home,join('empty'),join('cards'),join('export')]) fs.mkdirSync(d);
  for(const {id,rule} of rules){
    assert.match(id,/^[a-z]+$/);
    fs.mkdirSync(join('cards',id));
    write(join('cards',id,'SKILL.md'),'# '+id+'\n\n'+rule+'\n');
  }
  exec(box,'init','--config',conf,'--skills',join('cards'),'--managed-skills',join('empty'),
       '--memory',join('empty'),'--transcripts',join('empty'),'--agent','publisher');
  exec(box,'build','--config',conf);
  exec(box,'export','--config',conf,'--out',join('export'),'--license','Apache-2.0');
  fs.copyFileSync(join('house','.knolo','box','policy.json'),policy);
  console.log('Built and exported four public rule cards');
}
const cfg=join('mount.json'), audit=join('audit');
function connect() {
  const child=spawn(process.execPath,[mcp,'--config',cfg],{cwd:work,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const reader=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  let n=0,log='';
  child.stderr.on('data',b=>{log+=b.toString().slice(-2048)});
  function send(message){child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n')}
  async function rpc(method,params){
    const id=++n;
    send({id,method,params});
    const timer=setTimeout(()=>child.kill(),15000);
    try{
      for(;;){
        const {done,value}=await reader.next();
        if(done)throw Error('MCP stopped '+log);
        const m=JSON.parse(value);
        if(m.id!==id)continue;
        assert(!m.error,JSON.stringify(m.error));
        assert(!m.result.isError,JSON.stringify(m.result.content));
        return m.result;
      }
    }finally{clearTimeout(timer)}
  }
  return {
    async start(){
      await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'papertrail',version:'1.0.0'}});
      send({method:'notifications/initialized',params:{}});
    },
    async tool(name,args={}){
      const r=await rpc('tools/call',{name,arguments:args});
      return r.structuredContent??JSON.parse(r.content[0].text);
    },
    async close(){
      if(child.exitCode!==null||child.signalCode)return;
      const stopped=new Promise(resolve=>child.once('close',resolve));
      child.stdin.end();
      const t=setTimeout(()=>child.kill(),1500);
      await stopped;clearTimeout(t);
    }
  }
}
async function replay(){
  const publish = process.argv.includes('--build');
  if(publish) compile();
  else{
    fs.mkdirSync(home);fs.mkdirSync(join('export'));
    for(const p of [image,policy])fs.copyFileSync(path.join(root,path.basename(p)),p);
  }
  const checked=JSON.parse(exec(cli,'verify',image));
  assert.equal(checked.verified,true);
  const {stateRoot}=checked;
  const pin = {sha256:sha256(image),stateRoot};
  if(!publish)assert.deepEqual(pin,json(path.join(root,'pin.json')));
  console.log(pin);
  const verification={pin,queries:{}};
  const portable=[image,policy];
  exec(cli,'mount','add','sha256:'+pin.sha256,'--config',cfg,'--id','papertrail','--agent','reviewer','--path',image,'--audit-dir',audit,'--policy',policy);
  const peer=connect();
  try{
    await peer.start();
    const tools=await peer.tool('knolo_verify');
    assert.equal(tools.results.length,1);
    assert.equal(tools.results[0].valid,true);
    assert.equal(tools.results[0].byteSha256,pin.sha256);
    assert.equal(tools.results[0].stateRoot,pin.stateRoot);
    for(const {id,query,rule} of rules){
      const data=await peer.tool('knolo_search',{query});
      assert.equal(data.hits.length,1);
      const hit=data.hits[0];
      const {imageId,objectId}=hit;
      assert.equal(hit.stateRoot,stateRoot);
      assert.equal(imageId,'papertrail');
      const retrieved=await peer.tool('knolo_get',{imageId,objectId,stateRoot});
      assert.equal(retrieved.content.split('\n\n').at(-1).trim(),rule);
      assert.equal(retrieved.content.split('\n')[0],'source: cards/'+id+'/SKILL.md');
      const ticket=data.receipts[0];
      assert.equal(ticket.match,'all');
      assert.equal(ticket.stateRoot,pin.stateRoot);
      assert.equal(ticket.imageId,hit.imageId);
      const bundle=join(id+'.receipt.json');
      exec(cli,'receipt','export',ticket.receiptId,'--config',cfg,'--policy',policy,'--redact','--out',bundle);
      portable.push(bundle);
      const check = name => ({
        verify:JSON.parse(exec(cli,'receipt','verify',name,'--pack',image)),
        cite:JSON.parse(exec(cli,'receipt','cite',name,'--pack',image))
      });
      const receipt=check(bundle);
      assert.equal(receipt.verify.ok,true);
      assert.equal(receipt.verify.redactedCaller,true);
      assert.equal(receipt.verify.decision,'allow');
      assert.equal(receipt.verify.receiptId,ticket.receiptId);
      assert.equal(receipt.cite.bundleSha256,'sha256-'+sha256(bundle));
      assert.deepEqual(receipt.cite.pack,{byteSha256:pin.sha256,stateRoot:pin.stateRoot});
      if(!publish) {
        const saved=path.join(root,path.basename(bundle));
        const record=json(saved).receipt;
        assert.equal(record.query,query);
        assert.equal(record.hitCount,1);
        assert.equal(record.match,'all');
        assert.deepEqual(record.returned.map(r=>r.objectId),[objectId]);
        assert.deepEqual(check(saved),json(path.join(root,'evidence.json')).queries[id].receipt);
      }
      verification.queries[id]={query,objectId,receipt};
      console.log(id,'verified, retrieved and cited');
    }
    const weak=await peer.tool('knolo_search',{query:'unit serial numbers insurance'});
    assert(weak.hits.length>0 && weak.receipts.every(t=>t.match==='partial'));
    console.log('Partial match on "unit". Do not cite it for insurance.');
    const miss=await peer.tool('knolo_search',{query:'insurance premiums'});
    assert.equal(miss.hits.length,0);
    console.log('No record on insurance premiums. Abstain.');
  }finally{await peer.close()}
  // Change a byte in a disposable *copy*. A reviewer should see a failed
  // integrity check and no citable artefact at the requested output path.
  const copy=fs.readFileSync(image);
  copy[Math.floor(copy.length/2)]^=1;
  const damaged=join('damaged.v5'), denied=join('denied.json');
  fs.writeFileSync(damaged,copy);
  const rejected=spawnSync(process.execPath,[cli,'receipt','cite',join('bounds.receipt.json'),'--pack',damaged,'--out',denied],
                           {env,cwd:work,encoding:'utf8',timeout:15000,windowsHide:true});
  assert.ifError(rejected.error);
  assert(rejected.status>0 && !rejected.stdout.trim() && !fs.existsSync(denied));
  console.log('Changed image refused. No citation produced.');
  if(publish){
    for(const p of portable){
      const bytes=read(p);
      assert(!/scratch-|[a-z]:[\\/]|\\Users\\|[\w.-]+@[\w.-]+\.[a-z]+/i.test(bytes),'Unexpected path or email');
      fs.copyFileSync(p,path.join(root,path.basename(p)));
    }
    write(path.join(root,'pin.json'),pin);
    write(path.join(root,'evidence.json'),verification);
  }else{
    assert.deepEqual(json(path.join(root,'evidence.json')).pin,pin);
    for(const {id,query} of rules){
      const shipped=json(path.join(root,'evidence.json')).queries[id];
      assert.equal(shipped.objectId,verification.queries[id].objectId);
      assert.equal(shipped.query,query);
      assert.equal(shipped.receipt.verify.redactedCaller,true);
    }
    await briefing();
  }
}
// Do not emit the operational answer until all four shipped rule receipts
// replay, the live mount yields exactly those objects and the inputs balance.
async function briefing(){
  const {analyse}=await import('./ledger.mjs');
  const answer=analyse(json(path.join(root,'example.json')));
  const {queries}=json(path.join(root,'evidence.json'));
  const ticket=k=>queries[k].receipt.verify.receiptId;
  const outside=answer.groups.find(g=>g.id==='customers');
  const pier=answer.dispatches.find(g=>g.id==='parcel-pier');
  assert.deepEqual([outside.min,outside.max,outside.sumOfMaxima],[1,5,8]);
  assert.deepEqual([pier.min,pier.max,pier.outside,pier.returned],[0,3,0,3]);
  const rows=[
    ['balance',answer.totals.flagged+' of '+answer.totals.units+' notebooks flagged at source.'],
    ['bounds','Customers now hold '+outside.min+' to '+outside.max+' misprints. Summing marginal maxima would give '+outside.sumOfMaxima+'.'],
    ['returns','Pier returned all '+pier.returned+' copies. Its original parcel could still have included up to '+pier.max+' misprints.'],
    ['triage','Hold for inspection: '+answer.review.hold.join(', ')+'. Check parcel records: '+answer.review.history.join(', ')+'.']
  ];
  console.log('\nReview only. Each receipt supports a rule. Quantities are local calculations.\n');
  for(const [id,line] of rows) console.log(line+' ['+id+' / '+ticket(id)+']');
}
try{await replay()}finally{
  if(path.dirname(work)===root&&path.basename(work).startsWith('scratch-'))
    fs.rmSync(work,{force:true,recursive:true,maxRetries:2});
}
