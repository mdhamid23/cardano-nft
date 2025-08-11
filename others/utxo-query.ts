import { BlockfrostPluts } from "@harmoniclabs/blockfrost-pluts";
import { writeFile } from "node:fs/promises";
const BLOCKFROST_API_KEY = "preprod1HoQffOJRmGBGpHJhKPgi2bNMMoR24CC";

const address =
  "addr_test1wrgckzuv2t6fa4ld9sqwkacyd8f7c73u4ld26tk84sc6qjqkvxlds";

const provider = new BlockfrostPluts({ projectId: BLOCKFROST_API_KEY });

(async () => {
  const utxo = await provider.addressUtxos(address, {
    order: "desc",
    page: 1,
    count: 1,
  });
  await writeFile(`utxo-${address}.json`, JSON.stringify(utxo, null, 2));
})();
