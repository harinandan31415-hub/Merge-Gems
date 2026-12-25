import {GEMS,STARTING_GEM} from "./data/gems.js";
import {ECONOMY,UPGRADES} from "./data/economy.js";
import {calculateIncome,buyUpgrade,inferUpgradeLevels,hasMergeablePair,normalizeSavedIncomeMultiplier} from "./core/economy.js";

const KEY="merge-gems-save-v1";
const SIZE=ECONOMY.boardSize;
const BASE_INTERVAL=ECONOMY.baseCrateIntervalMs;
const OFFLINE_CAP=ECONOMY.offlineCapSeconds;
const $=id=>document.getElementById(id);
const byId=id=>GEMS.find(g=>g.id===id);
const gem=id=>byId(id)||GEMS[0];
const finite=(value,fallback)=>Number.isFinite(Number(value))?Number(value):fallback;
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

const fresh=()=>({
  coins:0,dust:0,cells:Array(SIZE*SIZE).fill(null),capacity:ECONOMY.startingCapacity,
  crateProgress:0,crateInterval:BASE_INTERVAL,clickPower:ECONOMY.startingClickPower,
  incomeMultiplier:ECONOMY.incomeMultiplierStart,
  upgradeLevels:{speed:0,tap:0,income:0,space:0},
  discovered:[],selected:null,tab:"sanctuary",
  lastSeen:Date.now(),totalEarned:0
});

function migrateCell(item,discovered){
  if(!item||typeof item!=="object")return null;
  if(item.type==="crate")return {type:"crate"};
  if(!byId(item.type))return null;
  let id=item.type;
  const oldLevel=Math.floor(clamp(finite(item.level,0),0,20));
  for(let i=0;i<oldLevel;i++){
    const next=byId(id)?.mergeInto;
    if(!next)break;
    id=next;
    if(!discovered.includes(id))discovered.push(id);
  }
  return {type:id};
}

function load(){
  try{
    const saved=JSON.parse(localStorage.getItem(KEY));
    if(!saved||!Array.isArray(saved.cells))return fresh();
    const discovered=Array.isArray(saved.discovered)?saved.discovered.filter(id=>byId(id)):[];
    const cells=Array.from({length:SIZE*SIZE},(_,i)=>migrateCell(saved.cells[i],discovered));
    for(const item of cells){
      if(item&&item.type!=="crate"&&!discovered.includes(item.type))discovered.push(item.type);
    }
    const crateInterval=clamp(finite(saved.crateInterval,BASE_INTERVAL),ECONOMY.minCrateIntervalMs,BASE_INTERVAL);
    const capacity=Math.floor(clamp(finite(saved.capacity,ECONOMY.startingCapacity),ECONOMY.startingCapacity,ECONOMY.maxCapacity));
    const clickPower=clamp(finite(saved.clickPower,ECONOMY.startingClickPower),ECONOMY.startingClickPower,ECONOMY.maxClickPower);
    // Preserve already-earned legacy income; the new finite upgrade-level cap
    // prevents further fixed-price purchases without silently nerfing old saves.
    const incomeMultiplier=normalizeSavedIncomeMultiplier(saved.incomeMultiplier);
    const upgradeLevels=inferUpgradeLevels({
      savedUpgradeLevels:saved.upgradeLevels,
      crateInterval,clickPower,incomeMultiplier,capacity
    });
    return {
      ...fresh(),
      coins:Math.max(0,finite(saved.coins,0)),
      dust:Math.max(0,Math.floor(finite(saved.dust,0))),
      cells,
      capacity,
      crateProgress:clamp(finite(saved.crateProgress,0),0,crateInterval),
      crateInterval,
      clickPower,
      incomeMultiplier,
      upgradeLevels,
      discovered,
      selected:null,
      tab:["sanctuary","shop","collection"].includes(saved.tab)?saved.tab:"sanctuary",
      lastSeen:Math.max(0,finite(saved.lastSeen,Date.now())),
      totalEarned:Math.max(0,finite(saved.totalEarned,0))
    };
  }catch{
    return fresh();
  }
}

let state=load();
let toastTimer;

function save(){
  state.lastSeen=Date.now();
  try{localStorage.setItem(KEY,JSON.stringify(state));}
  catch{toast("This browser could not save your progress.");}
}

function toast(message){
  $("toast").textContent=message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2300);
}

function boardFull(){
  return !state.cells.some((item,index)=>index<state.capacity&&!item);
}

function emptyCell(){
  const available=state.cells.map((item,index)=>!item&&index<state.capacity?index:-1).filter(index=>index>=0);
  return available.length?available[Math.floor(Math.random()*available.length)]:-1;
}

function income(){
  return calculateIncome(state.cells,state.incomeMultiplier);
}

function award(seconds){
  const amount=income()*Math.max(0,finite(seconds,0));
  if(!Number.isFinite(amount))return;
  state.coins=Math.max(0,finite(state.coins,0))+amount;
  state.totalEarned=Math.max(0,finite(state.totalEarned,0))+amount;
}

