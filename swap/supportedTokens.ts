import { TokenInfo } from "./interface";

export const SUPPORTED_TOKENS: TokenInfo[] = [
  {
    symbol: "XYZ",
    name: "XYZ Token",
    assetUnit: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a",
    decimals: 6,
  },
  {
    symbol: "ABC",
    name: "ABC Token",
    assetUnit: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54",
    decimals: 6,
  },
];
export function getSupportedTokens() {
  return SUPPORTED_TOKENS;
}
