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
} from "@harmoniclabs/plu-ts";
import { TOKENS } from "./swap-config";

const SwapRedeemer = pstruct({
  SwapRedeemer: {
    fromToken: bs,
    toToken: bs,
    amount: int,
  },
});

const allowedPairsRaw: [string, string][] = [
  [TOKENS.TOKEN_XYZ, TOKENS.TOKEN_ABC],
];

const fixedRates: Record<string, number> = {
  [`${TOKENS.TOKEN_XYZ}_${TOKENS.TOKEN_ABC}`]: 2,
  [`${TOKENS.TOKEN_ABC}_${TOKENS.TOKEN_XYZ}`]: 0.5,
};

const allowedPairs = allowedPairsRaw.map(
  ([a, b]) => [pByteString(a), pByteString(b)] as const
);

export const swapValidator = pfn(
  [SwapRedeemer.type, PScriptContext.type],
  int
)((redeemer, ctx) => {
  const txInfo = ctx.tx;
  const from = redeemer.fromToken;
  const to = redeemer.toToken;
  const amount = redeemer.amount;

  // Validate amount > 0
  passert.$(amount.gt(0n));

  // Validate token pair is allowed
  let isValidPair = peqBs
    .$(from)
    .$(allowedPairs[0][0])
    .and(peqBs.$(to).$(allowedPairs[0][1]))
    .or(
      peqBs.$(from).$(allowedPairs[0][1]).and(peqBs.$(to).$(allowedPairs[0][0]))
    );

  for (let i = 1; i < allowedPairs.length; i++) {
    const [a, b] = allowedPairs[i];
    const check = peqBs
      .$(from)
      .$(a)
      .and(peqBs.$(to).$(b))
      .or(peqBs.$(from).$(b).and(peqBs.$(to).$(a)));
    isValidPair = isValidPair.or(check);
  }

  passert.$(isValidPair);
  return pInt(1);
});

export const compiledSwapContract = compile(swapValidator);

export const swapScript = new Script(ScriptType.PlutusV3, compiledSwapContract);

export const swapScriptAddress = new Address(
  "testnet",
  Credential.script(swapScript.hash)
);

const main = async () => {
  console.log("Swap script address:", swapScriptAddress.toString());
  console.log("Compiled swap contract:", compiledSwapContract);
  // You can save the script or use it in transactions
  // await writeFile("swap-script.plutus", compiledSwapContract.toCbor());
};

main().catch(console.error);
