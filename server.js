const http=require('http'),fs=require('fs'),path=require('path');
const {WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000;
const server=http.createServer((req,res)=>{
  fs.readFile(path.join(__dirname,'public','index.html'),(e,d)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(d);});
});
const wss=new WebSocketServer({server});
const rooms={};
const STATS=['str','dex','con','int','wis','cha'];
const uid=()=>Math.random().toString(36).slice(2,9);
const mod=v=>Math.floor(((parseInt(v)||10)-10)/2);
const d=n=>1+Math.floor(Math.random()*n);
function makeCode(){const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let s;do{s=Array.from({length:5},()=>c[Math.floor(Math.random()*c.length)]).join('');}while(rooms[s]);return s;}
function view(r,viewer){return {code:r.code,theme:r.theme,scene:r.scene,call:r.call,combat:r.combat,
  log:r.log.filter(l=>!l.dmOnly||viewer.role==='dm'),
  players:r.players.map(p=>({id:p.id,name:p.name,role:p.role,sheet:p.sheet}))};}
function push(r){r.players.forEach(p=>p.ws.readyState===1&&p.ws.send(JSON.stringify({type:'state',state:view(r,p)})));}
function log(r,text,kind='sys',extra={}){r.log.push({id:uid(),text,kind,t:Date.now(),...extra});if(r.log.length>200)r.log.shift();}
function sortCombat(c){const cur=c.list[c.turn];c.list.sort((a,b)=>b.init-a.init);c.turn=Math.max(0,c.list.indexOf(cur));}
wss.on('connection',ws=>{
  let room=null,me=null;
  const err=m=>ws.send(JSON.stringify({type:'error',message:m}));
  ws.on('message',raw=>{try{handle(raw);}catch(e){console.error(e);}});
  function handle(raw){
    let m;try{m=JSON.parse(raw);}catch{return;}
    const name=String(m.name||'').slice(0,20).trim();
    if(m.type==='create'){
      if(!name)return err('Enter a name');
      const code=makeCode();
      room={code,theme:'fantasy',scene:'The adventure awaits...',log:[],players:[],call:null,combat:null};rooms[code]=room;
      me={id:uid(),name,role:'dm',sheet:null,ws};room.players.push(me);
      log(room,name+' created the room as DM.');
      ws.send(JSON.stringify({type:'joined',id:me.id}));push(room);return;
    }
    if(m.type==='join'){
      const r=rooms[String(m.code||'').toUpperCase().trim()];
      if(!r)return err('Room not found');
      if(!name)return err('Enter a name');
      if(r.players.filter(p=>p.role==='player').length>=4)return err('Room full (4 players max)');
      room=r;me={id:uid(),name,role:'player',sheet:{cls:'',hp:10,maxhp:10,ac:10,str:10,dex:10,con:10,int:10,wis:10,cha:10,notes:''},ws};
      room.players.push(me);log(room,name+' joined.');
      ws.send(JSON.stringify({type:'joined',id:me.id}));push(room);return;
    }
    if(!room||!me)return;
    const dm=me.role==='dm';
    if(m.type==='chat'){log(room,me.name+': '+String(m.text||'').slice(0,500),'chat');}
    else if(m.type==='roll'){
      let sides=[4,6,8,10,12,20,100].includes(m.sides)?m.sides:20;
      let n=Math.min(Math.max(parseInt(m.count)||1,1),10);
      let bonus=Math.max(-20,Math.min(20,parseInt(m.mod)||0));
      let label=String(m.label||'').slice(0,40);
      const stat=STATS.includes(m.stat)?m.stat:null;
      if(stat){sides=20;n=1;bonus=(me.sheet?mod(me.sheet[stat]):0)+(parseInt(m.extra)||0);}
      let mode=['adv','dis'].includes(m.mode)&&sides===20&&n===1?m.mode:'normal';
      let rolls=Array.from({length:mode==='normal'?n:2},()=>d(sides));
      let kept=rolls;
      if(mode==='adv')kept=[Math.max(...rolls)];else if(mode==='dis')kept=[Math.min(...rolls)];
      const total=kept.reduce((a,b)=>a+b,0)+bonus;
      const crit=sides===20&&n===1?(kept[0]===20?'crit':kept[0]===1?'fail':''):'';
      let dc=null,pass=null;
      if(m.answerCall&&room.call&&!dm){dc=room.call.dc;pass=total>=dc;if(!room.call.done.includes(me.id))room.call.done.push(me.id);}
      const secret=dm&&!!m.secret;
      const r={who:me.name,sides,n,rolls,kept,bonus,total,mode,crit,label,dc,pass};
      const txt=`${secret?'(Secret) ':''}${me.name} rolled ${label?label+' ':''}${n}d${sides}${bonus?(bonus>0?'+':'')+bonus:''}${mode!=='normal'?' ('+(mode==='adv'?'advantage':'disadvantage')+')':''}: [${rolls.join(', ')}] = ${total}`+(crit==='crit'?' NAT 20!':crit==='fail'?' Nat 1...':'')+(dc!==null?` vs DC ${dc}: ${pass?'SUCCESS':'FAIL'}`:'');
      log(room,txt,'roll',{r,dmOnly:secret});
    }
    else if(m.type==='scene'&&dm){room.scene=String(m.text||'').slice(0,2000);log(room,'The DM sets a new scene.');}
    else if(m.type==='theme'&&dm){room.theme=String(m.theme).slice(0,30);log(room,'Theme changed to '+room.theme+'.');}
    else if(m.type==='sheet'&&!dm){me.sheet={cls:String(m.sheet.cls||'').slice(0,30),notes:String(m.sheet.notes||'').slice(0,1000)};
      ['hp','maxhp','ac','str','dex','con','int','wis','cha'].forEach(k=>me.sheet[k]=parseInt(m.sheet[k])||0);}
    else if(m.type==='hp'&&dm){const p=room.players.find(x=>x.id===m.id);if(p&&p.sheet){p.sheet.hp=Math.max(0,Math.min(p.sheet.maxhp,parseInt(m.hp)||0));log(room,`${p.name}'s HP is now ${p.sheet.hp}/${p.sheet.maxhp}.`);}}
    else if(m.type==='call'&&dm){room.call={label:String(m.label||'Check').slice(0,40),stat:STATS.includes(m.stat)?m.stat:'dex',dc:Math.max(1,Math.min(40,parseInt(m.dc)||10)),done:[]};
      log(room,`The DM calls for ${room.call.label} (${room.call.stat.toUpperCase()}) DC ${room.call.dc}.`);}
    else if(m.type==='clearcall'&&dm){room.call=null;}
    else if(m.type==='init'&&!dm){
      if(!room.combat)room.combat={round:1,turn:0,list:[]};
      if(!room.combat.list.find(x=>x.id===me.id)){const v=d(20),t=v+mod(me.sheet.dex);
        room.combat.list.push({id:me.id,name:me.name,init:t,foe:false});sortCombat(room.combat);
        log(room,`${me.name} rolled initiative: ${v}${mod(me.sheet.dex)>=0?'+':''}${mod(me.sheet.dex)} = ${t}`,'roll',{r:{who:me.name,sides:20,n:1,rolls:[v],kept:[v],bonus:mod(me.sheet.dex),total:t,mode:'normal',crit:v===20?'crit':v===1?'fail':'',label:'Initiative',dc:null,pass:null}});}
    }
    else if(m.type==='addfoe'&&dm){
      if(!room.combat)room.combat={round:1,turn:0,list:[]};
      const hp=Math.max(1,parseInt(m.hp)||10);
      room.combat.list.push({id:uid(),name:String(m.name||'Monster').slice(0,24),init:parseInt(m.init)||d(20),foe:true,hp,maxhp:hp});sortCombat(room.combat);}
    else if(m.type==='foehp'&&dm&&room.combat){const f=room.combat.list.find(x=>x.id===m.id);if(f&&f.foe){f.hp=Math.max(0,Math.min(f.maxhp,f.hp+(parseInt(m.delta)||0)));if(f.hp===0)log(room,f.name+' is down!');}}
    else if(m.type==='remove'&&dm&&room.combat){const i=room.combat.list.findIndex(x=>x.id===m.id);if(i>=0){room.combat.list.splice(i,1);if(room.combat.turn>=room.combat.list.length)room.combat.turn=0;}}
    else if(m.type==='next'&&dm&&room.combat&&room.combat.list.length){const c=room.combat;c.turn++;if(c.turn>=c.list.length){c.turn=0;c.round++;}log(room,`Round ${c.round}: it is ${c.list[c.turn].name}'s turn.`);}
    else if(m.type==='endcombat'&&dm){room.combat=null;log(room,'Combat ended.');}
    push(room);
  }
  ws.on('close',()=>{
    if(!room||!me)return;
    room.players=room.players.filter(p=>p!==me);
    if(room.combat)room.combat.list=room.combat.list.filter(x=>x.id!==me.id);
    if(!room.players.length){delete rooms[room.code];return;}
    log(room,me.name+' left.');push(room);
  });
});
server.listen(PORT,()=>console.log('D&D table running at http://localhost:'+PORT));
