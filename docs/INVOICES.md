# R14 · Local invoice intake

Open /reconcile after running npm ci and npm run dev from web. The predev and prebuild scripts stage PDF.js, Tesseract and the English and Turkish recognition data from the locked packages under public/ocr. No external document service is needed. Use the npm scripts so these files are available.

## Input contract

One PDF (1–5 pages, one invoice), JPEG, PNG or UTF-8 CSV per import. Maximum 8 MiB per file, 16 megapixels and 8192 pixels per image side. Documents yield plain text. Text recognition can miss, duplicate or misread text, especially small print, embedded pictures and long account addresses. Always compare with the actual original. Unreadable accounts require a trusted public address. Do not supply secrets.

CSV supports comma or semicolon with quoted cells. Maximum 300 data rows and 100,000 characters. Use a decimal point with at most seven fractional digits and no thousands grouping. Turkish decimal commas are supported except ambiguous three-digit endings. Use a currency column set to USDC where possible. Without a header supply exactly these five fields in order, preserving empty positions.

    reference,vendor address,USDC amount,mission invoice ID,transaction hash

A document draft leaves both proof IDs empty. CSV can supply them. The reference is an external invoice number, distinct from the mission ID. The app never assumes that a matching amount proves settlement. Compare all rows and confirm USDC before replacing the current batch. A replacement clears previous review marks. Source text stays in the current page until the rows are edited or the page is closed. JSON exports exclude the source text but contain public account and invoice data.

## Optional local model

The explicit local AI button for uploaded documents uses the installed qwen3.5:9b model via Ollama on 127.0.0.1:11434. It sends at most 12,000 characters to the loopback API, masking standard G accounts. Run the app locally at 127.0.0.1. There is no model download, remote provider fallback or signing. The model can propose only source-backed reference and amount values. The application reads vendor accounts separately and validates their format. A valid address alone cannot establish the vendor's identity. A second, older paste-only feature uses the browser model when available.

## Acceptance

From web, run npm test, npm run lint, npm run check:no-mock, npm audit and npm run build. Start the production build with npm run start -- -H 127.0.0.1 -p 3284. With Python, PyMuPDF, Playwright and Edge available, run python scripts/qa-invoices.py ocr ai. Omit ai on machines without the local model. The suite creates labeled samples with existing Testnet evidence in a new temporary folder. It covers document reading, corrected OCR, CSV replacement, confirmations, a failed language download, malformed and encrypted documents, plus desktop and mobile widths.

## Scope

The review queue covers only the stored historical MissionVault Testnet payments. No live bank or chain lookup, wallet, new payment, external upload, persistent ledger or automatic reconciliation approval is included. The sample documents test functionality and do not measure real-world accuracy.
