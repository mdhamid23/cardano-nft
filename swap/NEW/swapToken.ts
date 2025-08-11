import {
  Script,
  ScriptType,
  Address,
  Credential,
  CredentialType,
  Hash28,
  Network,
} from "@harmoniclabs/plu-ts";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

// 🔁 ESM-compatible __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ✅ Load compiled validator
function loadValidator(): Script {
  const compiled = JSON.parse(
    readFileSync(
      path.join(__dirname, "./../ak/swap_validator/plutus.json"),
      "utf8"
    )
  );

  const validator = compiled.validators.find(
    (v: any) => v.title === "placeholder.placeholder.spend"
  );

  if (!validator) {
    throw new Error("Validator not found in plutus.json");
  }

  return new Script(
    ScriptType.PlutusV2,
    Buffer.from(validator.compiledCode, "hex")
  );
}

// ✅ Get bech32 address
function getScriptAddress(validator: Script, networkId: 0 | 1): string {
  const validatorHash = validator.hash as Hash28;
  const credential = new Credential(CredentialType.Script, validatorHash);
  const address = new Address(
    networkId === 0 ? Network.testnet : Network.mainnet,
    credential
  );
  return address.toString();
}

// ✅ Usage
const validator = loadValidator();
const scriptAddress = getScriptAddress(validator, 0); // testnet
console.log("Validator script address:", scriptAddress);
