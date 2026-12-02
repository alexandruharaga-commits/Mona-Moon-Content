// AURON's one-tap order interaction prototype. Demo only; never use its in-memory ledger for real orders.
export function createDemoOrderGate({ownerId,now=Date.now}) {
  const views=new Map(), seen=new Map();
  const id=v=>typeof v==="string"&&/^[A-Za-z0-9]{1,32}$/.test(v);
  const decimal=v=>typeof v==="string"&&/^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/.test(v)&&Number(v)>0;
  const keys=["offerId","subaccount","pair","side","orderType","execution","amount","limitPrice","maxFeeEUR","expiresAt","mode"];
  const matches=(a,b)=>a&&b&&keys.every(k=>a[k]===b[k]);
  return {
    show(offer, session){
      if(session?.ownerId!==ownerId||!ownerId)return {status:"UNAUTHORIZED"};
      const {offerId,subaccount,pair,side,orderType,execution,amount,limitPrice,maxFeeEUR,expiresAt,mode}=offer??{};
      if(!id(offerId)||!id(subaccount)||!(/^[A-Z0-9]{2,12}-EUR$/.test(pair??""))||!["BUY","SELL"].includes(side)||orderType!=="LIMIT"||execution!=="SPOT_CASH"||![amount,limitPrice,maxFeeEUR].every(decimal)||!Number.isSafeInteger(expiresAt)||expiresAt<=now()||mode!=="PAPER")return {status:"NOT_REVIEWABLE"};
      const order=Object.freeze({offerId,subaccount,pair,side,orderType,execution,amount,limitPrice,maxFeeEUR,expiresAt,mode});
      if(views.has(offerId)&&!matches(views.get(offerId),order))return {status:"OFFER_CHANGED"};
      views.set(offerId,order);
      return {status:"REVIEW",order};
    },
    submit(snapshot,session){
      if(session?.ownerId!==ownerId||!ownerId)return {status:"UNAUTHORIZED"};
      const order=views.get(snapshot?.offerId);
      if(!matches(order,snapshot))return {status:"OFFER_CHANGED"};
      if(seen.has(order.offerId))return {status:"ALREADY_SUBMITTED_PAPER",id:order.offerId};
      if(order.expiresAt<=now())return {status:"EXPIRED"};
      seen.set(order.offerId,true);
      // Intentionally local and synchronous. No OKX calls, no credentials, no fills.
      return {status:"SUBMITTED_PAPER",id:order.offerId};
    }
  };
}
