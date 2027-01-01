import { test } from "node:test";
import assert from "node:assert/strict";
import { getStaticEvidence } from "../../lib/stellar/evidence.ts";
import { snapshotPayments } from "../../lib/stellar/reconcile.ts";
import { fromText, grounded, parseCsv } from "./fields.ts";

const [payment, other] = snapshotPayments(getStaticEvidence());
const {to, amount} = payment;
const ref = "INV-42";
const draft = {ref, to, amount, invoice:"", tx:""};
const line = [ref, to, amount, "", ""].join(",");

test("headerless rows keep both evidence columns and trailing empty cells", () => {
  const full = [ref, to, amount, payment.id, payment.hash].join(",");
  assert.deepEqual(parseCsv(full + "\r\n" + line), [
    {...draft, invoice:payment.id, tx:payment.hash}, draft,
  ]);
  assert.deepEqual(parseCsv(line.replace(ref, "REF")), [{...draft, ref:"REF"}]);
  assert.deepEqual(parseCsv("REF,,,,\nINV-42,,1,,"), [
    {...draft, ref:"REF", to:"", amount:""}, {...draft, to:"", amount:"1"},
  ]);
});

test("currency columns require USDC and errors count data rows", () => {
  for (const header of ["currency", "Para Birimi"]) {
    const csv = "ref,amount," + header + "\nA,10,USDC";
    assert.equal(parseCsv(csv)[0].amount, "10");
    assert.throws(() => parseCsv(csv + "\nB,10,USD"), /USDC on row 2/);
    assert.throws(() => parseCsv(csv + "\nB,10,=USD"), /row 2/);
    assert.throws(() => parseCsv(csv + '\nB,10,"USDC'), /row 2/);
  }
});

test("CSV maps reordered headers, BOM, decimal commas and escaped multiline notes", () => {
  const turkish = '\uFEFF"Tutar";"Fatura No";"Alıcı Adresi";Not\r\n0,25;INV-42;' + to +
    ';"Ürün; ""A""\r\nikinci satır"';
  assert.deepEqual(parseCsv(turkish), [{...draft, amount:"0.25"}]);
  assert.deepEqual(parseCsv('Vendor G Address,USDC amount,Invoice reference\n' +
    [to, amount, ref].join(",")), [draft]);
});

test("CSV rejects unsafe cells, invalid structure and ambiguous numbers", () => {
  for (const bad of [
    "", line + ",", line + '"', line.replace(ref, '"""'), "ref,reference\nA,B",
    line.replace(amount, "0.00000001"), line.replace(amount, '"1,000"'),
    ...["=SUM(1)", " +1", "-1", "@ref", "\t=1", "seed phrase: hidden"].map(value =>
      'ref,notes\nA,"' + value + '"'),
  ]) assert.throws(() => parseCsv(bad));
  const rows = Array(300).fill(line).join("\n");
  assert.equal(parseCsv(rows).length, 300);
  assert.throws(() => parseCsv(rows + "\n" + line));
});

test("documents require explicit USDC and never import evidence IDs", () => {
  const note = "Invoice No. " + ref + "\nVendor: " + to + "\nTotal: " + amount +
    " USDC\nInvoice ID: " + payment.id + "\nTx: " + payment.hash;
  assert.deepEqual(fromText(note), draft);
  assert.deepEqual(fromText("Fatura No: INV-42\nAlıcı: " + to + "\nTutar: USDC 1,25"),
    {...draft, amount:"1.25"});
  assert.equal(fromText(note.replace("USDC", "USD")).amount, "");
  assert.equal(fromText(note + "\n2 USDC").amount, "");
  assert.equal(fromText(note + "\n" + other.to).to, "");
  assert.equal(fromText("G" + "A".repeat(55)).to, "");
  assert.equal(fromText("-1 USDC").amount, "");
  assert.equal(fromText("Invoice No: 123,456").ref, "");
});

test("Ollama can only copy exact source values into three string fields", () => {
  const note = "Ref: " + ref + " " + to + " " + amount + " USDC";
  const answer = {ref, to, amount};
  const blank = {ref:"", to:"", amount:"", invoice:"", tx:""};
  assert.deepEqual(grounded(note, JSON.stringify(answer)), draft);
  assert.deepEqual(grounded(note, JSON.stringify({...answer, ref:"INV", to:other.to, amount:amount+"0"})), blank);
  assert.deepEqual(grounded(note, JSON.stringify({...answer, ref:""})), {...draft, ref:""});
  assert.deepEqual(grounded(note, JSON.stringify({...answer, tx:payment.hash})), blank);
  assert.deepEqual(grounded(note, JSON.stringify({...answer, amount:1})), blank);
  assert.deepEqual(grounded(note, "ERROR"), blank);
});

test("only one explicitly labelled balance due resolves multiple USDC amounts", () => {
  const answer = (amount:string) => JSON.stringify({ref:"", to:"", amount});
  for (const label of ["Total due", "Amount due", "Balance due", "Ödenecek tutar"]) {
    const note = "Subtotal: 10 USDC\n" + label + ": 12.50 USDC";
    assert.equal(fromText(note).amount, "");
    assert.equal(grounded(note, answer("12.50")).amount, "12.50");
    assert.equal(grounded(note, answer("10")).amount, "");
    assert.equal(grounded(note, answer("12.5")).amount, "");
    assert.equal(grounded(note + "\nAmount due: 13 USDC", answer("12.50")).amount, "");
    assert.equal(grounded(note.replace(label, "Total"), answer("12.50")).amount, "");
  }
});

test("grouped amounts and dates cannot supply partial values or promote a subtotal", () => {
  const answer = (amount:string) => JSON.stringify({ref:"", to:"", amount});
  for (const [note, partial] of [
    ["Subtotal: 10 USDC\nTotal due: 1,234.50 USDC", "10"],
    ["Total due: 1 234.56 USDC", "234.56"],
    ["USDC 1 234.56", "1"],
    ["Amount: USDC\n2026-01-01", "2026"],
    ["USDC 2026-01-01", "2026"],
    ["Paid amount: 1 USDC\nTotal due: -1 USDC","1"],
    ["USDC 10%","10"],
  ]) {
    assert.equal(fromText(note).amount, "");
    assert.equal(grounded(note, answer(partial)).amount, "");
  }
});

test("the model must copy a decimal comma before normalization", () => {
  const note = "Total due: USDC 1,25";
  const answer = (amount:string) => JSON.stringify({ref:"", to:"", amount});
  assert.equal(fromText(note).amount, "1.25");
  assert.equal(grounded(note, answer("1,25")).amount, "1.25");
  assert.equal(grounded(note, answer("1.25")).amount, "");
});
