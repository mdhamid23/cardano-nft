import { SwapRate } from "./interface";

export const FIXED_SWAP_RATES: SwapRate[] = [
  {
    fromToken: "d18b0b8c...504c54", // ABC
    toToken: "lovelace", // ADA
    rate: 0.5, // 1 ABC = 0.5 ADA
  },
  {
    fromToken: "lovelace",
    toToken: "d18b0b8c...58595a", // XYZ
    rate: 10, // 1 ADA = 10 XYZ
  },
];

export function getFixedSwapRate(
  fromToken: string,
  toToken: string
): number | null {
  const rate = FIXED_SWAP_RATES.find(
    (r) => r.fromToken === fromToken && r.toToken === toToken
  );
  return rate?.rate ?? null;
}
