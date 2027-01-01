import { Address, hash as digest, Networks, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { getStaticEvidence } from "./evidence.ts";
import { isStellarTxHash, stroopsExact } from "./format.ts";
import type { Payment } from "./reconcile.ts";

const { contractId, asset, actors } = getStaticEvidence();

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Invalid Testnet payment evidence.");
}

function paymentEvents(resultXdr: string, resultMetaXdr: string, innerHash?: string) {
  const result = xdr.TransactionResult.fromXdr(resultXdr, "base64").result;
  if (result.type === "txFeeBumpInnerSuccess") {
    check(innerHash === result.innerResultPair.transactionHash.toString());
  } else {
    check(innerHash === undefined);
  }
  const outcome = result.type === "txFeeBumpInnerSuccess" ? result.innerResultPair.result.result : result;
  check(outcome.type === "txSuccess" && outcome.results.length === 1);
  const op = outcome.results[0];
  check(op.type === "opInner" && op.tr.type === "invokeHostFunction");
  const host = op.tr.invokeHostFunctionResult;
  check(host.type === "invokeHostFunctionSuccess");

  const meta = xdr.TransactionMeta.fromXdr(resultMetaXdr, "base64");
  check(meta.type === "v3" || meta.type === "v4");
  check(meta.value.operations.length === 1);
  const returnValue = meta.value.sorobanMeta?.returnValue;
  check(returnValue?.type === "scvVoid");
  const events = meta.type === "v3" ? meta.v3.sorobanMeta!.events : meta.v4.operations[0].events;
  // Stellar commits to the return value and operation events together.
  const preimage = new xdr.InvokeHostFunctionSuccessPreImage({ returnValue, events });
  check(host.success.equals(new xdr.Hash(digest(preimage.toXdr()))));
  return events;
}

/** Decode a raw getTransaction result from the configured Stellar Testnet RPC. */
export function decodePayment(hash: string, record: unknown): Payment {
  check(isStellarTxHash(hash) && record && typeof record === "object" && !Array.isArray(record));
  const rpc = record as Record<string, unknown>;
  const { status, txHash, ledger, envelopeXdr, resultXdr, resultMetaXdr } = rpc;
  check(status === "SUCCESS");
  check(txHash === undefined || (isStellarTxHash(txHash) && txHash.toLowerCase() === hash.toLowerCase()));
  check(typeof ledger === "number" && Number.isInteger(ledger) && ledger > 0 && ledger <= 0xffffffff);
  check(typeof envelopeXdr === "string" && typeof resultXdr === "string" && typeof resultMetaXdr === "string");

  const envelope = TransactionBuilder.fromXDR(envelopeXdr, Networks.TESTNET);
  check(new xdr.Hash(envelope.hash()).toString() === hash.toLowerCase());
  const feeBump = "innerTransaction" in envelope;
  check(rpc.feeBump === undefined || rpc.feeBump === feeBump);
  const tx = feeBump ? envelope.innerTransaction : envelope;
  check(tx.operations.length === 1);
  const op = tx.operations[0];
  check(op.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract");
  const call = op.func.invokeContract;
  check(Address.fromScAddress(call.contractAddress).toString() === contractId);
  check(call.functionName.toStringStrict() === "pay" && call.args.length === 4);
  const [grant, invoice, vendor, value] = call.args;
  check(grant.type === "scvSymbol" && invoice.type === "scvBytes" && invoice.bytes.value.length === 32);
  const grantId = grant.sym.toStringStrict();
  check(grantId === "research" || grantId === "vision");
  const worker = actors[grantId].address;
  const to = actors[`vendor_${grantId}`].address;
  check(tx.source === worker && (op.source === undefined || op.source === worker));
  check(vendor.equals(new Address(to).toScVal()));
  check(value.type === "scvI128");
  const amount = (value.i128.hi << 64n) + value.i128.lo;
  check(amount > 0n);

  const events = paymentEvents(resultXdr, resultMetaXdr, feeBump ? new xdr.Hash(tx.hash()).toString() : undefined);
  const transfers = events.filter(event =>
    event.type.name === "contract" && event.contractId &&
    StrKey.encodeContract(event.contractId.toBytes()) === asset.contractId &&
    event.body.v0.topics[0]?.equals(xdr.ScVal.scvSymbol("transfer"))
  );
  check(transfers.length === 1);
  const { topics, data } = transfers[0].body.v0;
  check(topics.length === 4 && topics[1].equals(new Address(contractId).toScVal()));
  check(topics[2].equals(vendor) && topics[3].equals(xdr.ScVal.scvString(`USDC:${asset.issuer}`)));
  check(data.equals(value));
  return { id: invoice.bytes.toString(), hash: hash.toLowerCase(), to, amount: stroopsExact(amount), ledger };
}