function spawn(silent=false){
  const index=emptyCell();
  if(index<0)return false;
  state.cells[index]={type:"crate"};
  if(!silent)toast("A new crate arrived!");
  return true;
}

function openCrate(index){
  const firstDiscovery=!state.discovered.includes(STARTING_GEM);
  state.cells[index]={type:STARTING_GEM};
  if(firstDiscovery)state.discovered.push(STARTING_GEM);
  state.selected=null;
  toast(firstDiscovery?"You discovered Quartz!":"You found another Quartz.");
  render();
  save();
}

function choose(index){
  const item=state.cells[index];
  if(!item){
    state.selected=null;
    renderBoard();
    return;
  }
  if(item.type==="crate"){
    openCrate(index);
    return;
  }
  if(state.selected===null||state.selected===index){
    state.selected=state.selected===index?null:index;
    renderBoard();
    return;
  }

  const selectedIndex=state.selected;
  const selectedItem=state.cells[selectedIndex];
  if(selectedItem&&selectedItem.type===item.type){
    const currentGem=byId(item.type);
    if(!currentGem?.mergeInto){
      state.selected=null;
      toast(item.type==="ruby"?"Ruby is the final gem in this collection.":"This gem has no further merge.");
      renderBoard();
      return;
    }
    const result=byId(currentGem.mergeInto);
    state.cells[index]={type:result.id};
    state.cells[selectedIndex]=null;
    if(!state.discovered.includes(result.id))state.discovered.push(result.id);
    state.dust++;
    state.selected=null;
    toast("Two "+currentGem.name+" became "+result.name+"!");
    render();
    save();
  }else{
    state.selected=index;
    renderBoard();
  }
}

function renderBoard(){
  const board=$("board");
  board.innerHTML="";
  state.cells.forEach((item,index)=>{
    const button=document.createElement("button");
    button.type="button";
    button.className="cell"+(state.selected===index?" selected":"")+(index>=state.capacity?" locked":"");
    if(index>=state.capacity){
      button.disabled=true;
      button.textContent="🔒";
      button.setAttribute("aria-label","Locked cell");
    }else if(!item){
      button.innerHTML='<span class="muted">＋</span>';
      button.setAttribute("aria-label","Empty cell");
      button.addEventListener("click",()=>choose(index));
    }else if(item.type==="crate"){
      button.innerHTML='<span class="crate-icon">▧</span><span class="gem-name">Mystery crate</span>';
      button.setAttribute("aria-label","Open crate");
      button.addEventListener("click",()=>openCrate(index));
    }else{
      const definition=gem(item.type);
      button.innerHTML='<span class="gem-icon">'+definition.icon+'</span><span class="gem-name">'+definition.name+'</span>';
      button.setAttribute("aria-label",definition.name);
      button.addEventListener("click",()=>choose(index));
    }
    board.append(button);
  });
  $("occupied-count").textContent=state.cells.filter(Boolean).length;
  $("capacity").textContent=state.capacity;
  if(state.selected===null){
    if(boardFull()){
      const canMerge=hasMergeablePair(state.cells.slice(0,state.capacity));
      $("board-hint").textContent=canMerge
        ?"Board full — open crates or merge a matching pair to make room."
        :state.capacity>=ECONOMY.maxCapacity
          ?"Collection complete for now. More gem tiers are needed to continue."
          :"No merge is available. Expand the workbench in Upgrades to continue.";
    }else{
      $("board-hint").textContent="Open crates, then select two matching gems to create the next gem.";
    }
  }else{
    const selected=state.cells[state.selected];
    $("board-hint").textContent="Select another "+gem(selected.type).name+" to merge.";
  }
}

function renderWallet(){
  $("coins").textContent=finite(state.coins,0).toLocaleString(undefined,{minimumFractionDigits:1,maximumFractionDigits:1});
  $("dust").textContent=Math.floor(finite(state.dust,0)).toLocaleString();
  $("sanctuary-level").textContent=1+Math.floor(finite(state.totalEarned,0)/500);
}

function renderGenerator(){
  const full=boardFull();
  const progress=clamp(state.crateProgress/state.crateInterval*100,0,100);
  const left=Math.max(0,Math.ceil((state.crateInterval-state.crateProgress)/1000));
  $("crate-progress-fill").style.width=progress+"%";
  $("crate-art").style.opacity=.25+progress/100*.75;
  $("crate-button").disabled=full;
  const canMerge=hasMergeablePair(state.cells.slice(0,state.capacity));
  const canExpand=state.capacity<ECONOMY.maxCapacity;
  $("crate-label").textContent=full?(canMerge?"Board full — open or merge":canExpand?"Board full — expand the workbench":"Collection complete"):progress>=100?"Crate ready — tap to collect":"Tap to speed up";
  $("crate-timer").textContent=full?"Paused":progress>=100?"Ready!":left+"s";
  $("crate-rate").textContent=full?(canMerge?"Open crates or merge gems":canExpand?"Buy a board expansion":"No further space available"):progress>=100?"A crate is ready":"Next crate in "+left+"s";
}

