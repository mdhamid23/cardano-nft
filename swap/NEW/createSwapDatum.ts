import { Address, ByteString, dataToCbor } from "@harmoniclabs/plu-ts";
import { fromUtf8, toHex, fromHex } from "@harmoniclabs/uint8array-utils";

export function createSwapDatum(): ByteString {
  const tokenA_policy = fromHex(
    "0123456789abcdef0123456789abcdef0123456789abcdef01234567"
  );
  const tokenA_name = fromUtf8("ABC");
  const amountA = BigInt(100);

  const tokenB_policy = fromHex(
    "89abcdef0123456789abcdef0123456789abcdef0123456789abcdef01"
  );
  const tokenB_name = fromUtf8("XYZ");
  const amountB = BigInt(200);

  const sellerAddress = Address.fromBech32(
    "addr_test1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpl2t0"
  );

  const datum = {
    tokenA_policy,
    tokenA_name,
    amountA,
    tokenB_policy,
    tokenB_name,
    amountB,
    seller: sellerAddress,
  };

  const datumCbor = dataToCbor(datum as any);
  return datumCbor;
}
