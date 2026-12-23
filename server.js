const http=require('http'),fs=require('fs'),path=require('path');
const {WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000;
const server=http.createServer((req,res)=>{
  fs.readFile(path.join(__dirname,'public','index.html'),(e,d)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(d);});
});
const wss=new WebSocketServer({server});
const rooms={};
const uid=()=>Math.random().toString(36).slice(2,9);
function makeCode(){const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let s;do{s=Array.from({length:5},()=>c[Math.floor(Math.random()*c.length)]).join('');}while(rooms[s]);return s;}
function view(r){return {code:r.code,theme:r.theme,scene:r.scene,log:r.log,players:r.players.map(p=>({id:p.id,name:p.name,role:p.role,sheet:p.sheet}))};}
function push(r){const m=JSON.stringify({type:'state',state:view(r)});r.players.forEach(p=>p.ws.readyState===1&&p.ws.send(m));}
function log(r,text,kind='sys'){r.log.push({text,kind,t:Date.now()});if(r.log.length>200)r.log.shift();}
wss.on('connection',ws=>{
  let room=null,me=null;
  const err=m=>ws.send(JSON.stringify({type:'error',message:m}));
  ws.on('message',raw=>{
    let m;try{m=JSON.parse(raw);}catch{return;}
    const name=String(m.name||'').slice(0,20).trim();
    if(m.type==='create'){
      if(!name)return err('Enter a name');
      const code=makeCode();
      room={code,theme:'fantasy',scene:'The adventure awaits...',log:[],players:[]};rooms[code]=room;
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
    if(m.type==='chat'){log(room,me.name+': '+String(m.text||'').slice(0,500),'chat');}
    else if(m.type==='roll'){
      const sides=[4,6,8,10,12,20,100].includes(m.sides)?m.sides:20;
      const n=Math.min(Math.max(parseInt(m.count)||1,1),10);
      const rolls=Array.from({length:n},()=>1+Math.floor(Math.random()*sides));
      const mod=Math.max(-20,Math.min(20,parseInt(m.mod)||0));
      const total=rolls.reduce((a,b)=>a+b,0)+mod;
      log(room,`${me.name} rolled ${n}d${sides}${mod?(mod>0?'+':'')+mod:''}: [${rolls.join(', ')}] = ${total}`+(sides===20&&n===1?(rolls[0]===20?' NAT 20!':rolls[0]===1?' Nat 1...':''):''),'roll');
    }
    else if(m.type==='scene'&&me.role==='dm'){room.scene=String(m.text||'').slice(0,2000);log(room,'The DM sets a new scene.');}
    else if(m.type==='theme'&&me.role==='dm'){room.theme=String(m.theme).slice(0,30);log(room,'Theme changed to '+room.theme+'.');}
    else if(m.type==='sheet'&&me.role==='player'){const s=m.sheet||{};me.sheet={cls:String(s.cls||'').slice(0,30),notes:String(s.notes||'').slice(0,1000)};
      ['hp','maxhp','ac','str','dex','con','int','wis','cha'].forEach(k=>me.sheet[k]=parseInt(s[k])||0);}
    else if(m.type==='hp'&&me.role==='dm'){const p=room.players.find(x=>x.id===m.id);if(p&&p.sheet){p.sheet.hp=Math.max(0,Math.min(p.sheet.maxhp,parseInt(m.hp)||0));log(room,`${p.name}'s HP is now ${p.sheet.hp}/${p.sheet.maxhp}.`);}}
    push(room);
  });
  ws.on('close',()=>{
    if(!room||!me)return;
    room.players=room.players.filter(p=>p!==me);
    if(!room.players.length){delete rooms[room.code];return;}
    log(room,me.name+' left.');push(room);
  });
});
server.listen(PORT,()=>console.log('D&D table running at http://localhost:'+PORT));