function renderTab(){
  document.querySelectorAll(".nav-button").forEach(button=>button.classList.toggle("active",button.dataset.tab===state.tab));
  const target=$("tab-content");
  if(state.tab==="shop"){
    const upgrades=Object.values(UPGRADES);
    target.innerHTML='<h3>Sanctuary upgrades</h3><div class="upgrade-list">'+upgrades.map(upgrade=>{
      const level=state.upgradeLevels[upgrade.id]||0;
      const maxed=level>=upgrade.maxLevel;
      const cost=maxed?Infinity:Math.ceil(upgrade.baseCost*upgrade.growth**level);
      const costLabel=maxed?"MAX":cost.toLocaleString()+" ◈";
      const levelLabel="Level "+level+" / "+upgrade.maxLevel;
      return '<div class="upgrade"><div><strong>'+upgrade.name+'</strong><small>'+levelLabel+' · '+upgrade.description+'</small></div><button class="buy-button" data-id="'+upgrade.id+'" '+(maxed||state.coins<cost?"disabled":"")+'>'+costLabel+'</button></div>';
    }).join("")+"</div>";
    target.querySelectorAll("[data-id]").forEach(button=>button.addEventListener("click",()=>{
      const result=buyUpgrade(state,button.dataset.id);
      if(!result.success)return;
      toast(UPGRADES[button.dataset.id].name+" upgraded!");
      render();
      save();
    }));
  }else if(state.tab==="collection"){
    const unlocked=GEMS.filter(definition=>state.discovered.includes(definition.id));
    target.innerHTML='<h3>Gem Encyclopedia</h3><p class="muted tab-intro">'+unlocked.length+' of '+GEMS.length+' gems discovered.</p>'+
      (unlocked.length?'<div class="collection-grid">'+unlocked.map(definition=>
        '<article class="collection-item"><div class="collection-top"><span class="collection-icon">'+definition.icon+'</span><strong>'+definition.name+'</strong></div><small>Mohs '+definition.hardness+' · '+definition.formula+'<br>'+definition.fact+'</small><span class="collection-rate">'+definition.coinsPerSecond.toFixed(2)+' coins / second</span></article>'
      ).join("")+'</div>':'<div class="empty-journal">Your Encyclopedia is waiting for its first discovery. Open a crate to find Quartz.</div>');
  }else{
    target.innerHTML='<h3>A quiet little sanctuary</h3><p class="muted tab-intro">Each gem on your board makes coins automatically. Two matching gems merge into a new, more valuable gem and unlock its Encyclopedia entry.</p><p class="muted">The board is your only storage. When every cell is occupied, crate deliveries pause until you make room.</p>';
  }
}

function render(){
  renderWallet();
  renderBoard();
  renderGenerator();
  renderTab();
}

function advanceGenerator(elapsedMs){
  let remaining=elapsedMs;
  let arrived=0;
  while(remaining>0&&!boardFull()){
    const needed=Math.max(0,state.crateInterval-state.crateProgress);
    if(remaining<needed){
      state.crateProgress+=remaining;
      remaining=0;
    }else{
      remaining-=needed;
      state.crateProgress=0;
      if(spawn(true))arrived++;
      else break;
    }
  }
  return arrived;
}

function offline(){
  const now=Date.now();
  const previous=finite(state.lastSeen,now);
  const seconds=clamp((now-previous)/1000,0,OFFLINE_CAP);
  if(seconds>5){
    const before=Math.floor(state.coins);
    award(seconds);
    const arrived=advanceGenerator(seconds*1000);
    const gained=Math.max(0,Math.floor(state.coins)-before);
    if(gained||arrived)toast("Welcome back! +"+gained+" coins"+(arrived?" · "+arrived+" crates arrived":"")+".");
  }
  state.lastSeen=now;
}

function tick(){
  award(1);
  if(!boardFull()){
    state.crateProgress+=1000;
    if(state.crateProgress>=state.crateInterval){
      state.crateProgress-=state.crateInterval;
      if(!spawn(true))state.crateProgress=state.crateInterval;
      else renderBoard();
    }
  }
  renderWallet();
  renderGenerator();
}

$("crate-button").addEventListener("click",()=>{
  if(boardFull())return;
  state.crateProgress=Math.min(state.crateInterval,state.crateProgress+state.crateInterval*state.clickPower);
  if(state.crateProgress>=state.crateInterval){
    state.crateProgress=0;
    spawn(true);
    renderBoard();
    toast("A new crate arrived!");
  }
  renderGenerator();
  save();
});

document.querySelectorAll(".nav-button").forEach(button=>button.addEventListener("click",()=>{
  state.tab=button.dataset.tab;
  renderTab();
  save();
}));

$("reset-button").addEventListener("click",()=>{
  if(confirm("Reset all Merge Gems progress in this browser? This cannot be undone.")){
    state=fresh();
    save();
    render();
    toast("A fresh sanctuary awaits.");
  }
});

offline();
render();
setInterval(tick,1000);
setInterval(save,5000);
window.addEventListener("beforeunload",save);
