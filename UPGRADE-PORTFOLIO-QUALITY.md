# VEBS Portfolio Quality Image Reports — Upgrade

## Changes
- Repayment text reports for Current and DPD 1–90 are disabled in the Excel processing paths.
- Added command-only image reports: `/rr` for Regional Jawa Timur 5 and `/rrbanyuwangi`, `/rrbanyuwangi2`, `/rrbondowoso`, `/rrbondowoso2`, `/rrjember`, `/rrjember2`, `/rrlumajang`, `/rrprobolinggo`, `/rrprobolinggo2`, `/rrsitubondo` for Area reports.
- Each command sends four PNG images in order: Current, DPD 1–30, DPD 31–60, DPD 61–90.
- DPD bucket snapshots are only updated after the three-file DPD upload reaches verified completion. Current snapshots are saved after the Current workbook is processed.
- Snapshots persist at `/data/vebs-repayment-snapshots.json` by default. Keep the Railway volume mounted at `/data`.
- Existing KPI targets and calculations are preserved exactly as present in the supplied source: Current 98.5%, DPD 1–30 58%, DPD 31–60 24%, DPD 61–90 7%.
- Existing FULL REPLACE upload flow, credentials, authentication directory, memory path, and other modules are retained.

## Deploy
1. Back up the current Railway deployment and confirm its `/data` volume is attached.
2. Replace the project files with the contents of this ZIP (do not upload `.env` or credentials).
3. Keep existing Railway environment variables unchanged.
4. Deploy and wait for the process health check / WhatsApp connection.
5. Upload a Current workbook, then upload the three DPD workbooks for the same cutoff and wait for the verified upload confirmation.
6. Send `/rr` in a private chat to VEBS. Send `/rrsitubondo` or another Area command for the Area report.

## Verification notes
- `node --check server.js`, `node --check dpd90AutoUpload.js`, and `node --check repaymentImageReports.js` pass in the build workspace.
- This workspace did not have installed npm dependencies, a live Railway environment, or WhatsApp credentials; live image rendering, external Apps Script upload, and WhatsApp delivery were not executed here. Verify those steps after deployment.
