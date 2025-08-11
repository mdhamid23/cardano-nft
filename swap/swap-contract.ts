import {
  Address,
  PScriptContext,
  Script,
  ScriptType,
  compile,
  pfn,
  passert,
  Credential,
  int,
  pstruct,
  bs,
  pByteString,
  peqBs,
  pInt,
  PTxOut,
  phead,
  ptail,
  pfoldl,
  pif,
  punsafeConvertType,
  pmult,
  pBool,
  PScriptPurpose,
  PTxInfo,
  Term,
  PList,
  list,
} from "@harmoniclabs/plu-ts";

// 1. Define Token Constants
const TOKENS = {
  TOKEN_A: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a04858595a",
  TOKEN_B: "d18b0b8c52f49ed7ed2c00eb770469d3ec7a3cafdaad2ec7ac31a048504c54",
};

// 2. Redeemer Structure
const SwapRedeemer = pstruct({
  SwapRedeemer: {
    fromToken: bs,
    toToken: bs,
    amount: int,
  },
});

// 3. Core Validator
export const swapValidator = pfn(
  [SwapRedeemer.type, PScriptContext.type],
  int
)((redeemer, ctx) => {
  const from = redeemer.fromToken;
  const to = redeemer.toToken;
  const amount = redeemer.amount;
  const txInfo = ctx.tx;

  // Basic validation
  passert.$(amount.gt(pInt(0)));

  // Token pair check
  const isValidPair = peqBs
    .$(from)
    .$(pByteString(TOKENS.TOKEN_A))
    .and(peqBs.$(to).$(pByteString(TOKENS.TOKEN_B)))
    .or(
      peqBs
        .$(from)
        .$(pByteString(TOKENS.TOKEN_B))
        .and(peqBs.$(to).$(pByteString(TOKENS.TOKEN_A)))
    );
  passert.$(isValidPair);

  // Fixed rate (1:1)
  const expectedOutput = amount;

  // Get validator hash - using direct property access
  const validatorHash = (() => {
    if (ctx.purpose["tag"] === "spending") {
      return ctx.purpose["fields"]["validatorHash"];
    }
    return pByteString("");
  })();
  return pInt(1);
});

// 4. Compile and Export
// export const compiled = compile(swapValidator);
// export const script = new Script(ScriptType.PlutusV3, compiled);
// // export const address = new Address("testnet", Credential.script(script.hash));

// export const scriptAddress = new Address(
//   "testnet",
//   Credential.script(script.hash)
// );

// console.log("Validator address:", scriptAddress.toString());

// export const swapValidator2 = new Script(ScriptType.PlutusV3, compiled);

export const compiled = compile(swapValidator);
export const swapValidator2 = new Script(ScriptType.PlutusV3, compiled);
export const scriptAddress = new Address(
  "testnet",
  Credential.script(swapValidator2.hash)
);

console.log("Script hash for address:", scriptAddress.toString());
console.log("SwapValidator2 hash:", swapValidator2.hash.toString());
