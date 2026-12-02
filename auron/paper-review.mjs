import {evaluatePaperAlert} from './paper-alert-filter.mjs';
/** A single local demo session. No push, broker calls, or order submission. */
export function createPaperReview({storage, now=Date.now, policy}) {
  const key='auron.paper.review.v1';
  const empty=()=>({version:1,items:[]});
  function read(){
    const raw=storage.getItem(key); if(raw===null)return empty();
    const state=JSON.parse(raw);
    if(state?.version!==1||!Array.isArray(state.items))throw new Error('Invalid simulation journal');
    return state;
  }
  function change(fn){try{const s=read(),t=now();for(const v of s.items)if(v.status==='PENDING'&&v.expiresAt<=t){v.status='EXPIRED';v.resolvedAt=t;}const res=fn(s,t);storage.setItem(key,JSON.stringify(s));return res;}catch{return {status:'DEMO_STORAGE_UNAVAILABLE'};}}
  return {
    ingest(signal){return change((s,t)=>{
      if(!signal||typeof signal.id!=='string'||!/^[A-Za-z0-9._:-]{1,120}$/.test(signal.id)||typeof signal.pair!=='string'||!/^([A-Z0-9]{2,12})-EUR$/.test(signal.pair))return {status:'INVALID_SIGNAL'};
      if(s.items.some(i=>i.id===signal.id))return {status:'DUPLICATE'};
      const result=evaluatePaperAlert(signal,policy,t);
      if(result.decision!=='REVIEW')return {status:'WAIT',reason:result.reason};
      if(s.items.length>=5000)return {status:'DEMO_JOURNAL_FULL'};
      const item={id:signal.id,pair:signal.pair,quoteAmount:signal.orderQuote,currency:'EUR',status:'PENDING',createdAt:t,expiresAt:result.expiresAt,netUpside:result.netUpside,netDownside:result.netDownside,roundTripDrag:result.roundTripDrag,holdoutTrades:result.holdoutTrades,winRateLowerBound:result.winRateLowerBound};
      s.items.push(item);return {status:'DEMO_ALERT',item:{...item}};
    });},
    decide(id,decision,confirmed=false){return change((s,t)=>{
      if(!['APPROVE','REJECT'].includes(decision))return {status:'INVALID_DECISION'};
      const item=s.items.find(i=>i.id===id);if(!item)return {status:'NOT_FOUND'};
      if(item.status!=='PENDING')return {status:item.status};
      if(decision==='APPROVE'&&confirmed!==true)return {status:'CONFIRMATION_REQUIRED'};
      item.status=decision==='APPROVE'?'APPROVED_PAPER':'REJECTED';item.resolvedAt=t;
      return {status:item.status};
    });},
    list(){return change(s=>({status:'OK',items:s.items.map(i=>({...i}))}));}
  };
}
