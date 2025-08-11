// A unique identifier for each token: policyId + assetName in hex
// export const TOKENS = {
//   ADA: "lovelace",
//   XYZ: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a", // example asset unit
//   ABC: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54", // example asset unit
// };

export const TOKENS = {
  TOKEN_ADA: "lovelace",
  TOKEN_XYZ: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a",
  TOKEN_ABC: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54",
};

// Swap rates: how much toToken you get per 1 fromToken
export const SWAP_RATES: Record<string, Record<string, number>> = {
  [TOKENS.TOKEN_ADA]: {
    [TOKENS.TOKEN_XYZ]: 1000, // 1 ADA = 1000 XYZ
    [TOKENS.TOKEN_ABC]: 500, // 1 ADA = 500 ABC
  },
  [TOKENS.TOKEN_XYZ]: {
    [TOKENS.TOKEN_ADA]: 0.001, // 1000 XYZ = 1 ADA
  },
};
