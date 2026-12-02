// Simulation only. Net of modeled execution costs; personal taxes are excluded.
// This helper sends no notifications or orders. Do not feed real-money methods from it.
export function evaluatePaperAlert(x,policy,now){
  const wait=reason=>({mode:"PAPER",decision:"WAIT",reason});
  const positive=v=>Number.isFinite(v)&&v>0;
  const fraction=v=>Number.isFinite(v)&&v>=0&&v<1;
  if(!x||!policy||!positive(now)||!positive(policy.maxQuoteAgeMs)||!Number.isSafeInteger(policy.minHoldoutTrades)||policy.minHoldoutTrades<1||!fraction(policy.minWinLowerBound)||!positive(policy.minRewardRisk)||!positive(policy.maxQuotedCost)||!positive(policy.maxOrderBookParticipation)||policy.maxOrderBookParticipation>1)return wait("INVALID_POLICY");
  if(x.mode!=="PAPER"||x.side!=="BUY"||x.leverage!==1||x.closedSignal!==true)return wait("PAPER_SPOT_ONLY");
  if(!positive(x.quoteAt)||x.quoteAt>now||now-x.quoteAt>policy.maxQuoteAgeMs||!positive(x.expiresAt)||x.expiresAt<=now)return wait("STALE_OR_EXPIRED");
  if(![x.orderQuote,x.depthQuote,x.entryMid,x.targetMid,x.stopMid].every(positive)||!(x.stopMid<x.entryMid&&x.entryMid<x.targetMid))return wait("INVALID_PRICES");
  if(x.orderQuote/x.depthQuote>policy.maxOrderBookParticipation)return wait("INSUFFICIENT_LIQUIDITY");
  const costs=[x.entryFee,x.exitFee,x.entryFriction,x.exitFriction]; // Friction includes half-spread plus expected slippage per leg, once only.
  if(!costs.every(fraction))return wait("COSTS_UNKNOWN");
  const [entryFee,exitFee,buyFriction,sellFriction]=costs;
  const unitsPerQuote=(1-entryFee)/(x.entryMid*(1+buyFriction));
  const exitRatio=unitsPerQuote*(1-sellFriction)*(1-exitFee);
  const roundTripDrag=1-x.entryMid*exitRatio,netUpside=x.targetMid*exitRatio-1,netDownside=1-x.stopMid*exitRatio;
  if(roundTripDrag>policy.maxQuotedCost||netUpside<=0||netDownside<=0||netUpside/netDownside<policy.minRewardRisk)return wait("RISK_OR_COST");
  const e=x.evidence;
  if(e?.independentHoldout!==true||!Number.isFinite(e.netExpectancy)||e.netExpectancy<=0||!Number.isSafeInteger(e.trades)||e.trades<policy.minHoldoutTrades||!Number.isSafeInteger(e.wins)||e.wins<0||e.wins>e.trades)return wait("EVIDENCE_INSUFFICIENT");
  // Wilson 95% lower bound for observed holdout win rate, not a forward probability.
  const n=e.trades,p=e.wins/n,z=1.959963984540054,z2=z*z;
  const winRateLowerBound=(p+z2/(2*n)-z*Math.sqrt((p*(1-p)+z2/(4*n))/n))/(1+z2/n);
  if(winRateLowerBound<policy.minWinLowerBound)return wait("EVIDENCE_INSUFFICIENT");
  return {mode:"PAPER",decision:"REVIEW",manualFinalSubmit:true,netUpside,netDownside,roundTripDrag,winRateLowerBound,holdoutTrades:n,expiresAt:x.expiresAt};
}
