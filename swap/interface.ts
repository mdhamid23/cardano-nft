export interface TokenInfo {
  symbol: string;
  name: string;
  assetUnit: string; // policyId + hexName
  decimals: number;
}

export interface SwapRate {
  fromToken: string; // assetUnit
  toToken: string; // assetUnit
  rate: number; // 1 fromToken = `rate` toToken
}
